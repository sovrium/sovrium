/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the comment toolbar's buttons do, loaded on the comment box's first
 * focus (`comment-thread-form.tsx`). The toolbar itself is the server's
 * (`render/registry/comment-toolbar.tsx`), drawn right after the thread for a
 * reader who may write, so it is there before anything loads; a button pressed
 * before this module arrived was kept on the toolbar as `data-pending`, and is
 * applied once, to the selection the box held.
 *
 * A format writes Markdown into the box, around the selected words or before
 * the selected lines, then tells the box its value changed (an `input` event),
 * so the composer keeps the text as its own. Ctrl/Cmd+B and Ctrl/Cmd+I bold
 * and italicise the selection.
 */

/** A format a button names, by its `data-comment-format`. */
type Format = 'bold' | 'italic' | 'link' | 'bulleted' | 'numbered'

/** What a format writes around the selected words. */
const WRAPS: Readonly<Record<string, readonly [string, string]>> = {
  bold: ['**', '**'],
  italic: ['*', '*'],
  link: ['[', '](https://)'],
}

/** What a list format writes before each selected line. */
const PREFIXES: Readonly<Record<string, string>> = { bulleted: '- ', numbered: '1. ' }

/** The box each toolbar formats: the comment box of its thread focused last. */
const boxOf = new WeakMap<HTMLElement, HTMLTextAreaElement>()

/**
 * The server's toolbar of the thread `box` sits in: the element right after
 * the thread's host, the nearest ancestor of the box that has one.
 */
const toolbarOf = (box: HTMLTextAreaElement): HTMLElement | undefined => {
  const isToolbar = (node: Element | null | undefined): node is HTMLElement =>
    node instanceof HTMLElement && node.dataset['commentToolbar'] !== undefined
  const holder = (el: Element | null): Element | null =>
    el === null || isToolbar(el.nextElementSibling) ? el : holder(el.parentElement)
  const next = holder(box.parentElement)?.nextElementSibling
  return isToolbar(next) ? next : undefined
}

/** The selected text with `format` applied, and the part of it left selected. */
const formatted = (
  selected: string,
  format: Format
): { readonly text: string; readonly from: number; readonly to: number } => {
  const prefix = PREFIXES[format]
  if (prefix !== undefined) {
    const text = selected
      .split('\n')
      .map((line) => `${prefix}${line}`)
      .join('\n')
    return { text, from: 0, to: text.length }
  }
  const [before, after] = WRAPS[format] ?? ['', '']
  return {
    text: `${before}${selected}${after}`,
    from: before.length,
    to: before.length + selected.length,
  }
}

/** Write `format` over the box's selection, and tell the box its value changed. */
export function applyFormat(box: HTMLTextAreaElement, format: string): void {
  if (!(format in WRAPS) && !(format in PREFIXES)) return
  const start = box.selectionStart
  const end = box.selectionEnd
  const { text, from, to } = formatted(box.value.slice(start, end), format as Format)
  box.focus()
  box.setRangeText(text, start, end)
  box.setSelectionRange(start + from, start + to)
  box.dispatchEvent(new Event('input', { bubbles: true }))
}

/** The keyboard shortcuts: Ctrl/Cmd+B bold, Ctrl/Cmd+I italic. */
const onShortcut = (event: KeyboardEvent): void => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
  const format = event.key === 'b' ? 'bold' : event.key === 'i' ? 'italic' : undefined
  if (format === undefined || !(event.currentTarget instanceof HTMLTextAreaElement)) return
  event.preventDefault()
  applyFormat(event.currentTarget, format)
}

/** A press on one of the toolbar's buttons formats the box it serves. */
const onPress = (event: MouseEvent): void => {
  const toolbar = event.currentTarget as HTMLElement
  const button = (event.target as Element | null)?.closest('button[data-comment-format]')
  const box = boxOf.get(toolbar)
  if (button instanceof HTMLElement && box !== undefined) {
    applyFormat(box, button.dataset['commentFormat'] ?? '')
  }
}

/** The boxes and toolbars already given their behaviour. */
const attached = new WeakSet<Element>()

/**
 * Give `box` its shortcuts and make its thread's toolbar format it; a press
 * the toolbar kept before this loaded is applied now, once.
 */
export function attach(box: HTMLTextAreaElement): void {
  const toolbar = toolbarOf(box)
  if (!attached.has(box)) {
    attached.add(box)
    box.addEventListener('keydown', onShortcut)
    if (toolbar !== undefined) box.addEventListener('focus', () => boxOf.set(toolbar, box))
  }
  if (toolbar === undefined) return
  boxOf.set(toolbar, box)
  if (!attached.has(toolbar)) {
    attached.add(toolbar)
    toolbar.addEventListener('click', onPress)
    toolbar.dataset['ready'] = ''
  }
  const { pending } = toolbar.dataset
  if (pending !== undefined) {
    delete toolbar.dataset['pending']
    applyFormat(box, pending)
  }
}
