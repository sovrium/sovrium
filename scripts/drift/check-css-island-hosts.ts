/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * CSS Island Hosts (ENFORCING)
 *
 * The CSS attribution (`scripts/lib/css-attribution.ts`) serves a page the
 * classes of the islands its component types mount, and which islands a type
 * mounts is a HAND table: `ISLANDS_BY_TYPE` in `scripts/lib/css-attribution-tables.ts`.
 * A host the table forgets is invisible to every other gate: the generator is
 * self-consistent, the census prints sane numbers, and the page is served
 * without that island's group-only classes. That is how a `crud` delete button
 * (a `crud-form` host drawn by the `button` type) grew 4 px while busy, found
 * by a spec rather than a gate.
 *
 * This check reads the table's facts back off the tree. For every registry
 * key it walks the SAME symbol graph the attribution walks for that type
 * (registry entry, its dependencies, stopped at `STOP_SET` and the spread-only
 * containers), WITHOUT the island roots the table adds, and collects every
 * `data-island` host literal in a reached declaration: a JSX attribute
 * (`data-island="x"`, `data-island={c ? 'x' : undefined}`) or an object
 * property (`'data-island': 'x'`), through conditionals, `??`/`||`/`&&` and a
 * same-file `const`. A literal neither listed for the type nor served to every
 * page (`PAGE_LEVEL_ISLANDS`, `CONSOLE_ISLANDS`, a feature's islands) FAILS.
 *
 * What it cannot see, printed on every run rather than hidden:
 *
 *   - A DYNAMIC host (`data-island={type}` in a factory shared by `gallery`
 *     and `carousel`) — listed as unchecked with its location.
 *   - A host emitted by a RESOLVER (`render/resolve/*`), which the page shell
 *     runs for every page and the type walk never enters.
 *
 * Over-approximation is the other edge: the walk follows declarations, so a
 * type calling one shared renderer (`renderButton`) reaches every branch of
 * it. Such a reach is one row of {@link ISLAND_HOST_EXEMPTIONS} with its
 * reason, and a row the walk no longer needs FAILS as stale.
 *
 * Usage:
 *   bun run scripts/drift/check-css-island-hosts.ts
 *   bun run scripts/quality/check-drift.ts --skip-css-island-hosts
 */

import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  CONSOLE_ISLANDS,
  FEATURE_TYPES,
  ISLANDS_BY_TYPE,
  isPresentationModule,
  PAGE_LEVEL_ISLANDS,
  readRegistry,
  rel,
  repoKey,
  STOP_SET,
} from '../lib/css-attribution'
import {
  carvedName,
  dependenciesOf,
  indexUnits,
  moduleSymbols,
  walkSymbols,
  type SymbolRef,
} from '../lib/css-attribution-symbols'
import type { DriftOutcome } from '../lib/drift-types'

/**
 * Hosts a type's walk reaches that the type never draws, each with the reason
 * the reach is an over-approximation. Keyed by registry key, then island key.
 */
export const ISLAND_HOST_EXEMPTIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  stepper: {
    'crud-form':
      'its Back/Next controls go through the shared `renderButton`, whose crud-delete branch a stepper never configures',
    'open-import':
      'its Back/Next controls go through the shared `renderButton`, whose import branch a stepper never configures',
    'open-email-export':
      'its Back/Next controls go through the shared `renderButton`, whose email-export branch a stepper never configures',
    'ai-chat':
      'its Back/Next controls go through the shared `renderButton`, whose page AI branch a stepper never configures',
  },
}

/** Fewer types than this drawing a literal host means the scan broke, not the tree. */
const MIN_TYPES_WITH_HOSTS = 40

/** Hosts the scan must find, or it is reading nothing: [registry key, island key]. */
const CANARIES: readonly (readonly [string, string])[] = [
  ['table', 'table'],
  ['button', 'crud-form'],
  ['kanban', 'kanban'],
]

/** The `data-island` values one expression can take; `undefined` when it is not decidable here. */
export const hostValues = (
  expression: ts.Expression,
  sf: ts.SourceFile,
  depth = 0
): readonly string[] | undefined => {
  if (depth > 8) return undefined
  if (ts.isStringLiteralLike(expression)) return [expression.text]
  if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression)) {
    return hostValues(expression.expression, sf, depth + 1)
  }
  if (ts.isJsxExpression(expression as ts.Node)) {
    const inner = (expression as unknown as ts.JsxExpression).expression
    return inner === undefined ? [] : hostValues(inner, sf, depth + 1)
  }
  if (expression.kind === ts.SyntaxKind.NullKeyword) return []
  if (ts.isIdentifier(expression) && expression.text === 'undefined') return []
  const both = (a: ts.Expression, b: ts.Expression): readonly string[] | undefined => {
    const left = hostValues(a, sf, depth + 1)
    const right = hostValues(b, sf, depth + 1)
    return left === undefined || right === undefined ? undefined : [...left, ...right]
  }
  if (ts.isConditionalExpression(expression)) return both(expression.whenTrue, expression.whenFalse)
  if (ts.isBinaryExpression(expression)) {
    const op = expression.operatorToken.kind
    if (op === ts.SyntaxKind.AmpersandAmpersandToken)
      return hostValues(expression.right, sf, depth + 1)
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
      return both(expression.left, expression.right)
    }
    return undefined
  }
  if (ts.isIdentifier(expression)) {
    const initializer = constInitializer(sf, expression.text)
    return initializer === undefined ? undefined : hostValues(initializer, sf, depth + 1)
  }
  return undefined
}

/** The initializer of the ONE `const <name> = …` in `sf`, at any depth; `undefined` otherwise. */
const constInitializer = (sf: ts.SourceFile, name: string): ts.Expression | undefined => {
  const found: ts.Expression[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name &&
      node.initializer !== undefined &&
      ts.isVariableDeclarationList(node.parent) &&
      (node.parent.flags & ts.NodeFlags.Const) !== 0
    ) {
      found.push(node.initializer)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found.length === 1 ? found[0] : undefined
}

export interface HostScan {
  readonly literals: readonly string[]
  /** `file:line` of each host whose value this scan cannot decide. */
  readonly dynamic: readonly string[]
}

/** Every `data-island` host under `nodes` of `sf`. */
export const scanHosts = (nodes: readonly ts.Node[], sf: ts.SourceFile): HostScan => {
  const literals = new Set<string>()
  const dynamic: string[] = []
  const record = (value: ts.Expression, at: ts.Node): void => {
    const values = hostValues(value, sf)
    if (values === undefined) {
      const line = sf.getLineAndCharacterOfPosition(at.getStart(sf)).line + 1
      dynamic.push(`${rel(sf.fileName)}:${line}`)
      return
    }
    for (const v of values) literals.add(v)
  }
  const visit = (node: ts.Node): void => {
    if (
      ts.isJsxAttribute(node) &&
      node.name.getText(sf) === 'data-island' &&
      node.initializer !== undefined
    ) {
      record(node.initializer as ts.Expression, node)
    } else if (
      ts.isPropertyAssignment(node) &&
      ts.isStringLiteralLike(node.name) &&
      node.name.text === 'data-island'
    ) {
      record(node.initializer, node)
    }
    ts.forEachChild(node, visit)
  }
  for (const node of nodes) visit(node)
  return { literals: [...literals].toSorted(), dynamic }
}

export interface TypeHosts {
  readonly type: string
  readonly literals: readonly string[]
  readonly dynamic: readonly string[]
}

/** The hosts each registry key's walk reaches, island roots excluded. */
export const readTypeHosts = (): readonly TypeHosts[] => {
  const { keys, containerModules, entries } = readRegistry()
  const index = indexUnits(entries)
  const stop = new Set([...STOP_SET.map((path) => repoKey(path)), ...containerModules])
  return keys.map(({ key, entry }) => {
    const roots: SymbolRef[] = [
      { module: entry.module, name: carvedName(entry) },
      ...dependenciesOf(
        moduleSymbols(entry.module),
        [entry.node],
        index.carved,
        isPresentationModule
      ),
    ]
    const reached = walkSymbols(roots, {
      index,
      walkable: (module) => isPresentationModule(module) && !stop.has(module),
      resolvable: isPresentationModule,
    })
    const literals = new Set<string>()
    const dynamic = new Set<string>()
    for (const unit of reached) {
      const cut = unit.lastIndexOf('#')
      const ref = { module: unit.slice(0, cut), name: unit.slice(cut + 1) }
      const scan = scanHosts(index.nodesOf(ref), moduleSymbols(ref.module).sf)
      for (const literal of scan.literals) literals.add(literal)
      for (const at of scan.dynamic) dynamic.add(at)
    }
    return { type: key, literals: [...literals].toSorted(), dynamic: [...dynamic].toSorted() }
  })
}

export interface HostFindings {
  /** `type → island` hosts drawn but not listed. */
  readonly missing: readonly string[]
  /** Exemption rows the walk no longer needs. */
  readonly stale: readonly string[]
  /** Distinct dynamic host locations, unchecked. */
  readonly dynamic: readonly string[]
  readonly typesWithHosts: number
}

/** Compare the hosts read off the tree with the hand table. Pure. */
export const compareHosts = (
  hosts: readonly TypeHosts[],
  table: Readonly<Record<string, readonly string[]>> = ISLANDS_BY_TYPE,
  exemptions: Readonly<Record<string, Readonly<Record<string, string>>>> = ISLAND_HOST_EXEMPTIONS
): HostFindings => {
  const everyPage = new Set([
    ...PAGE_LEVEL_ISLANDS,
    ...CONSOLE_ISLANDS,
    ...Object.values(FEATURE_TYPES).flatMap((feature) => feature.islands),
  ])
  const missing: string[] = []
  const used = new Set<string>()
  for (const { type, literals } of hosts) {
    const listed = new Set(table[type] ?? [])
    for (const island of literals) {
      if (listed.has(island) || everyPage.has(island)) continue
      if (exemptions[type]?.[island] !== undefined) {
        used.add(`${type} → ${island}`)
        continue
      }
      missing.push(`${type} → ${island}`)
    }
  }
  const stale = Object.entries(exemptions)
    .flatMap(([type, rows]) => Object.keys(rows).map((island) => `${type} → ${island}`))
    .filter((row) => !used.has(row))
  return {
    missing: missing.toSorted(),
    stale: stale.toSorted(),
    dynamic: [...new Set(hosts.flatMap((host) => host.dynamic))].toSorted(),
    typesWithHosts: hosts.filter((host) => host.literals.length > 0).length,
  }
}

/** Throw when the scan is reading nothing: the floor and the canaries. */
export const assertScanAlive = (hosts: readonly TypeHosts[], findings: HostFindings): void => {
  if (findings.typesWithHosts < MIN_TYPES_WITH_HOSTS) {
    throw new Error(
      `only ${findings.typesWithHosts} component types draw a literal island host (floor ${MIN_TYPES_WITH_HOSTS}): the scan broke`
    )
  }
  for (const [type, island] of CANARIES) {
    const host = hosts.find((entry) => entry.type === type)
    if (host === undefined || !host.literals.includes(island)) {
      throw new Error(`canary: the ${type} walk no longer finds its '${island}' host`)
    }
  }
}

export const runCssIslandHosts = (): DriftOutcome => {
  const hosts = readTypeHosts()
  const findings = compareHosts(hosts)
  assertScanAlive(hosts, findings)
  const scope =
    `${hosts.length} component types, ${findings.typesWithHosts} drawing a literal island host; ` +
    `${findings.dynamic.length} dynamic host${findings.dynamic.length === 1 ? '' : 's'} unchecked ` +
    `(${findings.dynamic.join(', ')}); resolver-emitted hosts are out of reach`
  console.log(`  CSS Island Hosts — ${scope}`)
  if (findings.missing.length === 0 && findings.stale.length === 0)
    return { ok: true, report: scope }
  const lines = [
    ...findings.missing.map(
      (row) =>
        `  ${row}: drawn by the type but not in ISLANDS_BY_TYPE (scripts/lib/css-attribution-tables.ts), so a page declaring it is served none of that island's group-only classes; list it, then \`bun run build:css-assets\``
    ),
    ...findings.stale.map(
      (row) => `  ${row}: an ISLAND_HOST_EXEMPTIONS row the walk no longer needs — delete it`
    ),
  ]
  return { ok: false, report: lines.join('\n') }
}

if (import.meta.main) {
  try {
    const outcome = runCssIslandHosts()
    if (!outcome.ok) printStderr(outcome.report)
    process.exit(outcome.ok ? 0 : 1)
  } catch (error: unknown) {
    printStderr(
      `check-css-island-hosts failed: ${error instanceof Error ? error.message : String(error)}`
    )
    process.exit(2)
  }
}
