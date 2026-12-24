/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Multi-step form body rendering, sliced out of `form-renderer.tsx`.
 *
 * The initial GET `/forms/:name` lands on step 1. Only that step's fields
 * appear in the SSR HTML — the renderer does NOT inline the remaining steps'
 * inputs. Subsequent steps are fetched on demand by the
 * inline runtime via `GET /api/forms/:name/steps/:stepId`.
 *
 * `FormBodyStep` is exported because the step-fragment renderer in
 * `form-renderer.tsx` reuses it to serialise a single step on demand.
 */

import {
  computeButtonDefaultClasses,
  buttonSlotAttributes,
} from '@/presentation/design/button-default-classes'
import { computeHostedFormLayoutClasses } from '@/presentation/design/form-layout-classes'
import { AnswerCopyBox } from './form-answer-copy-box'
import { RecallText, recallContextOf } from './form-answer-recall'
import { FormOpening } from './form-classification-notice'
import { FormFieldElement } from './form-field-elements'
import { stepItems, type resolveAllFields } from './form-field-resolver'
import { DescriptionText } from './form-help-text'
import { HoneypotInput } from './form-honeypot'
import { QuestionColumns } from './form-question-columns'
import { questionNumbersFromOf } from './form-question-numbers'
import { type PrefillValue, type RecallContext } from './form-resolved-field'
import { StepFormExtras } from './form-step-extras'
import { resolveStepNavLabels, type StepNavLabels } from './form-step-nav-labels'
import { FormStepProgress } from './form-step-progress-line'
import { FormTimeLimit } from './form-time-limit'
import type { FormClassificationView } from './form-classification-view'
import type { FormLayoutKeys } from './form-layout-keys'
import type { OneQuestionLabels } from './form-one-question-screens'
import type { QuizControlsView } from './form-quiz-controls'
import type { SaveForLaterLabels } from './form-save-for-later-labels'
import type { StepProgress } from './form-step-progress'
import type { FormTimeLimitView } from './form-time-limit-view'
import type { Form } from '@/domain/models/app/forms'

/**
 * Shared layout props for a form body. Re-declared here (rather than imported
 * from `form-renderer.tsx`) to avoid a circular module dependency.
 */
export interface FormBodyShared {
  /** An answer an email's link gave the first question, carried while its step is not drawn. */
  readonly carried?: { readonly name: string; readonly value: string }
  /** A quiz's « Check answer » and locked-mode controls; absent on any other form. */
  readonly quizControls?: QuizControlsView
  /** A timed form's time-limit block, worded; absent on an untimed form. */
  readonly timeLimit?: FormTimeLimitView
  /** The form's classification label, worded; absent on an unlabelled form. */
  readonly classification?: FormClassificationView
  /** « Takes about 6 minutes », an untimed form's estimate under its title; absent when none. */
  readonly duration?: string
  /** A one-question form's Previous and progress bar words, in the page language. */
  readonly oneQuestionLabels?: OneQuestionLabels
  /** "Save and continue later" beside the submit, worded; absent when not offered. */
  readonly saveForLater?: SaveForLaterLabels
  /** The step (or question index) a resumed draft reopens at; the first one when absent. */
  readonly resumeStep?: string
  /** Whether no step follows a step on the path the starting answers take. */
  readonly endsPath?: (stepId: string) => boolean
  /** The form title; `''` when the host draws its own heading (a dialog) — then no title is drawn. */
  readonly title: string
  /** The form description as sanitized inline HTML (`renderInlineMarkdown`); `''` for none. */
  readonly descriptionHtml: string
  /**
   * Each step's description, translated then rendered as sanitized inline
   * HTML, keyed by step id. A step missing from it shows no description.
   */
  readonly stepDescriptionsHtml?: Readonly<Record<string, string>>
  readonly submitLabel: string
  readonly formAttributes: Readonly<Record<string, string>>
  readonly resolvedFields: ReturnType<typeof resolveAllFields>
  readonly prefillMap: Readonly<Record<string, PrefillValue>>
  readonly lockPrefill: boolean
  /**
   * P8: heading tag for the `form-title` element (`<h1|h2|h3>`). Defaults to
   * `'h1'`; an embedded formRef can opt into `'h2'`/`'h3'` via
   * `props.headingLevel` so it doesn't create a second page <h1>. All three
   * body layouts (flat / multi-step / one-question) honor it.
   */
  readonly titleAs?: 'h1' | 'h2' | 'h3'
  /**
   * Single-page section dividers. Only consumed by the flat layout; the
   * multi-step and one-question bodies ignore it. Each visible group renders
   * a labeled header above its fields in declaration order.
   */
  readonly fieldGroups?: NonNullable<Form['fieldGroups']>
  /** The page form's layout keys on a hosted form: labels beside controls, a sticky submit bar. */
  readonly layoutKeys?: FormLayoutKeys
  /**
   * Whether this body is rendered EMBEDDED inside a host page / dialog (via
   * `renderEmbeddedFormBody`) rather than as the standalone `.form-page` shell.
   * The flat layout uses it to (1) give the title→description header a real
   * positive gap (the standalone shell's `.form-page`-scoped `-mt-3` does not
   * reach an embedded body) and (2) end-align the submit button (bottom-right)
   * instead of the standalone left alignment. Defaults to `false` (standalone).
   */
  readonly embedded?: boolean
  /**
   * The label of a Cancel drawn beside the submit, already translated. Set by
   * a dialog hosting the form (`expandDialogFormRef`): the button carries
   * `data-dialog-cancel` and the dialog island closes on it. Absent, the form
   * offers its submit alone.
   */
  readonly cancelLabel?: string
  /** The step navigation's words in the page language; English when absent. */
  readonly stepNav?: StepNavLabels
  /** The legend explaining the asterisk, in the page language (`form.requiredLegend`). */
  readonly requiredLegend?: string
  /** The word after each optional field's label (`form.optional`), when the form marks those. */
  readonly optionalWord?: string
  /** A one-question form's summary heading, in the page language (`form.reviewAnswers`). */
  readonly reviewAnswersLabel?: string
}

const ENGLISH_STEP_NAV = resolveStepNavLabels(undefined, undefined)

/**
 * The way on, at the right edge of the step's actions row: `ms-auto` pushes it
 * there whether or not a way back sits on the left.
 */
const WAY_ON_CLASS = 'ms-auto'

/**
 * One actions row under the step's fields: the way back on the left, the way
 * on at the right edge. On the last step the runtime moves the form's submit
 * into this row, so Previous and the final submit share it too.
 */
function FormStepNav({
  isFirst,
  isLast,
  labels,
}: {
  readonly isFirst: boolean
  readonly isLast: boolean
  readonly labels: StepNavLabels
}) {
  return (
    <div className="form-step-nav mt-1 flex flex-wrap items-center gap-2">
      {!isFirst && (
        <button
          {...buttonSlotAttributes()}
          type="button"
          data-component-type="button"
          className={`step-previous ${computeButtonDefaultClasses({ variant: 'secondary' })}`}
        >
          {labels.previous}
        </button>
      )}
      {/* Drawn hidden on the last step: an answer that makes a step follow brings it back. */}
      <button
        {...buttonSlotAttributes()}
        type="button"
        data-component-type="button"
        className={`step-next ${WAY_ON_CLASS} ${computeButtonDefaultClasses()}`}
        {...(isLast ? { hidden: true } : {})}
      >
        {labels.next}
      </button>
    </div>
  )
}

/** Where a numbered step counts its questions from, for the runtime that renumbers it. */
const numbersFromAttribute = (
  stepFields: ReturnType<typeof resolveAllFields>
): { readonly 'data-question-numbers-from'?: number } => {
  const from = questionNumbersFromOf(stepFields)
  return from === undefined ? {} : { 'data-question-numbers-from': from }
}

/** A step's title and description, each answer they recall printed as served. */
function StepHeading({
  title,
  descriptionHtml,
  recall,
}: {
  readonly title: string | undefined
  readonly descriptionHtml: string
  readonly recall: RecallContext | undefined
}) {
  return (
    <>
      {title && (
        <h2 className="step-title">
          <RecallText
            text={title}
            recall={recall}
          />
        </h2>
      )}
      <DescriptionText
        html={descriptionHtml}
        className="step-description"
        recall={recall}
      />
    </>
  )
}

export function FormBodyStep({
  step,
  stepIndex,
  isFirst,
  isLast,
  stepFields,
  prefillMap,
  lockPrefill,
  descriptionHtml,
  labels = ENGLISH_STEP_NAV,
  progress,
  recall,
}: {
  readonly step: NonNullable<Form['steps']>[number]
  readonly stepIndex: number
  readonly isFirst: boolean
  readonly isLast: boolean
  readonly stepFields: ReturnType<typeof resolveAllFields>
  readonly prefillMap: Readonly<Record<string, PrefillValue>>
  readonly lockPrefill: boolean
  /** The step description, translated and rendered (`renderInlineMarkdown`); `''` for none. */
  readonly descriptionHtml: string
  readonly labels?: StepNavLabels
  /** Where the step stands on the respondent's path; the runtime writes it into the progress line. */
  readonly progress?: StepProgress
  /** The answers the step's title and description recall (`{{name}}`), as served. */
  readonly recall?: RecallContext
}) {
  return (
    <div
      className="form-step flex flex-col gap-3.5"
      data-step={step.id}
      data-step-index={stepIndex}
      data-step-active="true"
      {...(progress === undefined
        ? {}
        : { 'data-step-position': progress.position, 'data-step-total': progress.total })}
      {...numbersFromAttribute(stepFields)}
    >
      <StepHeading
        title={step.title}
        descriptionHtml={descriptionHtml}
        recall={recall}
      />
      <QuestionColumns fields={stepFields}>
        {stepFields.map((field) => (
          <FormFieldElement
            key={field.name}
            field={field}
            prefillValue={prefillMap[field.name]}
            lockPrefill={lockPrefill}
          />
        ))}
      </QuestionColumns>
      {isLast && <AnswerCopyBox label={labels.answerCopy} />}
      <FormStepNav
        isFirst={isFirst}
        isLast={isLast}
        labels={labels}
      />
    </div>
  )
}

interface MultiStepFormProps extends FormBodyShared {
  readonly activeStep: NonNullable<Form['steps']>[number]
  readonly activeIndex: number
  readonly isLast: boolean
}

/**
 * One form element, holding the honeypot once (not per step): the last step's
 * submit posts it. The submit stays in the markup, hidden until the last step,
 * where the runtime moves it into that step's actions row.
 */
function MultiStepFormElement({
  submitLabel,
  formAttributes,
  resolvedFields,
  prefillMap,
  lockPrefill,
  activeStep,
  activeIndex,
  isLast,
  stepDescriptionsHtml,
  embedded,
  stepNav = ENGLISH_STEP_NAV,
  layoutKeys,
  requiredLegend,
  saveForLater,
  carried,
  classification,
}: MultiStepFormProps) {
  return (
    <form
      className={computeHostedFormLayoutClasses(layoutKeys?.labelPlacement)}
      {...formAttributes}
      data-layout="multi-step"
      data-active-step={activeStep.id}
    >
      <HoneypotInput />
      <FormOpening
        {...{ embedded, classification, requiredLegend }}
        fields={resolvedFields}
      />
      <FormBodyStep
        step={activeStep}
        stepIndex={activeIndex}
        isFirst={activeIndex === 0}
        isLast={isLast}
        stepFields={stepItems(resolvedFields, activeStep.fields)}
        prefillMap={prefillMap}
        lockPrefill={lockPrefill}
        descriptionHtml={stepDescriptionsHtml?.[activeStep.id] ?? ''}
        labels={stepNav}
        recall={recallContextOf(formAttributes['data-form-name'] ?? '', resolvedFields, prefillMap)}
      />
      <button
        {...buttonSlotAttributes()}
        type="submit"
        data-component-type="button"
        className={`${WAY_ON_CLASS} ${computeButtonDefaultClasses()}`}
        {...{ 'data-form-send': '', ...(isLast ? {} : { hidden: true }) }}
      >
        {submitLabel}
      </button>
      <StepFormExtras
        formName={formAttributes['data-form-name'] ?? ''}
        saveForLater={saveForLater}
        carried={carried}
      />
    </form>
  )
}

/**
 * The multi-step body: a form with `steps` or `fieldGroups` drawn as pages.
 *
 * @cssPart form:multi-step
 */
export function FormBodyMultiStep(
  props: FormBodyShared & { readonly steps: NonNullable<Form['steps']> }
) {
  const { title, descriptionHtml, steps, titleAs = 'h1' } = props
  const TitleTag = titleAs
  // A resumed draft reopens at the step it was saved on.
  const activeIndex = Math.max(
    0,
    steps.findIndex((step) => step.id === props.resumeStep)
  )
  const activeStep = steps[activeIndex]
  if (activeStep === undefined) {
    return (
      <>
        {title !== '' && <TitleTag className="form-title">{title}</TitleTag>}
        <DescriptionText
          html={descriptionHtml}
          className="form-description"
        />
      </>
    )
  }
  return (
    <>
      {title !== '' && <TitleTag className="form-title">{title}</TitleTag>}
      <DescriptionText
        html={descriptionHtml}
        className="form-description"
      />
      <FormTimeLimit
        view={props.timeLimit}
        duration={props.duration}
      />
      <FormStepProgress
        current={activeIndex + 1}
        totalVisible={steps.length}
        labels={props.stepNav ?? ENGLISH_STEP_NAV}
      />
      <MultiStepFormElement
        {...props}
        activeStep={activeStep}
        activeIndex={activeIndex}
        isLast={props.endsPath?.(activeStep.id) ?? activeIndex === steps.length - 1}
      />
    </>
  )
}
