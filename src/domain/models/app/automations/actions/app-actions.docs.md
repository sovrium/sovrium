# App Actions

> Seed an app's own data from its own seed files, or reset the whole app to them, from an ordinary automation, so a demo, a sandbox or a training app comes back to its seed every night.

`app/seed` runs the seeder `sovrium seed` runs, on the app's own `seed/` folder, from an automation. A demo or sandbox can come back to its seed every night.

```yaml
automations:
  - name: nightly-reset
    triggers:
      - type: cron
        expression: '7 4 * * *'
        history: minimal
    actions:
      - name: reset
        type: app
        operator: seed
        props:
          mode: reset
```

The host must allow it: set `SOVRIUM_SELF_SEED=reset` for this example.

<!-- sovrium:options AppActionSchema -->

## The four modes

| Mode       | What it does                                                                            |
| ---------- | --------------------------------------------------------------------------------------- |
| `if-empty` | Seeds only the tables that hold no rows                                                 |
| `upsert`   | Replays each seed file on its merge key: rows are created or updated, none is deleted   |
| `replace`  | Deletes the rows of each seeded table, then inserts the seed                            |
| `reset`    | Brings the whole app back to its seed: rows, accounts, sessions and uploads (see below) |

`mode` is written literally, never as a template. `tables`, `today` and `dryRun` mean what `--table`, `--today` and `--dry-run` mean for `sovrium seed`.

:::details What `reset` does

- It checks the whole seed folder first, and refuses before touching anything.
- It empties every table, with comments, history, search entries, form submissions and AI conversations. A table with no seed file stays empty.
- It erases every account `seed/users.yaml` does not list, and ends every session.
- It returns each kept account to its baseline: name, role and password from the seed, and its sign-in methods (second factor, passkeys, API keys, linked accounts) as they stood after the previous reset. A visitor cannot lock out the next one.
- It removes uploads no remaining row names, and rebuilds the organisation: no pending invitations, teams as the config declares them.
- It keeps automation runs, webhook deliveries, analytics events and the audit log.
- It keeps the host's administrators (`AUTH_ADMIN_EMAIL`, the Sovrium Cloud admin) and the last account able to administer the app.

:::

:::details When a reset is refused or keeps more

- `tables` beside `reset` is refused: a reset covers every table.
- A listed account with no password takes `SOVRIUM_SEED_PASSWORD`. Without it, the step fails naming the account, and deletes nothing.
- An app with no `seed/users.yaml` keeps its accounts and sessions.
- To make resets keep your own second factor, OAuth client or connected account, set them up, then run `sovrium seed --baseline` on the host.

:::

## Switching it on

The host decides, never the config, so a template that ships a nightly reset cannot wipe an app built from it.

| `SOVRIUM_SELF_SEED` | Modes allowed                                   |
| ------------------- | ----------------------------------------------- |
| unset or empty      | none: an automation holding the step is not run |
| `reset`             | `if-empty`, `upsert`, `replace`, `reset`        |
| any other value     | `if-empty`, `upsert`                            |

When the variable does not allow a step's mode, the whole automation is not scheduled: no trigger is armed, and the server prints one line at boot naming the automation. So is an automation that runs such a step through an action template or a call to another automation.

:::details What a self-seed leaves behind

- No record automation, table webhook or activity-log entry fires for the rows it writes or deletes. The audit log records each erased account.
- Pages with a seeded table open are told once, when the run ends, to read it again.
- The output reports the mode, each table (`seeded`, `skipped`, `emptied`), and the accounts, sessions and files a reset removed. `history: minimal` keeps only status and timings.

:::
