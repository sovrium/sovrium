/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { adaptTallySnapshot } from './tally-adapter-service'
import { tallyPageId } from './tally-logic-service'

const FORM = JSON.parse(
  readFileSync(
    join(
      import.meta.dir,
      '../../../../../scripts/baselines/import-sources/tally/2026-10-19/samples/form.synthetic.json'
    ),
    'utf-8'
  )
) as unknown

const rules = adaptTallySnapshot(new Map([['raw/form.json', FORM]])).rules

const SLIDES = '00000000-0000-4000-8000-000000000016'

describe('tallyRulesOf', () => {
  test('a show rule names the input, the title block before it read as its question', () => {
    const shows = rules.filter((rule) => rule.kind === 'show')
    expect(shows.map((rule) => rule.target)).toEqual([SLIDES])
    expect(JSON.stringify(shows[0]?.when)).toContain('"right":"Workshop"')
    expect(shows[0]?.when?.combinator).toBe('or')
  })

  test('a nested group stays nested, a hidden field named by its name', () => {
    const require = rules.find((rule) => rule.kind === 'require')
    expect(require?.target).toBe(SLIDES)
    expect(require?.when?.rules[0]?.operator).toBe('group')
    expect(JSON.stringify(require?.when)).toContain('{"hidden":"utm_source"}')
  })

  test('a jump is taken after the question before its logic block', () => {
    const jump = rules.find((rule) => rule.kind === 'jump')
    expect(jump?.source).toBe(SLIDES)
    expect(jump?.target).toBe(tallyPageId(2))
  })

  test('a calculation step names its variable and keeps the source rule', () => {
    const step = rules.find((rule) => rule.kind === 'calculate')
    expect(step?.target).toBe('price')
    expect(step?.operation).toEqual({ operator: 'add', operand: { constant: 20 } })
    expect(JSON.stringify(step?.raw)).toContain('CALCULATE')
  })
})
