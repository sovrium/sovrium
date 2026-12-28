/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement } from 'react'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { withServedAllowOrigins } from '../served-allow-origins'
import { applyCrudFieldOverrides, authorClass, formString, formUiStrings } from './crud-form-chrome'
import { controlFieldDefs } from './crud-form-control-fields'
import { renderEndpointForm } from './endpoint-form-renderer'
import { renderJsonForm } from './json-form-shell'
import type { ElementProps } from '../html-element-renderer'
import type { CrudFormRenderContext, ResolvedFieldDef } from './crud-form-types'
import type { Component } from '@/domain/models/app/pages/components'

/** The key an opening form is stamped with (`opening-form-stamp.ts`): the describing record's fields. */
export const RECORD_FIELDS_KEY = '_recordFields'

/** The fields of the describing record a form was stamped with; none on any other form. */
export const stampedRecordFields = (component: unknown): readonly ResolvedFieldDef[] => {
  const stamped = isRecord(component) ? component[RECORD_FIELDS_KEY] : undefined
  return Array.isArray(stamped) ? (stamped as readonly ResolvedFieldDef[]) : []
}

/** An endpoint form's target, as its config writes it. */
interface EndpointTarget {
  readonly url: string
  readonly method?: string
  readonly submitLabel?: string
  readonly submitVariant?: string
  readonly onSuccess?: unknown
  readonly onError?: unknown
}

/**
 * A form that opens an organisation, in an app keeping a record of each: the
 * author's fields, then the fields that record needs, drawn by the island a
 * form over its table is drawn by. What is typed in those is sent under
 * `record` (each is named `record.<field>`, as a refusal names it).
 * `undefined` for a form stamped with no such field, which is drawn as any
 * form posting to an address.
 */
function renderEndpointFormWithRecord(
  props: ElementProps,
  component: Component | undefined,
  context: CrudFormRenderContext
): ReactElement | undefined {
  const record = stampedRecordFields(component)
  const endpoint = (component as { readonly endpoint?: EndpointTarget } | undefined)?.endpoint
  if (record.length === 0 || endpoint === undefined) return undefined
  const own = applyCrudFieldOverrides(controlFieldDefs(component), undefined, context)
  const fields = [...own, ...record.map((field) => ({ ...field, name: `record.${field.name}` }))]
  const uiStrings = {
    ...formUiStrings(context),
    'organizations.open.taken': formString('organizations.open.taken', context),
  }
  const label = endpoint.submitLabel ?? formString('form.submit', context)
  const name = typeof props['aria-label'] === 'string' ? props['aria-label'] : label
  const { url, method = 'POST', submitVariant: variant, onSuccess, onError } = endpoint
  return renderJsonForm({
    props,
    islandProps: JSON.stringify({
      operation: 'endpoint',
      table: '',
      fields,
      endpoint: { url, method, onSuccess: withServedAllowOrigins(onSuccess), onError },
      buttonLabel: label,
      pendingLabel: formString('form.sending', context),
      variant,
      formName: name,
      uiStrings,
      id: props.id,
      'data-testid': props['data-testid'],
      className: authorClass(props.className),
    }),
    name,
    marks: { 'data-action-type': 'crud', 'data-action-method': 'endpoint' },
    fields,
    submit: { label, variant },
    uiStrings,
  })
}

/** A form as its page draws it: its element's props, its config, and the page it stands on. */
interface EndpointFormConfig extends CrudFormRenderContext {
  readonly props: ElementProps
  readonly component?: Component
}

/**
 * A `form.endpoint` block: a plain SSR `<form>` enhanced by the vanilla
 * runtime, or the island a record form is drawn by when it opens an organisation.
 * `undefined` for a form that posts to no address.
 */
export const renderEndpointVariant = (config: EndpointFormConfig): ReactElement | undefined => {
  const { props, component, designStyles } = config
  return (
    renderEndpointFormWithRecord(props, component, config) ??
    renderEndpointForm(props, component, designStyles, config)
  )
}
