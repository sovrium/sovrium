/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useMemo } from 'react'
import { computeFormLayoutClasses } from '@/presentation/design/form-layout-classes'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import { pressWhilePending } from '@/presentation/islands/runtime/pending-control'
import { type FieldDef, type FormRecordBinding } from '../parts/crud-form/fields'
import { FormBody } from '../parts/crud-form/layout'
import { type SaveBarState } from '../parts/crud-form/save-bar'
import { SideLabelsContext } from '../parts/crud-form/side-labels-context'
import { formString } from './form-strings'
import { submitCrudForm } from './submit-pipeline'
import { SuccessPage } from './success-page'
import { type CrudFormIslandProps, type FormState, type SubmitContext } from './types'
import { useAutoSave } from './use-auto-save'

function buildNativeFormAction(table: string, recordId: string): string {
  return `/api/tables/${encodeURIComponent(table)}/records/${encodeURIComponent(recordId)}/update`
}

/**
 * The submit, by script: the save goes through the page's write entry point
 * and the page stays where it is, every element reading the record refreshed
 * in place. The form keeps its native `method` and `action` in
 * the markup, for a reader without JavaScript, whose post the server answers
 * with a redirect as before.
 */
function buildSubmitHandler(ctx: SubmitContext): React.FormEventHandler<HTMLFormElement> {
  return (e) => {
    e.preventDefault()
    if (pressWhilePending(e)) return
    void submitCrudForm({ ...ctx, origin: e.currentTarget })
  }
}

/**
 * Whether a field holds a value other than the one the record last held (as
 * loaded, then as each save left it): a page drawn again in place waits
 * rather than erase it (`navigation/spa-nav-refresh.ts`).
 */
const unsavedMark = (
  values: Record<string, string>,
  held: Readonly<Record<string, string>> | undefined
): 'true' | undefined =>
  held !== undefined && Object.keys(values).some((name) => values[name] !== (held[name] ?? ''))
    ? 'true'
    : undefined

/**
 * The submit's words: naming what the first field holds once it holds
 * something, for a form that has such words, else the form's own, else the
 * operation's in the page language.
 */
function submitLabelOf(island: CrudFormIslandProps, values: Record<string, string>): string {
  const { namedLabel, buttonLabel, uiStrings } = island
  const typed = namedLabel && values[island.fields[0]!.name]!.trim()
  if (typed) return namedLabel.join(typed)
  if (buttonLabel !== undefined) return buttonLabel
  return island.operation === 'automation'
    ? formString(uiStrings, 'form.submit', 'Submit')
    : formString(uiStrings, 'form.update', 'Update')
}

/**
 * Renders the post-submit success page for an `onSuccess.type: 'successPage'`
 * form. Owns the `reset` callback that returns the form to its empty state.
 */
function CrudSuccessPage(props: {
  readonly island: CrudFormIslandProps
  readonly fields: readonly FieldDef[]
  readonly ctx: SubmitContext
  readonly submittedValues: Record<string, string>
}) {
  const { island, fields, ctx, submittedValues } = props
  const onReset = useCallback(() => {
    ctx.resetValues()
    ctx.setState({ isPending: false })
  }, [ctx])
  return (
    <SuccessPage
      config={island.successPage!}
      fields={fields}
      submittedValues={submittedValues}
      onReset={onReset}
      className={island.className}
      id={island.id}
      testId={island['data-testid']}
    />
  )
}

/** The form's classes: the form's finished `body` part, else its layout under the author's. */
const formClassOf = ({ formParts, className }: CrudFormIslandProps): string =>
  formParts?.body ?? resolveClasses(computeFormLayoutClasses(), className)

/** The submit's word while the form saves or its run is on its way: the action's `pendingLabel` first. */
const savingLabelOf = (island: CrudFormIslandProps): string =>
  island.pendingLabel ?? formString(island.uiStrings, 'form.saving', 'Saving…')

/** The form's accessible name: `Edit <label>` as the server resolved it, else the table. */
const formNameOf = (island: CrudFormIslandProps): string =>
  island.formName ?? `Edit ${island.table}`

/**
 * The record the form edits, as its button fields see it: a button runs
 * against the edited row and is drawn on it (the server's `_disabled` verdict,
 * its `visibleWhen`). Memoized so the field subtree does not re-render on every
 * keystroke.
 */
function useFormRecordBinding(island: CrudFormIslandProps): FormRecordBinding {
  const { table, recordId, record } = island
  return useMemo(
    () => ({
      table,
      ...(recordId === undefined ? {} : { recordId }),
      ...(record === undefined ? {} : { record }),
    }),
    [table, recordId, record]
  )
}

/**
 * Renders the `<form>` element + body for an update CRUD form. Split out
 * of `CreateUpdateForm` so the latter stays within the size/complexity caps
 * once the auto-save and success-page branches are both present.
 */
function CrudFormElement(props: {
  readonly island: CrudFormIslandProps
  readonly values: Record<string, string>
  readonly state: FormState
  readonly ctx: SubmitContext
  readonly onFieldChange: (name: string, value: string) => void
  readonly autoSave: ReturnType<typeof useAutoSave>
  readonly useNativeForm: boolean
  readonly saveBar?: SaveBarState
}) {
  const { island, values, state, ctx, onFieldChange, autoSave, useNativeForm } = props
  const { operation, table, fields, layout } = island
  const formAction = useNativeForm ? buildNativeFormAction(table, island.recordId!) : undefined
  const onSubmit = buildSubmitHandler(ctx)
  const binding = useFormRecordBinding(island)

  return (
    <form
      ref={autoSave.formRef}
      aria-label={formNameOf(island)}
      method={useNativeForm ? 'POST' : undefined}
      action={formAction}
      data-unsaved={unsavedMark(values, ctx.heldValues)}
      onSubmit={onSubmit}
      className={formClassOf(island)}
      id={island.id}
      data-testid={island['data-testid']}
      data-action-type="crud"
      data-action-method={operation}
      data-action-table={table}
      {...(autoSave.enabled && { 'data-auto-save': island.autoSave?.saveMode })}
      {...(layout && { 'data-layout': layout })}
      noValidate
    >
      <SideLabelsContext value={island.labelPlacement === 'side'}>
        <FormBody
          fields={fields}
          values={values}
          state={state}
          onFieldChange={onFieldChange}
          redirectUrl={island.redirectUrl}
          useNativeForm={useNativeForm}
          loaded={ctx.heldValues}
          submitLabel={submitLabelOf(island, values)}
          savingLabel={savingLabelOf(island)}
          variant={island.variant}
          layout={layout}
          {...(island.aside === undefined ? {} : { aside: island.aside })}
          binding={binding}
          {...(island.sections === undefined ? {} : { sections: island.sections })}
          {...(props.saveBar === undefined ? {} : { saveBar: props.saveBar })}
          uiStrings={island.uiStrings}
        />
      </SideLabelsContext>
    </form>
  )
}

/**
 * Whether an edit saves by a native POST rather than the script. Auto-save
 * persists edits in place, and a native post (a full page load) would conflict,
 * so it takes the script; so does a host that must not be navigated away from
 * (`submitInPlace`), a form that announces its save with a toast AND moves on
 * (the native post would land on the next page with the toast never shown), and
 * a form that decides its dialog (`close`): `false` keeps it open, which a
 * reload would not, and `true` closes it in place, with no page load.
 */
function postsNatively(island: CrudFormIslandProps, autoSaving: boolean): boolean {
  if (island.operation !== 'update' || !island.recordId || autoSaving) return false
  if (island.submitInPlace || island.close !== undefined) return false
  return !(island.successToast?.message !== undefined && island.redirectUrl !== undefined)
}

export function CreateUpdateForm(props: {
  readonly island: CrudFormIslandProps
  readonly values: Record<string, string>
  readonly state: FormState
  readonly ctx: SubmitContext
  readonly onFieldChange: (name: string, value: string) => void
  /** Fields changed since the form was filled — set only under `stickyActions`. */
  readonly changes?: number
  readonly onDiscard: () => void
}) {
  const { island, values, state, ctx, onFieldChange } = props
  const { fields } = island
  const autoSave = useAutoSave({ island, values, ctx, setState: ctx.setState })
  const useNativeForm = postsNatively(island, autoSave.enabled)

  // onSuccess.type: 'successPage' — replace the form with the success page once
  // the submission has succeeded. A `reset` action returns to the empty form.
  if (state.successPageShown && island.successPage) {
    return (
      <CrudSuccessPage
        island={island}
        fields={fields}
        ctx={ctx}
        submittedValues={state.successPageShown.values}
      />
    )
  }

  return (
    <CrudFormElement
      island={island}
      values={values}
      state={state}
      ctx={ctx}
      onFieldChange={onFieldChange}
      autoSave={autoSave}
      useNativeForm={useNativeForm}
      {...(props.changes === undefined
        ? {}
        : {
            saveBar: {
              changes: props.changes,
              onDiscard: props.onDiscard,
              words: island.uiStrings,
            },
          })}
    />
  )
}
