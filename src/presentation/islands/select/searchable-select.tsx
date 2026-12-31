/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Combobox } from '@base-ui/react/combobox'
import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEventHandler,
  type ReactElement,
} from 'react'
import { cn } from '@/presentation/design/class-merge'
import {
  computeComboboxAddonClasses,
  computeComboboxInputClasses,
  computeComboboxInputGroupClasses,
  computeComboboxTriggerClasses,
  computeSelectIconClasses,
  computeSelectLabelClasses,
} from '../../design/select-default-classes'
import { useAnnouncedValue, useFieldTurnedOff } from '../hooks/use-announced-value'
import { useSharedFilterPublisher } from '../hooks/use-shared-filter-publisher'
import { ComboboxChipsField } from '../parts/combobox/combobox-chips'
import { ComboboxPopupContent } from '../parts/combobox/combobox-popup'
import { ChevronDown } from '../parts/select-icons'
import { useComboboxCustomValue } from './use-combobox-custom-value'
import { useOfferedOptions } from './use-offered-options'
import type { OptionItem, SelectIslandProps } from './select-island-types'

interface ComboboxInputGroupProps {
  /** The text input's id, which the visible caption's `for` names. */
  readonly inputId: string
  readonly inputPlaceholder: string
  readonly label: string | undefined
  /** The `field` label naming the input when the combobox draws no caption. */
  readonly labelledBy: string | undefined
  readonly triggerLabel: string
  readonly allowCustomValue: boolean
  readonly onInputKeyDown: KeyboardEventHandler<HTMLInputElement>
}

function ComboboxInputGroup({
  inputId,
  inputPlaceholder,
  label,
  labelledBy,
  triggerLabel,
  allowCustomValue,
  onInputKeyDown,
}: ComboboxInputGroupProps): ReactElement {
  return (
    <Combobox.InputGroup
      className={computeComboboxInputGroupClasses()}
      data-slot="input-group"
      role="group"
    >
      <Combobox.Input
        id={inputId}
        placeholder={inputPlaceholder}
        aria-label={label}
        // Base UI gives the input its own id once hydrated, so a field label's
        // `for` stops reaching it: the field names it by its label's id instead.
        {...(label === undefined && labelledBy !== undefined
          ? { 'aria-labelledby': labelledBy }
          : {})}
        data-allow-custom-value={allowCustomValue ? 'true' : undefined}
        onKeyDown={onInputKeyDown}
        className={computeComboboxInputClasses()}
        data-slot="input-group-control"
      />
      <div
        className={computeComboboxAddonClasses()}
        data-slot="input-group-addon"
        data-align="inline-end"
      >
        <Combobox.Trigger
          aria-label={triggerLabel}
          className={computeComboboxTriggerClasses()}
          data-slot="combobox-trigger"
        >
          <ChevronDown className={computeSelectIconClasses()} />
        </Combobox.Trigger>
      </div>
    </Combobox.InputGroup>
  )
}

/**
 * The visible caption: shadcn/ui's `Label`, as a native `<label>` for the text
 * input. Base UI's `Combobox.Label` labels the TRIGGER only, so a reader who
 * clicked it landed nowhere; the input is the field a reader types into, and a
 * native label both names it and focuses it on click.
 */
function ComboboxCaption({
  label,
  inputId,
}: {
  readonly label: string | undefined
  readonly inputId: string
}): ReactElement | null {
  if (!label) return null
  return (
    <label
      htmlFor={inputId}
      className={computeSelectLabelClasses()}
      data-slot="label"
    >
      {label}
    </label>
  )
}

/**
 * `allowCustomValue: true` lets the user type a value not in the option list.
 * Base UI's Combobox has no dedicated prop, so it is wired through a controlled
 * `inputValue` plus an Enter handler that locks the typed string. A typed value
 * completes ONE choice, so a combobox holding a set does not take it.
 */
function useCustomValueWiring(enabled: boolean) {
  const { inputValue, onInputKeyDown, onInputValueChange } = useComboboxCustomValue(enabled)
  const controlledOnInputValueChange = useMemo(
    () => (enabled ? onInputValueChange : undefined),
    [enabled, onInputValueChange]
  )
  return {
    enabled,
    onInputKeyDown,
    inputValue: enabled ? inputValue : undefined,
    onInputValueChange: controlledOnInputValueChange,
  }
}

/** The field the reader types into: removable chips for a set, else the input group. */
function ComboboxField({
  chips,
  name,
  words,
  ...group
}: ComboboxInputGroupProps & {
  readonly chips: boolean
  readonly words: SelectIslandProps['uiStrings']
  readonly name: string | undefined
}): ReactElement {
  if (chips)
    return (
      <ComboboxChipsField
        inputId={group.inputId}
        name={name}
        label={group.label}
        labelledBy={group.labelledBy}
        placeholder={group.inputPlaceholder}
        words={words}
      />
    )
  return <ComboboxInputGroup {...group} />
}

/**
 * The name the input carries: the caption, else — with no field label naming
 * it either — the author's `aria-label`.
 */
const controlName = (
  caption: string | undefined,
  labelledBy: string | undefined,
  ariaLabel: string | undefined
): string | undefined => caption || (labelledBy === undefined ? ariaLabel : undefined)

/**
 * The trigger's accessible name and the input's prompt. `searchPlaceholder`
 * (schema-author intent for the search-input affordance) overrides the generic
 * `placeholder` and the fallback "Select..." prompt.
 */
const comboboxPrompts = (
  label: string | undefined,
  searchPlaceholder: string | undefined,
  placeholder: string | undefined,
  words: Readonly<Record<string, string>> | undefined
) => ({
  triggerLabel: label
    ? (words?.['select.openNamed'] ?? 'Open {label}').split('{label}').join(label)
    : (words?.['select.open'] ?? 'Open options'),
  inputPlaceholder: searchPlaceholder ?? placeholder ?? 'Select...',
})

/**
 * What the combobox starts on: the option `defaultValue` names, or — holding
 * a set — the options `defaultValues` names.
 */
function useStartingValue(
  items: readonly OptionItem[],
  { defaultValue, defaultValues, multiple }: SelectIslandProps
): OptionItem | readonly OptionItem[] | undefined {
  return useMemo(
    () =>
      multiple === true
        ? (defaultValues ?? []).flatMap((v) => items.filter((o) => o.value === v))
        : items.find((o) => o.value === defaultValue),
    [items, defaultValue, defaultValues, multiple]
  )
}

/** What the combobox holds of `value` while only `offered` is offered: a withdrawn choice is let go. */
const keptOf = (value: unknown, offered: readonly OptionItem[]): unknown => {
  const offers = (option: unknown) => offered.includes(option as OptionItem)
  if (Array.isArray(value)) return value.filter(offers)
  return value === undefined || offers(value) ? value : undefined
}

/** The held value as the form reads it: each chosen value, in the order chosen. */
const serialOf = (value: unknown): string =>
  (Array.isArray(value) ? value : [value])
    .map((option) =>
      typeof option === 'string' ? option : ((option as OptionItem | null)?.value ?? '')
    )
    .join('\u0000')

/**
 * The options listed, the value they start on and how a change is published;
 * and, in a hosted form's field, the options offered now (`useOfferedOptions`)
 * with the key that redraws the combobox on what it still holds when an answer
 * elsewhere withdraws some: a set keeps its other choices, and lets the
 * withdrawn ones go. Anywhere else, every option and one key. A combobox that
 * posts under a `name` tells its form each time what it holds changes.
 */
function useOfferedItems(
  options: SelectIslandProps['options'],
  start: Pick<
    SelectIslandProps,
    'defaultValue' | 'defaultValues' | 'multiple' | 'name' | 'disabled'
  >,
  publishes: SelectIslandProps['publishes']
) {
  const publish = useSharedFilterPublisher(publishes)
  const items: readonly OptionItem[] = useMemo(() => options ?? [], [options])
  const starting = useStartingValue(items, start)
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null)
  const offered = useOfferedOptions(items, anchor)
  const held = useRef<unknown>(starting)
  const [chosen, setChosen] = useState<unknown>(starting)
  const onValueChange = useCallback(
    (value: unknown) => {
      held.current = value
      setChosen(value)
      publish(value)
    },
    [publish]
  )
  const kept = useMemo(() => keptOf(held.current, offered), [offered])
  const root = useMemo(() => ({ current: anchor }), [anchor])
  useAnnouncedValue(root, serialOf(keptOf(chosen, offered)), start.name)
  const key = offered.map((option) => option.value).join('\u0000')
  // Off while its form field's condition holds it off, read live (served off outside a field).
  const off = useFieldTurnedOff(anchor, start.disabled === true)
  return { offered, kept, onValueChange, off, anchorRef: setAnchor, key }
}

/**
 * The searchable Select: Base UI's combobox, holding one choice or a set. It
 * takes the same publisher wiring as `PlainSelect`: a searchable filter is an
 * ordinary authoring choice, and leaving `publishes` inert on this half would
 * be a declaration that validates and silently does nothing.
 */
export function SearchableSelect({
  options,
  placeholder,
  searchPlaceholder,
  allowCustomValue,
  label: caption,
  labelledBy,
  ariaLabel,
  className,
  publishes,
  multiple,
  chips,
  name,
  uiStrings,
  // The starting choice(s) and the served `disabled`, which the offered items read.
  ...start
}: SelectIslandProps): ReactElement {
  const label = controlName(caption, labelledBy, ariaLabel)
  const prompts = comboboxPrompts(label, searchPlaceholder, placeholder, uiStrings)
  const custom = useCustomValueWiring(allowCustomValue === true && multiple !== true)
  const inputId = useId()
  const offer = useOfferedItems(options, { ...start, multiple, name }, publishes)

  return (
    <div
      ref={offer.anchorRef}
      className={cn(className)}
    >
      <Combobox.Root
        key={offer.key}
        items={offer.offered}
        multiple={multiple}
        name={name}
        defaultValue={offer.kept}
        disabled={offer.off}
        onValueChange={offer.onValueChange}
        inputValue={custom.inputValue}
        onInputValueChange={custom.onInputValueChange}
      >
        <ComboboxCaption
          label={caption}
          inputId={inputId}
        />
        <ComboboxField
          chips={chips === true && multiple === true}
          name={name}
          words={uiStrings}
          inputId={inputId}
          inputPlaceholder={prompts.inputPlaceholder}
          label={label}
          labelledBy={labelledBy}
          triggerLabel={prompts.triggerLabel}
          allowCustomValue={custom.enabled}
          onInputKeyDown={custom.onInputKeyDown}
        />
        <ComboboxPopupContent emptyLabel={uiStrings?.['select.noResults']} />
      </Combobox.Root>
    </div>
  )
}
