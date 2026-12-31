/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { Schema } from 'effect'
import {
  McpEnvSchema,
  MCP_CONFIG_WRITE_IGNORED_NOTICE,
  mcpBaseUrlNotice,
  mcpBaseUrlRefusal,
  parseOAuthServerBaseUrl,
  parseMcpConfigWrite,
  parseMcpEnabled,
  parseMcpEnvConfig,
  resolveMcpEnv,
  validateMcpEnv,
  MCP_ENV_DEFAULTS,
} from './mcp'

// A leftover static token. Its length is irrelevant: presence is the signal.
const RETIRED_TOKEN = 'a'.repeat(64)

describe('McpEnvSchema decode', () => {
  test('happy path: all fields set', () => {
    // GIVEN: A complete env var snapshot
    const env = {
      enabled: 'true',
      transport: 'streamable-http',
      mountPath: '/mcp',
      rateLimitPerMinute: '120',
      rateLimitPerDay: '10000',
      auditEnabled: 'true',
      exposeInternals: 'true',
      confirmDestructive: 'true',
    }

    // WHEN: Decoding
    const decoded = Schema.decodeUnknownSync(McpEnvSchema)(env)

    // THEN: All fields preserved with correct types
    expect(decoded.enabled).toBe(true)
    expect(decoded.transport).toBe('streamable-http')
    expect(decoded.mountPath).toBe('/mcp')
    expect(decoded.rateLimitPerMinute).toBe(120)
    expect(decoded.rateLimitPerDay).toBe(10_000)
    expect(decoded.auditEnabled).toBe(true)
    expect(decoded.exposeInternals).toBe(true)
    expect(decoded.confirmDestructive).toBe(true)
  })

  test('happy path: empty env (every field undefined) decodes successfully', () => {
    // GIVEN: No env vars set
    const env = {}

    // WHEN: Decoding
    const decoded = Schema.decodeSync(McpEnvSchema)(env)

    // THEN: All fields are undefined; defaults applied later
    expect(decoded.enabled).toBeUndefined()
    expect(decoded.transport).toBeUndefined()
    expect(decoded.mountPath).toBeUndefined()
  })

  test('parses boolean variants: true/false/TRUE/FALSE/1/0', () => {
    // GIVEN: Various truthy/falsy string forms
    const truthy = ['true', 'TRUE', '1']
    const falsy = ['false', 'FALSE', '0']

    // WHEN/THEN: All truthy → true, all falsy → false
    for (const v of truthy) {
      const decoded = Schema.decodeUnknownSync(McpEnvSchema)({ enabled: v })
      expect(decoded.enabled).toBe(true)
    }
    for (const v of falsy) {
      const decoded = Schema.decodeUnknownSync(McpEnvSchema)({ enabled: v })
      expect(decoded.enabled).toBe(false)
    }
  })

  test('rejects non-boolean string for enabled', () => {
    // GIVEN: An invalid boolean
    const env = { enabled: 'maybe' }

    // WHEN/THEN: Decode rejects
    expect(() => Schema.decodeUnknownSync(McpEnvSchema)(env)).toThrow()
  })

  test('rejects unknown transport', () => {
    // GIVEN: A transport that does not exist
    const env = { transport: 'websocket' }

    // WHEN/THEN: Only stdio | streamable-http allowed
    expect(() => Schema.decodeUnknownSync(McpEnvSchema)(env)).toThrow()
  })

  test('rejects mountPath without leading slash', () => {
    // GIVEN: An invalid mount path
    const env = { mountPath: 'mcp' }

    // WHEN/THEN: Pattern requires leading /
    expect(() => Schema.decodeSync(McpEnvSchema)(env)).toThrow()
  })

  test('rejects mountPath with uppercase characters', () => {
    // GIVEN: Uppercase chars
    const env = { mountPath: '/MCP' }

    // WHEN/THEN: Pattern requires lowercase
    expect(() => Schema.decodeSync(McpEnvSchema)(env)).toThrow()
  })

  test('rejects negative rate limit', () => {
    // GIVEN: A negative integer
    const env = { rateLimitPerMinute: '-1' }

    // WHEN/THEN: Schema.positive() rejects
    expect(() => Schema.decodeSync(McpEnvSchema)(env)).toThrow()
  })

  test('rejects fractional rate limit', () => {
    // GIVEN: A non-integer
    const env = { rateLimitPerMinute: '60.5' }

    // WHEN/THEN: Schema.int() rejects
    expect(() => Schema.decodeSync(McpEnvSchema)(env)).toThrow()
  })

  test('ignores the retired credential vars rather than decoding them', () => {
    // GIVEN: An env snapshot still holding the retired MCP static tokens, in
    // the shape `parseMcpEnvConfig` feeds the schema. The fields are not in
    // `McpEnvSchema` — detecting them is `validateMcpEnv`'s job, scoped to
    // MCP_ENABLED, and a decode-time refusal would fire on instances that never
    // mount /mcp at all.
    const decoded = Schema.decodeSync(McpEnvSchema)({ enabled: 'true' })

    // THEN: Decode succeeds and carries no credential fields
    expect(decoded.enabled).toBe(true)
    expect('tokenAdmin' in decoded).toBe(false)
    expect('authStrategy' in decoded).toBe(false)
  })
})

describe('resolveMcpEnv()', () => {
  test('applies defaults for unset fields', () => {
    // GIVEN: A decoded env with no fields set
    const decoded = Schema.decodeSync(McpEnvSchema)({})

    // WHEN: Resolving with defaults
    const resolved = resolveMcpEnv(decoded)

    // THEN: All defaults applied
    expect(resolved.enabled).toBe(MCP_ENV_DEFAULTS.enabled)
    expect(resolved.transport).toBe(MCP_ENV_DEFAULTS.transport)
    expect(resolved.mountPath).toBe(MCP_ENV_DEFAULTS.mountPath)
    expect(resolved.rateLimitPerMinute).toBe(MCP_ENV_DEFAULTS.rateLimitPerMinute)
    expect(resolved.rateLimitPerDay).toBe(MCP_ENV_DEFAULTS.rateLimitPerDay)
    expect(resolved.auditEnabled).toBe(MCP_ENV_DEFAULTS.auditEnabled)
    expect(resolved.exposeInternals).toBe(MCP_ENV_DEFAULTS.exposeInternals)
    expect(resolved.confirmDestructive).toBe(MCP_ENV_DEFAULTS.confirmDestructive)
  })

  test('overrides defaults when env values are set', () => {
    // GIVEN: Env with explicit overrides
    const decoded = Schema.decodeSync(McpEnvSchema)({
      enabled: 'true',
      transport: 'stdio',
      mountPath: '/mcp-v2',
      rateLimitPerMinute: '120',
    })

    // WHEN: Resolving
    const resolved = resolveMcpEnv(decoded)

    // THEN: Overrides applied; non-overridden defaults preserved
    expect(resolved.enabled).toBe(true)
    expect(resolved.transport).toBe('stdio')
    expect(resolved.mountPath).toBe('/mcp-v2')
    expect(resolved.rateLimitPerMinute).toBe(120)
    expect(resolved.rateLimitPerDay).toBe(MCP_ENV_DEFAULTS.rateLimitPerDay)
  })

  test('default-off baseline: enabled=false when MCP_ENABLED unset', () => {
    // GIVEN: Empty env
    const resolved = resolveMcpEnv(Schema.decodeSync(McpEnvSchema)({}))

    // THEN: Default-off baseline (matches the env-configured AI provider rule AI_PROVIDER opt-in pattern)
    expect(resolved.enabled).toBe(false)
  })
})

/** A resolved config with MCP switched on — every `validateMcpEnv` rule is scoped to it. */
const enabled = () => resolveMcpEnv(Schema.decodeSync(McpEnvSchema)({ enabled: 'true' }))

describe('validateMcpEnv()', () => {
  test('returns undefined when MCP_ENABLED=false', () => {
    // GIVEN: Server disabled, with every retired var still set
    const resolved = resolveMcpEnv(Schema.decodeSync(McpEnvSchema)({}))

    // WHEN/THEN: Silent. A retired var on an instance that never mounts /mcp
    // authorizes nothing, so failing the whole app's boot would be hostile.
    expect(
      validateMcpEnv(resolved, {
        authConfigured: false,
        env: {
          MCP_TOKEN_ADMIN: RETIRED_TOKEN,
          MCP_AUTH_STRATEGY: 'token',
        } as NodeJS.ProcessEnv,
      })
    ).toBeUndefined()
  })

  test('refuses a still-set MCP_TOKEN_*, naming the var and the replacement', () => {
    // GIVEN: An operator who upgraded with their old token in place
    const error = validateMcpEnv(enabled(), {
      authConfigured: true,
      env: { MCP_TOKEN_MEMBER: RETIRED_TOKEN } as NodeJS.ProcessEnv,
    })

    // THEN: The refusal names what to remove and what to do instead
    expect(error).toContain('MCP_TOKEN_MEMBER')
    expect(error).toContain('x-api-key')
  })

  test('names every still-set token var, not just the first', () => {
    // GIVEN: Two leftovers. Reporting one at a time would make the operator
    // re-boot to discover the next.
    const error = validateMcpEnv(enabled(), {
      authConfigured: true,
      env: {
        MCP_TOKEN_ADMIN: RETIRED_TOKEN,
        MCP_TOKEN_VIEWER: RETIRED_TOKEN,
      } as NodeJS.ProcessEnv,
    })

    expect(error).toContain('MCP_TOKEN_ADMIN')
    expect(error).toContain('MCP_TOKEN_VIEWER')
  })

  test('refuses MCP_AUTH_STRATEGY=token', () => {
    const error = validateMcpEnv(enabled(), {
      authConfigured: true,
      env: { MCP_AUTH_STRATEGY: 'token' } as NodeJS.ProcessEnv,
    })

    expect(error).toContain('MCP_AUTH_STRATEGY')
  })

  test('accepts MCP_AUTH_STRATEGY=oauth2 as a deprecated no-op', () => {
    // It asks for what it always gets, so refusing it would punish a correct
    // config.
    expect(
      validateMcpEnv(enabled(), {
        authConfigured: true,
        env: { MCP_AUTH_STRATEGY: 'oauth2' } as NodeJS.ProcessEnv,
      })
    ).toBeUndefined()
  })

  test('refuses MCP_ENABLED=true without app.auth, naming app.auth', () => {
    // GIVEN: An app with no auth. Both credentials are Better Auth plugins, so
    // nobody could authenticate to the route this would mount.
    const error = validateMcpEnv(enabled(), { authConfigured: false, env: {} })

    // THEN: The message names `app.auth` — an AI MCP auth OAuth spec matches on it
    expect(error).toContain('app.auth')
  })

  test('passes on a well-formed enabled config', () => {
    expect(validateMcpEnv(enabled(), { authConfigured: true, env: {} })).toBeUndefined()
  })

  test('refuses an http BASE_URL on a public host, naming BASE_URL and https', () => {
    const error = validateMcpEnv(enabled(), {
      authConfigured: true,
      env: { BASE_URL: 'http://crm.example.com' } as NodeJS.ProcessEnv,
    })

    expect(error).toMatch(/BASE_URL[\s\S]*https/)
  })
})

describe('mcpBaseUrlRefusal()', () => {
  test('refuses http on a host that is not loopback, 0.0.0.0 included', () => {
    expect(mcpBaseUrlRefusal({ BASE_URL: 'http://crm.example.com' })).toContain('BASE_URL')
    expect(mcpBaseUrlRefusal({ BASE_URL: 'http://0.0.0.0:3000' })).toContain('BASE_URL')
  })

  test('accepts https, a loopback http address, and no BASE_URL at all', () => {
    expect(mcpBaseUrlRefusal({ BASE_URL: 'https://crm.example.com' })).toBeUndefined()
    expect(mcpBaseUrlRefusal({ BASE_URL: 'http://localhost:3000' })).toBeUndefined()
    expect(mcpBaseUrlRefusal({ BASE_URL: 'http://127.0.0.1:3000' })).toBeUndefined()
    expect(mcpBaseUrlRefusal({ BASE_URL: 'http://[::1]:3000' })).toBeUndefined()
    expect(mcpBaseUrlRefusal({ BASE_URL: '' })).toBeUndefined()
    expect(mcpBaseUrlRefusal({})).toBeUndefined()
  })
})

describe('parseOAuthServerBaseUrl()', () => {
  test('with MCP on, a plain-http public address is refused in the MCP wording', () => {
    expect(() =>
      parseOAuthServerBaseUrl({ MCP_ENABLED: 'true', BASE_URL: 'http://crm.example.com' })
    ).toThrow(/^MCP_ENABLED=true needs BASE_URL[\s\S]*https/)
  })

  test('with MCP off, the same address is refused in the sign-in wording', () => {
    expect(() => parseOAuthServerBaseUrl({ BASE_URL: 'http://crm.example.com' })).toThrow(
      /^Sign-in \(app\.auth\) needs BASE_URL[\s\S]*https/
    )
  })

  test('an https or loopback address passes, MCP on or off', () => {
    expect(() =>
      parseOAuthServerBaseUrl({ MCP_ENABLED: 'true', BASE_URL: 'https://crm.example.com' })
    ).not.toThrow()
    expect(() => parseOAuthServerBaseUrl({ BASE_URL: 'https://crm.example.com' })).not.toThrow()
    expect(() => parseOAuthServerBaseUrl({ BASE_URL: 'http://localhost:3000' })).not.toThrow()
    expect(() => parseOAuthServerBaseUrl({})).not.toThrow()
  })
})

describe('mcpBaseUrlNotice()', () => {
  test('warns, in one line naming BASE_URL, MCP and https, on a bind beyond loopback', () => {
    const notice = mcpBaseUrlNotice({ SOVRIUM_BIND_HOST: '0.0.0.0' })

    expect(notice).toContain('BASE_URL')
    expect(notice).toContain('MCP')
    expect(notice).toContain('https')
    expect(notice).not.toContain('\n')
  })

  test('says nothing on a loopback bind or once BASE_URL is set', () => {
    expect(mcpBaseUrlNotice({})).toBeUndefined()
    expect(mcpBaseUrlNotice({ SOVRIUM_BIND_HOST: '127.0.0.1' })).toBeUndefined()
    expect(
      mcpBaseUrlNotice({ SOVRIUM_BIND_HOST: '0.0.0.0', BASE_URL: 'https://crm.example.com' })
    ).toBeUndefined()
  })
})

describe('parseMcpEnvConfig()', () => {
  test('reads from a process-env-like object', () => {
    // GIVEN: A custom env object
    const env = {
      MCP_ENABLED: 'true',
      MCP_TRANSPORT: 'stdio',
      MCP_TOKEN_ADMIN: RETIRED_TOKEN,
    }

    // WHEN: Parsing
    const decoded = parseMcpEnvConfig(env as NodeJS.ProcessEnv)

    // THEN: Values flow through
    expect(decoded.enabled).toBe(true)
    expect(decoded.transport).toBe('stdio')
    // AND: The retired var is not read into the config at all
    expect('tokenAdmin' in decoded).toBe(false)
  })

  test('absent env reads as undefined fields', () => {
    // GIVEN: Empty env object
    const env = {}

    // WHEN: Parsing
    const decoded = parseMcpEnvConfig(env as NodeJS.ProcessEnv)

    // THEN: Every field undefined
    expect(decoded.enabled).toBeUndefined()
    expect(decoded.transport).toBeUndefined()
  })
})

describe('parseMcpEnabled()', () => {
  test('is off when MCP_ENABLED is unset or false', () => {
    expect(parseMcpEnabled({})).toBe(false)
    expect(parseMcpEnabled({ MCP_ENABLED: 'false' })).toBe(false)
    expect(parseMcpEnabled({ MCP_ENABLED: '0' })).toBe(false)
  })

  test('is on for the three spellings the schema decodes as true', () => {
    expect(parseMcpEnabled({ MCP_ENABLED: 'true' })).toBe(true)
    expect(parseMcpEnabled({ MCP_ENABLED: 'TRUE' })).toBe(true)
    expect(parseMcpEnabled({ MCP_ENABLED: '1' })).toBe(true)
  })

  test('agrees with the schema decode', () => {
    for (const value of ['true', 'false', 'TRUE', 'FALSE', '1', '0']) {
      expect(parseMcpEnabled({ MCP_ENABLED: value })).toBe(
        resolveMcpEnv(parseMcpEnvConfig({ MCP_ENABLED: value })).enabled
      )
    }
  })
})

describe('parseMcpConfigWrite()', () => {
  test('is false when unset — the write tools are opt-in', () => {
    // The default every existing install has. ADR-022 A8 bound 1: an instance
    // that has not opted in has no write path.
    expect(parseMcpConfigWrite({} as NodeJS.ProcessEnv)).toBe(false)
  })

  test('accepts the same three truthy spellings the schema decodes', () => {
    for (const value of ['1', 'true', 'TRUE']) {
      expect(
        parseMcpConfigWrite({ MCP_CONFIG_WRITE: value } as NodeJS.ProcessEnv),
        `MCP_CONFIG_WRITE=${value}`
      ).toBe(true)
    }
  })

  test('treats every other value as off rather than throwing', () => {
    // Read standalone precisely so a stray value cannot fail a boot or a stdio
    // session before it has answered anything — unlike `parseMcpEnvConfig`,
    // which decodes and throws.
    for (const value of ['0', 'false', 'FALSE', 'yes', '', 'nonsense']) {
      expect(
        parseMcpConfigWrite({ MCP_CONFIG_WRITE: value } as NodeJS.ProcessEnv),
        `MCP_CONFIG_WRITE=${value}`
      ).toBe(false)
    }
  })

  test('is decoded by the schema too, so it is declared rather than ad hoc', () => {
    const resolved = resolveMcpEnv(
      parseMcpEnvConfig({ MCP_CONFIG_WRITE: '1' } as NodeJS.ProcessEnv)
    )
    expect(resolved.configWrite).toBe(true)
    expect(resolveMcpEnv(parseMcpEnvConfig({} as NodeJS.ProcessEnv)).configWrite).toBe(false)
  })

  test('is NOT a boot refusal — the HTTP notice says so instead', () => {
    // Every `validateMcpEnv` rule fails the boot, and this variable must not:
    // an HTTP instance carrying it boots and serves, it simply compiles no
    // write tool. An AI MCP config spec depends on exactly that.
    const error = validateMcpEnv(enabled(), {
      authConfigured: true,
      env: { MCP_CONFIG_WRITE: '1' } as NodeJS.ProcessEnv,
    })
    expect(error).toBeUndefined()
    expect(MCP_CONFIG_WRITE_IGNORED_NOTICE).toContain('MCP_CONFIG_WRITE')
    expect(MCP_CONFIG_WRITE_IGNORED_NOTICE).toContain('sovrium mcp')
  })
})
