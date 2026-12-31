/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { isReservedVariable } from './env-reserved-variables'

const ENVIRONMENT_MODEL = join(import.meta.dir, '..', 'process-env')

/** Every variable name the environment model writes, whatever file declares it. */
const modelVariables = async (): Promise<readonly string[]> => {
  const files = [...new Bun.Glob('**/*.ts').scanSync(ENVIRONMENT_MODEL)].filter(
    (file) => !file.endsWith('.test.ts')
  )
  const sources = await Promise.all(
    files.map((file) => Bun.file(join(ENVIRONMENT_MODEL, file)).text())
  )
  const names = sources.flatMap(
    (source) => source.match(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g) ?? []
  )
  return [...new Set(names)].toSorted()
}

/** A name that says its value is a credential, or an address that carries one. */
const CREDENTIAL_NAME =
  /(?:_|^)(?:KEY|KEYS|KEY_ID|TOKEN|SECRET|PASS|PASSWORD|OTLP_HEADERS|CDP_URL|DATABASE_URL|REPLICA_URLS)$/

/** Credentials an app legitimately holds under the same name: a provider's own key names. */
const SHARED_WITH_THE_APP: readonly string[] = [
  'ANTHROPIC_API_KEY',
  'BREVO_API_KEY',
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'GOOGLE_API_KEY',
  'MISTRAL_API_KEY',
  'OPENAI_API_KEY',
  'RESEND_API_KEY',
]

/** Refused where it is declared (`EnvVarsSchema`), so no config can come to read it. */
const REFUSED_AT_DECLARATION: readonly string[] = ['SOVRIUM_PLATFORM_SSO_CLIENT_SECRET']

/** Names shaped like a credential that hold none: switches, public keys, name parts, constants. */
const NO_CREDENTIAL: readonly string[] = [
  'CLIENT_SECRET',
  'EMBEDDED_BUNDLE_PUBLISHER_KEYS',
  'EMBEDDED_RELEASE_SIGNING_KEYS',
  'KEY_ID',
  'PROVIDERS_REQUIRING_API_KEY',
  'SOVRIUM_API_KEYS',
  'SOVRIUM_BUNDLE_PUBLIC_KEYS',
  'SOVRIUM_INIT_BUNDLE_PUBLISHER_KEYS',
  'SOVRIUM_UPDATE_SIGNING_KEYS',
]

/** A name whose value is an address, or a list of them. */
const ADDRESS_NAME = /_(?:URL|URLS|ENDPOINT|ADDR|PROXY|DSN|SYSLOG|SERVERS)$/

/** Addresses a config may read: none is where a login of the server's belongs. */
const READABLE_ADDRESSES: Readonly<Record<string, readonly string[]>> = {
  'the login has a variable of its own, which is reserved or shared': [
    'AI_BASE_URL',
    'EMAIL_API_URL',
    'MCP_CLIENT_SERVERS',
    'OLLAMA_BASE_URL',
    'OTEL_EXPORTER_OTLP_ENDPOINT',
    'OTEL_EXPORTER_OTLP_LOGS_ENDPOINT',
    'OTEL_EXPORTER_OTLP_METRICS_ENDPOINT',
    'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT',
    'SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT',
    'STORAGE_S3_ENDPOINT',
    'STT_BASE_URL',
  ],
  'a login written in it refuses the start': [
    'GEOCODER_URL',
    'SECRETS_AWS_ENDPOINT',
    'SOVRIUM_BREACHED_PASSWORDS_RANGE_URL',
    'VAULT_ADDR',
    'VIDEO_ROOM_URL',
  ],
  'public, or a host and port alone': [
    'BASE_URL',
    'MAP_TILES_URL',
    'SENTRY_DSN',
    'SOVRIUM_BASE_URL',
    'SOVRIUM_DEV_URL',
    'SOVRIUM_SECURITY_EVENTS_SYSLOG',
  ],
  'apps test whether it is set, and the manual says to write no login in it': [
    'SOVRIUM_SEARCH_URL',
  ],
  'no variable: a constant of the model, or the list of hosts a proxy skips': [
    'BARE_URL',
    'DEFAULT_AI_BASE_URLS',
    'DEFAULT_BASE_URLS',
    'NO_PROXY',
    'POSTGRES_URL',
    'PROVIDERS_REQUIRING_BASE_URL',
  ],
}

describe('isReservedVariable', () => {
  test('keeps the access the server uses for itself', () => {
    for (const key of ['DATABASE_URL', 'AUTH_SECRET', 'AI_API_KEY', 'SMTP_PASS', 'VAULT_TOKEN']) {
      expect(isReservedVariable(key), key).toBe(true)
    }
  })

  test('keeps the credential of every MCP server, whatever its name', () => {
    expect(isReservedVariable('MCP_AUTH_TOKEN_REGISTRY_FR')).toBe(true)
    expect(isReservedVariable('MCP_AUTH_TYPE_REGISTRY_FR')).toBe(false)
  })

  test('keeps an address whose login has no variable of its own, the standard proxy names included', () => {
    for (const key of ['SOVRIUM_EGRESS_PROXY', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY']) {
      expect(isReservedVariable(key), key).toBe(true)
    }
    expect(isReservedVariable('SMS_GATEWAY_URL')).toBe(true)
    expect(isReservedVariable('NO_PROXY')).toBe(false)
  })

  test("leaves the secret of the app's own sign-in application readable", () => {
    for (const provider of ['GOOGLE', 'GITHUB', 'MICROSOFT', 'SLACK', 'GITLAB']) {
      const key = `${provider}_CLIENT_SECRET`
      expect(isReservedVariable(key), key).toBe(false)
    }
  })

  test("leaves a setting, a provider's key name and the app's own names readable", () => {
    for (const key of ['AI_MODEL', 'BASE_URL', 'SMTP_HOST', 'OPENAI_API_KEY', 'CARRIER_API_KEY']) {
      expect(isReservedVariable(key), key).toBe(false)
    }
  })

  test('every credential of the environment model is reserved, or named here as shared', async () => {
    const credentials = (await modelVariables()).filter((name) => CREDENTIAL_NAME.test(name))
    expect(credentials).toContain('AI_API_KEY')
    expect(credentials).toContain('DATABASE_URL')
    expect(credentials.filter((name) => !isReservedVariable(name))).toEqual(
      [...SHARED_WITH_THE_APP, ...REFUSED_AT_DECLARATION, ...NO_CREDENTIAL].toSorted()
    )
  })

  test('every address of the environment model is reserved, or named here with why it is not', async () => {
    const addresses = (await modelVariables()).filter((name) => ADDRESS_NAME.test(name))
    expect(addresses).toContain('SOVRIUM_EGRESS_PROXY')
    expect(addresses.filter((name) => !isReservedVariable(name))).toEqual(
      Object.values(READABLE_ADDRESSES).flat().toSorted()
    )
  })
})
