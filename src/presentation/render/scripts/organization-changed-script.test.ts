/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DRAWN_PAGE_SCRIPT } from './drawn-page-script'
import { ORGANIZATION_CHANGED_ASSET_PATH } from './organization-changed-asset'
import { ORGANIZATION_CHANGED_SCRIPT } from './organization-changed-script'

/** What the module, once loaded, answers a form whose send was refused: the names it claims. */
const claimedOf = (refusal: { readonly status: number; readonly body?: object }): string[] => {
  const heard = new Map<string, (event: unknown) => void>()
  const document = {
    addEventListener: (name: string, listener: (event: unknown) => void) =>
      heard.set(name, listener),
  }
  const module = ORGANIZATION_CHANGED_SCRIPT.replace('export default function', 'return function')
  new Function('document', module)(document)
  const claimed: string[] = []
  const claim = (name: string) => claimed.push(name)
  heard.get('sovrium:form-refused')?.({ detail: { ...refusal, claim } })
  return claimed
}

describe('what a page shows once told it was drawn in another organisation', () => {
  test('is a module the browser reads, giving one function', () => {
    const { exports } = new Bun.Transpiler({ loader: 'js' }).scan(ORGANIZATION_CHANGED_SCRIPT)
    expect(exports).toEqual(['default'])
  })

  test('is named by its own text, and by the page that may load it', () => {
    expect(ORGANIZATION_CHANGED_ASSET_PATH).toMatch(
      /^\/assets\/organization-changed-[0-9a-f]{8}\.js$/
    )
    expect(DRAWN_PAGE_SCRIPT).toContain(`import("${ORGANIZATION_CHANGED_ASSET_PATH}")`)
  })

  test('draws that refusal of a form, and leaves every other to it, a send never answered included', () => {
    expect(claimedOf({ status: 409, body: { error: 'organization_changed' } })).toEqual([''])
    expect(claimedOf({ status: 409, body: { error: 'conflict' } })).toEqual([])
    expect(claimedOf({ status: 0 })).toEqual([])
  })
})
