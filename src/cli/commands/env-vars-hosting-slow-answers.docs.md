# Environment Variables: Slow Requests

> Decide how long the server waits on a silent request before it answers `503`, and what happens to work still running when it does.

Use when the person asks: "my webhook gets a 503 after 10 seconds", "large uploads are cut", "the page is slow and errors", "what does 'request cut by the idle guard' mean".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
SOVRIUM_REQUEST_IDLE_TIMEOUT_S=30   # 1 to 255, default 10
```

## Constraints

- `SOVRIUM_REQUEST_IDLE_TIMEOUT_S` (default `10`): seconds the server may stay silent on a request that sent no body, or whose body stopped arriving, before it answers `503` with `Retry-After`. A whole number from `1` to `255`; anything else refuses to start. Above `251`, the answer comes at 251 seconds, ahead of the connection's hard limit.
- Each cut logs `Warning: [server] request cut after 10003 ms by the 10 s idle guard, answered 503: GET /api/automations/monthly-report/webhook (raise SOVRIUM_REQUEST_IDLE_TIMEOUT_S)`.
- Its database reads stop, even with `DATABASE_STATEMENT_TIMEOUT_MS` set. A write already started finishes, and its answer is discarded.
- For a slow `GET`, widen the guard or use `respondImmediately`. Past 30 seconds, `API_TIMEOUT_MS` answers `504`; a synchronous webhook answers `202` before it.
- The `503` carries the usual error body, with `code: SERVICE_UNAVAILABLE`, so a proxy in front relays it instead of its own `502`. A page load gets the busy page instead, in the language of the address, else the reader's chosen language, else her browser's, else the app's default. The server then closes the connection at once.
- A read that waited on an identical read already running gets this `503`, never a `504`, when that read or its own wait reaches `API_TIMEOUT_MS`, since no work of its own ran.

## Constraints on what the guard measures

- It measures silence: a body arriving at 1 KiB per second of the guard or more restarts it, so a large form or import on a slow link is not cut. Event streams and WebSockets are never cut.
- Once the body has arrived, the handler answers within `API_TIMEOUT_MS`. Every request must deliver its body within `API_TIMEOUT_MS`, or it is answered `503`, and the warning names `API_TIMEOUT_MS`.
- A bucket upload is cut only when less than 1 KiB per second arrives over `API_TIMEOUT_MS`, or after `BUCKET_UPLOAD_TIMEOUT_MS` (ten minutes) in all; the same ceiling bounds storing it. A file sent through a hosted form must arrive within `API_TIMEOUT_MS`, however steadily: send large files to a bucket instead.
- Nothing is written after the answer: a record write, an import chunk or a form submission still running when the guard or `API_TIMEOUT_MS` answers rolls back, and its files are removed. Each such stop logs one warning.
- A process held by a code step that never yields is closed a few seconds after the guard. With `SENTRY_DSN` set, each cut is also reported as an error naming the method and route.

## Constraints on slow pages

- A slow page arrives two seconds before the guard, its missing parts filling in later. A chart's or a board's read delays it by at most its draw time, never past one second after drawing starts.
- A chart's or a board's late read runs once: if it finishes after the page arrives, the chart takes that answer when it asks. It reads again after a write to what it read, on a server that shares its database or is still starting, and for a table read from an outside source, through a SQL view, or with a person field or a date relative to today.
- Other deadlines: a chat dictation waits up to `STT_TIMEOUT_MS`, a function endpoint 30 seconds, a read model 20 seconds, and a streamed chat turn up to `AI_CHAT_STREAM_TIMEOUT` (60 seconds unset) for its first token.

## Prove it live

A webhook whose automation takes 20 seconds answers `503` under the default and `200` with `SOVRIUM_REQUEST_IDLE_TIMEOUT_S=30`.
