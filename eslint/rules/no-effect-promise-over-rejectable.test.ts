/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule, {
  calleeNameOfThunk,
  classifyExemptionComment,
  declaresTotal,
} from './no-effect-promise-over-rejectable'

/**
 * Behavioural contract for `sovrium/no-effect-promise-over-rejectable`.
 *
 * The load-bearing halves:
 *
 *   - `Effect.tryPromise` must stay SILENT. It is what the rule steers toward,
 *     and a rule that reported its own remedy would be deleted within a day.
 *   - A marker WITHOUT a reason must report under its own message rather than
 *     exempting. The reason is the entire product of the exemption; a rule that
 *     accepted the bare magic words would launder 51 unexplained sites.
 *
 * The harness carries an explicit `files` glob because flat config matches only
 * JavaScript extensions by default — a `.ts` filename otherwise lints NOTHING,
 * which reads exactly like "the rule stayed silent" and makes every silence
 * assertion below pass vacuously. The `harness` block proves the pipeline before
 * any silence is trusted.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{js,ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-effect-promise-over-rejectable': rule } } },
    rules: { 'sovrium/no-effect-promise-over-rejectable': 'error' },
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

describe('harness', () => {
  test('the fixture path is actually linted', () => {
    expect(idsOf(`const p = Effect.promise(() => doThing())`)).not.toEqual([])
  })
})

describe('the failing case — an unproven thunk', () => {
  test('flags a bare call thunk', () => {
    expect(idsOf(`const p = Effect.promise(() => fetchUser(id))`)).toEqual(['unprovenTotal'])
  })

  test('flags an async thunk with await', () => {
    expect(idsOf(`const p = Effect.promise(async () => await fetchUser(id))`)).toEqual([
      'unprovenTotal',
    ])
  })

  test('flags a method call thunk', () => {
    expect(idsOf(`const p = Effect.promise(() => repo.save(row))`)).toEqual(['unprovenTotal'])
  })

  test('flags a bare function reference', () => {
    expect(idsOf(`const p = Effect.promise(loadAll)`)).toEqual(['unprovenTotal'])
  })

  test('flags a thunk whose body says nothing, even when it happens to be total', () => {
    // Deliberate: the rule\'s product is the WRITTEN claim, not the absence of a
    // rejection. See the rule docblock on why there is no built-in allowlist.
    expect(idsOf(`const p = Effect.promise(() => Promise.resolve(1))`)).toEqual(['unprovenTotal'])
  })

  test('flags each site independently', () => {
    expect(
      idsOf(`const a = Effect.promise(() => f()); const b = Effect.promise(() => g())`)
    ).toEqual(['unprovenTotal', 'unprovenTotal'])
  })
})

describe('the passing case — a proven thunk', () => {
  test('SILENT when the callee carries @total in the same file', () => {
    expect(
      idsOf(
        [
          '/** @total - reads an in-memory map. */',
          'const currentEpoch = async () => epoch',
          'const p = Effect.promise(() => currentEpoch())',
        ].join('\n')
      )
    ).toEqual([])
  })

  test('SILENT when the @total callee is a function declaration BELOW the call', () => {
    expect(
      idsOf(
        [
          'const p = Effect.promise(() => later())',
          '/** @total */',
          'function later() { return Promise.resolve(1) }',
        ].join('\n')
      )
    ).toEqual([])
  })

  test('SILENT on a marker comment carrying a reason', () => {
    expect(
      idsOf(
        [
          '// effect-promise: total -- Bun.sleep never rejects',
          'const p = Effect.promise(() => Bun.sleep(10))',
        ].join('\n')
      )
    ).toEqual([])
  })

  test('SILENT when the marker sits above the enclosing statement', () => {
    expect(
      idsOf(
        [
          '// effect-promise: total -- resolves a cached value',
          'const p = pipe(Effect.promise(() => cached()), Effect.map(f))',
        ].join('\n')
      )
    ).toEqual([])
  })

  test('SILENT on Effect.tryPromise — the remedy this rule steers toward', () => {
    expect(
      idsOf(`const p = Effect.tryPromise({ try: () => fetchUser(id), catch: (e) => new E(e) })`)
    ).toEqual([])
  })

  test('SILENT on an unrelated Effect combinator', () => {
    expect(idsOf(`const p = Effect.succeed(1)`)).toEqual([])
  })

  test('SILENT on a promise() call on something that is not Effect', () => {
    expect(idsOf(`const p = Deferred.promise(() => f())`)).toEqual([])
  })
})

describe('the marker must carry a reason', () => {
  test('a bare marker reports rather than exempting', () => {
    expect(
      idsOf(['// effect-promise: total', 'const p = Effect.promise(() => f())'].join('\n'))
    ).toEqual(['markerWithoutReason'])
  })

  test('an empty reason after -- reports too', () => {
    expect(
      idsOf(['// effect-promise: total --', 'const p = Effect.promise(() => f())'].join('\n'))
    ).toEqual(['markerWithoutReason'])
  })
})

describe('classifyExemptionComment', () => {
  test.each([
    [' effect-promise: total -- because X', 'ok'],
    ['effect-promise: total -- X', 'ok'],
    ['effect-promise: total', 'no-reason'],
    ['effect-promise: total --', 'no-reason'],
    ['effect-promise: total --   ', 'no-reason'],
    ['effect-promise: partial -- X', undefined],
    ['some other comment', undefined],
    ['', undefined],
  ] as const)('%s -> %s', (text, expected) => {
    expect(classifyExemptionComment(text)).toBe(expected as never)
  })
})

describe('declaresTotal — a tag, not a substring', () => {
  test.each([
    ['* @total */', true],
    ['* @total - reads memory', true],
    ['*\n * @total\n ', true],
    ['* @totally-safe', false],
    ['* not@total', false],
    ['* nothing here', false],
  ] as const)('%j -> %s', (value, expected) => {
    expect(declaresTotal(value)).toBe(expected)
  })
})

describe('calleeNameOfThunk — one obvious candidate, or nothing', () => {
  const nameIn = (source: string): string | undefined => {
    const linterLocal = new Linter({ configType: 'flat' })
    let found: string | undefined
    const probe = {
      files: ['**/*.ts'],
      plugins: {
        p: {
          rules: {
            probe: {
              create() {
                return {
                  CallExpression(node: unknown) {
                    const n = node as { callee?: { property?: { name?: string } }; arguments?: [] }
                    if (n.callee?.property?.name === 'promise') {
                      found = calleeNameOfThunk((n.arguments ?? [])[0])
                    }
                  },
                }
              },
            },
          },
        },
      },
      rules: { 'p/probe': 'error' },
      languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
    } as unknown as Linter.Config
    linterLocal.verify(source, [probe], 'probe.ts')
    return found
  }

  test.each([
    ['Effect.promise(() => f())', 'f'],
    ['Effect.promise(async () => await f())', 'f'],
    ['Effect.promise(() => { return f() })', 'f'],
    ['Effect.promise(() => o.m())', 'm'],
    ['Effect.promise(f)', 'f'],
    // More than one statement: a @total tag on one call must not vouch for a
    // rejectable neighbour, so the thunk is unresolvable on purpose.
    ['Effect.promise(async () => { await a(); return b() })', undefined],
    ['Effect.promise(() => 1)', undefined],
    ['Effect.promise(() => o[k]())', undefined],
  ] as const)('%s -> %s', (source, expected) => {
    expect(nameIn(source)).toBe(expected as never)
  })
})
