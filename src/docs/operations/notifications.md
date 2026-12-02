# Operator Notifications

> The two emails an instance sends its operators on its own (an alert when an automation fails, and a weekly summary of the whole instance): who receives them, what they contain, and every variable that shapes them.

An instance emails its operators about itself: an **automation alert** when an automation fails, and a **weekly summary** every Monday morning. Both need email delivery and are on by default:

```bash
SMTP_HOST=smtp.example.com
BASE_URL=https://crm.example.com          # makes the links in the emails absolute
SOVRIUM_NOTIFY_TO=ops@example.com         # extra recipients, comma-separated
```

Without `BASE_URL` the emails still go out, with no links.

## Who receives them

- Every admin-tier account (every role the operator console admits) that is not banned and has left the email on. Only an app with an `auth:` block has accounts.
- Every address in `SOVRIUM_NOTIFY_TO`. For an app with no `auth:` block, these are the whole audience.

An address in both gets one copy. Each account switches **Automation alerts** and **Weekly summary** on or off for itself on its console profile page (`/_admin/profile`), which every operator email links to.

## Automation alerts

An alert goes out when an automation fails after its last retry, times out, or is interrupted by a restart. Pausing or resuming an automation from the console emails the other recipients, naming who did it.

The first failure is emailed at once, with the run and the error. Further failures of the same automation within the hour are grouped into one hourly summary: how many, the last error, and whether a later run recovered. The startup log prints the minute the summaries go out.

To stay quiet about a poll that heals itself, set `notify.afterConsecutiveFailures: <n>` on the automation: it alerts only after `n` failures in a row.

:::details Restarts and automatic pauses

- A run in progress when the server stopped is closed at the next start as failed, with `Interrupted: the server stopped during this run`. One email names every automation that had runs interrupted.
- With `SOVRIUM_AUTOMATION_AUTOPAUSE=<n>`, an automation is paused after `n` final failures in a row, and an email says so. Unset, nothing is paused automatically.
- An hourly summary lost to a restart is not sent later. Each automation in it already had its first failure emailed.

:::

## The weekly summary

The summary covers the week since the previous one, compared with the week before, on `SOVRIUM_NOTIFY_DIGEST_CRON` in the `SOVRIUM_TIMEZONE` zone. It reports:

- **Automations**: runs, failures, success rate, the five that failed most with each last error, and paused automations.
- **Data**: rows per table and rows written, accounts created and signed in, form submissions, files uploaded.
- **Instance**: database and storage size, healthy connections, engine version changes, and the five most frequent error and critical audit actions.
- **Waiting on you**: unset environment variables, connections to connect or reconnect, pending invitations.

The first summary covers the previous seven days and is marked as a **baseline week**, with nothing to compare against.

It holds counts and the names of your tables, automations and audit actions, never a record value, a submitted value, or an account's name or email.

The one piece of free text is a failing automation's last error. Sovrium shortens it to its first line and 200 characters and masks passwords and duplicate-key values, but keep secrets out of what your integrations echo back.

:::details When the server was down

- A summary more than a week overdue is caught up at start with one summary covering the whole gap.
- A recent summary whose delivery failed is sent again.
- An instance that has never sent one waits for its first scheduled run.
- Run one server per database. Two would both send the catch-up and could close each other's running runs.

:::

## Variables

| Variable                       | Default     | Effect                                                                                    |
| ------------------------------ | ----------- | ----------------------------------------------------------------------------------------- |
| `SOVRIUM_NOTIFY_AUTOMATIONS`   | `on`        | `off` stops every automation alert for the whole instance                                 |
| `SOVRIUM_NOTIFY_DIGEST`        | `weekly`    | `off` stops the weekly summary for the whole instance, and nothing is stored or caught up |
| `SOVRIUM_NOTIFY_DIGEST_CRON`   | `0 8 * * 1` | When the summary goes out, as a five-field cron expression in the operator timezone       |
| `SOVRIUM_NOTIFY_TO`            | unset       | Comma-separated extra addresses that receive both emails                                  |
| `SOVRIUM_AUTOMATION_AUTOPAUSE` | unset       | Pause an automation after this many final failures in a row; unset never pauses           |
| `SOVRIUM_TIMEZONE`             | `UTC`       | The zone the summary is scheduled in and its dates are written in                         |
| `BASE_URL`                     | unset       | The public origin every link in these emails is built from                                |

Changes take effect at the next restart. A wrong value, such as `SOVRIUM_NOTIFY_DIGEST=daily`, a six-field cron expression or an invalid address in `SOVRIUM_NOTIFY_TO`, stops the start and names the variable.
