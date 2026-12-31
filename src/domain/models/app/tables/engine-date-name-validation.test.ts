/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  collectEngineDateNameWarnings,
  collectEngineDateWriterRefusals,
} from './engine-date-name-validation'

const configWith = (name: string, type: string) => ({
  name: 'team-costs',
  tables: [
    {
      id: 1,
      name: 'costs',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' },
        { id: 2, name, type },
      ],
    },
  ],
})

const messages = (config: unknown): readonly string[] =>
  collectEngineDateNameWarnings(config).map((warning) => warning.message)

describe('collectEngineDateNameWarnings', () => {
  test('warns about an engine date name declared with another type, naming the way out', () => {
    const [message] = messages(configWith('updated_at', 'datetime'))
    expect(message).toContain('Table \'costs\' field "updated_at"')
    expect(message).toContain('type: updated-at')
    expect(message).toContain('another name')
    expect(message).toContain('0.54.0')
  })

  test('warns for each of the three names', () => {
    expect(messages(configWith('created_at', 'date'))).toHaveLength(1)
    expect(messages(configWith('deleted_at', 'datetime'))).toHaveLength(1)
  })

  test('says nothing for the engine type, another name, or a config it cannot read', () => {
    expect(messages(configWith('updated_at', 'updated-at'))).toEqual([])
    expect(messages(configWith('updated_on', 'datetime'))).toEqual([])
    expect(messages(undefined)).toEqual([])
    expect(messages({ tables: [{ name: 'costs', fields: 'none' }] })).toEqual([])
  })
})

const writing = (column: string, end: string, start: string) => ({
  tables: [
    {
      name: 'shoots',
      fields: [
        { name: 'archived_on', type: 'deleted-at' },
        { name: 'created_at', type: 'datetime' },
        { name: 'begins_at', type: 'datetime' },
        { name: 'wraps_at', type: 'datetime' },
      ],
      dateDependencies: { start, end: 'wraps_at', predecessors: 'after' },
    },
  ],
  forms: [
    {
      name: 'crew',
      submitTo: { table: 'shoots' },
      fields: [
        { kind: 'table-field', column },
        { kind: 'appointment', name: 'slot', bind: { start: 'begins_at', end } },
      ],
    },
  ],
})

const writerRefusals = (config: unknown): readonly string[] =>
  collectEngineDateWriterRefusals(config)

describe('collectEngineDateWriterRefusals', () => {
  test('refuses a question, an appointment and date dependencies writing an engine date', () => {
    expect(writerRefusals(writing('archived_on', 'created_at', 'created_at'))).toEqual([
      "The form 'crew' writes \"archived_on\" of table 'shoots', a date Sovrium keeps for every record: the value is never written. Write a date field of your own instead.",
      "The form 'crew' writes \"created_at\" of table 'shoots', a date Sovrium keeps for every record: the value is never written. Write a date field of your own instead.",
      "The date dependencies of table 'shoots' write \"created_at\" of table 'shoots', a date Sovrium keeps for every record: the value is never written. Write a date field of your own instead.",
    ])
  })

  test('says nothing for dates of their own, or a config it cannot read', () => {
    expect(writerRefusals(writing('begins_at', 'wraps_at', 'begins_at'))).toEqual([])
    expect(writerRefusals(undefined)).toEqual([])
    expect(writerRefusals({ forms: [{ name: 'crew', fields: [] }] })).toEqual([])
  })
})
