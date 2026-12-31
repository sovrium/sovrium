/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { ComparisonOperatorSchema } from '@/domain/models/app/automations/conditions'
import {
  BRANCH_MODE_DEFAULTS,
  CONDITION_OPERATORS,
  FUNCTION_MAPPINGS,
  lookupFunction,
} from './expression-mappings'

/**
 * The template engine's source, read as text: the domain may not import the
 * infrastructure, so a helper name is checked against the files that register
 * the helpers.
 */
const TEMPLATES = join(import.meta.dir, '..', '..', '..', '..', 'infrastructure', 'templates')
const ENGINE = readdirSync(TEMPLATES)
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
  .map((file) => readFileSync(join(TEMPLATES, file), 'utf-8'))
  .join('\n')
const BUILT_IN = new Set(['if', 'each', 'with', 'unless', 'lookup'])
const isHelper = (name: string): boolean =>
  BUILT_IN.has(name) || ENGINE.includes(`'${name}'`) || ENGINE.includes(`"${name}"`)

describe('FUNCTION_MAPPINGS', () => {
  test('every row names a documented helper, once per source function', () => {
    for (const rows of Object.values(FUNCTION_MAPPINGS)) {
      for (const row of rows) expect(isHelper(row.helper)).toBe(true)
      const sources = rows.map((row) => row.source)
      expect(new Set(sources).size).toBe(sources.length)
    }
  })

  test('maps a Make function and leaves an unlisted one to a TODO', () => {
    expect(lookupFunction('make', 'formatDate')?.helper).toBe('formatDate')
    expect(lookupFunction('make', 'capitalize')).toBeUndefined()
    expect(lookupFunction('n8n', 'toUpperCase')).toBeUndefined()
  })
})

describe('CONDITION_OPERATORS', () => {
  test('every target is a Sovrium comparison operator', () => {
    const operators = new Set(ComparisonOperatorSchema.literals)
    for (const rows of Object.values(CONDITION_OPERATORS)) {
      for (const target of Object.values(rows)) expect(operators.has(target)).toBe(true)
    }
  })

  test('a case-insensitive n8n comparison has no row', () => {
    expect(CONDITION_OPERATORS.n8n['string:equals']).toBe('equals')
    expect(CONDITION_OPERATORS.n8n['string:equals:ci']).toBeUndefined()
  })
})

describe('BRANCH_MODE_DEFAULTS', () => {
  test('a Make router and a Zapier path run every matching branch', () => {
    expect(BRANCH_MODE_DEFAULTS.make).toBe('all-matching')
    expect(BRANCH_MODE_DEFAULTS.zapier).toBe('all-matching')
    expect(BRANCH_MODE_DEFAULTS.n8n).toBe('first-match')
  })
})
