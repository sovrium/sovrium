/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  maskHeldArguments,
  maskSecretOutput,
  maskSecretProps,
  runSecretValues,
  SECRET_MASK,
} from './secret-props'
import { maskRunSecrets } from './step-record'
import type { App } from '@/domain/models/app'

const upload = { name: 'uploadFile', type: 'file', operator: 'upload' }

/** An app declaring one write-only secret. */
const app = {
  name: 'cloud',
  tables: [
    {
      id: 1,
      name: 'apps',
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' },
        { id: 2, name: 'sso_client_secret', type: 'single-line-text', writeOnly: true },
      ],
    },
  ],
} as unknown as App

describe('maskSecretProps', () => {
  test('masks every upload header value, literal or templated, and keeps the names', () => {
    const masked = maskSecretProps(upload, {
      source: 'https://files.example.test/doc.pdf',
      path: 'linkedin/attachments/doc.pdf',
      headers: { 'X-API-KEY': 'unp_inline_key', 'X-Account': 'acct-atelier-marceau-77' },
    })
    expect(masked).toEqual({
      source: 'https://files.example.test/doc.pdf',
      path: 'linkedin/attachments/doc.pdf',
      headers: { 'X-API-KEY': SECRET_MASK, 'X-Account': SECRET_MASK },
    })
  })

  test('masks a headers value that is not a record whole', () => {
    expect(maskSecretProps(upload, { headers: 'X-API-KEY: k' })).toEqual({ headers: SECRET_MASK })
  })

  test('leaves the headers of another action to the value-based redaction', () => {
    const props = { url: 'https://api.example.test', headers: { 'X-Trace': 'trace-1' } }
    expect(maskSecretProps({ name: 'call', type: 'http', operator: 'post' }, props)).toEqual(props)
    expect(maskSecretProps({ name: 'dl', type: 'file', operator: 'download' }, props)).toEqual(
      props
    )
  })

  test('leaves an upload without headers unchanged', () => {
    const props = { source: 'data:text/plain;base64,SGVsbG8=', path: 'a.txt' }
    expect(maskSecretProps(upload, props)).toEqual(props)
  })

  test('masks the value of a browser step marked sensitive, and keeps $env references', () => {
    const browse = { name: 'browse', type: 'browser', operator: 'run' }
    const steps = [
      { do: 'fill', target: { label: 'Card' }, value: '4970 1012', sensitive: true },
      { do: 'fill', target: { label: 'Password' }, value: '$env.PORTAL_PASSWORD' },
      { do: 'goto', url: 'https://portal.example.com' },
    ]
    expect(maskSecretProps(browse, { allowedHosts: ['portal.example.com'], steps })).toEqual({
      allowedHosts: ['portal.example.com'],
      steps: [{ ...steps[0], value: SECRET_MASK }, steps[1], steps[2]],
    })
  })
})

describe('maskSecretOutput', () => {
  test('masks the client secret a sign-in client step answers, and keeps its id', () => {
    const output = { clientId: 'client-1', clientSecret: 's3cr3t' }
    for (const operator of ['registerOAuthClient', 'rotateOAuthClientSecret']) {
      expect(maskSecretOutput({ name: 'client', type: 'auth', operator }, output)).toEqual({
        clientId: 'client-1',
        clientSecret: SECRET_MASK,
      })
    }
  })

  test('leaves every other output as it is', () => {
    const output = { clientId: 'client-1', clientSecret: 'not-a-secret-here' }
    expect(
      maskSecretOutput({ name: 'x', type: 'auth', operator: 'deleteOAuthClient' }, output)
    ).toBe(output)
    expect(maskSecretOutput({ name: 'x', type: 'http', operator: 'post' }, output)).toBe(output)
  })
})

describe('runSecretValues', () => {
  const register = { name: 'register', type: 'auth', operator: 'registerOAuthClient' }
  const store = { name: 'store', type: 'record', operator: 'update' }

  test('reads the secret an earlier sign-in client step answered, from its live output', () => {
    const outputs = {
      register: { clientId: 'cl_atelier', clientSecret: 'sec_live_value' },
      store: { id: 'rec_1', clientSecret: 'sec_live_value' },
    }
    expect(runSecretValues([register, store], outputs)).toEqual(['sec_live_value'])
  })

  test('reads nothing when no step answers a secret, or the output holds none', () => {
    expect(runSecretValues([store], { store: { clientSecret: 'x' } })).toEqual([])
    expect(runSecretValues([register], {})).toEqual([])
    expect(runSecretValues([register], { register: { clientSecret: '' } })).toEqual([])
  })
})

describe('maskRunSecrets', () => {
  const run = { app, triggerData: {} }
  const acc = {
    steps: [{ name: 'register', type: 'auth', operator: 'registerOAuthClient', status: 'success' }],
    actions: { register: { clientId: 'cl_atelier', clientSecret: 'sec_live_value' } },
  } as const

  test('masks a secret an earlier step answered wherever a later record carries it', () => {
    const later: Readonly<Record<string, unknown>> = {
      name: 'store',
      type: 'record',
      operator: 'update',
      status: 'success',
      props: { fields: { ssoClientSecret: 'sec_live_value', ssoClientId: 'cl_atelier' } },
      output: { record: { ssoClientSecret: 'sec_live_value' } },
    }
    expect(maskRunSecrets(later, acc, run)).toEqual({
      ...later,
      props: { fields: { ssoClientSecret: SECRET_MASK, ssoClientId: 'cl_atelier' } },
      output: { record: { ssoClientSecret: SECRET_MASK } },
    })
    expect(maskRunSecrets('refused: sec_live_value', acc, run)).toBe(`refused: ${SECRET_MASK}`)
  })

  test('masks a write-only value an earlier record step read, wherever a later step carries it', () => {
    const read = {
      steps: [
        {
          name: 'readApp',
          type: 'record',
          operator: 'list',
          status: 'success' as const,
          props: { table: 'apps' },
        },
      ],
      actions: {
        readApp: { record: { slug: 'atelier', fields: { sso_client_secret: 'cs_live_value' } } },
      },
    }
    const send = { name: 'send', type: 'http', props: { body: { secret: 'cs_live_value' } } }
    expect(maskRunSecrets(send, read, run)).toEqual({
      ...send,
      props: { body: { secret: SECRET_MASK } },
    })
  })

  test('masks a write-only value a loop gathered from its record steps', () => {
    const looped = {
      steps: [{ name: 'eachApp', type: 'flow', operator: 'loop', status: 'success' as const }],
      actions: {
        eachApp: { results: [{ record: { fields: { sso_client_secret: 'cs_in_loop' } } }] },
      },
    }
    const send = { name: 'send', type: 'http', props: { body: 'token=cs_in_loop' } }
    expect(maskRunSecrets(send, looped, run)).toEqual({
      ...send,
      props: { body: `token=${SECRET_MASK}` },
    })
  })

  test('masks a write-only value the run was handed, and one the current step carries', () => {
    const handed = { app, triggerData: { body: { sso_client_secret: 'cs_from_form' } } }
    expect(maskRunSecrets('saw cs_from_form', { steps: [], actions: {} }, handed)).toBe(
      `saw ${SECRET_MASK}`
    )
    expect(
      maskRunSecrets('wrote cs_current', { steps: [], actions: {} }, run, ['cs_current'])
    ).toBe(`wrote ${SECRET_MASK}`)
  })

  test('returns the value itself when no earlier step answered a secret', () => {
    const value = { props: { a: 'b' } }
    expect(maskRunSecrets(value, { steps: [], actions: {} }, run)).toBe(value)
  })
})

describe('maskHeldArguments', () => {
  test('masks the password of an account, and leaves an empty one as it is', () => {
    const args = { email: 'lea@a.test', name: 'Léa', password: 'Lys-42!', role: 'member' }
    expect(maskHeldArguments(app, 'auth.createUser', args)).toEqual({ ...args, password: '***' })
    expect(maskHeldArguments(app, 'auth.createUser', { password: '' })).toEqual({ password: '' })
  })

  test('masks what the table declares write-only, at any depth and of any type', () => {
    for (const action of ['record.create', 'record.update']) {
      expect(
        maskHeldArguments(app, action, {
          action,
          table: 'apps',
          id: 7,
          fields: { slug: 'crm', sso_client_secret: 'cs_live' },
          data: [{ sso_client_secret: 4417 }, { slug: 'erp', sso_client_secret: null }],
          filter: { conditions: [{ field: 'sso_client_secret', operator: 'equals', value: 'x' }] },
        })
      ).toEqual({
        action,
        table: 'apps',
        id: 7,
        fields: { slug: 'crm', sso_client_secret: '***' },
        data: [{ sso_client_secret: '***' }, { slug: 'erp', sso_client_secret: null }],
        filter: { conditions: [{ field: 'sso_client_secret', operator: 'equals', value: '***' }] },
      })
    }
  })

  test('masks every value of a record write whose table the app does not declare', () => {
    expect(
      maskHeldArguments(app, 'record.create', { table: 'gone', fields: { a: 'x', b: [1] } })
    ).toEqual({ table: 'gone', fields: { a: '***', b: ['***'] } })
    expect(maskHeldArguments(undefined, 'record.update', { id: 3, fields: { a: 'x' } })).toEqual({
      id: 3,
      fields: { a: '***' },
    })
  })

  test('masks a credential header by its name, the scheme with it, and shows the others', () => {
    const headers = { Authorization: 'Bearer tok_1', 'X-Api-Key': 'k', Accept: 'application/json' }
    expect(maskHeldArguments(app, 'http.request', { url: 'https://a.test', headers })).toEqual({
      url: 'https://a.test',
      headers: { Authorization: '***', 'X-Api-Key': '***', Accept: 'application/json' },
    })
    expect(maskHeldArguments(app, 'http.request', { headers: 'Authorization: k' })).toEqual({
      headers: '***',
    })
  })

  test('shows the person deciding the content the history never keeps', () => {
    const write = { path: 'a.txt', content: 'Dear Léa' }
    expect(maskHeldArguments(app, 'computer.write', write)).toEqual(write)
    expect(maskHeldArguments(app, 'computer.clipboard', { text: 'copied' })).toEqual({
      text: 'copied',
    })
    expect(maskSecretProps({ name: 'w', type: 'computer', operator: 'write' }, write)).toEqual({
      path: 'a.txt',
      content: '***',
    })
  })

  test('leaves an action that declares no secret as the agent wrote it', () => {
    const mail = { to: 'lea@a.test', body: 'password: see me' }
    expect(maskHeldArguments(app, 'email.send', mail)).toEqual(mail)
  })
})

describe('the credential headers of a recorded request', () => {
  test('read alike whichever action sends them', () => {
    const headers = { Authorization: 'Bearer tok_1', 'X-Api-Key': 'k', 'X-Order': 'Q-2026-118' }
    const shown = { Authorization: 'Bearer ***', 'X-Api-Key': '***', 'X-Order': 'Q-2026-118' }
    const senders = [
      ...['get', 'post', 'put', 'patch', 'delete', 'request'].map((op) => ['http', op] as const),
      ['webhook', 'send'] as const,
      ['webhook', 'response'] as const,
      ['connection', 'call'] as const,
    ]
    for (const [type, operator] of senders) {
      expect(maskSecretProps({ name: 's', type, operator }, { headers })).toEqual({
        headers: shown,
      })
    }
  })

  test('an account asked for under `fields` shows whose it is and no password', () => {
    const fields = { email: 'lea@maison-verrier.test', password: 'Chosen-1234' }
    expect(maskHeldArguments(undefined, 'auth.createUser', { fields })).toEqual({
      fields: { email: 'lea@maison-verrier.test', password: SECRET_MASK },
    })
  })

  test('keep their scheme beside the mask', () => {
    const request = { name: 'call', type: 'http', operator: 'request' }
    expect(
      maskSecretProps(request, { headers: { Authorization: 'Bearer tok_1', Cookie: 'sid=1' } })
    ).toEqual({ headers: { Authorization: 'Bearer ***', Cookie: '***' } })
  })
})
