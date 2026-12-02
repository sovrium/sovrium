/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Answer recall: `{{field_name}}` in a field's label or help text, or in a
 * step's title or description, prints the answer given to that field. The
 * answer is always TEXT: whatever a respondent typed is shown as the
 * characters typed, never read as markup or markdown. A choice prints its
 * option's label, several choices their labels joined by ", ", and an
 * unanswered field prints nothing, or the fallback the author wrote after a
 * bar: `{{first_name|there}}` prints "there" until the name is given. The
 * fallback is the author's plain text, printed as typed, never markup.
 */

/**
 * A `{{name}}` or `{{name|fallback}}` token: a field name between double
 * braces, spaces allowed inside, and after a bar the words printed while the
 * answer is empty (no brace or bar in them).
 */
const RECALL_TOKEN = /\{\{\s*([A-Za-z][A-Za-z0-9_-]*)\s*(?:\|([^{}|]*))?\}\}/g

/** One run of a recalling text: words as written, or the answer to a field and its fallback. */
export type RecallSegment =
  { readonly text: string } | { readonly name: string; readonly fallback?: string }

/** The fallback a token carries, trimmed; none when it is empty. */
const fallbackOf = (written: string | undefined): { readonly fallback?: string } => {
  const fallback = written?.trim() ?? ''
  return fallback === '' ? {} : { fallback }
}

/** The field names a text recalls, in order, each once. */
export const recalledNames = (text: string | undefined): ReadonlyArray<string> =>
  text === undefined
    ? []
    : [...new Set(Array.from(text.matchAll(RECALL_TOKEN), (match) => match[1] ?? ''))]

/** True when a text recalls at least one answer. */
export const recallsAnswers = (text: string | undefined): boolean => recalledNames(text).length > 0

/** A text cut into its written runs and the answers it recalls. */
export const recallSegments = (text: string): ReadonlyArray<RecallSegment> => {
  const matches = Array.from(text.matchAll(RECALL_TOKEN))
  const ends = matches.reduce<{
    readonly segments: ReadonlyArray<RecallSegment>
    readonly from: number
  }>(
    (acc, match) => ({
      segments: [
        ...acc.segments,
        ...(match.index > acc.from ? [{ text: text.slice(acc.from, match.index) }] : []),
        { name: match[1] ?? '', ...fallbackOf(match[2]) },
      ],
      from: match.index + match[0].length,
    }),
    { segments: [], from: 0 }
  )
  return ends.from < text.length
    ? [...ends.segments, { text: text.slice(ends.from) }]
    : ends.segments
}

/**
 * An answer as the text a recall prints: a choice by its option's label, a list
 * of them joined by ", ", nothing for an unanswered field.
 */
export const recallAnswerText = (
  value: unknown,
  optionLabels: Readonly<Record<string, string>> = {}
): string => {
  const values = Array.isArray(value) ? value : [value]
  // Only what a respondent writes or picks prints: an object (a matrix's
  // answer, a file) has no text, and would print as `[object Object]`.
  return values
    .filter(
      (entry): entry is string | number | boolean =>
        (typeof entry === 'string' && entry !== '') ||
        typeof entry === 'number' ||
        typeof entry === 'boolean'
    )
    .map((entry) => {
      const key = String(entry)
      return Object.hasOwn(optionLabels, key) ? (optionLabels[key] ?? key) : key
    })
    .join(', ')
}

/** What a recall prints: the answer, else its fallback, else nothing. */
export const recallPrinted = (answer: string | undefined, fallback: string | undefined): string =>
  answer !== undefined && answer !== '' ? answer : (fallback ?? '')

/** A text with every recalled answer printed in place, for a reader that takes plain text. */
export const recallPlainText = (text: string, answers: Readonly<Record<string, string>>): string =>
  recallSegments(text)
    .map((segment) =>
      'name' in segment
        ? recallPrinted(
            Object.hasOwn(answers, segment.name) ? answers[segment.name] : undefined,
            segment.fallback
          )
        : segment.text
    )
    .join('')
