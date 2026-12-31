/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from 'bun:test'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Schedule from 'effect/Schedule'
import {
  CommandService,
  CommandServiceLive,
  DEFAULT_KILL_GRACE_MS,
  DEFAULT_RETRY_SCHEDULE,
  spawn,
  start,
} from './command-service'
import type { CommandError, CommandOptions } from './command-service'

/**
 * Most tests here start a real process.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(30_000)

/**
 * A tagged failure, not a global `Error`.
 *
 * Untagged `Error` values merge indistinguishably in the failure channel, so a
 * harness that accidentally caught SOMEONE ELSE'S error would still count
 * attempts and still pass. The tag makes the only failure this probe can
 * observe the one it deliberately raised.
 */
class ProbeFailure extends Data.TaggedError('ProbeFailure')<{ readonly message: string }> {}

/**
 * The default retry schedule, pinned by ATTEMPT COUNT.
 *
 * `recurs(N)` means N RETRIES, so `Schedule.recurs(1)` under the comment "No
 * retry by default" is one silent retry that reads as correct at a glance. Only
 * a count tells the two apart.
 *
 * Every command routed through this service belongs to a quality gate, where a
 * failure that passes on the second attempt is the signal, not the noise. These
 * tests assert the observable number of attempts, so a future edit back to
 * `recurs(1)` — or to any tolerant schedule adopted as a DEFAULT rather than at
 * a named call site — fails here instead of quietly halving the pipeline's
 * sensitivity to flake.
 */
const countAttempts = async (
  schedule: Schedule.Schedule<unknown, unknown, never>
): Promise<number> => {
  const attempts: Array<true> = []
  const failing = Effect.suspend(() => {
    attempts.push(true)
    return Effect.fail(new ProbeFailure({ message: 'boom' }))
  })

  await Effect.runPromise(Effect.result(failing.pipe(Effect.retry(schedule))))

  return attempts.length
}

describe('CommandService default retry schedule', () => {
  test('runs the command EXACTLY ONCE — the documented "no retry"', async () => {
    expect(await countAttempts(DEFAULT_RETRY_SCHEDULE)).toBe(1)
  })

  test('POSITIVE CONTROL: a retrying schedule really does retry', async () => {
    // Without this, a broken harness that never invokes the effect would report
    // "1 attempt" and pass the assertion above for entirely the wrong reason.
    expect(await countAttempts(Schedule.recurs(3))).toBe(4)
  })

  test('Schedule.recurs(1) is TWO attempts, not none', async () => {
    // A shorter grace than the default, to show what it costs.
    expect(await countAttempts(Schedule.recurs(1))).toBe(2)
  })
})

// =============================================================================
// Live process harness
// =============================================================================

const WORKDIR = mkdtempSync(join(tmpdir(), 'sovrium-command-service-'))

afterAll(() => {
  rmSync(WORKDIR, { recursive: true, force: true })
})

/** Run an Effect over the live service and return its `Result`. */
const run = <A, E extends CommandError | ProbeFailure = CommandError>(
  effect: Effect.Effect<A, E, CommandService>
) => Effect.runPromise(Effect.result(effect.pipe(Effect.provide(CommandServiceLive))))

/**
 * A child that records its own PID before doing anything else.
 *
 * The PID file is the only way a test can answer "is the child still running?"
 * after the Effect has been abandoned: the service deliberately never returns a
 * handle to a process it owns.
 */
const pidRecordingChild = (pidFile: string, body: string): readonly string[] => [
  'bun',
  '-e',
  `await Bun.write(${JSON.stringify(pidFile)}, String(process.pid)); ${body}`,
]

/**
 * A child body that runs until it is killed. A pending timer, not a bare
 * `await new Promise(() => {})`: since Bun 1.5.0 a top-level await that nothing
 * can settle exits the process with code 13 at once, so that child would be
 * dead before the test could time it out, interrupt it or ignore SIGTERM.
 */
const STAY_ALIVE = 'setInterval(() => {}, 1 << 30); await new Promise(() => {})'

/** Wait until the child has written its PID, then return it. */
const awaitPid = async (pidFile: string): Promise<number> => {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (existsSync(pidFile)) {
      const raw = readFileSync(pidFile, 'utf8').trim()
      if (raw.length > 0) return Number(raw)
    }
    await Bun.sleep(25)
  }
  throw new Error(`child never wrote its PID to ${pidFile}`)
}

/**
 * Whether a PID is still live.
 *
 * `process.kill(pid, 0)` sends no signal; it only asks the kernel whether the
 * process exists and is signallable. A dead PID throws ESRCH.
 */
const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Poll until the PID is gone, or give up. Reaping is not instantaneous. */
const awaitDeath = async (pid: number, budgetMs: number): Promise<boolean> => {
  const deadline = Date.now() + budgetMs
  while (Date.now() < deadline) {
    if (!isAlive(pid)) return true
    await Bun.sleep(25)
  }
  return !isAlive(pid)
}

describe('CommandService.spawn — exit codes', () => {
  test('a clean exit returns the captured stdout and exit code 0', async () => {
    const result = await run(spawn(['bun', '-e', 'console.log("hello")']))

    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') return
    expect(result.success.exitCode).toBe(0)
    expect(result.success.stdout.trim()).toBe('hello')
  })

  test('a non-zero exit fails with CommandFailedError carrying BOTH streams', async () => {
    const result = await run(
      spawn(['bun', '-e', 'console.log("out"); console.error("err"); process.exit(3)'])
    )

    expect(result._tag).toBe('Failure')
    if (result._tag !== 'Failure') return
    expect(result.failure._tag).toBe('CommandFailedError')
    if (result.failure._tag !== 'CommandFailedError') return
    expect(result.failure.exitCode).toBe(3)
    expect(result.failure.stdout.trim()).toBe('out')
    expect(result.failure.stderr.trim()).toBe('err')
  })

  test('throwOnError:false turns a non-zero exit into a value, not a failure', async () => {
    const result = await run(spawn(['bun', '-e', 'process.exit(7)'], { throwOnError: false }))

    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') return
    expect(result.success.exitCode).toBe(7)
  })
})

describe('CommandOptions.env — no env is the parent’s, with lazy fetch off', () => {
  /** What the child sees: a variable of ours, and the lazy-fetch switch. */
  const PROBE = 'COMMAND_SERVICE_ENV_PROBE'
  const PRINT = ['/bin/sh', '-c', `echo "$${PROBE}:$GIT_NO_LAZY_FETCH"`] as const
  const saved = process.env['GIT_NO_LAZY_FETCH']

  beforeEach(() => {
    process.env[PROBE] = 'inherited'
    delete process.env['GIT_NO_LAZY_FETCH']
  })
  afterEach(() => {
    delete process.env[PROBE]
    if (saved === undefined) delete process.env['GIT_NO_LAZY_FETCH']
    else process.env['GIT_NO_LAZY_FETCH'] = saved
  })

  const stdoutOf = async (options?: CommandOptions) => {
    const result = await run(spawn(PRINT, options))
    if (result._tag !== 'Success') throw new Error('the command failed', { cause: result.failure })
    return result.success.stdout.trim()
  }

  test('no options at all', async () => {
    expect(await stdoutOf()).toBe('inherited:1')
  })

  test('env: undefined, the shape a quality step with no extra variable passes', async () => {
    expect(await stdoutOf({ env: undefined })).toBe('inherited:1')
  })

  test('every other option given as undefined keeps its default too', async () => {
    expect(
      await stdoutOf({ timeout: undefined, cwd: undefined, retry: undefined, inherit: undefined })
    ).toBe('inherited:1')
  })

  test('an env that is given replaces the parent’s, and keeps its own lazy-fetch value', async () => {
    expect(await stdoutOf({ env: { GIT_NO_LAZY_FETCH: '0' } })).toBe(':0')
  })

  test('start: env: undefined boots the child in the parent’s environment', async () => {
    const result = await run(
      Effect.scoped(
        Effect.gen(function* () {
          const child = yield* start(PRINT, { inherit: false, env: undefined })
          const { stdout } = child
          return typeof stdout === 'object' && stdout !== null
            ? yield* Effect.promise(() => new Response(stdout).text())
            : 'no stdout pipe'
        })
      )
    )
    if (result._tag !== 'Success') throw new Error('the scoped program failed')
    expect(result.success.trim()).toBe('inherited:1')
  })
})

describe('CommandService.spawn — pipe capacity', () => {
  /**
   * THE DEADLOCK.
   *
   * A child cannot exit while blocked writing into a full pipe, and the pipe
   * cannot drain while nobody is reading, so awaiting `proc.exited` before reading
   * the streams hangs any command producing more than roughly 64 KB. 512 KB on
   * EACH stream is comfortably past every plausible buffer size.
   */
  test('captures 512 KB on stdout AND stderr without deadlocking', async () => {
    const size = 512 * 1024
    const child = [
      'bun',
      '-e',
      `const n=${size};` +
        `process.stdout.write("o".repeat(n));` +
        `process.stderr.write("e".repeat(n));`,
    ]

    const result = await run(spawn(child, { timeout: 30_000 }))

    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') return
    expect(result.success.stdout.length).toBe(size)
    expect(result.success.stderr.length).toBe(size)
  }, 40_000)
})

describe('CommandService.spawn — termination', () => {
  test('a timeout fails with CommandTimeoutError AND leaves no child behind', async () => {
    const pidFile = join(WORKDIR, 'timeout.pid')
    const child = pidRecordingChild(pidFile, STAY_ALIVE)

    const started = run(spawn(child, { timeout: 1000, killGraceMs: 200 }))
    const pid = await awaitPid(pidFile)
    expect(isAlive(pid)).toBe(true)

    const result = await started

    expect(result._tag).toBe('Failure')
    if (result._tag !== 'Failure') return
    expect(result.failure._tag).toBe('CommandTimeoutError')

    // The point of the service: no orphan survives here.
    expect(await awaitDeath(pid, 5000)).toBe(true)
  }, 20_000)

  test('a child that IGNORES SIGTERM is SIGKILLed once the grace elapses', async () => {
    const pidFile = join(WORKDIR, 'stubborn.pid')
    const child = pidRecordingChild(pidFile, `process.on("SIGTERM", () => {}); ${STAY_ALIVE}`)

    const started = run(spawn(child, { timeout: 1000, killGraceMs: 300 }))
    const pid = await awaitPid(pidFile)
    expect(isAlive(pid)).toBe(true)

    await started

    expect(await awaitDeath(pid, 5000)).toBe(true)
  }, 20_000)

  test('interrupting the fiber terminates the child', async () => {
    const pidFile = join(WORKDIR, 'interrupt.pid')
    const child = pidRecordingChild(pidFile, STAY_ALIVE)

    // `forkDetach`, not `forkChild`: Effect 4 interrupts a CHILD fiber when its
    // parent completes, and this parent — the `runPromise` below — completes
    // immediately. A child fiber would therefore be interrupted by the fork
    // itself, and the test would pass without ever exercising the code path.
    const fiber = await Effect.runPromise(
      Effect.forkDetach(
        spawn(child, { timeout: 60_000, killGraceMs: 200 }).pipe(
          Effect.provide(CommandServiceLive),
          Effect.result
        )
      )
    )

    const pid = await awaitPid(pidFile)
    expect(isAlive(pid)).toBe(true)

    await Effect.runPromise(Fiber.interrupt(fiber))

    expect(await awaitDeath(pid, 5000)).toBe(true)
  }, 20_000)

  test('the default SIGTERM→SIGKILL grace is at least two seconds', () => {
    // The children here are quality gates, several of them mid-write to a cache
    // file when the signal lands. A grace short enough to SIGKILL a still-writing
    // ESLint cache trades a leaked process for a corrupt one.
    expect(DEFAULT_KILL_GRACE_MS).toBeGreaterThanOrEqual(2000)
  })
})

const execViaService = (command: string, options?: { readonly shell?: boolean }) =>
  run(Effect.flatMap(CommandService, (service) => service.exec(command, options)))

describe('CommandService.exec — shell is opt-in', () => {
  test('a plain argv string runs without a shell', async () => {
    const result = await execViaService('echo plain')

    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') return
    expect(result.success.trim()).toBe('plain')
  })

  test('shell syntax is REFUSED rather than tokenized by guesswork', async () => {
    const result = await execViaService('echo a && echo b')

    expect(result._tag).toBe('Failure')
    if (result._tag !== 'Failure') return
    expect(result.failure._tag).toBe('CommandSpawnError')
  })

  test('shell:true opts into /bin/sh and the syntax works', async () => {
    const result = await execViaService('echo a && echo b', { shell: true })

    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') return
    expect(result.success.trim().split('\n')).toEqual(['a', 'b'])
  })
})

describe('CommandResult.signal — a killed child is not a passing child', () => {
  /**
   * Why the field exists at all, and what it is NOT for.
   *
   * Bun already applies the shell's 128+signum convention: a SIGTERM'd child
   * resolves `proc.exited` to 143 even though `proc.exitCode` stays `null`. So
   * the number needs no mapping — pinned below, because a future Bun that
   * stopped doing this would silently turn every interrupted run into `exit 0`
   * for any wrapper propagating the code. What 143 cannot say is that it means
   * "interrupted" rather than "this tool chose to exit 143", which is the
   * difference between reading `pmset -g log` and hunting a test bug that does
   * not exist.
   */
  test('a self-signalled child reports its signal AND the 128+signum code', async () => {
    const result = await run(spawn(['/bin/sh', '-c', 'kill -TERM $$'], { throwOnError: false }))

    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') return
    expect(result.success.signal).toBe('SIGTERM')
    expect(result.success.exitCode).toBe(143)
  })

  test('an ordinary exit carries no signal', async () => {
    const result = await run(spawn(['/bin/sh', '-c', 'exit 3'], { throwOnError: false }))

    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') return
    expect(result.success.exitCode).toBe(3)
    expect(result.success.signal).toBeNull()
  })
})

describe('CommandOptions.inherit — the child writes to OUR terminal', () => {
  /**
   * The captured form buffers until exit, which is right for a gate and wrong
   * for a thirty-minute Playwright sweep: no output until the end is
   * indistinguishable from a hang. The trade is that nobody reads the pipes, so
   * the result carries empty text — asserted here so a future change that
   * silently starts capturing again is caught by the missing emptiness rather
   * than by someone noticing the memory.
   */
  test('output is streamed, so the result text is empty and the code is real', async () => {
    const result = await run(
      spawn(['/bin/sh', '-c', 'echo streamed; exit 7'], { inherit: true, throwOnError: false })
    )

    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') return
    expect(result.success.exitCode).toBe(7)
    expect(result.success.stdout).toBe('')
    expect(result.success.stderr).toBe('')
  })

  test('an inherited child is still terminated when its deadline passes', async () => {
    const started = Date.now()
    const result = await run(spawn(['/bin/sh', '-c', 'sleep 30'], { inherit: true, timeout: 300 }))

    expect(result._tag).toBe('Failure')
    if (result._tag !== 'Failure') return
    expect(result.failure._tag).toBe('CommandTimeoutError')
    // The release fires on the interrupt rather than after the sleep: a timeout
    // that merely abandoned the Effect would leak the child.
    expect(Date.now() - started).toBeLessThan(10_000)
  })
})

describe('CommandService.start — the child that is not supposed to exit', () => {
  /**
   * `spawn` waits on `exited`, so booting a server through it means waiting out
   * the timeout every time. `start` is what let the two harnesses that boot a
   * Sovrium server stop reaching for `node:child_process` directly — which is to
   * say, the one place SC2 could not actually be enforced.
   */
  test('hands back a live process and reaps it when the scope closes', async () => {
    let pid = 0
    const result = await run(
      Effect.scoped(
        Effect.gen(function* () {
          const child = yield* start(['/bin/sh', '-c', 'sleep 30'], { inherit: false })
          pid = child.pid
          // Alive right now: signal 0 probes without delivering anything.
          process.kill(pid, 0)
          return pid
        })
      )
    )

    expect(result._tag).toBe('Success')
    // The scope has closed, so the release has run. Give the reaper the same
    // moment a real caller would, then assert the process is gone.
    await Bun.sleep(300)
    expect(() => process.kill(pid, 0)).toThrow()
  })

  test('a failure inside the scope still reaps the child', async () => {
    // The property `try/finally` does NOT give you: an interrupt or a failure
    // mid-boot would leave a server holding its port, and the next run could not
    // bind.
    let pid = 0
    const result = await run(
      Effect.scoped(
        Effect.gen(function* () {
          const child = yield* start(['/bin/sh', '-c', 'sleep 30'], { inherit: false })
          pid = child.pid
          return yield* new ProbeFailure({ message: 'boot went wrong' })
        })
      )
    )

    expect(result._tag).toBe('Failure')
    await Bun.sleep(300)
    expect(() => process.kill(pid, 0)).toThrow()
  })

  test('stdinPipe: a line written to the child comes back on its stdout', async () => {
    // The shape a stdio server is driven in (the model-eval harness speaks to
    // `sovrium mcp` this way): write a line, read the answer, keep the child.
    const result = await run(
      Effect.scoped(
        Effect.gen(function* () {
          const child = yield* start(['/bin/sh', '-c', 'read line; echo "got:$line"'], {
            inherit: false,
            stdinPipe: true,
          })
          const stdin = child.stdin
          if (typeof stdin !== 'object' || stdin === null) return 'no stdin pipe'
          stdin.write('hello\n')
          yield* Effect.promise(async () => stdin.end())
          const stdout = child.stdout
          return typeof stdout === 'object' && stdout !== null
            ? yield* Effect.promise(() => new Response(stdout).text())
            : 'no stdout pipe'
        })
      )
    )

    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') throw new Error('the scoped program failed')
    expect(result.success).toBe('got:hello\n')
  })
})
