/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import {
  DRAWN_FOR_HEADER,
  SECURE_SESSION_MARK_COOKIE,
  SESSION_MARK_ATTRIBUTE,
  SESSION_MARK_COOKIE,
} from '@/presentation/api/middleware/session-mark'
import { DRAWN_PAGE_SCRIPT } from '@/presentation/render/scripts/drawn-page-script'
import { drawnForHeaders, drawnSessionMark } from './drawn-session-mark'

/** A page whose region names `region`, in a browser holding `cookie`. */
const show = (page: { readonly region?: string; readonly cookie?: string }): void => {
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      cookie: page.cookie ?? '',
      querySelector: (selector: string) =>
        selector === `[${SESSION_MARK_ATTRIBUTE}]` && page.region !== undefined
          ? {
              getAttribute: (name: string) =>
                name === SESSION_MARK_ATTRIBUTE ? page.region : null,
            }
          : null,
    },
  })
}

/** What a module does: its text without its comments. */
const codeOf = async (path: string): Promise<string> =>
  (await Bun.file(new URL(path, import.meta.url)).text()).replace(/\/\*[\s\S]*?\*\//g, '').trim()

describe('the mark a page names in what it sends', () => {
  const held = Object.getOwnPropertyDescriptor(globalThis, 'document')

  afterEach(() => {
    if (held === undefined) Reflect.deleteProperty(globalThis, 'document')
    else Object.defineProperty(globalThis, 'document', held)
  })

  test('is read under the names the server writes it with', () => {
    show({ region: 'm1', cookie: `${SESSION_MARK_COOKIE}=m2` })
    expect(drawnSessionMark()).toBe('m1')
    show({ cookie: `theme=dark; ${SESSION_MARK_COOKIE}=m2` })
    expect(drawnSessionMark()).toBe('m2')
    show({ cookie: `${SECURE_SESSION_MARK_COOKIE}=m3` })
    expect(drawnSessionMark()).toBe('m3')
  })

  test('is sent in the header the server reads', () => {
    expect(drawnForHeaders('m1')).toEqual({ [DRAWN_FOR_HEADER]: 'm1' })
    expect(DRAWN_PAGE_SCRIPT).toContain(`H="${DRAWN_FOR_HEADER}"`)
    expect(DRAWN_PAGE_SCRIPT).toContain(`"[${SESSION_MARK_ATTRIBUTE}]"`)
  })

  test('is read by the filter bar with a copy that does the same', async () => {
    const own = await codeOf('./drawn-session-mark.ts')
    expect(own).toContain('drawnSessionMark')
    expect(await codeOf('../filter-bar/drawn-session-mark.ts')).toBe(own)
  })
})
