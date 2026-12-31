/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { IdempotencyKeyInput } from './form-idempotency-key'
import { RequiredLegend } from './form-required-legend'
import type { FormClassificationView } from './form-classification-view'
import type { ResolvedFormField } from './form-resolved-field'

/**
 * A form's classification label (`classification`), drawn before its first
 * question as a region named « Classification »: the label, then the sentence.
 * Both are written as text, never as markup. The one component every form
 * body draws it with: the form's own page, a form a page places, the
 * launcher's frame. Its classes are the base form's, already drawn by every
 * form, so a form with a label adds none.
 */
export function FormClassificationNotice(props: {
  readonly view: FormClassificationView | undefined
}): React.JSX.Element | undefined {
  const { view } = props
  if (view === undefined) return undefined
  return (
    <aside
      aria-label={view.region}
      className="col-span-full mb-4 rounded-md border px-3 py-2 text-sm"
      data-form-classification=""
    >
      <p className="font-medium">{view.label}</p>
      {view.description !== undefined && <p>{view.description}</p>}
    </aside>
  )
}

/**
 * What every form body draws first inside its `<form>`: the hidden
 * idempotency key, the form's classification label, then the legend of the
 * required mark.
 */
export function FormOpening(props: {
  readonly embedded: boolean | undefined
  readonly classification?: FormClassificationView | undefined
  readonly requiredLegend: string | undefined
  readonly fields: readonly ResolvedFormField[]
}): React.JSX.Element {
  return (
    <>
      <IdempotencyKeyInput embedded={props.embedded} />
      <FormClassificationNotice view={props.classification} />
      <RequiredLegend
        text={props.requiredLegend}
        fields={props.fields}
      />
    </>
  )
}
