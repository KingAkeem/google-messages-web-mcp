"""Single-owner WebKit window. Only connector operations run on the Messages origin."""

import fcntl
import json
import os
import re
import socketserver
import threading
from pathlib import Path

import gi

from approval import approve

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gdk, GLib, Gtk, WebKit2

os.umask(0o077)
profile = Path.home() / ".local/share/codex-messages-web"
profile.mkdir(parents=True, exist_ok=True, mode=0o700)
if (
    profile.is_symlink()
    or profile.stat().st_uid != os.getuid()
    or profile.stat().st_mode & 0o077
):
    raise SystemExit(
        "The WebKit profile must be a private directory owned by this user."
    )
lock = (profile / "lock").open("a")
fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
endpoint = profile / "inbox.sock"
endpoint.unlink(missing_ok=True)
manager = WebKit2.WebsiteDataManager(
    base_data_directory=str(profile / "data"),
    base_cache_directory=str(profile / "cache"),
)
manager.get_cookie_manager().set_persistent_storage(
    str(profile / "cookies.sqlite"), WebKit2.CookiePersistentStorage.SQLITE
)
context = WebKit2.WebContext.new_with_website_data_manager(manager)
view = WebKit2.WebView.new_with_context(context)
window = Gtk.Window(title="Google Messages • Codex inbox")
window.set_default_size(1120, 820)
window.add(view)
window.connect("destroy", lambda *_: Gtk.main_quit())
window.show_all()
view.load_uri("https://messages.google.com/web/")


def activate_send_button(web):
    """Activate the focused button inside this WebView only."""
    keyboard = web.get_display().get_default_seat().get_keyboard()
    keymap = Gdk.Keymap.get_for_display(web.get_display())
    found, keys = keymap.get_entries_for_keyval(Gdk.KEY_space)
    if not found or not keyboard:
        raise RuntimeError("Keyboard unavailable")
    for kind in (Gdk.EventType.KEY_PRESS, Gdk.EventType.KEY_RELEASE):
        event = Gdk.Event.new(kind)
        event.window = web.get_window()
        event.set_device(keyboard)
        event.keyval = Gdk.KEY_space
        event.hardware_keycode = keys[0].keycode
        event.time = Gtk.get_current_event_time()
        web.event(event)


class Request(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(8)
        try:
            request = json.loads(self.rfile.readline(32768))
        except (ValueError, TimeoutError):
            return
        if not isinstance(request, dict):
            return
        if request.get("op") == "send":
            number = request.get("recipient", "")
            body = request.get("message", "")
            if (
                not isinstance(number, str)
                or not isinstance(body, str)
                or not re.fullmatch(r"\+[1-9][0-9]{6,14}", number)
                or not body.strip()
                or len(body) > 1600
                or "\x00" in body
            ):
                self.wfile.write(b'{"error":"Invalid recipient or message"}\n')
                return
            if not approve(number, body):
                self.wfile.write(b'{"status":"cancelled"}\n')
                return
        done = threading.Event()
        result = {"error": "Window unavailable"}

        def finish(web, task, _):
            nonlocal result
            try:
                result = json.loads(web.evaluate_javascript_finish(task).to_string())
                if (
                    request.get("op") == "send"
                    and "previous" in result
                    and not done.is_set()
                ):
                    if not web.get_uri().startswith(
                        "https://messages.google.com/web/conversations/"
                    ):
                        result = {"error": "Conversation changed before submission."}
                    else:
                        activate_send_button(web)
            except (GLib.Error, ValueError, RuntimeError):
                result = {"error": "The Messages page changed. Check the inbox."}
            done.set()

        def run():
            if done.is_set():
                return False
            if request.get("op") == "send":
                window.present()
                view.grab_focus()
            script = Path(__file__).with_name("inbox.js").read_text()
            code = (
                "JSON.stringify((request => {\n"
                + script
                + "\n})("
                + json.dumps(request)
                + "))"
            )
            view.evaluate_javascript(
                code, -1, "codex-messages", None, None, finish, None
            )
            return False

        GLib.idle_add(run)
        done.wait(7)
        done.set()
        self.wfile.write(json.dumps(result).encode() + b"\n")


with socketserver.UnixStreamServer(str(endpoint), Request) as service:
    threading.Thread(target=service.serve_forever, daemon=True).start()
    try:
        Gtk.main()
    finally:
        endpoint.unlink(missing_ok=True)
