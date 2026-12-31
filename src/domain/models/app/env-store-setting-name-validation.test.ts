/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  collectStoreSettingNameWarnings,
  isServerSetting,
} from './env-store-setting-name-validation'

const warnedKeys = (...env: ReadonlyArray<Readonly<Record<string, unknown>>>) =>
  collectStoreSettingNameWarnings({ name: 'sales-desk', env }).map(
    ({ message }) => /^Variable "([^"]+)"/.exec(message)?.[1]
  )

const stored = (key: string) => ({ key, fromStore: 'sales/crm#value' })

describe('collectStoreSettingNameWarnings', () => {
  test('says what the declaration does, what to do and when it is refused', () => {
    expect(
      collectStoreSettingNameWarnings({ env: [stored('SOVRIUM_AUTOMATION_MAX_RUN_STEPS')] })
    ).toEqual([
      {
        message:
          'Variable "SOVRIUM_AUTOMATION_MAX_RUN_STEPS" is declared with fromStore, but it is a ' +
          "setting of the server, read from the server's own environment only: this declaration " +
          'sets nothing for the server. Give your variable another name; it is refused from 0.54.0.',
      },
    ])
  })

  test('names every SOVRIUM_ name, every credential the server keeps and every other setting, once', () => {
    expect(
      warnedKeys(
        stored('SOVRIUM_ANY_LATER_SETTING'),
        stored('DATABASE_URL'),
        stored('MCP_AUTH_TOKEN_LEDGER'),
        stored('BASE_URL'),
        stored('SMTP_FROM'),
        stored('SMTP_FROM')
      )
    ).toEqual([
      'SOVRIUM_ANY_LATER_SETTING',
      'DATABASE_URL',
      'MCP_AUTH_TOKEN_LEDGER',
      'BASE_URL',
      'SMTP_FROM',
    ])
  })

  test('says nothing of a variable of the app’s own, a provider key or a sign-in secret', () => {
    expect(
      warnedKeys(
        stored('CRM_TOKEN'),
        stored('SMS_PROVIDER_KEY'),
        stored('OPENAI_API_KEY'),
        stored('GOOGLE_CLIENT_SECRET')
      )
    ).toEqual([])
  })

  test('says nothing of a setting declared without fromStore', () => {
    expect(warnedKeys({ key: 'AI_MODEL', required: true })).toEqual([])
  })

  test('reads a config of any shape', () => {
    for (const config of [undefined, 'env', [], {}, { env: 'AI_MODEL' }, { env: [null, 3, {}] }]) {
      expect(collectStoreSettingNameWarnings(config)).toEqual([])
    }
  })
})

/** Names the parsers below hold that an app may hold too, or that are no variable at all. */
const NOT_THE_SERVERS_ALONE = [
  // A provider's key: an app holds an account of its own under the same name.
  'ANTHROPIC_API_KEY',
  'BREVO_API_KEY',
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'GOOGLE_API_KEY',
  'MISTRAL_API_KEY',
  'OPENAI_API_KEY',
  'RESEND_API_KEY',
  // Set by systemd, never by an operator.
  'INVOCATION_ID',
]

/** A variable name written in a parser: a quoted one, or one read off the environment. */
const NAME_PATTERNS = [
  /['"]([A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9])['"]/g,
  /\benv\.([A-Z][A-Z0-9_]+)\b/g,
]

describe('the list of the server’s settings', () => {
  test('holds every variable a parser of the server’s environment reads', async () => {
    const parsers = join(import.meta.dir, '../process-env')
    const files = [...new Bun.Glob('**/*.ts').scanSync(parsers)].filter(
      (file) => !file.endsWith('.test.ts')
    )
    const texts = await Promise.all(files.map((file) => Bun.file(join(parsers, file)).text()))
    const read = new Set(
      texts
        .map((text) => text.replaceAll(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ''))
        .flatMap((text) =>
          NAME_PATTERNS.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[1]))
        )
        .filter((name) => name !== undefined)
    )
    expect(read.size).toBeGreaterThan(150)
    const unlisted = [...read].filter((name) => !isServerSetting(name))
    // A new setting without the SOVRIUM_ prefix joins SERVER_SETTINGS, or this list with its reason.
    expect(unlisted.toSorted()).toEqual(NOT_THE_SERVERS_ALONE.toSorted())
  })
})
