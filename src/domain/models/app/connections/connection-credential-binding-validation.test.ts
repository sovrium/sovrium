/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { credentialBindingIssue } from './connection-credential-binding-validation'

const connections = [
  { name: 'crm', baseUrl: 'https://api.crm.example/v2' },
  {
    name: 'google',
    baseUrl: 'https://www.googleapis.com',
    allowedOrigins: ['https://sheets.googleapis.com'],
  },
  { name: 'bare' },
  { name: 'env-root', baseUrl: '$env.CRM_URL' },
]

const http = (url: string, connection = 'crm') => ({
  type: 'http',
  props: { url, connection },
})

describe('credentialBindingIssue', () => {
  test.each([
    '{{trigger.query.u}}',
    'https://{{trigger.body.tenant}}.crm.example/leads',
    'https://api.crm.example{{trigger.body.x}}/leads',
  ])('refuses a URL whose host run data can choose: %s', (url) => {
    expect(credentialBindingIssue(http(url), connections)).toContain(
      "sends the 'crm' connection's credential to a URL whose host is not fixed in the config"
    )
  })

  test('refuses a webhook step whose URL is one template', () => {
    const step = { type: 'webhook', props: { url: '{{trigger.body.u}}', connection: 'crm' } }
    expect(credentialBindingIssue(step, connections)).toContain('is not fixed in the config')
  })

  test('refuses a connection without a baseUrl', () => {
    expect(credentialBindingIssue(http('https://api.example/x', 'bare'), connections)).toBe(
      "uses connection 'bare', which declares no baseUrl. A connection used by an http or webhook step must declare the baseUrl its credential is bound to"
    )
  })

  test.each([
    ['https://api.crm.example.attacker.example/x', 'https://api.crm.example.attacker.example'],
    ['https://api.crm.example:8443/x', 'https://api.crm.example:8443'],
    ['http://api.crm.example/x', 'http://api.crm.example'],
  ])('refuses a literal URL on another origin: %s', (url, origin) => {
    expect(credentialBindingIssue(http(url), connections)).toBe(
      `sends the 'crm' connection's credential to ${origin}, which is neither the origin of its baseUrl nor one of its allowedOrigins`
    )
  })

  test.each([
    http('https://api.crm.example/other/{{trigger.body.id}}'),
    http('$env.CRM_LEADS_URL'),
    http('https://sheets.googleapis.com/v4/spreadsheets', 'google'),
    http('https://anything.example/x', 'env-root'),
    { type: 'http', props: { url: '{{trigger.query.u}}' } },
    { type: 'email', props: { url: '{{x}}', connection: 'crm' } },
    http('https://api.crm.example/x', 'undeclared'),
  ])('accepts %j', (step) => {
    expect(credentialBindingIssue(step, connections)).toBeUndefined()
  })
})
