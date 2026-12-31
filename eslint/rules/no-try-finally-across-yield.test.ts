/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule, { EFFECT_GENERATOR_MEMBERS } from './no-try-finally-across-yield'

/**
 * Behavioural contract for `sovrium/no-try-finally-across-yield`.
 *
 * The pair that matters is the generator OWNERSHIP one: a `yield*` inside a
 * nested plain generator belongs to that generator, and a `try/finally` around
 * synchronous code in an Effect generator is fine. If either of those starts
 * firing, the rule has drifted from "a finalizer the fiber will skip" to "any
 * finally near a yield", and its findings stop meaning anything.
 *
 * The harness carries an explicit `files` glob because flat config matches only
 * JavaScript extensions by default — a `.ts` filename otherwise lints NOTHING.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{js,ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-try-finally-across-yield': rule } } },
    rules: { 'sovrium/no-try-finally-across-yield': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const lint = (source: string): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, config, 'src/infrastructure/probe.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages
}

const idsOf = (source: string): readonly string[] => lint(source).map((m) => m.messageId ?? '?')

const FLAGGED = ['tryFinallyAcrossYield']

describe('harness', () => {
  test('the fixture path is actually linted', () => {
    expect(
      idsOf(`const p = Effect.gen(function* () { try { yield* a } finally { release() } })`)
    ).not.toEqual([])
  })

  test('covers exactly the three generator runners', () => {
    expect([...EFFECT_GENERATOR_MEMBERS].toSorted()).toEqual(['fn', 'fnUntraced', 'gen'])
  })
})

describe('the failing case — a finally the fiber will skip', () => {
  test('flags Effect.gen', () => {
    expect(
      idsOf(`
        const p = Effect.gen(function* () {
          const conn = yield* open
          try {
            yield* query(conn)
          } finally {
            conn.close()
          }
        })
      `)
    ).toEqual(FLAGGED)
  })

  test('flags try/catch/finally too — the catch does not save the finally', () => {
    expect(
      idsOf(`
        const p = Effect.gen(function* () {
          try { yield* work } catch (e) { log(e) } finally { release() }
        })
      `)
    ).toEqual(FLAGGED)
  })

  test('flags Effect.gen(this, function* …)', () => {
    expect(
      idsOf(
        `const p = Effect.gen(this, function* () { try { yield* work } finally { release() } })`
      )
    ).toEqual(FLAGGED)
  })

  test('flags Effect.fn and Effect.fnUntraced', () => {
    expect(
      idsOf(`const f = Effect.fn(function* () { try { yield* work } finally { release() } })`)
    ).toEqual(FLAGGED)
    expect(
      idsOf(
        `const f = Effect.fnUntraced(function* () { try { yield* work } finally { release() } })`
      )
    ).toEqual(FLAGGED)
  })

  test('flags the curried Effect.fn("name")(function* …)', () => {
    expect(
      idsOf(`const f = Effect.fn('op')(function* () { try { yield* work } finally { release() } })`)
    ).toEqual(FLAGGED)
  })

  test('flags a yield* nested deep in the try block (if / loop)', () => {
    expect(
      idsOf(`
        const p = Effect.gen(function* () {
          try {
            for (const x of xs) { if (x) { const r = yield* step(x) } }
          } finally { release() }
        })
      `)
    ).toEqual(FLAGGED)
  })

  test('reports a try once however many yields it holds', () => {
    expect(
      idsOf(`
        const p = Effect.gen(function* () {
          try { yield* a; yield* b; yield* c } finally { release() }
        })
      `)
    ).toEqual(FLAGGED)
  })

  test('reports each enclosing try/finally around the yield', () => {
    expect(
      idsOf(`
        const p = Effect.gen(function* () {
          try { try { yield* a } finally { r1() } } finally { r2() }
        })
      `)
    ).toEqual([...FLAGGED, ...FLAGGED])
  })
})

describe('the passing case — nothing the fiber can skip', () => {
  test('a try/finally around synchronous code in an Effect generator', () => {
    expect(
      idsOf(`
        const p = Effect.gen(function* () {
          const x = yield* a
          try { parse(x) } finally { cleanup() }
        })
      `)
    ).toEqual([])
  })

  test('a yield* only in the finally block', () => {
    expect(
      idsOf(`const p = Effect.gen(function* () { try { sync() } finally { yield* release } })`)
    ).toEqual([])
  })

  test('a try/catch with no finally', () => {
    expect(
      idsOf(`const p = Effect.gen(function* () { try { yield* a } catch (e) { log(e) } })`)
    ).toEqual([])
  })

  test('a plain generator that is not an Effect runner argument', () => {
    expect(idsOf(`function* walk() { try { yield* inner() } finally { done() } }`)).toEqual([])
  })

  test('a yield* owned by a nested plain generator inside Effect.gen', () => {
    expect(
      idsOf(`
        const p = Effect.gen(function* () {
          const it = (function* () { try { yield* inner() } finally { done() } })()
          yield* a
        })
      `)
    ).toEqual([])
  })

  test('a try/finally inside an async callback inside Effect.gen', () => {
    expect(
      idsOf(`
        const p = Effect.gen(function* () {
          yield* Effect.tryPromise(async () => { try { await x() } finally { done() } })
        })
      `)
    ).toEqual([])
  })

  test('a non-Effect receiver named gen', () => {
    expect(
      idsOf(`const p = Stream.gen(function* () { try { yield* a } finally { release() } })`)
    ).toEqual([])
  })

  test('the recommended rewrite — acquireRelease', () => {
    expect(
      idsOf(`
        const p = Effect.gen(function* () {
          const conn = yield* Effect.acquireRelease(open, (c) => Effect.sync(() => c.close()))
          yield* query(conn)
        })
      `)
    ).toEqual([])
  })
})
