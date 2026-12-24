# Server Timing in the Browser

> Every page answer to a signed-in person carries a `Server-Timing` header with its phases in milliseconds; administrators also see each table read.

Use when the person asks: "why is this page slow", "how long does my page take on the server", "which table makes this page slow".

## Operation

No operation ships for this yet: set the variable below where the server runs, or read the header as is.

## Choose who sees what

```bash
SOVRIUM_SERVER_TIMING=phases      # unset or phases | detail | off
SOVRIUM_API_SERVER_TIMING=on      # also on the data API
```

Open the page, then the browser's Network panel, select the request and look under Timing.

## Constraints on the entries

- `total`: from the request's arrival to the answer being ready.
- `data`: reading the data the page binds.
- `readmodel`: reads through a `dataSource.system` endpoint, present only when the page makes one.
- `render`: drawing the HTML once the data is in hand.
- Each is in milliseconds. Administrators also see one entry per table read (`select invoices`) and per endpoint called (`/api/tables/invoices/records/:id`), plus one per answer served from memory instead of read (`cache;desc="hit invoices"`).

## Constraints on who gets it

- `SOVRIUM_SERVER_TIMING` is read once at start. Unset or `phases`: phases for everyone signed in, per-table entries for administrators. `detail`: per-table entries for everyone signed in, for a staging instance. `off`: no header for anyone. Any other value stops the start.
- Visitors who are not signed in and the health route get no header.
- The data API gets one only with `SOVRIUM_API_SERVER_TIMING=on`.
- A page that leaves the server in parts sends its headers with its first part. Its `total` is the time to that first part, and a section arriving later is in the request's trace and logs, not the header.

## Prove it live

Signed in as an administrator, a page's Timing tab lists `total`, `data` and `render`, and one `select <table>` entry per table it read.

## Next

- **Answers Kept Between Writes**: what a `cache;desc="hit …"` entry means.
- **Scraping Metrics with Prometheus**: the server's figures over time.
