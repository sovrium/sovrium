/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { describe, expect, test } from 'bun:test'
import { Effect, Exit, Layer } from 'effect'
import { chromium } from 'playwright'
import { DocumentRenderer } from '@/application/ports/services/document-renderer'
import { makeDocumentRenderer } from './document-renderer-live'
import {
  BackendUnreachable,
  acquireWithinBudget,
  isTransientLaunchFailure,
  renderWithinBudget,
  withLaunchRetry,
} from './renderer-launch-retry'
import { ChromeStillExiting, spawnRefusalAfterClose } from './webview-lifecycle'
import { RenderAreaExceeded, RenderDeadlineExceeded } from './webview-renderer'

/**
 * A bounded retry around ONE sandboxed render, for a headless Chrome that dies
 * while starting ("Chrome process closed the pipe") — seen under load and right
 * after a previous session closed. Without it, every such death fails the
 * render at once.
 *
 * The contract these tests pin:
 *
 * - a transient launch failure is retried, at most `maxAttempts` attempts in all;
 * - a failure that names the sandbox is NEVER retried — a sandbox that cannot
 *   start fails the same way every time, and the operator needs the hint, fast;
 * - the deadline, an oversized capture and any other failure are never retried;
 * - every attempt runs inside the ONE render budget (`RENDERER_TIMEOUT_MS`): the
 *   launcher is handed what is left of it, and no retry starts when too little
 *   is left. The concurrency permit is held around the whole call by the caller,
 *   so a retry never takes a second one.
 *
 * The launcher is injected; the clock and the sleep are injected too, so the
 * budget arithmetic is exact rather than timed.
 */

const PIPE_CLOSED = 'Chrome process closed the pipe'
const SPAWN_REFUSED =
  'Failed to spawn Chrome (set BUN_CHROME_PATH, backend.path, or install Chrome/Chromium)'

/** A clock that only moves when the test says so. */
const fakeClock = (start = 1_000_000) => {
  const state = { now: start }
  return {
    now: () => state.now,
    sleep: async (ms: number): Promise<void> => {
      state.now += ms
    },
    advance: (ms: number): void => {
      state.now += ms
    },
  }
}

describe('isTransientLaunchFailure', () => {
  test('a Chrome that closed the pipe while starting is transient', () => {
    expect(isTransientLaunchFailure(new Error(PIPE_CLOSED))).toBe(true)
  })

  test('a failure that names the sandbox is not, even when the pipe closed too', () => {
    expect(isTransientLaunchFailure(new Error(`${PIPE_CLOSED}: No usable sandbox!`))).toBe(false)
    expect(
      isTransientLaunchFailure(
        new Error('Failed to move to new namespace: Operation not permitted')
      )
    ).toBe(false)
  })

  test('the deadline, an oversized capture and an ordinary error are not', () => {
    expect(isTransientLaunchFailure(new RenderDeadlineExceeded(30_000))).toBe(false)
    expect(isTransientLaunchFailure(new RenderAreaExceeded('the image is too large'))).toBe(false)
    expect(isTransientLaunchFailure(new Error('no element matches the selector #total'))).toBe(
      false
    )
    expect(isTransientLaunchFailure('closed the pipe')).toBe(false)
  })

  // Bun refuses a new Chrome, synchronously, until the one it killed is collected.
  test('a spawn refused right after a close is transient; the same refusal with no close is not', () => {
    const closedAt = 1_000_000
    const tagged = spawnRefusalAfterClose(new Error(SPAWN_REFUSED), closedAt + 150, closedAt)
    expect(tagged).toBeInstanceOf(ChromeStillExiting)
    expect(isTransientLaunchFailure(tagged)).toBe(true)
    expect((tagged as Error).message).toBe(SPAWN_REFUSED)

    // No Chrome installed: never closed, so the refusal fails fast, unchanged.
    const neverClosed = new Error(SPAWN_REFUSED)
    expect(spawnRefusalAfterClose(neverClosed, closedAt, 0)).toBe(neverClosed)
    expect(isTransientLaunchFailure(neverClosed)).toBe(false)
    // A close long ago is no excuse either, nor another failure right after one.
    expect(
      isTransientLaunchFailure(spawnRefusalAfterClose(neverClosed, closedAt + 60_000, closedAt))
    ).toBe(false)
    const other = new Error('navigation failed')
    expect(spawnRefusalAfterClose(other, closedAt + 10, closedAt)).toBe(other)
  })
})

describe('withLaunchRetry, a spawn refusal', () => {
  test('right after a close is launched once more after the pause, and logged', async () => {
    const clock = fakeClock()
    const seen: unknown[] = []
    const launch = async (): Promise<string> => {
      if (seen.length === 0) throw new ChromeStillExiting(new Error(SPAWN_REFUSED))
      return 'pdf-bytes'
    }
    const started = clock.now()
    const result = await withLaunchRetry(launch, {
      timeoutMs: 30_000,
      now: clock.now,
      sleep: clock.sleep,
      beforeRetry: (error) => seen.push(error),
    })
    expect(result).toBe('pdf-bytes')
    expect(seen).toHaveLength(1)
    expect(clock.now() - started).toBe(100)
  })

  test('with no Chrome installed fails at once, with the same message, never paused', async () => {
    const clock = fakeClock()
    const state = { attempts: 0 }
    const launch = async (): Promise<string> => {
      state.attempts += 1
      throw new Error(SPAWN_REFUSED)
    }
    const started = clock.now()
    await expect(
      withLaunchRetry(launch, { timeoutMs: 30_000, now: clock.now, sleep: clock.sleep })
    ).rejects.toThrow(SPAWN_REFUSED)
    expect(state.attempts).toBe(1)
    expect(clock.now()).toBe(started)
  })

  test('that keeps being refused is bounded like any launch failure', async () => {
    const clock = fakeClock()
    const state = { attempts: 0 }
    const launch = async (): Promise<string> => {
      state.attempts += 1
      throw new ChromeStillExiting(new Error(SPAWN_REFUSED))
    }
    await expect(
      withLaunchRetry(launch, { timeoutMs: 30_000, now: clock.now, sleep: clock.sleep })
    ).rejects.toThrow(SPAWN_REFUSED)
    expect(state.attempts).toBe(2)
  })
})

describe('withLaunchRetry', () => {
  test('a launch that dies once and then starts is retried, and its result returned', async () => {
    const clock = fakeClock()
    const budgets: number[] = []
    const launch = async (budgetMs: number): Promise<string> => {
      budgets.push(budgetMs)
      clock.advance(300)
      if (budgets.length === 1) throw new Error(PIPE_CLOSED)
      return 'pdf-bytes'
    }

    const result = await withLaunchRetry(launch, {
      timeoutMs: 30_000,
      now: clock.now,
      sleep: clock.sleep,
    })

    expect(result).toBe('pdf-bytes')
    expect(budgets).toHaveLength(2)
  })

  test('the second attempt gets only what is left of the one render budget', async () => {
    const clock = fakeClock()
    const budgets: number[] = []
    const launch = async (budgetMs: number): Promise<string> => {
      budgets.push(budgetMs)
      clock.advance(1200)
      if (budgets.length === 1) throw new Error(PIPE_CLOSED)
      return 'png-bytes'
    }

    await withLaunchRetry(launch, { timeoutMs: 10_000, now: clock.now, sleep: clock.sleep })

    expect(budgets[0]).toBe(10_000)
    // 1 200 ms spent on the failed attempt, plus the pause before the retry
    expect(budgets[1]).toBeLessThanOrEqual(10_000 - 1200)
    expect(budgets[1]).toBeGreaterThan(0)
    expect((budgets[0] ?? 0) - (budgets[1] ?? 0)).toBeGreaterThanOrEqual(1200)
  })

  test('a sandbox failure is never retried', async () => {
    const clock = fakeClock()
    const calls = { count: 0 }
    const sandbox = new Error(`${PIPE_CLOSED}: No usable sandbox!`)
    const launch = async (): Promise<string> => {
      calls.count += 1
      throw sandbox
    }

    await expect(
      withLaunchRetry(launch, { timeoutMs: 30_000, now: clock.now, sleep: clock.sleep })
    ).rejects.toBe(sandbox)
    expect(calls.count).toBe(1)
  })

  test('the deadline is never retried', async () => {
    const clock = fakeClock()
    const calls = { count: 0 }
    const deadline = new RenderDeadlineExceeded(30_000)
    const launch = async (): Promise<string> => {
      calls.count += 1
      throw deadline
    }

    await expect(
      withLaunchRetry(launch, { timeoutMs: 30_000, now: clock.now, sleep: clock.sleep })
    ).rejects.toBe(deadline)
    expect(calls.count).toBe(1)
  })

  test('a launch that keeps dying is bounded: maxAttempts attempts, then the last failure', async () => {
    const clock = fakeClock()
    const calls = { count: 0 }
    const launch = async (): Promise<string> => {
      calls.count += 1
      clock.advance(100)
      throw new Error(`${PIPE_CLOSED} (attempt ${String(calls.count)})`)
    }

    const failure = withLaunchRetry(launch, {
      timeoutMs: 60_000,
      maxAttempts: 2,
      now: clock.now,
      sleep: clock.sleep,
    })

    await expect(failure).rejects.toThrow(`${PIPE_CLOSED} (attempt 2)`)
    expect(calls.count).toBe(2)
  })

  test('the default allows exactly one retry', async () => {
    const clock = fakeClock()
    const calls = { count: 0 }
    const launch = async (): Promise<string> => {
      calls.count += 1
      throw new Error(PIPE_CLOSED)
    }

    await expect(
      withLaunchRetry(launch, { timeoutMs: 60_000, now: clock.now, sleep: clock.sleep })
    ).rejects.toThrow(PIPE_CLOSED)
    expect(calls.count).toBe(2)
  })

  test('no retry starts when the budget is spent', async () => {
    const clock = fakeClock()
    const calls = { count: 0 }
    const launch = async (budgetMs: number): Promise<string> => {
      calls.count += 1
      clock.advance(budgetMs - 10)
      throw new Error(PIPE_CLOSED)
    }

    await expect(
      withLaunchRetry(launch, { timeoutMs: 5000, now: clock.now, sleep: clock.sleep })
    ).rejects.toThrow(PIPE_CLOSED)
    expect(calls.count).toBe(1)
  })

  test('a launch that starts the first time runs once, with the whole budget', async () => {
    const clock = fakeClock()
    const budgets: number[] = []
    const launch = async (budgetMs: number): Promise<number> => {
      budgets.push(budgetMs)
      return 3
    }

    expect(
      await withLaunchRetry(launch, { timeoutMs: 30_000, now: clock.now, sleep: clock.sleep })
    ).toBe(3)
    expect(budgets).toEqual([30_000])
  })
})

const exceeded = () => new RenderDeadlineExceeded(5000)

describe("acquireWithinBudget — a retry's discovery is charged to the render budget", () => {
  test('the render gets only what the acquire left, and the acquire the whole budget', async () => {
    const clock = fakeClock()
    const handed: number[] = []
    const result = await acquireWithinBudget(
      async (ms) => {
        handed.push(ms)
        clock.advance(1500)
        return 'backend'
      },
      async (backend, ms) => {
        handed.push(ms)
        return `${backend}:${String(ms)}`
      },
      { budgetMs: 4000, exceeded, now: clock.now }
    )
    expect(handed).toEqual([4000, 2500])
    expect(result).toBe('backend:2500')
  })

  test('an acquire that spends the whole budget fails with the deadline, and never renders', async () => {
    const clock = fakeClock()
    const rendered: string[] = []
    const attempt = acquireWithinBudget(
      async () => {
        clock.advance(4000)
        return 'backend'
      },
      async (backend) => {
        rendered.push(backend)
        return backend
      },
      { budgetMs: 4000, exceeded, now: clock.now }
    )
    await expect(attempt).rejects.toBeInstanceOf(RenderDeadlineExceeded)
    expect(rendered).toEqual([])
  })

  test('an acquire that never answers is cut off at the budget', async () => {
    const attempt = acquireWithinBudget(
      () => new Promise<string>(() => undefined),
      async (backend) => backend,
      { budgetMs: 20, exceeded }
    )
    await expect(attempt).rejects.toBeInstanceOf(RenderDeadlineExceeded)
  })
})

const deadline = () => new RenderDeadlineExceeded(1000)

describe('renderWithinBudget — the first discovery is charged to the one render budget', () => {
  test('an acquire that takes 700 ms of a 1000 ms budget leaves the render at most 300 ms', async () => {
    const clock = fakeClock()
    const handed: number[] = []
    await renderWithinBudget(
      async (ms) => {
        handed.push(ms)
        clock.advance(700)
        return 'backend'
      },
      async (_backend, ms) => {
        handed.push(ms)
        return 'pdf'
      },
      { timeoutMs: 1000, exceeded: deadline, now: clock.now, sleep: clock.sleep }
    )
    expect(handed[0]).toBe(1000)
    expect(handed[1]).toBeLessThanOrEqual(300)
  })

  test('an acquire that never settles fails as the deadline at the budget, not later', async () => {
    const started = Date.now()
    const rendered: string[] = []
    const attempt = renderWithinBudget(
      () => new Promise<string>(() => undefined),
      async (backend) => {
        rendered.push(backend)
        return backend
      },
      { timeoutMs: 1000, exceeded: deadline }
    )
    const failure = await attempt.then(
      () => undefined,
      (error: unknown) => error
    )
    const elapsed = Date.now() - started
    expect(failure).toBeInstanceOf(RenderDeadlineExceeded)
    expect(failure).not.toBeInstanceOf(BackendUnreachable)
    expect(elapsed).toBeGreaterThanOrEqual(950)
    expect(elapsed).toBeLessThan(1500)
    expect(rendered).toEqual([])
  })

  test('an acquire that fails is the endpoint, not the render, and is not retried', async () => {
    const attempts: number[] = []
    const attempt = renderWithinBudget(
      async () => {
        attempts.push(1)
        throw new Error('ECONNREFUSED')
      },
      async () => 'pdf',
      { timeoutMs: 1000, exceeded: deadline }
    )
    await expect(attempt).rejects.toBeInstanceOf(BackendUnreachable)
    expect(attempts).toEqual([1])
  })

  test('a Chrome that died while starting is retried, its discovery charged again', async () => {
    const clock = fakeClock()
    const handed: number[] = []
    const result = await renderWithinBudget(
      async (ms) => {
        handed.push(ms)
        clock.advance(200)
        return 'backend'
      },
      async (_backend, ms) => {
        handed.push(ms)
        clock.advance(500)
        if (handed.length === 2) throw new Error(PIPE_CLOSED)
        return 'pdf'
      },
      { timeoutMs: 5000, exceeded: deadline, now: clock.now, sleep: clock.sleep }
    )
    expect(result).toBe('pdf')
    // 5000 → acquire 200 → render 4800 (dies after 500) → pause 100 → 4200 left.
    expect(handed).toEqual([5000, 4800, 4200, 4000])
  })
})

/**
 * The real engine: Playwright's own Chromium, as in `document-renderer-live.test.ts`.
 * Here NOTHING else holds the process's Chrome, so every release kills it and
 * the next render, started at once, meets the Chrome Bun has not collected yet.
 */
const chromePath = ((): string | undefined => {
  try {
    const path = chromium.executablePath()
    return existsSync(path) ? path : undefined
  } catch {
    return undefined
  }
})()

describe.skipIf(chromePath === undefined)('a renderer built and released back to back', () => {
  test('renders every time, though each release killed the Chrome the next one meets', async () => {
    const env = {
      RENDERER_PROVIDER: 'webview',
      RENDERER_CHROME_PATH: chromePath ?? '',
      RENDERER_NO_SANDBOX: process.env['RENDERER_NO_SANDBOX'] ?? (process.env['CI'] ? '1' : '0'),
    }
    const once = () =>
      Effect.runPromiseExit(
        Effect.gen(function* () {
          return yield* (yield* DocumentRenderer).renderPdf('<p>x</p>', {})
        }).pipe(Effect.provide(Layer.effect(DocumentRenderer, makeDocumentRenderer(env))))
      )
    const exits = [await once(), await once(), await once()]
    expect(exits.map((exit) => (Exit.isSuccess(exit) ? 'ok' : String(exit.cause)))).toEqual([
      'ok',
      'ok',
      'ok',
    ])
  }, 60_000)
})
