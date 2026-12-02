# Back up and restore a Sovrium SQLite database

> Take a consistent backup of a Sovrium app running on the SQLite default with one command, and restore it on any machine: database, encryption key, config and uploads together.

`sovrium backup` writes the database, its encryption key, the uploads and the config into one archive, while the app keeps running.

## Take a backup

From the project directory:

```bash
sovrium backup app.yaml --output /backups/app-$(date +%F).tar.gz
```

```console
Backup written to /backups/app-2026-10-06.tar.gz (5 files, 48 KB).
The .env file is not in the backup: keep its secrets in your own secret store.
```

Without `--output`, the archive lands in the current directory with a dated name. Schedule the command with cron, then encrypt the archive and move it off the machine.

**The archive is a master credential.** It holds your data and the key that decrypts stored credentials. Unless `AUTH_SECRET` is set separately, it also lets its holder sign in as any user. Encrypt it with `age` or `gpg` before it leaves the machine, and never keep it on a shared drive.

:::details What the archive leaves out

- **The `.env` file.** Keep its secrets in your own secret store.
- **The key, when you set `SOVRIUM_ENCRYPTION_KEY`.** No key file exists, so none is archived. Keep that value safe: without it, restored credentials stay unreadable, with no error.

:::

## Restore

From the directory the project should live in:

```bash
sovrium stop                                   # if a server runs on this data directory
sovrium restore /backups/app-2026-10-06.tar.gz
sovrium start app.yaml
```

`restore` writes the config into the current directory and the rest into the data directory (`--data-dir`, else `SOVRIUM_DATA_DIR`, else `./.sovrium`). It verifies every checksum before the first write.

:::details When `restore` refuses

Nothing is written in any of these cases.

- **A server is running on the data directory.** Run `sovrium stop` first.
- **The data directory is not empty, or the config file exists.** Pass `--force` to replace them.
- **A checksum does not match.** The archive is damaged; use another one.

:::

## Verify

`restore` prints `Checksums: <n> of <n> verified`. After `sovrium start`, your records are back and connections authorised before the backup still work.

## Next

- **Back Up and Restore**: every option, the archive layout and each refusal.
- **Database Infrastructure**: the SQLite defaults and `SOVRIUM_DATA_DIR`.
- **Connect Sovrium to PostgreSQL**: `sovrium backup` dumps it with `pg_dump`.
- **GDPR & Privacy**: data export and erasure obligations.
