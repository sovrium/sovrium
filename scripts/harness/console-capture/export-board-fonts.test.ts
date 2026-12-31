/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import {
  asConsoleBoard,
  BOARD_FONT_FILES,
  main,
  readFontFile,
  parseArgs,
  substituteDeclaredDefaults,
} from './export-board-fonts'

describe('readFontFile', () => {
  test('reads BOTH shipped faces as real woff2 bytes', () => {
    for (const path of Object.values(BOARD_FONT_FILES)) {
      const bytes = readFontFile(path)
      expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('wOF2')
      expect(bytes.length).toBeGreaterThan(10_000)
    }
  })

  test('writes the two file names the boards reference, and only those', () => {
    expect(Object.keys(BOARD_FONT_FILES).sort()).toEqual([
      'geist-mono-var.woff2',
      'geist-var.woff2',
    ])
  })

  test('refuses a file that is not a woff2', () => {
    expect(() => readFontFile(import.meta.path)).toThrow(/wOF2/)
  })
})

describe('substituteDeclaredDefaults', () => {
  const BOARD =
    '<style>.mark{background:{{accent}}}</style>' +
    `<script data-props='{"accent":{"editor":"color","default":"#515bc3","options":["#515bc3"]}}'></script>`

  test('fills each hole with the default its board declares', () => {
    const { html, unresolved } = substituteDeclaredDefaults(BOARD)
    expect(html).toContain('background:#515bc3')
    expect(html).not.toContain('{{accent}}')
    expect(unresolved).toEqual([])
  })

  test('leaves an undeclared hole as written and names it', () => {
    const { html, unresolved } = substituteDeclaredDefaults(`${BOARD}<i>{{tone}}</i>`)
    expect(html).toContain('{{tone}}')
    expect(unresolved).toEqual(['tone'])
  })
})

describe('parseArgs', () => {
  test('requires --out', () => {
    expect(() => parseArgs([])).toThrow(/--out/)
    expect(parseArgs(['--out', 'x', '--boards-from', 'b'])).toEqual({
      out: 'x',
      boardsFrom: 'b',
      consoleFrames: false,
    })
    expect(parseArgs(['--out', 'x', '--console-frames']).consoleFrames).toBe(true)
  })
})

describe('asConsoleBoard', () => {
  const BOARD =
    '<html><head><title>t</title></head><body><div class="art"><div class="strip">x</div>' +
    '<div class="screen"><aside class="sb"></aside></div></div></body></html>'

  test('marks the one screen as the .f frame and declares both spellings of both faces', () => {
    const out = asConsoleBoard(BOARD, 'Main.dc.html')
    expect(out).toContain('<div class="screen f">')
    for (const family of ['Geist Variable', 'Geist', 'Geist Mono Variable', 'Geist Mono'])
      expect(out).toContain(`font-family:'${family}'`)
    expect(out.indexOf('@font-face')).toBeLessThan(out.indexOf('<title>'))
  })

  test('refuses a board with no screen or two screens', () => {
    expect(() => asConsoleBoard('<head></head><div></div>', 'a')).toThrow(/draws 0/)
    expect(() =>
      asConsoleBoard('<head></head><div class="screen"></div><div class="screen"></div>', 'b')
    ).toThrow(/draws 2/)
  })
})

const board = (body: string): string => `<html><head></head><body>${body}</body></html>`

describe('exporting a boards folder', () => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-board-fonts-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const folder = (name: string, files: Readonly<Record<string, string>>): string => {
    const dir = join(root, name)
    mkdirSync(dir)
    for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text)
    return dir
  }

  test('--console-frames rewrites every board, beside the fonts, and leaves the source alone', () => {
    const screen = board('<div class="screen"></div>')
    const from = folder('boards', { 'A.dc.html': screen, 'B.dc.html': screen, 'canvas.json': '{}' })
    const out = join(root, 'out')
    expect(main(['--out', out, '--boards-from', from, '--console-frames'])).toBe(0)
    expect(readdirSync(out).sort()).toEqual([
      'A.dc.html',
      'B.dc.html',
      ...Object.keys(BOARD_FONT_FILES).sort(),
    ])
    for (const name of ['A.dc.html', 'B.dc.html']) {
      expect(readFileSync(join(out, name), 'utf8')).toContain('class="screen f"')
      expect(readFileSync(join(from, name), 'utf8')).toBe(screen)
    }
  })

  test('refuses a folder with a board that is not one screen, with no board, or absent', () => {
    const run = (from: string) => () =>
      main(['--out', join(root, 'refused'), '--boards-from', from, '--console-frames'])
    expect(run(folder('two', { 'C.dc.html': board('no screen') }))).toThrow(/C\.dc\.html draws 0/)
    expect(run(folder('none', { 'canvas.json': '{}' }))).toThrow(/no \*\.dc\.html/)
    expect(run(join(root, 'absent'))).toThrow(/cannot read/)
  })
})
