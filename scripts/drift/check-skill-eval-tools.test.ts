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
import {
  appOf,
  mockedToolNames,
  renderToolList,
  writeSkillToolLists,
} from '../lib/skill-eval-tools'
import { CANARIES, runSkillEvalTools, toolListFindings } from './check-skill-eval-tools'

const roots: string[] = []
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

/** A tree with one skill whose suite mocks `mocks` (path under `evals/` → tool names). */
const tree = (mocks: Readonly<Record<string, ReadonlyArray<string>>>, saved?: string): string => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-skill-eval-tools-'))
  roots.push(root)
  for (const [dir, names] of Object.entries(mocks)) {
    const full = join(root, 'src', 'skills', 'sovrium-x', 'evals', dir)
    mkdirSync(full, { recursive: true })
    for (const name of names) writeFileSync(join(full, `${name}.md`), '---\n---\n')
  }
  if (saved !== undefined) {
    writeFileSync(join(root, 'src/skills/sovrium-x/evals/mocks/sovrium/_tools.json'), saved)
  }
  return root
}

const SIX = [
  'shop_config_read',
  'shop_config_validate',
  'shop_config_read_file',
  'shop_add_field',
  'shop_change',
  'shop_remove',
]

describe('the app of a mocked tool', () => {
  test('is the prefix the engine serves the exact name under, underscores included', () => {
    expect(appOf('studio_add_field')).toBe('studio')
    expect(appOf('my_shop_config_read_file')).toBe('my_shop')
    expect(appOf('studio_config_delete')).toBeUndefined()
  })
})

describe('the rendered list', () => {
  test('holds only the mocked tools, apps in name order, with the served schema and annotations', () => {
    const rendered = renderToolList(['b_config_read', 'a_remove', 'a_change'])
    const tools = (JSON.parse(rendered.text ?? '') as { tools: { name: string }[] }).tools
    // `change` before `remove`: the verb's order inside one app.
    expect(tools.map((tool) => tool.name)).toEqual(['a_change', 'a_remove', 'b_config_read'])
    expect(tools[0]).toHaveProperty('annotations')
    expect(rendered.unserved).toEqual([])
  })

  test('walks case mocks and the suite mocks, and skips .replay recordings', () => {
    const root = tree({
      'mocks/sovrium': ['shop_config_read'],
      'case-a/mocks/sovrium': ['shop_add_field'],
      'case-a/mocks/.replay/sovrium': ['shop_remove'],
      'case-a/mocks/playwright': ['browser_snapshot'],
    })
    expect(mockedToolNames(join(root, 'src/skills/sovrium-x'))).toEqual([
      'shop_add_field',
      'shop_config_read',
    ])
  })
})

describe('Skill Eval Tools Drift', () => {
  test('the canaries agree with the comparison', () => {
    for (const canary of CANARIES) {
      expect(toolListFindings(canary.input).length > 0).toBe(canary.expect === 'flag')
    }
  })

  test('a saved list the generator wrote passes; a hand edit fails', () => {
    const root = tree({ 'mocks/sovrium': SIX }, '{}\n')
    expect(runSkillEvalTools({ root }).ok).toBe(false)
    expect(writeSkillToolLists(root)).toEqual([
      'src/skills/sovrium-x/evals/mocks/sovrium/_tools.json',
    ])
    expect(runSkillEvalTools({ root })).toEqual({ ok: true, report: '' })
    expect(writeSkillToolLists(root)).toEqual([])
  })

  test('a suite that saves no list fails until the generator creates it', () => {
    const suite = tree({ 'mocks/sovrium': SIX })
    expect(runSkillEvalTools({ root: suite }).report).toContain('_tools.json is missing')
    expect(writeSkillToolLists(suite)).toEqual([
      'src/skills/sovrium-x/evals/mocks/sovrium/_tools.json',
    ])
    expect(runSkillEvalTools({ root: suite })).toEqual({ ok: true, report: '' })
    // Case-level mocks only: the suite-level directory does not exist yet.
    const cases = tree({ 'case-a/mocks/sovrium': SIX })
    expect(writeSkillToolLists(cases)).toEqual([
      'src/skills/sovrium-x/evals/mocks/sovrium/_tools.json',
    ])
    expect(runSkillEvalTools({ root: cases }).ok).toBe(true)
  })

  test('a mock no app serves fails the check and stops the generator', () => {
    const root = tree({ 'mocks/sovrium': [...SIX, 'shop_config_delete'] }, '{}\n')
    expect(runSkillEvalTools({ root }).report).toContain('shop_config_delete')
    expect(() => writeSkillToolLists(root)).toThrow('shop_config_delete')
  })

  test('a tree with too few mocks is a broken instrument, not a clean one', () => {
    expect(() => runSkillEvalTools({ root: tree({ 'mocks/sovrium': ['shop_change'] }) })).toThrow()
  })
})
