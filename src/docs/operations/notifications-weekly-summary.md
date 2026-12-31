# Operator Weekly Summary

> The email an instance sends its operators every Monday morning: what it reports, what it never carries, and how it catches up after downtime.

Use when the person asks: "send me a weekly report of the app", "move the summary to Friday evening", "stop the weekly summary", "why did I get a summary covering three weeks?".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart. Recipients are those of **Operator Notifications**.

## Config

```bash
SOVRIUM_NOTIFY_DIGEST_CRON='0 17 * * 5'   # Fridays 17:00
SOVRIUM_TIMEZONE=Europe/Paris
BASE_URL=https://crm.example.com          # makes the links absolute
```

## Variables

- `SOVRIUM_NOTIFY_DIGEST` (default `weekly`): `off` stops the summary for the whole instance, and nothing is stored or caught up.
- `SOVRIUM_NOTIFY_DIGEST_CRON` (default `0 8 * * 1`): when it goes out, as a five-field cron expression in the operator timezone.
- `SOVRIUM_TIMEZONE` (default `UTC`): the zone it is scheduled in and its dates are written in.
- `SOVRIUM_NOTIFY_TO` (unset): comma-separated extra addresses that receive both operator emails.
- `BASE_URL` (unset): the public origin every link is built from.
- Every variable: **Environment Variables: Operator Emails**.

## What it reports

It covers the week since the previous one, compared with the week before:

- **Automations**: runs, failures, success rate, the five that failed most with each last error, and paused automations.
- **Data**: rows per table and rows written, accounts created and signed in, form submissions, files uploaded.
- **Instance**: database and storage size, healthy connections, engine version changes, the five most frequent error and critical audit actions and, when the last release check found something, one line: a newer Sovrium, a security alert, or a check that failed.
- **Waiting on you**: unset environment variables, connections to connect or reconnect, pending invitations, and security alerts on the Sovrium you run. An ordinary update does not count.

## Constraints

- The first summary covers the previous seven days and is marked as a **baseline week**, with nothing to compare against.
- It holds counts and the names of your tables, automations and audit actions, never a record value, a submitted value, or an account's name or email.
- The one piece of free text is a failing automation's last error, shortened to its first line and 200 characters, with passwords and duplicate-key values masked. Keep secrets out of what your integrations echo back.
- A summary more than a week overdue is caught up at start with one summary covering the whole gap. It names a security alert or an update the server already knew, and does not wait for a new check.
- A recent summary whose delivery failed is sent again.
- An instance that has never sent one waits for its first scheduled run.

## Prove it live

After the scheduled minute, each recipient has one summary email; the first one is marked **baseline week**.
