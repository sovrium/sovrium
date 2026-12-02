/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only field
   parts, never part of client-side HMR; same rationale as the sibling
   `form-field-elements.tsx`. */

/**
 * Answer recall drawn on the server: each `{{field_name}}` of a label, a help
 * text, or a step's title or description becomes a `<span class="form-recall">`
 * holding the answer the page is served with (a `$query` prefill, a step's
 * draft), which the inline runtime refills as the respondent types
 * (`form-runtime-recall.ts`).
 *
 * The answer is TEXT, always. In a label or a title React escapes it; in a help
 * text or a description, rendered from markdown, each token is held out of the
 * markdown as a noncharacter pair while it renders, then put back as a span
 * holding the escaped answer, and the whole passes the sanitizer, so nothing a
 * respondent types is ever read as markup or markdown.
 */

import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import {
  recallAnswerText,
  recalledNames,
  recallPrinted,
  recallSegments,
  recallsAnswers,
} from '@/domain/models/app/forms/form-answer-recall-service'
import { renderInlineMarkdown } from '@/presentation/render/markdown/inline-markdown'
import type { RecallAnswer, RecallContext, ResolvedFormField } from './form-resolved-field'

/**
 * Each field's answer as served, as the text a recall prints: a choice by its
 * label. A field its `enabledWhen` turns off is no part of the answer, so its
 * recall reads as an empty answer does (its fallback, else nothing), though its
 * box still shows the value.
 */
export const recallContextOf = (
  formName: string,
  fields: ReadonlyArray<ResolvedFormField>,
  values: Readonly<Record<string, unknown>>
): RecallContext => ({
  form: formName,
  answers: Object.fromEntries(
    fields
      .filter((field) => field.inputElement !== 'section')
      .map((field) => {
        const options =
          field.options === undefined
            ? undefined
            : Object.fromEntries(field.options.map((option) => [option.value, option.label]))
        // A password is no part of the answers a recall reads, whatever the page is served with.
        const unread = field.conditionDisabled === true || field.htmlInputType === 'password'
        const value = unread ? undefined : values[field.name]
        const answer: RecallAnswer = { text: recallAnswerText(value, options) }
        return [field.name, answer] as const
      })
  ),
})

/**
 * The class a recall's span carries: `form-recall`, and the field it prints as
 * `form-recall--<name>`. A class, not a data attribute, because it is the one
 * attribute the sanitizer keeps on a help text's or a description's span; the
 * runtime looks for them inside the form only.
 */
const recallClassOf = (name: string, fallback: string | undefined): string =>
  fallback === undefined
    ? `form-recall form-recall--${name}`
    : `form-recall form-recall--${name} form-recall-or-${hexOf(fallback)}`

/**
 * A fallback as lowercase hex of its UTF-8 bytes: the runtime prints it again
 * when the answer is emptied, and a class is the one attribute the sanitizer
 * keeps on a help text's span. Hex holds no character markdown or HTML reads.
 */
const hexOf = (text: string): string =>
  Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, '0')).join('')

/** The text {@link hexOf} encoded. */
const unhex = (hex: string): string =>
  new TextDecoder().decode(
    Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))
  )

/**
 * The option labels of every choice field the form's labels, help texts and
 * steps recall, keyed by field then by value, for the runtime to print a choice
 * by its label as it changes.
 */
export const recallOptionsOf = (
  fields: ReadonlyArray<ResolvedFormField>,
  steps: ReadonlyArray<{ readonly title?: string; readonly description?: string }> = []
): Readonly<Record<string, Readonly<Record<string, string>>>> | undefined => {
  const texts = [
    ...fields.flatMap((field) => [field.label, field.helpText]),
    ...steps.flatMap((step) => [step.title, step.description]),
  ]
  const names = new Set(texts.flatMap((text) => recalledNames(text)))
  const entries = fields.flatMap((field) =>
    names.has(field.name) && field.options !== undefined
      ? [
          [
            field.name,
            Object.fromEntries(field.options.map((option) => [option.value, option.label])),
          ] as const,
        ]
      : []
  )
  return entries.length === 0 ? undefined : Object.fromEntries(entries)
}

/**
 * The text a recall prints for `name`, as served: an own key of the answers
 * only, so a name such as `constructor` (reachable through a `$t:` translation,
 * whose names are not checked) never prints a property of `Object.prototype`.
 */
const answerTextOf = (recall: RecallContext, name: string, fallback?: string): string =>
  recallPrinted(
    Object.hasOwn(recall.answers, name) ? recall.answers[name]?.text : undefined,
    fallback
  )

/** A label or a title, each recall a span the runtime refills. */
export function RecallText({
  text,
  recall,
}: {
  readonly text: string
  readonly recall: RecallContext | undefined
}) {
  if (recall === undefined || !recallsAnswers(text)) return text
  return (
    <>
      {recallSegments(text).map((segment, index) =>
        'name' in segment ? (
          <span
            key={index}
            className={recallClassOf(segment.name, segment.fallback)}
          >
            {answerTextOf(recall, segment.name, segment.fallback)}
          </span>
        ) : (
          segment.text
        )
      )}
    </>
  )
}

/** The pair a token is held out of the markdown by, while it renders. */
const OPEN = '\uFDD1'
const CLOSE = '\uFDD2'
const SEPARATOR = '\uFDD3'
const HELD = new RegExp(`${OPEN}([A-Za-z][A-Za-z0-9_-]*)(?:${SEPARATOR}([0-9a-f]*))?${CLOSE}`, 'g')

/** The span a recall draws, its text escaped; `fallback` is the hex the token was held with. */
const recallSpanHtml = (name: string, hex: string | undefined, recall: RecallContext): string => {
  const fallback = hex === undefined || hex === '' ? undefined : unhex(hex)
  return `<span class="${escapeHtmlAttribute(recallClassOf(name, fallback))}">${escapeHtmlAttribute(answerTextOf(recall, name, fallback))}</span>`
}

/**
 * A help text or a description as sanitized inline markdown, each recall held
 * out of the markdown as a noncharacter pair, for {@link releaseRecallsInHtml}.
 */
export const holdRecallsInMarkdown = (text: string): string =>
  renderInlineMarkdown(
    recallsAnswers(text)
      ? recallSegments(text)
          .map((segment) =>
            'name' in segment
              ? `${OPEN}${segment.name}${segment.fallback === undefined ? '' : `${SEPARATOR}${hexOf(segment.fallback)}`}${CLOSE}`
              : segment.text
          )
          .join('')
      : text
  )

/**
 * Markdown HTML from {@link holdRecallsInMarkdown} with each held recall a span
 * the runtime refills, holding the answer as served, escaped. A token the
 * markdown placed inside a tag (a link's address) prints the answer as an
 * escaped attribute value, never a span. The caller sanitizes the result.
 */
export const releaseRecallsInHtml = (html: string, recall: RecallContext | undefined): string => {
  if (!html.includes(OPEN)) return html
  const context: RecallContext = recall ?? { form: '', answers: {} }
  return html
    .split(/(<[^>]*>)/)
    .map((part) =>
      part.startsWith('<')
        ? part.replace(HELD, (_held, name: string, hex: string | undefined) =>
            escapeHtmlAttribute(
              answerTextOf(context, name, hex === undefined || hex === '' ? undefined : unhex(hex))
            )
          )
        : part.replace(HELD, (_held, name: string, hex: string | undefined) =>
            recallSpanHtml(name, hex, context)
          )
    )
    .join('')
}

/** A field's label, each recall a span the runtime refills. */
export function FieldLabelText({ field }: { readonly field: ResolvedFormField }) {
  const number = field.questionNumber
  return (
    <>
      {/* The number is part of the label, so a screen reader hears « 1. Your name »;
          a hidden question keeps an empty slot the runtime fills when it appears. */}
      {number !== undefined && (
        <span data-question-number="">{number > 0 ? `${String(number)}. ` : ''}</span>
      )}
      <RecallText
        text={field.label}
        recall={field.recall}
      />
    </>
  )
}
