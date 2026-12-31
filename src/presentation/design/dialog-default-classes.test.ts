/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeDialogCloseClasses,
  computeDialogContentClasses,
  computeDialogDescriptionClasses,
  computeDialogFooterClasses,
  computeDialogHeaderClasses,
  computeDialogOverlayClasses,
  computeDialogTitleClasses,
  computeSheetOverlayClasses,
  NATIVE_ALERT_DIALOG_CONTENT,
  NATIVE_ALERT_DIALOG_FOOTER,
  NATIVE_ALERT_DIALOG_HEADER,
} from './dialog-default-classes'

describe('dialog-default-classes (shadcn/ui dialog, alert-dialog)', () => {
  test('the content is a ringed popover surface with no border', () => {
    for (const kind of ['dialog', 'alert-dialog'] as const) {
      const content = computeDialogContentClasses(kind)
      expect(content).toContain('bg-popover')
      expect(content).toContain('ring-1 ring-foreground/10')
      expect(content.split(' ')).not.toContain('border')
      expect(content).toContain('data-open:zoom-in-95')
    }
  })

  test('the alert dialog is sized by its own data-size', () => {
    expect(computeDialogContentClasses('alert-dialog')).toContain('data-[size=default]:max-w-xs')
    expect(computeDialogContentClasses('dialog')).toContain('sm:max-w-sm')
  })

  test('the native alert dialog is the alert-dialog box at its default size, over a top-layer dimmer', () => {
    const box = new Set(computeDialogContentClasses('alert-dialog').split(' '))
    for (const token of NATIVE_ALERT_DIALOG_CONTENT.split(' ')) {
      const resolved = token.replace(/^max-w-xs$/, 'data-[size=default]:max-w-xs')
      const sized = token.replace(/^sm:max-w-sm$/, 'data-[size=default]:sm:max-w-sm')
      const fromBox = box.has(token) || box.has(resolved) || box.has(sized)
      expect(fromBox || token === 'backdrop:bg-black/10').toBe(true)
    }
    expect(NATIVE_ALERT_DIALOG_HEADER).toContain('place-items-center')
    expect(NATIVE_ALERT_DIALOG_FOOTER).toBe(computeDialogFooterClasses())
  })

  test('the footer is a band under the one drawn divider', () => {
    const footer = computeDialogFooterClasses()
    expect(footer).toContain('border-t bg-muted/50')
    expect(footer).toContain('-mx-4 -mb-4')
    expect(computeDialogFooterClasses('alert-dialog')).toContain(
      'group-data-[size=sm]/alert-dialog-content:grid-cols-2'
    )
  })

  test('the overlay is a light tint with a blur, not a scrim', () => {
    expect(computeDialogOverlayClasses()).toContain('bg-black/10')
    expect(computeDialogOverlayClasses()).toContain('supports-backdrop-filter:backdrop-blur-xs')
    expect(computeSheetOverlayClasses()).toContain('data-ending-style:opacity-0')
  })

  test('header, title and description follow base-nova', () => {
    expect(computeDialogHeaderClasses()).toBe('flex flex-col gap-2')
    expect(computeDialogHeaderClasses('alert-dialog')).toContain('place-items-center')
    expect(computeDialogTitleClasses()).toContain('text-base')
    expect(computeDialogDescriptionClasses()).toContain('text-muted-foreground')
  })

  test('the close button is a 28px ghost icon button in the corner', () => {
    expect(computeDialogCloseClasses()).toContain('absolute top-2 right-2')
    expect(computeDialogCloseClasses()).toContain('size-7')
    expect(computeDialogCloseClasses()).toContain('hover:bg-muted')
  })
})
