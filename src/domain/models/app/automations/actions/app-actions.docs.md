# App Actions

> Seed an app's own data from its own seed files, or reset the whole app to them, from an ordinary automation, so a demo, a sandbox or a training app comes back to its seed every night.

Use when the person asks: "reset the demo every night", "put the sample data back each morning", "fill the empty tables with the seed".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: nightly-reset
    triggers:
      - { type: cron, expression: '7 4 * * *', history: minimal } # keeps only status and timings
    actions:
      - { name: reset, type: app, operator: seed, props: { mode: reset } }
```

<!-- sovrium:options AppActionSchema -->

## Constraints on modes

- `app/seed` runs the seeder `sovrium seed` runs, on the app's own `seed/` folder.
- `if-empty` seeds only the tables that hold no rows. `upsert` replays each seed file on its merge key: rows are created or updated, none is deleted. `replace` deletes the rows of each seeded table, then inserts the seed. `reset` brings the whole app back to its seed: rows, accounts, sessions and uploads.
- `mode` is written literally, never as a template. `tables`, `today` and `dryRun` mean what `--table`, `--today` and `--dry-run` mean for `sovrium seed`.
- `tables` beside `reset` is refused: a reset covers every table.
- `reset` is refused in an app holding the tables of customer organisations (`auth.organizations`): it would empty the records of every one of them.

## Constraints of a reset

- It checks the whole seed folder first, and refuses before touching anything.
- It empties every table, with comments, history, search entries, form submissions and AI conversations. A table with no seed file stays empty.
- It erases every account `seed/users.yaml` does not list, and ends every session. An app with no `seed/users.yaml` keeps its accounts and sessions.
- It returns each kept account to its baseline: name, role and password from the seed, and its sign-in methods (second factor, passkeys, API keys, linked accounts) as they stood after the previous reset. A visitor cannot lock out the next one.
- A listed account with no password takes `SOVRIUM_SEED_PASSWORD`. Without it, the step fails naming the account, and deletes nothing.
- It removes uploads no remaining row names, and rebuilds the organisation: no pending invitations, teams as the config declares them.
- It keeps automation runs, webhook deliveries, analytics events and the audit log, the host's administrators (`AUTH_ADMIN_EMAIL`, the Sovrium Cloud admin) and the last account able to administer the app.
- To make resets keep your own second factor, OAuth client or connected account, set them up, then run `sovrium seed --baseline` on the host.

## Constraints on switching it on

- The host must allow it: this example needs `SOVRIUM_SELF_SEED=reset`. The host decides, never the config, so a template that ships a nightly reset cannot wipe an app built from it. `SOVRIUM_SELF_SEED` unset or empty: no mode, the automation is not run. `reset`: `if-empty`, `upsert`, `replace`, `reset`. Any other value: `if-empty`, `upsert`.
- When the variable does not allow a step's mode, the whole automation is not scheduled: no trigger is armed, and the server prints one line at boot naming it. So is an automation that runs such a step through an action template or a call to another automation.
- No record automation, table webhook or activity-log entry fires for the rows it writes or deletes. The audit log records each erased account.
- Pages with a seeded table open are told once, when the run ends, to read it again.

## Prove it live

The run's output reports the mode, each table (`seeded`, `skipped`, `emptied`), and the accounts, sessions and files a reset removed. Without `SOVRIUM_SELF_SEED`, the boot log names `nightly-reset` as not scheduled.
