/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  asEngineBuiltPage,
  declaredApp,
  engineBuiltPageKind,
  isEngineBuiltPage,
  isEngineOrganizationPage,
} from './engine-built-page-service'

describe('the mark of a page the engine added', () => {
  const page = asEngineBuiltPage({ name: 'choose' }, 'choose-organization')

  test('names what the page is for, and outlives a copy of it', () => {
    expect(engineBuiltPageKind(page)).toBe('choose-organization')
    expect(engineBuiltPageKind({ ...page, name: 'other' })).toBe('choose-organization')
  })

  test('tells the two organisation pages from the sign-in page', () => {
    expect(isEngineOrganizationPage(page)).toBe(true)
    expect(isEngineOrganizationPage(asEngineBuiltPage({}, 'sign-in'))).toBe(false)
    expect(isEngineOrganizationPage({})).toBe(false)
  })

  test('is absent from a page of the app, and from what is written of one', () => {
    expect(isEngineBuiltPage({ name: 'choose' })).toBe(false)
    expect(JSON.stringify(page)).toBe('{"name":"choose"}')
  })
})

describe('declaredApp', () => {
  test('leaves out what the engine added, and is the same app when it added nothing', () => {
    const own = { pages: [{ name: 'home' }] }
    const added = { pages: [...own.pages, asEngineBuiltPage({ name: 'sign-in' }, 'sign-in')] }
    expect(declaredApp(added).pages).toEqual([{ name: 'home' }])
    expect(declaredApp(own)).toBe(own)
  })
})
