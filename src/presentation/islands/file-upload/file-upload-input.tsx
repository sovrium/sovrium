/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ChangeEventHandler, ReactElement, Ref } from 'react'

interface UploadInputProps {
  readonly inputRef: Ref<HTMLInputElement>
  readonly inputId: string | undefined
  readonly accept: string | undefined
  readonly allowMultiple: boolean
  readonly disabled: boolean
  readonly buttonText: string
  /** The line read after the control's name: a compact upload's hint, else the picked-file status. */
  readonly describedBy: string | undefined
  /** Under a drop zone, whose Browse files is the one tab stop: the input takes none. */
  readonly behindDropZone: boolean
  readonly onChange: ChangeEventHandler<HTMLInputElement>
}

/**
 * The native file input, always `sr-only`: the button or the drop zone drawn
 * beside it opens it, and its browser-drawn control, in the browser's
 * language, never shows. It keeps its name and is the upload's one tab stop,
 * unless a drop zone's Browse files button is that stop.
 */
export function UploadInput({
  inputRef,
  inputId,
  accept,
  allowMultiple,
  disabled,
  buttonText,
  describedBy,
  behindDropZone,
  onChange,
}: UploadInputProps): ReactElement {
  return (
    <input
      ref={inputRef}
      id={inputId}
      type="file"
      accept={accept}
      multiple={allowMultiple}
      disabled={disabled}
      aria-label={buttonText}
      aria-describedby={describedBy}
      tabIndex={behindDropZone ? -1 : undefined}
      className="sr-only"
      onChange={onChange}
    />
  )
}

/** What the status line says: nothing picked yet, the picked file's name, or how many were picked. */
const pickedWords = (
  names: readonly string[],
  strings: Readonly<Record<string, string>> | undefined
): string => {
  if (names.length === 1) return names[0] ?? ''
  if (names.length === 0) return strings?.['fileUpload.noFile'] ?? 'No file chosen'
  return (strings?.['fileUpload.fileCount'] ?? '{count} files').replace(
    '{count}',
    String(names.length)
  )
}

/** Beside a plain button: a polite status line naming what is picked, in the page language. */
export function PickedStatus({
  id,
  names,
  strings,
}: {
  readonly id: string
  readonly names: readonly string[]
  readonly strings: Readonly<Record<string, string>> | undefined
}): ReactElement {
  return (
    <p
      id={id}
      aria-live="polite"
      className="text-muted-foreground text-sm"
    >
      {pickedWords(names, strings)}
    </p>
  )
}
