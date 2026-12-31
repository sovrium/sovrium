/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { MAX_CONTEXT_CHARS, readStartFacts, renderContext } from './subagent-context'

describe('renderContext', () => {
  test('names the primary checkout and the R2 consequence', () => {
    const text = renderContext({ cwd: '/p', where: 'primary', branch: 'main', lock: undefined })
    expect(text).toContain('PRIMARY checkout')
    expect(text).toContain('branch main')
    expect(text).toContain('Machine lock: free')
  })

  test('names a worktree and its branch, and the lock holder', () => {
    const text = renderContext({
      cwd: '/w',
      where: 'worktree',
      branch: 'chore/x',
      lock: {
        pid: 42,
        worktree: '/w2',
        startedAt: '2026-12-04T10:00:00Z',
        command: 'bun run quality',
      },
    })
    expect(text).toContain('linked worktree, on branch chore/x')
    expect(text).toContain('pid 42 (bun run quality)')
  })

  test("a contributor's clone is told the lock is not its business", () => {
    const text = renderContext({ cwd: '/p', where: 'primary', branch: 'main', lock: 'unused' })
    expect(text).toContain('Machine lock: maintainer-only, not taken here')
  })

  test('never exceeds the ceiling', () => {
    const text = renderContext({
      cwd: `/${'x'.repeat(500)}`,
      where: 'primary',
      branch: 'b'.repeat(200),
      lock: { pid: 1, worktree: '/w', startedAt: 't', command: 'c'.repeat(200) },
    })
    expect(text.length).toBeLessThanOrEqual(MAX_CONTEXT_CHARS)
  })
})

describe('readStartFacts', () => {
  test('reports a directory outside any checkout as such', () => {
    expect(readStartFacts('/')).toMatchObject({ where: 'outside', lock: undefined })
  }, 30_000)

  test('reads this checkout', () => {
    const facts = readStartFacts(import.meta.dir)
    expect(['primary', 'worktree']).toContain(facts.where)
    expect(renderContext(facts).length).toBeLessThanOrEqual(MAX_CONTEXT_CHARS)
  }, 30_000)
})
