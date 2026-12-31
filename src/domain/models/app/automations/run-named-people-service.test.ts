/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ACCOUNT_REF,
  isNamingRef,
  MAX_PEOPLE_NAMED,
  namingRefsOf,
  PARTICIPANT_REF,
  participantKey,
  personFieldsOfRun,
  SIGNER_REF,
  type RunPeopleApp,
} from './run-named-people-service'

const app = {
  tables: [
    {
      name: 'visits',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'host', type: 'user' },
        { name: 'crew', type: 'user' },
        { name: 'filed_by', type: 'created-by' },
        { name: 'touched_by', type: 'updated-by' },
      ],
    },
    {
      name: 'leads',
      fields: [
        { name: 'host', type: 'single-line-text' },
        { name: 'updated_by', type: 'long-text' },
        { name: 'owner', type: 'user' },
      ],
    },
  ],
  signatures: [{ name: 'lease', table: 'visits' }],
  automations: [
    { name: 'on-visit', triggers: [{ type: 'record', table: 'visits', events: ['create'] }] },
    { name: 'on-lead', triggers: [{ type: 'record', table: 'leads', events: ['create'] }] },
    { name: 'on-word', triggers: [{ type: 'comment', table: 'visits' }] },
    { name: 'on-lease', triggers: [{ type: 'signature', flow: 'lease', event: 'signed' }] },
    { name: 'on-call', triggers: [{ type: 'webhook', method: 'POST' }] },
    {
      name: 'on-both',
      triggers: [
        { type: 'record', name: 'visit', table: 'visits', events: ['create'] },
        { type: 'record', name: 'lead', table: 'leads', events: ['create'] },
      ],
    },
  ],
} as unknown as RunPeopleApp

const personFields = personFieldsOfRun(app, { automationName: 'on-visit' })

/** The person fields a run of `automationName` is read by, in order. */
const fieldsOf = (automationName: string | undefined, triggerName?: string) =>
  [...personFieldsOfRun(app, { automationName, triggerName })].toSorted()

const accountsIn = (triggerData: unknown): readonly string[] =>
  namingRefsOf(triggerData, personFields)
    .filter((ref) => ref.table === ACCOUNT_REF)
    .map((ref) => ref.record)

/** Who the run of a signing request's `event` names. */
const actOf = (event: string) =>
  namingRefsOf({ signature: { requestId: 'r1', event, signer: 'tenant' } }, personFields)

const VISIT_FIELDS = [
  'created_by',
  'crew',
  'deleted_by',
  'filed_by',
  'host',
  'touched_by',
  'updated_by',
]

describe('personFieldsOfRun', () => {
  test('takes the person fields and the stamps of the table the run is about', () => {
    expect(fieldsOf('on-visit')).toEqual(VISIT_FIELDS)
    expect(fieldsOf('on-word')).toEqual(VISIT_FIELDS)
    expect(fieldsOf('on-lease')).toEqual(VISIT_FIELDS)
  })

  test('leaves out a field another table holds people in, and a stamp declared as a text', () => {
    expect(fieldsOf('on-lead')).toEqual(['created_by', 'deleted_by', 'owner'])
  })

  test('tells the table of an automation with several entries by the recorded one', () => {
    expect(fieldsOf('on-both', 'visit')).toEqual(VISIT_FIELDS)
    expect(fieldsOf('on-both', 'lead')).toEqual(['created_by', 'deleted_by', 'owner'])
  })

  test('takes the stamps alone when the table cannot be told, but one a table declares as a text', () => {
    const stamps = ['created_by', 'deleted_by']
    expect(fieldsOf('on-both')).toEqual(stamps)
    expect(fieldsOf('on-both', 'renamed-since')).toEqual(stamps)
    expect(fieldsOf('no-longer-declared')).toEqual(stamps)
    expect(fieldsOf('no-longer-declared', 'visit')).toEqual(stamps)
    expect(fieldsOf(undefined)).toEqual(stamps)
    expect([...personFieldsOfRun({}, { automationName: 'on-visit' })]).toEqual([
      'created_by',
      'updated_by',
      'deleted_by',
    ])
  })

  test('takes the stamps of a run that recorded no entry, should the only one read no record now', () => {
    expect(fieldsOf('on-call')).toEqual(['created_by', 'deleted_by'])
  })

  test('takes no field when the entry that started the run reads no record', () => {
    expect(fieldsOf('on-call', 'webhook')).toEqual([])
  })
})

describe('namingRefsOf', () => {
  test('names the account that started the run, never the system', () => {
    expect(accountsIn({ requester: { id: 'mia', role: 'member' } })).toEqual(['mia'])
    expect(accountsIn({ requester: { id: 'system', role: 'system' } })).toEqual([])
  })

  test('names the author of a comment and the people it mentions', () => {
    expect(accountsIn({ comment: { author: { id: 'mia' } }, mentions: ['omar', 'ines'] })).toEqual([
      'mia',
      'omar',
      'ines',
    ])
  })

  test('names the account of an account event, and whoever invited it', () => {
    expect(accountsIn({ user: { id: 'mia' }, invitedBy: { id: 'ines' } })).toEqual(['mia', 'ines'])
    expect(accountsIn({ user: { id: 'mia' }, invitedBy: null })).toEqual(['mia'])
  })

  test('names whoever sent a form signed in', () => {
    expect(accountsIn({ meta: { submitterUserId: 'mia' } })).toEqual(['mia'])
  })

  test('names every person of the record as it is and as it was, however it is written', () => {
    expect(
      accountsIn({
        record: {
          id: '1',
          title: 'nobody',
          host: { id: 'omar', name: 'Omar' },
          touched_by: 'ines',
        },
        previousRecord: { id: '1', host: null, crew: ['mia', { id: 'lea' }], touched_by: 'zoe' },
      })
    ).toEqual(['omar', 'ines', 'mia', 'lea', 'zoe'])
    expect(accountsIn({ record: { crew: '["mia","omar"]' } })).toEqual(['mia', 'omar'])
    expect(accountsIn({ record: { id: '1', fields: { host: 'mia' } } })).toEqual(['mia'])
  })

  test('leaves out an id standing in a field that holds no person', () => {
    expect(accountsIn({ record: { title: 'mia' }, body: { requester: { id: 'mia' } } })).toEqual([])
  })

  test('takes nothing that is no id: a sentence, an address, a text too long', () => {
    for (const host of ['Mia, at the desk', 'mia@desk.example', 'x'.repeat(256)]) {
      expect(accountsIn({ record: { host, crew: [host, 'omar'] } })).toEqual(['omar'])
    }
  })

  test('reads one level of a list, and never fails on a deep or odd value', () => {
    const deep = '['.repeat(60_000) + ']'.repeat(60_000)
    expect(accountsIn({ record: { host: deep, crew: 'omar' } })).toEqual(['omar'])
    expect(
      accountsIn({ record: { crew: ['mia', ['omar'], { id: { id: 'ines' } }, null, 7] } })
    ).toEqual(['mia'])
    for (const host of [{}, 12, true, { id: 4 }, 'a\u0000b', '\uD800'])
      expect(accountsIn({ record: { host } })).toEqual([])
  })

  test('keeps a bounded number of people, the first the trigger names', () => {
    const crew = Array.from(
      { length: MAX_PEOPLE_NAMED + 5 },
      (_, index) => `person-${String(index)}`
    )
    const named = accountsIn({ requester: { id: 'mia' }, record: { crew } })
    expect(named).toHaveLength(MAX_PEOPLE_NAMED)
    expect(named[0]).toBe('mia')
  })

  test('names the signer whose act started the run, never one of the request’s own events', () => {
    expect(actOf('declined')).toEqual([{ table: SIGNER_REF, record: 'r1/tenant' }])
    expect(actOf('signed')).toEqual([{ table: SIGNER_REF, record: 'r1/tenant' }])
    expect(actOf('completed')).toEqual([])
  })

  test('names a thread’s participants apart, by a digest whatever the case of the address', () => {
    const refs = namingRefsOf({ threadParticipants: ['Mia@desk.example'] }, personFields)
    expect(refs).toEqual([{ table: PARTICIPANT_REF, record: participantKey('mia@desk.example') }])
    expect(JSON.stringify(refs)).not.toContain('desk.example')
  })

  test('names nobody without trigger data', () => {
    for (const data of [null, undefined, 'text', ['mia']])
      expect(namingRefsOf(data, personFields)).toEqual([])
  })
})

describe('isNamingRef', () => {
  test('tells a name kept for people from a table’s', () => {
    expect(isNamingRef(ACCOUNT_REF)).toBe(true)
    expect(isNamingRef('account')).toBe(false)
    expect(isNamingRef('')).toBe(false)
  })
})
