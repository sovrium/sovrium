/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { draftsArrayOf, draftsFromAnswer, draftValueAccepted } from './ai-draft-values-service'

const fields = [
  { name: 'title', type: 'single-line-text' },
  { name: 'reading_minutes', type: 'integer' },
  { name: 'tone', type: 'single-select', options: ['warm', { value: 'brief' }] },
  { name: 'site', type: 'url' },
]

describe('draftsArrayOf', () => {
  test('reads the array alone or inside one fenced block', () => {
    expect(draftsArrayOf('[{"title":"Rye"}]')).toEqual([{ title: 'Rye' }])
    expect(draftsArrayOf('Here:\n```json\n[{"title":"Rye"}]\n```')).toEqual([{ title: 'Rye' }])
    expect(draftsArrayOf('not json')).toBeUndefined()
  })
})

describe('draftValueAccepted', () => {
  test('checks a value as its field would store it', () => {
    expect(draftValueAccepted(fields[1]!, 3)).toBe(true)
    expect(draftValueAccepted(fields[1]!, 'three')).toBe(false)
    expect(draftValueAccepted(fields[2]!, 'brief')).toBe(true)
    expect(draftValueAccepted(fields[2]!, 'loud')).toBe(false)
    expect(draftValueAccepted(fields[3]!, 'javascript:alert(1)')).toBe(false)
  })
})

describe('draftsFromAnswer', () => {
  test('keeps the action fields, drops refused values and cuts to the count', () => {
    const answer = JSON.stringify([
      { title: 'Hello {{user.email}}, $5 brioche', reading_minutes: 2, featured: true },
      { title: 'Rye', reading_minutes: 'three' },
      { featured: true },
      { title: 'Third' },
    ])
    expect(draftsFromAnswer(answer, fields, 2)).toEqual([
      { title: 'Hello {{user.email}}, $5 brioche', reading_minutes: 2 },
      { title: 'Rye' },
    ])
  })
})
