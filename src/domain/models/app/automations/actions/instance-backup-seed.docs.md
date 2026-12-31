# Backup, Restore & Seed

> Back up a supervised Sovrium app, restore it, load its seed data, or measure what it stores, from an automation on the same machine.

Use when the person asks: "back up the CRM app every night", "restore yesterday's backup of the shop", "load the demo data into the new app", "how much space does each app use?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: nightly-backup
    trigger: { type: cron, expression: '0 2 * * *' }
    actions:
      - name: save
        type: instance
        operator: backup # the app keeps running
        props: { slug: crm, destination: { objectKey: backups/crm.tar.gz } }
      - { name: room, type: instance, operator: usage, props: { slug: crm } }
```

The family is off until the operator sets `SOVRIUM_HOST_ACTIONS=1`: **Instance Actions**.

## Constraints on backup and restore

- `backup` runs `systemctl start sovrium-backup@<slug>.service` (`sovrium backup`, as the app), then stores the archive at `destination.objectKey`.
- `restore` stops the app, runs `systemctl start sovrium-restore@<slug>.service` on the archive at `source.objectKey`, and starts it again.
- If the restore unit fails, the app stays stopped, so a half-restored app is never served.
- An archive over 1 GiB fails before the app is stopped.
- In a run someone started by hand, an `objectKey` she may not read, or a `destination` already holding a file the run did not write, fails with `Resource not found`.

## Constraints on seed and usage

- `seed` runs `systemctl start sovrium-seed@<slug>.service`, loading the `seed/` folder the app's release carries, as the app, and returns a report per table. A release with no `seed/` folder fails the step.
- `mode` is `if-empty` (default), `upsert` or `replace`; take a `backup` before a `replace`. `dryRun: true` reports the plan and writes nothing. No table webhook or record automation fires.
- `slug`, `mode`, `tables` and `dryRun` may each be one template, such as `'{{loop.item.mode}}'`.
- The report is kept in the run history; an invitation it issues shows its email, never its link.
- `usage` runs `systemctl start sovrium-usage@<slug>.service` and reports the bytes the app's database and stored files hold. It runs a unit and reads a database: schedule it hourly or daily, not on every reconcile tick. A figure it cannot measure is `null`, listed in `unmeasured`.

## Prove it live

After the run, `backups/crm.tar.gz` is in storage and `room` shows the database and file bytes. A `seed` with `dryRun: true` lists its plan per table and writes nothing.
