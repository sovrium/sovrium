/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  ACCESS_ACTIONS,
  BUSINESS_NAME_MAX_LENGTH,
  BusinessNameSchema,
  CHANGE_SETTINGS,
  ChangeSettingSchema,
  FIELD_CHOICES_MAX,
  FIELD_KINDS,
  FieldKindSchema,
  FieldSpecSchema,
  OUT_OF_REACH_DESTINATIONS,
  OUT_OF_REACH_WORDS,
  PAGE_PATTERNS,
  PagePatternSchema,
  WHO,
  WhoSchema,
  AccessActionSchema,
} from './edit-operation-vocabulary'

const strict = { onExcessProperty: 'error' } as const
const decodeField = Schema.decodeUnknownSync(FieldSpecSchema, strict)

describe('FieldKindSchema', () => {
  test('accepts every business word it lists', () => {
    for (const kind of FIELD_KINDS) {
      expect(Schema.decodeSync(FieldKindSchema)(kind)).toBe(kind)
    }
  })

  test('refuses the configuration names a model might copy from a YAML file', () => {
    for (const optionName of ['single-line-text', 'currency', 'checkbox', 'relationship']) {
      expect(() => Schema.decodeUnknownSync(FieldKindSchema)(optionName)).toThrow()
    }
  })
})

describe('FieldSpecSchema', () => {
  test('decodes a choice detail with its options', () => {
    const decoded = decodeField({
      name: 'Status',
      kind: 'choice',
      choices: ['Draft', 'Sent', 'Paid'],
    })
    expect(decoded.choices).toEqual(['Draft', 'Sent', 'Paid'])
  })

  test('decodes a link detail naming the kind of thing it points at', () => {
    expect(decodeField({ name: 'Client', kind: 'link', linksTo: 'Clients' }).linksTo).toBe(
      'Clients'
    )
  })

  test('is closed: an option name the shape does not list is refused', () => {
    expect(() => decodeField({ name: 'Amount', kind: 'money', currency: 'EUR' })).toThrow()
    expect(() => decodeField({ name: 'Amount', kind: 'money', type: 'currency' })).toThrow()
  })

  test('bounds the options of a choice', () => {
    const tooMany = Array.from({ length: FIELD_CHOICES_MAX + 1 }, (_, i) => `Stage ${i + 1}`)
    expect(() => decodeField({ name: 'Stage', kind: 'choice', choices: tooMany })).toThrow()
    expect(() => decodeField({ name: 'Stage', kind: 'choice', choices: [] })).toThrow()
  })
})

describe('BusinessNameSchema', () => {
  test('accepts a name as the person says it', () => {
    expect(Schema.decodeSync(BusinessNameSchema)('Due date')).toBe('Due date')
  })

  test('refuses an empty name and one longer than the bound', () => {
    expect(() => Schema.decodeSync(BusinessNameSchema)('')).toThrow()
    expect(() =>
      Schema.decodeSync(BusinessNameSchema)('x'.repeat(BUSINESS_NAME_MAX_LENGTH + 1))
    ).toThrow()
  })
})

describe('the closed lists', () => {
  test('who, access actions and page patterns decode their own words and nothing else', () => {
    for (const who of WHO) expect(Schema.decodeSync(WhoSchema)(who)).toBe(who)
    for (const action of ACCESS_ACTIONS) {
      expect(Schema.decodeSync(AccessActionSchema)(action)).toBe(action)
    }
    for (const pattern of PAGE_PATTERNS) {
      expect(Schema.decodeSync(PagePatternSchema)(pattern)).toBe(pattern)
    }
    expect(() => Schema.decodeUnknownSync(WhoSchema)('authenticated')).toThrow()
    expect(() => Schema.decodeUnknownSync(AccessActionSchema)('read')).toThrow()
    expect(() => Schema.decodeUnknownSync(PagePatternSchema)('kanban')).toThrow()
  })
})

describe('ChangeSettingSchema', () => {
  test('accepts every business word it lists', () => {
    for (const setting of CHANGE_SETTINGS)
      expect(Schema.decodeSync(ChangeSettingSchema)(setting)).toBe(setting)
  })

  test('refuses the configuration names a model might copy from a YAML file', () => {
    for (const key of ['allowedValues', 'primary', 'enabled', 'columns'])
      expect(() => Schema.decodeUnknownSync(ChangeSettingSchema)(key)).toThrow()
  })
})

describe('OUT_OF_REACH_DESTINATIONS', () => {
  test('names each place an automation would send to, with a manual page', () => {
    for (const destination of ['slack', 'teams', 'discord', 'whatsapp', 'sms', 'webhook', 'http']) {
      const entry = OUT_OF_REACH_DESTINATIONS[destination]
      expect(entry?.what.length).toBeGreaterThan(0)
      expect(entry?.page).toMatch(/^[a-z0-9-]+\/[a-z0-9-]+$/)
    }
  })

  test('stays apart from the settings and kinds, so a kind "slack" is not reached', () => {
    for (const destination of Object.keys(OUT_OF_REACH_DESTINATIONS)) {
      expect(OUT_OF_REACH_WORDS[destination]).toBeUndefined()
    }
  })
})
