/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The key vocabulary the page's last pass over island props reads
 * (`island-props-for-reader.ts`): which keys hold kinds, references, field
 * descriptions or stored values, and every way a component names its table.
 */

/** Keys whose string value is a kind, a token or an id — never a field reference. */
export const STRUCTURAL_KEYS: ReadonlySet<string> = new Set([
  'type',
  'element',
  'variant',
  'operation',
  'function',
  'mode',
  'format',
  'role',
  'id',
  'method',
  'table',
  'relatedTable',
  'relationType',
  'chartType',
  'icon',
  'size',
  'align',
  'justify',
  'position',
  'direction',
  'layout',
  'as',
  'kind',
  'action',
  'component',
  'target',
])

/** Keys naming what their object is about: a hidden one drops the object. */
export const REFERENCE_KEYS: ReadonlySet<string> = new Set([
  'field',
  'fieldName',
  'name',
  'path',
  'href',
  'url',
  'src',
  'content',
  'text',
  'value',
  'template',
  'label',
])

/**
 * Every key under which a server builder emits an array of field DESCRIPTIONS —
 * a record sheet's `recordFields` and its derived `entries`, each "Linked from"
 * section's `fields`, a grid's `columns`, `columnConfig` and `allColumns`, a
 * form's `fields` and `inputs`: each entry names one field and says what it
 * is. Recognised by where it sits and by what it names (a field its table
 * declares), never by what it looks like, so a map of values elsewhere is still
 * judged key by key. `island-props-for-reader.test.ts` scans the presentation
 * layer for a key typed as an array of a description type that is missing here.
 */
export const FIELD_DESCRIPTION_LIST_KEYS: ReadonlySet<string> = new Set([
  'fields',
  'columns',
  'inputs',
  'recordFields',
  'entries',
  'columnConfig',
  'allColumns',
])

/**
 * The attributes a field description carries — never fields themselves, whatever
 * a table names its fields. Every other key of a description is still judged as
 * a field, and the field it names still is: a hidden one drops it whole.
 */
export const DESCRIPTOR_ATTRIBUTES: ReadonlySet<string> = new Set([
  'name',
  'field',
  'label',
  'type',
])

/** Keys holding stored values or option lists: only their keys are judged. */
export const DATA_KEYS: ReadonlySet<string> = new Set([
  'records',
  'record',
  'rows',
  'initialRecords',
  'initialRows',
  'initialValues',
  'defaultValue',
  'options',
  'columnOptions',
])

/**
 * Every way a server-built component names the table it is ABOUT: its own
 * `table` (a crud form, a "Linked from" section), its `dataSource.table` (a
 * grid, a record sheet), a form's `submitTo.table`, a host's `tableName`. Never
 * `relatedTable`, which names the OTHER table a relationship points at.
 */
export const TABLE_NAMING_PATHS: ReadonlyArray<readonly string[]> = [
  ['table'],
  ['dataSource', 'table'],
  ['submitTo', 'table'],
  ['tableName'],
]
