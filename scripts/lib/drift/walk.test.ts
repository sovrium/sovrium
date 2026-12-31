/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test, expect, describe, afterAll } from 'bun:test'
import {
  DEFAULT_EXCLUDED_DIRS,
  REPO_ROOT,
  WalkError,
  excludeConsoleDesignReference,
  excludePinnedExportSamples,
  excludeRuntimeArtefacts,
  isAuthored,
  isConsoleDesignReference,
  isPinnedExportSample,
  listDirSync,
  listSubdirsSync,
  toRepoRelative,
  vanishedDirectoryCount,
  walk,
  walkSync,
} from './walk'

const ROOT = mkdtempSync(join(tmpdir(), 'sovrium-walk-'))

const put = (relativePath: string, content = 'x'): string => {
  const absolute = join(ROOT, relativePath)
  mkdirSync(join(absolute, '..'), { recursive: true })
  writeFileSync(absolute, content, 'utf8')
  return absolute
}

put('a.ts')
put('b.tsx')
put('c.md')
put('nested/deep/d.ts')
put('nested/e.test.ts')
put('node_modules/pkg/index.ts')
put('vendor/effect/src/x.ts')
put('dist/bundle.ts')
put('.hidden/secret.ts')

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true })
})

const names = (paths: readonly string[]): readonly string[] => paths.map((p) => basename(p))

const alwaysEnoent = (): never => {
  throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
}

const eaccesBelowRoot = (dir: string) => {
  if (dir === ROOT) return readdirSync(dir, { withFileTypes: true, encoding: 'utf8' })
  throw Object.assign(new Error('EACCES'), { code: 'EACCES' })
}

describe('walkSync', () => {
  test('recurses, and returns absolute paths sorted', () => {
    const found = walkSync({ root: ROOT, extensions: ['.ts', '.tsx'] })

    expect(names(found)).toEqual(['a.ts', 'b.tsx', 'd.ts', 'e.test.ts'])
    expect([...found]).toEqual([...found].sort())
    for (const path of found) expect(path.startsWith(ROOT)).toBe(true)
  })

  test('filters by extension', () => {
    expect(names(walkSync({ root: ROOT, extensions: ['.md'] }))).toEqual(['c.md'])
  })

  test('skips node_modules, vendor, dist and dotted directories', () => {
    const found = names(walkSync({ root: ROOT, extensions: ['.ts', '.tsx'] }))

    expect(found).not.toContain('index.ts') // node_modules
    expect(found).not.toContain('x.ts') // vendor
    expect(found).not.toContain('bundle.ts') // dist
    expect(found).not.toContain('secret.ts') // .hidden
    // …and the exclusion list is the one the module publishes, not a copy.
    expect(DEFAULT_EXCLUDED_DIRS.has('node_modules')).toBe(true)
    expect(DEFAULT_EXCLUDED_DIRS.has('vendor')).toBe(true)
  })

  test('does NOT skip a directory named `build`', () => {
    // `scripts/build/` is 42 tracked SOURCE files, and a name-based exclusion
    // cannot tell it from build output. While `build` was excluded, every walk
    // over `scripts/` silently omitted the whole build pipeline — a blind spot
    // that reported nothing, because an under-collecting walk looks exactly
    // like a clean one.
    expect(DEFAULT_EXCLUDED_DIRS.has('build')).toBe(false)
  })

  test('never descends into a nested `.claude/worktrees/` checkout', () => {
    // Each agent worktree is a whole second repository at an older commit. A walk
    // over `.claude` that read its `docs/` as live prose would turn
    // `Path Reference Drift` red with dead paths nobody in the primary checkout
    // could fix.
    put('.claude/rules/live.md')
    put('.claude/worktrees/agent-x/docs/stale.md', 'See `src/does/not/exist.ts`.')
    put('.claude/worktrees/agent-x/.claude/rules/stale-rule.md')

    const found = names(walkSync({ root: join(ROOT, '.claude'), extensions: ['.md'] }))

    expect(found).toEqual(['live.md'])
  })

  test('a directory named `worktrees` OUTSIDE `.claude` is still walked', () => {
    // The pair is the rule, not the name: `build` showed what a bare name costs.
    put('docs/worktrees/guide.md')

    expect(names(walkSync({ root: join(ROOT, 'docs'), extensions: ['.md'] }))).toEqual(['guide.md'])
  })

  test('a walk ROOTED inside a nested worktree still reads that worktree', () => {
    // Every agent runs its gates from inside `.claude/worktrees/<id>/`; the
    // prune tests what the walk descends into, never the root it was handed.
    put('.claude/worktrees/agent-y/docs/own.md')

    const root = join(ROOT, '.claude', 'worktrees', 'agent-y')

    expect(names(walkSync({ root, extensions: ['.md'] }))).toEqual(['own.md'])
  })

  test('excludeTests drops .test./.spec. siblings', () => {
    const found = names(walkSync({ root: ROOT, extensions: ['.ts'], excludeTests: true }))

    expect(found).toEqual(['a.ts', 'd.ts'])
  })

  test('an extra excludeDirs entry is honoured', () => {
    const found = names(walkSync({ root: ROOT, extensions: ['.ts'], excludeDirs: ['nested'] }))

    expect(found).toEqual(['a.ts'])
  })

  test('a custom filter runs against the absolute path', () => {
    const found = names(
      walkSync({ root: ROOT, extensions: ['.ts'], filter: (p) => p.includes('/deep/') })
    )

    expect(found).toEqual(['d.ts'])
  })

  test('an UNREADABLE root THROWS — it never reports an empty corpus', () => {
    // The whole reason this module exists. A hand-rolled walker
    // that wraps `readdirSync` in `catch { return [] }` turns a
    // mistyped or moved root into a clean bill of health.
    expect(() => walkSync({ root: join(ROOT, 'no-such-directory') })).toThrow(WalkError)
  })

  test('a genuinely EMPTY directory returns [] without throwing', () => {
    // The discrimination that matters: unreadable and empty must not be the
    // same answer.
    const empty = join(ROOT, 'empty-on-purpose')
    mkdirSync(empty, { recursive: true })

    expect(walkSync({ root: empty })).toEqual([])
  })

  test('a subdirectory removed between being listed and being read is skipped and counted', () => {
    // A parallel test that creates and removes a scratch directory inside a walked
    // tree must not turn this into a WalkError: listed by its parent, gone by the
    // time the walk descended. The reader is injected because no real filesystem
    // vanishes a directory on cue.
    const vanishing = join(ROOT, 'nested', 'deep')
    const vanished: string[] = []
    const before = vanishedDirectoryCount()

    const files = walkSync({
      root: ROOT,
      onVanished: (path) => vanished.push(path),
      readDir: (dir) => {
        if (dir === vanishing) {
          throw Object.assign(new Error(`ENOENT: no such file or directory, scandir '${dir}'`), {
            code: 'ENOENT',
          })
        }
        return readdirSync(dir, { withFileTypes: true, encoding: 'utf8' })
      },
    })

    expect(vanished).toEqual([vanishing])
    expect(vanishedDirectoryCount()).toBe(before + 1)
    expect(names(files)).not.toContain('d.ts')
    expect(names(files)).toContain('e.test.ts')
  })

  test('a vanished ROOT still throws, and so does any other read failure', () => {
    // The tolerance is for a subdirectory that disappeared mid-walk, never for
    // the corpus itself, and never for EACCES or EIO.
    expect(() => walkSync({ root: ROOT, readDir: alwaysEnoent })).toThrow(WalkError)
    expect(() => walkSync({ root: ROOT, readDir: eaccesBelowRoot })).toThrow(WalkError)
  })
})

describe('walk (async)', () => {
  test('returns exactly what walkSync returns', async () => {
    const options = { root: ROOT, extensions: ['.ts'] } as const

    expect(await walk(options)).toEqual(walkSync(options))
  })
})

describe('toRepoRelative', () => {
  test('renders a repository path with POSIX separators', () => {
    const absolute = join(import.meta.dir, '..', '..', '..', 'scripts', 'lib', 'drift', 'walk.ts')

    expect(toRepoRelative(absolute)).toBe('scripts/lib/drift/walk.ts')
  })
})

describe('listDirSync / listSubdirsSync — one level, and still fail-closed', () => {
  /**
   * These exist because "use the recursive walker" was the wrong advice for a
   * single-level listing, and the result was a capability the layout gate
   * reported outside its home with nowhere correct to move it to.
   */
  test('lists only the files directly inside, never a nested one', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-list-'))
    mkdirSync(join(root, 'nested'))
    writeFileSync(join(root, 'a.ts'), '')
    writeFileSync(join(root, 'b.txt'), '')
    writeFileSync(join(root, 'nested', 'deep.ts'), '')

    expect(listDirSync({ root }).map((p) => basename(p))).toEqual(['a.ts', 'b.txt'])
    expect(listDirSync({ root, extensions: ['.ts'] }).map((p) => basename(p))).toEqual(['a.ts'])

    rmSync(root, { recursive: true, force: true })
  })

  test('lists subdirectories, and only subdirectories', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-list-'))
    mkdirSync(join(root, 'beta'))
    mkdirSync(join(root, 'alpha'))
    writeFileSync(join(root, 'file.ts'), '')

    expect(listSubdirsSync(root).map((p) => basename(p))).toEqual(['alpha', 'beta'])

    rmSync(root, { recursive: true, force: true })
  })

  test('an unreadable directory THROWS rather than reading as empty', () => {
    // The whole point. A `catch { return [] }` here turns "I could not look"
    // into "there was nothing there", and every assertion downstream passes.
    expect(() => listDirSync({ root: join(tmpdir(), 'definitely-not-here-xyz') })).toThrow(
      WalkError
    )
    expect(() => listSubdirsSync(join(tmpdir(), 'definitely-not-here-xyz'))).toThrow(WalkError)
  })
})

describe('isPinnedExportSample — only the export-sample/ folder of an adapter contract', () => {
  const ADAPTERS = 'scripts/baselines/design-system-adapters'

  test('a file anywhere under <tool>/<version>/export-sample/ is pinned', () => {
    expect(
      isPinnedExportSample(`${ADAPTERS}/webflow/2.2.2/export-sample/site-export/js/webflow.js`)
    ).toBe(true)
    expect(
      isPinnedExportSample(`${ADAPTERS}/notion/2026-10-19/export-sample/markdown/Home.md`)
    ).toBe(true)
  })

  test('the contract around the folder stays governed', () => {
    expect(isPinnedExportSample(`${ADAPTERS}/webflow/2.2.2/manifest.json`)).toBe(false)
    expect(isPinnedExportSample(`${ADAPTERS}/dtcg/2025.10/export-sample.resolver.json`)).toBe(false)
    expect(
      isPinnedExportSample(`${ADAPTERS}/style-dictionary/5.7.0/export-sample-legacy/tokens.json`)
    ).toBe(false)
    expect(isPinnedExportSample(`${ADAPTERS}/webflow/export-sample/x.js`)).toBe(false)
    expect(isPinnedExportSample('scripts/drift/export-sample/x.ts')).toBe(false)
  })

  test('the walk filter reads absolute paths against the repository root', () => {
    expect(
      excludePinnedExportSamples(join(REPO_ROOT, ADAPTERS, 'webflow/2.2.2/export-sample/a.js'))
    ).toBe(false)
    expect(excludePinnedExportSamples(join(REPO_ROOT, 'scripts/drift/check-layout.ts'))).toBe(true)
  })
})

describe('isConsoleDesignReference — the three data folders of src/admin/design/, nothing else', () => {
  test('the generated folders and the prototype are reference data', () => {
    expect(isConsoleDesignReference('src/admin/design/canvas/canvas.json')).toBe(true)
    expect(
      isConsoleDesignReference('src/admin/design/design-system/components/Accordion/README.md')
    ).toBe(true)
    expect(isConsoleDesignReference('src/admin/design/prototype/app.js')).toBe(true)
  })

  test('the README beside them, the rest of the console and look-alikes stay governed', () => {
    expect(isConsoleDesignReference('src/admin/design/README.md')).toBe(false)
    expect(isConsoleDesignReference('src/admin/config/design.ts')).toBe(false)
    expect(isConsoleDesignReference('src/admin/design/canvas-notes.md')).toBe(false)
    expect(isConsoleDesignReference('src/presentation/design/canvas/x.ts')).toBe(false)
    expect(isConsoleDesignReference('scripts/src/admin/design/canvas/x.json')).toBe(false)
  })

  test('the walk filters read absolute paths, and isAuthored composes the predicate', () => {
    const canvas = join(REPO_ROOT, 'src/admin/design/canvas/pages.css')
    expect(excludeConsoleDesignReference(canvas)).toBe(false)
    expect(isAuthored(canvas)).toBe(false)
    expect(isAuthored(join(REPO_ROOT, 'src/admin/design/README.md'))).toBe(true)
  })
})

const atRepo = (rel: string): string => join(REPO_ROOT, ...rel.split('/'))

describe('excludeRuntimeArtefacts — a booted app writes inside a governed tree', () => {
  test.each([
    'src/admin/.sovrium/app.db',
    'src/admin/public/sovrium-search/index.json',
    'src/templates/airtable/.sovrium/app.db',
    'src/templates/airtable/.sovrium-imports/notion/snapshot.json',
    'src/templates/notion/public/sovrium-search/index.json',
  ])('%s is a runtime artefact', (rel) => {
    expect(excludeRuntimeArtefacts(atRepo(rel))).toBe(false)
  })

  test.each([
    // A template's `public/` is AUTHORED: only the search index under it is not.
    'src/templates/airtable/public/robots.txt',
    'src/templates/airtable/app.yaml',
    'src/templates/airtable/config/pages/home.yaml',
    // The pattern is anchored on the template tree, not on the name.
    'src/infrastructure/templates/.sovrium/x.ts',
  ])('%s is authored', (rel) => {
    expect(excludeRuntimeArtefacts(atRepo(rel))).toBe(true)
  })
})
