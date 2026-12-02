/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A page component that groups, sorts, labels, colours, positions, aggregates
 * or searches by a field a `mask` rule covers is refused at load: its groups,
 * order, labels or matches would be computed from the stored text the mask
 * hides from that reader. A key that only DRAWS the field (a table column, a
 * list's or a card's `field`, a form's fields) stays allowed, since the mask
 * applies to what it draws, per reader.
 *
 * The rule is stated by what a key does, and the keys are a declared
 * classification of the component schemas' field-naming keys:
 *
 *  - {@link FIELD_NAMING_KEYS}: a key whose value names fields to group, sort,
 *    label, colour, position, aggregate or search by, wherever it sits;
 *  - {@link FIELD_NAMING_PARENTS}: an object (or each entry of a list) whose
 *    own `field` does the same (a chart's `xAxis.field`, a board's
 *    `kanbanGroupBy.field`, a table's `summary[].field`);
 *  - {@link DRAWING_OR_STRUCTURAL_KEYS}: keys of the same shape that draw a
 *    field, route by it, or name an envelope key rather than a field.
 *
 * A component schema that gains a key of that shape fails its unit test until
 * the key is classified. The table a key reads is the nearest one declared:
 * the node's own `table`, its `dataSource`, a graph source's `nodes[].table`,
 * or the enclosing component's. A source that reads no table (a system source,
 * `system:`, or a fetched one, `http:` or `endpoint:`) does not inherit it.
 *
 * A component template (`app.components`) is judged where it is placed
 * (`component:` or `$ref`), with the table that placement gives it: written in
 * the template, passed by its `vars` (`$name` placeholders), or the enclosing
 * component's. A placement is expanded the way the renderer expands it (the
 * declared inputs' pass, and its `$name` text substitution, embedded and
 * `default:` forms included). A template placed nowhere is judged against nothing. Each page
 * node is visited once, and each template once per placement, a template
 * already being expanded on the way down never twice: linear, and safe from
 * cycles.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  expandTemplateInputs,
  substitutableInputsOf,
} from '@/domain/models/app/pages/template-input-service'
import { interpolateTemplateVariables } from '@/domain/models/app/pages/template-variable-service'
import { coveredFieldsOf } from './data-protection-service'
import type { DataProtectionRule } from './data-protection'

/** The keys whose value names a field (or fields) to group, sort, label, colour, position, aggregate or search by. */
export const FIELD_NAMING_KEYS: ReadonlySet<string> = new Set([
  'groupBy',
  'sortBy',
  'labelField',
  'labelKey',
  'valueKey',
  'colorField',
  'rowColorField',
  'dateField',
  'endDateField',
  'allDayField',
  'startField',
  'endField',
  'locationField',
  'dependencyField',
  'capacityField',
  'parentField',
  'iconField',
  'countField',
  'idField',
  'groupField',
  'stateField',
  'flagField',
  'kindField',
  'opsField',
  'authorField',
  'dayField',
  'userField',
  'displayField',
  'valueField',
  'searchFields',
])

/** The objects (or lists of objects) whose own `field` names a field to group, aggregate, place or sort by. */
export const FIELD_NAMING_PARENTS: ReadonlySet<string> = new Set([
  'chartAggregate',
  'xAxis',
  'yAxis',
  'series',
  'summary',
  'kpiAggregate',
  'sparkline',
  'kanbanGroupBy',
  'swimlanes',
  'sortBy',
  'groupBy',
  'flag',
  'optionsFrom',
  'sort',
  'aggregate',
])

/**
 * The objects (or lists) holding a `field` child that only draws a field,
 * acts on a record, or tests a condition: a column, a form's fields, a card's
 * header, an action, a visibility rule. The classification test fails on an
 * object key holding a `field` child that neither list names.
 */
export const DRAWING_OR_STRUCTURAL_PARENTS: ReadonlySet<string> = new Set([
  'action',
  'actions',
  'children',
  'columns',
  'component',
  'components',
  'condition',
  'conditions',
  'disabledWhen',
  'editSelect',
  'fields',
  'filter',
  'footer',
  'gif',
  'header',
  'item',
  'items',
  'media',
  'metadata',
  'onDateClick',
  'onEventClick',
  'onRowClick',
  'publishes',
  'record',
  'related',
  'visibleWhen',
  'when',
])

/**
 * Keys of the same shape that do not group, sort, label or search by a
 * field: they draw one (`altField`, `secondaryField`, `recordFields`), route
 * by one (`slugField`, judged with the route parameter), connect a graph's
 * nodes (`fromField`, `toField`), keep a field across a navigation
 * (`preserveFields`), mark a row archived (`archivedField`), or name an
 * envelope key of a fetched answer rather than a field.
 */
export const DRAWING_OR_STRUCTURAL_KEYS: ReadonlySet<string> = new Set([
  'altField',
  'archivedField',
  'secondaryField',
  'recordFields',
  'slugField',
  'fromField',
  'toField',
  'preserveFields',
  'edgesKey',
  'nodesKey',
  'rowsKey',
  'totalKey',
  'idKey',
  'nameKey',
  'recordKey',
  'redirectKey',
])

interface MaskedTable {
  readonly name: string
  readonly fields: ReadonlyArray<{ readonly name: string; readonly type: string }>
  readonly dataProtection?: readonly DataProtectionRule[] | undefined
}

/** Each table's masked fields, by table name, each with the detector of the rule masking it. */
const maskRulesByTable = (
  tables: readonly MaskedTable[]
): ReadonlyMap<string, ReadonlyMap<string, string>> =>
  new Map(
    tables.flatMap((table) => {
      const masked = (table.dataProtection ?? [])
        .filter((rule) => rule.action === 'mask')
        .flatMap((rule) =>
          coveredFieldsOf(table, rule).map((field) => [field, rule.detect] as const)
        )
      return masked.length === 0 ? [] : [[table.name, new Map(masked)] as const]
    })
  )

/** The field names a key's value names: a name, a list of names, or none. */
const namedFields = (value: unknown): readonly string[] => {
  if (typeof value === 'string') return [value]
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : []
}

/** The tables a node declares for itself, `[]` for a system source, `undefined` to inherit. */
const ownTables = (node: Readonly<Record<string, unknown>>): readonly string[] | undefined => {
  if (typeof node['table'] === 'string') return [node['table']]
  if (node['system'] !== undefined || node['http'] !== undefined) return []
  if (node['endpoint'] !== undefined) return []
  if (Array.isArray(node['nodes'])) {
    const named = node['nodes'].flatMap((entry) =>
      isRecord(entry) && typeof entry['table'] === 'string' ? [entry['table']] : []
    )
    if (named.length > 0) return named
  }
  return isRecord(node['dataSource']) ? ownTables(node['dataSource']) : undefined
}

interface Walk {
  readonly page: string
  /** The template being judged at its placement, when the node sits in one. */
  readonly template?: string | undefined
  readonly component: string
  readonly tables: readonly string[]
  readonly path: string
  readonly parentKey: string | undefined
}

/** One field-naming use found on a node: the key's path and the field it names. */
interface KeyUse {
  readonly page: string
  readonly template?: string | undefined
  readonly component: string
  readonly key: string
  readonly field: string
  readonly tables: readonly string[]
}

/** The field-naming uses directly on `node`. */
const usesOn = (node: Readonly<Record<string, unknown>>, walk: Walk): readonly KeyUse[] => {
  const at = (key: string) => (walk.path === '' ? key : `${walk.path}.${key}`)
  const own = Object.entries(node)
    .filter(([key, value]) => FIELD_NAMING_KEYS.has(key) && namedFields(value).length > 0)
    .flatMap(([key, value]) => namedFields(value).map((field) => ({ key: at(key), field })))
  const nested =
    walk.parentKey !== undefined && FIELD_NAMING_PARENTS.has(walk.parentKey)
      ? namedFields(node['field']).map((field) => ({ key: at('field'), field }))
      : []
  return [...own, ...nested].map((use) => ({ ...use, ...walk }))
}

/** The templates the app declares, by name, and the ones expanded on the way down. */
interface Templates {
  readonly byName: ReadonlyMap<string, unknown>
  readonly expanding: readonly string[]
}

/** The value a whole-string `$name` (or `$name.path`) placeholder stands for under `vars`, if it names one. */
const varValue = (text: string, vars: Readonly<Record<string, unknown>>): unknown => {
  const [head = '', ...path] = text.slice(1).split('.')
  if (!text.startsWith('$') || !(head in vars)) return undefined
  return path.reduce<unknown>(
    (value, key) => (isRecord(value) ? value[key] : undefined),
    vars[head]
  )
}

/**
 * A template without declared inputs, with the placement's `vars` filled in by
 * the renderer's own text substitution ({@link interpolateTemplateVariables}):
 * `$name` anywhere in a string and `$name | default: '…'`. A string that is
 * one `$name` standing for a structured value takes the value. The renderer
 * substitutes a template's `props`, `children` and `content`; every string is
 * read here, so a key the renderer draws as written is judged as filled too.
 */
const withVars = (node: unknown, vars: Readonly<Record<string, unknown>>): unknown => {
  if (typeof node === 'string') {
    const whole = varValue(node, vars)
    return isRecord(whole) || Array.isArray(whole)
      ? whole
      : interpolateTemplateVariables(node, vars)
  }
  if (Array.isArray(node)) return node.map((entry) => withVars(entry, vars))
  if (!isRecord(node)) return node
  return Object.fromEntries(
    Object.entries(node).map(([key, child]) => [key, withVars(child, vars)])
  )
}

/** The values a placement passes its template, under `variables` or `vars`, as the renderer reads them. */
const placementVars = (
  node: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const passed = node['variables'] ?? node['vars']
  return isRecord(passed) ? passed : {}
}

/**
 * The node a placement draws of `template`: a template that declares inputs is
 * expanded by the renderer's own pass ({@link expandTemplateInputs}), its text
 * between the declared names filled with the placement's other values; any
 * other template takes {@link withVars}.
 */
const placedNode = (template: unknown, vars: Readonly<Record<string, unknown>>): unknown => {
  const inputs = isRecord(template) ? substitutableInputsOf(template) : undefined
  if (!isRecord(template) || inputs === undefined) return withVars(template, vars)
  const undeclared = Object.fromEntries(Object.entries(vars).filter(([name]) => !inputs.has(name)))
  return expandTemplateInputs(template, inputs, vars, (text) =>
    interpolateTemplateVariables(text, undeclared)
  ).node
}

/** The template a node places (`component:` or `$ref`), when it names one not already expanding. */
const placedTemplate = (
  node: Readonly<Record<string, unknown>>,
  templates: Templates
): string | undefined => {
  const named = node['$ref'] ?? (typeof node['type'] === 'string' ? undefined : node['component'])
  return typeof named === 'string' &&
    templates.byName.has(named) &&
    !templates.expanding.includes(named)
    ? named
    : undefined
}

/** Where the walk stands on `node`: its own component (a typed node) and the tables it reads. */
const walkInto = (node: Readonly<Record<string, unknown>>, walk: Walk): Walk => {
  // A typed entry of a field-naming list (a chart's series) stays part of its component.
  const isComponent =
    typeof node['type'] === 'string' &&
    (walk.parentKey === undefined || !FIELD_NAMING_PARENTS.has(walk.parentKey))
  const tables = ownTables(node) ?? walk.tables
  return isComponent
    ? { ...walk, component: String(node['id'] ?? node['name'] ?? node['type']), tables, path: '' }
    : { ...walk, tables }
}

/** The uses of `template` as `node` places it: its body, with the placement's `vars` filled in. */
const usesOfPlacement = (
  node: Readonly<Record<string, unknown>>,
  template: string,
  walk: Walk,
  templates: Templates
): readonly KeyUse[] =>
  usesUnder(
    placedNode(templates.byName.get(template), placementVars(node)),
    { ...walk, template, parentKey: undefined },
    { ...templates, expanding: [...templates.expanding, template] }
  )

/** Every field-naming use under `node`, each node visited once. */
const usesUnder = (node: unknown, walk: Walk, templates: Templates): readonly KeyUse[] => {
  if (Array.isArray(node)) return node.flatMap((entry) => usesUnder(entry, walk, templates))
  if (!isRecord(node)) return []
  const template = placedTemplate(node, templates)
  const placed = template === undefined ? [] : usesOfPlacement(node, template, walk, templates)
  const here = walkInto(node, walk)
  return [
    ...placed,
    ...usesOn(node, here),
    ...Object.entries(node)
      .filter(([key]) => template === undefined || (key !== 'vars' && key !== 'variables'))
      .flatMap(([key, child]) =>
        usesUnder(
          child,
          { ...here, parentKey: key, path: here.path === '' ? key : `${here.path}.${key}` },
          templates
        )
      ),
  ]
}

/** The templates `components` declares, by name, none expanding yet. */
const templatesOf = (components: ReadonlyArray<unknown> | undefined): Templates => ({
  byName: new Map(
    (components ?? []).flatMap((template) =>
      isRecord(template) && typeof template['name'] === 'string'
        ? [[template['name'], template] as const]
        : []
    )
  ),
  expanding: [],
})

/**
 * Every template body `node` places (`component:` or `$ref`), as each
 * placement draws it with its `vars` filled in, nested placements included:
 * what a page check judges a template by where it is used. A template placed
 * nowhere under `node` is not among them, and none is expanded twice on one way down.
 */
export const placedTemplateBodies = (
  node: unknown,
  components: ReadonlyArray<unknown> | undefined
): readonly unknown[] => {
  const bodiesUnder = (current: unknown, templates: Templates): readonly unknown[] => {
    if (Array.isArray(current)) return current.flatMap((entry) => bodiesUnder(entry, templates))
    if (!isRecord(current)) return []
    const template = placedTemplate(current, templates)
    const body =
      template === undefined
        ? undefined
        : placedNode(templates.byName.get(template), placementVars(current))
    const placed =
      template === undefined
        ? []
        : [
            body,
            ...bodiesUnder(body, { ...templates, expanding: [...templates.expanding, template] }),
          ]
    const children = Object.entries(current)
      .filter(([key]) => template === undefined || (key !== 'vars' && key !== 'variables'))
      .flatMap(([, child]) => bodiesUnder(child, templates))
    return [...placed, ...children]
  }
  return bodiesUnder(node, templatesOf(components))
}

/**
 * The first page component keyed by a masked field to group, sort, label,
 * colour, position, aggregate or search by, as a refusal naming the page, the
 * component, the key, the field and the mask rule; `undefined` when none is.
 */
export const maskedComponentKeyRefusal = (app: {
  readonly tables?: ReadonlyArray<MaskedTable> | undefined
  readonly pages?: ReadonlyArray<unknown> | undefined
  readonly components?: ReadonlyArray<unknown> | undefined
}): string | undefined => {
  const masked = maskRulesByTable(app.tables ?? [])
  if (masked.size === 0) return undefined
  const templates = templatesOf(app.components)
  return (app.pages ?? [])
    .flatMap((page) => {
      if (!isRecord(page)) return []
      const name = String(page['name'] ?? page['path'])
      return usesUnder(
        page,
        { page: name, component: name, tables: [], path: '', parentKey: undefined },
        templates
      )
    })
    .flatMap((use) =>
      use.tables.flatMap((table) => {
        const detector = masked.get(table)?.get(use.field)
        return detector === undefined
          ? []
          : [
              `Page "${use.page}": component "${use.component}"${use.template === undefined ? '' : ` of template "${use.template}"`} ${use.key} names "${use.field}" of table "${table}", which the ${detector} mask rule covers — grouping, sorting, labelling or searching by it would be computed from the stored text the mask hides. Key it by another field, or draw this one as a column or a field, where the mask applies per reader.`,
            ]
      })
    )
    .at(0)
}
