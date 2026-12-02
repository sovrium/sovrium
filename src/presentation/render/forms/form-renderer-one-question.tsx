/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One-question-at-a-time body rendering.
 *
 * Typeform-style layout. The SSR HTML emits ALL
 * questions up front, each wrapped in a `<div class="form-question">`
 * with `data-question-index` and `hidden` (except question 0). The
 * inline runtime (form-runtime-one-question.ts) toggles visibility on
 * keyboard / click navigation, leaving the form values in the DOM the
 * whole time so Previous trivially preserves them.
 *
 * Why not server-mediated step nav (like the multi-step layout): the
 * Typeform UX targets sub-250ms transitions between questions; a server
 * round-trip per question would feel sluggish. And every question shares
 * one `<form>` element so the final summary submit captures every field
 * value with one POST.
 *
 * The renderer also rewrites `inputElement` from `'select'` to `'radio'`
 * for standalone fields with options. The one-question runtime is built
 * around per-option labels (`page.getByLabel('Engineer')`) and
 * auto-advance after a `change` event — a `<select>` dropdown does not
 * surface stable per-option labels, and the change-event timing on a
 * native select feels off compared to clickable radio cards.
 *
 * The progress bar lives OUTSIDE the form so the runtime can update it
 * without scoping queries through the form root. The Previous button
 * lives outside the form for the same reason. The summary screen sits
 * INSIDE the form so its `<button type="submit">` natively triggers the
 * form's submit event.
 *
 * Sliced out of `form-renderer.tsx` so the parent file stays under the
 * project's max-lines cap; mirrors the same pattern used by
 * `form-runtime-one-question.ts` for the inline runtime fragment.
 */

import {
  buttonSlotAttributes,
  computeButtonDefaultClasses,
} from '@/presentation/design/button-default-classes'
import { FormOpening } from './form-classification-notice'
import { FormFieldElement } from './form-field-elements'
import { attachSectionsToNextField, type FieldWithSections } from './form-field-resolver'
import { DescriptionText } from './form-help-text'
import { ChecklistQuestion } from './form-one-question-checklist'
import {
  isChecklistQuestion,
  keepsOwnControl,
  movesOnByItself,
  prefillValuesOf,
  rewriteSelectAsRadio,
} from './form-one-question-fields'
import { DesignedRadioQuestion } from './form-one-question-radio'
import {
  FormProgressBar,
  FormSummaryScreen,
  PreviousButton,
  type OneQuestionLabels,
} from './form-one-question-screens'
import {
  prefillValueToString,
  type PrefillValue,
  type ResolvedFormField,
} from './form-resolved-field'
import { SaveForLater } from './form-save-for-later'
import { ENGLISH_ONE_QUESTION_LABELS } from './form-step-nav-labels'
import { FormTimeLimit } from './form-time-limit'
import type { FormClassificationView } from './form-classification-view'
import type { SaveForLaterLabels } from './form-save-for-later-labels'
import type { FormTimeLimitView } from './form-time-limit-view'

interface OneQuestionBodyProps {
  /** The form's classification label, worded; absent on an unlabelled form. */
  readonly classification?: FormClassificationView | undefined
  readonly title: string
  /** The description as sanitized inline HTML (`renderInlineMarkdown`); `''` for none. */
  readonly descriptionHtml: string
  readonly formAttributes: Readonly<Record<string, string>>
  readonly resolvedFields: ReadonlyArray<ResolvedFormField>
  readonly prefillMap: Readonly<Record<string, PrefillValue>>
  readonly lockPrefill: boolean
  /** P8: heading tag for the form title. Defaults to `'h1'`. */
  readonly titleAs?: 'h1' | 'h2' | 'h3'
  /** Drawn inside a host page: the form's script mints its idempotency key. */
  readonly embedded?: boolean
  /** The legend explaining the asterisk, in the page language. */
  readonly requiredLegend?: string
  /** The summary screen's heading, in the page language. */
  readonly reviewAnswersLabel?: string
  /** The summary's send button: `display.submitLabel`, else the default word, in the page language. */
  readonly submitLabel?: string
  /** "Save and continue later", worded; absent when not offered. */
  readonly saveForLater?: SaveForLaterLabels
  /** The question index a resumed draft reopens at; the first one when absent. */
  readonly resumeStep?: string
  /** Previous, the progress bar's name and its `Question {current} of {total}`, in the page language. */
  readonly oneQuestionLabels?: OneQuestionLabels
  /** A timed form's time-limit block, worded. */
  readonly timeLimit?: FormTimeLimitView
  /** An untimed form's estimate of how long it takes, under its title. */
  readonly duration?: string
}

function FormQuestionWrapper({
  field,
  sections,
  index,
  activeIndex,
  prefillMap,
  lockPrefill,
}: {
  readonly field: ResolvedFormField
  /** The sections declared just before this question, drawn on its screen. */
  readonly sections: ReadonlyArray<ResolvedFormField>
  readonly index: number
  /** The question drawn on screen: the first, or the one a resumed draft reopens at. */
  readonly activeIndex: number
  readonly prefillMap: Readonly<Record<string, PrefillValue>>
  readonly lockPrefill: boolean
}) {
  const isActive = index === activeIndex
  return (
    <div
      className="form-question"
      data-question-index={String(index)}
      {...(isActive ? { 'data-question-active': 'true' } : { hidden: true })}
    >
      {sections.map((section) => (
        <FormFieldElement
          key={section.name}
          field={section}
          prefillValue={undefined}
          lockPrefill={false}
        />
      ))}
      <QuestionControl
        field={field}
        prefillValue={prefillMap[field.name]}
        lockPrefill={lockPrefill}
      />
      {!movesOnByItself(field) && (
        // OK in every language: the layout's convention, read at a glance.
        <button
          {...buttonSlotAttributes()}
          type="button"
          data-component-type="button"
          className={`form-question-ok ${computeButtonDefaultClasses()}`}
          data-question-ok="true"
        >
          OK
        </button>
      )}
    </div>
  )
}

/**
 * A question's control: a choice as the design system's radio group, every
 * other control as the form draws it everywhere. A choice whose prefill is
 * locked stays the hidden input that carries it.
 */
function QuestionControl({
  field,
  prefillValue,
  lockPrefill,
}: {
  readonly field: ResolvedFormField
  readonly prefillValue: PrefillValue | undefined
  readonly lockPrefill: boolean
}) {
  const ownControl = keepsOwnControl(field, prefillValue, lockPrefill)
  if (isChecklistQuestion(field) && !field.hidden && !ownControl) {
    return (
      <ChecklistQuestion
        field={field}
        defaultValues={prefillValuesOf(prefillValue)}
      />
    )
  }
  // A choice with options offered on a condition keeps the form's radios,
  // which hide and disable an option withdrawn as the answers change.
  const conditioned = field.optionsWithdrawn !== undefined
  if (field.inputElement !== 'radio' || field.hidden || ownControl || conditioned) {
    return (
      <FormFieldElement
        field={field}
        prefillValue={prefillValue}
        lockPrefill={lockPrefill}
      />
    )
  }
  return (
    <DesignedRadioQuestion
      field={field}
      defaultValue={prefillValue === undefined ? undefined : prefillValueToString(prefillValue)}
    />
  )
}

/** Every question, the active one shown, then the hidden fields whose defaults still post. */
function OneQuestionList(props: {
  readonly transformedVisible: ReadonlyArray<FieldWithSections>
  readonly hiddenFields: ReadonlyArray<ResolvedFormField>
  readonly activeIndex: number
  readonly prefillMap: Readonly<Record<string, PrefillValue>>
  readonly lockPrefill: boolean
}) {
  const { prefillMap, lockPrefill } = props
  return (
    <>
      {props.transformedVisible.map(({ field, sections }, index) => (
        <FormQuestionWrapper
          key={field.name}
          field={field}
          sections={sections}
          index={index}
          activeIndex={props.activeIndex}
          prefillMap={prefillMap}
          lockPrefill={lockPrefill}
        />
      ))}
      {props.hiddenFields.map((field) => (
        <FormFieldElement
          key={field.name}
          field={field}
          prefillValue={prefillMap[field.name]}
          lockPrefill={lockPrefill}
        />
      ))}
    </>
  )
}

function OneQuestionForm({
  formAttributes,
  transformedVisible,
  hiddenFields,
  prefillMap,
  lockPrefill,
  reviewAnswersLabel = 'Review your answers',
  resume,
  ...opening
}: {
  /** The form's classification label, worded; absent on an unlabelled form. */
  readonly classification?: FormClassificationView | undefined
  /** Where a resumed draft reopens, and the save action when offered. */
  readonly resume: {
    readonly activeIndex: number
    readonly resumed: boolean
    readonly saveForLater: SaveForLaterLabels | undefined
    /** The words of the copy box on the summary, when the form offers a copy. */
    readonly answerCopy?: string | undefined
    /** The summary's send button, worded. */
    readonly submitLabel?: string | undefined
  }
  readonly formAttributes: Readonly<Record<string, string>>
  readonly transformedVisible: ReadonlyArray<FieldWithSections>
  readonly hiddenFields: ReadonlyArray<ResolvedFormField>
  readonly prefillMap: Readonly<Record<string, PrefillValue>>
  readonly lockPrefill: boolean
  readonly embedded: boolean | undefined
  readonly requiredLegend: string | undefined
  readonly reviewAnswersLabel: string | undefined
}) {
  return (
    <form
      {...formAttributes}
      data-layout="one-question"
      {...(resume.resumed ? { 'data-resume-question': String(resume.activeIndex) } : {})}
    >
      <FormOpening
        {...opening}
        fields={transformedVisible.map((group) => group.field)}
      />
      <OneQuestionList
        transformedVisible={transformedVisible}
        hiddenFields={hiddenFields}
        activeIndex={resume.activeIndex}
        prefillMap={prefillMap}
        lockPrefill={lockPrefill}
      />
      {/* Summary screen is rendered INSIDE the form so its send button
          triggers the form's submit event, read by the runtime's one submit path. */}
      <FormSummaryScreen
        resolvedFields={transformedVisible.map((group) => group.field)}
        heading={reviewAnswersLabel}
        {...{ answerCopy: resume.answerCopy, submitLabel: resume.submitLabel }}
      />
      {resume.saveForLater !== undefined && (
        <SaveForLater
          formName={formAttributes['data-form-name'] ?? ''}
          labels={resume.saveForLater}
        />
      )}
    </form>
  )
}

/**
 * The one-question-at-a-time body (`layout: one-question`).
 *
 * @cssPart form:one-question
 */
export function FormBodyOneQuestion({
  title,
  descriptionHtml,
  formAttributes,
  resolvedFields,
  prefillMap,
  lockPrefill,
  titleAs = 'h1',
  embedded,
  requiredLegend,
  reviewAnswersLabel,
  saveForLater,
  resumeStep,
  submitLabel,
  oneQuestionLabels = ENGLISH_ONE_QUESTION_LABELS,
  timeLimit,
  duration,
  classification,
}: OneQuestionBodyProps) {
  const TitleTag = titleAs
  // Filter out hidden fields from the question count — they render
  // server-side defaults at submission time and never count as a
  // "screen" in the Typeform flow.
  const visibleFields = resolvedFields.filter((f) => !f.hidden)
  // A section is not a question: it is drawn on the screen of the question
  // declared after it, and counts neither as a screen nor in the summary.
  const transformedVisible = attachSectionsToNextField(rewriteSelectAsRadio(visibleFields))
  const totalQuestions = transformedVisible.length
  const resumeAt = resumeStep === undefined ? 0 : Number(resumeStep)
  const resume = {
    activeIndex: resumeAt < totalQuestions ? resumeAt : 0,
    resumed: resumeStep !== undefined && resumeAt < totalQuestions,
    saveForLater,
    ...{ answerCopy: oneQuestionLabels.answerCopy, submitLabel },
  }
  return (
    <>
      {title !== '' && <TitleTag className="form-title">{title}</TitleTag>}
      <DescriptionText
        html={descriptionHtml}
        className="form-description"
      />
      <FormTimeLimit {...{ view: timeLimit, duration }} />
      <FormProgressBar
        totalQuestions={totalQuestions}
        current={resume.activeIndex + 1}
        labels={oneQuestionLabels}
      />
      <OneQuestionForm
        formAttributes={formAttributes}
        transformedVisible={transformedVisible}
        hiddenFields={resolvedFields.filter((f) => f.hidden)}
        prefillMap={prefillMap}
        lockPrefill={lockPrefill}
        {...{ embedded, requiredLegend, classification }}
        reviewAnswersLabel={reviewAnswersLabel}
        resume={resume}
      />
      <PreviousButton
        label={oneQuestionLabels.previous}
        disabled={!resume.resumed || resume.activeIndex === 0}
      />
    </>
  )
}
