/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- FormHead and
   FormPage are SSR-only React components co-located with the
   `renderFormPage` / `renderEmbedFormPage` / `renderEmbeddedFormBody`
   serialisation helpers that compose them. They never participate in
   client-side HMR, so splitting them across files would only add
   indirection without an HMR benefit. Mirrors the same pattern in
   `./form-field-elements.tsx` and `crud-form-fields.tsx`. */

/**
 * Per-field SSR rendering and the prefill / locked-prefill variants now
 * live in `./form-field-elements.tsx`; this file owns the form-document
 * orchestration (FormHead / FormBody / FormPage / renderEmbeddedFormBody)
 * and the field-resolution pipeline.
 */

import { renderToString } from 'react-dom/server'
import { answeredNatively } from '@/domain/models/app/forms/submission-ledger-service'
import { findDeclaredDirection } from '@/domain/models/app/languages/language-detection'
import * as literalTokens from '@/domain/models/app/pages/literal-token-service'
import { getVersionedCssPath } from '@/infrastructure/css/versioned-css-path'
import { resolveBadge } from '@/presentation/render/page/badge-placement'
import { DevNotice } from '@/presentation/render/page/dev-notice'
import { IslandImportMap } from '@/presentation/render/page/island-entry-script'
import { SovriumBadge } from '@/presentation/render/page/sovrium-badge'
import { FormAccountBar } from './form-account-bar'
import { FormBody } from './form-body'
import { resolveDocumentLang } from './form-document-lang'
import { resolveFormDensityStep } from './form-field-resolver'
import { FormHead } from './form-head'
import { withLinkAnswers } from './form-link-answers'
import { NativeSuccessPage } from './form-native-success-page'
import { applyHostedFormStyle } from './form-own-style'
import { FormPageMain } from './form-page-main'
import {
  resolveFormPrefill,
  type FormLinkState,
  type FormPrefillContext,
} from './form-prefill-resolver'
import { type PrefillValue, type ScalarPrefillValue } from './form-resolved-field'
import {
  editablePrefill,
  serveFactsOf,
  withFirstAnswer,
  type FormServeFacts,
} from './form-serve-facts'
import { resolveFormPageHead } from './form-sharing-card'
import { FormTrackers } from './form-trackers'
import { prefillColumnsOf } from './record-prefill-resolver'
import type { EmbeddedFormPrefillContext } from './form-body'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { FormOptionSets } from '@/domain/models/app/forms/form-option-source-service'

/**
 * Platform chrome of a STANDALONE form page: the "Built with Sovrium" badge and
 * the dev-mode notice. Standalone form pages are the badge's
 * highest-distribution surface, and `placement: footer` matters most here — a
 * floating pill sits over a long form's submit button. The embed variant
 * renders none of it: a fixed pill or panel inside a small third-party iframe
 * would cover form fields, and the host page carries its own.
 */
function FormPageChrome({
  app,
  form,
  serve,
  lang,
}: {
  readonly app: App
  readonly form: Form
  readonly serve: FormServeFacts | undefined
  readonly lang?: string
}): React.JSX.Element {
  const badgePlacement = resolveBadge(app.badge)
  return (
    <>
      <FormTrackers
        app={app}
        form={form}
        lang={lang}
        framed={serve?.framed === true}
        carriesToken={serve?.carriesToken === true}
      />
      {badgePlacement !== undefined && (
        <SovriumBadge
          lang={lang}
          placement={badgePlacement}
        />
      )}
      <DevNotice lang={lang} />
    </>
  )
}

/** The island runtime, on a form drawing a Select or a date picker, behind its import map
 * ({@link IslandImportMap}: one runtime per document; the page's first module, so it counts). */
function FormIslandEntry({ file }: { readonly file: string | undefined }) {
  if (file === undefined) return undefined
  return (
    <>
      <IslandImportMap islandEntryFile={file} />
      <script
        src={`/assets/islands/${file}`}
        type="module"
      />
    </>
  )
}

/** A post without JavaScript came back: the success its answers chose, in the form's place. */
function AnsweredMain({
  app,
  form,
  query,
  activeLang,
}: {
  readonly app: App
  readonly form: Form
  readonly query: Readonly<Record<string, string>> | undefined
  readonly activeLang: string | undefined
}) {
  return (
    <main
      className="form-page"
      data-form-name={form.name}
    >
      <NativeSuccessPage {...{ app, form, context: { query, activeLang, titleAs: 'h1' } }} />
    </main>
  )
}

/** The page's `<main>`: the form, or the success a post without JavaScript came back to. */
function FormPageContent(
  props: Parameters<typeof FormPageMain>[0] & {
    readonly query: Readonly<Record<string, string>> | undefined
  }
) {
  const { app, form, query, activeLang } = props
  return answeredNatively(form, query) ? (
    <AnsweredMain {...{ app, form, query, activeLang }} />
  ) : (
    <FormPageMain {...props} />
  )
}

/**
 * Standalone form page React component. Renders a complete HTML document
 * for SSR — the form posts to `/api/forms/{name}/submissions` via the
 * native `<form action>` attribute and a regular `submit` button.
 *
 * The document's direction follows its language, exactly as a page's does:
 * without `dir` an Arabic form lays its labels and inputs out left to right.
 * Standalone prefill (literal / $query / $user) renders as editable initial
 * values, so it routes through the prefill context with `lockPrefill: false`;
 * an empty map is treated as "no prefill".
 */
function FormPage({
  app,
  form,
  embed = false,
  activeLang,
  prefill,
  optionSets,
  link,
  islandEntryFile,
  origin,
  serve,
  query,
}: {
  readonly app: App
  readonly form: Form
  readonly embed?: boolean
  readonly activeLang?: string
  readonly prefill?: Readonly<Record<string, PrefillValue>>
  readonly optionSets?: FormOptionSets
  readonly link?: FormLinkState
  readonly islandEntryFile?: string | undefined
  readonly origin?: string | undefined // a sharing image is a full address on it
  readonly serve?: FormServeFacts
  readonly query?: Readonly<Record<string, string>> | undefined // `?submitted=`: a native post back
}) {
  const { languages } = app
  const documentLang = resolveDocumentLang(languages, activeLang)
  const prefillContext = editablePrefill(prefill)

  return (
    <html
      lang={documentLang}
      dir={findDeclaredDirection(languages, documentLang)}
      data-density={resolveFormDensityStep(app, form)}
    >
      <FormHead
        {...resolveFormPageHead(form, { languages, activeLang, origin })}
        cssHref={getVersionedCssPath(app)}
        app={app}
        {...(form.display?.favicon === undefined ? {} : { favicon: form.display.favicon })}
      />
      <body>
        <FormAccountBar
          {...{ app, form, embed }}
          lang={documentLang}
          reader={serve}
        />
        <FormPageContent
          {...{ app, form, embed, activeLang, prefillContext, optionSets, link, serve, query }}
        />
        {!embed && (
          <FormPageChrome
            {...{ app, form, serve }}
            lang={documentLang}
          />
        )}
        <FormIslandEntry file={islandEntryFile} />
      </body>
    </html>
  )
}

/**
 * Resolve `forms[].prefill` (literal / $query / $user) against the request
 * context. Returns undefined when no context was supplied (legacy callers).
 *
 * Per-field `defaultValue` (declared inline on `forms[].fields[]`) is also
 * merged into the prefill map: it's resolved against the same context (so
 * `$user.email` / `$query.utm` work on individual fields too) and `prefill`
 * entries declared at the form level take precedence over per-field
 * defaults when both target the same field name.
 */
function resolveStandalonePrefill(
  app: Readonly<App>,
  form: Readonly<Form>,
  prefillCtx: FormPrefillContext | undefined
): Readonly<Record<string, PrefillValue>> | undefined {
  if (!prefillCtx) return undefined
  return resolveFormStartingValues(app, form, prefillCtx)
}

/**
 * A form's own starting values: every field's `defaultValue`, overlaid by the
 * form's `prefill` map, resolved against `prefillCtx`. The ONE merge both a
 * standalone form page and a form embedded in a page (`form-ref-resolver.ts`)
 * start from, so the same form never starts differently in two places.
 *
 * Defaults are keyed by the field's submit name (`column` for table-bound
 * fields, `name` for standalone); a form-level `prefill` entry wins over a
 * field's default on the same key.
 */
export function resolveFormStartingValues(
  app: Readonly<App>,
  form: Readonly<Form>,
  prefillCtx: FormPrefillContext
): Readonly<Record<string, ScalarPrefillValue>> {
  const { prefill } = form as { readonly prefill?: Readonly<Record<string, ScalarPrefillValue>> }
  const fieldDefaults = Object.fromEntries(
    form.fields.flatMap((field) => {
      const f = field as {
        readonly defaultValue?: ScalarPrefillValue
        readonly name?: string
        readonly column?: string
      }
      if (f.defaultValue === undefined) return []
      const key = f.column ?? f.name
      if (key === undefined) return []
      return [[key, f.defaultValue] as const]
    })
  )
  const columns = prefillColumnsOf(app.tables, form.submitTo.table, form.submitTo.mapping)
  return resolveFormPrefill({ ...fieldDefaults, ...(prefill ?? {}) }, { ...prefillCtx, columns })
}

/** The page's starting values: the form's own, a link's answers, an email's first answer. */
const startingValuesOf = (
  app: Readonly<App>,
  form: Readonly<Form>,
  prefillCtx: FormPrefillContext | undefined
) =>
  withFirstAnswer(
    withLinkAnswers(resolveStandalonePrefill(app, form, prefillCtx), prefillCtx?.link),
    prefillCtx?.firstAnswer
  )

/**
 * Render a complete HTML document for the given form, prefixed with a
 * `<!DOCTYPE html>` declaration so it can be sent verbatim from a Hono
 * handler. `embed` selects the embed body variant (`share.embeddable`
 * enforcement lives in a downstream tier).
 */
function renderFormDocument(opts: {
  readonly app: Readonly<App>
  readonly form: Readonly<Form>
  readonly embed: boolean
  readonly activeLang: string | undefined
  readonly prefillCtx: FormPrefillContext | undefined
}): string {
  const { embed, activeLang, prefillCtx } = opts
  // `\$name` in the form's text prints as text: protected before, released after the render.
  const app = literalTokens.protectLiteralTokensInApp(opts.app as App)
  const form = literalTokens.protectLiteralTokensDeep(opts.form)
  const html = renderToString(
    <FormPage
      app={app as App}
      form={form as Form}
      embed={embed}
      activeLang={activeLang}
      prefill={startingValuesOf(app, form, prefillCtx)}
      {...(prefillCtx?.optionSets !== undefined ? { optionSets: prefillCtx.optionSets } : {})}
      {...(prefillCtx?.link === undefined ? {} : { link: prefillCtx.link })}
      islandEntryFile={prefillCtx?.islandEntryFile}
      origin={prefillCtx?.origin}
      serve={serveFactsOf(prefillCtx)}
      query={prefillCtx?.query}
    />
  )
  return literalTokens.releaseLiteralTokens(
    `<!DOCTYPE html>\n${applyHostedFormStyle(html, app.design, form as Form)}`
  )
}

export function renderFormPage(
  app: Readonly<App>,
  form: Readonly<Form>,
  activeLang?: string,
  prefillCtx?: FormPrefillContext
): string {
  return renderFormDocument({ app, form, embed: false, activeLang, prefillCtx })
}

export function renderEmbedFormPage(
  app: Readonly<App>,
  form: Readonly<Form>,
  activeLang?: string,
  prefillCtx?: FormPrefillContext
): string {
  return renderFormDocument({ app, form, embed: true, activeLang, prefillCtx })
}

/**
 * Render JUST the form body (title + form + fields + submit button) as an
 * HTML string, with no surrounding `<html>`/`<body>`/`<main>` wrappers.
 *
 * Used by the page renderer to expand `formRef` page-form components into
 * inline content that can be embedded inside any host page. The host page
 * supplies its own document chrome, layout, and access semantics — this
 * helper just produces the form markup.
 *
 * `prefillContext`, when supplied, applies inline-prefill values resolved
 * from the host page's `dataSource: { mode: 'single' }` record. With
 * `lockPrefill: false` (default) the values become initial input values;
 * with `lockPrefill: true` the prefilled fields render as hidden inputs
 * and the form gets a `data-inline-prefill="locked"` marker so the
 * submission handler can revalidate the parent on POST.
 */
export function renderEmbeddedFormBody(
  app: Readonly<App>,
  form: Readonly<Form>,
  prefillContext?: EmbeddedFormPrefillContext,
  opts?: {
    /** The host page's language, which localizes the form's `$t:` strings. */
    readonly activeLang?: string
    readonly titleAs?: 'h1' | 'h2' | 'h3'
    readonly optionSets?: FormOptionSets
    /** Draw no form title — the host (a dialog) heads the form itself. */
    readonly omitTitle?: boolean
    /** A Cancel beside the submit, already translated — the host is a dialog. */
    readonly cancelLabel?: string
  }
): string {
  // `embed={false}` so the embedded form gets standalone-like attributes (no
  // `data-embed`) and `mountRuntime` so the inline client runtime is emitted —
  // it intercepts the submit and honors `onSuccess.redirect` instead of the
  // native 303-to-Referer (GAP-H3 / a forms spec). A page loads ONE shared
  // runtime, which binds every form config on it (a dialog's form included).
  //
  // `activeLang` (P9) localizes the embedded form's `$t:` strings to the host
  // page's locale; `opts.titleAs` (P8) optionally demotes the form-title
  // heading so the embed does not create a second page <h1>.
  return renderToString(
    <FormBody
      app={app as App}
      form={form as Form}
      embed={false}
      embedded={true}
      mountRuntime={true}
      prefillContext={prefillContext}
      activeLang={opts?.activeLang}
      titleAs={opts?.titleAs}
      omitTitle={opts?.omitTitle}
      cancelLabel={opts?.cancelLabel}
      {...(opts?.optionSets !== undefined ? { optionSets: opts.optionSets } : {})}
    />
  )
}
