/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { changedEntries, entryChanged } from './record-drawer-changes'
import {
  holdsLoadedValues,
  toEntryFormValues,
  toEntryWireValue,
  type ValueEntry,
} from './record-drawer-values'

const entry = (name: string, type: string, extra: Partial<ValueEntry> = {}): ValueEntry => ({
  name,
  type,
  ...extra,
})

/** Whether an entry counts as changed from `loaded` to `held` (both as the control holds them). */
const changed = (field: ValueEntry, loaded: string | undefined, held: string | undefined) =>
  entryChanged(
    field,
    held === undefined ? {} : { [field.name]: held },
    loaded === undefined ? {} : { [field.name]: loaded }
  )

describe('entryChanged', () => {
  test('text: unchanged when equal, changed when edited or emptied', () => {
    const title = entry('title', 'single-line-text')
    expect(changed(title, 'Weekly sync', 'Weekly sync')).toBe(false)
    expect(changed(title, 'Weekly sync', 'Weekly sync, kiln week')).toBe(true)
    expect(changed(title, 'Weekly sync', '')).toBe(true)
  })

  test('number and date: compared as the text the control holds', () => {
    expect(changed(entry('amount', 'decimal'), '9500', '9500')).toBe(false)
    expect(changed(entry('amount', 'decimal'), '9500', '9600')).toBe(true)
    expect(changed(entry('due', 'date'), '2026-11-17', '2026-11-17')).toBe(false)
    expect(changed(entry('due', 'date'), '2026-11-17', '2026-11-18')).toBe(true)
  })

  test('a single choice: changed only when another option is chosen', () => {
    const status = entry('status', 'status')
    expect(changed(status, 'open', 'open')).toBe(false)
    expect(changed(status, 'open', 'done')).toBe(true)
  })

  test('a multi-select: compared by what it holds, whatever the order', () => {
    const tags = entry('tags', 'multi-select')
    expect(changed(tags, '["red","blue"]', '["blue","red"]')).toBe(false)
    expect(changed(tags, '["red","blue"]', '["red"]')).toBe(true)
    expect(changed(tags, '["red"]', '')).toBe(true)
  })

  test('a multi-valued link: compared by the records it names', () => {
    const crews = entry('crews', 'relationship', { allowMultiple: true, relatedTable: 'crews' })
    expect(changed(crews, '["1","2"]', '["2","1"]')).toBe(false)
    expect(changed(crews, '["1","2"]', '["1"]')).toBe(true)
  })

  test('a field holding several people: the same people in another order is unchanged', () => {
    const attendees = entry('attendees', 'user', { allowMultiple: true })
    expect(changed(attendees, '["u-ines","u-malo"]', '["u-malo","u-ines"]')).toBe(false)
    expect(changed(attendees, '["u-ines","u-malo"]', '["u-malo","u-ada"]')).toBe(true)
    expect(changed(attendees, '["u-ines"]', '')).toBe(true)
  })

  test('rich text: changed when its markup differs', () => {
    const notes = entry('notes', 'rich-text')
    expect(changed(notes, '<p>Glaze</p>', '<p>Glaze</p>')).toBe(false)
    expect(changed(notes, '<p>Glaze</p>', '<p>Glaze tests</p>')).toBe(true)
  })

  test('an attachment list: changed when a file is added or taken off', () => {
    const files = entry('files', 'multiple-attachments')
    expect(changed(files, '["a.pdf","b.pdf"]', '["a.pdf","b.pdf"]')).toBe(false)
    expect(changed(files, '["a.pdf","b.pdf"]', '["a.pdf"]')).toBe(true)
  })

  test('an array or a point drawn as a plain text box: unchanged while untouched', () => {
    expect(changed(entry('aliases', 'array'), 'a,b', 'a,b')).toBe(false)
    expect(changed(entry('site', 'geolocation'), '[object Object]', '[object Object]')).toBe(false)
  })

  test('a value the record did not hold is unchanged while the control stays empty', () => {
    expect(changed(entry('title', 'single-line-text'), undefined, '')).toBe(false)
    expect(changed(entry('title', 'single-line-text'), undefined, 'New')).toBe(true)
  })

  test('a translatable field: changed when any of its languages is', () => {
    const name = entry('name', 'single-line-text', {
      languages: [{ code: 'en' }, { code: 'fr' }],
    })
    const loaded = { name: 'Kiln', 'name.fr': 'Four' }
    expect(entryChanged(name, { ...loaded }, loaded)).toBe(false)
    expect(entryChanged(name, { ...loaded, 'name.fr': 'Four à bois' }, loaded)).toBe(true)
  })
})

describe('changedEntries', () => {
  const title = entry('title', 'single-line-text')
  const attendees = entry('attendees', 'user', { allowMultiple: true })
  const site = entry('site', 'geolocation')

  test('a meeting note whose title alone changed sends the title alone', () => {
    const loaded = toEntryFormValues(
      { title: 'Weekly sync', attendees: ['u-ines', 'u-malo'], site: { x: 1, y: 2 } },
      [title, attendees, site]
    )
    const values = { ...loaded, title: 'Weekly sync, kiln week' }
    expect(changedEntries([title, attendees, site], values, loaded)).toEqual([title])
  })

  test('a changed people list is sent as the list of their ids', () => {
    const loaded = toEntryFormValues({ attendees: ['u-ines', 'u-malo'] }, [attendees])
    expect(loaded['attendees']).toBe('["u-ines","u-malo"]')
    const values = { attendees: '["u-malo","u-ada"]' }
    expect(changedEntries([attendees], values, loaded)).toEqual([attendees])
    expect(toEntryWireValue(attendees, values)).toEqual(['u-malo', 'u-ada'])
  })

  test('an emptied people list is sent as no one', () => {
    const loaded = toEntryFormValues({ attendees: ['u-ines'] }, [attendees])
    const values = { attendees: '' }
    expect(changedEntries([attendees], values, loaded)).toEqual([attendees])
    expect(toEntryWireValue(attendees, values)).toEqual([])
  })

  test('nothing loaded to compare with (a new record): every entry is kept', () => {
    expect(changedEntries([title, attendees], { title: 'New' }, undefined)).toEqual([
      title,
      attendees,
    ])
  })

  test('nothing changed: nothing is sent', () => {
    const loaded = { title: 'Weekly sync', attendees: '["u-ines"]' }
    expect(changedEntries([title, attendees], { ...loaded }, loaded)).toEqual([])
  })
})

describe('holdsLoadedValues: Save stays off while nothing changed', () => {
  const title = entry('title', 'single-line-text')
  const attendees = entry('attendees', 'user', { allowMultiple: true })
  const loaded = { title: 'Weekly sync', attendees: '["u-ines","u-malo"]' }

  test('a list merely reordered (a person taken off and put back) leaves Save off', () => {
    const values = { ...loaded, attendees: '["u-malo","u-ines"]' }
    expect(holdsLoadedValues(values, loaded, [title, attendees])).toBe(true)
    expect(changedEntries([title, attendees], values, loaded)).toEqual([])
  })

  test('a person taken off turns Save on', () => {
    const values = { ...loaded, attendees: '["u-malo"]' }
    expect(holdsLoadedValues(values, loaded, [title, attendees])).toBe(false)
  })

  test('text typed back to its loaded value leaves Save off; other text turns it on', () => {
    expect(holdsLoadedValues({ ...loaded }, loaded, [title, attendees])).toBe(true)
    expect(holdsLoadedValues({ ...loaded, title: 'Weekly' }, loaded, [title, attendees])).toBe(
      false
    )
  })

  test('a new record, or one not read yet, is never unchanged', () => {
    expect(holdsLoadedValues({}, undefined, [title])).toBe(false)
  })
})
