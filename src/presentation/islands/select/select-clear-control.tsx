/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computeSelectClearClasses } from '../../design/select-default-classes'
import { XMark } from '../parts/select-icons'
import { isClearShown, type ClearableValue } from './use-clearable-value'
import type { ReactElement } from 'react'

/** The clear control, once a clearable select holds a value. */
export function ClearControl({
  clear,
  label,
}: {
  readonly clear: ClearableValue
  readonly label: string | undefined
}): ReactElement | undefined {
  if (!isClearShown(clear)) return undefined
  return (
    <button
      type="button"
      aria-label={label ?? 'Clear'}
      data-slot="select-clear"
      className={computeSelectClearClasses()}
      onClick={clear?.reset}
    >
      <XMark />
    </button>
  )
}
