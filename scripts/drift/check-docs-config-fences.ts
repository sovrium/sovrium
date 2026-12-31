#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Docs Config-Fence Drift Checker
 *
 * Every published config example is decoded by THE decoder. A `yaml` / `json`
 * fence in the in-binary manual (the `*.docs.md` fragments and `src/docs/`
 * articles) that a reader can copy is run through `decodeAppConfigObject` — the same pipeline `sovrium validate`,
 * `sovrium start` and `sovrium build` run — and an unrecognised PROPERTY NAME is
 * reported at the article and line it was published on.
 *
 * WHY THIS EXISTS
 * ---------------
 * `check-docs-schema-vocabulary.ts` prints its own limit on every run:
 *
 *     "only `type:` discriminants validated, not option/property names"
 *
 * So `tag: h1` on a `text` component, which declares `element` and never `tag`,
 * is green there. Boot is strict (`onExcessProperty: 'error'` on every entry
 * point), and a reader who copies that fence gets an app that does not start.
 *
 * Strict boot guards anything that boots; a fence in an article never does. So
 * this decodes the docs.
 *
 * WHY THIS DOES NOT BUILD A SECOND DECODER
 * ----------------------------------------
 * `excess-property-report.ts` deliberately reads Effect's own `ParseIssue` tree
 * rather than re-walking the data against the AST, because an independent walk
 * IS a second decoder and it drifts. Same here: this check never validates a
 * property name itself. It classifies a fence, wraps it in the smallest valid
 * app shell, and hands the result to `decodeAppConfigObject`. What it reports is
 * verbatim what a reader would see from `sovrium validate` — including the
 * normalization every entry point applies, which a bespoke decode would skip and
 * then blame the author for an authoring shorthand the server honours.
 *
 * CLASSIFICATION IS THE REAL WORK
 * -------------------------------
 * Most fences are FRAGMENTS — a bare `components:` list, one `tables:` entry, an
 * array of fields — so each has to be placed at a schema position before it can
 * be decoded. Five classes are decoded, four are not, and NOTHING is silently
 * skipped: every fence lands in exactly one class and every class is counted on
 * every run. Silent skipping is how 785 fences hid 24 defects.
 *
 *   DECODED
 *     full-app         an object whose keys are all AppSchema top-level keys AND
 *                      which carries `name`. Decoded as-is.
 *     app-fragment     the same, without `name`. Wrapped `{ name, ...fragment }`.
 *     components-array an array whose every element is an object with a string
 *                      `type` in the COMPONENT type vocabulary. Wrapped as one
 *                      page's `components`.
 *     fields-array     an array whose every element carries `name` and a string
 *                      `type` in the FIELD type vocabulary. Wrapped as one
 *                      table's `fields`.
 *
 *   NOT DECODED (counted, reported in the scope line, never a finding)
 *     ref-bearing      the fence contains a `$ref` anywhere. `$ref` is resolved
 *                      BEFORE decode by `src/infrastructure/config/ref-resolver.ts`
 *                      against files this check does not have, so decoding the
 *                      literal text would report the `$ref` key itself as
 *                      unknown — a confident accusation against a real feature.
 *     ambiguous        an array whose element `type` values sit in the OVERLAP of
 *                      the component and field vocabularies (`button`, `checkbox`,
 *                      `code`, `progress`). Placing it would be a coin flip, and a
 *                      coin flip that reports is worse than one that abstains.
 *     unparseable      not valid YAML/JSON. Two legitimate authoring habits:
 *                      elision placeholders (`tables: [...]`) and HTTP examples
 *                      in a `json` fence (`POST /path` then a body).
 *     unclassified     everything else — API response bodies, automation action
 *                      arrays, sub-objects (`trigger:`, `permissions:`, `views:`).
 *
 * Both vocabularies are DERIVED from `AppSchema.ast`, never listed here. A
 * hand-listed vocabulary is the drift this whole family of checks exists to end.
 *
 * THE PATH IS REWRITTEN BACK ONTO THE ARTICLE
 * -------------------------------------------
 * A wrapped fragment decodes at a synthetic path (`pages[0].components[0]`), and
 * a report pointing there sends the reader to a shell this script invented. Each
 * shell therefore declares the prefix it introduced; the prefix is stripped from
 * the reported path, and the finding is anchored to the fence's real
 * `file:line` — plus, best-effort, the exact line inside the fence that carries
 * the offending key.
 *
 * ONE FINDING PER REPORTED UNKNOWN PROPERTY
 * -----------------------------------------
 * This check decodes through `decodeAppConfigObject`, the same pipeline as
 * `sovrium validate`, and never chooses its own decode options — so how many
 * mistakes one fence yields is the decoder's decision, not this file's. The
 * report is split into its issue blocks (each opens at a two-space indent) and
 * EVERY `Unknown property` block becomes its own finding, wherever it sits in
 * the report. That holds whether the decoder stops at the first issue or
 * reports them all: reading only `errors[0]` would hide an unknown property
 * behind an earlier `Missing` block the moment the decoder reports more than
 * one issue, and would fold three typos into one finding. Re-run after fixing
 * until clean, in case the decoder still stops early.
 *
 * FLOORS AND THE CANARY
 * ---------------------
 * A classifier that quietly stopped recognising fences would report "no drift"
 * over an empty set — the one failure mode that cannot manifest as a finding. So
 * the fence count and the decoded count both have floors, and before scanning
 * anything the check runs the HISTORICAL DEFECT through its own pipeline
 * end-to-end (a `components:` fragment carrying `tag: h1`) and asserts it comes
 * back as exactly one finding naming `tag` at `[0]`. That canary also pins the
 * two report-line shapes this file parses back out of `decodeAppConfigObject`'s
 * formatted output, so the string contract is asserted rather than assumed.
 *
 * RELATIONSHIP TO `check-docs-schema-vocabulary.ts`
 * ------------------------------------------------
 * They overlap and neither subsumes the other; both are kept deliberately.
 * That check regex-scans `type:` in EVERY fence including `ts`/`typescript` and
 * every fence this one cannot place (unclassified, unparseable, ambiguous,
 * ref-bearing), position-agnostically. This one validates property NAMES,
 * `type:` values AND their POSITION — but only for the fences it can place. A
 * fence this check decodes has its `type:` values validated as a side effect;
 * a fence it cannot place is still covered there.
 *
 * WHAT IT DELIBERATELY DOES **NOT** CHECK (echoed on every run):
 *   1. `ts` / `typescript` fences. Reading one means evaluating TypeScript. The
 *      guide-config check that ran the CLI over every guide fence exporting a config
 *      left with the website (ADR-038); here they are uncovered.
 *   2. Prose and property TABLES outside fences. The `tag` row lived at
 *      `content-components.md:34` in a markdown table, not in a fence — this
 *      check would never have seen it. That half stays unenforced by design.
 *   3. `docs/`, `README*`, `src/templates/**`. Only the manual under `src/` — the
 *      published website is generated from it outside this repository (ADR-038).
 *   4. Semantics. A property that exists and behaves differently than described
 *      passes. So does a value that is legal but wrong for the reader's intent.
 *   5. Anything inside a component's `props` bag. `ComponentPropsSchema` is an
 *      open `Schema.Record` by design (HTML/ARIA passthrough), so no typo inside
 *      `props:` is detectable by ANY decode. See the props-forwarding drift check.
 *
 * Usage:
 *   bun run scripts/drift/check-docs-config-fences.ts [--quiet] [--list] [--classes]
 *
 * Options:
 *   --quiet    suppress the success line (drift still prints)
 *   --list     print each finding's allow-list key (`source|path`), ready to
 *              paste into NOT_APP_CONFIG after writing a justification
 *   --classes  print the per-class fence census and exit
 *
 * Exit codes: 0 every decodable fence decodes (or is exempt), 1 drift,
 * 2 unexpected error (including: a floor tripped, or the canary failed).
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SchemaAST } from 'effect'
import { decodeAppConfigObject } from '@/application/use-cases/config/decode-app-config'
import { AppSchema } from '@/domain/models/app'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { DOCS_ROOTS, collectPublicProseCorpus } from '../lib/docs-corpus'
import { assertFloors } from '../lib/drift/floors'
import { formatLoopbackPairings, scanLoopbackPairings } from '../lib/drift/loopback-base-url'
import { scopeNote } from '../lib/tool-output'
import type { DriftOutcome } from '../lib/drift-types'

// =============================================================================
// Constants
// =============================================================================

/** Repository root (this file lives in `scripts/`). */
const REPO_ROOT = join(import.meta.dir, '..', '..')

/**
 * The documentation trees this gate walks.
 *
 * A LIST since ADR-035: the manual now lives beside the code as well as on the
 * website — `*.docs.md` fragments and the cross-cutting articles under
 * `src/docs/`. The roots are declared once in `scripts/lib/docs-corpus.ts`,
 * because a gate that silently stopped walking half the corpus would report
 * exactly what a clean corpus reports. Internal `docs/` stays out of scope.
 */

/** Fence info strings whose bodies are parseable as a data document. */
const DATA_FENCE_LANGUAGES: ReadonlySet<string> = new Set(['yaml', 'yml', 'json'])

/** Fenced code block; group 1 is the info string, group 2 the body. */
const FENCE_RE = /```([^\n]*)\n([\s\S]*?)```/g

/** The app name injected into every synthetic shell. Must satisfy `NameSchema`. */
const SHELL_NAME = 'docs-fence'

/**
 * Floors below which extraction is treated as broken rather than as a clean run.
 *
 * Set well under the real counts so ordinary growth and ordinary pruning never
 * trip them, but a structural break does. Without these a classifier that stopped
 * recognising fences would report "no drift" over an empty set — the one failure
 * mode that cannot manifest as a finding.
 *
 * Measured on the in-binary manual: 234 doc files, 474 data fences, 322
 * decoded. The floors sit at roughly 80% of each.
 */
const MIN_EXPECTED_DOC_FILES = 190
const MIN_EXPECTED_FENCES = 380
const MIN_EXPECTED_DECODED = 260

/**
 * Fences whose top-level key collides with an AppSchema top-level key but means
 * something else at a different depth, keyed `<repo-relative source>|<path>`.
 *
 * Keyed by PATH, not by property, on purpose: `auth: { type: hmac, secret: … }`
 * in the webhook article is wrong at EVERY key, so a per-property exemption
 * would be whack-a-mole across three runs. One entry retires the whole node.
 *
 * The justification is data, not a comment, because the check verifies it: an
 * entry that no longer suppresses anything is reported as stale.
 */
/*
 * Empty today. The map stays: an exemption for a fragment under `src/` goes here, with its
 * justification as data.
 */
export const NOT_APP_CONFIG: ReadonlyMap<string, string> = new Map<string, string>([])

/** The scope limits echoed on every run (see the header block). */
const SCOPE_NOTES: readonly string[] = [
  '`ts`/`typescript` fences (reading one means evaluating TypeScript; the guide-config check that covered them left with the website)',
  'prose and property TABLES outside fences (the `tag` row at content-components.md:34 lived in a markdown table, not a fence)',
  'only the public prose scanned — src/**/*.docs.md, src/docs/** and the Agent Skills under ' +
    'src/skills/ (never their evals/; not internal docs/, ' +
    'README, src/templates/; the published website is generated from this manual in its own repository)',
  'semantics (a property that exists but behaves differently than described passes)',
  "anything inside a component's open `props` bag (ComponentPropsSchema is a Schema.Record by design)",
  'more mistakes than the decoder reports in one run (one finding per reported unknown property; re-run until clean)',
]

// =============================================================================
// Types
// =============================================================================

/** How a fence was placed — or why it was not. */
export type FenceClass =
  | 'full-app'
  | 'app-fragment'
  | 'components-array'
  | 'fields-array'
  | 'ref-bearing'
  | 'ambiguous'
  | 'unparseable'
  | 'unclassified'

/** The four classes this check hands to the decoder. */
const DECODED_CLASSES: ReadonlySet<FenceClass> = new Set<FenceClass>([
  'full-app',
  'app-fragment',
  'components-array',
  'fields-array',
])

/** One fence, located and classified. */
export interface Fence {
  /** Repo-relative markdown path. */
  readonly source: string
  /** 1-based line of the fence's opening ``` in the file. */
  readonly line: number
  /** The fence info string, lowercased (`yaml`, `json`, …). */
  readonly language: string
  /** The fence body, verbatim. */
  readonly body: string
}

/** A classified fence: the config to decode, and the shell prefix to strip. */
export interface Placement {
  readonly kind: FenceClass
  /** The object to hand `decodeAppConfigObject`. Absent for undecoded classes. */
  readonly config?: unknown
  /** Path prefix the shell introduced, stripped before reporting. */
  readonly pathPrefix?: string
}

/** One unrecognised property published in a config fence. */
export interface FenceFinding {
  readonly source: string
  /** 1-based line of the offending key, or of the fence when it cannot be located. */
  readonly line: number
  readonly kind: FenceClass
  /** The property name the docs published. */
  readonly property: string
  /** Fence-relative path (the synthetic shell prefix removed). */
  readonly path: string
  /** The allow-list key: `<source>|<path>`. */
  readonly key: string
  /** The decoder's own report, verbatim, with the shell prefix rewritten. */
  readonly report: readonly string[]
}

/** An allow-list entry that no longer suppresses anything. */
export interface StaleExemption {
  readonly key: string
  readonly reason: string
}

/** The per-class fence census, printed on every run. */
export type FenceCensus = Readonly<Record<FenceClass, number>>

const EMPTY_CENSUS: FenceCensus = {
  'full-app': 0,
  'app-fragment': 0,
  'components-array': 0,
  'fields-array': 0,
  'ref-bearing': 0,
  ambiguous: 0,
  unparseable: 0,
  unclassified: 0,
}

// =============================================================================
// Vocabulary — derived from AppSchema, never listed
// =============================================================================

/**
 * Strip refinements and transformations toward the ENCODED side. Pure.
 *
 * EFFECT 4 — a MODEL change, not a rename. v3 had `Refinement` /
 * `Transformation` NODES to recurse past; v4 keeps checks on `Base.checks` and
 * transformations on `Base.encoding` OF the node itself, so `toEncoded` reduces
 * the encoding chain to its encoded end in one call. The encoded side is the
 * right one here for the same reason as always: it is the shape a docs fence is
 * actually written in.
 */
const unwrapAst = (ast: SchemaAST.AST): SchemaAST.AST => SchemaAST.toEncoded(ast)

/**
 * Flatten a possibly-nested union into its leaf members, forcing `Schema.suspend`
 * on the way down (page components are recursive, so the component union sits
 * behind a thunk). Pure.
 */
const flattenMembers = (ast: SchemaAST.AST): readonly SchemaAST.AST[] => {
  const leaves: SchemaAST.AST[] = []
  const visit = (node: SchemaAST.AST): void => {
    let current = unwrapAst(node)
    if (SchemaAST.isSuspend(current)) {
      try {
        current = unwrapAst(current.thunk())
      } catch {
        return
      }
    }
    if (SchemaAST.isUnion(current)) {
      for (const member of current.types) visit(member)
      return
    }
    leaves.push(current)
  }
  visit(ast)
  return leaves
}

/** The AST of one named property of a `TypeLiteral`. Pure. */
const propertyAst = (ast: SchemaAST.AST, name: string): SchemaAST.AST | undefined => {
  for (const member of flattenMembers(ast)) {
    if (!SchemaAST.isObjects(member)) continue
    const property = member.propertySignatures.find((p) => String(p.name) === name)
    if (property !== undefined) return property.type
  }
  return undefined
}

/** The element AST of an array/tuple type. Pure. */
const elementAst = (ast: SchemaAST.AST): SchemaAST.AST | undefined => {
  for (const member of flattenMembers(ast)) {
    if (!SchemaAST.isArrays(member)) continue
    // EFFECT 4: `Arrays.rest` / `.elements` hold AST nodes directly; v3 wrapped
    // each in a `{ type }` element record.
    const rest = member.rest[0]
    if (rest !== undefined) return rest
    const first = member.elements[0]
    if (first !== undefined) return first
  }
  return undefined
}

/** Every string literal the `type` discriminant of a union's branches pins. Pure. */
const discriminantLiterals = (ast: SchemaAST.AST): ReadonlySet<string> => {
  const values = new Set<string>()
  for (const branch of flattenMembers(ast)) {
    if (!SchemaAST.isObjects(branch)) continue
    const discriminant = branch.propertySignatures.find((p) => String(p.name) === 'type')
    if (discriminant === undefined) continue
    for (const member of flattenMembers(discriminant.type)) {
      if (SchemaAST.isLiteral(member) && typeof member.literal === 'string') {
        values.add(member.literal)
      }
    }
  }
  return values
}

/** Everything the classifier needs, read off `AppSchema.ast`. */
export interface SchemaVocabulary {
  /** `AppSchema`'s own top-level property names. */
  readonly topLevelKeys: ReadonlySet<string>
  /** Every `pages[].components[]` discriminant literal. */
  readonly componentTypes: ReadonlySet<string>
  /** Every `tables[].fields[]` discriminant literal. */
  readonly fieldTypes: ReadonlySet<string>
  /**
   * Every `automations[].actions[]` discriminant literal.
   *
   * Derived purely to make the classifier ABSTAIN. There is no automation-step
   * shell — a bare action array cannot be placed without inventing a trigger —
   * but its vocabulary overlaps both of the others (`email`, `code`, `http`, …),
   * and without it an array of `{ name, type: email, operator: send, props }`
   * steps gets placed as `tables[].fields[]` and its perfectly valid `operator`
   * reported as an unknown FIELD property. That is not a missed finding, it is
   * an invented one.
   */
  readonly actionTypes: ReadonlySet<string>
}

/**
 * Derive the classifier's vocabulary from the live `AppSchema`.
 *
 * THROWS when any of the three sets comes back implausibly small. Each miss here
 * becomes a fence the classifier silently declines to decode, which is invisible
 * — the check would simply cover less and still report green. Pure apart from
 * reading the imported schema.
 */
export const loadSchemaVocabulary = (): SchemaVocabulary => {
  const root = unwrapAst(AppSchema.ast)
  if (!SchemaAST.isObjects(root)) {
    throw new Error(
      'AppSchema no longer unwraps to a TypeLiteral, so its top-level keys cannot be read. ' +
        'Update loadSchemaVocabulary in scripts/drift/check-docs-config-fences.ts. NOTHING is ' +
        'classified until this is fixed.'
    )
  }
  const topLevelKeys = new Set(root.propertySignatures.map((p) => String(p.name)))

  const pagesAst = propertyAst(AppSchema.ast, 'pages')
  const pageAst = pagesAst === undefined ? undefined : elementAst(pagesAst)
  const componentsAst = pageAst === undefined ? undefined : propertyAst(pageAst, 'components')
  const componentAst = componentsAst === undefined ? undefined : elementAst(componentsAst)
  const componentTypes =
    componentAst === undefined ? new Set<string>() : discriminantLiterals(componentAst)

  const tablesAst = propertyAst(AppSchema.ast, 'tables')
  const tableAst = tablesAst === undefined ? undefined : elementAst(tablesAst)
  const fieldsAst = tableAst === undefined ? undefined : propertyAst(tableAst, 'fields')
  const fieldAst = fieldsAst === undefined ? undefined : elementAst(fieldsAst)
  const fieldTypes = fieldAst === undefined ? new Set<string>() : discriminantLiterals(fieldAst)

  const automationsAst = propertyAst(AppSchema.ast, 'automations')
  const automationAst = automationsAst === undefined ? undefined : elementAst(automationsAst)
  const actionsAst = automationAst === undefined ? undefined : propertyAst(automationAst, 'actions')
  const actionAst = actionsAst === undefined ? undefined : elementAst(actionsAst)
  const actionTypes = actionAst === undefined ? new Set<string>() : discriminantLiterals(actionAst)

  // Floors, not assertions of taste: a shrunken vocabulary does not produce a
  // wrong finding, it produces SILENCE — fences quietly stop being classified
  // and the check keeps reporting green over a smaller and smaller corpus.
  if (topLevelKeys.size < 15) {
    throw new Error(
      `read only ${topLevelKeys.size} top-level AppSchema key(s) (expected at least 15). ` +
        'Update loadSchemaVocabulary in scripts/drift/check-docs-config-fences.ts.'
    )
  }
  if (componentTypes.size < 60) {
    throw new Error(
      `derived only ${componentTypes.size} component type literal(s) from ` +
        'pages[].components[] (expected at least 60). Every miss is a fence this check ' +
        'silently stops decoding. Update loadSchemaVocabulary in ' +
        'scripts/drift/check-docs-config-fences.ts.'
    )
  }
  if (fieldTypes.size < 35) {
    throw new Error(
      `derived only ${fieldTypes.size} field type literal(s) from tables[].fields[] ` +
        '(expected at least 35). Update loadSchemaVocabulary in ' +
        'scripts/drift/check-docs-config-fences.ts.'
    )
  }
  // This floor is the opposite kind: the action vocabulary exists only to make
  // the classifier ABSTAIN, so a shrunken one produces INVENTED findings against
  // real automation steps, not silence.
  if (actionTypes.size < 8) {
    throw new Error(
      `derived only ${actionTypes.size} action type literal(s) from automations[].actions[] ` +
        '(expected at least 8). Without them an array of automation steps gets placed as ' +
        'table fields and its valid keys reported as unknown FIELD properties — an invented ' +
        'finding, not a missed one. Update loadSchemaVocabulary in ' +
        'scripts/drift/check-docs-config-fences.ts.'
    )
  }

  return { topLevelKeys, componentTypes, fieldTypes, actionTypes }
}

// =============================================================================
// Fence extraction (pure)
// =============================================================================

/**
 * Every `yaml` / `yml` / `json` fence in one markdown document, with the 1-based
 * line of its opening delimiter. Pure.
 */
export const extractFences = (source: string, markdown: string): readonly Fence[] => {
  const fences: Fence[] = []
  for (const match of markdown.matchAll(FENCE_RE)) {
    const language = (match[1] ?? '').trim().split(/\s+/)[0]?.toLowerCase() ?? ''
    if (!DATA_FENCE_LANGUAGES.has(language)) continue
    const line = markdown.slice(0, match.index).split('\n').length
    fences.push({ source, line, language, body: match[2] ?? '' })
  }
  return fences
}

/** `true` when a parsed document carries a `$ref` key anywhere in its tree. Pure. */
export const containsRef = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(containsRef)
  if (value === null || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return '$ref' in record || Object.values(record).some(containsRef)
}

// =============================================================================
// Classification (pure)
// =============================================================================

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** The `type` value of an array element, when it has a string one. Pure. */
const elementType = (value: unknown): string | undefined => {
  if (!isPlainObject(value)) return undefined
  const { type } = value
  return typeof type === 'string' ? type : undefined
}

/**
 * Place one parsed fence at a schema position, or explain why it cannot be.
 *
 * Order matters. `ref-bearing` is tested FIRST because a `$ref` fence is
 * otherwise a perfectly well-formed `tables:` fragment whose `$ref` key the
 * decoder would report as unknown — a confident accusation against a real,
 * documented feature (`src/infrastructure/config/ref-resolver.ts` resolves it
 * before the decode ever runs, against files this check does not have).
 *
 * An array is placed only when EXACTLY ONE of the three element vocabularies
 * accepts every element's `type`. The three overlap heavily — `code`, `button`,
 * `checkbox` and `progress` are both a component and a field type; `email`,
 * `code` and `http` are also action types — so a bare array is frequently
 * placeable two ways, and a coin flip that reports is worse than one that
 * abstains: the report would name a real property as unknown at a position the
 * author never wrote. That is not a missed finding, it is an invented one, and
 * this check is worth nothing if it produces those.
 *
 * The action vocabulary has no shell (a bare step array cannot be placed without
 * inventing a trigger), so a unanimous action match is `unclassified`, never
 * decoded. It is derived purely so the classifier knows when to keep quiet. Pure.
 */
export const classifyFence = (parsed: unknown, vocabulary: SchemaVocabulary): Placement => {
  if (containsRef(parsed)) return { kind: 'ref-bearing' }

  if (isPlainObject(parsed)) {
    const keys = Object.keys(parsed)
    if (keys.length === 0 || !keys.every((key) => vocabulary.topLevelKeys.has(key))) {
      return { kind: 'unclassified' }
    }
    return 'name' in parsed
      ? { kind: 'full-app', config: parsed, pathPrefix: '' }
      : { kind: 'app-fragment', config: { name: SHELL_NAME, ...parsed }, pathPrefix: '' }
  }

  if (Array.isArray(parsed) && parsed.length > 0) {
    const types = parsed.map(elementType)
    if (types.some((type) => type === undefined)) return { kind: 'unclassified' }
    const names = types as readonly string[]

    const matches: readonly ('components-array' | 'fields-array' | 'actions')[] = [
      ...(names.every((type) => vocabulary.componentTypes.has(type))
        ? (['components-array'] as const)
        : []),
      // A field always carries a `name`; requiring it keeps an unnamed array of
      // `{ type: code }` blocks out of the table-field position.
      ...(names.every((type) => vocabulary.fieldTypes.has(type)) &&
      parsed.every((element) => isPlainObject(element) && 'name' in element)
        ? (['fields-array'] as const)
        : []),
      ...(names.every((type) => vocabulary.actionTypes.has(type)) ? (['actions'] as const) : []),
    ]

    if (matches.length > 1) return { kind: 'ambiguous' }
    if (matches[0] === 'components-array') {
      return {
        kind: 'components-array',
        config: {
          name: SHELL_NAME,
          pages: [{ name: SHELL_NAME, path: '/', components: parsed }],
        },
        pathPrefix: 'pages[0].components',
      }
    }
    if (matches[0] === 'fields-array') {
      return {
        kind: 'fields-array',
        config: { name: SHELL_NAME, tables: [{ name: SHELL_NAME, fields: parsed }] },
        pathPrefix: 'tables[0].fields',
      }
    }
  }

  return { kind: 'unclassified' }
}

// =============================================================================
// Decoding one fence
// =============================================================================

/**
 * The two anchor lines `formatExcessPropertyReport` emits, and which this file
 * parses back out to recover the property name and its path.
 *
 * Re-parsing formatted output is a real coupling, so it is ASSERTED rather than
 * assumed: {@link runCanary} pushes the historical `tag:` defect through the
 * whole pipeline and fails loudly if either shape stops matching. Without that,
 * a change to the reporter's wording would silently turn every finding into a
 * non-finding and this check would go green over a broken corpus.
 */
const UNKNOWN_PROPERTY_RE = /^ {2}Unknown property '([^']+)'/
const AT_PATH_RE = /^ {4}at (\S+)/

/**
 * The 1-based line, within a fence body, that most plausibly carries `key`.
 *
 * Best-effort and deliberately so: the decoder reports a path, not a source
 * position, and a YAML fragment can repeat a key at several depths. A wrong
 * guess costs the reader one glance; no guess costs them a scan of the whole
 * fence. Returns `undefined` when the key does not appear as a mapping key. Pure.
 */
export const locateKeyLine = (body: string, key: string): number | undefined => {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`^\\s*-?\\s*["']?${escaped}["']?\\s*:`)
  const lines = body.split('\n')
  const index = lines.findIndex((line) => pattern.test(line))
  return index === -1 ? undefined : index + 1
}

/**
 * Split a decoder report into its issue blocks. A block opens at a line with
 * exactly two leading spaces (`  Unknown property …`, `  Missing key …`) and
 * owns the deeper-indented lines after it (`    at …`, `    Accepted here: …`).
 * Lines before the first opener (none, today) are dropped. Pure.
 */
export const splitReportBlocks = (errors: readonly string[]): readonly (readonly string[])[] => {
  const blocks: string[][] = []
  for (const line of errors) {
    if (/^ {2}\S/.test(line)) blocks.push([line])
    else blocks.at(-1)?.push(line)
  }
  return blocks
}

/**
 * Decode one placed fence, returning one finding per property NAME the decoder
 * rejected, in report order.
 *
 * Every other decode failure is deliberately NOT a finding. A fragment is
 * usually incomplete — a `pages:` example that omits the required `path`, a
 * `tables:` entry with no `fields` — and those are `Missing` issues, not
 * misinformation. Reporting them would bury the one class this check exists for
 * under hundreds of "your fragment is a fragment" complaints, and a check people
 * learn to skip is worse than none.
 */
export const decodeFenceFindings = (
  fence: Fence,
  placement: Placement
): readonly FenceFinding[] => {
  if (placement.config === undefined) return []

  const result = decodeAppConfigObject(placement.config)
  if (result.valid) return []

  return splitReportBlocks(result.errors).flatMap((block) => {
    const finding = findingFromBlock(fence, placement, block)
    return finding === undefined ? [] : [finding]
  })
}

/** The first finding of a fence, or `undefined` — what the canary pins. */
export const decodeFence = (fence: Fence, placement: Placement): FenceFinding | undefined =>
  decodeFenceFindings(fence, placement)[0]

/** One `Unknown property` report block, as a finding anchored on the article. */
const findingFromBlock = (
  fence: Fence,
  placement: Placement,
  block: readonly string[]
): FenceFinding | undefined => {
  const property = UNKNOWN_PROPERTY_RE.exec(block[0] ?? '')?.[1]
  if (property === undefined) return undefined

  const rawPath = block.map((line) => AT_PATH_RE.exec(line)?.[1]).find((p) => p !== undefined)
  const prefix = placement.pathPrefix ?? ''
  const path =
    prefix !== '' && rawPath !== undefined && rawPath.startsWith(prefix)
      ? rawPath.slice(prefix.length) || '<fence root>'
      : (rawPath ?? '<unknown>')

  const keyLine = locateKeyLine(fence.body, property)

  return {
    source: fence.source,
    // `fence.line` is the ``` delimiter; +keyLine lands on the key itself.
    line: keyLine === undefined ? fence.line : fence.line + keyLine,
    kind: placement.kind,
    property,
    path,
    key: `${fence.source}|${path}`,
    report: prefix === '' ? block : block.map((line) => line.replace(` at ${prefix}`, ' at ')),
  }
}

// =============================================================================
// Stale-exemption detection (pure)
// =============================================================================

/**
 * Allow-list entries that no longer suppress anything.
 *
 * A stale exemption is the same defect one level up — a maintained line nothing
 * consults — and worse here than elsewhere: an exemption keyed on a path retires
 * a whole node, so one left behind after a doc rewrite silently un-checks
 * whatever moved in. Pure.
 */
export const findStaleExemptions = (
  exemptions: ReadonlyMap<string, string>,
  suppressed: ReadonlySet<string>,
  scannedSources: ReadonlySet<string>
): readonly StaleExemption[] => {
  const stale: StaleExemption[] = []
  for (const key of exemptions.keys()) {
    if (suppressed.has(key)) continue
    const source = key.split('|')[0] ?? ''
    stale.push({
      key,
      reason: scannedSources.has(source)
        ? 'suppressed nothing on this run — the fence was fixed, moved, or reshaped, so the exemption now silently un-checks whatever took its place. Delete the entry.'
        : `names '${source}', which is not among the scanned docs (renamed or deleted). Delete the entry.`,
    })
  }
  return stale
}

// =============================================================================
// Report (pure)
// =============================================================================

/** Format the findings report. Pure. */
export const formatFindings = (
  findings: readonly FenceFinding[],
  stale: readonly StaleExemption[]
): string => {
  if (findings.length === 0 && stale.length === 0) {
    return 'Every decodable published config fence decodes against AppSchema (no drift).'
  }

  const lines: string[] = []

  if (findings.length > 0) {
    const sources = new Set(findings.map((f) => f.source))
    lines.push(
      `Published config fences carrying a property AppSchema rejects: ${findings.length} in ${sources.size} file(s).`,
      '',
      'Each of these publishes a config example a reader can copy. Since the',
      'strict-boot flip, an unrecognised property does not degrade — it refuses to',
      'boot. Fix the docs to name the property the schema declares (the decoder',
      'prints the accepted set), or delete the example if the capability is gone.',
      '',
      'Both locales sit at 1:1 parity, so a finding in one is almost always a',
      'finding in the other — fix the pair.',
      '',
      'Each unknown property the decoder reports is its own finding below. The',
      'decoder decides how many it reports per run, so re-run after fixing until clean.',
      ''
    )
    for (const finding of findings) {
      lines.push(`  ${finding.source}:${finding.line}   [${finding.kind}]`)
      for (const line of finding.report) lines.push(`  ${line}`)
      lines.push('')
    }
    lines.push(
      'If the fence is NOT app config at that position — a webhook auth block, an',
      'automation step array, an API response — add its `source|path` key to',
      'NOT_APP_CONFIG in scripts/drift/check-docs-config-fences.ts WITH a justification.',
      'List the keys: bun run scripts/drift/check-docs-config-fences.ts --list',
      ''
    )
  }

  if (stale.length > 0) {
    lines.push(
      `  STALE NOT_APP_CONFIG ENTRIES (${stale.length}) — an exemption that suppresses`,
      '  nothing is a maintained line nothing consults, and this one retires a whole',
      '  node, so it silently un-checks whatever moved in.',
      '',
      ...stale.map((entry) => `    -> ${entry.key}  ${entry.reason}`),
      ''
    )
  }

  lines.push('  Re-run: bun run scripts/drift/check-docs-config-fences.ts')
  return lines.join('\n').trimEnd()
}

// =============================================================================
// The canary
// =============================================================================

/**
 * The historical defect, in the two fence shapes that published it.
 *
 * `tag:` on a `text` component is what sat in 24 places across 10 articles for
 * months. It appeared both as a keyed fragment (`components:` …) and as a bare
 * array, which are the two placements this classifier has to get right — so both
 * are exercised, with the path each one must report.
 *
 * Note the fragment's expected path is `components[0]`, NOT
 * `pages[0].components[0]`: a top-level `components:` key is `AppSchema.components`
 * (the reusable-template list), whose elements are the SAME component union with
 * `name` promoted to required. The property names validated are therefore
 * identical, and the path stays the one the author actually wrote.
 */
const CANARY_CASES: readonly {
  readonly label: string
  readonly body: string
  readonly kind: FenceClass
  readonly path: string
}[] = [
  {
    label: 'keyed `components:` fragment',
    body: 'components:\n  - type: text\n    tag: h1\n    content: Getting Started\n',
    kind: 'app-fragment',
    path: 'components[0]',
  },
  {
    label: 'bare component array',
    body: '- type: text\n  tag: h1\n  content: Getting Started\n',
    kind: 'components-array',
    path: '[0]',
  },
]

/**
 * Push the historical defect through the whole pipeline before scanning anything.
 *
 * This is the guard against the failure mode that cannot manifest as a finding.
 * If the reporter's line shapes change, if `decodeAppConfigObject` stops erroring
 * on excess properties, or if the classifier stops placing fragments, every
 * finding silently becomes a non-finding and the check reports green over a
 * corpus it is no longer reading. THROWS rather than returns, so
 * `check-drift.ts`'s `runOne` surfaces it as a loud failed check.
 */
export const runCanary = (vocabulary: SchemaVocabulary): void => {
  for (const canary of CANARY_CASES) {
    const placement = classifyFence(Bun.YAML.parse(canary.body), vocabulary)

    if (placement.kind !== canary.kind) {
      throw new Error(
        `canary (${canary.label}): classified as '${placement.kind}', not '${canary.kind}'. ` +
          'The classifier no longer places the shape that carried the historical `tag:` defect, ' +
          'so this check is reading a smaller corpus than it reports. Fix classifyFence in ' +
          'scripts/drift/check-docs-config-fences.ts.'
      )
    }

    const finding = decodeFence(
      { source: '<canary>', line: 1, language: 'yaml', body: canary.body },
      placement
    )

    if (finding === undefined) {
      throw new Error(
        `canary (${canary.label}): \`type: text\` + \`tag: h1\` decoded WITHOUT an ` +
          'unknown-property finding. Either AppSchema now accepts `tag` on a text component (in ' +
          'which case delete this canary and pick another historical defect), or ' +
          'decodeAppConfigObject stopped rejecting excess properties, or the report line shapes ' +
          'this file parses (UNKNOWN_PROPERTY_RE / AT_PATH_RE) no longer match ' +
          'formatExcessPropertyReport. In every case EVERY finding has silently become a ' +
          'non-finding.'
      )
    }
    if (finding.property !== 'tag') {
      throw new Error(
        `canary (${canary.label}): expected the finding to name 'tag', got ` +
          `'${finding.property}'. UNKNOWN_PROPERTY_RE in scripts/drift/check-docs-config-fences.ts no ` +
          'longer matches formatExcessPropertyReport.'
      )
    }
    if (finding.path !== canary.path) {
      throw new Error(
        `canary (${canary.label}): expected the path '${canary.path}', got '${finding.path}'. ` +
          'AT_PATH_RE no longer matches formatExcessPropertyReport, or a shell prefix changed, ' +
          'so every reported path is wrong and every NOT_APP_CONFIG key is keyed on a path that ' +
          'can never be produced.'
      )
    }
  }
}

// =============================================================================
// Filesystem shell
// =============================================================================

/** Every published-docs `.md` file, repo-relative and sorted. */
export const collectDocFiles = async (
  roots: readonly string[] = DOCS_ROOTS
): Promise<readonly string[]> => collectPublicProseCorpus(roots)

/** Everything one scan produced. */
export interface ScanResult {
  readonly files: readonly string[]
  readonly census: FenceCensus
  readonly fenceCount: number
  readonly decodedCount: number
  readonly findings: readonly FenceFinding[]
  readonly suppressed: ReadonlySet<string>
}

/**
 * Classify and decode every published data fence.
 *
 * THROWS when the file count, the fence count or the decoded count falls under
 * its floor: each is a silent-coverage-loss failure, not a finding.
 */
export const scanDocs = async (vocabulary: SchemaVocabulary): Promise<ScanResult> => {
  const files = await collectDocFiles()
  const census: Record<FenceClass, number> = { ...EMPTY_CENSUS }
  const findings: FenceFinding[] = []
  const suppressed = new Set<string>()
  let fenceCount = 0
  let decodedCount = 0

  for (const source of files) {
    const markdown = await readFile(join(REPO_ROOT, source), 'utf8')
    for (const fence of extractFences(source, markdown)) {
      fenceCount += 1

      let parsed: unknown
      try {
        parsed = fence.language === 'json' ? JSON.parse(fence.body) : Bun.YAML.parse(fence.body)
      } catch {
        census.unparseable += 1
        continue
      }

      const placement = classifyFence(parsed, vocabulary)
      census[placement.kind] += 1
      if (!DECODED_CLASSES.has(placement.kind)) continue
      decodedCount += 1

      for (const finding of decodeFenceFindings(fence, placement)) {
        if (NOT_APP_CONFIG.has(finding.key)) {
          suppressed.add(finding.key)
          continue
        }
        findings.push(finding)
      }
    }
  }

  assertFloors([
    {
      check: 'check-docs-config-fences',
      name: 'manual doc file(s) under src/',
      actual: files.length,
      min: MIN_EXPECTED_DOC_FILES,
      why:
        'That is a broken walk, not a docs tree that shrank — reporting green over it would ' +
        'claim the published config surface is verified when most of it was never read.',
    },
    {
      check: 'check-docs-config-fences',
      name: `data fence(s) extracted from ${files.length} doc(s)`,
      actual: fenceCount,
      min: MIN_EXPECTED_FENCES,
      why:
        'FENCE_RE or DATA_FENCE_LANGUAGES no longer match the published corpus. A classifier ' +
        'reporting "no drift" over an empty set is the one failure mode that cannot manifest ' +
        'as a finding.',
    },
    {
      check: 'check-docs-config-fences',
      name: `of ${fenceCount} fence(s) placed at a schema position`,
      actual: decodedCount,
      min: MIN_EXPECTED_DECODED,
      why:
        'classifyFence stopped recognising shapes it used to place, so this check is silently ' +
        'reading a smaller corpus while still reporting green.',
    },
  ])

  return { files, census, fenceCount, decodedCount, findings, suppressed }
}

// =============================================================================
// Entry points
// =============================================================================

/**
 * Run the docs config-fence drift check and return a structured outcome.
 * Consumed by the `check-drift.ts` orchestrator.
 */
export const runDocsConfigFenceDrift = async (): Promise<DriftOutcome> => {
  const vocabulary = loadSchemaVocabulary()
  runCanary(vocabulary)

  const scan = await scanDocs(vocabulary)
  const stale = findStaleExemptions(NOT_APP_CONFIG, scan.suppressed, new Set(scan.files))
  const pairings = await scanLoopbackPairings(REPO_ROOT, scan.files) // a public port + loopback BASE_URL

  // Scope on EVERY run, from HERE: the orchestrator never runs the `import.meta.main`
  // shim. The per-class census is the honest part — the fences NOT decoded, which a
  // silent pass would otherwise report as "the published config surface is verified".
  const undecoded = scan.fenceCount - scan.decodedCount
  scopeNote(
    'docs-config-fences',
    `  Docs Config Fence Drift scope — ${scan.decodedCount} of ${scan.fenceCount} data fence(s) ` +
      `in ${scan.files.length} published doc(s) decoded through decodeAppConfigObject ` +
      `(full-app ${scan.census['full-app']}, app-fragment ${scan.census['app-fragment']}, ` +
      `components-array ${scan.census['components-array']}, fields-array ${scan.census['fields-array']}); ` +
      `${undecoded} NOT decoded (unclassified ${scan.census.unclassified}, ` +
      `unparseable ${scan.census.unparseable}, ref-bearing ${scan.census['ref-bearing']}, ` +
      `ambiguous ${scan.census.ambiguous}); ${scan.suppressed.size} of ${NOT_APP_CONFIG.size} ` +
      `NOT_APP_CONFIG exemption(s) applied; not covered: ${SCOPE_NOTES.join('; ')}.`
  )

  const report = [formatFindings(scan.findings, stale), formatLoopbackPairings(pairings)]
  return {
    ok: scan.findings.length + stale.length + pairings.length === 0,
    report: report.join('\n\n').trimEnd(),
  }
}

const main = async (): Promise<void> => {
  const quiet = process.argv.includes('--quiet')
  const list = process.argv.includes('--list')
  const classes = process.argv.includes('--classes')

  const vocabulary = loadSchemaVocabulary()
  runCanary(vocabulary)
  const scan = await scanDocs(vocabulary)

  if (classes) {
    console.log(`Published docs: ${scan.files.length} file(s), ${scan.fenceCount} data fence(s).`)
    for (const [kind, count] of Object.entries(scan.census)) {
      console.log(`  ${String(count).padStart(4)}  ${kind}`)
    }
    console.log('')
    console.log(
      `Component type vocabulary: ${vocabulary.componentTypes.size}; ` +
        `field type vocabulary: ${vocabulary.fieldTypes.size}; ` +
        `AppSchema top-level keys: ${vocabulary.topLevelKeys.size}.`
    )
    process.exit(0)
  }

  if (list) {
    for (const finding of scan.findings) console.log(finding.key)
    process.exit(scan.findings.length === 0 ? 0 : 1)
  }

  const stale = findStaleExemptions(NOT_APP_CONFIG, scan.suppressed, new Set(scan.files))
  const pairings = await scanLoopbackPairings(REPO_ROOT, scan.files)
  const report = [formatFindings(scan.findings, stale), formatLoopbackPairings(pairings)]
  if (scan.findings.length + stale.length + pairings.length > 0) {
    printStderr(report.join('\n\n').trimEnd())
    process.exit(1)
  }

  if (!quiet) {
    console.log(report.join('\n\n').trimEnd())
    console.log(
      `Decoded ${scan.decodedCount} of ${scan.fenceCount} data fence(s) in ${scan.files.length} doc(s).`
    )
    scopeNote('docs-config-fences', `Not covered: ${SCOPE_NOTES.join('; ')}.`)
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-docs-config-fences failed: ${message}`)
    process.exit(2)
  })
}
