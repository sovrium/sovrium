# Operator Notifications

> The two emails an instance sends its operators on its own (an alert when an automation fails, and a weekly summary of the whole instance): who receives them and when an alert goes out.

Use when the person asks: "email me when an automation fails", "stop alerting me about the poll that fixes itself", "who gets the failure emails?", "turn off the alerts for my account".

## Operation

No operation ships for this yet: edit the config below. Recipients and switches are environment variables: **Environment Variables: Operator Emails**. The weekly summary: **Operator Weekly Summary**.

## Config

```yaml
automations:
  - name: crm-poll
    trigger: { type: cron, expression: '*/15 * * * *' }
    notify: { afterConsecutiveFailures: 3 } # alert only after 3 failures in a row
    actions:
      - { name: fetch, type: http, operator: get, props: { url: https://api.example.com/leads } }
```

Both emails need email delivery and are on by default. `BASE_URL` makes their links absolute; without it they go out with no links.

## Who receives them

- Every admin-tier account (every role the operator console admits) that is not banned and has left the email on. Only an app with an `auth:` block has accounts.
- Every address in `SOVRIUM_NOTIFY_TO`. For an app with no `auth:` block, these are the whole audience.
- An address in both gets one copy. Each account switches **Automation alerts** and **Weekly summary** on or off for itself on its console profile page (`/_admin/profile`), which every operator email links to.
- `SOVRIUM_NOTIFY_AUTOMATIONS=off` (default `on`) stops every automation alert for the whole instance.

## Constraints on alerts

- An alert goes out when an automation fails after its last retry, times out, or is interrupted by a restart. Pausing or resuming an automation from the console emails the other recipients, naming who did it.
- The first failure is emailed at once, with the run and the error. Further failures of the same automation within the hour are grouped into one hourly summary: how many, the last error, and whether a later run recovered. The startup log prints the minute the summaries go out.
- `notify.afterConsecutiveFailures: <n>` alerts only after `n` failures in a row, for a poll that heals itself.
- `SOVRIUM_AUTOMATION_AUTOPAUSE=<n>` pauses an automation after `n` final failures in a row, and an email says so. Unset, nothing is paused automatically.
- An hourly summary lost to a restart is not sent later. Each automation in it already had its first failure emailed.

## Constraints on restarts

- A run in progress when the server stopped is closed as failed, with `Interrupted: the server stopped during this run`. One email names every automation that had runs interrupted.
- A graceful stop closes its runs before the process exits. After a crash, SQLite closes them at the next start. PostgreSQL closes them once the crashed server's hold on them lapses: about a minute after the crash when a server starts after it, within five minutes more on a server already running. Until then they show as running.
- Run one server per database. Two would both send the catch-up summary and could close each other's running runs.
- Changes take effect at the next restart. A wrong value, such as `SOVRIUM_NOTIFY_DIGEST=daily`, a six-field cron expression or an invalid address in `SOVRIUM_NOTIFY_TO`, stops the start and names the variable.

## Prove it live

An automation whose step fails on every retry sends one email to each recipient, with the run and the error.
