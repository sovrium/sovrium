/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import {
  choicesSwappedBy,
  findDetailsLetGo,
  findFieldRemovalsOnDestructiveTables,
  findIntroducedDestructiveTables,
  removalsOf,
} from './destructive-change-validation'
import { holdsValues } from './identity-pairing-service'
import type { LastTakenTables } from './last-taken-service'

const table = (name: string, allowDestructive?: boolean) => ({
  name,
  ...(allowDestructive === undefined ? {} : { allowDestructive }),
  fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
})

describe('findIntroducedDestructiveTables()', () => {
  it('reports a table the candidate newly marks destructive', () => {
    const before = { tables: [table('bookings')] }
    const after = { tables: [table('bookings', true)] }

    expect(findIntroducedDestructiveTables(before, after)).toEqual(['bookings'])
  })

  it('stays silent when the flag was already set — settled consent is not re-asked', () => {
    const both = { tables: [table('bookings', true)] }

    expect(findIntroducedDestructiveTables(both, both)).toEqual([])
  })

  it('reports a NEW table that arrives with the flag already on', () => {
    const before = { tables: [table('bookings')] }
    const after = { tables: [table('bookings'), table('archive', true)] }

    expect(findIntroducedDestructiveTables(before, after)).toEqual(['archive'])
  })

  it('stays silent when the flag is removed', () => {
    const before = { tables: [table('bookings', true)] }
    const after = { tables: [table('bookings')] }

    expect(findIntroducedDestructiveTables(before, after)).toEqual([])
  })

  it('treats `allowDestructive: false` as not destructive', () => {
    const before = { tables: [table('bookings')] }
    const after = { tables: [table('bookings', false)] }

    expect(findIntroducedDestructiveTables(before, after)).toEqual([])
  })

  it('tolerates a config with no tables at all, on either side', () => {
    expect(findIntroducedDestructiveTables(undefined, undefined)).toEqual([])
    expect(findIntroducedDestructiveTables({}, { tables: 'not-an-array' })).toEqual([])
    expect(findIntroducedDestructiveTables({}, { tables: [table('x', true)] })).toEqual(['x'])
  })
})

const bookings = (
  fields: ReadonlyArray<Record<string, unknown>>,
  extra: Readonly<Record<string, unknown>> = { allowDestructive: true }
) => ({ tables: [{ name: 'bookings', ...extra, fields }] })

const CLIENT = { id: 1, name: 'client', type: 'single-line-text' }
const ROOM = { id: 2, name: 'room', type: 'single-line-text' }
const STARTS = { id: 3, name: 'starts_at', type: 'date' }

/** The bookings as the database last took them. */
const lastTook = (fields: ReadonlyArray<Record<string, unknown>>): LastTakenTables =>
  ({ kind: 'read', tables: bookings(fields, {}).tables }) as unknown as LastTakenTables

describe('findFieldRemovalsOnDestructiveTables()', () => {
  it('reports a field leaving a table whose flag was already set', () => {
    const before = bookings([CLIENT, ROOM, STARTS])
    const after = bookings([CLIENT, STARTS])

    expect(findFieldRemovalsOnDestructiveTables(before, after)).toEqual([
      { table: 'bookings', fields: ['room'] },
    ])
  })

  it('reports a field leaving in the same edit that introduces the flag', () => {
    const before = bookings([CLIENT, ROOM, STARTS], {})
    const after = bookings([CLIENT, STARTS])

    expect(findFieldRemovalsOnDestructiveTables(before, after)).toEqual([
      { table: 'bookings', fields: ['room'] },
    ])
  })

  it('stays silent on an edit that removes nothing', () => {
    const before = bookings([CLIENT, ROOM, STARTS])
    const appended = bookings([CLIENT, ROOM, STARTS, { id: 4, name: 'engineer' }])
    const relabelled = bookings([CLIENT, ROOM, { ...STARTS, label: 'Starts' }])

    expect(findFieldRemovalsOnDestructiveTables(before, appended)).toEqual([])
    expect(findFieldRemovalsOnDestructiveTables(before, relabelled)).toEqual([])
  })

  it('treats a rename keeping its id as no removal, and a new id as one', () => {
    const before = bookings([CLIENT, ROOM, STARTS])
    const kept = bookings([CLIENT, { ...ROOM, name: 'space' }, STARTS])
    const replaced = bookings([CLIENT, STARTS, { id: 4, name: 'space' }])

    expect(findFieldRemovalsOnDestructiveTables(before, kept)).toEqual([])
    expect(findFieldRemovalsOnDestructiveTables(before, replaced)).toEqual([
      { table: 'bookings', fields: ['room'] },
    ])
  })

  it('stays silent where the candidate table does not carry the flag', () => {
    const before = bookings([CLIENT, ROOM, STARTS])
    const after = bookings([CLIENT, STARTS], { allowDestructive: false })

    expect(findFieldRemovalsOnDestructiveTables(before, after)).toEqual([])
  })

  it('follows a table renamed under its id, so it is still judged', () => {
    const before = {
      tables: [{ id: 7, name: 'bookings', allowDestructive: true, fields: [CLIENT, ROOM] }],
    }
    const after = {
      tables: [{ id: 7, name: 'sessions', allowDestructive: true, fields: [CLIENT] }],
    }

    expect(findFieldRemovalsOnDestructiveTables(before, after)).toEqual([
      { table: 'sessions', fields: ['room'] },
    ])
  })

  it('names the field that goes when the others are numbered again, or for the first time', () => {
    const after = bookings([CLIENT, { ...STARTS, id: 2 }])
    const removed = [{ table: 'bookings', fields: ['room'] }]

    expect(findFieldRemovalsOnDestructiveTables(bookings([CLIENT, ROOM, STARTS]), after)).toEqual(
      removed
    )
    const unnumbered = bookings([{ name: 'client' }, { name: 'room' }, { name: 'starts_at' }])
    expect(findFieldRemovalsOnDestructiveTables(unnumbered, after)).toEqual(removed)
  })

  it('follows a table by its name when the ids of the tables move', () => {
    const rooms = { id: 2, name: 'rooms', allowDestructive: true, fields: [ROOM] }
    const [table] = bookings([CLIENT, ROOM]).tables
    const [without] = bookings([CLIENT]).tables

    expect(
      findFieldRemovalsOnDestructiveTables(
        { tables: [{ ...table, id: 1 }, rooms] },
        {
          tables: [
            { ...rooms, id: 1 },
            { ...without, id: 2 },
          ],
        }
      )
    ).toEqual([{ table: 'bookings', fields: ['room'] }])
  })

  it('counts a field replaced by a worked-out one as removed', () => {
    const text = { ...ROOM, type: 'single-line-text' }
    const before = bookings([CLIENT, text])

    for (const now of [
      { ...ROOM, type: 'formula' },
      { id: 2, name: 'summary', type: 'formula' },
    ])
      expect(findFieldRemovalsOnDestructiveTables(before, bookings([CLIENT, now]))).toEqual([
        { table: 'bookings', fields: ['room'] },
      ])
  })

  it('names a field the database still holds, taken out while nothing let its values go', () => {
    const taken = lastTook([CLIENT, ROOM, STARTS])
    const current = bookings([CLIENT, STARTS], {})
    const flagged = bookings([CLIENT, STARTS])

    expect(findFieldRemovalsOnDestructiveTables(current, flagged, taken)).toEqual([
      { table: 'bookings', fields: ['room'] },
    ])
    // Allowed once, it is not asked about again.
    expect(findFieldRemovalsOnDestructiveTables(flagged, bookings([CLIENT]), taken)).toEqual([
      { table: 'bookings', fields: ['starts_at'] },
    ])
    // A field on both sides is named once, as the config names it now.
    const renamed = bookings([CLIENT, ROOM, { ...STARTS, name: 'begins_at' }])
    expect(findFieldRemovalsOnDestructiveTables(renamed, bookings([CLIENT, ROOM]), taken)).toEqual([
      { table: 'bookings', fields: ['begins_at'] },
    ])
  })

  it('reads a field with no id under the one the decoder gives it', () => {
    const before = bookings([{ name: 'client' }, { name: 'room' }])
    const after = bookings([{ name: 'client' }])

    expect(findFieldRemovalsOnDestructiveTables(before, after)).toEqual([
      { table: 'bookings', fields: ['room'] },
    ])
  })

  it('ignores a table the candidate introduces or drops whole, and tolerates junk', () => {
    const before = bookings([CLIENT, ROOM])

    expect(findFieldRemovalsOnDestructiveTables({}, before)).toEqual([])
    expect(findFieldRemovalsOnDestructiveTables(before, { tables: [] })).toEqual([])
    expect(findFieldRemovalsOnDestructiveTables(undefined, { tables: 'nope' })).toEqual([])
  })
})

const withChoices = (options: readonly string[], allowDestructive?: boolean) => ({
  tables: [
    {
      id: 1,
      name: 'steps',
      ...(allowDestructive === undefined ? {} : { allowDestructive }),
      fields: [{ id: 1, name: 'kind', type: 'single-select', options }],
    },
  ],
})

/** The details whose choices or kind change, by the names their values are kept under. */
const changed = (...change: Parameters<typeof findDetailsLetGo>) =>
  findDetailsLetGo(...change).map(({ kept, after, earlier, allowed }) => ({
    ...kept,
    offers: after?.['options'],
    earlier,
    allowed,
  }))

describe('findDetailsLetGo(), of choices or kinds that change', () => {
  it('names a detail whose choices change on a table that lets values go', () => {
    expect(changed(withChoices(['Email', 'Call']), withChoices(['Email'], true))).toEqual([
      { table: 'steps', column: 'kind', offers: ['Email'], earlier: false, allowed: false },
    ])
  })

  it('names none on a table that refuses them, nor when every choice stays', () => {
    const before = withChoices(['Email', 'Call'])
    expect(changed(before, withChoices(['Email']))).toEqual([])
    expect(changed(before, withChoices(['Call', 'Email', 'Visit'], true))).toEqual([])
  })

  it('names a choice an earlier change left out while the database still holds it', () => {
    const took: LastTakenTables = {
      kind: 'read',
      tables: withChoices(['Email', 'Call'], true).tables,
    }
    const since = withChoices(['Email'], true)
    expect(changed(since, since, took)).toEqual([
      { table: 'steps', column: 'kind', offers: ['Email'], earlier: true, allowed: true },
    ])
    expect(changed(withChoices(['Email']), since, took)).toMatchObject([
      { earlier: true, allowed: false },
    ])
  })

  it('names no choice the database has not taken', () => {
    const took: LastTakenTables = { kind: 'read', tables: withChoices(['Email'], true).tables }
    expect(
      changed(withChoices(['Email', 'Call'], true), withChoices(['Email'], true), took)
    ).toEqual([])
  })
})

const list = (options: readonly unknown[], type = 'single-select') => ({
  name: 'room',
  type,
  options,
})

describe('choicesSwappedBy()', () => {
  it('says what a list adds and leaves out when it does both', () => {
    expect(
      choicesSwappedBy({
        before: list(['Studio A', 'Studio B', 'Attic']),
        after: list(['Studio B', { value: 'Garden room' }]),
      })
    ).toEqual({ added: ['Garden room'], dropped: ['Studio A', 'Attic'] })
  })

  it('says nothing of a list that only grows or only shrinks', () => {
    const before = list(['Studio A', 'Studio B'])
    expect(
      choicesSwappedBy({ before, after: list(['Studio A', 'Studio B', 'Attic']) })
    ).toBeUndefined()
    expect(choicesSwappedBy({ before, after: list(['Studio B']) })).toBeUndefined()
  })

  it('reads another spelling of a known choice as that choice', () => {
    const before = list(['Étage', 'Attic'])
    expect(choicesSwappedBy({ before, after: list(['etage', 'Garden room']) })).toEqual({
      added: ['Garden room'],
      dropped: ['Attic'],
    })
    expect(
      choicesSwappedBy({ before, after: list(['etage', 'ATTIC', 'Garden room']) })
    ).toBeUndefined()
  })

  it('says nothing of a detail that turns into another kind', () => {
    const before = list(['Studio A', 'Studio B'])
    const after = list(['Studio B', 'Garden room'], 'multi-select')
    expect(choicesSwappedBy({ before, after })).toBeUndefined()
  })
})

/** The details that hold values among `lost`, by the names those are kept under. */
const keptOf = (lost: ReturnType<typeof findDetailsLetGo>) =>
  [
    ...Map.groupBy(
      lost.filter(({ detail }) => holdsValues(detail)),
      ({ kept }) => kept.table
    ),
  ].map(([name, details]) => ({ table: name, fields: details.map(({ kept }) => kept.column) }))

const places = (...change: Parameters<typeof findDetailsLetGo>) =>
  keptOf(findDetailsLetGo(...change))

describe('findDetailsLetGo()', () => {
  it('places each detail under the names its values are kept under', () => {
    const before = {
      tables: [{ id: 7, name: 'bookings', allowDestructive: true, fields: [CLIENT, ROOM] }],
    }
    const after = {
      tables: [{ id: 7, name: 'sessions', allowDestructive: true, fields: [CLIENT] }],
    }
    expect(places(before, after)).toEqual([{ table: 'bookings', fields: ['room'] }])

    // Renamed since the last start, it is kept under the name it had.
    const renamed = bookings([CLIENT, { ...ROOM, name: 'place' }])
    expect(places(renamed, bookings([CLIENT]), lastTook([CLIENT, ROOM]))).toEqual([
      { table: 'bookings', fields: ['room'] },
    ])
  })

  it('names every detail that goes, those an earlier change took out included', () => {
    const taken = lastTook([CLIENT, ROOM, STARTS])
    const current = bookings([CLIENT, STARTS])
    const lost = findDetailsLetGo(current, bookings([CLIENT]), taken)
    expect(lost.map(({ label, earlier, allowed }) => [label, earlier, allowed])).toEqual([
      ['starts_at', false, false],
      ['room', true, true],
    ])
    expect(removalsOf(lost)).toEqual([{ table: 'bookings', fields: ['starts_at', 'room'] }])
    // Nothing goes from a table that does not let its values go.
    expect(findDetailsLetGo(current, bookings([CLIENT], {}), taken)).toEqual([])
  })

  it('leaves out a detail worked out from others an earlier change took out', () => {
    const worked = { id: 9, name: 'nights', type: 'formula' }
    const [taken, current] = [lastTook([CLIENT, ROOM, worked]), bookings([CLIENT, ROOM])]
    expect(removalsOf(findDetailsLetGo(current, bookings([CLIENT]), taken))).toEqual([
      { table: 'bookings', fields: ['room'] },
    ])
  })

  it('names a worked-out detail one that holds values takes the place of, and copies nothing of it', () => {
    const nights = { id: 9, name: 'nights', type: 'formula' }
    const [current, taken] = [bookings([CLIENT, nights]), lastTook([CLIENT, nights])]
    for (const filled of [
      { id: 9, name: 'nights', type: 'integer' },
      { id: 4, name: 'nights', type: 'integer' },
      { id: 9, name: 'stay', type: 'integer' },
    ]) {
      const lost = findDetailsLetGo(current, bookings([CLIENT, filled]), taken)
      expect(removalsOf(lost)).toEqual([{ table: 'bookings', fields: ['nights'] }])
      expect(keptOf(lost)).toEqual([])
      // Taken out by an earlier change, it is not asked about again.
      const since = bookings([CLIENT, filled])
      expect(findDetailsLetGo(since, bookings([CLIENT, filled, ROOM]), taken)).toEqual([])
    }
    const other = { ...nights, type: 'count' }
    expect(findDetailsLetGo(current, bookings([CLIENT, other]), taken)).toEqual([])
    const beside = bookings([CLIENT, nights, { id: 4, name: 'stay', type: 'integer' }])
    expect(findDetailsLetGo(current, beside, taken)).toEqual([])
  })

  it('names nothing when a detail comes back before the database took the worked-out one', () => {
    const current = bookings([CLIENT, { ...ROOM, type: 'formula' }])
    const back = bookings([CLIENT, ROOM])
    expect(findDetailsLetGo(current, back, lastTook([CLIENT, ROOM]))).toEqual([])
    expect(places(current, bookings([CLIENT]), lastTook([CLIENT, ROOM]))).toEqual([
      { table: 'bookings', fields: ['room'] },
    ])
  })

  it('names once a detail an earlier change turned into a worked-out one, by where its values are', () => {
    const nights = { ...ROOM, type: 'formula' }
    const [taken, current] = [lastTook([CLIENT, ROOM]), bookings([CLIENT, nights])]
    const saved: LastTakenTables = { kind: 'unread', versions: [bookings([CLIENT, ROOM], {})] }
    for (const [app, last] of [
      [current, taken],
      [bookings([CLIENT, nights], {}), taken],
      [bookings([CLIENT, nights], {}), saved],
    ] as const) {
      const lost = findDetailsLetGo(app, bookings([CLIENT]), last)
      expect(removalsOf(lost)).toEqual([{ table: 'bookings', fields: ['room'] }])
      expect(lost[0]).toMatchObject({ detail: ROOM, earlier: false, allowed: false })
    }
    // Under another name, the values are another detail's; once taken, the worked-out one goes too.
    const renamed = bookings([CLIENT, { ...nights, name: 'nights' }])
    expect(removalsOf(findDetailsLetGo(renamed, bookings([CLIENT]), taken))).toEqual([
      { table: 'bookings', fields: ['room'] },
    ])
    const since = lastTook([CLIENT, { ...nights, name: 'nights' }])
    expect(removalsOf(findDetailsLetGo(renamed, bookings([CLIENT]), since))).toEqual([
      { table: 'bookings', fields: ['nights'] },
    ])
  })

  it('reads the saved versions when the database cannot say, each detail once', () => {
    const saved: LastTakenTables = {
      kind: 'unread',
      versions: [
        bookings([CLIENT, { ...ROOM, name: 'place' }, STARTS], {}),
        bookings([CLIENT, ROOM, STARTS], {}),
        {},
      ],
    }
    const flagged = bookings([CLIENT])
    expect(removalsOf(findDetailsLetGo(bookings([CLIENT, STARTS], {}), flagged, saved))).toEqual([
      { table: 'bookings', fields: ['starts_at', 'place'] },
    ])
    // A table that already lets its values go may have lost them long ago.
    expect(removalsOf(findDetailsLetGo(bookings([CLIENT, STARTS]), flagged, saved))).toEqual([
      { table: 'bookings', fields: ['starts_at'] },
    ])
  })
})
