/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { join, posix } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { REPO_ROOT } from '../drift/walk'
import { compareCopy } from './compare'
import {
  FIX_COMMAND,
  POINTERS,
  manifestProblems,
  renderAgentInstructions,
  renderPlaybook,
} from './render'

const rendered = renderAgentInstructions(REPO_ROOT)

describe('what is rendered from the repository', () => {
  test('every file says it is generated, and by which command', () => {
    for (const [path, text] of rendered) {
      expect({ path, header: text.slice(0, 700).includes(FIX_COMMAND) }).toEqual({
        path,
        header: true,
      })
    }
  })

  test('every pointer names a root AGENTS.md that is there', () => {
    for (const path of POINTERS) expect(rendered.get(path)).toContain('`AGENTS.md`')
    expect(existsSync(join(REPO_ROOT, 'AGENTS.md'))).toBe(true)
  })

  test('every relative link opens a file', () => {
    const broken = [...rendered].flatMap(([path, text]) =>
      [...text.matchAll(/\]\((?![a-z]+:|#)([^)\s#]+)/g)]
        .map((match) => posix.join(posix.dirname(path), match[1] ?? ''))
        .filter((target) => !rendered.has(target) && !existsSync(join(REPO_ROOT, target)))
        .map((target) => `${path} -> ${target}`)
    )
    expect(broken).toEqual([])
  })

  test('nothing of the maintainer’s machine or release is published', () => {
    const all = [...rendered.values()].join('\n')
    expect(all).not.toMatch(/machine(?:-wide)? lock|4-lane|At most \*\*4\*\* lanes/i)
  })
})

describe('the manifest', () => {
  test('a source in neither list, a name without a source and a repeated one are problems', () => {
    const entries = [
      { name: 'kept', when: 'w' },
      { name: 'gone', when: 'w' },
    ]
    const problems = manifestProblems('rule', ['kept', 'new'], entries, { kept: 'why' })
    expect(problems).toHaveLength(3)
    expect(manifestProblems('rule', ['a', 'b'], [{ name: 'a', when: 'w' }], { b: 'why' })).toEqual(
      []
    )
  })
})

describe('a source that would publish what a reader cannot follow', () => {
  test('is refused', () => {
    expect(() =>
      renderPlaybook({ name: 'x', when: 'w' }, '# X\n\nUse the `EnterPlanMode` tool.\n', [])
    ).toThrow('EnterPlanMode')
  })
})

describe('compareCopy', () => {
  test('names the first line that differs', () => {
    expect(compareCopy('p', 'a\nb', 'a\nb')).toEqual([])
    expect(compareCopy('p', 'a\nX', 'a\nb')[0]?.reason).toContain('line 2')
    expect(compareCopy('p', 'a\nb\nmine', 'a\nb')[0]?.reason).toContain('line 3')
    expect(compareCopy('p', undefined, 'a')[0]?.reason).toBe('missing')
    expect(compareCopy('p', 'a', undefined)[0]?.reason).toContain('no source')
  })
})
