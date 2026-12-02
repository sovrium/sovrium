/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Refuse a question `width` where the form cannot place questions side by
 * side, naming the form and the question by its column or its name:
 *
 *  - on a one-question form, which shows one question per screen;
 *  - beside `labelPlacement: side`, whose labels leave room for one question a row;
 *  - on a question of a repeating group, whose questions take a row each.
 *
 * `full` is the default and refused nowhere.
 */

interface WidthFieldShape {
  readonly kind: string
  readonly column?: string
  readonly name?: string
  readonly width?: string
  readonly fields?: ReadonlyArray<WidthFieldShape>
}

interface WidthFormShape {
  readonly name: string
  readonly layout?: string
  readonly labelPlacement?: string
  readonly fields?: ReadonlyArray<WidthFieldShape>
}

/** The name a question goes by: its column, or its own name. */
const questionNameOf = (field: WidthFieldShape): string =>
  (field.kind === 'table-field' ? field.column : field.name) ?? ''

/** Whether a question asks for less than the whole row. */
const setsWidth = (field: WidthFieldShape): boolean =>
  field.width !== undefined && field.width !== 'full'

/** The first question of a repeating group (at any depth) that sets a width, with its group. */
const widthInRepeat = (
  fields: ReadonlyArray<WidthFieldShape>
): { readonly group: string; readonly question: string } | undefined =>
  fields.reduce<{ readonly group: string; readonly question: string } | undefined>(
    (found, field) => {
      if (found !== undefined || field.kind !== 'repeat') return found
      const rows = field.fields ?? []
      const question = rows.find(setsWidth)
      if (question !== undefined)
        return { group: field.name ?? '', question: questionNameOf(question) }
      return widthInRepeat(rows)
    },
    undefined
  )

const refuseForm = (form: WidthFormShape): string | undefined => {
  const fields = form.fields ?? []
  const first = fields.find(setsWidth)
  if (first !== undefined && form.layout === 'one-question')
    return `Form '${form.name}': question '${questionNameOf(first)}' sets width, but a one-question form shows one question per screen; remove width`
  if (first !== undefined && form.labelPlacement === 'side')
    return `Form '${form.name}': question '${questionNameOf(first)}' sets width, but labels beside their fields (labelPlacement: side) leave room for one question per row; remove width or set labelPlacement: top`
  const nested = widthInRepeat(fields)
  return nested === undefined
    ? undefined
    : `Form '${form.name}': question '${nested.question}' of the repeating group '${nested.group}' sets width; the questions of a repeating group take a row each`
}

/** The first form refusing its questions' widths, worded; `undefined` when every width fits. */
export const validateFormQuestionWidths = (
  forms: ReadonlyArray<WidthFormShape>
): string | undefined =>
  forms.reduce<string | undefined>((found, form) => found ?? refuseForm(form), undefined)
