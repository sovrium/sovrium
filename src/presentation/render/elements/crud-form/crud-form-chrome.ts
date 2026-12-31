/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  resolveInterpreterString,
  resolveInterpreterStringOverrides,
  resolveTranslationPattern,
} from '@/domain/models/app/languages/translation-resolver'
import { fieldWidgetOf } from '../../../design/field-type-behavior'
import { computeFormLayoutClasses } from '../../../design/forms-default-classes'
import { resolveClasses } from '../../../design/resolve-classes'
import { emptyDateText } from '../../i18n/empty-date-text'
import { omitInternalMarkers } from '../../props/internal-marker-props'
import type { ElementProps } from '../html-element-renderer'
import type { CrudFieldOverride, CrudFormRenderContext, ResolvedFieldDef } from './crud-form-types'

/**
 * What every form the `crud-form` island draws shares on the server: its words
 * in the page language, the names its `<form>` carries, and the attributes
 * left to the island host around it.
 */

/**
 * Localize a label/placeholder string through the page language + app
 * translations. Resolves `$t:key` references server-side and passes plain
 * strings through unchanged. Mirrors the auth-form `localize` helper.
 */
export function localize(text: string, context: CrudFormRenderContext): string {
  const { lang, languages } = context
  return resolveTranslationPattern(text, lang ?? languages?.default ?? '', languages)
}

/**
 * The form's own interface strings in the page language: one default label
 * for the server-rendered button, and the `form.*` strings that differ from
 * English for the island (absent on an English page).
 */
export function formString(key: string, context: CrudFormRenderContext): string {
  return resolveInterpreterString(
    key,
    context.lang ?? context.languages?.default,
    context.languages
  )
}

/**
 * The island's own strings, where they differ from English: the form's words,
 * its actions', the rate-limited notice's, the rich-text field's and the
 * pickers', the name of an attached file's remove button, the shared coercion rule's refusal words (`datatable.takes*`) and
 * a select's empty row (`select.placeholder`).
 */
export function formUiStrings(
  context: CrudFormRenderContext
): Readonly<Record<string, string>> | undefined {
  const { lang, languages } = context
  return resolveInterpreterStringOverrides(
    [
      'form.',
      'action.',
      'rateLimit.',
      'richText.',
      'picker.',
      'datePicker.',
      'fileUpload.removeNamed',
      'datatable.takes',
      'select.placeholder',
    ],
    lang ?? languages?.default,
    languages
  )
}

/**
 * The author's `id`, `data-testid` and `className` belong to the `<form>` a
 * reader fills in, not the island host around it: the island draws them on its
 * own form, so a host carrying them too would give one page two elements per
 * name. The `className` is merged over the form's layout classes, or is
 * already inside the form's finished `body` part when the app declares one.
 */
export function formNames(
  props: ElementProps,
  body?: string
): {
  readonly id?: string
  readonly 'data-testid'?: string
  readonly className: string
} {
  const { id, 'data-testid': testId, className } = props
  return {
    className:
      body ?? resolveClasses(computeFormLayoutClasses(), undefined, authorClass(className)),
    ...(typeof id === 'string' && { id }),
    ...(typeof testId === 'string' && { 'data-testid': testId }),
  }
}

export const authorClass = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

/** The island host's attributes: the element props minus the names the form carries. */
export function hostProps(props: ElementProps): ElementProps {
  const {
    id: _id,
    'data-testid': _testId,
    className: _className,
    ...rest
  } = omitInternalMarkers(props)
  return rest
}

/**
 * Apply action-level `fields[]` label/placeholder overrides onto the resolved
 * field set, then localize every label + placeholder (and the override values,
 * which may themselves be `$t:key` references) through the page language.
 *
 * Overrides target a field by `name` (the table column name); fields not listed
 * keep their localized table-derived label, and a choice field's option labels
 * are localized too. Always runs so a built-in `$t:key` label is localized. A
 * date field with no placeholder of its own shows how to write a day on the page.
 */
export function applyCrudFieldOverrides(
  fields: readonly ResolvedFieldDef[],
  overrides: readonly CrudFieldOverride[] | undefined,
  context: CrudFormRenderContext
): readonly ResolvedFieldDef[] {
  const overrideByName = new Map((overrides ?? []).map((o) => [o.name, o] as const))
  return fields.map((field) => {
    const override = overrideByName.get(field.name)
    const displayLabel = localize(override?.label ?? field.displayLabel, context)
    const rawPlaceholder = override?.placeholder ?? field.placeholder
    const placeholder =
      rawPlaceholder !== undefined
        ? localize(rawPlaceholder, context)
        : fieldWidgetOf(field.type) === 'date'
          ? emptyDateText(context.lang, context.languages)
          : undefined
    const options = field.options?.map((o) => ({ ...o, label: localize(o.label, context) }))
    return { ...field, displayLabel, options, ...(placeholder !== undefined && { placeholder }) }
  })
}
