/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { getSovriumVersionSync } from '@/infrastructure/process/version'
import { withDesignSystemScope } from './design-system-scope'
import { buildSourceCSS } from './source-css'
import {
  cssCompileKey,
  cssCompilePath,
  engineCssFingerprintOf,
  getVersionedCssPath,
  precompiledStampOf,
  versionedCssHashOf,
  VERSIONED_CSS_FILE_PATTERN,
} from './versioned-css-path'
import type { App } from '@/domain/models/app'

const appWith = (design: App['design']): App => ({
  name: 'Shop',
  description: 'Test',
  languages: {
    default: 'en',
    supported: [{ code: 'en', locale: 'en-US', label: 'English' }] as const,
  },
  pages: [],
  design,
})

const APP_INPUTS = 'design:{}|candidates:flex,grid'

describe('versioned stylesheet URL', () => {
  test('two different engine stylesheets give two different URLs for the same app', () => {
    const before = engineCssFingerprintOf(
      '1.0.0',
      "@font-face { src: url('fonts/geist-aaaaaaaa.woff2') }",
      'postcss'
    )
    const after = engineCssFingerprintOf(
      '1.0.0',
      "@font-face { src: url('fonts/geist-bbbbbbbb.woff2') }",
      'postcss'
    )

    expect(versionedCssHashOf(APP_INPUTS, before)).not.toBe(versionedCssHashOf(APP_INPUTS, after))
  })

  test('an engine upgrade moves the URL even when the source CSS is identical', () => {
    const source = buildSourceCSS()

    expect(
      versionedCssHashOf(APP_INPUTS, engineCssFingerprintOf('1.0.0', source, 'postcss'))
    ).not.toBe(versionedCssHashOf(APP_INPUTS, engineCssFingerprintOf('1.1.0', source, 'postcss')))
  })

  test('the two compile paths stamp one version and one source text differently', () => {
    // The binary compiles native-free and a source checkout through PostCSS;
    // their bytes differ, so a file one wrote must never pass as the other's.
    const source = buildSourceCSS()

    expect(engineCssFingerprintOf('1.0.0', source, 'native-free')).not.toBe(
      engineCssFingerprintOf('1.0.0', source, 'postcss')
    )
  })

  test('different app inputs under one engine give different URLs', () => {
    const engine = engineCssFingerprintOf('1.0.0', buildSourceCSS(), 'postcss')

    expect(versionedCssHashOf(APP_INPUTS, engine)).not.toBe(
      versionedCssHashOf(`${APP_INPUTS},hidden`, engine)
    )
  })

  test('the same app under the same engine keeps its URL', () => {
    const engine = engineCssFingerprintOf('1.0.0', buildSourceCSS(), 'postcss')

    expect(versionedCssHashOf(APP_INPUTS, engine)).toBe(versionedCssHashOf(APP_INPUTS, engine))
  })

  test('the linked path matches the pattern the stylesheet route serves', () => {
    const path = getVersionedCssPath({ name: 'shop' } as App)

    expect(path).toMatch(new RegExp(`^/assets/${VERSIONED_CSS_FILE_PATTERN}$`))
  })
})

/**
 * The first line of a pre-compiled stylesheet. A server compares it against
 * its own before serving the file, so the stamp has to be stable across two
 * builds of one config, move with the design, and — for the test harness's
 * generic file — be exactly the stamp of an app whose compile IS the generic
 * one, the only app `acceptsPrecompiledStamp` serves that file to.
 */
describe('pre-compiled stylesheet stamp', () => {
  test('one config under one engine stamps the same twice', () => {
    const app = appWith({ colors: { primary: '#16a34a' } })
    expect(precompiledStampOf(app)).toBe(precompiledStampOf(app))
    // Two equal configs in two objects — a rebuilt process, not a memo hit.
    expect(precompiledStampOf(appWith({ colors: { primary: '#16a34a' } }))).toBe(
      precompiledStampOf(app)
    )
  })

  test('a design change changes the stamp', () => {
    expect(precompiledStampOf(appWith({ colors: { primary: '#16a34a' } }))).not.toBe(
      precompiledStampOf(appWith(undefined))
    )
  })

  test('the generic, app-free stamp is the stamp of an app declaring nothing', () => {
    // The harness writes ONE file for every zero-config test server under this
    // stamp. It holds the core set alone, under the default design: exactly
    // what an undesigned app declaring no component type compiles, so that
    // app mints the same stamp and is served the file. A designed app, or one
    // drawing a component with styles of its own, mints another.
    expect(precompiledStampOf()).toBe(precompiledStampOf(undefined))
    expect(precompiledStampOf(appWith(undefined))).toBe(precompiledStampOf())
    expect(precompiledStampOf(appWith({ colors: { primary: '#16a34a' } }))).not.toBe(
      precompiledStampOf()
    )
  })

  test('a console surface scoped onto an app never stamps as that app', () => {
    // The console's compile carries the operator's design system as a SCOPED
    // token layer the operator's own compile never holds, so the file
    // `sovrium build` wrote for the operator can never pass as the console's —
    // whether the operator declared a design or not.
    const operator = appWith({ colors: { primary: '#16a34a' } })
    const consoleSurface = withDesignSystemScope(appWith(undefined), operator)
    expect(precompiledStampOf(consoleSurface)).not.toBe(precompiledStampOf(operator))
    expect(precompiledStampOf(consoleSurface)).not.toBe(precompiledStampOf(appWith(undefined)))
    expect(precompiledStampOf(consoleSurface)).not.toBe(precompiledStampOf())
    expect(
      precompiledStampOf(withDesignSystemScope(appWith(undefined), appWith(undefined)))
    ).not.toBe(precompiledStampOf(appWith(undefined)))
  })

  test('the stamp has the shape the spec contract pins', () => {
    expect(precompiledStampOf()).toMatch(/^[^\s*]+$/)
  })

  test('the stamp is the compile-cache key digested under this engine, nothing more or less', () => {
    // Equal stamps therefore mean equal compiles: the gate on the file is the
    // gate on the in-memory cache, so a file can never be served where the
    // cache would have recompiled.
    const engine = engineCssFingerprintOf(
      getSovriumVersionSync(),
      buildSourceCSS(),
      cssCompilePath()
    )
    const designed = appWith({ colors: { primary: '#16a34a' } })
    expect(precompiledStampOf(designed)).toBe(versionedCssHashOf(cssCompileKey(designed), engine))
    expect(precompiledStampOf()).toBe(versionedCssHashOf(cssCompileKey(), engine))
    // A console surface's key carries the scope segment the operator's never does.
    const consoleSurface = withDesignSystemScope(appWith(undefined), designed)
    expect(cssCompileKey(consoleSurface)).toContain('::ds-scope::')
    expect(cssCompileKey(designed)).not.toContain('::ds-scope::')
  })
})
