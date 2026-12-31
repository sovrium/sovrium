/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { webflowAssetPlaceOf } from './webflow-asset-path'

describe('webflowAssetPlaceOf', () => {
  test('resolves a reference against the folder of the page holding it', () => {
    expect(webflowAssetPlaceOf('index.html', 'images/x.png')).toEqual({
      kind: 'archive',
      path: 'images/x.png',
    })
    expect(webflowAssetPlaceOf('blog/post.html', '../images/x.png?v=2')).toEqual({
      kind: 'archive',
      path: 'images/x.png',
    })
    expect(webflowAssetPlaceOf('blog/post.html', './cover.jpg')).toEqual({
      kind: 'archive',
      path: 'blog/cover.jpg',
    })
  })

  test('collapses `.` and `..` segments inside the archive', () => {
    expect(webflowAssetPlaceOf('a/b/page.html', '../b/./../c//x.png')).toEqual({
      kind: 'archive',
      path: 'a/c/x.png',
    })
  })

  test('reads a root-relative reference from the archive root', () => {
    expect(webflowAssetPlaceOf('blog/post.html', '/images/x.png')).toEqual({
      kind: 'archive',
      path: 'images/x.png',
    })
  })

  test('answers a reference climbing above the archive root as outside the export', () => {
    expect(webflowAssetPlaceOf('index.html', '../../x.png')).toEqual({
      kind: 'outside',
      reference: '../../x.png',
    })
    expect(webflowAssetPlaceOf('blog/post.html', '../../x.png')).toEqual({
      kind: 'outside',
      reference: '../../x.png',
    })
  })

  test('keeps a network address, and tells an inline data URL apart', () => {
    expect(webflowAssetPlaceOf('index.html', 'https://cdn.example.com/a.png')).toEqual({
      kind: 'network',
      url: 'https://cdn.example.com/a.png',
    })
    expect(webflowAssetPlaceOf('index.html', '//cdn.example.com/a.png')).toEqual({
      kind: 'network',
      url: '//cdn.example.com/a.png',
    })
    expect(webflowAssetPlaceOf('index.html', 'data:image/png;base64,AAAA')).toEqual({
      kind: 'inline',
    })
  })

  test('answers another scheme as outside the export', () => {
    expect(webflowAssetPlaceOf('index.html', 'file:///etc/x.png')).toEqual({
      kind: 'outside',
      reference: 'file:///etc/x.png',
    })
  })
})
