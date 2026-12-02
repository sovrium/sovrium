/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Per-field SSR rendering and the prefill / locked-prefill variants now
 * live in `./form-field-elements.tsx`; this file owns the form-document
 * orchestration (FormHead / FormBody / FormPage / renderEmbeddedFormBody)
 * and the field-resolution pipeline.
 */

import { type ReactNode } from 'react'
import { formTimeQuestions } from '@/domain/models/app/forms/form-field-helpers'
import { computeHostedFormLayoutClasses } from '@/presentation/design/form-layout-classes'
import { renderInlineMarkdown } from '@/presentation/render/markdown/inline-markdown'
import { recallOptionsOf } from './form-answer-recall'
import { buildFormAttributes } from './form-attributes'
import { chromeLabelsOf } from './form-chrome-labels'
import { FormOpening } from './form-classification-notice'
import { formClassificationOf } from './form-classification-view'
import { withRangeStartingValues } from './form-date-time-field'
import { resolveDocumentLang } from './form-document-lang'
import { durationSentenceOf } from './form-duration-sentence'
import { resolveAllFields, resolveText, stepDescriptionsHtml } from './form-field-resolver'
import { FlatFormFields } from './form-flat-fields'
import { DescriptionText } from './form-help-text'
import { HoneypotInput } from './form-honeypot'
import { FlatFormActions } from './form-layout-keys'
import { formLayoutKeys } from './form-layout-keys-words'
import { bodyLinkOverrides, type FormBodyLink } from './form-link-answers'
import { runtimeOptionRules } from './form-option-conditions'
import { quizControlsOf } from './form-quiz-controls'
import { FormBodyMultiStep, type FormBodyShared } from './form-renderer-multi-step'
import { FormBodyOneQuestion } from './form-renderer-one-question'
import { type PrefillValue, type ResolvedFormField } from './form-resolved-field'
import { formReviewConfig } from './form-review-config'
import { FormRuntimeMount } from './form-runtime'
import { SaveForLater } from './form-save-for-later'
import { firstAnswerBody, type FormServeFacts } from './form-serve-facts'
import { progressLabelsOf } from './form-step-nav-labels'
import { stepEndsPathOf } from './form-step-progress'
import { FormTimeLimit } from './form-time-limit'
import { formTimeLimitView } from './form-time-limit-view'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { FormOptionSets } from '@/domain/models/app/forms/form-option-source-service'

/**
 * Embed-time prefill context resolved by `form-ref-resolver`.
 *
 * `prefill` maps form-field names (matching `column` for table-bound
 * fields, `name` for standalone) to scalar/array values already resolved
 * from `$parent.<field>` tokens. `lockPrefill` toggles the rendering mode
 * for those fields:
 *   - `false` (default): prefill becomes the field's `defaultValue` /
 *     `value` so the submitter can override it inline.
 *   - `true`: the field renders as a `<input type="hidden">` only — the
 *     value is submitted but no UI is shown. Server-side parent
 *     revalidation kicks in on submit so a stale parent ID still surfaces
 *     a 422 instead of silently linking to a deleted row.
 */
export interface EmbeddedFormPrefillContext {
  readonly prefill: Readonly<Record<string, PrefillValue>>
  readonly lockPrefill: boolean
  /**
   * With `lockPrefill`, the keys the lock applies to — the ones the host's
   * inline prefill names. Every other prefilled value (a field's own default,
   * the form's `prefill` map) stays an editable starting value. Absent, the
   * lock covers every key in `prefill`.
   */
  readonly lockedKeys?: readonly string[]
}

/** Mark the prefilled fields a locked prefill leaves editable: those `lockedKeys` omits. */
function markEditablePrefill(
  fields: readonly ResolvedFormField[],
  prefillContext: EmbeddedFormPrefillContext | undefined
): readonly ResolvedFormField[] {
  const lockedKeys = prefillContext?.lockPrefill === true ? prefillContext.lockedKeys : undefined
  if (lockedKeys === undefined) return fields
  return fields.map((field) =>
    lockedKeys.includes(field.name) ? field : { ...field, prefillEditable: true }
  )
}

/**
 * Build the shared layout props for a form body. Resolves all `$t:` text
 * (title / description / submit label / fields) for the active language and
 * assembles the form's HTML attribute set.
 */
function buildFormBodyShared({
  app,
  form,
  embed,
  embedded,
  prefillContext,
  activeLang,
  titleAs,
  optionSets,
  link,
}: {
  readonly app: App
  readonly form: Form
  readonly embed: boolean
  readonly embedded: boolean
  readonly prefillContext: EmbeddedFormPrefillContext | undefined
  readonly activeLang: string | undefined
  readonly titleAs: 'h1' | 'h2' | 'h3' | undefined
  readonly optionSets: FormOptionSets | undefined
  readonly link: FormBodyLink | undefined
}): FormBodyShared {
  const { languages } = app
  const lockPrefill = prefillContext?.lockPrefill === true
  const prefillMap = withRangeStartingValues(app, form, prefillContext?.prefill ?? {})
  const lang = resolveDocumentLang(languages, activeLang)
  const overrides = bodyLinkOverrides(form, { embed, embedded, link, lang, languages })
  const resolvedFields = markEditablePrefill(
    resolveAllFields(app, form, activeLang, {
      conditionValues: prefillMap,
      ...(optionSets !== undefined ? { optionSets } : {}),
    }),
    prefillContext
  )
  const post = { embed, embedded, lockPrefill, ...overrides.post }
  return {
    title: resolveText(form.title, languages, form.name, activeLang),
    descriptionHtml: renderInlineMarkdown(resolveText(form.description, languages, '', activeLang)),
    ...(form.steps !== undefined
      ? { stepDescriptionsHtml: stepDescriptionsHtml(form.steps, languages, activeLang) }
      : {}),
    ...progressLabelsOf(form, lang, languages),
    ...chromeLabelsOf(form, lang, languages, activeLang),
    resolvedFields,
    prefillMap,
    lockPrefill,
    titleAs: titleAs ?? 'h1',
    formAttributes: buildFormAttributes(form, post, resolvedFields),
    ...overrides.offer,
    ...(form.fieldGroups ? { fieldGroups: form.fieldGroups } : {}),
    layoutKeys: formLayoutKeys(form, lang, languages),
    ...quizControlsOf(form, lang, languages),
    ...formClassificationOf(form, languages, { lang, activeLang }),
  }
}

/** What this serve changes on the body: a timed form's block, an email's first answer. */
const servedOverrides = (
  form: Form,
  lang: string,
  languages: App['languages'],
  serve: FormServeFacts | undefined
): Partial<
  Pick<FormBodyShared, 'timeLimit' | 'resumeStep' | 'carried' | 'submitLabel' | 'duration'>
> => {
  const timeLimit = formTimeLimitView(form, lang, languages, serve?.clock)
  const duration =
    serve?.underWelcome === true ? undefined : durationSentenceOf(form, lang, languages)
  return {
    ...(timeLimit === undefined ? {} : { timeLimit }),
    ...(duration === undefined ? {} : { duration }),
    ...firstAnswerBody(form, serve?.firstAnswer, { lang, languages }),
  }
}

/** What a form body is rendered from. */
interface FormBodyProps {
  readonly app: App
  readonly form: Form
  readonly embed?: boolean
  /**
   * Whether the body is rendered EMBEDDED in a host page / dialog (via
   * `renderEmbeddedFormBody`) rather than as the standalone `.form-page` shell.
   * Distinct from `embed` (the third-party iframe variant): a dialog `formRef`
   * expands with `embed={false}` but `embedded={true}`. Drives the flat body's
   * non-cramped header spacing and end-aligned submit. Defaults to `false`.
   */
  readonly embedded?: boolean
  /**
   * Whether to emit the inline client runtime (`FormRuntimeMount`).
   *
   * Defaults to `!embed` so the standalone `/forms/:name` page mounts the
   * runtime and the `?embed=true` third-party-embed variant does NOT (the
   * host page owns post-submit behavior there). The page `formRef` expansion
   * (`renderEmbeddedFormBody`) overrides this to `true` so an embedded form
   * gets the SAME interactive runtime as a standalone form — it intercepts
   * the submit and honors `onSuccess.redirect` (GAP-H3 / a forms spec).
   */
  readonly mountRuntime?: boolean
  readonly prefillContext?: EmbeddedFormPrefillContext
  readonly activeLang?: string
  /**
   * P8: heading tag for the form title. Defaults to `'h1'`; an embedded
   * formRef opts into `'h2'`/`'h3'` via `props.headingLevel`. Standalone
   * `FormPage` never sets it (the form title is the page's single <h1>).
   */
  readonly titleAs?: 'h1' | 'h2' | 'h3'
  /**
   * Choices read from tables for this render, keyed by field submit
   * identifier (`resolveFormOptionSources`). Absent, a table-backed field
   * offers no choices.
   */
  readonly optionSets?: FormOptionSets
  /**
   * Draw no form title: the host already heads the form — a dialog shows one
   * title, its own or the form's (`expandDialogFormRef`).
   */
  readonly omitTitle?: boolean
  /** A Cancel beside the submit, labelled — drawn by a dialog hosting the form. */
  readonly cancelLabel?: string
  /** A private link's page: where the form posts, and whether it is an edit. */
  readonly link?: FormBodyLink
  /** This serve's facts: a timed form's signed start, an email's first answer. */
  readonly serve?: FormServeFacts
}

/**
 * What a host changes on the form it holds: `''` draws no title (the host
 * heads the form itself), and a dialog adds a Cancel beside the submit.
 */
function hostOverrides(
  omitTitle: boolean | undefined,
  cancelLabel: string | undefined
): Partial<Pick<FormBodyShared, 'title' | 'cancelLabel'>> {
  return {
    ...(omitTitle === true ? { title: '' } : {}),
    ...(cancelLabel === undefined ? {} : { cancelLabel }),
  }
}

export function FormBody({
  app,
  form,
  embed = false,
  embedded = false,
  mountRuntime,
  prefillContext,
  activeLang,
  titleAs,
  optionSets,
  omitTitle,
  cancelLabel,
  link,
  serve,
}: FormBodyProps) {
  const shouldMountRuntime = mountRuntime ?? !embed
  const commonProps: FormBodyShared = {
    ...buildFormBodyShared({
      app,
      form,
      embed,
      embedded,
      prefillContext,
      activeLang,
      titleAs,
      optionSets,
      link,
    }),
    ...servedOverrides(form, resolveDocumentLang(app.languages, activeLang), app.languages, serve),
    ...hostOverrides(omitTitle, cancelLabel),
    embedded,
  }
  const isMultiStep = form.layout === 'multi-step' && form.steps && form.steps.length > 0
  const body: ReactNode = isMultiStep ? (
    <FormBodyMultiStep
      {...commonProps}
      steps={form.steps!}
      endsPath={(stepId) =>
        stepEndsPathOf(form, stepId, commonProps.prefillMap, formTimeQuestions(form, app.tables))
      }
    />
  ) : form.layout === 'one-question' ? (
    <FormBodyOneQuestion {...commonProps} />
  ) : (
    <FormBodyFlat {...commonProps} />
  )

  return (
    <>
      {body}
      {/* Mount the inline client runtime when `shouldMountRuntime` is set.
          - Standalone /forms/:name route → mounts (default `!embed`).
          - ?embed=true third-party embed → NOT mounted; the host page owns
            post-submit behavior.
          - page `formRef` expansion (renderEmbeddedFormBody) → mounts
            (mountRuntime=true) so the embedded form intercepts submit and
            honors `onSuccess.redirect` (GAP-H3 / a forms spec). Exactly one
            embedded form runs per page, so there is no double-binding. */}
      {shouldMountRuntime && (
        <BodyRuntime
          {...{ app, form, activeLang }}
          shared={commonProps}
        />
      )}
    </>
  )
}

/** The form's runtime, with the recall options and the review page its fields give. */
function BodyRuntime({
  app,
  form,
  activeLang,
  shared,
}: {
  readonly app: App
  readonly form: Form
  readonly activeLang: string | undefined
  readonly shared: FormBodyShared
}) {
  return (
    <FormRuntimeMount
      form={form}
      languages={app.languages}
      activeLang={activeLang}
      design={app.design}
      recallOptions={recallOptionsOf(shared.resolvedFields, form.steps)}
      optionRules={runtimeOptionRules(shared.resolvedFields, form)}
      clocks={formTimeQuestions(form, app.tables)}
      review={formReviewConfig(form, shared.resolvedFields, {
        lang: resolveDocumentLang(app.languages, activeLang),
        activeLang,
        languages: app.languages,
        submitLabel: shared.submitLabel,
      })}
    />
  )
}

function FormBodyFlat({
  title,
  descriptionHtml,
  submitLabel,
  formAttributes,
  resolvedFields,
  fieldGroups,
  prefillMap,
  lockPrefill,
  titleAs: TitleTag = 'h1',
  embedded = false,
  cancelLabel,
  saveForLater,
  layoutKeys,
  requiredLegend,
  formAttributes: { 'data-form-name': formName = '' },
  timeLimit,
  duration,
  quizControls,
  classification,
}: FormBodyShared) {
  // Embedded: no `.form-page` shell, a margin under the title, the submit end-aligned.
  const descriptionClass = embedded ? 'form-description mt-2' : 'form-description'
  const submitAlign = embedded ? 'self-end' : 'sm:self-start'
  return (
    <>
      {title !== '' && <TitleTag className="form-title">{title}</TitleTag>}
      <DescriptionText
        html={descriptionHtml}
        className={descriptionClass}
      />
      <FormTimeLimit {...{ view: timeLimit, duration }} />
      <form
        className={computeHostedFormLayoutClasses(layoutKeys?.labelPlacement)}
        {...formAttributes}
      >
        <HoneypotInput />
        <FormOpening
          {...{ embedded, classification, requiredLegend }}
          fields={resolvedFields}
        />
        <FlatFormFields
          {...{ resolvedFields, fieldGroups, prefillMap, lockPrefill, quizControls }}
        />
        <FlatFormActions
          layoutKeys={layoutKeys}
          submitLabel={submitLabel}
          submitAlign={submitAlign}
          cancelLabel={cancelLabel}
        />
        {saveForLater !== undefined && (
          <SaveForLater
            formName={formName}
            labels={saveForLater}
          />
        )}
      </form>
    </>
  )
}

// The one-question body lives in `./form-renderer-one-question.tsx` (max-lines cap).
