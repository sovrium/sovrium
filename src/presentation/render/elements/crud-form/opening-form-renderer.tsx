/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement } from 'react'
import {
  buttonSlotAttributes,
  computeButtonDefaultClasses,
} from '../../../design/button-default-classes'
import {
  applyCrudFieldOverrides,
  formNames,
  formString,
  formUiStrings,
  hostProps,
} from './crud-form-chrome'
import { buildResolvedFieldDefs } from './crud-form-field-resolver'
import { renderSkeletonField } from './crud-form-skeleton'
import { crudFormParts } from './island-form-parts'
import type { ElementProps } from '../html-element-renderer'
import type { CrudFormRenderContext, ResolvedFieldDef } from './crud-form-types'
import type { Buckets } from '@/domain/models/app/buckets'
import type { Component } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'

/**
 * The form that opens an organisation, on the page the engine draws for it:
 * the record form of the table describing organisations, the organisation's
 * own name asked first. The island posts both to `/api/organizations`
 * (`islands/crud-form-island/open-organization.ts`).
 */

/** The engine's own action, which no configuration can write: the schema has no such type. */
export interface OpeningFormAction {
  readonly type: 'openOrganization'
  /** The table describing organisations; absent, only the name is asked. */
  readonly table?: string
  readonly onSuccess: { readonly navigate: string }
}

/** The name's own key among the form's values: a table's field starts with a letter. */
const NAME_FIELD = '_organization'

const nameFieldOf = (context: CrudFormRenderContext): ResolvedFieldDef => ({
  name: NAME_FIELD,
  type: 'single-line-text',
  required: true,
  displayLabel: formString('organizations.open.name', context),
  description: formString('organizations.open.nameHelp', context),
  autocomplete: 'organization',
})

interface OpeningFormSource {
  readonly tables?: Tables | undefined
  readonly component?: Component | undefined
  readonly buckets?: Buckets | undefined
}

/** The fields of the describing table the page asks for: none when the app names no table. */
const recordFieldsOf = (
  { table }: OpeningFormAction,
  { tables, component, buckets }: OpeningFormSource,
  context: CrudFormRenderContext
): readonly ResolvedFieldDef[] =>
  table === undefined
    ? []
    : applyCrudFieldOverrides(
        buildResolvedFieldDefs(tables, table, component, buckets),
        undefined,
        context
      )

/**
 * Drawn until the island takes over: the organisation is opened over JSON only,
 * so the button waits for it, and the form posts, never GETs.
 */
export function renderOpeningForm(
  props: ElementProps,
  action: OpeningFormAction,
  source: OpeningFormSource,
  context: CrudFormRenderContext
): ReactElement {
  const title = formString('organizations.open.title', context)
  const buttonLabel = formString('organizations.open.submitEmpty', context)
  const className = typeof props.className === 'string' ? props.className : undefined
  const { fields, formParts } = crudFormParts(
    [nameFieldOf(context), ...recordFieldsOf(action, source, context)],
    context.designStyles,
    className
  )
  const uiStrings = {
    ...formUiStrings(context),
    'organizations.open.limit': formString('organizations.open.limit', context),
    'organizations.open.taken': formString('organizations.open.taken', context),
  }
  const islandProps = JSON.stringify({
    operation: 'open',
    fields,
    redirectUrl: action.onSuccess.navigate,
    buttonLabel,
    namedLabel: formString('organizations.open.submit', context).split('{organization}'),
    formName: title,
    uiStrings,
    formParts,
    id: props.id,
    className,
  })
  return (
    <div
      {...hostProps(props)}
      data-island="crud-form"
      data-island-props={islandProps}
    >
      <form
        aria-label={title}
        {...formNames(props, formParts?.body)}
        method="post"
        noValidate
      >
        {fields.map((field) => renderSkeletonField(field, uiStrings))}
        <button
          type="submit"
          disabled
          {...buttonSlotAttributes()}
          className={formParts?.submit ?? computeButtonDefaultClasses()}
        >
          {buttonLabel}
        </button>
      </form>
    </div>
  )
}
