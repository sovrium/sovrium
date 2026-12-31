/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { islandPageReachOf, islandPreloadsOf, islandReachOf } from './island-reach'
import type { IslandChunkReader } from './island-preload-manifest'

/** A reader over an in-memory bundle. */
const readerOf = (files: Readonly<Record<string, string>>): IslandChunkReader => ({
  list: async () => Object.keys(files),
  read: async (path) => {
    const text = files[path]
    if (text === undefined) throw new Error(`no ${path}`)
    return text
  },
})

/** A minified bundle: an entry, a registry chunk, a shared runtime and four islands. */
const MINIFIED = readerOf({
  'island-entry-abc.js': 'import{a}from"./client-r.js";import"./client-s.js";a()',
  'client-s.js': 'export const s=1',
  'client-r.js':
    'import{S}from"./client-s.js";var q="a,b",g=()=>import("./command-island-1.js"),' +
    'm=S(()=>(v("k"),import("./kanban-island-2.js")));export const rv={command:g},' +
    'Lh={table:S(()=>import("./data-table-island-3.js")),kanban:m,"crud-form":S(()=>import("./crud-form-island-4.js")),rail:a},' +
    'ov=()=>(v("e"),import("./rich-text-editor-8.js")).then((t)=>t.default);export{ov}',
  'command-island-1.js': 'import"./cmdk-5.js";const x=()=>import("./command-dialog-6.js")',
  'cmdk-5.js': 'import"./client-s.js";export const c=1',
  'command-dialog-6.js': 'export const d=1',
  'kanban-island-2.js': 'export const k=1',
  'data-table-island-3.js': 'import"./grid-7.js";import{ov as e}from"./client-r.js";e()',
  'rich-text-editor-8.js': 'import"./tiptap-9.js"',
  'tiptap-9.js': 'export const t=1',
  'grid-7.js': 'export const g=1',
  'crud-form-island-4.js': 'export const f=1',
})

/** The same registry, unminified, its loaders named. */
const UNMINIFIED = readerOf({
  'island-client-x.js': 'import { ISLANDS } from "./chunks/registry-y.js";',
  'chunks/registry-y.js':
    'var loadCommand = () => import("./command-island-1.js");\n' +
    'export const ISLANDS = {\n  command: lazy(loadCommand),\n  "crud-form": lazy(() => import("./crud-form-island-4.js")),\n};',
  'chunks/command-island-1.js': 'export const c = 1',
  'chunks/crud-form-island-4.js': 'export const f = 1',
})

const page = (html: string) => islandPageReachOf(html)

describe('islandPageReachOf', () => {
  test('reads the island files a page names and the islands it mounts, woken or not', () => {
    const reach = page(
      '<template data-island-entry="/docs/assets/islands/island-entry-abc.js"></template>' +
        '<link rel="modulepreload" href="/assets/islands/chunks/a-1.js?v=2">' +
        '<div data-island="table"></div><div data-island-deferred="command"></div>' +
        '<script data-island-entry-script="" src="/assets/islands/island-entry-abc.js"></script>'
    )
    expect([...reach.files].toSorted()).toEqual(['chunks/a-1.js', 'island-entry-abc.js'])
    expect([...reach.types].toSorted()).toEqual(['command', 'table'])
  })
})

describe('islandReachOf', () => {
  test("writes the entry's closure and the palette's chunk with everything it imports, nothing else", async () => {
    const reach = await islandReachOf(MINIFIED, [
      page(
        '<template data-island-entry="/assets/islands/island-entry-abc.js"></template><div data-island-deferred="command"></div>'
      ),
    ])
    expect([...(reach ?? [])].toSorted()).toEqual([
      'client-r.js',
      'client-s.js',
      'cmdk-5.js',
      'command-dialog-6.js',
      'command-island-1.js',
      'island-entry-abc.js',
    ])
  })

  test('follows an identifier bound to a loader, and an inline import', async () => {
    const reach = await islandReachOf(MINIFIED, [
      page(
        '<script src="/assets/islands/island-entry-abc.js"></script><div data-island="kanban"></div>'
      ),
      page(
        '<script src="/assets/islands/island-entry-abc.js"></script><div data-island="table"></div>'
      ),
    ])
    expect(reach?.has('kanban-island-2.js')).toBe(true)
    expect(reach?.has('grid-7.js')).toBe(true)
    expect(reach?.has('crud-form-island-4.js')).toBe(false)
    expect(reach?.has('command-island-1.js')).toBe(false)
  })

  test('follows a loader an island imports from the registry, never for a page without it', async () => {
    const entry = '<script src="/assets/islands/island-entry-abc.js"></script>'
    const table = await islandReachOf(MINIFIED, [page(`${entry}<div data-island="table"></div>`)])
    expect(table?.has('rich-text-editor-8.js')).toBe(true)
    expect(table?.has('tiptap-9.js')).toBe(true)
    const kanban = await islandReachOf(MINIFIED, [page(`${entry}<div data-island="kanban"></div>`)])
    expect(kanban?.has('rich-text-editor-8.js')).toBe(false)
  })

  test('adds nothing for an island the entry carries itself', async () => {
    const reach = await islandReachOf(MINIFIED, [
      page(
        '<script src="/assets/islands/island-entry-abc.js"></script><div data-island="rail"></div>'
      ),
    ])
    expect(reach?.size).toBe(3)
  })

  test('answers undefined for a mounted island no registry names, so the caller writes everything', async () => {
    const reach = await islandReachOf(MINIFIED, [
      page(
        '<script src="/assets/islands/island-entry-abc.js"></script><div data-island="unknown"></div>'
      ),
    ])
    expect(reach).toBeUndefined()
  })

  test('reads an unminified registry, its chunks under chunks/', async () => {
    const reach = await islandReachOf(UNMINIFIED, [
      page(
        '<script src="/assets/islands/island-client-x.js"></script><div data-island="command"></div>'
      ),
    ])
    expect([...(reach ?? [])].toSorted()).toEqual([
      'chunks/command-island-1.js',
      'chunks/registry-y.js',
      'island-client-x.js',
    ])
  })

  test('writes no island file for pages that name none', async () => {
    expect((await islandReachOf(MINIFIED, [page('<p>plain</p>')]))?.size).toBe(0)
  })
})

describe('islandPreloadsOf', () => {
  test("traces each rendered type through the registry, never by its chunk's name", async () => {
    // `crud-form` is reached through an inline import, `kanban` through a loader
    // identifier: both are found where the browser finds them. The palette's
    // chunk and its lazy dialog are not on this page.
    const resolve = islandPreloadsOf(MINIFIED, 'island-entry-abc.js')

    expect(await resolve(['crud-form', 'kanban'])).toEqual([
      'client-r.js',
      'client-s.js',
      'crud-form-island-4.js',
      'kanban-island-2.js',
    ])
  })

  test("declares a display island's own chunk, not its sub-graph", async () => {
    const resolve = islandPreloadsOf(MINIFIED, 'island-entry-abc.js')

    expect(await resolve(['table'])).toEqual([
      'client-r.js',
      'client-s.js',
      'data-table-island-3.js',
    ])
  })

  test('reads an unminified registry, its chunks under chunks/', async () => {
    const resolve = islandPreloadsOf(UNMINIFIED, 'island-client-x.js')

    expect(await resolve(['command'])).toEqual([
      'chunks/registry-y.js',
      'chunks/command-island-1.js',
    ])
  })
})
