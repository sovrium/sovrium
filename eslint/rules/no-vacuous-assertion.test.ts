/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import rule, { hasTopLevelAlternation } from './no-vacuous-assertion'

/**
 * Behavioural contract for `sovrium/no-vacuous-assertion`.
 *
 * A lint rule that never fires is worse than no rule: it reads as coverage.
 * This one is doubly exposed to that, because it is ITSELF the gate against
 * assertions that pass without checking anything — a silently-inert version
 * would be the exact defect it exists to prevent.
 *
 * So both directions are pinned, and the NEGATIVE half is the load-bearing
 * one: `toBeDefined` on a value that genuinely may be undefined, an equality
 * against a DIFFERENT literal, a `toBeGreaterThanOrEqual(0)` on a signed
 * quantity, and a grouped alternation are all legitimate and must stay silent.
 * A draft that swept those in would have to be silenced with per-file disables,
 * which is the convention-over-structure failure the rule exists to end.
 *
 * Snippets are wrapped in an async function because `await` is a parse error at
 * top level under this parser, and a fatal parse message would otherwise be
 * mistaken for "no violation" — hence the assertion on `fatal`.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    plugins: { sovrium: { rules: { 'no-vacuous-assertion': rule } } },
    rules: { 'sovrium/no-vacuous-assertion': 'error' },
  },
] as unknown as Linter.Config[]

const lint = (body: string): readonly Linter.LintMessage[] => {
  const source = `async function f(executeQuery, expect, value, balance, delta, offset, page) { ${body} }`
  const messages = linter.verify(source, config, 't.js')

  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages
}

const idsOf = (body: string): readonly string[] => lint(body).map((m) => m.messageId ?? '?')

describe('executeQuery existence assertions', () => {
  test('flags the two-step shape that dominates the suite', () => {
    expect(
      idsOf(`const result = await executeQuery('SELECT 1'); expect(result).toBeDefined();`)
    ).toEqual(['vacuousQueryExistence'])
  })

  test('flags the inline shape', () => {
    expect(idsOf(`expect(await executeQuery('SELECT 1')).toBeDefined();`)).toEqual([
      'vacuousQueryExistence',
    ])
  })

  test('flags toBeTruthy and negated toBeUndefined, which assert the same nothing', () => {
    expect(idsOf(`const r = await executeQuery('S'); expect(r).toBeTruthy();`)).toEqual([
      'vacuousQueryExistence',
    ])
    expect(idsOf(`const r = await executeQuery('S'); expect(r).not.toBeUndefined();`)).toEqual([
      'vacuousQueryExistence',
    ])
  })

  test('stays silent on a real assertion about the query DATA', () => {
    expect(idsOf(`const r = await executeQuery('S'); expect(r.rowCount).toBe(3);`)).toEqual([])
    expect(idsOf(`const r = await executeQuery('S'); expect(r.rows).toHaveLength(2);`)).toEqual([])
    expect(idsOf(`const r = await executeQuery('S'); expect(r.rows[0].name).toBe('x');`)).toEqual(
      []
    )
  })

  test('stays silent on toBeDefined for a value that genuinely may be undefined', () => {
    expect(idsOf(`expect(value).toBeDefined();`)).toEqual([])
    expect(idsOf(`const row = value.rows[0]; expect(row).toBeDefined();`)).toEqual([])
  })

  test('treats a reassigned variable as unresolvable rather than as its first value', () => {
    expect(idsOf(`let r = await executeQuery('S'); r = value; expect(r).toBeDefined();`)).toEqual(
      []
    )
  })

  test('does not follow the value through a second hop — a documented blind spot', () => {
    expect(
      idsOf(`const r = await executeQuery('S'); const w = { r }; expect(w.r).toBeDefined();`)
    ).toEqual([])
  })
})

describe('literal self-comparison', () => {
  test('flags the placeholder', () => {
    expect(idsOf(`expect(true).toBe(true);`)).toEqual(['tautologicalComparison'])
  })

  test('flags the laundered form via a single-assignment local', () => {
    expect(idsOf(`const settled = true; expect(settled).toBe(true);`)).toEqual([
      'tautologicalComparison',
    ])
  })

  test('flags non-boolean literals compared against themselves', () => {
    expect(idsOf(`expect(1).toBe(1);`)).toEqual(['tautologicalComparison'])
    expect(idsOf(`expect('a').toEqual('a');`)).toEqual(['tautologicalComparison'])
  })

  test('stays silent when the two literals differ', () => {
    expect(idsOf(`expect(true).toBe(false);`)).toEqual([])
    expect(idsOf(`const settled = true; expect(settled).toBe(false);`)).toEqual([])
  })

  test('stays silent on a negated self-comparison, which CAN fail', () => {
    expect(idsOf(`expect(true).not.toBe(true);`)).toEqual([])
  })

  test('stays silent when the subject is a real expression', () => {
    expect(idsOf(`expect(value).toBe(true);`)).toEqual([])
  })
})

describe('non-negative floors', () => {
  test('flags a zero floor on a count-shaped name', () => {
    expect(idsOf(`expect(value.rowCount).toBeGreaterThanOrEqual(0);`)).toEqual([
      'vacuousNonNegative',
    ])
    expect(idsOf(`expect(value.rows.length).toBeGreaterThanOrEqual(0);`)).toEqual([
      'vacuousNonNegative',
    ])
  })

  test('flags the toBeGreaterThan(-1) spelling of the same nothing', () => {
    expect(idsOf(`expect(value.total).toBeGreaterThan(-1);`)).toEqual(['vacuousNonNegative'])
  })

  test('stays silent on a signed quantity, where the floor is a real claim', () => {
    expect(idsOf(`expect(balance).toBeGreaterThanOrEqual(0);`)).toEqual([])
    expect(idsOf(`expect(delta).toBeGreaterThanOrEqual(0);`)).toEqual([])
    expect(idsOf(`expect(offset).toBeGreaterThanOrEqual(0);`)).toEqual([])
  })

  test('stays silent on a floor that a broken implementation would miss', () => {
    expect(idsOf(`expect(value.rowCount).toBeGreaterThan(0);`)).toEqual([])
    expect(idsOf(`expect(value.rowCount).toBeGreaterThanOrEqual(1);`)).toEqual([])
  })
})

describe('top-level regex alternation (opt-in)', () => {
  const optIn = [
    {
      plugins: { sovrium: { rules: { 'no-vacuous-assertion': rule } } },
      rules: { 'sovrium/no-vacuous-assertion': ['error', { reportRegexAlternation: true }] },
    },
  ] as unknown as Linter.Config[]

  const idsWithOption = (body: string): readonly string[] => {
    const source = `async function f(executeQuery, expect, value) { ${body} }`
    const messages = linter.verify(source, optIn, 't.js')
    const fatal = messages.filter((m) => m.fatal)
    if (fatal.length > 0) throw new Error(`Fixture failed to parse: ${fatal[0]?.message}`)
    return messages.map((m) => m.messageId ?? '?')
  }

  test('is OFF by default — the benign case dominates the suite 192-to-few', () => {
    expect(
      idsOf(`expect(value).toMatch(/respectDoNotTrack["']?\\s*[:=]\\s*true|doNotTrack/);`)
    ).toEqual([])
    expect(idsOf(`expect(value).toMatch(/circular|cycle|recursive/);`)).toEqual([])
  })

  test('flags the live analytics instance when opted in', () => {
    expect(
      idsWithOption(`expect(value).toMatch(/respectDoNotTrack["']?\\s*[:=]\\s*true|doNotTrack/);`)
    ).toEqual(['ambiguousAlternation'])
  })

  test('stays silent when the alternation is grouped, even opted in', () => {
    expect(idsWithOption(`expect(value).toMatch(/prefix(?:a|b)suffix/);`)).toEqual([])
  })

  test('stays silent on a regex with no alternation at all', () => {
    expect(idsWithOption(`expect(value).toMatch(/doNotTrack/);`)).toEqual([])
  })
})

describe('hasTopLevelAlternation', () => {
  test('depth zero is what makes an alternation dangerous', () => {
    expect(hasTopLevelAlternation('a|b')).toBe(true)
    expect(hasTopLevelAlternation('(a|b)')).toBe(false)
    expect(hasTopLevelAlternation('x(a|b)y')).toBe(false)
    expect(hasTopLevelAlternation('(a)|(b)')).toBe(true)
  })

  test('a pipe inside a character class is a literal, not an alternation', () => {
    expect(hasTopLevelAlternation('[a|b]')).toBe(false)
    expect(hasTopLevelAlternation('[(]|x')).toBe(true)
  })

  test('an escaped pipe is a literal', () => {
    expect(hasTopLevelAlternation('a\\|b')).toBe(false)
  })
})

describe('chain shapes the rule must not mis-model', () => {
  test('an unknown chain segment is skipped rather than guessed at', () => {
    expect(idsOf(`expect(true).soft.toBe(true);`)).toEqual([])
  })

  test('a double negation is still an assertion of existence', () => {
    expect(idsOf(`const r = await executeQuery('S'); expect(r).not.not.toBeDefined();`)).toEqual([
      'vacuousQueryExistence',
    ])
  })

  test('a non-expect matcher call is ignored', () => {
    expect(idsOf(`page.toBe(true);`)).toEqual([])
  })
})

describe('same-operand comparison (every scope)', () => {
  test('flags an identifier or a member chain compared against itself', () => {
    expect(idsOf(`expect(value).toBe(value);`)).toEqual(['sameOperandComparison'])
    expect(idsOf(`expect(value.rows).toEqual(value.rows);`)).toEqual(['sameOperandComparison'])
  })

  test('stays silent when the operands differ or are re-evaluated calls', () => {
    expect(idsOf(`expect(value).toBe(balance);`)).toEqual([])
    expect(idsOf(`expect(value()).toBe(value());`)).toEqual([])
    expect(idsOf(`expect(value[offset]).toBe(value[offset]);`)).toEqual([])
  })

  test('stays silent when negated', () => {
    expect(idsOf(`expect(value).not.toBe(value);`)).toEqual([])
  })
})

/**
 * The unit-test shapes need real `import` declarations, so these fixtures are
 * whole modules rather than function bodies; `sourceType: 'module'` is the
 * flat-config default for a `.js` file.
 */
describe('unit-test shapes (opt-in)', () => {
  const unitConfig = [
    {
      plugins: { sovrium: { rules: { 'no-vacuous-assertion': rule } } },
      rules: { 'sovrium/no-vacuous-assertion': ['error', { unitTestShapes: true }] },
    },
  ] as unknown as Linter.Config[]

  const HEADER = `import { expect, test } from 'bun:test'
import { UserSchema, parseConfig, MAX_SIZE, MIRRORED_MAX_SIZE } from './user'
import { AliasSchema } from './alias'
import * as Mod from './mod'
import { config } from './config'
`

  const unitIds = (body: string, options: Linter.Config[] = unitConfig): readonly string[] => {
    const messages = linter.verify(`${HEADER}${body}`, options, 't.js')
    const fatal = messages.filter((m) => m.fatal)
    if (fatal.length > 0) throw new Error(`Fixture failed to parse: ${fatal[0]?.message}`)
    return messages.map((m) => m.messageId ?? '?')
  }

  test('is OFF by default, so specs/ sees none of these checks', () => {
    expect(unitIds(`test('t', () => { expect(UserSchema).toBeDefined() })`, config)).toEqual([])
    expect(unitIds(`test('t', () => { parseConfig('x') })`, config)).toEqual([])
  })

  describe('importExistence', () => {
    test('flags existence matchers on a bare import binding', () => {
      expect(unitIds(`test('t', () => { expect(UserSchema).toBeDefined() })`)).toEqual([
        'importExistence',
      ])
      expect(unitIds(`test('t', () => { expect(parseConfig).toBeTruthy() })`)).toEqual([
        'importExistence',
      ])
      expect(unitIds(`test('t', () => { expect(UserSchema).not.toBeUndefined() })`)).toEqual([
        'importExistence',
      ])
    })

    test('flags a member of a NAMESPACE import, which is itself a module export', () => {
      expect(unitIds(`test('t', () => { expect(Mod.parse).toBeDefined() })`)).toEqual([
        'importExistence',
      ])
    })

    test('stays silent on data read off a NAMED import, which may be absent', () => {
      expect(unitIds(`test('t', () => { expect(config.port).toBeDefined() })`)).toEqual([])
    })

    test('stays silent on a value COMPUTED from the export — the non-vacuous control', () => {
      expect(
        unitIds(`test('t', () => { const r = parseConfig('x'); expect(r).toBeDefined() })`)
      ).toEqual([])
      expect(
        unitIds(`test('t', () => { expect(UserSchema.make({ id: 1 })).toBeDefined() })`)
      ).toEqual([])
    })
  })

  describe('typeofImport', () => {
    test('flags typeof on an import compared against a type name', () => {
      expect(unitIds(`test('t', () => { expect(typeof parseConfig).toBe('function') })`)).toEqual([
        'typeofImport',
      ])
      expect(unitIds(`test('t', () => { expect(typeof Mod.fields).toBe('object') })`)).toEqual([
        'typeofImport',
      ])
    })

    test('stays silent on typeof a value the test produced', () => {
      expect(
        unitIds(
          `test('t', () => { const off = parseConfig('x'); expect(typeof off).toBe('function') })`
        )
      ).toEqual([])
    })
  })

  describe('importIdentity', () => {
    test('flags two PascalCase exports compared by identity (an alias)', () => {
      expect(unitIds(`test('t', () => { expect(AliasSchema).toBe(UserSchema) })`)).toEqual([
        'importIdentity',
      ])
    })

    test('stays silent on two SCREAMING_CASE constants, a mirrored-literal sync check', () => {
      expect(unitIds(`test('t', () => { expect(MAX_SIZE).toBe(MIRRORED_MAX_SIZE) })`)).toEqual([])
    })

    test('stays silent on toEqual, which compares structure rather than wiring', () => {
      expect(unitIds(`test('t', () => { expect(AliasSchema).toEqual(UserSchema) })`)).toEqual([])
    })
  })

  describe('testWithoutAssertion', () => {
    test('flags a running test whose body asserts nothing', () => {
      expect(unitIds(`test('t', () => { parseConfig('x') })`)).toEqual(['testWithoutAssertion'])
      expect(unitIds(`test.only('t', async () => { await parseConfig('x') })`)).toEqual([
        'testWithoutAssertion',
      ])
      expect(unitIds(`test.each([1, 2])('t %p', (n) => { parseConfig(n) })`)).toEqual([
        'testWithoutAssertion',
      ])
    })

    test('stays silent on a test that expects, asserts, or throws', () => {
      expect(unitIds(`test('t', () => { expect(parseConfig('x')).toBe(1) })`)).toEqual([])
      expect(unitIds(`test('t', () => { assertValid(parseConfig('x')) })`)).toEqual([])
      expect(
        unitIds(`test('t', () => { if (parseConfig('x') !== 1) throw new Error('bad') })`)
      ).toEqual([])
    })

    test('credits a same-file helper that asserts, one hop and two', () => {
      expect(
        unitIds(
          `const roundTrip = (v) => { expect(parseConfig(v)).toBe(v) }
test('t', () => { roundTrip('x') })`
        )
      ).toEqual([])
      expect(
        unitIds(
          `function inner(v) { expect(v).toBe(1) }
const outer = (v) => inner(v)
test('t', () => { outer(1) })`
        )
      ).toEqual([])
    })

    test('ignores tests that do not run', () => {
      expect(unitIds(`test.todo('t')`)).toEqual([])
      expect(unitIds(`test.skip('t', () => { parseConfig('x') })`)).toEqual([])
    })
  })
})
