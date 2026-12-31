/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  recallAnswerText,
  recalledNames,
  recallPlainText,
  recallSegments,
  recallsAnswers,
} from './form-answer-recall-service'

describe('recalledNames', () => {
  test('reads each name once, in order, spaces allowed inside the braces', () => {
    expect(recalledNames('{{first_name}} and {{ city }} then {{first_name}}')).toEqual([
      'first_name',
      'city',
    ])
    expect(recalledNames(undefined)).toEqual([])
    expect(recallsAnswers('No braces here, nor {single}')).toBe(false)
  })
})

describe('recallSegments', () => {
  test('cuts a text into its words and its recalls', () => {
    expect(recallSegments('Thanks, {{first_name}}. Any needs?')).toEqual([
      { text: 'Thanks, ' },
      { name: 'first_name' },
      { text: '. Any needs?' },
    ])
    expect(recallSegments('{{a}}')).toEqual([{ name: 'a' }])
  })
})

describe('recallAnswerText', () => {
  test('prints a choice by its label, several joined, nothing when unanswered', () => {
    const labels = { perf: 'Performance', sec: 'Security' }
    expect(recallAnswerText('perf', labels)).toBe('Performance')
    expect(recallAnswerText(['perf', 'sec'], labels)).toBe('Performance, Security')
    expect(recallAnswerText(undefined)).toBe('')
    expect(recallAnswerText('')).toBe('')
    expect(recallAnswerText('<b>Ada</b>')).toBe('<b>Ada</b>')
  })

  test('prints nothing for an answer that has no text, such as a matrix object', () => {
    expect(recallAnswerText({ speed: 'good' })).toBe('')
    expect(recallAnswerText([{ name: 'cv.pdf' }, 'perf'], { perf: 'Performance' })).toBe(
      'Performance'
    )
    expect(recallAnswerText(9)).toBe('9')
  })
})

describe('recallPlainText', () => {
  test('puts each answer in place, nothing for an unknown one', () => {
    expect(recallPlainText('Hi {{name}}{{other}}!', { name: 'Ada' })).toBe('Hi Ada!')
  })

  test('never prints a property of Object.prototype', () => {
    expect(recallPlainText('[{{constructor}}][{{toString}}]', {})).toBe('[][]')
  })
})

describe('a recall fallback', () => {
  test('prints the fallback while the answer is empty, and the answer once given', () => {
    expect(recallPlainText('Thanks, {{first_name|there}}.', {})).toBe('Thanks, there.')
    expect(recallPlainText('Thanks, {{first_name|there}}.', { first_name: '' })).toBe(
      'Thanks, there.'
    )
    expect(recallPlainText('Thanks, {{first_name | there }}.', { first_name: 'Amara' })).toBe(
      'Thanks, Amara.'
    )
  })

  test('keeps the fallback as text, and recalls the name it follows', () => {
    expect(recalledNames('Hi {{first_name|<b>you</b>}}')).toEqual(['first_name'])
    expect(recallPlainText('Hi {{first_name|<b>you</b>}}', {})).toBe('Hi <b>you</b>')
    expect(recallSegments('{{first_name|}}')).toEqual([{ name: 'first_name' }])
  })
})
