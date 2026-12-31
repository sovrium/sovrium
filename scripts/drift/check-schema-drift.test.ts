/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  FIX_COMMAND,
  SNAPSHOT_PATH,
  detectSchemaDrift,
  detectSplitDrift,
  formatDriftReport,
  formatSplitDriftReport,
  renderExpectedSchema,
  renderExpectedSplit,
} from './check-schema-drift'

// A minimal JSON-Schema-shaped document with two top-level $defs.
const schemaJson = (defs: readonly string[]): string =>
  JSON.stringify(
    {
      $id: 'x',
      $defs: Object.fromEntries(defs.map((d) => [d, { type: 'object' }])),
    },
    null,
    2
  ) + '\n'

// =============================================================================
// detectSchemaDrift — the core comparison
// =============================================================================

describe('detectSchemaDrift', () => {
  test('PASS: byte-identical strings → inSync, no def churn', () => {
    const doc = schemaJson(['App', 'Table'])

    const result = detectSchemaDrift(doc, doc)

    expect(result.inSync).toBe(true)
    expect(result.addedDefs).toEqual([])
    expect(result.removedDefs).toEqual([])
    expect(result.committedBytes).toBe(result.expectedBytes)
  })

  test('FAIL: a whitespace-only difference is still drift (byte comparison)', () => {
    const committed = schemaJson(['App'])
    const expected = committed.replace('  ', '   ') // reindent one line

    const result = detectSchemaDrift(committed, expected)

    expect(result.inSync).toBe(false)
    // Same $defs, so no structural churn is reported — only the byte counts differ.
    expect(result.addedDefs).toEqual([])
    expect(result.removedDefs).toEqual([])
  })

  test('FAIL: a new top-level $def is reported as added', () => {
    const committed = schemaJson(['App', 'Table'])
    const expected = schemaJson(['App', 'Table', 'Palette'])

    const result = detectSchemaDrift(committed, expected)

    expect(result.inSync).toBe(false)
    expect(result.addedDefs).toEqual(['Palette'])
    expect(result.removedDefs).toEqual([])
  })

  test('FAIL: a removed top-level $def is reported as removed', () => {
    const committed = schemaJson(['App', 'Table', 'LegacyThing'])
    const expected = schemaJson(['App', 'Table'])

    const result = detectSchemaDrift(committed, expected)

    expect(result.inSync).toBe(false)
    expect(result.addedDefs).toEqual([])
    expect(result.removedDefs).toEqual(['LegacyThing'])
  })

  test('reports line and byte counts for both sides', () => {
    const committed = schemaJson(['App'])
    const expected = schemaJson(['App', 'Palette'])

    const result = detectSchemaDrift(committed, expected)

    expect(result.committedLines).toBe(committed.split('\n').length)
    expect(result.expectedLines).toBe(expected.split('\n').length)
    expect(result.expectedBytes).toBeGreaterThan(result.committedBytes)
  })

  test('non-JSON committed text degrades to zero $defs (no throw)', () => {
    const expected = schemaJson(['App'])

    const result = detectSchemaDrift('not json at all', expected)

    expect(result.inSync).toBe(false)
    // Everything in `expected` counts as "added" because the committed side is unparseable.
    expect(result.addedDefs).toEqual(['App'])
    expect(result.removedDefs).toEqual([])
  })
})

// =============================================================================
// formatDriftReport
// =============================================================================

describe('formatDriftReport', () => {
  test('renders the in-sync message when there is no drift', () => {
    const doc = schemaJson(['App'])
    const report = formatDriftReport(detectSchemaDrift(doc, doc))

    expect(report).toContain('in sync')
  })

  test('drift report names the snapshot, the fix command, and the added defs', () => {
    const committed = schemaJson(['App'])
    const expected = schemaJson(['App', 'Palette', 'Llms'])

    const report = formatDriftReport(detectSchemaDrift(committed, expected))

    expect(report).toContain('STALE')
    expect(report).toContain(SNAPSHOT_PATH)
    expect(report).toContain(FIX_COMMAND)
    expect(report).toContain('Palette')
    expect(report).toContain('Llms')
  })
})

// =============================================================================
// renderExpectedSchema — the gate's non-flaky foundation
// =============================================================================

describe('renderExpectedSchema', () => {
  test('is deterministic — two renders are byte-identical (gate never flakes)', () => {
    expect(renderExpectedSchema()).toBe(renderExpectedSchema())
  })

  test('matches the CLI serialization: parseable JSON, $defs present, trailing newline', () => {
    const rendered = renderExpectedSchema()

    expect(rendered.endsWith('\n')).toBe(true)
    const parsed = JSON.parse(rendered) as { readonly $defs?: Record<string, unknown> }
    expect(Object.keys(parsed.$defs ?? {}).length).toBeGreaterThan(0)
  })
})

// =============================================================================
// Split companions — schemas/app.index.json + schemas/app/*.json
// =============================================================================

describe('detectSplitDrift', () => {
  const expected = new Map([
    ['schemas/app.index.json', '{}\n'],
    ['schemas/app/name.json', '{"a":1}\n'],
  ])

  test('PASS: every expected file committed byte-equal, nothing extra', () => {
    const result = detectSplitDrift(new Map(expected), expected)

    expect(result.inSync).toBe(true)
    expect(formatSplitDriftReport(result)).toBe('')
  })

  test('FAIL: a formatter rewrite is stale even though the JSON value is equal', () => {
    const committed = new Map(expected).set('schemas/app/name.json', '{ "a": 1 }\n')

    const result = detectSplitDrift(committed, expected)

    expect(result.inSync).toBe(false)
    expect(result.stale).toEqual(['schemas/app/name.json'])
  })

  test('FAIL: a missing companion and an orphaned one are both reported', () => {
    const committed = new Map([
      ['schemas/app.index.json', '{}\n'],
      ['schemas/app/retired.json', '{}\n'],
    ])

    const result = detectSplitDrift(committed, expected)

    expect(result.missing).toEqual(['schemas/app/name.json'])
    expect(result.orphaned).toEqual(['schemas/app/retired.json'])
    const report = formatSplitDriftReport(result)
    expect(report).toContain('schemas/app/retired.json')
    expect(report).toContain(FIX_COMMAND)
  })
})

describe('renderExpectedSplit', () => {
  test('writes the index, the shared definitions and one file per top-level key', () => {
    const split = renderExpectedSplit()
    const full = JSON.parse(renderExpectedSchema()) as {
      readonly properties: Record<string, unknown>
    }

    expect(split.has('schemas/app.index.json')).toBe(true)
    expect(split.has('schemas/app/_defs.json')).toBe(true)
    for (const key of Object.keys(full.properties)) {
      expect(split.has(`schemas/app/${key}.json`)).toBe(true)
    }
    for (const text of split.values()) expect(text.endsWith('}\n')).toBe(true)
  })
})
