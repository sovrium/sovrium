#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Part Vocabulary — the guard of the customisation contract (ADR-045): the component literals,
 * `design.components` keys, part keys, variant values and role utilities an author writes are
 * PUBLIC API, spelled the way shadcn spells them.
 *
 * The authored corpus is eight trees: `src/templates/**`, `src/library/**`, `specs/**`,
 * `src/admin/config/**` (its `.ts`/`.tsx` and the `*.page.json` / `*.template.json`
 * sidecars), `src/skills/**`, the YAML fences of `docs/user-stories/**`,
 * `src/**\/*.docs.md` and `src/docs/**` — plus the behaviour capture's synthetic
 * kitchen-sink app (`scripts/harness/console-capture/behaviour/kitchen-sink/**`), which
 * is authored config like a template's and read only when it is present.
 *
 * ENFORCING, on the retired set in `scripts/lib/drift/retired-vocabulary.ts`:
 * any retired spelling found in the corpus fails, naming its replacement. The
 * positive half (every literal decodes) is the schema's at decode time; this
 * gate reports the component-literal population it walked so a collapse is
 * visible.
 *
 * Floors the corpus WALK (a vanished tree is a broken instrument), never the
 * findings.
 *
 * Skip flag: `--skip-part-vocabulary`.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { ENGINE_COMPONENT_TYPES } from '@/domain/models/app/pages/components/component-types/component-type-union'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { isConsoleConfigJson } from '../lib/drift/console-config-json'
import { assertFloor, censusLine } from '../lib/drift/floors'
import {
  RETIRED_VOCABULARY,
  retiredPattern,
  type RetiredSpelling,
} from '../lib/drift/retired-vocabulary'
import { upgradeGuideFiles } from '../lib/drift/upgrade-guide'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { TEMPLATES_ROOT } from '../lib/template-root'
import type { DriftOutcome } from '../lib/drift-types'

/** One authored text, already narrowed (a markdown file contributes its YAML fences only). */
export interface CorpusText {
  readonly file: string
  readonly text: string
}

const AUTHORED_EXTENSIONS = ['.ts', '.tsx', '.yaml', '.yml', '.json', '.md']

/** Only the ```yaml fences of a markdown document. Pure. */
export const yamlFences = (markdown: string): string =>
  [...markdown.matchAll(/^```ya?ml[^\n]*\n([\s\S]*?)^```/gm)].map((m) => m[1] ?? '').join('\n')

/** The minimum corpus a healthy walk reads. */
export const MIN_CORPUS_FILES = 500

const walkTree = (
  root: string,
  extensions: readonly string[],
  filter?: (path: string) => boolean
): readonly string[] =>
  existsSync(join(REPO_ROOT, root))
    ? walkSync({ root: join(REPO_ROOT, root), extensions, filter })
    : []

/**
 * The files whose job is to NAME a retired spelling: the upgrade notes, whose
 * "What to rename" tables put each old spelling beside its replacement. They
 * are left out of the corpus: every `src/docs/guides/upgrade-*.md` page that
 * carries an `## Upgrading from` section (the notes are split one page per
 * release). A page of the guide with no such section, such as the storage
 * rollback page, is NOT a record and stays in the corpus. The glob is the one
 * `Config Compatibility` reads, which throws when the main guide is gone: a
 * renamed guide must not leave a dead exclusion while its successor fails.
 */
export const retiredSpellingRecords = (): readonly string[] =>
  upgradeGuideFiles(join(REPO_ROOT, 'src', 'docs', 'guides'))
    .filter((path) => /^## Upgrading from /m.test(readFileSync(path, 'utf8')))
    .map((path) => relative(REPO_ROOT, path))

/** The eight trees and the kitchen-sink, read, minus {@link retiredSpellingRecords}. */
export const collectCorpus = (): readonly CorpusText[] => {
  const read = (path: string, narrow?: (text: string) => string): CorpusText => {
    const text = readFileSync(path, 'utf8')
    return { file: relative(REPO_ROOT, path), text: narrow === undefined ? text : narrow(text) }
  }
  const whole = [
    ...walkTree(TEMPLATES_ROOT, AUTHORED_EXTENSIONS),
    // Tolerates absence: `walkTree` reads an absent root as empty.
    ...walkTree('scripts/harness/console-capture/behaviour/kitchen-sink', AUTHORED_EXTENSIONS),
    ...walkTree('src/library', AUTHORED_EXTENSIONS),
    ...walkTree('specs', ['.ts', '.yaml', '.yml', '.json']),
    // The console's pages are JSON sidecars and some of its templates JSON
    // modules; reading only `.ts` would skip every page tree.
    ...walkTree(
      'src/admin/config',
      ['.ts', '.tsx', '.json'],
      (path) => !path.endsWith('.json') || isConsoleConfigJson(path)
    ),
    ...walkTree('src/skills', AUTHORED_EXTENSIONS),
    ...walkTree('src/docs', AUTHORED_EXTENSIONS),
    ...walkTree('src', ['.docs.md'], (path) => !path.includes('/src/docs/')),
  ]
  const fences = walkTree('docs/user-stories', ['.md'])
  const records = new Set(retiredSpellingRecords().map((file) => join(REPO_ROOT, file)))
  return [...new Set(whole)]
    .filter((p) => !records.has(p))
    .map((p) => read(p))
    .concat(fences.map((p) => read(p, yamlFences)))
}

export interface VocabularyFinding {
  readonly file: string
  readonly line: number
  readonly row: RetiredSpelling
}

/** Every retired spelling in the corpus. Pure. */
export const findRetired = (
  corpus: readonly CorpusText[],
  retired: readonly RetiredSpelling[]
): readonly VocabularyFinding[] =>
  retired.flatMap((row) => {
    const pattern = retiredPattern(row)
    return corpus.flatMap(({ file, text }) =>
      text
        .split('\n')
        .flatMap((content, index) =>
          pattern.test(content) ? [{ file, line: index + 1, row }] : []
        )
    )
  })

/** How many `type: <component literal>` (or JSON `"type": …`) occurrences the corpus holds. Pure. */
export const countComponentLiterals = (
  corpus: readonly CorpusText[],
  literals: ReadonlySet<string>
): number =>
  corpus.reduce(
    (total, { text }) =>
      total +
      [...text.matchAll(/\btype['"]?\s*:\s*['"`]?([a-z][a-z0-9-]*)['"`]?/g)].filter((m) =>
        literals.has(m[1] ?? '')
      ).length,
    0
  )

export const evaluateVocabulary = (findings: readonly VocabularyFinding[]): DriftOutcome => {
  if (findings.length === 0) {
    return { ok: true, report: 'No retired vocabulary survives in the authored corpus.' }
  }
  return {
    ok: false,
    report: [
      `Part vocabulary drift: ${findings.length} retired spelling(s) survive.`,
      '',
      ...findings.map(
        (f) => `  ${f.file}:${f.line} — ${f.row.kind} \`${f.row.token}\` → \`${f.row.replacement}\``
      ),
      '',
      '  shadcn spellings are the public vocabulary (ADR-045). Rewrite each survivor',
      '  to its replacement.',
    ].join('\n'),
  }
}

export const runPartVocabulary = (
  retired: readonly RetiredSpelling[] = RETIRED_VOCABULARY
): DriftOutcome => {
  const corpus = collectCorpus()
  assertFloor({
    check: 'check-part-vocabulary',
    name: 'authored file(s) across the eight trees',
    actual: corpus.length,
    min: MIN_CORPUS_FILES,
    why: 'The walk lost a tree (a root moved or was renamed), so a survivor there would pass.',
  })
  const literals = countComponentLiterals(corpus, new Set<string>(ENGINE_COMPONENT_TYPES))
  censusLine('Part Vocabulary', [
    `${corpus.length} authored file(s) walked`,
    `${literals} component literal(s) in \`type:\` position`,
    `${retired.length} retired spelling(s) enforced`,
    `${retiredSpellingRecords().length} upgrade-note file(s) left out, as the record that names them`,
    'not covered: a survivor outside this repository (plan F12); strings built at runtime',
  ])
  return evaluateVocabulary(findRetired(corpus, retired))
}

if (import.meta.main) {
  const outcome = runPartVocabulary()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
