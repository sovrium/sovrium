/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { renderToString } from 'react-dom/server'
import { formTimeQuestions } from '@/domain/models/app/forms/form-field-helpers'
import * as literalTokens from '@/domain/models/app/pages/literal-token-service'
import { recallContextOf } from './form-answer-recall'
import { withRangeStartingValues } from './form-date-time-field'
import { resolveDocumentLang } from './form-document-lang'
import { resolveAllFields, stepDescriptionsHtml, stepItems } from './form-field-resolver'
import { resolveFormStartingValues } from './form-renderer'
import { FormBodyStep } from './form-renderer-multi-step'
import { type PrefillValue } from './form-resolved-field'
import { progressLabelsOf, type StepNavLabels } from './form-step-nav-labels'
import { stepEndsPathOf, stepProgressOf } from './form-step-progress'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { FormOptionSets } from '@/domain/models/app/forms/form-option-source-service'

/**
 * Render a single step's HTML fragment for a multi-step form: a `<div class="form-step">` block
 * (title, description, fields from the draft, actions row), served by
 * `GET /api/forms/:name/steps/:stepId`, which the runtime fetches after an advance or Previous.
 *
 * `draftValues` is keyed by the field's submit identifier (`column` for table-bound, `name` for
 * standalone) and fills each field's `prefillValue`, so each input renders with its value.
 * Returns the empty string when the form is not multi-step or the step id is not registered.
 */
export interface StepFragmentState {
  /** The per-session draft, keyed by each field's submit identifier. */
  readonly draftValues: Readonly<Record<string, unknown>>
  /** The choices read from tables for this request, as the full page carries them. */
  readonly optionSets?: FormOptionSets
  /** The reader's language, as the page the step belongs to was served in. */
  readonly activeLang?: string
  /** The query string of the page the form was opened on: a `$query` prefill fills every step. */
  readonly query?: Readonly<Record<string, string>>
  /** The signed-in reader: a `$user` prefill fills every step too. */
  readonly user?: Readonly<Record<string, unknown>>
}

/** A step's navigation words, its copy box's included, as the page that holds it draws them. */
const stepNavOf = (
  form: Readonly<Form>,
  lang: string,
  languages: App['languages']
): StepNavLabels | undefined => {
  const labels = progressLabelsOf(form, lang, languages)
  return 'stepNav' in labels ? labels.stepNav : undefined
}

export function renderFormStepFragment(
  authoredApp: Readonly<App>,
  authoredForm: Readonly<Form>,
  stepId: string,
  { draftValues, optionSets = {}, activeLang, query = {}, user }: StepFragmentState
): string {
  const app = literalTokens.protectLiteralTokensInApp(authoredApp as App)
  const form = literalTokens.protectLiteralTokensDeep(authoredForm)
  const steps = form.steps ?? []
  const stepIndex = steps.findIndex((s) => s.id === stepId)
  if (stepIndex < 0) return ''
  const step = steps[stepIndex]!
  // Evaluated against the draft: a condition on an earlier step's answer applies as served.
  const resolvedFields = resolveAllFields(app as App, form as Form, activeLang, {
    conditionValues: draftValues,
    optionSets,
  })
  // The page's starting values, under every answer the visitor already gave (the draft).
  const prefillMap = withRangeStartingValues(app as App, form as Form, {
    ...resolveFormStartingValues(app as App, form as Form, {
      query,
      optionSets,
      ...(user === undefined ? {} : { user }),
    }),
    ...(draftValues as Readonly<Record<string, PrefillValue>>),
  })
  return literalTokens.releaseLiteralTokens(
    renderToString(
      <FormBodyStep
        step={step}
        stepIndex={stepIndex}
        isFirst={stepIndex === 0}
        isLast={stepEndsPathOf(form, stepId, draftValues, formTimeQuestions(form, app.tables))}
        stepFields={stepItems(resolvedFields, step.fields)}
        prefillMap={prefillMap}
        lockPrefill={false}
        descriptionHtml={stepDescriptionsHtml([step], app.languages, activeLang)[step.id] ?? ''}
        labels={stepNavOf(form, resolveDocumentLang(app.languages, activeLang), app.languages)}
        progress={stepProgressOf(form, stepId, draftValues, formTimeQuestions(form, app.tables))}
        recall={recallContextOf(form.name, resolvedFields, prefillMap)}
      />
    )
  )
}
