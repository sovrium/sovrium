/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PROJECT_BRIEF_FILE_CAP_BYTES, composeProjectBrief } from '@/cli/commands/mcp-project-brief'

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text)

const PROMPT = '# Fieldnotes — what to build\n\nA visit log for a field team — café, chantier.\n'
const CLAUDE = '# Working on Fieldnotes\n\nRun `sovrium validate` after every edit.\n'

describe('composeProjectBrief', () => {
  test('no file → no brief, nothing skipped', () => {
    expect(composeProjectBrief([])).toEqual({ brief: undefined, skipped: [] })
  })

  test('PROMPT.md alone → its text verbatim, no heading, description names it', () => {
    const { brief, skipped } = composeProjectBrief([{ name: 'PROMPT.md', bytes: utf8(PROMPT) }])
    expect(brief?.text).toBe(PROMPT)
    expect(brief?.sources).toEqual(['PROMPT.md'])
    expect(brief?.description).toContain('PROMPT.md')
    expect(brief?.description).not.toContain('CLAUDE.md')
    expect(skipped).toEqual([])
  })

  test('AGENTS.md beside a pointer CLAUDE.md → PROMPT.md then AGENTS.md, never the pointer', () => {
    const pointer = '@AGENTS.md\n\nThis project keeps its instructions in AGENTS.md.\n'
    const { brief } = composeProjectBrief([
      { name: 'CLAUDE.md', bytes: utf8(pointer) },
      { name: 'AGENTS.md', bytes: utf8(CLAUDE) },
      { name: 'PROMPT.md', bytes: utf8(PROMPT) },
    ])
    expect(brief?.sources).toEqual(['PROMPT.md', 'AGENTS.md'])
    expect(brief?.text).toContain(`# AGENTS.md\n\n${CLAUDE}`)
    expect(brief?.text).not.toContain('# CLAUDE.md')
  })

  test('CLAUDE.md alone → its text verbatim', () => {
    const { brief } = composeProjectBrief([{ name: 'CLAUDE.md', bytes: utf8(CLAUDE) }])
    expect(brief?.text).toBe(CLAUDE)
  })

  test('both → PROMPT.md first, each under `# <name>` + blank line, whatever order they arrive in', () => {
    const { brief } = composeProjectBrief([
      { name: 'CLAUDE.md', bytes: utf8(CLAUDE) },
      { name: 'PROMPT.md', bytes: utf8(PROMPT) },
    ])
    const text = brief?.text ?? ''
    expect(text).toContain(`# PROMPT.md\n\n${PROMPT}`)
    expect(text).toContain(`# CLAUDE.md\n\n${CLAUDE}`)
    expect(text.indexOf('# PROMPT.md')).toBeLessThan(text.indexOf('# CLAUDE.md'))
    expect(brief?.sources).toEqual(['PROMPT.md', 'CLAUDE.md'])
  })

  test('a file exactly at the cap is kept; one byte over is skipped as too-large', () => {
    const atCap = new Uint8Array(PROJECT_BRIEF_FILE_CAP_BYTES).fill(0x61)
    const overCap = new Uint8Array(PROJECT_BRIEF_FILE_CAP_BYTES + 1).fill(0x61)
    expect(composeProjectBrief([{ name: 'PROMPT.md', bytes: atCap }]).brief).toBeDefined()
    const { brief, skipped } = composeProjectBrief([
      { name: 'PROMPT.md', bytes: overCap },
      { name: 'CLAUDE.md', bytes: utf8(CLAUDE) },
    ])
    expect(brief?.text).toBe(CLAUDE)
    expect(skipped).toEqual([{ name: 'PROMPT.md', reason: 'too-large' }])
  })

  test('invalid UTF-8 is skipped as not-utf8, never decoded with replacement characters', () => {
    const latin1 = new Uint8Array([...utf8('Site lead: Ren'), 0xe9, ...utf8('e\n')])
    const { brief, skipped } = composeProjectBrief([
      { name: 'PROMPT.md', bytes: utf8(PROMPT) },
      { name: 'CLAUDE.md', bytes: latin1 },
    ])
    expect(brief?.text).toBe(PROMPT)
    expect(skipped).toEqual([{ name: 'CLAUDE.md', reason: 'not-utf8' }])
  })

  test('a file holding only whitespace adds nothing and is not reported', () => {
    const { brief, skipped } = composeProjectBrief([
      { name: 'PROMPT.md', bytes: utf8('  \n\n') },
      { name: 'CLAUDE.md', bytes: utf8(CLAUDE) },
    ])
    expect(brief?.text).toBe(CLAUDE)
    expect(brief?.sources).toEqual(['CLAUDE.md'])
    expect(skipped).toEqual([])
  })

  test('every file skipped → no brief', () => {
    const overCap = new Uint8Array(PROJECT_BRIEF_FILE_CAP_BYTES + 1).fill(0x61)
    expect(composeProjectBrief([{ name: 'PROMPT.md', bytes: overCap }]).brief).toBeUndefined()
  })
})
