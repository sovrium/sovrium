# Environment Variables: Timezone and Development Clock

> Set the timezone every schedule and displayed time defaults to, and, in development, pin "today" to a fixed day or make retries wait their full delay.

Use when the person asks: "my reminders go out at the wrong hour", "we are in Paris", "show the demo as it looked on the day it was seeded", "test the retry delays".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
SOVRIUM_TIMEZONE=Europe/Paris
# development only:
SOVRIUM_DEV_CLOCK=2026-09-24T10:00:00+02:00
```

## Constraints on the timezone

- `SOVRIUM_TIMEZONE` (default `UTC`; in the desktop app, the computer's own zone unless the app's `.env` or the environment names one): the IANA zone cron triggers, agent schedules, `date` actions, template date helpers, record display and retention days default to. An explicit `timezone` on any of them wins.
- POSIX `TZ` is ignored. An unknown zone refuses to start; a change takes a restart.

## Constraints on the development clock

- `SOVRIUM_DEV_CLOCK`: an ISO 8601 instant, such as `2026-09-24T10:00:00+02:00` or `2026-09-24` (read as UTC without an offset), that the server answers every "today" and "now" at. Use it to review an app seeded on one day as it looked that day.
- It moves relative-date filters, `$now` prefills, clock formulas, `{{today}}` and `{{now}}`, seeded `created_at`, and the console's activity timeline. Record timestamps, expiries, scheduled firing times and the browser keep the real clock.
- Refused at boot, and by `sovrium seed`: under `NODE_ENV=production`, with a public origin (`BASE_URL`, else the bind), with `TRUSTED_PROXY_HOPS` set, or with a value that is not ISO 8601. An instance behind a proxy that still sets it refuses to start after an upgrade: unset it and keep `TRUSTED_PROXY_HOPS`.
- A formula already stored keeps its value. Unsetting the variable rebuilds formula triggers on the real clock at the next start.
- `SOVRIUM_DEV_RETRY_DELAY`: development only. `max` makes every retry of an automation step or a webhook delivery wait the whole bound of its attempt instead of a random share of it. Any other value refuses the start, and so does the variable under `NODE_ENV=production`, with a public origin, or with `TRUSTED_PROXY_HOPS` set.

## Prove it live

With `SOVRIUM_DEV_CLOCK=2026-09-24`, a page filtered on "today" lists the records dated 24 September 2026.
