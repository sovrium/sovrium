/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readBundleSource } from './from-bundle-source'

/** The reason `source` is refused; a source that is accepted fails the test. */
const reasonFor = async (source: string): Promise<string> => {
  const step = await readBundleSource(source)
  if (step.ok) throw new Error(`expected ${source} to be refused`)
  return step.reason
}

/**
 * The refusals `--from-bundle` gives before any socket opens, read for what
 * they PRINT: a signed link names its host and path, never its signature.
 * Each case is decided offline, so no request is made.
 */
describe('readBundleSource refusals', () => {
  const SIGNED_QUERY =
    'X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAEXAMPLE%2F20261026&X-Amz-Signature=5d672d79'
  const saved = process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']

  beforeEach(() => {
    delete process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
  })
  afterEach(() => {
    if (saved === undefined) delete process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
    else process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = saved
  })

  test('a plain-http signed link is refused by its host and path only', async () => {
    const reason = await reasonFor(`http://bucket.example.com/kit/starter.tar.gz?${SIGNED_QUERY}`)
    expect(reason).toContain('http://bucket.example.com/kit/starter.tar.gz')
    expect(reason).not.toMatch(/X-Amz-|AKIAEXAMPLE|5d672d79/)
  })

  test('a signed link to a loopback address is refused by the SSRF guard without its signature', async () => {
    const reason = await reasonFor(`https://127.0.0.1/kit/starter.tar.gz?${SIGNED_QUERY}`)
    expect(reason).toContain('Blocked outbound bundle URL https://127.0.0.1/kit/starter.tar.gz')
    expect(reason).not.toMatch(/X-Amz-|AKIAEXAMPLE|5d672d79/)
  })

  test('an unsigned link keeps its ordinary query in the refusal', async () => {
    const reason = await reasonFor('http://bucket.example.com/kit/starter.tar.gz?lang=fr')
    expect(reason).toContain('http://bucket.example.com/kit/starter.tar.gz?lang=fr')
  })
})
