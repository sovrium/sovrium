/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { completeLocalSettings, MAINTAINER_AGENTS } from './claude-local-settings'

const written = (existing: string | undefined): unknown => {
  const next = completeLocalSettings(existing)
  return next.kind === 'write' ? JSON.parse(next.text) : next.kind
}

describe('completeLocalSettings', () => {
  test('a fresh file: the session model everywhere, the maintainer agents denied', () => {
    expect(written(undefined)).toEqual({
      env: { CLAUDE_CODE_SUBAGENT_MODEL_FORCE: '1' },
      permissions: { deny: ['Agent(release-manager)', 'Agent(issue-triager)'] },
    })
  })

  test('is idempotent', () => {
    const first = completeLocalSettings(undefined)
    expect(completeLocalSettings(first.kind === 'write' ? first.text : '')).toEqual({
      kind: 'unchanged',
    })
  })

  test("keeps the person's own keys, rules and model choice", () => {
    const mine = {
      model: 'sonnet',
      env: { CLAUDE_CODE_SUBAGENT_MODEL: 'haiku' },
      permissions: { allow: ['Bash(ls)'], deny: ['Bash(rm *)', 'Agent(issue-triager)'] },
    }
    expect(written(JSON.stringify(mine))).toEqual({
      ...mine,
      permissions: {
        allow: ['Bash(ls)'],
        deny: ['Bash(rm *)', 'Agent(issue-triager)', 'Agent(release-manager)'],
      },
    })
    const off = { env: { CLAUDE_CODE_SUBAGENT_MODEL_FORCE: '0' } }
    expect(written(JSON.stringify(off))).toMatchObject(off)
  })

  test.each(['{', '[]', '"x"', '{"env":[]}', '{"permissions":{"deny":"x"}}'])(
    'a file it does not understand is reported, never rewritten: %s',
    (text) => {
      expect(completeLocalSettings(text)).toEqual({ kind: 'malformed' })
    }
  )

  test('every denied agent exists', () => {
    for (const name of MAINTAINER_AGENTS)
      expect(existsSync(join(import.meta.dir, '..', '..', '.claude', 'agents', `${name}.md`))).toBe(
        true
      )
  })
})
