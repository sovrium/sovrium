/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { REPO_ROOT } from './drift/walk'
import {
  PERSONA_FOLDERS,
  PERSONA_STORY_ROOTS,
  USER_STORIES_ROOT,
  stripPersonaFolder,
} from './user-story-personas'

describe('PERSONA_FOLDERS', () => {
  test('appends the business owner after the three original personas', () => {
    // The generator's story index keeps the FIRST occurrence of a duplicate id,
    // so the original order is load-bearing and a new persona goes last.
    expect([...PERSONA_FOLDERS]).toEqual([
      'as-developer',
      'as-end-user',
      'as-business-admin',
      'as-business-owner',
    ])
  })

  test('the roots are the folders under docs/user-stories/', () => {
    expect([...PERSONA_STORY_ROOTS]).toEqual(
      PERSONA_FOLDERS.map((folder) => `docs/user-stories/${folder}`)
    )
  })

  test('names every as-* folder present in the tree', () => {
    // The defect this list exists to prevent: a persona folder added to the
    // tree and to no list. Absent from a tree that ships without docs/.
    const root = join(REPO_ROOT, USER_STORIES_ROOT)
    if (!existsSync(root)) return
    const onDisk = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('as-'))
      .map((entry) => entry.name)
    // The floor keeps the check from passing over an empty or renamed tree.
    expect(onDisk.length).toBeGreaterThanOrEqual(3)
    expect(onDisk.filter((name) => !PERSONA_FOLDERS.includes(name))).toEqual([])
  })
})

describe('stripPersonaFolder', () => {
  test.each([
    ['as-developer/cli/init-command.md', 'cli/init-command.md'],
    ['as-end-user/account/profile.md', 'account/profile.md'],
    ['as-business-admin/admin/console/forms.md', 'admin/console/forms.md'],
    ['as-business-owner/desktop/use-mode.md', 'desktop/use-mode.md'],
    ['as-business-admin/bootstrap-no-config.md', 'bootstrap-no-config.md'],
    // not under a persona folder: unchanged
    ['template-apps/crm/stories.md', 'template-apps/crm/stories.md'],
    ['as-somebody-else/x/y.md', 'as-somebody-else/x/y.md'],
    // a folder name is matched whole, never as a prefix of another name
    ['as-developers/cli/x.md', 'as-developers/cli/x.md'],
  ])('%s → %s', (input, expected) => {
    expect(stripPersonaFolder(input)).toBe(expected)
  })
})
