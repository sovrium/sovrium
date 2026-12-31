/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useMemo, useState } from 'react'
import { cn } from '@/presentation/design/class-merge'
import { computeSelectTriggerClearRoomClasses } from '../../design/select-default-classes'

/** A clearable select's own value, and the two ways it changes. */
export type ClearableValue =
  | {
      readonly value: string | null
      readonly change: (next: unknown) => void
      readonly reset: () => void
    }
  | undefined

/** Whether the clear control is drawn: a clearable select holding a value. */
export const isClearShown = (clear: ClearableValue): boolean =>
  clear?.value != null && clear.value !== ''

/**
 * The trigger's classes, with room reserved at its end while the clear control
 * is drawn, so the control never covers the value or the trigger's centre,
 * however short the value is.
 */
export const withClearRoom = <Parts extends { readonly trigger: string }>(
  parts: Parts,
  clear: ClearableValue
): Parts =>
  isClearShown(clear)
    ? { ...parts, trigger: cn(parts.trigger, computeSelectTriggerClearRoomClasses()) }
    : parts

/**
 * A clearable select holds its value itself, so its clear control can return
 * it to nothing; every other select leaves the value to the primitive.
 */
export function useClearableValue(
  enabled: boolean,
  defaultValue: string | undefined,
  publish: (value: unknown) => void
): ClearableValue {
  const [value, setValue] = useState<string | null>(defaultValue ?? null)
  const change = useCallback(
    (next: unknown) => {
      setValue(typeof next === 'string' ? next : null)
      publish(next)
    },
    [publish]
  )
  const reset = useCallback(() => change(null), [change])
  return useMemo(
    () => (enabled ? { value, change, reset } : undefined),
    [enabled, value, change, reset]
  )
}
