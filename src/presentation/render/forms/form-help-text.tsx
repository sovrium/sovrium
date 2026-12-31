/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The guidance line under a form field, and the description paragraphs above
 * a form and a step — the three places a hosted form shows author prose.
 *
 * Each takes HTML that `renderInlineMarkdown` produced and sanitizes it again at
 * the sink, so the element is safe whatever its caller passes; the canonical
 * sanitizer is idempotent, so already-sanitized input renders unchanged. Each
 * renders nothing for an empty string.
 * Inline HTML keeps its `<small>` or `<p>`; a text holding a list (a `<ul>` or
 * an `<ol>`, which neither may contain) is drawn in a `<div>` with the same id
 * and class, its paragraphs and lists styled by {@link TEXT_BLOCK_CLASSES}.
 */

import { sanitizeRichTextHTML } from '@/domain/kernel/sanitize/html-sanitization'
import { releaseRecallsInHtml } from './form-answer-recall'
import { HELP_TEXT_CLASS, helpTextIdOf, type HelpTextField } from './form-field-chrome'
import type { RecallContext } from './form-resolved-field'

/**
 * A text holding a list: its paragraphs read in the container's own type and
 * colour (not the bare `<p>` rung), its lists with their markers, the blocks a
 * line apart.
 *
 * @cssPart form:text-blocks
 */
const TEXT_BLOCK_CLASSES =
  '[&_p]:text-inherit [&_p]:[font:inherit] [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:ps-5 [&_ol]:ps-5 [&>*+*]:mt-1'

/**
 * A text holding a link: the link takes the typography link style, medium
 * weight in the primary colour, underlined 4 pixels below the text, so it is
 * told apart from an underlined phrase (`<u>`, the weight and the default
 * offset of the text around it) without reading its colour.
 *
 * @cssPart form:text-blocks
 */
const TEXT_LINK_CLASSES =
  '[&_a]:font-medium [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4'

/** `true` when the rendered text holds a list, so its container must be a block. */
const holdsList = (html: string): boolean => /<(?:ul|ol)[\s>]/.test(html)

/** `classes`, with the link style when the rendered text holds a link. */
const withLinkStyle = (classes: string, html: string): string =>
  /<a[\s>]/.test(html) ? `${classes} ${TEXT_LINK_CLASSES}` : classes

/**
 * The polite status of a field whose options follow other answers: empty as
 * served, it is written by the runtime when an answer withdraws the option
 * chosen ("The choices for … changed"), without moving the focus.
 */
function OptionsStatus({ field }: { readonly field: { readonly optionsWithdrawn?: unknown } }) {
  if (field.optionsWithdrawn === undefined) return undefined
  return (
    <span
      role="status"
      className="sr-only"
      data-options-status=""
    />
  )
}

/** A field's help text, then the status of its options (`OptionsStatus`), or nothing. */
export function HelpText({
  field,
}: {
  readonly field: HelpTextField & {
    readonly recall?: RecallContext
    readonly optionsWithdrawn?: readonly string[]
  }
}) {
  return (
    <>
      <HelpTextLine field={field} />
      <OptionsStatus field={field} />
    </>
  )
}

/** A field's help text: `<small class="help-text">` with its id, or nothing. */
function HelpTextLine({
  field,
}: {
  readonly field: HelpTextField & { readonly recall?: RecallContext }
}) {
  const html = field.helpTextHtml
  if (html === undefined || html === '') return undefined
  // Each answer it recalls is put in escaped, and the whole is then sanitized.
  const safeHtml = sanitizeRichTextHTML(releaseRecallsInHtml(html, field.recall))
  if (holdsList(safeHtml)) {
    return (
      <div
        id={helpTextIdOf(field)}
        className={withLinkStyle(`${HELP_TEXT_CLASS} ${TEXT_BLOCK_CLASSES}`, safeHtml)}
        dangerouslySetInnerHTML={{ __html: safeHtml }}
      />
    )
  }
  return (
    <small
      id={helpTextIdOf(field)}
      className={withLinkStyle(HELP_TEXT_CLASS, safeHtml)}
      dangerouslySetInnerHTML={{ __html: safeHtml }}
    />
  )
}

/** A form's or a step's description: a paragraph, a `<div>` when it holds a list, or nothing. */
export function DescriptionText({
  html,
  className,
  recall,
}: {
  readonly html: string
  readonly className: string
  /** The answers it recalls (`{{name}}`), put in escaped before it is sanitized. */
  readonly recall?: RecallContext
}) {
  if (html === '') return undefined
  const safeHtml = sanitizeRichTextHTML(releaseRecallsInHtml(html, recall))
  if (holdsList(safeHtml)) {
    return (
      <div
        className={withLinkStyle(`${className} ${TEXT_BLOCK_CLASSES}`, safeHtml)}
        dangerouslySetInnerHTML={{ __html: safeHtml }}
      />
    )
  }
  return (
    <p
      className={withLinkStyle(className, safeHtml)}
      dangerouslySetInnerHTML={{ __html: safeHtml }}
    />
  )
}
