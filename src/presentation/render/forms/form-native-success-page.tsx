/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  answeredNatively,
  nativeSuccessOf,
} from '@/domain/models/app/forms/submission-ledger-service'
import { successPageLinkOf } from '@/domain/models/app/forms/success-page-link-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { SCOPED_VAR_CHAIN_SOURCE } from '@/domain/models/app/pages/substitute-record-vars'
import { computeButtonDefaultClasses } from '@/presentation/design/button-default-classes'
import { resolveComponentClasses } from '@/presentation/design/resolve-component-classes'
import { resolveDocumentLang } from './form-document-lang'
import { resolveOnSuccessText } from './form-runtime-i18n'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/**
 * A success-page text drawn on the server, where no submission answer is at
 * hand: each submit-time token (`$record.*`, `$form.*`, `$submission.*`)
 * collapses to nothing, as an unresolved one does in the browser, and an
 * escaped token prints itself.
 */
const withoutSubmitTokens = (text: string): string =>
  text.replace(
    // eslint-disable-next-line sovrium/no-dynamic-regexp -- the engine's own token grammar, exported as source for the browser runtime; no outside text reaches it
    new RegExp(SCOPED_VAR_CHAIN_SOURCE, 'g'),
    (match, escaped: string | undefined) => (escaped === undefined ? '' : match.slice(1))
  )

/**
 * A success page's one link (`buttonLabel`, `buttonHref`), drawn as the app's
 * `button` after the message, worded `form.successContinue` when it names no
 * words; nothing when the success declares no link.
 */
function SuccessPageLink({
  app,
  success,
  activeLang,
}: {
  readonly app: Readonly<App>
  readonly success: Readonly<{
    readonly type: string
    readonly buttonLabel?: string
    readonly buttonHref?: string
  }>
  readonly activeLang: string | undefined
}) {
  const link = successPageLinkOf(success)
  if (link === undefined) return undefined
  const lang = resolveDocumentLang(app.languages, activeLang)
  const className = resolveComponentClasses({
    design: app.design,
    type: 'button',
    variant: 'default',
    defaults: computeButtonDefaultClasses({ variant: 'default' }),
  })
  return (
    <a
      href={link.href}
      className={className}
      data-success-link=""
    >
      {link.label ?? resolveInterpreterString('form.successContinue', lang, app.languages)}
    </a>
  )
}

/** Where a native success page is drawn, and what its address says. */
export interface NativeSuccessContext {
  readonly query?: Readonly<Record<string, string>> | undefined
  readonly activeLang?: string | undefined
  readonly titleAs: 'h1' | 'h2' | 'h3'
}

/**
 * The success page a form posted without JavaScript is answered with, drawn
 * in place of the form when its page is requested back with
 * `?submitted=<form name>` (and `&ending=<position>` when an ending chose it)
 * — or `undefined`, and the form is drawn as usual.
 *
 * The same block the browser runtime draws: a status message whose title can
 * take the focus, the title and message resolved for the page language, and
 * the success page's one link. A message printing a quiz's grade is printed
 * into its `data-form-success-text` paragraph by the post's own answer
 * (`native-post-answer.ts`), the server alone knowing the grade.
 */
export function NativeSuccessPage({
  app,
  form,
  context,
}: {
  readonly app: Readonly<App>
  readonly form: Readonly<Form>
  readonly context: NativeSuccessContext
}) {
  // The ending the server chose for the post (`?ending=`), else the form's own success page.
  const chosen = nativeSuccessOf(form, context.query)
  if (chosen === undefined || !answeredNatively(form, context.query)) return undefined
  const success = resolveOnSuccessText(chosen, app.languages, context.activeLang) as {
    readonly type: string
    readonly title?: string
    readonly message?: string
    readonly buttonLabel?: string
    readonly buttonHref?: string
  }
  const Title = context.titleAs
  return (
    <section
      data-form-success={form.name}
      role="status"
      className="form-success-page"
    >
      {success.title === undefined ? undefined : (
        <Title tabIndex={-1}>{withoutSubmitTokens(success.title)}</Title>
      )}
      {success.message === undefined ? undefined : (
        <p data-form-success-text={form.name}>{withoutSubmitTokens(success.message)}</p>
      )}
      <SuccessPageLink {...{ app, success, activeLang: context.activeLang }} />
    </section>
  )
}
