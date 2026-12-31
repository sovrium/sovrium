/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { GraphTypeLiteral, graphFields } from './fields'

describe('GraphTypeLiteral', () => {
  test('should decode its own type name and refuse another', () => {
    // GIVEN: the literal that selects this component's arm of the union
    // WHEN / THEN: only its own name decodes
    expect(Schema.decodeSync(GraphTypeLiteral)('graph')).toBe('graph')
    expect(() => Schema.decodeUnknownSync(GraphTypeLiteral)('not-a-graph')).toThrow()
  })

  test('should be named so the catalogue and the introspector can find it', () => {
    // GIVEN: `catalogedTypesOf` pulls every `*TypeLiteral` from the category
    // barrel, and `introspectType` pairs `<Base>TypeLiteral` with a bag named
    // `<base>Fields` by convention with NO fallback behind it
    // WHEN / THEN: the literal's value is the exact kebab name of the bag's
    // base, so the pairing resolves. A mismatch makes the type vanish from the
    // design-system console and renders an empty drawing — neither loud.
    expect(Schema.decodeSync(GraphTypeLiteral)('graph')).toBe('graph')
  })
})

describe('graphFields', () => {
  test('should declare the graph component fields', () => {
    // GIVEN: the field record this module exists to hold — a dropped or
    // renamed key silently changes what a config may declare on a `graph`
    // component, and nothing else in the tree names them
    expect(Object.keys(graphFields)).toEqual(
      expect.arrayContaining([
        'dataSource',
        'layout',
        'columns',
        'lanes',
        'selection',
        'publishes',
        'flag',
        'legend',
        'label',
        'emptyMessage',
      ])
    )
  })

  test('should spread the shared field modules', () => {
    // GIVEN: `coreFields`, `responsiveFields`, `visibilityFields`, `i18nFields`
    // and `dataBoundFields` are composed in
    // WHEN / THEN: at least one key from each survives the spread, so a renamed
    // module does not silently drop a whole family of options
    const keys = Object.keys(graphFields)
    expect(keys).toContain('props')
    expect(keys).toContain('responsive')
    expect(keys).toContain('visibility')
    expect(keys).toContain('i18n')
    expect(keys).toContain('autoSave')
  })

  test('should declare EVERY top-level field optional', () => {
    // GIVEN: the convention every sibling follows — a graph missing its columns
    // renders its empty state rather than refusing to boot the app. The two
    // REQUIRED keys in this component (`columns[].kinds` + `columns[].label`,
    // and `selection.mode`) are required only once their containing object
    // exists, exactly as `cell.flag`'s two halves are on `matrix`.
    const decode = Schema.decodeUnknownSync(Schema.Struct(graphFields))
    expect(decode({})).toEqual({})
  })
})

describe('graphFields.flag — one marked node field, named in words', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(graphFields))

  test('should decode a flag naming a node field and the word for it', () => {
    // GIVEN: a graph marking the nodes a finding names
    // WHEN / THEN: both halves survive decoding as written
    expect(decode({ flag: { field: 'inFinding', label: 'Named by a finding' } })).toEqual({
      flag: { field: 'inFinding', label: 'Named by a finding' },
    })
  })

  test('should refuse a flag missing either half', () => {
    // GIVEN: a mark nobody can name, and a word attached to nothing
    // WHEN / THEN: neither shape decodes, exactly as `matrix.cell.flag` refuses them
    expect(() => decode({ flag: { field: 'inFinding' } })).toThrow('label')
    expect(() => decode({ flag: { label: 'Named by a finding' } })).toThrow('field')
  })

  test('should refuse an empty field or an empty label', () => {
    expect(() => decode({ flag: { field: '', label: 'Deprecated' } })).toThrow()
    expect(() => decode({ flag: { field: 'deprecated', label: '' } })).toThrow()
  })
})

describe('graphFields.dataSource — the OVERRIDE', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(graphFields))

  test('should accept the graph binding', () => {
    // GIVEN: the graph-specific source, spread AFTER `dataBoundFields` so it
    // replaces the shared rows-list one
    const result = decode({
      dataSource: { system: { endpoint: '/api/admin/organisation/graph' } },
    })
    expect(
      result.dataSource !== undefined && 'system' in result.dataSource
        ? result.dataSource.system.endpoint
        : undefined
    ).toBe('/api/admin/organisation/graph')
  })

  test('should REFUSE the DB-table binding the override replaced', () => {
    // The assertion that proves the override took effect at all. Without it,
    // a `dataSource` key spread in the wrong ORDER — before `dataBoundFields`
    // rather than after — would leave the shared union in place, `{ table }`
    // would decode, and nothing would be red until render.
    expect(() => decode({ dataSource: { table: 'invoices' } })).toThrow()
  })

  test('should DROP a shared rows-list key rather than refusing it', () => {
    // The other half of the override, and it is weaker: the app schema is not
    // `strictKeys`, so `rowsKey` — the word an author reaching for the shared
    // vocabulary would write — is silently discarded and the drawing reads the
    // default `edges`. Pinned so the refusal above is not read as covering it.
    const result = decode({
      dataSource: { system: { endpoint: '/api/admin/roles', rowsKey: 'roles' } },
    })
    expect(result.dataSource).toEqual({ system: { endpoint: '/api/admin/roles' } })
  })
})

describe('graphFields.publishes — the SHIPPED publisher half, reused verbatim', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(graphFields))

  test('should accept a channel paired with the param the id is published under', () => {
    const result = decode({ publishes: { bindTo: 'org-selection', param: 'node' } })
    expect(result.publishes?.bindTo).toBe('org-selection')
    expect(result.publishes).toMatchObject({ param: 'node' })
  })

  test('should refuse a channel with no param — BOTH keys are required', () => {
    // `SharedFilterPublisherSchema` requires both, although it is tempting to
    // write `publishes: { bindTo: 'org-selection' }` with no `param`.
    // That spelling is wrong against the shipped bus, not the other way round:
    // there is no defensible default for `param`, because guessing the
    // component's own id would publish `?org-selection=` to an endpoint
    // reading something else — a filter that validates and narrows nothing.
    expect(() => decode({ publishes: { bindTo: 'org-selection' } })).toThrow()
    expect(() => decode({ publishes: { param: 'node' } })).toThrow()
  })
})

describe('graphFields — the whole component of the board of record', () => {
  test('should decode the Organisation page’s Map declaration', () => {
    // GIVEN: the config the `graph` type exists to make expressible, written out in
    // full — and note `groupBy: 'kind'` rather than
    // `'role'`, which names a field `organisationNodeSchema` does not carry.
    const decode = Schema.decodeUnknownSync(Schema.Struct(graphFields))
    const result = decode({
      dataSource: { system: { endpoint: '/api/admin/organisation/graph' } },
      layout: 'layered',
      columns: [
        { kinds: ['person', 'agent'], label: 'Principals', groupBy: 'kind' },
        {
          kinds: ['role', 'team', 'open'],
          label: 'Grant sources',
          sortBy: 'level',
          sortDirection: 'desc',
        },
        {
          kinds: ['table', 'page', 'form', 'bucket', 'agent-resource'],
          label: 'Resources',
          groupBy: 'family',
        },
      ],
      selection: { mode: 'single', reach: 'downstream' },
      publishes: { bindTo: 'org-selection', param: 'node' },
      legend: true,
      label: 'How access reaches each resource',
      emptyMessage: 'No configuration to map.',
    })

    // WHEN / THEN: the column ORDER survives — it is the drawing's left-to-right
    // order and the one fact a pair of named axes could not have carried
    expect(result.columns?.map((column) => column.label)).toEqual([
      'Principals',
      'Grant sources',
      'Resources',
    ])
    expect(result.layout).toBe('layered')
    // Ordered by DECLARATION rather than by whatever the endpoint emitted —
    // ascending would put `viewer` above `owner`, the ladder upside down.
    expect(result.columns?.[1]?.sortDirection).toBe('desc')
    expect(result.selection?.reach).toBe('downstream')
    expect(result.publishes).toMatchObject({ param: 'node' })
    expect(result.legend).toBe(true)
    expect(result.label).toBe('How access reaches each resource')
    expect(result.emptyMessage).toBe('No configuration to map.')
  })

  test('should refuse an empty columns array', () => {
    // `columns: []` is a drawing with nowhere to place a node. Absence already
    // means "declare no columns and render the empty state", so the empty array
    // has no reading of its own.
    const decode = Schema.decodeUnknownSync(Schema.Struct(graphFields))
    expect(() => decode({ columns: [] })).toThrow()
  })

  test('should decode the Organisation page’s Processes declaration', () => {
    // GIVEN: the lanes half of the same page, which `layout: 'lanes'` makes
    // expressible. `sortBy` is on the SPINE and nowhere near the stations:
    // lanes have no structural order among themselves, where a lane's stations
    // are already ordered by the chain the edges describe.
    const decode = Schema.decodeUnknownSync(Schema.Struct(graphFields))
    const result = decode({
      dataSource: { system: { endpoint: '/api/admin/organisation/graph' } },
      layout: 'lanes',
      lanes: {
        kinds: ['automation'],
        label: 'Mechanism',
        sortBy: 'label',
        stations: { kinds: ['step'], label: 'Trigger → steps → writes' },
      },
      selection: { mode: 'single', reach: 'downstream' },
      label: 'What each automation does, in order',
      emptyMessage: 'No process to map.',
    })

    expect(result.layout).toBe('lanes')
    expect(result.lanes?.kinds).toEqual(['automation'])
    expect(result.lanes?.stations.kinds).toEqual(['step'])
    expect(result.lanes?.stations.label).toBe('Trigger → steps → writes')
    expect(result.lanes?.sortBy).toBe('label')
  })

  test('should decode `layout: lanes` with NO lanes key — the empty state, not a refusal', () => {
    // The platform's existing answer to "declared nothing to draw", and a
    // MECHANICAL fact rather than a preference: relating a `layout` value to a
    // sibling key's presence needs a per-branch refinement hook
    // `buildComponentUnion` does not have. `layout: 'layered'` with no
    // `columns` behaves identically, which is the consistency being pinned.
    const decode = Schema.decodeUnknownSync(Schema.Struct(graphFields))
    expect(decode({ layout: 'lanes' }).lanes).toBeUndefined()
    expect(decode({ layout: 'layered' }).columns).toBeUndefined()
  })

  test('should DECODE columns beside lanes — the pair is refused one layer out', () => {
    // Pinned as a NEGATIVE so the refusal is not mistaken for a schema rule it
    // is not. Both keys decode here; the pair is refused BY NAME at boot in
    // `component-xor-rules.ts`, at the one decode boundary every seam rides.
    // Asserting a throw here would pass the day somebody moved the rule and
    // broke `sovrium validate`'s message, which is the part authors read.
    const decode = Schema.decodeUnknownSync(Schema.Struct(graphFields))
    const result = decode({
      layout: 'lanes',
      columns: [{ kinds: ['person'], label: 'Principals' }],
      lanes: {
        kinds: ['automation'],
        label: 'Mechanism',
        stations: { kinds: ['step'], label: 'Steps' },
      },
    })
    expect(result.columns).toHaveLength(1)
    expect(result.lanes?.label).toBe('Mechanism')
  })

  test('should refuse an empty accessible name and an empty empty-message', () => {
    // `label: ''` is not "unnamed": absence already means the drawing is
    // `aria-hidden` and the twin carries the facts alone, so an empty string is
    // a second spelling for a state that already has one.
    const decode = Schema.decodeUnknownSync(Schema.Struct(graphFields))
    expect(() => decode({ label: '' })).toThrow()
    expect(() => decode({ emptyMessage: '' })).toThrow()
  })
})
