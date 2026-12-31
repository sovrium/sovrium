#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Island Props Forwarding Drift Checker — REPORT-ONLY
 *
 * An authorable, schema-declared component field reaches the browser only if
 * every hop in a hand-written chain carries it:
 *
 *   <type>Fields  ->  buildTypeSpecificElementProps  ->  the island renderer
 *                 ->  the JSON in `data-island-props`  ->  the mounted island
 *
 * Nothing links the hops. Adding a field to the schema and forgetting the
 * renderer produces a property that is present on the server, absent in the
 * browser, and silent everywhere in between: no type error (the renderer's
 * `component` is widened), no lint error, no unit failure — only a confusing
 * E2E failure in whichever feature needed it.
 * `src/presentation/render/props/data-table-island-prop-forwarding.test.ts`
 * covers ONE component; this check is that test generalised to every
 * island-registered type.
 *
 * WHY IT IS REPORT-ONLY
 * ------------------------------------------------
 * Two independent reasons:
 *
 * 1. **The read side is not fully extractable.** `rawProps` (a component's open
 *    `props` bag) is read across the renderer registry in three shapes: direct
 *    (`rawProps?.label`, statically greppable), passed WHOLE into a builder
 *    function (resolvable only interprocedurally), and indexed with a NON-LITERAL
 *    key (never resolvable). This check counts all three on every run and prints
 *    them, so the size of its own blind spot is data rather than a guess.
 *
 * 2. **Not every stop is a defect.** A schema field can legitimately end at a
 *    boundary — resolved server-side, rendered into markup, or consumed by a
 *    filter that runs before the island exists. Gating on an incomplete model of
 *    "legitimate" is a false-positive factory, and a drift check people learn to
 *    skip is worse than none.
 *
 * So this prints, and returns `ok: true` regardless.
 *
 * THE SENTINEL ROUND-TRIP IS TYPE-AWARE, AND THAT IS LOAD-BEARING
 * ---------------------------------------------------------------
 * The reference test sentinels every key with a STRING, which is sound for
 * `table` because its extractor never inspects a value. Generalised, a string
 * sentinel LIES: `navigation-menu` reads
 * `Array.isArray(component.navItems) ? … : rawProps?.navItems`, so a string fails
 * the guard, falls through to an empty `rawProps`, and the check reports a
 * perfectly-forwarded prop as dropped.
 *
 * Sentinels are therefore built from each field's own Effect Schema AST — an
 * array field gets `['__s__key[0]']`, an object field gets an object whose
 * declared sub-keys each carry their own sentinel, a string field gets a string.
 * A key is counted as forwarded when ANY of its sentinels reaches the payload,
 * so a renderer that legitimately forwards one sub-key of an object is not
 * accused of dropping the object.
 *
 * BOOLEAN AND NUMBER FIELDS ARE UNTRACEABLE, NOT FORWARDED
 * --------------------------------------------------------
 * A boolean carries no identity: `true` in the payload is indistinguishable from
 * a default. A bare number could be given a magic value, but a renderer that
 * clamps or defaults it would silently rewrite the marker. Those keys are
 * excluded from the verdict and COUNTED — reporting them as forwarded would be a
 * lie in the flattering direction, and reporting them as dropped a lie in the
 * other.
 *
 * WHAT A FINDING MEANS
 * --------------------
 * "This type declares this field, and no value of it reached
 * `data-island-props`." That is a strong signal and a weak proof: the field may
 * be consumed server-side by design (see EXPECTED_STOPS), or the island may not
 * need it. Read a finding as a question, not a verdict — which is exactly why
 * this does not gate.
 *
 * WHAT IT DELIBERATELY DOES **NOT** CHECK (echoed on every run):
 *   1. **Anything inside `props`.** `ComponentPropsSchema` is an open
 *      `Schema.Record` by design — HTML and ARIA passthrough depend on it — so no
 *      decode and no schema walk can enumerate its keys, and a typo inside
 *      `props:` is undetectable by construction. This check measures the
 *      SCHEMA-DECLARED top-level fields; the open bag is the blind spot it
 *      quantifies rather than closes.
 *   2. **The table-field dimension.** `tables[].fields[] -> dataTableFieldMeta`
 *      is a second, independent forwarding boundary with its own deliberate
 *      allow-lists (`DISPLAY_META_KEYS` / `EDIT_META_KEYS`, declared in
 *      `src/presentation/render/props/resolve-field-cell-meta.ts`). Not walked
 *      here — and deliberately not counted here either: read the two constants.
 *   3. **Arrival is not use.** A key in `data-island-props` may still be ignored
 *      by the mounted island. This checks transport, not consumption.
 *   4. **Non-island components.** Of the types registered in
 *      `COMPONENT_REGISTRY`, only those in `ISLAND_COMPONENTS` ship a payload.
 *   5. **Nested markers.** `resizable`, `record-field`, `comments`,
 *      `commentCount`, `list` and `command` emit their marker on a
 *      NESTED element or behind a runtime gate, so they are not in
 *      `islandComponents` and are not walked.
 *
 * Usage:
 *   bun run scripts/drift/check-island-props-forwarding.ts [--quiet] [--table]
 *
 * Options:
 *   --quiet  suppress the per-type table (the summary still prints)
 *   --table  print the full per-type forwarded/declared table and exit
 *
 * Exit codes: 0 always for findings (report-only), 2 unexpected error —
 * including a floor tripped or the canary failing, which are tooling faults.
 */

import { Schema, SchemaAST } from 'effect'
import * as componentTypes from '@/domain/models/app/pages/components/component-types'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { buildTypeSpecificElementProps } from '@/presentation/render/props/type-specific-props-builder'
import { islandComponents } from '@/presentation/render/registry/island-components'
import { assertFloors } from '../lib/drift/floors'
import {
  EXPECTED_STOPS,
  FIELDS_BINDING_EXCEPTIONS,
  NO_ISLAND_TYPES,
} from '../lib/drift/island-props-exceptions'
import { inOrganization } from '../lib/drift/island-props-organization'
import { scopeNote } from '../lib/tool-output'
import { loadRegistrySources, surveyRawPropsAccess } from './check-island-props-forwarding-survey'
import type { DriftOutcome } from '../lib/drift-types'
import type { RawPropsSurvey } from './check-island-props-forwarding-survey'
import type { Component } from '@/domain/models/app/pages/components'
import type { TypeSpecificResolvedInputs } from '@/presentation/render/props/resolve-type-specific-inputs'
import type {
  ComponentDispatchConfig,
  ComponentRenderer,
  DispatchableComponentType,
} from '@/presentation/render/registry/component-dispatch-config'
import type { ReactElement } from 'react'

// =============================================================================
// Constants
// =============================================================================

/** Prefix of every traceable sentinel value. */
const SENTINEL_PREFIX = '__s__'

/**
 * Keys excluded from the walk because they are not authorable VALUES.
 *
 * `type` is the discriminant the harness must set correctly for the renderer to
 * behave at all; `props` is the open bag this check explicitly cannot enumerate.
 */
const NON_VALUE_KEYS: ReadonlySet<string> = new Set(['type', 'props'])

/** How deep a sentinel is built into a nested object/array field. */
const SENTINEL_DEPTH = 3

/**
 * Floors below which the HARNESS is treated as broken rather than the codebase.
 *
 * The forwarded floor is the load-bearing one: if the sentinel builder or the
 * renderer invocation breaks, every key looks dropped and the report claims the
 * entire island layer is disconnected. That is a tooling bug that reads as a
 * product catastrophe.
 */
const MIN_EXPECTED_ISLAND_TYPES = 25
const MIN_EXPECTED_DECLARED_KEYS = 180
const MIN_EXPECTED_FORWARDED = 90

/** The scope limits echoed on every run (see the header block). */
const SCOPE_NOTES: readonly string[] = [
  'anything inside the open `props` bag (ComponentPropsSchema is a Schema.Record — undecidable by construction; this check QUANTIFIES that blind spot rather than closing it)',
  'the table-field dimension (tables[].fields[] -> dataTableFieldMeta, with its own DISPLAY_META_KEYS / EDIT_META_KEYS allow-lists)',
  'arrival is not use (a key in data-island-props may still be ignored by the mounted island)',
  'the 58 non-island COMPONENT_REGISTRY types, which ship no payload',
  'renderers whose marker is nested or runtime-gated (resizable, record-field, comments, commentCount, list, command) and are therefore absent from islandComponents',
  'the registered types that ship no island by design (NO_ISLAND_TYPES)',
  'REPORT-ONLY: findings never fail the build',
]

/** No pre-resolved inputs — the harness measures what the COMPONENT carries. */
const EMPTY_RESOLVED: TypeSpecificResolvedInputs = {
  dataTableTableFields: undefined,
  dataTableFieldMeta: undefined,
  dataTablePermissions: undefined,
  kanbanColumnOptions: undefined,
  kanbanColumnColors: undefined,
  kanbanSwimlaneOptions: undefined,
  colorFieldColors: undefined,
}

// =============================================================================
// Types
// =============================================================================

/** One island type's round trip. */
export interface TypeReport {
  readonly type: string
  /** `true` when the renderer emitted no `data-island-props` at all. */
  readonly noPayload: boolean
  readonly forwarded: readonly string[]
  /** Declared, traceable, and absent from the payload — minus EXPECTED_STOPS. */
  readonly dropped: readonly string[]
  /** Dropped but exempt; the `EXPECTED_STOPS` keys they matched. */
  readonly exempted: readonly string[]
  /** Boolean/number-only fields that carry no identity. */
  readonly untraceable: readonly string[]
}

/** An allow-list entry that no longer describes a real stop. */
export interface StaleStop {
  readonly key: string
  readonly reason: string
}

// =============================================================================
// Type-aware sentinels (pure)
// =============================================================================

/** A sentinel value plus every marker string it embeds. */
export interface Sentinel {
  readonly value: unknown
  readonly markers: readonly string[]
}

/**
 * Strip optionality, refinements, transformations and suspends down to the
 * shape a renderer will actually see. Pure.
 */
const unwrapAst = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = ast
  for (;;) {
    // EFFECT 4: `Refinement` / `Transformation` are no longer NODES to unwrap —
    // checks sit on `Base.checks` and transformations on `Base.encoding` of the
    // node itself, so `toEncoded` does in one call what the loop did in many.
    // Applied unconditionally: on a node with no encoding it is the identity, so
    // it cannot spin.
    const encoded = SchemaAST.toEncoded(current)
    if (encoded !== current) {
      current = encoded
      continue
    }
    if (SchemaAST.isSuspend(current)) {
      try {
        current = current.thunk()
      } catch {
        return current
      }
      continue
    }
    if (SchemaAST.isUnion(current)) {
      // EFFECT 4 TAG RENAME: `UndefinedKeyword` -> `Undefined`. The old string
      // never matches a v4 tag, so this filter kept the `undefined` member and
      // the single-member narrowing below stopped firing — silently, since a
      // string comparison against a wider union type-checks fine.
      const defined = current.types.filter((member) => member._tag !== 'Undefined')
      const only = defined.length === 1 ? defined[0] : undefined
      if (only !== undefined) {
        current = only
        continue
      }
    }
    return current
  }
}

/**
 * Build a value shaped like the field's schema, carrying traceable markers.
 *
 * Returns `undefined` for a field that cannot carry identity — a boolean, or a
 * number, or a struct all of whose leaves are those. Shape matters: a renderer
 * that guards with `Array.isArray(...)` or reads one declared sub-key must still
 * see something it recognises, or the check invents a drop. Pure.
 */
export const buildSentinel = (
  ast: SchemaAST.AST,
  path: string,
  depth: number = SENTINEL_DEPTH
): Sentinel | undefined => {
  const node = unwrapAst(ast)
  const marker = `${SENTINEL_PREFIX}${path}`

  if (SchemaAST.isString(node) || SchemaAST.isTemplateLiteral(node)) {
    return { value: marker, markers: [marker] }
  }
  if (SchemaAST.isLiteral(node) && typeof node.literal === 'string') {
    return { value: marker, markers: [marker] }
  }
  // Booleans and numbers carry no identity — see the header.
  if (SchemaAST.isBoolean(node) || SchemaAST.isNumber(node)) return undefined

  if (SchemaAST.isArrays(node)) {
    // EFFECT 4: `Arrays.rest` / `.elements` hold AST nodes directly.
    const element = node.rest[0] ?? node.elements[0]
    if (element === undefined) return undefined
    const inner = depth > 0 ? buildSentinel(element, `${path}[0]`, depth - 1) : undefined
    return inner === undefined
      ? { value: [marker], markers: [marker] }
      : { value: [inner.value], markers: inner.markers }
  }

  if (SchemaAST.isObjects(node)) {
    if (depth <= 0) return undefined
    const entries: [string, unknown][] = []
    const markers: string[] = []
    for (const property of node.propertySignatures) {
      const inner = buildSentinel(property.type, `${path}.${String(property.name)}`, depth - 1)
      if (inner === undefined) continue
      entries.push([String(property.name), inner.value])
      markers.push(...inner.markers)
    }
    // An open record (index signature only) takes a probe key.
    if (entries.length === 0 && node.indexSignatures.length > 0) {
      return { value: { probe: marker }, markers: [marker] }
    }
    return entries.length > 0 ? { value: Object.fromEntries(entries), markers } : undefined
  }

  if (SchemaAST.isUnion(node)) {
    for (const member of node.types) {
      const inner = buildSentinel(member, path, depth)
      if (inner !== undefined) return inner
    }
    return undefined
  }

  // `unknown` / `any` / `object` accept anything; a string marker is traceable.
  if (node._tag === 'Unknown' || node._tag === 'Any' || node._tag === 'ObjectKeyword') {
    return { value: marker, markers: [marker] }
  }

  return undefined
}

/** Every sentinel marker embedded anywhere in a decoded payload. Pure. */
export const markersIn = (value: unknown): ReadonlySet<string> => {
  const found = new Set<string>()
  const walk = (node: unknown): void => {
    if (typeof node === 'string') {
      if (node.startsWith(SENTINEL_PREFIX)) found.add(node)
      return
    }
    if (Array.isArray(node)) {
      for (const entry of node) walk(entry)
      return
    }
    if (node !== null && typeof node === 'object') {
      for (const entry of Object.values(node)) walk(entry)
    }
  }
  walk(value)
  return found
}

// =============================================================================
// The domain-side field map
// =============================================================================

/**
 * `filter-bar` -> `filterBarFields`.
 *
 * The pairing table inside `component-types/index.ts` (`allComponents`) is a
 * module-private `const`, so a script cannot read it; the naming convention is
 * the only available bridge. It is not assumed to hold — {@link loadFieldKeys}
 * THROWS on the first type it cannot resolve, because a silently-skipped type is
 * a type this check stops covering while still reporting a clean summary. Pure.
 */
export const fieldsBindingName = (type: string): string =>
  `${type.replace(/[-_](\w)/g, (_, char: string) => (char as string).toUpperCase())}Fields`

const COMPONENT_TYPE_EXPORTS = componentTypes as unknown as Record<string, unknown>

/** The export a type's fields live under: the convention, or its listed exception. */
export const resolveFieldsBinding = (
  type: string,
  exports: Readonly<Record<string, unknown>> = COMPONENT_TYPE_EXPORTS
): string => {
  const conventional = fieldsBindingName(type)
  const exception = FIELDS_BINDING_EXCEPTIONS[type]
  if (exception === undefined) return conventional
  if (exports[conventional] !== undefined) {
    throw new Error(
      `FIELDS_BINDING_EXCEPTIONS lists '${type}' → \`${exception}\`, but \`${conventional}\` ` +
        'now exists. The convention holds again: delete the row.'
    )
  }
  return exception
}

/**
 * Every authorable, schema-declared key of one component type, paired with a
 * sentinel — or listed as untraceable.
 *
 * Reads through `Schema.Struct(fields).ast` rather than the raw fields record:
 * `Schema.optional(X)` yields a `PropertySignature`, not a `Schema`, so the raw
 * record's values have no usable `.ast`. Building the struct normalises them.
 */
export const loadFieldKeys = (
  type: string
): {
  readonly sentinels: ReadonlyMap<string, Sentinel>
  readonly untraceable: readonly string[]
} => {
  const binding = resolveFieldsBinding(type)
  const fields = COMPONENT_TYPE_EXPORTS[binding]
  if (fields === undefined || typeof fields !== 'object') {
    throw new Error(
      `no \`${binding}\` export found for island type '${type}' in ` +
        '@/domain/models/app/pages/components/component-types. The `<type>Fields` naming ' +
        'convention is the only bridge to the schema (the `allComponents` pairing table is ' +
        'module-private), and a type this check cannot resolve is a type it silently stops ' +
        'covering. Either restore the convention or teach fieldsBindingName the exception.'
    )
  }

  const struct = Schema.Struct(fields as Record<string, never>).ast
  if (!SchemaAST.isObjects(struct)) {
    throw new Error(`Schema.Struct(${binding}) did not yield a TypeLiteral.`)
  }

  const sentinels = new Map<string, Sentinel>()
  const untraceable: string[] = []
  for (const property of struct.propertySignatures) {
    const key = String(property.name)
    if (NON_VALUE_KEYS.has(key)) continue
    const sentinel = buildSentinel(property.type, key)
    if (sentinel === undefined) untraceable.push(key)
    else sentinels.set(key, sentinel)
  }
  return { sentinels, untraceable }
}

// =============================================================================
// The round trip
// =============================================================================

/** Which EXPECTED_STOPS key exempts `type`.`key`, if any. Pure. */
export const exemptionFor = (
  stops: ReadonlyMap<string, string>,
  type: string,
  key: string
): string | undefined => {
  const specific = `${type}.${key}`
  if (stops.has(specific)) return specific
  const wildcard = `*.${key}`
  return stops.has(wildcard) ? wildcard : undefined
}

/**
 * Draw one island with ITS type's renderer, generic in that type.
 *
 * The registry may be typed per type (`ComponentRegistry`: for each `K`, a
 * renderer for `K`). Indexed with the whole union of types, such a registry
 * yields a union of renderers, and calling a union of functions needs a config
 * that is every type at once, which nothing is. Indexed with a generic `K`, it
 * yields the renderer for `K`, which the config for `K` calls. This is the
 * dispatcher's own shape (`drawComponentType` in `component-type-dispatcher.tsx`),
 * so the survey drives a renderer exactly the way a page does.
 */
export const renderIsland = <K extends DispatchableComponentType>(
  config: ComponentDispatchConfig<K>
): ReactElement | null => {
  const renderer = islandComponents[config.type]
  if (renderer === undefined) {
    throw new Error(`no renderer registered for island type '${config.type}'`)
  }
  return renderer(config)
}

/**
 * Drive one island type end to end, for a member who works in an organisation (some
 * draw nothing for anybody else): fields -> element props -> renderer -> payload.
 *
 * A renderer that THROWS is a hard failure: the harness is feeding it
 * something it cannot handle, and every key would then read as dropped.
 *
 * `rendererOverride` exists for ONE purpose: letting the test suite inject a
 * known-bad renderer — the real one with a single key stripped — and prove that
 * this walk still turns a forwarding regression into a `dropped` entry. Every
 * other assertion about a "dropped" field is made against a field that is
 * ALREADY dropped, which shows the check can list a standing finding but not
 * that it can DETECT a new one. Production callers never pass it.
 */
export const runType = (
  // `Object.keys(islandComponents)` is `string[]` to TypeScript; every key is registered.
  type: string,
  stops: ReadonlyMap<string, string>,
  rendererOverride?: ComponentRenderer
): { readonly report: TypeReport; readonly usedStops: readonly string[] } => {
  const { sentinels, untraceable } = loadFieldKeys(type)

  const component = inOrganization({
    type,
    // The open bag stays EMPTY on purpose: a renderer reading
    // `component[key] ?? rawProps[key]` must be seen to read the DECLARED field,
    // and pre-filling `rawProps` would let the fallback mask a missing read.
    props: {},
    ...Object.fromEntries([...sentinels].map(([key, sentinel]) => [key, sentinel.value])),
  } as unknown as Component)

  const elementProps = buildTypeSpecificElementProps(type, {
    baseElementPropsWithType: {},
    component,
    componentProps: {},
    resolved: EMPTY_RESOLVED,
  })

  if (!Object.hasOwn(islandComponents, type)) {
    throw new Error(`no renderer registered for island type '${type}'`)
  }
  const draw = rendererOverride ?? renderIsland

  const element = draw({
    type: type as DispatchableComponentType,
    elementProps,
    elementPropsWithSpacing: elementProps,
    content: undefined,
    renderedChildren: [],
    design: undefined,
    languages: undefined,
    session: { userId: 'island-props-forwarding', role: 'member' },
    component,
    rawProps: {},
  }) as ReactElement<Record<string, unknown>> | null

  const payload = element?.props['data-island-props']
  if (typeof payload !== 'string') {
    return {
      report: {
        type,
        noPayload: true,
        forwarded: [],
        dropped: [],
        exempted: [],
        untraceable,
      },
      usedStops: [],
    }
  }

  const arrived = markersIn(JSON.parse(payload) as unknown)
  const forwarded: string[] = []
  const dropped: string[] = []
  const exempted: string[] = []
  const usedStops: string[] = []

  for (const [key, sentinel] of sentinels) {
    // ANY marker is enough: a renderer that forwards one declared sub-key of an
    // object field has not dropped the field.
    if (sentinel.markers.some((marker) => arrived.has(marker))) {
      forwarded.push(key)
      continue
    }
    const exemption = exemptionFor(stops, type, key)
    if (exemption !== undefined) {
      exempted.push(key)
      usedStops.push(exemption)
      continue
    }
    dropped.push(key)
  }

  return {
    report: { type, noPayload: false, forwarded, dropped, exempted, untraceable },
    usedStops,
  }
}

// =============================================================================
// Stale-stop detection (pure)
// =============================================================================

/**
 * `EXPECTED_STOPS` entries that exempted nothing on this run.
 *
 * A stale exemption is the same defect one level up: a maintained line nothing
 * consults. Worse here, because a stop that has since started forwarding means
 * the entry now hides a real regression if the forwarding ever breaks again. Pure.
 */
export const findStaleStops = (
  stops: ReadonlyMap<string, string>,
  used: ReadonlySet<string>
): readonly StaleStop[] =>
  [...stops.keys()]
    .filter((key) => !used.has(key))
    .map((key) => ({
      key,
      reason: key.startsWith('*.')
        ? 'no island type stopped this field on this run — every renderer now forwards it, or the field is gone. Delete the entry.'
        : 'this type did not stop this field on this run (it forwards it now, no longer declares it, or is no longer an island). Delete the entry.',
    }))

// =============================================================================
// Report (pure)
// =============================================================================

/** The full per-type table, for `--table` and for the failing report. Pure. */
export const formatTable = (reports: readonly TypeReport[]): string =>
  reports
    .map((report) => {
      const traceable = report.forwarded.length + report.dropped.length + report.exempted.length
      const head = `  ${report.type.padEnd(20)} ${String(report.forwarded.length).padStart(2)}/${String(traceable).padStart(2)} forwarded`
      const tail = [
        report.noPayload ? '  NO PAYLOAD' : '',
        report.dropped.length > 0 ? `  dropped: ${report.dropped.join(' ')}` : '',
        report.untraceable.length > 0 ? `  [untraceable: ${report.untraceable.join(' ')}]` : '',
      ]
        .filter((part) => part !== '')
        .join('')
      return head + tail
    })
    .join('\n')

/** Format the report. Pure. */
export const formatReport = (
  reports: readonly TypeReport[],
  stale: readonly StaleStop[],
  survey: RawPropsSurvey
): string => {
  const withDrops = reports.filter((report) => report.dropped.length > 0)
  const dropCount = withDrops.reduce((total, report) => total + report.dropped.length, 0)
  const noPayload = reports.filter((report) => report.noPayload)

  if (withDrops.length === 0 && stale.length === 0 && noPayload.length === 0) {
    return 'Every traceable schema-declared field of every island type reaches `data-island-props`.'
  }

  const lines: string[] = [
    `Island props forwarding — ${dropCount} declared field(s) across ${withDrops.length} island type(s) never reached \`data-island-props\`.`,
    '',
    'REPORT-ONLY: this never fails the build. A stop is a QUESTION, not a verdict —',
    'the field may be consumed server-side by design, or the island may not need it.',
    'When one is deliberate, add `<type>.<key>` (or `*.<key>`) to EXPECTED_STOPS in',
    'scripts/drift/check-island-props-forwarding.ts WITH a justification; when it is not,',
    'the field is authorable, documented, and inert in the browser.',
    '',
  ]

  for (const report of withDrops) {
    lines.push(`  ${report.type}`)
    for (const key of report.dropped) lines.push(`    -> ${key}`)
  }

  if (noPayload.length > 0) {
    lines.push(
      '',
      `  NO PAYLOAD (${noPayload.length}) — registered in ISLAND_COMPONENTS but the renderer`,
      '  emits no `data-island-props` on its root element, so no declared field can reach',
      '  the browser through it at all:',
      ...noPayload.map((report) => `    -> ${report.type}`)
    )
  }

  if (stale.length > 0) {
    lines.push(
      '',
      `  STALE EXPECTED_STOPS ENTRIES (${stale.length}) — an exemption that suppresses nothing`,
      '  is a maintained line nothing consults, and it will hide the regression if the',
      '  forwarding it excuses ever breaks again.',
      '',
      ...stale.map((entry) => `    -> ${entry.key}  ${entry.reason}`)
    )
  }

  lines.push(
    '',
    `  Read side not resolvable from here: ${survey.passedWhole} \`rawProps\` pass-whole site(s) into ` +
      `${survey.builders.length} helper(s), ${survey.dynamic} dynamic-key site(s) ` +
      `(${survey.direct} direct reads are statically greppable).`,
    '  Re-run: bun run scripts/drift/check-island-props-forwarding.ts --table'
  )

  return lines.join('\n')
}

// =============================================================================
// Entry points
// =============================================================================

/** Everything one run produced. */
export interface ForwardingScan {
  readonly reports: readonly TypeReport[]
  readonly stale: readonly StaleStop[]
  readonly survey: RawPropsSurvey
  readonly declaredKeys: number
  readonly forwardedKeys: number
  readonly untraceableKeys: number
}

/**
 * Walk every island type.
 *
 * THROWS when the type count, the declared-key count or the FORWARDED count
 * falls under its floor. The last is the important one: a broken harness makes
 * every key look dropped, and a report claiming the entire island layer is
 * disconnected is a tooling bug that reads as a product catastrophe.
 */
export const scanIslandTypes = async (
  stops: ReadonlyMap<string, string> = EXPECTED_STOPS
): Promise<ForwardingScan> => {
  const types = Object.keys(islandComponents)
    .filter((type) => !NO_ISLAND_TYPES.has(type))
    .sort()
  for (const type of NO_ISLAND_TYPES.keys()) {
    if (!runType(type, stops).report.noPayload) {
      throw new Error(
        `NO_ISLAND_TYPES lists '${type}', but its renderer now emits \`data-island-props\`. ` +
          'It is a real island again: delete the row so its fields are walked.'
      )
    }
  }
  assertFloors([
    {
      check: 'check-island-props-forwarding',
      name: 'type(s) exposed by ISLAND_COMPONENTS',
      actual: types.length,
      min: MIN_EXPECTED_ISLAND_TYPES,
      why:
        'The registry moved or changed shape; this check is walking a fraction of the island ' +
        'layer while still printing a clean summary.',
    },
  ])

  const reports: TypeReport[] = []
  const used = new Set<string>()
  for (const type of types) {
    const { report, usedStops } = runType(type, stops)
    reports.push(report)
    for (const stop of usedStops) used.add(stop)
  }

  const declaredKeys = reports.reduce(
    (total, report) =>
      total +
      report.forwarded.length +
      report.dropped.length +
      report.exempted.length +
      report.untraceable.length,
    0
  )
  const forwardedKeys = reports.reduce((total, report) => total + report.forwarded.length, 0)
  const untraceableKeys = reports.reduce((total, report) => total + report.untraceable.length, 0)

  assertFloors([
    {
      check: 'check-island-props-forwarding',
      name: `declared field(s) read across ${types.length} island type(s)`,
      actual: declaredKeys,
      min: MIN_EXPECTED_DECLARED_KEYS,
      why: 'loadFieldKeys is no longer reading the schema; every unread key is a key this check silently stops watching.',
    },
    {
      check: 'check-island-props-forwarding',
      name: `of ${declaredKeys} declared field(s) seen to reach \`data-island-props\``,
      actual: forwardedKeys,
      min: MIN_EXPECTED_FORWARDED,
      why:
        'That is a broken harness, not a codebase that disconnected its island layer — a report ' +
        'claiming otherwise is a tooling bug that reads as a product catastrophe. Fix ' +
        'buildSentinel / runType in scripts/drift/check-island-props-forwarding.ts.',
    },
  ])

  return {
    reports,
    stale: findStaleStops(stops, used),
    survey: surveyRawPropsAccess(await loadRegistrySources()),
    declaredKeys,
    forwardedKeys,
    untraceableKeys,
  }
}

/**
 * The shape this check exists for, asserted before anything is reported.
 *
 * A prop that reaches `TYPE_BUILDERS['table']` and not `extractDataTableProps`
 * is present on the server and absent in the browser — no type error, no lint
 * error, no unit failure. The anchor is `summary`, a table field forwarded that
 * way: this asserts that the HARNESS can still see it. If `summary` ever reads
 * as dropped, either forwarding regressed or the round trip broke, and both
 * must be loud rather than one line in a report that never fails.
 */
export const assertHarnessSeesTheIncident = (reports: readonly TypeReport[]): void => {
  const dataTable = reports.find((report) => report.type === 'table')
  if (dataTable === undefined) {
    throw new Error(
      "canary: 'table' is no longer an island type, so the incident this check was built " +
        'around cannot be asserted. Pick another anchor before deleting this.'
    )
  }
  if (!dataTable.forwarded.includes('summary')) {
    throw new Error(
      'canary: the table `summary` field did NOT reach `data-island-props`. That is the ' +
        'exact Wave-4 incident this check generalises (present on the server, absent in the ' +
        'browser, silent in between). Either it regressed (fix `extractDataTableProps`) or ' +
        'the sentinel round trip broke, in which case every other finding in this report is ' +
        'noise. Report-only does not extend to the canary.'
    )
  }
}

/**
 * Run the island props-forwarding survey. ALWAYS `ok: true` — see the header.
 * Consumed by the `check-drift.ts` orchestrator.
 */
export const runIslandPropsForwardingDrift = async (): Promise<DriftOutcome> => {
  const scan = await scanIslandTypes()
  assertHarnessSeesTheIncident(scan.reports)

  const dropCount = scan.reports.reduce((total, report) => total + report.dropped.length, 0)
  const report = formatReport(scan.reports, scan.stale, scan.survey)

  // Everything goes to the scope line, pass or fail, because this check never
  // fails: the orchestrator surfaces `report` ONLY on failure, so a report-only
  // check that said nothing here would say nothing ever.
  console.log(
    `  Island Props Forwarding (REPORT-ONLY) — ${scan.forwardedKeys} of ${scan.declaredKeys} ` +
      `declared field(s) across ${scan.reports.length} island type(s) reach data-island-props; ` +
      `${dropCount} do NOT; ${scan.untraceableKeys} untraceable (boolean/number carry no ` +
      `identity); ${scan.stale.length} stale exemption(s) of ${EXPECTED_STOPS.size}; ` +
      `read side: ${scan.survey.direct} direct + ${scan.survey.passedWhole} pass-whole into ` +
      `${scan.survey.builders.length} helper(s) + ${scan.survey.dynamic} dynamic-key ` +
      `\`rawProps\` site(s); not covered: ${SCOPE_NOTES.join('; ')}.`
  )
  if (dropCount > 0 || scan.stale.length > 0) console.log(report)

  return { ok: true, report }
}

const main = async (): Promise<void> => {
  const quiet = process.argv.includes('--quiet')
  const table = process.argv.includes('--table')

  const scan = await scanIslandTypes()
  assertHarnessSeesTheIncident(scan.reports)

  if (table) {
    console.log(formatTable(scan.reports))
    console.log('')
    console.log(
      `${scan.forwardedKeys}/${scan.declaredKeys} declared field(s) forwarded; ` +
        `${scan.untraceableKeys} untraceable.`
    )
    console.log(
      `rawProps reads: ${scan.survey.direct} direct, ${scan.survey.passedWhole} pass-whole ` +
        `(${scan.survey.builders.join(', ')}), ${scan.survey.dynamic} dynamic-key.`
    )
    process.exit(0)
  }

  console.log(formatReport(scan.reports, scan.stale, scan.survey))
  if (!quiet) {
    console.log('')
    console.log(formatTable(scan.reports))
    console.log('')
    scopeNote('island-props-forwarding', `Not covered: ${SCOPE_NOTES.join('; ')}.`)
  }
  // Report-only: findings never set a non-zero exit.
  process.exit(0)
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-island-props-forwarding failed: ${message}`)
    process.exit(2)
  })
}
