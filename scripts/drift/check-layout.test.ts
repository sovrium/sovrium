/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What keeps Layout Drift honest while it is REPORT-ONLY.
 *
 * A report-only gate is the easiest kind to break without noticing: its verdict
 * is `ok` either way, so a classifier that stopped classifying looks exactly
 * like a tree that stopped drifting. The fifteen in-file canaries are the first
 * line against that and they run on every invocation; this file is the second,
 * and it asserts the two things the canaries structurally cannot.
 *
 *   1. **The canary set itself.** `runCanaries` refuses an EMPTY set, but not a
 *      set that has drifted to one direction — and a set with no `'silent'`
 *      probe cannot detect a classifier that flags everything. So the shape of
 *      the set is asserted here.
 *   2. **The corpus-level detectors.** `detectSingletons` and
 *      `detectScriptsKit` are properties of a whole tree, not of an entry, so
 *      the per-entry canary runner cannot reach them at all.
 */

import { describe, expect, test } from 'bun:test'
import {
  ALL_RULES,
  CEILINGS,
  DIRECTORY_POLICY,
  ENFORCED_RULES,
  GENERATED_GLOBS,
  PLANNED_FILES,
  globToRegExp,
  isPinnedPath,
} from '../../eslint/layout'
import { apiSlugOf, type ApiSlugImport } from '../lib/drift/api-slug-imports'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  auditLayout,
  isEnforced,
  ceilingForPath,
  collectEntries,
  collectFindings,
  countCodeLines,
  detectApiCrossSlugEdges,
  detectScriptsKit,
  detectSingletons,
  explainPath,
  formatLayoutReport,
  isGeneratedPath,
  rootOf,
  runLayoutDrift,
  type LayoutEntry,
} from './check-layout'

const entry = (path: string, over: Partial<LayoutEntry> = {}): LayoutEntry => ({
  path,
  kind: 'source',
  lines: 10,
  physicalLines: 10,
  isTest: false,
  isGenerated: false,
  reexportedFromIndex: false,
  declaresInBarrel: false,
  reexports: [],
  hasImportMetaMain: false,
  capabilities: [],
  ...over,
})

const rulesOf = (entries: readonly LayoutEntry[]): readonly string[] =>
  [...new Set(auditLayout(entries).map((f) => f.rule))].sort()

describe('root classification', () => {
  test('only src/ and scripts/ are governed', () => {
    expect(rootOf('src/index.ts')).toBe('src')
    expect(rootOf('scripts/check-x.ts')).toBe('scripts')
    expect(rootOf('apps/crm/app.ts')).toBeUndefined()
    expect(rootOf('specs/tables/x.spec.ts')).toBeUndefined()
  })

  test('an ungoverned path produces no findings at all', () => {
    // A path outside every declared layer is outside this law.
    expect(auditLayout([entry('apps/crm/config/pages/home.ts')])).toEqual([])
  })
})

describe('ceilings', () => {
  test('most specific wins, in order', () => {
    expect(
      ceilingForPath('src/domain/models/app/tables/index.ts', { isGenerated: false, isTest: false })
    ).toBe(60)
    expect(
      ceilingForPath('src/presentation/islands/x/y-island.tsx', {
        isGenerated: false,
        isTest: false,
      })
    ).toBe(250)
    expect(
      ceilingForPath('src/domain/models/app/tables/tables.ts', {
        isGenerated: false,
        isTest: false,
      })
    ).toBe(800)
    expect(ceilingForPath('scripts/check-x.ts', { isGenerated: false, isTest: false })).toBe(820)
    expect(
      ceilingForPath('src/application/use-cases/tables/x.ts', { isGenerated: false, isTest: false })
    ).toBe(400)
  })

  test('a co-located fragment is capped at 200, not at the src/ default of 400', () => {
    // ADR-035. The `.docs.md` branch sits ABOVE the bare `startsWith('src/')`
    // fallback; without it a fragment silently inherits the 400-line code
    // default, which is twice what "a fragment documents one thing" means.
    expect(
      ceilingForPath('src/domain/models/app/llms/llms.docs.md', {
        isGenerated: false,
        isTest: false,
      })
    ).toBe(200)
    // And the schema-mirror row does not win over it, though it matches first
    // in reading order: 800 is for the schema files in that directory.
    expect(
      ceilingForPath('src/domain/models/app/tables/fields/text/text.docs.md', {
        isGenerated: false,
        isTest: false,
      })
    ).toBe(200)
  })

  test('generated, test and pinned files have no ceiling', () => {
    expect(
      ceilingForPath('src/a/b.generated.ts', { isGenerated: true, isTest: false })
    ).toBeUndefined()
    expect(ceilingForPath('src/a/b.test.ts', { isGenerated: false, isTest: true })).toBeUndefined()
    // src/index.ts is a composition root that happens to be SPELLED index.ts.
    expect(ceilingForPath('src/index.ts', { isGenerated: false, isTest: false })).toBeUndefined()
  })
})

describe('code-line counting', () => {
  test('blank lines and comments are free, as `max-lines` counts them', () => {
    expect(countCodeLines('const a = 1\n\n// note\nconst b = 2\n')).toBe(2)
    expect(countCodeLines('/**\n * doc\n */\nconst a = 1\n')).toBe(1)
    expect(countCodeLines('/* one liner */\nconst a = 1\n')).toBe(1)
  })
})

describe('generated files are classified from the DATA module', () => {
  test('matches GENERATED_GLOBS, at any depth and at the root', () => {
    // `check-layout.ts` hardcoded `/\.generated\.tsx?$/` while GENERATED_GLOBS
    // sat exported and consumed by nothing — the single-source rule broken on
    // its first day, found by knip reporting the constant as unused.
    expect(isGeneratedPath('src/infrastructure/assets/embedded.generated.ts')).toBe(true)
    expect(isGeneratedPath('src/a/b.generated.tsx')).toBe(true)
    expect(isGeneratedPath('top.generated.ts')).toBe(true)
  })

  test('a directory called generated/ is NOT a generated file', () => {
    expect(isGeneratedPath('src/generated/x.ts')).toBe(false)
    expect(isGeneratedPath('src/a/b.ts')).toBe(false)
  })

  test('every glob in the list is honoured, not just the first', () => {
    // The `.some()` over GENERATED_MATCHERS is what makes the list extensible.
    // A reader that only ever consulted `[0]` would pass every test written
    // against today's one-entry list and silently ignore the second.
    expect(GENERATED_GLOBS.every((glob) => glob.includes('generated'))).toBe(true)
    expect(GENERATED_GLOBS.length).toBeGreaterThan(0)
  })

  test('the exemption rides on the PATH, so the canary exercises the glob', () => {
    // The negative control for the canary at check-layout.ts. A 90,000-line
    // entry is silent only because the path classifies as generated; the same
    // entry with the marker removed from its name is loud. If those two ever
    // agree, the canary has stopped proving anything.
    const generated = entry('src/infrastructure/assets/embedded.generated.ts', {
      lines: 90_000,
      physicalLines: 90_000,
      isGenerated: isGeneratedPath('src/infrastructure/assets/embedded.generated.ts'),
    })
    const ordinary = entry('src/infrastructure/assets/embedded.ts', {
      lines: 90_000,
      physicalLines: 90_000,
    })
    expect(auditLayout([generated])).toEqual([])
    expect(auditLayout([ordinary]).map((f) => f.rule)).toContain('file-over-ceiling')
  })
})

describe('the upgrade-guide ledger ceiling', () => {
  const NONE = { isGenerated: false, isTest: false } as const

  test('an upgrade guide takes the 800-line ledger ceiling; any other guide the 400 default', () => {
    expect(ceilingForPath('src/docs/guides/upgrade-rollback.md', NONE)).toBe(800)
    expect(ceilingForPath('src/docs/guides/upgrade-notes-earlier.md', NONE)).toBe(800)
    expect(ceilingForPath('src/docs/guides/deploy-vps-systemd-caddy.md', NONE)).toBe(400)
    expect(ceilingForPath('src/docs/guides/nested/upgrade-x.md', NONE)).toBe(400)
  })

  test('the gate and the CEILINGS table agree on it', () => {
    expect(CEILINGS.find((row) => row.glob === 'src/docs/guides/upgrade-*.md')?.maxLines).toBe(
      ceilingForPath('src/docs/guides/upgrade-rollback.md', NONE)
    )
  })
})

describe('the use-cases child of the docs layer', () => {
  const NONE = { isGenerated: false, isTest: false } as const

  test('a use case is a legal path: the real audit finds nothing', () => {
    // Declared ahead of its first file, so a new use case has a home.
    expect(auditLayout([entry('src/docs/use-cases/overdue-invoice-reminder.md')])).toEqual([])
  })

  test('a use case takes the 100-line ceiling, and the gate and the table agree', () => {
    expect(ceilingForPath('src/docs/use-cases/overdue-invoice-reminder.md', NONE)).toBe(100)
    expect(tableSays('src/docs/use-cases/*.md')).toBe(100)
    const long = entry('src/docs/use-cases/x.md', { lines: 101, physicalLines: 101 })
    expect(auditLayout([long]).map((f) => f.rule)).toContain('file-over-ceiling')
  })
})

const tableSays = (glob: string): number | undefined =>
  CEILINGS.find((row) => row.glob === glob)?.maxLines

const skillRulesOf = (path: string, over: Partial<LayoutEntry> = {}): readonly string[] =>
  [...new Set(auditLayout([entry(path, over)]).map((f) => f.rule))].sort()

describe('the skills tree (ADR-035 A2)', () => {
  const NONE = { isGenerated: false, isTest: false } as const

  test('the three skills rows are current — the tree has landed', () => {
    expect(
      DIRECTORY_POLICY.filter((row) => row.glob.startsWith('src/skills/')).map((row) => row.status)
    ).toEqual(['current', 'current', 'current'])
  })

  test('an entry file named by the format passes naming without a pin', () => {
    // Synthetic paths: the probe is about the RULE, not about which files the
    // skills tree happens to hold today.
    expect(skillRulesOf('src/skills/sovrium-pages/SKILL.md')).toEqual([])
    expect(skillRulesOf('src/skills/sovrium-pages/references/layout-patterns.md')).toEqual([])
  })

  test('the allowance is the file name only — counter-examples still report non-kebab', () => {
    expect(skillRulesOf('src/skills/sovrium-pages/Skill.md')).toContain('non-kebab')
    expect(rulesOf([entry('src/docs/SKILL.md')])).toContain('non-kebab')
    expect(skillRulesOf('src/skills/X_Y/SKILL.md')).toContain('non-kebab')
    expect(skillRulesOf('src/skills/sovrium-pages/evals/add_a_page/prompt.md')).toContain(
      'non-kebab'
    )
  })

  test('a skill directory holds its entry file and nothing else loose', () => {
    expect(skillRulesOf('src/skills/sovrium-pages/README.md')).toContain('foreign-suffix')
  })

  test('the `claude plugin eval` case layout passes, underscored mock names included', () => {
    for (const path of [
      'src/skills/sovrium-pages/evals/add-a-hero/prompt.md',
      'src/skills/sovrium-pages/evals/add-a-hero/graders/criteria.md',
      'src/skills/sovrium-pages/evals/add-a-hero/mocks/playwright/browser_snapshot.md',
      'src/skills/sovrium-pages/evals/mocks/sovrium/_server.md',
      'src/skills/sovrium-pages/evals/mocks/playwright/browser_snapshot.md',
      'src/skills/sovrium-pages/evals/layout/add-a-hero/prompt.md',
    ]) {
      expect([path, skillRulesOf(path)]).toEqual([path, []])
    }
  })

  test('the eval suite layout is exempt from the directory floor, and only it', () => {
    const suite = [
      'src/skills/sovrium-pages/evals/add-a-hero/prompt.md',
      'src/skills/sovrium-pages/evals/add-a-hero/graders/criteria.md',
      'src/skills/sovrium-pages/evals/mocks/playwright/browser_snapshot.md',
    ].map((path) => entry(path))
    expect(detectSingletons(suite)).toEqual([])
    // A one-file directory elsewhere in the skills tree still reports.
    expect(
      detectSingletons([entry('src/skills/sovrium-pages/references/lonely/x.md')]).map(
        (f) => f.path
      )
    ).toEqual(['src/skills/sovrium-pages/references/lonely'])
  })

  test('grouping a case AND mocking per case is one level too deep', () => {
    expect(
      skillRulesOf(
        'src/skills/sovrium-pages/evals/layout/add-a-hero/mocks/playwright/browser_snapshot.md'
      )
    ).toContain('depth-over-7')
  })

  test('the evals row governs the mocks two levels down, not only evals/*', () => {
    const row = DIRECTORY_POLICY.find((policy) => policy.glob.startsWith('src/skills/*/evals/'))
    expect(row).toBeDefined()
    const matcher = globToRegExp(row?.glob ?? '')
    expect(matcher.test('src/skills/sovrium-app/evals/evals.md')).toBe(true)
    expect(matcher.test('src/skills/sovrium-app/evals/mocks/playwright/browser-snapshot.md')).toBe(
      true
    )
    expect(
      skillRulesOf('src/skills/sovrium-app/evals/mocks/playwright/browser-snapshot.md')
    ).toEqual([])
  })

  test('ceilings: SKILL.md 500, a reference 400, a generated reference none', () => {
    expect(ceilingForPath('src/skills/sovrium-pages/SKILL.md', NONE)).toBe(500)
    expect(ceilingForPath('src/skills/sovrium-pages/references/layout-patterns.md', NONE)).toBe(400)
    expect(
      ceilingForPath('src/skills/sovrium-pages/references/component-catalogue.generated.md', NONE)
    ).toBeUndefined()
    expect(
      isGeneratedPath('src/skills/sovrium-pages/references/component-catalogue.generated.md')
    ).toBe(true)
    // Scoped: the suffix alone does not make a markdown file generated elsewhere.
    expect(isGeneratedPath('src/docs/guides/x.generated.md')).toBe(false)
    expect(skillRulesOf('src/skills/sovrium-pages/SKILL.md', { physicalLines: 501 })).toContain(
      'file-over-ceiling'
    )
  })

  test('the gate and the CEILINGS table agree on the two markdown ceilings', () => {
    expect(tableSays('src/skills/*/SKILL.md')).toBe(
      ceilingForPath('src/skills/sovrium-pages/SKILL.md', NONE)
    )
    expect(tableSays('src/skills/*/references/*.md')).toBe(
      ceilingForPath('src/skills/sovrium-pages/references/x.md', NONE)
    )
  })
})

describe('the templates tree (ADR-035 A4)', () => {
  const NONE = { isGenerated: false, isTest: false } as const

  test('the templates row is current, and so is the index pin', () => {
    expect(
      DIRECTORY_POLICY.filter((row) => row.glob.startsWith('src/templates/')).map(
        (row) => row.status
      )
    ).toEqual(['current'])
    expect(isPinnedPath('src/templates/README.md')).toBe(true)
  })

  test('content markdown passes, and the index README is pinned at the root', () => {
    // Synthetic paths: the probe is about the RULE, not about which files a
    // template happens to hold today.
    expect(skillRulesOf('src/templates/projects/content/docs/quick-start.md')).toEqual([])
    expect(skillRulesOf('src/templates/README.md')).toEqual([])
  })

  test('a template is pure config data — a code file is a foreign suffix', () => {
    for (const path of [
      'src/templates/hello-world/app.ts',
      'src/templates/crm/config/pages/home.tsx',
      'src/templates/website/public/main.js',
    ]) {
      expect([path, skillRulesOf(path)]).toEqual([path, ['foreign-suffix']])
    }
  })

  test('an undeclared template directory is refused by the layer manifest', () => {
    expect(skillRulesOf('src/templates/zz-not-a-template/content/x.md')).toContain(
      'layer-child-not-in-manifest'
    )
  })

  test('a lone directory inside a template is held to the floor', () => {
    expect(
      detectSingletons([entry('src/templates/projects/notes/lonely.md')]).map((f) => f.path)
    ).toEqual(['src/templates/projects/notes'])
  })

  test('ceilings: template markdown takes 800, and the gate and the CEILINGS table agree', () => {
    expect(ceilingForPath('src/templates/projects/content/docs/installation.md', NONE)).toBe(800)
    expect(tableSays('src/templates/**/*.md')).toBe(
      ceilingForPath('src/templates/projects/content/docs/installation.md', NONE)
    )
    expect(
      skillRulesOf('src/templates/projects/content/docs/installation.md', {
        physicalLines: 801,
      })
    ).toContain('file-over-ceiling')
  })
})

describe('markdown under src/ (ADR-035)', () => {
  test('a fragment beside its schema produces NOTHING', () => {
    // The whole co-location claim in one assertion: `llms.docs.md` sits in a
    // directory whose policy row requires `*.ts`, and it is silent because
    // `DOCS_SIBLING` exempts it from `require`/`forbid` exactly as `*.test.ts` is
    // exempt. If this goes red, every co-located fragment reports as a foreign
    // suffix.
    expect(auditLayout([entry('src/domain/models/app/llms/llms.docs.md')])).toEqual([])
  })

  test('a fragment is still kebab-checked on the stem before the first dot', () => {
    // The half an exemption usually loses. `_intro.docs.md` must be as illegal
    // as `_intro.test.ts`: the exemption is from SHAPE rules, never naming.
    expect(rulesOf([entry('src/domain/models/app/llms/_intro.docs.md')])).toEqual(['non-kebab'])
  })

  test('a fragment does not help its directory earn its name; a plain .md does', () => {
    // `detectSingletons` counts MEMBERS, and a fragment is not one — it is
    // prose ABOUT the file beside it, like its `*.test.ts` sibling. A
    // one-source directory must not buy its way over MIN_FILES_PER_DIR with two
    // `.docs.md` files.
    //
    // The synthetic `src/layer/…` path is the convention this file already
    // uses: a fixture spelled as a real path is rewritten by the next layout
    // change that moves it. See the note on the first singleton test below.
    const withFragments = detectSingletons([
      entry('src/layer/lonely-dir/only.ts'),
      entry('src/layer/lonely-dir/only.docs.md'),
      entry('src/layer/lonely-dir/other.docs.md'),
    ])
    expect(withFragments.map((finding) => finding.rule)).toEqual(['singleton-dir'])

    // The other direction, and it is what makes the first half non-vacuous:
    // a `.md` that is NOT a fragment is an ordinary member. This is the
    // `src/docs/{get-started,guides,operations,use-cases}/` shape — cross-cutting
    // articles are the contents of their directory, not siblings of a source
    // file — so three of them earn the name where three fragments do not.
    const articles = detectSingletons([
      entry('src/layer/lonely-dir/only.ts'),
      entry('src/layer/lonely-dir/first.md'),
      entry('src/layer/lonely-dir/second.md'),
    ])
    expect(articles).toEqual([])
  })
})

describe('an undeclared src/ layer fails CLOSED (ADR-035)', () => {
  test('a file under a layer nobody declared is a finding', () => {
    // `layerManifest` returned `[]` when `LAYER_CHILDREN[layer]` was undefined,
    // so the one rule whose job is to refuse an undeclared home said nothing
    // about a whole new top-level tree. Measured at zero on the commit that
    // closed it: `src/` holds exactly the five declared layers.
    expect(rulesOf([entry('src/foo/thing.ts')])).toContain('layer-child-not-in-manifest')
  })

  test('and it FAILS the gate, because that rule is enforcing for src/', () => {
    const findings = auditLayout([entry('src/foo/thing.ts')])
    expect(findings.filter(isEnforced).length).toBeGreaterThan(0)
  })

  test('the detail names the declared layers, so the fix is in the message', () => {
    const detail = auditLayout([entry('src/foo/thing.ts')])
      .map((finding) => finding.detail)
      .join(' ')
    expect(detail).toContain('is not a declared layer')
    expect(detail).toContain('docs')
    expect(detail).toContain('admin')
  })

  test('scripts/ is untouched — its manifest is SCRIPTS_CHILDREN, not LAYER_CHILDREN', () => {
    // The regression this fix nearly introduced. `LAYER_CHILDREN` is keyed by
    // `src/` layer, so before the fail-closed branch the `undefined` lookup was
    // also what kept `scripts/lib/` silent here; `scriptsShape` answers that
    // question against its own list and must remain the only one that does.
    expect(rulesOf([entry('scripts/lib/tool-output.ts')])).toEqual([])
  })
})

describe('per-file rules', () => {
  test('a banned directory name is flagged under src/ and exempt under scripts/', () => {
    expect(rulesOf([entry('src/domain/utils/x.ts')])).toContain('banned-dir-name')
    expect(rulesOf([entry('scripts/lib/x.ts')])).not.toContain('banned-dir-name')
  })

  test('an alias spelling is flagged with its canonical form named', () => {
    const findings = auditLayout([entry('src/application/use-cases/automation/run.ts')])
    const alias = findings.find((f) => f.rule === 'slug-alias')
    expect(alias?.detail).toContain('automations')
  })

  test('`require` is an allow-list that `forbid` cannot veto', () => {
    // The row for `src/*.ts` reads "index.ts and nothing else"; `forbid: ['*']`
    // is how it says "nothing else", not a second opinion about index.ts.
    expect(rulesOf([entry('src/index.ts')])).not.toContain('foreign-suffix')
  })

  test('a capability is scoped to its tree', () => {
    // `src/cli/update.ts` spawns the installer, correctly. SC2 is a rule about
    // tooling, and applying it to src/ reported the CLI's whole job.
    expect(rulesOf([entry('src/cli/update.ts', { capabilities: ['spawn'] })])).not.toContain(
      'capability-outside-home'
    )
    expect(rulesOf([entry('scripts/quality/check-x.ts', { capabilities: ['spawn'] })])).toContain(
      'capability-outside-home'
    )
  })

  test('a test is never judged by what it exercises', () => {
    expect(
      rulesOf([entry('scripts/lib/x.test.ts', { isTest: true, capabilities: ['spawn'] })])
    ).not.toContain('capability-outside-home')
  })

  test('a generated file is exempt from every rule', () => {
    expect(
      auditLayout([
        entry('src/domain/utils/x.generated.ts', {
          isGenerated: true,
          lines: 99_999,
          physicalLines: 99_999,
        }),
      ])
    ).toEqual([])
  })

  test('a models/app top-level directory is judged against the PROPERTIES, not the slugs', () => {
    // Both directions. `ai` passes `isSlug` and is still illegal here, because
    // `check-progress.ts` checks #5 and #6 read the directory off disk and
    // compare it to `AppSchema`. A version of this rule written against
    // `isSlug` would pass `ai/`, and the gate would report a clean tree while
    // Tier 2 failed.
    const finding = auditLayout([entry('src/domain/models/app/ai/ai-chat-tools.ts')]).find(
      (f) => f.rule === 'unknown-slug'
    )
    expect(finding?.detail).toContain('is not an AppSchema property')
    expect(finding?.detail).toContain('valid slug elsewhere')
    expect(rulesOf([entry('src/domain/models/app/tables/tables.ts')])).not.toContain('unknown-slug')
  })

  test('a scalar property at the app root has no directory to judge', () => {
    // `models/app/name.ts` is the `name` property's FILE, not a directory named
    // `name` — the rule needs a segment below `app/` before it has an opinion.
    expect(rulesOf([entry('src/domain/models/app/name.ts')])).not.toContain('unknown-slug')
  })

  test('a SUBdirectory of a property may carry a non-property name', () => {
    // Only check #7 sees a subdirectory, and it skips whatever the property's
    // barrel does not re-export — which is why `design/catalog-specimens/` is
    // safe where `app/ai/` was not.
    expect(
      rulesOf([entry('src/domain/models/app/design/catalog-specimens/index.ts')])
    ).not.toContain('unknown-slug')
  })
})

describe('corpus-level detectors', () => {
  test('a directory under three non-test files and with no child is a singleton', () => {
    // SYNTHETIC PATH ON PURPOSE. A path-rewriting codemod sweeps
    // `scripts/**/*.ts`, so a fixture spelled as a REAL path is rewritten by
    // the next layout move — and a rewrite that puts the fixture inside
    // `models/app/**` silently turns this assertion into `[]`, because that
    // subtree is carved out of the singleton rule.
    const findings = detectSingletons([
      entry('src/layer/one-module-dir/only.ts'),
      entry('src/layer/one-module-dir/only.test.ts', { isTest: true }),
    ])
    expect(findings.map((f) => f.path)).toEqual(['src/layer/one-module-dir'])
  })

  test('a test sibling does NOT rescue a singleton', () => {
    // The whole point: a one-module directory with its test is still one module.
    const findings = detectSingletons([
      entry('src/a/b/only.ts'),
      entry('src/a/b/only.test.ts', { isTest: true }),
    ])
    expect(findings).toHaveLength(1)
  })

  test('a directory with a subdirectory is never a singleton', () => {
    const findings = detectSingletons([entry('src/a/b.ts'), entry('src/a/deep/c.ts')])
    expect(findings.map((f) => f.path)).not.toContain('src/a')
  })

  test('the schema mirror is exempt — check-progress.ts owns that shape', () => {
    expect(detectSingletons([entry('src/domain/models/app/kpi/thresholds/x.ts')])).toEqual([])
  })

  test('a registered check with no sibling test is flagged', () => {
    const findings = detectScriptsKit({
      registeredChecks: ['scripts/check-a.ts', 'scripts/check-b.ts'],
      present: new Set(['scripts/check-a.ts', 'scripts/check-a.test.ts', 'scripts/check-b.ts']),
      orchestratorsOnSteps: { 'scripts/quality/check-drift.ts': true },
    })
    expect(findings.map((f) => f.path)).toEqual(['scripts/check-b.ts'])
  })

  test('an orchestrator off the step runner is flagged', () => {
    const findings = detectScriptsKit({
      registeredChecks: [],
      present: new Set(),
      orchestratorsOnSteps: { 'scripts/quality/check-quality.ts': false },
    })
    expect(findings[0]?.rule).toBe('orchestrator-not-on-steps')
  })
})

// `mcp -> tables` is a REAL declared row, so that pair proves the detector
// reads `API_CROSS_SLUG_EDGES` rather than accepting everything; `forms ->
// buckets` is not declared and must be reported. Both directions, per the kit's
// rule — a detector only ever tested on its silent case is indistinguishable
// from one that returns `[]`.
//
// Re-derive this pair from the table whenever a row changes: a positive control
// naming a row that no longer exists stops being a control and quietly becomes
// a second copy of the negative test below.
//
// The probe is the SLUG pair only. That row also carries a `fromPath`
// (`api/mcp/write-tool-rules.ts`) narrowing its ESLint allowance to one file,
// and this census ignores it on purpose — the measurement is "which slugs reach which", which a narrowing of
// the allow rule does not change.
const edge = (from: string, to: string): ApiSlugImport => ({
  path: `src/presentation/api/${from}/routes.ts`,
  from,
  to,
  specifier: `@/presentation/api/${to}/thing`,
})

describe('the api cross-slug census', () => {
  test('a declared edge is silent', () => {
    expect(detectApiCrossSlugEdges([edge('mcp', 'tables')])).toEqual([])
  })

  test('an undeclared edge is reported, and names both slugs', () => {
    const findings = detectApiCrossSlugEdges([edge('forms', 'buckets')])
    expect(findings).toHaveLength(1)
    expect(findings[0]?.rule).toBe('api-cross-slug-edge')
    expect(findings[0]?.detail).toContain('`forms` imports `buckets`')
  })

  test('the direction matters — a declared edge does not license its reverse', () => {
    // `admin -> connections` is declared; `connections -> admin` is not. A set
    // keyed on an unordered pair would make the console's read of the OAuth
    // machinery license the feature reading the console back.
    expect(detectApiCrossSlugEdges([edge('connections', 'admin')])).toHaveLength(1)
  })

  test('a root file belongs to no slug, so the composition root is never an edge', () => {
    // `compose-api-routes.ts` imports every slug's `routes.ts`. Reading it as a
    // slug would report one finding per slug, forever.
    expect(apiSlugOf('src/presentation/api/compose-api-routes.ts')).toBeUndefined()
    expect(apiSlugOf('src/presentation/api/client.ts')).toBeUndefined()
    expect(apiSlugOf('src/presentation/api/tables/routes.ts')).toBe('tables')
  })
})

describe('--explain', () => {
  test('answers a scripts/ file NAME with the same verdict the foreign-suffix rule reaches', () => {
    expect(explainPath('scripts/quality/foo.ts')).toContain('is NOT a shape')
    expect(explainPath('scripts/quality/check-foo.ts')).toContain('is a shape')
    expect(explainPath('scripts/drift/check-foo.test.ts')).toContain('is a shape')
  })

  test('names the policy row that governs a src/ file', () => {
    expect(explainPath('src/cli/commands/seed/write.ts')).toContain(
      'is a shape `src/cli/commands/{'
    )
    expect(explainPath('src/domain/errors/foo.ts')).toContain('is NOT a shape `src/domain/errors/')
    // A directory the enumerated row does not name matches no row at all.
    expect(explainPath('src/cli/commands/nonsense/x.ts')).not.toContain('is a shape')
  })

  test('names the canonical slug for an alias', () => {
    expect(explainPath('src/application/use-cases/ai-chat/send.ts')).toContain('folds to `ai`')
  })

  test('names the manifest for a layer', () => {
    expect(explainPath('src/domain/services/x.ts')).toContain('models, kernel, errors')
  })

  test('answers a models/app path with the PROPERTY verdict and does not then contradict it', () => {
    const refused = explainPath('src/domain/models/app/ai/ai-chat-tools.ts')
    expect(refused).toContain('is NOT an AppSchema property')
    expect(refused).not.toContain('is a canonical feature slug')
    expect(explainPath('src/domain/models/app/tables/tables.ts')).toContain(
      'is an AppSchema property'
    )
    // `palette` is a schema-only MIRROR: the directory is legitimate and only
    // the logic folds. Answering it with "folds to `design`" — which the slug
    // loop alone would do — reads as an instruction to delete a property.
    expect(explainPath('src/domain/models/app/palette/palette.ts')).not.toContain('folds to')
  })

  test('routes a scripts path by WHY it runs', () => {
    expect(explainPath('scripts/drift/check-x.ts')).toContain('because drift runs it')
  })

  test('says plainly when a path is outside the law', () => {
    expect(explainPath('apps/crm/app.ts')).toContain('this law says nothing about it')
  })
})

describe('the gate itself', () => {
  test('enforces per TREE, and every enforced rule names a real rule id', () => {
    // A map per tree, not a flat set: the two trees may enforce different ids. A
    // rule enforced for a tree it cannot report on is enforcement over nothing,
    // which reads exactly like a clean tree — so the ids are checked against
    // `ALL_RULES`.
    expect([...ENFORCED_RULES.keys()].filter((rule) => !ALL_RULES.includes(rule))).toEqual([])
    for (const [, roots] of ENFORCED_RULES) expect(roots.size).toBeGreaterThan(0)
  })

  test('the report says which tree each rule fails on, not a bare ENFORCING', () => {
    // A label that cannot say which tree misleads in both directions, so the
    // probe is a rule that is single-tree: `scripts-root-ts` can only ever fire
    // under `scripts/`.
    const report = formatLayoutReport([
      { rule: 'scripts-root-ts', path: 'scripts/loose.ts', detail: 'x' },
    ])
    expect(report).toContain('ENFORCING for scripts/')
    expect(report).not.toContain('ENFORCING for scripts, src/')
  })

  test('a finding in a tree the rule does not enforce does NOT fail the gate', () => {
    // Both directions, on two rules that are each enforcing in exactly one
    // tree. `scripts-root-ts` is `src/`-blind; `loose-file-in-slug-parent` is
    // `scripts/`-blind. A verdict that ignored the root would fail one of these
    // four assertions whichever way it was wrong.
    expect(isEnforced({ rule: 'scripts-root-ts', path: 'scripts/loose.ts', detail: '' })).toBe(true)
    expect(isEnforced({ rule: 'scripts-root-ts', path: 'src/loose.ts', detail: '' })).toBe(false)
    expect(
      isEnforced({ rule: 'loose-file-in-slug-parent', path: 'src/cli/x.ts', detail: '' })
    ).toBe(true)
    expect(
      isEnforced({ rule: 'loose-file-in-slug-parent', path: 'scripts/x.ts', detail: '' })
    ).toBe(false)
  })

  test(
    'every rule enforced for src/ or scripts/ is at zero over the real tree',
    () => {
      // The assertion that makes the flip a ratchet rather than a claim: a rule in
      // ENFORCED_RULES for a root must produce no finding in that root, or the
      // gate fails — and this says so in a test rather than only in a red build,
      // so the failure names the rule instead of printing 146 findings.
      const findings = collectFindings(collectEntries())
      const enforcedButFiring = [...ENFORCED_RULES]
        .flatMap(([rule, roots]) => [...roots].map((root) => ({ rule, root })))
        .filter(({ rule, root }) =>
          findings.some(
            (finding) =>
              finding.rule === rule &&
              (finding.path.startsWith('scripts/') ? 'scripts' : 'src') === root
          )
        )
      expect(enforcedButFiring).toEqual([])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'runs over the real tree, passes, and reports findings anyway',
    () => {
      const outcome = runLayoutDrift()
      expect(outcome.ok).toBe(true)
      // A green verdict over an EMPTY report would mean the walk found nothing —
      // the exact false green this whole design exists to make impossible.
      expect(outcome.report).toContain('finding(s)')
      expect(outcome.report.startsWith('✗')).toBe(false)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('every rule id is unique and kebab-cased', () => {
    expect(new Set(ALL_RULES).size).toBe(ALL_RULES.length)
    expect(ALL_RULES.filter((rule) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(rule))).toEqual([])
  })
})

describe('planned files (the shadcn sidebar split)', () => {
  test('every planned file is LEGAL where it will land — the real audit finds nothing', () => {
    // Registered before the files exist, so the port that creates
    // them cannot discover a placement problem mid-flight. A 'target' row's
    // absence from disk is asserted in eslint/layout.test.ts.
    expect(PLANNED_FILES.length).toBeGreaterThan(0)
    for (const row of PLANNED_FILES) {
      expect({ path: row.path, findings: auditLayout([entry(row.path)]) }).toEqual({
        path: row.path,
        findings: [],
      })
    }
  })

  test('a planned file keeps its ceiling — planning is not an exemption', () => {
    for (const row of PLANNED_FILES) {
      expect(ceilingForPath(row.path, { isGenerated: false, isTest: false })).toBeDefined()
    }
  })
})
