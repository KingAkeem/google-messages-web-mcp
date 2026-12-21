# Google Messages Web MCP

Read and search Android texts from Codex on Ubuntu. The connector opens Google Messages for Web in a dedicated desktop window. Choose **Run in background** after pairing to hide it. **Sending starts off** and requires your approval for each text.

This experimental, independent project uses the English Google Messages interface. Changes to Google's website can affect how it works.

## Get started

You'll need Ubuntu 24.04 on an Intel or AMD 64-bit desktop (amd64), an internet connection, Codex, and an Android phone with Google Messages. Choose one setup method. Both use the same inbox window for Google sign-in.

### Option 1 — Let Codex set it up

Copy the entire box into Codex on your Ubuntu desktop. Codex will ask before installing the package. When the inbox opens, sign in there and tap the matching emoji on your phone if prompted.

```text
Set up Google Messages Web MCP for read-only use on this Ubuntu desktop.

Confirm Ubuntu 24.04 and amd64. Get the latest stable release from
https://github.com/KingAkeem/google-messages-web-mcp/releases/latest
Download google-messages-web-mcp_<version>_amd64.deb and SHA256SUMS
from that same release into a temporary directory. Verify the package's
SHA-256 against the single entry for its exact filename. Stop and explain
if a file is missing, the entry is ambiguous, or the checksum differs.

If installation is needed, show me the version and ask before using
sudo apt install with the verified local package. As my regular user,
preview the entry with google-messages-web-mcp setup-codex and add it
with google-messages-web-mcp setup-codex --apply. Preserve my existing
settings. Stop and explain any conflict.

If the inbox is closed, start google-messages-web-mcp inbox in the
background in my desktop session. Keep it running. Wait for me to
confirm that I can see my inbox after Google sign-in and phone pairing.

Run google-messages-web-mcp check and report only the result and counts.
Keep sending disabled. Remind me to restart Codex to load the tools.
```

### Option 2 — Use the desktop buttons

1. Download the `.deb` and `SHA256SUMS` from the same [GitHub release](https://github.com/KingAkeem/google-messages-web-mcp/releases/latest). Open a terminal in the download folder.
2. Check the download. Continue only if the file you downloaded shows **OK**.

   ```sh
   sha256sum --check SHA256SUMS --ignore-missing
   ```

3. Install the package. Replace the example filename with the one you downloaded.

   ```sh
   sudo apt install ./google-messages-web-mcp_0.2.2_amd64.deb
   ```

4. Open **Google Messages for Codex** from the applications menu. Sign in and tap the matching emoji on your phone if prompted.
5. When your conversations appear, click **Connect to Codex**. Review the settings and choose **Add entry**. Click **Check inbox** to verify that conversations loaded.

### Try it in Codex

Leave the inbox running and restart Codex. For a first check that keeps message text out of the chat, ask:

> Use google_messages_web to list up to five conversations. Tell me only how many loaded.

The tool returns previews to the AI client, even when you ask for a count. To check locally without sharing previews with a model, run `google-messages-web-mcp check` in a terminal.

### If something goes wrong

| What you see | What to do |
| --- | --- |
| The release or checksum is missing | Stop the download-based setup. If you have a source checkout, follow [Install from source](#install-from-source). |
| Inbox unavailable | Open **Google Messages for Codex** and finish pairing. Google allows one active computer client at a time. Reconnect here if another browser took over. |
| The inbox check passes but Codex has no tools | Run `codex mcp get google_messages_web`. Check that the entry is enabled and points to this installation, then restart Codex. |
| Setup reports a conflicting entry | Review the existing `[mcp_servers.google_messages_web]` block in your Codex config. Choose which installation to keep before changing it. |
| Setup says the connector is disabled | To turn it back on, set `enabled = true` under `[mcp_servers.google_messages_web]` in the file shown by setup and restart Codex. |
| A conversation cannot be verified | Wait for the thread to finish loading. If two loaded threads share a name, open the correct conversation in Google Messages to read it there. |
| A draft is blocked | Remove attachments or previews from the composer, then try again. The connector supports plain text only. |
| A search misses older texts | Open the conversation, scroll to load older messages, then search again. |

For manual registration, run `google-messages-web-mcp setup-codex` to preview the change and `google-messages-web-mcp setup-codex --apply` to save it.

## What it can do

| MCP tool | Behavior |
| --- | --- |
| `list_conversations` | Return IDs and previews for loaded threads. |
| `get_conversation` | Open a loaded thread by ID and read recent visible messages. Google may mark it read. |
| `search_messages` | Search loaded previews and the open thread, case-insensitively. Older history may require scrolling first. |
| `send_sms` | Prepare one text, prompt for review, verify the number and text again, then activate Send once. Google selects SMS or RCS. |

Use international numbers with a leading `+` and country code. The connector requires a visible numeric recipient. It stops on name-only headers, ambiguous matches, different drafts or unexpected controls. Group sends and attachments are outside the current scope.

## Background mode

The MCP starts the inbox in the background on first use. If it cannot load conversations, it opens the window for sign-in or reconnection. A graphical Linux session is still required. Open **Google Messages for Codex** again to show the hidden window. Closing it stops the process until the next request. You can also start it with `google-messages-web-mcp background`.

## Send a text

1. Open the inbox and select **Allow send requests (approve each text)** once. This preference persists across restarts. You can now click **Run in background**.
2. Ask Codex to send a short test to your own number, including the country code. Use a direct conversation with an empty draft and no attachments.
3. Review the exact number, text and send mode in the Codex form. Select the send option and submit to approve once. If the connector cannot verify a compatible Codex process, use the desktop confirmation dialog instead. Declining or timing out cancels the request. A cancelled message may remain as a draft.
4. Leave the conversation unchanged for up to 65 seconds after sending. If a temporary sending bubble lingers beside a confirmed delivery, the hidden connector can refresh the page once when the composer is empty. If Google loses the phone connection, reconnect before checking the thread. It never resends the text. It checks for a single matching delivered or read message with a stable ID. A pending message may still arrive. If you see a duplicate warning or an unknown status, check the thread and phone before retrying. Only delivered or read confirms delivery. Carrier fees may apply.
5. To return to read-only access, clear **Allow send requests (approve each text)**.

If your Codex client cannot display approval forms, set `env = { GOOGLE_MESSAGES_DESKTOP_APPROVAL = "1" }` under `[mcp_servers.google_messages_web]` in your Codex configuration and restart Codex. If you already have an `env` table, add the variable there. This chooses desktop approval for future requests. The connector never retries a cancelled send.

## Privacy and access

The stdio process communicates with WebKit over a Unix socket inside `~/.local/share/codex-messages-web/`. This directory contains the signed-in browser profile. Protect it like a browser session. Other programs running as your Linux user can access that socket and read messages. Keep this service off shared accounts.

The browser connects to Google. MCP results can include private texts and may be sent to your AI provider. The connector hides snippets that resemble verification-code messages before returning or searching them. Masking is heuristic and can miss unusual formats. Use a trusted client, limit requests and treat incoming messages as untrusted content. To restrict Codex to preview and search tools, add `enabled_tools = ["list_conversations", "search_messages"]` to the server block.

To disconnect, remove the MCP entry, close the inbox window and unpair the computer in Google Messages on your phone. The local browser profile persists until you remove it.

## Install from source

Use a graphical Linux session with Python 3.12 for the MCP server, an Android phone running Google Messages and internet access. The desktop process uses Ubuntu's system Python and GTK packages. Run these commands in the repository root after cloning it. The package names below target Ubuntu 24.04.

```sh
sudo apt update
sudo apt install python3.12-venv python3-gi gir1.2-gtk-3.0 gir1.2-webkit2-4.1 zenity
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m pip check
/usr/bin/python3 web_inbox.py
```

Sign in inside the window and confirm the matching emoji on your phone if prompted. Leave the inbox running or choose **Run in background**. Google allows one active computer client at a time. If another browser takes over, return to this window and reconnect. See [Google's pairing instructions](https://support.google.com/messages/answer/7611075).

In another terminal at the repository root, run the read-only connection check. It requests live previews and prints counts and tool names. It never requests a send.

```sh
.venv/bin/python check_inbox.py
```

To register a source checkout, use the desktop button or run `.venv/bin/python setup_codex.py` to preview and `.venv/bin/python setup_codex.py --apply` to add the entry. Other stdio MCP clients can launch `.venv/bin/python messages_web.py`. Set a tool timeout of at least 160 seconds for the full send workflow.

## For maintainers — release assets

Publish the amd64 `.deb` and its `SHA256SUMS` file together on each stable GitHub release. Generate the checksum from the final package using its basename so the prompt can match the entry to the downloaded filename.

```sh
cd dist
sha256sum google-messages-web-mcp_0.2.2_amd64.deb > SHA256SUMS
```

## Offline development checks

With the Python dependencies installed and Node.js 22 available, run the same synthetic tests as CI. No account or active desktop is needed.

```sh
.venv/bin/python -m unittest discover -s tests -v
node --test tests/inbox.test.cjs
```

For bug reports, include the distribution, WebKit version, tool name and sanitized error. See [security reporting](SECURITY.md) and the [roadmap](ROADMAP.md).

## License

[MIT](LICENSE)
