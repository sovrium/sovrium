/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useEffect, useLayoutEffect, useRef } from 'react'
import { computeNativeDialogOverlayClasses } from '@/presentation/design/native-dialog-default-classes'
import {
  computeTableDialogPanelClasses,
  computeTableDialogPositionerClasses,
  computeTableDialogTitleClasses,
} from '@/presentation/design/table-overlay-default-classes'
import type { DragEvent, ReactElement, ReactNode, RefObject } from 'react'

interface ModalDialogProps {
  /** Close it with `close()`: the platform then gives the keyboard back to what opened it. */
  readonly dialogRef: RefObject<HTMLDialogElement | null>
  readonly title: string
  /** What stays in place under the title while the body scrolls. */
  readonly heading: ReactNode
  readonly footer: ReactNode
  readonly children: ReactNode
  /** Changes with what the body shows, which may take away the control the reader was on. */
  readonly shows: string
  /** Fired once it is closed, by a button or by Escape. */
  readonly onClose: () => void
  /** A file dropped anywhere on the dialog, which the browser would open in place of the app. */
  readonly onDropFile: (file: File | undefined) => void
}

/** Keep a dragged file from the browser, which would open it over the app. */
const keepFromBrowser = (event: DragEvent): void => event.preventDefault()

/**
 * Open the dialog as it is mounted, and keep the keyboard in it. The button
 * that led to a step is gone with the step before it: the keyboard then goes to
 * the head of what the body now shows.
 */
function useModal(dialog: ModalDialogProps['dialogRef'], shows: string) {
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
  }, [dialog])
  useEffect(() => {
    if (dialog.current?.contains(document.activeElement) === false) body.current?.focus()
  }, [dialog, shows])
  return body
}

/**
 * The import dialog's frame: the platform's own modal `<dialog>`, which makes
 * the page behind inert, closes on Escape and returns focus by itself, for none
 * of the weight a dialog library adds. Mounting it opens it. Its body scrolls;
 * its title and its buttons stay.
 */
export function ModalDialog({
  dialogRef,
  title,
  heading,
  footer,
  children,
  shows,
  onClose,
  onDropFile,
}: ModalDialogProps): ReactElement {
  const body = useModal(dialogRef, shows)
  return (
    <>
      <div
        data-slot="dialog-overlay"
        className={computeNativeDialogOverlayClasses()}
        aria-hidden="true"
      />
      <dialog
        ref={dialogRef}
        aria-labelledby="import-csv-dialog-title"
        className={`${computeTableDialogPositionerClasses()} size-full max-h-none max-w-none bg-transparent backdrop:bg-transparent`}
        onClose={onClose}
        onDragOver={keepFromBrowser}
        onDrop={(event) => {
          keepFromBrowser(event)
          onDropFile(event.dataTransfer.files[0])
        }}
      >
        <div
          data-slot="dialog-content"
          className={`${computeTableDialogPanelClasses({ width: 'grid' })} max-h-full`}
        >
          <h2
            id="import-csv-dialog-title"
            data-slot="dialog-title"
            className={computeTableDialogTitleClasses()}
          >
            {title}
          </h2>
          {heading}
          <div
            ref={body}
            tabIndex={-1}
            className="-mx-4 min-h-0 overflow-y-auto px-4 py-1 outline-none"
          >
            {children}
          </div>
          {footer}
        </div>
      </dialog>
    </>
  )
}
