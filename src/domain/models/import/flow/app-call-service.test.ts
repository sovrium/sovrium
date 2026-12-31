/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  appCallOutcome,
  resolveAppCall,
  todoPlaceholder,
  type AppCallTarget,
  type LibraryConnection,
} from './app-call-service'
import { lookupStep } from './step-mappings'
import type { CanonicalStep } from '../canonical-flow'

type AppStep = Extract<CanonicalStep, { readonly kind: 'app-action' }>

const SLACK: LibraryConnection = {
  env: ['SLACK_BOT_TOKEN'],
  operations: { 'post-message': ['channel', 'text'] },
  required: { 'post-message': ['channel'] },
  entry: (name) => ({ name, type: 'bearer' }),
}
const GOOGLE: LibraryConnection = {
  env: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
  operations: {},
  entry: (name) => ({ name, type: 'oauth2' }),
}
const GOOGLE_SHEETS: LibraryConnection = {
  env: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
  operations: {
    'append-sheet-values': ['spreadsheetId', 'range', 'valueInputOption', 'values'],
  },
  required: {
    'append-sheet-values': ['spreadsheetId', 'range', 'valueInputOption', 'values'],
  },
  entry: (name) => ({ name, type: 'oauth2' }),
}
const DROPBOX: LibraryConnection = {
  env: ['DROPBOX_CLIENT_ID', 'DROPBOX_CLIENT_SECRET'],
  operations: { 'upload-file': ['Dropbox-API-Arg', 'file'], 'download-file': ['Dropbox-API-Arg'] },
  required: { 'upload-file': ['Dropbox-API-Arg', 'file'], 'download-file': ['Dropbox-API-Arg'] },
  entry: (name) => ({ name, type: 'oauth2' }),
}
const LIBRARY: Readonly<Record<string, LibraryConnection>> = {
  slack: SLACK,
  google: GOOGLE,
  'google-sheets': GOOGLE_SHEETS,
  dropbox: DROPBOX,
}

const targetOf = (tool: AppCallTarget['tool']): AppCallTarget => ({
  name: 'step',
  tool,
  connection: (slug) => LIBRARY[slug],
  rendering: { actionOf: new Map(), tool },
})

const step = (app: string, operation: string, more: Partial<AppStep> = {}): AppStep => ({
  id: '1',
  name: 'Step',
  kind: 'app-action',
  app,
  operation,
  inputs: {},
  ...more,
})

const resolve = (tool: AppCallTarget['tool'], one: AppStep) =>
  resolveAppCall(one, lookupStep(tool, one.app, one.operation), targetOf(tool))

describe('resolveAppCall', () => {
  test('a library row is a call of the library connection, the missing required ones listed', () => {
    const call = resolve('zapier', step('SlackCLIAPI@1.26.4', 'channel_message'))
    expect(call).toMatchObject({
      kind: 'call',
      need: { origin: 'library', slug: 'slack', operation: 'post-message' },
      missing: ['channel'],
    })
  })

  test('a row of an app promoted from the catalogue lands on its library connection', () => {
    const call = resolve(
      'n8n',
      step('n8n-nodes-base.dropbox', 'file.upload', { credential: 'n8n:d:9' })
    )
    expect(call).toMatchObject({
      kind: 'call',
      need: {
        origin: 'library',
        slug: 'dropbox',
        operation: 'upload-file',
        credential: 'n8n:d:9',
      },
      missing: ['Dropbox-API-Arg', 'file'],
    })
  })

  test('the library wins over the catalogue once it holds the app', () => {
    const target = {
      ...targetOf('n8n'),
      connection: (slug: string) =>
        slug === 'dropbox'
          ? {
              env: [],
              operations: { 'upload-file': ['file'] },
              entry: (name: string) => ({ name }),
            }
          : undefined,
    }
    const one = step('n8n-nodes-base.dropbox', 'file.upload')
    expect(
      resolveAppCall(one, lookupStep('n8n', one.app, one.operation), target)?.need.origin
    ).toBe('library')
  })

  test('a catalogue action whose endpoint is unknown is an http request with a placeholder address', () => {
    expect(
      resolve('zapier', step('PDFfillerCLIAPI', 'create_fillable_template_async'))
    ).toMatchObject({
      kind: 'http',
      need: { origin: 'catalogue', slug: 'pdffiller' },
      method: '{{todo.method}}',
      url: 'https://api.pdffiller.com/v2{{todo.path}}',
    })
  })

  test('a Sheets row is a call of the google-sheets library connection, its range to set', () => {
    expect(resolve('zapier', step('GoogleSheetsV2CLIAPI', 'add_row'))).toMatchObject({
      kind: 'call',
      need: { origin: 'library', slug: 'google-sheets', operation: 'append-sheet-values' },
      missing: ['spreadsheetId', 'range', 'valueInputOption', 'values'],
    })
  })

  test('an app nothing knows is a skeleton only when it runs on a credential', () => {
    expect(resolve('zapier', step('App25273CLIAPI@1.0.3', 'create_lead'))).toBeUndefined()
    expect(
      resolve('zapier', step('App25273CLIAPI@1.0.3', 'create_lead', { credential: 'zapier:7' }))
    ).toMatchObject({
      kind: 'http',
      need: { origin: 'skeleton', slug: 'app25273', credential: 'zapier:7' },
      url: '$env.APP25273_BASE_URL{{todo.path}}',
    })
  })
})

describe('appCallOutcome', () => {
  test('writes a placeholder per missing parameter, under the connection name it was given', () => {
    const one = step('SlackCLIAPI', 'channel_message', { inputs: { text: 'Hi' } })
    const call = resolve('zapier', one)
    if (call === undefined) throw new Error('fixture')
    const outcome = appCallOutcome(one, call, {
      ...targetOf('zapier'),
      connectionName: () => 'slack-2',
    })
    expect(outcome.action['props']).toEqual({
      connection: 'slack-2',
      operation: 'post-message',
      params: { text: 'Hi', channel: '{{todo.channel}}' },
    })
    expect(outcome.todo?.reason).toContain('`channel`')
  })

  test("a second account's TODO names its own connection, not the app", () => {
    const one = step('SlackCLIAPI@1.26.4', 'channel_message', { credential: 'zapier:8' })
    const call = resolve('zapier', one)
    if (call === undefined) throw new Error('fixture')
    const outcome = appCallOutcome(one, call, {
      ...targetOf('zapier'),
      connectionName: () => 'slack-2',
    })
    expect(outcome.todo?.reason).toContain("the slack-2 connection's post-message")
    const skeleton = step('App25273CLIAPI', 'create_lead', { credential: 'zapier:9' })
    const http = resolve('zapier', skeleton)
    if (http === undefined) throw new Error('fixture')
    const named = appCallOutcome(skeleton, http, {
      ...targetOf('zapier'),
      connectionName: () => 'app25273-2',
    })
    expect(named.todo?.reason).toContain('on the app25273-2 connection')
  })

  test('an http request names its placeholders in its TODO', () => {
    const one = step('App25273CLIAPI', 'create_lead', { credential: 'zapier:7' })
    const call = resolve('zapier', one)
    if (call === undefined) throw new Error('fixture')
    const outcome = appCallOutcome(one, call, targetOf('zapier'))
    expect(outcome.action).toMatchObject({ type: 'http', operator: 'request' })
    expect(outcome.todo?.reason).toContain('`method`, `path`')
    expect(outcome.todo?.original).toContain('create_lead')
  })
})

describe('todoPlaceholder', () => {
  test('keeps an identifier, and makes any other name one', () => {
    expect(todoPlaceholder('Messages')).toBe('{{todo.Messages}}')
    expect(todoPlaceholder('Dropbox-API-Arg')).toBe('{{todo.Dropbox_API_Arg}}')
  })
})
