# Multi-Process and Reload Fixtures

Three E2E fixtures reach behaviour the ordinary `startServerWithSchema` boot cannot:

| Fixture                 | Module                            | What it boots                                                                                       | Cost per test                                     |
| ----------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `startProcessGroup`     | `specs/fixtures/process-group.ts` | 2 or more spawned engine processes of one app over ONE PostgreSQL database, each on its own port    | one full boot **per process**, booted one by one  |
| `startReloadableServer` | `specs/fixtures/config-reload.ts` | one spawned `sovrium start <file> --watch`, the app written to a temporary `app.json`               | one boot, plus one reload per `reloadSchema` call |
| `startPeerServer`       | `specs/fixtures/peer-server.ts`   | ONE more spawned process beside the server `startServerWithSchema` runs, on its PostgreSQL database | one boot per peer, when the spec asks for it      |

The pure half of the first two (the PostgreSQL-only rule, the `eventually` polling helper and the
atomic write) is `specs/fixtures/process-group-core.ts`; the peer's refusals and its environment
are `specs/fixtures/peer-server-core.ts`. Both are unit-tested beside their module. The process
group and the peer spawn through one helper (`specs/fixtures/engine-process.ts`), so a process is
addressed the same way in both. Each fixture has a harness self-test under
`specs/fixtures/self-test/`, which runs in CI with the `@regression` tier.

## When to use them

Use `startProcessGroup` **only** when the assertion is about two processes sharing one database:

- something must happen ONCE although two processes could each do it (a trigger fired once, a
  durable run claimed once, a schedule fired once);
- a limit counted against the database must hold across processes (a daily budget, a rate limit);
- a process crashes between two steps and another must pick up or refuse the work (`crash()` sends
  SIGKILL by PID, so no shutdown hook runs);
- a session, a cache invalidation or a realtime event minted by one process must be honoured by
  another.

Use `startPeerServer` **only** when the spec needs the SAME server alone, then beside a second one,
then alone again: what a server does while another runs on its database, and what it does once the
other has stopped (a second container, the old and the new process while a deployment rolls). It
is a fixture of the suite's ordinary `test` (no separate import), because the first server is an
ordinary `startServerWithSchema` boot with its seeded data, its signed-in page and its
`executeQuery`. A spec that only needs two processes from the start uses `startProcessGroup`.
Contract: [18 — Fixture Quick Reference](./18-fixture-quick-reference.md).

Use `startReloadableServer` **only** when the assertion is about what a configuration change does to
a RUNNING instance:

- access or behaviour that must change on reload (a page password rotated, a permission withdrawn);
- a value the reload must refuse while the previous config keeps serving;
- state that must survive a reload (a counter, a session, a queue).

Everything else stays on `startServerWithSchema`. A two-process spec boots twice for every test and
the boots are sequential (the second waits for the first's health answer so migrations never race),
so a file of ten such tests pays twenty boots. Write one `@regression` test per behaviour with
`test.step`s, not one test per clause.

## `startProcessGroup`

```typescript
import { expect } from '@/specs/fixtures'
import { test } from '@/specs/fixtures/process-group'
import { eventually } from '@/specs/fixtures/process-group-core'

test(
  'B reads what A wrote',
  { tag: ['@regression', '@domain:tables'] },
  async ({ startProcessGroup, request }) => {
    const {
      processes: [a, b],
    } = await startProcessGroup(app) // count: 2 by default
    // write through a…
    const seen = await eventually(() => readThrough(b!), {
      description: 'process B lists the record A created',
      until: (rows) => rows.length === 1,
    })
    expect(seen[0]).toMatchObject({ title: 'x' })
  }
)
```

| Option                 | Meaning                                                                                                                                                                            |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `count` / `processes`  | how many processes (2 to 26); `processes[i].env` is merged over `env` for process `i` only, and `processes[i].app` replaces the group's config for that process (a rolling deploy) |
| `env`                  | environment for every process; `DATABASE_URL` is refused (the group owns it)                                                                                                       |
| `adminBootstrap`       | seeds the first admin, on the FIRST process's boot only                                                                                                                            |
| `authPolicy`           | the harness sign-up policy, as `startServerWithSchema`'s                                                                                                                           |
| `useStorage` / `useAi` | MinIO and the AI mock, on by default like every spawned server                                                                                                                     |
| `runtime`              | overrides the test's `serverRuntime` pin                                                                                                                                           |

The group also has `addProcess(spec?)`, which boots one more process on the same database when it is
called: the "next boot" after a `crash()`. Each `EngineProcess` exposes `name` (`A`, `B`…), `url`, `port`, `pid`, `output()`, `running()`,
`stop()` (SIGTERM by PID, then the real exit; it throws if the process had to be killed or did not
exit 0) and `crash()` (SIGKILL by PID, awaited). The group's database
is recorded on the test like `startServerWithSchema`'s, so `executeQuery` reads the same rows; a
database `executeQuery` provisioned BEFORE the boot is reused, which is how a spec seeds rows both
processes then see. Do not combine it with `startServerWithSchema` in one test.

**Refusals.** A SQLite engine, a missing PostgreSQL container or an unknown scheme fails before
anything is spawned: two processes share state only through PostgreSQL (ADR-065 D2), and two
default-SQLite processes would each have their own file, making every cross-process assertion false
for a reason unrelated to the code.

**Process roles.** The engine on `main` has none yet, so every process is a full one. When ADR-065's
roles land, a spec passes the role per process in `processes[i].env` (`SOVRIUM_PROCESS_ROLE`), and readiness gains the live
`worker` row ADR-065 D8 describes.

**`eventually`, not `expect.poll`.** It returns the accepted value, treats a throwing probe as "not
yet" (process B may be mid-restart), and fails naming the last value and the last error seen.

## `startReloadableServer`

```typescript
import { test } from '@/specs/fixtures/config-reload'

test(
  'the gate closes on reload',
  { tag: ['@regression', '@domain:pages'] },
  async ({ startReloadableServer, request }) => {
    const server = await startReloadableServer(appWithPassword('first-password-long'))
    await server.reloadSchema(appWithPassword('second-password-long')) // resolves once it SERVES
    await server.expectReloadRefused(appWithPassword('short'), '12 characters')
  }
)
```

- `reloadSchema(app)` writes the file atomically (temporary sibling, then rename), waits for a NEW
  verdict in `<SOVRIUM_LOCK_DIR>/status.json` (`lastReload.at` and `seq` both moved), fails unless the
  outcome is `success`, then waits for a live response's `X-Sovrium-Config` to equal the hash the
  file names. It returns `{ configHash, kind, durationMs }`; `kind` is `hot` or `restart`.
- `expectReloadRefused(app, message)` writes the file, waits for the verdict, and passes only when
  the outcome is `kept` or `rolled-back`, `message` (substring or RegExp) appears in the published
  findings or in the journal printed since the save, and a live response still carries the previous
  hash. An accepted save, a `down` server or another message fails it.
- A byte-identical save throws at once: the watcher treats it as a no-op and publishes no verdict.
- `databaseEngine: 'sqlite'` boots on a per-test SQLite file instead of the default PostgreSQL
  database.

It never waits on a `[watch] …` log line: for a `.ts` root that line is printed while Bun's module
cache still serves the old graph (`specs/cli/starting-server/watch-config-graph.spec.ts`), so the
status file and the response header are the two channels it trusts.

## Combining them

Each module exports its own `test`. A spec needing both merges them:

```typescript
import { mergeTests } from '@playwright/test'
import { test as groupTest } from '@/specs/fixtures/process-group'
import { test as reloadTest } from '@/specs/fixtures/config-reload'

const test = mergeTests(groupTest, reloadTest)
```

A reload across TWO processes (each process watching its own copy of the file) is not built: no
specified behaviour needs it yet. Two processes are reloaded today by restarting them, which
`stop()` followed by a new group covers.
