"""Preview or add a dedicated Codex entry without rewriting existing settings."""

import argparse
import json
import os
import tempfile
import tomllib
from pathlib import Path

NAME = "google_messages_web"


def registration(config, executable, server):
    if config.is_symlink():
        raise ValueError(
            "Codex config is a symlink. Add the entry to its target manually."
        )
    original = config.read_bytes() if config.exists() else None
    parsed = tomllib.loads((original or b"").decode())
    registered = parsed.get("mcp_servers", {}).get(NAME)
    if registered is not None:
        if registered.get("command") == str(executable) and registered.get("args") == [
            str(server)
        ]:
            if registered.get("enabled") is False:
                raise ValueError(
                    f"{NAME} is disabled. To enable it, set enabled = true under "
                    f"[mcp_servers.{NAME}] in {config} and restart Codex."
                )
            return original, ""
        raise ValueError(
            f"Existing Codex entry {NAME} uses a different command. Review it manually."
        )
    block = (
        f"\n[mcp_servers.{NAME}]\n"
        f"command = {json.dumps(str(executable), ensure_ascii=False)}\n"
        f"args = [{json.dumps(str(server), ensure_ascii=False)}]\n"
        "tool_timeout_sec = 160\n"
    )
    tomllib.loads((original or b"").decode() + "\n" + block)
    return original, block


def save(config, original, block):
    config.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with tempfile.NamedTemporaryFile(dir=config.parent, delete=False) as stream:
        temporary = Path(stream.name)
        stream.write((original or b"") + b"\n" + block.encode())
    try:
        if original is None:
            os.link(temporary, config)
        else:
            if config.is_symlink() or config.read_bytes() != original:
                raise ValueError(
                    "Codex configuration changed. Preview the current version and try again."
                )
            os.replace(temporary, config)
    finally:
        temporary.unlink(missing_ok=True)


def plan():
    config = (
        Path(os.environ.get("CODEX_HOME") or (Path.home() / ".codex")) / "config.toml"
    )
    root = Path(__file__).absolute().parent
    executable = (
        Path("/usr/bin/python3.12")
        if root == Path("/usr/lib/google-messages-web-mcp")
        else root / ".venv/bin/python"
    )
    if not os.access(executable, os.X_OK):
        raise ValueError("Create the project's Python 3.12 virtual environment first.")
    return config, *registration(config, executable, root / "messages_web.py")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Add the reviewed entry")
    args = parser.parse_args()
    try:
        config, original, block = plan()
        if not block:
            print("Codex entry already configured.")
        elif args.apply:
            save(config, original, block)
            print("Codex entry added. Restart Codex to load the tools.")
        else:
            print(f"Proposed addition to {config}\n{block}")
    except (OSError, ValueError) as exc:
        parser.exit(1, f"Setup stopped: {exc}\n")


if __name__ == "__main__":
    main()
