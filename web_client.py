"""Private Unix socket client for the local Google Messages window."""

import json
import socket
from pathlib import Path

endpoint = Path.home() / ".local/share/codex-messages-web/connector-v2.sock"


def call(op, **fields):
    with socket.socket(socket.AF_UNIX) as conn:
        conn.settimeout(110)
        conn.connect(str(endpoint))
        conn.sendall(json.dumps(dict(op=op, **fields)).encode() + b"\n")
        with conn.makefile("rb") as stream:
            result = json.loads(stream.readline())
    if "error" in result:
        raise RuntimeError(result["error"])
    return result
