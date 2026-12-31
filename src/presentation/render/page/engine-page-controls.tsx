/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only controls of the
   documents the engine draws on their own, beside the button recipe a link shares. */

import {
  buttonSlotAttributes,
  computeButtonDefaultClasses,
} from '@/presentation/design/button-default-classes'
import * as classes from '@/presentation/design/engine-page-default-classes'
import {
  FIELD_LABEL_PLAIN,
  FIELD_STACK_PLAIN,
  computeFieldErrorClasses,
} from '@/presentation/design/field-default-classes'
import { computeInputDefaultClasses } from '@/presentation/design/input-default-classes'
import { resolveComponentClasses } from '@/presentation/design/resolve-component-classes'
import type { App } from '@/domain/models/app'
import type { InputHTMLAttributes, ReactElement } from 'react'

/** How an action of the page is drawn: the app's own button, as wide as its place. */
export const buttonLook = ({ design }: App, variant: 'default' | 'outline') => ({
  ...buttonSlotAttributes(),
  className: resolveComponentClasses({
    design,
    type: 'button',
    variant,
    defaults: computeButtonDefaultClasses({ variant }),
    author: classes.ENGINE_PAGE_ACTION,
  }),
})

/** A field, and under it, where one may be refused, the place saying why. */
export function EnginePageField({
  app: { design },
  id,
  label,
  refusalId,
  input,
}: {
  readonly app: App
  /** Its id, and the name it is sent under. */
  readonly id: string
  readonly label: string
  readonly refusalId?: string | undefined
  readonly input: Readonly<InputHTMLAttributes<HTMLInputElement>>
}): ReactElement {
  const look = (part: 'label' | 'input' | 'error', defaults: string, author?: string) =>
    resolveComponentClasses({ design, type: 'form', part, defaults, author })
  return (
    <div className={FIELD_STACK_PLAIN}>
      <label
        htmlFor={id}
        className={look('label', FIELD_LABEL_PLAIN)}
      >
        {label}
      </label>
      <input
        {...input}
        id={id}
        name={id}
        className={look('input', computeInputDefaultClasses())}
      />
      {refusalId !== undefined && (
        <p
          id={refusalId}
          role="alert"
          className={look('error', computeFieldErrorClasses(), classes.ENGINE_PAGE_FIELD_REFUSAL)}
        />
      )}
    </div>
  )
}
