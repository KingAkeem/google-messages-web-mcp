if (location.origin !== "https://messages.google.com" || !location.pathname.startsWith("/web/"))
    return {error: "Sign in to Google Messages in the Codex inbox window."};
const all = selector => Array.from(document.querySelectorAll(selector)).filter(e => e.getClientRects().length);
const rows = all("mws-conversation-list-item").filter(row => row.querySelector("a[href]") && row.innerText.trim());
const threads = rows.map(row => ({
    id: row.querySelector("a[href]")?.pathname.split("/").pop(),
    preview: row.innerText.trim()
})).filter(row => row.id && row.preview);
const messages = () => all("mws-message-wrapper").map(row => row.innerText.trim()).filter(Boolean);
const limit = Math.min(100, Math.max(1, Number(request.limit) || 20));
const waiting = {waiting: true};
if (request.op === "list" || request.op === "search") {
    if (!threads.length) return {error: "No loaded conversations. Check sign-in and phone connection."};
    if (request.op === "list") return {results: threads.slice(0, limit)};
    const query = request.query.toLowerCase();
    return {results: threads.filter(row => row.preview.toLowerCase().includes(query)).slice(0, limit),
            openThread: messages().filter(text => text.toLowerCase().includes(query)).slice(-limit)};
}
if (request.op === "thread") {
    const index = threads.findIndex(row => row.id === request.id);
    if (index < 0) return {error: "Conversation is not loaded."};
    if (!location.pathname.endsWith("/" + request.id)) {
        rows[index].querySelector("a[href]").click();
        return waiting;
    }
    const results = messages().slice(-limit);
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
if (request.op === "start") {
    const start = all("a[href]").filter(a => a.pathname === "/web/conversations/new" && a.classList.contains("fab"));
    if (start.length !== 1) return {error: "Start chat unavailable."};
    start[0].click();
    return {started: true};
}
if (request.op === "address") {
    if (!location.pathname.endsWith("/new")) return waiting;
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
const matchingOutgoing = () => all("mws-message-wrapper.outgoing").filter(row =>
    Array.from(row.querySelectorAll("mws-text-message-part")).some(part =>
        part.innerText.trim() === request.message.trim()));
if (request.op === "verify") {
    if (active.length !== 1 || !matchesNumber(active[0].innerText))
        return {status: "Thread changed. Submission unconfirmed."};
    const outgoing = matchingOutgoing();
    const count = outgoing.length;
    const field = all("mws-message-compose [contenteditable=true]")[0];
    if (field && !field.innerText.trim() && count > request.previous) {
        const labels = Array.from(outgoing.at(-1).querySelectorAll("[aria-label]"), el => el.getAttribute("aria-label"));
        if (labels.some(label => label.startsWith("You said:") && /[.] Delivered[.]$/.test(label)))
            return {status: "Google Messages reports delivered.", matchingNewRows: count - request.previous};
        if (request.finalCheck)
            return {status: "Outgoing message visible. Delivery unverified.", matchingNewRows: count - request.previous};
    }
    return waiting;
}
if (request.op === "compose" || request.op === "send") {
    const headers = all("mws-header .title-name");
    const fields = all("mws-message-compose [contenteditable=true]");
    if (headers.length !== 1 || fields.length !== 1 || !matchesNumber(headers[0].innerText))
        return request.op === "compose" ? waiting : {error: "Recipient verification failed."};
    const field = fields[0];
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
    const previous = matchingOutgoing().length;
    const send = buttons[0];
    if (!/^(Send SMS|Send RCS(?: message)?|Send message)$/i.test(send.getAttribute("aria-label")))
        return {error: "Unexpected send control."};
    send.focus();
    if (document.activeElement !== send)
        return {error: "Could not focus the verified Send button."};
    return {previous};
}
return {error: "Operation unavailable"};
