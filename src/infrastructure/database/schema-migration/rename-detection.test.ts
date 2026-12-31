/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  detectAmbiguousFieldRenames,
  detectAmbiguousTableRenames,
  detectFieldRenames,
  detectTableRenames,
} from './rename-detection'
import type { Table } from '@/domain/models/app/tables'
import type { Fields } from '@/domain/models/app/tables/fields'

/**
 * Table and field identity across config edits.
 *
 * Both ids are optional, and `autoGenerateTableIds` / `autoGenerateFieldIds`
 * fill the gaps with `maxId + 1, +2, …` in ARRAY ORDER — so for an id-less
 * config the id is the array index, and inserting an entry mid-list shifts every
 * id after it. The stored snapshot holds those generated ids, so the next boot
 * diffs shifted ids against stable ones and manufactures renames nobody asked
 * for.
 *
 * These cases pin the decision table directly, without paying for a boot. E2E
 * coverage of the resulting data movement lives in
 * `specs/migrations/schema-evolution/{table,field}-identity-across-config-edits.spec.ts`.
 */

/** A table whose id the decoder assigned by position — the author wrote none. */
const positional = (id: number, name: string): Table =>
  ({ id, name, fields: [] }) as unknown as Table

/** The tables built by {@link table}: those whose id their author wrote. */
const written = new WeakSet<Table>()

/**
 * Minimal table shape — only `id`/`name` participate in rename detection — whose
 * id its author WROTE.
 */
const table = (id: number | string, name: string): Table => {
  const decoded = { id, name, fields: [] } as unknown as Table
  written.add(decoded)
  return decoded
}

/** The authored-id set `decodeAppConfigObject` would return for `tables`. */
const authoredIdsOf = (tables: readonly Table[]): ReadonlySet<number | string> =>
  new Set(tables.filter((entry) => written.has(entry)).flatMap((entry) => entry.id ?? []))

const detectRenames = (
  tables: readonly Table[],
  previous: Parameters<typeof detectTableRenames>[1]
): ReturnType<typeof detectTableRenames> =>
  detectTableRenames(tables, previous, authoredIdsOf(tables))

const detectAmbiguous = (
  tables: readonly Table[],
  previous: Parameters<typeof detectAmbiguousTableRenames>[1]
): ReturnType<typeof detectAmbiguousTableRenames> =>
  detectAmbiguousTableRenames(tables, previous, authoredIdsOf(tables))

const snapshot = (...entries: readonly (readonly [number, string])[]) => ({
  tables: entries.map(([id, name]) => ({ id, name })),
})

describe('detectTableRenames', () => {
  test('returns no renames without a previous schema', () => {
    expect(detectRenames([table(1, 'posts')], undefined).size).toBe(0)
  })

  test('detects a genuine rename: stable id, old name gone from the config', () => {
    const renames = detectRenames(
      [table(1, 'authors'), table(2, 'articles')],
      snapshot([1, 'authors'], [2, 'posts'])
    )

    expect(Object.fromEntries(renames)).toEqual({ posts: 'articles' })
  })

  test('ignores the id shift caused by inserting a table mid-array', () => {
    // authors, posts, comments  →  authors, metrics, posts, comments
    // Auto-generated ids shift: `posts` moves 2→3 and `comments` 3→4, so an
    // id-keyed diff sees posts→metrics and comments→posts.
    const renames = detectRenames(
      [table(1, 'authors'), table(2, 'metrics'), table(3, 'posts'), table(4, 'comments')],
      snapshot([1, 'authors'], [2, 'posts'], [3, 'comments'])
    )

    expect(renames.size).toBe(0)
  })

  test('ignores an id shift even when the new table has a compatible column set', () => {
    // The silent-corruption shape: nothing to drop means the destructive guard
    // never fires, so an honoured false rename would boot clean with the rows
    // sitting in a table the author created seconds earlier.
    const renames = detectRenames(
      [table(1, 'posts'), table(2, 'archive'), table(3, 'notes')],
      snapshot([1, 'posts'], [2, 'notes'])
    )

    expect(renames.size).toBe(0)
  })

  test('ignores explicit ids renumbered around a newly inserted table', () => {
    const renames = detectRenames(
      [table(1, 'authors'), table(2, 'metrics'), table(3, 'posts'), table(4, 'comments')],
      snapshot([1, 'authors'], [2, 'posts'], [3, 'comments'])
    )

    expect(renames.size).toBe(0)
  })

  test('refuses to rename onto a name the previous schema still had', () => {
    // `a` is gone from the config, so its old name test passes — but `b` already
    // exists physically, and renaming onto it would collide.
    const renames = detectRenames([table(1, 'b'), table(2, 'c')], snapshot([1, 'a'], [2, 'b']))

    expect(renames.size).toBe(0)
  })

  test('emits no rename for a name swap (the caller refuses the boot instead)', () => {
    const renames = detectRenames(
      [table(1, 'services'), table(2, 'products')],
      snapshot([1, 'products'], [2, 'services'])
    )

    expect(renames.size).toBe(0)
  })

  test('honours a rename declared under a string id', () => {
    const renames = detectRenames([table('catalog', 'items')], {
      tables: [{ id: 'catalog', name: 'products' }],
    })

    expect(Object.fromEntries(renames)).toEqual({ products: 'items' })
  })

  test('reads no rename from an id the author never wrote', () => {
    // `orders` deleted, `report_requests` declared in its place, no ids: both
    // got the positional id 1. That is a drop and a create, not a rename.
    const renames = detectRenames([positional(1, 'report_requests')], snapshot([1, 'orders']))

    expect(renames.size).toBe(0)
  })

  test('honours an author-written id even when the stored one was positional', () => {
    // The snapshot fills every id, so the stored side cannot say who wrote it;
    // the author declaring `id: 1` on the new name is the claim.
    const renames = detectRenames([table(1, 'report_requests')], snapshot([1, 'orders']))

    expect(Object.fromEntries(renames)).toEqual({ orders: 'report_requests' })
  })
})

describe('detectAmbiguousTableRenames', () => {
  test('reports both tables of a name swap', () => {
    const ambiguous = detectAmbiguous(
      [table(1, 'services'), table(2, 'products')],
      snapshot([1, 'products'], [2, 'services'])
    )

    expect([...ambiguous].toSorted()).toEqual(['products', 'services'])
  })

  test('reports every table of a longer rename cycle', () => {
    const ambiguous = detectAmbiguous(
      [table(1, 'b'), table(2, 'c'), table(3, 'a')],
      snapshot([1, 'a'], [2, 'b'], [3, 'c'])
    )

    expect([...ambiguous].toSorted()).toEqual(['a', 'b', 'c'])
  })

  test('does not flag the open chain produced by an id shift', () => {
    // comments → posts → metrics has a free end, so "nothing was renamed"
    // resolves it without guessing.
    const ambiguous = detectAmbiguous(
      [table(1, 'authors'), table(2, 'metrics'), table(3, 'posts'), table(4, 'comments')],
      snapshot([1, 'authors'], [2, 'posts'], [3, 'comments'])
    )

    expect(ambiguous).toEqual([])
  })

  test('does not flag a genuine rename', () => {
    const ambiguous = detectAmbiguous([table(1, 'articles')], snapshot([1, 'posts']))

    expect(ambiguous).toEqual([])
  })

  test('does not flag a reorder of an id-less config — positional ids claim nothing', () => {
    const ambiguous = detectAmbiguous(
      [positional(1, 'services'), positional(2, 'products')],
      snapshot([1, 'products'], [2, 'services'])
    )

    expect(ambiguous).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Fields. Same rule, scoped to ONE table located in the snapshot by NAME.
// ---------------------------------------------------------------------------

/** Minimal field shape — only `id`/`name` participate in rename detection. */
const field = (id: number, name: string): Fields[number] =>
  ({ id, name, type: 'single-line-text' }) as unknown as Fields[number]

/** A snapshot holding one table `notes` with the given fields. */
const fieldSnapshot = (...entries: readonly (readonly [number, string])[]) => ({
  tables: [{ id: 1, name: 'notes', fields: entries.map(([id, name]) => ({ id, name })) }],
})

/** A rollup field under id 3, which the view computes: it has no column. */
const rollup = (name: string): Fields[number] =>
  ({
    id: 3,
    name,
    type: 'rollup',
    relationshipField: 'lines',
    relatedField: 'amount',
    aggregation: 'sum',
  }) as unknown as Fields[number]

describe('detectFieldRenames', () => {
  test('returns no renames without a previous schema', () => {
    expect(detectFieldRenames('notes', [field(1, 'title')], undefined).size).toBe(0)
  })

  test('returns no renames when the table is absent from the snapshot', () => {
    expect(detectFieldRenames('other', [field(1, 'title')], fieldSnapshot([1, 'title'])).size).toBe(
      0
    )
  })

  test('detects a genuine rename: stable id, old name gone from the table', () => {
    const renames = detectFieldRenames(
      'notes',
      [field(1, 'title'), field(2, 'content')],
      fieldSnapshot([1, 'title'], [2, 'body'])
    )

    expect(Object.fromEntries(renames)).toEqual({ body: 'content' })
  })

  test('never renames a field that has no column: a rollup renamed under its id', () => {
    const renames = detectFieldRenames(
      'notes',
      [field(1, 'title'), rollup('trip_total')],
      fieldSnapshot([1, 'title'], [3, 'total'])
    )

    expect(renames.size).toBe(0)
  })

  test('never renames from a field the snapshot computed: it left no column behind', () => {
    // id 3 was a rollup the view computed; the config now STORES a field under it.
    const snapshot = {
      tables: [{ id: 1, name: 'notes', fields: [field(1, 'title'), rollup('total')] }],
    }
    const renames = detectFieldRenames(
      'notes',
      [field(1, 'title'), field(3, 'total_kept')],
      snapshot
    )

    expect(renames.size).toBe(0)
  })

  test('still renames a stored field whose snapshot entry carries its full shape', () => {
    const snapshot = { tables: [{ id: 1, name: 'notes', fields: [field(1, 'title')] }] }
    const renames = detectFieldRenames('notes', [field(1, 'heading')], snapshot)

    expect(Object.fromEntries(renames)).toEqual({ title: 'heading' })
  })

  test('never renames a stored field into a formula: its values have no column to move to', () => {
    const formula = (name: string) =>
      ({
        ...field(2, name),
        type: 'formula',
        formula: 'title',
        resultType: 'string',
      }) as Fields[number]
    const snapshot = (body: Fields[number]) => ({
      tables: [{ id: 1, name: 'notes', fields: [field(1, 'title'), body] }],
    })
    const edited = [field(1, 'title'), formula('summary')]

    expect(detectFieldRenames('notes', edited, snapshot(field(2, 'body'))).size).toBe(0)
    // A formula that stays one keeps its column under the new name.
    expect(
      Object.fromEntries(detectFieldRenames('notes', edited, snapshot(formula('body'))))
    ).toEqual({ body: 'summary' })
  })

  test('ignores the id shift caused by inserting a field mid-list', () => {
    // title, body → title, summary, body. `body` moves 2→3, so an id-keyed diff
    // sees body→summary and would relabel a populated column.
    const renames = detectFieldRenames(
      'notes',
      [field(1, 'title'), field(2, 'summary'), field(3, 'body')],
      fieldSnapshot([1, 'title'], [2, 'body'])
    )

    expect(renames.size).toBe(0)
  })

  test('ignores the id shift caused by inserting a field at the head of the list', () => {
    const renames = detectFieldRenames(
      'notes',
      [field(1, 'summary'), field(2, 'title'), field(3, 'body')],
      fieldSnapshot([1, 'title'], [2, 'body'])
    )

    expect(renames.size).toBe(0)
  })

  test('still adds a field appended at the end — no id shifts, no candidates', () => {
    const renames = detectFieldRenames(
      'notes',
      [field(1, 'title'), field(2, 'body'), field(3, 'summary')],
      fieldSnapshot([1, 'title'], [2, 'body'])
    )

    expect(renames.size).toBe(0)
  })

  test('scopes renames to one table — an unrelated table cannot supply the id match', () => {
    const renames = detectFieldRenames('notes', [field(1, 'content')], {
      tables: [
        { id: 1, name: 'notes', fields: [{ id: 1, name: 'content' }] },
        { id: 2, name: 'archive', fields: [{ id: 1, name: 'body' }] },
      ],
    })

    expect(renames.size).toBe(0)
  })

  test('emits no rename for a field name swap (the caller refuses instead)', () => {
    const renames = detectFieldRenames(
      'notes',
      [field(1, 'beta'), field(2, 'alpha')],
      fieldSnapshot([1, 'alpha'], [2, 'beta'])
    )

    expect(renames.size).toBe(0)
  })
})

describe('detectAmbiguousFieldRenames', () => {
  test('reports both fields of a name swap', () => {
    const ambiguous = detectAmbiguousFieldRenames(
      'notes',
      [field(1, 'beta'), field(2, 'alpha')],
      fieldSnapshot([1, 'alpha'], [2, 'beta'])
    )

    expect([...ambiguous].toSorted()).toEqual(['alpha', 'beta'])
  })

  test('does not flag the open chain produced by an id shift', () => {
    const ambiguous = detectAmbiguousFieldRenames(
      'notes',
      [field(1, 'title'), field(2, 'summary'), field(3, 'body')],
      fieldSnapshot([1, 'title'], [2, 'body'])
    )

    expect(ambiguous).toEqual([])
  })

  test('does not flag a genuine rename', () => {
    const ambiguous = detectAmbiguousFieldRenames(
      'notes',
      [field(1, 'content')],
      fieldSnapshot([1, 'body'])
    )

    expect(ambiguous).toEqual([])
  })
})
