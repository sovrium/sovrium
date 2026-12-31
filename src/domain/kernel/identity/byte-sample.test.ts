/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DOCX_MEDIA_TYPE,
  JUDGE_PREFIX_BYTES,
  SAMPLE_TAIL_BYTES,
  detectAttachmentType,
} from './attachment-content-type'
import { appendToSample, emptySample, sampleOf, type StreamingSample } from './byte-sample'
import { judgeUpload } from './upload-claims'

/** Feed `bytes` to a streaming sample in slices of `size`. */
const streamed = (bytes: Uint8Array, size: number): StreamingSample =>
  Array.from({ length: Math.ceil(bytes.length / size) }, (_, index) =>
    bytes.subarray(index * size, (index + 1) * size)
  ).reduce(appendToSample, emptySample)

/** `length` bytes counting up, so any two windows of it differ. */
const counting = (length: number): Uint8Array =>
  Uint8Array.from({ length }, (_, index) => (index * 31 + 7) % 251)

/** A ZIP whose central directory names `part`, padded by `padding` bytes of stored data. */
const zipNaming = (part: string, padding: number): Uint8Array => {
  const name = new TextEncoder().encode(part)
  const local = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, ...new Array<number>(26).fill(0)])
  const body = new Uint8Array(padding).fill(0x41)
  const directoryOffset = local.length + body.length
  const directory = Uint8Array.from([
    0x50,
    0x4b,
    0x01,
    0x02,
    ...new Array<number>(42).fill(0),
    ...name,
  ])
  const end = new Uint8Array(22)
  end.set([0x50, 0x4b, 0x05, 0x06])
  new DataView(end.buffer).setUint32(12, directory.length, true)
  new DataView(end.buffer).setUint32(16, directoryOffset, true)
  const whole = new Uint8Array(directoryOffset + directory.length + end.length)
  whole.set(local)
  whole.set(body, local.length)
  whole.set(directory, directoryOffset)
  whole.set(end, directoryOffset + directory.length)
  return whole
}

describe('appendToSample', () => {
  test('keeps the first bytes, the last bytes and the length of a large file', () => {
    const file = counting(3 * SAMPLE_TAIL_BYTES + 12_345)
    const sample = sampleOf(streamed(file, 64 * 1024))
    expect(sample.length).toBe(file.length)
    expect(sample.head).toEqual(file.subarray(0, JUDGE_PREFIX_BYTES))
    expect(sample.tail).toEqual(file.subarray(file.length - SAMPLE_TAIL_BYTES))
  })

  test('holds at most the tail plus one slice, whatever the size of the file', () => {
    const slice = 48 * 1024
    const sample = streamed(counting(10 * SAMPLE_TAIL_BYTES), slice)
    expect(sample.tailBytes).toBeLessThan(SAMPLE_TAIL_BYTES + slice)
    expect(sample.head.length).toBe(JUDGE_PREFIX_BYTES)
  })

  test('keeps a small file whole, slice boundaries anywhere', () => {
    const file = counting(1000)
    const sample = sampleOf(streamed(file, 7))
    expect(sample.head).toEqual(file)
    expect(sample.tail).toEqual(file)
    expect(sample.length).toBe(1000)
  })

  test('samples a file sent byte by byte in time with its size', () => {
    const file = counting(400_000)
    const sample = streamed(file, 1)
    expect(sample.tailSlices.length).toBeLessThan(200)
    expect(sampleOf(sample)).toEqual({
      head: file.subarray(0, JUDGE_PREFIX_BYTES),
      tail: file.subarray(file.length - SAMPLE_TAIL_BYTES),
      length: file.length,
    })
  }, 20_000)

  test('is empty before any byte', () => {
    expect(sampleOf(emptySample)).toEqual({
      head: new Uint8Array(0),
      tail: new Uint8Array(0),
      length: 0,
    })
  })
})

describe('the content judge, on a sample of a streamed file', () => {
  test('reads an Office document by the directory at its end, past the head', () => {
    const docx = zipNaming('word/document.xml', 4 * 1024 * 1024)
    const declared = { name: 'brief.docx', mimeType: 'application/zip' }
    expect(detectAttachmentType(docx, declared)).toBe(DOCX_MEDIA_TYPE)
    expect(detectAttachmentType(sampleOf(streamed(docx, 64 * 1024)), declared)).toBe(
      DOCX_MEDIA_TYPE
    )
  })

  test('judges a large file as its whole bytes are judged', () => {
    const pdf = new Uint8Array(3 * 1024 * 1024).fill(0x20)
    pdf.set(new TextEncoder().encode('%PDF-1.7\n'))
    const declared = { name: 'lease.pdf', mimeType: 'application/pdf' }
    expect(judgeUpload(sampleOf(streamed(pdf, 64 * 1024)), declared, 'name')).toEqual(
      judgeUpload(pdf, declared, 'name')
    )
    const text = new Uint8Array(2 * 1024 * 1024).fill(0x61)
    const csv = { name: 'export.csv', mimeType: 'text/csv' }
    expect(judgeUpload(sampleOf(streamed(text, 50_000)), csv, 'name')).toEqual(
      judgeUpload(text, csv, 'name')
    )
  })
})
