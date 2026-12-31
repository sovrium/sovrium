/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computeFormOptionalMarkClasses } from '@/presentation/design/form-layout-classes'
import type { ReactElement } from 'react'

/**
 * The word after an optional field's label. A space before it keeps the word off
 * the label's last letter, and it is read with the field's name ("Note
 * Optional"), unlike `*`, which is hidden because the control's `aria-required`
 * says it. The `optional` part of `design.components.form` reaches it through
 * `data-form-optional-mark`; the inline runtime removes and restores it as a
 * `requiredWhen` rule turns.
 */
export function OptionalMark({ word }: { readonly word: string }): ReactElement {
  return (
    <>
      {' '}
      <span
        className={computeFormOptionalMarkClasses()}
        data-form-optional-mark=""
      >
        {word}
      </span>
    </>
  )
}
