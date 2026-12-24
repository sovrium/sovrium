/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `file-preview` toolbar's controls, drawn on the server with no script:
 * download and open are links, zoom opens a native popover, rotate is a
 * checkbox the stage restyles on. Each draws its icon, hidden from assistive
 * technology, then its word in a span of its own, so a class on the `toolbar`
 * part can hide the words visually while each word stays its control's name.
 */

import { DownloadIcon, ExternalLinkIcon, RotateCwIcon, ZoomInIcon } from 'lucide-react'
import { buttonSlotAttributes } from '@/presentation/design/button-default-classes'
import { computePartButtonClasses } from '@/presentation/design/button-variant-classes'
import { cn } from '@/presentation/design/class-merge'
import { newTabName } from '@/presentation/design/new-tab-attributes'
import type { PreviewFile } from '@/presentation/render/resolve/file-preview-resolver'
import type { ReactElement } from 'react'

export type Tool = 'download' | 'open' | 'zoom' | 'rotate'

/** The stage's own words, in the page language (`filePreview.*`, renamed under `sovrium.<key>`). */
export type Words = Readonly<Record<Tool | 'toolbar' | 'newTab', string>>

export interface ToolContext {
  readonly file: PreviewFile
  readonly url: string
  readonly zoomId: string
  readonly words: Words
}

/** Every toolbar control is shadcn/ui's Button at its outline variant, small. */
const TOOL_CLASS = computePartButtonClasses({ variant: 'outline', size: 'sm' })

const TOOL_ICONS = {
  download: DownloadIcon,
  open: ExternalLinkIcon,
  zoom: ZoomInIcon,
  rotate: RotateCwIcon,
} as const

export const isImage = (file: PreviewFile): boolean => file.type.startsWith('image/')

/** A tool's face: its icon, which assistive technology skips, then its word. */
const face = (name: Tool, word: string): ReactElement => {
  const Icon = TOOL_ICONS[name]
  return (
    <>
      <Icon aria-hidden="true" />
      <span>{word}</span>
    </>
  )
}

/** The keyboard mark the drawn Rotate tool shows while its switch has the focus. */
const ROTATE_FOCUS_MARK =
  'has-[:focus-visible]:border-ring has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50'

/**
 * The rotate toggle: ONE native switch, visually hidden inside the label drawn
 * as the tool, which names it and carries no role of its own. Space turns it;
 * the stage turns the image on its checked state, with no script.
 */
const rotateTool = (word: string): ReactElement => (
  <label
    key="rotate"
    {...buttonSlotAttributes('sm')}
    className={cn(TOOL_CLASS, 'cursor-pointer', ROTATE_FOCUS_MARK)}
  >
    <input
      type="checkbox"
      role="switch"
      data-file-preview-rotate=""
      className="sr-only"
    />
    {face('rotate', word)}
  </label>
)

/** One toolbar control, in the order the author listed them. */
export function tool(name: Tool, ctx: ToolContext): ReactElement | undefined {
  const { file, url, zoomId, words } = ctx
  if (name === 'download') {
    return (
      <a
        key={name}
        role="button"
        {...buttonSlotAttributes('sm')}
        href={url}
        download={file.name}
        className={TOOL_CLASS}
      >
        {face('download', words.download)}
      </a>
    )
  }
  if (name === 'open') {
    return (
      <a
        key={name}
        role="button"
        {...buttonSlotAttributes('sm')}
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        {...newTabName(words.open, words.newTab)}
        className={TOOL_CLASS}
      >
        {face('open', words.open)}
      </a>
    )
  }
  if (!isImage(file)) return undefined
  return name === 'zoom' ? (
    <button
      key={name}
      type="button"
      {...buttonSlotAttributes('sm')}
      popoverTarget={zoomId}
      className={TOOL_CLASS}
    >
      {face('zoom', words.zoom)}
    </button>
  ) : (
    rotateTool(words.rotate)
  )
}
