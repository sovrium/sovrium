/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { decodeTransitJson, decodeTransitValue } from './transit-json-service'

/** The pinned Retool workflow exports, whose `templateData` is Transit JSON. */
const SAMPLES = join(
  import.meta.dir,
  '../../../../scripts/baselines/import-sources/retool-workflows/2026-10-19/samples'
)
const templateDataOf = (name: string): string =>
  (JSON.parse(readFileSync(join(SAMPLES, name), 'utf-8')) as { templateData: string }).templateData

type Plugins = Readonly<
  Record<string, { readonly subtype: string; readonly template: Record<string, unknown> }>
>

describe('decodeTransitValue', () => {
  test('reads maps written as arrays, and the write cache for their keys', () => {
    expect(decodeTransitValue(['^ ', 'name', 'a', 'count', 1])).toEqual({ name: 'a', count: 1 })
    expect(
      decodeTransitValue([
        ['^ ', 'email', 'a@example.com'],
        ['^ ', '^0', 'b@example.com'],
      ])
    ).toEqual([{ email: 'a@example.com' }, { email: 'b@example.com' }])
  })

  test('caches a key of four characters or more only, and a tag wherever it is', () => {
    expect(
      decodeTransitValue([
        ['^ ', 'id', 1, 'name', 'x'],
        ['~#iL', [1]],
        ['^ ', '^0', 'y'],
        ['^1', [2]],
      ])
    ).toEqual([{ id: 1, name: 'x' }, [1], { name: 'y' }, [2]])
  })

  test('reads two-digit cache references', () => {
    const keys = Array.from({ length: 46 }, (_, index) => `key${String(index).padStart(2, '0')}`)
    const map = ['^ ', ...keys.flatMap((key, index) => [key, index])]
    const decoded = decodeTransitValue([map, ['^ ', '^10', 'last']]) as unknown[]
    expect(decoded[1]).toEqual({ key44: 'last' })
  })

  test('reads scalars, escapes and Immutable.js tags', () => {
    expect(
      decodeTransitValue([
        '~m1792475939934',
        '~i42',
        '~?t',
        '~_',
        '~~tilde',
        '~^caret',
        '~:keyword',
      ])
    ).toEqual([1_792_475_939_934, 42, true, null, '~tilde', '^caret', 'keyword'])
    expect(decodeTransitValue(['~#iM', ['a', 1, 'b', 2]])).toEqual({ a: 1, b: 2 })
    expect(decodeTransitValue(['~#iOM', ['z', 1, 'a', 2]])).toEqual({ z: 1, a: 2 })
    expect(decodeTransitValue(['~#iR', ['^ ', 'n', 'point', 'v', ['^ ', 'x', 1]]])).toEqual({
      x: 1,
    })
    expect(decodeTransitValue(['~#unknown', 'x'])).toEqual({ tag: 'unknown', rep: 'x' })
  })
})

describe('decodeTransitJson', () => {
  test('reads every block body of the real export, its cache references resolved', () => {
    const decoded = decodeTransitJson(templateDataOf('workflow-export.real.json')) as {
      readonly version: string
      readonly createdAt: unknown
      readonly plugins: Plugins
    }
    expect(decoded.version).toBe('4.78.0')
    expect(Object.keys(decoded.plugins)).toEqual(['startTrigger', 'code1', 'branch1'])
    expect(decoded.plugins['code1']?.subtype).toBe('JavascriptQuery')
    expect(String(decoded.plugins['code1']?.template['query'])).toContain('Hello from Workflows')
    expect(String(decoded.plugins['branch1']?.template['query'])).toContain(
      "executePathAtMostOnce('0')"
    )
    expect(JSON.stringify(decoded)).not.toMatch(/"\^.{1,2}"|"~#/)
  })

  test('reads the synthetic export', () => {
    const decoded = decodeTransitJson(templateDataOf('workflow-export.synthetic.json')) as {
      readonly plugins: Plugins
    }
    expect(decoded.plugins['notify_slack']?.template['type']).toBe('POST')
    expect(decoded.plugins['score_python']?.subtype).toBe('PythonQuery')
  })

  test('is undefined for text that is not JSON', () => {
    expect(decodeTransitJson('not json')).toBeUndefined()
  })
})
