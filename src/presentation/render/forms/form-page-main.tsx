/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type CSSProperties } from 'react'
import { isDraftForm } from '@/domain/models/app/forms/form-availability-flow'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { AutosaveRestoredNotice, FormAutosave } from './form-autosave'
import { FormBody, type EmbeddedFormPrefillContext } from './form-body'
import { FormBrandImages } from './form-brand-images'
import { resolveDocumentLang } from './form-document-lang'
import { ResumeUnavailableNotice } from './form-save-for-later'
import { firstAnswerNotice, type FormServeFacts } from './form-serve-facts'
import { FormWelcome, FormWelcomeScript, showsWelcome } from './form-welcome'
import type { FormLinkState } from './form-prefill-resolver'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { FormOptionSets } from '@/domain/models/app/forms/form-option-source-service'

/**
 * Build the per-form theme style overlay from `display.theme`. Each token
 * maps onto a scoped CSS custom property on the form's `<main>` element so
 * the override applies to THIS form only (a sibling form without the block
 * inherits the app theme). Returns `undefined` when no theme is declared so
 * React omits the `style` attribute entirely.
 */
function formThemeStyle(form: Readonly<Form>): CSSProperties | undefined {
  const theme = form.display?.theme
  if (!theme) return undefined
  const primary = theme.primaryColor ? { '--color-primary': theme.primaryColor } : {}
  const background = theme.backgroundColor ? { '--color-background': theme.backgroundColor } : {}
  const radius = theme.borderRadius ? { '--radius': theme.borderRadius } : {}
  const style = { ...primary, ...background, ...radius }
  return Object.keys(style).length > 0 ? (style as CSSProperties) : undefined
}

/**
 * The status a draft carries in its admin's preview: only admins see it, and
 * nothing sent from it is kept. Drawn on a draft only, which nobody else reaches.
 *
 * @cssPart form:draft-preview
 */
function DraftPreviewNotice({
  form,
  lang,
  languages,
}: {
  readonly form: Form
  readonly lang: string
  readonly languages: App['languages']
}) {
  if (!isDraftForm(form)) return undefined
  return (
    <p
      className="form-notice border-border bg-muted text-foreground rounded-md border px-3 py-2 text-sm"
      role="status"
      data-form-notice="draft-preview"
    >
      {resolveInterpreterString('form.draftPreview', lang, languages)}
    </p>
  )
}

/**
 * What opens the form's page above its body: the notices (an email's first
 * answer, a draft's preview, then a link's state), and, on a first visit, the
 * welcome screen.
 */
function FormPageNotices({
  form,
  lang,
  languages,
  activeLang,
  link,
  serve,
}: {
  readonly form: Form
  readonly lang: string
  readonly languages: App['languages']
  readonly activeLang: string | undefined
  readonly link: FormLinkState | undefined
  readonly serve: FormServeFacts | undefined
}) {
  const firstAnswer = firstAnswerNotice(form, serve?.firstAnswer, { lang, languages })
  return (
    <>
      {firstAnswer !== undefined && (
        <p
          className="form-notice text-sm"
          role="status"
          data-form-notice="first-answer"
        >
          {firstAnswer}
        </p>
      )}
      <DraftPreviewNotice
        form={form}
        lang={lang}
        languages={languages}
      />
      <ResumeUnavailableNotice
        link={link}
        lang={lang}
        languages={languages}
      />
      <AutosaveRestoredNotice
        link={link}
        lang={lang}
        languages={languages}
      />
      {showsWelcome(form, link) && (
        <FormWelcome
          form={form}
          languages={languages}
          activeLang={activeLang}
        />
      )}
    </>
  )
}

/** This serve's facts, marked when the page opens on its welcome (which says how long the form takes). */
const servedUnderWelcome = (
  form: Form,
  link: FormLinkState | undefined,
  serve: FormServeFacts | undefined
): { readonly serve?: FormServeFacts } =>
  showsWelcome(form, link)
    ? { serve: { ...serve, underWelcome: true } }
    : serve === undefined
      ? {}
      : { serve }

/**
 * The page's `<main>`: the form's cover image and logo, the notice a spent
 * resume link opens with, the welcome screen of a first visit, then the form body.
 */
export function FormPageMain({
  app,
  form,
  embed,
  activeLang,
  prefillContext,
  optionSets,
  link,
  serve,
}: {
  readonly app: App
  readonly form: Form
  readonly embed: boolean
  readonly activeLang: string | undefined
  readonly prefillContext: EmbeddedFormPrefillContext | undefined
  readonly optionSets: FormOptionSets | undefined
  readonly link: FormLinkState | undefined
  readonly serve?: FormServeFacts | undefined
}) {
  const { languages } = app
  return (
    <main
      className="form-page"
      data-form-name={form.name}
      style={formThemeStyle(form)}
    >
      <FormBrandImages
        form={form}
        languages={languages}
        activeLang={activeLang}
      />
      <FormPageNotices
        form={form}
        lang={resolveDocumentLang(languages, activeLang)}
        languages={languages}
        activeLang={activeLang}
        link={link}
        serve={serve}
      />
      <FormBody
        app={app}
        form={form}
        embed={embed}
        activeLang={activeLang}
        prefillContext={prefillContext}
        // Under a welcome the form's title is a heading 2: one heading 1 on
        // screen, with or without script (the welcome's script promotes it).
        {...(showsWelcome(form, link) ? { titleAs: 'h2' as const } : {})}
        {...(optionSets !== undefined ? { optionSets } : {})}
        {...(link === undefined ? {} : { link })}
        {...servedUnderWelcome(form, link, serve)}
      />
      {!embed && (
        <FormAutosave
          form={form}
          link={link}
        />
      )}
      {showsWelcome(form, link) && <FormWelcomeScript />}
    </main>
  )
}
