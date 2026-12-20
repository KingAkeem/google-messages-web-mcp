# Google Messages Web MCP

Use Codex or another stdio MCP client to read Google Messages and send individual SMS or RCS texts from a Linux desktop. A dedicated WebKit window displays Google's own inbox. Each send requires a desktop confirmation showing the recipient and message.

**Experimental.** This independent project uses the English Google Messages web interface. Google can change its controls, labels or sign-in requirements. Google and OpenAI do not sponsor this project.

## What it can do

| MCP tool | Behavior |
| --- | --- |
| `list_conversations` | Return IDs and previews for loaded threads. |
| `get_conversation` | Open a loaded thread by ID and read recent visible messages. Google may mark it read. |
| `search_messages` | Search loaded previews and the open thread, case-insensitively. Older history may require scrolling first. |
| `send_sms` | Prepare one text, prompt for review, verify the number and text again, then activate Send once. Google selects SMS or RCS. |

Use international numbers with a leading `+` and country code. The connector requires a visible numeric recipient. It stops on name-only headers, ambiguous matches, different drafts or unexpected controls. Group sends and attachments are outside the current scope.

## Install on Ubuntu

Use a graphical Linux session with Python 3.12 for the MCP server, an Android phone running Google Messages and internet access. The desktop process uses Ubuntu's system Python and GTK packages. Run these commands in the repository root after cloning it. The package names below target Ubuntu 24.04.

```sh
sudo apt update
sudo apt install python3.12-venv python3-gi gir1.2-gtk-3.0 gir1.2-webkit2-4.1 zenity
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m pip check
/usr/bin/python3 web_inbox.py
```

Sign in inside the window and confirm the matching emoji on your phone if prompted. Keep the window open. Google allows one active computer client at a time. If another browser takes over, return to this window and reconnect. See [Google's pairing instructions](https://support.google.com/messages/answer/7611075).

In another terminal at the repository root, run the read-only smoke check. It requests live previews and prints counts and tool names. It never requests a send.

```sh
.venv/bin/python check_inbox.py
```

## Connect Codex

Use `pwd` to find your absolute repository path. Add this block to `~/.codex/config.toml`, replacing both sample paths. If an entry named `google_messages` already exists, update that entry. Allow time for the 90-second confirmation dialog and message verification.

```toml
[mcp_servers.google_messages]
command = "/absolute/path/google-messages-web-mcp/.venv/bin/python"
args = ["/absolute/path/google-messages-web-mcp/messages_web.py"]
tool_timeout_sec = 160
```

Restart your client and check `codex mcp get google_messages`. Try “List my five most recent Google Messages conversations.” Other stdio MCP clients can use the same command and argument. See [Codex MCP configuration](https://developers.openai.com/codex/mcp/).

## Sending safely

Ask for a short test to your own number. Review the number and exact text in Zenity, tick the checkbox and choose **Send**. Cancel or let the dialog expire to decline. The text can remain as a draft. Keep the thread open and avoid typing while submission is in progress. Carrier fees may apply.

A new outgoing bubble confirms that the interface accepted the action. The connector reports delivery only when Google shows a matching delivery label. Duplicate rows may appear briefly while Google syncs. If submission is uncertain, check the thread and phone before retrying. A client timeout can occur while approval is pending.

## Privacy and access

The stdio process communicates with WebKit over a Unix socket inside `~/.local/share/codex-messages-web/`. This directory contains the signed-in browser profile. Protect it like a browser session. Other programs running as your Linux user can access that socket and read messages. Keep this service off shared accounts.

The browser connects to Google. MCP results can include private texts and verification codes and may be sent to your AI provider. Use a trusted client, limit requests and treat incoming messages as untrusted content. To restrict Codex to preview and search tools, add `enabled_tools = ["list_conversations", "search_messages"]` to the server block.

To disconnect, remove the MCP entry, close the inbox window and unpair the computer in Google Messages on your phone. The local browser profile persists until you remove it.

## Offline development checks

With the Python dependencies installed and Node.js 22 available, run the same synthetic tests as CI. No account or active desktop is needed.

```sh
.venv/bin/python -m unittest discover -s tests -v
node --test tests/inbox.test.cjs
```

For bug reports, include the distribution, WebKit version, tool name and sanitized error. See [security reporting](SECURITY.md) and the [roadmap](ROADMAP.md).

## License

[MIT](LICENSE)
