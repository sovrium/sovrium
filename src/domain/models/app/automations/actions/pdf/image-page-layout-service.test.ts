/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { layImageOnPage, PAPER_SIZES, type ImageLayoutRequest } from './image-page-layout-service'

const A4 = PAPER_SIZES.A4

const request = (overrides: Partial<ImageLayoutRequest>): ImageLayoutRequest => ({
  picture: { width: 800, height: 400 },
  pageSize: 'A4',
  orientation: 'auto',
  fit: 'contain',
  margin: 0,
  ...overrides,
})

describe('layImageOnPage', () => {
  test('auto orientation turns the page landscape for a wide picture', () => {
    expect(layImageOnPage(request({})).page).toEqual({ width: A4.height, height: A4.width })
  })

  test('auto orientation keeps a tall picture portrait', () => {
    const layout = layImageOnPage(request({ picture: { width: 300, height: 600 } }))
    expect(layout.page).toEqual(A4)
  })

  test('contain keeps the whole picture, centred inside the margin', () => {
    const { picture } = layImageOnPage(request({ orientation: 'portrait', margin: 36 }))
    expect(picture.x).toBeCloseTo(36)
    expect(picture.width).toBeCloseTo(A4.width - 72)
    expect(picture.height).toBeCloseTo((A4.width - 72) / 2)
    expect(picture.y + picture.height / 2).toBeCloseTo(A4.height / 2)
  })

  test('stretch fills the area inside the margin', () => {
    const { picture } = layImageOnPage(
      request({ orientation: 'portrait', fit: 'stretch', margin: 36 })
    )
    expect(picture).toEqual({ x: 36, y: 36, width: A4.width - 72, height: A4.height - 72 })
  })

  test('cover fills the area and runs past it, cut to the clip', () => {
    const layout = layImageOnPage(request({ orientation: 'portrait', fit: 'cover' }))
    expect(layout.picture.height).toBeCloseTo(A4.height)
    expect(layout.picture.width).toBeGreaterThan(A4.width)
    expect(layout.clip).toEqual({ x: 0, y: 0, width: A4.width, height: A4.height })
  })

  test('pageSize image makes the page the picture, one pixel to one point', () => {
    const layout = layImageOnPage(
      request({ pageSize: 'image', picture: { width: 640, height: 480 } })
    )
    expect(layout.page).toEqual({ width: 640, height: 480 })
    expect(layout.picture).toEqual({ x: 0, y: 0, width: 640, height: 480 })
  })
})
