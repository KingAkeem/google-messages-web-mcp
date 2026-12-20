"""Single-owner WebKit window. Only connector operations run on the Messages origin."""

import fcntl
import json
import os
import re
import socketserver
import threading
import time
from pathlib import Path

import gi

from approval import approve

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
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
endpoint = profile / "connector-v2.sock"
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
box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
toolbar = Gtk.Box(spacing=8)
box.pack_start(toolbar, False, False, 6)
box.pack_start(view, True, True, 0)
window.add(box)
sending = Gtk.CheckButton(label="Enable sending for this session")
toolbar.pack_end(sending, False, False, 8)
generation = 0
navigation = 0


def change_permission(*_):
    global generation
    generation += 1


def change_page(*_):
    global navigation
    navigation += 1


sending.connect("toggled", change_permission)
view.connect("notify::uri", change_page)
view.connect("load-changed", change_page)
setup = Gtk.Button(label="Connect to Codex")
toolbar.pack_start(setup, False, False, 8)
status = Gtk.Label(label="Sign in and pair your phone in this window.")
toolbar.pack_start(status, True, True, 0)


def setup_codex(_):
    from setup_codex import plan, save

    dialog = Gtk.MessageDialog(
        transient_for=window,
        modal=True,
        buttons=Gtk.ButtonsType.CANCEL,
        text="Connect Google Messages to Codex",
    )
    try:
        config, original, block = plan()
        if block:
            dialog.format_secondary_text(f"Add this entry to {config}\n{block}")
            dialog.add_button("Add entry", Gtk.ResponseType.OK)
            if dialog.run() != Gtk.ResponseType.OK:
                return
            save(config, original, block)
        status.set_text("Codex configured. Restart Codex to load the tools.")
        check_connection(None)
    except (OSError, ValueError) as exc:
        status.set_text(f"Setup stopped: {exc}")
    finally:
        dialog.destroy()


def check_connection(_):
    from web_client import call

    def check():
        try:
            live = call("status")
            if live["inboxLoaded"]:
                message = "Read check passed. Open Codex to list conversations."
            elif live["pageReady"]:
                message = "Inbox open. If threads are missing, check the phone connection and pairing."
            else:
                message = "Finish Google sign-in and phone pairing, then check again."
        except (OSError, ValueError, RuntimeError):
            message = "Finish Google sign-in and phone pairing, then check again."
        GLib.idle_add(status.set_text, message)

    threading.Thread(target=check, daemon=True).start()


setup.connect("clicked", setup_codex)
check = Gtk.Button(label="Check inbox")
check.connect("clicked", check_connection)
toolbar.pack_start(check, False, False, 0)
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


WRITE_OPS = {"start", "address", "select", "compose", "review", "send", "verify"}
OPERATIONS = WRITE_OPS | {"status", "list", "search", "thread"}


def evaluate(request, approval=None):
    done = threading.Event()
    result = {"error": "Window unavailable"}
    operation = request["op"]

    def allowed():
        if operation in WRITE_OPS and not sending.get_active():
            return False
        return approval is None or (
            approval["generation"] == generation
            and approval["navigation"] == navigation
            and approval["uri"] == view.get_uri()
            and time.monotonic() < approval["expires"]
        )

    def finish(web, task, _):
        nonlocal result
        if done.is_set():
            return
        try:
            result = json.loads(web.evaluate_javascript_finish(task).to_string())
            if operation == "review" and "thread" in result:
                if not allowed() or started_navigation != navigation:
                    result = {"error": "The conversation or permission changed."}
                else:
                    result.update(
                        uri=view.get_uri(),
                        generation=generation,
                        navigation=navigation,
                        expires=time.monotonic() + 60,
                    )
            if operation == "send" and "previous" in result:
                if not allowed():
                    result = {"error": "Approval expired or conversation changed."}
                else:
                    activate_send_button(web)
            if operation == "status" and "error" not in result:
                result["sendingEnabled"] = sending.get_active()
        except (GLib.Error, ValueError, RuntimeError):
            result = {"error": "The Messages page changed. Check the inbox."}
        finally:
            done.set()

    started_navigation = None

    def run():
        nonlocal result, started_navigation
        if done.is_set():
            return False
        if not allowed():
            result = {"error": "Sending is off or the approval expired."}
            done.set()
            return False
        started_navigation = navigation
        if operation == "send":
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
        view.evaluate_javascript(code, -1, "codex-messages", None, None, finish, None)
        return False

    GLib.idle_add(run)
    done.wait(7)
    done.set()
    return result


class Request(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(8)
        try:
            request = json.loads(self.rfile.readline(32768))
        except (ValueError, TimeoutError):
            return
        if not isinstance(request, dict):
            return
        operation = request.get("op")
        if (
            not isinstance(operation, str)
            or operation not in OPERATIONS
            or operation == "review"
        ):
            result = {"error": "Unknown operation."}
        elif operation == "send":
            result = self.send(request)
        else:
            result = evaluate(request)
        self.wfile.write(json.dumps(result).encode() + b"\n")

    def send(self, request):
        number = request.get("recipient")
        body = request.get("message")
        if (
            not isinstance(number, str)
            or not isinstance(body, str)
            or not re.fullmatch(r"\+[1-9][0-9]{6,14}", number)
            or not body.strip()
            or len(body) > 1600
            or any(ord(char) < 32 and char not in "\n\t" for char in body)
            or re.search(r"[\u202a-\u202e\u2066-\u2069]", body)
        ):
            return {"error": "Invalid recipient or message."}
        review = evaluate({"op": "review", "recipient": number, "message": body})
        if "error" in review:
            return review
        if not approve(number, body, review["transport"]):
            return {"status": "cancelled"}
        return evaluate(
            {
                "op": "send",
                "recipient": number,
                "message": body,
                "thread": review["thread"],
                "transport": review["transport"],
            },
            review,
        )


with socketserver.UnixStreamServer(str(endpoint), Request) as service:
    threading.Thread(target=service.serve_forever, daemon=True).start()
    try:
        Gtk.main()
    finally:
        endpoint.unlink(missing_ok=True)
