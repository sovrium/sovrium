# E2E Test Process Cleanup

## Overview

This document explains the automated process cleanup system that prevents zombie Bun processes from accumulating during E2E test execution.

## Problem Statement

When running Playwright E2E tests with parallel execution, each spawned-mode test starts a child Sovrium as the server: `bun run src/cli/index.ts` from source, or the compiled `./sovrium` when `SOVRIUM_E2E_BINARY` is set (every CI shard and the release preflight; [ADR-047](../../architecture/decisions/047-e2e-architecture-in-process-binary-and-gated-ci.md) D3). In-process files spawn nothing (see the last section). Previously, these processes could become zombies if:

- Tests crashed before fixture cleanup
- Test timeouts occurred
- Playwright workers terminated unexpectedly
- Parallel execution created race conditions in cleanup

This led to hundreds of zombie processes consuming 30GB+ RAM and causing system thrashing.

## Solution Architecture

### 1. **Improved `stopServer` Function** (`specs/fixtures/server.ts`)

**Features:**

- Race condition prevention with single-resolve promise
- Timeout properly cleared on early process exit
- SIGTERM followed by SIGKILL fallback (500 ms timeout). For teardown only: a stop whose outcome a
  spec reads goes through `stopServerGracefully` (see "Teardown or graceful stop" below)
- Process tree cleanup (kills parent + all children)
- Global process registry for tracking

**Before:**

```typescript
async function stopServer(serverProcess: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    serverProcess.on('exit', () => resolve()) // ❌ Race condition
    serverProcess.kill('SIGTERM')
    setTimeout(() => {
      if (!serverProcess.killed) {
        serverProcess.kill('SIGKILL')
      }
      resolve() // ❌ Double resolve!
    }, 2000)
  })
}
```

**After:**

```typescript
async function stopServer(serverProcess: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    let resolved = false
    let timeoutId: NodeJS.Timeout | null = null

    const cleanup = () => {
      if (!resolved) {
        resolved = true
        if (timeoutId) clearTimeout(timeoutId)
        activeServerProcesses.delete(serverProcess)
        resolve()
      }
    }

    serverProcess.once('exit', cleanup)

    try {
      serverProcess.kill('SIGTERM')
    } catch (error) {
      cleanup()
      return
    }

    timeoutId = setTimeout(async () => {
      if (!resolved) {
        console.warn(
          `[e2e-fixture] pid ${serverProcess.pid} was still stopping 500ms after SIGTERM — SIGKILL sent`
        )
        try {
          if (serverProcess.pid) {
            await killProcessTree(serverProcess.pid)
          }
          serverProcess.kill('SIGKILL')
        } catch (error) {
          // Process might already be dead
        }
        cleanup()
      }
    }, 500)
  })
}
```

The real implementation additionally returns early for a process that has
ALREADY exited (`exitCode !== null || signalCode !== null`). Re-arming
`once('exit')` on such a child registers a listener that can never fire, so the
grace timer would always elapse and report a bogus "still stopping" against a
process that is already gone.

### 2. **Global Process Registry**

Tracks all spawned processes for emergency cleanup:

```typescript
const activeServerProcesses = new Set<ChildProcess>()

// Register on spawn
activeServerProcesses.add(serverProcess)

// Auto-remove on exit
serverProcess.once('exit', () => {
  activeServerProcesses.delete(serverProcess)
})
```

### 3. **Global Teardown** (`specs/global-teardown.ts`)

Runs once after all workers complete and kills any server this worktree left behind. It does
**not** use `pkill`: it calls the worktree-scoped sweep in `scripts/lib/worktree-scoped-kill.ts`,
which enumerates candidates with `ps`, keeps those whose command line runs the Sovrium CLI in
either shape, resolves each one's cwd, and kills BY PID only those inside
`git rev-parse --show-toplevel`. `SOVRIUM_DISABLE_TEARDOWN_PKILL=1` skips it.

**Both command shapes** (`isSovriumProcessCommand`, unit-tested):

| Shape  | Matches                                                                                                                                                                                                                                                                 |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| source | `bun … src/cli/index.ts`, anchored on `bun` at the head of the command line (a shell or editor merely mentioning the path does not match)                                                                                                                               |
| binary | the EXACT executable path: the worktree's own `./sovrium`, and whatever `SOVRIUM_E2E_BINARY` names, resolved against the root (`sovriumBinaryPaths`). Never a basename: an installed `sovrium` the developer runs from inside the worktree is not the harness's to kill |

A sweep that knew only the source shape would leave every leaked binary server holding its port.

**Why not use the `activeServerProcesses` Set?**

- The Set is worker-local (each Playwright worker has its own process)
- Global teardown runs in the main process where the Set is empty

### 4. **Manual Cleanup Script** (`scripts/dev/kill-zombie-processes.ts`)

Use when tests leave zombie processes **in the worktree you are standing in**:

```bash
bun run test:cleanup                  # sweep THIS worktree
bun run test:cleanup -- --dry-run     # list what would be killed, kill nothing
bun run test:cleanup -- --all         # every bun process + the Docker reap
```

**It is scoped to one worktree, and that is the whole point.** The script
enumerates every Bun process (`ps -A -o pid=,ppid=,args=`), resolves each one's
current working directory (batched `lsof -d cwd` on macOS, `/proc/<pid>/cwd` on
Linux), keeps only those whose cwd is inside `git rev-parse --show-toplevel`,
and kills **by PID**.

A machine-wide `pkill` is refused here because it kills every Bun process the user owns: another
worktree's `bun test` runs, a running `bun run quality`, a preview server. Those deaths surface as
exit 137 with no diagnostic, so the damage reads as a flaky test. `specs/global-teardown.ts` follows
the same scope (see its "Cross-worktree safety" note).

**Fail-SAFE, deliberately the inverse of a drift gate.** A drift check that
cannot decide must fail, because a green gate that never ran is a lie. A
_killer_ that cannot decide must skip, because acting on a wrong guess destroys
another agent's work while missing one leaves a stray process. So an
unresolvable cwd, a process that vanished mid-sweep, and an unsupported platform
all leave the process **alive**, and the report says so rather than staying
silent.

**Docker containers are not reaped by default.** A container carries no worktree
identity — `specs/ci/setup-shared-containers.ts` creates containers that
concurrent runs reuse on purpose — so "is this one mine?" is undecidable from
outside. The reap therefore sits behind `--all`; a default run prints that it skipped.

**The fixture path is scoped too.** `killAllServerProcesses()` in
`specs/fixtures/server.ts` ends with the same worktree-scoped sweep
(`killBunServersInThisWorktree`), not a machine-wide `pkill`.

## Usage

### Automatic Cleanup (Default)

Cleanup happens automatically:

1. **Per-test cleanup** (Playwright fixture): Each test's server process is killed after the test
2. **Global cleanup** (Global teardown): Any remaining processes are killed after all tests complete

```bash
bun test:e2e -- <spec file>     # Cleanup happens automatically
bun test:e2e:domain <dir>       # Cleanup happens automatically
```

### Manual Cleanup

If zombie processes accumulate (e.g., after Ctrl+C during tests):

```bash
# See what would be killed, without killing anything
bun run test:cleanup -- --dry-run

# Kill this worktree's zombie Bun processes
bun run test:cleanup

# Or use the full command
bun run scripts/dev/kill-zombie-processes.ts
```

Start with `--dry-run` when other agents or worktrees may be active: the report
names every process it is leaving alone and why, so a surprise there means the
scope is wrong and is worth reading before anything dies.

### Preventive Cleanup

Run cleanup before starting tests to ensure clean state:

```bash
bun run test:cleanup && bun test:e2e -- <spec file>
```

### Machine-wide Cleanup (`--all`)

`--all` restores the pre-2026-09-06 behaviour: every Bun process the user owns,
regardless of worktree, plus the Docker test-container reap. **It will kill
other worktrees' running test suites and preview servers.** Use it only when
nothing else is running — and prefer `--all --dry-run` first.

```bash
bun run test:cleanup -- --all --dry-run
bun run test:cleanup -- --all
```

## Monitoring

### Check for Zombie Processes

```bash
# Count leftover servers, both shapes (source and the compiled binary)
ps aux | grep -E "bun.*src/cli/index.ts|/sovrium( |$)" | grep -v grep | wc -l

# View them (then `bun run test:cleanup -- --dry-run` to see which are THIS worktree's)
ps aux | grep -E "bun.*src/cli/index.ts|/sovrium( |$)" | grep -v grep

# Check memory usage by Bun
ps aux | awk '{sum[$11]+=$6} END {for (app in sum) printf "%s: %.0f MB\n", app, sum[app]/1024}' | grep bun
```

### Expected Process Count

- **During test execution**: 1-4 processes per worker (depending on `--workers` setting)
- **After test completion**: 0 processes
- **⚠️ Alert threshold**: > 20 processes (indicates cleanup failure)

## Performance Impact

### Before Optimization

- **Zombie processes**: 300+ after full test suite
- **Memory usage**: 33GB (Bun alone)
- **Swap usage**: 46GB / 47GB (98% full)
- **System state**: Thrashing, apps paused

### After Optimization

- **Zombie processes**: 0 after test suite
- **Memory usage**: ~500MB (Bun test execution)
- **Swap usage**: ~700MB / 2GB (35% used)
- **System state**: Normal operation

### Benchmark Results

Test: 7 parallel specs (`--workers=4`)

| Metric              | Before | After  |
| ------------------- | ------ | ------ |
| Zombie processes    | 8      | 0      |
| Memory per process  | ~50MB  | ~50MB  |
| Total leaked memory | 400MB  | 0MB    |
| Cleanup time        | N/A    | <100ms |

## Troubleshooting

### Issue: Zombie processes still accumulating

**Cause**: Global teardown not running (e.g., Ctrl+C during tests)

**Solution**:

```bash
bun run test:cleanup
```

### Issue: "Process might already be dead" warnings

**Cause**: Normal - race condition where process exits between check and kill

**Solution**: Ignore - these warnings are harmless

### Issue: Processes not dying with SIGTERM

**Cause**: Bun process hung or stuck

**Solution**: Automatic - `stopServer` uses SIGKILL fallback after 500 ms, and
emits `[e2e-fixture] pid N was still stopping 500ms after SIGTERM`. One such line is a
server with work left to close, or a loaded machine; one per test means servers
no longer exit on SIGTERM — see "Why the server must exit on SIGTERM" below.

### Issue: Child processes remain after parent killed

**Cause**: Process tree not cleaned up

**Solution**: Automatic - `killProcessTree` kills entire process group

## Temp directories are named `sovrium-…`

CI needs no cleanup: every job gets a new machine. A developer's machine does, and a cleanup matches by
name, so a scratch directory named anything else survives forever. `Temp Directory Prefix Drift`
(`scripts/drift/check-tmp-prefix.ts`, `--skip-tmp-prefix`, ENFORCING, no ignore list) fails any
`mkdtemp`/`mkdtempSync` under `src/`, `scripts/` or `specs/` that creates a directory under the temp root
without the prefix, including one whose name the gate cannot read. Name it at the call:
`mkdtempSync(join(tmpdir(), 'sovrium-<name>-'))`, or a template `` `sovrium-${id}-` ``, and remove it in an
`afterAll` or a `finally`.

## In-process servers have no child to reap

Everything above describes the SPAWNED path: a child Sovrium per boot (source or binary), tracked in `activeServerProcesses`, stopped with SIGTERM and reaped by `globalTeardown` if a run dies.

A file opting into `test.use({ serverMode: 'inprocess' })` (see `docs/architecture/testing-strategy/18-fixture-quick-reference.md`) spawns **no child process at all** — the server is a `Bun.serve()` listener inside the Playwright worker. Three consequences:

- **Nothing to orphan.** There is no detached process group, so a worker that dies takes its servers with it. The leaked-server class this document exists to prevent cannot occur on that path.
- **Nothing for `globalTeardown` to find.** In-process servers are absent from `activeServerProcesses` by construction; the emergency sweep neither sees nor needs them.
- **`stop` is in-process too.** `createStopEffect` disposes cron, drains in-flight requests, stops the AI listeners and flushes telemetry, then the fixture restores `process.env` and removes the temp lock/knowledge dirs. Measured at ~0.2 ms against the spawned path's 6 ms SIGTERM round-trip.

The fixture boots with `silent: true`, which skips `registerLockFileCleanup` — so it also adds **no** `SIGTERM`/`SIGINT`/`SIGUSR1` listeners to the worker. Verified across 35 consecutive boots: listener counts stay at 0. Were `silent` ever dropped, those three handlers would stack once per test in a reused worker.

## Why the server must exit on SIGTERM

Everything above is a **leak guard**. It is not the mechanism by which a test
server stops — that is the server exiting on its own. With no automation run
under way it does so in tens of milliseconds, well inside the grace timer above.
With runs under way it closes them first: 406 to 1,223 ms measured at load 14 to 40.

For a long time it did not. `src/index.ts` installed its shutdown handler
inside `Effect.forkChild(...)` and then returned the server; Effect 4
interrupts a child fiber when its parent completes, so the `process.on(...)`
inside it never ran. Worse, the one handler that WAS installed —
`cleanupLockFileSync` — unlinked the lock file and returned. Registering any
SIGTERM listener cancels Node/Bun's default termination, so the process then
sat there with `Bun.serve()` holding the loop open until something killed it.
Every teardown in the suite burned the full grace timer and ended in SIGKILL.
The same defect made `docker stop` take its full 10 s grace period in
production.

The fix lives in `src/infrastructure/server/lifecycle.ts`
(`installShutdownHandlers`), documented in
[`../runtime/bun.md`](../runtime/bun.md) → "Process lifecycle: SIGTERM/SIGINT".

### Teardown or graceful stop

A server is stopped in one of two ways, and the difference is whether anything
reads what the stop leaves behind.

| Stop                         | Who                                                                                                                                                                        | Contract                                                                                                                                                    |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stopServer(proc)`           | end-of-test teardowns, a failed boot, `cleanup()` of the CLI fixtures, the outgoing server of a plain `startServerWithSchema` swap                                         | SIGTERM, SIGKILL after 500 ms, a warning, never a throw                                                                                                     |
| `stopServerGracefully(proc)` | what a spec asks for: `peer.stop()` and a process group's `stop()`, `startReloadableServer`'s and `startDesktopEngine`'s `stop()`, `stopPreviousFirst` on a spawned server | SIGTERM, then the real exit, waited for up to 6 s (just above the product's own 5 s shutdown watchdog); **throws** if it had to be killed or did not exit 0 |

Never read the database, a file or a mailbox after `stopServer` and call what you
find the result of a graceful stop: a run the killed server was closing is still
`running`, and the spec is red on some machines and green on others.

### Asserting on it from a spec

Use `awaitGracefulExit(proc)` from `specs/fixtures/server.ts` rather than
`stopServer`. The two differ in what SIGKILL MEANS: in `stopServer` it is a
routine fallback that always resolves, because a failing teardown would mask
the assertion the test actually made. In `awaitGracefulExit` it is a leak guard
that **throws** — reaching it means the process did not exit in time, which is
exactly the failure being asserted against. Calling it IS the assertion; the
returned exit code and duration are available for anything further.

### The three regression signals

All three are `console.warn` lines that both the `dot` and `list` reporters
echo live, so a CI job log can simply be counted:

```bash
grep -c '\[e2e-fixture\] pid'                <job-log>   # killed while stopping → see below
grep -c '\[e2e-fixture\] startCliServer retry' <job-log>  # a boot was retried
grep -c '\[e2e-fixture\] dropDatabase retry'   <job-log>  # FORCE alone did not free the DB
```

The first should be close to **0**: a teardown that killed a server still closing
an automation run prints one line, harmlessly. A line for most tests means
servers stopped honouring SIGTERM and the whole suite is paying the grace timer
again. The other two are budgets rather than absolutes: a few retries under CI contention are
expected, but a `dropDatabase retry` rate above ~1 % of tests means one
termination pass belongs back on the first drop attempt.

## Architecture Decisions

### Why a 500 ms timeout?

**Reason**: It bounds a TEARDOWN, after which nothing reads what the server left:
its database is dropped next. An idle server exits in tens of milliseconds and
the timer never fires; one still closing its automation runs may need more than
a second, and waiting for it would only slow the suite. A stop a spec reads the
result of is not a teardown and does not use this value (see "Teardown or
graceful stop").

### Why kill process tree instead of just parent?

**Reason**: Bun might spawn child processes (e.g., TypeScript compiler, esbuild). Killing only parent leaves orphaned children.

### Why SIGKILL in global teardown instead of graceful shutdown?

**Reason**: Global teardown runs after all tests complete. Any remaining server of THIS worktree is definitely a zombie and is force-killed immediately — by PID, never by a `pkill` pattern (see section 3).

### Why not use `process.on('exit')` for cleanup?

**Reason**: Doesn't work reliably with Playwright workers. Global teardown is the correct Playwright API for post-test cleanup.

## Related Documentation

- **Playwright Configuration**: `playwright.config.ts`
- **Test Fixtures**: `specs/fixtures.ts`
- **Global Setup**: `specs/global-setup.ts`
- **Global Teardown**: `specs/global-teardown.ts`
- **Cleanup Script**: `scripts/dev/kill-zombie-processes.ts`

## Future Improvements

Potential enhancements:

1. **Process tracking metrics**: Log process spawn/kill events for debugging
2. **Timeout configuration**: Make SIGKILL timeout configurable per-test
3. **Health check before kill**: Verify process is actually zombie before killing
4. **Resource usage alerts**: Warn if memory/CPU usage exceeds thresholds
5. **Automatic cleanup on test failure**: Kill processes immediately when test fails

## Contributing

When modifying process lifecycle code:

1. **Test with parallel execution**: Use `--workers=4` or higher
2. **Test with intentional failures**: Ensure cleanup works when tests crash
3. **Monitor process count**: Check `ps aux | grep bun` before and after
4. **Verify memory cleanup**: Use Activity Monitor to confirm processes are gone
5. **Test global teardown**: Run full suite and verify zero processes remain

## License

Copyright (c) 2025-2026 ESSENTIAL SERVICES

This source code is licensed under the Business Source License 1.1
found in the LICENSE.md file in the root directory of this source tree.
