# Environment Variables: Operator Emails

> Choose who hears about failed automations and the weekly summary, when the summary goes out, and when a failing automation pauses itself.

Use when the person asks: "email me when an automation fails", "stop the weekly summary", "send the alerts to ops@ too", "pause an automation that keeps failing".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
SOVRIUM_NOTIFY_TO=ops@example.com,owner@example.com
SOVRIUM_AUTOMATION_AUTOPAUSE=5
SOVRIUM_NOTIFY_DIGEST_CRON=0 8 * * 1
```

## Constraints

- When an automation fails after its last retry or times out, Sovrium emails the admin-tier accounts with **Automation alerts** on, plus `SOVRIUM_NOTIFY_TO`, the only audience of an app with no `auth:` block. They also hear about runs interrupted by a restart, an hourly summary of held-back failures, and pauses.
- `SOVRIUM_NOTIFY_AUTOMATIONS` (default `on`): `off` stops the automation-failure email for the whole instance.
- `SOVRIUM_NOTIFY_TO`: comma-separated extra addresses that receive the operator emails.
- `SOVRIUM_AUTOMATION_AUTOPAUSE`: pauses an automation after this many final failures in a row; unset never pauses.
- `SOVRIUM_NOTIFY_DIGEST` (default `weekly`): `off` stops the weekly summary email for the whole instance.
- `SOVRIUM_NOTIFY_DIGEST_CRON` (default `0 8 * * 1`, Mondays 08:00): when the weekly summary goes out, as a five-field cron expression in `SOVRIUM_TIMEZONE`.
- The weekly summary goes to accounts with **Weekly summary** on, plus `SOVRIUM_NOTIFY_TO`. It never carries record values, emails or names. A missed week is caught up at the next boot. Set `BASE_URL` so its links are absolute.
- Each account's own switches are on **Operator Notifications**; run limits are on **Environment Variables: Automation Limits**.

## Constraints refused at start

A wrong value refuses to start, naming the variable:

- `SOVRIUM_NOTIFY_AUTOMATIONS` takes `on` or `off`; `SOVRIUM_NOTIFY_DIGEST` takes `weekly` or `off`.
- `SOVRIUM_NOTIFY_TO` takes email addresses; `SOVRIUM_AUTOMATION_AUTOPAUSE` a positive whole number; `SOVRIUM_NOTIFY_DIGEST_CRON` a five-field cron.

## Prove it live

An automation whose step fails on every retry sends one email to each address of `SOVRIUM_NOTIFY_TO`, naming the automation.
