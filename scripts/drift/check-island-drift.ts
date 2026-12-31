#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Island Drift Checker
 *
 * The island half of the renderer/registry drift family — the gap
 * `check-component-renderer-drift.ts` names in its own `SCOPE_NOTES` and does
 * not cover. Two directions of ONE defect: a `data-island` marker and the
 * `ISLANDS` registry that do not agree on whether the other exists. Plus a third
 * direction one layer up, at the bundle gate (see below).
 *
 *   marker -> island   a renderer emits `data-island="x"` for an `x` absent
 *                      from `ISLANDS`. `mountIslandsWithin`
 *                      (src/presentation/islands/island-client.tsx) skips any
 *                      marker whose name is not `in ISLANDS`, so the SSR
 *                      skeleton renders, the page looks plausible, and the
 *                      interactive component never appears. Nothing is red.
 *   island -> marker   an `ISLANDS` key nothing emits: a lazy import, a chunk
 *                      in the bundle, a maintained component that no rendered
 *                      page can ever mount.
 *   type   -> island   an `ISLAND_COMPONENT_TYPES` member resolving to no
 *                      `ISLANDS` key. That set
 *                      (src/presentation/render/registry/island-component-types.ts)
 *                      is the BUNDLE GATE, read by `render-page` to decide
 *                      whether to BUILD the island bundle and by `DynamicPage`
 *                      to decide whether to inject
 *                      `<script src="/assets/islands/…">`. A member with no
 *                      island makes every page carrying that type pay for a
 *                      hydration script that mounts nothing.
 *
 * THE GATE DIRECTION IS ASYMMETRIC, AND DELIBERATELY SO
 * ----------------------------------------------------
 * Only `ISLAND_COMPONENT_TYPES ⊆ ISLANDS` is asserted. The reverse is NOT a
 * finding: the gate covers top-level component TYPES only, while `ISLANDS` also
 * registers nested, enhancement and chrome islands (`sidebar-*`, `admin-spa-nav`,
 * `presence-indicator`) that no `type:` literal names. The harmful reverse case —
 * a top-level island type absent from the gate, so the script tag is never
 * injected and the SSR skeleton sits there forever — is real, but it is NOT
 * decidable from these two sets, and it stays in `SCOPE_NOTES`. The two sets also
 * speak two vocabularies; `TYPE_TO_ISLAND_KEY` (./lib/island-bundle-gate.ts) carries that rule.
 *
 * Runs inside the `scripts/quality/check-drift.ts` orchestrator (adjacent to Component
 * Renderer Drift — same false-green family, one layer down), and standalone via
 * `bun run scripts/drift/check-island-drift.ts`.
 *
 * WHY THIS PARSES BOTH SIDES INSTEAD OF IMPORTING `ISLANDS`
 * --------------------------------------------------------
 * `check-component-renderer-drift.ts` imports `COMPONENT_REGISTRY`; this check
 * cannot import `ISLANDS`, and the difference is not a preference.
 *
 * `import { ISLANDS } from '@/presentation/islands/island-registry'` THROWS:
 *
 *     ReferenceError: document is not defined
 *       at src/presentation/islands/island-client.tsx:227
 *
 * The registry eagerly imports `AdminSpaNavIsland` (island-registry.ts:12), which
 * reaches `navigation/spa-nav-swap.ts` and thence `island-client.tsx`, whose MODULE
 * BODY reads `document.readyState`. Shimming `globalThis.document` would be worse
 * than the error: the shim makes the module body *succeed*, which executes
 * `mountIslandsWithin()` at import time. `check-drift.ts:255` runs every pure-read
 * check CONCURRENTLY IN ONE BUN PROCESS, so that global pollution would leak into
 * sibling checks — trading a loud failure for a quiet, cross-check one.
 *
 * Parsing is defensible here for the reason importing was defensible there: **parse
 * when the literal is complete, import when it is aggregated.** `COMPONENT_REGISTRY` is
 * eight object spreads deep, so only the runtime knows its keys. `ISLANDS` is ONE flat
 * object literal with zero spreads and zero computed keys — a walk cannot miss a key.
 * That precondition is not assumed, it is ASSERTED: a spread, a computed key, or an
 * unreadable property THROWS. The moment the registry stops being a complete literal,
 * this check fails loudly rather than reporting a shrunken key set as drift.
 *
 * THE EMITTER SIDE RESOLVES SYNTACTICALLY, WITH ZERO HAND-LISTING
 * --------------------------------------------------------------
 * Every `data-island` site in `src/` is statically readable, including the four
 * that look computed:
 *
 *   social-components.tsx      `islandProps ? 'comments' : undefined`
 *   social-components.tsx      `islandProps ? 'comment-count' : undefined`
 *   ai-chat-component.tsx      `disabled ? undefined : 'ai-chat'`
 *   island-editor-components.tsx  `data-island={island}`, `island: EditorIsland`,
 *                              a closed same-file union of four string literals
 *
 * So the walk handles: string/template literals, `JsxExpression` / parenthesis /
 * `as` / non-null unwrapping, conditionals (the UNION of both branches), `??` and
 * `||`, `undefined` (resolves to no name — a marker deliberately not emitted),
 * same-file `const x = 'lit'`, and same-file type-alias unions reached through a
 * binding's type annotation.
 *
 * Three matching rules, deliberately asymmetric:
 *
 *   1. A **JSX attribute** named exactly `data-island` is a STRUCTURAL emitter: it
 *      must resolve, or the site is unresolved.
 *   2. An **object-literal property** keyed exactly `data-island` is likewise
 *      structural. An authored preset page mounts an island this way, through
 *      `props: { 'data-island': … }`.
 *   3. A **raw string literal** is scanned for `data-island="name"` and is
 *      ADDITIVE ONLY — never unresolved. `low-data-mode.ts:151` injects its
 *      sentinel as raw HTML, so the names must be read; but a string mentioning
 *      `data-island` is far more often a SELECTOR (`'[data-island]'`), a replace
 *      pattern, or a regex source. Treating those as unresolved emitters would
 *      make the check throw on its own false positives.
 *
 * The attribute name is matched EXACTLY. `data-island-props`, `data-island-ready`
 * and `data-island-mounted` are different attributes; reading them as emitters
 * would invent island names out of prop payloads.
 *
 * `*.test.ts(x)` files are excluded. A fixture string is not a shipped emitter,
 * and letting one count would let a test "prove" an island is reachable.
 *
 * WHY `unresolvedSites > 0` THROWS RATHER THAN REPORTS
 * ---------------------------------------------------
 * The analogue of the `branchesWithoutDiscriminant` guard in
 * `check-component-renderer-drift.ts:527`. An emitter this walk cannot read is an
 * island name it can never flag — and worse, a silently-dropped emitter turns a
 * live island into a false "orphaned key" finding, which reads as an invitation
 * to delete working code. Fail loudly instead.
 *
 * FLOORS
 * ------
 * `MIN_EXPECTED_EMITTER_SITES` is the important one. If the JSX matcher breaks,
 * the emitter set empties and every island becomes "orphaned" — the check would
 * report that every island is dead code.
 *
 * WHAT IT DELIBERATELY DOES **NOT** CHECK (echoed by `log()` on every run, so a
 * green result is never mistaken for "islands are verified"):
 *   1. **Config-authored island names.** A page component may carry
 *      `props: { 'data-island': 'x' }` straight from an app config — the
 *      `hasDataIslandProp` path at `render-page.tsx:471` /
 *      `page-island-detection.ts:50`. Those names live in an operator's config and in
 *      user data, not in `src/`, and are invisible here.
 *   2. **The OTHER direction of the bundle gate.** The `⊆` direction is checked
 *      (above). Its converse is not: a registered, emitted island whose
 *      top-level component type is MISSING from `ISLAND_COMPONENT_TYPES` never
 *      gets its script tag and never hydrates — but because the gate is
 *      legitimately a smaller subset, "absent from the gate" is the normal state
 *      of most `ISLANDS` keys and carries no signal on its own.
 *   3. **Reachability.** An emitted marker inside a renderer no page composes is
 *      as dead as an unemitted one.
 *   4. **Behaviour and props agreement.** A marker whose `data-island-props`
 *      payload does not match what the island destructures passes here.
 *   5. **Cross-file identifier resolution.** Names are resolved within one file;
 *      an emitter reading a name imported from another module would be unresolved
 *      (and therefore throw, not silently pass).
 *
 * Usage:
 *   bun run scripts/drift/check-island-drift.ts [--quiet] [--list]
 *
 * Options:
 *   --quiet  suppress the success line (drift still prints)
 *   --list   print the registry keys and emitted names, sorted, and exit
 *
 * Exit codes: 0 both directions agree, 1 drift, 2 unexpected error.
 */

import { readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { asTypeScriptModule, collectHandWrittenSources } from '../lib/drift/console-config-json'
import { assertFloor } from '../lib/drift/floors'
import {
  COMPONENT_TYPES_NAME,
  findGateFindings,
  findStaleGateEntries,
  loadComponentTypes,
  TYPE_TO_ISLAND_KEY,
} from '../lib/island-bundle-gate'
import { scopeNote } from '../lib/tool-output'
import { parseModule } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'
import type { GateSplit } from '../lib/island-bundle-gate'

// =============================================================================
// Constants
// =============================================================================

/** Repository root (this file lives in `scripts/`). */
const REPO_ROOT = join(import.meta.dir, '..', '..')

/** The registry source — parsed, never imported (see the header). */
const REGISTRY_FILE = join(REPO_ROOT, 'src/presentation/islands/island-registry.ts')

/** The tree scanned for emitters. */
const SOURCE_ROOT = join(REPO_ROOT, 'src')

/** The exported binding this check reads out of {@link REGISTRY_FILE}. */
const REGISTRY_NAME = 'ISLANDS'

/**
 * The attribute that marks an island host. Matched EXACTLY — `data-island-props`,
 * `-ready` and `-mounted` are different attributes carrying payloads and state,
 * not island names.
 */
const MARKER_ATTR = 'data-island'

/** `data-island="name"` inside a raw HTML string literal. */
const RAW_MARKER_RE = /data-island="([a-z][\w-]*)"/g

/**
 * Floors below which extraction is treated as broken rather than as a finding.
 *
 * Set well under the real counts so ordinary growth and ordinary pruning never trip
 * them, but a structural break does: about 20% under the registry keys, the emitted
 * names, the gate types and the HAND-WRITTEN emitter sites. Re-derive them with:
 *
 *     bun run scripts/drift/check-island-drift.ts --list
 *
 * `MIN_EXPECTED_EMITTER_SITES` is the load-bearing one: a broken JSX matcher
 * empties the emitter set and turns every island into an "orphan", i.e. a report
 * claiming every island in the registry is dead code.
 *
 * The gate side has a fourth floor, `MIN_EXPECTED_COMPONENT_TYPES`, which lives
 * with the rest of that concern in `./lib/island-bundle-gate.ts`.
 */
const MIN_EXPECTED_ISLAND_KEYS = 58
const MIN_EXPECTED_EMITTER_SITES = 73
const MIN_EXPECTED_EMITTED_NAMES = 58

/**
 * `ISLANDS` keys that are legitimately mounted WITHOUT a `src/` marker.
 *
 * The justification is data, not a comment, because the check verifies it: an
 * entry naming something that is no longer a registry key, or that has since
 * gained an emitter, is reported as stale. Every entry MUST name the path that
 * mounts it.
 *
 * EMPTY, and that is the point — every island in the registry is
 * emitted from `src/`. An exemption is a claim about a mount path; write it only
 * when you can name one.
 */
export const MOUNTED_WITHOUT_MARKER: ReadonlyMap<string, string> = new Map()

/**
 * `data-island` names deliberately emitted with NO `ISLANDS` entry.
 *
 * Same contract: each entry MUST name the consumer that reads the marker instead
 * of the island runtime, and an entry whose marker is gone — or which has since
 * gained a registry entry — is reported as stale.
 *
 * EMPTY: `mountIslandsWithin` (island-client.tsx) is the only mount path and it
 * keys strictly off `ISLANDS`, so a marker with no key is removed rather than
 * justified here.
 */
export const MARKER_WITHOUT_ISLAND: ReadonlyMap<string, string> = new Map()

/** The scope limits echoed on every run (see the header block). */
const SCOPE_NOTES: readonly string[] = [
  "config-authored island names (`props: { 'data-island': 'x' }` from an app config — the hasDataIslandProp path at render-page.tsx:471 / page-island-detection.ts:50)",
  'the OTHER direction of the ISLAND_COMPONENT_TYPES bundle gate — an island whose top-level component type is ABSENT from the gate never gets its hydration script and never mounts, but the gate is deliberately a SMALLER subset (nested, enhancement and chrome islands legitimately have no top-level type), so the absence is not decidable from these two sets',
  'reachability (an emitted marker inside a renderer no page composes is as dead as an unemitted one)',
  'island behaviour and data-island-props agreement',
  'cross-file identifier resolution (names are resolved within one file)',
]

// =============================================================================
// Types
// =============================================================================

/** One side of the marker <-> island disagreement, or a gate type with no island. */
export interface IslandFinding {
  readonly direction: 'marker-without-island' | 'island-without-marker' | 'type-without-island'
  readonly name: string
  /** For `marker-without-island`, the repo-relative sites that emit it. */
  readonly sites?: readonly string[]
  /** For `type-without-island`, the `ISLANDS` key the gate type resolved to. */
  readonly islandKey?: string
}

/** An allow-list entry that no longer describes anything real. */
export interface StaleAllowListEntry {
  readonly list: 'MOUNTED_WITHOUT_MARKER' | 'MARKER_WITHOUT_ISLAND' | 'TYPE_TO_ISLAND_KEY'
  readonly name: string
  readonly reason: string
}

/** What the registry walk recovered. */
export interface RegistryExtraction {
  readonly keys: readonly string[]
}

/** One resolved `data-island` emission point. */
export interface EmitterSite {
  /** Repo-relative `path:line`. */
  readonly location: string
  /** Every island name this site can emit (a conditional yields both branches). */
  readonly names: readonly string[]
}

/** What the emitter walk recovered, plus the diagnostics the guards need. */
export interface EmitterExtraction {
  readonly sites: readonly EmitterSite[]
  /** Structural `data-island` sites whose value the walk could not read. */
  readonly unresolved: readonly string[]
}

// =============================================================================
// Registry side — parse the complete literal
// =============================================================================

/** Strip parens / `as` / `satisfies` / `!` down to the underlying expression. */
const unwrapExpression = (node: ts.Expression | undefined): ts.Expression | undefined => {
  let current = node
  while (
    current !== undefined &&
    (ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isNonNullExpression(current))
  ) {
    current = current.expression
  }
  return current
}

/**
 * Every key of the `ISLANDS` object literal.
 *
 * THROWS on a spread, a computed key, a duplicate key, an unreadable property, a
 * missing declaration, or a key count under the floor. The completeness of this
 * literal is the entire justification for parsing rather than importing (see the
 * header) — so it is asserted, not assumed. `runOne` in `check-drift.ts` converts
 * a throw into a loud failed result, which is the correct outcome: a shrunken key
 * set would be reported as ~52 islands losing their emitters. Pure.
 */
export const extractIslandKeys = (source: string): RegistryExtraction => {
  const sourceFile = parseModule('island-registry.ts', source)

  const keys: string[] = []
  const seen = new Set<string>()
  let located = false

  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === REGISTRY_NAME
    ) {
      const initializer = unwrapExpression(node.initializer)
      if (initializer !== undefined && ts.isObjectLiteralExpression(initializer)) {
        located = true
        for (const property of initializer.properties) {
          if (ts.isSpreadAssignment(property)) {
            throw new Error(
              `${REGISTRY_NAME} contains an object SPREAD. This check parses the literal instead ` +
                `of importing it (importing island-registry.ts throws "document is not defined" — ` +
                `see the header of scripts/drift/check-island-drift.ts), and that is only sound while ` +
                `the literal is COMPLETE. A spread means the real key set is no longer visible ` +
                `here. Either inline the spread, or switch this check to a runtime source.`
            )
          }
          if (ts.isShorthandPropertyAssignment(property)) {
            const name = property.name.text
            if (seen.has(name)) {
              throw new Error(`${REGISTRY_NAME} declares the key '${name}' twice (last wins).`)
            }
            seen.add(name)
            keys.push(name)
            continue
          }
          if (!ts.isPropertyAssignment(property)) {
            throw new Error(
              `${REGISTRY_NAME} contains an unreadable property of kind ` +
                `${ts.SyntaxKind[property.kind]}. Update extractIslandKeys in ` +
                `scripts/drift/check-island-drift.ts to read it rather than letting the key set shrink.`
            )
          }
          const key = property.name
          if (ts.isComputedPropertyName(key)) {
            throw new Error(
              `${REGISTRY_NAME} contains a COMPUTED key (\`[${key.expression.getText(sourceFile)}]\`). ` +
                `The key set is no longer statically complete, which is the precondition this ` +
                `check parses under. Inline the key, or switch this check to a runtime source.`
            )
          }
          if (!(ts.isIdentifier(key) || ts.isStringLiteral(key))) {
            throw new Error(
              `${REGISTRY_NAME} has a key of kind ${ts.SyntaxKind[key.kind]} that ` +
                `extractIslandKeys cannot read. Update scripts/drift/check-island-drift.ts.`
            )
          }
          if (seen.has(key.text)) {
            throw new Error(`${REGISTRY_NAME} declares the key '${key.text}' twice (last wins).`)
          }
          seen.add(key.text)
          keys.push(key.text)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)

  if (!located) {
    throw new Error(
      `could not locate \`${REGISTRY_NAME}\` as an object literal in ` +
        `src/presentation/islands/island-registry.ts. The registry moved or changed shape; ` +
        `update extractIslandKeys in scripts/drift/check-island-drift.ts. NOTHING is checked until ` +
        `this is fixed.`
    )
  }
  assertFloor({
    check: 'check-island-drift',
    name: `key(s) extracted from ${REGISTRY_NAME}`,
    actual: keys.length,
    min: MIN_EXPECTED_ISLAND_KEYS,
    why:
      'That is an extraction failure, not a registry that shrank — reporting it as drift would ' +
      'claim dozens of emitted markers lost their island. Update extractIslandKeys in ' +
      'scripts/drift/check-island-drift.ts.',
  })

  return { keys: [...keys].sort() }
}

// =============================================================================
// Emitter side — resolve every `data-island` value syntactically
// =============================================================================

/** Same-file bindings a `data-island` value expression may name. */
interface FileScope {
  /** `const x = 'literal'` */
  readonly constants: ReadonlyMap<string, readonly string[]>
  /** `type X = 'a' | 'b'` */
  readonly typeAliases: ReadonlyMap<string, readonly string[]>
  /** A parameter/variable whose TYPE ANNOTATION is a closed literal union. */
  readonly typedBindings: ReadonlyMap<string, readonly string[]>
}

/** Every string literal a type node accepts, or `null` when it is not closed. Pure. */
const literalsFromTypeNode = (
  node: ts.TypeNode | undefined,
  aliases: ReadonlyMap<string, readonly string[]>
): readonly string[] | null => {
  if (node === undefined) return null

  if (ts.isParenthesizedTypeNode(node)) return literalsFromTypeNode(node.type, aliases)

  if (ts.isLiteralTypeNode(node)) {
    return ts.isStringLiteral(node.literal) ? [node.literal.text] : null
  }

  if (ts.isUnionTypeNode(node)) {
    const collected: string[] = []
    for (const member of node.types) {
      // `undefined` in a union means "may not be emitted", not an unknown name.
      if (member.kind === ts.SyntaxKind.UndefinedKeyword) continue
      const literals = literalsFromTypeNode(member, aliases)
      if (literals === null) return null
      collected.push(...literals)
    }
    return collected
  }

  if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
    return aliases.get(node.typeName.text) ?? null
  }

  return null
}

/**
 * Collect the same-file bindings a `data-island` value may reference.
 *
 * Type aliases are collected in a first pass so a binding annotated with an alias
 * declared LATER in the file still resolves. Pure.
 */
export const buildFileScope = (sourceFile: ts.SourceFile): FileScope => {
  const typeAliases = new Map<string, readonly string[]>()
  const constants = new Map<string, readonly string[]>()
  const typedBindings = new Map<string, readonly string[]>()

  const collectAliases = (node: ts.Node): void => {
    if (ts.isTypeAliasDeclaration(node)) {
      const literals = literalsFromTypeNode(node.type, typeAliases)
      if (literals !== null) typeAliases.set(node.name.text, literals)
    }
    ts.forEachChild(node, collectAliases)
  }
  // Two passes: a union alias may itself reference an alias declared above it,
  // and an annotated binding may precede the alias it names.
  collectAliases(sourceFile)
  collectAliases(sourceFile)

  const collectBindings = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const initializer = unwrapExpression(node.initializer)
      if (
        initializer !== undefined &&
        (ts.isStringLiteral(initializer) || ts.isNoSubstitutionTemplateLiteral(initializer))
      ) {
        constants.set(node.name.text, [initializer.text])
      }
      const annotated = literalsFromTypeNode(node.type, typeAliases)
      if (annotated !== null) typedBindings.set(node.name.text, annotated)
    }
    if (
      (ts.isParameter(node) || ts.isPropertySignature(node) || ts.isPropertyDeclaration(node)) &&
      ts.isIdentifier(node.name)
    ) {
      const annotated = literalsFromTypeNode(node.type, typeAliases)
      if (annotated !== null) typedBindings.set(node.name.text, annotated)
    }
    ts.forEachChild(node, collectBindings)
  }
  collectBindings(sourceFile)

  return { constants, typeAliases, typedBindings }
}

/**
 * Every island name an expression can evaluate to, or `null` when the walk cannot
 * read it.
 *
 * An empty array is a RESOLVED result meaning "no marker is emitted on this
 * branch" — `data-island={disabled ? undefined : 'ai-chat'}` resolves to
 * `['ai-chat']`, not to unknown. `null` is reserved for genuinely opaque values,
 * which the caller escalates to a throw. Pure.
 */
export const resolveIslandNames = (
  expr: ts.Expression | undefined,
  scope: FileScope
): readonly string[] | null => {
  const node = unwrapExpression(expr)
  if (node === undefined) return null

  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return [node.text]
  }

  // `data-island={...}` — unwrap the JSX expression container.
  if (ts.isJsxExpression(node)) {
    return node.expression === undefined ? [] : resolveIslandNames(node.expression, scope)
  }

  if (node.kind === ts.SyntaxKind.NullKeyword) return []

  if (ts.isIdentifier(node)) {
    if (node.text === 'undefined') return []
    return scope.constants.get(node.text) ?? scope.typedBindings.get(node.text) ?? null
  }

  // `cond ? 'a' : undefined` — a marker is emitted on one branch, so BOTH
  // branches contribute (the union, never just the truthy side).
  if (ts.isConditionalExpression(node)) {
    const whenTrue = resolveIslandNames(node.whenTrue, scope)
    const whenFalse = resolveIslandNames(node.whenFalse, scope)
    if (whenTrue === null || whenFalse === null) return null
    return [...whenTrue, ...whenFalse]
  }

  // `a ?? 'b'` / `a || 'b'` — either operand may be the emitted value.
  if (
    ts.isBinaryExpression(node) &&
    (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
      node.operatorToken.kind === ts.SyntaxKind.BarBarToken)
  ) {
    const left = resolveIslandNames(node.left, scope)
    const right = resolveIslandNames(node.right, scope)
    if (left === null || right === null) return null
    return [...left, ...right]
  }

  return null
}

/** `path:line` for a node, repo-relative. Pure. */
const locationOf = (sourceFile: ts.SourceFile, node: ts.Node, filePath: string): string => {
  const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
  return `${relative(REPO_ROOT, filePath)}:${line + 1}`
}

/**
 * Every `data-island` emission in one file.
 *
 * Three matching rules, asymmetric on purpose (see the header): JSX attributes and
 * object-literal properties named EXACTLY `data-island` are structural emitters
 * that must resolve; raw string literals are scanned additively and never yield an
 * unresolved site, because a string mentioning `data-island` is usually a selector
 * or a replace pattern rather than a marker. Pure.
 */
export const extractEmittersFromSource = (filePath: string, source: string): EmitterExtraction => {
  const sourceFile = parseModule(filePath, source)
  const scope = buildFileScope(sourceFile)

  const sites: EmitterSite[] = []
  const unresolved: string[] = []

  const record = (node: ts.Node, names: readonly string[] | null): void => {
    const location = locationOf(sourceFile, node, filePath)
    if (names === null) {
      unresolved.push(location)
      return
    }
    sites.push({ location, names })
  }

  const visit = (node: ts.Node): void => {
    // 1. JSX attribute — structural.
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && node.name.text === MARKER_ATTR) {
      record(node, resolveIslandNames(node.initializer as ts.Expression | undefined, scope))
    }

    // 2. Object-literal property — structural (config-built markers).
    if (ts.isPropertyAssignment(node)) {
      const key = node.name
      const keyText = ts.isStringLiteral(key)
        ? key.text
        : ts.isIdentifier(key)
          ? key.text
          : undefined
      if (keyText === MARKER_ATTR) {
        record(node, resolveIslandNames(node.initializer, scope))
      }
    }

    // 3. Raw HTML string literal — additive only, never unresolved.
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const matches = [...node.text.matchAll(RAW_MARKER_RE)].map((m) => m[1] as string)
      if (matches.length > 0) {
        sites.push({ location: locationOf(sourceFile, node, filePath), names: matches })
      }
    }

    ts.forEachChild(node, visit)
  }
  visit(sourceFile)

  return { sites, unresolved }
}

/** Every hand-written source file under `root` — see `collectHandWrittenSources`. */
const collectSourceFiles = (root: string): readonly string[] => collectHandWrittenSources(root)

// =============================================================================
// Comparison (pure)
// =============================================================================

/** Both directions of the marker <-> island disagreement, allow-listed names removed. Pure. */
export const findIslandFindings = (
  islandKeys: ReadonlySet<string>,
  emitted: ReadonlyMap<string, readonly string[]>,
  mountedWithoutMarker: ReadonlyMap<string, string>,
  markerWithoutIsland: ReadonlyMap<string, string>
): readonly IslandFinding[] => {
  const findings: IslandFinding[] = []

  for (const name of [...emitted.keys()].sort()) {
    if (islandKeys.has(name)) continue
    if (markerWithoutIsland.has(name)) continue
    findings.push({
      direction: 'marker-without-island',
      name,
      sites: emitted.get(name) ?? [],
    })
  }

  for (const name of [...islandKeys].sort()) {
    if (emitted.has(name)) continue
    if (mountedWithoutMarker.has(name)) continue
    findings.push({ direction: 'island-without-marker', name })
  }

  return findings
}

/**
 * Detect allow-list entries that no longer describe a real asymmetry.
 *
 * A stale exemption is the same defect one level up — a maintained line that
 * nothing consults — so it is reported rather than tolerated. Pure.
 */
export const findStaleAllowListEntries = (
  islandKeys: ReadonlySet<string>,
  emitted: ReadonlySet<string>,
  mountedWithoutMarker: ReadonlyMap<string, string>,
  markerWithoutIsland: ReadonlyMap<string, string>,
  componentTypes: ReadonlySet<string> = new Set(),
  typeToIslandKey: ReadonlyMap<string, GateSplit> = new Map()
): readonly StaleAllowListEntry[] => {
  const stale: StaleAllowListEntry[] = findStaleGateEntries(
    componentTypes,
    islandKeys,
    typeToIslandKey
  ).map((entry) => ({ list: 'TYPE_TO_ISLAND_KEY' as const, ...entry }))

  for (const name of mountedWithoutMarker.keys()) {
    const inRegistry = islandKeys.has(name)
    const isEmitted = emitted.has(name)

    if (!inRegistry && !isEmitted) {
      stale.push({
        list: 'MOUNTED_WITHOUT_MARKER',
        name,
        reason:
          'names nothing — absent from both ISLANDS and every `data-island` emitter in src/ ' +
          '(a typo, or an island removed from both sides). Delete the entry.',
      })
    } else if (!inRegistry) {
      stale.push({
        list: 'MOUNTED_WITHOUT_MARKER',
        name,
        reason:
          'is no longer an ISLANDS key, so nothing can mount it by any path. It now belongs ' +
          'in MARKER_WITHOUT_ISLAND (if something still emits the marker) or nowhere.',
      })
    } else if (isEmitted) {
      stale.push({
        list: 'MOUNTED_WITHOUT_MARKER',
        name,
        reason:
          'now has a `data-island` emitter in src/, so it mounts by the ordinary path and ' +
          'needs no exemption. Delete the entry.',
      })
    }
  }

  for (const name of markerWithoutIsland.keys()) {
    const inRegistry = islandKeys.has(name)
    const isEmitted = emitted.has(name)

    if (!inRegistry && !isEmitted) {
      stale.push({
        list: 'MARKER_WITHOUT_ISLAND',
        name,
        reason:
          'names nothing — no emitter in src/ and no ISLANDS key (a typo, or a marker that ' +
          'has since been deleted). Delete the entry.',
      })
    } else if (!isEmitted) {
      stale.push({
        list: 'MARKER_WITHOUT_ISLAND',
        name,
        reason:
          'is no longer emitted anywhere in src/. The exemption describes a marker that no ' +
          'longer exists — delete the entry.',
      })
    } else if (inRegistry) {
      stale.push({
        list: 'MARKER_WITHOUT_ISLAND',
        name,
        reason:
          'now has an ISLANDS entry, so the marker mounts an island like any other and the ' +
          'pairing is checked normally. Delete the entry.',
      })
    }
  }

  return stale
}

/** Format the findings report (both directions plus stale exemptions). Pure. */
export const formatFindings = (
  findings: readonly IslandFinding[],
  stale: readonly StaleAllowListEntry[]
): string => {
  if (findings.length === 0 && stale.length === 0) {
    return (
      'Every `data-island` marker has an island, every island has a marker, and every ' +
      'ISLAND_COMPONENT_TYPES gate entry names one (no drift).'
    )
  }

  const markerSide = findings.filter((f) => f.direction === 'marker-without-island')
  const islandSide = findings.filter((f) => f.direction === 'island-without-marker')
  const gateSide = findings.filter((f) => f.direction === 'type-without-island')

  const lines: string[] = [
    `Island Drift: ${findings.length} marker/island/gate mismatch(es)` +
      (stale.length > 0 ? ` and ${stale.length} stale allow-list entry(ies).` : '.'),
    '',
  ]

  if (markerSide.length > 0) {
    lines.push(
      `  MARKER WITHOUT ISLAND (${markerSide.length}) — src/ emits \`data-island="…"\` for these`,
      '  names, but ISLANDS (src/presentation/islands/island-registry.ts) has no entry for them.',
      '  mountIslandsWithin (island-client.tsx:143) skips any marker whose name is not `in',
      '  ISLANDS`, so the SSR skeleton renders, the page looks plausible, and the interactive',
      '  component NEVER appears. Nothing goes red.',
      ''
    )
    for (const finding of markerSide) {
      lines.push(`    -> ${finding.name}`)
      for (const site of finding.sites ?? []) lines.push(`         ${site}`)
    }
    lines.push(
      '',
      '  Fix by EITHER adding the island to ISLANDS (build the component first — a registry',
      '  entry pointing at nothing is the same bug), OR removing the marker, OR — if a',
      '  consumer other than the island runtime reads it — adding it to MARKER_WITHOUT_ISLAND',
      '  in this file WITH a justification naming that consumer.',
      ''
    )
  }

  if (islandSide.length > 0) {
    lines.push(
      `  ISLAND WITHOUT MARKER (${islandSide.length}) — ISLANDS registers these keys, but nothing`,
      '  in src/ emits a matching `data-island` marker, so no rendered page can ever mount them.',
      '  A lazy import, a chunk in the bundle, and a maintained component nothing can reach.',
      '',
      ...islandSide.map((f) => `    -> ${f.name}`),
      '',
      '  Fix by EITHER emitting the marker from a renderer, OR deleting the registry entry',
      '  (prefer deleting (see the `dropdown` note in island-registry.ts), OR) if it is',
      '  mounted by another path — adding it to MOUNTED_WITHOUT_MARKER in this file WITH a',
      '  justification naming that path.',
      ''
    )
  }

  if (gateSide.length > 0) {
    lines.push(
      `  GATE TYPE WITHOUT ISLAND (${gateSide.length}) — ISLAND_COMPONENT_TYPES`,
      '  (src/presentation/render/registry/island-component-types.ts) lists these component types, but they',
      '  resolve to no ISLANDS key. That set is the BUNDLE GATE: hasIslandComponents() returns',
      '  true for the type, render-page builds the island bundle and DynamicPage injects',
      '  `<script src="/assets/islands/…">` — and then nothing in ISLANDS can answer the marker.',
      '  Every page carrying the type pays for a hydration script that mounts nothing.',
      '',
      ...gateSide.map((f) =>
        f.islandKey === f.name
          ? `    -> ${f.name}`
          : `    -> ${f.name} (mapped to ISLANDS key '${f.islandKey}' by TYPE_TO_ISLAND_KEY)`
      ),
      '',
      '  Fix by EITHER registering the island, OR removing the type from the gate (a type with no',
      '  island does not need the script), OR — if the island is registered under a different',
      '  spelling — adding the pair to TYPE_TO_ISLAND_KEY in scripts/lib/island-bundle-gate.ts',
      '  WITH a justification for why they differ. Do NOT reach for a camelCase->kebab',
      '  normaliser: it would resolve typos onto real islands and pass.',
      ''
    )
  }

  if (stale.length > 0) {
    lines.push(
      `  STALE ALLOW-LIST ENTRIES (${stale.length}) — an exemption that no longer describes`,
      '  anything real is the same defect one level up: a maintained line nothing consults.',
      '',
      ...stale.map((entry) => `    -> ${entry.list}['${entry.name}'] ${entry.reason}`),
      ''
    )
  }

  lines.push('  Re-run: bun run scripts/drift/check-island-drift.ts')
  return lines.join('\n')
}

// =============================================================================
// Live-source shell
// =============================================================================

/** The registry side: the keys `mountIslandsWithin` actually indexes. */
export const loadIslandKeys = async (): Promise<ReadonlySet<string>> => {
  const source = await readFile(REGISTRY_FILE, 'utf8')
  return new Set(extractIslandKeys(source).keys)
}

/**
 * The emitter side: island name -> the `path:line` sites that emit it.
 *
 * THROWS when any structural site is unreadable, or when the site/name counts fall
 * under their floors. An emitter this walk cannot read is a name it can never
 * flag, and a silently-dropped emitter turns a live island into a false "orphan"
 * finding — an invitation to delete working code.
 */
export const loadEmittedNames = async (): Promise<{
  readonly names: ReadonlyMap<string, readonly string[]>
  readonly siteCount: number
}> => {
  const files = collectSourceFiles(SOURCE_ROOT)
  const names = new Map<string, string[]>()
  const unresolved: string[] = []
  let siteCount = 0

  for (const file of files) {
    const source = await readFile(file, 'utf8')
    if (!source.includes(MARKER_ATTR)) continue
    const extraction = extractEmittersFromSource(file, asTypeScriptModule(file, source))
    unresolved.push(...extraction.unresolved)
    for (const site of extraction.sites) {
      siteCount += 1
      for (const name of site.names) {
        const existing = names.get(name)
        if (existing === undefined) names.set(name, [site.location])
        else existing.push(site.location)
      }
    }
  }

  if (unresolved.length > 0) {
    throw new Error(
      `${unresolved.length} \`${MARKER_ATTR}\` site(s) could not be resolved to an island name:\n` +
        unresolved.map((site) => `    ${site}`).join('\n') +
        `\n  An emitter this walk cannot read is an island name this check can never flag — and ` +
        `worse, a dropped emitter turns a live island into a false "orphaned key" finding, which ` +
        `reads as an invitation to delete working code. Teach resolveIslandNames in ` +
        `scripts/drift/check-island-drift.ts to read the new shape (it already handles literals, ` +
        `conditionals, ?? / ||, undefined, same-file consts and same-file type-alias unions).`
    )
  }

  assertFloor({
    check: 'check-island-drift',
    name: `\`${MARKER_ATTR}\` emitter site(s) found in src/`,
    actual: siteCount,
    min: MIN_EXPECTED_EMITTER_SITES,
    why:
      'That is a broken matcher, not a codebase that stopped emitting markers — treating it as ' +
      'drift would report that every island in the registry is dead code. Fix ' +
      'extractEmittersFromSource in scripts/drift/check-island-drift.ts.',
  })

  assertFloor({
    check: 'check-island-drift',
    name: `distinct island name(s) resolved from ${siteCount} emitter site(s)`,
    actual: names.size,
    min: MIN_EXPECTED_EMITTED_NAMES,
    why:
      'The value resolver is reading fewer names than it should; fix resolveIslandNames in ' +
      'scripts/drift/check-island-drift.ts.',
  })

  return { names, siteCount }
}

// =============================================================================
// Entry points
// =============================================================================

/**
 * Run the island drift check and return a structured outcome.
 * Consumed by the `check-drift.ts` orchestrator.
 */
export const runIslandDrift = async (): Promise<DriftOutcome> => {
  const islandKeys = await loadIslandKeys()
  const componentTypes = await loadComponentTypes()
  const { names: emitted, siteCount } = await loadEmittedNames()

  // Announce the scope limits on EVERY run, pass or fail, from HERE and not from
  // the `import.meta.main` shim — the orchestrator never executes that shim, so a
  // scope note emitted there would be invisible on the path that matters. A silent
  // pass would read as "islands are verified", which is emphatically not this.
  scopeNote(
    'island-drift',
    `  Island Drift scope — ${islandKeys.size} ISLANDS key(s) vs ${emitted.size} island name(s) ` +
      `emitted from ${siteCount} \`${MARKER_ATTR}\` site(s) in src/, and ` +
      `${componentTypes.length} ${COMPONENT_TYPES_NAME} gate type(s) resolved against those keys ` +
      `(${TYPE_TO_ISLAND_KEY.size} spelling translation(s)); ` +
      `${MOUNTED_WITHOUT_MARKER.size} mounted-without-marker + ${MARKER_WITHOUT_ISLAND.size} ` +
      `marker-without-island exemption(s); not covered: ${SCOPE_NOTES.join('; ')}.`
  )

  const findings = [
    ...findIslandFindings(islandKeys, emitted, MOUNTED_WITHOUT_MARKER, MARKER_WITHOUT_ISLAND),
    ...findGateFindings(componentTypes, islandKeys, TYPE_TO_ISLAND_KEY).map((f) => ({
      direction: 'type-without-island' as const,
      ...f,
    })),
  ]
  const stale = findStaleAllowListEntries(
    islandKeys,
    new Set(emitted.keys()),
    MOUNTED_WITHOUT_MARKER,
    MARKER_WITHOUT_ISLAND,
    new Set(componentTypes),
    TYPE_TO_ISLAND_KEY
  )

  return {
    ok: findings.length === 0 && stale.length === 0,
    report: formatFindings(findings, stale),
  }
}

const main = async (): Promise<void> => {
  const quiet = process.argv.includes('--quiet')
  const list = process.argv.includes('--list')

  if (list) {
    const islandKeys = await loadIslandKeys()
    const componentTypes = await loadComponentTypes()
    const { names, siteCount } = await loadEmittedNames()
    console.log(`ISLANDS keys (${islandKeys.size}):`)
    console.log(`  ${[...islandKeys].sort().join(' ')}`)
    console.log('')
    console.log(`Emitted \`${MARKER_ATTR}\` names (${names.size}, from ${siteCount} site(s)):`)
    console.log(`  ${[...names.keys()].sort().join(' ')}`)
    console.log('')
    console.log(`${COMPONENT_TYPES_NAME} gate types (${componentTypes.length}):`)
    console.log(`  ${componentTypes.join(' ')}`)
    process.exit(0)
  }

  const outcome = await runIslandDrift()

  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }

  if (!quiet) {
    console.log(outcome.report)
    scopeNote('island-drift', `Not covered: ${SCOPE_NOTES.join('; ')}.`)
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-island-drift failed: ${message}`)
    process.exit(2)
  })
}
