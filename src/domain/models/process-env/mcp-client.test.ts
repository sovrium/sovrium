/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MCP_CLIENT_DEFAULT_TIMEOUT_MS,
  mcpServerEnvSuffix,
  parseMcpClientEnv,
  undeclaredAgentMcpServerWarnings,
  undeclaredMcpServers,
} from './mcp-client'

const parse = (env: Record<string, string>) => parseMcpClientEnv(env)

const ok = (env: Record<string, string>) => {
  const result = parse(env)
  if (!result.ok) throw new Error(`expected ok, got: ${result.error}`)
  return result.config
}

const error = (env: Record<string, string>): string => {
  const result = parse(env)
  if (result.ok) throw new Error('expected an error')
  return result.error
}

describe('parseMcpClientEnv', () => {
  test('client mode is off when MCP_CLIENT_SERVERS is unset or blank', () => {
    expect(ok({}).servers).toEqual([])
    expect(ok({ MCP_CLIENT_SERVERS: '  ' }).servers).toEqual([])
    expect(ok({}).timeoutMs).toBe(MCP_CLIENT_DEFAULT_TIMEOUT_MS)
  })

  test('reads name=url entries, in order, with no credential by default', () => {
    const config = ok({
      MCP_CLIENT_SERVERS:
        'registry=https://registry.example.com/mcp, crm-fr=https://crm.example.com/mcp?x=1',
    })
    expect(config.servers).toEqual([
      { name: 'registry', url: 'https://registry.example.com/mcp', authType: 'none' },
      { name: 'crm-fr', url: 'https://crm.example.com/mcp?x=1', authType: 'none' },
    ])
  })

  test('names a bare URL by its position, and reads its auth from SERVER_<N>', () => {
    const config = ok({
      MCP_CLIENT_SERVERS: 'registry=https://a.example.com/mcp,https://b.example.com/mcp?k=v',
      MCP_AUTH_TYPE_SERVER_2: 'bearer',
      MCP_AUTH_TOKEN_SERVER_2: 'tok-b',
    })
    expect(config.servers[1]).toEqual({
      name: 'server-2',
      url: 'https://b.example.com/mcp?k=v',
      authType: 'bearer',
      token: 'tok-b',
    })
  })

  test('keys credentials by name, so reordering the list never re-points one', () => {
    const env = {
      MCP_AUTH_TYPE_REGISTRY_FR: 'bearer',
      MCP_AUTH_TOKEN_REGISTRY_FR: 'reg-token',
      MCP_AUTH_TYPE_CRM: 'header',
      MCP_AUTH_HEADER_CRM: 'X-Api-Key',
      MCP_AUTH_TOKEN_CRM: 'crm-key',
    }
    const forward = ok({
      ...env,
      MCP_CLIENT_SERVERS: 'registry-fr=https://r.example.com/mcp,crm=https://c.example.com/mcp',
    })
    const reversed = ok({
      ...env,
      MCP_CLIENT_SERVERS: 'crm=https://c.example.com/mcp,registry-fr=https://r.example.com/mcp',
    })
    const byName = (servers: typeof forward.servers) =>
      Object.fromEntries(servers.map((server) => [server.name, server]))
    expect(byName(forward.servers)).toEqual(byName(reversed.servers))
    expect(byName(forward.servers)['crm']).toEqual({
      name: 'crm',
      url: 'https://c.example.com/mcp',
      authType: 'header',
      headerName: 'X-Api-Key',
      token: 'crm-key',
    })
  })

  test('reads MCP_CLIENT_TIMEOUT', () => {
    expect(
      ok({ MCP_CLIENT_SERVERS: 'a=https://a.example.com', MCP_CLIENT_TIMEOUT: '2500' }).timeoutMs
    ).toBe(2500)
    expect(error({ MCP_CLIENT_TIMEOUT: 'soon' })).toContain('MCP_CLIENT_TIMEOUT')
    expect(error({ MCP_CLIENT_TIMEOUT: '0' })).toContain('MCP_CLIENT_TIMEOUT')
  })

  test('refuses a server name that is not kebab-case', () => {
    expect(error({ MCP_CLIENT_SERVERS: 'Registry=https://r.example.com' })).toContain('"Registry"')
  })

  test('refuses an entry that is neither name=url nor a URL', () => {
    expect(error({ MCP_CLIENT_SERVERS: 'registry' })).toContain('entry 1')
  })

  test('refuses a non-http address', () => {
    expect(error({ MCP_CLIENT_SERVERS: 'files=file:///etc/passwd' })).toContain('"files"')
  })

  test('refuses the same name twice, including a positional collision', () => {
    expect(
      error({ MCP_CLIENT_SERVERS: 'a=https://a.example.com,a=https://b.example.com' })
    ).toContain('"a" twice')
    expect(
      error({ MCP_CLIENT_SERVERS: 'server-2=https://a.example.com,https://b.example.com' })
    ).toContain('"server-2" twice')
  })

  test('refuses an unknown auth type, a missing token, and a header type with no header', () => {
    const servers = 'registry=https://r.example.com/mcp'
    expect(error({ MCP_CLIENT_SERVERS: servers, MCP_AUTH_TYPE_REGISTRY: 'basic' })).toContain(
      'MCP_AUTH_TYPE_REGISTRY'
    )
    expect(error({ MCP_CLIENT_SERVERS: servers, MCP_AUTH_TYPE_REGISTRY: 'bearer' })).toContain(
      'MCP_AUTH_TOKEN_REGISTRY'
    )
    expect(
      error({
        MCP_CLIENT_SERVERS: servers,
        MCP_AUTH_TYPE_REGISTRY: 'header',
        MCP_AUTH_TOKEN_REGISTRY: 't',
      })
    ).toContain('MCP_AUTH_HEADER_REGISTRY')
  })

  test('refuses the retired positional credential variables, naming them', () => {
    const message = error({
      MCP_CLIENT_SERVERS: 'https://a.example.com/mcp',
      MCP_AUTH_TYPE_1: 'bearer',
      MCP_AUTH_TOKEN_1: 'secret-value',
    })
    expect(message).toContain('MCP_AUTH_TOKEN_1')
    expect(message).toContain('MCP_AUTH_TYPE_1')
    expect(message).toContain('MCP_AUTH_TOKEN_SERVER_1')
    expect(message).not.toContain('secret-value')
  })

  test('never puts a credential in an error message', () => {
    const message = error({
      MCP_CLIENT_SERVERS: 'registry=https://r.example.com/mcp',
      MCP_AUTH_TYPE_REGISTRY: 'header',
      MCP_AUTH_TOKEN_REGISTRY: 'secret-value',
    })
    expect(message).not.toContain('secret-value')
  })
})

describe('mcpServerEnvSuffix', () => {
  test('upper-cases and turns hyphens into underscores', () => {
    expect(mcpServerEnvSuffix('registry-fr')).toBe('REGISTRY_FR')
    expect(mcpServerEnvSuffix('server-1')).toBe('SERVER_1')
  })
})

describe('undeclaredMcpServers', () => {
  const servers = [{ name: 'registry' }, { name: 'crm' }]

  test('is empty when every agent names declared servers, or none', () => {
    expect(
      undeclaredMcpServers(
        [{ name: 'a', mcp: { servers: ['registry'] } }, { name: 'b' }, { name: 'c', mcp: {} }],
        servers
      )
    ).toEqual([])
  })

  test('lists each undeclared server once, with the agents naming it', () => {
    expect(
      undeclaredMcpServers(
        [
          { name: 'research-agent', mcp: { servers: ['registry', 'archive'] } },
          { name: 'sales-agent', mcp: { servers: ['billing', 'archive'] } },
        ],
        servers
      )
    ).toEqual([
      { name: 'archive', agents: ['research-agent', 'sales-agent'] },
      { name: 'billing', agents: ['sales-agent'] },
    ])
  })

  test('an undeclared server resolves to no address: it carries a name and agents only', () => {
    const listed = undeclaredMcpServers(
      [{ name: 'a', mcp: { servers: ['Registry', 'registry-2', 'registry'] } }],
      [{ name: 'registry' }]
    )
    // A name is matched exactly: a near-miss never borrows a declared server.
    expect(listed.map((server) => server.name)).toEqual(['Registry', 'registry-2'])
    expect(listed.every((server) => Object.keys(server).toSorted().join() === 'agents,name')).toBe(
      true
    )
  })

  test('lists every named server when client mode is off', () => {
    expect(undeclaredMcpServers([{ name: 'a', mcp: { servers: ['registry'] } }], [])).toEqual([
      { name: 'registry', agents: ['a'] },
    ])
  })
})

describe('the agents that start without an undeclared MCP server', () => {
  // The judgement the start and `sovrium validate` read.
  test('one warning per agent and server the environment does not declare', () => {
    const warnings = undeclaredAgentMcpServerWarnings(
      [
        { name: 'filings-agent', mcp: { servers: ['registry', 'filings'] } },
        { name: 'support-agent' },
      ],
      [{ name: 'registry' }]
    )
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('filings-agent')
    expect(warnings[0]).toContain('"filings"')
    expect(warnings[0]).toContain('MCP_CLIENT_SERVERS')
    expect(
      undeclaredAgentMcpServerWarnings(
        [{ name: 'filings-agent', mcp: { servers: ['registry'] } }],
        [{ name: 'registry' }]
      )
    ).toEqual([])
  })
})
