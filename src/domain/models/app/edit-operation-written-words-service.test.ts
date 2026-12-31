/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fitWrittenSummary, WRITTEN_NOT_LIVE_YET } from './edit-operation-written-words-service'

const bytesOf = (text: string): number => new TextEncoder().encode(text).length

describe('fitWrittenSummary', () => {
  test('keeps a short summary as it is', () => {
    const summary = `Added Phone (phone) to Clients. ${WRITTEN_NOT_LIVE_YET}`
    expect(fitWrittenSummary(summary)).toBe(summary)
  })

  test('cuts a long one before the words that say not to send it again', () => {
    const cut = fitWrittenSummary(`${'Ajouté à la société. '.repeat(40)}${WRITTEN_NOT_LIVE_YET}`)
    expect(cut).toEndWith(` … ${WRITTEN_NOT_LIVE_YET}`)
    expect(bytesOf(cut)).toBeLessThanOrEqual(500)
    expect(bytesOf(cut)).toBeGreaterThan(470)
  })

  test('keeps those words when a sentence is put before a summary already cut', () => {
    const once = fitWrittenSummary(`${'Added a list. '.repeat(60)}${WRITTEN_NOT_LIVE_YET}`)
    const twice = fitWrittenSummary(`No kind of page was given, so it is a list. ${once}`)
    expect(twice).toStartWith('No kind of page was given')
    expect(twice).toEndWith(WRITTEN_NOT_LIVE_YET)
    expect(bytesOf(twice)).toBeLessThanOrEqual(500)
  })

  test('cuts any other summary from its end', () => {
    const cut = fitWrittenSummary(`${'word '.repeat(120)}It is live in the running app.`)
    expect(cut).toEndWith('word …')
  })
})
