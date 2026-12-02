/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SPECIAL_FIELDS } from '../table-formula-validation'
import {
  conditionFieldNames,
  isColorRule,
  isColorScale,
  ruleCellTarget,
  SCALE_FIELD_TYPES,
} from './view-colors-service'
import type { ViewColors } from './colors'

/** The parts of a view its colours are checked against. */
interface ColoredView {
  readonly id: string | number
  readonly name: string
  readonly query?: string | undefined
  readonly fields?: ReadonlyArray<string> | undefined
  readonly colors?: ViewColors | undefined
}

type Refusal = { readonly message: string; readonly path: ReadonlyArray<string> }

/** The refusal of a view's scales, or `undefined`: a number field each, from below to. */
const scaleRefusal = (
  named: string,
  colors: ViewColors,
  types: ReadonlyMap<string, string>
): string | undefined => {
  const scales = colors.filter(isColorScale)
  const notNumber = scales.find((scale) => !SCALE_FIELD_TYPES.has(types.get(scale.target) ?? ''))
  if (notNumber !== undefined) {
    return `${named}: a color scale reads "${notNumber.target}", which is not a number, an integer, a decimal, a currency, a percentage, a duration or a rating`
  }
  const reversed = scales.some(
    ({ scale }) => scale.from !== undefined && scale.to !== undefined && scale.from >= scale.to
  )
  return reversed ? `${named}: a color scale's from must be lower than its to` : undefined
}

/** The refusal of one view's colours, or `undefined`. */
const viewColorRefusal = (
  tableName: string,
  view: ColoredView,
  declared: ReadonlySet<string>,
  types: ReadonlyMap<string, string>
): string | undefined => {
  const colors = view.colors ?? []
  if (colors.length === 0) return undefined
  const named = `View "${String(view.id)}" of table "${tableName}"`
  if (view.query !== undefined) {
    return `${named}: colors apply to a view described by filters, sorts and fields, not to a view written as a query`
  }
  const rules = colors.filter(isColorRule)
  const undeclared = rules
    .flatMap((rule) => conditionFieldNames(rule.when))
    .find((field) => !declared.has(field))
  if (undeclared !== undefined) {
    return `${named}: a color rule reads "${undeclared}", which the table does not declare`
  }
  const shown = (field: string): boolean =>
    view.fields === undefined || view.fields.length === 0
      ? declared.has(field)
      : view.fields.includes(field)
  const hidden = rules.map(ruleCellTarget).find((target) => target !== undefined && !shown(target))
  return hidden === undefined
    ? scaleRefusal(named, colors, types)
    : `${named}: a color rule colours "${hidden}", which the view does not show`
}

/**
 * The refusals a view's `colors` meet when the config is read: a view written
 * as a query carries none, a rule reads only fields the table declares (or a
 * system column), a rule colours only a field the view shows, a scale reads a
 * number field, and a scale's `from` is lower than its `to`.
 */
export const validateViewColors = (
  tableName: string,
  views: ReadonlyArray<ColoredView>,
  fields: ReadonlyArray<{ readonly name: string; readonly type: string }>
): Refusal | undefined => {
  const declared = new Set([...fields.map((field) => field.name), ...SPECIAL_FIELDS])
  const types = new Map(fields.map((field) => [field.name, field.type]))
  const message = views
    .map((view) => viewColorRefusal(tableName, view, declared, types))
    .find((refusal) => refusal !== undefined)
  return message === undefined ? undefined : { message, path: ['views'] }
}
