/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { describeUnparsableS3Answer } from './s3-unparsable-answer'

const REQUEST = { commandName: 'PutObjectCommand', endpoint: 'http://127.0.0.1:9000' }

describe('describeUnparsableS3Answer', () => {
  test('names the command, endpoint, status and body of an answer that did not parse', () => {
    const parseError = Object.assign(new Error('Unexpected close tag'), {
      $response: { statusCode: 502 },
    })
    Object.defineProperty(parseError, '$responseBodyText', { value: '<html>Bad Gateway</html>' })
    const described = describeUnparsableS3Answer(parseError, REQUEST) as Error
    expect(described.message).toContain('PutObjectCommand to http://127.0.0.1:9000')
    expect(described.message).toContain('HTTP 502')
    expect(described.message).toContain('<html>Bad Gateway</html>')
    expect(described.message).toContain('Unexpected close tag')
    expect(described.cause).toBe(parseError)
  })

  test('says an empty body is empty, and cuts a long one', () => {
    const empty = Object.defineProperty(new Error('x'), '$responseBodyText', { value: '' })
    expect((describeUnparsableS3Answer(empty, REQUEST) as Error).message).toContain('(empty)')
    const long = Object.defineProperty(new Error('x'), '$responseBodyText', {
      value: 'a'.repeat(900),
    })
    expect((describeUnparsableS3Answer(long, REQUEST) as Error).message).toContain('900 byte(s)')
  })

  test('returns an error whose answer parsed untouched', () => {
    const serviceError = Object.assign(new Error('NoSuchBucket'), { name: 'NoSuchBucket' })
    expect(describeUnparsableS3Answer(serviceError, REQUEST)).toBe(serviceError)
    expect(describeUnparsableS3Answer('a string', REQUEST)).toBe('a string')
  })
})
