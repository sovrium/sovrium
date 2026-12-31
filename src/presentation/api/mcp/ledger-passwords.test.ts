/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */
import { describe, expect, test } from 'bun:test'
import { judgeFrom, readingsOf } from '@/application/use-cases/automations/run/run-judge'
import { ledgerEntryOf, ledgerRowAsRead } from './ledger-passwords'
import type { App } from '@/domain/models/app'

const SINCE = new Date('2026-12-01T00:00:00Z')
const AFTER = new Date('2026-12-02T00:00:00Z')

/** `row` as the app `now` answers it, `kept` being every configuration it was started with. */
const readBy = (now: App, row: Readonly<Record<string, unknown>>, kept: App = now) => {
  const judge = judgeFrom(now, {
    readings: readingsOf(kept),
    since: SINCE,
    unreadable: false,
    appNames: [kept.name],
  })
  return ledgerRowAsRead(now, judge, { created_at: AFTER, ...row })
}

const PASSWORD = 'Verger-91-Ouest'
const TOOL = 'atelier_automation_open-account'

const app = {
  name: 'atelier',
  automations: [
    {
      name: 'open-account',
      trigger: { type: 'manual' },
      actions: [
        {
          name: 'open',
          type: 'auth',
          operator: 'createUser',
          props: { email: '{{trigger.data.email}}', password: '{{trigger.data.secret}}' },
        },
      ],
    },
  ],
} as unknown as App

const args = { email: 'nora@coop.example', secret: PASSWORD }

const entry = (toolName: string, errorCode?: number, carried: readonly string[] = []) =>
  ledgerEntryOf(
    { app, toolName, args },
    {
      result: { text: `Opened with ${PASSWORD}, then Lisiere-7-Nord`, note: 'Nora *** Petit' },
      errorCode,
      errorMessage: undefined,
    },
    carried
  )

describe('what the ledger keeps of a call', () => {
  test('is no password: the one it was sent, and the one its run made up', () => {
    expect(entry(TOOL, undefined, ['Lisiere-7-Nord'])).toMatchObject({
      inputArgs: { email: 'nora@coop.example', secret: '***' },
      outcome: { result: { text: 'Opened with ***, then ***', note: 'Nora *** Petit' } },
    })
  })

  test('is the names alone of the arguments of a tool the app does not have', () => {
    expect(entry('atelier_automation_open-acount', -32_601).inputArgs).toEqual({
      email: '***',
      secret: '***',
    })
  })

  test('is the arguments as sent for a tool that opens no account', () => {
    expect(entry('atelier_tables_list').inputArgs).toEqual(args)
  })
})

describe('a row an earlier version kept whole', () => {
  test('reads without the password, its arguments stored as text or not', () => {
    const row = { tool_name: TOOL, output: `Opened with ${PASSWORD}` }
    expect(readBy(app, { ...row, input: args })).toEqual({
      tool_name: TOOL,
      created_at: AFTER,
      output: 'Opened with ***',
      input: { ...args, secret: '***' },
    })
    expect(JSON.stringify(readBy(app, { ...row, input: JSON.stringify(args) }))).not.toContain(
      PASSWORD
    )
  })

  test('of an automation that left the configuration is read by the one that declared it', () => {
    const gone = { ...app, automations: [] } as unknown as App
    const row = { tool_name: TOOL, input: { ...args, team: 'Atelier Nord' } }
    expect(readBy(gone, row, app).input).toEqual({ ...row.input, secret: '***' })
    // None ever declared it: its names, and the address whose name says so.
    expect(readBy(gone, row).input).toEqual({
      email: 'nora@coop.example',
      secret: '***',
      team: '***',
    })
  })

  test('of the app under another name is read the same way', () => {
    const renamed = { ...app, name: 'coop' } as unknown as App
    const row = { tool_name: TOOL, input: args }
    expect(readBy(renamed, row, app).input).toEqual({ ...args, secret: '***' })
    // Older than every configuration kept: the shape of the tool's name tells.
    const old = { ...row, tool_name: 'first_automation_open-account', created_at: new Date(0) }
    expect(readBy(renamed, old, app).input).toEqual({ ...args, secret: '***' })
  })
})

/** A call to `toolName` refused as one to a tool the app does not have, as it is stored. */
const refused = (toolName: string, input: unknown) => ({
  tool_name: toolName,
  input,
  output: null,
  error_code: -32_601,
  error_message: `Tool not found: ${toolName}`,
})

describe('a row of a call to a tool the app does not have', () => {
  const visits = { ...app, tables: [{ name: 'visits', fields: [] }] } as unknown as App
  const sent = { ...args, floor: 3, urgent: true, badge: { label: 'Visitor 12' }, tags: ['a'] }
  const names = Object.fromEntries(Object.keys(sent).map((name) => [name, '***']))

  test('reads the names of its arguments alone, whatever the tool was called', () => {
    for (const toolName of ['atelier_open_account', 'atelier_automation_open-acount', 'open']) {
      const row = refused(toolName, sent)
      expect(readBy(visits, row)).toEqual({ ...row, created_at: AFTER, input: names })
      // SQLite keeps the arguments as text, and they are answered as text.
      const asText = readBy(visits, refused(toolName, JSON.stringify(sent)))
      expect(asText.input).toBe(JSON.stringify(names))
    }
  })

  test('shows nothing of arguments that are no object, and cleared ones as cleared', () => {
    expect(readBy(visits, refused('open', PASSWORD)).input).toBe('***')
    expect(readBy(visits, refused('open', [PASSWORD])).input).toBe('***')
    expect(readBy(visits, refused('open', null)).input).toBeNull()
  })

  test('is not one that names a tool of a table, nor one that ran', () => {
    const ofTable = refused('atelier_visits_list', sent)
    expect(readBy(visits, ofTable)).toEqual({ ...ofTable, created_at: AFTER })
    const ran = { ...refused('atelier_parcels_list', sent), error_code: null, error_message: null }
    expect(readBy(visits, ran)).toEqual({ ...ran, created_at: AFTER })
  })
})

describe('a row of an automation that renames the password', () => {
  const [automation] = app.automations ?? []
  const renaming = {
    ...app,
    automations: [
      {
        ...automation,
        actions: [
          {
            name: 'tidy',
            type: 'code',
            operator: 'runTypescript',
            props: { code: '', inputData: { p: '{{trigger.data.secret}}' } },
          },
          {
            name: 'open',
            type: 'auth',
            operator: 'createUser',
            props: { email: '{{trigger.data.courriel}}', password: '{{steps.tidy.pw}}' },
          },
        ],
      },
    ],
  } as unknown as App

  test('reads its names, and the addresses their name or the configuration says are some', () => {
    const row = {
      tool_name: TOOL,
      created_at: AFTER,
      caller_role: 'admin',
      error_message: `The badge of ${PASSWORD} could not be printed`,
      input: { ...args, team: 'admin', courriel: 'lea@coop.example', login: 'sud@coop.example' },
    }
    expect(readBy(renaming, row)).toEqual({
      tool_name: TOOL,
      created_at: AFTER,
      caller_role: 'admin',
      error_message: 'The badge of *** could not be printed',
      input: {
        email: 'nora@coop.example',
        secret: '***',
        team: '***',
        courriel: 'lea@coop.example',
        login: '***',
      },
    })
  })

  test('hides an address that is no such, in the answer and in the error too', () => {
    const north = 'porte.nord@coop.example'
    const row = {
      tool_name: TOOL,
      error_message: `${north} was used before`,
      input: { email: 'nora@coop.example', secret: north },
      output: { opened: 'nora@coop.example', with: north },
    }
    expect(readBy(renaming, row)).toMatchObject({
      error_message: '*** was used before',
      input: { email: 'nora@coop.example', secret: '***' },
      output: { opened: 'nora@coop.example', with: '***' },
    })
  })
})
