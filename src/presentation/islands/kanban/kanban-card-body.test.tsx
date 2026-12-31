/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { KanbanCardBody } from './kanban-card-body'
import type { TableRecord } from '../runtime/types'
import type { ComponentProps } from 'react'

const condition = { field: 'profit', neq: 12 }
const unlessTwelve = { visibility: { record: condition } }
const marked = { ...unlessTwelve, _onlyWhereCarried: [condition] }
const text = (content: string, more: object = {}) => ({ type: 'text', content, ...more })

const drawn = (children: readonly object[], record: object): string =>
  renderToStaticMarkup(
    <KanbanCardBody
      card={{ children } as unknown as ComponentProps<typeof KanbanCardBody>['card']}
      record={{ id: '1', ...record } as TableRecord}
      coverImageSrc={undefined}
    />
  ).replace(/<[^>]*>/g, ' ')

describe('a part of a board card', () => {
  const children = [
    text('plain', unlessTwelve),
    text('held', marked),
    { type: 'container', children: [text('nested', marked)] },
    { type: 'container', ...marked, children: [text('boxed')] },
  ]
  const wordsOn = (record: object) => drawn(children, record).split(/\s+/).filter(Boolean)

  test('is drawn where the record carries the field it is marked for', () => {
    expect(wordsOn({ profit: 700 })).toEqual(['plain', 'held', 'nested', 'boxed'])
    expect(wordsOn({ profit: null })).toEqual(['plain', 'held', 'nested', 'boxed'])
    expect(wordsOn({})).toEqual(['plain'])
    expect(wordsOn({ profit: 12 })).toEqual([])
  })
})
