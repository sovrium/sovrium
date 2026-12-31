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
  DEFAULT_EXEMPT_FILES,
  classifyEnvelope,
  staticKeyName,
} from './no-bare-error-envelope'

/**
 * Behavioural contract for `sovrium/no-bare-error-envelope`.
 *
 * The discriminating pair comes from `forms.ts`, four lines apart in the real
 * file: `{ error: 'parent_missing', message }` passes and `{ error: 'invalid
 * request' }` reports. If those two were ever on the same side, the rule would
 * be measuring nothing.
 *
 * The spread case is the other load-bearing one. `{ ...base, error }` may carry
 * `message` through `base`; reporting it would leave a correct site with no fix
 * but a disable comment, which is how a rule earns its way out of a config.
 *
 * The harness carries an explicit `files` glob because flat config matches only
 * JavaScript extensions by default — a `.ts` filename otherwise lints NOTHING.
 */
const linter = new Linter({ configType: 'flat' })

const configWith = (options?: Readonly<Record<string, unknown>>): Linter.Config[] =>
  [
    {
      files: ['**/*.{js,ts,tsx}'],
      plugins: { sovrium: { rules: { 'no-bare-error-envelope': rule } } },
      rules: { 'sovrium/no-bare-error-envelope': options ? ['error', options] : 'error' },
      languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
    },
  ] as unknown as Linter.Config[]

// The default filename is SYNTHETIC — there is no `probe.ts` — but its
// directory has to be one the rule's real `files` glob covers, or a reader
// checking this harness against the config learns the wrong thing: hence a slug
// directory.
const lintIn = (
  source: string,
  filename = 'src/presentation/api/tables/probe.ts',
  options?: Readonly<Record<string, unknown>>
): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, configWith(options), filename)
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages
}

const idsOf = (source: string): readonly string[] => lintIn(source).map((m) => m.messageId ?? '?')

describe('harness', () => {
  test('the fixture path is actually linted', () => {
    expect(idsOf(`return c.json({ error: 'nope' }, 400)`)).not.toEqual([])
  })
})

describe('the failing case — an envelope with no message', () => {
  test('flags a slug-only envelope with a status', () => {
    expect(idsOf(`return c.json({ error: 'invalid request' }, 400)`)).toEqual(['bareEnvelope'])
  })

  test('flags a slug-only envelope with no status', () => {
    expect(idsOf(`return c.json({ error })`)).toEqual(['bareEnvelope'])
  })

  test('flags an envelope carrying extra keys that are not message', () => {
    expect(idsOf(`return c.json({ error: 'form not yet open', opensAt }, 403)`)).toEqual([
      'bareEnvelope',
    ])
  })

  test('flags a quoted error key', () => {
    expect(idsOf(`return c.json({ 'error': 'x' }, 500)`)).toEqual(['bareEnvelope'])
  })

  test('flags regardless of the receiver name — the method carries the meaning', () => {
    expect(idsOf(`return ctx.json({ error: 'x' }, 400)`)).toEqual(['bareEnvelope'])
  })

  test('names the offending keys in the report', () => {
    const [first] = lintIn(`return c.json({ error: 'x', opensAt }, 403)`)
    expect(first?.message).toContain('{ error, opensAt }')
  })
})

describe('the passing case', () => {
  test('SILENT when message sits beside the slug — the real forms.ts shape', () => {
    expect(idsOf(`return c.json({ error: 'parent_missing', message }, 422)`)).toEqual([])
  })

  test('SILENT on the canonical envelope', () => {
    expect(
      idsOf(`return c.json({ success: false, message, code: 'BAD_REQUEST', errors }, 400)`)
    ).toEqual([])
  })

  test('SILENT on a success payload that happens to be JSON', () => {
    expect(idsOf(`return c.json({ records, total }, 200)`)).toEqual([])
  })

  test('SILENT on a spread — message may arrive through it, and guessing is worse', () => {
    expect(idsOf(`return c.json({ ...base, error }, 400)`)).toEqual([])
  })

  test('SILENT on a non-literal first argument', () => {
    expect(idsOf(`return c.json(buildEnvelope(failure), 400)`)).toEqual([])
  })

  test('SILENT on a computed error key — undecidable, so not reported', () => {
    expect(idsOf(`return c.json({ [key]: 'x' }, 400)`)).toEqual([])
  })

  test('SILENT on .json() that is not an envelope at all', () => {
    expect(idsOf(`const body = await c.req.json()`)).toEqual([])
  })
})

describe('file exemptions', () => {
  const bare = `return c.json({ error: 'legacy' }, 400)`

  test.each(DEFAULT_EXEMPT_FILES)('SILENT in %s', (file) => {
    expect(lintIn(bare, file)).toEqual([])
  })

  test('the same source REPORTS in a neighbouring file — the exemption is the path', () => {
    expect(lintIn(bare, 'src/presentation/api/connections/routes.ts')).not.toEqual([])
  })

  test('an explicit exemptFiles list REPLACES the default', () => {
    expect(
      lintIn(bare, DEFAULT_EXEMPT_FILES[0] ?? '', { exemptFiles: ['some/other/file.ts'] })
    ).not.toEqual([])
  })

  test('an absolute path still matches by suffix', () => {
    // Absolute, but under cwd: flat config declines to configure a file outside
    // the config root, which would make this assertion pass for the wrong reason.
    expect(lintIn(bare, `${process.cwd()}/${DEFAULT_EXEMPT_FILES[0] ?? ''}`)).toEqual([])
  })
})

describe('classifyEnvelope — three answers, not two', () => {
  const classifyIn = (source: string): string => {
    const local = new Linter({ configType: 'flat' })
    let found = 'not-visited'
    const probe = {
      files: ['**/*.ts'],
      plugins: {
        p: {
          rules: {
            probe: {
              create() {
                return {
                  ObjectExpression(node: unknown) {
                    if (found === 'not-visited') found = classifyEnvelope(node as never)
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
    ['const o = { error: "x" }', 'bare'],
    ['const o = { error: "x", message: "y" }', 'ok'],
    ['const o = { ...b, error: "x" }', 'unknown'],
    ['const o = { records: [] }', 'ok'],
  ] as const)('%s -> %s', (source, expected) => {
    expect(classifyIn(source)).toBe(expected)
  })
})

describe('staticKeyName — identifier and string literal, never computed', () => {
  const keysIn = (source: string): readonly (string | undefined)[] => {
    const local = new Linter({ configType: 'flat' })
    const found: (string | undefined)[] = []
    const probe = {
      files: ['**/*.ts'],
      plugins: {
        p: {
          rules: {
            probe: {
              create() {
                return {
                  Property(node: unknown) {
                    found.push(staticKeyName(node as never))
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

  test('reads identifiers and string literals, and refuses computed keys', () => {
    expect(keysIn('const o = { a: 1, "b": 2, [c]: 3 }')).toEqual(['a', 'b', undefined])
  })
})
