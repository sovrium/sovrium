/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderToReadableStream } from 'react-dom/server'
import { GalleryCardView } from './gallery-card'
import type { TableRecord } from '../runtime/types'
import type { ComponentProps } from 'react'

const condition = { field: 'profit', neq: 12 }
const button = { type: 'button', content: 'Call them', visibleWhen: condition }
const marked = { ...button, _onlyWhereCarried: [condition] }

/** The buttons of the overlay of a card drawn on a record of `fields`. */
const overlayButtonsOn = async (child: object, fields: object): Promise<readonly string[]> => {
  const card = { hoverOverlay: { children: [child] } }
  const view = (
    <GalleryCardView
      card={card as unknown as NonNullable<ComponentProps<typeof GalleryCardView>['card']>}
      record={{ id: '1', ...fields } as TableRecord}
    />
  )
  const html = await new Response(await renderToReadableStream(view)).text()
  return html.match(/<button[^>]*>[^<]*<\/button>/g) ?? []
}

describe('a button of the hover overlay', () => {
  test('the server marked is drawn where the record carries the field and meets its condition', async () => {
    expect(await overlayButtonsOn(marked, { profit: 700 })).toHaveLength(1)
    expect(await overlayButtonsOn(marked, { profit: null })).toHaveLength(1)
    expect(await overlayButtonsOn(marked, { profit: 12 })).toEqual([])
    expect(await overlayButtonsOn(marked, {})).toEqual([])
  })

  test('is the same button with a mark and without one', async () => {
    const plain = await overlayButtonsOn(button, { profit: 700 })
    expect(plain).toHaveLength(1)
    expect(await overlayButtonsOn(marked, { profit: 700 })).toEqual([...plain])
  })

  test('without a mark is drawn on every record', async () => {
    const gated = { ...button, visibility: { record: condition } }
    for (const child of [button, gated]) {
      expect(await overlayButtonsOn(child, {})).toHaveLength(1)
      expect(await overlayButtonsOn(child, { profit: 12 })).toHaveLength(1)
    }
  })
})
