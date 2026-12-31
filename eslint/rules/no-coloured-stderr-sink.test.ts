/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule, { isEffectConsoleBinding } from './no-coloured-stderr-sink'

/**
 * Behavioural contract for `sovrium/no-coloured-stderr-sink`.
 *
 * The NEGATIVE half is the load-bearing one, and it is not symmetry for its own
 * sake. `Console.log` sits beside `Console.error` in the very file this rule
 * protects (`printJournalEntry(Console.log, …)` in `cli-output.ts`), so a rule
 * that keyed on the OBJECT rather than the method would break the compliant
 * code it exists to steer people toward. `console` also appears as an ordinary
 * identifier — a parameter, a stub object in a test — and a name-only match
 * would report those.
 *
 * The harness mirrors `no-vendor-import.test.ts` for two reasons recorded
 * there: an explicit `files` glob, because flat config matches only JavaScript
 * extensions by default and a `.ts` filename otherwise lints NOTHING — every
 * silence assertion below would then pass vacuously — and the TypeScript
 * parser, because espree rejects the TS-only fixtures outright.
 *
 * `console` is declared as a GLOBAL here on purpose. Without it the identifier
 * resolves to no `Variable` at all, and the rule's global branch would be
 * exercised only in its weaker "unresolved" form; a second linter below drops
 * the declaration so both halves of `isGlobalConsole` are covered.
 */
const linter = new Linter({ configType: 'flat' })

const configWith = (globals: Readonly<Record<string, 'readonly'>>): Linter.Config[] =>
  [
    {
      files: ['**/*.{js,ts,tsx}'],
      plugins: { sovrium: { rules: { 'no-coloured-stderr-sink': rule } } },
      rules: { 'sovrium/no-coloured-stderr-sink': 'error' },
      languageOptions: {
        parser,
        ecmaVersion: 2022 as const,
        sourceType: 'module' as const,
        globals,
      },
    },
  ] as unknown as Linter.Config[]

/** The realistic case: `console` is an environment-declared global. */
const config = configWith({ console: 'readonly' })

/** The bare case: nothing declares `console`, so it resolves to no variable. */
const configWithoutGlobals = configWith({})

const lintWith = (
  source: string,
  which: readonly Linter.Config[]
): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, which as Linter.Config[], 'src/cli/probe.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages
}

const lint = (source: string): readonly Linter.LintMessage[] => lintWith(source, config)
const idsOf = (source: string): readonly string[] => lint(source).map((m) => m.messageId ?? '?')

const EFFECT_IMPORT = `import { Console, Effect } from 'effect'\n`

describe("Effect's Console — the sink that inherits Bun's colouring", () => {
  test('flags a bare Console.error call', () => {
    expect(idsOf(`${EFFECT_IMPORT}const e = Console.error('Error: boom')`)).toEqual([
      'colouredStderrSink',
    ])
  })

  test('flags Console.warn', () => {
    expect(idsOf(`${EFFECT_IMPORT}const w = Console.warn('Warning: stale')`)).toEqual([
      'colouredStderrSink',
    ])
  })

  test('flags the Effect.runSync wrapper — the commonest shipped spelling', () => {
    expect(idsOf(`${EFFECT_IMPORT}Effect.runSync(Console.error('Error: boom'))`)).toEqual([
      'colouredStderrSink',
    ])
  })

  test('flags a yield* inside Effect.gen', () => {
    const source = `${EFFECT_IMPORT}const p = Effect.gen(function* () {
      yield* Console.error('Error: not found')
    })`
    expect(idsOf(source)).toEqual(['colouredStderrSink'])
  })

  test('flags an aliased import — the binding is checked, not the name', () => {
    const source = `import { Console as Term } from 'effect'\nTerm.error('Error: boom')`
    expect(idsOf(source)).toEqual(['colouredStderrSink'])
  })

  test('flags a namespace import of the Console module', () => {
    const source = `import * as Console from 'effect/Console'\nConsole.error('Error: boom')`
    expect(idsOf(source)).toEqual(['colouredStderrSink'])
  })

  test('flags the sink PASSED as a function, not only called', () => {
    // `cli-output.ts` really does `printJournalEntry(Console.log, …)`, so the
    // same shape with `error` is a live evasion route rather than a hypothesis.
    const source = `${EFFECT_IMPORT}printJournalEntry(Console.error, entry)`
    expect(idsOf(source)).toEqual(['colouredStderrSink'])
  })

  test('reports every offending call, not just the first', () => {
    const source = `${EFFECT_IMPORT}const p = Effect.gen(function* () {
      yield* Console.error('Error: one')
      yield* Console.error('')
      yield* Console.warn('Warning: two')
    })`
    expect(idsOf(source)).toHaveLength(3)
  })

  test('names the offending sink so the message is actionable', () => {
    const [message] = lint(`${EFFECT_IMPORT}Effect.runSync(Console.error('x'))`)
    expect(message?.message).toContain('Console.error')
    expect(message?.message).toContain('cli-output')
  })
})

describe('the global console', () => {
  test('flags console.error', () => {
    expect(idsOf(`console.error('Error: boom')`)).toEqual(['colouredStderrSink'])
  })

  test('flags console.warn', () => {
    expect(idsOf(`console.warn('Warning: stale')`)).toEqual(['colouredStderrSink'])
  })

  test('flags it when nothing declares the global either', () => {
    // Both halves of `isGlobalConsole`: a `Variable` with zero defs (above) and
    // no `Variable` at all (here). A rule that only handled one would look
    // green under whichever harness happened to declare the global.
    expect(
      lintWith(`console.error('Error: boom')`, configWithoutGlobals).map((m) => m.messageId)
    ).toEqual(['colouredStderrSink'])
  })
})

describe('negative controls — stdout, the sanctioned sink, and lookalikes', () => {
  test('Console.log is silent — Bun does not colour stdout', () => {
    expect(idsOf(`${EFFECT_IMPORT}Effect.runSync(Console.log('ready'))`)).toEqual([])
  })

  test('Console.log passed as a sink is silent — cli-output.ts does exactly this', () => {
    expect(idsOf(`${EFFECT_IMPORT}printJournalEntry(Console.log, entry)`)).toEqual([])
  })

  test('console.log is silent', () => {
    expect(idsOf(`console.log('ready')`)).toEqual([])
  })

  test('process.stderr.write is silent — it is the whole point of the rule', () => {
    expect(idsOf(`process.stderr.write('Error: boom\\n')`)).toEqual([])
  })

  test('the cli-output emitters are silent', () => {
    const source = `import { printJournalError, printFailure } from '@/infrastructure/logging/cli-output'
printJournalError('watch', 'Error: reload failed')
printFailure({ headline: 'Error: boom' })`
    expect(idsOf(source)).toEqual([])
  })

  test('a LOCAL object named Console is silent', () => {
    const source = `const Console = { error: (m) => process.stderr.write(m) }
Console.error('Error: boom')`
    expect(idsOf(source)).toEqual([])
  })

  test('a Console imported from somewhere other than effect is silent', () => {
    const source = `import { Console } from './my-console'\nConsole.error('Error: boom')`
    expect(idsOf(source)).toEqual([])
  })

  test('a parameter named console shadows the global and is silent', () => {
    const source = `const run = (console) => console.error('Error: boom')`
    expect(idsOf(source)).toEqual([])
  })

  test('a same-named method on an unrelated object is silent', () => {
    const source = `${EFFECT_IMPORT}logger.error('Error: boom')\nresult.warn('x')`
    expect(idsOf(source)).toEqual([])
  })

  test('a string or comment mentioning console.error is silent', () => {
    const source = `// console.error would colour this
const note = 'console.error wraps its output in ESC[31m'`
    expect(idsOf(source)).toEqual([])
  })
})

describe('isEffectConsoleBinding — the import-vs-name distinction, directly', () => {
  const bindingIn = (source: string): boolean => {
    // Drive the rule over the fixture and read the verdict off the report,
    // rather than hand-building a `Scope.Variable`: a fabricated variable would
    // test the test's idea of ESLint's scope model, not ESLint's.
    return lint(`${source}\nBINDING.error('x')`).length > 0
  }

  test('a named Console import from effect binds', () => {
    expect(bindingIn(`import { Console as BINDING } from 'effect'`)).toBe(true)
  })

  test('a namespace import from effect/Console binds', () => {
    expect(bindingIn(`import * as BINDING from 'effect/Console'`)).toBe(true)
  })

  test('a different named import from effect does not bind', () => {
    expect(bindingIn(`import { Effect as BINDING } from 'effect'`)).toBe(false)
  })

  test('a Console import from another package does not bind', () => {
    expect(bindingIn(`import { Console as BINDING } from 'node:console'`)).toBe(false)
  })

  test('the exported predicate rejects a missing variable', () => {
    expect(isEffectConsoleBinding(undefined)).toBe(false)
  })
})
