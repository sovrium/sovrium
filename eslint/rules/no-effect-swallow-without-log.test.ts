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
  CONDITIONAL_SWALLOW_MEMBERS,
  OBSERVER_MEMBERS,
  SWALLOW_MEMBERS,
  classifySwallowComment,
  returnsConstantSuccess,
  returnsEffectVoid,
} from './no-effect-swallow-without-log'

/**
 * Behavioural contract for `sovrium/no-effect-swallow-without-log`.
 *
 * The ORDER assertion is the one that matters. A `tapErrorCause` placed AFTER
 * the swallow observes nothing — the failure is already gone — and it is exactly
 * what a reviewer skims past, because both versions read as "we log it". If the
 * before/after pair below ever lands on the same side, the rule has stopped
 * measuring the thing it exists for.
 *
 * The harness carries an explicit `files` glob because flat config matches only
 * JavaScript extensions by default — a `.ts` filename otherwise lints NOTHING.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{js,ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-effect-swallow-without-log': rule } } },
    rules: { 'sovrium/no-effect-swallow-without-log': ['error', { keptFailures: true }] },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const lint = (source: string): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, config, 'src/application/probe.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages
}

const idsOf = (source: string): readonly string[] => lint(source).map((m) => m.messageId ?? '?')

describe('harness', () => {
  test('the fixture path is actually linted', () => {
    expect(idsOf(`const p = write.pipe(Effect.ignore)`)).not.toEqual([])
  })
})

describe('the failing case — an unexplained swallow', () => {
  test('flags the piped reference form', () => {
    expect(idsOf(`const p = writeAudit.pipe(Effect.ignore)`)).toEqual(['unloggedSwallow'])
  })

  test('flags the call form', () => {
    expect(idsOf(`const p = Effect.ignore(writeAudit)`)).toEqual(['unloggedSwallow'])
  })

  test('flags ignoreCause', () => {
    expect(idsOf(`const p = writeAudit.pipe(Effect.ignoreCause)`)).toEqual(['unloggedSwallow'])
  })

  test('flags orElseSucceed — the file-size bypass shape', () => {
    expect(idsOf(`const p = download.pipe(Effect.orElseSucceed(() => new Uint8Array(0)))`)).toEqual(
      ['unloggedSwallow']
    )
  })

  test('flags catch(() => Effect.void) — the "not yet authorized" shape', () => {
    expect(idsOf(`const p = lookup.pipe(Effect.catch(() => Effect.void))`)).toEqual([
      'unloggedSwallow',
    ])
  })

  test('flags catchCause(() => Effect.void)', () => {
    expect(idsOf(`const p = lookup.pipe(Effect.catchCause(() => Effect.void))`)).toEqual([
      'unloggedSwallow',
    ])
  })

  test('flags a block-bodied handler returning Effect.void', () => {
    expect(idsOf(`const p = lookup.pipe(Effect.catch(() => { return Effect.void }))`)).toEqual([
      'unloggedSwallow',
    ])
  })

  test('flags option — the failure becomes a None nobody can tell from absence', () => {
    // How three screenshot failures in the browser driver went unseen: the
    // step reported success with no artifact, and nothing was logged.
    expect(idsOf(`const p = page.screenshot().pipe(Effect.option)`)).toEqual(['unloggedSwallow'])
    expect(idsOf(`const p = Effect.option(page.screenshot())`)).toEqual(['unloggedSwallow'])
  })

  test('flags catchDefect(() => Effect.void) — a discarded defect', () => {
    expect(idsOf(`const p = close.pipe(Effect.catchDefect(() => Effect.void))`)).toEqual([
      'unloggedSwallow',
    ])
  })

  test('flags the data-first form — the handler is the LAST argument', () => {
    expect(idsOf(`const p = Effect.catch(lookup, () => Effect.void)`)).toEqual(['unloggedSwallow'])
  })

  test.each([
    'const p = lookup.pipe(Effect.catch(() => Effect.succeed(null)))',
    'const p = lookup.pipe(Effect.catch(() => Effect.succeedNone))',
    'const p = lookup.pipe(Effect.catchCause(() => Effect.succeedSome(0)))',
    'const p = lookup.pipe(Effect.catch(() => { return Effect.succeed([]) }))',
  ])('flags orElseSucceed spelled as a catch: %s', (source) => {
    expect(idsOf(source)).toEqual(['unloggedSwallow'])
  })

  test('SILENT on option once the cause is tapped earlier', () => {
    expect(idsOf(`const p = shot.pipe(Effect.tapCause(logError), Effect.option)`)).toEqual([])
  })

  test('names the combinator in the report', () => {
    const [first] = lint(`const p = a.pipe(Effect.orElseSucceed(() => 0))`)
    expect(first?.message).toContain('`Effect.orElseSucceed`')
  })
})

describe('the order of the tap is the whole point', () => {
  test('SILENT when tapErrorCause comes BEFORE the swallow', () => {
    expect(
      idsOf(`const p = writeAudit.pipe(Effect.tapErrorCause(logError), Effect.ignore)`)
    ).toEqual([])
  })

  test('REPORTS when the same tap comes AFTER — it observes nothing', () => {
    expect(
      idsOf(`const p = writeAudit.pipe(Effect.ignore, Effect.tapErrorCause(logError))`)
    ).toEqual(['unloggedSwallow'])
  })

  test.each([...OBSERVER_MEMBERS])('SILENT with an earlier Effect.%s', (observer) => {
    expect(idsOf(`const p = a.pipe(Effect.${observer}(logError), Effect.ignore)`)).toEqual([])
  })

  test('SILENT in the standalone pipe(...) spelling', () => {
    expect(idsOf(`const p = pipe(writeAudit, Effect.tapError(logError), Effect.ignore)`)).toEqual(
      []
    )
  })

  test('REPORTS in the standalone spelling when the tap is later', () => {
    expect(idsOf(`const p = pipe(writeAudit, Effect.ignore, Effect.tapError(logError))`)).toEqual([
      'unloggedSwallow',
    ])
  })

  test('an observer in a DIFFERENT pipe does not vouch for this one', () => {
    expect(
      idsOf(
        [
          'const logged = a.pipe(Effect.tapErrorCause(logError))',
          'const p = b.pipe(Effect.ignore)',
        ].join('\n')
      )
    ).toEqual(['unloggedSwallow'])
  })
})

describe('the written-reason escape hatch', () => {
  test('SILENT with a reason above the statement', () => {
    expect(
      idsOf(
        [
          '// effect-swallow: the audit write must never fail the request',
          'const p = writeAudit.pipe(Effect.ignore)',
        ].join('\n')
      )
    ).toEqual([])
  })

  test('a bare marker reports rather than exempting', () => {
    expect(
      idsOf(['// effect-swallow:', 'const p = writeAudit.pipe(Effect.ignore)'].join('\n'))
    ).toEqual(['markerWithoutReason'])
  })
})

describe('the passing case — ordinary error handling', () => {
  test.each([
    'const p = lookup.pipe(Effect.catch((e) => Effect.fail(new Wrapped(e))))',
    'const p = lookup.pipe(Effect.catch((e) => Effect.succeed(fallback(e))))',
    'const p = lookup.pipe(Effect.catchTag("NotFound", () => Effect.void))',
    'const p = lookup.pipe(Effect.catch((e) => Effect.succeed(toFallback(e))))',
    'const p = lookup.pipe(Effect.result)',
    'const p = lookup.pipe(Effect.exit)',
    'const p = lookup.pipe(Effect.catch(() => Effect.fail(new Wrapped())))',
    'const p = Effect.succeed(1)',
    'const p = a.pipe(Effect.map(f), Effect.flatMap(g))',
  ])('SILENT on %s', (source) => {
    expect(idsOf(source)).toEqual([])
  })

  test('SILENT on ignore reached through something that is not Effect', () => {
    expect(idsOf(`const p = a.pipe(Stream.ignore)`)).toEqual([])
  })

  test('SILENT on a local identifier that merely shares the name', () => {
    expect(idsOf(`const ignore = () => 1; ignore()`)).toEqual([])
  })
})

describe('classifySwallowComment', () => {
  test.each([
    ['effect-swallow: audit writes are best-effort', 'ok'],
    [' effect-swallow: x', 'ok'],
    ['effect-swallow:', 'no-reason'],
    ['effect-swallow:   ', 'no-reason'],
    ['effect-promise: total -- x', undefined],
    ['unrelated', undefined],
  ] as const)('%j -> %s', (text, expected) => {
    expect(classifySwallowComment(text)).toBe(expected as never)
  })
})

describe('the matched sets are the closed ones the docblock promises', () => {
  test('SWALLOW_MEMBERS', () => {
    expect([...SWALLOW_MEMBERS].sort()).toEqual([
      'ignore',
      'ignoreCause',
      'option',
      'orElseSucceed',
    ])
  })

  test('CONDITIONAL_SWALLOW_MEMBERS', () => {
    expect([...CONDITIONAL_SWALLOW_MEMBERS].sort()).toEqual(['catch', 'catchCause', 'catchDefect'])
  })

  test('OBSERVER_MEMBERS', () => {
    expect([...OBSERVER_MEMBERS].sort()).toEqual([
      'tapCause',
      'tapDefect',
      'tapError',
      'tapErrorCause',
    ])
  })
})

describe('returnsEffectVoid', () => {
  const check = (source: string): boolean => {
    const local = new Linter({ configType: 'flat' })
    let found = false
    const probe = {
      files: ['**/*.ts'],
      plugins: {
        p: {
          rules: {
            probe: {
              create() {
                return {
                  ArrowFunctionExpression(node: unknown) {
                    found ||= returnsEffectVoid(node as never)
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
    ['const f = () => Effect.void', true],
    ['const f = () => { return Effect.void }', true],
    ['const f = () => Effect.succeed(1)', false],
    ['const f = () => { log(); return Effect.void }', false],
    ['const f = () => undefined', false],
  ] as const)('%s -> %s', (source, expected) => {
    expect(check(source)).toBe(expected)
  })
})

describe('returnsConstantSuccess', () => {
  const check = (source: string): boolean => {
    const local = new Linter({ configType: 'flat' })
    let found = false
    const probe = {
      files: ['**/*.ts'],
      plugins: {
        p: {
          rules: {
            probe: {
              create() {
                return {
                  ArrowFunctionExpression(node: unknown) {
                    found ||= returnsConstantSuccess(node as never)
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
    ['const f = () => Effect.succeed(0)', true],
    ['const f = () => Effect.succeedNone', true],
    ['const f = () => Effect.succeedSome(1)', true],
    ['const f = () => { return Effect.succeed([]) }', true],
    ['const f = (_e) => Effect.succeed(0)', true],
    // A handler that names the error may derive the fallback from it.
    ['const f = (e) => Effect.succeed(e.code)', false],
    ['const f = () => Effect.fail(new Wrapped())', false],
    ['const f = () => { log(); return Effect.succeed(0) }', false],
  ] as const)('%s -> %s', (source, expected) => {
    expect(check(source)).toBe(expected)
  })
})

/**
 * `Effect.result` / `Effect.exit` KEEP the failure as a value, so the call
 * alone is not a swallow — but a Failure arm that answers a constant without
 * reading the value discards it as completely as `orElseSucceed` does. Three
 * comment-trigger recipient lookups had exactly this shape and the rule, which
 * then never looked past the call, said nothing.
 */
describe('a kept failure that is then thrown away', () => {
  const gen = (body: string): string => `const p = Effect.gen(function* () {\n${body}\n})`

  test.each([
    `const r = yield* Effect.result(lookup)\nif (r._tag === 'Failure') return []\nreturn r.success`,
    `const r = yield* Effect.result(lookup)\nif (r._tag === 'Failure' || !r.success) return []\nreturn [r.success]`,
    `const r = yield* Effect.result(lookup)\nif (Result.isFailure(r)) { return undefined }\nreturn r.success`,
    `const e = yield* Effect.exit(lookup)\nif (Exit.isFailure(e)) return null\nreturn e.value`,
    `const r = yield* Effect.result(lookup)\nconst xs = r._tag === 'Failure' ? [] : r.success`,
    `const e = yield* Effect.exit(lookup)\nconst xs = Exit.isSuccess(e) ? e.value : []`,
    `const r = yield* Effect.result(lookup)\nreturn Result.match(r, { onFailure: () => [], onSuccess: (xs) => xs })`,
    `const e = yield* Effect.exit(lookup)\nreturn Exit.match(e, { onFailure: (_cause) => 0, onSuccess: (n) => n })`,
  ])('flags the generator-bound shape: %s', (body) => {
    expect(idsOf(gen(body))).toEqual(['unloggedResultSwallow'])
  })

  test.each([
    `const p = Effect.map(Effect.result(lookup), (r) => (r._tag === 'Failure' ? undefined : r.success))`,
    `const p = Effect.map(Effect.exit(lookup), (e) => Exit.match(e, { onFailure: () => 0, onSuccess: (n) => n }))`,
    `const p = Effect.result(lookup).pipe(Effect.map((r) => (Result.isFailure(r) ? [] : r.success)))`,
    `const p = lookup.pipe(Effect.result, Effect.map((r) => (r._tag === 'Failure' ? [] : r.success)))`,
    `const p = Effect.map(Effect.result(lookup), (r) => Result.match(r, { onFailure: () => [], onSuccess: (x) => x }))`,
  ])('flags the mapped shape: %s', (source) => {
    expect(idsOf(source)).toEqual(['unloggedResultSwallow'])
  })

  test('names the combinator in the report', () => {
    const [message] = lint(
      gen(
        `const e = yield* Effect.exit(lookup)\nif (Exit.isFailure(e)) return null\nreturn e.value`
      )
    )
    expect(message?.message).toContain('Effect.exit')
  })

  test('SILENT when the cause is tapped before the result — the fixed shape', () => {
    expect(
      idsOf(
        gen(
          `const r = yield* Effect.result(lookup.pipe(Effect.tapCause((cause) => Effect.sync(() => logError('x', cause)))))\nif (r._tag === 'Failure') return []\nreturn r.success`
        )
      )
    ).toEqual([])
    expect(
      idsOf(
        `const p = lookup.pipe(Effect.tapError(logIt), Effect.result, Effect.map((r) => (r._tag === 'Failure' ? [] : r.success)))`
      )
    ).toEqual([])
  })

  test('SILENT with a written reason above the statement — the fixed sites', () => {
    expect(
      idsOf(
        gen(
          `// effect-swallow: fail-soft — the failure is logged by the helper above.\nconst r = yield* Effect.result(lookup.pipe(logLookupFailure('owner')))\nif (r._tag === 'Failure' || !r.success) return []\nreturn [r.success]`
        )
      )
    ).toEqual([])
    expect(
      idsOf(
        gen(
          `const xs = yield* Effect.forEach(ids, (id) =>\n  // effect-swallow: fail-soft — a mention that cannot be read is skipped, and logged.\n  Effect.map(\n    Effect.result(lookup(id).pipe(logLookupFailure('mention'))),\n    (r) => (r._tag === 'Failure' ? undefined : r.success)\n  )\n)`
        )
      )
    ).toEqual([])
  })

  test('a bare marker reports rather than exempting', () => {
    expect(
      idsOf(
        gen(
          `// effect-swallow:\nconst r = yield* Effect.result(lookup)\nif (r._tag === 'Failure') return []`
        )
      )
    ).toEqual(['markerWithoutReason'])
  })

  test.each([
    `const r = yield* Effect.result(lookup)\nif (r._tag === 'Failure') return yield* Effect.fail(r.failure)\nreturn r.success`,
    `const r = yield* Effect.result(lookup)\nif (Result.isFailure(r)) { logError('lookup failed', r.failure); return [] }\nreturn r.success`,
    `const e = yield* Effect.exit(lookup)\nif (Exit.isFailure(e)) return { ok: false, cause: e.cause }\nreturn { ok: true }`,
    `const r = yield* Effect.result(lookup)\nreturn Result.match(r, { onFailure: (error) => ({ error }), onSuccess: (x) => ({ x }) })`,
    `const e = yield* Effect.exit(lookup)\nreturn e`,
    `const e = yield* Effect.exit(lookup)\nif (Exit.isFailure(e)) return yield* Effect.fail(new NotFound())`,
    `const e = yield* Effect.exit(lookup)\nif (Exit.isFailure(e)) throw new Error('unreachable')`,
    `const r = yield* Effect.result(lookup)\nif (r._tag === 'Success') return r.success\nreturn yield* Effect.fail(r.failure)`,
  ])('SILENT when the Failure arm uses or propagates the failure: %s', (body) => {
    expect(idsOf(gen(body))).toEqual([])
  })

  test('SILENT when the mapped Failure arm returns the error', () => {
    expect(
      idsOf(
        `const p = Effect.map(Effect.result(lookup), (r) => (r._tag === 'Failure' ? { error: r.failure } : r.success))`
      )
    ).toEqual([])
  })

  test('a failure check on a DIFFERENT binding does not count against this one', () => {
    expect(
      idsOf(
        gen(
          `const r = yield* Effect.result(lookup)\nconst other = compute()\nif (other._tag === 'Failure') return []\nreturn r`
        )
      )
    ).toEqual([])
  })
})

describe('the kept-failure check is opt-in', () => {
  test('SILENT on a discarded Result when `keptFailures` is not set', () => {
    const defaultConfig = [
      {
        files: ['**/*.{js,ts,tsx}'],
        plugins: { sovrium: { rules: { 'no-effect-swallow-without-log': rule } } },
        rules: { 'sovrium/no-effect-swallow-without-log': 'error' },
        languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
      },
    ] as unknown as Linter.Config[]
    const source = `const p = Effect.map(Effect.result(lookup), (r) => (r._tag === 'Failure' ? undefined : r.success))`
    expect(linter.verify(source, defaultConfig, 'src/application/probe.ts')).toEqual([])
    // ...and the ordinary swallows are still reported without the option.
    expect(
      linter.verify(`const p = w.pipe(Effect.ignore)`, defaultConfig, 'src/application/probe.ts')
    ).toHaveLength(1)
  })
})
