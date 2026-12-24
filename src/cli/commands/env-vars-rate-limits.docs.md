# Environment Variables: Rate Limits and Export Sizes

> Raise or lower how many requests one address or one person may make, and how large a view's feed or an emailed export may grow.

Use when the person asks: "my whole office gets 'too many requests'", "the import script is being slowed down", "let people export bigger views", "the emailed export is too large".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
API_IP_RATE_LIMIT=3000        # many users share one office address
RATE_LIMIT_WINDOW_SECONDS=60
RATE_LIMIT_WRITES=120
RATE_LIMIT_READS=600
SOVRIUM_FEED_MAX_ROWS=50000
```

## Constraints

- `API_IP_RATE_LIMIT` (default `1200`): API requests allowed per client address per window, counted ahead of every session lookup. Raise it when many users share one address. Past it, a request gets `429` before it waits for anything.
- `RATE_LIMIT_WINDOW_SECONDS` (default `60`): the window every per-address limit counts in (sign-in, mail-sending auth routes, records, activity, the API ceiling).
- `RATE_LIMIT_WRITES` (default `120`): record writes (create, update, delete, all four methods together) one caller may make per window under `/api/tables/*`; a batch request is one write.
- `RATE_LIMIT_READS` (default `600`): record reads one signed-in person may make per window under `/api/tables/*`, a ceiling no page reaches that slows a session copying a whole base. Calls of database functions (`/api/database-functions/*`) draw on a budget of their own of the same size, and spend no write.
- The three `RATE_LIMIT_*` values take a whole number above zero; anything else refuses to start.
- The client address follows `TRUSTED_PROXY_HOPS` (see **Env Vars: Reverse Proxy**): unset behind a proxy, every visitor shares one budget.

## Constraints on exports

- `SOVRIUM_FEED_MAX_ROWS` (default `50000`, 1 to 200000): the most rows one answer of a view's feed holds. A larger view answers that many and sends `X-Sovrium-Feed-Truncated: true`; a view emailed from a page with more rows is refused with `413` before anything is sent.
- `SOVRIUM_EMAIL_EXPORT_MAX_BYTES` (default `10485760`, 65536 to 26214400): the largest file a view emailed from a page attaches; a larger one is refused with `413` before anything is sent.
- Both are checked at boot.

## Prove it live

A feed of a view holding more rows than `SOVRIUM_FEED_MAX_ROWS` answers with the `X-Sovrium-Feed-Truncated: true` header.
