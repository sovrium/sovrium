/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { commentPostLimitBytes, splitStreamedPost } from './comment-post-body'

const MIB = 1024 * 1024

describe('commentPostLimitBytes', () => {
  test('a caller who may attach is held to ten files at the cap and the envelope', () => {
    const env = { STORAGE_MAX_FILE_SIZE: String(5 * MIB) }
    expect(commentPostLimitBytes(env, true)).toBe(10 * 5 * MIB + 64 * 1024)
  })

  test('anyone else is held to the API body limit, whatever the file cap', () => {
    const env = { STORAGE_MAX_FILE_SIZE: String(5 * MIB) }
    expect(commentPostLimitBytes(env, false)).toBe(MIB)
    expect(commentPostLimitBytes({ ...env, API_BODY_LIMIT_BYTES: '2048' }, false)).toBe(2048)
  })

  test('with no usable file cap, a caller who may attach keeps the API body limit', () => {
    expect(commentPostLimitBytes({ STORAGE_MAX_FILE_SIZE: '0' }, true)).toBe(MIB)
    expect(commentPostLimitBytes({ STORAGE_MAX_FILE_SIZE: 'lots' }, true)).toBe(MIB)
  })
})

/** A small PDF posted under `name`. */
const pdf = (name: string) => new File(['%PDF-1.4'], name, { type: 'application/pdf' })

describe('splitStreamedPost', () => {
  test('keeps the files posted under `files`, in the order sent, and the text beside them', () => {
    const first = pdf('delivery-note.pdf')
    const second = pdf('invoice.pdf')
    const post = splitStreamedPost({
      content: 'Signed delivery note.',
      files: [first, second],
    })
    expect(post.files).toEqual([first, second])
    expect(post.body).toEqual({ content: 'Signed delivery note.' })
  })

  test('one file reads as a list of one; one mention as a list of one', () => {
    const note = pdf('delivery-note.pdf')
    const post = splitStreamedPost({ content: 'Hi', files: note, mentions: 'u1' })
    expect(post.files).toEqual([note])
    expect(post.body).toEqual({ content: 'Hi', mentions: ['u1'] })
  })

  test('a part with no name and no bytes is no file; a nameless part with bytes still is', () => {
    const nameless = new File(['%PDF-1.4'], '', { type: 'application/pdf' })
    const post = splitStreamedPost({
      content: 'Called Ravel.',
      files: [new File([], '', { type: 'application/octet-stream' }), nameless],
    })
    expect(post.files).toEqual([nameless])
  })

  test('a file under any other name is not kept, and a text `files` is no file', () => {
    const post = splitStreamedPost({ content: pdf('content.pdf'), files: 'not-a-file' })
    expect(post.files).toEqual([])
    expect(post.body).toEqual({ content: [] })
  })
})
