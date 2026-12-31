/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectTemplateFacts } from './template-facts'

describe('collectTemplateFacts', () => {
  test('reads the name, root keys and every $env read of the config, sorted and unique', () => {
    const facts = collectTemplateFacts('demo', {
      'app.yaml': 'name: demo-app\nauth:\n  $ref: ./config/auth.yaml\ntables: []\n',
      'config/auth.yaml': 'sso:\n  - clientId: $env.SSO_ID\n    secret: $env.SSO_SECRET\n',
      'config/x.json': '{"token": "$env.SSO_ID", "other": "$env.API_KEY"}',
      'seed/notes.md': '$env.NOT_CONFIG',
    })
    expect(facts.appName).toBe('demo-app')
    expect(facts.rootKeys).toEqual(['name', 'auth', 'tables'])
    expect(facts.envReads).toEqual(['API_KEY', 'SSO_ID', 'SSO_SECRET'])
    expect(facts.hasAuth).toBe(true)
    expect(facts.hasSeed).toBe(true)
    expect(facts.hasSeedUsers).toBe(false)
    expect(facts.hasPublic).toBe(false)
  })

  test('falls back to the slug when the config has no name', () => {
    expect(collectTemplateFacts('demo', { 'app.yaml': 'tables: []\n' }).appName).toBe('demo')
    expect(collectTemplateFacts('demo', { 'app.yaml': ': : :' }).appName).toBe('demo')
  })

  test('detects mail, AI, agents, MCP, buckets, seed accounts and public assets', () => {
    const facts = collectTemplateFacts(
      'demo',
      {
        'app.yaml': 'name: d\nagents: []\nbuckets: []\n',
        'config/automations/a.yaml': 'actions:\n  - name: mail\n    type: email\n',
        'seed/users.yaml': '- email: a@b.c\n',
        'public/logo.avif': '',
      },
      { topics: ['mcp'] }
    )
    expect(facts.usesSmtp).toBe(true)
    expect(facts.usesAi).toBe(true)
    expect(facts.hasAgents).toBe(true)
    expect(facts.hasMcp).toBe(true)
    expect(facts.hasBuckets).toBe(true)
    expect(facts.hasSeedUsers).toBe(true)
    expect(facts.hasPublic).toBe(true)
  })

  test('a bare config reads as no mail, no AI and no MCP', () => {
    const facts = collectTemplateFacts('demo', { 'app.yaml': 'name: d\npages: []\n' })
    expect([facts.usesSmtp, facts.usesAi, facts.hasMcp, facts.hasAuth]).toEqual([
      false,
      false,
      false,
      false,
    ])
  })

  test('a mailed sign-in, or accounts with automations, counts as sending mail', () => {
    expect(
      collectTemplateFacts('d', {
        'app.yaml': 'name: d\nauth: {}\n',
        'config/auth.yaml': 'strategies:\n  - type: magicLink\n',
      }).usesSmtp
    ).toBe(true)
    expect(
      collectTemplateFacts('d', { 'app.yaml': 'name: d\nauth: {}\nautomations: []\n' }).usesSmtp
    ).toBe(true)
  })
})
