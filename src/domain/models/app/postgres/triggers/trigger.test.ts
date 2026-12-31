/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PostgresSchema, PostgresTriggersSchema } from '..'

const decode = Schema.decodeUnknownSync(PostgresTriggersSchema)

const normalise = {
  name: 'contacts_normalise_email',
  table: 'contacts',
  timing: 'before',
  events: ['insert', 'update'],
  function: 'normalise_email',
} as const

describe('PostgresTriggersSchema', () => {
  test('accepts a before trigger on insert and update, and an after trigger on update', () => {
    const triggers = [
      normalise,
      { ...normalise, name: 'contacts_check', timing: 'after', events: ['update'] },
    ] as const
    expect(decode(triggers)).toEqual(triggers)
  })

  test('is read under postgres.triggers', () => {
    expect(Schema.decodeSync(PostgresSchema)({ triggers: [normalise] })).toEqual({
      triggers: [normalise],
    })
  })

  test('refuses a name holding an upper-case letter, starting with an underscore, or over 48 characters', () => {
    for (const name of ['Contacts', '_contacts', `t${'x'.repeat(48)}`]) {
      expect(() => decode([{ ...normalise, name }])).toThrow(
        `"${name}" cannot name a trigger: a trigger name is a lower-case letter, then up to 47 lower-case letters, digits or underscores.`
      )
    }
    expect(decode([{ ...normalise, name: `t${'x'.repeat(47)}` }])[0]?.name).toHaveLength(48)
  })

  test('refuses delete, truncate and an unknown event, each with its sentence', () => {
    expect(() => decode([{ ...normalise, events: ['update', 'delete'] }])).toThrow(
      'postgres.triggers: the trigger "contacts_normalise_email" fires on delete: deleting a record moves it to the trash, which an update trigger sees with NEW.deleted_at set, and deleting it for good is an erasure, which no trigger may stop. Declare update instead.'
    )
    expect(() => decode([{ ...normalise, events: ['truncate'] }])).toThrow(
      'postgres.triggers: the trigger "contacts_normalise_email" fires on truncate, which Sovrium never runs on a table of the app. Declare insert or update instead.'
    )
    expect(() => decode([{ ...normalise, events: ['upsert'] }])).toThrow(
      'postgres.triggers: the trigger "contacts_normalise_email" fires on "upsert": a trigger fires on insert, update or both.'
    )
  })

  test('refuses an event listed twice, no event, and another timing', () => {
    expect(() => decode([{ ...normalise, events: ['update', 'update'] }])).toThrow(
      'postgres.triggers: the trigger "contacts_normalise_email" lists "update" twice.'
    )
    expect(() => decode([{ ...normalise, events: [] }])).toThrow()
    expect(() => decode([{ ...normalise, timing: 'instead of' }])).toThrow()
  })

  test('refuses the same name declared twice', () => {
    expect(() => decode([normalise, { ...normalise, table: 'leads' }])).toThrow(
      'postgres.triggers declares "contacts_normalise_email" twice'
    )
  })
})
