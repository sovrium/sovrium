# Environment Variables: Metrics and Timing

> Open a Prometheus endpoint to a scraper holding a token, and read in the browser where a page or an API answer spends its time.

Use when the person asks: "let Prometheus scrape the app", "why is this page slow?", "show the database time of API calls", "hide the timing header".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read at start, so a change needs a restart.

## Config

```bash
SOVRIUM_METRICS_TOKEN=<at least 32 characters, no spaces>
SOVRIUM_API_SERVER_TIMING=on
```

## Variables

- `SOVRIUM_METRICS_TOKEN` (unset: off): opens `GET /api/metrics` to a scraper sending it as a bearer token. Every other request there answers as an unknown address. Scrape configuration, labels and limits are in [Scraping Metrics with Prometheus](/en/docs/metrics-scraping).
- `SOVRIUM_SERVER_TIMING` (`phases`): `Server-Timing` on page answers, phases for signed-in people and detail for administrators; `detail` shows detail to everyone signed in, for staging; `off` removes the header.
- `SOVRIUM_API_SERVER_TIMING` (`off`): `on` gives data API answers `Server-Timing` (`queue`, `db`, `total`, in ms) for callers a valid session or API key signs in.

## What a page's timing shows

Page answers to a signed-in person carry `total`, `data` (table reads), `readmodel` (`dataSource.system` reads) and `render`, in milliseconds, shown in the browser's network panel. Administrators also see one entry per table and endpoint. Visitors and the health route get none. See [Scraping Metrics with Prometheus](/en/docs/metrics-scraping), under Reading one page's timing in the browser.

## Constraints

- A metrics token shorter than 32 characters, or containing a space, stops the start.
- Any `SOVRIUM_SERVER_TIMING` value other than `phases`, `detail` or `off` stops the start.
- Performance sampling skips static assets (`/assets/*`, `.css`, `.js`, images) and the health route (`GET` and `HEAD /api/health`, `?probe=db` included), so probes do not eat your trace quota. Their errors are still reported.
- Each automation run records three histograms named for the automation: `automation.run.db.statements`, `automation.run.db.transactions` and `automation.run.db.catalog_probes`. Its `automation.run` span carries them as `db.query.count`, `db.transaction.count` and `db.catalog_probe.count`. They count the run alone.
- `automation_ticks_skipped_total{automation}` counts scheduled ticks a server skipped because it could not record its claim.
- Sentry and OTLP export: **Env Vars: Observability**.

## Prove it live

`curl -H "Authorization: Bearer $SOVRIUM_METRICS_TOKEN" https://<host>/api/metrics` prints Prometheus text; without the header it answers `404`.
