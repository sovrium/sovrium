/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * record-drawer surface chrome ([internal ref] CAP-2).
 *
 * The two surface wrappers a `record-drawer` opens into — the historical modal
 * `dialog` and the named landmark `region`. Both wrap the SAME record body
 * (`DrawerContent`, built by the island) with a title + close; only the
 * accessible role and the modal/non-modal chrome differ:
 *
 *  - `DialogSurface` — the default. A Base UI modal dialog (backdrop + focus
 *    trap).
 *  - `RegionSurface` — a non-modal `region` landmark, portaled to <body> so it
 *    escapes the hidden island host (display:none) exactly as `Dialog.Portal`
 *    does. Its accessible NAME comes from the drawer's `props.title`.
 *
 * BOTH surfaces render the SAME `DrawerContent` body regardless of binding
 * (DB-table or system DETAIL endpoint): the island fetches the record — from the
 * table records API or the system detail endpoint — and threads it through the
 * one shared body, so the trio (CAP-1 actions / CAP-2 role+name / CAP-3 structured
 * fields) composes uniformly. A system source forces the body read-only (no
 * "Enregistrer", no PATCH) via the island's `canEdit: false`.
 *
 * The drawer's type (`data-component-type="drawer"`) is named once, on the
 * island host the server renders, closed and open alike. The surfaces here are
 * portaled out of that host and carry no name of their own — naming them too
 * would name the drawer twice. What the host carries instead, while a surface
 * is open, is `aria-controls` pointing at it ({@link useHostControls}), so the
 * open panel is found from the element that names the drawer.
 */

import { Dialog } from '@base-ui/react/dialog'
import { useCallback, useState } from 'react'
import { createPortal } from 'react-dom'
import { computeSheetOverlayClasses } from '@/presentation/design/dialog-default-classes'
import { OverlayCloseGlyph } from '@/presentation/design/overlay-close-glyph'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import { computeSheetContentClasses } from '@/presentation/design/sheet-default-classes'
import { ScaledWord } from '../runtime/scaled-word'
import { useHostControls } from './dialog-open-state'
import { useOverlayPending } from './overlay-pending'
import { HeaderActionsSlot, SHEET_ICON_CONTROL_CLASS } from './record-drawer-header-slot'
import { SheetHeader } from './record-drawer-sheet-header'
import type { SheetHeaderParts } from './record-drawer-navigation-slot'
import type { ReactElement } from 'react'

/**
 * shadcn's `sheet-content` on its right side, at the width its `drawerSize`
 * names: the record sheet's 32rem when it names none.
 */
const POPUP_CLASS = `${computeSheetContentClasses()} max-w-full overflow-auto`
const PANEL_CLASS = 'flex h-full flex-col gap-4 p-4'

/**
 * The widths a sheet's `drawerSize` names, as a plain sheet draws them (sm
 * 16rem, md 20rem, lg 32rem, full the screen); 32rem when none is declared.
 */
const SHEET_WIDTH: Readonly<Record<string, string>> = {
  sm: 'w-64',
  md: 'w-80',
  lg: 'w-[32rem]',
  full: 'w-full',
}

/** The surface's classes, at its size, with the author's `props.className` appended. */
const popupClass = (className: string | undefined, size: string | undefined): string =>
  resolveClasses(
    `${POPUP_CLASS} ${SHEET_WIDTH[size ?? 'lg'] ?? SHEET_WIDTH['lg']}`,
    undefined,
    className
  )

/**
 * The panel inside either surface: the header — its title and its one row of
 * controls, Close last — then the body, which fills the header's More actions.
 */
function SheetPanel({
  title,
  header,
  body,
  modal,
  close,
}: {
  readonly title: string
  readonly header: SheetHeaderParts | undefined
  readonly body: ReactElement
  readonly modal: boolean
  readonly close: ReactElement
}): ReactElement {
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  return (
    <div className={PANEL_CLASS}>
      <SheetHeader
        title={title}
        header={header}
        modal={modal}
        actionsRef={setActions}
        close={close}
      />
      <HeaderActionsSlot.Provider value={actions}>{body}</HeaderActionsSlot.Provider>
    </div>
  )
}

/** The region's Close: a plain button, the region having no dialog to close. */
function RegionClose({
  label,
  onClose,
}: {
  readonly label: string
  readonly onClose: () => void
}): ReactElement {
  return (
    <button
      type="button"
      data-component-type="button"
      data-slot="sheet-close"
      aria-label={label}
      onClick={onClose}
      className={SHEET_ICON_CONTROL_CLASS}
    >
      <OverlayCloseGlyph />
      <ScaledWord word={label} />
    </button>
  )
}

/** The modal sheet's Close, Base UI's own, so a pending save can hold it. */
function DialogClose({ label }: { readonly label: string }): ReactElement {
  return (
    <Dialog.Close
      data-component-type="button"
      data-overlay-close=""
      data-slot="sheet-close"
      aria-label={label}
      className={SHEET_ICON_CONTROL_CLASS}
    >
      <OverlayCloseGlyph />
      <ScaledWord word={label} />
    </Dialog.Close>
  )
}

/**
 * CAP-2 `region` surface — a named landmark `region` rather than a modal
 * `dialog`. Non-modal (no backdrop/focus-trap), portaled to <body> so it
 * escapes the hidden island host (display:none) exactly as `Dialog.Portal` does
 * for the dialog surface. Its accessible NAME comes from `props.title`.
 */
export function RegionSurface({
  title,
  header,
  body,
  closeLabel,
  open,
  onClose,
  className,
  size,
}: {
  readonly title: string
  readonly header?: SheetHeaderParts | undefined
  readonly body: ReactElement
  /** Interpreter string (SSR-resolved): the icon button's whole accessible name. */
  readonly closeLabel: string
  /** Closed, the landmark is not drawn. */
  readonly open: boolean
  readonly onClose: () => void
  readonly className?: string | undefined
  /** The sheet's `drawerSize`; the record sheet's 32rem when absent. */
  readonly size?: string | undefined
}): ReactElement {
  const { id, anchor } = useHostControls(open, undefined)
  if (!open) return anchor
  const panel = createPortal(
    <section
      id={id}
      role="region"
      aria-label={title}
      data-slot="sheet-content"
      data-side="right"
      className={popupClass(className, size)}
    >
      <SheetPanel
        title={title}
        header={header}
        body={body}
        modal={false}
        close={
          <RegionClose
            label={closeLabel}
            onClose={onClose}
          />
        }
      />
    </section>,
    document.body
  )
  return (
    <>
      {anchor}
      {panel}
    </>
  )
}

/** The default modal `dialog` surface (the historical record-drawer behavior). */
export function DialogSurface({
  title,
  header,
  body,
  closeLabel,
  open,
  onOpenChange,
  className,
  size,
}: {
  readonly title: string
  readonly header?: SheetHeaderParts | undefined
  readonly body: ReactElement
  /** Interpreter string (SSR-resolved): the icon button's whole accessible name. */
  readonly closeLabel: string
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly className?: string | undefined
  /** The sheet's `drawerSize`; the record sheet's 32rem when absent. */
  readonly size?: string | undefined
}): ReactElement {
  const { id, anchor } = useHostControls(open, undefined)
  // A save in flight holds the reader's dismissals; a control inside may close it (overlay-pending.ts).
  const close = useCallback(() => onOpenChange(false), [onOpenChange])
  const pending = useOverlayPending(onOpenChange, close)
  return (
    <Dialog.Root
      modal
      open={open}
      onOpenChange={pending.onOpenChange}
    >
      {anchor}
      <Dialog.Portal>
        <Dialog.Backdrop
          data-slot="sheet-overlay"
          className={computeSheetOverlayClasses()}
        />
        <Dialog.Popup
          ref={pending.panelRef}
          id={id}
          data-slot="sheet-content"
          data-side="right"
          className={popupClass(className, size)}
          aria-label={title}
        >
          <SheetPanel
            title={title}
            header={header}
            body={body}
            modal
            close={<DialogClose label={closeLabel} />}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
