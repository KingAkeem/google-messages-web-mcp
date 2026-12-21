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
            result = web.send_once("+12025550123", "Synthetic message")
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
            result = web.send_once("+12025550123", "Synthetic message")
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


class FormTests(unittest.IsolatedAsyncioTestCase):
    async def test_each_review_requires_positive_decision(self):
        from types import SimpleNamespace
        from unittest.mock import AsyncMock, Mock
        from pydantic import ValidationError

        with self.assertRaises(ValidationError):
            web.Confirmation(send="yes")
        for action, checked, expected in [
            ("accept", True, True),
            ("accept", False, False),
            ("decline", True, False),
            ("cancel", True, False),
            ("timeout", False, False),
        ]:
            ctx = Mock()
            ctx.session.check_client_capability.return_value = True
            ctx.elicit = AsyncMock(
                return_value=SimpleNamespace(
                    action=action, data=web.Confirmation(send=checked)
                )
            )
            if action == "timeout":
                ctx.elicit.side_effect = TimeoutError()

            def review_once(number, text, review):
                return review("Send SMS")

            with patch.object(web, "send_once", review_once):
                self.assertIs(
                    await web.send_sms("+12025550123", "Test\nline", ctx), expected
                )
            ctx.elicit.assert_awaited_once()
            prompt = ctx.elicit.await_args.args[0]
            self.assertIn("+12025550123", prompt)
            self.assertIn("Test\\nline", prompt)

    async def test_no_form_uses_desktop_path(self):
        from unittest.mock import Mock

        ctx = Mock()
        ctx.session.check_client_capability.return_value = False
        with patch.object(web, "send_once", return_value={}) as send:
            await web.send_sms("+12025550123", "Test", ctx)
            send.assert_called_once_with("+12025550123", "Test", None)
        ctx.elicit.assert_not_called()

    async def test_form_round_trip_with_synthetic_socket(self):
        import asyncio
        from mcp.types import ElicitResult

        decisions = []
        prompts = []

        async def elicit(context, params):
            prompts.append(params.message)
            self.assertEqual(
                set(params.requestedSchema), {"type", "properties", "required"}
            )
            return ElicitResult(action="accept", content={"send": True})

        async def respond(reader, writer):
            request = json.loads(await reader.readline())
            result = {"sendingEnabled": True}
            if request["op"] == "send" and request.get("requestForm"):
                writer.write(b'{"reviewTransport":"Send SMS"}\n')
                await writer.drain()
                decisions.append(json.loads(await reader.readline()))
                result = {"status": "synthetic"}
            writer.write(json.dumps(result).encode() + b"\n")
            await writer.drain()
            writer.close()

        with tempfile.TemporaryDirectory() as home:
            path = Path(home) / ".local/share/codex-messages-web/connector-v2.sock"
            path.parent.mkdir(parents=True)
            params = StdioServerParameters(
                command=sys.executable, args=[web.__file__], env={"HOME": home}
            )
            async with (
                await asyncio.start_unix_server(respond, path=path),
                stdio_client(params) as streams,
                ClientSession(*streams, elicitation_callback=elicit) as client,
            ):
                await client.initialize()
                result = await client.call_tool(
                    "send_sms",
                    {"recipient": "+12025550123", "message": "Synthetic only"},
                )
                self.assertEqual(result.structuredContent, {"status": "synthetic"})
                self.assertEqual(decisions, [{"decision": "accept"}])
                self.assertEqual(len(prompts), 1)
                self.assertIn("Synthetic only", prompts[0])


class ReconciliationTests(unittest.TestCase):
    def test_unresolved_pair_preserves_warning_without_retry(self):
        pair = {
            "states": ["pending", "delivered"],
            "thread": "/web/conversations/demo",
            "expectedId": "synthetic",
        }
        with (
            patch.object(web, "call", side_effect=RuntimeError("reloading")) as call,
            patch.object(web.time, "sleep"),
        ):
            result = web.reconcile("+12025550123", "Synthetic", pair)
        self.assertIn("Do not retry", result["status"])
        self.assertEqual(result["matchingNewRows"], 2)
        self.assertTrue(all(c.args == ("verify",) for c in call.call_args_list))
        self.assertNotIn("expectedId", result)

    def test_transient_single_row_does_not_clear_warning(self):
        pair = {
            "states": ["pending", "delivered"],
            "thread": "/web/conversations/demo",
            "expectedId": "synthetic",
        }
        with (
            patch.object(
                web,
                "call",
                side_effect=[{"reconciled": True}] + [{"waiting": True}] * 59,
            ),
            patch.object(web.time, "sleep"),
        ):
            result = web.reconcile("+12025550123", "Synthetic", pair)
        self.assertIn("Do not retry", result["status"])

    def test_slow_sync_reopens_once_and_never_resends(self):
        pair = {
            "refreshing": True,
            "states": ["pending", "delivered"],
            "thread": "/web/u/0/conversations/demo",
            "expectedId": "original",
        }
        verified = {"reconciled": True, "states": ["delivered"]}
        replies = (
            [{"waiting": True}] * 19
            + [{"states": ["pending"]}] * 12
            + [pair, RuntimeError("loading"), {"waiting": True}, {"reopened": True}]
            + [{"waiting": True}] * 13
            + [verified] * 3
        )
        with (
            patch.object(web, "call", side_effect=replies) as call,
            patch.object(web.time, "sleep"),
        ):
            self.assertEqual(
                web.verify_delivery("+12025550123", "Synthetic", 0, float("inf")),
                verified,
            )
        self.assertTrue(all(c.args == ("verify",) for c in call.call_args_list))
        self.assertEqual(
            sum(bool(c.kwargs.get("allowReopen")) for c in call.call_args_list), 1
        )

    def test_deadline_returns_pending_without_resending(self):
        pending = {"states": ["pending"], "status": "Pending"}
        with (
            patch.object(web, "call", return_value=pending) as call,
            patch.object(web.time, "sleep"),
            patch.object(web.time, "monotonic", side_effect=[1, 2]),
        ):
            self.assertEqual(
                web.verify_delivery("+12025550123", "Synthetic", 0, 2), pending
            )
        self.assertEqual(call.call_count, 1)

    def test_disconnect_retains_confirmed_delivery_and_warning(self):
        pair = {
            "expectedId": "example",
            "thread": "/web/conversations/demo",
            "states": ["pending", "delivered"],
        }
        with (
            patch.object(web, "call", return_value={"disconnected": True}) as call,
            patch.object(web.time, "sleep"),
        ):
            result = web.reconcile("+12025550123", "Synthetic", pair)
        self.assertTrue(result["connectionLost"])
        self.assertEqual(result["states"], pair["states"])
        self.assertIn("Do not retry", result["status"])
        self.assertEqual(call.call_count, 1)
