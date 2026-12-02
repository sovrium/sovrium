/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  computeFormGroupClasses,
  computeFormGroupLabelClasses,
  computeFormHelpTextClasses,
} from '@/presentation/design/form-layout-classes'
import { FormFieldElement } from './form-field-elements'
import { QuestionColumns } from './form-question-columns'
import { QuizLockdown, QuizPracticeGroup } from './form-quiz-controls'
import type { FormBodyShared } from './form-renderer-multi-step'

/** One field, with a practice quiz's « Check answer » when it is a graded question. */
function FlatField({
  field,
  prefillMap,
  lockPrefill,
  quizControls,
}: Pick<FormBodyShared, 'prefillMap' | 'lockPrefill' | 'quizControls'> & {
  readonly field: FormBodyShared['resolvedFields'][number]
}) {
  const element = (
    <FormFieldElement
      field={field}
      prefillValue={prefillMap[field.name]}
      lockPrefill={lockPrefill}
    />
  )
  const practice = quizControls?.practice
  return practice?.names.includes(field.name) === true ? (
    <QuizPracticeGroup
      name={field.name}
      label={field.label}
      check={practice.check}
      explanation={practice.explanation}
      width={field.width}
    >
      {element}
    </QuizPracticeGroup>
  ) : (
    element
  )
}

/**
 * Render the flat-layout `<form>` body. When `fieldGroups[]` is declared,
 * fields render under labeled section headers in declaration order; a group
 * whose `visibleWhen` is false for the values the page is served with is
 * drawn hidden (label + fields), and the runtime shows it as its rule turns.
 * Fields not listed in any group render after the grouped sections,
 * preserving source order.
 */
export function FlatFormFields({
  resolvedFields,
  fieldGroups,
  prefillMap,
  lockPrefill,
  quizControls,
}: Pick<
  FormBodyShared,
  'resolvedFields' | 'fieldGroups' | 'prefillMap' | 'lockPrefill' | 'quizControls'
>) {
  const renderField = (field: FormBodyShared['resolvedFields'][number]) => (
    <FlatField
      key={field.name}
      {...{ field, prefillMap, lockPrefill, quizControls }}
    />
  )
  // A locked quiz's controls come before its first question.
  const lockdown = quizControls?.lockdown
  const locked = lockdown === undefined ? undefined : <QuizLockdown view={lockdown} />
  const questions = (
    <FlatQuestions
      {...{ resolvedFields, fieldGroups, renderField }}
      gated={lockdown?.gatesQuestions === true}
    />
  )
  return (
    <>
      {locked}
      {questions}
    </>
  )
}

/**
 * The questions, in a box the runtime hides until « Start the quiz » when the
 * quiz is locked to the full screen: drawn by the server, so a browser
 * without scripts shows them at once. The box takes no part in the layout.
 */
function FlatQuestions({
  resolvedFields,
  fieldGroups,
  renderField,
  gated,
}: Pick<FormBodyShared, 'resolvedFields' | 'fieldGroups'> & {
  readonly renderField: (field: FormBodyShared['resolvedFields'][number]) => React.JSX.Element
  readonly gated: boolean
}) {
  const fields = <GroupedFields {...{ resolvedFields, fieldGroups, renderField }} />
  return gated ? (
    <div
      className="contents"
      data-quiz-questions=""
    >
      {fields}
    </div>
  ) : (
    fields
  )
}

/** The fields under their groups' headers, or in order without groups. */
function GroupedFields({
  resolvedFields,
  fieldGroups,
  renderField,
}: Pick<FormBodyShared, 'resolvedFields' | 'fieldGroups'> & {
  readonly renderField: (field: FormBodyShared['resolvedFields'][number]) => React.JSX.Element
}) {
  if (!fieldGroups || fieldGroups.length === 0)
    return (
      <QuestionColumns fields={resolvedFields}>{resolvedFields.map(renderField)}</QuestionColumns>
    )
  const groupedNames = new Set<string>(fieldGroups.flatMap((g) => Array.from(g.fields)))
  const ungrouped = resolvedFields.filter((f) => !groupedNames.has(f.name))
  return (
    <>
      {fieldGroups.map((group, index) => (
        <GroupSection
          key={group.label}
          {...{ group, index, resolvedFields, renderField }}
        />
      ))}
      <QuestionColumns fields={ungrouped}>{ungrouped.map(renderField)}</QuestionColumns>
    </>
  )
}

/**
 * One group's header and its questions, in their rows when one of them sets a
 * width. A conditional group's questions carry its rule (`fieldsUnderGroupRules`),
 * so it is served hidden exactly when every question of it is, and the runtime
 * turns it by its rule under `.group-<index>`.
 */
function GroupSection({
  group,
  index,
  resolvedFields,
  renderField,
}: Pick<FormBodyShared, 'resolvedFields'> & {
  readonly group: NonNullable<FormBodyShared['fieldGroups']>[number]
  readonly index: number
  readonly renderField: (field: FormBodyShared['resolvedFields'][number]) => React.JSX.Element
}) {
  const fields = group.fields
    .map((name) => resolvedFields.find((f) => f.name === name))
    .filter((f): f is FormBodyShared['resolvedFields'][number] => f !== undefined)
  const conditional = group.visibleWhen !== undefined
  const hidden = conditional && fields.every((field) => field.conditionHidden === true)
  return (
    <section
      key={group.label}
      className={`form-group ${computeFormGroupClasses()}`}
      {...(conditional ? { 'data-form-section': `.group-${index}` } : {})}
      {...(hidden ? { hidden: true, 'data-condition-hidden': 'true' } : {})}
    >
      <h2 className={`form-group-label ${computeFormGroupLabelClasses()}`}>{group.label}</h2>
      {group.description !== undefined && (
        <p className={computeFormHelpTextClasses()}>{group.description}</p>
      )}
      <QuestionColumns fields={fields}>{fields.map(renderField)}</QuestionColumns>
    </section>
  )
}
