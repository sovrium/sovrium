/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  formRichTextToolbar,
  RICH_TEXT_ANSWER_CEILING,
} from '@/domain/models/app/forms/form-rich-text-answer-service'
import { resolveInterpreterStringOverrides } from '@/domain/models/app/languages/translation-resolver'
import { resolveDocumentLang } from './form-document-lang'
import type { ResolvedFormField } from './form-resolved-field'
import type { Languages } from '@/domain/models/app/languages'

/** A rich-text column as this overlay reads it. */
interface RichTextColumnConfig {
  readonly type?: string
  readonly toolbar?: readonly string[] | undefined
  readonly maxLength?: number | undefined
}

/**
 * A rich-text question (a table field bound to a `rich-text` column, or a
 * standalone `inputType: rich-text`) as a form draws it: a text area the
 * record form's editor replaces once the page's script runs, with the form's
 * toolbar (the column's own less `image` and `table`, else the five a
 * respondent needs), the bound the server counts (the column's `maxLength`,
 * else the form's ceiling) and the editor's words in the page language where
 * they differ from English.
 */
export const richTextOverlay = (
  isRichText: boolean,
  column: RichTextColumnConfig | undefined,
  page: { readonly languages: Languages | undefined; readonly activeLang: string | undefined }
): Partial<Pick<ResolvedFormField, 'inputElement' | 'htmlInputType' | 'richText'>> => {
  if (!isRichText) return {}
  const lang = resolveDocumentLang(page.languages, page.activeLang)
  const words = resolveInterpreterStringOverrides(['richText.'], lang, page.languages)
  return {
    inputElement: 'rich-text',
    htmlInputType: 'rich-text',
    richText: {
      toolbar: formRichTextToolbar(column?.toolbar),
      maxLength: column?.maxLength ?? RICH_TEXT_ANSWER_CEILING,
      ...(words === undefined ? {} : { words }),
    },
  }
}
