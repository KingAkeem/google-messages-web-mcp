"""Private Unix socket client for the local Google Messages window."""

import json
import socket
from pathlib import Path

endpoint = Path.home() / ".local/share/codex-messages-web/connector-v2.sock"


def call(op, *, review=None, **fields):
    with socket.socket(socket.AF_UNIX) as conn:
        conn.settimeout(8 if op == "verify" else 110)
        conn.connect(str(endpoint))
        if review is not None:
            fields["requestForm"] = True
        conn.sendall(json.dumps(dict(op=op, **fields)).encode() + b"\n")
        with conn.makefile("rb") as stream:
            result = json.loads(stream.readline())
            if "reviewTransport" in result:
                if review is None or not review(result["reviewTransport"]):
                    conn.sendall(b'{"decision":"cancel"}\n')
                    return {"status": "cancelled"}
                conn.sendall(b'{"decision":"accept"}\n')
                result = json.loads(stream.readline())
    if "error" in result:
        raise RuntimeError(result["error"])
    return result
