if (location.origin !== "https://messages.google.com" || !location.pathname.startsWith("/web/"))
    return {error: "Sign in to Google Messages in the Codex inbox window."};
// Keep navigation within the current Google account, including the default route.
const route = /^(\/web\/(?:u\/\d+\/)?conversations)(?:\/([^/]+))?\/?$/.exec(location.pathname);
const newChat = route && route[1] + "/new";
// Mask the full snippet when it resembles an authentication message.
const mask = text => /\b(?:one[ -]time|verification|security code|authentication code|access code|login code|sign[ -]in code|confirmation code|passcode|otp|2fa|mfa|do not share|don't share|never share)\b|\b(?:code\s*(?:is|:)\s*[a-z0-9]{4,12}|[0-9]{4,8}\s+is your[^\n]{0,48}\bcode)\b/i.test(text)
    ? "[Possible verification code hidden]" : text;
const all = selector => Array.from(document.querySelectorAll(selector)).filter(e => e.getClientRects().length);
const rows = all("mws-conversation-list-item").flatMap(row => {
    const link = row.querySelector("a[href]");
    const preview = row.innerText.trim();
    const id = link?.pathname.split("/").pop();
    return id && preview ? [{link, id, preview, title: preview.split("\n")[0].trim()}] : [];
});
const threads = rows.map(({id, preview}) => ({id, preview: mask(preview)}));

// The URL can change before the old message bubbles leave the page.
const renderedMessages = target => {
    if (!target || target.link.pathname !== location.pathname) return [];
    const headers = all("mws-header .title-name");
    const lists = all("mws-messages-list");
    if (headers.length !== 1 || headers[0].innerText.trim() !== target.title ||
        rows.filter(row => row.title === target.title).length !== 1 || lists.length !== 1)
        return [];
    const bubbles = all("mws-message-wrapper");
    if (bubbles.some(node => !lists[0].contains(node) ||
        globalThis.previousMessageNodes?.has(node))) return [];
    return bubbles.map(node => node.innerText.trim()).filter(Boolean).map(mask);
};
const limit = Math.min(100, Math.max(1, Number(request.limit) || 20));
const waiting = {waiting: true};
if (request.op === "status") return {inboxLoaded: threads.length > 0, pageReady: Boolean(route)};
if (request.op === "list" || request.op === "search") {
    if (!threads.length) return {error: "No loaded conversations. Check sign-in and phone connection."};
    if (request.op === "list") return {results: threads.slice(0, limit)};
    const query = request.query.toLowerCase();
    return {results: threads.filter(row => row.preview.toLowerCase().includes(query)).slice(0, limit),
            openThread: renderedMessages(rows.find(row => row.link.pathname === location.pathname)).filter(text => text.toLowerCase().includes(query)).slice(-limit)};
}
if (request.op === "thread") {
    const index = threads.findIndex(row => row.id === request.id);
    if (index < 0) return {error: "Conversation is not loaded."};
    const target = rows[index];
    if (location.pathname !== target.link.pathname) {
        globalThis.previousMessageNodes = new WeakSet(all("mws-message-wrapper"));
        target.link.click();
        return waiting;
    }
    const results = renderedMessages(target).slice(-limit);
    return results.length ? {results} : waiting;
}
const number = request.recipient;
const matchesNumber = value => {
    if (!/^\+?[0-9() .\u00a0\u202f-]+$/.test(value.trim())) return false;
    const digits = value.replace(/\D/g, "");
    return digits === number.slice(1) || (number.startsWith("+1") && !value.trim().startsWith("+") && digits === number.slice(2));
};
const enterText = (field, text) => {
    field.focus();
    const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, text);
    field.dispatchEvent(new Event("input", {bubbles: true}));
};
const active = all("mws-header .title-name");
if (["start", "address", "select"].includes(request.op) && active.length === 1 && matchesNumber(active[0].innerText))
    return {selected: true};
const startLinks = () => all("a[href]").filter(a => newChat && a.origin === location.origin &&
    a.pathname === newChat && a.classList.contains("fab"));
if (request.op === "start") {
    const start = startLinks();
    if (start.length !== 1) return {error: "Start chat unavailable."};
    start[0].click();
    return {started: true};
}
if (request.op === "address") {
    if (location.pathname !== newChat) return waiting;
    const fields = all('input[type="text"],input[type="tel"],input:not([type])');
    if (fields.length !== 1) return waiting;
    if (fields[0].value === number) return {entered: true};
    if (fields[0].value) return {error: "The recipient field already contains text."};
    enterText(fields[0], number);
    return {entered: true};
}
if (request.op === "select") {
    const options = all(".anon-contact-name").filter(el => matchesNumber(el.innerText)).map(el => el.closest("button")).filter(Boolean);
    if (options.length !== 1) return waiting;
    options[0].click();
    return {selected: true};
}
const hasExtras = composer => {
    const hasFiles = Array.from(composer.querySelectorAll('input[type="file"]'))
        .some(input => input.files?.length);
    const plainControls = new Set(["mws-message-compose-picker-buttons", "mws-icon",
        "mws-picker-wrapper", "mws-autosize-textarea", "mws-message-send-button",
        "mw-message-send-button"]);
    const extraContent = Array.from(composer.querySelectorAll("*")).some(node =>
        (/^mws?-/.test(node.localName) && !plainControls.has(node.localName)) ||
        node.matches('img, video, audio, canvas, object, embed, [class*="attachment-preview"], [aria-label^="Remove attachment" i], [data-attachment-id]'));
    return hasFiles || extraContent;
};
const matchingOutgoing = () => all("mws-message-wrapper.outgoing").filter(row =>
    Array.from(row.querySelectorAll("mws-text-message-part")).some(part =>
        part.innerText.trim() === request.message.trim()));
if (request.op === "verify") {
    if (location.pathname === "/web/unableToConnect") return {disconnected: true};
    // A reload may land on the inbox. Never navigate away from a different
    // conversation or select a thread by message text alone.
    if (request.allowReopen && request.expectedId && route && !route[2] &&
        !active.length && !all("mws-message-compose").length &&
        request.thread?.startsWith(route[1] + "/") &&
        /^[^/]+$/.test(request.thread.slice(route[1].length + 1)) &&
        request.thread !== newChat) {
        const targets = rows.filter(row => row.link.origin === location.origin &&
            row.link.pathname === request.thread && matchesNumber(row.title));
        if (targets.length !== 1) return waiting;
        targets[0].link.click();
        return {waiting: true, reopened: true};
    }
    if (active.length !== 1 || !matchesNumber(active[0].innerText))
        return {status: "Thread changed. Submission unconfirmed."};
    const outgoing = matchingOutgoing();
    const count = outgoing.length;
    const field = all("mws-message-compose [contenteditable=true]")[0];
    if (field && !field.innerText.trim() && count > request.previous) {
        const fresh = outgoing.slice(request.previous);
        const stamps = [];
        const states = fresh.map(row => {
            const prefix = "You said: " + request.message.trim() + ". ";
            const label = Array.from(row.querySelectorAll("[aria-label]"), el => el.getAttribute("aria-label"))
                .find(text => text.startsWith(prefix));
            if (!label) return "unknown";
            const suffix = label.slice(prefix.length).trim();
            stamps.push(suffix.match(/^Sent on (.+?)\. (?:Sending|Delivered|Read)\.$/)?.[1]);
            if (/(?:^|\. )(?:Not sent|Failed to send|Couldn't send|Not delivered|Failed)[.!]?$/i.test(suffix)) return "failed";
            if (/(?:^|\. )(?:Sending|Pending|Queued|Waiting for connection)[.…]*$/i.test(suffix)) return "pending";
            if (/(?:^|\. )Read[.]?$/i.test(suffix)) return "read";
            if (/(?:^|\. )Delivered[.]?$/i.test(suffix)) return "delivered";
            if (/(?:^|\. )Sent[.]?$/i.test(suffix)) return "sent";
            return "unknown";
        });
        // A temporary UUID can linger next to the synced row. Never discard
        // either based on appearance alone. Recheck the same ID after reload.
        const ids = fresh.map(row => row.getAttribute?.("msg-id"));
        const pending = states.indexOf("pending");
        const confirmed = states.findIndex(state => ["delivered", "read"].includes(state));
        // Google can assign a later minute to the synced message. Treat
        // timestamps as a constraint, never as proof of delivery.
        const stampTime = stamp => {
            const m = stamp?.match(/^([A-Za-z]+ \d{1,2}, \d{4}) at (\d{1,2}):(\d{2})\s+([AP]M)$/);
            if (!m) return NaN;
            const hour = Number(m[2]) % 12 + (m[4] === "PM" ? 12 : 0);
            return Date.parse(m[1] + " " + String(hour).padStart(2, "0") + ":" + m[3] + ":00 UTC");
        };
        const nearby = (from, to) => {
            const delay = stampTime(to) - stampTime(from);
            return Boolean(from && to) && (from === to || (delay >= 0 && delay <= 180000));
        };
        const synced = id => /^[a-zA-Z0-9_-]{24}$/.test(id);
        if (request.expectedId) {
            if (request.thread !== location.pathname) return waiting;
            if (states.length > 1) return {conflict: true, states};
            if (confirmed !== 0 || ids[0] !== request.expectedId) return waiting;
            return {status: "Google Messages status: " + states[0] + ".",
                matchingNewRows: 1, states, reconciled: true};
        }
        if (!request.finalCheck && states.length === 2 && pending >= 0 &&
            (states.includes("unknown") || states.includes("sent"))) return waiting;
        const pair = states.length === 2 && confirmed >= 0 && synced(ids[confirmed]) &&
            nearby(stamps[pending], stamps[confirmed]);
        if (request.previous === 0 && pending >= 0 && pair &&
            /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(ids[pending])) {
            if (!request.finalCheck) return waiting;
            const composers = all("mws-message-compose");
            if (request.allowRefresh && composers.length === 1 && composers[0].contains(field) &&
                !field.innerText && !hasExtras(composers[0]) &&
                route?.[2] && route[2] !== "new") {
                const thread = location.pathname;
                // Changing routes preserves the web client's optimistic row.
                // Only reload after a distinct synced delivery is visible.
                document.defaultView.setTimeout(() => {
                    if (location.pathname === thread && field.isConnected && !field.innerText &&
                        composers[0].contains(field) && !hasExtras(composers[0]) &&
                        fresh.every(row => row.isConnected)) location.reload();
                }, 50);
                return {refreshing: true, thread, states, expectedId: ids[confirmed]};
            }
        }
        if (states.length > 1 || request.finalCheck || states[0] === "failed")
            return {
                status: states.length > 1 ? "Possible duplicate. Check the thread. Do not retry." :
                    "Google Messages status: " + states[0] + ".",
                matchingNewRows: states.length, states
            };
    }
    return waiting;
}
if (["compose", "review", "send"].includes(request.op)) {
    const headers = all("mws-header .title-name");
    const fields = all("mws-message-compose [contenteditable=true]");
    if (headers.length !== 1 || fields.length !== 1 || !matchesNumber(headers[0].innerText))
        return request.op === "compose" ? waiting : {error: "Recipient verification failed."};
    const field = fields[0];
    const composers = all("mws-message-compose");
    if (composers.length !== 1 || !composers[0].contains(field))
        return {error: "Cannot verify the message editor."};
    const composer = composers[0];
    if (hasExtras(composer))
        return {error: "Remove any attachments or previews before sending a text."};
    if (request.op === "compose") {
        if (field.innerText === request.message) {
            const ready = all('mws-message-send-button button[aria-label^="Send"]').filter(b => !b.disabled);
            return ready.length === 1 ? {draft: true} : waiting;
        }
        if (field.innerText.trim()) return {error: "Existing draft preserved."};
        field.focus();
        if (!document.execCommand("insertText", false, request.message))
            return {error: "Editor rejected input."};
        return waiting;
    }
    const buttons = all('mws-message-send-button button[aria-label^="Send"]').filter(b => !b.disabled);
    if (field.innerText !== request.message || buttons.length !== 1)
        return {error: "Message or send control changed. Nothing sent."};
    const send = buttons[0];
    const transport = send.getAttribute("aria-label");
    if (!/^Send (?:SMS|RCS(?: message)?|message)$/i.test(transport))
        return {error: "Unexpected send control."};
    if (request.op === "review")
        return {thread: location.pathname, transport};

    if (request.thread !== location.pathname || request.transport !== buttons[0].getAttribute("aria-label"))
        return {error: "The conversation or send mode changed after approval."};
    const previous = matchingOutgoing().length;
    send.focus();
    if (document.activeElement !== send)
        return {error: "Could not focus the verified Send button."};
    // Let WebKit generate its trusted click, but keep Space away from
    // page keyboard handlers. Allow only one activation of this control.
    const win = document.defaultView;
    const guard = new AbortController();
    const options = {capture: true, signal: guard.signal};
    const stopSpace = event => {
        if (event.key === " " && event.target === send) event.stopImmediatePropagation();
    };
    for (const type of ["keydown", "keypress", "keyup"])
        win.addEventListener(type, stopSpace, options);
    let used = false;
    win.addEventListener("click", event => {
        if (!send.contains(event.target)) return;
        if (used || !event.isTrusted || location.pathname !== request.thread ||
            field.innerText !== request.message || !matchesNumber(headers[0].innerText) ||
            send.getAttribute("aria-label") !== transport) {
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
        }
        used = true;
    }, options);
    win.setTimeout(() => guard.abort(), 2000);
    return {previous};
}
return {error: "Operation unavailable"};
