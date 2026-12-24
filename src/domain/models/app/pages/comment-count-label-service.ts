/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** An author's count wording per plural form of the page language; `other` covers the rest. */
export interface CountFormatForms {
  readonly zero?: string | undefined
  readonly one?: string | undefined
  readonly two?: string | undefined
  readonly few?: string | undefined
  readonly many?: string | undefined
  readonly other: string
}

/** What a comment count's label is made of: the author's words, else the page language's. */
export interface CommentCountLabelParts {
  /**
   * The author's own `format`: one string applied as written for every number,
   * or one wording per plural form.
   */
  readonly format?: string | CountFormatForms | undefined
  /** The author's own `emptyText`, for zero. */
  readonly emptyText?: string | undefined
  /** The page language's words, one per plural category, and its BCP 47 locale. */
  readonly words: {
    readonly one: string
    readonly other: string
    readonly locale?: string | undefined
  }
}

/** The wording a forms map gives `count`: its plural form's, else `other`. */
const formWording = (forms: CountFormatForms, count: number, locale: string): string => {
  const wording = forms[new Intl.PluralRules(locale).select(count) as keyof CountFormatForms]
  return typeof wording === 'string' ? wording : forms.other
}

/**
 * The count's label: the author's `emptyText` for zero when set, else the
 * author's `format` (a string as written, or a forms map's wording for the
 * number's plural form, `other` when the form is left out), else the page
 * language's words for that number (its plural rule choosing "1 comment" or
 * "2 comments"), `{count}` filled in. One rule for the server's first paint and
 * the island's live number.
 */
export function commentCountLabel(count: number, parts: CommentCountLabelParts): string {
  if (count === 0 && parts.emptyText !== undefined) return parts.emptyText
  const { one, other } = parts.words
  const locale = parts.words.locale ?? 'en'
  const { format } = parts
  const wording =
    format === undefined
      ? formWording({ one, other }, count, locale)
      : typeof format === 'string'
        ? format
        : formWording(format, count, locale)
  return wording.replace('{count}', String(count))
}
