/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateReadStateCountNames, validateReadTrackingName } from './read-state-validation'
import type { App } from '@/domain/models/app'

const linkTo = (readState: unknown) => ({
  id: 1,
  name: 'channel',
  type: 'relationship',
  relatedTable: 'channels',
  relationType: 'many-to-one',
  readState,
})

const appWith = (first: unknown, second: unknown) =>
  ({
    tables: [
      { id: 1, name: 'channels', fields: [] },
      { id: 2, name: 'messages', fields: [linkTo(first)] },
      { id: 3, name: 'replies', fields: [linkTo(second)] },
    ],
  }) as unknown as Pick<App, 'tables'>

describe('validateReadStateCountNames', () => {
  test('accepts two read-state links to one parent under two names', () => {
    expect(validateReadStateCountNames(appWith(true, { as: 'unreadReplies' }))).toBe(true)
  })

  test('refuses two read-state links to one parent under one name', () => {
    expect(validateReadStateCountNames(appWith(true, true))).toContain("'unreadCount'")
  })
})

/** One `applications` table with `fields`, tracking reading unless told otherwise. */
const tracked = (fields: readonly unknown[], readTracking: unknown = true) =>
  ({
    tables: [{ id: 1, name: 'applications', readTracking, fields }],
  }) as unknown as Pick<App, 'tables'>

describe('validateReadTrackingName', () => {
  test('accepts a table tracking reading whose fields leave unread free', () => {
    expect(
      validateReadTrackingName(tracked([{ id: 1, name: 'applicant', type: 'single-line-text' }]))
    ).toBe(true)
  })

  test('refuses a field named unread on a table tracking reading, naming the clash', () => {
    const verdict = validateReadTrackingName(tracked([{ id: 1, name: 'unread', type: 'checkbox' }]))
    expect(verdict).toContain("'applications'")
    expect(verdict).toContain("field 'unread'")
  })

  test('accepts a field named unread on a table that does not track reading', () => {
    expect(
      validateReadTrackingName(tracked([{ id: 1, name: 'unread', type: 'checkbox' }], false))
    ).toBe(true)
  })

  test('refuses a readState count named unread pointing at a table tracking reading', () => {
    const app = {
      tables: [
        { id: 1, name: 'channels', readTracking: true, fields: [] },
        { id: 2, name: 'messages', fields: [linkTo({ as: 'unread' })] },
      ],
    } as unknown as Pick<App, 'tables'>
    expect(validateReadTrackingName(app)).toContain('messages.channel')
  })

  test('accepts the default count name beside a table tracking reading', () => {
    const app = {
      tables: [
        { id: 1, name: 'channels', readTracking: true, fields: [] },
        { id: 2, name: 'messages', fields: [linkTo(true)] },
      ],
    } as unknown as Pick<App, 'tables'>
    expect(validateReadTrackingName(app)).toBe(true)
  })
})
