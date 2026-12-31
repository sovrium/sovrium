/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { discoverTemplateSlugs, previewAdminEmail, previewAuthEnv } from './template-hosts'

const root = mkdtempSync(join(tmpdir(), 'sovrium-template-hosts-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('discoverTemplateSlugs', () => {
  test('lists the directories holding an app.yaml, sorted', async () => {
    for (const [slug, withConfig] of [
      ['zeta', true],
      ['alpha', true],
      ['no-config', false],
    ] as const) {
      mkdirSync(join(root, slug))
      if (withConfig) writeFileSync(join(root, slug, 'app.yaml'), 'name: x\n')
    }
    writeFileSync(join(root, 'README.md'), '# not a template\n')
    expect(await discoverTemplateSlugs(root)).toEqual(['alpha', 'zeta'])
  })

  test('throws on an unreadable root rather than reporting an empty tree', async () => {
    await expect(discoverTemplateSlugs(join(root, 'absent'))).rejects.toThrow()
  })
})

describe('previewAuthEnv', () => {
  test('carries the four auth variables, the admin at <slug>.local', () => {
    expect(previewAuthEnv('crm')).toEqual({
      AUTH_SECRET: 'dev-preview-crm-secret-change-me',
      AUTH_ADMIN_EMAIL: 'admin@crm.local',
      AUTH_ADMIN_PASSWORD: 'crm-dev-admin-pw',
      AUTH_ADMIN_NAME: 'Preview Admin',
    })
    expect(previewAdminEmail('blog')).toBe('admin@blog.local')
  })
})
