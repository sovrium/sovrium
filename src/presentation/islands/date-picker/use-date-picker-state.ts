/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  useCallback,
  useMemo,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type RefObject,
  type SetStateAction,
} from 'react'
import { useDismissOnOutsidePointerDown } from '../hooks/use-dismiss-on-outside-pointer-down'
import {
  formatDate,
  formatRange,
  isOutOfBounds,
  parseIso,
  type DateRange,
} from './date-format-helpers'

interface DatePickerStateInput {
  readonly minDate: string | undefined
  readonly maxDate: string | undefined
  readonly dateFormat: string | undefined
  readonly datePickerMode: 'single' | 'range'
  readonly disabled: boolean
  /** The picker's own words in the page language, shown when nothing else is. */
  readonly ownWords: string | undefined
  readonly placeholder: string | undefined
}

export interface DatePickerState {
  readonly open: boolean
  readonly singleValue: Date | undefined
  readonly rangeValue: DateRange | undefined
  readonly viewMonth: Date
  readonly minDateObj: Date | undefined
  readonly maxDateObj: Date | undefined
  readonly hiddenInputValue: string
  readonly triggerLabel: string
  /**
   * Goes on the element that counts as "inside" the control — trigger and
   * calendar together — so a press anywhere else shuts it, and Escape there
   * closes the open calendar and goes no further.
   */
  readonly surface: ControlSurface
  readonly toggleOpen: () => void
  readonly handleDayClick: (day: Date) => void
  readonly handleMonthChange: (month: Date) => void
}

/** The control's own element: what counts as inside it, and its Escape. */
interface ControlSurface {
  readonly ref: RefObject<HTMLSpanElement | null>
  readonly onKeyDown: (event: KeyboardEvent) => void
}

interface DisplayInput {
  readonly datePickerMode: 'single' | 'range'
  readonly singleValue: Date | undefined
  readonly rangeValue: DateRange | undefined
  readonly dateFormat: string | undefined
  readonly ownWords: string | undefined
  readonly placeholder: string | undefined
}

function useDisplayValues({
  datePickerMode,
  singleValue,
  rangeValue,
  dateFormat,
  ownWords,
  placeholder,
}: DisplayInput): { readonly triggerLabel: string; readonly hiddenInputValue: string } {
  const displayValue = useMemo(() => {
    if (datePickerMode === 'range') return formatRange(rangeValue, dateFormat)
    if (!singleValue) return ''
    return formatDate(singleValue, dateFormat)
  }, [datePickerMode, singleValue, rangeValue, dateFormat])

  // One thing at a time: the picked date, else the placeholder, else the
  // picker's own words. A `label` names the control; it is never shown here.
  const triggerLabel = useMemo(
    () => displayValue || placeholder || ownWords || 'Pick a date',
    [displayValue, placeholder, ownWords]
  )

  const hiddenInputValue = useMemo(() => {
    if (datePickerMode === 'range') return formatRange(rangeValue, dateFormat)
    return singleValue ? formatDate(singleValue, dateFormat) : ''
  }, [datePickerMode, rangeValue, singleValue, dateFormat])

  return { triggerLabel, hiddenInputValue }
}

interface CallbacksInput {
  readonly disabled: boolean
  readonly datePickerMode: 'single' | 'range'
  readonly minDateObj: Date | undefined
  readonly maxDateObj: Date | undefined
  readonly setOpen: Dispatch<SetStateAction<boolean>>
  readonly setSingleValue: Dispatch<SetStateAction<Date | undefined>>
  readonly setRangeValue: Dispatch<SetStateAction<DateRange | undefined>>
  readonly setViewMonth: Dispatch<SetStateAction<Date>>
}

function useDatePickerCallbacks({
  disabled,
  datePickerMode,
  minDateObj,
  maxDateObj,
  setOpen,
  setSingleValue,
  setRangeValue,
  setViewMonth,
}: CallbacksInput): {
  readonly toggleOpen: () => void
  readonly handleDayClick: (day: Date) => void
  readonly handleMonthChange: (month: Date) => void
} {
  const toggleOpen = useCallback(() => {
    if (disabled) return
    setOpen((o) => !o)
  }, [disabled, setOpen])

  const handleDayClick = useCallback(
    (day: Date) => {
      if (isOutOfBounds(day, minDateObj, maxDateObj)) return
      if (datePickerMode === 'range') {
        setRangeValue((current) => {
          if (!current || !current.from || current.to) return { from: day }
          if (day < current.from) return { from: day, to: current.from }
          return { from: current.from, to: day }
        })
      } else {
        setSingleValue(day)
        setOpen(false)
      }
    },
    [datePickerMode, minDateObj, maxDateObj, setOpen, setRangeValue, setSingleValue]
  )

  const handleMonthChange = useCallback(
    (month: Date) => setViewMonth(new Date(month.getFullYear(), month.getMonth(), 1)),
    [setViewMonth]
  )

  return { toggleOpen, handleDayClick, handleMonthChange }
}

/**
 * Shut the calendar when the reader presses somewhere that is not the control,
 * or presses Escape while it is open.
 *
 * Escape is heard on the control itself, trigger and calendar together, where
 * the focus is while the calendar is open, and goes no further: inside a
 * drawer or a dialog it closes the calendar alone, never what it sits in.
 * Closing on Escape hands focus back to the trigger, so a keyboard reader is
 * not left on a removed day.
 */
function useOutsideDismissal(
  open: boolean,
  setOpen: Dispatch<SetStateAction<boolean>>
): ControlSurface {
  const close = useCallback(() => setOpen(false), [setOpen])
  const ref = useDismissOnOutsidePointerDown<HTMLSpanElement>(open, close)
  const onKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (!open || event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      ref.current?.querySelector<HTMLElement>('button')?.focus()
    },
    [open, setOpen, ref]
  )
  return useMemo(() => ({ ref, onKeyDown }), [ref, onKeyDown])
}

/**
 * Composition-root hook for the date-picker island. Owns all reactive
 * state + callback memoization so the island component body stays under
 * the per-function line-count limit.
 */
export function useDatePickerState({
  minDate,
  maxDate,
  dateFormat,
  datePickerMode,
  disabled,
  ownWords,
  placeholder,
}: DatePickerStateInput): DatePickerState {
  const minDateObj = useMemo(() => parseIso(minDate), [minDate])
  const maxDateObj = useMemo(() => parseIso(maxDate), [maxDate])
  const [open, setOpen] = useState(false)
  const [singleValue, setSingleValue] = useState<Date | undefined>(undefined)
  const [rangeValue, setRangeValue] = useState<DateRange | undefined>(undefined)
  const [viewMonth, setViewMonth] = useState<Date>(() => {
    const m = minDateObj ?? maxDateObj ?? new Date()
    return new Date(m.getFullYear(), m.getMonth(), 1)
  })

  const { triggerLabel, hiddenInputValue } = useDisplayValues({
    datePickerMode,
    singleValue,
    rangeValue,
    dateFormat,
    ownWords,
    placeholder,
  })

  const callbacks = useDatePickerCallbacks({
    disabled,
    datePickerMode,
    minDateObj,
    maxDateObj,
    setOpen,
    setSingleValue,
    setRangeValue,
    setViewMonth,
  })

  const surface = useOutsideDismissal(open, setOpen)

  return {
    open,
    surface,
    singleValue,
    rangeValue,
    viewMonth,
    minDateObj,
    maxDateObj,
    hiddenInputValue,
    triggerLabel,
    ...callbacks,
  }
}
