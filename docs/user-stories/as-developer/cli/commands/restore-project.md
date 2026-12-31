# The Project a Restore Brings Back

> **Feature Area**: CLI - Operations
> **Command**: `sovrium restore <file> [--data-dir <dir>] [--force]`
> **Source**: `src/cli/commands/restore.ts`
> **E2E Specs**: `specs/cli/commands/restore-project.spec.ts`
> **Decision**: DEC-2061 (Amendments 2 to 7)
> **Companion Story**: [back up and restore a whole install](./backup-restore.md) (`US-CLI-COMMANDS-BACKUP-RESTORE`: the archive, the database, the key and the uploads)

---

## US-CLI-COMMANDS-RESTORE-PROJECT: Get the whole project back and run nothing in it

**As a** platform operator with a backup in my hands, mine or one somebody sent me,
**I want to** run `sovrium restore` and get every file of the project back, with nothing in the archive run while the command works,
**so that** the restored app loads as it did, and I can read a project I did not write before I start it.

**Status**: `[~]` Partial. Every criterion holds but CLI-RESTORE-PROJECT-020

### Which files come back

Every file of the archive's project part comes back, but for three kinds, each named with its reason:

- an environment file (`CLI-BACKUP-RESTORE-049`);
- a server's own data: `.sovrium` whole, and, where `SOVRIUM_DATA_DIR` or `DATABASE_URL` names a place inside the project, only the files a server keeps there (the database, the key, the lock and the browser sessions). A config or a page kept in that folder is restored, and the restored config loads;
- a version control folder, `.git` or `.hg`, because its tool acts on the settings it holds without asking.

### What a restore runs

Nothing the archive holds.

- **A config that is a TypeScript file comes back without being loaded.** The files the backup carries from shared folders are then named as not checked. A config path that leads outside the archive's project part is refused as damage.
- **The schema of a restore into PostgreSQL is built from a folder that holds nothing of the archive**, so the project's own runtime settings are ordinary files.
- **A PostgreSQL dump is replayed as SQL only.** `psql` replays it in a mode where it refuses its own commands, opened with a key made at each restore. A dump that holds such a command is refused in one sentence, with nothing restored. A line that starts with a backslash inside a value or a function is a part of the dump and comes back. The database runs the SQL with the rights of the role `DATABASE_URL` names.

- **The person's own `psql` settings file is not read** by a restore, so the answer is the same on every machine: the same dump comes back, or is refused for the same reason (CLI-RESTORE-PROJECT-011).

### What a restore says before it replays a PostgreSQL backup

One line on the error output, before `psql` opens the database (CLI-RESTORE-PROJECT-021):

> This backup is SQL: the database "atelier" runs it with the rights of the role "marceau". Restore only a backup you made or trust.

- **The names are the ones the restore works with**: the database and the role Sovrium's own connection resolves, `PGUSER` and `PGDATABASE` included. Never a password, never the server nor the rest of the address.
- **It is said once, for every PostgreSQL backup, `--force` included.** Nothing in an archive proves who made it, so the command does not guess. No question is asked and the restore goes on.
- **A script sees no change** on the standard output, which keeps the report alone, nor in the exit code.
- **A restore refused before the replay does not say it**: nothing of the backup runs. A SQLite backup never says it, into PostgreSQL included: the restore copies its rows and runs none of its SQL.

### Which database a backup holds

The manifest says it: SQLite or PostgreSQL, and the one file that holds it. A backup `sovrium backup` wrote always holds that file, listed in the manifest, and not the other kind. An archive that differs is damaged: the file is missing or not listed, the other kind of database is there too, listed or not, or the manifest's own two answers disagree. The restore refuses it before anything is written, `--force` included, and says to restore from another copy (CLI-RESTORE-PROJECT-009).

Any other file the manifest does not list is neither read nor written. An archive somebody unpacked and packed again by hand is not one `sovrium backup` wrote: it is refused as not a Sovrium backup, and the original file is the one to restore.

### A backup an earlier version made

It comes back whole, into the database it was made from (CLI-RESTORE-PROJECT-013). `formatVersion` has been 1 since 0.31.0, the first version with `sovrium backup`, and every version since writes one database, listed in the manifest. What an archive holds changed twice:

| Written by       | What differs                                                                                                         |
| ---------------- | -------------------------------------------------------------------------------------------------------------------- |
| 0.31.0 to 0.47.1 | The first format: the database, the key as a file or the note that the environment held it, the project, the uploads |
| 0.48.0 to 0.50.0 | The archive is streamed from disk, and the uploads folder may hold the mark of its store, `storage/.sovrium-store`   |
| 0.51.0           | The files the config reads from its shared folders are there too, under `shared/<folder>/`                           |

The spec restores archives made by the source of 0.31.0, 0.48.0 and 0.51.0, one per database, kept in `specs/cli/fixtures/earlier-backups/`, and starts the app on each: that start brings the database forward to this version, and every row is still there.

### A backup of an app serving organisations

It comes back with its organisations, on SQLite and on PostgreSQL (CLI-RESTORE-PROJECT-019). The people sign in to the restored app with the password they had. Each finds the records and the files of her organisation and nothing of another's, and a unique value is still held inside each organisation: two of them may keep the same invoice number, and none may use it twice.

A backup may also hold records that belong to no organisation: the app gained `auth.organizations` and nobody assigned them yet. The restore brings them back as they were. The start then refuses, names each table with its number of records and gives the two commands to run, as it does without a restore (`API-AUTH-TENANT-ORGANIZATIONS-019`).

### Which PostgreSQL server a restore accepts

Version 15 or later, the one `sovrium start` accepts (CLI-START-DEGRADED-005). An older server is refused before anything changes, whatever database the backup was made from, `--force` included (CLI-RESTORE-PROJECT-020):

> Error: Sovrium needs PostgreSQL 15 or later, and this server runs 14.12 — nothing was restored.
>
> Upgrade the database, or point DATABASE_URL at a newer one, then run 'sovrium restore' again.

The server is asked before the `psql` of the machine: a machine that has PostgreSQL 14 often has both, and the server is what to upgrade first.

### A restore that is stopped

A restore into PostgreSQL is one transaction, and it is kept only once the whole dump has arrived. When the command ends before that, on a signal, with its terminal or with the machine, the database is as it was, `--force` included: the tables that were there are still there, and nothing of the backup is. The same command then succeeds (CLI-RESTORE-PROJECT-010).

Once PostgreSQL holds the whole dump, it may finish the transaction after the command has ended. The database then holds the whole backup, never a part of it.

### A backup kept in the uploads folder

A restore replaces the uploads folder, so a backup kept there would be removed by its own restore. It is refused before anything is written, `--force` included (CLI-RESTORE-PROJECT-012):

> Error: The backup `<file>` is in the uploads folder `<folder>`, which a restore replaces — nothing was restored.
>
> Move it out of that folder, then run 'sovrium restore' again with its new path.

The file is judged by its path as it is written and by the place it leads to, a link on the way included. The refusal holds whether or not this restore would empty the folder, so the answer does not depend on what the backup or the folder holds.

### Uploads sent to the data directory

The uploads need a folder of their own. When `STORAGE_LOCAL_DIRECTORY` names the data directory, a folder that holds it, or a folder with a link that leads there, an upload could take the place of the database or the key. The restore is refused before anything is written, with `--force` or without (CLI-RESTORE-PROJECT-018), in one sentence:

> Error: STORAGE_LOCAL_DIRECTORY sends the uploads to `<folder>`, which is the data directory or a folder that holds it — nothing was restored.
>
> Set STORAGE_LOCAL_DIRECTORY to a folder of its own, such as ./uploads, then run 'sovrium restore' again.

A backup with no upload writes nothing there, so it is not refused. The default folder, `storage` in the data directory, is one of its own.

### What a restore says when it stops

"Nothing was restored" is said only when nothing was. `--force` is named only where running again without it would be refused.

| When it stops                                                                  | First sentence                                                                           | What follows                                                                                                                                                                      |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A refusal, before the first write                                              | `<reason> — nothing was restored.`                                                       | The way out of that refusal                                                                                                                                                       |
| A file could not be read, before the first write                               | `Sovrium could not <action> — nothing was restored.`                                     | `Fix the cause above, then run the same 'sovrium restore' command again.`                                                                                                         |
| PostgreSQL refused the dump                                                    | `Sovrium could not replay the PostgreSQL dump with psql, and the restore stopped there.` | `The PostgreSQL database was left as it was, and so were the data directory and the project. Fix the cause above, then run the same 'sovrium restore' command again.`             |
| The dump ended the transaction itself, or the database cannot say how it ended | The sentence of the row it stopped at, without "nothing was restored"                    | `The PostgreSQL database may hold a part of the dump. The data directory and the project were not written. Look at the database before you run 'sovrium restore' again.`          |
| The uploads could not be matched, after the database                           | `Sovrium could not <action>, so the restore stopped after the database.`                 | `The PostgreSQL database was restored. The encryption key, the uploads and the project were not written. Fix the cause above, then run 'sovrium restore' again with --force.`     |
| A file could not be written, SQLite                                            | `Sovrium could not <action>, and the restore stopped there.`                             | `A part of the backup may be in the data directory and the project. Fix the cause above, then run 'sovrium restore' again with --force.`                                          |
| A file could not be written, PostgreSQL                                        | The same                                                                                 | `The PostgreSQL database was restored, and a part of the files may be in the data directory and the project. Fix the cause above, then run 'sovrium restore' again with --force.` |
| A file could not be written, SQLite into PostgreSQL                            | The same                                                                                 | `The PostgreSQL database is empty again. A part of the files may be in the data directory and the project. Fix the cause above, then run 'sovrium restore' again with --force.`   |
| A signal, before anything was kept                                             | `The restore was interrupted by <signal> — nothing was restored.`                        | `Run 'sovrium restore' again when you are ready.`                                                                                                                                 |
| A signal, later                                                                | `The restore was interrupted by <signal>.`                                               | `A part of the backup may have been written. Run 'sovrium restore' again with --force.`                                                                                           |
| An unexpected error                                                            | `The restore stopped on an unexpected error.`                                            | `A part of the backup may have been written. Run the command again; if it keeps failing, report it with sovrium report.`                                                          |

When `--force` was given already, "again with --force" reads "then run the same command again, --force included".

"Left as it was" is said only when PostgreSQL says that the replay was undone and nothing `psql` printed shows a transaction ended by the dump. In doubt the restore says "may hold a part" (CLI-RESTORE-PROJECT-017).

### Which server `psql` and `pg_dump` work on

The one Sovrium's own connection opens, and in it the same database (CLI-RESTORE-PROJECT-014, CLI-RESTORE-PROJECT-015). That is the server `DATABASE_URL` names, completed by the environment as for `sovrium start`: `PGDATABASE`, when it is set, names the database, and a `database` parameter of the address (`…/atelier?database=other`) counts above it. The build of the tables, when a SQLite backup is restored into PostgreSQL, is given the same address.

| The person's setting                                                                                                                | What a backup and a restore do with it                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE`                                                                                          | Complete the address as they do for `sovrium start`; the programs are given the whole address   |
| `PGPASSWORD`, `PGPASSFILE`, and the certificate and key files (`PGSSLCERT`, `PGSSLKEY`, `PGSSLROOTCERT`, `PGSSLCRL`, `PGSSLCRLDIR`) | Passed on: they prove who connects, and to whom                                                 |
| `PGSSLMODE` and the other `PGSSL…` settings, `PGCHANNELBINDING`, `PGREQUIREAUTH`, `PGREQUIREPEER`                                   | Passed on: they only make the connection stricter or say how it is encrypted                    |
| `PG_SSLMODE`                                                                                                                        | Counts for the programs as it does for Sovrium's own connection                                 |
| `PGCLUSTER`                                                                                                                         | Passed on: on Debian and Ubuntu it chooses which version of the programs runs, never the server |
| `PGOPTIONS`, `PGAPPNAME`, `PGCONNECT_TIMEOUT`                                                                                       | Passed on: Sovrium's own connection reads them too                                              |
| `PGHOSTADDR`, `PGSERVICE`, `PGTARGETSESSIONATTRS`                                                                                   | Not passed on, and one line names the ones that were set                                        |
| The Kerberos ones: `PGKRBSRVNAME`, `PGGSSLIB`, `PGGSSENCMODE`, `KRB5…`                                                              | Not passed on: Sovrium's own connection does not sign in with Kerberos                          |
| Any other, `PGSERVICEFILE`, `PGSYSCONFDIR`, `PGLOADBALANCEHOSTS`, `PGCLIENTENCODING` and `PSQLRC` included                          | Not passed on                                                                                   |

The line, on the error output; the command goes on:

> PGHOSTADDR is not used: sovrium restore works on the server DATABASE_URL names.

With several: `PGHOSTADDR and PGSERVICE are not used: …`. `sovrium backup` says the same with its own name.

Four rules on the address the programs are given:

- **Its connection parameters reach every program**, the build of the tables included, also when the address names no server before its path, as `postgres://atelier@/atelier?host=db.lan&sslmode=verify-full` does.
- **The connection is never less protected than Sovrium's own**: when the address holds no `sslmode`, the one Sovrium resolved is written in it.
- **No password is in an argument**, whatever the letter case of the parameter that gave it.
- **A key that is not a file is passed on as it is**: `PGSSLKEY` or `sslkey` written `engine:key`. A relative file is written whole.

An IPv6 server with its zone (`fe80::1%en0`) works: it is given as the `host` parameter, the one form Sovrium and the programs both read.

Two addresses Sovrium opens cannot be given to the programs. `sovrium backup` and `sovrium restore` refuse them before anything is read or written, with `--force` as without (CLI-RESTORE-PROJECT-015):

> Error: The PostgreSQL programs cannot open the address in DATABASE_URL: its socket file proxy.sock is not named .s.PGSQL.<port> — nothing was written.
>
> Name the server by its host and port, or by the folder of a socket with that name, then run 'sovrium backup' again.

> Error: The PostgreSQL programs cannot open the address in DATABASE_URL: it holds sslpassword, which Sovrium gives to no other program — nothing was written.
>
> Use a key file with no passphrase, readable by you alone, then run 'sovrium backup' again.

`sovrium restore` ends each with "nothing was restored" and its own name. It refuses a SQLite backup restored into such an address too: one rule for every restore into PostgreSQL.

### What a restore needs from the machine

`psql` for a PostgreSQL backup, `pg_dump` to make one. Both are taken from the machine, never from the project: the folders of `PATH` that are relative, or that lie in the project by their written or real place, are not looked in (CLI-RESTORE-PROJECT-016). The project is:

- the folder of the config, or the one a restore writes in;
- the folder the command runs in, when it holds that one: a config is often kept in a subfolder. The person's home folder, a folder that holds it and the root of a disk do not count here, so a scheduled backup that runs from there keeps the tools it had;
- the `node_modules` of every folder above, which a package manager's script puts on `PATH`.

When the only one found was there:

> Error: psql was found only in the project folder, in the folder this command runs in or through a relative entry of PATH, where no program is started from, so the dump cannot be replayed — nothing was restored.
>
> Install the PostgreSQL client tools in a folder outside the project, or keep the project in a folder of its own, then run 'sovrium restore' again.

`sovrium backup` says it of `pg_dump`: "… so the database cannot be dumped — nothing was written." With none at all, the sentence says the tool is missing.

### Which `psql` a restore needs

`psql` has that mode since 15.14, 16.10 and 17.6. A `psql` of version 14 or 13 is too old whatever its minor version: some have the mode, but they do not report every result, which "left as it was" rests on. With an older one, `sovrium restore` refuses before it changes anything, `--force` included, and names the versions to install and the one it found. `sovrium backup` says it earlier: when the `psql` of the machine is too old, it writes the backup and adds one line that names the same versions.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                             | Status |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-RESTORE-PROJECT-001        | `sovrium restore` brings back every file of the project from the folder `SOVRIUM_DATA_DIR` names, beside the database and the key, and the restored config loads                                                                                                      | ✅     |
| CLI-RESTORE-PROJECT-002        | `sovrium restore` never writes a version control folder an archive holds, in any folder and letter case, names it as left out and says why, and brings back every other file                                                                                          | ✅     |
| CLI-RESTORE-PROJECT-003        | `sovrium restore` brings back a config that is a program without running it, and names the files from shared folders it did not check, saying why                                                                                                                     | ✅     |
| CLI-RESTORE-PROJECT-004        | A restore from SQLite into PostgreSQL builds the schema without loading the runtime settings the project holds, which come back as ordinary files                                                                                                                     | ✅     |
| CLI-RESTORE-PROJECT-005        | `sovrium restore` replays a PostgreSQL dump as SQL only: a dump that holds a command for the `psql` program is refused in one sentence, the command not run and nothing restored, and a backslash inside a value is a value                                           | ✅     |
| CLI-RESTORE-PROJECT-006        | A PostgreSQL backup whose rows and functions hold lines that start with a backslash comes back unchanged, whether or not `pg_dump` wrote its own pair of lines around the dump                                                                                        | ✅     |
| CLI-RESTORE-PROJECT-007        | With a `psql` too old to replay SQL only, or older than version 15, `sovrium restore` refuses in one sentence that names the versions to install and the one found, and leaves the database, the data and the project as they were                                    | ✅     |
| CLI-RESTORE-PROJECT-008        | `sovrium backup` of a PostgreSQL app says at once when the `psql` of the machine is too old to restore it, and still writes the backup                                                                                                                                | ✅     |
| CLI-RESTORE-PROJECT-009        | The manifest decides which database a backup holds: an archive whose manifest and content disagree, or that holds a dump its manifest does not list, is refused as damaged before anything is written, `--force` included, and honest backups of both kinds come back | ✅     |
| CLI-RESTORE-PROJECT-010        | A restore into PostgreSQL stopped part-way leaves the database as it was, `--force` included, and the same command then succeeds                                                                                                                                      | ✅     |
| CLI-RESTORE-PROJECT-011        | A restore into PostgreSQL gives the same answer whatever the person's own `psql` settings file says                                                                                                                                                                   | ✅     |
| CLI-RESTORE-PROJECT-012        | `sovrium restore` refuses a backup kept in the uploads folder it would replace, by its path or by a link, `--force` included, says to move it out, and changes nothing                                                                                                | ✅     |
| CLI-RESTORE-PROJECT-013        | A backup made by an earlier version comes back whole into the database it was made from, SQLite or PostgreSQL: its rows, its key or the note that the environment held it, its uploads and its project, and the app then starts on it                                 | ✅     |
| CLI-RESTORE-PROJECT-014        | A restore into PostgreSQL works in the server and the database Sovrium itself opens, a database named in the parameters of the address included, whatever server the person's own PostgreSQL settings name, and says which of those settings it does not use          | ✅     |
| CLI-RESTORE-PROJECT-015        | `sovrium backup` of a PostgreSQL app dumps the server and the database Sovrium itself opens, whatever the person's own PostgreSQL settings name, says which it does not use, and refuses in one sentence an address the PostgreSQL programs cannot be given           | ✅     |
| CLI-RESTORE-PROJECT-016        | `sovrium restore` and `sovrium backup` never start a `psql` or a `pg_dump` of the project, a config kept in a subfolder included, whatever `PATH` says: they use the machine's own, or refuse in one sentence when there is no other                                  | ✅     |
| CLI-RESTORE-PROJECT-017        | A restore says that the PostgreSQL database was left as it was only when nothing was kept, and that it may hold a part of the dump otherwise                                                                                                                          | ✅     |
| CLI-RESTORE-PROJECT-018        | `sovrium restore` refuses an uploads folder that is the data directory, holds it or leads to it by a link, with `--force` or without, names `STORAGE_LOCAL_DIRECTORY` and changes nothing                                                                             | ✅     |
| CLI-RESTORE-PROJECT-019        | A backup of an app serving customer organisations comes back with them, on SQLite and on PostgreSQL: the restored app starts, and a member of each signs in, finds her organisation's records and files, and nothing of the other's                                   | ✅     |
| CLI-RESTORE-PROJECT-020        | `sovrium restore` refuses a PostgreSQL server older than 15 before anything changes, whatever database the backup was made from, `--force` included, in one sentence naming the version found and the version needed                                                  | ⏳     |
| CLI-RESTORE-PROJECT-021        | A restore of a PostgreSQL backup says on the error output, before `psql` opens the database, that the backup is SQL and which role and database run it, never a password; a refused restore and a SQLite backup say nothing of it                                     | ✅     |
| CLI-RESTORE-PROJECT-REGRESSION | Every file of the project comes back, and the restore runs none of them                                                                                                                                                                                               | ✅     |

### Proven on SQLite and on PostgreSQL

Every criterion of this story and of the companion one that a database could change is proven on both. These are proven on SQLite alone, because the code is the same up to there:

| Spec ID                 | Why the database changes nothing                                                                                                                                                                                                                                      |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CLI-RESTORE-PROJECT-001 | What is left out is decided by `leaveOutProjectFiles` (`src/application/use-cases/server/restore-programs.ts`), before the database is looked at, and the project files of both kinds are written by the one `writeEntries`                                           |
| CLI-RESTORE-PROJECT-002 | The same two places; the names are judged by `src/domain/kernel/identity/left-out-path.ts`, which knows no database                                                                                                                                                   |
| CLI-RESTORE-PROJECT-012 | `checkArchivePlace` (`src/application/use-cases/server/restore-checks.ts`) reads two paths and runs in `checkTarget`, before the database is looked at                                                                                                                |
| CLI-BACKUP-RESTORE-050  | `checkUploadsFolder` (`src/application/use-cases/server/restore-checks.ts`) runs in the same `checkTarget`. The one case the database changes is a SQLite backup whose uploads go into a PostgreSQL database: nothing is written in the folder, so nothing is refused |
| CLI-BACKUP-RESTORE-051  | `collectStorage` (`src/application/use-cases/server/backup-programs.ts`) lists a local uploads folder without asking which database the app has                                                                                                                       |

`CLI-BACKUP-RESTORE-047` is proven on both: on PostgreSQL the uploads are matched with the records of the database by another part of the code, once the dump is replayed.

### Implementation References

- **E2E Spec**: `specs/cli/commands/restore-project.spec.ts`; the archives of earlier versions and how each was made: `specs/cli/fixtures/earlier-backups/README.md`
- **The restore**: `src/cli/commands/restore.ts`, `src/application/use-cases/server/restore-programs.ts`
- **The files it leaves out**: `src/domain/kernel/identity/left-out-path.ts`, `src/cli/runtime/left-out-notice.ts`
- **The shared files it names**: `src/application/use-cases/server/restore-shared-files.ts`
- **The programs it starts, and what each is given**: `src/infrastructure/process/started-program.ts`, `src/application/use-cases/server/postgres-tools.ts`, `src/cli/runtime/unused-postgres-settings.ts`
- **The address of the database**: `src/infrastructure/database/postgres-address.ts`
- **PostgreSQL**: `src/infrastructure/database/postgres-dump.ts`, `src/infrastructure/database/postgres-replay.ts`, `src/infrastructure/database/postgres-dump-replay.ts`, `src/infrastructure/database/postgres-restore-target.ts`, `src/infrastructure/database/drizzle/postgres-version.ts`, `src/infrastructure/database/psql-ability.ts`, `src/application/use-cases/server/psql-requirement.ts`, `src/application/use-cases/server/restore-cross-dialect.ts`, `src/infrastructure/filesystem/backup-workspace-cross-dialect.ts`, `src/infrastructure/filesystem/backup-workspace-live.ts`
