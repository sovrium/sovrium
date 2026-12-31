# `sovrium seed --app` — Seed a Hosted App From the Terminal

> **Feature Area**: CLI - Seeding
> **Command**: `sovrium seed --app <slug> | --remote [--mode if-empty|upsert|replace] [--table <name>] [--today <YYYY-MM-DD>] [--dry-run] [--yes] [--confirm <slug>] [--host <url>]`
> **Source**: `src/cli/commands/seed.ts` (remote branch), shared sign-in and app resolution `src/cli/commands/cloud-session.ts` and `src/cli/commands/cloud-app-lookup.ts`, polling as `src/cli/commands/deploy-follow.ts` does it
> **API Routes** (on the cloud): `POST /api/automations/seed/webhook`, `GET /api/tables/seed_runs/records/{id}`
> **Wire contract**: `seedRunRequestSchema`, `seedRunResponseSchema`, `seedRunRefusalSchema`, `seedRunRecordFieldsSchema`, `seedReportSchema` in `src/domain/models/api/automations/cloud/seed-run.ts`
> **Host side**: `instance/seed` (`US-AUTOMATIONS-ACTIONS-INSTANCE-SEED`)
> **E2E Specs**: `specs/cli/commands/seed-remote.spec.ts` (stub cloud: `specs/cli/commands/fixtures/cloud-intake.ts`)
> **Decision**: DEC-495
> **Local command**: [`sovrium seed`](seed.md) (`US-CLI-COMMANDS-SEED`)
> **Status**: `[x]` Complete

---

## US-CLI-COMMANDS-SEED-REMOTE: Seed my hosted app with the data I deployed

**As a** developer whose app is hosted on a Sovrium Cloud,
**I want to** run `sovrium seed --app <slug>` and see my hosted app filled from the seed files I deployed with it,
**so that** a fresh production or demo app opens on real-looking data without anyone signing in to type records, and without my automations firing for every row.

### Why the rows never travel over HTTP

`sovrium seed` is silent by design: it sends no table webhook and starts no record automation. Replaying rows through the hosted app's REST API would do both, for every row, on every reset — the customer's automations would fire on demo data. So the command never sends a row. The seed data is the `seed/` folder of the bundle the app **runs** — `sovrium bundle` packs it, the bundle is signed and versioned, and to change the data you deploy. The machine hosting the app loads it with the engine's own seeder, as the app's own system user (`instance/seed`).

Comparable platforms split the same way: Heroku runs a release-phase or one-off dyno command on the platform (`heroku run rails db:seed`), Fly runs `fly ssh console -C` or a release command on the machine, Supabase seeds from a file of the project (`supabase db reset` runs `seed.sql` on the linked database), and none of them replays rows through the application's public API. What none of them does is take a backup on their own before a destructive seed; `replace` does.

### Behavior

1. **A remote target only when one is named.** A plain `sovrium seed` always seeds this machine's database, even in a project `sovrium deploy` linked to an app — the local seed is the developer's daily loop and stays the default. A hosted app is targeted only by:
   - `--app <slug>`, which names it — no config is needed at all;
   - `--remote`, which takes the app from the project's link file `<config directory>/.sovrium/cloud.json`, written by `sovrium deploy`, when its `host` is the signed-in cloud. With no link file, or one written for another cloud, `--remote` is refused before anything is sent, saying the project is not linked to an app on that cloud and pointing at `--app <slug>` or a first `sovrium deploy`.

   `--app` wins over `--remote`. There is no `--local` flag: without either, the run is local. The address is never derived from the config `name`.

2. **No local database.** When a remote target is named, nothing is migrated, opened or written on this machine: not a SQLite file, not a `DATABASE_URL`.
3. **Signed in first.** As `deploy`: no sign-in for the host ends the command with exit `1` and `Run \`sovrium login\` first`, and nothing is sent.
4. **Confirmation.**
   - `if-empty` and `upsert`: a terminal asks `Seed <slug> on <host> (mode <mode>)? [y/N]`; without a terminal, `--yes` is required, and without it nothing is sent.
   - `replace`: a terminal asks the developer to type the app address; anything else ends the command. Without a terminal, `--yes --confirm <slug>` is required, and a `--confirm` that is not the app's address is refused naming the address it expected. The request carries the address as `confirm`, and the cloud refuses a `replace` without it, so a client that skipped its prompt still cannot destroy rows.
   - `--dry-run` writes nothing and needs no confirmation.
5. **The request.** `POST <host>/api/automations/seed/webhook` with the key: `{ app, mode, tables?, today?, dryRun?, confirm? }` — `--table` (repeatable) becomes `tables`, `--today` becomes `today`. The cloud answers `201 { seedRunId, status, deploymentId }`.
6. **The cloud's refusals**, printed as the cloud wrote them, exit `1`, nothing recorded:
   - `404 unknown-app` — the command prints `No app <slug> on your account at <host>.`
   - `409 no-live-deployment` — the app has never gone live; there is no release to seed from.
   - `422 no-seed` — the bundle the app runs has no `seed/` folder.
   - A `404` with no `unknown-app` body is a cloud older than the seed intake: `This cloud cannot seed hosted apps yet (<host>).`
7. **Waiting.** The command reads `GET <host>/api/tables/seed_runs/records/<seedRunId>` every 2 seconds, for up to 10 minutes, and prints each state the run enters: `queued → running → done`. For a `replace`, once the host records the backup it took before deleting anything, the command prints `Backup taken: <backup_key>` — the key the cloud's ordinary restore reads.
8. **The result.** `done` prints the report's `lines` exactly as the local command prints them, then exits `0`. `failed` prints the run's `error` as the host wrote it and exits `1`. An `upsert` on a table with no merge key is refused on the host with the same message the local command prints, so the command never guesses a merge column.
9. **`--dry-run`** prints the plan the host computed against the app's real data — the tables it would write and how many rows, and the tables it would skip because they already hold rows — under the same `Dry run — nothing was written.` header as the local command.

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                     | Status |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-SEED-REMOTE-001        | `sovrium seed --app <slug> --yes` seeds the hosted app from its live deployment, prints the host's report, and opens no local database        | ✅     |
| CLI-SEED-REMOTE-002        | `--remote` in a project linked to an app seeds that hosted app with no `--app`, and opens no local database                                   | ✅     |
| CLI-SEED-REMOTE-003        | Without a terminal, a seed of a hosted app is not sent unless `--yes` is given                                                                | ✅     |
| CLI-SEED-REMOTE-004        | `--dry-run` prints the plan the host computed, skipping the tables that already hold rows, and needs no confirmation                          | ✅     |
| CLI-SEED-REMOTE-005        | Without a terminal, a replace is sent only with `--yes --confirm <slug>` naming the app, and a confirmation naming another address is refused | ✅     |
| CLI-SEED-REMOTE-006        | A replace prints the backup the host took before deleting anything, then the result                                                           | ✅     |
| CLI-SEED-REMOTE-007        | An upsert the host's seeder refuses for want of a merge key prints the seeder's message and exits 1                                           | ✅     |
| CLI-SEED-REMOTE-008        | An app with no live deployment is refused with the cloud's message, and no seed run is recorded                                               | ✅     |
| CLI-SEED-REMOTE-009        | An app whose live bundle has no seed folder is refused with the cloud's message, and no seed run is recorded                                  | ✅     |
| CLI-SEED-REMOTE-010        | An address that is not one of the developer's apps is refused naming the address and the cloud                                                | ✅     |
| CLI-SEED-REMOTE-011        | `--table` and `--today` travel to the host with the seed run                                                                                  | ✅     |
| CLI-SEED-REMOTE-012        | Against a cloud with no seed intake, the command says the cloud cannot seed hosted apps yet and exits 1                                       | ✅     |
| CLI-SEED-REMOTE-013        | Without a sign-in for the cloud, a seed of a hosted app tells the developer to sign in and sends nothing                                      | ✅     |
| CLI-SEED-REMOTE-014        | In a linked project, a plain `sovrium seed` seeds the local database and sends nothing to the cloud                                           | ✅     |
| CLI-SEED-REMOTE-015        | `--remote` in a project with no link for the signed-in cloud is refused and sends nothing                                                     | ✅     |
| CLI-SEED-REMOTE-REGRESSION | A developer seeds a hosted app, previews a replace, replaces it after a backup, and every refusal holds                                       | ✅     |

### Implementation References

- Remote branch of `src/cli/commands/seed.ts`: chosen before `requireApp` and `applyDatabaseMigrations`, so a remote run never reaches the database layer.
- App resolution: `--app`, else `--remote` with the link file read as `src/cli/commands/cloud-app-lookup.ts` reads it, else local; never the derived-name step.
- Sign-in and transport: `src/cli/commands/cloud-session.ts`; network rules as `US-CLI-COMMANDS-DEPLOY` (`withFetchTimeout`, the outbound guard, `SOVRIUM_DISABLE_NETWORK`).
- Waiting: the polling loop of `src/cli/commands/deploy-follow.ts`, over `seed_runs`.
- Report printing: the `report` document of `src/cli/commands/seed.ts`, fed the run's `lines`.
- Flags: `--app`, `--remote`, `--yes`, `--confirm` and `--host` are in `src/cli/runtime/flag-vocabulary.ts`.
