/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import { escapeHtmlAttribute, escapeHtmlText } from '@/domain/kernel/sanitize/html-escaping'
import { isDraftForm } from '@/domain/models/app/forms/form-availability-flow'
import {
  emailQuestionOf,
  type EmailQuestion,
  type EmailQuestionColumn,
} from '@/domain/models/app/forms/form-email-question-service'
import type { App } from '@/domain/models/app'

/**
 * A form's first question drawn inside an email (`{{{formQuestion "<form>"}}}`).
 *
 * The template helper printed a marker carrying the engine's random token and
 * the form's name; here each marker becomes the question's label and one link
 * per answer, as an email-safe table of buttons (inline styles only, each at
 * least 44 px tall, its answer's label as text, escaped), and in the plain-text
 * part the label and one `answer: address` line per answer. A link is the
 * form's address with `?first-answer=<value>` on the origin the unsubscribe
 * link uses, never the request's `Host`; opening it writes nothing.
 *
 * A marker naming a form that is not declared, has not opted in
 * (`emailQuestion.enabled`) or is a draft fails the step naming the form, and
 * nothing is sent; so does a call whose name came from the run's data.
 */

/** A message's two parts. */
export interface MessageParts {
  readonly html: string
  readonly text: string
}

const escapeForPattern = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Every marker of `token` in `text`, with the name it carries. */
const markerPattern = (token: string): Readonly<RegExp> =>
  new RegExp(`\\[\\[${escapeForPattern(token)}:([^\\]]*)\\]\\]`, 'g')

/** Why `name` names no form an email may draw, or `undefined` when it names one. */
const unservedForm = (app: Readonly<App>, name: string): string | undefined => {
  if (name === '!') {
    return 'formQuestion: the form must be named in the template as written text, never taken from the run data'
  }
  const form = app.forms?.find((candidate) => candidate.name === name)
  if (form === undefined) return `formQuestion "${name}": no form has this name`
  if (form.emailQuestion?.enabled !== true) {
    return `formQuestion "${name}": the form has not opted in with emailQuestion.enabled`
  }
  return isDraftForm(form) ? `formQuestion "${name}": the form is a draft` : undefined
}

/** The question `name` draws, or why the step fails. */
const questionFor = (
  app: Readonly<App>,
  name: string
): { readonly question: EmailQuestion } | { readonly refusal: string } => {
  const unserved = unservedForm(app, name)
  const form = app.forms?.find((candidate) => candidate.name === name)
  if (unserved !== undefined || form === undefined) {
    return { refusal: unserved ?? `formQuestion "${name}": no form has this name` }
  }
  const columns = (app.tables?.find((table) => table.name === form.submitTo.table)?.fields ??
    []) as ReadonlyArray<EmailQuestionColumn>
  const question = emailQuestionOf(form, columns)
  return 'refusal' in question
    ? { refusal: `formQuestion "${name}": ${question.refusal}` }
    : { question }
}

/** The address one answer's link opens. */
const answerUrl = (origin: string, form: string, value: string): string =>
  `${origin}/forms/${encodeURIComponent(form)}?first-answer=${encodeURIComponent(value)}`

const BUTTON_STYLE =
  'display:inline-block;min-width:44px;min-height:44px;line-height:44px;padding:0 14px;margin:0 6px 6px 0;border:1px solid #d4d4d8;border-radius:8px;background:#ffffff;color:#18181b;font-weight:600;text-align:center;text-decoration:none'

/** The question as an email-safe table of buttons. */
const questionHtml = (question: EmailQuestion, origin: string, form: string): string => {
  const buttons = question.choices
    .map(
      (choice) =>
        `<a href="${escapeHtmlAttribute(answerUrl(origin, form, choice.value))}" style="${BUTTON_STYLE}">${escapeHtmlText(choice.label)}</a>`
    )
    .join('')
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin:16px 0"><tr><td style="padding:0 0 10px 0;font-weight:600">${escapeHtmlText(question.label)}</td></tr><tr><td>${buttons}</td></tr></table>`
}

/** The question as plain-text lines: its label, then `answer: address` per answer. */
const questionText = (question: EmailQuestion, origin: string, form: string): string =>
  [
    question.label,
    ...question.choices.map(
      (choice) => `${choice.label}: ${answerUrl(origin, form, choice.value)}`
    ),
  ].join('\n')

/** The names every marker of `token` carries in the message. */
const markedNames = (parts: MessageParts, token: string): readonly string[] => [
  ...new Set(
    [...`${parts.html}\n${parts.text}`.matchAll(markerPattern(token))].map(
      (match) => match[1] ?? '!'
    )
  ),
]

/**
 * The message with each `formQuestion` marker drawn, or the reason the step
 * fails. A message with no marker comes back unchanged without reading anything.
 */
export const drawFormQuestions = (
  parts: MessageParts,
  scope: { readonly app: Readonly<App>; readonly token: string | undefined }
): Effect.Effect<MessageParts | { readonly refusal: string }, never, ServerOrigin> =>
  Effect.gen(function* () {
    const { token } = scope
    if (token === undefined) return parts
    const names = markedNames(parts, token)
    if (names.length === 0) return parts
    const found = names.map((name) => ({ name, verdict: questionFor(scope.app, name) }))
    const refused = found.find(({ verdict }) => 'refusal' in verdict)
    if (refused !== undefined && 'refusal' in refused.verdict) return refused.verdict
    const origin = yield* (yield* ServerOrigin).current
    const questions = new Map(
      found.flatMap(({ name, verdict }) =>
        'question' in verdict ? [[name, verdict.question]] : []
      )
    )
    const draw = (render: (question: EmailQuestion, form: string) => string) => (text: string) =>
      text.replace(markerPattern(token), (_whole, name: string) => {
        const question = questions.get(name)
        return question === undefined ? '' : render(question, name)
      })
    return {
      html: draw((question, form) => questionHtml(question, origin, form))(parts.html),
      text: draw((question, form) => questionText(question, origin, form))(parts.text),
    }
  }).pipe(Effect.withSpan('automations.email-draw-form-questions'))
