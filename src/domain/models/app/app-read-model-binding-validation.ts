/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { queryOutputColumns } from './app-read-model-service'
import type { ReadModel } from './read-models'
import type { App } from '@/domain/models/app'

/**
 * What a component bound to a read model (`dataSource: { readModel, params }`)
 * may name, checked when the config is read: a read model the app declares,
 * only the params it takes and every one it requires, columns its answer has,
 * and nothing that writes, since a read model only reads. Each refusal names
 * the page, the read model and what is wrong.
 */

type Node = Readonly<Record<string, unknown>>

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Every object under `value`, itself included, depth first. */
const nodesUnder = (value: unknown): readonly Node[] => {
  if (Array.isArray(value)) return value.flatMap(nodesUnder)
  if (!isNode(value)) return []
  return [value, ...Object.values(value).flatMap(nodesUnder)]
}

/** The columns a read model answers; `undefined` when only a run can say (code). */
const answerColumns = (model: ReadModel): ReadonlySet<string> | undefined => {
  if (model.kind !== 'query') return undefined
  const grouped = model.groupBy !== undefined || model.metrics !== undefined
  return new Set([...queryOutputColumns(model), ...(grouped ? [] : ['id'])])
}

/** The fields a component names as its columns: its `columns`, and a KPI's `value`. */
const namedColumns = (component: Node, dataSource: Node): readonly string[] => [
  ...(Array.isArray(component['columns']) ? component['columns'] : [])
    .map((column) => (isNode(column) ? column['field'] : undefined))
    .filter((field): field is string => typeof field === 'string'),
  ...(typeof dataSource['value'] === 'string' ? [dataSource['value']] : []),
]

/** The refusals of the params a binding gives a read model. */
const paramRefusals = (model: ReadModel, given: Node): readonly string[] => {
  const declared = model.params ?? []
  const known = new Set(declared.map((param) => param.name))
  return [
    ...Object.keys(given)
      .filter((name) => !known.has(name))
      .map((name) => `gives param '${name}', which read model '${model.name}' does not take`),
    ...declared
      .filter((param) => param.required === true && given[param.name] === undefined)
      .map(
        (param) => `leaves out param '${param.name}', which read model '${model.name}' requires`
      ),
  ]
}

/** The refusals of one component bound to a read model. */
const bindingRefusals = (app: App, component: Node, dataSource: Node): readonly string[] => {
  const name = String(dataSource['readModel'])
  const model = app.readModels?.find((candidate) => candidate.name === name)
  if (model === undefined) return [`binds read model '${name}', which the app does not declare`]
  const writes = [
    ...(component['type'] === 'form'
      ? [`is a form bound to read model '${name}'; a read model only reads`]
      : []),
    ...(component['readOnly'] === false
      ? [`sets readOnly: false over read model '${name}'; a read model only reads`]
      : []),
  ]
  const columns = answerColumns(model)
  const missing =
    columns === undefined
      ? []
      : namedColumns(component, dataSource)
          .filter((field) => !columns.has(field))
          .map((field) => `shows column '${field}', which read model '${name}' does not answer`)
  const params = isNode(dataSource['params']) ? dataSource['params'] : {}
  return [...writes, ...paramRefusals(model, params), ...missing]
}

/** Every refusal of the app's read-model bindings, each naming its page. Pure. */
export const validateReadModelBindings = (app: App): readonly string[] =>
  (app.pages ?? []).flatMap((page) =>
    nodesUnder(page.components)
      .filter((node) => isNode(node['dataSource']) && 'readModel' in (node['dataSource'] as Node))
      .flatMap((component) =>
        bindingRefusals(app, component, component['dataSource'] as Node).map(
          (refusal) => `Page '${page.name}': a ${String(component['type'])} component ${refusal}`
        )
      )
  )

/** The value at a decode path (`pages[0].components[2]`) of the config as parsed. */
const valueAtPath = (document: unknown, path: string): unknown =>
  (path.match(/[^.[\]]+/g) ?? []).reduce<unknown>(
    (node, segment) =>
      isNode(node) || Array.isArray(node)
        ? (node as Readonly<Record<string, unknown>>)[segment]
        : undefined,
    document
  )

/**
 * The line the decode's unknown-key report adds when a component that cannot
 * read a read model (a form, above all) is given one, naming the read model.
 * Pure.
 */
export const readModelKeyHint = (
  path: string,
  discriminant: string | undefined,
  key: string,
  node?: { readonly document?: unknown }
): string | undefined => {
  if (key !== 'readModel') return undefined
  const holder = valueAtPath(node?.document, path)
  const name = isNode(holder) ? holder['readModel'] : undefined
  if (typeof name !== 'string') return undefined
  const component = discriminant === undefined ? 'this component' : `a ${discriminant}`
  return `${component} cannot show read model '${name}': a read model only reads, so a form never takes one; bind it from a table, list, gallery, kanban, event-calendar, timeline, chart, kpi or container`
}
