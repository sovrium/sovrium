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
  'defaultView',
  'operator',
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

/** Keys holding stored rows: every key in them, at any depth, is a field or a part of its value. */
export const ROW_KEYS: ReadonlySet<string> = new Set([
  'records',
  'record',
  'rows',
  'initialRecords',
  'initialRows',
  'initialValues',
  'defaultValue',
])

/** Keys holding stored values or option lists: only their keys are judged. */
export const DATA_KEYS: ReadonlySet<string> = new Set([...ROW_KEYS, 'options', 'columnOptions'])

/**
 * Every key under which a component carries a MAP keyed by FIELD NAME. What such
 * a map holds is keyed by the table, never by the configuration: a field called
 * `content` is a field there. Only the map's own keys are; an entry under one
 * (`{ type, label, options }`) is configuration again.
 *
 * `island-props-for-reader.test.ts` reads the maps an island's props file types
 * literally (`Record<string, …>` in `*-island`, `island-props`, `*-types` and
 * `*-rows`) and asks for each here, in {@link OPTION_KEYED_MAP_KEYS}, or among the
 * maps keyed by something else. A map typed by a name of its own, or elsewhere,
 * is not seen: add it here by hand.
 */
export const FIELD_KEYED_MAP_KEYS: ReadonlySet<string> = new Set([
  'fieldMeta',
  'fields',
  'recordText',
  'weekdays',
  'currencies',
  'fieldTimeZones',
  'columnVisibility',
  'columnSizing',
  'data',
  'prefill',
])

/** Every key under which a component carries a map keyed by OPTION VALUE, held the same way. */
export const OPTION_KEYED_MAP_KEYS: ReadonlySet<string> = new Set([
  'colors',
  'colorFieldColors',
  'rowColorFieldColors',
  'columnColors',
  'columnLabels',
  'columnWidths',
  'swimlaneLabels',
  'badgePaints',
  'paints',
  'labels',
  'valueLabels',
  'optionLabels',
  'stateMap',
  'shapes',
])

/** What keys the maps and rows a component carries. */
export interface KeyedMaps {
  readonly byField: ReadonlySet<string>
  readonly byOption: ReadonlySet<string>
  readonly rows: ReadonlySet<string>
}

export const KEYED_MAPS: KeyedMaps = {
  byField: FIELD_KEYED_MAP_KEYS,
  byOption: OPTION_KEYED_MAP_KEYS,
  rows: ROW_KEYS,
}

/**
 * The keys whose object is configuration whatever its keys: a fixed shape the
 * engine builds (a field's `display`, an amount's `currency`, a view's `thenBy`
 * levels), which may hold one word alone (`{ precision: 0 }`), or a bag of props
 * the schema leaves open.
 * Never a key that could hold a map keyed by field: a request's `body` is none.
 */
export const CONFIGURATION_KEYS: ReadonlySet<string> = new Set([
  'display',
  'edit',
  'control',
  'related',
  'currency',
  'valueCurrency',
  'options',
  'categoryOptions',
  'drawnOptions',
  'thenBy',
  'props',
  'itemProps',
])

/** The operators of a condition whose operand is text. */
export const CONDITION_OPERATOR_KEYS: ReadonlySet<string> = new Set([
  'eq',
  'neq',
  'in',
  'notIn',
  'contains',
])

/**
 * The keys a condition, or its operand, sits under. Read through a view, the part
 * it conditions goes with it: the two are one statement of the author's.
 */
export const CONDITION_KEYS: ReadonlySet<string> = new Set([
  'visibleWhen',
  'visibility',
  'when',
  ...CONDITION_OPERATOR_KEYS,
])

/** The keys whose string, or strings, are values compared with a field's: a condition's, a board's. */
export const COMPARED_VALUE_KEYS: ReadonlySet<string> = new Set([
  ...CONDITION_OPERATOR_KEYS,
  'collapsed',
  'swimlaneOptions',
])

/** The keys whose object holds option values or their labels as its strings, whatever keys them. */
export const OPTION_TEXT_HOLDERS: ReadonlySet<string> = new Set([
  ...OPTION_KEYED_MAP_KEYS,
  'data',
  'prefill',
  'categoryOptions',
  'drawnOptions',
])

/** How a date reads, as the engine writes it (`kernel/format/date-recipe.ts`): it names no field. */
export const DATE_RECIPE_KEYS: ReadonlySet<string> = new Set(['recipe', 'clock'])

/**
 * The two objects of an island's props the engine writes a date's recipe in: a
 * field's own text (`recordText.<field>`) and its cell's `display`. The same key
 * anywhere else, an author's own `props` included, is judged as any other.
 */
export const DATE_RECIPE_PLACES = /^\.(?:recordText\.[^.]+|fieldMeta\.[^.]+\.display)$/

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
