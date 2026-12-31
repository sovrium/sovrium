/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { isConfigWord, isWordUnder } from './island-props-config-words'
import { islandPropsForReader } from './island-props-for-reader'
import {
  DATA_KEYS,
  FIELD_DESCRIPTION_LIST_KEYS,
  KEYED_MAPS,
  type KeyedMaps,
} from './island-props-reader-keys'
import { hidesNothing, type ReaderFieldModel } from './island-props-reader-scope'

const scope = (names: readonly string[], terms: readonly string[] = []) => ({
  hiddenNames: new Set(names),
  hiddenTerms: new Set(terms),
})

/** `cases` hides `memo` (labelled "Sealed memo") and `flag` (options Red, Blue). */
const model: ReaderFieldModel = {
  byTable: new Map([
    ['cases', scope(['memo', 'flag'], ['Sealed memo', 'Red', 'Blue'])],
    ['clients', scope(['grade'])],
  ]),
  everywhere: scope(['memo', 'flag', 'grade'], ['Sealed memo', 'Red', 'Blue']),
}

const noHtml = (html: string): string => html
const forReader = (props: unknown): unknown => islandPropsForReader(props, model, noHtml)

/** Every place an object may stand but the two the engine writes a recipe in. */
const elsewhere = (held: object) => ({
  unheard: held,
  records: [{ squad: held }],
  card: { children: [{ type: 'text', props: { ...held, display: held } }] },
  nav: { itemProps: { recordText: { squad: held } } },
  columns: [{ field: 'squad', display: held }],
  fieldMeta: { squad: { edit: held, display: { unheard: held } } },
})

describe('islandPropsForReader', () => {
  test('drops a url button whose url names only a hidden field', () => {
    const props = {
      dataSource: { table: 'cases' },
      fieldMeta: {
        open: { type: 'button', button: { label: 'Open', action: 'url', url: '$record.memo' } },
      },
    }
    expect(forReader(props)).toEqual({
      dataSource: { table: 'cases' },
      fieldMeta: { open: { type: 'button' } },
    })
  })

  test('keeps a url button, taking only the hidden tokens out of its url', () => {
    const props = {
      dataSource: { table: 'cases' },
      fieldMeta: {
        open: {
          type: 'button',
          button: { label: 'Open', action: 'url', url: '/cases/$record.id?m=$record.memo' },
        },
      },
    }
    expect(forReader(props)).toEqual({
      dataSource: { table: 'cases' },
      fieldMeta: {
        open: {
          type: 'button',
          button: { label: 'Open', action: 'url', url: '/cases/$record.id?m=' },
        },
      },
    })
  })

  test('returns the same object when nothing names a hidden field', () => {
    const props = { dataSource: { table: 'cases' }, columns: [{ field: 'title' }] }
    expect(forReader(props)).toBe(props)
  })

  test('drops a key whose value is a hidden field, with the siblings derived from it', () => {
    const props = {
      dataSource: { table: 'cases' },
      rowColorField: 'flag',
      rowColorFieldColors: { Red: '#f00', Blue: '#00f' },
      striped: true,
    }
    expect(forReader(props)).toEqual({ dataSource: { table: 'cases' }, striped: true })
  })

  test('drops a hidden field from a list of names', () => {
    expect(forReader({ dataSource: { table: 'cases' }, searchFields: ['title', 'memo'] })).toEqual({
      dataSource: { table: 'cases' },
      searchFields: ['title'],
    })
  })

  test('drops a whole template part whose $record reference names a hidden field', () => {
    const props = {
      dataSource: { table: 'cases' },
      card: {
        children: [
          { type: 'text', content: '$record.title' },
          { type: 'text', content: 'Memo $record.memo' },
        ],
        onClick: { type: 'navigate', path: '/memos/$record.memo' },
      },
    }
    expect(forReader(props)).toEqual({
      dataSource: { table: 'cases' },
      card: { children: [{ type: 'text', content: '$record.title' }] },
    })
  })

  test('drops only the slot of a template naming a hidden field', () => {
    const props = { itemTemplate: { title: '$record.title', subtitle: '$record.memo' } }
    expect(forReader(props)).toEqual({ itemTemplate: { title: '$record.title' } })
  })

  test('drops a column or a form input on a hidden field, and a meta entry keyed by one', () => {
    const props = {
      table: 'cases',
      fields: [
        { name: 'title', displayLabel: 'Title' },
        { name: 'flag', displayLabel: 'Flag', options: ['Red', 'Blue'] },
      ],
      fieldMeta: { title: { type: 'single-line-text' }, memo: { type: 'single-line-text' } },
    }
    expect(forReader(props)).toEqual({
      table: 'cases',
      fields: [{ name: 'title', displayLabel: 'Title' }],
      fieldMeta: { title: { type: 'single-line-text' } },
    })
  })

  test('judges an object against the table it names', () => {
    const props = {
      table: 'clients',
      related: [{ table: 'cases', columns: [{ field: 'title' }, { field: 'memo' }] }],
    }
    expect(forReader(props)).toEqual({
      table: 'clients',
      related: [{ table: 'cases', columns: [{ field: 'title' }] }],
    })
  })

  test('never judges a stored value, only the keys of a row', () => {
    const props = { records: [{ id: 1, title: 'memo', memo: 'Perihelion' }] }
    expect(forReader(props)).toEqual({ records: [{ id: 1, title: 'memo' }] })
  })

  test('keeps a kind or a token whatever its value', () => {
    const props = { type: 'memo', element: 'flag' }
    expect(forReader(props)).toBe(props)
  })

  test('filters an HTML string carrying island props through the page filter', () => {
    const scrubbed = islandPropsForReader(
      { panelHtml: '<div data-island-props="{}"></div>' },
      model,
      () => 'SCRUBBED'
    )
    expect(scrubbed).toEqual({ panelHtml: 'SCRUBBED' })
  })

  describe('a sign-in form', () => {
    const credentials = {
      method: 'login',
      strategy: 'email',
      fields: [{ name: 'memo' }, { name: 'password' }],
      provider: 'flag',
    }

    test('naming no table keeps every credential input and its provider', () => {
      expect(islandPropsForReader(credentials, model, noHtml, 'auth-form')).toBe(credentials)
    })

    test('is exempt only as the auth-form island, never on its props alone', () => {
      expect(islandPropsForReader(credentials, model, noHtml)).toEqual({
        method: 'login',
        strategy: 'email',
        fields: [{ name: 'password' }],
      })
      expect(islandPropsForReader(credentials, model, noHtml, 'crud-form')).not.toBe(credentials)
    })

    test('bound to a table is judged against that table', () => {
      const bound = {
        table: 'cases',
        method: 'signup',
        fields: [{ name: 'email' }, { name: 'memo', label: 'Sealed memo' }],
      }
      expect(islandPropsForReader(bound, model, noHtml, 'auth-form')).toEqual({
        table: 'cases',
        method: 'signup',
        fields: [{ name: 'email' }],
      })
    })
  })
})

describe('islandPropsForReader: field descriptions are recognised by where they sit', () => {
  /** `payers` hides `name` (labelled "Payer name"), `iban`, `value` and `label`; `type` is readable. */
  const payersFields = ['name', 'iban', 'value', 'label', 'email', 'status', 'type', 'invoice']
  const payersModel: ReaderFieldModel = {
    byTable: new Map([
      [
        'payers',
        {
          ...scope(['name', 'iban', 'value', 'label'], ['Payer name']),
          fieldNames: new Set(payersFields),
        },
      ],
    ]),
    everywhere: scope(['iban'], []),
  }
  const walk = (props: unknown): unknown => islandPropsForReader(props, payersModel, noHtml)

  test('a map under a non-data key that looks like a description loses its hidden name', () => {
    const props = { table: 'payers', items: [{ name: 'email', type: 'vip' }] }
    expect(walk(props)).toEqual({ table: 'payers', items: [{ type: 'vip' }] })
  })

  test('a change entry under a non-data key loses its hidden value and label', () => {
    const props = {
      table: 'payers',
      items: [{ field: 'status', type: 'update', value: 'SECRET', label: 'SECRET2' }],
    }
    expect(walk(props)).toEqual({
      table: 'payers',
      items: [{ field: 'status', type: 'update' }],
    })
  })

  test('the same two maps under records lose their hidden keys too', () => {
    const props = {
      table: 'payers',
      records: [
        { name: 'email', type: 'vip' },
        { field: 'status', type: 'update', value: 'SECRET', label: 'SECRET2' },
      ],
    }
    expect(walk(props)).toEqual({
      table: 'payers',
      records: [{ type: 'vip' }, { field: 'status', type: 'update' }],
    })
  })

  test('a readable description under fields keeps its name when its table hides a field called name', () => {
    const entry = { name: 'email', type: 'email', label: 'Email' }
    expect(walk({ table: 'payers', fields: [entry] })).toEqual({ table: 'payers', fields: [entry] })
  })

  test("a hidden field's description is dropped whole", () => {
    const props = {
      linkedFrom: [
        {
          table: 'payers',
          field: 'invoice',
          fields: [
            { name: 'name', type: 'single-line-text', label: 'Payer name' },
            { name: 'iban', type: 'single-line-text', label: 'IBAN' },
            { name: 'email', type: 'email', label: 'Email' },
          ],
        },
      ],
    }
    expect(walk(props)).toEqual({
      linkedFrom: [
        {
          table: 'payers',
          field: 'invoice',
          fields: [{ name: 'email', type: 'email', label: 'Email' }],
        },
      ],
    })
  })

  test('a description keeps only its own attributes: another key spelled like a hidden field goes', () => {
    const props = {
      table: 'payers',
      fields: [{ name: 'email', type: 'email', value: 'SECRET', iban: 'FR76 3000' }],
    }
    expect(walk(props)).toEqual({ table: 'payers', fields: [{ name: 'email', type: 'email' }] })
  })

  test('a row of values under a description list loses a hidden field called name', () => {
    const props = { table: 'payers', columns: [{ name: 'Hélène Roy', type: 'vip' }] }
    expect(walk(props)).toEqual({ table: 'payers', columns: [{ type: 'vip' }] })
  })

  test('a row of values under a description list loses a hidden field called type too', () => {
    const typeHidden: ReaderFieldModel = {
      byTable: new Map([
        ['payers', { ...scope(['name', 'type']), fieldNames: new Set(payersFields) }],
      ]),
      everywhere: scope([]),
    }
    const props = { table: 'payers', columns: [{ name: 'Hélène Roy', type: 'vip', email: 'e' }] }
    expect(islandPropsForReader(props, typeHidden, noHtml)).toEqual({
      table: 'payers',
      columns: [{ email: 'e' }],
    })
  })

  test('a record with a hidden field called name and a readable one called type loses name at every position', () => {
    const record = { name: 'Hélène Roy', type: 'vip', email: 'h@roy.example' }
    const props = {
      table: 'payers',
      records: [record],
      record,
      initialValues: record,
      items: [record],
      columns: [record],
      fields: [record],
      summary: record,
      nested: { deeper: [{ row: record }] },
    }
    const out = JSON.stringify(walk(props))
    expect(out).not.toContain('Hélène Roy')
    expect(out).toContain('h@roy.example')
  })
})

describe('islandPropsForReader: a description is judged against its own table', () => {
  /**
   * `orders` is read whole; `buyers` hides `name` (and `company`), which no table
   * lets her read, so `name` is hidden across tables too; `order_lines` is read
   * whole but is not in the reader model (named nowhere).
   */
  const zapier: ReaderFieldModel = {
    byTable: new Map([
      ['orders', scope([])],
      ['buyers', scope(['name', 'company'], ['Buying desk'])],
    ]),
    everywhere: scope(['name', 'company'], ['Buying desk']),
    tableFields: new Map([
      ['orders', new Set(['order_ref', 'buyer', 'status'])],
      ['buyers', new Set(['email', 'name', 'company'])],
      ['order_lines', new Set(['sku', 'quantity', 'order'])],
    ]),
  }
  const walk = (props: unknown): unknown => islandPropsForReader(props, zapier, noHtml)

  test("an orders sheet's descriptions keep their name though name is hidden on buyers", () => {
    const recordFields = [
      { name: 'order_ref', type: 'single-line-text', label: 'Order' },
      { name: 'buyer', type: 'relationship', label: 'Buyer' },
    ]
    const props = { dataSource: { table: 'orders' }, recordFields }
    expect(walk(props)).toEqual(props)
  })

  test('the "Linked from" entries of a table outside the reader model keep their name', () => {
    const fields = [
      { name: 'sku', type: 'single-line-text', label: 'SKU' },
      { name: 'quantity', type: 'integer', label: 'Quantity' },
    ]
    const props = { linkedFrom: [{ table: 'order_lines', field: 'order', fields }] }
    expect(walk(props)).toEqual(props)
  })

  test('a buyers description of its hidden name is still dropped whole', () => {
    const props = {
      linkedFrom: [
        {
          table: 'buyers',
          field: 'orders',
          fields: [
            { name: 'name', type: 'single-line-text', label: 'Buying desk' },
            { name: 'email', type: 'email', label: 'Email' },
          ],
        },
      ],
    }
    expect(walk(props)).toEqual({
      linkedFrom: [
        {
          table: 'buyers',
          field: 'orders',
          fields: [{ name: 'email', type: 'email', label: 'Email' }],
        },
      ],
    })
  })

  test('a hidden value appears nowhere, under any key, beside an orders sheet', () => {
    const buyer = { name: 'Paper Barn buying desk', company: 'Paper Barn', email: 'o@pb.example' }
    const props = {
      dataSource: { table: 'orders' },
      recordFields: [{ name: 'order_ref', type: 'single-line-text', label: 'Order' }],
      records: [{ order_ref: 'BC-1034', buyer }],
      columns: [buyer],
      entries: [{ ...buyer, type: 'vip' }],
      summary: buyer,
      linkedFrom: [{ table: 'buyers', field: 'orders', fields: [{ ...buyer, type: 'vip' }] }],
    }
    const out = JSON.stringify(walk(props))
    expect(out).not.toContain('Paper Barn buying desk')
    expect(out).not.toContain('"Paper Barn"')
    expect(out).toContain('order_ref')
  })
})

describe('islandPropsForReader: whose table a description is judged in', () => {
  const zapier: ReaderFieldModel = {
    byTable: new Map([
      ['orders', scope([])],
      ['buyers', scope(['name', 'company'])],
    ]),
    everywhere: scope(['name', 'company']),
    tableFields: new Map([
      ['orders', new Set(['order_ref', 'buyer', 'status'])],
      ['buyers', new Set(['email', 'name', 'company'])],
    ]),
  }
  const walk = (props: unknown): unknown => islandPropsForReader(props, zapier, noHtml)

  test('a description in an orders component of a field declared only on buyers, hidden there, is dropped whole', () => {
    const props = {
      dataSource: { table: 'orders' },
      recordFields: [
        { name: 'company', type: 'single-line-text', label: 'Company' },
        { name: 'order_ref', type: 'single-line-text', label: 'Order' },
      ],
    }
    expect(walk(props)).toEqual({
      dataSource: { table: 'orders' },
      recordFields: [{ name: 'order_ref', type: 'single-line-text', label: 'Order' }],
    })
  })

  test('a description list in a form naming its table only through submitTo.table keeps name', () => {
    const fields = [{ name: 'order_ref', type: 'single-line-text', label: 'Order' }]
    const props = { submitTo: { table: 'orders' }, fields }
    expect(walk(props)).toEqual(props)
  })

  test("a hidden field's description in a form naming its table through submitTo.table is dropped whole", () => {
    const props = {
      submitTo: { table: 'buyers' },
      fields: [
        { name: 'name', type: 'single-line-text', label: 'Name' },
        { name: 'email', type: 'email', label: 'Email' },
      ],
    }
    expect(walk(props)).toEqual({
      submitTo: { table: 'buyers' },
      fields: [{ name: 'email', type: 'email', label: 'Email' }],
    })
  })
})

describe('islandPropsForReader: a table answering her nothing, read through a view', () => {
  /** `staff` answers her nothing; its views may name `full_name`, never `band` or `note`. */
  const viewModel: ReaderFieldModel = {
    byTable: new Map([['clients', scope(['grade'])]]),
    throughView: new Map([['staff', scope(['band', 'note'], ['Pay band', 'b7'])]]),
    everywhere: scope([]),
  }
  const walk = (props: unknown): unknown => islandPropsForReader(props, viewModel, noHtml)
  const THROUGH = { table: 'staff', view: 'directory' }

  /** Props of a component that reads through the view. */
  const told = (props: object) => ({ dataSource: THROUGH, ...props })

  test('loses a declared column, a card line, a badge, and a colour field with its colours', () => {
    const props = {
      dataSource: THROUGH,
      columns: [{ field: 'full_name' }, { field: 'band', label: 'Current band' }],
      card: {
        colorField: 'band',
        badge: { field: 'band' },
        children: [{ content: '$record.full_name' }, { content: '$record.note' }],
      },
      rowColorField: 'band',
      rowColorFieldColors: { b7: '#f00' },
      labelField: 'note',
    }
    expect(walk(props)).toEqual({
      dataSource: THROUGH,
      columns: [{ field: 'full_name' }],
      card: { children: [{ content: '$record.full_name' }] },
    })
  })

  test('leaves the configuration its own words, never a hidden name that is none', () => {
    const named = scope(['content', 'type', 'month', 'pay_band'], ['label', 'image', 'b8'])
    const card = { type: 'text', content: 'Hello', label: 'x', image: 'y', defaultView: 'month' }
    const props = {
      dataSource: THROUGH,
      card: { ...card, pay_band: 1, b8: 2 },
      searchFields: ['content', 'full_name'],
      unheard: { nested: { pay_band: 'x', b8: 'y', full_name: 'z' } },
      pay_band: 'a prop of the component',
    }
    const kept = {
      dataSource: THROUGH,
      searchFields: ['full_name'],
      unheard: { nested: { full_name: 'z' } },
      pay_band: 'a prop of the component',
    }
    const throughView = new Map([['staff', named]])
    const judge = (everywhere: ReaderFieldModel['everywhere']) =>
      islandPropsForReader(props, { byTable: new Map(), throughView, everywhere }, noHtml)
    expect(judge(scope([]))).toEqual({ ...kept, card })
    // A name hidden on every table that declares it is still a key left out, there as elsewhere.
    expect(judge(scope(['content']))).toEqual({
      ...kept,
      card: { type: 'text', label: 'x', image: 'y', defaultView: 'month' },
    })
  })

  /** One map of each kind a component carries, keyed by `key`, at the place it carries it. */
  const MAPS: ReadonlyArray<readonly [string, (map: object) => object]> = [
    ["a grid's fields", (map) => ({ fieldMeta: map })],
    ["a grid's rights", (map) => ({ tablePermissions: { table: {}, fields: map } })],
    ["a grid's row colours", (map) => ({ rowColorFieldColors: map })],
    ["a grid's kept widths", (map) => ({ viewState: { state: { columnSizing: map } } })],
    ["a grid's kept columns", (map) => ({ viewState: { state: { columnVisibility: map } } })],
    ["a board's colours", (map) => ({ columnColors: map })],
    ["a board's labels", (map) => ({ columnLabels: map })],
    ["a board's lanes", (map) => ({ swimlaneLabels: map })],
    ["a board's widths", (map) => ({ kanbanGroupBy: { field: 'squad', columnWidths: map } })],
    ["a calendar's colours", (map) => ({ colorFieldColors: map })],
    ["a calendar's zones", (map) => ({ fieldTimeZones: map })],
    ['the text of a record', (map) => ({ recordText: map })],
    ['the labels in that text', (map) => ({ recordText: { squad: { labels: map } } })],
    ["a list's or gallery's weekdays", (map) => ({ weekdays: map })],
    ["a list's currencies", (map) => ({ currencies: map })],
    ["a list's badge paints", (map) => ({ badgePaints: map })],
    ["a field's paints", (map) => ({ fieldMeta: { squad: { paints: map } } })],
    ["an import's option labels", (map) => ({ fieldMeta: { squad: { optionLabels: map } } })],
    ["a column's value labels", (map) => ({ columns: [{ field: 'squad', valueLabels: map }] })],
    ["a map's colours", (map) => ({ colors: map })],
    ["a graph's states", (map) => ({ dataSource: { ...THROUGH, stateMap: map } })],
    ["a graph's shapes", (map) => ({ shapes: map })],
    ["a button's data", (map) => ({ action: { type: 'crud', operation: 'update', data: map } })],
    ["a form's prefill", (map) => ({ form: { prefill: map } })],
    ['a stored row', (map) => ({ drawn: { records: [map] } })],
    ['the labels of a stored row', (map) => ({ drawn: { records: [{ _display: map }] } })],
    ['the values a form opens on', (map) => ({ initialValues: map })],
    ['a record', (map) => ({ panel: { record: map } })],
    ['the rows of a template', (map) => ({ template: { rows: [map] } })],
    ['the first records', (map) => ({ initialRecords: [map] })],
    ['the first rows', (map) => ({ initialRows: [map] })],
    ["a field's default value", (map) => ({ fields: [{ name: 'squad', defaultValue: map }] })],
  ]
  /** Every field, label and option of `staff`: `squad` alone is open. */
  const closed = {
    ...scope(['pay_band', 'content'], ['b8', 'badge']),
    fieldNames: new Set(['squad', 'pay_band', 'content']),
    terms: new Set(['Pay band', 'b8', 'badge', 'a']),
  }
  const closing: ReaderFieldModel = {
    byTable: new Map(),
    throughView: new Map([['staff', closed]]),
    everywhere: scope([]),
  }

  for (const [kind, holding] of MAPS) {
    test(`leaves every hidden name out of ${kind}, a config word included`, () => {
      // `Elsewhere` is a word of the table's no more: a listed map stays one with it.
      const map = holding({ squad: 1, pay_band: 1, content: 1, b8: 1, badge: 1, Elsewhere: 1 })
      expect(islandPropsForReader({ dataSource: THROUGH, ...map }, closing, noHtml)).toEqual({
        dataSource: THROUGH,
        ...holding({ squad: 1, Elsewhere: 1 }),
      })
    })
  }

  /** Every key of a listed map or row found in `value`, at any depth. */
  const listedIn = (value: unknown): readonly string[] =>
    typeof value === 'object' && value !== null
      ? Object.entries(value).flatMap(([key, held]) => [
          ...(Object.values(KEYED_MAPS).some((keys) => keys.has(key)) ? [key] : []),
          ...listedIn(held),
        ])
      : []

  const listLess = (key: string): KeyedMaps => {
    const less = (keys: ReadonlySet<string>) => new Set([...keys].filter((name) => name !== key))
    return {
      byField: less(KEYED_MAPS.byField),
      byOption: less(KEYED_MAPS.byOption),
      rows: less(KEYED_MAPS.rows),
    }
  }

  test('leaves the hidden config words out of a map of fields nobody listed, each one in turn', () => {
    const map = { squad: 1, pay_band: 1, content: 1, b8: 1, badge: 1 }
    const pairs = MAPS.flatMap(([, holding]) =>
      [...new Set(listedIn(holding({})))].map((key) => [key, holding] as const)
    )
    const listed = Object.values(KEYED_MAPS).flatMap((keys) => [...keys])
    expect(listed.filter((key) => !pairs.some(([paired]) => paired === key))).toEqual([])
    const kept = pairs.flatMap(([key, holding]) => {
      const reader = { ...closing, keyedMaps: listLess(key) }
      const walked = islandPropsForReader({ dataSource: THROUGH, ...holding(map) }, reader, noHtml)
      return Bun.deepEquals(walked, { dataSource: THROUGH, ...holding({ squad: 1 }) }) ? [] : [key]
    })
    expect(kept).toEqual([])
  })

  test('judges an object nothing is known of as a map of fields, unless a key of it is none', () => {
    const known = { column: { field: 'squad', render: { content: 'x', unheardOf: 1 } } }
    const props = {
      dataSource: THROUGH,
      ...known,
      unheard: { squad: 1, content: 1, id: 1, _text: 1 },
    }
    expect(islandPropsForReader(props, closing, noHtml)).toEqual({
      dataSource: THROUGH,
      ...known,
      unheard: { squad: 1, id: 1, _text: 1 },
    })
  })

  test('leaves a word alone in its object where the component declares it, or a fixed shape is', () => {
    const wordy = {
      ...scope(['content', 'currency', 'value', 'badge', 'required', 'placeholder', 'field']),
      fieldNames: new Set([
        'content',
        'currency',
        'value',
        'badge',
        'required',
        'placeholder',
        'field',
      ]),
    }
    const reader = { ...closing, throughView: new Map([['staff', wordy]]) }
    const props = {
      dataSource: THROUGH,
      listDisplay: { itemTemplate: { badge: 'soft' } },
      groupBy: { field: 'squad', thenBy: [{ field: 'squad' }] },
      drag: { onDrop: [{ when: { value: 'won' } }] },
      columns: [
        { field: 'squad', control: { required: true }, valueCurrency: { currency: 'EUR' } },
      ],
      fieldMeta: {
        squad: {
          display: { currency: 'EUR' },
          edit: { placeholder: 'x' },
          drawnOptions: [{ value: 'a' }],
          related: { content: 'x' },
        },
      },
      recordText: { squad: { currency: { currency: 'EUR' } } },
      categoryOptions: [{ value: 'a' }],
      nav: { itemProps: { content: 'x' } },
      card: {
        children: [{ type: 'text', props: { content: 'x' }, i18n: { fr: { content: 'y' } } }],
      },
    }
    expect(islandPropsForReader(props, reader, noHtml)).toEqual(props)
    const request = { dataSource: THROUGH, action: { body: { content: 'x', value: 'y' } } }
    expect(islandPropsForReader(request, reader, noHtml)).toEqual({
      dataSource: THROUGH,
      action: { body: {} },
    })
  })

  test('keeps a recipe whole only where it draws a field read through the view', () => {
    const recipe = [{ p: { month: 'long', pay_band: 1 } }]
    const read = [{ p: { month: 'long' } }]
    const drawn = { fieldMeta: { squad: { display: { recipe } } } }
    const written = { ...drawn, recordText: { squad: { recipe } } }
    expect(islandPropsForReader(told(written), closing, noHtml)).toEqual(told(written))
    for (const key of ['recipe', 'clock']) {
      expect(islandPropsForReader(told(elsewhere({ [key]: recipe })), closing, noHtml)).toEqual(
        told(elsewhere({ [key]: read }))
      )
    }
    const table = { ...closing, throughView: new Map(), byTable: new Map([['staff', closed]]) }
    expect(islandPropsForReader(told(drawn), table, noHtml)).toEqual(
      told({ fieldMeta: { squad: { display: { recipe: read } } } })
    )
  })

  describe('a view called like a hidden field', () => {
    const named = { table: 'staff', view: 'pay_band' }
    const answering = { ...closing, throughView: new Map(), byTable: new Map([['staff', closed]]) }

    test.each([
      ['through the view', closing],
      ['who may read the table', answering],
    ])('stays the view of its table for a reader %s', (_who, reader) => {
      const props = { dataSource: named, columns: [{ field: 'squad' }] }
      expect(islandPropsForReader(props, reader, noHtml)).toEqual(props)
      expect(islandPropsForReader({ ...named, limit: 5 }, reader, noHtml)).toEqual({
        ...named,
        limit: 5,
      })
    })

    test.each([
      ['through the view', closing],
      ['who may read the table', answering],
    ])('goes where no table stands beside it, for a reader %s', (_who, reader) => {
      const beside = {
        panel: { view: 'pay_band', limit: 5 },
        other: { view: 'pay_band', table: 3 },
      }
      expect(islandPropsForReader(told(beside), reader, noHtml)).toEqual(
        told({ panel: { limit: 5 }, other: { table: 3 } })
      )
    })
  })

  describe('a related field a column shows, called like a hidden field', () => {
    const props = told({ columns: [{ field: 'squad', displayField: 'pay_band' }] })
    const without = told({ columns: [{ field: 'squad' }] })

    test('stays through the view, on a column she may read', () => {
      expect(islandPropsForReader(props, closing, noHtml)).toEqual(props)
      const closedColumn = told({ columns: [{ field: 'content', displayField: 'pay_band' }] })
      expect(islandPropsForReader(closedColumn, closing, noHtml)).toEqual(told({ columns: [] }))
    })

    test('goes when hidden on every table, for a reader of the table, and off a column', () => {
      const everywhere = scope(['pay_band'])
      expect(islandPropsForReader(props, { ...closing, everywhere }, noHtml)).toEqual(without)
      const table = { ...closing, throughView: new Map(), byTable: new Map([['staff', closed]]) }
      expect(islandPropsForReader(props, table, noHtml)).toEqual(without)
      const elsewhereNamed = told({ panel: { displayField: 'pay_band', limit: 5 } })
      expect(islandPropsForReader(elsewhereNamed, closing, noHtml)).toEqual(
        told({ panel: { limit: 5 } })
      )
    })
  })

  describe('the colours of the field that colours a component', () => {
    /** `a` is an option of the open `squad` and of the hidden `pay_band`. */
    const colors = { a: '#445566' }

    test('go with a field hidden through the view, and stay with one she may read', () => {
      const map = (colorField: string) => told({ labelField: 'squad', colorField, colors })
      expect(islandPropsForReader(map('pay_band'), closing, noHtml)).toEqual(
        told({ labelField: 'squad' })
      )
      expect(islandPropsForReader(map('squad'), closing, noHtml)).toEqual(map('squad'))
      const everywhere = scope(['pay_band', 'content'], ['b8', 'badge'])
      expect(islandPropsForReader(map('pay_band'), { ...closing, everywhere }, noHtml)).toEqual(
        told({ labelField: 'squad' })
      )
    })

    test('go wherever the pair stands, and stay when another reference is dropped', () => {
      const nested = {
        card: { colorField: 'pay_band', colors },
        layer: { labelField: 'pay_band', colors },
      }
      expect(islandPropsForReader(told(nested), closing, noHtml)).toEqual(
        told({ card: {}, layer: { colors } })
      )
    })

    test('stay as they are for a reader of the table', () => {
      const table = { ...closing, throughView: new Map(), byTable: new Map([['staff', closed]]) }
      const props = told({ colorField: 'pay_band', colors: { ...colors, b8: '#aa0009' } })
      expect(islandPropsForReader(props, table, noHtml)).toEqual(told({ colors }))
    })
  })

  test('judges a table that answers her as itself, though read through a view', () => {
    const both = { ...closing, byTable: new Map([['staff', scope(['squad'])]]) }
    const props = told({ columns: [{ field: 'squad' }, { field: 'pay_band' }] })
    expect(islandPropsForReader(props, both, noHtml)).toEqual(
      told({ columns: [{ field: 'pay_band' }] })
    )
  })

  describe('words of a field', () => {
    const words = ['weekday', 'precision', 'month', 'mark']
    const reader = {
      ...closing,
      throughView: new Map([
        ['staff', { ...scope(words), fieldNames: new Set([...words, 'squad']) }],
      ]),
    }

    test.each([
      ['the weekday of a date', { fieldMeta: { squad: { display: { weekday: 'long' } } } }],
      ['the precision of an amount', { fieldMeta: { squad: { display: { precision: 0 } } } }],
      ['the precision of a figure', { valueCurrency: { precision: 0 } }],
      ['the precision of a card amount', { currencies: { squad: { precision: 0 } } }],
      ['the decimal mark of a number', { recordText: { squad: { format: 'decimal', mark: ',' } } }],
      [
        'the clock a time reads by',
        { fieldMeta: { squad: { display: { clock: [{ p: { month: 'long' }, t: 'month' }] } } } },
      ],
      [
        'how a moment reads',
        { fieldMeta: { squad: { display: { recipe: [{ p: { month: 'long' }, t: 'month' }] } } } },
      ],
    ])('keeps %s, whatever a hidden field is called', (_what, held) => {
      const props = { dataSource: THROUGH, ...held }
      expect(islandPropsForReader(props, reader, noHtml)).toEqual(props)
    })
  })

  describe('an option she may read called like a hidden field', () => {
    /**
     * `phone`, `fax` and `telex` are hidden fields; `squad` offers `phone` and an
     * option labelled `telex`, the hidden `pace` offers `fax` and `telex`.
     */
    const spelled = {
      ...scope(['phone', 'fax', 'telex', 'pace', 'other'], ['fax', 'telex', 'Pace label']),
      fieldNames: new Set(['squad', 'phone', 'fax', 'telex', 'pace', 'other']),
      terms: new Set(['phone', 'Phone squad', 'fax', 'telex', 'Pace label']),
      shownOptions: new Set(['phone', 'Phone squad', 'telex']),
    }
    const reader = { ...closing, throughView: new Map([['staff', spelled]]) }
    const walked = (props: object, model: ReaderFieldModel = reader) =>
      islandPropsForReader({ dataSource: THROUGH, ...props }, model, noHtml)

    for (const [kind, holding] of MAPS.filter(([, holding]) =>
      KEYED_MAPS.byOption.has(listedIn(holding({})).at(-1) ?? '')
    )) {
      test(`stays in ${kind}, a hidden option and a hidden name still gone`, () => {
        const map = { phone: 'phone', fax: 1, telex: 1, other: 1, 'Pace label': 1 }
        expect(walked(holding(map))).toEqual(told(holding({ phone: 'phone' })))
      })
    }

    test('goes from a map keyed by field, and wherever a field is named', () => {
      const props = {
        fieldMeta: { squad: { type: 'status' }, phone: { type: 'phone' } },
        columns: [{ field: 'squad' }, { field: 'phone' }],
        searchFields: ['squad', 'phone'],
        colorField: 'phone',
        lines: [{ content: '$record.phone' }],
      }
      expect(walked(props)).toEqual(
        told({
          fieldMeta: { squad: { type: 'status' } },
          columns: [{ field: 'squad' }],
          searchFields: ['squad'],
          lines: [],
        })
      )
    })

    const COMPARED: ReadonlyArray<readonly [string, (option: string) => object]> = [
      [
        'a drop',
        (o) => ({ drag: { onDrop: [{ when: { value: o }, action: { action: 'fill' } }] } }),
      ],
      ['a folded column', (o) => ({ kanbanGroupBy: { field: 'squad', collapsed: [o] } })],
      ['a lane', (o) => ({ swimlaneOptions: [o] })],
      ['a filter on no field', (o) => ({ filter: [{ operator: 'eq', value: o }] })],
      ['a condition on no field', (o) => ({ visibleWhen: { eq: o, contains: o } })],
      ['a condition on several', (o) => ({ cellStyle: [{ when: { in: [o], notIn: [o] } }] })],
      ['a value a button sets', (o) => ({ action: { type: 'crud', data: { squad: o } } })],
      ['a value a form opens on', (o) => ({ form: { prefill: { squad: o } } })],
      ['a chart category', (o) => ({ categoryOptions: [{ value: o, label: o }] })],
      ['a copied choice', (o) => ({ fieldMeta: { squad: { drawnOptions: [{ value: o }] } } })],
      [
        'the labels an import reads',
        (o) => ({ fieldMeta: { squad: { optionLabels: { a: [o] } } } }),
      ],
    ]
    for (const [place, comparing] of COMPARED) {
      test(`stays the value of ${place}, where a hidden name goes`, () => {
        expect(walked(comparing('phone'))).toEqual(told(comparing('phone')))
        expect(JSON.stringify(walked(comparing('fax')))).not.toContain('fax')
        expect(JSON.stringify(walked(comparing('other')))).not.toContain('other')
      })
    }

    /** A part under its condition, by the field compared and the text compared with. */
    const CONDITIONED: ReadonlyArray<readonly [string, (field: string, text: string) => object]> = [
      ['a filter', (field, o) => ({ filter: [{ field, operator: 'eq', value: o }] })],
      ['a filter on several', (field, o) => ({ filter: [{ field, operator: 'in', value: [o] }] })],
      ['a button', (field, o) => ({ actions: [{ label: 'x', visibleWhen: { field, eq: o } }] })],
      ['a button but for one', (field, o) => ({ actions: [{ visibleWhen: { field, neq: o } }] })],
      [
        'a button for some',
        (field, o) => ({ children: [{ visibleWhen: { field, in: ['a', o] } }] }),
      ],
      [
        'a button but for some',
        (field, o) => ({ children: [{ when: { field, notIn: ['a', o] } }] }),
      ],
      ['a bar', (field, o) => ({ barColor: [{ when: { field, contains: o }, tone: 'error' }] })],
      ['a part of a field', (field, o) => ({ parts: [{ when: { field: `${field}.x`, eq: o } }] })],
      ['a cell', (field, o) => ({ columns: [{ field, cellStyle: [{ when: { eq: o } }] }] })],
    ]
    for (const [part, holding] of CONDITIONED) {
      test(`${part} keeps the text a field she may read is compared with, whatever it spells`, () => {
        for (const text of ['phone', 'fax', 'telex', 'other']) {
          expect(walked(holding('squad', text))).toEqual(told(holding('squad', text)))
        }
      })

      test(`${part} goes with its text where the field compared is hidden or not declared`, () => {
        const [[key = ''] = []] = Object.entries(holding('squad', ''))
        expect(walked(holding('pace', 'other'))).toEqual(told({ [key]: [] }))
        expect(JSON.stringify(walked(holding('unknown', 'other')))).not.toContain('other')
      })

      test(`${part} loses a template reading a hidden field, and keeps a table reader her text`, () => {
        const model = { ...reader, throughView: new Map(), byTable: new Map([['staff', spelled]]) }
        for (const read of [reader, model]) {
          const template = walked(holding('squad', '$record.other'), read)
          expect(JSON.stringify(template)).not.toContain('other')
        }
        const column = holding('created_at', 'other')
        expect(walked(column, model)).toEqual(told(column))
        expect(walked(holding('squad', 'other'), model)).toEqual(told(holding('squad', 'other')))
        expect(JSON.stringify(walked(holding('unknown', 'other'), model))).not.toContain('other')
      })
    }

    test('the field of a column is compared by its own cell colours alone', () => {
      const elsewhere = { columns: [{ field: 'squad', rules: [{ when: { eq: 'other' } }] }] }
      const deeper = {
        columns: [{ field: 'squad', cellStyle: [{ rule: { when: { eq: 'other' } } }] }],
      }
      const beside = { columns: [{ field: 'squad', rule: { eq: 'other' } }] }
      for (const props of [elsewhere, deeper, beside]) {
        expect(JSON.stringify(walked(props))).not.toContain('other')
      }
    })

    test('is judged as any hidden name for a reader of the table', () => {
      const model = { ...reader, throughView: new Map(), byTable: new Map([['staff', spelled]]) }
      const props = { columnLabels: { phone: 'x', a: 'y' }, swimlaneOptions: ['phone', 'a'] }
      expect(walked(props, model)).toEqual(
        told({ columnLabels: { a: 'y' }, swimlaneOptions: ['a'] })
      )
    })
  })

  describe('a condition that names a hidden field', () => {
    const reader = {
      ...closing,
      throughView: new Map([['staff', scope(['pay_band', 'eq', 'firms'])]]),
    }
    const walked = (props: object, model: ReaderFieldModel = reader) =>
      islandPropsForReader({ dataSource: THROUGH, ...props }, model, noHtml)
    const shown = { visibleWhen: { field: 'squad', gt: 1 } }

    test.each([
      ['its field', { field: 'pay_band', gt: 1 }],
      ['a text it compares', { field: 'squad', neq: 'pay_band' }],
      ['one of the texts it compares', { field: 'squad', notIn: ['a', 'pay_band'] }],
    ])('takes what it conditions with it, by %s', (_how, condition) => {
      const props = {
        fieldMeta: { open: { type: 'button', button: { label: 'Open', visibleWhen: condition } } },
        columns: [{ field: 'squad', cellStyle: [{ when: condition, tone: 'error' }] }],
        children: [
          { type: 'button', visibleWhen: condition },
          { type: 'button', ...shown },
        ],
      }
      expect(walked(props)).toEqual(
        told({
          fieldMeta: { open: { type: 'button' } },
          columns: [{ field: 'squad', cellStyle: [] }],
          children: [{ type: 'button', ...shown }],
        })
      )
    })

    test('takes nothing with it out of a map keyed by field, nor for a reader of the table', () => {
      expect(walked({ data: { contains: '$record.pay_band', squad: 1 } })).toEqual(
        told({ data: { squad: 1 } })
      )
      const model = { byTable: new Map([['staff', scope(['pay_band'])]]), everywhere: scope([]) }
      const child = { type: 'button', visibleWhen: { field: 'pay_band', gt: 1 } }
      expect(walked({ children: [child] }, model)).toEqual(told({ children: [{ type: 'button' }] }))
    })

    test('keeps its operator, and the tables a component reads, whatever a field is called', () => {
      const source = { ...THROUGH, reads: ['firms'] }
      const filter = [{ field: 'squad', operator: 'eq', value: 'a' }]
      const props = { dataSource: source, filter, reads: ['firms', 'staff'] }
      expect(islandPropsForReader(props, reader, noHtml)).toEqual({ ...props, reads: ['staff'] })
    })
  })

  test('leaves out a key that is the label of a hidden field', () => {
    const labelled = { ...closing, throughView: new Map([['staff', scope([], ['Pay band'])]]) }
    const keys = { 'Pay band': 1, Squad: 1 }
    const props = told({ unheard: keys, colors: keys })
    expect(islandPropsForReader(props, labelled, noHtml)).toEqual(
      told({ unheard: { Squad: 1 }, colors: { Squad: 1 } })
    )
  })

  test('judges an entry under a field as configuration again', () => {
    const entry = { type: 'single-select', content: 'x', options: [{ value: 'a', badge: 'soft' }] }
    const props = { dataSource: THROUGH, fieldMeta: { squad: { ...entry, pay_band: 1 } } }
    expect(islandPropsForReader(props, closing, noHtml)).toEqual({
      dataSource: THROUGH,
      fieldMeta: { squad: entry },
    })
  })

  test('judges keys and values alike for a reader of the table, through a view or not', () => {
    const reader = {
      byTable: new Map([['staff', scope(['content', 'band'], ['image'])]]),
      throughView: new Map(),
      everywhere: scope([]),
    }
    for (const dataSource of [THROUGH, { table: 'staff' }]) {
      const props = {
        dataSource,
        card: { type: 'text', content: 'Hello', image: 'y' },
        fieldMeta: { band: { type: 'integer' }, full_name: { type: 'single-line-text' } },
      }
      expect(islandPropsForReader(props, reader, noHtml)).toEqual({
        dataSource,
        card: { type: 'text' },
        fieldMeta: { full_name: { type: 'single-line-text' } },
      })
    }
  })

  test('judges what is nested there the same way, even when it names the table alone', () => {
    const props = { dataSource: THROUGH, panel: { table: 'staff', searchFields: ['band', 'x'] } }
    expect(walk(props)).toEqual({
      dataSource: THROUGH,
      panel: { table: 'staff', searchFields: ['x'] },
    })
  })

  test('keeps the field a form creating a record in the table offers her', () => {
    const form = {
      table: 'staff',
      submitTo: { table: 'staff' },
      fields: [{ name: 'full_name' }, { name: 'band' }],
    }
    expect(walk(form)).toBe(form)
  })

  test('keeps a field of the same name in an island on another table, or on none', () => {
    const other = { dataSource: { table: 'clients', view: 'all' }, columns: [{ field: 'band' }] }
    const unbound = { items: [{ field: 'band' }], title: 'note' }
    expect(walk(other)).toBe(other)
    expect(walk(unbound)).toBe(unbound)
  })

  test('has something to hide as soon as one such table hides a field', () => {
    const none = { byTable: new Map(), everywhere: scope([]) }
    expect(hidesNothing(none)).toBe(true)
    expect(hidesNothing({ ...none, throughView: new Map([['staff', scope([])]]) })).toBe(true)
    expect(hidesNothing({ ...none, throughView: viewModel.throughView })).toBe(false)
  })
})

/** The production sources under `dir`. */
const sources = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })

const PRESENTATION = join(import.meta.dir, '..', '..')

/** The distinct keys `pattern` captures in `files`. */
const keysIn = (files: readonly string[], pattern: RegExp): readonly string[] => [
  ...new Set(
    files.flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(pattern)].map((m) => m[1] ?? '')
    )
  ),
]

describe('KEYED_MAPS', () => {
  /** The maps an island declares that are keyed by neither a field nor an option value, or built there. */
  const KEYED_OTHERWISE = new Set<string>([
    'actionIcons',
    'actionStrings',
    'arrivalTabs',
    'buttonProps',
    'designClasses',
    'designFloor',
    'drawn',
    'drawnClasses',
    'fillStyle',
    'groupAggregations',
    'groupCounts',
    'icons',
    'inputData',
    'itemProps',
    'kindBadges',
    'kindLabels',
    'parts',
    'query',
    'raw',
    'sourceHrefs',
    'ssrPanels',
    'strings',
    'tableLabels',
    'tablePermissions',
    'uiStrings',
    'words',
  ])

  test('names every map an island types literally, unless something else keys it', () => {
    const declaring = sources(join(PRESENTATION, 'islands')).filter((file) =>
      /(?:-island|island-props|-types|-rows)\.tsx?$/.test(file)
    )
    const keys = keysIn(declaring, /^\s+readonly (\w+)\??: (?:Readonly<)?Record<string, /gm)
    expect(keys.length).toBeGreaterThan(30)
    const known = (key: string) =>
      KEYED_MAPS.byField.has(key) ||
      KEYED_MAPS.byOption.has(key) ||
      DATA_KEYS.has(key) ||
      KEYED_OTHERWISE.has(key)
    expect(keys.filter((key) => !known(key))).toEqual([])
    const { byField, byOption } = KEYED_MAPS
    expect([...KEYED_OTHERWISE].filter((key) => byField.has(key) || byOption.has(key))).toEqual([])
  })
})

describe('isConfigWord', () => {
  test('knows the words a card, a list item and a grid are written with, and no field name', () => {
    const words = ['content', 'subtitle', 'title', 'label', 'type', 'image', 'badge', 'metadata']
    const deep = ['children', 'props', 'options', 'value', 'columns', 'rowExpand', 'galleryCard']
    expect([...words, ...deep].filter((word) => !isConfigWord(word))).toEqual([])
    expect(['weekday', 'precision', 'relatedTable'].filter((word) => !isConfigWord(word))).toEqual(
      []
    )
    expect(['pay_band', 'full_name', 'b8', ''].filter(isConfigWord)).toEqual([])
  })

  test('says which key holds a word', () => {
    expect(isWordUnder('badge', 'itemTemplate')).toBe(true)
    expect(isWordUnder('badge', 'fieldMeta')).toBe(false)
    expect(isWordUnder('content', undefined)).toBe(false)
  })
})

describe('FIELD_DESCRIPTION_LIST_KEYS', () => {
  /** The types a builder or an island types a field description as: an entry naming a field and its type. */
  const DESCRIPTION_TYPES = [
    'RecordDrawerField',
    'DerivedRecordField',
    'FieldDef',
    'AuthFormField',
    'FilterBarField',
    'FieldColumnEntry',
    'DataTableColumn',
    'DataTableColumnDef',
  ]
  const typed = new RegExp(
    `^\\s+readonly (\\w+)\\??: (?:readonly (?:${DESCRIPTION_TYPES.join('|')})\\[\\]|ReadonlyArray<(?:${DESCRIPTION_TYPES.join('|')})>)`,
    'gm'
  )
  test('names every key the presentation layer types as a list of field descriptions', () => {
    const keys = keysIn(sources(PRESENTATION), typed)
    expect(keys.length).toBeGreaterThan(5)
    expect(keys.filter((key) => !FIELD_DESCRIPTION_LIST_KEYS.has(key))).toEqual([])
  })
})
