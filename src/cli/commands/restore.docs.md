# Restore a Backup

> Put an archive written by `sovrium backup` back on this machine with `sovrium restore`: every checksum verified before the first write, the key restored with the rows.

Use when the person asks: "restore yesterday's backup", "the server died, bring the app back on a new one", "undo the upgrade, go back to the backup".

## Operation

Run it from the project directory. The config goes into the current directory; the database, key and uploads into `--data-dir`, else `SOVRIUM_DATA_DIR`, else `./.sovrium`.

```console
$ sovrium restore /backups/atelier-2026-10-06.tar.gz
Restored the backup taken on 2026-10-06 by Sovrium v0.29.1.

  Database: SQLite (/srv/atelier/.sovrium/database.db)
  Encryption key: /srv/atelier/.sovrium/encryption-key
  Config: 2 files (/srv/atelier)
  Storage: 1 file (/srv/atelier/.sovrium/storage)
  Checksums: 5 of 5 verified
```

- `Usage: sovrium restore <file> [options]`
- The next `sovrium start` boots on it and decrypts the stored credentials. An archive from an older Sovrium is brought forward at that start.
- `--force` replaces the database, the key, the archived config files and the local storage directory.
- If the backup was taken with `SOVRIUM_ENCRYPTION_KEY`, set it to the same value before `sovrium start`; restore reminds you. If your environment sets a different key from the restored file, restore warns that credentials will not decrypt while it is set.
- Into PostgreSQL: **Restore Into PostgreSQL** ([restore-postgresql](/en/docs/restore-postgresql)) and **Move From SQLite to PostgreSQL** ([restore-sqlite-to-postgresql](/en/docs/restore-sqlite-to-postgresql)).

## Constraints

Each refusal exits `1` with `— nothing was restored.`, in this order:

- The file is not a Sovrium backup: pass an archive written by `sovrium backup`.
- The backup was taken by a newer Sovrium: restore it with that version or later (`sovrium update`).
- A server is running on the data directory: stop it with `sovrium stop`; `--force` does not override this.
- The data directory is not empty, or a config file the archive holds already exists: pass `--force` to replace them.
- An entry does not match its sha256: restore from another copy; the archive is damaged.

## Only stored files come back

On every route, the restore brings back stored files only. Files left in the backup are counted without names:

- `Left in the backup: 1 file (owed a delete or still being uploaded)`: an upload in progress, or a file whose delete was still owed.
- `Left in the backup: 1 file (described by no file record)`: a file uploaded while the backup ran, or a deleted file whose delete could not be recorded.
- A restore into a new or emptied folder makes a new store, so deletes the backup owed stay owed on the old one: see `sovrium storage owed`.

## Prove it live

The summary ends `Checksums: <n> of <n> verified`; `sovrium start` boots and the records of the backup's date are there.
