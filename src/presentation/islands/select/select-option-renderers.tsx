/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Select } from '@base-ui/react/select'
import {
  computeSelectGroupLabelClasses,
  computeSelectItemClasses,
  computeSelectItemIndicatorClasses,
  computeSelectItemTextClasses,
} from '../../design/select-default-classes'
import { CheckMark } from '../parts/select-icons'
import type { OptionItem } from './select-island-types'
import type { ReactElement } from 'react'

/** shadcn/ui `SelectItem`: `data-slot="select-item"`, its text, and the check pinned to its end. */
export function SelectOption({ option }: { readonly option: OptionItem }): ReactElement {
  return (
    <Select.Item
      value={option.value}
      disabled={option.disabled}
      className={computeSelectItemClasses()}
      data-slot="select-item"
    >
      <Select.ItemText className={computeSelectItemTextClasses()}>{option.label}</Select.ItemText>
      <Select.ItemIndicator className={computeSelectItemIndicatorClasses()}>
        <CheckMark />
      </Select.ItemIndicator>
    </Select.Item>
  )
}

/** A run of consecutive options sharing one `group` (none for ungrouped options). */
interface OptionRun {
  readonly group?: string
  readonly options: readonly OptionItem[]
}

/** The options in written order, cut into runs of one group each. */
const optionRuns = (options: readonly OptionItem[]): readonly OptionRun[] =>
  options.reduce<readonly OptionRun[]>((runs, option) => {
    const last = runs.at(-1)
    return last !== undefined && last.group === option.group
      ? [...runs.slice(0, -1), { ...last, options: [...last.options, option] }]
      : [...runs, { group: option.group, options: [option] }]
  }, [])

/**
 * The options of a select, each run of one `group` drawn as shadcn/ui's
 * `SelectGroup` under its `SelectLabel`, which is no option.
 */
export function SelectOptions({
  options,
}: {
  readonly options: readonly OptionItem[]
}): ReactElement {
  return (
    <>
      {optionRuns(options).map((run, index) =>
        run.group === undefined ? (
          run.options.map((option) => (
            <SelectOption
              key={option.value}
              option={option}
            />
          ))
        ) : (
          <Select.Group
            key={`group-${String(index)}`}
            data-slot="select-group"
          >
            <Select.GroupLabel
              className={computeSelectGroupLabelClasses()}
              data-slot="select-label"
            >
              {run.group}
            </Select.GroupLabel>
            {run.options.map((option) => (
              <SelectOption
                key={option.value}
                option={option}
              />
            ))}
          </Select.Group>
        )
      )}
    </>
  )
}
