/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { formTimeQuestions } from '@/domain/models/app/forms/form-field-helpers'
import { computeHostedFormLayoutClasses } from '@/presentation/design/form-layout-classes'
import { FormOpening } from './form-classification-notice'
import { FlatFormFields } from './form-flat-fields'
import { DescriptionText } from './form-help-text'
import { HoneypotInput } from './form-honeypot'
import { FlatFormActions } from './form-layout-keys'
import { FormBodyMultiStep, type FormBodyShared } from './form-renderer-multi-step'
import { FormBodyOneQuestion } from './form-renderer-one-question'
import { SaveForLater } from './form-save-for-later'
import { stepEndsPathOf } from './form-step-progress'
import { FormTimeLimit } from './form-time-limit'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { ReactNode } from 'react'

/** The form's questions in its layout: every step, one question at a time, or all at once. */
export function LaidOutBody({
  app,
  form,
  shared,
}: {
  readonly app: App
  readonly form: Form
  readonly shared: FormBodyShared
}): ReactNode {
  if (form.layout === 'multi-step' && form.steps && form.steps.length > 0) {
    return (
      <FormBodyMultiStep
        {...shared}
        steps={form.steps}
        endsPath={(stepId) =>
          stepEndsPathOf(form, stepId, shared.prefillMap, formTimeQuestions(form, app.tables))
        }
      />
    )
  }
  if (form.layout === 'one-question') return <FormBodyOneQuestion {...shared} />
  return <FormBodyFlat {...shared} />
}

/** Every question on one page, under the form's title and description. */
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
