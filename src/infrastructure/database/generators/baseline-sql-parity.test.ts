/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeAiSummaryBaseline,
  computeAiTranslateBaseline,
  DEFAULT_SUMMARY_CAP,
} from '@/domain/models/app/tables/ai-compute-baseline'
import { generateAiCategorizeTriggers } from './ai-categorize-triggers'
import { generateAiExtractTriggers } from './ai-extract-triggers'
import { JS_WHITESPACE_CODE_POINTS, trimWhitespaceSql } from './ai-field-triggers'
import { generateAiGenerateTriggers } from './ai-generate-triggers'
import { generateAiSentimentTriggers } from './ai-sentiment-triggers'
import { generateAiSummaryTriggers } from './ai-summary-triggers'
import { generateAiTagTriggers } from './ai-tag-triggers'
import { generateAiTranslateTriggers } from './ai-translate-triggers'
import type { Table } from '@/domain/models/app/tables'

/**
 * TS↔SQL baseline parity.
 *
 * The Postgres triggers compute the deterministic baseline inline in PL/pgSQL
 * while SQLite (and the shared spec) compute it in pure TS via
 * `@/domain/models/app/tables/ai-compute-baseline`. For the simple kinds the SQL is
 * left inline — these tests assert the emitted PL/pgSQL produces the SAME value
 * the TS function specifies, by checking the emitted SQL contains the canonical
 * transform expression keyed to the SAME cap/trim the TS function uses. This is
 * the guard against the two implementations silently diverging.
 */

const summaryTable = (maxLength?: number): Table =>
  ({
    id: 1,
    name: 'articles',
    fields: [
      { id: 1, name: 'body', type: 'long-text' },
      {
        id: 2,
        name: 'summary',
        type: 'ai-summary',
        sourceFields: ['body'],
        computeOn: 'create',
        ...(maxLength !== undefined ? { maxLength } : {}),
      },
    ],
  }) as unknown as Table

const translateTable = (): Table =>
  ({
    id: 1,
    name: 'articles',
    fields: [
      { id: 1, name: 'body', type: 'long-text' },
      {
        id: 2,
        name: 'translated',
        type: 'ai-translate',
        sourceFields: ['body'],
        targetLanguage: 'fr',
        computeOn: 'create',
      },
    ],
  }) as unknown as Table

/** Concatenate a statement bundle into one SQL blob for substring assertions. */
const sql = (statements: readonly string[]): string => statements.join('\n')

/** The trim every trigger applies, as the emitted SQL spells it. */
const TRIM = trimWhitespaceSql('source_content')

describe('ai-summary baseline: PL/pgSQL ↔ TS parity', () => {
  test('the emitted SQL uses left(<trim>(source_content), cap) with the TS default cap', () => {
    const blob = sql(generateAiSummaryTriggers(summaryTable()))
    // SQL transform for the baseline value:
    expect(blob).toContain(`NEW.summary = left(${TRIM}, ${DEFAULT_SUMMARY_CAP})`)
    // TS function uses the same default cap for the same input shape.
    const input = 'x'.repeat(DEFAULT_SUMMARY_CAP + 25)
    expect(computeAiSummaryBaseline(input, {})).toHaveLength(DEFAULT_SUMMARY_CAP)
  })

  test('an explicit maxLength flows identically into the SQL cap and the TS cap', () => {
    const blob = sql(generateAiSummaryTriggers(summaryTable(40)))
    expect(blob).toContain(`NEW.summary = left(${TRIM}, 40)`)
    // For the same input, the TS baseline applies the same left(btrim(), 40).
    expect(computeAiSummaryBaseline('   padded source content here   ', { maxLength: 40 })).toBe(
      'padded source content here'
    )
  })

  test('representative input: TS reproduces the documented left(btrim(), cap) transform', () => {
    // PL/pgSQL `left(btrim('  hello world  '), 5)` === 'hello'.
    expect(computeAiSummaryBaseline('  hello world  ', { maxLength: 5 })).toBe('hello')
  })
})

describe('ai-translate baseline: PL/pgSQL ↔ TS parity', () => {
  test('the emitted SQL uses the shared trim for the baseline value', () => {
    const blob = sql(generateAiTranslateTriggers(translateTable()))
    expect(blob).toContain(`NEW.translated = ${TRIM}`)
  })

  test('representative input: TS reproduces the documented btrim() transform', () => {
    // PL/pgSQL `btrim('  bonjour  ')` === 'bonjour'.
    expect(computeAiTranslateBaseline('  bonjour  ')).toBe('bonjour')
  })
})

describe('the trim: one whitespace set on both engines', () => {
  test('the SQL trims exactly the characters the TS baseline trims (JavaScript `\\s`)', () => {
    const matched = Array.from({ length: 0x1_00_00 }, (_, cp) => cp).filter(
      (cp) => (cp < 0xd8_00 || cp > 0xdf_ff) && /\s/.test(String.fromCharCode(cp))
    )
    expect([...JS_WHITESPACE_CODE_POINTS]).toEqual(matched)
    expect(TRIM).toBe(
      `btrim(source_content, ${matched.map((cp) => `chr(${String(cp)})`).join(' || ')})`
    )
  })

  test('the TS baseline trims tabs, line breaks and Unicode spaces, and an all-space source is empty', () => {
    const spaces = String.fromCharCode(0x00_a0, 0x30_00, 0xfe_ff)
    expect(computeAiSummaryBaseline(`${spaces}\t\n Harbour.\r\n${spaces}`, {})).toBe('Harbour.')
    expect(computeAiTranslateBaseline(`\t ${spaces}\n`)).toBe('')
  })

  test('every AI-field trigger uses the shared trim, and no bare btrim is left', () => {
    const table = {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'body', type: 'long-text' },
        { id: 2, name: 'summary', type: 'ai-summary', sourceFields: ['body'] },
        {
          id: 3,
          name: 'translated',
          type: 'ai-translate',
          sourceFields: ['body'],
          targetLanguage: 'fr',
        },
        {
          id: 4,
          name: 'category',
          type: 'ai-categorize',
          sourceFields: ['body'],
          categories: ['a'],
        },
        { id: 5, name: 'tags', type: 'ai-tag', sourceFields: ['body'], tags: ['a'] },
        { id: 6, name: 'mood', type: 'ai-sentiment', sourceFields: ['body'] },
        {
          id: 7,
          name: 'facts',
          type: 'ai-extract',
          sourceFields: ['body'],
          schema: { type: 'object', properties: { who: { type: 'string' } } },
        },
        { id: 8, name: 'pitch', type: 'ai-generate', sourceFields: ['body'], prompt: 'Pitch it' },
      ],
    } as unknown as Table
    const generators = [
      generateAiSummaryTriggers,
      generateAiTranslateTriggers,
      generateAiCategorizeTriggers,
      generateAiTagTriggers,
      generateAiSentimentTriggers,
      generateAiExtractTriggers,
      generateAiGenerateTriggers,
    ]
    for (const generate of generators) {
      const blob = sql(generate(table))
      expect(blob).toContain(TRIM)
      expect(blob).not.toContain('btrim(source_content)')
      expect(blob).not.toContain('${')
    }
  })
})
