/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A page drawn again for a form posted without JavaScript and refused: inside
 * the posted form only, each typed answer is written back into its text field,
 * and each refused field is marked `aria-invalid`, pointing (`aria-describedby`)
 * at its reason, drawn under it with the error recipe the browser runtime uses.
 * Each choice is checked and each ranking ordered as posted
 * (`form-refused-choices.ts`). A question drawn as a group of controls (a
 * matrix, whose controls post under `name[row]`, or a ranking, whose options
 * ride in hidden inputs) is marked on its group or list, its reason under its
 * label.
 *
 * The form then posts back with the address of the page it was drawn on
 * (`FORM_RETURN_PARAM`): the browser now stands on the submission address, so
 * its next post would otherwise be sent back there rather than to the page.
 */

import { decodeHtmlEntities } from '@/domain/kernel/sanitize/html-entity-decoding'
import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { FORM_RETURN_PARAM } from '@/domain/models/app/forms/submission-ledger-service'
import { computeFormFieldErrorClasses } from '@/presentation/design/form-layout-classes'
import { choicesAsPosted } from './form-refused-choices'

/** One refused field and its reason, as the JSON answer lists it. */
export interface RefusedField {
  readonly name: string
  readonly message: string
}

/** What a refusal hands back to its page: the refused fields and the answers typed. */
export interface NativeRefusal {
  readonly errors: readonly RefusedField[]
  readonly answers: Readonly<Record<string, unknown>>
  /** The page the form was posted from, which its next post goes back to. */
  readonly page?: string
}

/** The opening tag of the control posting `name`, and where it sits, if the form draws one. */
const controlTagOf = (
  html: string,
  name: string
): { readonly start: number; readonly end: number; readonly tag: string } | undefined => {
  const at = html.indexOf(` name="${escapeHtmlAttribute(name)}"`)
  if (at < 0) return undefined
  const start = html.lastIndexOf('<', at)
  const end = html.indexOf('>', at) + 1
  if (start < 0 || end <= 0) return undefined
  const tag = html.slice(start, end)
  return /^<(input|textarea|select)\b/.test(tag) ? { start, end, tag } : undefined
}

/** A text-like input, whose typed answer is written back into its `value`. */
const isTextLikeInput = (tag: string): boolean =>
  tag.startsWith('<input') &&
  !/\stype="(hidden|file|checkbox|radio|password|submit|button|image|reset)"/.test(tag)

/** `tag` with `attributes` added before its end. */
const withAttributes = (tag: string, attributes: string): string => {
  const close = tag.endsWith('/>') ? tag.length - 2 : tag.length - 1
  return `${tag.slice(0, close)}${attributes}${tag.slice(close)}`
}

/** `tag` with its `value` set to `answer`. */
const withValue = (tag: string, answer: string): string =>
  withAttributes(tag.replace(/\svalue="[^"]*"/, ''), ` value="${escapeHtmlAttribute(answer)}"`)

/** `tag` marked invalid and described by `errorId` too, beside what already described it. */
const markedInvalid = (tag: string, errorId: string): string => {
  const described = /\saria-describedby="([^"]*)"/.exec(tag)?.[1] ?? ''
  const ids = [...described.split(' ').filter((id) => id !== ''), errorId].join(' ')
  const bare = tag.replace(/\saria-describedby="[^"]*"/, '').replace(/\saria-invalid="[^"]*"/, '')
  return withAttributes(bare, ` aria-invalid="true" aria-describedby="${escapeHtmlAttribute(ids)}"`)
}

/** Where a control ends: after its tag, or after its closing tag for one that holds content. */
const controlEndOf = (html: string, control: { readonly end: number; readonly tag: string }) => {
  const element = /^<(textarea|select)\b/.exec(control.tag)?.[1]
  if (element === undefined) return control.end
  const closing = html.indexOf(`</${element}>`, control.end)
  return closing < 0 ? control.end : closing + element.length + 3
}

/** Where a question of several controls is marked: its group's tag, and its label's end. */
interface GroupMark {
  readonly start: number
  readonly end: number
  readonly tag: string
  readonly after: number
}

/** The group a question of several controls is named by (a matrix's, a ranking's list). */
const groupTagOf = (html: string, name: string): GroupMark | undefined => {
  const legendId = `field-${escapeHtmlAttribute(name)}-legend`
  const legend = html.indexOf(` id="${legendId}"`)
  const at = html.indexOf(` aria-labelledby="${legendId}"`)
  if (legend < 0 || at < 0) return undefined
  const start = html.lastIndexOf('<', at)
  const end = html.indexOf('>', at) + 1
  const after = html.indexOf('</div>', legend)
  const tag = html.slice(start, end)
  if (after < 0 || !/^<(div|ol)\b/.test(tag)) return undefined
  return { start, end, tag, after: after + '</div>'.length }
}

/** The reason drawn under a refused field, under the id its control points at. */
const reasonMarkup = (errorId: string, error: RefusedField): string =>
  `<div id="${escapeHtmlAttribute(errorId)}" data-field-error="${escapeHtmlAttribute(error.name)}" ` +
  `class="field-error ${computeFormFieldErrorClasses()}">${escapeHtmlAttribute(error.message)}</div>`

/**
 * A question of several controls marked on its group, its reason under its
 * label; the markup as it was when it draws no such group.
 */
const markGroup = (html: string, error: RefusedField, errorId: string): string => {
  const group = groupTagOf(html, error.name)
  if (group === undefined) return html
  const marked = markedInvalid(group.tag, errorId)
  const reason = reasonMarkup(errorId, error)
  // The matrix's group opens before its label; a ranking's list after it.
  return group.start < group.after
    ? `${html.slice(0, group.start)}${marked}${html.slice(group.end, group.after)}${reason}${html.slice(group.after)}`
    : `${html.slice(0, group.after)}${reason}${html.slice(group.after, group.start)}${marked}${html.slice(group.end)}`
}

/** The form's markup posting back with the page it was drawn on, when it is known. */
const postingBackTo = (formHtml: string, page: string | undefined): string =>
  page === undefined
    ? formHtml
    : formHtml.replace(
        /^(<form\b[^>]*?\saction=")([^"]*)"/,
        (_tag, head: string, action: string) => {
          const url = new URL(decodeHtmlEntities(action), 'http://page.invalid')
          url.searchParams.set(FORM_RETURN_PARAM, page)
          return `${head}${escapeHtmlAttribute(`${url.pathname}${url.search}`)}"`
        }
      )

/** A text area's markup holding `answer`, escaped, in place of what it held. */
const withTextAreaAnswer = (
  html: string,
  control: { readonly start: number; readonly end: number; readonly tag: string },
  answer: string
): string => {
  const closing = html.indexOf('</textarea>', control.end)
  if (closing < 0) return html
  return `${html.slice(0, control.end)}${escapeHtmlAttribute(answer)}${html.slice(closing)}`
}

/** The form's markup with each answer written back and each refused field marked. */
const markForm = (formHtml: string, formName: string, refusal: NativeRefusal): string => {
  const typed = Object.entries(refusal.answers).reduce((html, [name, answer]) => {
    const control = typeof answer === 'string' ? controlTagOf(html, name) : undefined
    if (control === undefined) return html
    if (control.tag.startsWith('<textarea'))
      return withTextAreaAnswer(html, control, String(answer))
    if (!isTextLikeInput(control.tag)) return html
    const filled = withValue(control.tag, String(answer))
    return `${html.slice(0, control.start)}${filled}${html.slice(control.end)}`
  }, formHtml)
  const answered = postingBackTo(choicesAsPosted(typed, refusal.answers), refusal.page)
  return refusal.errors.reduce((html, error) => {
    const errorId = `field-error-${formName}-${error.name}`
    const control = controlTagOf(html, error.name)
    if (control === undefined || /\stype="hidden"/.test(control.tag)) {
      return markGroup(html, error, errorId)
    }
    const after = controlEndOf(html, control)
    const marked = markedInvalid(control.tag, errorId)
    const between = html.slice(control.end, after)
    return `${html.slice(0, control.start)}${marked}${between}${reasonMarkup(errorId, error)}${html.slice(after)}`
  }, answered)
}

/**
 * Where the opening tag of the posted `<form>` starts, or -1. The form's own
 * tag, not the first element naming the form: a form's page names it on its
 * `<main>` too.
 */
const formTagStartOf = (pageHtml: string, formName: string): number => {
  const name = `data-form-name="${escapeHtmlAttribute(formName)}"`
  const tags = pageHtml.matchAll(/<form\b[^>]*>/g)
  return Array.from(tags).find((tag) => tag[0].includes(name))?.index ?? -1
}

/** `pageHtml` with the posted form's refused fields marked, or `undefined` when it draws no such form. */
export const markRefusedFields = (
  pageHtml: string,
  formName: string,
  refusal: NativeRefusal
): string | undefined => {
  const start = formTagStartOf(pageHtml, formName)
  const end = start < 0 ? -1 : pageHtml.indexOf('</form>', start)
  if (start < 0 || end < 0) return undefined
  const marked = markForm(pageHtml.slice(start, end), formName, refusal)
  return `${pageHtml.slice(0, start)}${marked}${pageHtml.slice(end)}`
}

/**
 * `pageHtml` with a notice about the posted form as a whole (a refusal no field
 * explains, such as too many submissions) drawn above it, as the browser
 * runtime draws its error banner; `undefined` when the page draws no such form.
 */
export const withFormNotice = (
  pageHtml: string,
  formName: string,
  message: string
): string | undefined => {
  const name = escapeHtmlAttribute(formName)
  const start = formTagStartOf(pageHtml, formName)
  if (start < 0) return undefined
  const notice =
    `<div data-form-error-message="${name}" role="alert" class="form-error-banner">` +
    `${escapeHtmlAttribute(message)}</div>`
  return `${pageHtml.slice(0, start)}${notice}${pageHtml.slice(start)}`
}

/**
 * `pageHtml` with the success message of the form named `formName` replaced by
 * `message`, escaped (a quiz's grade, printed by the server); `undefined` when
 * the page draws no such message.
 */
export const withPrintedSuccessMessage = (
  pageHtml: string,
  formName: string,
  message: string
): string | undefined => {
  const open = `<p data-form-success-text="${escapeHtmlAttribute(formName)}">`
  const start = pageHtml.indexOf(open)
  const end = start < 0 ? -1 : pageHtml.indexOf('</p>', start)
  if (end < 0) return undefined
  const text = escapeHtmlAttribute(message)
  return `${pageHtml.slice(0, start + open.length)}${text}${pageHtml.slice(end)}`
}

/** `pageHtml` with `markup` drawn just above the form named `formName`; as it was without such a form. */
export const withMarkupBeforeForm = (
  pageHtml: string,
  formName: string,
  markup: string
): string => {
  const start = formTagStartOf(pageHtml, formName)
  return start < 0 ? pageHtml : `${pageHtml.slice(0, start)}${markup}${pageHtml.slice(start)}`
}
