/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Combobox } from '@base-ui/react/combobox'
import {
  computeComboboxEmptyClasses,
  computeComboboxItemClasses,
  computeComboboxListClasses,
  computeComboboxPopupClasses,
  computeSelectItemIndicatorClasses,
  computeSelectPositionerClasses,
} from '../../../design/select-default-classes'
import { CheckMark } from '../select-icons'
import type { ComboboxEntry } from './combobox-entry'
import type { ReactElement, ReactNode } from 'react'

/** shadcn/ui `ComboboxItem`: `data-slot="combobox-item"` and the check pinned to its end. */
function renderComboboxItem(item: ComboboxEntry, className: string | undefined): ReactElement {
  return (
    <Combobox.Item
      key={item.value}
      value={item}
      disabled={item.disabled}
      className={className ?? computeComboboxItemClasses()}
      data-slot="combobox-item"
      data-value={item.value}
    >
      {item.label}
      <Combobox.ItemIndicator className={computeSelectItemIndicatorClasses()}>
        <CheckMark />
      </Combobox.ItemIndicator>
    </Combobox.Item>
  )
}

/**
 * shadcn/ui's `ComboboxContent`: the panel a combobox opens under its field,
 * holding the list of its entries and what an empty search says. The select
 * island's searchable combobox and the record picker's chips both open it.
 */
export function ComboboxPopupContent({
  emptyLabel = 'No results',
  listLabel,
  footer,
  parts,
}: {
  /** The panel's and the rows' classes from a design entry (`content`, `item`), resolved server-side. */
  readonly parts?: Readonly<Record<string, string>> | undefined
  /** What a search that matched nothing says, in the page language (`select.noResults`). */
  readonly emptyLabel?: string
  /** The name of the list, read by assistive technology: the field's label. */
  readonly listLabel?: string | undefined
  /** What follows the list inside the panel: a count, or a button that reads further. */
  readonly footer?: ReactNode
}): ReactElement {
  return (
    <Combobox.Portal>
      {/*
       * `align` defaults to `'center'`, which opens a list narrower than its
       * control in the middle of it. The searchable half is the same control
       * as the plain one and opens on the same edge. (`Combobox.Positioner`
       * has no `alignItemWithTrigger` — it never overlapped its anchor — so
       * the edge is the only thing to correct here.) `positionMethod` is the
       * plain half's reason too: an absolutely-positioned popup opening below
       * the fold grows the document it was portalled into.
       */}
      <Combobox.Positioner
        className={computeSelectPositionerClasses()}
        sideOffset={6}
        positionMethod="fixed"
        align="start"
      >
        <Combobox.Popup
          className={parts?.['content'] ?? computeComboboxPopupClasses()}
          data-slot="combobox-content"
        >
          <Combobox.Empty
            className={computeComboboxEmptyClasses()}
            data-slot="combobox-empty"
          >
            {emptyLabel}
          </Combobox.Empty>
          <Combobox.List
            className={computeComboboxListClasses()}
            data-slot="combobox-list"
            {...(listLabel === undefined ? {} : { 'aria-label': listLabel })}
          >
            {(item: ComboboxEntry) => renderComboboxItem(item, parts?.['item'])}
          </Combobox.List>
          {footer}
        </Combobox.Popup>
      </Combobox.Positioner>
    </Combobox.Portal>
  )
}
