/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { test } from '@/specs/fixtures/json-lines-child'

/**
 * Harness self-test for `startJsonLinesChild`.
 *
 * Source: specs/fixtures/json-lines-child.ts (pure half: json-lines-core.ts,
 * unit-tested by json-lines-core.test.ts)
 *
 * Not a product spec. A stub child (a few lines of script run by the test's own
 * runtime) answers each frame it reads, so each clause guards one way the
 * fixture could pass while proving nothing:
 *
 * - a frame written is a frame the child reads, and its answer is read back by
 *   type, in order, frame by frame;
 * - a line that is not JSON is kept apart, never taken for a frame;
 * - the child's env is the spec's, plus `PATH` and `HOME` only: a variable of
 *   the test runner does not leak into it;
 * - closing stdin is the shell going away: the child exits on its own, and a
 *   wait still pending is rejected rather than left hanging.
 *
 * One regression test and no `@spec`, like the other harness self-tests here.
 */

const STUB = `
let buffer = ''
process.stdout.write('starting, not a frame\\n')
process.stdout.write(JSON.stringify({ type: 'ready', leaked: process.env.JSON_LINES_SELF_TEST_LEAK ?? null, given: process.env.GIVEN ?? null }) + '\\n')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let at
  while ((at = buffer.indexOf('\\n')) >= 0) {
    const line = buffer.slice(0, at)
    buffer = buffer.slice(at + 1)
    const frame = JSON.parse(line)
    if (frame.type === 'ask') {
      process.stdout.write(JSON.stringify({ type: 'say', text: 'one ' + frame.text }) + '\\n')
      process.stdout.write(JSON.stringify({ type: 'done', turnId: frame.turnId }) + '\\n')
    }
  }
})
process.stdin.on('end', () => process.exit(0))
`

test.describe('Harness self-test: a JSON-lines child driven frame by frame', () => {
  test(
    'HARNESS-JSON-LINES-CHILD-REGRESSION: frames go in and come back by type, non-frames stay apart, the env is the spec own, and closing stdin ends the child',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({ startJsonLinesChild }) => {
      process.env.JSON_LINES_SELF_TEST_LEAK = 'from the runner'
      const child = await startJsonLinesChild(['-e', STUB], {
        command: process.execPath,
        env: { GIVEN: 'by the spec' },
        maxLineBytes: 262_144,
      })

      await test.step('the child greets, with the spec env and nothing of the runner', async () => {
        const ready = await child.waitFor('ready')
        expect(ready.frame.given).toBe('by the spec')
        expect(ready.frame.leaked).toBeNull()
        expect(child.nonFrames()).toEqual(['starting, not a frame'])
      })

      await test.step('each frame sent is answered, read back by type in order', async () => {
        const mark = child.count()
        child.send({ type: 'ask', text: 'apple', turnId: 't1' })
        await child.waitFor((f) => f.type === 'done' && f.frame.turnId === 't1', { after: mark })
        child.send({ type: 'ask', text: 'pear', turnId: 't2' })
        await child.waitFor((f) => f.type === 'done' && f.frame.turnId === 't2', { after: mark })
        expect(child.frames('say').map((f) => f.frame.text)).toEqual(['one apple', 'one pear'])
      })

      await test.step('closing stdin ends the child and rejects a pending wait', async () => {
        const never = child.waitFor('confirm', { timeoutMs: 15_000 })
        expect(await child.closeStdin()).toBe(0)
        await expect(never).rejects.toThrow(/exited with 0/)
      })

      delete process.env.JSON_LINES_SELF_TEST_LEAK
    }
  )
})
