/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { checkPublicProseTree } from './public-prose-references'

/** Assembled: `Public Content` refuses the shape in this file too. */
const PRIVATE_FORGE = ['git', 'zz-canary', 'com'].join('.')

describe('the public-prose tree', () => {
  const roots: string[] = []
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })
  const treeOf = (files: Readonly<Record<string, string>>): string => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-prose-tree-'))
    roots.push(root)
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    return root
  }
  const CLEAN_MANUAL = { 'src/cli/commands/start.docs.md': '# Start\n\nBoots the app.\n' }

  test('a skill entry file naming a decision record aborts', () => {
    const { leaks } = checkPublicProseTree(
      treeOf({
        ...CLEAN_MANUAL,
        'src/skills/x/SKILL.md': '---\nname: x\n---\n\nSee DEC-001 for why.\n',
      })
    )
    expect(leaks).toEqual(['src/skills/x/SKILL.md:5: [internal-reference] See DEC-001 for why.'])
  })

  test('a fragment naming an architecture decision record aborts', () => {
    const { leaks } = checkPublicProseTree(
      treeOf({
        'src/domain/models/app/x/x.docs.md': '# X\n\nThe reason is in ADR-035.\n',
      })
    )
    expect(leaks).toEqual([
      'src/domain/models/app/x/x.docs.md:3: [internal-reference] The reason is in ADR-035.',
    ])
  })

  test('a skill reference naming a self-hosted forge aborts', () => {
    const { leaks } = checkPublicProseTree(
      treeOf({
        ...CLEAN_MANUAL,
        'src/skills/x/SKILL.md': '# x\n',
        'src/skills/x/references/y.md': `Clone it from ${PRIVATE_FORGE} first.\n`,
      })
    )
    expect(leaks).toEqual([
      `src/skills/x/references/y.md:1: [internal-reference] Clone it from ${PRIVATE_FORGE} first.`,
    ])
  })

  test('evals are not public prose and are never read', () => {
    const { files, leaks } = checkPublicProseTree(
      treeOf({
        ...CLEAN_MANUAL,
        'src/skills/x/SKILL.md': '# x\n',
        'src/skills/x/evals/e.json': '{"note": "DEC-001"}\n',
        'src/skills/x/evals/e.md': 'DEC-001\n',
      })
    )
    expect(files).toEqual(['src/cli/commands/start.docs.md', 'src/skills/x/SKILL.md'])
    expect(leaks).toEqual([])
  })

  test('an article naming a spec id aborts, and its neighbour does not', () => {
    const { leaks } = checkPublicProseTree(
      treeOf({
        'src/docs/guides/a.md': 'Covered by APP-PAGES-SEO-001.\n',
        'src/docs/guides/b.md': 'Reconcile payments with the bank connection.\n',
      })
    )
    expect(leaks).toEqual([
      'src/docs/guides/a.md:1: [internal-reference] Covered by APP-PAGES-SEO-001.',
    ])
  })

  test('a clean tree passes and reports what it read', () => {
    const { files, leaks } = checkPublicProseTree(
      treeOf({
        ...CLEAN_MANUAL,
        'src/docs/get-started/first-app.md': '# First app\n',
        'src/skills/x/SKILL.md': '# x\n',
        'src/skills/x/references/y.md': 'Run `sovrium docs pages` for the options.\n',
        'src/admin/NOTES.md': 'Not public prose: DEC-001 is allowed here.\n',
      })
    )
    expect(files).toEqual([
      'src/cli/commands/start.docs.md',
      'src/docs/get-started/first-app.md',
      'src/skills/x/SKILL.md',
      'src/skills/x/references/y.md',
    ])
    expect(leaks).toEqual([])
  })

  test('a tree with no src/ throws rather than reading as clean', () => {
    expect(() => checkPublicProseTree(treeOf({ 'README.md': 'hi\n' }))).toThrow('cannot read')
  })
})
