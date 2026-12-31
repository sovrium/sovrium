/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REPO_ROOT, walkSync } from './drift/walk'
import {
  breadthSample,
  classifyChangeSet,
  classifyFile,
  declaredPathOf,
  CORE_PATHS,
  NARROWER_THAN_CORE,
  domainCommandDirsOf,
  droppedSpecsHint,
  domainsOf,
  isRuntimeSource,
  isToolingPath,
  listSpecCorpus,
  planLocalE2E,
} from './e2e-selection'
import { posixRelative } from './posix-path'
import { REAL_TREE_TEST_TIMEOUT_MS } from './real-tree-test-budget'

/** Against the REAL corpus: the defect was always in how the table met the tree. */
const corpus = listSpecCorpus()

describe('classifyFile', () => {
  test('a core file is core even when a narrow rule also maps it', () => {
    // `infrastructure/database` maps to migrations + tables; its honest scope is the suite.
    expect(classifyFile('src/infrastructure/database/drizzle/db.ts', corpus).cls).toBe('core')
  })

  test('a port narrower than core is MAPPED to its consumers, its siblings stay core', () => {
    expect(NARROWER_THAN_CORE.length).toBeGreaterThan(0)
    for (const { prefix } of NARROWER_THAN_CORE) {
      // Under a core prefix, or the entry would carve out nothing.
      expect({ prefix, core: declaredPathOf(prefix, CORE_PATHS) !== undefined }).toEqual({
        prefix,
        core: true,
      })
      expect({ prefix, cls: classifyFile(prefix, corpus).cls }).toEqual({ prefix, cls: 'mapped' })
    }
    expect(
      classifyChangeSet(['src/application/ports/services/image-variant-cache.ts'], corpus)
        .fullSuiteFiles
    ).toEqual([])
    // A port on the boot path stays core: narrowing is per file, never per directory.
    expect(classifyFile('src/application/ports/services/local-ai-probe.ts', corpus).cls).toBe(
      'core'
    )
  })

  test('the E2E machinery is harness, wherever it lives', () => {
    for (const file of [
      'bun.lock',
      'playwright.config.ts',
      'specs/fixtures/server.ts',
      '.github/workflows/ci.yml',
      'scripts/build/build.ts',
      'drizzle/x/migration.sql',
    ]) {
      expect({ file, cls: classifyFile(file, corpus).cls }).toEqual({ file, cls: 'harness' })
    }
  })

  test('an edited spec is a spec, repository docs are tooling, the manual is ignored', () => {
    expect(classifyFile('specs/tables/table-api.spec.ts', corpus).cls).toBe('spec')
    expect(classifyFile('docs/architecture/x.md', corpus).cls).toBe('tooling')
    expect(classifyFile('src/docs/guides/x.md', corpus).cls).toBe('ignored')
    expect(classifyFile('src/infrastructure/server/server.test.ts', corpus).cls).toBe('ignored')
  })

  test('a shipped file under an unknown directory is unmapped, never ignored', () => {
    expect(classifyFile('src/infrastructure/zz-new/x.ts', corpus).cls).toBe('unmapped')
    expect(classifyFile('src/infrastructure/zz-new/x.json.gz', corpus).cls).toBe('unmapped')
  })

  test('a template with no spec directory is mapped to the catalogue spec alone', () => {
    expect(classifyFile('src/templates/zz-no-specs/app.yaml', corpus)).toMatchObject({
      cls: 'mapped',
      reason: '1 spec(s)',
    })
  })

  test('a loose file of the template tree no rule names is ignored, not unmapped', () => {
    expect(classifyFile('src/templates/zz-loose.json', corpus).cls).toBe('ignored')
  })
})

describe('the tooling class', () => {
  test('repository tooling and prose are tooling', () => {
    for (const file of [
      'docs/infrastructure/cicd/workflows.md',
      '.claude/rules/e2e-scope.md',
      '.claude/agents/release-manager.md',
      'eslint/layout.ts',
      'scripts/quality/check-drift.ts',
      'scripts/drift/check-layout.ts',
      'scripts/dev/ci-tool-cache.ts',
      'CLAUDE.md',
      'SPEC-PROGRESS.md',
      'README.md',
    ]) {
      expect({ file, cls: classifyFile(file, corpus).cls }).toEqual({ file, cls: 'tooling' })
    }
  })

  test('the build, its shared libraries and the E2E job scripts are never tooling', () => {
    for (const file of [
      'scripts/lib/e2e-selection.ts',
      'scripts/lib/drift/walk.ts',
      'scripts/build/build.ts',
      'scripts/dev/e2e-run.ts',
      'scripts/test/e2e-live-failure-reporter.ts',
      'scripts/quality/check-e2e-ran.ts',
      'scripts/release/e2e-gate.ts',
      'scripts/harness/report-e2e-failures.ts',
    ]) {
      expect({ file, cls: classifyFile(file, corpus).cls }).not.toEqual({ file, cls: 'tooling' })
    }
  })

  test('root config files and nested markdown outside docs/ are not tooling', () => {
    for (const file of ['knip.config.ts', 'package.json', 'src/templates/README.md']) {
      expect({ file, tooling: isToolingPath(file) }).toEqual({ file, tooling: false })
    }
  })

  test(
    'it swallows no path under src/ (the templates included), specs/ or drizzle/ — checked on the real tree',
    () => {
      const roots = ['src', 'specs', 'drizzle']
      const files = roots.flatMap((root) =>
        walkSync({ root: `${REPO_ROOT}/${root}` }).map((p) => posixRelative(REPO_ROOT, p))
      )
      expect(files.length).toBeGreaterThan(1000)
      const swallowed = files.filter((file) => classifyFile(file, corpus).cls === 'tooling')
      expect(swallowed).toEqual([])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('a tooling-only change set still needs no E2E locally', () => {
    const c = classifyChangeSet(['scripts/quality/check-drift.ts', 'eslint/layout.ts'], corpus)
    expect(c.noE2E).toBe(true)
    expect(c.fullSuiteFiles).toEqual([])
  })
})

describe('declared paths', () => {
  test('a `/*` prefix holds direct files only', () => {
    expect(declaredPathOf('src/domain/models/app/app.ts', CORE_PATHS)?.prefix).toBe(
      'src/domain/models/app/*'
    )
    expect(declaredPathOf('src/domain/models/app/tables/x.ts', CORE_PATHS)).toBeUndefined()
  })

  test('generated payloads and unit-test fixtures are not runtime source', () => {
    expect(isRuntimeSource('src/infrastructure/assets/embedded-docs.generated.ts')).toBe(false)
    expect(isRuntimeSource('src/infrastructure/assets/embedded-changelog.generated.json')).toBe(
      false
    )
    expect(
      isRuntimeSource('src/infrastructure/database/drizzle/__fixtures__/v0/meta/_journal.json')
    ).toBe(false)
    expect(isRuntimeSource('src/infrastructure/css/generated-css-assets.generated.ts')).toBe(false)
    expect(isRuntimeSource('src/presentation/render/scripts/client/scroll-animation.js')).toBe(true)
  })
})

describe("a skill's evaluations", () => {
  test('are not runtime source: they never ship, so an eval change needs no E2E', () => {
    expect(isRuntimeSource('src/skills/sovrium-pages/evals/fixtures/bookshop/app.yaml')).toBe(false)
    expect(isRuntimeSource('src/skills/sovrium-app/evals/mocks/sovrium/_tools.json')).toBe(false)
    expect(isRuntimeSource('src/skills/sovrium-app/evals/some-case/scaffold.sh')).toBe(false)
    const c = classifyChangeSet(['src/skills/sovrium-app/evals/some-case/case.yaml'], corpus)
    expect(c.noE2E).toBe(true)
    expect(c.fullSuiteFiles).toEqual([])
  })
})

describe('the console design reference', () => {
  test('is not runtime source, so a re-export or a sync needs no E2E', () => {
    expect(isRuntimeSource('src/admin/design/canvas/canvas.json')).toBe(false)
    expect(isRuntimeSource('src/admin/design/prototype/app.js')).toBe(false)
    const c = classifyChangeSet(
      [
        'src/admin/design/canvas/dashboard-overview/DashboardOverview.dc.html',
        'src/admin/design/design-system/tokens.json',
      ],
      corpus
    )
    expect(c.noE2E).toBe(true)
    expect(c.fullSuiteFiles).toEqual([])
  })
})

describe('classifyChangeSet', () => {
  test('a docs-only change needs no E2E', () => {
    const c = classifyChangeSet(['docs/x.md', 'CLAUDE.md', '.claude/rules/x.md'], corpus)
    expect(c.noE2E).toBe(true)
    expect(c.fullSuiteFiles).toEqual([])
  })

  test('a narrow change selects its tier and does not force the suite', () => {
    const c = classifyChangeSet(['src/application/use-cases/forms/coerce-empty-select.ts'], corpus)
    expect(c.fullSuiteFiles).toEqual([])
    expect(domainsOf(c.mappedSpecs)).toEqual(['forms'])
  })

  test('one core file forces the suite, and its mapped specs still come first', () => {
    const c = classifyChangeSet(
      [
        'src/application/use-cases/forms/coerce-empty-select.ts',
        'src/infrastructure/server/server.ts',
      ],
      corpus
    )
    expect(c.fullSuiteFiles.map((f) => f.file)).toEqual(['src/infrastructure/server/server.ts'])
    expect(c.mappedSpecs.length).toBeGreaterThan(0)
    expect(c.noE2E).toBe(false)
  })
})

describe('planLocalE2E', () => {
  test('an ordinary change runs exactly the mapping, silently', () => {
    const plan = planLocalE2E(
      ['src/application/use-cases/forms/x.ts'],
      ['specs/forms/a.spec.ts'],
      corpus
    )
    expect(plan).toEqual({ specs: ['specs/forms/a.spec.ts'], warning: undefined, scopeNote: '' })
  })

  test('a core change keeps the mapping first, adds the sample, and warns with domain commands', () => {
    const mapped = ['specs/tables/views/x.spec.ts']
    const plan = planLocalE2E(['src/infrastructure/server/server.ts'], mapped, corpus)
    expect(plan.specs[0]).toBe('specs/tables/views/x.spec.ts')
    expect(plan.specs.length).toBeGreaterThan(15)
    expect(plan.warning).toContain('src/infrastructure/server/server.ts [core:')
    expect(plan.warning).toContain('bun test:e2e:domain tables/views')
    expect(plan.scopeNote).toContain('full-suite change')
  })

  test('the domain commands stay under the wrapper cap by going two levels down', () => {
    expect(
      domainCommandDirsOf(['specs/pages/layout/a.spec.ts', 'specs/account/b.spec.ts'])
    ).toEqual(['account', 'pages/layout'])
  })
})

describe('breadthSample', () => {
  test('one spec per top-level domain, deterministic', () => {
    const sample = breadthSample(corpus)
    expect(new Set(sample.map((s) => s.split('/')[1])).size).toBe(sample.length)
    expect(breadthSample([...corpus].reverse())).toEqual(sample)
    expect(sample.length).toBeGreaterThan(15)
  })
})

describe('droppedSpecsHint', () => {
  test('names one domain sweep per directory, never an uncapped multi-file run', () => {
    const hint = droppedSpecsHint([
      'specs/pages/layout/a.spec.ts',
      'specs/pages/layout/b.spec.ts',
      'specs/theming/c.spec.ts',
    ])
    expect(hint).toBe(
      'To cover the dropped ones, run their domains: ' +
        'bun test:e2e:domain pages/layout --wait ; bun test:e2e:domain theming --wait'
    )
    expect(hint).not.toContain('bun test:e2e --')
  })
})
