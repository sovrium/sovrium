/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { EmailCssInliner } from '@/application/ports/services/email-css-inliner'
import { emailTextFromHtml } from '@/domain/kernel/sanitize/email-text'
import {
  sanitizeRichTextHTMLReportingLinks,
  type DroppedLink,
} from '@/domain/kernel/sanitize/html-sanitization'
import { pictureFileCheck, placeMediaInEmail } from './document/media'
import { documentRenderSetup, type DocumentRenderSetup } from './document/render-setup'
import { documentDataOf, isRecord, type Raw } from './document/run'
import { readTemplateSource, renderTemplateText, templateContext } from './document/template'
import { starterFileGate, type StarterFileGate } from './starter-file-gate'
import type { ActionRunContext, AutomationContext } from './shared'
import type { EmailAttachment } from '@/application/ports/services/email-sender'
import type { DocumentTemplateTrust } from '@/application/ports/services/template-engine'
import type { App } from '@/domain/models/app'

/**
 * THE BODY OF A TEMPLATED EMAIL (`email/send` with `template`).
 *
 * The template renders from `data` in the step's language, with the declared
 * partials (a layout is one) and the document helpers; `{{image}}` and
 * `{{qrcode}}` travel as inline `cid:` parts. Trust follows the author: an
 * inline or asset template is the operator's — its `<style>` rules are inlined
 * (`inlineCss`, default true) BEFORE the email-profile sanitizer cleans the
 * result, so an inlined declaration is filtered like an authored `style`
 * attribute; a bucket template is cleaned like `body`, loses every style, and
 * keeps no link scheme beyond http, https and mailto (`allowedLinkSchemes` is
 * the operator's, for the operator's own templates).
 * No `<style>` block is ever delivered. The text part is the `text` template
 * when there is one, else derived from the HTML.
 */

export interface TemplatedEmail {
  readonly html: string
  readonly text: string
  /** The pictures the HTML shows inline, by content id. */
  readonly inline: ReadonlyArray<EmailAttachment>
  /** The links the sanitizer kept as text only, their scheme being one email does not keep. */
  readonly droppedLinks: readonly DroppedLink[]
  /** Who wrote the template: the operator (inline or asset) or a bucket's uploader. */
  readonly trust: DocumentTemplateTrust
  /** The subject, when `subject` is a template source. */
  readonly subject?: string
}

/** A `text` or `subject` template, rendered without HTML escaping. */
const renderPlain = (
  source: unknown,
  data: Raw,
  setup: DocumentRenderSetup,
  run: { readonly runContext: ActionRunContext | undefined; readonly gate: StarterFileGate }
) =>
  Effect.gen(function* () {
    const { runContext } = run
    const template = yield* readTemplateSource(source, run.gate)
    const rendering = yield* renderTemplateText(
      template,
      templateContext(template, data, runContext),
      runContext,
      { ...setup, mode: 'text', target: 'text' }
    )
    return rendering.text
  })

/**
 * The extra link schemes a template's links keep: the step's
 * `allowedLinkSchemes` for the operator's own template (inline or asset), none
 * for a template stored in a bucket. The list is the operator's statement about
 * what their message carries, like the styles a bucket template also loses.
 */
export const templateLinkSchemes = (
  trust: DocumentTemplateTrust,
  stepSchemes: readonly string[]
): readonly string[] => (trust === 'authored' ? stepSchemes : [])

/**
 * The run-log line for one link the message lost the address of, naming its
 * scheme and its text, never the address, which may carry run data. A link of
 * the operator's own body or template is lost to the step (`allowedLinkSchemes`
 * could keep it); a bucket template keeps no extra scheme whatever the step says.
 */
export const droppedLinkMessage = (link: DroppedLink, trust: DocumentTemplateTrust): string => {
  const keeper =
    trust === 'authored'
      ? 'which this step does not keep'
      : 'which a template stored in a bucket does not keep'
  return `A link was removed from the email: its address uses the ${link.scheme}: scheme, ${keeper} (link text: "${link.text}").`
}

export const templatedEmail = Effect.fn('automations.email-templated-body')(function* (
  props: Raw,
  scope: {
    readonly app: App
    readonly automation: AutomationContext
    readonly runContext: ActionRunContext | undefined
    /** The step's `allowedLinkSchemes`: link schemes an operator's template keeps beside http, https and mailto. */
    readonly linkSchemes: readonly string[]
  }
) {
  const { app, runContext } = scope
  const gate = starterFileGate(app, scope.automation)
  const data = documentDataOf(props, runContext)
  const template = yield* readTemplateSource(props['template'], gate)
  const setup = yield* documentRenderSetup(app, props['locale'], 'email')
  const rendering = yield* renderTemplateText(
    template,
    templateContext(template, data, runContext),
    runContext,
    { ...setup, mode: 'html' }
  )
  const placed = yield* placeMediaInEmail(rendering, pictureFileCheck(template, data, scope))
  const authored = template.trust === 'authored'
  const styled =
    authored && props['inlineCss'] !== false
      ? yield* (yield* EmailCssInliner).inline(placed.html)
      : placed.html
  const { html, droppedLinks } = sanitizeRichTextHTMLReportingLinks(styled, {
    profile: authored ? 'email' : 'rich-text',
    linkSchemes: templateLinkSchemes(template.trust, scope.linkSchemes),
  })
  const text =
    props['text'] === undefined
      ? emailTextFromHtml(html)
      : yield* renderPlain(props['text'], data, setup, { runContext, gate })
  const subject = isRecord(props['subject'])
    ? yield* renderPlain(props['subject'], data, setup, { runContext, gate })
    : undefined
  return {
    html,
    text,
    inline: placed.inline,
    droppedLinks,
    trust: template.trust,
    ...(subject === undefined ? {} : { subject: subject.trim() }),
  } satisfies TemplatedEmail
})
