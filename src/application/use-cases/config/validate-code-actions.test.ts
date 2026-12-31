/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { TSValidationError } from '@/infrastructure/automations/typescript-validator/errors'
import { extractCodeActionRefusal, findCodeActionRefusalInCause } from './validate-code-actions'

/**
 * The code-action refusal path.
 *
 * WHY THIS FILE EXISTS AT ALL. `extractCodeActionRefusal` is the difference
 * between an author reading "TypeScript validation failed in automation … line
 * 1, column 24: Type 'string' is not assignable to type 'number'" and reading
 * "Sovrium failed to start: … If this looks like a bug, please open an issue" —
 * i.e. between being told about their own typo and being told to file a bug
 * against the engine for it.
 *
 * A guard like this fails SILENTLY. Break the plumbing and nothing throws,
 * nothing logs: the guard simply never fires and the generic wrapper takes
 * over. There is no failure to observe, only an absence, which is why an
 * assertion is the only instrument for it.
 *
 * AND THE E2E SPEC CANNOT SEE IT. An automation action code ts spec asserts
 * `rejects.toThrow(/TSValidationError|TypeScript validation/)`. The generic
 * wrapper interpolates `formatRuntimeError(error)`, which contains the string
 * `TSValidationError` too, so that spec passes whether or not this guard fires.
 *
 * `Effect.runPromise` rejects with the squashed error VALUE — for a typed
 * failure, for a defect, and through arbitrarily nested `Effect.gen` — so the
 * guard reads the rejected value directly. The tests below are what makes that
 * claim checkable rather than asserted.
 */

const brokenAction = () =>
  new TSValidationError({
    automationId: 'ts-error',
    actionIndex: 0,
    file: '/app/automations/ts-error/0.ts',
    line: 1,
    column: 24,
    message: `Type 'string' is not assignable to type 'number'.`,
  })

/** The exact line an author must read. */
const EXPECTED =
  `TypeScript validation failed in automation "ts-error", code action #0 ` +
  `(line 1, column 24): Type 'string' is not assignable to type 'number'.`

describe('extractCodeActionRefusal', () => {
  test('recovers the refusal from what Effect.runPromise rejects with (typed failure)', async () => {
    // This is the shape that actually reaches `start()`'s catch: `startServer`
    // raises `TSValidationError` in its TYPED error channel, so whatever
    // `runPromise` rejects with is what the guard has to recognise. Asserting
    // against a hand-built value instead would test the formatter and not the
    // plumbing.
    let caught: unknown
    try {
      await Effect.runPromise(Effect.fail(brokenAction()))
    } catch (error) {
      caught = error
    }

    expect(extractCodeActionRefusal(caught)).toBe(EXPECTED)
  })

  test('recovers the refusal through a nested Effect.gen', async () => {
    // `startServer` is a `gen` inside a `gen` behind `Effect.provide`. Failing
    // at depth must not change what the caller catches.
    let caught: unknown
    try {
      await Effect.runPromise(
        Effect.gen(function* () {
          const nested = Effect.gen(function* () {
            const refusal = brokenAction()
            return yield* refusal
          })
          return yield* nested
        })
      )
    } catch (error) {
      caught = error
    }

    expect(extractCodeActionRefusal(caught)).toBe(EXPECTED)
  })

  test('recovers the refusal when the error arrives as a DEFECT, not a typed failure', async () => {
    // `Cause.findErrorOption` returns `None` for a `Die`, so a guard walking
    // the cause would MISS a `TSValidationError` thrown rather than failed. The
    // squash does not distinguish them.
    let caught: unknown
    try {
      await Effect.runPromise(Effect.die(brokenAction()))
    } catch (error) {
      caught = error
    }

    expect(extractCodeActionRefusal(caught)).toBe(EXPECTED)
  })

  test('recovers the refusal from a plain throw', async () => {
    expect(extractCodeActionRefusal(brokenAction())).toBe(EXPECTED)
  })

  test('returns undefined for an unrelated failure — and does not THROW doing it', async () => {
    // The other half of the contract: this guard sits in `start()`'s catch
    // block, on the path of EVERY boot failure. If it throws while inspecting a
    // value it does not recognise, it destroys the "Sovrium failed to start: …"
    // report for every genuine engine fault — a much wider blast radius than
    // the case it exists to handle.
    let caught: unknown
    try {
      const engineFault: Error = new Error('database unreachable')
      await Effect.runPromise(Effect.fail(engineFault))
    } catch (error) {
      caught = error
    }

    expect(() => extractCodeActionRefusal(caught)).not.toThrow()
    expect(extractCodeActionRefusal(caught)).toBeUndefined()
  })

  test('returns undefined for a non-error value', () => {
    expect(extractCodeActionRefusal(undefined)).toBeUndefined()
    expect(extractCodeActionRefusal(null)).toBeUndefined()
    expect(extractCodeActionRefusal('TSValidationError')).toBeUndefined()
    expect(extractCodeActionRefusal({ _tag: 'SomethingElse' })).toBeUndefined()
  })
})

// This is the branch `start()` actually takes — it runs the boot program for an
// `Exit` and searches the cause, rather than trusting `Cause.squash` to have
// picked the reason that matters.
const causeOf = async (effect: Effect.Effect<never, unknown>) => {
  const exit = await Effect.runPromiseExit(effect)
  if (!Exit.isFailure(exit)) throw new Error('probe expected a failure')
  return exit.cause
}

describe('findCodeActionRefusalInCause', () => {
  test('finds the refusal in a Fail reason', async () => {
    expect(findCodeActionRefusalInCause(await causeOf(Effect.fail(brokenAction())))).toBe(EXPECTED)
  })

  test('finds the refusal in a Die reason', async () => {
    expect(findCodeActionRefusalInCause(await causeOf(Effect.die(brokenAction())))).toBe(EXPECTED)
  })

  test('returns undefined when no reason carries a TSValidationError', async () => {
    const engineFault: Error = new Error('database unreachable')
    expect(findCodeActionRefusalInCause(await causeOf(Effect.fail(engineFault)))).toBeUndefined()
  })

  test('finds it even when it is not the reason squash would surface', async () => {
    // The whole reason this function exists rather than reusing
    // `extractCodeActionRefusal` on the squashed value. Hand-built so the
    // ordering is explicit: an unrelated failure FIRST, the author's type error
    // second. A squash-based guard reads the first and reports an engine fault.
    const cause = {
      reasons: [
        { _tag: 'Fail', error: new Error('unrelated') },
        { _tag: 'Fail', error: brokenAction() },
      ],
    } as never

    expect(findCodeActionRefusalInCause(cause)).toBe(EXPECTED)
  })
})
