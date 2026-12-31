/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AutomationSchema } from '@/domain/models/app/automations/automation'
import { POLL_SCHEDULE } from '../app-trigger-mappings'
import { tokeniseZapierValue } from '../vendors/zapier-expression-service'
import { mapCanonicalFlow, type AutomationFlow, type LibraryConnection } from './mapper-service'
import { pollingOf } from './poll-service'

const SLACK: LibraryConnection = {
  env: ['SLACK_BOT_TOKEN'],
  operations: { 'post-message': ['channel', 'text'] },
  entry: (name) => ({ name, type: 'bearer', props: { token: '$env.SLACK_BOT_TOKEN' } }),
}
const GOOGLE: LibraryConnection = {
  env: ['GOOGLE_CLIENT_ID'],
  operations: { 'send-email': ['userId'] },
  entry: (name) => ({ name, type: 'bearer', props: { token: '$env.GOOGLE_TOKEN' } }),
}
const MEISTERTASK: LibraryConnection = {
  env: ['MEISTERTASK_TOKEN'],
  operations: { 'list-tasks': ['status', 'sort', 'items', 'page'] },
  entry: (name) => ({ name, type: 'bearer', props: { token: '$env.MEISTERTASK_TOKEN' } }),
}
const LIBRARY: Readonly<Record<string, LibraryConnection>> = {
  google: GOOGLE,
  slack: SLACK,
  meistertask: MEISTERTASK,
}
const context = { connection: (slug: string) => LIBRARY[slug] }
const target = {
  ...context,
  tool: 'zapier' as const,
  rendering: { actionOf: new Map(), tool: 'zapier' as const },
}

const decodes = (automation: unknown): boolean =>
  Schema.decodeUnknownResult(AutomationSchema)(automation)._tag === 'Success'

/** A Zap whose trigger is `app event`, then a step reading the trigger's `name` field. */
const polled = (app: string, event: string): AutomationFlow => ({
  tool: 'zapier',
  sourceId: '1',
  name: 'Polled',
  active: true,
  trigger: { kind: 'app-event', app, event, inputs: {}, credential: 'zapier:7' },
  steps: [
    {
      id: '2',
      name: 'Tell',
      kind: 'app-action',
      app: 'SlackCLIAPI',
      operation: 'channel_message',
      inputs: {
        channel: '#ops',
        text: tokeniseZapierValue('New {{1__name}}', { trigger: '1' }),
      },
    },
  ],
  edges: [],
})

type Action = {
  readonly name: string
  readonly type: string
  readonly props: Record<string, unknown>
}

describe('a MeisterTask trigger, polled through its library connection', () => {
  const mapped = mapCanonicalFlow(polled('MeisterTaskCLIAPI', 'taskList'), 'tasks', context)
  const actions = mapped.automation['actions'] as readonly Action[]

  test('lists the tasks, keeps the new ones, and runs the steps once per task', () => {
    expect(mapped.automation['trigger']).toEqual({ type: 'cron', expression: POLL_SCHEDULE })
    expect(actions.map((action) => action.name)).toEqual(['fetch_new', 'keep_new', 'each_new'])
    expect(actions[0]?.props).toMatchObject({ connection: 'meistertask', operation: 'list-tasks' })
    expect(actions[1]?.props).toEqual({ input: '{{fetch_new.data}}', key: 'id' })
    expect(actions[2]?.props['items']).toBe('{{keep_new.items}}')
    expect(JSON.stringify(actions[2]?.props['actions'])).toContain(
      'New {{loops.each_new.item.name}}'
    )
    expect(decodes(mapped.automation)).toBe(true)
  })

  test('the connection is the library one, on the trigger credential', () => {
    expect(mapped.calls).toContainEqual({
      origin: 'library',
      slug: 'meistertask',
      operation: 'list-tasks',
      credential: 'zapier:7',
    })
  })
})

describe('a new Sheets row, polled through the google-sheets library connection', () => {
  const SHEETS: LibraryConnection = {
    env: ['GOOGLE_CLIENT_ID'],
    operations: { 'get-sheet-values': ['spreadsheetId', 'range'] },
    required: { 'get-sheet-values': ['spreadsheetId', 'range'] },
    entry: (name) => ({ name, type: 'bearer', props: { token: '$env.GOOGLE_TOKEN' } }),
  }
  const withSheets = {
    connection: (slug: string) => (slug === 'google-sheets' ? SHEETS : LIBRARY[slug]),
  }
  const mapped = mapCanonicalFlow(
    polled('GoogleSheetsV2API', 'new_row_notify_hook'),
    'rows',
    withSheets
  )
  const actions = mapped.automation['actions'] as readonly Action[]

  test('calls get-sheet-values, the spreadsheet and range placeholders to set', () => {
    expect(actions[0]).toMatchObject({
      type: 'connection',
      props: {
        connection: 'google-sheets',
        operation: 'get-sheet-values',
        params: { spreadsheetId: '{{todo.spreadsheetId}}', range: '{{todo.range}}' },
      },
    })
    expect(actions[1]?.props['items']).toBe('{{fetch_new.data.values}}')
    expect(mapped.todo.map((todo) => todo.reason).join(' ')).toContain('row carries no id')
    expect(decodes(mapped.automation)).toBe(true)
  })
})

describe('pollingOf', () => {
  test('a list call whose connection nothing holds leaves the source layout as it was', () => {
    const poll = { connection: 'nowhere', operation: 'list', app: 'X', event: 'y', inputs: {} }
    const polling = pollingOf(poll, { ...target, connection: () => undefined }, 'trigger.data.body')
    expect(polling).toMatchObject({ reserved: [], triggerRoot: 'trigger.data.body', top: true })
    expect(polling.wrap([{ name: 'a' }])).toEqual({ actions: [{ name: 'a' }], todo: [], calls: [] })
  })

  test('a polled trigger reserves the polling names and reads the loop item', () => {
    const poll = {
      connection: 'meistertask',
      operation: 'list-tasks',
      app: 'M',
      event: 't',
      inputs: {},
    }
    expect(pollingOf(poll, target, undefined)).toMatchObject({
      reserved: ['fetch_new', 'keep_new', 'each_new'],
      triggerRoot: 'loops.each_new.item',
      top: false,
    })
  })
})
