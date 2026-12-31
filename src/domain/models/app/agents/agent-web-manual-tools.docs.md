# Agent Web and Manual Tools

> Let an agent read the web with a browser on chosen sites, and answer how Sovrium works from this manual.

Use when the person asks: "have the assistant check our supplier's portal for the invoice", "let the agent look something up on a website", "an assistant that explains how the app works".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - { id: 1, name: invoices, fields: [{ id: 1, name: reference, type: single-line-text }] }
agents:
  - name: portal-agent
    role: member
    systemPrompt: You check supplier invoices on their portal.
    tools:
      tables: [invoices]
      actions: [record.list, browser.use, manual.search, manual.read]
      browser: { allowedHosts: [portal.example.com], sessions: [portal-reader] }
```

`browser.use` lets the agent read the web from a chat with a goal, a start address and optionally a stored session. It returns what a **Browser Agent** found. A page behind a sign-in is reached only through a session a `browser/run` stored.

## Constraints on the browser

- `browser.use` without `browser`, or the reverse, is refused at startup.
- A start address outside `allowedHosts` (`host_not_allowed`) or a session outside `sessions` (`session_not_allowed`) is refused before a browser opens.
- Only `GET` and `HEAD` leave the browser. A send caused by one of the tool's actions ends the call with `submit_requires_approval`; one the page sends on its own is blocked and the call goes on.
- WebSockets are refused. On WebKit the tool does not run (`browser_backend_refused`).

## Constraints on the manual

- `manual.search` returns up to five articles with an excerpt. `manual.read` returns one, as `sovrium docs <address>` prints it, cut at 20,000 characters.
- They read only the manual in the binary, so an embedded agent may hold them.
- An unknown address answers `No article at '<address>'.`

## Prove it live

Ask the agent to open `https://other.example.org`: the call is refused with `host_not_allowed` before any browser opens. Ask it how a view is filtered: it answers from the manual.
