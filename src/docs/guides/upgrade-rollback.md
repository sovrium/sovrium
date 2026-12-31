# Upgrade and roll back a Sovrium app

> Move a Sovrium app to a new version safely: back up first, let the boot-time migration run, and roll back by restoring the backup with the prior binary.

Use when the person asks: "update Sovrium to the latest version", "upgrade my app safely", "the new version broke my app, go back", "what do I do before upgrading?".

## Operation

No operation ships for this yet: the person's AI runs these commands. Migrations only go forward, so the backup is how you roll back.

```bash
sovrium backup app.yaml --output /backups/pre-upgrade.tar.gz
sovrium update                    # or: docker pull ghcr.io/sovrium/sovrium:latest
sovrium validate app.yaml         # the new version's verdict; the old server still serves
sovrium changelog --since 0.47.1  # the version you run now
sovrium stop && sovrium start app.yaml
```

On PostgreSQL in Docker, run `backup` and `restore` from the `tools` service of **Deploy Sovrium with Docker Compose and PostgreSQL**: the Sovrium image has no PostgreSQL client tools.

## Upgrade, step by step

1. **Back up.** `sovrium backup` writes one archive holding the database, the encryption key, the config and the uploads. The app keeps serving while it runs.
2. **Install the new version** with `sovrium update`, or pull the new image.
3. **Validate with the new version**, before you stop the old server. A refusal names the place in the config and, in most cases, what to write instead. Fix it and validate again.
4. **Read what changed.** `sovrium changelog --since <your version>` lists every breaking change since the version you run. Then read the notes for the version you move to (below).
5. **Restart.** The migration runs at boot, inside a transaction, before the app serves traffic.

## Constraints after the restart

- If the migration fails, the transaction rolls back and the server refuses to start. You are never left half-migrated: fix the cause, or roll back.
- An invalid environment variable stops the start. `validate` does not read the environment, so the server names the variable when it starts.
- Browsers pick up the new version on their own. Nobody needs a hard refresh, and there is no cache to purge. A page left open across the upgrade reloads itself once.
- A pre-compiled stylesheet from the previous version is ignored. The server prints one warning and compiles the stylesheet at each start. Run `sovrium build` with the new version to get the fast start back.

## Roll back

Migrations do not reverse, so a rollback restores the pre-upgrade backup with the version you upgraded from. `restore` checks the backup's checksums before it replaces anything. Writes made since the upgrade are lost.

```bash
sovrium stop
curl -fsSL https://sovrium.com/install | sh -s -- --version 0.47.1   # the version you upgraded from
sovrium restore /backups/pre-upgrade.tar.gz --force
sovrium start app.yaml
```

PostgreSQL, S3 storage, a second instance for no downtime, and a host running one engine per version: **Roll back on PostgreSQL, S3 or a shared host**.

## Upgrading from 0.52 and earlier: which notes to read

Read each release between yours and the target, newest first:

- From 0.52: **Upgrade from 0.52: start here**, which names the others. From an earlier release, read it as well as the pages below.
- From 0.51: **Upgrade from 0.51: what can stop the start**, which names the others. From 0.50 or earlier, read it as well as the pages below.
- 0.50 to 0.51: **Upgrade to 0.51: refused configs**, **Upgrade to 0.51: server, sign-in and templates**, **Upgrade to 0.51: components and browser agents**, **Upgrade to 0.51: page files, AI edits, filters and deletion**, **Upgrade to 0.51: accounts, agents and API answers**.
- 0.48 to 0.49: **Upgrade to 0.49: aiAccess removed**.
- 0.47 to 0.48, and every release before: **Upgrade notes for earlier releases**.

## Prove it live

`sovrium validate app.yaml` run with the new version prints the valid verdict, and after the restart the app's pages and records answer as before.
