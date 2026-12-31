/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  detectImportFormats,
  detectPageImportFormats,
  readImportSource,
  readPageImportSource,
} from './import-format-service'
import type { ImportSource } from './canonical-tokens-service'

const one = (text: string, path = 'tokens.json'): ImportSource => ({
  entry: path,
  files: [{ path, text }],
})

describe('detectImportFormats', () => {
  test('a decisive shape names its format', () => {
    expect(detectImportFormats(one('{"color":{"tokens":[]}}'))).toEqual(['claude-design'])
    expect(detectImportFormats(one('{"$themes":[],"core":{}}'))).toEqual(['tokens-studio'])
    expect(
      detectImportFormats(
        one('{"a":{"$type":"color","$value":"#000","$extensions":{"com.figma.scopes":[]}}}')
      )
    ).toEqual(['figma'])
    expect(detectImportFormats(one('{"resolutionOrder":[]}'))).toEqual(['dtcg'])
  })

  test('plain DTCG is dtcg, a legacy tree is Style Dictionary, a stylesheet is css', () => {
    expect(detectImportFormats(one('{"a":{"$type":"color","$value":"#000"}}'))).toEqual(['dtcg'])
    expect(detectImportFormats(one('{"a":{"value":"#000","type":"color"}}'))).toEqual([
      'style-dictionary',
    ])
    expect(detectImportFormats(one(':root { --a: #000; }', 'brand.css'))).toEqual(['css'])
  })

  test('two decisive shapes are both returned, and a non-token file none', () => {
    expect(detectImportFormats(one('{"color":{"tokens":[]},"$themes":[]}'))).toEqual([
      'claude-design',
      'tokens-studio',
    ])
    expect(detectImportFormats(one('{"name":"app","version":"1.0.0"}'))).toEqual([])
  })
})

const markdown = (frontMatter: unknown): ImportSource => ({
  entry: 'DESIGN.md',
  files: [{ path: 'DESIGN.md', text: ':root { --a: #000; }', frontMatter }],
})

describe('a DESIGN.md', () => {
  test('is detected by its front matter, and never read as a stylesheet', () => {
    expect(detectImportFormats(markdown({ colors: { primary: '#000' } }))).toEqual(['design-md'])
    expect(detectImportFormats(markdown({ name: 'Harbour Ops' }))).toEqual([])
  })

  test('the design-md adapter refuses a stylesheet', () => {
    expect(readImportSource(one(':root { --a: #000; }', 'brand.css'), 'design-md').ok).toBe(false)
  })
})

describe('readImportSource', () => {
  test('reads a source through the adapter of the format named', () => {
    const result = readImportSource(one('{"a":{"$type":"color","$value":"#000"}}'), 'dtcg')
    expect(result.ok).toBe(true)
  })
})

describe('detectPageImportFormats', () => {
  const figmaPage = JSON.stringify({
    format: 'sovrium.figma.page',
    version: 1,
    page: 'home',
    variables: [],
    boards: [],
    exported: [],
  })

  test('a Figma page document is a figma page drawing, and no token file', () => {
    expect(detectPageImportFormats(one(figmaPage, 'home.figma.json'))).toEqual(['figma'])
    expect(detectImportFormats(one(figmaPage, 'home.figma.json'))).toEqual([])
  })

  test('a Figma Variables file is no page drawing, and still reads as Figma tokens', () => {
    const variables =
      '{"a":{"$type":"color","$value":"#000","$extensions":{"com.figma.scopes":[]}}}'
    expect(detectPageImportFormats(one(variables))).toEqual([])
    expect(detectImportFormats(one(variables))).toEqual(['figma'])
  })

  test('a file that is no page drawing matches no page format', () => {
    expect(detectPageImportFormats(one('{"meeting":"Design review"}'))).toEqual([])
  })
})

describe('page mode', () => {
  const canvas: ImportSource = {
    entry: undefined,
    files: [
      { path: 'canvas.json', text: JSON.stringify({ v: 3, boards: { 'home/Home.dc.html': {} } }) },
      {
        path: 'home/Home.dc.html',
        text: '<x-dc><div data-sovrium-page="home"><h1 data-kit="text" data-sovrium-id="home:/components/0" data-kit-content>Hi</h1></div></x-dc>',
      },
    ],
  }

  test('a canvas index is a Claude Design page drawing, and no token file', () => {
    expect(detectPageImportFormats(canvas)).toEqual(['claude-design'])
    expect(detectImportFormats(canvas)).toEqual([])
  })

  test('a token file is no page drawing, so token detection is unchanged', () => {
    expect(detectPageImportFormats(one('{"color":{"tokens":[]}}'))).toEqual([])
    expect(detectImportFormats(one('{"color":{"tokens":[]}}'))).toEqual(['claude-design'])
  })

  test('reads a drawing through the page parse of the format named', () => {
    const parsed = readPageImportSource(canvas, 'claude-design')
    expect(parsed?.pages.map((page) => page.tree.nodes[0]?.content)).toEqual(['Hi'])
  })

  test("a Penpot archive's entries are detected by their manifest, and read by the Penpot parse", () => {
    const penpot: ImportSource = {
      entry: undefined,
      files: [
        { path: 'manifest.json', text: '{"type":"penpot/export-files","version":1,"files":[]}' },
      ],
    }
    expect(detectPageImportFormats(penpot)).toEqual(['penpot'])
    expect(readPageImportSource(penpot, 'penpot')).toEqual({
      format: 'penpot',
      pages: [],
      refused: [],
    })
  })
})
