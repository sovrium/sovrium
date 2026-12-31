/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  COMPANION_BASELINES,
  isProtectedPath,
  judgeProtectedPaths,
  parseChangedFiles,
  protectedPathsNote,
  reportFor,
} from './check-protected-paths'

describe('isProtectedPath', () => {
  test.each([
    '.claude/settings.json',
    '.claude/rules/layout.md',
    '.github/workflows/ci.yml',
    'AGENTS.md',
    'CLAUDE.md',
    'claude.md',
    'GEMINI.md',
    '.cursor/rules/agents.mdc',
    '.github/copilot-instructions.md',
    'docs/contributing/playbooks/contribute.md',
    'docs/contributing/rules/layout.md',
    'scripts/lib/agent-instructions/manifest.ts',
    'scripts/hooks/guard.ts',
  ])('%s is protected', (path) => {
    expect(isProtectedPath(path)).toBe(true)
  })

  test.each([
    'src/cli/index.ts',
    '.github/labels.yml',
    '.claude-plugin/plugin.json',
    'docs/CLAUDE.md',
    'vendor/bun/.github/workflows/lint.yml',
    'scripts/hooks.ts',
    'docs/contributing/developing-with-agents.md',
  ])('%s is not', (path) => {
    expect(isProtectedPath(path)).toBe(false)
  })
})

describe('judgeProtectedPaths', () => {
  test('only a change holding both kinds is mixed', () => {
    expect(judgeProtectedPaths(['src/a.ts', 'docs/b.md']).mixed).toBe(false)
    expect(judgeProtectedPaths(['CLAUDE.md', '.claude/rules/a.md']).mixed).toBe(false)
    const mixed = judgeProtectedPaths(['src/a.ts', 'CLAUDE.md'])
    expect(mixed).toEqual({ mixed: true, guarded: ['CLAUDE.md'], others: ['src/a.ts'] })
  })
})

describe('the companion baselines', () => {
  const companions = [...COMPANION_BASELINES]

  test('a protected change may lower them', () => {
    expect(judgeProtectedPaths(['.claude/rules/a.md', ...companions]).mixed).toBe(false)
    expect(protectedPathsNote(['CLAUDE.md', ...companions])).toBeUndefined()
    expect(reportFor(['CLAUDE.md', ...companions]).code).toBe(0)
  })

  test('they carry nothing else in with them', () => {
    expect(judgeProtectedPaths(['CLAUDE.md', ...companions, 'src/a.ts'])).toEqual({
      mixed: true,
      guarded: ['CLAUDE.md'],
      others: ['src/a.ts'],
    })
    for (const other of [
      'scripts/baselines/file-size-ceilings.json',
      'scripts/baselines/public-content.json.ts',
      'src/scripts/baselines/public-content.json',
    ])
      expect(judgeProtectedPaths(['CLAUDE.md', other]).mixed).toBe(true)
  })

  test('they are not protected themselves: a product change lowers them too', () => {
    expect(judgeProtectedPaths(['src/a.ts', ...companions]).mixed).toBe(false)
  })

  test('each one exists', () => {
    for (const path of companions)
      expect(existsSync(join(import.meta.dir, '..', '..', path))).toBe(true)
  })
})

describe('parseChangedFiles', () => {
  test('reads both separators, and a newline inside a NUL-separated path stays in it', () => {
    expect(parseChangedFiles('a.ts\nb.ts\n')).toEqual(['a.ts', 'b.ts'])
    expect(parseChangedFiles('a\nCLAUDE.md\0b.ts\0')).toEqual(['a\nCLAUDE.md', 'b.ts'])
  })
})

describe('reportFor', () => {
  test('an empty list is a broken measurement, not a pass', () => {
    expect(reportFor(parseChangedFiles('')).code).toBe(2)
  })

  test('a mixed change fails and names both sides', () => {
    const { code, text } = reportFor(['.github/workflows/ci.yml', 'src/a.ts'])
    expect(code).toBe(1)
    expect(text).toContain('.github/workflows/ci.yml')
    expect(text).toContain('src/a.ts')
  })

  test('a path cannot write a workflow command or a new line into the log', () => {
    const { text } = reportFor(['CLAUDE.md', 'src/x\n::error::forged'])
    expect(text).toContain('  src/x?::error::forged')
    expect(text).not.toContain('\n::error::')
  })

  test('an unmixed change passes', () => {
    expect(reportFor(['CLAUDE.md']).code).toBe(0)
  })
})

describe('protectedPathsNote', () => {
  test('speaks only for a mixed change', () => {
    expect(protectedPathsNote(['src/a.ts'])).toBeUndefined()
    expect(protectedPathsNote(['src/a.ts', 'CLAUDE.md'])).toContain('split it')
  })
})

describe('the script', () => {
  test('imports only node built-ins: CI runs it before anything is installed', () => {
    const source = readFileSync(join(import.meta.dir, 'check-protected-paths.ts'), 'utf8')
      // `scanImports` refuses a shebang line.
      .replace(/^#!.*/, '')
    const imports = new Bun.Transpiler({ loader: 'ts' }).scanImports(source)
    expect(imports.map(({ path }) => path)).toEqual(['node:fs'])
  })
})
