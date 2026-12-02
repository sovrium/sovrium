/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { holdsListLine } from '@/domain/kernel/markdown/text-blocks'
import {
  isRanking,
  matrixOf,
  scaleOf,
} from '@/domain/models/app/forms/form-question-answers-service'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/**
 * The PARTS of the hosted form whose styles ride a group of their own
 * ([internal ref] Amendment 3): a question kind, a layout or a screen that a form
 * draws only when its config asks for it. Each part's renderer carries an
 * `@cssPart <type>` tag under `src/presentation/render/forms/`; the stylesheet
 * generator fails when the tags and `FEATURE_CSS_TYPES` disagree, and the unit
 * test fails when `FEATURE_CSS_TYPES` names a part this table has no trigger
 * for, so a tagged part is never one nobody declares.
 *
 * Read from the config alone, and generous: a key that MAY draw a part declares
 * it, and a table field whose column is not in the config declares every part.
 * Over-declaring only adds classes.
 */

type FormField = Form['fields'][number]
type Column = NonNullable<App['tables']>[number]['fields'][number]

/** One field as a trigger reads it: the field and, for a table field, its column. */
export interface FormPartField {
  readonly field: FormField
  readonly column: Column | undefined
}

/** What decides one part: the form's own settings, or any of its fields. */
export interface FormPartTrigger {
  readonly form?: (form: Readonly<Form>) => boolean
  readonly field?: (entry: FormPartField) => boolean
}

const shaped = (
  field: FormField
): field is Extract<FormField, { kind: 'table-field' | 'standalone' }> =>
  field.kind === 'table-field' || field.kind === 'standalone'

/** Whether a field carries media: a question or a section, of any kind. */
const carriesMedia = (field: FormField): boolean => 'media' in field && field.media !== undefined

/**
 * Whether a field's options carry a picture: a radio or multi-select question,
 * or a table field over a select column, drawn as picture cards. Generous: one
 * option with an image declares it, whatever the field's other options say.
 */
const optionsCarryPictures = (field: FormField): boolean => {
  const { options } = field as { readonly options?: unknown }
  return (
    Array.isArray(options) &&
    options.some(
      (option) =>
        typeof option === 'object' &&
        option !== null &&
        (option as { readonly image?: unknown }).image !== undefined
    )
  )
}

/**
 * A markdown link (`[text](url)`), an autolink (`<https://…>`) or an email
 * autolink (`<help@example.org>`): the links an inline text draws.
 */
const LINK_SYNTAX = /\]\(|<[a-z][a-z\d+.-]*:|<[^\s<>@]+@[^\s<>@]+>/i

/**
 * Whether a form text may draw a list or a link: it holds a list line or a
 * link, or it is a `$t:` key, whose translations are not read here (generous:
 * it declares the part).
 */
const mayDrawList = (text: string | undefined): boolean =>
  text !== undefined && (text.startsWith('$t:') || holdsListLine(text) || LINK_SYNTAX.test(text))

const columnTypeIs =
  (...types: readonly string[]) =>
  ({ field, column }: FormPartField): boolean =>
    field.kind === 'table-field' && column !== undefined && types.includes(column.type)

/**
 * Every part, by its pseudo-type. A part's trigger mirrors the condition its
 * renderer is drawn on (the `inputElement` the field resolvers give it, or the
 * setting `FormBody` and the routes read).
 */
export const FORM_PART_TRIGGERS: Readonly<Record<string, FormPartTrigger>> = {
  // The closed, not-yet-open and already-answered notices all hang off `availability`.
  // An Other choice and its box, after a radio's or a multi-select's options.
  'form:choice': {
    field: ({ field }) => field.kind === 'standalone' && field.other !== undefined,
  },
  'form:closed': { form: (form) => form.availability !== undefined },
  'form:draft-preview': { form: (form) => form.availability?.draft === true },
  'form:file': {
    field: (entry) =>
      (entry.field.kind === 'standalone' && entry.field.inputType === 'attachment') ||
      columnTypeIs('single-attachment', 'multiple-attachments')(entry),
  },
  'form:matrix': { field: ({ field }) => shaped(field) && matrixOf(field) !== undefined },
  'form:media': { field: ({ field }) => carriesMedia(field) },
  'form:multi-step': { form: (form) => form.layout === 'multi-step' },
  'form:one-question': { form: (form) => form.layout === 'one-question' },
  'form:picture-choice': { field: ({ field }) => optionsCarryPictures(field) },
  'form:progress': { form: (form) => form.display?.progress !== undefined },
  // Questions side by side: a question asking for less than the whole row.
  'form:question-columns': {
    field: ({ field }) => 'width' in field && field.width !== undefined && field.width !== 'full',
  },
  'form:ranking': { field: ({ field }) => shaped(field) && isRanking(field) },
  'form:rating': {
    field: (entry) =>
      (entry.field.kind === 'standalone' && entry.field.inputType === 'rating') ||
      columnTypeIs('rating')(entry),
  },
  // A rich-text question: the text area and the editor that replaces it.
  'form:rich-text': {
    field: (entry) =>
      (entry.field.kind === 'standalone' && entry.field.inputType === 'rich-text') ||
      columnTypeIs('rich-text')(entry),
  },
  'form:quiz': { form: (form) => form.quiz !== undefined },
  'form:results': { form: (form) => form.results !== undefined },
  'form:review': { form: (form) => form.review?.enabled === true },
  'form:save-for-later': { form: (form) => form.saveAndResume !== undefined },
  'form:scale': { field: ({ field }) => shaped(field) && scaleOf(field) !== undefined },
  'form:signature': { field: ({ field }) => field.kind === 'signature' },
  'form:appointment': { field: ({ field }) => field.kind === 'appointment' },
  // A description, a step's, a section's or the welcome's description, or a help text, drawing a list or a link.
  'form:text-blocks': {
    form: (form) =>
      [
        form.description,
        form.display?.welcome?.description,
        ...(form.steps ?? []).map((step) => step.description),
      ].some(mayDrawList),
    field: ({ field }) => {
      const texts = field as {
        readonly helpText?: string | undefined
        readonly description?: string | undefined
      }
      return (
        mayDrawList(texts.helpText) || (field.kind === 'section' && mayDrawList(texts.description))
      )
    },
  },
  'form:time-limit': { form: (form) => form.availability?.timeLimit !== undefined },
  'form:welcome': { form: (form) => form.display?.welcome !== undefined },
}

/** Whether a form's fields can all be read: every table field names a column of its table. */
const fieldsOf = (app: App, form: Readonly<Form>): readonly FormPartField[] | 'unreadable' => {
  const table =
    form.submitTo.table === undefined
      ? undefined
      : app.tables?.find((candidate) => candidate.name === form.submitTo.table)
  const columns = new Map((table?.fields ?? []).map((column) => [column.name, column]))
  const entries = form.fields.map((field) => ({
    field,
    column: field.kind === 'table-field' ? columns.get(field.column) : undefined,
  }))
  const unreadable = entries.some(
    ({ field, column }) => field.kind === 'table-field' && column === undefined
  )
  return unreadable ? 'unreadable' : entries
}

/**
 * Every part the app's forms draw, out of `allParts` (the `form:*` entries of
 * the runtime's feature list), in that order. An app with no `forms` declares
 * none; a form whose fields cannot all be read, or a part with no trigger,
 * declares it (the safe direction).
 */
export const declaredFormCssParts = (app: App, allParts: readonly string[]): readonly string[] => {
  const forms = app.forms ?? []
  if (forms.length === 0) return []
  const readable = forms.map((form) => ({ form, fields: fieldsOf(app, form) }))
  if (readable.some(({ fields }) => fields === 'unreadable')) return allParts
  return allParts.filter((part) => {
    const trigger = FORM_PART_TRIGGERS[part]
    if (trigger === undefined) return true
    return readable.some(
      ({ form, fields }) =>
        trigger.form?.(form) === true ||
        (trigger.field !== undefined &&
          (fields as readonly FormPartField[]).some((entry) => trigger.field?.(entry) === true))
    )
  })
}
