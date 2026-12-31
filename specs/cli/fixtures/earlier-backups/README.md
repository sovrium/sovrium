# Backups made by earlier versions

Real archives of one invented app, Atelier Marceau: two clients, one uploaded invoice, a config in
two files. `specs/cli/commands/restore-project.spec.ts` restores each one with today's source, then
starts the app on it.

Each was made on 2026-12-25 by the source of its tag, not by a released binary: the tag's own
`sovrium migrate` created the database, the rows and the upload were added by hand, and the tag's
own `sovrium backup` wrote the archive. Never edit one: an archive that stops restoring is a
finding, and a new file format adds its own file.

| Archive                   | Made by                               | Holds                                                                                                      |
| ------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `v0.31.0-sqlite.tar.gz`   | v0.31.0 on Bun 1.4.2                  | The first archive format, packed in memory (0.31.0 to 0.47.1); the key as a file                           |
| `v0.31.0-postgres.tar.gz` | v0.31.0 on Bun 1.4.2, `pg_dump` 16.16 | The same with a dump; the key was in the environment                                                       |
| `v0.48.0-sqlite.tar.gz`   | v0.48.0 on Bun 1.4.5                  | The archive streamed from disk (since 0.48.0), the uploads folder's store mark; the key in the environment |
| `v0.48.0-postgres.tar.gz` | v0.48.0 on Bun 1.4.5, `pg_dump` 16.16 | The same with a dump; the key as a file                                                                    |
| `v0.51.0-sqlite.tar.gz`   | v0.51.0 on Bun 1.5.0                  | A file read from a shared folder (since 0.51.0); the key in the environment                                |
| `v0.51.0-postgres.tar.gz` | v0.51.0 on Bun 1.5.0, `pg_dump` 16.16 | The same with a dump; the key as a file                                                                    |

No value in them is a secret. The key is `ab` thirty-two times, the store mark and the key of the
dump's `\restrict` line are invented, and the one key pair the server makes for itself
(`system.notification_signing_key`) was removed before the backup.
