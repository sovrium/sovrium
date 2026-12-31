#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shadcn Reference Drift (ADR-045 D12.3).
 *
 * For every `SHADCN_PARITY` row (`catalog.ts`) that is neither `documented`
 * nor `stub`:
 *
 *   (a) FRAGMENT — some `src/**\/*.docs.md` carries `Reference: shadcn/ui <Name>`
 *       (the URL lives once, in the constant; fragments carry the name only);
 *   (b) TERM     — the type's purpose line (`COMPONENT_TYPE_PURPOSES`) names
 *       shadcn's term;
 *   (c) USED — a library block (`src/library/**`) or a catalogue specimen
 *       (`src/domain/models/app/design/catalog-specimens/**`, the engine's own
 *       per-type drawings) uses the literal as a `type:`. `src/admin/config` is not
 *       read: a console page is an app, not a specimen. A specimen-tree move cannot
 *       silently empty this leg — {@link MIN_SPECIMEN_LITERALS};
 *   (d) BLOCKS   — every library entry carrying `shadcnBlock: '<id>'` cites an
 *       id the registry snapshot's pinned lists name (base-nova
 *       `registry.json`, `new-york-v4/registry.json`, `new-york/registry.json`).
 *       Loud-skips while the snapshot is absent.
 *   (e) UPSTREAM — every `registry:ui` item of the snapshot's base-nova
 *       `registry.json` has a `SHADCN_PARITY` row (matched on the docs slug, so
 *       a `documented` or `stub` row counts). A component shadcn adds is
 *       flagged on the re-pull that brings it in. The only exemption is
 *       {@link PENDING_UPSTREAM_ROWS}, a SHRINK-ONLY list of items a planned
 *       change-set will add a row for; an entry that gains its row, or that
 *       names no upstream item, FAILS as stale. Loud-skips while the snapshot
 *       is absent.
 *
 * ENFORCING. Clauses (a), (b) and (d) carry no exemption. Clause (c) carries
 * exactly {@link UNUSED_LITERAL_EXEMPTIONS}, a SHRINK-ONLY list of literals no
 * block or specimen can use yet, each with its written reason; an entry whose
 * literal becomes used, or stops being a referenced row, FAILS as stale — a
 * maintained line nothing consults is a standing licence for the next unused
 * literal. Never add an entry to make the gate green: the fix for an unused
 * literal is a library block or a catalogue specimen.
 *
 * Three floors, all on populations that GROW on success rather than shrink:
 * {@link MIN_PARITY_ROWS} (the census), {@link MIN_FRAGMENT_NAMES} (distinct
 * `Reference: shadcn/ui <Name>` names across the fragments) and
 * {@link MIN_MIRRORED_BLOCKS} (distinct mirrored shadcn Block ids the library
 * cites). A reading under one is a broken walk or regex, not a clean tree.
 *
 * `--list` prints, per clause, every row that misses it with the source path a
 * content owner edits: (a) the fragment heading `## \`<literal>\`` (or "no
 * fragment section"), (b) the purpose line in `catalog.ts`, (c) the parity row
 * in `catalog.ts` (the fix is a block under `src/library/` or a specimen under
 * `src/domain/models/app/design/catalog-specimens/`). Exempted (c) rows are listed too, marked as such.
 *
 * Skip flag: `--skip-shadcn-reference-drift`.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import {
  COMPONENT_TYPE_PURPOSES,
  SHADCN_PARITY,
  type ShadcnParityRow,
} from '@/domain/models/app/pages/components/component-types/catalog'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { printAbstention } from '../lib/tool-output'
import type { DriftOutcome } from '../lib/drift-types'

const SNAPSHOT_DIR = 'scripts/baselines/shadcn-registry'
const CATALOG_PATH = 'src/domain/models/app/pages/components/component-types/catalog.ts'
const SNAPSHOT_REGISTRIES = ['registry.json', 'new-york-v4/registry.json', 'new-york/registry.json']

/** The two trees clause (c) reads: library blocks and the engine's catalogue specimens. */
const LIBRARY_TREE = 'src/library'
const SPECIMEN_TREE = 'src/domain/models/app/design/catalog-specimens'

/**
 * Floor on the distinct `type:` literals the catalogue specimens use. Measured
 * 113 when clause (c) moved off the deleted console kit pages. A reading under
 * it means the tree moved or the walk broke — the failure that emptied this
 * leg once already, and silently turned 25 used literals into findings.
 */
const MIN_SPECIMEN_LITERALS = 100

/** Floor on the census: the parity table has 66 rows. */
const MIN_PARITY_ROWS = 66

/**
 * Floor on the distinct `Reference: shadcn/ui <Name>` names the fragments carry
 * (≥ 60), one per referenced row. A line listing several names
 * (`Button Group, Item, Popover`) is read whole. Check (a) is the exact, per-row
 * guard; this floor guards the parser, so it sits at the measured value.
 */
const MIN_FRAGMENT_NAMES = 65

/**
 * Floor on the distinct mirrored shadcn Block ids (`dashboard-NN`,
 * `sidebar-NN`, `login-NN`, `signup-NN` — the 27 named blocks of base-nova's
 * registry) that library entries cite as `shadcnBlock`.
 *
 * 27, the measurement: every one of base-nova's named Blocks is mirrored. The
 * last to land was `sidebar-09`, which opens expanded like the others; its look
 * comes from structure alone — an outer `collapsible="icon"` sidebar holding
 * two `collapsible="none"` sidebars side by side, a permanent icon rail and a
 * pane listing the open folder's items — so folding the outer sidebar leaves
 * only the rail.
 */
const MIN_MIRRORED_BLOCKS = 27

/**
 * Floor on the base-nova `registry:ui` items clause (e) reads. Measured 65 at
 * shadcn 4.21.5. A reading under it is a broken parse or a moved snapshot, not
 * a smaller upstream.
 */
const MIN_UPSTREAM_UI_ITEMS = 60

/**
 * Clause (e)'s exemptions: base-nova `registry:ui` items that have no
 * `SHADCN_PARITY` row, keyed by item name, each with its reason. SHRINK-ONLY:
 * the change-set that adds the row deletes the entry in the same commit (the
 * gate fails it as stale otherwise), and no entry is ever added to turn the
 * gate green — the fix for a new upstream component is a parity row in
 * `catalog.ts`.
 */
export const PENDING_UPSTREAM_ROWS: ReadonlyMap<string, string> = new Map<string, string>()

/** The ids of base-nova's 27 named Blocks, as opposed to the chart/calendar galleries. */
const MIRRORED_BLOCK_ID = /^(?:dashboard|sidebar|login|signup)-\d{2}$/

/**
 * Clause (c)'s exemptions: literals no library block or catalogue specimen can use
 * yet, keyed by literal, each with the reason it cannot. SHRINK-ONLY: an entry
 * leaves when its literal gets a block or a specimen (the gate then fails it as
 * stale), and no entry is ever added to turn the gate green.
 */
export const UNUSED_LITERAL_EXEMPTIONS: ReadonlyMap<string, string> = new Map<string, string>()

/** The census's exemption clause: `0 exempt`, or `N exempt: a, b`. Pure. */
const exemptSummary = (exemptions: ReadonlyMap<string, string>): string =>
  exemptions.size === 0
    ? '0 exempt'
    : `${exemptions.size} exempt: ${[...exemptions.keys()].join(', ')}`

/** The census's pending clause: `0 pending`, or `N pending: a, b`. Pure. */
const pendingSummary = (pending: ReadonlyMap<string, string>): string =>
  pending.size === 0 ? '0 pending' : `${pending.size} pending: ${[...pending.keys()].join(', ')}`

/** The population: rows that should carry a reference. Pure. */
export const referencedRows = (
  rows: readonly ShadcnParityRow[] = SHADCN_PARITY
): readonly ShadcnParityRow[] =>
  rows.filter((row) => row.status !== 'documented' && row.status !== 'stub' && row.literal !== null)

export interface ReferenceInput {
  readonly rows: readonly ShadcnParityRow[]
  /** Every `Reference: shadcn/ui <Name>` name found in a fragment. */
  readonly fragmentNames: ReadonlySet<string>
  readonly purposes: Readonly<Record<string, string>>
  /** Literals used as `type:` in library blocks or catalogue specimens. */
  readonly usedLiterals: ReadonlySet<string>
  /** `shadcnBlock` ids cited by library entries. */
  readonly citedBlocks: readonly string[]
  /** Block ids the snapshot names; `undefined` while the snapshot is absent. */
  readonly snapshotBlocks: ReadonlySet<string> | undefined
  /** base-nova `registry:ui` item names; `undefined` (or absent) while the snapshot is absent. */
  readonly upstreamUi?: readonly string[] | undefined
}

export interface ReferenceReading {
  readonly fragment: readonly string[]
  readonly term: readonly string[]
  readonly used: readonly string[]
  readonly unknownBlocks: readonly string[]
  /** Upstream `registry:ui` items with no `SHADCN_PARITY` row (clause (e)). */
  readonly unmapped: readonly string[]
}

/** The docs slug a parity row points at: the last segment of its URL. Pure. */
export const paritySlug = (row: ShadcnParityRow): string => row.docsUrl.split('/').pop() ?? ''

const named = (row: ShadcnParityRow): string => `${row.shadcnName} (${row.literal ?? ''})`

/** The rows MISSING each clause. Pure. */
export const evaluateReferences = (input: ReferenceInput): ReferenceReading => {
  const rows = referencedRows(input.rows)
  return {
    fragment: rows.filter((r) => !input.fragmentNames.has(r.shadcnName)).map(named),
    term: rows
      .filter(
        (r) =>
          !(input.purposes[r.literal ?? ''] ?? '')
            .toLowerCase()
            .includes(r.shadcnName.toLowerCase())
      )
      .map(named),
    used: rows.filter((r) => !input.usedLiterals.has(r.literal ?? '')).map(named),
    unknownBlocks:
      input.snapshotBlocks === undefined
        ? []
        : input.citedBlocks.filter((id) => !input.snapshotBlocks?.has(id)),
    unmapped: unmappedUpstream(input),
  }
}

/** Clause (e): upstream `registry:ui` items no parity row (of any status) covers. Pure. */
const unmappedUpstream = (input: ReferenceInput): readonly string[] => {
  if (input.upstreamUi === undefined) return []
  const slugs = new Set(input.rows.map(paritySlug))
  return [...new Set(input.upstreamUi)].filter((name) => !slugs.has(name)).sort()
}

/**
 * Clause (e)'s pending entries that are stale: the item now has a parity row,
 * or it is not (or no longer) an upstream `registry:ui` item. Abstains while
 * the snapshot is absent. Pure.
 */
export const findStalePending = (
  input: ReferenceInput,
  pending: ReadonlyMap<string, string> = PENDING_UPSTREAM_ROWS
): readonly StaleExemption[] => {
  if (input.upstreamUi === undefined) return []
  const upstream = new Set(input.upstreamUi)
  const unmapped = new Set(unmappedUpstream(input))
  return [...pending.keys()].flatMap((name): readonly StaleExemption[] => {
    if (!upstream.has(name))
      return [
        {
          literal: name,
          reason:
            "names no registry:ui item of the snapshot's base-nova registry (removed upstream, " +
            'or a typo). Delete the entry.',
        },
      ]
    if (!unmapped.has(name))
      return [
        {
          literal: name,
          reason: 'now has a SHADCN_PARITY row, so it is no longer pending. Delete the entry.',
        },
      ]
    return []
  })
}

/** An exemption that no longer describes an unused referenced literal. */
export interface StaleExemption {
  readonly literal: string
  readonly reason: string
}

/**
 * Clause (c)'s exemptions that are stale: the literal is no longer a referenced
 * row (renamed, retired, or a typo), or a block or specimen now uses it. Pure.
 */
export const findStaleExemptions = (
  input: ReferenceInput,
  exemptions: ReadonlyMap<string, string> = UNUSED_LITERAL_EXEMPTIONS
): readonly StaleExemption[] => {
  const literals = new Set(referencedRows(input.rows).map((r) => r.literal ?? ''))
  return [...exemptions.keys()].flatMap((literal): readonly StaleExemption[] => {
    if (!literals.has(literal))
      return [
        {
          literal,
          reason:
            'names no referenced SHADCN_PARITY row (renamed, retired, or a typo). Delete the entry.',
        },
      ]
    if (input.usedLiterals.has(literal))
      return [
        {
          literal,
          reason:
            'is now used by a library block or catalogue specimen, so it needs no exemption. ' +
            'Delete the entry.',
        },
      ]
    return []
  })
}

/** Every enforcing finding, one line each; empty when the gate passes. Pure. */
export const referenceFindings = (
  input: ReferenceInput,
  exemptions: ReadonlyMap<string, string> = UNUSED_LITERAL_EXEMPTIONS,
  pending: ReadonlyMap<string, string> = PENDING_UPSTREAM_ROWS
): readonly string[] => {
  const reading = evaluateReferences(input)
  const exempted = new Set(
    referencedRows(input.rows)
      .filter((r) => exemptions.has(r.literal ?? ''))
      .map(named)
  )
  return [
    ...reading.fragment.map((row) => `(a) ${row}: no fragment \`Reference: shadcn/ui\` line`),
    ...reading.term.map((row) => `(b) ${row}: the purpose line does not name the shadcn term`),
    ...reading.used
      .filter((row) => !exempted.has(row))
      .map((row) => `(c) ${row}: used by no library block or catalogue specimen`),
    ...reading.unknownBlocks.map(
      (id) => `(d) shadcnBlock '${id}': named by none of the snapshot's pinned registries`
    ),
    ...findStaleExemptions(input, exemptions).map(
      (stale) => `(c) stale exemption '${stale.literal}' ${stale.reason}`
    ),
    ...reading.unmapped
      .filter((name) => !pending.has(name))
      .map(
        (name) =>
          `(e) upstream '${name}': a base-nova registry:ui item with no SHADCN_PARITY row (catalog.ts)`
      ),
    ...findStalePending(input, pending).map(
      (stale) => `(e) stale pending entry '${stale.literal}' ${stale.reason}`
    ),
  ]
}

/** Distinct mirrored shadcn Block ids among the cited ones. Pure. */
export const mirroredBlocks = (citedBlocks: readonly string[]): readonly string[] =>
  [...new Set(citedBlocks.filter((id) => MIRRORED_BLOCK_ID.test(id)))].sort()

const read = (path: string): string => readFileSync(path, 'utf8')

/** One shadcn name: capitalised words (`Button`, `Input Group`, `Data Table`). */
const SHADCN_NAME = /^[A-Z][A-Za-z]*(?: [A-Z][A-Za-z]*)*$/

/**
 * Every shadcn name a `Reference: shadcn/ui …` (or `References: …`) line cites.
 * A line may list several, `Reference: shadcn/ui Button Group, Item, Popover.`,
 * `… Field, Input Group and Button.` or `… Item, shadcn/ui Button.`; reading
 * only the first name dropped the rest SILENTLY, and the name floor could not
 * see a loss smaller than its headroom. The list ends at `.`, `;`, `:` or a
 * parenthesis (a second `(Reference: …)` inside one is read on its own); a
 * lowercase continuation (`its toolbar's faceted filter`) is prose, not a name.
 * Pure.
 */
export const referenceNames = (text: string): readonly string[] =>
  [...text.matchAll(/References?: shadcn\/ui ([^.;:()\n]*)/g)].flatMap((m) =>
    (m[1] ?? '')
      .split(/,\s*|\s+and\s+/)
      .map((part) => part.replace(/^shadcn\/ui\s+/, '').trim())
      .filter((part) => SHADCN_NAME.test(part))
  )

const collectFragmentNames = (): ReadonlySet<string> =>
  new Set(
    walkSync({ root: join(REPO_ROOT, 'src'), extensions: ['.docs.md'] }).flatMap((path) =>
      referenceNames(read(path))
    )
  )

const sourcesUnder = (tree: string): readonly string[] =>
  existsSync(join(REPO_ROOT, tree))
    ? walkSync({ root: join(REPO_ROOT, tree), extensions: ['.ts', '.yaml'], excludeTests: true })
    : []

const typeLiteralsUnder = (tree: string): ReadonlySet<string> =>
  new Set(
    sourcesUnder(tree).flatMap((path) =>
      [...read(path).matchAll(/\btype\s*:\s*['"]?([a-z][a-z0-9-]*)/g)].map((m) => m[1] ?? '')
    )
  )

const collectUsedLiterals = (): ReadonlySet<string> =>
  new Set([...typeLiteralsUnder(LIBRARY_TREE), ...typeLiteralsUnder(SPECIMEN_TREE)])

const collectCitedBlocks = (): readonly string[] =>
  sourcesUnder(LIBRARY_TREE).flatMap((path) =>
    [...read(path).matchAll(/\bshadcnBlock\s*:\s*['"]([^'"]+)['"]/g)].map((m) => m[1] ?? '')
  )

const collectUpstreamUi = (): readonly string[] | undefined => {
  const file = join(REPO_ROOT, SNAPSHOT_DIR, 'registry.json')
  if (!existsSync(file)) return undefined
  const { items } = JSON.parse(read(file)) as {
    readonly items?: readonly { readonly name?: string; readonly type?: string }[]
  }
  return (items ?? []).flatMap((item) =>
    item.type === 'registry:ui' && item.name !== undefined ? [item.name] : []
  )
}

const collectSnapshotBlocks = (): ReadonlySet<string> | undefined => {
  const files = SNAPSHOT_REGISTRIES.map((file) => join(REPO_ROOT, SNAPSHOT_DIR, file))
  if (!files.some((file) => existsSync(file))) return undefined
  return new Set(
    files
      .filter((file) => existsSync(file))
      .flatMap((file) => {
        const { items } = JSON.parse(read(file)) as {
          readonly items?: readonly { readonly name?: string }[]
        }
        return (items ?? []).flatMap((item) => (item.name === undefined ? [] : [item.name]))
      })
  )
}

/** One file's text, by its repo-relative path. */
export interface SourceText {
  readonly path: string
  readonly text: string
}

/** `path:line` of the first line of `text` matching `pattern`, or `undefined`. Pure. */
const locate = (source: SourceText, pattern: RegExp): string | undefined => {
  const index = source.text.split('\n').findIndex((line) => pattern.test(line))
  return index === -1 ? undefined : `${source.path}:${index + 1}`
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const literalOf = (r: ShadcnParityRow): string => escapeRegExp(r.literal ?? '')

/** One offending row and the source location a content owner edits. */
export interface ListedRow {
  readonly row: string
  readonly where: string
}

export interface ReferenceListing {
  readonly fragment: readonly ListedRow[]
  readonly term: readonly ListedRow[]
  readonly used: readonly ListedRow[]
}

/**
 * The rows missing each clause, each with its source path. Pure: the catalogue
 * text and the fragments are passed in.
 */
export const listReferences = (
  input: ReferenceInput,
  catalog: SourceText,
  fragments: readonly SourceText[]
): ReferenceListing => {
  const reading = evaluateReferences(input)
  const rows = referencedRows(input.rows)
  const byName = (missing: readonly string[]): readonly ShadcnParityRow[] =>
    rows.filter((r) => missing.includes(named(r)))
  const parityLine = (r: ShadcnParityRow): string =>
    locate(catalog, new RegExp(`parity\\('${escapeRegExp(r.shadcnName)}',`)) ?? catalog.path
  const fragmentSection = (r: ShadcnParityRow): string => {
    const heading = new RegExp(`^#{2,} \`${literalOf(r)}\`\\s*$`)
    const hits = fragments.flatMap((f) => {
      const at = locate(f, heading)
      return at === undefined ? [] : [at]
    })
    return hits.length === 0 ? `no fragment section \`${r.literal ?? ''}\`` : hits.join(', ')
  }
  const purposeLine = (r: ShadcnParityRow): string =>
    locate(catalog, new RegExp(`^\\s+'?${literalOf(r)}'?:`)) ?? `no purpose line (${catalog.path})`
  return {
    fragment: byName(reading.fragment).map((r) => ({ row: named(r), where: fragmentSection(r) })),
    term: byName(reading.term).map((r) => ({ row: named(r), where: purposeLine(r) })),
    used: byName(reading.used).map((r) => {
      const reason = UNUSED_LITERAL_EXEMPTIONS.get(r.literal ?? '')
      return {
        row: named(r),
        where: reason === undefined ? parityLine(r) : `${parityLine(r)} [EXEMPT: ${reason}]`,
      }
    }),
  }
}

const listingBlock = (title: string, rows: readonly ListedRow[]): readonly string[] => [
  `${title} — ${rows.length} row(s)`,
  ...rows.map((r) => `  ${r.row} — ${r.where}`),
  '',
]

/** The `--list` report, one block per clause. Pure. */
export const renderListing = (listing: ReferenceListing): string => {
  return [
    ...listingBlock('(a) no fragment `Reference: shadcn/ui <Name>` line', listing.fragment),
    ...listingBlock('(b) purpose line does not name the shadcn term', listing.term),
    ...listingBlock('(c) literal used by no library block or catalogue specimen', listing.used),
  ]
    .join('\n')
    .trimEnd()
}

const collectFragments = (): readonly SourceText[] =>
  walkSync({ root: join(REPO_ROOT, 'src'), extensions: ['.docs.md'] }).map((path) => ({
    path: relative(REPO_ROOT, path),
    text: read(path),
  }))

const collectInput = (): ReferenceInput => ({
  rows: SHADCN_PARITY,
  fragmentNames: collectFragmentNames(),
  purposes: COMPONENT_TYPE_PURPOSES,
  usedLiterals: collectUsedLiterals(),
  citedBlocks: collectCitedBlocks(),
  snapshotBlocks: collectSnapshotBlocks(),
  upstreamUi: collectUpstreamUi(),
})

export const runShadcnReferenceDrift = (): DriftOutcome => {
  assertFloor({
    check: 'check-shadcn-reference-drift',
    name: 'SHADCN_PARITY row(s)',
    actual: SHADCN_PARITY.length,
    min: MIN_PARITY_ROWS,
    why: 'The census lost rows; the parity table has 66.',
  })
  const input = collectInput()
  assertFloor({
    check: 'check-shadcn-reference-drift',
    name: 'distinct `Reference: shadcn/ui <Name>` name(s) in src/**/*.docs.md',
    actual: input.fragmentNames.size,
    min: MIN_FRAGMENT_NAMES,
    why: 'The fragment walk or the reference-line regex stopped matching.',
  })
  const specimenLiterals = typeLiteralsUnder(SPECIMEN_TREE).size
  assertFloor({
    check: 'check-shadcn-reference-drift',
    name: `distinct \`type:\` literal(s) under ${SPECIMEN_TREE}`,
    actual: specimenLiterals,
    min: MIN_SPECIMEN_LITERALS,
    why: 'The catalogue specimen tree moved or the walk broke; clause (c) would read it as empty.',
  })
  const mirrored = mirroredBlocks(input.citedBlocks)
  assertFloor({
    check: 'check-shadcn-reference-drift',
    name: 'mirrored shadcn Block id(s) cited as shadcnBlock under src/library',
    actual: mirrored.length,
    min: MIN_MIRRORED_BLOCKS,
    why: 'The library walk or the shadcnBlock regex stopped matching.',
  })
  if (input.snapshotBlocks === undefined) {
    printAbstention(
      'shadcn-reference-drift',
      `Shadcn Reference Drift clause (d) NOT EVALUATED — no registry snapshot under ` +
        `${SNAPSHOT_DIR}, so ${input.citedBlocks.length} cited shadcnBlock id(s) were not ` +
        'checked. Clauses (a)–(c) DID run.'
    )
  }
  if (input.upstreamUi === undefined) {
    printAbstention(
      'shadcn-reference-drift',
      `Shadcn Reference Drift clause (e) NOT EVALUATED — no base-nova registry.json under ` +
        `${SNAPSHOT_DIR}, so no upstream component was compared against SHADCN_PARITY.`
    )
  } else {
    assertFloor({
      check: 'check-shadcn-reference-drift',
      name: "registry:ui item(s) in the snapshot's base-nova registry.json",
      actual: input.upstreamUi.length,
      min: MIN_UPSTREAM_UI_ITEMS,
      why: 'The snapshot parse broke or the file moved; clause (e) would read it as empty.',
    })
  }
  const reading = evaluateReferences(input)
  const total = referencedRows().length
  const line =
    `${total} referenced row(s): (a) ${total - reading.fragment.length} with a fragment ` +
    `reference line, (b) ${total - reading.term.length} purpose line(s) naming the shadcn term, ` +
    `(c) ${total - reading.used.length} literal(s) used by a block or specimen ` +
    `(${exemptSummary(UNUSED_LITERAL_EXEMPTIONS)}), ` +
    `(d) ${reading.unknownBlocks.length} unknown shadcnBlock id(s) of ${input.citedBlocks.length}, ` +
    `(e) ${reading.unmapped.length} upstream registry:ui item(s) with no parity row of ` +
    `${input.upstreamUi?.length ?? 0} (${pendingSummary(PENDING_UPSTREAM_ROWS)})`
  censusLine('Shadcn Reference Drift', [
    line,
    `${input.fragmentNames.size} distinct fragment reference name(s) (floor ${MIN_FRAGMENT_NAMES})`,
    `${specimenLiterals} catalogue specimen literal(s) (floor ${MIN_SPECIMEN_LITERALS})`,
    `${mirrored.length} mirrored shadcn Block id(s) (floor ${MIN_MIRRORED_BLOCKS})`,
  ])
  const findings = referenceFindings(input)
  if (findings.length > 0) {
    return {
      ok: false,
      report: [
        `Shadcn reference drift: ${findings.length} finding(s).`,
        ...findings.map((finding) => `  ${finding}`),
        '  Run with --list for the source path each row is fixed in.',
      ].join('\n'),
    }
  }
  return { ok: true, report: `Shadcn reference drift: ${line}.` }
}

if (import.meta.main) {
  if (process.argv.includes('--list')) {
    const catalog = { path: CATALOG_PATH, text: read(join(REPO_ROOT, CATALOG_PATH)) }
    console.log(renderListing(listReferences(collectInput(), catalog, collectFragments())))
    process.exit(0)
  }
  const outcome = runShadcnReferenceDrift()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
