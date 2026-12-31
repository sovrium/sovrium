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

- The next `sovrium start` decrypts the stored credentials, and brings forward an archive from an older Sovrium.
- `--force` replaces the database, the key, the archived config files and the local storage directory.
- If the backup was taken with `SOVRIUM_ENCRYPTION_KEY`, set the same value before `sovrium start`, or the credentials do not decrypt.
- Into PostgreSQL: **Restore Into PostgreSQL** ([restore-postgresql](/en/docs/restore-postgresql)) and **Move From SQLite to PostgreSQL** ([restore-sqlite-to-postgresql](/en/docs/restore-sqlite-to-postgresql)).

## What it leaves out

The summary names each one, and `Config:` does not count it.

- An environment file (`.env` or `.env.*`, but `.env.example`, `.env.sample` and `.env.template`), in any folder. Write your own `.env`; one already in the folder is kept, `--force` included, and does not stop the restore.
- A `.sovrium` folder. In a folder `SOVRIUM_DATA_DIR` names inside the project, and at the place `DATABASE_URL` names there, only a server's own files are left out; everything else is written.
- A version control folder (`.git`, `.hg`).

## A backup you did not make

- A restore runs nothing the archive holds. A config that is a program (`app.ts`) comes back without being loaded, so files the backup carries from shared folders are named as not checked.
- A PostgreSQL backup is SQL your database runs with the rights of the role `DATABASE_URL` names; the command says so first, on the error output. Restore one you did not make into a database of its own, with a role that is not a superuser.
- Read the project before you start it (**Project Commands**).

## Constraints

Each refusal exits `1` with `— nothing was restored.`:

- The file is not a Sovrium backup: pass one `sovrium backup` wrote.
- A newer Sovrium took the backup: restore it with that version or later (`sovrium update`).
- A server is running on the data directory: run `sovrium stop`; `--force` does not override this.
- The uploads would go to the project folder or one that holds it, or the folder cannot be opened (a loop of links): set `STORAGE_LOCAL_DIRECTORY` to a folder of its own, like `./uploads`. Nor may it be, hold or link to the data directory.
- The backup is in the uploads folder, which a restore replaces: move it out. `--force` overrides neither.
- The data directory is not empty, or a config file the archive holds already exists: pass `--force` to replace them.
- The backup is damaged: an entry does not match its sha256, or the manifest and the archive disagree on the database. Restore from another copy.

## Only stored files come back

Files left in the backup are counted without names:

- `Left in the backup: 1 file (owed a delete or still being uploaded)`: an unfinished upload, or a file still owed a delete.
- `Left in the backup: 1 file (described by no file record)`: a file uploaded while the backup ran, or a deleted one whose delete was not recorded.
- A restore into a new or emptied folder makes a new store, so deletes the backup owed stay owed on the old one: see `sovrium storage owed`.

## Prove it live

The summary ends `Checksums: <n> of <n> verified`; `sovrium start` boots and the backed-up records are there.
