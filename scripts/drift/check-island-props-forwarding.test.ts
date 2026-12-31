/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Island Props Forwarding survey.
 *
 * POSTURE: the detector's whole value is that it FIRES. A drift check nobody has
 * seen fail is not known to work — and this one is REPORT-ONLY, so it can never
 * announce its own breakage through a red build. That makes the tests the only
 * place the firing is proven, and it makes the negative controls unusually
 * load-bearing: a survey that reports a forwarded field as dropped is noise, and
 * noise is how a report-only check becomes a file nobody opens.
 *
 * Five groups:
 *   1. SENTINEL CONSTRUCTION — every schema shape, and the two that carry no
 *      identity, because a string sentinel through an `Array.isArray` guard is
 *      how a naive version invents phantom drops.
 *   2. FIELD-MAP RESOLUTION — the `<type>Fields` convention, and the THROW that
 *      stops an unresolvable type from being silently uncovered.
 *   3. THE ROUND TRIP — a real forwarded field, a real dropped one, exemptions,
 *      and the no-payload case.
 *   4. EXEMPTIONS AND THE RAWPROPS SURVEY — stale detection in every shape, and
 *      the three access shapes this check counts to size its own blind spot.
 *   5. LIVE-REPOSITORY CANARY — the real registry, the real schema.
 */

import { describe, expect, test } from 'bun:test'
import { Schema, type SchemaAST } from 'effect'
import { islandComponents } from '@/presentation/render/registry/island-components'
import { EXPECTED_STOPS, NO_ISLAND_TYPES } from '../lib/drift/island-props-exceptions'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  assertHarnessSeesTheIncident,
  buildSentinel,
  exemptionFor,
  fieldsBindingName,
  findStaleStops,
  formatReport,
  formatTable,
  loadFieldKeys,
  resolveFieldsBinding,
  markersIn,
  renderIsland,
  runIslandPropsForwardingDrift,
  runType,
  scanIslandTypes,
  type TypeReport,
} from './check-island-props-forwarding'
import {
  loadRegistrySources,
  surveyRawPropsAccess,
  type RawPropsSurvey,
} from './check-island-props-forwarding-survey'
import type { ComponentType } from '@/domain/models/app/pages/components'
import type { ComponentRenderer } from '@/presentation/render/registry/component-dispatch-config'
import type { ReactElement } from 'react'

// =============================================================================
// Helpers
// =============================================================================

/** Every Effect `Schema` exposes its `ast`; the declared type is deliberately
 * structural so a fixture may be a Struct, a Union, a Literal or a primitive. */
const sentinelOf = (schema: { readonly ast: SchemaAST.AST }) => buildSentinel(schema.ast, 'k')

const survey = (source: string): RawPropsSurvey =>
  surveyRawPropsAccess([{ path: 'fixture.tsx', source }])

const EMPTY_SURVEY: RawPropsSurvey = { direct: 0, passedWhole: 0, dynamic: 0, builders: [] }

/**
 * A SYNTHETIC host: the real renderer for `type`, with `key` removed from its
 * `data-island-props` at the boundary. It drops that key by construction, so a
 * test built on it stays a positive control whatever the live renderer does.
 *
 * Never key a "this fires" test on a LIVE drop instead: the test would go red on
 * the day the renderer is repaired, a canary that dies of good news.
 */
const rendererDroppingFrom = (type: string, key: string): ComponentRenderer => {
  if (!Object.hasOwn(islandComponents, type)) throw new Error(`fixture: ${type} renderer is gone`)
  return (config) => {
    const element = renderIsland(config) as ReactElement<Record<string, unknown>> | null
    const payload = element?.props['data-island-props']
    if (element === null || typeof payload !== 'string') return element
    const parsed = JSON.parse(payload) as Record<string, unknown>
    const { [key]: _removed, ...rest } = parsed
    return { ...element, props: { ...element.props, 'data-island-props': JSON.stringify(rest) } }
  }
}

// =============================================================================
// 1. Sentinel construction
// =============================================================================

describe('buildSentinel', () => {
  test('a string field gets a traceable string', () => {
    const sentinel = sentinelOf(Schema.String)
    expect(sentinel?.value).toBe('__s__k')
    expect(sentinel?.markers).toEqual(['__s__k'])
  })

  test('a string LITERAL union is still traceable — the payload is not decoded', () => {
    expect(sentinelOf(Schema.Literals(['a', 'b']))?.value).toBe('__s__k')
  })

  test('an ARRAY field gets an array, so an `Array.isArray` guard still passes', () => {
    // The phantom-drop bug in one sentence: `navigation-menu` reads
    // `Array.isArray(component.navItems) ? … : rawProps?.navItems`, so a string
    // sentinel fails the guard, falls through to an empty bag, and a perfectly
    // forwarded prop reads as dropped.
    const sentinel = sentinelOf(Schema.Array(Schema.String))
    expect(Array.isArray(sentinel?.value)).toBe(true)
    expect(sentinel?.value).toEqual(['__s__k[0]'])
  })

  test('an OBJECT field gets an object whose declared sub-keys each carry a marker', () => {
    const sentinel = sentinelOf(Schema.Struct({ table: Schema.String, view: Schema.String }))
    expect(sentinel?.value).toEqual({ table: '__s__k.table', view: '__s__k.view' })
    expect(sentinel?.markers).toEqual(['__s__k.table', '__s__k.view'])
  })

  test('an array OF objects carries the sub-key markers too', () => {
    const sentinel = sentinelOf(Schema.Array(Schema.Struct({ label: Schema.String })))
    expect(sentinel?.value).toEqual([{ label: '__s__k[0].label' }])
  })

  test('an OPTIONAL field is unwrapped rather than treated as a union', () => {
    const struct = Schema.Struct({ k: Schema.optional(Schema.String) })
    const signature = (struct.ast as SchemaAST.Objects).propertySignatures[0]!
    expect(buildSentinel(signature.type, 'k')?.value).toBe('__s__k')
  })

  test('an OPEN record gets a probe key', () => {
    expect(sentinelOf(Schema.Record(Schema.String, Schema.Unknown))?.value).toEqual({
      probe: '__s__k',
    })
  })

  test('a BOOLEAN field is untraceable — `true` in a payload proves nothing', () => {
    expect(sentinelOf(Schema.Boolean)).toBeUndefined()
  })

  test('a NUMBER field is untraceable — a renderer that clamps would rewrite the marker', () => {
    // `Schema.Number` IS the subject here, not an incidental choice: it is what
    // real island props declare, and the assertion is that THAT node yields no
    // sentinel. Swapping in `Schema.Finite` would test a different AST node and
    // stop covering the one the survey actually walks.
    // @effect-diagnostics-next-line schemaNumber:off
    expect(sentinelOf(Schema.Number)).toBeUndefined()
  })

  test('a struct whose every leaf is untraceable is itself untraceable', () => {
    // Same reason as above — the leaf node under test must stay `Schema.Number`.
    // @effect-diagnostics-next-line schemaNumber:off
    expect(sentinelOf(Schema.Struct({ a: Schema.Boolean, b: Schema.Number }))).toBeUndefined()
  })

  test('a mixed struct keeps only the traceable leaves', () => {
    const sentinel = sentinelOf(Schema.Struct({ a: Schema.Boolean, b: Schema.String }))
    expect(sentinel?.value).toEqual({ b: '__s__k.b' })
  })

  test('a union picks the first traceable member', () => {
    expect(sentinelOf(Schema.Union([Schema.Boolean, Schema.String]))?.value).toBe('__s__k')
  })

  test('depth is bounded, so a recursive schema cannot hang the walk', () => {
    const deep = Schema.Struct({ a: Schema.Struct({ b: Schema.Struct({ c: Schema.String }) }) })
    expect(buildSentinel(deep.ast, 'k', 1)).toBeUndefined()
  })
})

describe('markersIn', () => {
  test('finds markers at the root, nested, and inside arrays', () => {
    expect([...markersIn({ a: '__s__x', b: [{ c: '__s__y' }] })].sort()).toEqual([
      '__s__x',
      '__s__y',
    ])
  })

  test('ignores ordinary strings', () => {
    expect(markersIn({ label: 'Open', n: 3, ok: true }).size).toBe(0)
  })
})

// =============================================================================
// 2. Field-map resolution
// =============================================================================

describe('resolveFieldsBinding', () => {
  test('a listed exception resolves to its pre-rename export', () => {
    expect(resolveFieldsBinding('sheet', { drawerFields: {} })).toBe('drawerFields')
  })

  test('an unlisted type follows the convention', () => {
    expect(resolveFieldsBinding('filter-bar', {})).toBe('filterBarFields')
  })

  test('a STALE exception throws once the conventional export exists', () => {
    expect(() => resolveFieldsBinding('sheet', { drawerFields: {}, sheetFields: {} })).toThrow(
      /delete the row/
    )
  })
})

describe('fieldsBindingName', () => {
  test('camel-cases a kebab type', () => {
    expect(fieldsBindingName('filter-bar')).toBe('filterBarFields')
    // Three segments, on a name no live type carries — the function is a pure
    // string transform, so a synthetic input is honest here. The arity is what
    // this pins, not the name.
    expect(fieldsBindingName('a-b-c')).toBe('aBCFields')
  })

  test('leaves an already-camel type alone', () => {
    expect(fieldsBindingName('searchInput')).toBe('searchInputFields')
  })
})

describe('loadFieldKeys', () => {
  test('reads through Schema.Struct, so `Schema.optional` signatures resolve', () => {
    // The raw fields record holds `PropertySignature` objects, whose `.ast` is a
    // declaration rather than a type. Reading them directly yields ZERO
    // traceable keys — measured: 249 of 249 came back untraceable.
    const { sentinels } = loadFieldKeys('table')
    expect(sentinels.size).toBeGreaterThan(10)
    expect(sentinels.has('summary')).toBe(true)
  })

  test('excludes the discriminant and the open bag', () => {
    const { sentinels, untraceable } = loadFieldKeys('table')
    expect(sentinels.has('type')).toBe(false)
    expect(sentinels.has('props')).toBe(false)
    expect(untraceable).not.toContain('props')
  })

  test('reports boolean fields as untraceable rather than dropped', () => {
    expect(loadFieldKeys('table').untraceable).toContain('striped')
  })

  test('THROWS for a type whose `<type>Fields` export cannot be resolved', () => {
    // A silently-skipped type is a type this check stops covering while still
    // printing a clean summary.
    expect(() => loadFieldKeys('no-such-component')).toThrow(/no `noSuchComponentFields` export/)
  })
})

// =============================================================================
// 3. The round trip
// =============================================================================

describe('runType', () => {
  test('sees a field that IS forwarded — the canary `summary` prop', () => {
    const { report } = runType('table', EXPECTED_STOPS)
    expect(report.forwarded).toContain('summary')
    expect(report.dropped).not.toContain('summary')
  })

  test('FIRES on a field that is declared and never reaches the payload', () => {
    // A synthetic host that strips `menus` from the payload: the schema
    // declares the field, the element props carry it, and it never arrives.
    const { report } = runType('menubar', EXPECTED_STOPS, rendererDroppingFrom('menubar', 'menus'))
    expect(report.dropped).toContain('menus')
    expect(report.forwarded).not.toContain('menus')
  })

  test('an exempted field is neither forwarded nor reported', () => {
    const { report, usedStops } = runType('menubar', EXPECTED_STOPS)
    expect(report.exempted).toContain('visibility')
    expect(report.dropped).not.toContain('visibility')
    expect(usedStops).toContain('*.visibility')
  })

  test('with NO exemptions the module keys surface, proving the allow-list is load-bearing', () => {
    const { report } = runType('menubar', new Map())
    expect(report.dropped).toContain('visibility')
    expect(report.exempted).toEqual([])
  })

  test('a per-type exemption beats the absence of a wildcard', () => {
    // Run against the synthetic dropping host, so the exemption has a real drop
    // to absorb — against a host that forwards `menus`, this would pass vacuously.
    const { report } = runType(
      'menubar',
      new Map([['menubar.menus', 'a deliberate stop']]),
      rendererDroppingFrom('menubar', 'menus')
    )
    expect(report.exempted).toContain('menus')
    expect(report.dropped).not.toContain('menus')
  })

  test('NO live type is in the no-payload state, and the branch stays covered', () => {
    // The state: a renderer that emits a marker with no `data-island-props`, so
    // no declared field can reach the browser through it. A type that does not
    // hydrate emits no MARKER at all.
    //
    // `runType` still has to answer for a renderer that emits a bare marker, so
    // the synthetic fixtures above cover the branch, and this assertion pins that
    // no live type is in the state.
    const live = (Object.keys(islandComponents) as readonly ComponentType[]).filter(
      (type) => !NO_ISLAND_TYPES.has(type)
    )
    const noPayload = live.filter((type) => runType(type, EXPECTED_STOPS).report.noPayload)
    expect(noPayload).toEqual([])
  })

  test('a renderer drawn for signed-in readers only is walked, not read as no-payload', () => {
    // `notification-bell` returns `null` without a session. Rendered without
    // one, the harness read it as a bare marker and walked none of its fields;
    // `runType` now draws every renderer for a signed-in member.
    const { report } = runType('notification-bell', EXPECTED_STOPS)
    expect(report.noPayload).toBe(false)
    expect(report.forwarded).toContain('label')
  })

  test('every NO_ISLAND_TYPES row is registered and really ships no island', () => {
    for (const type of NO_ISLAND_TYPES.keys()) {
      expect(Object.keys(islandComponents)).toContain(type)
      expect(runType(type, EXPECTED_STOPS).report.noPayload).toBe(true)
    }
  })

  test('THROWS for a type with no registered renderer', () => {
    // A name the component union has never carried.
    expect(() => runType('not-a-component-type', EXPECTED_STOPS)).toThrow()
  })
})

describe('exemptionFor', () => {
  const stops: ReadonlyMap<string, string> = new Map([
    ['*.visibility', 'w'],
    ['dialog.title', 's'],
  ])

  test('prefers the specific entry over the wildcard', () => {
    const both: ReadonlyMap<string, string> = new Map([
      ['*.title', 'w'],
      ['dialog.title', 's'],
    ])
    expect(exemptionFor(both, 'dialog', 'title')).toBe('dialog.title')
  })

  test('falls back to the wildcard', () => {
    expect(exemptionFor(stops, 'menubar', 'visibility')).toBe('*.visibility')
  })

  test('a specific entry does not leak to another type', () => {
    expect(exemptionFor(stops, 'drawer', 'title')).toBeUndefined()
  })
})

// =============================================================================
// 4. Exemptions and the rawProps survey
// =============================================================================

describe('findStaleStops', () => {
  test('reports a wildcard that no type used', () => {
    const stale = findStaleStops(new Map([['*.visibility', 'w']]), new Set())
    expect(stale[0]?.key).toBe('*.visibility')
    expect(stale[0]?.reason).toMatch(/no island type stopped this field/)
  })

  test('reports a per-type entry that no longer stops anything, with its own wording', () => {
    const stale = findStaleStops(new Map([['dialog.title', 's']]), new Set())
    expect(stale[0]?.reason).toMatch(/this type did not stop this field/)
  })

  test('stays quiet for an entry that did work', () => {
    expect(findStaleStops(new Map([['*.visibility', 'w']]), new Set(['*.visibility']))).toEqual([])
  })
})

describe('surveyRawPropsAccess', () => {
  test('counts a direct property read and a literal index as DIRECT', () => {
    const result = survey("const a = rawProps?.label\nconst b = rawProps?.['title']\n")
    expect(result.direct).toBe(2)
    expect(result.dynamic).toBe(0)
  })

  test('counts a NON-literal index as DYNAMIC — the shape nothing can resolve', () => {
    const result = survey('const a = rawProps?.[key]\n')
    expect(result.dynamic).toBe(1)
    expect(result.direct).toBe(0)
  })

  test('counts the bag handed WHOLE into a helper, and names the helper', () => {
    const result = survey('const p = buildSelectProps(rawProps, elementProps)\n')
    expect(result.passedWhole).toBe(1)
    expect(result.builders).toEqual(['buildSelectProps'])
  })

  test('does not count an unrelated identifier that merely contains the name', () => {
    const result = survey('const a = notRawProps?.label\nconst b = myRawProps\n')
    expect(result).toEqual(EMPTY_SURVEY)
  })

  test(
    'the real registry has all three shapes — this is the blind spot, measured',
    async () => {
      const result = surveyRawPropsAccess(await loadRegistrySources())
      expect(result.direct).toBeGreaterThan(20)
      expect(result.passedWhole).toBeGreaterThan(10)
      // The dynamic sites are why gating on extracted read-keys is unsound.
      expect(result.dynamic).toBeGreaterThan(0)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

describe('formatReport', () => {
  const dropped: TypeReport = {
    type: 'menubar',
    noPayload: false,
    forwarded: [],
    dropped: ['menus'],
    exempted: ['visibility'],
    untraceable: [],
  }

  test('the clean report says so', () => {
    expect(formatReport([], [], EMPTY_SURVEY)).toMatch(/Every traceable schema-declared field/)
  })

  test('a finding names the type, the key, and that this never fails the build', () => {
    const report = formatReport([dropped], [], EMPTY_SURVEY)
    expect(report).toContain('menubar')
    expect(report).toContain('-> menus')
    expect(report).toMatch(/REPORT-ONLY/)
  })

  test('a finding is framed as a question, not a verdict', () => {
    // The framing IS the design: a stop may be deliberate, and a reader who
    // treats every line as a bug will stop reading the file.
    expect(formatReport([dropped], [], EMPTY_SURVEY)).toMatch(/a QUESTION, not a verdict/)
  })

  test('a no-payload renderer gets its own section', () => {
    const report = formatReport(
      [
        {
          type: 'modal',
          noPayload: true,
          forwarded: [],
          dropped: [],
          exempted: [],
          untraceable: [],
        },
      ],
      [],
      EMPTY_SURVEY
    )
    expect(report).toContain('NO PAYLOAD (1)')
  })

  test('the unresolvable read side is printed alongside the findings', () => {
    const report = formatReport([dropped], [], {
      direct: 68,
      passedWhole: 68,
      dynamic: 3,
      builders: ['buildSelectProps'],
    })
    expect(report).toContain('3 dynamic-key site(s)')
  })

  test('stale exemptions surface even with no findings', () => {
    expect(formatReport([], [{ key: '*.visibility', reason: 'x' }], EMPTY_SURVEY)).toContain(
      'STALE EXPECTED_STOPS ENTRIES (1)'
    )
  })
})

describe('formatTable', () => {
  test('one line per type, with the forwarded ratio', () => {
    const line = formatTable([
      {
        type: 'menubar',
        noPayload: false,
        forwarded: ['a'],
        dropped: ['menus'],
        exempted: ['visibility'],
        untraceable: ['x'],
      },
    ])
    expect(line).toContain('1/ 3 forwarded')
    expect(line).toContain('dropped: menus')
    expect(line).toContain('[untraceable: x]')
  })
})

// =============================================================================
// 5. Live-repository canary
// =============================================================================

const rendererDropping = (key: string): ComponentRenderer => rendererDroppingFrom('table', key)

describe('live registry', () => {
  test('every EXPECTED_STOPS key is well-formed and justified', () => {
    for (const [key, justification] of EXPECTED_STOPS) {
      expect(key).toMatch(/^(\*|[a-zA-Z][\w-]*)\.[a-zA-Z][\w-]*$/)
      expect(justification.length).toBeGreaterThan(40)
    }
  })

  test('the whole island layer is walked, and no exemption is stale', async () => {
    const scan = await scanIslandTypes()
    expect(scan.reports.length).toBeGreaterThan(25)
    expect(scan.declaredKeys).toBeGreaterThan(180)
    expect(scan.stale).toEqual([])
  })

  test('the harness sees the Wave-4 incident — without this, every finding is noise', async () => {
    const scan = await scanIslandTypes()
    expect(() => assertHarnessSeesTheIncident(scan.reports)).not.toThrow()
  })

  test('the canary FIRES when the incident regresses', () => {
    expect(() =>
      assertHarnessSeesTheIncident([
        {
          type: 'table',
          noPayload: false,
          forwarded: ['columns'],
          dropped: ['summary'],
          exempted: [],
          untraceable: [],
        },
      ])
    ).toThrow(/exact Wave-4 incident/)
  })

  test('the canary FIRES when its anchor disappears', () => {
    expect(() => assertHarnessSeesTheIncident([])).toThrow(/no longer an island type/)
  })

  // -----------------------------------------------------------------------
  // INJECTED KNOWN-BAD FIXTURES.
  //
  // Everything above proves the check can LIST a field that is already
  // dropped, or that `assertHarnessSeesTheIncident` is a correct predicate
  // over a hand-written report. Neither proves the thing that matters: that a
  // field which forwards TODAY would be caught if it stopped.
  //
  // These run the real schema, the real sentinel builder, the real payload
  // parse — and one renderer with a single key removed at the boundary. The
  // equivalent injection was also performed by hand against the real
  // `extractDataTableProps` and both outcomes below reproduced exactly.
  // -----------------------------------------------------------------------

  test('INJECTED: a currently-forwarded NON-ANCHOR field flips to `dropped`', () => {
    // Control first: without the injection this field forwards. An injection
    // test whose target was already dropped would pass for the wrong reason.
    const clean = runType('table', EXPECTED_STOPS)
    expect(clean.report.forwarded).toContain('noMatchMessage')
    expect(clean.report.dropped).not.toContain('noMatchMessage')

    const injected = runType('table', EXPECTED_STOPS, rendererDropping('noMatchMessage'))

    expect(injected.report.dropped).toContain('noMatchMessage')
    expect(injected.report.forwarded).not.toContain('noMatchMessage')
  })

  test('INJECTED: dropping the ANCHOR field makes the canary THROW, not report', () => {
    // The half of this check that is NOT report-only. `summary` is the
    // anchor: if it stops forwarding, `assertHarnessSeesTheIncident` throws,
    // check-drift catches the throw, and the whole gate goes red. Verified end
    // to end by hand: the injected build printed
    // `✗ Island Props Forwarding` and exited 1.
    const injected = runType('table', EXPECTED_STOPS, rendererDropping('summary'))

    expect(injected.report.dropped).toContain('summary')
    expect(() => assertHarnessSeesTheIncident([injected.report])).toThrow(/exact Wave-4 incident/)
  })

  test('the two halves differ: a non-anchor regression is REPORTED, not thrown', () => {
    // Stated as an assertion because the ADR recorded the opposite ("a
    // regression there is quiet by construction"). Report-only covers the
    // findings LIST; it does not cover the canary or the harness floors.
    const injected = runType('table', EXPECTED_STOPS, rendererDropping('noMatchMessage'))

    expect(() => assertHarnessSeesTheIncident([injected.report])).not.toThrow()
  })

  test('the check is REPORT-ONLY: it returns ok even while reporting findings', async () => {
    const outcome = await runIslandPropsForwardingDrift()
    expect(outcome.ok).toBe(true)
    // And it is genuinely finding something today — an `ok: true` over an empty
    // report would make the report-only posture indistinguishable from a no-op.
    expect(outcome.report).toMatch(/never reached `data-island-props`|Every traceable/)
  })
})
