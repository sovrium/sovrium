/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lazy, Suspense, useId } from 'react'
import {
  computeFieldClasses,
  computeFieldLabelClasses,
} from '@/presentation/design/field-default-classes'
import { computeSelectTriggerClasses } from '@/presentation/design/select-default-classes'
import type { ChoiceItem } from '../parts/choice-select'
import type { ReactElement } from 'react'

/** The Select every form shares, loaded with the first dialog that asks for a choice. */
const Choice = lazy(() => import('../parts/choice-select-list'))

/** The Select reads its `items`; the field around it is what turns options into them. */
const NO_OPTIONS = [] as const

/** A choice a dialog asks for, under its label. It always holds one of its `items`. */
export function BlockChoice({
  label,
  name,
  value,
  items,
  onChoose,
}: {
  readonly label: string
  readonly name: string
  readonly value: string
  readonly items: readonly ChoiceItem[]
  readonly onChoose: (value: string) => void
}): ReactElement {
  const id = useId()
  const trigger = {
    id,
    className: `${computeSelectTriggerClasses()} w-full`,
    'data-slot': 'select-trigger',
    'data-size': 'default',
  }
  return (
    <div
      data-slot="field"
      className={computeFieldClasses()}
    >
      <label
        htmlFor={id}
        className={computeFieldLabelClasses()}
      >
        {label}
      </label>
      <Suspense
        fallback={
          <button
            type="button"
            disabled
            {...trigger}
          >
            {items.find((item) => item.value === value)?.label}
          </button>
        }
      >
        <Choice
          {...{ name, value, items, trigger }}
          options={NO_OPTIONS}
          onValueChange={onChoose}
        />
      </Suspense>
    </div>
  )
}
