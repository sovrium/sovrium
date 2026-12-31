/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SPECIMEN_BY_TYPE } from './catalog-specimens'
import {
  kitSpecimenComponent,
  OPEN_OVERLAY_SPECIMEN_BY_TYPE,
  OPEN_OVERLAY_SPECIMENS,
} from './open-overlays'

describe('the open overlay specimens', () => {
  test('cover the four overlays a kit draws open, one each', () => {
    expect(OPEN_OVERLAY_SPECIMENS.map((specimen) => specimen.type)).toEqual([
      'sheet',
      'dialog',
      'alert-dialog',
      'drawer',
    ])
    expect(OPEN_OVERLAY_SPECIMEN_BY_TYPE.size).toBe(4)
  })

  test('each is filed under the type it draws and asks to be drawn open', () => {
    for (const specimen of OPEN_OVERLAY_SPECIMENS) {
      const drawn = specimen.component as unknown as {
        readonly type: string
        readonly props: Readonly<Record<string, unknown>>
      }
      expect(drawn.type).toBe(specimen.type)
      expect(drawn.props['specimenOpen']).toBe(true)
    }
  })

  test('each carries words, so the kit draws a panel rather than an empty box', () => {
    for (const specimen of OPEN_OVERLAY_SPECIMENS) {
      const drawn = specimen.component as unknown as Readonly<Record<string, unknown>> & {
        readonly props: Readonly<Record<string, unknown>>
      }
      const title = drawn['title'] ?? drawn.props['title']
      expect(typeof title, specimen.type).toBe('string')
    }
  })
})

describe('kitSpecimenComponent', () => {
  test('answers an overlay with the specimen drawn open', () => {
    expect(kitSpecimenComponent('sheet')).toBe(OPEN_OVERLAY_SPECIMEN_BY_TYPE.get('sheet'))
  })

  test('answers any other type with the catalogue specimen', () => {
    expect(kitSpecimenComponent('badge')).toBe(SPECIMEN_BY_TYPE.get('badge')?.component)
  })

  test('answers nothing for a type the kit cannot draw', () => {
    expect(kitSpecimenComponent('not-a-type')).toBeUndefined()
  })
})
