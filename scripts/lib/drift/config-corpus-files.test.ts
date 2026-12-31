/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { declaredPaths, freezeDeclaredFiles, frozenDeclaredFiles } from './config-corpus-files'

describe('declaredPaths', () => {
  test('lists every agent skill path once, sorted', () => {
    const config = {
      agents: [
        { name: 'a', skills: ['skills/weekly-review', 'skills/intake'] },
        { name: 'b', skills: ['skills/weekly-review'] },
        { name: 'c' },
      ],
    }
    expect(declaredPaths(config).skills).toEqual(['skills/intake', 'skills/weekly-review'])
  })

  test('lists every asset path once, sorted', () => {
    const config = {
      assets: [
        { path: 'templates/invoice.html', kind: 'html' },
        { path: 'templates/email.html' },
        { path: 'templates/invoice.html' },
      ],
    }
    expect(declaredPaths(config).assets).toEqual(['templates/email.html', 'templates/invoice.html'])
  })

  test('reads nothing from a config that names no file, or from a malformed list', () => {
    const none = { skills: [], assets: [] }
    expect(declaredPaths({ name: 'x' })).toEqual(none)
    expect(declaredPaths({ agents: 'nope', assets: 'nope' })).toEqual(none)
    expect(declaredPaths(undefined)).toEqual(none)
    expect(
      declaredPaths({
        agents: [{ skills: [1, 'skills/ok'] }],
        assets: ['templates/bare.html', { path: 1 }, { path: 'templates/ok.html' }],
      })
    ).toEqual({ skills: ['skills/ok'], assets: ['templates/ok.html'] })
  })
})

describe('freezeDeclaredFiles', () => {
  let root = ''
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sovrium-corpus-files-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const write = (path: string, content: string): void => {
    const file = join(root, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content)
  }
  const freeze = (
    ...configs: readonly {
      readonly slug: string
      readonly skills?: readonly string[]
      readonly assets?: readonly string[]
    }[]
  ) => {
    mkdirSync(join(root, 'corpus', '1.0'), { recursive: true })
    return freezeDeclaredFiles(
      join(root, 'templates'),
      configs.map((config) => ({ skills: [], assets: [], ...config })),
      join(root, 'corpus', '1.0'),
      join(root, 'corpus')
    )
  }

  test('copies the asset files and the skill directories, and the census reads them back', () => {
    write('templates/shop/papers/invoice.html', '<p>invoice</p>')
    write('templates/shop/papers/not-declared.html', '<p>other</p>')
    write('templates/shop/skills/review/SKILL.md', 'review')
    write('templates/shop/skills/review/references/tone.md', 'tone')

    expect(
      freeze({ slug: 'shop', skills: ['skills/review'], assets: ['papers/invoice.html'] })
    ).toEqual({
      skills: ['1.0/skills/review/SKILL.md', '1.0/skills/review/references/tone.md'],
      assets: ['1.0/papers/invoice.html'],
    })
    expect(readFileSync(join(root, 'corpus/1.0/papers/invoice.html'), 'utf8')).toBe(
      '<p>invoice</p>'
    )
    expect(frozenDeclaredFiles(join(root, 'corpus'))).toEqual([
      '1.0/papers/invoice.html',
      '1.0/skills/review/SKILL.md',
      '1.0/skills/review/references/tone.md',
    ])
  })

  test('shares one path between two templates when the content is the same', () => {
    write('templates/a/papers/mail.html', 'same')
    write('templates/b/papers/mail.html', 'same')
    expect(
      freeze(
        { slug: 'a', assets: ['papers/mail.html'] },
        { slug: 'b', assets: ['papers/mail.html'] }
      )
    ).toEqual({ skills: [], assets: ['1.0/papers/mail.html'] })
  })

  test('refuses one asset path with two contents', () => {
    write('templates/a/papers/mail.html', 'one')
    write('templates/b/papers/mail.html', 'two')
    expect(
      freeze(
        { slug: 'a', assets: ['papers/mail.html'] },
        { slug: 'b', assets: ['papers/mail.html'] }
      )
    ).toEqual({
      refused: expect.stringContaining('b and another template both name papers/mail.html'),
    })
  })

  test('refuses one skill directory with two sets of files', () => {
    write('templates/a/skills/review/SKILL.md', 'same')
    write('templates/b/skills/review/SKILL.md', 'same')
    write('templates/b/skills/review/extra.md', 'more')
    expect(
      freeze({ slug: 'a', skills: ['skills/review'] }, { slug: 'b', skills: ['skills/review'] })
    ).toEqual({ refused: expect.stringContaining('both name skills/review') })
  })

  test('refuses a file at the top level, where a frozen config would be overwritten', () => {
    write('templates/a/b.yaml', 'sample: true')
    write('corpus/1.0/b.yaml', 'name: b')
    expect(freeze({ slug: 'a', assets: ['b.yaml'] })).toEqual({
      refused: expect.stringContaining('a names b.yaml at the top level'),
    })
    expect(readFileSync(join(root, 'corpus/1.0/b.yaml'), 'utf8')).toBe('name: b')
  })

  test('leaves out a path that does not exist or that leaves the template', () => {
    write('templates/a/app.yaml', 'name: a')
    write('templates/outside.html', 'outside')
    expect(freeze({ slug: 'a', assets: ['papers/gone.html', '../outside.html'] })).toEqual({
      skills: [],
      assets: [],
    })
    expect(existsSync(join(root, 'corpus/outside.html'))).toBe(false)
  })

  test('reads nothing beside a version whose configs name no file', () => {
    write('corpus/0.9/a.yaml', 'name: a')
    expect(frozenDeclaredFiles(join(root, 'corpus'))).toEqual([])
    expect(frozenDeclaredFiles(join(root, 'nowhere'))).toEqual([])
  })
})
