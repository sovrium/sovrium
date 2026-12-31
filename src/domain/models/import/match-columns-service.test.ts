/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { matchColumns, type ColumnsToMatch } from './match-columns-service'

const fieldsOf = (fields: readonly object[]) =>
  ({ id: 1, name: 'people', fields }) as unknown as ColumnsToMatch['table']

const table = fieldsOf([
  { id: 1, name: 'name', type: 'single-line-text' },
  { id: 2, name: 'phone', type: 'phone-number', label: '$t:phone' },
  { id: 3, name: 'met', type: 'single-select', options: ['Fair', { value: 'Web', label: 'Site' }] },
  { id: 4, name: 'notes', type: 'long-text' },
  { id: 5, name: 'birthday', type: 'date' },
  { id: 6, name: 'full_address', type: 'formula', formula: 'x' },
  { id: 7, name: 'company', type: 'relationship', relatedTable: 'companies' },
])

const words: ColumnsToMatch['words'] = {
  people: {
    fields: {
      name: ['full name', 'prénom + nom'],
      phone: ['mobile', 'tel'],
      met: ['origine'],
      full_address: ['adresse'],
      company: ['employer'],
      birthday: ['day + month'],
    },
    choices: { met: { Fair: ['salon', 'site'], Web: ['online'], Gone: ['x'] } },
  },
}

const languages = {
  default: 'en',
  supported: [
    { code: 'en', label: 'English', locale: 'en-GB' },
    { code: 'fr', label: 'Français', locale: 'fr-FR' },
  ],
  translations: { en: { phone: 'Phone' }, fr: { phone: 'Téléphone' } },
} as unknown as ColumnsToMatch['app']['languages']

const matched = (columns: readonly string[], input: Partial<ColumnsToMatch> = {}) =>
  matchColumns({
    ...{ app: { languages }, table, words, columns },
    isSeen: () => true,
    isFilled: (field) => field !== 'full_address',
    ...input,
  })

/** The field each column goes to, its place beside it when several share one. */
const fieldsFor = (columns: readonly string[], input: Partial<ColumnsToMatch> = {}) =>
  matched(columns, input).columns.map(({ field, place }) =>
    place === undefined ? field : `${field} ${place}`
  )

describe('matchColumns', () => {
  test('takes a name, a label in any language, then a listed word, accents and case aside', () => {
    expect(fieldsFor(['NAME', 'telephone', 'Origine', 'Employer', 'Pointure'])).toEqual([
      'name',
      'phone',
      'met',
      'company',
      undefined,
    ])
  })

  test('puts the parts of a name together in the order of the word, not of the file', () => {
    expect(fieldsFor(['Nom', 'Notes', 'Prénom'])).toEqual(['name 1', 'notes', 'name 0'])
  })

  test('leaves the parts of a name out when the file has the whole of it', () => {
    expect(fieldsFor(['Prénom', 'Nom', 'Full name'])).toEqual([undefined, undefined, 'name'])
  })

  test('leaves the parts out of any other field that shares a word with one', () => {
    const named = fieldsOf([
      { id: 1, name: 'name', type: 'single-line-text' },
      { id: 2, name: 'last_order', type: 'date' },
    ])
    const joined = { people: { fields: { name: ['first name + last name'] } } }
    expect(fieldsFor(['First name', 'Last name', 'Name'], { table: named, words: joined })).toEqual(
      [undefined, undefined, 'name']
    )
  })

  test('never puts columns together in a field that is no text', () => {
    expect(fieldsFor(['Day', 'Month'])).toEqual([undefined, undefined])
  })

  test('gives a field one column, the one of its own name before one by a word', () => {
    expect(fieldsFor(['Mobile', 'Phone', 'Tel'])).toEqual([undefined, 'phone', undefined])
    expect(fieldsFor(['Notes', 'Notes', 'NOTES'])).toEqual(['notes', undefined, undefined])
  })

  test('takes the column spelled as the field is, whatever another label says', () => {
    const twins = fieldsOf([
      { id: 1, name: 'status', type: 'single-line-text' },
      { id: 2, name: 'stage', type: 'single-line-text', label: 'Status' },
    ])
    expect(fieldsFor(['Status', 'stage'], { table: twins })).toEqual(['status', 'stage'])
  })

  test('leaves a column two fields answer to on neither', () => {
    const either = { people: { fields: { name: ['ref'], notes: ['ref'] } } }
    expect(fieldsFor(['Ref'], { words: either })).toEqual([undefined])
  })

  test('guesses last, by a shared word, into a field still free', () => {
    expect(fieldsFor(['Phone number', 'Work phone', 'Birthday (day)'])).toEqual([
      'phone',
      undefined,
      'birthday',
    ])
    expect(fieldsFor(['Phone', 'Phone number'])).toEqual(['phone', undefined])
  })

  test('never guesses a column named after a field that cannot be filled into another', () => {
    const other = fieldsOf([...table.fields, { id: 8, name: 'address', type: 'single-line-text' }])
    expect(fieldsFor(['Full address', 'Adresse'], { table: other })).toEqual([undefined, undefined])
  })

  test('answers about a field she may not know of as about any unknown column', () => {
    const hidden = { isSeen: (field: string) => field !== 'phone' }
    expect(matched(['Phone', 'Mobile', 'Phone notes'], hidden)).toEqual({
      columns: [{}, {}, { field: 'notes' }],
      options: [],
    })
  })

  test('names the fields without any word, in an app that lists none', () => {
    expect(fieldsFor(['Name', 'Téléphone', 'Origine'], { words: undefined })).toEqual([
      'name',
      'phone',
      undefined,
    ])
  })

  test('gives a column headed with a field and a language the value in that language', () => {
    const translated = fieldsOf([
      { id: 1, name: 'title', type: 'single-line-text', translatable: true, label: 'Title' },
    ])
    expect(fieldsFor(['title', 'title.fr', 'Title.de'], { table: translated })).toEqual([
      'title',
      'title.fr',
      undefined,
    ])
  })

  test('says the words of the choices it fills, never a name of another choice', () => {
    expect(matched(['Origine']).options).toEqual([
      { field: 'met', option: 'Fair', words: ['salon'] },
      { field: 'met', option: 'Web', words: ['online'] },
    ])
    expect(matched(['Name']).options).toEqual([])
  })
})
