/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the desktop sidecar staging helper.
 *
 * `isPlaceholder` is the one that earned a test. Its first implementation sized
 * the read buffer with `PLACEHOLDER_BANNER.length` — a UTF-16 code-unit count —
 * against a file written as UTF-8, where the banner's em-dash is three bytes
 * rather than one. It therefore read two bytes short, never matched, and
 * reported every placeholder as a real binary: the exact direction in which the
 * mistake is silent, because "already staged, left untouched" reads like
 * success.
 */

import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { isPlaceholder, PLACEHOLDER_BANNER, sidecarName } from './stage-desktop-sidecar'

/** Every scratch directory this file creates, removed once its tests finish. */
const scratchDirs: string[] = []
const trackScratch = (dir: string): string => {
  scratchDirs.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of scratchDirs) rmSync(dir, { recursive: true, force: true })
})

const write = (contents: string | Uint8Array): string => {
  const path = join(trackScratch(mkdtempSync(join(tmpdir(), 'sovrium-sidecar-'))), 'sovrium')
  writeFileSync(path, contents)
  return path
}

describe('sidecarName', () => {
  test('appends the triple, and `.exe` only on Windows', () => {
    expect(sidecarName('aarch64-apple-darwin')).toBe('sovrium-aarch64-apple-darwin')
    expect(sidecarName('x86_64-unknown-linux-gnu')).toBe('sovrium-x86_64-unknown-linux-gnu')
    expect(sidecarName('x86_64-pc-windows-msvc')).toBe('sovrium-x86_64-pc-windows-msvc.exe')
  })
})

describe('isPlaceholder', () => {
  test('recognises its own stub — the multi-byte banner must not truncate the read', () => {
    expect(isPlaceholder(write(`${PLACEHOLDER_BANNER}echo hi\n`))).toBe(true)
  })

  test('a real binary is not a placeholder', () => {
    // A Mach-O magic number, which shares no prefix with the banner.
    expect(isPlaceholder(write(new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0x00])))).toBe(false)
  })

  test('a file SHORTER than the banner is not a placeholder', () => {
    // The read returns fewer bytes than asked for; treating a short read as a
    // match would classify a truncated download as a stub and silently
    // overwrite it.
    expect(isPlaceholder(write('#!/bin/sh\n'))).toBe(false)
  })

  test('a missing file is not a placeholder', () => {
    expect(isPlaceholder(join(tmpdir(), 'sovrium-does-not-exist-9f2c'))).toBe(false)
  })
})
