# Environment Variables: Requests Under Load

> Size how many requests the server works on at once and how many may wait, and know which ones it refuses first when it is full.

Use when the person asks: "the app says it is busy", "visitors get 503 at peak time", "how many people can use it at once", "a signed-in page loads in pieces".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
SOVRIUM_MAX_ACTIVE_REQUESTS=64
SOVRIUM_MAX_QUEUED_REQUESTS=256
SOVRIUM_REALTIME_RECHECK_SECONDS=30
```

## Constraints

- `SOVRIUM_MAX_ACTIVE_REQUESTS` (default `64`, `1` to `100000`): requests worked on at once, whatever each waits on. A request counts once its body has arrived. The database is bounded on its own, by `DATABASE_POOL_MAX` on PostgreSQL and `DATABASE_SQLITE_READERS` on SQLite, and serves its statements in arrival order, a save among them.
- `SOVRIUM_MAX_QUEUED_REQUESTS` (default `256`, `0` to `100000`): requests allowed to wait; past it, the lowest-ranked read is answered `503` with `Retry-After`.
- Waiting order: a reader's own action first, then page loads, background refreshes and exports. A request with no session cookie, `Authorization` header or API key ranks with page loads at best, and its writes count as reads. Identical reads already on their way are answered once for readers with the same permissions. When the app's rules read more about a reader than her role and groups (a row rule on any table, for one), they are answered once only for the same reader, such as her page and her grid.
- A refused request gets `503` with `Retry-After` before any data is read. A page load or a `GET` waits only until just before the idle guard would answer. A refused page reloads by itself; a refused save says how long to wait, keeps what was typed and is never sent again on its own.
- `SOVRIUM_REALTIME_RECHECK_SECONDS` (default `30`, `1` to `300`, any other value keeps `30`): seconds between two checks of every open live connection's session and access, so a timed-out session, or access changed outside the app, closes its connection within that time.

## Constraints on refusals

- When the line moves too slowly to reach a page load or a `GET` before its wait runs out, it is refused at once; a server that has just started refuses nobody this way until it has served a few turns at full capacity. Writes and automation calls are never refused this way. These count in `http_admission_refused_early_total`.
- In a full line, the lowest-ranked waiting read gives its place to a higher newcomer. A newcomer with nothing below it, or a request still waiting after `API_TIMEOUT_MS`, is refused itself.
- A write never gives its place to a read: it is refused only when the line holds only writes, when `SOVRIUM_MAX_QUEUED_REQUESTS=0`, or after its wait, before it started.
- The health route, metrics and the engine's own assets skip the line; files of your public folder wait like a page. Logs and error reports your apps send wait like reads. One address past `API_IP_RATE_LIMIT` gets `429` before the line and takes no place in it.
- Size both values with `http_admission_refused_total` (see **Scraping Metrics with Prometheus**).

## Constraints on pages sent in parts

- A signed-in reader's page sends each section as soon as its data is read: the frame first, then each section in page order, with `X-Accel-Buffering: no` so nginx passes each part on. A proxy that buffers anyway still delivers the whole page, only later.
- Only sections drawn from an automation, a read model or another endpoint arrive late; a section bound to one of the app's tables is read before the page starts.
- It is gzip-encoded for every client that accepts gzip, whatever its size, and carries no `X-Eco-Index` grade. The server already gzips its answers; your proxy need not.
- A visitor's page, a static build's page and a `HEAD` answer are never sent in parts.

## Prove it live

Under a load test past `SOVRIUM_MAX_ACTIVE_REQUESTS`, `/metrics` shows `http_admission_refused_total` rising while saves still succeed.
