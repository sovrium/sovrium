/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  InstructionSourceError,
  applyEdits,
  dropBlock,
  linkSkills,
  neutralWording,
  outsideFences,
  rebaseLinks,
  residueIn,
  splitSource,
} from './transform'

describe('splitSource', () => {
  test('separates the frontmatter from the body', () => {
    const { data, body } = splitSource('r.md', '---\npaths: ["src/**"]\n---\n\n# Rule\n')
    expect(data).toEqual({ paths: ['src/**'] })
    expect(body).toBe('\n# Rule\n')
  })

  test('a text without frontmatter is all body', () => {
    expect(splitSource('r.md', '# Rule\n')).toEqual({ data: {}, body: '# Rule\n' })
  })
})

describe('applyEdits', () => {
  test('rewords the one place', () => {
    expect(applyEdits('r.md', 'a b c', [['b', 'x $& y']])).toBe('a x $& y c')
  })

  test.each([
    ['gone', 'a c'],
    ['ambiguous', 'b b'],
  ])('refuses an edit whose text is %s', (_case, text) => {
    expect(() => applyEdits('r.md', text, [['b', 'x']])).toThrow(InstructionSourceError)
  })
})

describe('dropBlock', () => {
  const text = [
    '# T',
    '',
    '- one',
    '- two',
    '  goes on',
    '- three',
    '',
    '## A',
    '',
    'text',
    '',
    '### A1',
    '',
    'more',
    '',
    '## B',
    '',
    'kept',
  ].join('\n')

  test('a bullet goes with its continuation lines', () => {
    expect(dropBlock('r.md', text, '- two')).toContain('- one\n- three')
  })

  test('a heading goes with everything under it', () => {
    const left = dropBlock('r.md', text, '## A')
    expect(left).not.toContain('more')
    expect(left).toContain('- three\n\n## B\n\nkept')
  })

  test('refuses a block that is not there, or there twice', () => {
    expect(() => dropBlock('r.md', text, '- four')).toThrow(InstructionSourceError)
    expect(() => dropBlock('r.md', text, '- ')).toThrow(InstructionSourceError)
  })
})

const published = (path: string): string | undefined =>
  path === '.claude/skills/other/SKILL.md' ? 'docs/p/other.md' : undefined
const rebase = (text: string): string =>
  rebaseLinks(text, '.claude/skills/x/SKILL.md', 'docs/p/x.md', published)

describe('links', () => {
  test('are rebased from the source to the copy', () => {
    expect(rebase('[a](references/a.md#top)')).toBe(
      '[a](../../.claude/skills/x/references/a.md#top)'
    )
    expect(rebase('[o](../other/SKILL.md)')).toBe('[o](other.md)')
    expect(rebase('[w](https://a.b/c) [h](#here)')).toBe('[w](https://a.b/c) [h](#here)')
  })

  test('a skill name becomes its playbook, or its file when it has none', () => {
    const skills = [
      { name: 'do-it', path: 'docs/p/do-it.md', published: true },
      { name: 'private-one', path: '.claude/skills/private-one/SKILL.md', published: false },
      { name: 'docs', path: '.claude/skills/docs/SKILL.md', published: false },
    ]
    const link = (text: string): string => linkSkills(text, 'docs/p/x.md', skills)
    expect(link('Invoke the `do-it` skill first.')).toBe('Follow [do-it](do-it.md) first.')
    expect(link('then type `/do-it`')).toBe('then type [do-it](do-it.md)')
    expect(link('the `private-one` skill')).toBe(
      'the [private-one](../../.claude/skills/private-one/SKILL.md) skill'
    )
    expect(link('the word `docs` alone')).toBe('the word `docs` alone')
    expect(link('[`do-it`](do-it.md)')).toBe('[`do-it`](do-it.md)')
  })
})

describe('wording', () => {
  test('a dynamic command becomes an instruction to run it', () => {
    expect(neutralWording('!`git worktree list 2>/dev/null || true`')).toBe(
      'Run `git worktree list`.'
    )
  })

  test('a fenced block is left as it is', () => {
    expect(outsideFences('a\n```bash\na\n```\na\n', (prose) => prose.replaceAll('a', 'b'))).toBe(
      'b\n```bash\na\n```\nb\n'
    )
  })

  test('what only Claude Code understands is reported, with its line', () => {
    expect(residueIn('fine\nuse `ToolSearch`\n')).toEqual(['line 2: use `ToolSearch`'])
    expect(residueIn('run `/code-review`')).toHaveLength(1)
    expect(residueIn('a review (`/code-review` in Claude Code)')).toEqual([])
  })
})
