/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A standalone form field (one bound to no table column) resolved to the field
 * a form draws, signature fields included.
 */

import { autofillHintOverlay } from '@/domain/models/app/forms/form-autofill-hint-service'
import { DEFAULT_OTHER_MAX_LENGTH } from '@/domain/models/app/forms/form-other-choice-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { colourOverlay } from './form-colour-field'
import { dateTimeOverlay } from './form-date-time-field'
import { resolveDocumentLang } from './form-document-lang'
import { resolveText } from './form-field-text'
import { placeOverlay } from './form-place-field'
import { questionShapeOverlay } from './form-question-shapes'
import { richTextOverlay } from './form-rich-text-field'
import { pickerOverlay, ratingMarkOf, recordAudioOverlay } from './form-table-field'
import type { ResolvedFormField } from './form-resolved-field'
import type { SignatureField } from '@/domain/models/app/forms'
import type { StandaloneField } from '@/domain/models/app/forms/fields/standalone'
import type { FormOptionSets } from '@/domain/models/app/forms/form-option-source-service'
import type { Languages } from '@/domain/models/app/languages'

/**
 * A standalone field's `inputType` → the HTML input element type it is drawn
 * with. A phone number, a date-time and an attachment take the control a
 * table-bound column of the same type takes: no browser knows `type="phone"`,
 * `"datetime"` or `"attachment"`, and each would draw a bare text box — an
 * attachment field without a file picker. Every other `inputType` is its own
 * element type.
 */
const STANDALONE_INPUT_ELEMENT: Readonly<Record<string, string>> = {
  'long-text': 'textarea',
  'short-text': 'text',
  select: 'select',
  'multi-select': 'select',
  rating: 'rating',
  checkbox: 'checkbox',
  radio: 'radio',
  phone: 'tel',
  datetime: 'datetime-local',
  attachment: 'file',
}

/** Map a standalone field's `inputType` onto an HTML input element type. */
const inputTypeForStandalone = (inputType: string): string =>
  STANDALONE_INPUT_ELEMENT[inputType] ?? inputType

/** The words the signature well draws, in the page language. */
const SIGNATURE_WORDS = ['well', 'fullName', 'clear', 'typeInstead', 'drawInstead'].map(
  (key) => `signaturePad.${key}`
)

export const resolveSignatureField = (
  field: Readonly<SignatureField>,
  languages: Languages | undefined,
  activeLang?: string
): ResolvedFormField => {
  const label = resolveText(field.label, languages, field.name, activeLang)
  return {
    name: field.name,
    inputElement: 'signature',
    htmlInputType: 'signature',
    label,
    placeholder: resolveText(field.placeholder, languages, '', activeLang),
    helpText: resolveText(field.helpText, languages, '', activeLang),
    required: field.required ?? false,
    hidden: field.hidden ?? false,
    // The statement the server stores with the signature: the field's, else its label.
    statement: resolveText(field.statement, languages, label, activeLang),
    signatureWords: Object.fromEntries(
      SIGNATURE_WORDS.map((key) => [key, resolveInterpreterString(key, activeLang, languages)])
    ),
  }
}

/**
 * A standalone field's choices: read from a table when it names an
 * `optionsSource` (row values are data, never `$t:` keys), else its authored
 * `options` with each label localized.
 */
function standaloneOptions(
  field: Readonly<StandaloneField>,
  optionSets: FormOptionSets,
  languages: Languages | undefined,
  activeLang: string | undefined
): ResolvedFormField['options'] {
  if (field.optionsSource !== undefined) return optionSets[field.name] ?? []
  // Resolve the option label's `$t:` token against the active locale
  // (a forms spec parity for standalone select fields); the stored `value` is
  // never localized.
  return field.options?.map((option) => ({
    value: option.value,
    label: resolveText(option.label ?? option.value, languages, option.value, activeLang),
  }))
}

/**
 * A radio or multi-select question's Other choice, in the page language; a
 * multi-select with one is drawn as a group of checkboxes.
 */
const otherOverlay = (
  field: Readonly<StandaloneField>,
  languages: Languages | undefined,
  activeLang: string | undefined
): Partial<Pick<ResolvedFormField, 'other' | 'inputElement' | 'htmlInputType'>> => {
  const { other } = field
  if (other === undefined || (field.inputType !== 'radio' && field.inputType !== 'multi-select')) {
    return {}
  }
  const lang = resolveDocumentLang(languages, activeLang)
  const label =
    other.label === undefined
      ? resolveInterpreterString('form.otherChoice', lang, languages)
      : resolveText(other.label, languages, other.label, activeLang)
  const boxName = resolveInterpreterString('form.otherBox', lang, languages)
  return {
    other: {
      label,
      boxName: boxName.split('{label}').join(label),
      maxLength: other.maxLength ?? DEFAULT_OTHER_MAX_LENGTH,
    },
    ...(field.inputType === 'multi-select'
      ? { inputElement: 'checkboxes', htmlInputType: 'checkboxes' }
      : {}),
  }
}

/** A rating question's marks: how many (5 unless set), their icon and each one's name. */
const ratingOverlay = (
  field: Readonly<StandaloneField>,
  languages: Languages | undefined,
  activeLang: string | undefined
): Partial<Pick<ResolvedFormField, 'ratingMarks'>> =>
  field.inputType === 'rating'
    ? {
        ratingMarks: {
          max: field.rating?.max ?? 5,
          style: field.rating?.style,
          markOf: ratingMarkOf(languages, activeLang),
        },
      }
    : {}

/** A rich-text column's bound, the only part of the column a standalone question takes. */
const boundOf = (
  column: { readonly type?: string; readonly maxLength?: number | undefined } | undefined
) =>
  column?.type === 'rich-text' && column.maxLength !== undefined
    ? { maxLength: column.maxLength }
    : undefined

export const resolveStandaloneField = (
  field: Readonly<StandaloneField>,
  languages: Languages | undefined,
  activeLang: string | undefined,
  {
    optionSets,
    column,
  }: {
    readonly optionSets: FormOptionSets
    /** The column of its name in the form's table, whose `maxLength` bounds a rich-text answer. */
    readonly column?: { readonly type?: string; readonly maxLength?: number | undefined }
  }
): ResolvedFormField => {
  const inputType = inputTypeForStandalone(field.inputType)
  const options = standaloneOptions(field, optionSets, languages, activeLang)
  const label = resolveText(field.label, languages, field.name, activeLang)
  return {
    name: field.name,
    inputElement: inputType,
    htmlInputType: inputType,
    label,
    placeholder: resolveText(field.placeholder, languages, '', activeLang),
    helpText: resolveText(field.helpText, languages, '', activeLang),
    required: field.required ?? false,
    hidden: field.hidden ?? false,
    ...(options !== undefined ? { options } : {}),
    ...(field.inputType === 'multi-select' ? { multiChoice: true } : {}),
    ...(field.accept !== undefined ? { accept: field.accept } : {}),
    ...(field.maxFileSize !== undefined ? { maxFileSize: field.maxFileSize } : {}),
    ...(field.maxFiles !== undefined ? { maxFiles: field.maxFiles } : {}),
    ...(field.dropZone !== undefined ? { dropZone: field.dropZone } : {}),
    ...pickerOverlay(field, languages, activeLang),
    ...recordAudioOverlay(field.recordAudio),
    ...autofillHintOverlay(field.inputType, field.autocomplete),
    // A password question asks a secret the respondent sets: the browser offers a new one.
    ...(field.inputType === 'password' ? { autocomplete: 'new-password' } : {}),
    ...questionShapeOverlay(field, languages, activeLang),
    ...otherOverlay(field, languages, activeLang),
    ...ratingOverlay(field, languages, activeLang),
    ...dateTimeOverlay(field, undefined, { languages, activeLang }),
    ...placeOverlay(field, undefined, { languages, activeLang }),
    // A colour is a box holding `#rrggbb` with a colour picker beside it.
    ...colourOverlay(field.inputType === 'color', label, { languages, activeLang }),
    // Rich text is a text area the editor replaces once the page's script runs.
    ...richTextOverlay(field.inputType === 'rich-text', boundOf(column), { languages, activeLang }),
  }
}
