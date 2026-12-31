# Back up and restore a Sovrium SQLite database

> Take a consistent backup of a Sovrium app running on the SQLite default with one command, and restore it on any machine: database, encryption key, config and uploads together.

Use when the person asks: "back up my app", "save my data before I change something", "move my app to another computer", "I lost my data, restore last night's backup".

## Operation

No operation ships for this yet: the person's AI runs `sovrium backup` and `sovrium restore` from the project directory.

## Take a backup

```bash
sovrium backup app.yaml --output /backups/app-$(date +%F).tar.gz
```

```console
Backup written to /backups/app-2026-10-06.tar.gz (5 files, 48 KB).
The .env file is not in the backup: keep its secrets in your own secret store.
```

- One archive holds the database, its encryption key, the uploads and the config. The app keeps running while it is written.
- Without `--output`, the archive lands in the current directory with a dated name. Schedule the command with cron, then encrypt the archive and move it off the machine.

## Constraints on the archive

- **The archive is a master credential.** It holds the data and the key that decrypts stored credentials. Unless `AUTH_SECRET` is set separately, it also lets its holder sign in as any user. Encrypt it with `age` or `gpg` before it leaves the machine, and never keep it on a shared drive.
- **The `.env` file is left out.** Keep its secrets in your own secret store.
- **With `SOVRIUM_ENCRYPTION_KEY` set, no key file exists, so none is archived.** Keep that value safe: without it, restored credentials stay unreadable, with no error.

## Restore

From the directory the project should live in:

```bash
sovrium stop                                   # if a server runs on this data directory
sovrium restore /backups/app-2026-10-06.tar.gz
sovrium start app.yaml
```

`restore` writes the config into the current directory and the rest into the data directory (`--data-dir`, else `SOVRIUM_DATA_DIR`, else `./.sovrium`). It verifies every checksum before the first write.

## Constraints on restore

Nothing is written in any of these cases:

- Refused: a server is running on the data directory. Run `sovrium stop` first.
- Refused: the data directory is not empty, or the config file exists. Pass `--force` to replace them.
- Refused: a checksum does not match. The archive is damaged; use another one.

## Prove it live

`restore` prints `Checksums: <n> of <n> verified`. After `sovrium start`, the records are back and connections authorised before the backup still work.

## Related reading

- **Back Up and Restore**: every option, the archive layout and each refusal.
- **Database Infrastructure**: the SQLite defaults and `SOVRIUM_DATA_DIR`.
- **Connect Sovrium to PostgreSQL**: `sovrium backup` dumps it with `pg_dump`.
- **GDPR & Privacy**: data export and erasure obligations.
