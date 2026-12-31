/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- This module pairs the
   SSR-only `FormRuntimeMount` with the constants and helper that build its payload.
   It is server-rendered only and never takes part in client-side HMR, as in
   `form-renderer.tsx` and `form-field-elements.tsx`. */

/**
 * Form Runtime — inline JavaScript that powers post-submit behavior on
 * standalone `/forms/:name` pages, plus the SSR React mount that emits it.
 *
 * Responsibilities (all client-side):
 *
 *   1. Intercept the native `<form>` submit and POST as JSON so we get a
 *      structured response (`{ submissionId, linkedRecordId }`) instead of
 *      a 303 redirect to the Referer.
 *   2. Run lightweight inline validation (HTML5 Constraint Validation API)
 *      to surface "name required" / "valid email" inline errors before the
 *      network round-trip — and to render the configured `onError` UI when
 *      validation fails.
 *   3. Branch on `onSuccess.type`:
 *        - `successPage` — replace the `<form>` with a success screen and
 *          render any configured `actions[]` (`reset` / `navigate`).
 *        - `redirect` — interpolate `$submission.id` and `$record.id` into
 *          `url`, then `window.location.assign` at once (after two seconds
 *          only for another site, beside a toast).
 *        - `reset` — clear inputs except `preserveFields`. On multi-step
 *          forms, return to step 1.
 *        - `toast` — render a transient toast and leave the form populated.
 *        - `message` — render an inline message, leave the form populated.
 *   4. On HTTP error, render the configured `onError` UI plus the inline
 *      field errors echoed back by the server when available.
 *   5. Drive multi-step navigation (Next button → advance active step).
 *   6. Announce a record written to `submitTo.table` to the rest of the page.
 *
 * The script is delivered as a string that the form renderer drops into
 * a `<script>` element on the standalone form page. It reads its
 * configuration from a sibling `<script type="application/json"
 * data-form-config>` block so the runtime stays declarative — no template
 * literals interpolating arbitrary user content into JS source.
 *
 * ## Architectural choice: inline IIFE, not a React island
 *
 * The siblings `auth-form-island.tsx` / `crud-form-island/` use React, so
 * this file reasonably begs the question "why not another island?". The
 * standalone `/forms/:name` route renders ONLY a form — no tabs, no
 * accordion, no select — which means it never crosses the
 * `ISLAND_COMPONENT_TYPES` threshold that gates `<script src="islands.js">`
 * emission. Switching to an island would force every form page to download
 * the ~50 KB React + TanStack Query bundle to drive a script that does
 * declarative DOM mutation with no state, no hooks, and no virtual-DOM
 * benefit. The inline IIFE gzips to ~1.5 KB and ships as part of the SSR
 * HTML response — measurable wins on first-contentful-paint, RGESN 4.1
 * (transferred bytes) and 7.1 (wasted CPU). Auth/CRUD forms stay on the
 * island path because they are embedded inside dynamic pages that already
 * load `islands.js` for sibling components — the marginal cost there is
 * zero.
 *
 * Layer notes: this file is presentation-layer only. It produces a
 * string of source code; it does not import a DOM or React. The
 * companion `form-renderer.tsx` mounts both the JSON config block and
 * the runtime script.
 */

import { serializeJsonForScript } from '@/domain/kernel/sanitize/json-script-serialization'
import { successPageLinkOf } from '@/domain/models/app/forms/success-page-link-service'
import { computeButtonDefaultClasses } from '@/presentation/design/button-default-classes'
import { resolveComponentClasses } from '@/presentation/design/resolve-component-classes'
import { FORM_RUNTIME_ASSET_PATH } from './form-runtime-asset'
import { runtimeConditionsConfig, type RuntimeConditionsConfig } from './form-runtime-conditions'
import {
  resolveOnErrorText,
  resolveOnSuccessText,
  resolvePendingLabel,
  resolveRuntimeStrings,
} from './form-runtime-i18n'
import type { FormRuntimeOptionRule } from './form-option-conditions'
import type { FormReviewConfig } from './form-review-config'
import type { Design } from '@/domain/models/app/design'
import type { Form, FormOnError, FormOnSuccess } from '@/domain/models/app/forms'
import type { Languages } from '@/domain/models/app/languages'

/**
 * Public-shape configuration consumed by the inline runtime. Mirrors a
 * subset of the form schema — everything the client needs to mutate the
 * DOM after a submit, with no server-only state leaking through.
 */
export interface FormRuntimeConfig extends RuntimeConditionsConfig {
  readonly formName: string
  readonly onSuccess?: FormOnSuccess
  readonly onError?: FormOnError
  readonly multiStep: boolean
  readonly stepIds: ReadonlyArray<string>
  /** Enable Typeform-style one-question runtime. */
  readonly oneQuestion: boolean
  /**
   * The runtime's own messages (`form.requiredNamed`, `form.submissionFailed`)
   * in the page language, present only where they differ from the English the
   * runtime is written in.
   */
  readonly strings?: Readonly<Record<string, string>>
  /** `submitTo.table`, announced on success (`form-runtime-record-written.ts`). */
  readonly table?: string
  /** `display.pendingLabel`, resolved: the submit's in-flight word (else `form.sending`). */
  readonly pendingLabel?: string
  /**
   * A success page's actions and its link, drawn as the app's `button`: the
   * classes of the first (the default variant) and of every other (`outline`),
   * with `design.components.button` resolved on the server.
   */
  readonly actionClasses?: readonly [string, string]
  /** The option labels of each recalled choice field (`{{name}}`), by value. */
  readonly recallOptions?: Readonly<Record<string, Readonly<Record<string, string>>>>
  /** A multi-step form's review page, worded (`review.enabled`). */
  readonly review?: FormReviewConfig
  /** The options offered on a condition, by field (`form-option-conditions.ts`). */
  readonly optionRules?: ReadonlyArray<FormRuntimeOptionRule>
  /** The time questions, the only ones a condition compares as a time of day. */
  readonly clocks?: readonly string[]
  /** Each ending's success, resolved, by position: the one the server names is drawn. */
  readonly endings?: ReadonlyArray<FormOnSuccess>
  /** Each step's rules, in declared order, when a step has any: which step ends the path. */
  readonly stepFlow?: ReadonlyArray<RuntimeStepRules>
}

/** A step's own rules, as the runtime judges the path with them (`form-runtime-step-end.ts`). */
interface RuntimeStepRules {
  readonly id: string
  readonly visibleWhen?: NonNullable<Form['steps']>[number]['visibleWhen']
  readonly goToWhen?: NonNullable<Form['steps']>[number]['goToWhen']
}

/** The steps' rules, for a multi-step form with a step shown on a condition or jumping. */
const stepFlowConfig = (form: Readonly<Form>): Pick<FormRuntimeConfig, 'stepFlow'> => {
  const steps = form.layout === 'multi-step' ? (form.steps ?? []) : []
  if (!steps.some((step) => step.visibleWhen !== undefined || step.goToWhen !== undefined))
    return {}
  return {
    stepFlow: steps.map((step) => ({
      id: step.id,
      ...(step.visibleWhen === undefined ? {} : { visibleWhen: step.visibleWhen }),
      ...(step.goToWhen === undefined ? {} : { goToWhen: step.goToWhen }),
    })),
  }
}

/** The two button class lists a success page's actions and link take, when it has either. */
const successActionClasses = (
  form: Readonly<Form>,
  design: Design | undefined
): Pick<FormRuntimeConfig, 'actionClasses'> => {
  const drawn = [form.onSuccess, ...(form.endings ?? []).map((ending) => ending.onSuccess)].some(
    (success) =>
      success?.type === 'successPage' &&
      ((success.actions ?? []).length > 0 || successPageLinkOf(success) !== undefined)
  )
  if (!drawn) return {}
  const button = (variant: 'default' | 'outline'): string =>
    resolveComponentClasses({
      design,
      type: 'button',
      variant,
      defaults: computeButtonDefaultClasses({ variant }),
    })
  return { actionClasses: [button('default'), button('outline')] }
}

/**
 * Build the runtime config for a form. Defaults track the platform-level
 * behavior described in `docs/user-stories/as-developer/forms/onsuccess-and-onerror.md`:
 *   - When `onSuccess` is omitted, the runtime falls back to a success
 *     toast so the submitter still gets feedback.
 *   - When `onError` is omitted, the runtime falls back to an error toast.
 * The defaults are encoded inside the inline runtime so the JSON config
 * stays minimal (only fields actually configured by the user).
 */
export function buildFormRuntimeConfig(
  form: Readonly<Form>,
  languages?: Languages,
  activeLang?: string,
  design?: Design
): FormRuntimeConfig {
  const isMultiStep =
    form.layout === 'multi-step' && form.steps !== undefined && form.steps.length > 0
  const isOneQuestion = form.layout === 'one-question'
  const onSuccess =
    form.onSuccess !== undefined
      ? withSafeLink(resolveOnSuccessText(form.onSuccess, languages, activeLang))
      : undefined
  const onError =
    form.onError !== undefined ? resolveOnErrorText(form.onError, languages, activeLang) : undefined
  const strings = resolveRuntimeStrings(languages, activeLang)
  return {
    formName: form.name,
    ...(onSuccess !== undefined ? { onSuccess } : {}),
    ...(onError !== undefined ? { onError } : {}),
    multiStep: isMultiStep,
    stepIds: isMultiStep ? form.steps!.map((step) => step.id) : [],
    oneQuestion: isOneQuestion,
    ...(strings !== undefined ? { strings } : {}),
    ...(form.submitTo.table !== undefined ? { table: form.submitTo.table } : {}),
    ...resolvePendingLabel(form, languages, activeLang),
    ...runtimeConditionsConfig(form),
    ...successActionClasses(form, design),
    ...endingsConfig(form, languages, activeLang),
    ...stepFlowConfig(form),
  }
}

/** A success page whose link goes where `successPageLinkOf` lets it, checked on the server. */
const withSafeLink = (success: FormOnSuccess): FormOnSuccess => {
  if (success.type !== 'successPage') return success
  const link = successPageLinkOf(success)
  return link === undefined ? success : { ...success, buttonHref: link.href }
}

/** Each ending's success, resolved, by position, for a form with endings. */
const endingsConfig = (
  form: Readonly<Form>,
  languages: Languages | undefined,
  activeLang: string | undefined
): Pick<FormRuntimeConfig, 'endings'> =>
  form.endings === undefined
    ? {}
    : {
        endings: form.endings.map((ending) =>
          withSafeLink(resolveOnSuccessText(ending.onSuccess, languages, activeLang))
        ),
      }

/**
 * SSR mount for the form runtime. Emits two `<script>` blocks:
 *   1. `<script type="application/json" data-form-config>` — declarative
 *      config payload (`onSuccess` / `onError` / multi-step state) that
 *      the runtime reads on load. Stored as JSON so the runtime stays
 *      pure and so no untrusted user content is interpolated into JS
 *      source text. `dangerouslySetInnerHTML` keeps React from HTML-escaping
 *      it; `serializeJsonForScript` is what makes that safe.
 *   2. `<script src defer>` — the bootstrap: a tag naming the runtime's one
 *      content-hashed asset (`form-runtime-asset.ts`), never the runtime's
 *      source. However many forms a page draws, the browser fetches the
 *      runtime once; each run binds every config not yet read, so the first
 *      binds the page's forms and the others find nothing left to do. A form
 *      injected later (a dialog's body, a tab panel, a page swapped in by
 *      client-side navigation) is bound as it is inserted, by the observer the
 *      runtime's first run leaves on the document; a page drawing a form only
 *      in such a place loads the runtime at its end for that (`page-scripts.ts`).
 */
export function FormRuntimeMount({
  form,
  languages,
  activeLang,
  design,
  recallOptions,
  review,
  optionRules,
  clocks,
}: {
  readonly form: Form
  readonly languages?: Languages
  readonly activeLang?: string
  readonly design?: Design
  readonly recallOptions?: FormRuntimeConfig['recallOptions']
  readonly review?: FormReviewConfig | undefined
  readonly optionRules?: FormRuntimeConfig['optionRules']
  readonly clocks?: FormRuntimeConfig['clocks']
}) {
  // `serializeJsonForScript`, never a bare `JSON.stringify`: a `</script>`
  // sequence in any config string (a form label, a placeholder, a translated
  // message) would otherwise close this block early and turn the remainder
  // into live markup.
  const configJson = serializeJsonForScript({
    ...buildFormRuntimeConfig(form, languages, activeLang, design),
    ...(recallOptions === undefined ? {} : { recallOptions }),
    ...(review === undefined ? {} : { review }),
    ...(optionRules === undefined ? {} : { optionRules }),
    ...(clocks === undefined || clocks.length === 0 ? {} : { clocks }),
  })
  return (
    <>
      <script
        type="application/json"
        data-form-config="true"
        dangerouslySetInnerHTML={{ __html: configJson }}
      />
      <script
        src={FORM_RUNTIME_ASSET_PATH}
        defer
      />
    </>
  )
}
