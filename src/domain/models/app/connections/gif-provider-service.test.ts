/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { composerGifConnectionsOf, readGiphyAnswer } from './gif-provider-service'

const gif = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: `${id} GIF`,
  images: {
    original: { url: `https://media.example/${id}/giphy.gif`, width: '480', height: '270' },
    fixed_width: { url: `https://media.example/${id}/200w.gif`, width: '200', height: '113' },
  },
  ...extra,
})

describe('readGiphyAnswer', () => {
  test('reads a search answer into picks, in order, sizes as numbers', () => {
    const picks = readGiphyAnswer({ data: [gif('aaa'), gif('bbb')], meta: { status: 200 } })
    expect(picks.map((pick) => pick.id)).toEqual(['aaa', 'bbb'])
    expect(picks[0]).toEqual({
      id: 'aaa',
      title: 'aaa GIF',
      original: { url: 'https://media.example/aaa/giphy.gif', width: 480, height: 270 },
      preview: { url: 'https://media.example/aaa/200w.gif', width: 200, height: 113 },
    })
  })

  test('reads a one-GIF answer too', () => {
    expect(readGiphyAnswer({ data: gif('ccc') }).map((pick) => pick.id)).toEqual(['ccc'])
  })

  test('drops a result with a traversing id or no usable address, and caps at 24', () => {
    const bad = [gif('../x'), gif('ok', { images: { original: { url: 'javascript:alert(1)' } } })]
    expect(readGiphyAnswer({ data: bad })).toEqual([])
    const many = Array.from({ length: 30 }, (_, i) => gif(`g${String(i)}`))
    expect(readGiphyAnswer({ data: many })).toHaveLength(24)
    expect(readGiphyAnswer('nope')).toEqual([])
  })
})

describe('composerGifConnectionsOf', () => {
  test('names the connection a composer picks GIFs through, and no other', () => {
    const app = {
      pages: [
        {
          components: [
            {
              type: 'section',
              children: [
                {
                  type: 'form',
                  presentation: 'composer',
                  gif: { connection: 'giphy', field: 'gif' },
                },
              ],
            },
            { type: 'form', gif: { connection: 'not-a-composer', field: 'gif' } },
          ],
        },
      ],
    }
    expect([...composerGifConnectionsOf(app).keys()]).toEqual(['giphy'])
  })
})
