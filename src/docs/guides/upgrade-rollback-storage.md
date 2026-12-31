# Roll back on PostgreSQL, S3 or a shared host

> Roll a Sovrium app back to the version it ran before when its data is on PostgreSQL or S3, upgrade with no downtime, and move one app of a host that runs several engines.

Use when the person asks: "roll back my app on Postgres", "files uploaded after the upgrade are still in the bucket", "upgrade without downtime", "put one app back on its old engine".

## Operation

No operation ships for this yet: the person's AI runs the commands of **Upgrade and roll back a Sovrium app**, then the steps below.

```bash
sovrium stop
sovrium restore /backups/pre-upgrade.tar.gz --force   # replaces a database that already holds the app
sovrium start app.yaml
```

## Constraints on PostgreSQL

- `restore --force` replaces a database that already holds the app. Before 0.45 it could not: to roll back to 0.44 or earlier, run `restore` with the newer version first, then install the older one.
- No downtime: run the new version as a second instance behind your proxy, check it, then switch traffic, keeping the old instance until you are sure. On PostgreSQL both must run 0.48 or later; from an earlier version, stop the old server first.
- In Docker, run `backup` and `restore` from the `tools` service of **Deploy Sovrium with Docker Compose and PostgreSQL**: the Sovrium image has no PostgreSQL client tools.

## Constraints on S3 storage

- A backup lists the bucket's objects without copying them. Files uploaded after the upgrade stay in the bucket, with nothing pointing at them. Note the time of the upgrade and delete what was written since.

## Constraints on a host with per-app engines

A host that runs several apps with the `instance` actions keeps one engine per version. Each app runs the engine its release names, so it moves to a new engine only when you redeploy it. The apps beside it stay where they are.

- **Never run an app on an engine older than one it has run, except by restoring the backup taken before the move.** The newer engine may have migrated the database. Take a backup whenever an apply says it raises the app's engine.
- **Rolling back to an older config is not rolling back the engine.** To return to an earlier deployment without a restore, apply its config on the engine the app already runs.

## Prove it live

`sovrium restore` prints `Checksums: <n> of <n> verified`, and after `sovrium start` the records written before the upgrade are back.

## Related reading

- **Back Up and Restore**: `sovrium backup` and `sovrium restore`, the backup this guide relies on.
- **Schema Migrations**: why a released migration never changes.
- **Release Notes**: `sovrium changelog` and what each release changed.
