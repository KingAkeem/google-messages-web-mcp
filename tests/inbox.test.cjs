const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const run = new Function("request", "location", "document",
    fs.readFileSync(path.join(__dirname, "../inbox.js"), "utf8"));
const location = { origin: "https://messages.google.com", pathname: "/web/conversations/demo" };
const request = { op: "send", recipient: "+12025550123", message: "Synthetic message", thread: location.pathname, transport: "Send SMS" };

function fixture(title, draft, attachments = []) {
    const visible = properties => ({ getClientRects: () => [1], ...properties });
    const button = visible({
        getAttribute: () => "Send SMS",
        contains(node) { return node === this; },
        focus() { document.activeElement = this; }
    });
    const elements = {
        "mws-message-compose": [visible({
            contains: node => elements["mws-message-compose [contenteditable=true]"].includes(node),
            querySelectorAll: selector => selector === "*" ? attachments : []
        })],
        "mws-header .title-name": [visible({ innerText: title })],
        "mws-message-compose [contenteditable=true]": [visible({ innerText: draft })],
        'mws-message-send-button button[aria-label^="Send"]': [button]
    };
    const document = { defaultView: Object.assign(new EventTarget(), {setTimeout() {}}), querySelectorAll: selector => elements[selector] || [] };
    return document;
}

test("only the Messages origin is allowed", () => {
    assert.ok(run(request, {origin: "https://example.org"}, {}).error);
});
test("recipient mismatch, changed draft and misleading display name prevent sending", () => {
    for (const doc of [fixture("+12025550124", request.message),
                       fixture(request.recipient, "Changed"),
                       fixture("Team 2025550123", request.message)]) {
        assert.ok(run(request, location, doc).error);
        assert.equal(doc.activeElement, undefined);
    }
});
test("matching recipient and text focus the verified control", () => {
    const doc = fixture("(202) 555-0123", request.message);
    assert.equal(run(request, location, doc).previous, 0);
    assert.ok(doc.activeElement);
});

test("approval cannot move to another thread or transport", () => {
    const doc = fixture(request.recipient, request.message);
    assert.ok(run({...request, thread: "/web/conversations/other"}, location, doc).error);
    assert.ok(run({...request, transport: "Send RCS message"}, location, doc).error);
    assert.equal(doc.activeElement, undefined);
});

test("verification snippets are hidden before search and output", () => {
    const preview = {
        getClientRects: () => [1],
        innerText: "653428 is your Example Bank code",
        querySelector: () => ({pathname: "/web/conversations/example"}),
    };
    const doc = {querySelectorAll: selector => selector === "mws-conversation-list-item" ? [preview] : []};
    assert.equal(run({op: "list"}, location, doc).results[0].preview, "[Possible verification code hidden]");
    assert.deepEqual(run({op: "search", query: "653428"}, location, doc).results, []);
});

test("attachments block drafting, review and final activation", () => {
    const doc = fixture(request.recipient, request.message,
        [{localName: "mws-attachment-preview"}]);
    for (const op of ["compose", "review", "send"]) {
        assert.match(run({...request, op}, location, doc).error, /attachments/);
        assert.equal(doc.activeElement, undefined);
    }
});

test("a route change cannot return the previous thread's bubbles", () => {
    const visible = innerText => ({innerText, getClientRects: () => [1]});
    const route = {...location, pathname: "/web/conversations/old"};
    const link = {pathname: location.pathname, click() { route.pathname = this.pathname; }};
    const row = {...visible("New contact\nPreview"), querySelector: () => link};
    const elements = {
        "mws-conversation-list-item": [row],
        "mws-messages-list": [{...visible(""), contains: () => true}],
        "mws-message-wrapper": [visible("Previous text")],
        "mws-header .title-name": [visible("Old contact")]
    };
    const doc = {querySelectorAll: selector => elements[selector] || []};
    const read = () => run({op: "thread", id: "demo"}, route, doc);
    assert.ok(read().waiting);
    assert.ok(read().waiting);
    elements["mws-header .title-name"] = [visible("New contact")];
    assert.ok(read().waiting);
    assert.deepEqual(run({op:"search", query:"previous"}, route, doc).openThread, []);
    elements["mws-message-wrapper"] = [visible("New text")];
    assert.deepEqual(read(), {results: ["New text"]});
});

test("Space does not reach page handlers and only one trusted click passes", () => {
    const doc = fixture(request.recipient, request.message);
    const listeners = {};
    doc.defaultView.addEventListener = (type, handler) => listeners[type] = handler;
    run(request, location, doc);
    const fire = (type, isTrusted = true) => {
        const event = {key: " ", target: doc.activeElement, isTrusted,
            stopImmediatePropagation() { this.stopped = true; },
            preventDefault() { this.prevented = true; }};
        listeners[type](event);
        return event;
    };
    for (const type of ["keydown", "keypress", "keyup"]) {
        const key = fire(type);
        assert.ok(key.stopped && !key.prevented);
    }
    assert.ok(fire("click", false).prevented);
    assert.ok(!fire("click").stopped);
    assert.ok(fire("click").prevented);
});

test("verification reports all new statuses and ignores old matches", () => {
    const doc = fixture(request.recipient, "");
    const query = doc.querySelectorAll;
    const rows = ["Delivered", "Delivered", "Sending", "Not sent", "Read", "Sent", "Other"].map(state => ({
        getClientRects: () => [1],
        querySelectorAll: selector => selector === "mws-text-message-part" ?
            [{innerText: request.message}] :
            [{getAttribute: () => "You said: " + request.message + ". Sent on Monday. " + state + "."}]
    }));
    doc.querySelectorAll = selector => selector === "mws-message-wrapper.outgoing" ? rows : query(selector);
    const verify = finalCheck => run({...request, op:"verify", previous:1, finalCheck}, location, doc);
    assert.deepEqual(verify(false).states, ["delivered", "pending", "failed", "read", "sent", "unknown"]);
    rows.length = 3;
    assert.match(verify(false).status, /duplicate/);
    rows.length = 2;
    assert.ok(verify(false).waiting);
    assert.deepEqual(verify(true).states, ["delivered"]);
});

for (const pathname of [location.pathname, "/web/u/0/conversations/demo"]) {
test("temporary row requires a clean refresh and original ID at " + pathname, () => {
    const doc = fixture(request.recipient, "");
    const field = doc.querySelectorAll("mws-message-compose [contenteditable=true]")[0];
    field.isConnected = true;
    const query = doc.querySelectorAll;
    const synced = "A".repeat(24);
    const temp = "00112233-4455-6677-8899-aabbccddeeff";
    const row = (id, state, stamp = "Monday") => ({
        isConnected:true,
        getClientRects: () => [1],
        getAttribute: () => id,
        querySelectorAll: selector => selector === "mws-text-message-part" ?
            [{innerText: request.message}] :
            [{getAttribute: () => "You said: " + request.message + ". Sent on " + stamp + ". " + state + "."}]
    });
    let rows = [row(temp, "Sending"), row(synced, "Delivered")];
    doc.querySelectorAll = selector => selector === "mws-message-wrapper.outgoing" ? rows : query(selector);
    let reloads = 0, callback;
    const route = {...location, pathname, reload(){ reloads++; }};
    doc.defaultView.setTimeout = fn => { callback = fn; };
    const check = opts => run({...request, op:"verify", previous:0, finalCheck:true, ...opts}, route, doc);
    rows[1] = row(synced, "Other");
    assert.ok(check({finalCheck:false}).waiting);
    assert.match(check({}).status, /duplicate/);
    rows[1] = row(synced, "Delivered");
    assert.ok(check({finalCheck:false}).waiting);
    assert.match(check({}).status, /duplicate/);
    assert.equal(callback, undefined);
    const result = check({allowRefresh:true});
    assert.equal(result.expectedId, synced);
    field.innerText = "New draft";
    callback();
    assert.equal(reloads, 0);
    field.innerText = "";
    check({allowRefresh:true});
    callback();
    assert.equal(reloads, 1);
    const recheck = {expectedId: synced, thread: route.pathname};
    assert.ok(check(recheck).conflict);
    rows = [row("B".repeat(24), "Delivered")];
    assert.ok(check(recheck).waiting);
    rows = [row(synced, "Delivered")];
    assert.ok(check(recheck).reconciled);
    const stamp = "December 21, 2026 at 2:37\u202fAM";
    rows = [row(temp, "Sending", stamp)];
    const single = check({allowRefresh:true});
    assert.deepEqual(single.states, ["pending"]);
    assert.ok(!single.refreshing);
    assert.ok(!check({allowRefresh:true, previous:1}).refreshing);
    rows = [row(synced, "Delivered", stamp.replace("37", "39"))];

    rows.push(row(temp, "Sending", stamp));
    assert.equal(check({allowRefresh:true}).expectedId, synced);
    rows = [row(synced, "Delivered", stamp.replace("37", "46"))];
    rows.push(row(temp, "Sending", stamp));
    assert.match(check({allowRefresh:true}).status, /duplicate/);
    rows.pop();
    rows.push(row(temp, "Sending", "Tuesday"));
    assert.match(check({allowRefresh:true}).status, /duplicate/);
    rows[1] = row("B".repeat(24), "Delivered");
    assert.match(check({allowRefresh:true}).status, /duplicate/);
    rows[1] = row("B".repeat(24), "Sending");
    assert.match(check({allowRefresh:true}).status, /duplicate/);
    assert.equal(reloads, 1);
});
}

test("Start chat and readiness respect the active account and origin", () => {
    for (const base of ["/web/conversations", "/web/u/0/conversations", "/web/u/12/conversations"]) {
        const route = {...location, pathname: base};
        let clicks = 0;
        const link = {origin: location.origin, pathname: base + "/new", getClientRects: () => [1],
            classList: {contains: c => c === "fab"}, click() { clicks++; }};
        const links = [{...link, origin: "https://example.org"}, {...link, pathname: "/web/u/9/conversations/new"}];
        const doc = {querySelectorAll: sel => sel === "a[href]" ? links : []};
        assert.ok(run({op:"status"}, route, doc).pageReady);
        assert.ok(run({...request, op:"start"}, route, doc).error);
        links.push(link);
        assert.ok(run({...request, op:"start"}, route, doc).started);
        assert.equal(clicks, 1);
        route.pathname = "/web/u/other/conversations";
        assert.equal(run({op:"status"}, route, doc).pageReady, false);
        assert.ok(run({...request, op:"start"}, route, doc).error);
    }
});

test("recovery only opens the exact recipient and route from the same account inbox", () => {
    let clicks = 0;
    const route = {...location, pathname: "/web/u/0/conversations"};
    const thread = route.pathname + "/demo";
    const link = {origin: location.origin, pathname: thread, click: () => clicks++};
    const row = {innerText: request.recipient, querySelector: () => link, getClientRects: () => [1]};
    const rows = [row];
    const doc = {querySelectorAll: s => s === "mws-conversation-list-item" ? rows : []};
    const check = opts => run({...request, op:"verify", allowReopen:true, expectedId:"original", thread, ...opts}, route, doc);
    assert.ok(check({}).reopened);
    check({allowReopen:false});
    check({recipient:"+12025550124"});
    check({thread:thread+"2"});
    rows.push(row);
    check({});
    rows.pop();
    route.pathname = "/web/u/1/conversations";
    check({});
    route.pathname = "/web/u/0/conversations/other";
    check({});
    assert.equal(clicks, 1);
});

test("phone connection failures are distinct from a thread change", () => {
    const route = {...location, pathname:"/web/unableToConnect"};
    assert.ok(run({...request, op:"verify"}, route, fixture("", "")).disconnected);
});
