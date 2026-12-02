/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Dialog } from '@base-ui/react/dialog'
import {
  computeSheetDescriptionClasses,
  computeSheetTitleClasses,
} from '@/presentation/design/sheet-default-classes'
import type { SheetHeaderParts } from './record-drawer-navigation-slot'
import type { ReactElement, ReactNode } from 'react'

const TITLE_CLASS = computeSheetTitleClasses()
/** shadcn's `sheet-header`, its title and description beside the sheet's one row of controls. */
const HEADER_CLASS = 'flex items-start justify-between gap-2'
const HEADING_CLASS = 'flex min-w-0 flex-1 flex-col gap-0.5'
const CONTROLS_CLASS = 'flex shrink-0 flex-wrap items-center justify-end gap-1'

/** The title, and under it the record's place in the list that opened the sheet. */
function HeaderHeading({
  title,
  position,
  modal,
}: {
  readonly title: string
  readonly position: string | undefined
  readonly modal: boolean
}): ReactElement {
  const titleNode: ReactNode = modal ? (
    <Dialog.Title
      data-slot="sheet-title"
      className={TITLE_CLASS}
    >
      {title}
    </Dialog.Title>
  ) : (
    <h2
      data-slot="sheet-title"
      className={TITLE_CLASS}
    >
      {title}
    </h2>
  )
  const description: ReactNode =
    position === undefined ? undefined : modal ? (
      <Dialog.Description
        data-slot="sheet-description"
        className={computeSheetDescriptionClasses()}
      >
        {position}
      </Dialog.Description>
    ) : (
      <p
        data-slot="sheet-description"
        className={computeSheetDescriptionClasses()}
      >
        {position}
      </p>
    )
  return (
    <div className={HEADING_CLASS}>
      {titleNode}
      {description}
    </div>
  )
}

/**
 * The sheet's header: its title, under it the record's place in the list that
 * opened it, and beside them one row of controls — Share when there is one,
 * Previous and Next, the record's More actions, and Close. The modal surface
 * hands in Base UI's title and description, so the dialog is named and
 * described by them; the region draws plain elements and is named by its
 * `aria-label`. The More actions element is filled by the body
 * ({@link actionsRef}), which holds the record it acts on.
 */
export function SheetHeader({
  title,
  header,
  modal,
  actionsRef,
  close,
}: {
  readonly title: string
  readonly header: SheetHeaderParts | undefined
  readonly modal: boolean
  readonly actionsRef: (element: HTMLDivElement | null) => void
  readonly close: ReactNode
}): ReactElement {
  return (
    <div
      data-slot="sheet-header"
      className={HEADER_CLASS}
    >
      <HeaderHeading
        title={title}
        position={header?.position}
        modal={modal}
      />
      <div className={CONTROLS_CLASS}>
        {header?.share}
        {header?.navigation}
        <div
          ref={actionsRef}
          data-slot="sheet-record-actions"
          className="relative flex items-center empty:hidden"
        />
        {close}
      </div>
    </div>
  )
}
