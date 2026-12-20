"""Offline checks. All tools use a synthetic transport or an isolated home."""

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

import approval
import messages_web as web


class ProtocolTests(unittest.IsolatedAsyncioTestCase):
    async def test_stdio_and_private_socket(self):
        import asyncio

        with tempfile.TemporaryDirectory() as home:
            path = Path(home) / ".local/share/codex-messages-web/connector-v2.sock"
            path.parent.mkdir(parents=True)
            self.assertLess(len(str(path)), 108)
            requests = []

            async def respond(reader, writer):
                requests.append(json.loads(await reader.readline()))
                data = {"results": [{"id": "sample", "preview": "Synthetic message"}]}
                writer.write(json.dumps(data).encode() + b"\n")
                await writer.drain()
                writer.close()

            params = StdioServerParameters(
                command=sys.executable, args=[web.__file__], env={"HOME": home}
            )
            async with (
                await asyncio.start_unix_server(respond, path=path),
                stdio_client(params) as streams,
                ClientSession(*streams) as client,
            ):
                await client.initialize()
                tools = {tool.name: tool for tool in (await client.list_tools()).tools}
                self.assertEqual(
                    set(tools),
                    {
                        "list_conversations",
                        "search_messages",
                        "get_conversation",
                        "send_sms",
                    },
                )
                self.assertFalse(tools["send_sms"].annotations.readOnlyHint)
                for name, params in [
                    ("list_conversations", {"limit": 1}),
                    ("search_messages", {"query_text": "Synthetic"}),
                    ("get_conversation", {"conversation_id": "sample"}),
                ]:
                    response = await client.call_tool(name, params)
                    self.assertEqual(
                        response.structuredContent["results"][0]["id"], "sample"
                    )
                invalid = await client.call_tool(
                    "send_sms", {"recipient": "invalid", "message": "test"}
                )
                self.assertTrue(invalid.isError)
                self.assertEqual(
                    [r["op"] for r in requests], ["list", "search", "thread"]
                )


class SendingTests(unittest.TestCase):
    def exercise(self, outcome):
        operations = []

        def simulate(op, **fields):
            operations.append(op)
            if op == "status":
                return {"sendingEnabled": True}
            if op == "send":
                if isinstance(outcome, Exception):
                    raise outcome
                return outcome
            if op == "verify":
                return {"status": "verified"}
            return {}

        with patch.object(web, "call", simulate), patch.object(web.time, "sleep"):
            result = web.send_sms("+12025550123", "Synthetic message")
        self.assertEqual(operations.count("send"), 1)
        return result["status"], operations

    def test_accepted(self):
        status, actions = self.exercise({"previous": 0})
        self.assertEqual(status, "verified")
        self.assertEqual(
            actions,
            ["status", "start", "address", "select", "compose", "send", "verify"],
        )

    def test_cancelled(self):
        status, actions = self.exercise({"status": "cancelled"})
        self.assertEqual(status, "cancelled")
        self.assertNotIn("verify", actions)

    def test_unknown_submission_never_retries(self):
        status, _ = self.exercise(TimeoutError())
        self.assertIn("unconfirmed", status)

    def test_missing_dialog_fails_closed(self):
        with patch.object(approval.subprocess, "run", side_effect=FileNotFoundError):
            self.assertFalse(approval.approve("+12025550123", "Synthetic message"))


class SetupTests(unittest.TestCase):
    def test_registration_preserves_config_and_is_repeatable(self):
        from setup_codex import registration, save

        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "config.toml"
            original = b'# Keep this comment\nmodel = "example"\n'
            config.write_bytes(original)
            executable = Path("/example/.venv/bin/python")
            server = Path("/example path/messages_web.py")
            prior, block = registration(config, executable, server)
            self.assertEqual(prior, original)
            save(config, prior, block)
            self.assertTrue(config.read_bytes().startswith(original))
            self.assertFalse(registration(config, executable, server)[1])
            with self.assertRaises(ValueError):
                registration(config, executable, Path("/other"))
            with self.assertRaises(ValueError):
                save(config, prior, block)

    def test_read_only_stops_before_any_write_operation(self):
        with patch.object(web, "call", return_value={"sendingEnabled": False}) as call:
            result = web.send_sms("+12025550123", "Synthetic message")
        self.assertIn("Sending is off", result["status"])
        call.assert_called_once_with("status")

    def test_disabled_entry_requires_explicit_reenable(self):
        from setup_codex import registration

        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "config.toml"
            original = '[mcp_servers.google_messages_web]\ncommand="python"\nargs=["test.py"]\nenabled=false\n'
            config.write_text(original)
            with self.assertRaisesRegex(ValueError, "enabled = true"):
                registration(config, Path("python"), Path("test.py"))
            self.assertEqual(config.read_text(), original)
