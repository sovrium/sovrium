# Failure Alert Emails

> The email the instance's operators get when an automation fails for good, who receives it, and how to send it only once failures last.

Use when the person asks: "email me when an automation fails", "stop the failure emails for the every-minute job", "only alert after three failures in a row", "who gets the automation alerts?".

## Operation

No operation ships for this yet: edit the config below. The recipients are the operator's settings.

## Config

```yaml
automations:
  - name: poll-orders
    notify: { afterConsecutiveFailures: 3 } # email only after three failed runs in a row
    trigger: { type: cron, expression: '* * * * *' }
    actions:
      - {
          name: pull,
          type: http,
          operator: get,
          props: { url: 'https://shop.riverside.example/orders' },
        }
```

## Constraints

- Sent, with nothing to switch on, when a run fails after its last retry, times out, is interrupted by a restart, or cannot start because its run history cannot be written (a full disk, a read-only database). Subject: `[<app>] Automation failed: <name>`.
- Recipients: every admin-tier account that left **Automation alerts** on in its profile (`/_admin/profile`), and every address in `SOVRIUM_NOTIFY_TO` (comma-separated). An app with no `auth:` block emails only that list. `SOVRIUM_NOTIFY_AUTOMATIONS=off` silences it; failure handlers still run.
- The body names the automation, the error and the time; with `BASE_URL` set it links to the console's automations page, else it prints the run id. A run that could not be recorded prints no run id, and its caller was answered a start failure.
- The error is cut to its first line and 200 characters, database values and connection passwords masked; the full error is in the run history.
- Sends nothing: a run skipped because a connection it needs is not configured. With no SMTP host set, the alert is written to the log instead.
- The first failure is emailed at once; further failures within the hour are listed in one summary (how many, the last error, whether a later run recovered). A failure more than an hour after the previous one is emailed at once again.
- `notify.afterConsecutiveFailures` counts failed runs in a row: a completed run resets it; a run completed with errors does not, and an interrupted run neither counts nor resets. Under `history: none`, a success keeps no row, so it does not reset the count.

## Prove it live

Make `poll-orders` fail three times in a row: one email arrives after the third, none after the first two.
