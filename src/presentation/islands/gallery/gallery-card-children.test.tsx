/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderToReadableStream } from 'react-dom/server'
import { GalleryBodyChild } from './gallery-card-children'
import type { TableRecord } from '../runtime/types'

const record = { field: 'profit', neq: 12 }
const unlessTwelve = { visibility: { record } }
const MARK = { _onlyWhereCarried: [record] }
const NO_CLASSES = { avatar: '', badge: '' }
const text = (content: string, more: object = {}) => ({ type: 'text', content, ...more })

const drawn = async (child: object, fields: object): Promise<string> => {
  const card = (
    <GalleryBodyChild
      child={child as Readonly<Record<string, unknown>>}
      record={{ id: '1', ...fields } as TableRecord}
      index={0}
      classes={NO_CLASSES}
    />
  )
  const html = await new Response(await renderToReadableStream(card)).text()
  return html.replace(/<script[\s\S]*?<\/script>|<[^>]*>/g, '')
}

describe('a part of a gallery card', () => {
  test.each([
    ['a text', text('Worth it', { ...unlessTwelve, ...MARK })],
    ['a text gated in its props', text('Worth it', { props: unlessTwelve, ...MARK })],
    ['a button', { type: 'button', content: 'Worth it', visibleWhen: record, ...MARK }],
    ['a layout', { type: 'flex', children: [text('Worth it')], ...unlessTwelve, ...MARK }],
    ['a nested text', { type: 'flex', children: [text('Worth it', { ...unlessTwelve, ...MARK })] }],
  ])('drawn as %s follows its mark', async (_name, child) => {
    expect(await drawn(child, { profit: 700 })).toBe('Worth it')
    expect(await drawn(child, { profit: null })).toBe('Worth it')
    expect(await drawn(child, {})).toBe('')
  })

  test('without a mark is read as written', async () => {
    expect(await drawn(text('Worth it', unlessTwelve), {})).toBe('Worth it')
    expect(await drawn(text('Worth it', unlessTwelve), { profit: 12 })).toBe('')
  })
})
