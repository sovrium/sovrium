/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeAppConfigObject } from './decode-app-config'

const appWithSelect = (select: Readonly<Record<string, unknown>>) => ({
  name: 'probe',
  pages: [
    {
      name: 'home',
      path: '/',
      components: [{ type: 'select', options: [{ label: 'A', value: 'a' }], ...select }],
    },
  ],
})

/** The same config as an imported `app.ts` hands it over, and as JSON carries it. */
const bothShapes = (config: object) => ({
  imported: decodeAppConfigObject(config).valid,
  serialised: decodeAppConfigObject(JSON.parse(JSON.stringify(config))).valid,
})

describe('decodeAppConfigObject — an undefined-valued key is an absent key', () => {
  test('a refused key set to undefined is accepted in both shapes', () => {
    expect(bothShapes(appWithSelect({ searchPlaceholder: undefined }))).toEqual({
      imported: true,
      serialised: true,
    })
  })

  test('an unknown key set to undefined is accepted in both shapes', () => {
    expect(bothShapes(appWithSelect({ notAnOption: undefined }))).toEqual({
      imported: true,
      serialised: true,
    })
  })

  test('a refused key with a value is still refused in both shapes, by name', () => {
    const config = appWithSelect({ searchPlaceholder: 'Search…' })
    expect(bothShapes(config)).toEqual({ imported: false, serialised: false })
    const result = decodeAppConfigObject(config)
    expect(result.valid ? '' : result.errors.join('\n')).toContain('type: combobox')
  })

  test('the accepted app carries no trace of the undefined key', () => {
    const result = decodeAppConfigObject(appWithSelect({ searchPlaceholder: undefined }))
    const select = result.valid ? result.app.pages?.[0]?.components?.[0] : undefined
    expect(select === undefined ? true : 'searchPlaceholder' in select).toBe(false)
  })

  // A defaulted option set to `undefined` gets its default, in both shapes. The
  // schema's own default fires only on an ABSENT key (Effect 4.2 made that the
  // documented contract), so this holds because the pipeline drops the key first.
  test('a defaulted option set to undefined gets its default in both shapes', () => {
    const config = {
      name: 'probe',
      pages: [
        {
          name: 'home',
          path: '/',
          components: [{ type: 'code', content: 'bun install', copy: undefined }],
        },
      ],
    }
    const copyOf = (result: ReturnType<typeof decodeAppConfigObject>) => {
      const component = result.valid ? result.app.pages?.[0]?.components?.[0] : undefined
      return component !== undefined && 'copy' in component ? component.copy : 'refused'
    }
    expect(copyOf(decodeAppConfigObject(config))).toBe(true)
    expect(copyOf(decodeAppConfigObject(JSON.parse(JSON.stringify(config))))).toBe(true)
  })
})
