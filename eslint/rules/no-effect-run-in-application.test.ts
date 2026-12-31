/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule, { RUN_MEMBERS, effectMemberName } from './no-effect-run-in-application'

/**
 * Behavioural contract for `sovrium/no-effect-run-in-application`.
 *
 * Two halves carry the weight:
 *
 *   - `Effect.gen` / `Effect.flatMap` / `Effect.provideService` must stay
 *     SILENT. A use-case is made of those; a rule that reported them would be
 *     disabled at the top of every file in `src/application/`.
 *   - `Effect.runPromise` passed as a VALUE must report. It is the same fiber
 *     boundary reached one hop later, and matching only `Effect.runPromise(`
 *     would leave `.then(Effect.runPromise)` as a one-character workaround.
 *
 * The harness carries an explicit `files` glob because flat config matches only
 * JavaScript extensions by default — a `.ts` filename otherwise lints NOTHING,
 * which reads exactly like "the rule stayed silent". The `harness` block proves
 * the pipeline before any silence is trusted.
 */
const linter = new Linter({ configType: 'flat' })

const configWith = (options?: Readonly<Record<string, unknown>>): Linter.Config[] =>
  [
    {
      files: ['**/*.{js,ts,tsx}'],
      plugins: { sovrium: { rules: { 'no-effect-run-in-application': rule } } },
      rules: {
        'sovrium/no-effect-run-in-application': options ? ['error', options] : 'error',
      },
      languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
    },
  ] as unknown as Linter.Config[]

const lint = (
  source: string,
  options?: Readonly<Record<string, unknown>>
): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, configWith(options), 'src/application/use-cases/probe.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages
}

const idsOf = (source: string, options?: Readonly<Record<string, unknown>>): readonly string[] =>
  lint(source, options).map((m) => m.messageId ?? '?')

describe('harness', () => {
  test('the fixture path is actually linted', () => {
    expect(idsOf(`const r = Effect.runPromise(p)`)).not.toEqual([])
  })
})

describe('the failing case — execution inside a use-case', () => {
  test.each(['runPromise', 'runPromiseExit', 'runSync', 'runSyncExit', 'runFork', 'runCallback'])(
    'flags Effect.%s',
    (member) => {
      expect(idsOf(`const r = Effect.${member}(program)`)).toEqual(['runInApplication'])
    }
  )

  test('flags a run passed as a VALUE, not only as a call', () => {
    expect(idsOf(`const all = programs.map(Effect.runPromise)`)).toEqual(['runInApplication'])
  })

  test('flags a run inside a .then', () => {
    expect(idsOf(`void load().then(Effect.runPromise)`)).toEqual(['runInApplication'])
  })
})

describe('the failing case — Effect.provide (I2)', () => {
  test('flags the data-first form', () => {
    expect(idsOf(`const p = Effect.provide(program, UserRepositoryLive)`)).toEqual([
      'provideInApplication',
    ])
  })

  test('flags the piped, data-last form', () => {
    expect(idsOf(`const p = program.pipe(Effect.provide(AppLayer))`)).toEqual([
      'provideInApplication',
    ])
  })

  test('reports run and provide independently in one file', () => {
    expect(idsOf(`const r = Effect.runPromise(Effect.provide(program, L))`).slice().sort()).toEqual(
      ['provideInApplication', 'runInApplication']
    )
  })
})

describe('the passing case — what a use-case is made of', () => {
  test.each([
    'const p = Effect.gen(function* () { return 1 })',
    'const p = Effect.flatMap(a, f)',
    'const p = Effect.succeed(1)',
    'const p = Effect.fail(new E())',
    'const p = Effect.tryPromise({ try: f, catch: g })',
    // provideService injects a VALUE for one tag, which is the test seam a
    // use-case legitimately uses; only whole-Layer `provide` is banned.
    'const p = Effect.provideService(program, Clock, fixed)',
    'const p = Effect.withSpan("x")(program)',
  ])('SILENT on %s', (source) => {
    expect(idsOf(source)).toEqual([])
  })

  test('SILENT on run* reached through something that is not Effect', () => {
    expect(idsOf(`const r = Runtime.runPromise(rt)(program)`)).toEqual([])
  })

  test('SILENT on a computed member — not a static Effect.run* reference', () => {
    expect(idsOf(`const r = Effect[key](program)`)).toEqual([])
  })

  test('SILENT on a local identifier that merely shares the name', () => {
    expect(idsOf(`const runPromise = () => 1; runPromise()`)).toEqual([])
  })
})

describe('banProvide option', () => {
  test('false keeps the run half and drops the provide half', () => {
    expect(
      idsOf(`const p = Effect.provide(program, L); const r = Effect.runSync(p)`, {
        banProvide: false,
      })
    ).toEqual(['runInApplication'])
  })

  test('true is the default', () => {
    expect(idsOf(`const p = Effect.provide(program, L)`, { banProvide: true })).toEqual([
      'provideInApplication',
    ])
  })
})

describe('effectMemberName', () => {
  const nameIn = (source: string): string | undefined => {
    const local = new Linter({ configType: 'flat' })
    let found: string | undefined
    const probe = {
      files: ['**/*.ts'],
      plugins: {
        p: {
          rules: {
            probe: {
              create() {
                return {
                  MemberExpression(node: unknown) {
                    found ??= effectMemberName(node as never)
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
    local.verify(source, [probe], 'probe.ts')
    return found
  }

  test.each([
    ['Effect.runPromise(p)', 'runPromise'],
    ['Effect.gen(f)', 'gen'],
    ['Other.runPromise(p)', undefined],
    ['Effect[k](p)', undefined],
  ] as const)('%s -> %s', (source, expected) => {
    expect(nameIn(source)).toBe(expected as never)
  })
})

describe('RUN_MEMBERS is the closed set the message promises', () => {
  test('holds every fiber entry point and nothing else', () => {
    expect([...RUN_MEMBERS].sort()).toEqual([
      'runCallback',
      'runFork',
      'runPromise',
      'runPromiseExit',
      'runSync',
      'runSyncExit',
    ])
  })
})
