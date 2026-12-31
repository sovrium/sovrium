/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  classifyProbe,
  PUBLIC_CONTENT_CANARIES,
  rulesWithoutCanary,
} from './public-content-canaries'
import { pathRule, PLACEHOLDER_HOMES, scanText, type RuleId } from './public-content-rules'

// Refused values are assembled at run time: the gate reads this file too.
const s = (...parts: readonly string[]): string => parts.join('')

const link = (path: string): string => s('https://claude', '.ai/', path)

const rulesOf = (text: string, path = 'src/a.ts'): readonly RuleId[] =>
  scanText(path, text).map((finding) => finding.rule)

describe('canaries', () => {
  test('every rule has one that makes it fire', () => {
    expect(rulesWithoutCanary()).toEqual([])
    expect(rulesWithoutCanary([])).toContain('private-host')
  })

  test.each(PUBLIC_CONTENT_CANARIES.map((canary) => [canary.name, canary] as const))(
    '%s',
    (_name, canary) => {
      expect(classifyProbe(canary.input)).toBe(canary.expect === 'flag')
    }
  )
})

describe('scanText', () => {
  test('locates findings by line, in order, and never carries the text', () => {
    const text = ['ok', s('INC', '-042'), '', s('/Users/', 'jdupontel/x')].join('\n')
    expect(scanText('src/a.ts', text)).toEqual([
      { rule: 'incident-id', line: 2 },
      { rule: 'home-path', line: 4 },
    ])
  })

  test('puts a finding in the first column on its own line', () => {
    expect(scanText('src/a.ts', s('\n\nINC', '-042'))).toEqual([{ rule: 'incident-id', line: 3 }])
  })

  test('reads the path as well, as line 0', () => {
    expect(scanText(s('docs/INC', '-042.md'), '')).toEqual([{ rule: 'incident-id', line: 0 }])
  })

  test('an address counts once, under the provider rule or the domain rule', () => {
    expect(rulesOf(s('a.b@', 'gmail.com'))).toEqual(['mailbox-provider'])
    expect(rulesOf(s('a.b@', 'yahoo.co.uk'))).toEqual(['mailbox-provider'])
    expect(rulesOf(s('a.b@canary-studio', '.fr'))).toEqual(['email-domain'])
    // A domain that merely ends like a reserved one can be bought.
    expect(rulesOf(s('a@notexample', '.com'))).toEqual(['email-domain'])
  })

  test('a third-party notice keeps its author addresses', () => {
    expect(rulesOf(s('a.b@', 'gmail.com'), 'licenses/x.txt')).toEqual([])
  })

  test('a private address is refused only where real machines are described', () => {
    const text = s('10', '.4.4.9')
    expect(rulesOf(text, 'specs/a.spec.ts')).toEqual([])
    expect(rulesOf(text, 'docs/infrastructure/a.md')).toEqual(['ip-address'])
  })

  test('a number that cannot be an address is not one', () => {
    expect(rulesOf(s('version 300', '.1.2.3 and 1.2.3.4.5'))).toEqual([])
  })

  test('French numbers count once, whatever their spelling', () => {
    const spellings = ['06 XX 11 22 33', '+33 6 XX 11 22 33', '+33 (0)6 XX 11 22 33', '06XX112233']
    for (const spelling of spellings)
      expect(rulesOf(spelling.replace('XX', '70'))).toEqual(['phone-number'])
  })

  test('digits of an identifier, a date or a decimal are no phone number', () => {
    expect(rulesOf('id-0670112233445 2026-10-19 0.0670112233 a0670112233')).toEqual([])
    expect(rulesOf('0123456789')).toEqual([])
  })

  test('an advisory id matches whatever its case', () => {
    expect(rulesOf(s('ghsa-', 'zzzz-2222-3333'))).toEqual(['advisory-id'])
    expect(rulesOf('ghsa-px8p-9vwx-vf98')).toEqual([])
  })

  test('placeholder homes hold no upper case, since names are compared in lower case', () => {
    expect([...PLACEHOLDER_HOMES].filter((name) => name !== name.toLowerCase())).toEqual([])
  })
})

describe('wording rules', () => {
  test('a link is private by its kind of page, not by its host', () => {
    expect(rulesOf(link('artifact/ZzCanaryZzCanary12'))).toEqual(['private-link'])
    expect(rulesOf(link('code/artifact/00000000-1111'))).toEqual(['private-link'])
    expect(rulesOf(link('oauth/client.json'))).toEqual([])
    // No folder is excused: an artifact is its author's, whoever copied the link.
    const baseline = 'scripts/baselines/design-system-adapters/x/page.md'
    expect(rulesOf(link('artifact/ZzCanaryZzCanary12'), baseline)).toEqual(['private-link'])
  })

  test('a company number needs its checksum and a word that names it', () => {
    expect(rulesOf(s('SIREN 100', ' 000 009'))).toEqual(['company-number'])
    expect(rulesOf('SIREN 100 000 008')).toEqual([])
    expect(rulesOf(s('100 000', ' 009 rows'))).toEqual([])
    // A right SIREN inside a SIRET whose own check digit is wrong is no real number.
    expect(rulesOf('SIRET 100 000 009 00018')).toEqual([])
  })

  test('a plan label is refused, wrapped or not, except in the decision log', () => {
    expect(rulesOf(s('wave', ' 3'))).toEqual(['programme-label'])
    expect(rulesOf(s('// lands in wave', '\n// 3'))).toEqual(['programme-label'])
    expect(rulesOf(s('wave', ' 3'), 'docs/user-stories/decisions.md')).toEqual([])
    expect(rulesOf('rounds 10 to 59 seconds')).toEqual([])
  })

  test('a departed folder is refused as a path, not as a word', () => {
    expect(rulesOf(s('apps/', 'website/app.ts'))).toEqual(['departed-folder'])
    expect(rulesOf('/apps/website and template-apps/docs and apps/crm/app.yaml')).toEqual([])
  })

  test('a note given as a source is refused, a sentence about memory is not', () => {
    expect(rulesOf(s('see project', ' memory: "binary first"'))).toEqual(['memory-citation'])
    expect(rulesOf(s('(documented in user', ' memory)'))).toEqual(['memory-citation'])
    expect(rulesOf(s('(see memory entry\n * `project', '-zz-canary`)'))).toEqual([
      'memory-citation',
    ])
    // One citation counts once, whatever shapes it matches.
    expect(rulesOf(s('- Project memory: `reference', '_zz_a_b_c`'))).toEqual(['memory-citation'])
    expect(rulesOf(s('(per project', ' memory `feed', 'back_zz-a`)'))).toEqual(['memory-citation'])
    expect(rulesOf('the checks are in § No project memory (every agent)')).toEqual([])
    expect(rulesOf('kept in memory for the user; reference_id, feedback_form_id')).toEqual([])
  })
})

describe('pathRule', () => {
  test('names one rule, the widest first', () => {
    expect(pathRule('.claude/agent-memory/x/reviews/2026-01-01.md')).toBe('agent-memory')
    expect(pathRule('docs/audits/2026-01-01.pdf')).toBe('archive-folder')
    expect(pathRule('docs/2026-01-01-plan.md')).toBe('dated-document')
    expect(pathRule('docs/a.PDF')).toBe('file-type')
  })

  test('lets ordinary files through, a dated data file included', () => {
    expect(pathRule('docs/archive.md')).toBeUndefined()
    expect(pathRule('src/research-notes/a.ts')).toBeUndefined()
    expect(pathRule('scripts/baselines/2026-01-01/data.json')).toBeUndefined()
  })

  test('product media is allowed by folder AND extension', () => {
    expect(pathRule('src/templates/a/public/intro.webm')).toBeUndefined()
    expect(pathRule('src/templates/a/server.log')).toBe('file-type')
    expect(pathRule('src/a/intro.webm')).toBe('file-type')
  })
})
