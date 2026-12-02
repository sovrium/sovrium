/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { formAsksLocation } from '@/presentation/render/forms/form-place-field'
import { componentFields } from '@/presentation/render/resolve/component-rewrite'
import { someComponentInTree } from '@/presentation/render/resolve/component-template-walker'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Page } from '@/domain/models/app/pages'

/**
 * The features a page grants itself, read from the author's CONFIG: the
 * microphone and the browser's location.
 *
 * A page records when it draws a `recordAudio` form field or a live
 * `voiceInput` chat, and reads the location when it places, through a `form`
 * or `dialog` node, a form that asks one. The Permissions-Policy grants that
 * let the browser open either (`presentation/api/runtime/microphone-permission.ts`)
 * are decided HERE, by one detector, from the schema, and never by scanning
 * the rendered HTML: a record value, a rich-text body, or a query-string
 * prefill echoed into an input can put any string into the document, so a
 * marker scan would let a request-time value unlock a device on a page that
 * never declared the question.
 */

/** A device feature a page may grant to its own origin. */
export type GrantedFeature = 'microphone' | 'geolocation'

/** The features, in the order the policy lists them. */
const GRANTED_FEATURES: readonly GrantedFeature[] = ['microphone', 'geolocation']

/** True when any field of the form declares an in-browser recorder. */
export const formRecordsAudio = (form: Readonly<Form>): boolean =>
  form.fields.some(
    (field) => (field as { readonly recordAudio?: unknown }).recordAudio !== undefined
  )

/** The columns of the table a form writes to, which decide the questions a table field asks. */
const formColumns = (
  form: Readonly<Form>,
  app: Readonly<App>
): ReadonlyArray<{ readonly name: string; readonly type?: string }> =>
  app.tables?.find((table) => table.name === form.submitTo.table)?.fields ?? []

/** The features one form's page grants itself: its recorder, its location question. */
export const formGrantedFeatures = (
  form: Readonly<Form>,
  app: Readonly<App>
): readonly GrantedFeature[] => [
  ...(formRecordsAudio(form) ? (['microphone'] as const) : []),
  ...(formAsksLocation(form, formColumns(form, app)) ? (['geolocation'] as const) : []),
]

/**
 * The features one component node grants its page: a LIVE push-to-talk chat (a
 * design-system specimen never records) the microphone, a form/dialog placing
 * a `formRef` form what that form's own page grants.
 */
const componentGrantedFeatures = (
  node: Readonly<Record<string, unknown>>,
  app: Readonly<App>
): readonly GrantedFeature[] => {
  if (node['type'] === 'ai-chat') {
    const props = node['props'] as Readonly<Record<string, unknown>> | undefined
    return node['voiceInput'] !== undefined && props?.['specimen'] !== true ? ['microphone'] : []
  }
  if (node['type'] !== 'form' && node['type'] !== 'dialog') return []
  const ref = node['formRef']
  if (typeof ref !== 'string') return []
  const form = (app.forms ?? []).find((candidate) => candidate.name === ref)
  return form === undefined ? [] : formGrantedFeatures(form, app)
}

/**
 * The features the page that matched the request grants itself, from anywhere
 * in its tree, reference-expanded through `app.components` — the same walk the
 * island runtime detection uses, so a question that can hydrate is a question
 * that is granted. No matched page (the default homepage, a 404) grants none.
 */
export const pageGrantedFeatures = (
  page: Readonly<Page> | undefined,
  app: Readonly<App>
): readonly GrantedFeature[] =>
  page === undefined
    ? []
    : GRANTED_FEATURES.filter((feature) =>
        someComponentInTree(page.components, app.components, (node) =>
          componentGrantedFeatures(componentFields(node), app).includes(feature)
        )
      )

/** True when the page that matched the request draws a recorder anywhere in its tree. */
export const pageCapturesMicrophone = (
  page: Readonly<Page> | undefined,
  app: Readonly<App>
): boolean => pageGrantedFeatures(page, app).includes('microphone')
