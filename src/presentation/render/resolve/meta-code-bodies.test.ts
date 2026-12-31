/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { mapStringsDeep } from '@/domain/kernel/config-parsing/map-strings-deep'
import { withAuthoredMetaCode } from './meta-code-bodies'
import type { Page } from '@/domain/models/app/pages'

const asMeta = (value: unknown): Page['meta'] => value as Page['meta']

/** A pass that fills `$v` everywhere, as a deep string walk does. */
const fillAll = (meta: Page['meta']): Page['meta'] =>
  asMeta(mapStringsDeep(meta, (text) => text.replaceAll('$v', "x'; alert(1); //")))

describe('withAuthoredMetaCode', () => {
  const authored = asMeta({
    title: 'Post $v',
    analytics: {
      providers: [
        { name: 'plausible', initScript: "window.t = '$v'", scripts: [{ src: '/a.js?$v' }] },
        { name: 'custom' },
      ],
    },
    customElements: [
      { type: 'style', content: '.a { color: red } /* $v */' },
      { type: 'meta', attrs: { name: 'x', content: '$v' } },
    ],
  })

  test('keeps an analytics initScript and a custom element body exactly as written', () => {
    const out = withAuthoredMetaCode(authored, fillAll(authored)) as unknown as {
      readonly title: string
      readonly analytics: { readonly providers: readonly Record<string, unknown>[] }
      readonly customElements: readonly Record<string, unknown>[]
    }
    expect(out.analytics.providers[0]?.['initScript']).toBe("window.t = '$v'")
    expect(out.customElements[0]?.['content']).toBe('.a { color: red } /* $v */')
  })

  test('lets every other leaf keep its substituted value', () => {
    const out = withAuthoredMetaCode(authored, fillAll(authored)) as unknown as {
      readonly title: string
      readonly analytics: { readonly providers: readonly Record<string, unknown>[] }
      readonly customElements: readonly Record<string, unknown>[]
    }
    expect(out.title).toBe("Post x'; alert(1); //")
    expect(out.analytics.providers[1]).toEqual({ name: 'custom' })
    expect(out.customElements[1]).toEqual({
      type: 'meta',
      attrs: { name: 'x', content: "x'; alert(1); //" },
    })
  })

  test('returns a meta without analytics or custom elements unchanged in shape', () => {
    const plain = asMeta({ title: 'Hello $v' })
    expect(withAuthoredMetaCode(plain, fillAll(plain))).toEqual(
      asMeta({ title: "Hello x'; alert(1); //" })
    )
    expect(withAuthoredMetaCode(undefined, undefined)).toBeUndefined()
  })
})
