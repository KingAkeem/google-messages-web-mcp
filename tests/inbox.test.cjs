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

test("a temporary row requires a clean refresh and the original delivered ID", () => {
    const doc = fixture(request.recipient, "");
    const field = doc.querySelectorAll("mws-message-compose [contenteditable=true]")[0];
    field.isConnected = true;
    const query = doc.querySelectorAll;
    const synced = "A".repeat(24);
    const temp = "00112233-4455-6677-8899-aabbccddeeff";
    const row = (id, state, stamp = "Monday") => ({
        getClientRects: () => [1],
        getAttribute: () => id,
        querySelectorAll: selector => selector === "mws-text-message-part" ?
            [{innerText: request.message}] :
            [{getAttribute: () => "You said: " + request.message + ". Sent on " + stamp + ". " + state + "."}]
    });
    let rows = [row(temp, "Sending"), row(synced, "Delivered")];
    doc.querySelectorAll = selector => selector === "mws-message-wrapper.outgoing" ? rows : query(selector);
    let reloads = 0, callback;
    const route = {...location, reload() { reloads++; }};
    doc.defaultView.setTimeout = fn => { callback = fn; };
    const check = opts => run({...request, op:"verify", previous:0, finalCheck:true, ...opts}, route, doc);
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
    assert.ok(check(recheck).waiting);
    rows = [row("B".repeat(24), "Delivered")];
    assert.ok(check(recheck).waiting);
    rows = [row(synced, "Delivered")];
    assert.ok(check(recheck).reconciled);
    rows.push(row(temp, "Sending", "Tuesday"));
    assert.match(check({allowRefresh:true}).status, /duplicate/);
    rows[1] = row("B".repeat(24), "Delivered");
    assert.match(check({allowRefresh:true}).status, /duplicate/);
    rows[1] = row("B".repeat(24), "Sending");
    assert.match(check({allowRefresh:true}).status, /duplicate/);
    assert.equal(reloads, 1);
});
