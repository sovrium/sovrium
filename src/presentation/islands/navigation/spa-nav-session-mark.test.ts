/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  SECURE_SESSION_MARK_COOKIE,
  SESSION_MARK_ATTRIBUTE,
  SESSION_MARK_COOKIE,
} from '@/presentation/api/middleware/session-mark'
import { MARK_STAMP, markOf, sessionMarkIn, watchSession } from './spa-nav-session-mark'

describe('the session mark the page reads', () => {
  test('is spelled as the server writes it', () => {
    expect(sessionMarkIn(`${SESSION_MARK_COOKIE}=m1`)).toBe('m1')
    expect(sessionMarkIn(`theme=dark; ${SECURE_SESSION_MARK_COOKIE}=m2`)).toBe('m2')
    expect(MARK_STAMP).toBe(SESSION_MARK_ATTRIBUTE)
  })

  test('is empty when the browser holds none, as for a visitor', () => {
    expect(sessionMarkIn('')).toBe('')
    expect(sessionMarkIn('theme=dark; lang=fr')).toBe('')
    expect(sessionMarkIn(`x${SESSION_MARK_COOKIE}=m1`)).toBe('')
  })

  test('never reads as a mark when the browser holds two', () => {
    const two = sessionMarkIn(`${SESSION_MARK_COOKIE}=m1; ${SECURE_SESSION_MARK_COOKIE}=m1`)
    expect(two).not.toBe('m1')
    expect(two).not.toBe('')
  })
})

/** A region's markup, its opening tag carrying `stamp`. */
const region = (stamp: string): string => `<main id="main-content"${stamp}><p>x</p></main>`

describe('the session the store is filled under', () => {
  test('is the one the opening page names, even when the browser changed before the engine came', () => {
    const watch = watchSession('m1', () => `${SESSION_MARK_COOKIE}=m2`)
    expect(watch.changed()).toBe(true)
  })

  test('is the browser’s as the engine starts, when the opening page names none', () => {
    const jar = { cookies: `${SESSION_MARK_COOKIE}=m1` }
    const watch = watchSession(null, () => jar.cookies)
    expect(watch.changed()).toBe(false)
    jar.cookies = ''
    expect(watch.changed()).toBe(true)
  })

  test('a visitor with no mark and an empty stamp hold the same session', () => {
    expect(watchSession('', () => 'theme=dark').changed()).toBe(false)
  })

  test('an answer naming another session is not the store’s; one naming none (a static host) is', () => {
    const watch = watchSession('m1', () => `${SESSION_MARK_COOKIE}=m1`)
    expect(watch.names(region(` ${MARK_STAMP}="m2"`))).toBe(true)
    expect(watch.names(region(` ${MARK_STAMP}=""`))).toBe(true)
    expect(watch.names(region(` ${MARK_STAMP}="m1"`))).toBe(false)
    expect(watch.names(region(''))).toBe(false)
  })

  test('only the region’s own tag names its mark, never the content it holds', () => {
    expect(markOf(`<main id="main-content"><p ${MARK_STAMP}="m9">x</p></main>`)).toBeUndefined()
    expect(markOf(`<main ${MARK_STAMP}="m1" id="main-content">x</main>`)).toBe('m1')
  })
})
