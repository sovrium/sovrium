/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Cause, Data, Effect, Schema } from 'effect'
import { formatRuntimeError } from './format-runtime-error'

describe('formatRuntimeError', () => {
  test('returns Cause.pretty output for FiberFailure (object with .cause)', async () => {
    // Intentional: this test verifies formatRuntimeError handles an untagged
    // global Error in a fiber — precisely the shape a genuine engine fault has.
    const fiberFault: Error = new Error('boom from fiber')
    const program = Effect.fail(fiberFault)
    const caught = await Effect.runPromise(program).catch((e: unknown) => e)
    const output = formatRuntimeError(caught)
    expect(output).toContain('boom from fiber')
  })

  test('formats ParseError via TreeFormatter (indented schema diagnostics)', () => {
    const schema = Schema.Struct({ name: Schema.NonEmptyString })
    let caught: unknown
    try {
      Schema.decodeSync(schema)({ name: '' })
    } catch (e) {
      caught = e
    }
    const output = formatRuntimeError(caught)
    expect(output).toContain('name')
  })

  test('formats Data.TaggedError as [Tag] {fields…}', () => {
    class MyError extends Data.TaggedError('MyError')<{ readonly reason: string }> {}
    const err = new MyError({ reason: 'oops' })
    const output = formatRuntimeError(err)
    expect(output).toContain('[MyError]')
    expect(output).toContain('oops')
  })

  // ─────────────────────────────────────────────────────────────────────────
  // `message`/`cause` are NON-ENUMERABLE
  //
  // `Data.TaggedError` extends `Error`, and on Effect 4 the `message` and
  // `cause` fields land as own but NON-ENUMERABLE properties (Error semantics),
  // while any other payload key stays enumerable. `Object.entries()` drops
  // exactly those two: a formatter built on it would render a bare `[Tag]`, a
  // startup failure without its diagnostic.
  //
  // The test directly above cannot see it, because `reason` does not collide
  // with an `Error` property: the guard has to name `message`/`cause`
  // specifically.
  //
  // `tsc` cannot see own-enumerability, so this test is the ONLY instrument
  // that catches an Effect upgrade breaking it.
  // ─────────────────────────────────────────────────────────────────────────

  test('surfaces the non-enumerable `message` of a Data.TaggedError', () => {
    class BootError extends Data.TaggedError('BootError')<{ readonly message: string }> {}
    const err = new BootError({ message: 'duplicate key value violates unique constraint' })
    const output = formatRuntimeError(err)
    expect(output).toContain('[BootError]')
    expect(output).toContain('duplicate key value violates unique constraint')
  })

  test('surfaces the non-enumerable `cause` of a Data.TaggedError', () => {
    class DbError extends Data.TaggedError('DbError')<{ readonly cause: unknown }> {}
    const err = new DbError({ cause: 'ECONNREFUSED 127.0.0.1:5432' })
    const output = formatRuntimeError(err)
    expect(output).toContain('[DbError]')
    expect(output).toContain('ECONNREFUSED 127.0.0.1:5432')
  })

  test('surfaces message, cause AND ordinary payload keys together', () => {
    class MixedError extends Data.TaggedError('MixedError')<{
      readonly message: string
      readonly cause: unknown
      readonly port: number
    }> {}
    const err = new MixedError({ message: 'connect failed', cause: 'ETIMEDOUT', port: 5432 })
    const output = formatRuntimeError(err)
    expect(output).toContain('[MixedError]')
    expect(output).toContain('connect failed')
    expect(output).toContain('ETIMEDOUT')
    expect(output).toContain('5432')
  })

  test('renders an Error-valued cause by its message, not as {}', () => {
    class WrapError extends Data.TaggedError('WrapError')<{ readonly cause: unknown }> {}
    const err = new WrapError({ cause: new Error('inner boom') })
    const output = formatRuntimeError(err)
    expect(output).toContain('inner boom')
    // JSON.stringify(new Error(...)) is "{}" — information loss in disguise.
    expect(output).not.toContain('"cause":{}')
  })

  // ─────────────────────────────────────────────────────────────────────────
  // PROSE, NOT JSON — the operator has to be able to READ the refusal
  //
  // Every boot-time env validator (`validateEcoEnv`,
  // `validateStoragePublicAccessEnv`, `validateTransformPresetEnv`) surfaces
  // through this formatter, and its output is the last thing printed before the
  // process exits. Running the descriptive sentence through `JSON.stringify`
  // would backslash-escape every quote inside it AND print it twice, because
  // those errors are built as `{ message: cause.message, cause }`.
  // ─────────────────────────────────────────────────────────────────────────

  test('prints the message as prose, with its quotes unescaped', () => {
    class EnvError extends Data.TaggedError('EnvError')<{ readonly message: string }> {}
    const err = new EnvError({
      message: 'Invalid ECO_LOW_DATA_DEFAULT: expected "on", "off" or "respect-client"',
    })
    const output = formatRuntimeError(err)
    expect(output).toBe(
      '[EnvError] Invalid ECO_LOW_DATA_DEFAULT: expected "on", "off" or "respect-client"'
    )
    expect(output).not.toContain('\\"')
  })

  test('prints a cause that merely restates the message exactly once', () => {
    class EnvError extends Data.TaggedError('EnvError')<{
      readonly message: string
      readonly cause: unknown
    }> {}
    const sentence = 'Invalid STORAGE_DEFAULT_ACCESS: expected "public" or "private", got "maybe"'
    const err = new EnvError({ message: sentence, cause: new Error(sentence) })
    const output = formatRuntimeError(err)
    expect(output).toBe(`[EnvError] ${sentence}`)
    expect(output.split('Invalid STORAGE_DEFAULT_ACCESS').length - 1).toBe(1)
  })

  test('promotes a string cause to prose when the error declares no message', () => {
    // The `createTaggedError` shape: a single `cause` is the whole payload.
    const tagged = { _tag: 'TransformPresetError', cause: 'PRESETS is not valid JSON' } as const
    expect(formatRuntimeError(tagged)).toBe('[TransformPresetError] PRESETS is not valid JSON')
  })

  test('keeps a cause that says something the message does not', () => {
    class MixedError extends Data.TaggedError('MixedError')<{
      readonly message: string
      readonly cause: unknown
    }> {}
    const err = new MixedError({ message: 'connect failed', cause: 'ETIMEDOUT' })
    const output = formatRuntimeError(err)
    expect(output).toBe('[MixedError] connect failed {"cause":"ETIMEDOUT"}')
  })

  test('does not leak engine-internal Error fields (stack, sourceURL, line)', () => {
    class LeakError extends Data.TaggedError('LeakError')<{ readonly message: string }> {}
    const err = new LeakError({ message: 'visible' })
    const output = formatRuntimeError(err)
    expect(output).toContain('visible')
    for (const noise of ['stack', 'sourceURL', 'originalLine', 'originalColumn']) {
      expect(output).not.toContain(noise)
    }
  })

  test('uses Error.stack for plain Error instances', () => {
    const err = new Error('plain error')
    const output = formatRuntimeError(err)
    // Either stack (most environments) or fallback message — both contain the message
    expect(output).toContain('plain error')
  })

  test('coerces non-error primitives via String()', () => {
    expect(formatRuntimeError('a string')).toBe('a string')
    expect(formatRuntimeError(42)).toBe('42')
    expect(formatRuntimeError(null)).toBe('null')
    expect(formatRuntimeError(undefined)).toBe('undefined')
  })

  test('returns Cause.pretty even when cause is a Cause<unknown>', () => {
    const cause = Cause.fail('inner')
    const fakeFiberFailure = { cause }
    const output = formatRuntimeError(fakeFiberFailure)
    expect(output).toContain('inner')
  })

  test('falls through to String() when cause is non-object', () => {
    // Object with .cause but cause is a primitive — should fall through and end up on `String(error)`
    const weird = { cause: 'not-an-object' }
    const output = formatRuntimeError(weird)
    expect(output).toBe('[object Object]')
  })

  test('skips function-typed fields when formatting tagged error', () => {
    const tagged = {
      _tag: 'WeirdError',
      reason: 'broken',
      // Function fields like toJSON should not appear in the output
      toJSON: () => ({}),
    } as const
    const output = formatRuntimeError(tagged)
    expect(output).toContain('[WeirdError]')
    expect(output).toContain('broken')
    expect(output).not.toContain('toJSON')
  })

  test('redacts a failed query bound values, whichever strategy rendered them', async () => {
    const dump = 'Failed query: insert into "users" ("token") values ($1)\nparams: tok_live_123'
    // An untagged Error on purpose, as in the first test: an engine fault's shape.
    const fault: Error = new Error(dump)
    const caught = await Effect.runPromise(Effect.fail(fault)).catch((e: unknown) => e)
    const fromFiber = formatRuntimeError(caught)
    const fromPlain = formatRuntimeError(new Error(dump))
    expect(fromFiber).not.toContain('tok_live_123')
    expect(fromPlain).not.toContain('tok_live_123')
    expect(fromPlain).toContain('values ($1)')
  })
})
