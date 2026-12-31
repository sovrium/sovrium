/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildStaticAuthHeader,
  unconfiguredConnectionReason,
  unsetEnvReference,
} from './static-auth-header'

const bearer = (token: string) => ({ name: 'team-chat', type: 'bearer', props: { token } })

describe('unsetEnvReference', () => {
  test('names the first referenced variable that resolves to nothing', () => {
    expect(unsetEnvReference('$env.CHAT_TOKEN', { CHAT_TOKEN: '' })).toBe('CHAT_TOKEN')
    expect(unsetEnvReference('$env.UNDECLARED', {})).toBe('UNDECLARED')
  })

  test('is undefined for a set variable or a literal credential', () => {
    expect(unsetEnvReference('$env.CHAT_TOKEN', { CHAT_TOKEN: 'xoxb-1' })).toBeUndefined()
    expect(unsetEnvReference('literal-token', {})).toBeUndefined()
    expect(unsetEnvReference('', {})).toBeUndefined()
  })
})

describe('buildStaticAuthHeader — a credential whose variable is unset', () => {
  test('bearer answers the unconfigured arm, naming connection and variable', () => {
    expect(buildStaticAuthHeader(bearer('$env.CHAT_TOKEN'), { CHAT_TOKEN: '' })).toEqual({
      unconfigured: { connection: 'team-chat', variable: 'CHAT_TOKEN' },
    })
  })

  test('apiKey and basic answer it too', () => {
    expect(
      buildStaticAuthHeader(
        { name: 'erp', type: 'apiKey', props: { key: '$env.ERP_KEY', header: 'X-Key' } },
        {}
      )
    ).toEqual({ unconfigured: { connection: 'erp', variable: 'ERP_KEY' } })
    expect(
      buildStaticAuthHeader(
        { name: 'ledger', type: 'basic', props: { username: 'svc', password: '$env.LEDGER_PW' } },
        {}
      )
    ).toEqual({ unconfigured: { connection: 'ledger', variable: 'LEDGER_PW' } })
  })

  test('a set variable still builds the header', () => {
    expect(buildStaticAuthHeader(bearer('$env.CHAT_TOKEN'), { CHAT_TOKEN: 'xoxb-1' })).toEqual({
      header: 'Authorization',
      value: 'Bearer xoxb-1',
    })
  })

  test('an empty LITERAL credential stays an error, not a skip', () => {
    expect(buildStaticAuthHeader(bearer(''), {})).toEqual({
      error: 'connection team-chat: bearer requires a token',
    })
  })
})

describe('unconfiguredConnectionReason', () => {
  test('names the connection, the variable, and that it is not set', () => {
    expect(unconfiguredConnectionReason({ connection: 'team-chat', variable: 'CHAT_TOKEN' })).toBe(
      'Connection "team-chat" is not configured: CHAT_TOKEN is not set'
    )
  })

  test('names a labelled connection by its label', () => {
    expect(
      unconfiguredConnectionReason({ connection: 'slack', label: 'Slack', variable: 'SLACK_TOKEN' })
    ).toBe('Connection "Slack" is not configured: SLACK_TOKEN is not set')
  })
})

describe('an apiKey read from the address', () => {
  test('a connection naming `query` sends its key in that parameter, and no header', () => {
    expect(
      buildStaticAuthHeader(
        { name: 'giphy', type: 'apiKey', props: { key: '$env.GIPHY_KEY', query: 'api_key' } },
        { GIPHY_KEY: 'k-123' }
      )
    ).toEqual({ query: 'api_key', value: 'k-123' })
  })
})
