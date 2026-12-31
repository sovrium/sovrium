/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  bundleEntryRefusal,
  caseCollisions,
  writtenFileMode,
  type BundleEntryHeader,
} from './bundle-entry-refusal'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)

const file = (path: string, overrides: Partial<BundleEntryHeader> = {}): BundleEntryHeader => ({
  path,
  type: 'file',
  mode: 0o644,
  head: text('User-agent: *'),
  ...overrides,
})

const directory = (path: string): BundleEntryHeader =>
  file(path, { type: 'directory', mode: 0o755 })

describe('bundleEntryRefusal', () => {
  test('lets the content of a starter through', () => {
    for (const path of [
      'project/app.json',
      'project/CLAUDE.md',
      'public/robots.txt',
      'public/js/menu.js',
      'seed/contacts.yaml',
    ]) {
      expect(bundleEntryRefusal(file(path))).toBeUndefined()
    }
  })

  test('lets a directory entry through, and holds it to the same path rules as a file', () => {
    expect(bundleEntryRefusal(directory('public/js'))).toBeUndefined()
    for (const path of [
      '../outside',
      'public/../../etc',
      '/etc',
      'C:/temp',
      'public\\js',
      'a//b',
    ]) {
      expect(bundleEntryRefusal(directory(path))).toEqual({ path, rule: 'unsafe-path' })
    }
  })

  test('still refuses a symlink or a hard link at a safe path', () => {
    for (const type of ['symlink', 'hardlink'] as const) {
      expect(bundleEntryRefusal(file('public/link', { type }))).toEqual({
        path: 'public/link',
        rule: 'not-a-regular-file',
      })
    }
  })

  test('refuses a path an extractor could follow out of the target', () => {
    for (const path of [
      '/etc/cron.d/job',
      '../escape.txt',
      'public/../../escape.txt',
      'public/./robots.txt',
      'public//robots.txt',
      'public\\..\\escape.txt',
      'public/robots\0.txt',
    ]) {
      expect(bundleEntryRefusal(file(path))).toEqual({ path, rule: 'unsafe-path' })
    }
  })

  test('refuses every entry that is not a regular file', () => {
    for (const type of [
      'symlink',
      'hardlink',
      'char-device',
      'block-device',
      'fifo',
      'other',
    ] as const) {
      expect(bundleEntryRefusal(file('public/passwd', { type }))).toEqual({
        path: 'public/passwd',
        rule: 'not-a-regular-file',
      })
    }
  })

  test('refuses TypeScript anywhere, in any letter case', () => {
    for (const path of [
      'project/hooks.ts',
      'public/widget.TSX',
      'seed/loader.mts',
      'public/a.cts',
    ]) {
      expect(bundleEntryRefusal(file(path))).toEqual({ path, rule: 'typescript' })
    }
  })

  test('refuses an executable by mode bit, whoever may run it', () => {
    for (const mode of [0o755, 0o744, 0o654, 0o645]) {
      expect(bundleEntryRefusal(file('public/tools/cleanup.txt', { mode }))?.rule).toBe(
        'executable'
      )
    }
  })

  test('refuses an executable by its first bytes, whatever its name', () => {
    const heads = [
      Uint8Array.from([0x7f, 0x45, 0x4c, 0x46]), // ELF
      Uint8Array.from([0xcf, 0xfa, 0xed, 0xfe]), // Mach-O 64-bit
      Uint8Array.from([0xfe, 0xed, 0xfa, 0xce]), // Mach-O 32-bit
      Uint8Array.from([0xca, 0xfe, 0xba, 0xbe]), // Mach-O universal
      Uint8Array.from([0x4d, 0x5a, 0x90, 0x00]), // PE
      text('#!/bin/sh\n'),
    ]
    for (const head of heads) {
      expect(bundleEntryRefusal(file('public/img/hero.png', { head }))?.rule).toBe('executable')
    }
  })

  test('lets a browser script through, even one that is not under js/', () => {
    expect(
      bundleEntryRefusal(file('public/menu.js', { head: text('document.query') }))
    ).toBeUndefined()
  })
})

describe('caseCollisions', () => {
  test('pairs two paths that differ only by case, and nothing else', () => {
    expect(
      caseCollisions(['public/Logo.svg', 'public/robots.txt', 'public/logo.svg', 'seed/a.yaml'])
    ).toEqual([['public/Logo.svg', 'public/logo.svg']])
    expect(caseCollisions(['public/a.svg', 'public/b.svg'])).toEqual([])
  })

  test('pairs two paths a disk folds beyond lower-casing: long s, Kelvin sign, accent form', () => {
    expect(caseCollisions(['public/sitemap.xml', 'public/\u017Fitemap.xml'])).toEqual([
      ['public/sitemap.xml', 'public/\u017Fitemap.xml'],
    ])
    expect(caseCollisions(['public/kiosk.svg', 'public/\u212Aiosk.svg'])).toEqual([
      ['public/kiosk.svg', 'public/\u212Aiosk.svg'],
    ])
    expect(caseCollisions(['public/caf\u00E9.svg', 'public/cafe\u0301.svg'])).toEqual([
      ['public/caf\u00E9.svg', 'public/cafe\u0301.svg'],
    ])
  })

  test('keeps two names that differ by more than case or accent encoding', () => {
    expect(caseCollisions(['public/kiosk.svg', 'public/kiosque.svg'])).toEqual([])
  })

  test('pairs every later spelling with the first one, and never a path with itself', () => {
    expect(
      caseCollisions(['public/Logo.svg', 'public/Logo.svg', 'public/logo.svg', 'public/LOGO.svg'])
    ).toEqual([
      ['public/Logo.svg', 'public/logo.svg'],
      ['public/Logo.svg', 'public/LOGO.svg'],
    ])
  })

  test('judges an archive of many entries in one pass', () => {
    const paths = Array.from({ length: 50_000 }, (_, index) => `public/f${index}.txt`)
    const started = performance.now()
    expect(caseCollisions(paths)).toEqual([])
    expect(performance.now() - started).toBeLessThan(5000)
  })
})

describe('writtenFileMode', () => {
  test('drops execute, setuid, setgid and sticky bits and keeps read and write', () => {
    expect(writtenFileMode(0o6644)).toBe(0o644)
    expect(writtenFileMode(0o1666)).toBe(0o666)
    expect(writtenFileMode(0o600)).toBe(0o600)
  })
})
