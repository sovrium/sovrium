/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SEED_JSONL_THRESHOLD, parseSeedJsonl } from './seed-jsonl'

const header = '{"format":"sovrium.seed","version":1,"mergeOn":["source_id"]}'
const acme =
  '{"key":"rec8kQ2","fields":{"source_id":"rec8kQ2","name":"Acme Corporation","owner":"@user:ines@northwind.example"}}'
const globex =
  '{"key":"rec9xT4","fields":{"source_id":"rec9xT4","name":"Globex","parent":"@companies.rec8kQ2"}}'

describe('parseSeedJsonl', () => {
  test('reads the header and one record per line into a seed file', () => {
    const result = parseSeedJsonl(`${header}\n${acme}\n${globex}\n`)
    expect(result).toEqual({
      ok: true,
      file: {
        mergeOn: ['source_id'],
        records: [
          {
            key: 'rec8kQ2',
            fields: {
              source_id: 'rec8kQ2',
              name: 'Acme Corporation',
              owner: '@user:ines@northwind.example',
            },
          },
          {
            key: 'rec9xT4',
            fields: { source_id: 'rec9xT4', name: 'Globex', parent: '@companies.rec8kQ2' },
          },
        ],
      },
    })
  })

  test('a header alone is a table that should end up empty', () => {
    expect(parseSeedJsonl(`${header}\n`)).toEqual({
      ok: true,
      file: { mergeOn: ['source_id'], records: [] },
    })
  })

  test('a header saying the records are no samples says it of the file', () => {
    expect(parseSeedJsonl('{"format":"sovrium.seed","version":1,"sample":false}\n')).toEqual({
      ok: true,
      file: { sample: false, records: [] },
    })
  })

  test('refuses a file whose first line is a record, naming line 1', () => {
    const result = parseSeedJsonl(`${acme}\n${globex}\n`)
    expect(result.ok).toBe(false)
    expect(result.ok ? 0 : result.line).toBe(1)
  })

  test('names the line of the first malformed record', () => {
    const result = parseSeedJsonl(`${header}\n${acme}\n{"key":"bad key!","fields":{}}\n${globex}\n`)
    expect(result).toEqual({
      ok: false,
      line: 3,
      message: 'a record needs a "key" and a "fields" object',
    })
  })

  test('names the line that is not JSON', () => {
    const result = parseSeedJsonl(`${header}\n\n{"key":"rec1",\n`)
    expect(result).toEqual({ ok: false, line: 3, message: 'not valid JSON' })
  })

  test('reads a JSON null line as JSON, refused as a record', () => {
    const result = parseSeedJsonl(`${header}\nnull\n`)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).not.toBe('not valid JSON')
  })

  test('refuses an empty file', () => {
    expect(parseSeedJsonl('\n').ok).toBe(false)
  })

  test('reads a large table in linear time', () => {
    const rows = Array.from(
      { length: SEED_JSONL_THRESHOLD * 4 },
      (_, index) =>
        `{"key":"row-${index + 1}","fields":{"source_id":"row-${index + 1}","amount":${index}}}`
    )
    const started = performance.now()
    const result = parseSeedJsonl([header, ...rows].join('\n'))
    expect(result.ok ? result.file.records.length : 0).toBe(SEED_JSONL_THRESHOLD * 4)
    expect(performance.now() - started).toBeLessThan(5000)
  })
})
