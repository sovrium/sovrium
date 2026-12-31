/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ASK_USER_TOOL_NAME,
  askUserToolDefinition,
  checkElicitationContent,
  elicitationResultText,
  parseAskUserArguments,
  type ElicitationSchema,
} from './ask-user-service'

const VISIT = {
  message: 'Which visit should I book for you?',
  requestedSchema: {
    type: 'object',
    properties: {
      service: { type: 'string', title: 'Service', enum: ['Site survey', 'Design workshop'] },
      date: { type: 'string', title: 'Preferred date', format: 'date' },
      people: { type: 'integer', title: 'People', minimum: 1, maximum: 6 },
      lift: { type: 'boolean' },
      note: { type: 'string', title: 'Anything we should know?' },
    },
    required: ['service', 'date', 'ghost'],
  },
}

const schemaOf = (args: Readonly<Record<string, unknown>>): ElicitationSchema => {
  const parsed = parseAskUserArguments(args)
  if (parsed.kind !== 'question') throw new Error('expected a question')
  return parsed.question.requestedSchema
}

describe('askUserToolDefinition', () => {
  test('advertises ask_user with a message and a schema', () => {
    const definition = askUserToolDefinition()
    expect(definition.function.name).toBe(ASK_USER_TOOL_NAME)
    expect(definition.function.parameters['required']).toEqual(['message', 'requestedSchema'])
  })
})

describe('parseAskUserArguments', () => {
  test('reads a flat form, defaulting a title to the field name and dropping unknown required names', () => {
    const schema = schemaOf(VISIT)
    expect(schema.required).toEqual(['service', 'date'])
    expect(schema.properties['lift']).toEqual({ type: 'boolean', title: 'lift' })
    expect(schema.properties['date']).toEqual({
      type: 'string',
      title: 'Preferred date',
      format: 'date',
    })
    expect(schema.properties['people']).toEqual({
      type: 'integer',
      title: 'People',
      minimum: 1,
      maximum: 6,
    })
  })

  test('refuses a nested field, telling the model the form must be flat', () => {
    const parsed = parseAskUserArguments({
      message: 'Where is the site?',
      requestedSchema: { type: 'object', properties: { address: { type: 'object' } } },
    })
    expect(parsed.kind).toBe('invalid')
    expect(parsed.kind === 'invalid' && parsed.message).toMatch(/flat/)
  })

  test('refuses a list field, an empty form, a bad enum and a missing message', () => {
    const invalid = [
      { message: 'x', requestedSchema: { properties: { a: { type: 'array' } } } },
      { message: 'x', requestedSchema: { properties: {} } },
      { message: 'x', requestedSchema: { properties: { a: { type: 'string', enum: [] } } } },
      { message: '', requestedSchema: VISIT.requestedSchema },
      { message: 'x' },
    ]
    expect(invalid.map((args) => parseAskUserArguments(args).kind)).toEqual(
      invalid.map(() => 'invalid')
    )
  })
})

/** The field a refused answer names, or `undefined` when it is accepted. */
const refusedField = (
  schema: ElicitationSchema,
  content: Readonly<Record<string, unknown>>
): string | undefined => {
  const check = checkElicitationContent(schema, content)
  return check.ok ? undefined : check.field
}

describe('checkElicitationContent', () => {
  const schema = schemaOf(VISIT)

  test('accepts a valid answer and leaves out empty optional fields', () => {
    expect(
      checkElicitationContent(schema, { service: 'Site survey', date: '2026-11-04', note: '' })
    ).toEqual({ ok: true, content: { service: 'Site survey', date: '2026-11-04' } })
  })

  test('names a missing required field', () => {
    const check = checkElicitationContent(schema, { service: 'Site survey' })
    expect(check).toEqual({ ok: false, field: 'date', message: '"date" is required.' })
  })

  test('names a value outside the choices', () => {
    const check = checkElicitationContent(schema, { service: 'Roof repair', date: '2026-11-04' })
    expect(check.ok === false && check.field).toBe('service')
    expect(check.ok === false && check.message).toContain('Site survey')
  })

  test('checks dates, integers, bounds, booleans and unknown fields', () => {
    const base = { service: 'Site survey', date: '2026-11-04' }
    expect(refusedField(schema, { ...base, date: '2026-02-30' })).toBe('date')
    expect(refusedField(schema, { ...base, people: 2.5 })).toBe('people')
    expect(refusedField(schema, { ...base, people: 9 })).toBe('people')
    expect(refusedField(schema, { ...base, lift: 'yes' })).toBe('lift')
    expect(refusedField(schema, { ...base, extra: 1 })).toBe('extra')
    expect(refusedField(schema, { ...base, people: 3, lift: false })).toBeUndefined()
  })

  test('refuses an answer that is not an object', () => {
    expect(checkElicitationContent(schema, ['Site survey']).ok).toBe(false)
  })
})

describe('elicitationResultText', () => {
  test('an accepted answer carries its content', () => {
    const text = elicitationResultText({ action: 'accept', content: { service: 'Site survey' } })
    expect(text).toContain('"action":"accept"')
    expect(text).toContain('"content":{"service":"Site survey"}')
  })

  test('a declined or dismissed question carries no content', () => {
    for (const action of ['decline', 'cancel'] as const) {
      const text = elicitationResultText({ action, content: { service: 'Site survey' } })
      expect(text).toContain(`"action":"${action}"`)
      expect(text).not.toContain('"content"')
    }
  })
})

describe('a hostile question or answer', () => {
  const schema = schemaOf(VISIT)
  const base = { service: 'Site survey', date: '2026-11-04' }

  test('an inherited name is no field of the question', () => {
    const polluted = JSON.parse('{"__proto__":{"admin":true}}') as Record<string, unknown>
    expect(refusedField(schema, { ...base, toString: 'x' })).toBe('toString')
    expect(refusedField(schema, { ...base, constructor: 'x' })).toBe('constructor')
    expect(checkElicitationContent(schema, { ...base, ...polluted }).ok).toBe(false)
  })

  test('a text answer is bounded even when the model set no maxLength', () => {
    expect(refusedField(schema, { ...base, note: 'x'.repeat(4001) })).toBe('note')
    expect(refusedField(schema, { ...base, note: 'x'.repeat(4000) })).toBeUndefined()
  })

  test('a date-time is a date and a time, not anything Date.parse accepts', () => {
    const timed = schemaOf({
      message: 'When?',
      requestedSchema: { properties: { at: { type: 'string', format: 'date-time' } } },
    })
    expect(refusedField(timed, { at: '2026-11-04T10:30' })).toBeUndefined()
    expect(refusedField(timed, { at: '2026-11-04T10:30:00+01:00' })).toBeUndefined()
    expect(refusedField(timed, { at: '1' })).toBe('at')
    expect(refusedField(timed, { at: 'Nov 4 2026' })).toBe('at')
    expect(refusedField(timed, { at: '2026-02-30T10:00' })).toBe('at')
  })

  test('an oversized or ill-named form is refused, worded for the model', () => {
    const field = { type: 'string', title: 'A' }
    const oversized = [
      { message: 'x'.repeat(2001), requestedSchema: VISIT.requestedSchema },
      {
        message: 'x',
        requestedSchema: {
          properties: Object.fromEntries(
            Array.from({ length: 13 }, (_, i) => [`f${String(i)}`, field])
          ),
        },
      },
      {
        message: 'x',
        requestedSchema: { properties: { a: { ...field, title: 'x'.repeat(201) } } },
      },
      {
        message: 'x',
        requestedSchema: {
          properties: {
            a: { type: 'string', enum: Array.from({ length: 51 }, (_, i) => String(i)) },
          },
        },
      },
      { message: 'x', requestedSchema: { properties: { ['n'.repeat(65)]: field } } },
      {
        message: 'x',
        requestedSchema: JSON.parse('{"properties":{"__proto__":{"type":"string"}}}'),
      },
    ]
    const kinds = oversized.map((args) => parseAskUserArguments(args))
    expect(kinds.map((parsed) => parsed.kind)).toEqual(oversized.map(() => 'invalid'))
  })
})

describe('checkElicitationContent, email', () => {
  test('an email is an address of at most 254 characters', () => {
    const contact = schemaOf({
      message: 'Where can we reach you?',
      requestedSchema: { properties: { email: { type: 'string', format: 'email' } } },
    })
    expect(refusedField(contact, { email: 'ada@example.org' })).toBeUndefined()
    expect(refusedField(contact, { email: 'ada' })).toBe('email')
    expect(refusedField(contact, { email: `${'a'.repeat(250)}@example.org` })).toBe('email')
  })
})
