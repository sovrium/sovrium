/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { OPERATOR_CONSOLE_APP_NAME } from '@/domain/models/app/admin/admin-data-nav'
import { buildSourceCSS } from './source-css'
import { appSetsTypeset } from './typeset-gate'
import { cssCompileKey } from './versioned-css-path'
import type { App } from '@/domain/models/app'

const page = (extra: Record<string, unknown>): Record<string, unknown> => ({
  id: '1',
  name: 'home',
  path: '/',
  components: [],
  ...extra,
})

const appOf = (...pages: readonly Record<string, unknown>[]): App =>
  ({ name: 'test-app', pages }) as unknown as App

const container = (className: string): App =>
  appOf(page({ components: [{ type: 'container', props: { className } }] }))

const PLAIN = appOf(page({ components: [{ type: 'text', element: 'h1', content: 'Hello' }] }))

describe('appSetsTypeset', () => {
  test('an app with no prose leaves Typeset out', () => {
    expect(appSetsTypeset(PLAIN)).toBe(false)
  })

  test('each markdown trigger brings it in', () => {
    expect(appSetsTypeset(appOf(page({ markdown: { content: '# Notes' } })))).toBe(true)
    expect(
      appSetsTypeset(
        appOf(page({ contentDir: { directory: 'content/docs', slugFrom: 'filepath' } }))
      )
    ).toBe(true)
    expect(appSetsTypeset(appOf(page({ source: { file: 'content/About.MD' } })))).toBe(true)
  })

  test('a non-markdown source file does not', () => {
    expect(appSetsTypeset(appOf(page({ source: { file: 'public/embed.html' } })))).toBe(false)
  })

  test('an ai-chat component brings it in', () => {
    expect(appSetsTypeset(appOf(page({ components: [{ type: 'ai-chat' }] })))).toBe(true)
  })

  test('an authored typeset class brings it in, a lookalike does not', () => {
    expect(appSetsTypeset(container('typeset mx-auto max-w-2xl'))).toBe(true)
    expect(appSetsTypeset(container('typeset-docs-like mx-auto'))).toBe(false)
  })

  test('the generic compile, a config declaring nothing, leaves it out', () => {
    expect(appSetsTypeset()).toBe(false)
  })

  test('it is kept wherever the narrowing cannot be trusted', () => {
    expect(appSetsTypeset({ name: OPERATOR_CONSOLE_APP_NAME } as App)).toBe(true)
    // A `$` type is resolved at render time, so the declared types are unknown.
    expect(appSetsTypeset(appOf(page({ components: [{ type: '$kind' }] })))).toBe(true)
  })
})

describe('the gate reaches the stylesheet and its key', () => {
  const DOCS = appOf(page({ markdown: { layout: 'docs', content: '# Guide' } }))

  test('the source CSS carries Typeset and its presets only when the app sets prose', () => {
    expect(buildSourceCSS(PLAIN)).not.toContain('.typeset')
    const docs = buildSourceCSS(DOCS)
    expect(docs).toContain('shadcn/typeset')
    expect(docs).toContain('.typeset-docs')
    expect(docs).toContain('.typeset-chat')
    expect(buildSourceCSS()).not.toContain('.typeset')
  })

  test('two apps differing only in prose never share a compile key', () => {
    const withProse = appOf(
      page({ components: [{ type: 'text', element: 'h1', content: 'Hello' }] }),
      page({ id: '2', name: 'notes', path: '/notes', markdown: { content: '# Notes' } })
    )
    expect(cssCompileKey(withProse)).not.toBe(cssCompileKey(PLAIN))
    expect(cssCompileKey(PLAIN).endsWith(':no-typeset')).toBe(true)
  })
})
