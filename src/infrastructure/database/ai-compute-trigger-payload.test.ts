/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  BASELINE_FINGERPRINT_KEY,
  createdFunctionName,
  PENDING_MARK_MARKER,
  fingerprintOfPayload,
  REFINEMENT_REQUESTER_SETTING,
  REQUESTER_PAYLOAD_ENTRY,
  requesterOfPayload,
  stampRefinementRequester,
  STALE_AI_COMPUTE_TRIGGER_SQL,
} from './ai-compute-trigger-payload'
import { generateAiCategorizeTriggers } from './generators/ai-categorize-triggers'
import { generateAiExtractTriggers } from './generators/ai-extract-triggers'
import { stampAiStatusKeys, trimWhitespaceSql } from './generators/ai-field-triggers'
import { generateAiGenerateTriggers } from './generators/ai-generate-triggers'
import { generateAiSentimentTriggers } from './generators/ai-sentiment-triggers'
import { generateAiSummaryTriggers } from './generators/ai-summary-triggers'
import { generateAiTagTriggers } from './generators/ai-tag-triggers'
import { generateAiTranslateTriggers } from './generators/ai-translate-triggers'
import type { Table } from '@/domain/models/app/tables'

describe('requesterOfPayload', () => {
  test('reads the writer the trigger copied into the notification', () => {
    expect(requesterOfPayload(JSON.parse('{"table":"articles","requester":"user-42"}'))).toBe(
      'user-42'
    )
  })

  test('tolerates a payload with no writer, a null one or an empty one', () => {
    expect(requesterOfPayload({ table: 'articles' })).toBeUndefined()
    expect(requesterOfPayload({ table: 'articles', requester: null })).toBeUndefined()
    expect(requesterOfPayload({ table: 'articles', requester: '' })).toBeUndefined()
    expect(requesterOfPayload({ table: 'articles', requester: 42 })).toBeUndefined()
    expect(requesterOfPayload(undefined)).toBeUndefined()
  })
})

describe('REQUESTER_PAYLOAD_ENTRY', () => {
  test('reads the transaction-local setting, NULL when unset or empty', () => {
    expect(REQUESTER_PAYLOAD_ENTRY).toBe(
      `'requester', NULLIF(current_setting('${REFINEMENT_REQUESTER_SETTING}', true), '')`
    )
  })
})

/** A raw-SQL runner that records what it is asked to run. */
const recording = () => {
  const calls: unknown[] = []
  const runner = {
    execute: async (query: unknown) => {
      calls.push(query)
      return []
    },
    all: async (query: unknown) => {
      calls.push(query)
      return []
    },
  }
  return { calls, runner }
}

describe('stampRefinementRequester', () => {
  test('sets nothing on SQLite, nor for a write no person made', async () => {
    const { calls, runner } = recording()
    await stampRefinementRequester(runner as never, 'sqlite', 'user-42')
    await stampRefinementRequester(runner as never, 'postgres', undefined)
    expect(calls).toEqual([])
  })

  test('sets the requester on PostgreSQL, with the id bound', async () => {
    const { calls, runner } = recording()
    await stampRefinementRequester(runner as never, 'postgres', "user'42")
    expect(calls).toHaveLength(1)
    expect(JSON.stringify(calls[0])).not.toContain("set_config('sovrium.requester_id', 'user")
  })
})

describe('the stale AI-field trigger probe', () => {
  const articles = {
    id: 1,
    name: 'Articles',
    fields: [
      { id: 1, name: 'body', type: 'long-text' },
      { id: 2, name: 'summary', type: 'ai-summary', sourceFields: ['body'], computeOn: 'create' },
    ],
  } as unknown as Table

  test('reads the name of the function a generated trigger bundle writes, as the catalog stores it', () => {
    const [functionSql] = generateAiSummaryTriggers(articles)
    expect(createdFunctionName(functionSql ?? '')).toBe('compute_articles_summary_summary')
    expect(createdFunctionName('DROP TRIGGER IF EXISTS x ON y')).toBeUndefined()
    expect(createdFunctionName(`CREATE OR REPLACE FUNCTION ${'a'.repeat(70)}()`)).toHaveLength(63)
  })

  test('a function this binary writes carries the setting the probe looks for', () => {
    const [functionSql] = generateAiSummaryTriggers(articles)
    expect(functionSql).toContain(REFINEMENT_REQUESTER_SETTING)
    expect(STALE_AI_COMPUTE_TRIGGER_SQL).toContain(`NOT LIKE '%${REFINEMENT_REQUESTER_SETTING}%'`)
    expect(STALE_AI_COMPUTE_TRIGGER_SQL).toContain('proname = $1')
  })
})

/** One table declaring every AI kind, each reading `body` (generate reads two). */
const everyKindConfig = {
  id: 1,
  name: 'Products',
  fields: [
    { id: 1, name: 'body', type: 'long-text' },
    { id: 2, name: 'title', type: 'single-line-text' },
    { id: 3, name: 'summary', type: 'ai-summary', sourceFields: ['body'] },
    {
      id: 4,
      name: 'category',
      type: 'ai-categorize',
      sourceFields: ['body'],
      categories: ['Billing', 'Technical', 'Other'],
    },
    { id: 5, name: 'labels', type: 'ai-tag', sourceFields: ['body'], tags: ['urgent', 'vip'] },
    {
      id: 6,
      name: 'facts',
      type: 'ai-extract',
      sourceFields: ['body'],
      schema: { type: 'object', properties: { amount: { type: 'string' } } },
    },
    { id: 7, name: 'mood', type: 'ai-sentiment', sourceFields: ['body'] },
    { id: 8, name: 'body_en', type: 'ai-translate', sourceFields: ['body'], targetLanguage: 'en' },
    {
      id: 9,
      name: 'pitch',
      type: 'ai-generate',
      sourceFields: ['title', 'body'],
      prompt: 'Write a pitch for {{title}}: {{body}}',
      systemPrompt: 'You write short product pitches.',
      model: 'gpt-4o-mini',
      temperature: 0.4,
      maxTokens: 200,
    },
  ],
} as unknown as Table

/** The table as the schema step hands it to the generators: stamped with its status key. */
const [everyKind = everyKindConfig] = stampAiStatusKeys([everyKindConfig], 'shop')

const generators = {
  'ai-summary': generateAiSummaryTriggers,
  'ai-categorize': generateAiCategorizeTriggers,
  'ai-tag': generateAiTagTriggers,
  'ai-extract': generateAiExtractTriggers,
  'ai-sentiment': generateAiSentimentTriggers,
  'ai-translate': generateAiTranslateTriggers,
  'ai-generate': generateAiGenerateTriggers,
} as const

/** The `json_build_object(...)` the function hands to pg_notify. */
const notifyPayloadOf = (functionSql: string): string => {
  const start = functionSql.indexOf('notify_payload := json_build_object(')
  const end = functionSql.indexOf(')::text;', start)
  return functionSql.slice(start, end)
}

describe('the AI-field notification carries no record content', () => {
  test.each(Object.entries(generators))(
    '%s: the payload reads no column of the record but its id and the baseline fingerprint',
    (_kind, generate) => {
      const [functionSql = ''] = generate(everyKind)
      const payload = notifyPayloadOf(functionSql)
      expect(payload).toContain("'record_id', NEW.id")
      expect(payload).toContain(`'${BASELINE_FINGERPRINT_KEY}', md5(NEW.`)
      const columnReads = [...payload.matchAll(/NEW\.("?[A-Za-z_][A-Za-z0-9_]*"?)/g)].map(
        (match) => match[1]
      )
      expect(columnReads.length).toBe(2)
      expect(columnReads[0]).toBe('id')
      expect(payload).not.toContain('source_content')
      expect(payload).not.toContain("'value'")
      expect(payload).not.toContain("'source'")
      expect(payload).not.toContain("'prompt'")
    }
  )

  test.each(Object.entries(generators))(
    '%s: the payload stays under 1 KB whatever the record holds',
    (_kind, generate) => {
      const [functionSql = ''] = generate(everyKind)
      // Longest values each entry can take: the names, a requester id, a 32-hex fingerprint.
      const payload = notifyPayloadOf(functionSql)
        .replace('NEW.id', '2147483647')
        .replace(/NULLIF\(current_setting\([^)]*\)[^)]*\)/, `'${'u'.repeat(64)}'`)
        .replace(/md5\([^)]*\)/, `'${'f'.repeat(32)}'`)
      expect(new TextEncoder().encode(payload).length).toBeLessThan(1024)
    }
  )

  test('a payload names its fingerprint, or none', () => {
    expect(fingerprintOfPayload({ [BASELINE_FINGERPRINT_KEY]: 'abc' })).toBe('abc')
    expect(fingerprintOfPayload({ [BASELINE_FINGERPRINT_KEY]: null })).toBeUndefined()
    expect(fingerprintOfPayload(undefined)).toBeUndefined()
  })
})

/** `prosrc NOT LIKE '%x%'`, the only pattern shape the probe uses. */
const flaggedByProbe = (prosrc: string): boolean =>
  [...STALE_AI_COMPUTE_TRIGGER_SQL.matchAll(/prosrc NOT LIKE '%([^%']+)%'/g)].some(
    ([, marker]) => !prosrc.includes(marker ?? '')
  )

describe('the upgrade probe and the notification shape', () => {
  test('flags a function that has the requester but still carries record content', () => {
    const older = `BEGIN notify_payload := json_build_object('kind', 'translate',
      'record_id', NEW.id, 'requester', NULLIF(current_setting('${REFINEMENT_REQUESTER_SETTING}', true), ''),
      'value', NEW.body_en, 'source', left(source_content, 4000))::text; END;`
    expect(flaggedByProbe(older)).toBe(true)
  })

  test('flags a function older still, with neither the requester nor the fingerprint', () => {
    expect(flaggedByProbe("json_build_object('source', left(source_content, 4000))")).toBe(true)
  })

  test('flags a current function whose source is trimmed of spaces only', () => {
    const [functionSql = ''] = generators['ai-summary'](everyKind)
    const spacesOnly = functionSql.replaceAll(
      trimWhitespaceSql('source_content'),
      'btrim(source_content)'
    )
    expect(spacesOnly).not.toContain('chr(12288)')
    expect(flaggedByProbe(spacesOnly)).toBe(true)
  })

  test.each(Object.entries(generators))(
    '%s: a function this binary writes is current',
    (_kind, generate) => {
      const [functionSql = ''] = generate(everyKind)
      expect(flaggedByProbe(functionSql)).toBe(false)
    }
  )
})

describe('the trigger marks the field pending with its first draft', () => {
  test.each(Object.entries(generators))(
    '%s: the mark is keyed by the app and the config name, before the notification',
    (_kind, generate) => {
      // A lookup-backed table's trigger sits on `<name>_base`; the key stays the config name.
      const physical = { ...everyKind, name: 'products_base' } as Table
      const [functionSql = ''] = generate(physical)
      const mark = functionSql.indexOf(`INSERT INTO ${PENDING_MARK_MARKER}`)
      expect(mark).toBeGreaterThan(-1)
      expect(mark).toBeLessThan(functionSql.indexOf('PERFORM pg_notify'))
      expect(functionSql).toContain("VALUES ('shop', 'Products',")
      expect(functionSql).not.toContain("'products_base', NEW.id")
      expect(functionSql).toContain("DO UPDATE SET status = 'pending'")
    }
  )

  test('a config name with a quote is escaped in the literal', () => {
    const [stamped = everyKindConfig] = stampAiStatusKeys(
      [{ ...everyKindConfig, name: "O'Brien orders" } as Table],
      "Ann's shop"
    )
    const [functionSql = ''] = generateAiSummaryTriggers(stamped)
    expect(functionSql).toContain("VALUES ('Ann''s shop', 'O''Brien orders',")
  })

  test('a function written before the mark (requester and fingerprint, no mark) is stale', () => {
    const [current = ''] = generateAiSummaryTriggers(everyKind)
    const withoutMark = current.replace(
      / {2}INSERT INTO system\.ai_compute_status[\s\S]*?updated_at = now\(\);\n/,
      ''
    )
    expect(withoutMark).not.toContain(PENDING_MARK_MARKER)
    expect(withoutMark).toContain(BASELINE_FINGERPRINT_KEY)
    expect(flaggedByProbe(withoutMark)).toBe(true)
    expect(flaggedByProbe(current)).toBe(false)
  })
})

describe('a value the person wrote into the field is never marked pending by the trigger', () => {
  test.each(Object.entries(generators))(
    '%s: the guard that keeps her value returns before the mark',
    (_kind, generate) => {
      const [functionSql = ''] = generate(everyKind)
      const keepsHerValue = functionSql.indexOf('RETURN NEW;')
      expect(keepsHerValue).toBeGreaterThan(-1)
      expect(keepsHerValue).toBeLessThan(functionSql.indexOf(`INSERT INTO ${PENDING_MARK_MARKER}`))
      // The app then records `skipped` for her value in the same transaction (refinement-marks.ts).
    }
  )
})
