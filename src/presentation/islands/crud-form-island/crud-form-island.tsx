/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useMemo } from 'react'
import { DeleteView } from '../parts/crud-delete-view'
import { FormPartsContext, withInputClasses } from '../parts/crud-form/form-part-context'
import { CreateUpdateForm } from './create-update-form'
import { formString } from './form-strings'
import { useCrudFormState } from './state'
import { submitCrudForm } from './submit-pipeline'
import { type CrudFormIslandProps } from './types'

/** How many fields hold a value other than the one the form was filled with. */
const countChanges = (filled: Record<string, string>, values: Record<string, string>): number =>
  Object.keys({ ...filled, ...values }).filter(
    (name) => (filled[name] ?? '') !== (values[name] ?? '')
  ).length

/** The island's props with each field carrying its control's finished classes. */
const useFieldsWithParts = (props: CrudFormIslandProps): CrudFormIslandProps =>
  useMemo(
    () => ({ ...props, fields: withInputClasses(props.fields, props.formParts?.inputs) }),
    [props]
  )

export default function CrudFormIsland(raw: CrudFormIslandProps) {
  const props = useFieldsWithParts(raw)
  const { values, filled, state, ctx, handleFieldChange, discardChanges } = useCrudFormState(props)

  const onDelete = useCallback(() => {
    void submitCrudForm(ctx)
  }, [ctx])

  if (props.operation === 'delete') {
    return (
      <DeleteView
        confirm={props.confirm}
        confirmMessage={props.confirmMessage}
        confirmGate={props.confirmGate}
        confirmCancelLabel={props.confirmCancelLabel}
        buttonLabel={props.buttonLabel}
        state={state}
        onSubmit={onDelete}
        table={props.table}
        recordId={props.recordId}
        redirectUrl={props.redirectUrl}
        className={props.className}
        id={props.id}
        testId={props['data-testid']}
        uiStrings={props.uiStrings}
        pendingLabel={
          props.pendingLabel ?? formString(props.uiStrings, 'form.deleting', 'Deleting…')
        }
      />
    )
  }

  return (
    <FormPartsContext value={props.formParts}>
      <CreateUpdateForm
        island={props}
        values={values}
        state={state}
        ctx={ctx}
        onFieldChange={handleFieldChange}
        changes={props.stickyActions === true ? countChanges(filled, values) : undefined}
        onDiscard={discardChanges}
      />
    </FormPartsContext>
  )
}
