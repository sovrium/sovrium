/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { BrowserAgentActionSchema } from './agent'

const decode = Schema.decodeUnknownSync(BrowserAgentActionSchema)

const action = (props: Record<string, unknown>) => ({
  name: 'fileDeclaration',
  type: 'browser',
  operator: 'agent',
  props: {
    goal: 'File the declaration for {{trigger.data.period}} and report its reference',
    startUrl: 'https://portal.example.com/declarations/new',
    allowedHosts: ['portal.example.com'],
    ...props,
  },
})

/** An agent whose one credential is declared for `hosts`. */
const declared = (hosts: readonly string[]) =>
  action({ credentials: { portalPassword: { value: '$env.PORTAL_PASSWORD', hosts } } })

describe('BrowserAgentActionSchema', () => {
  test('accepts a full agent: session, steps, credentials, output, approval, limits', () => {
    const decoded = decode(
      action({
        allowedHosts: ['portal.example.com', 'login.example.com'],
        session: 'portal-admin',
        maxSteps: 40,
        credentials: {
          portalEmail: '$env.PORTAL_EMAIL',
          portalPassword: '$env.PORTAL_PASSWORD',
          portalCode: '{{totp $env.PORTAL_TOTP_SECRET}}',
        },
        output: { reference: 'string', total: 'number', certified: 'boolean' },
        approveSubmit: true,
        timeouts: { stepMs: 20_000, runMs: 600_000 },
        artifacts: { screenshots: 'steps' },
      })
    )
    expect(decoded.props.maxSteps).toBe(40)
    expect(Object.keys(decoded.props.credentials ?? {})).toEqual([
      'portalEmail',
      'portalPassword',
      'portalCode',
    ])
    expect(decoded.props.output).toEqual({
      reference: 'string',
      total: 'number',
      certified: 'boolean',
    })
  })

  test('requires a goal, a start address and at least one allowed host', () => {
    expect(() => decode(action({ goal: '' }))).toThrow()
    expect(() => decode(action({ allowedHosts: [] }))).toThrow()
    const { startUrl: _omitted, ...withoutStart } = action({}).props
    expect(() => decode({ ...action({}), props: withoutStart })).toThrow()
  })

  test('maxSteps is an integer from 1 to 100', () => {
    expect(() => decode(action({ maxSteps: 0 }))).toThrow()
    expect(() => decode(action({ maxSteps: 101 }))).toThrow()
    expect(() => decode(action({ maxSteps: 2.5 }))).toThrow()
    expect(decode(action({ maxSteps: 1 })).props.maxSteps).toBe(1)
  })

  test('refuses a credential written into the config instead of read from the environment', () => {
    expect(() => decode(action({ credentials: { portalPassword: 'hunter2' } }))).toThrow(/\$env/)
    expect(() =>
      decode(action({ credentials: { portalPassword: '{{trigger.data.password}}' } }))
    ).toThrow()
  })

  test('refuses a credential name that is not camelCase, and more than twenty names', () => {
    expect(() =>
      decode(action({ credentials: { PORTAL_PASSWORD: '$env.PORTAL_PASSWORD' } }))
    ).toThrow()
    const many = Object.fromEntries(
      Array.from({ length: 21 }, (_, i) => [`secret${String(i)}`, '$env.SECRET'])
    )
    expect(() => decode(action({ credentials: many }))).toThrow()
  })

  test('refuses an output field of an unknown type, or with a bad name', () => {
    expect(() => decode(action({ output: { reference: 'date' } }))).toThrow()
    expect(() => decode(action({ output: { '1st': 'string' } }))).toThrow()
    expect(() => decode(action({ output: {} }))).toThrow()
  })

  test.each([
    ['goal', { goal: 'Sign in as $env.PORTAL_EMAIL and read the balance' }],
    ['startUrl', { startUrl: 'https://portal.example.com/?account=$env.PORTAL_ACCOUNT' }],
    ['startUrl', { startUrl: 'https://portal.example.com/?code={{totp $env.PORTAL_TOTP}}' }],
  ])('refuses $env in `%s`, which the model is sent and the trace records', (field, props) => {
    expect(() => decode(action(props))).toThrow(
      new RegExp(`browser agent reads \\$env in \`${field}\`.*credentials`)
    )
  })

  test('reads $env through credentials, the one field the model never sees', () => {
    const decoded = decode(
      action({
        goal: 'Sign in with portalEmail and portalPassword, then read the balance',
        credentials: { portalEmail: '$env.PORTAL_EMAIL', portalPassword: '$env.PORTAL_PASSWORD' },
      })
    )
    expect(decoded.props.credentials).toEqual({
      portalEmail: '$env.PORTAL_EMAIL',
      portalPassword: '$env.PORTAL_PASSWORD',
    })
  })

  test('refuses an allowed host written as a URL', () => {
    expect(() => decode(action({ allowedHosts: ['https://portal.example.com'] }))).toThrow()
  })

  test('accepts a credential declared for the hosts it belongs to, beside the short form', () => {
    const decoded = decode(
      action({
        allowedHosts: ['portal.example.com', '*.id.example.com'],
        credentials: {
          portalPassword: '$env.PORTAL_PASSWORD',
          idPassword: { value: '$env.ID_PASSWORD', hosts: ['login.id.example.com'] },
          idCode: { value: '{{totp $env.ID_TOTP_SECRET}}', hosts: ['*.id.example.com'] },
        },
      })
    )
    expect(decoded.props.credentials).toEqual({
      portalPassword: '$env.PORTAL_PASSWORD',
      idPassword: { value: '$env.ID_PASSWORD', hosts: ['login.id.example.com'] },
      idCode: { value: '{{totp $env.ID_TOTP_SECRET}}', hosts: ['*.id.example.com'] },
    })
  })

  test('refuses a declared value the short form refuses, with the same message', () => {
    expect(() =>
      decode(
        action({
          credentials: { portalPassword: { value: 'hunter2', hosts: ['portal.example.com'] } },
        })
      )
    ).toThrow(/a secret is never written into the config/)
  })

  test('refuses a declared credential with no host, more than ten, or one written as a URL', () => {
    expect(() => decode(declared([]))).toThrow()
    expect(() => decode(declared(Array.from({ length: 11 }, () => 'portal.example.com')))).toThrow()
    expect(() => decode(declared(['https://portal.example.com']))).toThrow()
  })

  test('refuses a credential declared for a host outside allowedHosts, naming it', () => {
    expect(() =>
      decode(
        action({
          allowedHosts: ['portal.example.com', 'id.example.com'],
          credentials: {
            portalPassword: { value: '$env.PORTAL_PASSWORD', hosts: ['partner.example.net'] },
          },
        })
      )
    ).toThrow(/portalPassword.*partner\.example\.net.*allowedHosts/)
    expect(() =>
      decode(
        action({
          allowedHosts: ['login.example.com'],
          credentials: {
            portalPassword: { value: '$env.PORTAL_PASSWORD', hosts: ['*.example.com'] },
          },
        })
      )
    ).toThrow(/\*\.example\.com/)
  })
})
