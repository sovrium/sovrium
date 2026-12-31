/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import disableDirectivesConfig from './disable-directives.config'

/**
 * Behavioural contract for `eslint/disable-directives.config.ts`, run through
 * the REAL exported config (not a re-declaration of it), so a typo in a rule id
 * or a glob that stops matching fails here rather than going silent.
 *
 * `reportUnusedDisableDirectives` is off in this harness: the fixtures disable
 * rules that are not enabled, and the unused-directive report would otherwise
 * drown the signal under test.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
    linterOptions: { reportUnusedDisableDirectives: 'off' as const },
  },
  ...disableDirectivesConfig,
] as unknown as Linter.Config[]

const rulesOf = (source: string, filename = 'src/domain/probe.ts'): readonly string[] => {
  const messages = linter.verify(source, config, filename)
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages.map((m) => (m.ruleId ?? '?').replace('@eslint-community/eslint-comments/', ''))
}

describe('require-description', () => {
  test('flags a next-line directive with no reason', () => {
    expect(rulesOf(`// eslint-disable-next-line no-console\nconsole.log(1)`)).toEqual([
      'require-description',
    ])
  })

  test('flags a reason written on the line ABOVE the directive — the rule cannot read it', () => {
    expect(
      rulesOf(
        `// kept because the CLI prints here\n// eslint-disable-next-line no-console\nconsole.log(1)`
      )
    ).toEqual(['require-description'])
  })

  test('flags a block directive and a same-line directive', () => {
    expect(
      rulesOf(`/* eslint-disable no-console */\nconsole.log(1) // eslint-disable-line no-alert`)
    ).toEqual(['require-description', 'require-description'])
  })

  test('accepts a directive carrying ` -- <reason>`', () => {
    expect(
      rulesOf(
        `// eslint-disable-next-line no-console -- the CLI's only output channel\nconsole.log(1)`
      )
    ).toEqual([])
  })
})

describe('no-unlimited-disable', () => {
  test('flags a blanket disable even with a reason', () => {
    expect(rulesOf(`/* eslint-disable -- everything off */\nconst a = 1`)).toEqual([
      'no-unlimited-disable',
    ])
  })
})

describe('malformed pairs', () => {
  test('flags an enable that re-enables nothing', () => {
    expect(rulesOf(`/* eslint-enable no-console -- x */\nconst a = 1`)).toEqual([
      'no-unused-enable',
    ])
  })

  test('flags a duplicate disable of the same rule', () => {
    expect(
      rulesOf(
        `/* eslint-disable no-console -- a */\n/* eslint-disable no-console -- b */\nconsole.log(1)`
      )
    ).toEqual(['no-duplicate-disable'])
  })
})

describe('scope', () => {
  test('generated files are exempt — generators stamp a blanket disable on data', () => {
    expect(
      rulesOf(
        `/* eslint-disable */\nexport const X = 1`,
        'src/infrastructure/assets/x.generated.ts'
      )
    ).toEqual([])
  })

  test('scripts and specs are in scope', () => {
    expect(rulesOf(`// eslint-disable-next-line no-console\nx()`, 'scripts/dev/x.ts')).toEqual([
      'require-description',
    ])
    expect(rulesOf(`// eslint-disable-next-line no-console\nx()`, 'specs/x/y.spec.ts')).toEqual([
      'require-description',
    ])
  })
})
