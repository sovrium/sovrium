/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { isPrimaryTree, linkedWorktreeOf, readAnchor, recordAnchor } from './worktree-facts'

const facts = {
  sessionRoot: '/p',
  primary: '/p',
  linkedWorktrees: ['/w', '/p/.claude/worktrees/agent-1'],
}

describe('primary tree and linked worktrees', () => {
  test('a harness worktree inside the primary checkout is not the primary tree', () => {
    expect(isPrimaryTree('/p/src/a.ts', facts)).toBe(true)
    expect(isPrimaryTree('/p/.claude/worktrees/agent-1/src/a.ts', facts)).toBe(false)
    expect(isPrimaryTree('/w/src/a.ts', facts)).toBe(false)
    expect(isPrimaryTree('/p-other/a.ts', facts)).toBe(false)
  })

  test('the deepest linked worktree wins', () => {
    expect(linkedWorktreeOf('/p/.claude/worktrees/agent-1/x', facts.linkedWorktrees)).toBe(
      '/p/.claude/worktrees/agent-1'
    )
    expect(linkedWorktreeOf('/p/x', facts.linkedWorktrees)).toBeUndefined()
  })
})

describe('anchor', () => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-anchor-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  test('is per session and agent, and ignored once the worktree is gone', () => {
    recordAnchor('s1', 'a1', '/w', root)
    expect(readAnchor('s1', 'a1', ['/w'], root)).toBe('/w')
    expect(readAnchor('s1', 'a2', ['/w'], root)).toBeUndefined()
    expect(readAnchor('s2', 'a1', ['/w'], root)).toBeUndefined()
    expect(readAnchor('s1', 'a1', [], root)).toBeUndefined()
  })

  test('fails open when the state root cannot be written', () => {
    recordAnchor('s1', 'a1', '/w', '/dev/null/nope')
    expect(readAnchor('s1', 'a1', ['/w'], '/dev/null/nope')).toBeUndefined()
  })
})
