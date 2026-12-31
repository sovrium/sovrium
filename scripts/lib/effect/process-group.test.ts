/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import { CommandServiceLive, spawn } from './command-service'
import { isGroupAlive, PROCESS_GROUPS_SUPPORTED, signalGroup } from './process-group'

/**
 * Signalling only the direct child — the `bun`/`bunx` wrapper — leaves the
 * `node` grandchild re-parented to launchd and running. Every test here
 * therefore asserts on a GRANDCHILD, because an assertion on the direct child
 * passes while the grandchild leaks.
 */

const WORKDIR = mkdtempSync(join(tmpdir(), 'sovrium-process-group-'))
afterAll(() => rmSync(WORKDIR, { recursive: true, force: true }))

/**
 * The parent scripts below live in {@link WORKDIR}, never beside this file.
 * Written into `scripts/lib/effect/`, each was a `.ts` file inside the tree the
 * layout drift checks walk, and a parallel run of those checks listed it and
 * then read it after this test had removed it: ENOENT, a red gate owned by
 * nobody. Outside the checkout a bare `effect/Effect` cannot resolve, so the
 * scripts import it by the absolute path it resolves to from here, the same
 * file `command-service.ts` loads, hence the same module instance.
 */
const EFFECT_MODULE = Bun.resolveSync('effect/Effect', import.meta.dir)

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const awaitPid = async (pidFile: string): Promise<number> => {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (existsSync(pidFile)) {
      const raw = readFileSync(pidFile, 'utf8').trim()
      if (raw.length > 0) return Number(raw)
    }
    await Bun.sleep(25)
  }
  throw new Error(`grandchild never wrote its PID to ${pidFile}`)
}

/** Wait for a readiness marker a fixture writes once it is in its steady state. */
const awaitFile = async (file: string): Promise<void> => {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (existsSync(file)) return
    await Bun.sleep(25)
  }
  throw new Error(`fixture never wrote its readiness marker ${file}`)
}

const awaitDeath = async (pid: number, budgetMs: number): Promise<boolean> => {
  const deadline = Date.now() + budgetMs
  while (Date.now() < deadline) {
    if (!isAlive(pid)) return true
    await Bun.sleep(25)
  }
  return !isAlive(pid)
}

/** Kill a survivor BY PID so a failing test never leaks a ten-minute sleep. */
const reap = (pid: number): void => {
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    // Already gone, which is the passing case.
  }
}

/**
 * `sh` backgrounds a `sleep`, records the sleep's PID, and waits on it. On
 * SIGTERM `sh` dies at once (default disposition) while the `sleep` keeps
 * running — the same shape as a `bunx` wrapper over a `node` tool.
 */
const shellWithGrandchild = (pidFile: string, sleepBody = 'sleep 600'): readonly string[] => [
  '/bin/sh',
  '-c',
  `${sleepBody} & echo $! > ${JSON.stringify(pidFile)}; wait`,
]

const run = <A, E>(effect: Effect.Effect<A, E, never>) => Effect.runPromise(Effect.result(effect))

describe.skipIf(!PROCESS_GROUPS_SUPPORTED)('CommandService — the WHOLE tree is terminated', () => {
  test('a timed-out step leaves no surviving grandchild', async () => {
    const pidFile = join(WORKDIR, 'timeout.pid')
    const started = run(
      spawn(shellWithGrandchild(pidFile), { timeout: 500, killGraceMs: 200 }).pipe(
        Effect.provide(CommandServiceLive)
      )
    )
    const grandchild = await awaitPid(pidFile)
    expect(isAlive(grandchild)).toBe(true)

    const result = await started
    expect(result._tag).toBe('Failure')
    if (result._tag === 'Failure') expect(result.failure._tag).toBe('CommandTimeoutError')

    const died = await awaitDeath(grandchild, 5000)
    reap(grandchild)
    expect(died).toBe(true)
  }, 20_000)

  test('a grandchild that IGNORES SIGTERM is SIGKILLed once the grace elapses', async () => {
    const pidFile = join(WORKDIR, 'stubborn.pid')
    // `trap '' TERM` in a subshell makes the backgrounded sleep's ancestor
    // ignore SIGTERM, and the ignored disposition is inherited across exec.
    const started = run(
      spawn(shellWithGrandchild(pidFile, "(trap '' TERM; exec sleep 600)"), {
        timeout: 500,
        killGraceMs: 300,
      }).pipe(Effect.provide(CommandServiceLive))
    )
    const grandchild = await awaitPid(pidFile)
    await started

    const died = await awaitDeath(grandchild, 5000)
    reap(grandchild)
    expect(died).toBe(true)
  }, 20_000)

  test('interrupting the fiber (an early abort of the run) kills the grandchild', async () => {
    const pidFile = join(WORKDIR, 'interrupt.pid')
    const fiber = await Effect.runPromise(
      Effect.forkDetach(
        spawn(shellWithGrandchild(pidFile), { timeout: 60_000, killGraceMs: 200 }).pipe(
          Effect.provide(CommandServiceLive),
          Effect.result
        )
      )
    )
    const grandchild = await awaitPid(pidFile)
    expect(isAlive(grandchild)).toBe(true)

    await Effect.runPromise(Fiber.interrupt(fiber))

    const died = await awaitDeath(grandchild, 5000)
    reap(grandchild)
    expect(died).toBe(true)
  }, 20_000)

  test('Ctrl-C on the parent script reaches the grandchild, and the parent exits 130', async () => {
    const pidFile = join(WORKDIR, 'sigint.pid')
    const readyFile = join(WORKDIR, 'sigint.ready')
    // The probe is sent only once the whole tree is in its steady state: a ^C must
    // not land in a start-up window rather than on the tree under test:
    //   - the parent's SIGINT listener is registered synchronously by
    //     `trackGroup`, but Bun arms the OS handler a turn later; a ^C in that
    //     gap takes the default disposition, the parent dies at once with 130
    //     and the group is never signalled. So the parent writes `readyFile`
    //     one event-loop turn after the grandchild's PID exists. It keys on the
    //     PID, never on `process.listenerCount('SIGINT')`: a parent with no
    //     listener at all must still reach the probe and fail on the surviving
    //     grandchild, not on a readiness timeout.
    //   - between writing the PID and blocking in `wait`, `sh` still has the
    //     default SIGINT disposition, so a ^C there would kill it, fail the step
    //     and exit the parent 1 before the grace timer. `trap '' INT` makes `sh`
    //     ignore it from the first line, which is the state it is in once it is
    //     waiting. The backgrounded sleep ignores SIGINT either way (an
    //     asynchronous list in a non-interactive shell), so it still dies only if
    //     the service escalates the forwarded ^C to the group's SIGKILL.
    // The parent has NO SIGINT handler of its own, like most scripts here. The child
    // is in its own session, so the terminal's ^C would not reach it: the service has
    // to forward it.
    const parentSource = [
      `import * as Effect from ${JSON.stringify(EFFECT_MODULE)}`,
      `import { CommandServiceLive, spawn } from ${JSON.stringify(join(import.meta.dir, 'command-service.ts'))}`,
      `import { existsSync } from 'node:fs'`,
      `const ready = setInterval(() => { if (existsSync(${JSON.stringify(pidFile)})) { clearInterval(ready); setTimeout(() => Bun.write(${JSON.stringify(readyFile)}, 'ready'), 0) } }, 10)`,
      `await Effect.runPromise(spawn(${JSON.stringify(shellWithGrandchild(pidFile, "trap '' INT; sleep 600"))}, { timeout: 60_000 }).pipe(Effect.provide(CommandServiceLive)))`,
    ].join('\n')
    const parentFile = join(WORKDIR, 'process-group-parent.ts')
    await Bun.write(parentFile, parentSource)
    try {
      const parent = Bun.spawn(['bun', parentFile], { stdout: 'ignore', stderr: 'pipe' })
      const grandchild = await awaitPid(pidFile)
      await awaitFile(readyFile)
      expect(isAlive(grandchild)).toBe(true)

      parent.kill('SIGINT')
      // The parent exits after the service's 2 s forwarding grace. 20 s is ten
      // times that, so a loaded machine is not mistaken for a parent that
      // ignored the ^C, and the failure names the cause instead of tripping the
      // test's own timeout.
      const exitCode = await Promise.race([
        parent.exited,
        Bun.sleep(20_000).then(() => 'parent still running 20 s after Ctrl-C'),
      ])

      const died = await awaitDeath(grandchild, 5000)
      reap(grandchild)
      parent.kill('SIGKILL')
      expect(died).toBe(true)
      expect(exitCode).toBe(130)
    } finally {
      rmSync(parentFile, { force: true })
    }
  }, 60_000)

  test('a parent that exits abruptly mid-step takes the tree with it', async () => {
    const pidFile = join(WORKDIR, 'exit.pid')
    // `process.exit` closes no Effect scope, so no release runs: only the
    // service's exit hook stands between this and a leak.
    const parentSource = [
      `import * as Effect from ${JSON.stringify(EFFECT_MODULE)}`,
      `import { CommandServiceLive, spawn } from ${JSON.stringify(join(import.meta.dir, 'command-service.ts'))}`,
      `setTimeout(() => process.exit(3), 400)`,
      `await Effect.runPromise(spawn(${JSON.stringify(shellWithGrandchild(pidFile))}, { timeout: 60_000 }).pipe(Effect.provide(CommandServiceLive)))`,
    ].join('\n')
    const parentFile = join(WORKDIR, 'process-group-exit.ts')
    await Bun.write(parentFile, parentSource)
    try {
      const parent = Bun.spawn(['bun', parentFile], { stdout: 'ignore', stderr: 'pipe' })
      const grandchild = await awaitPid(pidFile)
      expect(await parent.exited).toBe(3)

      const died = await awaitDeath(grandchild, 5000)
      reap(grandchild)
      expect(died).toBe(true)
    } finally {
      rmSync(parentFile, { force: true })
    }
  }, 30_000)

  test('a step that exits cleanly still runs to completion', async () => {
    const result = await run(
      spawn(['/bin/sh', '-c', 'echo done'], { timeout: 5000 }).pipe(
        Effect.provide(CommandServiceLive)
      )
    )
    expect(result._tag).toBe('Success')
    if (result._tag === 'Success') expect(result.success.stdout.trim()).toBe('done')
  }, 20_000)
})

describe.skipIf(!PROCESS_GROUPS_SUPPORTED)('process-group primitives', () => {
  test('signalGroup and isGroupAlive address the group, not one PID', async () => {
    const pidFile = join(WORKDIR, 'primitive.pid')
    const leader = Bun.spawn([...shellWithGrandchild(pidFile)], { detached: true })
    const grandchild = await awaitPid(pidFile)
    expect(isGroupAlive(leader.pid)).toBe(true)

    expect(signalGroup(leader.pid, 'SIGKILL')).toBe(true)
    await leader.exited

    const died = await awaitDeath(grandchild, 5000)
    reap(grandchild)
    expect(died).toBe(true)
    expect(isGroupAlive(leader.pid)).toBe(false)
    // Signalling a group that no longer exists reports it rather than throwing.
    expect(signalGroup(leader.pid, 'SIGTERM')).toBe(false)
  }, 20_000)
})
