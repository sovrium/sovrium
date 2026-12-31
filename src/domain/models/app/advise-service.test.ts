/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  adviseConfig,
  isPrivateHostAsWritten,
  sortFindings,
  summariseFindings,
  type AdviseFinding,
} from './advise-service'

const SECRET = 'whsec_live_known_value_1234'
const URL_PASSWORD = 'p4ss-known-value'

const rulesOf = (findings: readonly AdviseFinding[]): readonly string[] =>
  findings.map((item) => item.rule)

describe('adviseConfig', () => {
  test('reports open writes per operation and open reads', () => {
    const findings = adviseConfig(
      {
        tables: [
          {
            name: 'orders',
            permissions: { read: 'all', create: 'all', update: ['admin'], delete: 'authenticated' },
          },
        ],
      },
      {}
    )
    expect(findings.map((item) => [item.rule, item.path])).toEqual([
      ['public-table-write', 'tables.orders.permissions.create'],
      ['public-table-read', 'tables.orders.permissions.read'],
    ])
  })

  test('locates a literal secret by name and never carries its value', () => {
    const findings = adviseConfig(
      {
        automations: [{ name: 'stripe-events', trigger: { auth: { token: SECRET } } }],
        connections: [{ name: 'crm', baseUrl: `https://user:${URL_PASSWORD}@crm.example.com` }],
      } as never,
      {}
    )
    expect(findings.map((item) => item.path)).toEqual([
      'automations.stripe-events.trigger.auth.token',
      'connections.crm.baseUrl',
    ])
    const printed = JSON.stringify(findings)
    expect(printed).not.toContain(SECRET)
    expect(printed).not.toContain(URL_PASSWORD)
  })

  test('accepts an environment reference, and reads `key` as a secret only on an API-key entry', () => {
    const findings = adviseConfig(
      {
        env: [{ key: 'STRIPE_SECRET' }],
        automations: [{ name: 'a', trigger: { auth: { token: '$env.STRIPE_SECRET' } } }],
        webhooks: [{ auth: { type: 'apiKey', key: 'literal-key' } }],
      } as never,
      {}
    )
    expect(rulesOf(findings)).toEqual(['literal-secret'])
    expect(findings[0]?.path).toBe('webhooks.0.auth.key')
  })

  test('reports an http BASE_URL only on a public host', () => {
    expect(rulesOf(adviseConfig({}, { baseUrl: 'http://shop.example.com' }))).toEqual([
      'insecure-base-url',
    ])
    expect(adviseConfig({}, { baseUrl: 'http://localhost:3000' })).toEqual([])
    expect(adviseConfig({}, { baseUrl: 'http://127.0.0.1:3000' })).toEqual([])
    expect(adviseConfig({}, { baseUrl: 'https://shop.example.com' })).toEqual([])
  })

  test('reports long forms; a short form is quiet', () => {
    const questions = Array.from({ length: 21 }, (_, index) => ({
      kind: 'standalone',
      name: `q${index}`,
      required: index < 11,
    }))
    const findings = adviseConfig({ forms: [{ name: 'apply', fields: questions }] }, {})
    expect(rulesOf(findings)).toEqual(['form-many-required-questions', 'form-long-single-page'])
    expect(adviseConfig({ forms: [{ name: 'contact', fields: [] }] }, {})).toEqual([])
    const gated = adviseConfig(
      { forms: [{ name: 'apply', access: { require: 'authenticated' }, fields: [] }] },
      {}
    )
    expect(gated).toEqual([])
  })

  test('reports a credential in a request header, an env default and a known key shape, by path only', () => {
    const findings = adviseConfig(
      {
        env: [
          { key: 'STRIPE_RESTRICTED_KEY', default: 'plain-default-value' },
          { key: 'GREETING', default: 'hello' },
        ],
        connections: [
          {
            name: 'crm',
            props: {
              headers: { Authorization: 'Bearer abc123', 'X-Trace': 'yes', 'X-Auth-Token': 't0k' },
              note: ['xox', 'b-', '1234567890-abcdefghij'].join(''),
              key: 'not-judged-by-name',
            },
          },
        ],
      },
      {}
    )
    expect(
      findings.filter((item) => item.rule === 'literal-secret').map((item) => item.path)
    ).toEqual([
      'connections.crm.props.headers.Authorization',
      'connections.crm.props.headers.X-Auth-Token',
      'connections.crm.props.note',
      'env.STRIPE_RESTRICTED_KEY.default',
    ])
    expect(JSON.stringify(findings)).not.toContain('abc123')
  })

  test('reports a connection written to a private host', () => {
    const findings = adviseConfig(
      {
        connections: [
          { name: 'erp', baseUrl: 'http://erp.internal/api' },
          { name: 'files', props: { host: '192.168.1.20' } },
          { name: 'public', baseUrl: 'https://api.example.com' },
        ],
      },
      {}
    )
    expect(findings.map((item) => item.path)).toEqual([
      'connections.erp.baseUrl',
      'connections.files.props.host',
    ])
  })

  test('asks two-factor of admins only when the app signs people in', () => {
    expect(adviseConfig({}, {})).toEqual([])
    expect(rulesOf(adviseConfig({ auth: { strategies: [] } }, {}))).toEqual([
      'admin-without-two-factor',
    ])
    expect(adviseConfig({ auth: { twoFactor: { required: { roles: ['admin'] } } } }, {})).toEqual(
      []
    )
  })
})

describe('isPrivateHostAsWritten', () => {
  test.each(['localhost', '127.0.0.1', '10.0.0.4', '169.254.1.1', 'nas.local', 'db.internal'])(
    '%p is private',
    (host) => {
      expect(isPrivateHostAsWritten(host)).toBe(true)
    }
  )
  test.each(['api.example.com', '8.8.8.8', '$env.ERP_HOST', ''])('%p is not', (host) => {
    expect(isPrivateHostAsWritten(host)).toBe(false)
  })
})

const make = (rule: string, severity: AdviseFinding['severity']): AdviseFinding => ({
  rule,
  severity,
  category: 'security',
  path: rule,
  message: rule,
  fix: rule,
})

describe('sortFindings and summariseFindings', () => {
  test('orders by severity and keeps the rules order within one', () => {
    const sorted = sortFindings([make('a', 'low'), make('b', 'high'), make('c', 'high')])
    expect(rulesOf(sorted)).toEqual(['b', 'c', 'a'])
    expect(summariseFindings(sorted)).toEqual({ high: 2, medium: 0, low: 1 })
  })
})
