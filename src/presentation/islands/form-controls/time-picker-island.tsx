/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react'
import {
  panelStyle,
  useFieldAria,
  useOutsidePress,
  usePanelBox,
  useTimeList,
} from './time-picker-hooks'

/**
 * The list of times a `time-picker` opens under its field.
 *
 * The field stays the server's `<input type="time">`: typed, submitted and
 * read without script. This island enhances it, from an empty host inside the
 * field, with the list of the times it allows, which the server computed and
 * sent with their finished classes. A click on the field, or Enter in it, opens
 * the list; the arrows move the highlight, Enter picks the highlighted time and
 * Escape closes the list. A pick writes the 24-hour value into the field and
 * announces it as typing would.
 *
 * The panel is placed under the field's group and closes on a press anywhere
 * else. Focus stays in the field the whole time, so the reader can keep
 * typing, and the list is followed through `aria-activedescendant`.
 *
 * It is drawn without a positioning library: one panel, always below one field,
 * needs only the group's box. Base UI's Popover would place it the same way, at
 * the cost of re-splitting the chunks every other popover island shares.
 */

interface TimePickerIslandProps {
  /** The 24-hour values offered, in order. */
  readonly times: readonly string[]
  /** Their 12-hour readings, when the field is read in 12-hour time. */
  readonly labels?: readonly string[]
  /** The field's name, which names the list. */
  readonly label?: string
  /** The panel's and each row's finished classes: recipe, design part, floor. */
  readonly contentClass: string
  readonly itemClass: string
}

/** The rows of the list, each a time the reader can pick with the pointer. */
function TimeRows({
  props,
  list,
  listId,
}: {
  readonly props: TimePickerIslandProps
  readonly list: ReturnType<typeof useTimeList>
  readonly listId: string
}): ReactElement {
  return (
    <>
      {props.times.map((time, index) => (
        <div
          key={time}
          id={`${listId}-${index}`}
          role="option"
          aria-selected={time === list.chosen}
          data-highlighted={index === list.highlight ? '' : undefined}
          className={props.itemClass}
          data-slot="time-picker-item"
          // The press keeps focus in the field, which the click then fills.
          onMouseDown={(event) => event.preventDefault()}
          onMouseEnter={() => list.setHighlight(index)}
          onClick={() => list.pick(index)}
        >
          {props.labels?.[index] ?? time}
        </div>
      ))}
    </>
  )
}

/** The list itself, scrolled to keep its highlight in view while the arrows move it. */
function TimeList({
  props,
  list,
  listId,
}: {
  readonly props: TimePickerIslandProps
  readonly list: ReturnType<typeof useTimeList>
  readonly listId: string
}): ReactElement {
  const rows = useRef<HTMLDivElement>(null)
  const activeId = `${listId}-${list.highlight}`
  useEffect(() => {
    rows.current?.querySelector(`[id="${activeId}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [activeId])
  return (
    <div
      ref={rows}
      id={listId}
      role="listbox"
      aria-label={props.label}
    >
      <TimeRows
        props={props}
        list={list}
        listId={listId}
      />
    </div>
  )
}

export default function TimePickerIsland(props: TimePickerIslandProps): ReactElement {
  const [host, setHost] = useState<HTMLSpanElement | null>(null)
  const [panel, setPanel] = useState<HTMLDivElement | null>(null)
  const list = useTimeList(props.times, host)
  const listId = useId()
  const activeId = props.times.length > 0 ? `${listId}-${list.highlight}` : undefined
  useFieldAria(list.input, listId, list.open, activeId)
  const box = usePanelBox(list.group, list.open)
  const style = useMemo(() => (box === undefined ? undefined : panelStyle(box)), [box])
  const { setOpen, group } = list
  const close = useCallback(() => setOpen(false), [setOpen])
  const inside = useMemo(() => [group, panel], [group, panel])
  useOutsidePress(list.open, inside, close)

  return (
    <span ref={setHost}>
      {list.open && style !== undefined && (
        <div
          ref={setPanel}
          className={props.contentClass}
          data-slot="time-picker-content"
          style={style}
        >
          <TimeList
            props={props}
            list={list}
            listId={listId}
          />
        </div>
      )}
    </span>
  )
}
