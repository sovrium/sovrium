/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { REPO_ROOT } from '../lib/drift/walk'
import { runAgentInstructionsDrift } from './check-agent-instructions-drift'

let root = ''

const PARTS = [
  '.claude/rules',
  '.claude/skills',
  '.cursor',
  '.github/copilot-instructions.md',
  'AGENTS.md',
  'GEMINI.md',
  'docs/contributing',
]
const restore = (): void => {
  for (const part of PARTS)
    cpSync(join(REPO_ROOT, part), join(root, part), { recursive: true, force: true })
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'sovrium-agent-instructions-'))
  restore()
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** Break one file of the copy, read the verdict, put the file back. */
const verdictWith = (path: string, text: string | undefined) => {
  if (text === undefined) rmSync(join(root, path))
  else writeFileSync(join(root, path), text)
  const outcome = runAgentInstructionsDrift(root)
  rmSync(join(root, path), { force: true })
  restore()
  return outcome
}

describe('Agent Instructions Drift', () => {
  test('the committed copies are in step', () => {
    expect(runAgentInstructionsDrift().report).toContain('matches its source')
  })

  test.each([
    ['GEMINI.md', '# mine\n'],
    ['.cursor/rules/agents.mdc', undefined],
    ['docs/contributing/rules/layout.md', '# mine\n'],
    ['docs/contributing/playbooks/an-orphan.md', '# mine\n'],
  ])('%s edited, missing or without a source is a finding that names it', (path, text) => {
    const outcome = verdictWith(path, text)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(path)
    expect(outcome.report).toContain('bun run build:agent-instructions')
  })

  test('a rule nobody published or withheld is a finding', () => {
    const outcome = verdictWith('.claude/rules/new-rule.md', '# New\n')
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('new-rule')
  })
})
