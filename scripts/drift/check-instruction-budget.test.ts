/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { bareImports, chars, lines, ruleScope } from '../lib/drift/instruction-text'
import { invocationOf, registryRows } from '../lib/drift/skill-registry'
import {
  BASELINE_PATH,
  globRoot,
  judge,
  loweredBaseline,
  runInstructionBudget,
  takeCensus,
  type Baseline,
  type Census,
} from './check-instruction-budget'

/** The one import `CLAUDE.md` carries. */
const IMPORT = '@AGENTS.md'

const scratch = mkdtempSync(join(tmpdir(), 'sovrium-instruction-budget-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const put = (root: string, path: string, text: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}

/** A minimal repository: one unscoped rule, two scoped ones that overlap on `src/a.ts`. */
const fixture = (): string => {
  const root = mkdtempSync(join(scratch, 'repo-'))
  put(root, 'CLAUDE.md', `# Project\n\n${IMPORT}\n`)
  put(root, 'AGENTS.md', '# Shared\n')
  put(root, '.claude/rules/always.md', 'always\n')
  put(root, '.claude/rules/src.md', '---\npaths: ["src/**"]\n---\nsrc rule\n')
  put(root, '.claude/rules/one.md', '---\npaths:\n  - "src/a.ts"\n---\none file rule\n')
  put(root, '.claude/agents/alpha.md', '---\nname: alpha\ndescription: Use alpha.\n---\nbody\n')
  put(
    root,
    '.claude/skills/do-it/SKILL.md',
    '---\nname: do-it\ndescription: Use when.\n---\nstep\n'
  )
  put(
    root,
    '.claude/SKILLS.md',
    '| Skill | Invocation |\n| --- | --- |\n| `do-it` | model and user |\n'
  )
  put(root, 'src/a.ts', 'a\n')
  put(root, 'src/b.ts', 'b\n')
  return root
}

const baselineFor = (census: Census): Baseline => ({
  alwaysLoaded: {
    total: { ceiling: census.claudeMd + census.agentsMd.chars + 7, target: 1 },
    file: {
      'CLAUDE.md': { ceiling: census.claudeMd },
      'AGENTS.md': { ceiling: census.agentsMd.chars },
      '.claude/rules/always.md': { ceiling: 7 },
    },
  },
  pathRule: {
    maxChars: { hard: 40_000, target: 12_000 },
    file: Object.fromEntries(
      census.rules.filter((r) => r.scope.kind === 'scoped').map((r) => [r.path, r.chars])
    ),
  },
  pathTrigger: { maxChars: { ceiling: census.worstTrigger.chars } },
  agent: {
    description: {
      maxChars: { ceiling: 10 },
      total: { ceiling: 10 },
      file: { alpha: 10 },
    },
    prompt: { total: { ceiling: 1000 }, file: { alpha: 1000 } },
  },
  skill: {
    listing: { maxChars: { hard: 1024 } },
    body: { maxLines: { hard: 500 } },
    exempt: {},
  },
  atImport: { count: { hard: 0 } },
  agentsMd: { maxBytes: { hard: 32_768 } },
  exceptions: [],
})

const failures = (census: Census, baseline: Baseline): readonly string[] =>
  judge(census, baseline)
    .filter((f) => f.fail)
    .map((f) => f.text)
const notes = (census: Census, baseline: Baseline): readonly string[] =>
  judge(census, baseline)
    .filter((f) => !f.fail)
    .map((f) => f.text)

describe('measuring', () => {
  test('characters are code points and lines are newlines, as wc counts them', () => {
    expect(chars('é→😀')).toBe(3)
    expect(lines('a\nb\n')).toBe(2)
  })

  test('only a parsed, non-empty paths list scopes a rule (F6)', () => {
    expect(ruleScope('# no frontmatter').kind).toBe('always')
    expect(ruleScope('---\npaths: []\n---\n').kind).toBe('always')
    expect(ruleScope('---\npaths: ["a/**"\n---\n').kind).toBe('unparseable')
    expect(ruleScope('---\npaths: "src/**"\n---\n')).toEqual({ kind: 'scoped', paths: ['src/**'] })
  })

  test('a bare @path is an import, a backticked or fenced one is not', () => {
    const text = [
      'See @docs/a.md and `@docs/b.md`.',
      '',
      '```',
      '@docs/c.md',
      '```',
      'Mail noreply@example.com about the @regression tier.',
      '@~/notes.md',
    ].join('\n')
    expect(bareImports(text)).toEqual([
      { line: 1, token: '@docs/a.md' },
      { line: 7, token: '@~/notes.md' },
    ])
  })

  test('a code span across a line break still hides its @path', () => {
    expect(bareImports('one `two\n@docs/x.md` three')).toEqual([])
  })

  test('a glob root is its literal prefix', () => {
    expect(globRoot('src/presentation/**')).toBe('src/presentation')
    expect(globRoot('scripts/dev/file-issue.ts')).toBe('scripts/dev/file-issue.ts')
    expect(globRoot('*.md')).toBe('')
  })

  test('the census sums the rules a file triggers and finds the worst file', () => {
    const census = takeCensus(fixture())
    expect(census.worstTrigger.file).toBe('src/a.ts')
    expect(census.worstTrigger.rules.toSorted()).toEqual([
      '.claude/rules/one.md',
      '.claude/rules/src.md',
    ])
    expect(census.triggerFiles).toBe(2)
    expect(census.agents[0]?.descriptionChars).toBe(chars('Use alpha.'))
    expect(census.skills[0]?.bodyLines).toBe(5)
  })
})

describe('judging', () => {
  test('a tree at its baseline passes with no notes', () => {
    const census = takeCensus(fixture())
    const baseline = baselineFor(census)
    expect(failures(census, baseline)).toEqual([])
    expect(notes(census, baseline).filter((n) => !/description|prompt/.test(n))).toEqual([])
  })

  test('a bare @path fails', () => {
    const root = fixture()
    put(root, '.claude/rules/always.md', 'see @docs/x.md\n')
    const census = takeCensus(root)
    const baseline = baselineFor(takeCensus(fixture()))
    expect(failures(census, baseline).some((f) => f.startsWith('atImport.count'))).toBe(true)
  })

  test('AGENTS.md is counted as always-loaded, and only its own import is allowed', () => {
    const root = fixture()
    const baseline = baselineFor(takeCensus(root))
    put(root, 'AGENTS.md', '# Shared, grown\n')
    expect(failures(takeCensus(root), baseline).join('\n')).toContain('alwaysLoaded.file AGENTS.md')
    put(root, 'AGENTS.md', '@docs/x.md\n')
    expect(failures(takeCensus(root), baseline).join('\n')).toContain(
      'atImport.count AGENTS.md:1: bare @docs/x.md'
    )
  })

  test('CLAUDE.md without its AGENTS.md import fails, in backticks included', () => {
    const root = fixture()
    const baseline = baselineFor(takeCensus(root))
    put(root, 'CLAUDE.md', '`@AGENTS.md`\n')
    expect(failures(takeCensus(root), baseline).join('\n')).toContain('imports AGENTS.md 0 time(s)')
  })

  test('AGENTS.md over the size Codex reads fails', () => {
    const root = fixture()
    put(root, 'AGENTS.md', 'é'.repeat(16_385))
    const census = takeCensus(root)
    expect(failures(census, baselineFor(census)).join('\n')).toContain('agentsMd.bytes AGENTS.md')
  })

  test('growing past a ceiling fails, shrinking under it is a note', () => {
    const root = fixture()
    const baseline = baselineFor(takeCensus(root))
    put(root, 'CLAUDE.md', `# Project, grown\n\n${IMPORT}\n`)
    expect(failures(takeCensus(root), baseline).join('\n')).toContain('alwaysLoaded.file CLAUDE.md')
    put(root, 'CLAUDE.md', '@AGENTS.md\n')
    const census = takeCensus(root)
    expect(failures(census, baseline)).toEqual([])
    expect(notes(census, baseline).join('\n')).toContain('baseline can be lowered')
  })

  test('a scoped rule over the hard cap fails unless an exception holds it', () => {
    const root = fixture()
    put(root, '.claude/rules/src.md', `---\npaths: ["src/**"]\n---\n${'x'.repeat(40_001)}\n`)
    const census = takeCensus(root)
    const ruleChars = census.rules.find((r) => r.path === '.claude/rules/src.md')?.chars ?? 0
    const baseline = baselineFor(census)
    expect(failures(census, baseline).join('\n')).toContain('over the hard cap')
    const excepted: Baseline = {
      ...baseline,
      exceptions: [
        {
          key: 'pathRule.maxChars',
          subject: '.claude/rules/src.md',
          ceiling: ruleChars,
          since: '2026-12-04',
          clearedBy: 'a split',
          reason: 'test',
        },
      ],
    }
    expect(failures(census, excepted)).toEqual([])
    const tighter: Baseline = {
      ...excepted,
      exceptions: excepted.exceptions.map((e) => ({ ...e, ceiling: ruleChars - 1 })),
    }
    expect(failures(census, tighter).join('\n')).toContain("exception's ceiling")
  })

  test('an exception whose file is back under the cap is a note, not a failure', () => {
    const census = takeCensus(fixture())
    const baseline: Baseline = {
      ...baselineFor(census),
      exceptions: [
        {
          key: 'skill.body.maxLines',
          subject: 'do-it',
          ceiling: 900,
          since: '2026-12-04',
          clearedBy: 'a split',
          reason: 'test',
        },
      ],
    }
    expect(failures(census, baseline)).toEqual([])
    expect(notes(census, baseline).join('\n')).toContain('the exception can be removed')
    expect(loweredBaseline(census, baseline).exceptions).toEqual([])
  })

  test('a baseline raising a hard cap above the harness limit fails', () => {
    const census = takeCensus(fixture())
    const baseline = baselineFor(census)
    const raised: Baseline = {
      ...baseline,
      pathRule: { ...baseline.pathRule, maxChars: { hard: 50_000 } },
    }
    expect(failures(census, raised).join('\n')).toContain('never raised')
  })

  test('an exempt skill is measured but never judged', () => {
    const root = fixture()
    put(root, '.claude/skills/vendored/SKILL.md', `---\ndescription: v\n---\n${'l\n'.repeat(600)}`)
    put(
      root,
      '.claude/SKILLS.md',
      '| `do-it` | model and user |\n| `vendored` | model and user |\n'
    )
    const census = takeCensus(root)
    const baseline = baselineFor(census)
    expect(failures(census, baseline).join('\n')).toContain('skill.body vendored')
    const exempt: Baseline = {
      ...baseline,
      skill: { ...baseline.skill, exempt: { vendored: 'x' } },
    }
    expect(failures(census, exempt)).toEqual([])
  })

  test('--update-baseline lowers but refuses to raise', () => {
    const root = fixture()
    const path = join(root, 'baseline.json')
    writeFileSync(path, JSON.stringify(baselineFor(takeCensus(root))))
    put(root, 'CLAUDE.md', '@AGENTS.md\n')
    const lowered = runInstructionBudget({
      census: takeCensus(root),
      baselinePath: path,
      rewriteBaseline: true,
    })
    expect(lowered.ok).toBe(true)
    const written = JSON.parse(readFileSync(path, 'utf8')) as Baseline
    expect(written.alwaysLoaded.file['CLAUDE.md']?.ceiling).toBe(chars('@AGENTS.md\n'))
    put(root, 'CLAUDE.md', `# a much longer project heading\n\n${IMPORT}\n`)
    const raised = runInstructionBudget({
      census: takeCensus(root),
      baselinePath: path,
      rewriteBaseline: true,
    })
    expect(raised.ok).toBe(false)
    expect(raised.report).toContain('only ever goes down')
  })
})

describe('the skill registry', () => {
  test('reads backticked rows and the invocation cell, nothing else', () => {
    expect(
      registryRows(
        [
          '| Skill | Purpose | Invocation |',
          '| `do-it` | Does it. | user only |',
          'See `do-it` in prose.',
          '| `other` | No mode stated. |',
        ].join('\n')
      )
    ).toEqual([
      { name: 'do-it', invocation: 'user only' },
      { name: 'other', invocation: undefined },
    ])
  })

  test('the frontmatter decides the invocation mode', () => {
    expect(invocationOf(undefined)).toBe('model and user')
    expect(invocationOf({ 'disable-model-invocation': true })).toBe('user only')
    expect(invocationOf({ 'user-invocable': false })).toBe('model only')
  })

  test('a skill without a row, a stale row, a duplicate and a wrong mode all fail', () => {
    const root = fixture()
    const baseline = baselineFor(takeCensus(root))
    put(
      root,
      '.claude/skills/user-run/SKILL.md',
      '---\nname: user-run\ndescription: Use when.\ndisable-model-invocation: true\n---\nstep\n'
    )
    const missing = failures(takeCensus(root), baseline).join('\n')
    expect(missing).toContain('.claude/skills/user-run/: no registry row')
    put(
      root,
      '.claude/SKILLS.md',
      [
        '| `do-it` | model and user |',
        '| `do-it` | model and user |',
        '| `user-run` | model and user |',
        '| `gone` | model and user |',
      ].join('\n')
    )
    const found = failures(takeCensus(root), baseline).join('\n')
    expect(found).toContain('`do-it` has 2 rows')
    expect(found).toContain('`user-run` states "model and user", its frontmatter says "user only"')
    expect(found).toContain('row `gone` names no .claude/skills/ directory')
  })

  test('a missing registry fails', () => {
    const root = fixture()
    rmSync(join(root, '.claude/SKILLS.md'))
    const census = takeCensus(root)
    expect(census.registry).toBeUndefined()
    expect(failures(census, baselineFor(census)).join('\n')).toContain('SKILLS.md is missing')
  })
})

describe('the real tree', () => {
  test('passes against the committed baseline', () => {
    expect(BASELINE_PATH.endsWith('scripts/baselines/instruction-budget.json')).toBe(true)
    const outcome = runInstructionBudget()
    expect(outcome.report).toBe('')
    expect(outcome.ok).toBe(true)
  })
})
