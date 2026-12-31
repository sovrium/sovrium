#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Docs Schema-Vocabulary Drift Checker
 *
 * Source of truth: `AppSchema` itself. Every `type:` value shown in a published
 * config example must be a value AppSchema actually accepts. Derive the
 * vocabulary from the schema, derive the citations from the markdown, compare,
 * fail with the offenders.
 *
 * Runs inside the `scripts/quality/check-drift.ts` orchestrator, registered next to its
 * sibling `Docs CLI Command Drift` (and standalone via
 * `bun run scripts/drift/check-docs-schema-vocabulary.ts`). No ordinal is given on
 * purpose: the registry grows, and a hardcoded position rots silently.
 *
 * WHY THIS EXISTS
 *   `scripts/drift/check-docs-cli-commands.ts` covers the same
 *   failure mode one dimension over: published prose that describes a
 *   capability the code does not have. This one covers the CONFIG dimension,
 *   which is the larger surface — AppSchema is Sovrium's config-as-code
 *   contract, and a config example a reader copies is exactly as copy-pasteable
 *   as a shell command.
 *
 *   An example reading `- type: dataTable`, where the schema literal is
 *   `table`, is that class: a reader copying the YAML gets a validation error
 *   on boot.
 *
 * HOW THE VOCABULARY IS DERIVED
 *   `AppSchema` is imported and its AST walked. Unlike `src/cli/index.ts` (which
 *   this check's sibling had to AST-parse because importing it RUNS the CLI),
 *   `src/domain/models/app/index.ts` is pure Effect Schema declarations with no
 *   top-level side effects, so importing it is safe and gives the LIVE schema
 *   rather than a re-parse that can drift from it.
 *
 *   Two sources, both authored in the schema — this script never invents a
 *   vocabulary of its own:
 *
 *   1. **`type:` property signatures.** Every string literal bound to a property
 *      named `type` anywhere in the tree. They are the discriminants of
 *      Sovrium's discriminated unions and therefore the actual user-facing
 *      config vocabulary (field types, component types, trigger and action
 *      types, auth strategies, ...).
 *
 *   2. **`examples` annotations.** The remaining values — `auto-increment`,
 *      `composite`, `object`, `uuid` — are reachable ONLY this way, because a
 *      few `type:` sites are an open `Schema.String` rather than a literal
 *      union. `PrimaryKeySchema.type` is the clearest case: its allowed values
 *      (`auto-increment`, `uuid`, `composite`) live in a description string and
 *      in `examples`, not in the type. Without this second source those would
 *      be reported as drift, which is a FALSE POSITIVE, not a finding.
 *
 *   Union flattening is RECURSIVE, and that is load-bearing rather than
 *   defensive: `Schema.optional(OpenGraphTypeSchema)` produces
 *   `Union(Union(Literal('website'), Literal('article'), ...), UndefinedKeyword)`
 *   — a nested union. A one-level flatten silently loses all six Open Graph
 *   types and then reports the documented `openGraph: { type: article }` as
 *   drift. Every miss in the walk becomes a false accusation against the docs,
 *   so the extractor fails loudly (see `MIN_EXPECTED_VOCABULARY`) rather than
 *   proceeding with a partial set.
 *
 * WHAT IT CHECKS
 *   `type: <value>` inside fenced `yaml` / `yml` / `typescript` / `ts` blocks in
 *   the published docs. Those are the fences that carry copy-pasteable Sovrium
 *   config; `json`, `bash`, `http` and `text` fences are not scanned.
 *
 * WHAT IT DELIBERATELY DOES **NOT** CHECK (echoed by `log()` on every run, so a
 * green result is never mistaken for "the published config surface is verified"):
 *   1. **The ADDITIVE direction is NOT gated.** A schema literal that appears in
 *      NO article is not a failure here. A double-figure minority of the
 *      vocabulary is uncited at any time, including genuinely user-facing,
 *      genuinely undocumented components (`accordion`, `drawer`, `slider`,
 *      `tooltip`, `video`, `timeline`, `split-pane`). Read the live figures off
 *      the run: it prints both, and prints the uncited names under
 *      `--vocabulary`. Gating on the additive direction would need a baseline
 *      the size of that uncited set, and the signal is weak in both directions:
 *      a value is counted as "documented" merely because the word appears in
 *      some fence, so short generic literals (`text`, `number`, `link`, `image`)
 *      are matched incidentally and would baseline as documented when they may
 *      not be. A low-precision gate carrying a dozens-of-entries exemption file
 *      is not worth its maintenance. The COUNT is printed every run so the gap
 *      stays visible, and closing it is documentation work (see
 *      `.claude/DOCS-SYNC.md`).
 *   2. **Only `type:` discriminants are validated here, not option names.** A
 *      documented property that no longer exists (`refreshMode`, `fullTextSearch`)
 *      is not caught by THIS check. Extracting "the set of user-facing option
 *      names" from the whole Effect Schema tree yields thousands of nested and
 *      internal keys; a check firing on those would be noise, and noise gets
 *      skipped. The `type:` discriminants are the high-signal subset: enumerable,
 *      closed, and the thing a reader actually copies.
 *
 *      That gap is covered from the other side by
 *      `scripts/drift/check-docs-config-fences.ts` (Docs Config Fence Drift), which
 *      does not extract a name set at all: it places each `yaml`/`json` fence at a
 *      schema position and hands it to `decodeAppConfigObject`, so the DECODER
 *      names the unrecognised property. The two OVERLAP deliberately and neither
 *      subsumes the other — this check still reads `ts`/`typescript` fences and
 *      every fence the other cannot confidently place, while the other validates
 *      property names AND positions for those it can. `tag:` on a `text` component
 *      passes here because it is a property name, not a `type:` value.
 *   3. **Values are not validated against their POSITION.** A field type used
 *      where a component type belongs (`type: rating` under `components:`) passes,
 *      because the check asks "is this a value AppSchema knows" and not "is this
 *      value legal at this path". Position-aware validation means resolving each
 *      fence to a schema path, which needs the surrounding YAML to be a complete,
 *      parseable document — docs examples are deliberately partial fragments.
 *   4. **Only the in-binary manual is scanned** (fragments and `src/docs/`); the
 *      website generated from it is outside this repository (ADR-038). Internal
 *      `docs/`, the READMEs, and `src/templates/` are not.
 *   5. **Semantics are not checked** — only that the value is in the vocabulary.
 *      A documented type that exists but behaves differently than described is
 *      out of scope.
 *
 * IGNORE LIST
 *   `.docs-schema-vocabulary-ignore` (repo root), mirroring `.docs-cli-ignore`:
 *   `source|value` pairs, one per line, each preceded by a `#` justification. It
 *   exists because a `yaml` fence is not always Sovrium config — `seo-meta.md`
 *   shows a schema.org `TechArticle`, `languages.md` keys translations by HTML
 *   element (`h1`, `paragraph`, `section`), and `ai-fields.md` shows a JSON
 *   Schema whose `type: string` is JSON Schema's vocabulary, not Sovrium's.
 *
 * Usage:
 *   bun run scripts/drift/check-docs-schema-vocabulary.ts [--quiet] [--list] [--vocabulary]
 *
 * Options:
 *   --quiet       suppress the success line (drift still prints)
 *   --list        print every unknown pair in `source|value` form, ready to
 *                 paste into `.docs-schema-vocabulary-ignore` after adding a
 *                 justification
 *   --vocabulary  print the full derived vocabulary, and which values no article
 *                 cites (the undocumented-capability report — informational)
 *
 * Exit codes: 0 every documented type value exists (or is ignored), 1 drift,
 * 2 unexpected error (including: the vocabulary could not be derived).
 */

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SchemaAST } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { DOCS_ROOTS, collectPublicProseCorpus } from '../lib/docs-corpus'
import { assertFloor } from '../lib/drift/floors'
import { scopeNote } from '../lib/tool-output'
import type { DriftOutcome } from '../lib/drift-types'

// =============================================================================
// Constants
// =============================================================================

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const IGNORE_FILE = join(REPO_ROOT, '.docs-schema-vocabulary-ignore')
/**
 * The documentation trees this gate walks.
 *
 * A LIST (ADR-035): the manual lives beside the code — `*.docs.md` fragments and the cross-cutting articles under
 * `src/docs/`. The roots are declared once in `scripts/lib/docs-corpus.ts`,
 * because a gate that silently stopped walking half the corpus would report
 * exactly what a clean corpus reports. Internal `docs/` stays out of scope.
 */

/** The property name whose literal values form the config vocabulary. */
const DISCRIMINANT = 'type'

/**
 * Minimum plausible vocabulary size. If the AST walk completes but comes back
 * with fewer values than this, the schema or the Effect AST shape changed in a
 * way the extractor no longer understands — fail loudly rather than silently
 * accept a shrunken vocabulary, which would flag most documented values at once
 * and read as a docs problem instead of a tooling problem.
 */
const MIN_EXPECTED_VOCABULARY = 120

/** Fence info strings whose bodies carry copy-pasteable Sovrium config. */
const CONFIG_FENCE_LANGUAGES: ReadonlySet<string> = new Set(['yaml', 'yml', 'typescript', 'ts'])

/** Fenced code block; group 1 is the info string, group 2 the body. */
const FENCE_RE = /```([^\n]*)\n([\s\S]*?)```/g

/**
 * A `type:` assignment inside a config fence. Group 2 is the value, with the
 * optional surrounding quote captured in group 1 so YAML (`type: rating`) and
 * TypeScript (`type: 'rating'`) are both read. The leading boundary keeps
 * `contentType:` and `mimeType:` from matching.
 */
const TYPE_ASSIGNMENT_RE = /(?:^|[\s{,])type:\s*(['"]?)([A-Za-z][A-Za-z0-9_-]*)\1\s*(?:,|$|\n)/gm

/** The scope limits echoed on every run (see the header block). */
const SCOPE_NOTES: readonly string[] = [
  'additive direction NOT gated (undocumented schema values are reported, not failed)',
  'only `type:` discriminants validated here, not option/property names (Docs Config Fence Drift decodes the placeable fences and covers those)',
  'values not validated against their position in the schema',
  'only the public prose scanned — src/**/*.docs.md, src/docs/** and the Agent Skills under ' +
    'src/skills/ (never their evals/; not internal docs/, ' +
    'README, src/templates/; the published website is generated from this manual in its own repository)',
  'semantics not checked, only that the value exists in the vocabulary',
]

// =============================================================================
// Types
// =============================================================================

/** One documented `type:` value that AppSchema does not accept. */
export interface VocabularyFinding {
  /** Repo-relative path of the markdown file containing the citation. */
  readonly source: string
  /** The unknown `type:` value, as written in the doc. */
  readonly value: string
  /** The assignment exactly as written, for the report. */
  readonly citation: string
}

// =============================================================================
// Pure helpers (unit-tested)
// =============================================================================

/** Serialize a finding to its `.docs-schema-vocabulary-ignore` key. */
export const findingKey = (finding: VocabularyFinding): string =>
  `${finding.source}|${finding.value}`

/**
 * Parse `.docs-schema-vocabulary-ignore` into a set of `source|value` keys.
 * `#` comments and blank lines are dropped. Pure.
 */
export const parseIgnoreList = (text: string): ReadonlySet<string> => {
  const keys = new Set<string>()
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    keys.add(line)
  }
  return keys
}

/**
 * Flatten a possibly-nested union into its leaf members, unwrapping refinements
 * and transformations on the way down.
 *
 * Recursion is required, not defensive: `Schema.optional(OpenGraphTypeSchema)`
 * nests a literal union inside an `| undefined` union, so a one-level flatten
 * loses every Open Graph type. Pure.
 */
export const flattenUnionMembers = (ast: SchemaAST.AST): readonly SchemaAST.AST[] => {
  // EFFECT 4 — a MODEL change, not a rename. v3 wrapped a node in `Refinement` /
  // `Transformation` NODES and this looped past them. v4 removed both kinds:
  // checks live on `Base.checks` and transformations on `Base.encoding` OF the
  // node, so there is nothing to loop past. `toEncoded` reduces the encoding
  // chain to its encoded end — the AUTHORING side, which is the side a docs
  // fence is written in.
  const unwrap = (node: SchemaAST.AST): SchemaAST.AST => SchemaAST.toEncoded(node)

  const leaves: SchemaAST.AST[] = []
  const visit = (node: SchemaAST.AST): void => {
    const unwrapped = unwrap(node)
    if (SchemaAST.isUnion(unwrapped)) {
      for (const member of unwrapped.types) visit(member)
      return
    }
    leaves.push(unwrapped)
  }

  visit(ast)
  return leaves
}

/**
 * Collect the `type` values carried by an AST node's `examples` annotation.
 *
 * This is the second schema-authored source, and the ONLY one that reaches the
 * values behind an open `Schema.String` discriminant (`PrimaryKeySchema.type`
 * accepts `auto-increment` / `uuid` / `composite`, none of which is a literal in
 * the type). Pure.
 */
export const extractExampleTypeValues = (ast: SchemaAST.AST): readonly string[] => {
  const values: string[] = []

  // EFFECT 4 — TWO changes here, and only the first one crashes.
  //
  // 1. `Base.annotations` is now `Annotations | undefined`, so an un-annotated
  //    node made `Object.getOwnPropertySymbols(undefined)` throw. That is the
  //    loud half, and it is the reason this check FAILED rather than lied.
  // 2. v3 keyed annotations by SYMBOL (`...Examples`); v4's `Annotations` is a
  //    plain object with STRING keys (`Schema.d.ts`: `readonly examples?:
  //    ReadonlyArray<T>`). The symbol scan therefore finds nothing under v4, so
  //    fixing only the crash would have left this returning `[]` forever — and
  //    this is the ONLY source that reaches the values behind an open
  //    `Schema.String` discriminant (`PrimaryKeySchema.type`). A silent `[]`
  //    means every such `type:` value stops being known vocabulary and the docs
  //    check starts flagging correct prose.
  const annotations = ast.annotations as Record<string, unknown> | undefined
  const examples = annotations?.['examples']

  if (Array.isArray(examples)) {
    for (const example of examples) {
      if (example === null || typeof example !== 'object') continue
      const candidate = (example as Record<string, unknown>)[DISCRIMINANT]
      if (typeof candidate === 'string' && candidate !== '') values.push(candidate)
    }
  }

  return values
}

/**
 * Walk an AppSchema AST and return every value its `type:` discriminants accept,
 * plus a count of the sites whose discriminant is an open `Schema.String` (those
 * cannot constrain anything, and are reported so the scope stays honest). Pure.
 */
export const extractSchemaVocabulary = (
  root: SchemaAST.AST
): { readonly vocabulary: readonly string[]; readonly openDiscriminantSites: number } => {
  const vocabulary = new Set<string>()
  const visited = new Set<SchemaAST.AST>()
  let openDiscriminantSites = 0

  const visit = (ast: SchemaAST.AST): void => {
    if (visited.has(ast)) return
    visited.add(ast)

    for (const value of extractExampleTypeValues(ast)) vocabulary.add(value)

    if (SchemaAST.isObjects(ast)) {
      for (const property of ast.propertySignatures) {
        if (property.name !== DISCRIMINANT) continue
        let sawOpenString = false
        for (const member of flattenUnionMembers(property.type)) {
          if (SchemaAST.isLiteral(member) && typeof member.literal === 'string') {
            vocabulary.add(member.literal)
          } else if (SchemaAST.isString(member)) {
            sawOpenString = true
          }
        }
        if (sawOpenString) openDiscriminantSites += 1
      }
    }

    // Generic structural descent. Effect's AST nodes expose their children under
    // a small, stable set of keys; `propertySignatures` / `indexSignatures`
    // entries are wrappers whose `.type` is the child AST.
    const node = ast as unknown as Record<string, unknown>
    for (const key of [
      'types',
      'from',
      'to',
      'type',
      'rest',
      'elements',
      'value',
      'propertySignatures',
      'indexSignatures',
    ]) {
      const child = node[key]
      if (child === undefined || child === null) continue
      if (Array.isArray(child)) {
        for (const entry of child) {
          const wrapped = entry as { _tag?: unknown; type?: SchemaAST.AST }
          if (wrapped._tag !== undefined) visit(entry as SchemaAST.AST)
          else if (wrapped.type !== undefined) visit(wrapped.type)
        }
      } else if ((child as { _tag?: unknown })._tag !== undefined) {
        visit(child as SchemaAST.AST)
      }
    }

    // `Schema.suspend` defers its inner AST behind a thunk; without this the
    // walk stops at every recursive boundary (nested page components).
    //
    // v4 RENAMED the field: `Suspend.f` -> `Suspend.thunk`. Because it is read
    // through an index on a plain `Record<string, unknown>`, the type-checker
    // cannot see the rename, and the walk went silently blind at every recursive
    // schema while the drift gate stayed green — the third instance on this
    // branch of a walker matching v4's AST by a v3 NAME. Both spellings are read
    // so the fixture-driven regression test in the sibling `.test.ts` pins the
    // behaviour rather than the field name.
    const thunk = node['thunk'] ?? node['f']
    if (typeof thunk === 'function') {
      try {
        visit((thunk as () => SchemaAST.AST)())
      } catch {
        // A suspend that cannot be forced contributes nothing; the
        // MIN_EXPECTED_VOCABULARY floor catches a walk that loses too much.
      }
    }
  }

  visit(root)
  return { vocabulary: [...vocabulary].sort(), openDiscriminantSites }
}

/**
 * Collect every `type:` value cited in the config fences of one markdown
 * document, paired with the line it was written on. Pure.
 */
export const extractCitedTypeValues = (
  markdown: string
): readonly { readonly value: string; readonly citation: string }[] => {
  const cited: { value: string; citation: string }[] = []

  for (const fence of markdown.matchAll(FENCE_RE)) {
    const language = (fence[1] ?? '').trim().split(/\s+/)[0]?.toLowerCase() ?? ''
    if (!CONFIG_FENCE_LANGUAGES.has(language)) continue

    for (const assignment of (fence[2] ?? '').matchAll(TYPE_ASSIGNMENT_RE)) {
      const value = assignment[2]
      if (value === undefined) continue
      cited.push({ value, citation: assignment[0].trim() })
    }
  }

  return cited
}

/**
 * Format the failure report. Groups findings by source file and prints the
 * remediation verbatim, because `check-drift.ts` surfaces this text. Pure.
 */
export const formatFindings = (findings: readonly VocabularyFinding[]): string => {
  if (findings.length === 0) {
    return 'Every documented `type:` value exists in AppSchema (no drift).'
  }

  const bySource = new Map<string, VocabularyFinding[]>()
  for (const finding of findings) {
    const list = bySource.get(finding.source) ?? []
    list.push(finding)
    bySource.set(finding.source, list)
  }

  const lines: string[] = [
    `Documented \`type:\` values AppSchema does not accept: ${findings.length} in ${bySource.size} file(s).`,
    '',
    'Each of these publishes a config example a reader can copy, whose `type:`',
    'value the schema rejects; following the docs produces a validation error.',
    'Fix the docs to name a real value, or delete the example if the capability',
    'is gone. The vocabulary is derived from AppSchema itself:',
    '  bun run scripts/drift/check-docs-schema-vocabulary.ts --vocabulary',
    '',
    'If the fence is NOT Sovrium config (a schema.org type, a JSON Schema',
    '`type: string`, an HTML element name), add the pair to',
    '.docs-schema-vocabulary-ignore WITH a # justification line above it.',
    '',
    'List the pairs in ignore-file form:',
    '  bun run scripts/drift/check-docs-schema-vocabulary.ts --list',
    '',
  ]

  for (const source of [...bySource.keys()].sort()) {
    lines.push(`  ${source}`)
    const seen = new Set<string>()
    for (const finding of bySource.get(source)!) {
      const label = `    -> ${finding.value}   (as written: "${finding.citation}")`
      if (seen.has(label)) continue
      seen.add(label)
      lines.push(label)
    }
  }

  return lines.join('\n').trimEnd()
}

// =============================================================================
// Filesystem shell
// =============================================================================

/**
 * Collect every public-prose `.md` file across {@link DOCS_ROOTS}, repo-relative —
 * the manual AND the Agent Skills (ADR-035 A2), which make the same claims.
 */
const collectDocFiles = async (roots: readonly string[] = DOCS_ROOTS): Promise<readonly string[]> =>
  collectPublicProseCorpus(roots)

/**
 * Derive the config vocabulary from the live AppSchema. Throws when the walk
 * comes back implausibly small — that is a tooling failure, not a docs failure,
 * and must not be reported as "most documented values are broken".
 */
export const loadSchemaVocabulary = (): {
  readonly vocabulary: ReadonlySet<string>
  readonly openDiscriminantSites: number
} => {
  const { vocabulary, openDiscriminantSites } = extractSchemaVocabulary(AppSchema.ast)

  assertFloor({
    check: 'check-docs-schema-vocabulary',
    name: '`type:` value(s) extracted from AppSchema',
    actual: vocabulary.length,
    min: MIN_EXPECTED_VOCABULARY,
    why:
      'The schema or the Effect AST shape likely changed; update extractSchemaVocabulary in ' +
      'scripts/drift/check-docs-schema-vocabulary.ts.',
  })

  return { vocabulary: new Set(vocabulary), openDiscriminantSites }
}

/** Scan the published docs and return every unknown, non-ignored `type:` value. */
export const findUnknownTypeValues = async (
  files: readonly string[],
  known: ReadonlySet<string>,
  ignore: ReadonlySet<string>
): Promise<{
  readonly findings: readonly VocabularyFinding[]
  readonly cited: ReadonlySet<string>
}> => {
  const findings: VocabularyFinding[] = []
  const cited = new Set<string>()

  for (const rel of files) {
    const markdown = await readFile(join(REPO_ROOT, rel), 'utf8')
    const seen = new Set<string>()

    for (const { value, citation } of extractCitedTypeValues(markdown)) {
      cited.add(value)
      if (known.has(value)) continue

      const finding: VocabularyFinding = { source: rel, value, citation }
      const key = findingKey(finding)
      if (ignore.has(key)) continue
      if (seen.has(key)) continue
      seen.add(key)
      findings.push(finding)
    }
  }

  return { findings, cited }
}

// =============================================================================
// Entry points
// =============================================================================

/**
 * Run the docs schema-vocabulary drift check and return a structured outcome.
 * Consumed by the `check-drift.ts` orchestrator.
 */
export const runDocsSchemaVocabularyDrift = async (): Promise<DriftOutcome> => {
  const ignoreText = existsSync(IGNORE_FILE) ? await readFile(IGNORE_FILE, 'utf8') : ''
  const ignore = parseIgnoreList(ignoreText)
  const { vocabulary, openDiscriminantSites } = loadSchemaVocabulary()
  const files = await collectDocFiles()
  const { findings, cited } = await findUnknownTypeValues(files, vocabulary, ignore)
  const undocumented = [...vocabulary].filter((value) => !cited.has(value))

  // Announce the scope limits on EVERY run, pass or fail. The orchestrator only
  // surfaces `report` on failure, so a silent pass here would read as "the
  // published config surface is fully verified" — which is not what this checks.
  // The undocumented count is part of that: it is the half deliberately NOT
  // gated, and printing it keeps the gap visible instead of invisible.
  scopeNote(
    'docs-schema-vocabulary',
    `  Docs Schema Vocabulary Drift scope — ${vocabulary.size} AppSchema \`type:\` value(s) ` +
      `(${openDiscriminantSites} open-string discriminant site(s)) vs ${files.length} published ` +
      `doc(s); ${undocumented.length} schema value(s) cited by NO article (reported, not gated); ` +
      `not covered: ${SCOPE_NOTES.join('; ')} ` +
      `(${ignore.size} ignored pair(s) in .docs-schema-vocabulary-ignore).`
  )

  return { ok: findings.length === 0, report: formatFindings(findings) }
}

const main = async (): Promise<void> => {
  const quiet = process.argv.includes('--quiet')
  const list = process.argv.includes('--list')
  const showVocabulary = process.argv.includes('--vocabulary')

  const ignoreText = existsSync(IGNORE_FILE) ? await readFile(IGNORE_FILE, 'utf8') : ''
  const ignore = parseIgnoreList(ignoreText)
  const { vocabulary, openDiscriminantSites } = loadSchemaVocabulary()
  const files = await collectDocFiles()
  const { findings, cited } = await findUnknownTypeValues(files, vocabulary, ignore)
  const undocumented = [...vocabulary].filter((value) => !cited.has(value)).sort()

  if (list) {
    for (const finding of findings) console.log(findingKey(finding))
    process.exit(findings.length === 0 ? 0 : 1)
  }

  if (showVocabulary) {
    console.log(`AppSchema \`type:\` vocabulary (${vocabulary.size}):`)
    console.log(`  ${[...vocabulary].sort().join(' ')}`)
    console.log('')
    console.log(`Cited by NO published article (${undocumented.length}) — reported, NOT gated:`)
    console.log(`  ${undocumented.join(' ')}`)
    process.exit(0)
  }

  if (findings.length > 0) {
    printStderr(formatFindings(findings))
    process.exit(1)
  }

  if (!quiet) {
    console.log(formatFindings(findings))
    console.log(
      `Vocabulary: ${vocabulary.size} value(s) from AppSchema ` +
        `(${openDiscriminantSites} open-string discriminant site(s)).`
    )
    console.log(`Cited by no article: ${undocumented.length} (reported, not gated).`)
    scopeNote('docs-schema-vocabulary', `Not covered: ${SCOPE_NOTES.join('; ')}.`)
    console.log(`Ignored pairs: ${ignore.size} (see .docs-schema-vocabulary-ignore).`)
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-docs-schema-vocabulary failed: ${message}`)
    process.exit(2)
  })
}
