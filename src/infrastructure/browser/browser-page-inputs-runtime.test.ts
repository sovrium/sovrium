/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import {
  installPageInputs,
  NOT_INSTALLED,
  pageCall,
  pageCallOf,
} from './browser-page-inputs-runtime'
import { toScriptLiteral } from './browser-script-literal'

const scope = globalThis as unknown as Record<string, unknown>

interface InputsHalf {
  readonly stamp: (token: string) => string
  readonly insertText: (text: string) => boolean
  readonly putOn: (expected: string, how: 'insertText', text: string) => boolean | null
  readonly filledValueOn: (expected: string) => { field: boolean; read: string } | null
}

/** Install the input half over a page whose last resolved element is `target`. */
const pageWith = (target: unknown = undefined): InputsHalf => {
  scope['window'] = {
    __sovrium: { target: () => target, norm: (s: string | null | undefined) => s ?? '' },
  }
  installPageInputs()
  return (scope['window'] as { __sovrium: InputsHalf }).__sovrium
}

afterEach(() => {
  delete scope['window']
})

describe('the stamp of a document', () => {
  test('is the first token it was given, kept for every later call', () => {
    const { stamp } = pageWith()
    expect(stamp('first')).toBe('first')
    expect(stamp('second')).toBe('first')
  })
})

describe('the typing', () => {
  test("is the editing command of the target's own document, whatever frame it is in", () => {
    const commands: unknown[][] = []
    const execCommand = (...command: unknown[]) => {
      commands.push(command)
      return true
    }
    const page = pageWith({ ownerDocument: { execCommand } })
    expect(page.insertText('ALICE\nMARTIN')).toBe(true)
    expect(commands).toEqual([['insertText', false, 'ALICE\nMARTIN']])
  })
})

describe('a value put on the document its field was found on', () => {
  test('is put there, and on no other document', () => {
    const commands: unknown[][] = []
    const execCommand = (...command: unknown[]) => {
      commands.push(command)
      return true
    }
    const page = pageWith({ ownerDocument: { execCommand } })
    // A document never stamped is another one: the field was found on a stamped one.
    expect(page.putOn('found-here', 'insertText', 'PO-2041')).toBeNull()
    page.stamp('next-document')
    expect(page.putOn('found-here', 'insertText', 'PO-2041')).toBeNull()
    expect(commands).toEqual([])
    expect(page.putOn('next-document', 'insertText', 'PO-2041')).toBe(true)
    expect(commands).toEqual([['insertText', false, 'PO-2041']])
  })
})

describe('the read-back of a filled element', () => {
  test("answers a field's value on the document stamped as expected", () => {
    const page = pageWith({ value: 'ALICE MARTIN' })
    page.stamp('typed-here')
    expect(page.filledValueOn('typed-here')).toEqual({ field: true, read: 'ALICE MARTIN' })
  })

  test('answers the drawn text of an element that is not a field', () => {
    const page = pageWith({ innerText: 'ALICE  MARTIN' })
    page.stamp('typed-here')
    expect(page.filledValueOn('typed-here')).toEqual({ field: false, read: 'ALICE  MARTIN' })
  })

  test('answers nothing on another document', () => {
    const page = pageWith({ value: 'ALICE MARTIN' })
    page.stamp('another-document')
    expect(page.filledValueOn('typed-here')).toBeNull()
  })

  test('is never handed what was typed', () => {
    expect(pageCall('filledValueOn', 'typed-here')).toContain('.filledValueOn("typed-here")')
  })
})

describe('a call made alone', () => {
  test('answers that the page script is missing, and carries none of it', () => {
    const { alone, installing } = pageCallOf('stamp', 'typed-here')
    expect(alone).not.toContain('installPageRuntime')
    expect(installing).toBe(pageCall('stamp', 'typed-here'))
    const ask = new Function('window', `return (${alone})`)
    expect(ask({})).toBe(NOT_INSTALLED)
    expect(ask({ __sovrium: { stamp: (token: string) => token } })).toBe('typed-here')
  })
})

describe('the call that draws the covers', () => {
  test('passes the secrets as data, whatever characters they hold', () => {
    const value = `a"b'c\\d\n</script>${'`'}\${x}`
    const call = pageCall('mask', [value])
    expect(call).toContain(`.mask(${toScriptLiteral([value])})`)
    // The literal reads back as the same value.
    expect(new Function(`return ${toScriptLiteral([value])}`)()).toEqual([value])
  })

  test('carries the covers script only when it draws or checks covers', () => {
    expect(pageCall('mask', [])).toContain('installPageCovers')
    expect(pageCall('coversHoldOn', 'stamp', [])).toContain('installPageCovers')
    expect(pageCall('resolve', {})).not.toContain('installPageCovers')
  })
})
