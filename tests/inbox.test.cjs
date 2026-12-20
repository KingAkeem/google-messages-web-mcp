const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const run = new Function("request", "location", "document",
    fs.readFileSync(path.join(__dirname, "../inbox.js"), "utf8"));
const location = { origin: "https://messages.google.com", pathname: "/web/conversations/demo" };
const request = { op: "send", recipient: "+12025550123", message: "Synthetic message" };

function fixture(title, draft) {
    const visible = properties => ({ getClientRects: () => [1], ...properties });
    const button = visible({
        getAttribute: () => "Send SMS",
        focus() { document.activeElement = this; }
    });
    const elements = {
        "mws-header .title-name": [visible({ innerText: title })],
        "mws-message-compose [contenteditable=true]": [visible({ innerText: draft })],
        'mws-message-send-button button[aria-label^="Send"]': [button]
    };
    const document = { querySelectorAll: selector => elements[selector] || [] };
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
