# Upgrade to 0.48: API, CLI and page behaviour

> What Sovrium 0.48 changes for API clients, on the command line and on pages without any config change: new status codes, the template list, live pages and form limits.

Use when the person asks: "since 0.48 my API call gets 415", "my integration now gets 202 instead of the result", "the crm template is gone", "my public page no longer refreshes".

## Operation

No operation ships for this yet: change the API client or the page where the behaviour is not what you mean.

```bash
curl -s https://app.example.com/api/automations/runs/<runId>   # the outcome of a run answered 202
```

## Upgrading from 0.47 to 0.48: API clients

- `/api/ai/*` and `/api/agents/*` answer `415` to a body that is not JSON. Send `Content-Type: application/json`.
- A spent agent budget answers `429` with `AGENT_DAILY_BUDGET` and `Retry-After`, where it read `RATE_LIMITED`.
- A run that outlasts the request answers `202` with `{ runId, status }`. Read the outcome at `GET /api/automations/runs/{runId}`.
- A request the idle guard gives up on (no body, or a body that stopped arriving) answers `503` with `Retry-After`, where 0.47 dropped the connection and a proxy answered `502`.
- A `GET` to a webhook or a `/fn/…` path carrying the session cookie but no `Origin` or `Sec-Fetch-Site` is refused with `403`. Call it with its secret or an API key instead.

## Upgrading from 0.47 to 0.48: the command line

- `sovrium init` offers one template per tool `sovrium import` reads, plus `hello-world`. The twenty job templates are gone; until 0.50, `--template` with an old name (`crm`, `blog`, `api-only`…) scaffolds its successor and says so. Run `sovrium templates` for the list.
- The `sovrium/<name>-template` repositories on GitHub are gone, `hello-world-template` included. A link to one printed by 0.47 or earlier (in `sovrium templates --json`, a guide or a hint from `sovrium init`) leads nowhere. `--template sovrium/<name>-template` still works: it scaffolds the bundled template of that name, with no download. Pass the template's name to be explicit: `sovrium init my-app --template airtable-alternative`.

## Upgrading from 0.47 to 0.48: pages

- A signed-in page follows its tables live and refreshes what a write changed. A figure can no longer be held still while the page is open: keep it in a record of its own.
- Every page of an app moves to the next without reloading the document.
- A page read by a visitor who is not signed in no longer moves on a timer. It shows its tables as they were when it loaded.
- A list, a map, a tree, a record picker, a message stream or an edit form over a table its reader may not read is left out of her page. An item-template entry printing a field she may not read is left out of her rows.
- A search list and a search box apply a typed query 250 ms after the last keystroke, at once on Enter or a paste.
- Every form carries the honeypot and takes at most 10 answers per visitor and 1000 in all per 60 seconds. A signed-in visitor is counted on her account, not her address.
- Analytics never records a browser sending Do Not Track or Global Privacy Control, on an app that had turned either signal off too.

## Prove it live

A long run started through the API answers `202`, and `GET /api/automations/runs/{runId}` then shows its outcome.
