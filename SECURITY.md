# Security and privacy

Report security issues privately through GitHub's **Security → Report a vulnerability** feature if available. If it is unavailable, open an issue requesting a private contact channel and omit vulnerability details.

Use synthetic examples. Omit real messages, phone numbers, screenshots, pairing codes, cookies, browser profiles, network captures and unredacted logs.

The desktop account is the trust boundary. The connector expects a private Linux account, a trusted MCP host and an interactive user for each send. Sending is disabled per desktop session until enabled locally. Verification-code masking protects tool results and searches on a best-effort basis. Avoid using a shared desktop account. Treat all message content as untrusted. Review changes to the recipient check, approval dialog and WebKit activation together. Exercise failures and cancellations with the offline suite before any live testing.
