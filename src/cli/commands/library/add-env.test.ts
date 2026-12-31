/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { declaredEnvKeys, envDeclarationLines, envFileOf, undeclaredEnvMessage } from './add-env'

const input = (parsed: unknown, reads: readonly string[], format = 'yaml' as const) => ({
  entryId: 'connection/stripe',
  configName: 'app.yaml',
  format,
  parsed,
  reads,
})

describe('undeclaredEnvMessage', () => {
  test('is silent when every variable is declared', () => {
    expect(
      undeclaredEnvMessage(input({ env: [{ key: 'STRIPE_SECRET_KEY' }] }, ['STRIPE_SECRET_KEY']))
    ).toBeUndefined()
    expect(undeclaredEnvMessage(input({}, []))).toBeUndefined()
  })

  test('names the variable and prints the env block to add when the app has none', () => {
    expect(undeclaredEnvMessage(input({ name: 'shop' }, ['STRIPE_SECRET_KEY']))).toBe(
      'Error: connection/stripe reads the environment variable STRIPE_SECRET_KEY, which app.yaml does not declare in env.\n\n' +
        '  Add to app.yaml:\n\n' +
        '    env:\n' +
        '      - key: STRIPE_SECRET_KEY\n\n' +
        '  Then set its value in your environment (.env) and run the command again.\n' +
        '  Nothing was written.'
    )
  })

  test('prints only the list items when the app already has an env list', () => {
    const message = undeclaredEnvMessage(
      input({ env: [{ key: 'QONTO_LOGIN' }] }, ['QONTO_LOGIN', 'QONTO_SECRET_KEY'])
    )
    expect(message).toContain('reads the environment variable QONTO_SECRET_KEY,')
    expect(message).toContain('Add under env in app.yaml:\n\n    - key: QONTO_SECRET_KEY\n')
  })

  test('names the file the env list is written in when it has one of its own', () => {
    const message = undeclaredEnvMessage({
      ...input({ env: [{ key: 'QONTO_LOGIN' }] }, ['QONTO_SECRET_KEY']),
      envFile: 'config/env.yaml',
    })
    expect(message).toContain('Add to config/env.yaml:\n\n    - key: QONTO_SECRET_KEY\n')
  })

  test('lists each missing variable once', () => {
    expect(undeclaredEnvMessage(input({}, ['A_KEY', 'B_KEY', 'A_KEY']))).toContain(
      'reads the environment variables A_KEY, B_KEY,'
    )
  })
})

describe('envFileOf', () => {
  test('is the file of the list, and nothing when the root file holds it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-add-env-'))
    try {
      const root = join(dir, 'app.yaml')
      await writeFile(root, 'name: shop\nenv: [{ key: A }]\n')
      expect(await envFileOf(root, 'yaml')).toBeUndefined()
      await writeFile(root, 'name: shop\n')
      expect(await envFileOf(root, 'yaml')).toBeUndefined()
      await mkdir(join(dir, 'config'))
      await writeFile(join(dir, 'config', 'env.yaml'), '- { key: A }\n')
      await writeFile(root, 'name: shop\nenv: { $ref: ./config/env.yaml }\n')
      expect(await envFileOf(root, 'yaml')).toBe('config/env.yaml')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('envDeclarationLines', () => {
  test('follows the config format', () => {
    expect(envDeclarationLines(['X_KEY'], 'typescript', true)).toEqual(["env: [{ key: 'X_KEY' }],"])
    expect(envDeclarationLines(['X_KEY'], 'typescript', false)).toEqual(["{ key: 'X_KEY' },"])
    expect(envDeclarationLines(['X_KEY'], 'json', true)).toEqual(['"env": [{ "key": "X_KEY" }],'])
    expect(envDeclarationLines(['X_KEY'], 'yaml', false)).toEqual(['- key: X_KEY'])
  })
})

describe('declaredEnvKeys', () => {
  test('reads the keys and ignores malformed entries', () => {
    expect([...declaredEnvKeys({ env: [{ key: 'A' }, { nope: 1 }, null] })]).toEqual(['A'])
    expect(declaredEnvKeys(undefined).size).toBe(0)
  })
})
