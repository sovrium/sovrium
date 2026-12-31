/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  ClipboardActionSchema,
  FillActionSchema,
  OpenImportActionSchema,
  NavigateActionSchema,
  OpenDialogActionSchema,
  OpenDrawerActionSchema,
  OpenPrintActionSchema,
  PrintActionSchema,
  SeekActionSchema,
  ThemeActionSchema,
  ToastActionSchema,
} from './action-client'

describe('NavigateActionSchema', () => {
  test('should accept a static path', () => {
    const result = Schema.decodeSync(NavigateActionSchema)({
      type: 'navigate',
      path: '/dashboard',
    })
    expect(result.path).toBe('/dashboard')
  })

  test('should accept a $record substitution in the path', () => {
    const result = Schema.decodeSync(NavigateActionSchema)({
      type: 'navigate',
      path: '/deals/$record.id',
    })
    expect(result.path).toBe('/deals/$record.id')
  })

  test('should reject a navigate action without a path', () => {
    expect(() => Schema.decodeUnknownSync(NavigateActionSchema)({ type: 'navigate' })).toThrow()
  })
})

describe('ToastActionSchema', () => {
  test('should accept a minimal toast action', () => {
    const result = Schema.decodeSync(ToastActionSchema)({
      type: 'toast',
      message: 'Copied to clipboard',
    })
    expect(result.message).toBe('Copied to clipboard')
  })

  test('should accept a variant and an auto-dismiss duration', () => {
    const result = Schema.decodeSync(ToastActionSchema)({
      type: 'toast',
      message: 'Saved',
      variant: 'success',
      duration: 2000,
    })
    expect(result.variant).toBe('success')
    expect(result.duration).toBe(2000)
  })

  test('should reject a non-positive duration', () => {
    expect(() =>
      Schema.decodeSync(ToastActionSchema)({ type: 'toast', message: 'Saved', duration: 0 })
    ).toThrow()
  })
})

describe('OpenDrawerActionSchema', () => {
  test('should accept an openSheet action naming a sibling component', () => {
    const result = Schema.decodeSync(OpenDrawerActionSchema)({
      action: 'openSheet',
      component: 'record-detail',
    })
    expect(result.component).toBe('record-detail')
  })

  test('should reject an openSheet action without a component', () => {
    expect(() =>
      Schema.decodeUnknownSync(OpenDrawerActionSchema)({ action: 'openSheet' })
    ).toThrow()
  })
})

describe('NavigateActionSchema.openInNewTab', () => {
  test('accepts a navigate that opens in a new tab', () => {
    const result = Schema.decodeSync(NavigateActionSchema)({
      type: 'navigate',
      path: '/campaigns/$record.id',
      openInNewTab: true,
    })
    expect(result.openInNewTab).toBe(true)
  })

  test('refuses a non-boolean openInNewTab', () => {
    expect(() =>
      Schema.decodeUnknownSync(NavigateActionSchema)({
        type: 'navigate',
        path: '/x',
        openInNewTab: 'yes',
      })
    ).toThrow()
  })
})

describe('FillActionSchema', () => {
  test('should accept a fill into a form field with a record value', () => {
    const result = Schema.decodeSync(FillActionSchema)({
      type: 'fill',
      target: 'composer',
      field: 'body',
      value: '$record.content',
      mode: 'append',
    })
    expect(result.target).toBe('composer')
    expect(result.field).toBe('body')
    expect(result.value).toBe('$record.content')
    expect(result.mode).toBe('append')
  })

  test('should accept a fill into a standalone control with no field and no mode', () => {
    const result = Schema.decodeSync(FillActionSchema)({
      type: 'fill',
      target: 'reply-box',
      value: 'Thanks for your message,',
    })
    expect(result.field).toBeUndefined()
    expect(result.mode).toBeUndefined()
  })

  test('should reject a mode other than replace or append', () => {
    expect(() =>
      Schema.decodeUnknownSync(FillActionSchema)({
        type: 'fill',
        target: 'composer',
        value: 'x',
        mode: 'prepend',
      })
    ).toThrow()
  })

  test('should reject a fill without a target or a value', () => {
    expect(() => Schema.decodeUnknownSync(FillActionSchema)({ type: 'fill', value: 'x' })).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(FillActionSchema)({ type: 'fill', target: 'composer' })
    ).toThrow()
  })

  test('should reject an empty target', () => {
    expect(() =>
      Schema.decodeSync(FillActionSchema)({ type: 'fill', target: '', value: 'x' })
    ).toThrow()
  })
})

describe('OpenDialogActionSchema', () => {
  const decode = Schema.decodeUnknownSync(OpenDialogActionSchema)

  test('decodes an action naming the dialog it opens', () => {
    expect(decode({ action: 'openDialog', component: 'shortcuts-dialog' })).toEqual({
      action: 'openDialog',
      component: 'shortcuts-dialog',
    })
  })

  test('refuses a missing or empty component', () => {
    expect(() => decode({ action: 'openDialog' })).toThrow()
    expect(() => decode({ action: 'openDialog', component: '' })).toThrow()
  })
})

describe('OpenImportActionSchema', () => {
  const decode = Schema.decodeUnknownSync(OpenImportActionSchema)

  test('opens the import dialog for one table, discriminated on action like openSheet', () => {
    expect(decode({ action: 'openImport', table: 'contacts' })).toEqual({
      action: 'openImport',
      table: 'contacts',
    })
  })

  test('refuses a missing or empty table', () => {
    expect(() => decode({ action: 'openImport' })).toThrow()
    expect(() => decode({ action: 'openImport', table: '' })).toThrow()
  })
})

describe('ThemeActionSchema', () => {
  const decode = Schema.decodeUnknownSync(ThemeActionSchema)

  test('accepts each of the three themes', () => {
    expect(decode({ type: 'theme', value: 'light' }).value).toBe('light')
    expect(decode({ type: 'theme', value: 'dark' }).value).toBe('dark')
    expect(decode({ type: 'theme', value: 'system' }).value).toBe('system')
  })

  test('refuses a theme outside the three, and a missing value', () => {
    expect(() => decode({ type: 'theme', value: 'sepia' })).toThrow()
    expect(() => decode({ type: 'theme' })).toThrow()
  })
})

describe('SeekActionSchema', () => {
  const decode = Schema.decodeUnknownSync(SeekActionSchema)

  test('accepts a number of seconds, a record reference and a play flag', () => {
    expect(decode({ type: 'seek', target: 'call-player', time: 90 }).time).toBe(90)
    expect(decode({ type: 'seek', target: 'call-player', time: '$record.start' }).time).toBe(
      '$record.start'
    )
    expect(decode({ type: 'seek', target: 'call-player', time: 0, play: false }).play).toBe(false)
  })

  test('refuses a negative moment, an empty template and an empty target', () => {
    expect(() => decode({ type: 'seek', target: 'call-player', time: -5 })).toThrow()
    expect(() => decode({ type: 'seek', target: 'call-player', time: '' })).toThrow()
    expect(() => decode({ type: 'seek', target: '', time: 3 })).toThrow()
  })

  test('refuses a seek with no time', () => {
    expect(() => decode({ type: 'seek', target: 'call-player' })).toThrow()
  })
})

describe('ClipboardActionSchema', () => {
  const decode = Schema.decodeUnknownSync(ClipboardActionSchema)

  test('accepts a record value with a success and an error toast', () => {
    const action = decode({
      type: 'clipboard',
      value: '$record.heartbeat_url',
      onSuccess: { toast: { message: 'Copied' } },
      onError: { toast: { message: 'Could not copy', variant: 'error' } },
    })
    expect(action.value).toBe('$record.heartbeat_url')
  })

  test('accepts a literal and a template mixing references', () => {
    expect(decode({ type: 'clipboard', value: 'sovrium deploy $record.slug' }).value).toBe(
      'sovrium deploy $record.slug'
    )
  })

  test('refuses an empty value', () => {
    expect(() => decode({ type: 'clipboard', value: '' })).toThrow()
  })

  test('refuses an $env reference, naming it', () => {
    expect(() => decode({ type: 'clipboard', value: '$env.AUTH_SECRET' })).toThrow(
      /\$env\.AUTH_SECRET/
    )
    expect(() => decode({ type: 'clipboard', value: 'key: $env.STRIPE_KEY' })).toThrow(
      /\$env\.STRIPE_KEY/
    )
  })
})

describe('OpenPrintActionSchema', () => {
  test('should accept a table and nothing else, every set-up key left to its default', () => {
    const result = Schema.decodeSync(OpenPrintActionSchema)({
      action: 'openPrint',
      table: 'orders',
    })
    expect(result.table).toBe('orders')
    expect(result.layout).toBeUndefined()
  })

  test('should accept a records layout printed one per page on A5 paper', () => {
    const result = Schema.decodeSync(OpenPrintActionSchema)({
      action: 'openPrint',
      table: 'responses',
      view: 'everyone',
      layout: 'records',
      onePerPage: true,
      paper: 'a5',
      orientation: 'portrait',
      margins: 'narrow',
      scale: 85,
      pageNumbers: false,
    })
    expect(result.onePerPage).toBe(true)
    expect(result.scale).toBe(85)
  })

  test('should refuse onePerPage on the table layout, naming the records layout', () => {
    expect(() =>
      Schema.decodeSync(OpenPrintActionSchema)({
        action: 'openPrint',
        table: 'orders',
        onePerPage: true,
      })
    ).toThrow(/only applies to the records layout/)
  })

  test('should refuse a paper size and a scale outside the closed lists', () => {
    const decode = Schema.decodeUnknownSync(OpenPrintActionSchema)
    expect(() => decode({ action: 'openPrint', table: 'orders', paper: 'b5' })).toThrow()
    expect(() => decode({ action: 'openPrint', table: 'orders', scale: 50 })).toThrow()
  })
})

describe('PrintActionSchema', () => {
  test('should accept the bare action, every paper key left to the print dialog', () => {
    expect(Schema.decodeSync(PrintActionSchema)({ type: 'print' })).toEqual({ type: 'print' })
  })

  test("should accept openPrint's paper, orientation and margins", () => {
    const result = Schema.decodeSync(PrintActionSchema)({
      type: 'print',
      paper: 'letter',
      orientation: 'landscape',
      margins: 'narrow',
    })
    expect(result).toEqual({
      type: 'print',
      paper: 'letter',
      orientation: 'landscape',
      margins: 'narrow',
    })
  })

  test('should refuse a paper, an orientation or margins outside the closed lists', () => {
    const decode = Schema.decodeUnknownSync(PrintActionSchema)
    expect(() => decode({ type: 'print', paper: 'tabloid' })).toThrow()
    expect(() => decode({ type: 'print', orientation: 'sideways' })).toThrow()
    expect(() => decode({ type: 'print', margins: '2cm' })).toThrow()
  })

  test("should refuse a print document's keys, which a page's print does not take", () => {
    const decode = Schema.decodeUnknownSync(PrintActionSchema, { onExcessProperty: 'error' })
    expect(() => decode({ type: 'print', table: 'orders' })).toThrow()
    expect(() => decode({ type: 'print', scale: 85 })).toThrow()
  })
})
