/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isRecordHistoryEndpoint,
  SPECIMEN_PERSON,
  SPECIMEN_INSTANT,
  SPECIMEN_RECORD_ID,
  specimenHistory,
  specimenInvitation,
  specimenRecord,
} from './specimen-sample-service'

describe('specimenRecord', () => {
  test('fills each field a sample can fill, from its definition alone', () => {
    expect(
      specimenRecord([
        { name: 'title', type: 'single-line-text' },
        { name: 'due_date', type: 'date' },
        { name: 'status', type: 'status', options: [{ value: 'Active' }, { value: 'Closed' }] },
        { name: 'tags', type: 'multi-select', options: ['Design', 'Build'] },
        { name: 'budget', type: 'currency' },
      ])
    ).toEqual({
      id: SPECIMEN_RECORD_ID,
      title: 'Sample title',
      due_date: '2026-03-12',
      status: 'Active',
      tags: ['Design'],
      budget: 1200,
    })
  })

  test('leaves a relation, a person and a file empty rather than inventing one', () => {
    expect(
      specimenRecord([
        { name: 'client', type: 'relationship' },
        { name: 'owner', type: 'user' },
        { name: 'files', type: 'multiple-attachments' },
      ])
    ).toEqual({ id: SPECIMEN_RECORD_ID })
  })

  test('names a camel-cased or dashed field as a reader would', () => {
    expect(specimenRecord([{ name: 'clientName', type: 'long-text' }])).toMatchObject({
      clientName: 'Sample client name',
    })
    expect(specimenRecord([{ name: 'stage', type: 'single-select' }])).toMatchObject({
      stage: 'Sample stage',
    })
  })
})

describe('specimenHistory', () => {
  test('is a few changes by the sample person, newest first', () => {
    const history = specimenHistory()
    expect(history.map((entry) => entry['action'])).toEqual(['update', 'update', 'create'])
    expect(history.every((entry) => entry['userName'] === SPECIMEN_PERSON.name)).toBe(true)
    const times = history.map((entry) => String(entry['createdAt']))
    expect([...times].sort().reverse()).toEqual(times)
  })
})

describe('isRecordHistoryEndpoint', () => {
  test('recognises a record history address, with or without a query', () => {
    expect(isRecordHistoryEndpoint('/api/tables/projects/records/1/history')).toBe(true)
    expect(isRecordHistoryEndpoint('/api/tables/projects/records/$record.id/history?limit=5')).toBe(
      true
    )
  })

  test('refuses any other endpoint', () => {
    expect(isRecordHistoryEndpoint('/api/tables/projects/records')).toBe(false)
    expect(isRecordHistoryEndpoint('/api/admin/users')).toBe(false)
  })
})

describe('specimenInvitation', () => {
  test('is a pending invitation from the sample person', () => {
    expect(specimenInvitation()).toMatchObject({
      status: 'pending',
      inviterName: SPECIMEN_PERSON.name,
    })
  })
})

describe('SPECIMEN_INSTANT', () => {
  test('falls on the sample day every sample date falls on', () => {
    expect(SPECIMEN_INSTANT.toISOString()).toBe('2026-03-12T10:00:00.000Z')
  })
})
