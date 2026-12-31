/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The walk's own tests, which are mostly FLOORS.
 *
 * A walker written against the wrong Effect AST tags does not throw — it
 * descends nowhere and publishes one flat level. That failure is invisible to
 * every assertion of the shape "the response decoded", so the tests that matter
 * here assert populations: a type reaches its own depth, the catalogue reaches
 * its own size, and a path four levels down is really addressed.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import {
  SCHEMA_OPTION_ROW_CAP,
  schemaOptionAt,
  schemaOptionGroupRows,
  schemaOptionTree,
  schemaOptionTreeFor,
} from '@/domain/models/app/design/schema-option-tree'
import {
  astOf,
  fieldBagOf,
  isSpread,
  type SchemaNode,
} from '@/domain/models/app/design/type-introspection'
import { LlmsSchema } from '@/domain/models/app/llms/llms'
import {
  CATALOG_COMPONENT_CATEGORIES,
  catalogedTypesOf,
} from '@/domain/models/app/pages/components/component-types/catalog'

const CATALOGUED = CATALOG_COMPONENT_CATEGORIES.flatMap((category) => catalogedTypesOf(category))

/**
 * Fixtures for the general walk, each isolating ONE property of it.
 *
 * Written here rather than borrowed from the catalogue because every one of
 * them asserts a shape the catalogue may legitimately stop having: a schema
 * losing its last `howTo` must not turn a test about `howTo` green.
 */
const HowToFixture = Schema.Struct({
  mode: Schema.optional(
    Schema.Literals(['compact', 'roomy']).pipe(
      Schema.annotate({
        description: 'How the thing renders.',
        defaultNote: 'compact',
        howTo: 'Reach for this only when the caller cannot batch.',
      })
    )
  ),
})

const NestedFixture = Schema.Struct({
  outer: Schema.optional(
    Schema.Struct({
      middle: Schema.optional(Schema.Struct({ leaf: Schema.optional(Schema.String) })),
    })
  ),
})

const DefaultFixture = Schema.Struct({
  withFallback: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed('fallback'))),
  plain: Schema.optional(Schema.String),
})

const RequiredFixture = Schema.Struct({ mandatory: Schema.String })

const UnionFixture = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('a'), shared: Schema.optional(Schema.String) }),
  Schema.Struct({
    kind: Schema.Literal('b'),
    shared: Schema.optional(Schema.String),
    only: Schema.optional(Schema.Finite),
  }),
])

/** The same splitter the partition uses, restated here so the test is its own oracle. */
const topLevelKeyOf = (path: string): string => path.split(/[.[]/)[0] ?? ''

describe('schemaOptionTree', () => {
  test('publishes a type’s OWN options and none of the shared modules', () => {
    const { items } = schemaOptionTree('button')
    const paths = items.map((row) => row.path)

    expect(paths).toContain('variant')
    // `button` accepts exactly seventy-three of its own options: thirty-one for the
    // fields it had first, counting the three container rows — `confirm`,
    // `confirm.input` and `disabledWhen` — beside their children (fourteen rows
    // for the predicate field and its operators), and thirty-one for
    // `editSelect`, the pre-filled picker — two of them `pollIntervalMs` and
    // `valueLabels` under `editSelect.optionsSource`, which the system source
    // gained for polling and for naming its codes. That subtree is the button's OWN:
    // an author writes `editSelect.optionsSource.table` on the button itself,
    // and the field is declared in the button's bag, not spread from a shared
    // module, so hiding it would hide options the button genuinely takes.
    // Ten more are the two read-state gates, `hiddenWhenRead` and
    // `disabledWhenRead`: each its container row, `component`, `channel`,
    // `state` and the list form `state[]`.
    // Walking the shared modules takes the count far higher — the
    // automation-action union and arbitrary HTML attributes — which describes
    // the schema's plumbing, not the button.
    expect(items).toHaveLength(72)
    expect(paths.some((path) => path.startsWith('action'))).toBe(false)
    expect(paths.some((path) => path.startsWith('visibility'))).toBe(false)
    expect(paths.some((path) => path.startsWith('props'))).toBe(false)
  })

  test('addresses a nested object with a dot and an array element with []', () => {
    const byPath = new Map(schemaOptionTree('table').items.map((row) => [row.path, row]))

    expect(byPath.get('pagination.pageSize')?.kind).toBe('number')
    expect(byPath.get('columns[].format')?.kind).toBe('enum')
    // Four levels down, which is the depth limit itself — proof the last level
    // is reached rather than cut one early.
    expect(byPath.get('dataSource.filter[].value')).toBeDefined()
  })

  test('a field accepting a scalar OR an object keeps BOTH kinds and its description', () => {
    // The row a reader consults to learn what `confirm` takes. Published as
    // `string` alone — which is what a naive descent into it costs — it is
    // contradicted by the seven `confirm.*` rows underneath it on the same
    // page, and an author who trusts the two leading columns of the table
    // writes the wrong config.
    const items = schemaOptionTree('button').items
    const confirm = items.find((row) => row.path === 'confirm')

    expect(confirm?.kind).toContain('string')
    expect(confirm?.kind).toContain('object')
    // And it says so in the schema's own words about the WHOLE field — the
    // sentence naming both forms, not the object form's narrower one, which
    // would describe half of what the kind column beside it advertises.
    expect(confirm?.description).toContain('A string is the prompt')
    expect(confirm?.description).toContain('An object adds')

    // ADDED to the subtree, never substituted for it — the direction that fails
    // if the parent row ever comes back at the cost of its children.
    expect(items.filter((row) => row.path.startsWith('confirm.')).length).toBeGreaterThan(1)
  })

  test('FLOOR: every path with children is itself published, across the catalogue', () => {
    // What no row COUNT can state: a path addressed by other rows but absent as
    // a row of its own. It reads as a field the schema does not accept while
    // its own options sit beneath it.
    const orphanedParents = CATALOGUED.flatMap((type) => {
      const paths = new Set(schemaOptionTree(type).items.map((row) => row.path))
      return [...paths]
        .map((path) => path.replace(/(\.[^.[\]]+|\[\])$/, ''))
        .filter((parent) => parent !== '' && !paths.has(parent))
        .map((parent) => `${type}:${parent}`)
    })

    expect(orphanedParents).toEqual([])
  })

  test('FLOOR: every row says what it accepts', () => {
    // A row whose kind is blank is unreadable in a table whose two leading
    // columns are the path and the kind, and a container that emitted its row
    // without one would satisfy the parent floor above while publishing that.
    const blank = CATALOGUED.flatMap((type) =>
      schemaOptionTree(type)
        .items.filter((row) => row.kind === '')
        .map((row) => `${type}:${row.path}`)
    )

    expect(blank).toEqual([])
  })

  test('publishes a closed union’s members, deduplicated', () => {
    const format = schemaOptionTree('table').items.find((row) => row.path === 'columns[].format')

    const values = format?.values ?? []
    expect(values).toContain('currency')
    expect(values).toContain('relative-date')
    expect(values.length).toBeGreaterThan(1)
    expect(new Set(values).size).toBe(values.length)
  })

  test('publishes one row per path, with the kinds of every branch merged', () => {
    const { items } = schemaOptionTree('table')
    const paths = items.map((row) => row.path)

    // `columns[]` is a union of a regular and an actions column, so
    // `columns[].label` is reached twice; `filter[].value` three times.
    expect(new Set(paths).size).toBe(paths.length)
    const value = items.find((row) => row.path === 'dataSource.filter[].value')
    expect(value?.kind).toContain('string')
    expect(value?.kind).toContain('number')
  })

  test('publishes the field’s OWN words first, silence second, a branch’s never', () => {
    const byPath = new Map(schemaOptionTree('table').items.map((row) => [row.path, row]))

    // OWN WORDS: `dataSource.filter[].value` is reached through five branches
    // and the union itself is annotated, so that whole-field sentence is what
    // the row carries — the only one covering every kind it publishes.
    const value = byPath.get('dataSource.filter[].value')
    expect(value?.kind).toContain('string')
    expect(value?.kind).toContain('number')
    expect(value?.description).toContain('Literal value')
    // NEVER A BRANCH'S, which is the direction that fails if the ordering ever
    // collapses back to picking whichever branch is found first: two of those
    // five are the `$currentUser` and route-param references, and their prose
    // labels a row accepting five kinds as though it took only a reference.
    expect(value?.description).not.toContain('Server-resolved reference')

    // SILENCE: `bulkActions[].action.onSuccess` is reached through the whole
    // action union, and its branches answer with two different schemas that
    // each describe themselves — `ActionResponse` ("behavior after action
    // success or failure") on the auth, crud, automation and navigate
    // branches, `FetchSuccessResponse` (a toast slot plus `status`, `close`
    // and `reload`) on the fetch one. No sentence about the field as a whole
    // exists to outrank them, and two sentences about two branches do not
    // concatenate into a sentence about the field. A merge that collapsed back
    // to picking whichever branch is found first would publish the `auth`
    // one — the union's first member carrying the key — over a row that also
    // accepts the fetch shape.
    //
    // `columns[].label` is not used here: both column kinds share one sentence
    // covering both, so it sits in the AGREEING direction below. A silence fixture has
    // to name a path whose branches really do describe different things,
    // because a row that is merely undescribed goes green here and then flips
    // the moment somebody writes its missing sentence.
    expect(byPath.get('bulkActions[].action.onSuccess')?.description).toBeUndefined()

    // AGREEING: a path no branch contradicts keeps the schema's own words.
    // Without this direction the assertion above passes against a merge that
    // dropped every description wholesale. `rowHeight` is reached once;
    // `columns[].label` is reached through both column kinds and is the case
    // that matters here, since it proves a HARMONISED shared sentence
    // publishes rather than being silenced for arriving twice.
    expect(byPath.get('rowHeight')?.description).toBeDefined()
    expect(byPath.get('columns[].label')?.description).toBeDefined()
  })

  test('FLOOR: the disagreement rule silences a minority of rows, not the column', () => {
    // What this floors is invisible to the test above: a rule that resolved to
    // `undefined` whenever a group held more than one row would satisfy both
    // directions there and still empty the description column across the
    // catalogue. Most rows are reached once.
    const rows = CATALOGUED.flatMap((type) => schemaOptionTree(type).items)
    const described = rows.filter((row) => row.description !== undefined)

    expect(described.length).toBeGreaterThan(rows.length / 2)
  })

  test('marks a depth-cut subtree instead of dropping it, and leaves reached rows unmarked', () => {
    const { items } = schemaOptionTree('table')

    const cut = items.filter((row) => row.truncated === true)
    expect(cut.length).toBeGreaterThan(0)
    expect(cut.some((row) => row.path.startsWith('bulkActions'))).toBe(true)

    // ABSENT, not `false`: the console tells the two apart by presence.
    expect(items.find((row) => row.path === 'rowHeight')?.truncated).toBeUndefined()
    expect(items.find((row) => row.path === 'rowHeight')?.values).toEqual([
      'short',
      'medium',
      'tall',
    ])
  })

  test('answers an empty tree for a name that is not a catalogued type', () => {
    expect(schemaOptionTree('buton')).toEqual({ items: [], capped: false, groups: [] })
    expect(schemaOptionTree('')).toEqual({ items: [], capped: false, groups: [] })
  })

  test('leaves the cap unfired on today’s catalogue, and reports it as a flag', () => {
    // A cap that fires routinely reports "incomplete" on a complete list. The
    // largest type must sit under it, which is what makes `capped` a flag
    // rather than a constant.
    for (const type of CATALOGUED) {
      expect(schemaOptionTree(type).capped).toBe(false)
    }
    const largest = Math.max(...CATALOGUED.map((type) => schemaOptionTree(type).items.length))
    expect(largest).toBeLessThan(SCHEMA_OPTION_ROW_CAP)
    // …and not so far under it that the cap is decoration.
    expect(largest).toBeGreaterThan(100)
  })

  test('FLOOR: the catalogue as a whole reaches past one flat level', () => {
    // The failure this floor exists for: a walk against the wrong AST tags
    // returns the top level of every type and throws nowhere. That publishes
    // roughly one row per declared field, far under this floor.
    const total = CATALOGUED.reduce((sum, type) => sum + schemaOptionTree(type).items.length, 0)

    expect(CATALOGUED.length).toBeGreaterThanOrEqual(80)
    expect(total).toBeGreaterThan(1200)
  })

  test('a type answering NO options is one that declares none of its own', () => {
    // Fifteen types — `divider`, `spacer`, `icon` — accept only what the shared
    // modules give them, so an empty Configuration section is the honest answer
    // and the detail route names the modules. Asserting the reason rather than
    // the count is what separates that from a walk that has gone blind: the
    // blind walk empties types that DO declare fields.
    const emptyWithOwnFields = CATALOGUED.filter(
      (type) =>
        schemaOptionTree(type).items.length === 0 &&
        Object.entries(fieldBagOf(type) ?? {}).some(([name, value]) => !isSpread(name, value))
    )

    expect(emptyWithOwnFields).toEqual([])
  })

  test('serves a type the catalogue refuses to DRAW', () => {
    // Refusing to render a live submit control is a rendering bound. It says
    // nothing about whether an author may read what the type accepts.
    expect(schemaOptionTree('form').items.length).toBeGreaterThan(0)
  })
})

/**
 * The GROUPED shape: headings from {@link schemaOptionTree}, rows from
 * {@link schemaOptionGroupRows}.
 *
 * Asserted separately from the flat list because it answers a different
 * question, and the whole risk is that the two drift: a partition that quietly
 * drops a key publishes a Configuration section documenting a schema the engine
 * does not decode, and nothing about the flat list would show it.
 *
 * The two-read split is not a style choice — a row template cannot iterate an
 * array hanging off the row it is drawing — so the HEADING's `total` and the
 * ROWS it stands for are produced by two different functions and have to be
 * pinned against each other. That agreement is what a reader sees first: the
 * count printed beside `variant` and the list under it.
 */
describe('schemaOptionTree — group headings and their rows', () => {
  test('publishes one heading per top-level key: none invented, none lost', () => {
    for (const type of CATALOGUED) {
      const { items, groups } = schemaOptionTree(type)
      const keys = [...new Set(items.map((row) => topLevelKeyOf(row.path)))].toSorted()
      expect(groups.map((group) => group.key).toSorted(), `partition of '${type}'`).toEqual(keys)
    }
  })

  test('loses no flat path: every one is a heading’s key or a row of its group', () => {
    for (const type of CATALOGUED) {
      const { items, groups } = schemaOptionTree(type)
      const drawn = new Set(
        groups.flatMap((group) => schemaOptionGroupRows(type, group.key).map((row) => row.path))
      )
      const keys = new Set(groups.map((group) => group.key))
      const orphans = items
        .map((row) => row.path)
        .filter((path) => !drawn.has(path) && !keys.has(path))
      expect(orphans, `paths the grouping of '${type}' dropped`).toEqual([])
    }
  })

  /**
   * THE EXPLOSION, which is the whole reason the inner read exists.
   *
   * A group answering ONE row over a seven-member union is the flat field table
   * under a new heading, so the member count is asserted rather than the row's
   * presence.
   */
  test('answers one row per member for a closed union, carrying no members itself', () => {
    const { items } = schemaOptionTree('button')
    const flat = items.find((row) => row.path === 'variant')
    const rows = schemaOptionGroupRows('button', 'variant')

    expect(flat?.values?.length).toBeGreaterThan(1)
    expect(rows.map((row) => row.value).toSorted()).toEqual([...(flat?.values ?? [])].toSorted())

    // The members do NOT ride along on each exploded row: a row saying "I am
    // `destructive`" while also carrying all seven would make a page print the
    // same seven-item cell seven times.
    expect(rows.every((row) => row.values === undefined)).toBe(true)

    // The key's own facts survive the explosion — a row that lost its kind is
    // unreadable in a table whose leading columns are exactly those.
    expect(rows.every((row) => row.path === 'variant' && row.kind === flat?.kind)).toBe(true)
  })

  test('a key enumerating nothing still answers its own row, addressed by its path', () => {
    const rows = schemaOptionGroupRows('button', 'label')
    expect(rows.map((row) => row.value)).toEqual(['label'])
    expect(rows.map((row) => row.path)).toEqual(['label'])
  })

  test('a group over a container answers its subtree, not only its own row', () => {
    const { items } = schemaOptionTree('table')
    const rows = schemaOptionGroupRows('table', 'pagination')
    const flat = items.filter((row) => topLevelKeyOf(row.path) === 'pagination')

    expect(flat.length).toBeGreaterThan(1)
    expect(rows.map((row) => row.path).toSorted()).toEqual(flat.map((row) => row.path).toSorted())
    expect(rows.every((row) => row.value === row.path)).toBe(true)
  })

  /**
   * An unknown group is EMPTY, never the whole list.
   *
   * A filter falling back to everything would draw every option of the type
   * under one heading and look like a working page — which is why this is
   * asserted against a NON-empty type rather than in the abstract.
   */
  test('answers nothing for a key the type does not declare', () => {
    expect(schemaOptionGroupRows('button', 'not-a-key')).toEqual([])
    expect(schemaOptionGroupRows('button', '')).toEqual([])
    expect(schemaOptionGroupRows('buton', 'variant')).toEqual([])
    // The control: the same function DOES answer for a real key, so the three
    // empties above are a filter working rather than a reader that is broken.
    expect(schemaOptionGroupRows('button', 'variant').length).toBeGreaterThan(1)
  })

  /**
   * A prefix is not a key. `columns` must not answer for `columnsSomething`,
   * which a bare `startsWith` would hand it — the same trap `sidebarEntryMatches`
   * documents one domain over.
   */
  test('a key never claims a sibling that merely starts with the same characters', () => {
    for (const type of CATALOGUED) {
      const { groups } = schemaOptionTree(type)
      for (const group of groups) {
        const foreign = schemaOptionGroupRows(type, group.key).filter(
          (row) => topLevelKeyOf(row.path) !== group.key
        )
        expect(foreign, `group '${group.key}' of '${type}' drew a foreign path`).toEqual([])
      }
    }
  })

  /**
   * FLOOR on the grouped population, matching the flat floors above.
   *
   * A partition that has gone blind — one returning `[]`, or one heading per
   * type — satisfies every set-equality clause above vacuously, because an
   * empty flat list partitions into an empty grouping. The floors sit below the
   * catalogue's own count so an ordinary schema addition does not move them,
   * and far enough above zero that a collapsed walk fails loudly.
   */
  test('FLOOR: the catalogue publishes a real grouped population', () => {
    const headings = CATALOGUED.flatMap((type) =>
      schemaOptionTree(type).groups.map((group) => ({ type, group }))
    )
    expect(headings.length).toBeGreaterThanOrEqual(250)

    // Every heading stands for something. A `total: 0` is a heading over
    // nothing, and a page has no way to tell it from rows that failed to bind.
    expect(headings.filter(({ group }) => group.total === 0)).toEqual([])

    // The floor sits well under the catalogue's own count so retiring a variant
    // axis does not turn a schema edit into a test edit.
    expect(
      headings.filter(({ group }) => group.total > 1 && group.kind === 'enum').length
    ).toBeGreaterThanOrEqual(40)
    expect(
      headings
        .flatMap(({ type, group }) => schemaOptionGroupRows(type, group.key))
        .filter((row) => row.path.includes('.')).length
    ).toBeGreaterThanOrEqual(100)
  })

  /**
   * The heading's count and the inner read must agree, on EVERY group.
   *
   * They come from two functions and reach a page through two HTTP reads, so a
   * disagreement is invisible to both sides and visible to the reader — `7`
   * printed beside `variant` over a list of one.
   */
  test('every heading’s total equals the rows its group answers with', () => {
    for (const type of CATALOGUED) {
      for (const group of schemaOptionTree(type).groups) {
        expect(
          schemaOptionGroupRows(type, group.key).length,
          `'${type}' group '${group.key}'`
        ).toBe(group.total)
      }
    }
  })

  /**
   * `value` is what tells the two responses apart, in BOTH directions.
   *
   * Leaking it into the unfiltered list would make a flat row ambiguous about
   * whether it is a path or a union member, which is the one distinction the
   * grouped shape expresses.
   */
  test('value is on every group row and on no flat row', () => {
    for (const type of CATALOGUED) {
      const { items, groups } = schemaOptionTree(type)
      const unvalued = groups
        .flatMap((group) => schemaOptionGroupRows(type, group.key))
        .filter((row) => row.value === undefined || row.value === '')
      expect(unvalued, `group rows of '${type}' carrying no value`).toEqual([])
      expect(
        items.filter((row) => 'value' in row),
        `flat rows of '${type}' leaking value`
      ).toEqual([])
    }
  })

  /**
   * The default is a VALUE and a GATE, never one without the other.
   *
   * A page has no `if`, and `visibility.record` carries no presence operator,
   * so gating on the absence of `defaultValue` is not expressible — which is
   * why the boolean exists rather than being derivable at render time.
   */
  test('hasDefault agrees with defaultValue, and both states occur', () => {
    const groups = CATALOGUED.flatMap((type) => schemaOptionTree(type).groups)
    expect(
      groups.filter((group) => group.hasDefault !== (group.defaultValue !== undefined))
    ).toEqual([])
    // Both branches are reachable, so the agreement above is not asserted over
    // a population that is constant in one of them. The `true` side is ONE
    // heading out of 314 — `withDefault` stores its value behind the encoding
    // chain, so only a top-level key answers at all — which is exactly why the
    // check is here: at that ratio, a build publishing `hasDefault: false`
    // everywhere would look correct.
    expect(groups.some((group) => group.hasDefault)).toBe(true)
    expect(groups.some((group) => !group.hasDefault)).toBe(true)
  })

  test('keeps the schema’s own sentence about a key, resolved through indirection', () => {
    // `variant` carries no annotation of its own; its words live on
    // `ButtonVariantSchema`, which a source scan for `description:` inside the
    // fields block would render empty.
    const group = schemaOptionTree('button').groups.find((entry) => entry.key === 'variant')
    expect(group?.description).toBeDefined()
  })

  /**
   * The memo answers the SAME tree, not merely an equal one.
   *
   * The console issues one read per group — twelve or more on `table` — and
   * each would walk a two-hundred-node AST again. Identity is the assertion
   * because a deep-equality check would pass on a cache that never hit.
   */
  test('memoises per type, so a second read walks nothing', () => {
    expect(schemaOptionTree('table')).toBe(schemaOptionTree('table'))
    expect(schemaOptionTree('buton')).toBe(schemaOptionTree('buton'))
    expect(schemaOptionTree('button')).not.toBe(schemaOptionTree('table'))
  })
})

/**
 * The GENERAL entry point, which the manual reads and the console does not.
 *
 * Its failure mode is the header's, one level worse: asked for a root's own
 * keys rather than handed a bag, a walk reading the wrong AST tags returns
 * NOTHING instead of a short list. So the floors here are about telling those
 * two apart — a real tree is deep and populated, a blinded one is empty, and
 * neither may be mistaken for the other.
 */
describe('schemaOptionTreeFor', () => {
  /** Every key a row is allowed to publish. A leak here reaches the public manual. */
  const ROW_KEYS = new Set([
    'path',
    'kind',
    'values',
    'defaultValue',
    'description',
    'defaultNote',
    'howTo',
    'truncated',
  ])

  test('walks a schema that is not a catalogued component type', () => {
    const tree = schemaOptionTreeFor(astOf(LlmsSchema) as SchemaNode)
    expect(tree.items.map((row) => row.path).sort()).toEqual([
      'description',
      'enabled',
      'full',
      'includeConfigPages',
      'title',
    ])
    expect(tree.capped).toBe(false)
    expect(tree.groups.map((group) => group.key).sort()).toEqual([
      'description',
      'enabled',
      'full',
      'includeConfigPages',
      'title',
    ])
  })

  test('publishes defaultNote and howTo off the annotations, and invents neither', () => {
    // `full` and `includeConfigPages` are the two options in `Llms` carrying a
    // `defaultNote`; the walk must read each verbatim and must not attach one
    // to their three siblings.
    const items = schemaOptionTreeFor(astOf(LlmsSchema) as SchemaNode).items
    expect(items.find((row) => row.path === 'full')?.defaultNote).toBe('true')
    expect(items.find((row) => row.path === 'includeConfigPages')?.defaultNote).toBe('false')
    expect(items.filter((row) => row.defaultNote !== undefined)).toHaveLength(2)
    expect(items.every((row) => row.howTo === undefined)).toBe(true)
  })

  test('carries a howTo through to the row that declared it', () => {
    const tree = schemaOptionTreeFor(astOf(HowToFixture) as SchemaNode)
    const row = tree.items.find((item) => item.path === 'mode')
    expect(row?.howTo).toBe('Reach for this only when the caller cannot batch.')
    expect(row?.defaultNote).toBe('compact')
    expect(row?.description).toBe('How the thing renders.')
  })

  /**
   * A node this walk cannot address publishes NOTHING — never a partial tree.
   *
   * The tag spelling is the whole hazard (see the module header), so the
   * fixture is a node wearing Effect 3's `TypeLiteral` over a real property
   * list. A walk that had drifted to those tags would return one plausible
   * row per property and read as a small schema; this one returns zero, which
   * is the only answer a reader cannot mistake for the truth.
   */
  test('answers an EMPTY tree for a root whose tag it does not address', () => {
    const real = astOf(LlmsSchema) as SchemaNode
    const blinded = { ...real, _tag: 'TypeLiteral' } as SchemaNode
    expect(schemaOptionTreeFor(blinded)).toEqual({ items: [], capped: false, groups: [] })
    expect(schemaOptionTreeFor({ _tag: 'String' } as SchemaNode).items).toHaveLength(0)
  })

  test('honours the caller’s depth ceiling, and marks what it cut', () => {
    const deep = astOf(NestedFixture) as SchemaNode
    const shallow = schemaOptionTreeFor(deep, { depth: 1 })
    const full = schemaOptionTreeFor(deep, { depth: 4 })

    expect(shallow.items.map((row) => row.path)).toEqual(['outer'])
    expect(shallow.items[0]?.truncated).toBe(true)
    expect(full.items.map((row) => row.path)).toEqual([
      'outer',
      'outer.middle',
      'outer.middle.leaf',
    ])
    expect(full.items.every((row) => row.truncated === undefined)).toBe(true)
  })

  test('honours the caller’s row cap, and says so rather than cutting silently', () => {
    const tree = schemaOptionTreeFor(astOf(LlmsSchema) as SchemaNode, { rowCap: 2 })
    expect(tree.capped).toBe(true)
    expect(tree.items).toHaveLength(2)
    expect(schemaOptionTreeFor(astOf(LlmsSchema) as SchemaNode).capped).toBe(false)
  })

  test('publishes a default the decoder answers with, off a rebuilt schema', () => {
    const tree = schemaOptionTreeFor(astOf(DefaultFixture) as SchemaNode)
    expect(tree.items.find((row) => row.path === 'withFallback')?.defaultValue).toBe('fallback')
    expect(tree.items.find((row) => row.path === 'plain')?.defaultValue).toBeUndefined()
  })

  /**
   * A root with a REQUIRED key cannot decode `{}`, and must still render.
   *
   * The column is worth having only if its absence costs nothing; a docs page
   * that 500s because the schema it documents has a mandatory field is the
   * failure this catch exists for.
   */
  test('answers a tree for a root the decoder refuses', () => {
    const tree = schemaOptionTreeFor(astOf(RequiredFixture) as SchemaNode)
    expect(tree.items.map((row) => row.path)).toEqual(['mandatory'])
    expect(tree.items[0]?.defaultValue).toBeUndefined()
  })

  test('merges a union root’s branches into one table', () => {
    const tree = schemaOptionTreeFor(astOf(UnionFixture) as SchemaNode)
    const kind = tree.items.find((row) => row.path === 'kind')
    expect(kind?.values).toEqual(['a', 'b'])
    expect(tree.items.map((row) => row.path).sort()).toEqual(['kind', 'only', 'shared'])
  })

  /**
   * FLOOR: the two entry points are the same walk.
   *
   * `schemaOptionTree` resolves a bag and subtracts the shared modules;
   * this one starts from a node. If they ever answered differently for the same
   * fields, the console and the manual would describe one option two ways, and
   * nothing else in the suite would notice.
   */
  test('FLOOR: agrees with the by-type walk over the same own fields', () => {
    const bag = fieldBagOf('table')
    expect(bag).toBeDefined()
    const own = Object.fromEntries(
      Object.entries(bag ?? {}).filter(([name, value]) => !isSpread(name, value))
    )
    const viaNode = schemaOptionTreeFor(astOf(Schema.Struct(own as never)) as SchemaNode)
    expect(viaNode.items.map((row) => `${row.path}:${row.kind}`)).toEqual(
      schemaOptionTree('table').items.map((row) => `${row.path}:${row.kind}`)
    )
    expect(viaNode.items.length).toBeGreaterThan(100)
  })

  test('FLOOR: no row publishes a key outside the documented set', () => {
    const rows = CATALOGUED.flatMap((type) => schemaOptionTree(type).items)
    const leaked = rows.flatMap((row) => Object.keys(row).filter((key) => !ROW_KEYS.has(key)))
    expect(leaked).toEqual([])
    expect(rows.length).toBeGreaterThan(1200)
  })

  test('FLOOR: the annotations reach real rows rather than only fixtures', () => {
    const rows = CATALOGUED.flatMap((type) => schemaOptionTree(type).items)
    expect(rows.filter((row) => row.defaultNote !== undefined).length).toBeGreaterThan(0)
    expect(rows.every((row) => row.defaultNote !== '')).toBe(true)
    expect(rows.every((row) => row.howTo !== '')).toBe(true)
  })
})

/**
 * Prose carried by a node's `checks` (ADR-035).
 *
 * The rule exists because `Schema.Finite` and `Schema.Int` ARE checks on a
 * `Number` in Effect 4, so `Int.pipe(annotate({description}))` — the spelling
 * an author writes without thinking — lands on `ast.checks[0]` and on no node.
 * Without the fallback the row for such an option publishes an empty cell, and
 * it publishes it silently: nothing throws, the walk descends normally, the
 * table renders.
 */
/** The rows of an ad-hoc struct, walked exactly as a real schema would be. */
const probeRowsOf = (fields: Record<string, unknown>) =>
  schemaOptionTreeFor(astOf(Schema.Struct(fields as never)) as SchemaNode).items

describe('schemaOptionTreeFor — a description on a check', () => {
  test('`Schema.Int` prose reaches the row', () => {
    const [row] = probeRowsOf({
      indent: Schema.optional(Schema.Int.pipe(Schema.annotate({ description: 'ON-CHECK' }))),
    })
    expect(row?.description).toBe('ON-CHECK')
  })

  test('all three prose keys resolve the same way', () => {
    // One list or the pair that disagreed is the one nobody re-reads — the
    // reason `describedBy` reads `PROSE_KEYS` rather than three lookups.
    const [row] = probeRowsOf({
      size: Schema.optional(
        Schema.Finite.pipe(
          Schema.annotate({ description: 'D', defaultNote: 'defaults to 2', howTo: 'H' })
        )
      ),
    })
    expect(row?.description).toBe('D')
    expect(row?.defaultNote).toBe('defaults to 2')
    expect(row?.howTo).toBe('H')
  })

  test('a node annotation still WINS over its checks', () => {
    // Order matters where both exist: the node is the narrower statement, and
    // the check may carry prose inherited from a shared refinement.
    //
    // `Schema.String` rather than `Schema.Number` — the Effect Diagnostics gate
    // refuses a bare `Number` (it accepts NaN and the infinities) and would have
    // this reach for `Schema.Finite`, which IS a check and would put the first
    // annotation on a check rather than on the node. That is the exact
    // distinction under test, so the fixture needs a base carrying no check of
    // its own, and `String` is one.
    const [row] = probeRowsOf({
      label: Schema.optional(
        Schema.String.pipe(
          Schema.annotate({ description: 'ON-NODE' }),
          Schema.check(Schema.isMinLength(1)),
          Schema.annotate({ description: 'ON-CHECK' })
        )
      ),
    })
    expect(row?.description).toBe('ON-NODE')
  })

  test('a bare refinement publishes NO description', () => {
    // `Schema.Finite`'s own check carries `expected: 'a finite number'`. Reading
    // that as prose would fill every numeric row with library boilerplate.
    const [row] = probeRowsOf({ size: Schema.optional(Schema.Finite) })
    expect(row?.description).toBeUndefined()
  })
})

/** Every top-level row's `defaultValue`, keyed by path. */
const defaultsOf = (fields: Schema.Struct.Fields): Readonly<Record<string, string | undefined>> =>
  Object.fromEntries(
    schemaOptionTreeFor(astOf(Schema.Struct(fields)) as SchemaNode, { depth: 1 }).items.map(
      (row) => [row.path, row.defaultValue]
    )
  )

/** The whole app schema's AST — the root every config path is resolved against. */
const appRoot = (): SchemaNode => astOf(AppSchema) as SchemaNode

describe('a structural default is retyped, not stringified', () => {
  // `String({})` is the literal text `[object Object]` and `String([])` is the
  // empty string. The first reads as data and the second is indistinguishable
  // from an option that declares no default at all, so both are the confident
  // wrong answer this module treats as worse than silence.
  test('an object, an array and a shaped default publish their JSON', () => {
    const defaults = defaultsOf({
      bag: Schema.Record(Schema.String, Schema.String).pipe(
        Schema.withDecodingDefault(Effect.succeed({}))
      ),
      list: Schema.Array(Schema.String).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
      shaped: Schema.Struct({ a: Schema.String }).pipe(
        Schema.withDecodingDefault(Effect.succeed({ a: 'x' }))
      ),
    })
    expect(defaults['bag']).toBe('{}')
    expect(defaults['list']).toBe('[]')
    expect(defaults['shaped']).toBe('{"a":"x"}')
  })

  test('a scalar default is NOT quoted', () => {
    // `JSON.stringify('hello')` is `"hello"`, and a config file wants `hello`.
    const defaults = defaultsOf({
      word: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed('hello'))),
      count: Schema.Finite.pipe(Schema.withDecodingDefault(Effect.succeed(3))),
    })
    expect(defaults['word']).toBe('hello')
    expect(defaults['count']).toBe('3')
  })
})

/** What `sovrium docs config` prints for one key of a bucket's download condition. */
const describedAt = (key: string): string =>
  schemaOptionAt(appRoot(), `buckets[].permissions.fileRules.download.${key}`)?.option
    .description ?? ''

describe('schemaOptionTreeFor — a description on the property KEY', () => {
  // A shared schema carrying an identifier is described per use at the key
  // (`annotateKey`): an `annotate` on it would be dropped for the shared
  // definition. The key's words are that property's, so they outrank the node's.
  const Shared = Schema.String.pipe(
    Schema.annotate({ identifier: 'SharedProbe', description: 'ON-NODE' })
  )

  test('a key description outranks the described node it points at', () => {
    const [row] = probeRowsOf({ when: Shared.annotateKey({ description: 'ON-KEY' }) })
    expect(row?.description).toBe('ON-KEY')
  })

  test('an optional key reads the same way', () => {
    const [row] = probeRowsOf({
      roles: Schema.optional(Shared).annotateKey({ description: 'ON-KEY' }),
    })
    expect(row?.description).toBe('ON-KEY')
  })

  test('a property with no key description still prints its node’s, as before', () => {
    expect(probeRowsOf({ when: Shared })[0]?.description).toBe('ON-NODE')
    expect(probeRowsOf({ roles: Schema.optional(Shared) })[0]?.description).toBe('ON-NODE')
  })

  test('a key-described property stands for its whole: its own row, nothing beneath, not cut', () => {
    const rows = probeRowsOf({
      rule: Schema.Struct({ field: Shared }).annotateKey({ description: 'ON-KEY' }),
      plain: Schema.Struct({ field: Shared }),
    })
    expect(rows.map((row) => [row.path, row.description, row.truncated])).toEqual([
      ['rule', 'ON-KEY', undefined],
      ['plain', undefined, undefined],
      ['plain.field', 'ON-NODE', undefined],
    ])
  })

  test('a path beneath a key-described property answers that property', () => {
    const root = astOf(
      Schema.Struct({
        rule: Schema.Struct({ field: Shared }).annotateKey({ description: 'ON-KEY' }),
        roles: Schema.Array(Shared).annotateKey({ description: 'ROLES' }),
      })
    ) as SchemaNode
    for (const [asked, answered, words] of [
      ['rule.field', 'rule', 'ON-KEY'],
      ['roles[]', 'roles', 'ROLES'],
    ] as const) {
      const located = schemaOptionAt(root, asked)
      expect([asked, located?.path, located?.option.description]).toEqual([asked, answered, words])
    }
    expect(schemaOptionAt(root, 'rule')?.path).toBe('rule')
  })

  test('a bucket file condition prints the bucket’s own words, never the shared table ones', () => {
    for (const key of ['when', 'exemptRoles']) {
      expect([key, describedAt(key)]).not.toEqual([key, expect.stringMatching(/table/i)])
    }
    expect(describedAt('when')).toContain('The condition a stored file must meet for this action')
    expect(describedAt('exemptRoles')).toContain(
      "a caller holding one acts on every file the action's permission lets her reach"
    )
  })

  test('beneath a bucket’s when, docs config answers the when entry, never the table wording', () => {
    const when = 'buckets[].permissions.fileRules.download.when'
    for (const key of ['field', 'operator', 'value', 'conditions', 'logic']) {
      const located = schemaOptionAt(appRoot(), `${when}.${key}`)
      const printed = JSON.stringify(located?.option ?? null)
      expect([key, located?.path]).toEqual([key, when])
      expect([key, printed]).not.toEqual([key, expect.stringMatching(/table|many-to-many/i)])
      expect([key, located?.option.values ?? []]).not.toEqual([
        key,
        expect.arrayContaining(['contains']),
      ])
    }
  })

  test('nothing beneath a bucket’s fileRules is the shared table row rule', () => {
    const fileRules = schemaOptionAt(appRoot(), 'buckets[].permissions.fileRules')?.visited.at(-1)
    const rows = schemaOptionTreeFor(fileRules as SchemaNode, { depth: 8 }).items
    expect(rows.map((row) => row.path).toSorted()).toEqual(
      ['upload', 'download', 'delete']
        .flatMap((action) => [action, `${action}.when`, `${action}.exemptRoles`])
        .toSorted()
    )
    for (const row of rows) {
      expect([row.path, JSON.stringify(row)]).not.toEqual([
        row.path,
        expect.stringMatching(/table|many-to-many/i),
      ])
      expect([row.path, row.values ?? []]).not.toEqual([
        row.path,
        expect.arrayContaining(['contains']),
      ])
    }
  })

  test('a table’s own row rule is unchanged and still accepts contains', () => {
    const operator = schemaOptionAt(appRoot(), 'tables[].rowLevelPermissions.read.when.operator')
    expect(operator?.path).toBe('tables[].rowLevelPermissions.read.when.operator')
    expect(operator?.option.values).toEqual(['eq', 'neq', 'in', 'contains'])
    expect(operator?.option.description).toContain('many-to-many relationship')
  })
})

describe('schemaOptionAt addresses ONE option by its config path', () => {
  test('a nested scalar resolves to the row its own article prints', () => {
    // Every fact on this row comes from a different annotation on one node —
    // the kind from the schema, the default from `defaultNote`, the prose from
    // `description` — so asserting all three proves the lookup reads the NODE
    // rather than a name index.
    const found = schemaOptionAt(appRoot(), 'llms.full')
    expect(found?.option.kind).toBe('boolean')
    expect(found?.option.defaultNote).toBe('true')
    expect(found?.option.description).toMatch(/llms-full\.txt/)
  })

  test('the ancestry carries the schema an article documents', () => {
    // How `sovrium docs config` names the owning article: by node identity,
    // narrowest first. Without it the answer would name whichever article
    // documents `AppSchema`, which is on every path there is.
    const found = schemaOptionAt(appRoot(), 'llms.full')
    expect(found?.visited.includes(astOf(LlmsSchema) as SchemaNode)).toBe(true)
  })

  test('`[]` descends into an array element', () => {
    const found = schemaOptionAt(appRoot(), 'tables[].fields[].type')
    expect(found?.option.path).toBe('type')
    expect((found?.option.values ?? []).length).toBeGreaterThan(10)
  })

  test('a whole top-level property resolves, and so does an array key', () => {
    expect(schemaOptionAt(appRoot(), 'llms')?.option.kind).toBe('object')
    expect(schemaOptionAt(appRoot(), 'auth.roles[]')?.option.path).toBe('roles[]')
  })

  test('an unknown key, an unknown ancestor and a malformed path all refuse', () => {
    // A refusal rather than an empty answer: a reader who typed a path that
    // does not exist needs to learn that, not to conclude their key was
    // undocumented.
    expect(schemaOptionAt(appRoot(), 'llms.nope')).toBeUndefined()
    expect(schemaOptionAt(appRoot(), 'nope.full')).toBeUndefined()
    expect(schemaOptionAt(appRoot(), 'llms..full')).toBeUndefined()
    expect(schemaOptionAt(appRoot(), '')).toBeUndefined()
  })
})
