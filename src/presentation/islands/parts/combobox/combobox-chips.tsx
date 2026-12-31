/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Adapted from shadcn/ui combobox (https://ui.shadcn.com), registry commit 3464245c4513.
 * Copyright (c) 2023 shadcn. MIT License: licenses/MIT-shadcn-ui.txt
 */

import { Combobox } from '@base-ui/react/combobox'
import { useCallback } from 'react'
import {
  computeComboboxChipClasses,
  computeComboboxChipInputClasses,
  computeComboboxChipRemoveClasses,
  computeComboboxChipsClasses,
} from '../../../design/select-default-classes'
import { XMark } from '../select-icons'
import type { ComboboxEntry } from './combobox-entry'
import type { ReactElement } from 'react'

/** The engine's words in the page language, where they differ from English. */
type Words = Readonly<Record<string, string>> | undefined

/** One chosen value as a chip, with the button that removes it named after it. */
function ComboboxChip({
  item,
  words,
}: {
  readonly item: ComboboxEntry
  readonly words: Words
}): ReactElement {
  return (
    <Combobox.Chip
      className={computeComboboxChipClasses()}
      data-slot="combobox-chip"
    >
      {item.label}
      <Combobox.ChipRemove
        aria-label={(words?.['fileUpload.removeNamed'] ?? 'Remove {name}')
          .split('{name}')
          .join(item.label)}
        className={computeComboboxChipRemoveClasses()}
        data-slot="combobox-chip-remove"
      >
        <XMark className="pointer-events-none size-3" />
      </Combobox.ChipRemove>
    </Combobox.Chip>
  )
}

/** The chips of every chosen value, in the order chosen. */
const useRenderChips = (words: Words) =>
  useCallback(
    (values: readonly ComboboxEntry[]): ReactElement => (
      <>
        {values.map((item) => (
          <ComboboxChip
            key={item.value}
            item={item}
            words={words}
          />
        ))}
      </>
    ),
    [words]
  )

/**
 * shadcn/ui's `ComboboxChips`: a combobox holding a set draws each chosen
 * value as a removable chip inside the field, before the text input the reader
 * types into. Backspace in the empty input removes the last chip.
 */
export function ComboboxChipsField({
  inputId,
  name,
  label,
  labelledBy,
  placeholder,
  inputHidden = false,
  words,
}: {
  readonly inputId: string
  /** The field the set answers, marked on the input as a Select trigger marks its own. */
  readonly name: string | undefined
  readonly label: string | undefined
  /** The field label's id, naming the input when it carries no name of its own. */
  readonly labelledBy?: string | undefined
  readonly placeholder: string
  /** A set that holds all it may: the chips stay, and the input that would add one goes. */
  readonly inputHidden?: boolean
  /** Names each chip's remove button (`fileUpload.removeNamed`), in the page language. */
  readonly words: Words
}): ReactElement {
  const renderChips = useRenderChips(words)
  return (
    <Combobox.Chips
      className={computeComboboxChipsClasses()}
      data-slot="combobox-chips"
    >
      <Combobox.Value>{renderChips}</Combobox.Value>
      {!inputHidden && (
        <Combobox.Input
          id={inputId}
          aria-label={label}
          {...(label === undefined && labelledBy !== undefined
            ? { 'aria-labelledby': labelledBy }
            : {})}
          data-name={name}
          // The control a refusal of the field is drawn under, while no chip is chosen.
          {...(name === undefined ? {} : { 'data-answer-of': name })}
          placeholder={placeholder}
          className={computeComboboxChipInputClasses()}
          data-slot="combobox-chip-input"
        />
      )}
    </Combobox.Chips>
  )
}
