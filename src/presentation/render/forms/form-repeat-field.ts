/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A repeating group (`kind: repeat`) resolved for the page: one row's
 * questions, resolved over the child table's columns as any table field is,
 * the rows the page is served with (a draft, a page drawn again), and the
 * words around them in the page language.
 */

import {
  drawnRowCountOf,
  foldRepeatRows,
  maxRowsOf,
  minRowsOf,
  rowsOf,
} from '@/domain/models/app/forms/form-repeat-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { resolveDocumentLang } from './form-document-lang'
import { resolveText } from './form-field-text'
import { resolveTableField } from './form-table-field'
import type { FieldResolutionContext } from './form-field-text'
import type { ResolvedFormField } from './form-resolved-field'
import type { App } from '@/domain/models/app'
import type { RepeatField } from '@/domain/models/app/forms'

/** The repeating group `field`, resolved for one render served with `values`. */
export function resolveRepeatField(
  field: Readonly<RepeatField>,
  app: Readonly<App>,
  context: FieldResolutionContext & { readonly values: Readonly<Record<string, unknown>> }
): ResolvedFormField {
  const { languages } = app
  const { activeLang } = context
  const lang = resolveDocumentLang(languages, activeLang)
  const word = (key: string): string => resolveInterpreterString(key, lang, languages)
  const child = app.tables?.find((table) => table.name === field.table)
  const fields = field.fields.map((question) =>
    resolveTableField(question, child, languages, context)
  )
  const served = rowsOf(foldRepeatRows({ fields: [field] }, context.values)[field.name])
  const count = drawnRowCountOf(field, served.length)
  const rows = Array.from({ length: count }, (_, index) => served[index] ?? {})
  const rowLabel = resolveText(field.rowLabel, languages, '', activeLang)
  return {
    name: field.name,
    inputElement: 'repeat',
    htmlInputType: 'repeat',
    label: resolveText(field.label, languages, field.name, activeLang),
    placeholder: '',
    helpText: resolveText(field.helpText, languages, '', activeLang),
    required: minRowsOf(field) > 0,
    hidden: false,
    repeat: {
      rowName: rowLabel === '' ? word('form.repeatRowName') : `${rowLabel} {row}`,
      addLabel: resolveText(field.addLabel, languages, word('form.repeatAdd'), activeLang),
      removeName: word('form.repeatRemove'),
      addedSaid: word('form.repeatRowAdded'),
      removedSaid: word('form.repeatRowRemoved'),
      rowRefusal: word('form.repeatRowNamed'),
      minRows: minRowsOf(field),
      maxRows: maxRowsOf(field),
      fields,
      rows,
    },
  }
}
