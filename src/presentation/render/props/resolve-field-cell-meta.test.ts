/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  drawnAsMeta,
  drawnFieldOf,
  resolveFieldDisplayMeta,
  resolveFieldEditMeta,
} from './resolve-field-cell-meta'
import type { Tables } from '@/domain/models/app/tables'

describe('resolveFieldEditMeta', () => {
  test('carries every editor property a `code` field declares, not just its grammar', () => {
    // If `language` crossed alone, a grid cell would draw a CodeMirror surface
    // with line numbers on and a 2-space tab whatever the field says — while
    // the CRUD form beside it honours all five.
    const field = {
      id: 1,
      name: 'source_code',
      type: 'code',
      language: 'python',
      lineNumbers: false,
      tabSize: 4,
      minLines: 10,
      maxLines: 40,
    }

    expect(resolveFieldEditMeta(field)).toEqual({
      language: 'python',
      lineNumbers: false,
      tabSize: 4,
      minLines: 10,
      maxLines: 40,
    })
  })

  test('omits an undeclared editor property rather than carrying it as undefined', () => {
    // `CodeEditorField` defaults `lineNumbers` to true and `tabSize` to 2, so a
    // key present-but-undefined would overwrite a default with nothing. An
    // absent key has to stay absent all the way to the spread at the cell.
    const field = { id: 1, name: 'snippet', type: 'code', language: 'sql' }

    const meta = resolveFieldEditMeta(field)

    expect(meta).toEqual({ language: 'sql' })
    expect(meta && 'lineNumbers' in meta).toBe(false)
    expect(meta && 'tabSize' in meta).toBe(false)
  })

  test('carries `lineNumbers: false`, which is a declaration and not an absence', () => {
    // The one value a truthiness test would drop. An author who turns the
    // gutter off has said something, and saying it must not read as silence.
    expect(resolveFieldEditMeta({ type: 'code', language: 'json', lineNumbers: false })).toEqual({
      language: 'json',
      lineNumbers: false,
    })
  })

  test('returns undefined for a field declaring no editor property at all', () => {
    expect(resolveFieldEditMeta({ id: 1, name: 'title', type: 'single-line-text' })).toBeUndefined()
  })

  test('drops an undeclared property, so an inert twin cannot look wired', () => {
    // `timezone` (lowercase) is declared by the datetime schema and read by
    // nothing; `description` is a field property no cell renders.
    expect(
      resolveFieldEditMeta({
        type: 'datetime',
        timeZone: 'Europe/Paris',
        timezone: 'Europe/Paris',
        description: 'when it happened',
      })
    ).toEqual({ timeZone: 'Europe/Paris' })
  })
})

describe('resolveFieldDisplayMeta', () => {
  test('carries the declared display properties and nothing else', () => {
    expect(
      resolveFieldDisplayMeta({
        type: 'currency',
        currency: 'EUR',
        precision: 2,
        symbolPosition: 'after',
        required: true,
      })
    ).toEqual({ currency: 'EUR', precision: 2, symbolPosition: 'after' })
  })

  test("carries a formula's declared result kind, which decides whether an ISO string reads as a date", () => {
    expect(
      resolveFieldDisplayMeta({
        type: 'formula',
        formula: "DATETIME_FORMAT(opens_on, 'YYYY-MM-DD')",
        resultType: 'text',
      })
    ).toEqual({ resultType: 'text' })
  })

  test('keeps the two bags apart — an editor property is not a display one', () => {
    // Why they are sibling allowlists rather than one: none of the `edit` keys
    // change how a cell READS.
    expect(resolveFieldDisplayMeta({ type: 'code', language: 'yaml', tabSize: 4 })).toBeUndefined()
  })

  test('returns undefined for a field declaring no display property', () => {
    expect(
      resolveFieldDisplayMeta({ id: 1, name: 'title', type: 'single-line-text' })
    ).toBeUndefined()
  })
})

const lookup = (name: string, relatedField: string) => ({
  id: 9,
  name,
  type: 'lookup',
  relationshipField: 'client',
  relatedField,
})

const drawn = (tables: Tables, name: string) => {
  const jobs = tables[1]!
  return drawnAsMeta(
    jobs.fields.find((field) => field.name === name)!,
    jobs,
    tables
  )
}

describe('drawnAsMeta', () => {
  const tier = { id: 1, name: 'tier', type: 'single-select', options: [{ value: 'key' }] }
  const services = { id: 2, name: 'services', type: 'multi-select', options: ['gilding'] }
  const company = { id: 3, name: 'company', type: 'single-line-text' }
  const link = { id: 8, name: 'client', type: 'relationship', relatedTable: 'clients' }
  const jobsLinked = (relationType: string) =>
    [
      { id: 1, name: 'clients', fields: [tier, services, company] },
      {
        id: 2,
        name: 'jobs',
        fields: [
          { ...link, relationType },
          lookup('client_tier', 'tier'),
          lookup('client_services', 'services'),
          lookup('client_company', 'company'),
        ],
      },
    ] as unknown as Tables

  test('draws a lookup of a choice as that choice, with its options', () => {
    const tables = jobsLinked('many-to-one')
    expect(drawn(tables, 'client_tier')).toEqual({
      drawnAs: 'single-select',
      drawnOptions: tier.options as never,
    })
    expect(drawn(tables, 'client_services')).toEqual({
      drawnAs: 'multi-select',
      drawnOptions: services.options as never,
    })
  })

  test('draws a lookup of plain text, or through a link to many records, as itself', () => {
    expect(drawn(jobsLinked('many-to-one'), 'client_company')).toEqual({})
    const many = jobsLinked('many-to-many')
    expect(drawn(many, 'client_tier')).toEqual({})
    const jobs = many[1]!
    expect(drawnFieldOf(jobs.fields[1]!, jobs, many)).toBe(jobs.fields[1]!)
  })
})
