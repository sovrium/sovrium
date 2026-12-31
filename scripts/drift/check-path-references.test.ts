/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What keeps Path Reference Drift honest.
 *
 * This gate ENFORCES, against a baseline, which puts it one step from the worst
 * failure available to a link checker: an extractor that quietly stops matching
 * reports "every live path reference resolves" over a corpus it never read.
 * The floors catch an empty walk; what they cannot catch is an extractor that
 * still returns four thousand references but has lost one FORM of them — the
 * markdown links, say, or everything after a line suffix.
 *
 * So the assertions below are about the extractor's shape, and every one of
 * them is a measured false positive or false negative from the first draft
 * rather than an invented case.
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { isPublicProsePath } from '../lib/docs-corpus'
import { isDatedRecord } from '../lib/drift/dated-records'
import { REPO_ROOT, toRepoRelative } from '../lib/drift/walk'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  BASELINE_PATH,
  collectDocs,
  collectSpecs,
  fenceMask,
  findPathRefs,
  findSpecPathRefs,
  formatReport,
  isSuperseded,
  pathResolves,
  runPathReferenceDrift,
  suggestFor,
} from './check-path-references'

// Walks the REAL repository tree (not a fixture), so its cost scales with the
// tree and with machine load: green alone in 1-3 s, but past Bun's 5 s default
// in a full unit run under load. `setDefaultTimeout` is FILE-scoped (it does
// not leak into the next file of the same `bun test` process), so the rest of
// the suite keeps 5 s.
setDefaultTimeout(REAL_TREE_TEST_TIMEOUT_MS)

const paths = (text: string): readonly string[] => findPathRefs('d.md', text).map((r) => r.path)

const mask = (text: string): readonly boolean[] => fenceMask(text)

const specPaths = (text: string): readonly string[] =>
  findSpecPathRefs('a.spec.ts', text).map((r) => r.path)

/**
 * Repo-relative, through the SAME function the corpus walk uses.
 *
 * This was `p.replace(/^.*\/sovrium[^/]*\//, '')` — a strip keyed on the
 * checkout DIRECTORY NAME. It holds on a developer's machine, where the clone
 * is `…/Codes/sovrium`, and silently does nothing anywhere the directory is
 * called something else: CI checks out into `…/act/<hash>/hostexecutor`, which
 * has no `sovrium` segment at all, so every path stayed absolute.
 *
 * The cost was not one red test but three wrong ones. `the spec corpus is every
 * spec SOURCE` failed loudly on `startsWith('specs/')`; its two neighbours
 * passed VACUOUSLY, because `docs.some((p) => p.startsWith('docs/<tree>/'))`
 * is false for an absolute path whatever the corpus holds, and `isDatedRecord`
 * matches none of them either. A helper that cannot fail is worse than one that
 * does.
 *
 * `toRepoRelative` derives the prefix from `import.meta.dir` instead, so it is
 * exact by construction and cannot disagree with the walk that produced these
 * paths.
 */
const relative = (absolute: readonly string[]): readonly string[] => absolute.map(toRepoRelative)

describe('extraction', () => {
  test('reads a backticked path and a markdown link alike', () => {
    expect(paths('see `src/index.ts` and [it](scripts/quality/check-drift.ts)')).toEqual([
      'src/index.ts',
      'scripts/quality/check-drift.ts',
    ])
  })

  test('skips fenced code blocks', () => {
    // A fence shows a path in an EXAMPLE. Requiring those to resolve fails every
    // tutorial that shows a file being created.
    expect(paths('```bash\ntouch `src/new/thing.ts`\n```\n')).toEqual([])
  })

  test('re-enables extraction after the fence closes', () => {
    // Line-by-line, not a regex over the whole text: a fence contains backticks,
    // and a whole-text regex cannot tell which side of one it is on.
    expect(paths('```\n`src/inside.ts`\n```\nand `src/outside.ts`')).toEqual(['src/outside.ts'])
  })
})

describe('fence parsing — CommonMark, not a boolean toggle', () => {
  test('a longer fence may CONTAIN a shorter marker', () => {
    // A naive toggle counts the inner
    // ``` as a close and the next one as an open, inverting every line after it.
    expect(paths('````md\n```\ninner\n```\n````\n`src/index.ts`')).toEqual(['src/index.ts'])
  })

  test('a closing fence must use the same character', () => {
    expect(mask('```\n~~~\nx\n```\ny')).toEqual([true, true, true, true, false])
  })

  test('a closing fence may not carry an info string', () => {
    // ```` ```ts ```` in the middle of a block is content, not a close.
    expect(mask('```\n```ts\nx')).toEqual([true, true, true])
  })

  test("a backtick fence's info string may not contain a backtick", () => {
    // Otherwise a prose line holding two inline code spans opens a fence.
    expect(paths('``` `a` and `b` ```\n`src/index.ts`')).toEqual(['src/index.ts'])
  })

  test('a marker indented four spaces is an indented code block, not a fence', () => {
    expect(mask('    ```\n`src/index.ts`')).toEqual([false, false])
  })

  test('the whole live corpus has no unclosed fence', () => {
    // The one-number version of everything above. Under the boolean toggle six
    // live documents carried an odd marker count, each silently hiding the tail
    // of itself. If this ever returns a file again, the parser regressed or a
    // document really is malformed — and either way something is invisible.
    const unclosed = collectDocs().filter((absolute) => {
      const source = readFileSync(absolute, 'utf8')
      return (
        fenceMask(source).at(-1) === true &&
        !/^\s*(?:```|~~~)/.test(source.split('\n').at(-1) ?? '')
      )
    })
    expect(unclosed).toEqual([])
  })
})

describe('spec comment prose', () => {
  test('reads a BARE path, which is the house style in spec comments', () => {
    // Markdown needs a backtick to tell a path from a sentence. A comment does
    // not, and the corpus writes them bare far more often — a parenthesised
    // pointer mid-sentence is the shape 15 dead references were hiding in.
    expect(specPaths('// the table (src/domain/kernel/identity/mime-types.ts) has none')).toEqual([
      'src/domain/kernel/identity/mime-types.ts',
    ])
  })

  test('reads a block comment, backticked or not', () => {
    expect(specPaths('/**\n * `src/index.ts` and src/cli/index.ts\n */')).toEqual([
      'src/index.ts',
      'src/cli/index.ts',
    ])
  })

  test('does NOT read code', () => {
    // A path in a test is DATA whose meaning this gate does not know — a fixture
    // name, an assertion on a filename, a URL. Reading it would report a live
    // assertion as a dead reference.
    expect(specPaths("expect(f).toBe('src/domain/gone.ts')")).toEqual([])
    expect(specPaths("const u = 'http://x/src/domain/gone.ts'")).toEqual([])
  })

  test('honours the skipped Source: header lines', () => {
    // Those 90 references belong to `check-spec-source-header-drift.ts` and its
    // own baseline. Reading them here would freeze each one twice, so a repair
    // would have to be made in two places before either baseline drained.
    expect(findSpecPathRefs('a.spec.ts', '// src/index.ts', new Set([1]))).toEqual([])
  })
})

describe('token normalisation', () => {
  test('strips a line suffix, an anchor and trailing punctuation', () => {
    expect(paths('at `src/index.ts:44-91`.')).toEqual(['src/index.ts'])
    expect(paths('see `scripts/quality/check-drift.ts#registry`,')).toEqual([
      'scripts/quality/check-drift.ts',
    ])
    expect(paths('under `src/domain/`')).toEqual(['src/domain'])
  })

  test('expands a brace group into one reference per alternative', () => {
    expect(paths('`src/domain/{models,errors}/index.ts`')).toEqual([
      'src/domain/models/index.ts',
      'src/domain/errors/index.ts',
    ])
  })

  test('skips a generated block, and resumes after it', () => {
    // A generated block RENDERS data checked at its source. The rulebook's suffix
    // table renders DIRECTORY_POLICY, whose `(target)` rows name directories that
    // do not exist.
    const text = [
      '<!-- generated:begin suffix-table -->',
      '`src/domain/kernel/*/*.ts`',
      '<!-- generated:end suffix-table -->',
      '`src/index.ts`',
    ].join('\n')
    expect(paths(text)).toEqual(['src/index.ts'])
  })

  test('ignores prose that merely contains a slash', () => {
    // `and/or`, `read/write`, a URL path and a date all contain slashes, and
    // none of them starts with a top-level directory of this repository.
    expect(paths('the read/write split, and/or the 2026/09/13 record')).toEqual([])
  })

  test('ignores a path SHAPE written with an ellipsis', () => {
    // This gate's own paragraph in quality-gates.md writes `src/…`. Without the
    // charset guard it reported the sentence describing it.
    expect(paths('a `src/…` or `scripts/…` path named in live prose')).toEqual([])
  })

  test('ignores a bare tree name', () => {
    expect(paths('under `src/` the law applies, and `scripts/` too')).toEqual([])
  })

  test('reports the line a reference sits on', () => {
    expect(findPathRefs('d.md', 'a\nb\n`src/index.ts`')[0]?.line).toBe(3)
  })
})

describe('layer-relative source files', () => {
  test('reads `<layer>/….ts(x)` and records it under src/', () => {
    // ADR-065 named `presentation/api/automations/run-cancellation.ts`; the file
    // moved and no gate said so, because only `src/…` was ever read.
    expect(
      paths(
        'the fiber (`presentation/api/automations/run-cancellation.ts`) and ' +
          '[the view](domain/models/app/pages/page.tsx)'
      )
    ).toEqual([
      'src/presentation/api/automations/run-cancellation.ts',
      'src/domain/models/app/pages/page.tsx',
    ])
  })

  test('strips a line suffix before deciding', () => {
    expect(paths('`infrastructure/config/remote-loader.ts:37`')).toEqual([
      'src/infrastructure/config/remote-loader.ts',
    ])
  })

  test('ignores a layer-relative directory, a non-layer root and a placeholder', () => {
    expect(
      paths(
        'the `application/use-cases/` tree, `ai/agents/agent-limits.ts`, ' +
          '`domain/path/to/file.ts` and `presentation/...`'
      )
    ).toEqual([])
  })

  test('a layer-relative reference that exists resolves', () => {
    expect(pathResolves('src/application/use-cases/tables/field-rules.ts')).toBe(true)
  })
})

describe('resolution', () => {
  test('a file, a directory and a matching glob all resolve', () => {
    expect(pathResolves('src/index.ts')).toBe(true)
    expect(pathResolves('src/domain')).toBe(true)
    expect(pathResolves('scripts/drift/check-*.ts')).toBe(true)
  })

  test('a missing file and a glob matching nothing do not', () => {
    expect(pathResolves('src/definitely/not/here.ts')).toBe(false)
    expect(pathResolves('src/nothing-matches-*.zzz')).toBe(false)
  })
})

describe('corpus', () => {
  test('excludes the trees whose paths are deliberately historical', () => {
    const docs = relative(collectDocs())
    expect(docs.some((p) => p.includes('/reviews/'))).toBe(false)
    expect(docs.some((p) => /CHANGELOG/i.test(p))).toBe(false)
  })

  test('excludes every dated record, by the SHARED predicate', () => {
    // The same function a path-rewriting codemod uses to decide what it may
    // change. While the two were separate, everything in the difference was
    // changed without being checked, and a baselined reference in a file the sweep
    // refuses to touch could never drain by any honest repair. A gate that can
    // only be satisfied by falsifying a record must not read it.
    expect(relative(collectDocs()).filter(isDatedRecord)).toEqual([])
    expect(relative(collectSpecs()).filter(isDatedRecord)).toEqual([])
  })

  test('skips a vendored third-party skill and still reads every other skill', () => {
    // Impeccable's prose names `src/styles/` for a generic project, not this one.
    const docs = relative(collectDocs())
    expect(docs.filter((p) => p.startsWith('.claude/skills/impeccable/'))).toEqual([])
    expect(docs.some((p) => p.startsWith('.claude/skills/shadcn-design/'))).toBe(true)
  })

  test('never reads a nested `.claude/worktrees/` checkout as live prose', () => {
    // A nested worktree carries its own copy of the documents, at its own commit.
    // The probe is written into the REAL tree because the roots list is what is
    // under test; it is gitignored there, uniquely named, and removed in
    // `finally`.
    const probeRoot = join(REPO_ROOT, '.claude', 'worktrees', `path-ref-probe-${process.pid}`)
    try {
      mkdirSync(join(probeRoot, 'docs'), { recursive: true })
      writeFileSync(
        join(probeRoot, 'docs', 'probe.md'),
        '# probe\n\nSee `src/does/not/exist.ts`.\n'
      )

      expect(relative(collectDocs()).filter((p) => p.startsWith('.claude/worktrees/'))).toEqual([])
    } finally {
      rmSync(probeRoot, { recursive: true, force: true })
    }
  })

  test('the spec corpus is every spec SOURCE, not only *.spec.ts', () => {
    // Fixtures and helpers under `specs/` carry the same prose about the same
    // tree, and a path in one rots exactly as fast.
    const specs = relative(collectSpecs())
    expect(specs.length).toBeGreaterThan(900)
    expect(specs.every((p) => p.startsWith('specs/') && p.endsWith('.ts'))).toBe(true)
    expect(specs.some((p) => !p.endsWith('.spec.ts'))).toBe(true)
  })

  test('a document that declares itself superseded is skipped', () => {
    // A superseded ADR describes a tree that deliberately no longer exists.
    // Repairing its paths would falsify the record.
    expect(isSuperseded('# ADR-002\n\n**Status**: Superseded by ADR-034\n')).toBe(true)
    expect(isSuperseded('# ADR-034\n\n**Status**: Accepted\n')).toBe(false)
  })

  test('supersession is read from the HEADER, not from the body', () => {
    // A live document that merely discusses supersession is not superseded —
    // and several architecture documents do exactly that.
    const body = `# Live\n\n${'filler\n'.repeat(40)}\nStatus: Superseded is what the banner says.\n`
    expect(isSuperseded(body)).toBe(false)
  })

  test('includes the live architecture corpus and the root reference', () => {
    const docs = collectDocs().join('\n')
    expect(docs).toContain('docs/architecture/')
    expect(docs).toContain('CLAUDE.md')
  })

  test('the IN-SOURCE public prose is in the corpus, and only its three shapes are', () => {
    // ADR-035. A co-located fragment and a cross-cutting article are prose about
    // `src/` paths, written in the same commits as the code, and they ship INSIDE
    // the binary — where a reader has no repository to check a dead path against.
    // Asserted through the real walk, so it holds from the first fragment on.
    //
    // No count is named here: a number in this assertion would rot.
    //
    // The third shape (ADR-035 A2) is an Agent Skill's SKILL.md and its one-level
    // references (never its evals/), which make the same claims about `src/` paths
    // to an agent that acts on them.
    const fromSrc = relative(collectDocs()).filter((path) => path.startsWith('src/'))
    expect(fromSrc.filter((path) => !isPublicProsePath(path))).toEqual([])
    expect(fromSrc.some((path) => path.startsWith('src/skills/'))).toBe(true)
    expect(fromSrc.some((path) => path.includes('/evals/'))).toBe(false)
    expect(fromSrc.every((path) => path.endsWith('.md'))).toBe(true)
  })
})

describe('reporting', () => {
  test('the failure report carries the verbatim fix commands', () => {
    const report = formatReport([{ file: 'docs/x.md', line: 3, path: 'src/gone.ts' }], [])
    expect(report).toContain('--suggest')
    expect(report).toContain('--update-baseline')
    expect(report.startsWith('✗')).toBe(false)
  })

  test('a stale baseline entry is reported as work to PRUNE, not as drift', () => {
    const report = formatReport([], ['docs/x.md -> src/repaired.ts'])
    expect(report).toContain('now RESOLVE')
  })

  test('a suggestion names where a basename went', () => {
    const known = new Map([['thing.ts', ['src/domain/kernel/format/thing.ts']]])
    expect(suggestFor('src/old/thing.ts', known)).toContain('src/domain/kernel/format/thing.ts')
    expect(suggestFor('src/old/vanished.ts', new Map())).toContain('deleted, not moved')
  })
})

describe('the gate itself', () => {
  test('the baseline lives in scripts/baselines/', () => {
    // The target home for every committed baseline. This one is no
    // exception.
    expect(BASELINE_PATH).toContain('/scripts/baselines/')
  })

  test('runs over the real corpus and is green against its baseline', () => {
    const outcome = runPathReferenceDrift({})
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toBe('')
  })
})
