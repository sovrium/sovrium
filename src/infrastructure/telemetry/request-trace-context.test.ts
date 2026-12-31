/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Effect, Option, Tracer } from 'effect'
import {
  MAX_COLLECTED_SPANS,
  currentRequestTrace,
  recordSpan,
  withRequestTrace,
  type RequestTraceBox,
  type RequestTraceDecision,
} from './request-trace-context'

const DECISION: RequestTraceDecision = { sampled: true, emitTransaction: true }

/**
 * A real `NativeSpan`, since the seam is keyed on `traceId` and `NativeSpan` is
 * what derives a child's `traceId` from its parent — the exact behaviour under
 * test. No mocking: the constructor is public `effect/Tracer` API.
 */
const makeSpan = (parent?: Tracer.AnySpan): Tracer.Span =>
  new Tracer.NativeSpan({
    name: parent === undefined ? 'root' : 'child',
    parent: parent === undefined ? Option.none() : Option.some(parent),
    annotations: Context.empty(),
    links: [],
    startTime: 0n,
    kind: 'internal',
    sampled: true,
  })

describe('request-trace-context (span box)', () => {
  test('is a no-op outside a traced request', () => {
    // Boot paths, cron callbacks, and background listeners run with no box:
    // recording must neither throw nor invent a request context.
    expect(currentRequestTrace()).toBeUndefined()
    expect(() => recordSpan(makeSpan())).not.toThrow()
    expect(currentRequestTrace()).toBeUndefined()
  })

  test('binds the first span as root and files its descendants as children', async () => {
    const { value, trace } = await withRequestTrace(DECISION, async () => {
      const root = makeSpan()
      recordSpan(root)
      recordSpan(makeSpan(root))
      recordSpan(makeSpan(root))
      return 'body-result'
    })

    expect(value).toBe('body-result')
    expect(trace.root?.name).toBe('root')
    expect(trace.spans.length).toBe(2)
    expect(trace.dropped).toBe(0)
    expect(trace.sampled).toBe(true)
    expect(trace.emitTransaction).toBe(true)
    // The root is held separately, never duplicated into the child breakdown.
    expect(trace.spans).not.toContain(trace.root)
  })

  test('drops a foreign trace opened inside a request that already has a root', async () => {
    const { trace } = await withRequestTrace(DECISION, async () => {
      recordSpan(makeSpan())
      // A `root: true` span gets a fresh traceId: neither indexed nor ours.
      recordSpan(makeSpan())
    })
    expect(trace.spans.length).toBe(0)
  })

  test('does not leak across 3 interleaved concurrent requests', async () => {
    // Each simulated request records a distinct number of children through
    // `Effect.all({ concurrency: 'unbounded' })` with sleeps, so the three
    // bodies interleave on the scheduler and any cross-request leakage would
    // corrupt at least one box.
    const request = async (children: number): Promise<RequestTraceBox> => {
      const { trace } = await withRequestTrace(DECISION, async () => {
        const root = makeSpan()
        recordSpan(root)
        await Effect.runPromise(
          Effect.all(
            Array.from({ length: children }, () =>
              Effect.sync(() => recordSpan(makeSpan(root))).pipe(Effect.andThen(Effect.sleep(1)))
            ),
            { concurrency: 'unbounded' }
          )
        )
      })
      return trace
    }

    const [a, b, c] = await Promise.all([request(12), request(28), request(4)])

    expect([a.spans.length, b.spans.length, c.spans.length]).toEqual([12, 28, 4])
    expect([a.dropped, b.dropped, c.dropped]).toEqual([0, 0, 0])

    // Zero cross-talk: every collected span carries its own box's traceId.
    const traceIds = [a, b, c].map((box) => box.root?.traceId)
    expect(new Set(traceIds).size).toBe(3)
    expect(
      [a, b, c].every((box) => box.spans.every((span) => span.traceId === box.root?.traceId))
    ).toBe(true)
  })

  test('caps collection at MAX_COLLECTED_SPANS and counts the overflow', async () => {
    const overflow = 5
    const { trace } = await withRequestTrace(DECISION, async () => {
      const root = makeSpan()
      recordSpan(root)
      Array.from({ length: MAX_COLLECTED_SPANS + overflow }, () => makeSpan(root)).forEach((span) =>
        recordSpan(span)
      )
    })

    expect(trace.spans.length).toBe(MAX_COLLECTED_SPANS)
    expect(trace.dropped).toBe(overflow)
  })

  test('releases the traceId index entry on the normal path', async () => {
    const root = makeSpan()
    const { trace } = await withRequestTrace(DECISION, async () => {
      recordSpan(root)
      recordSpan(makeSpan(root))
    })
    expect(trace.spans.length).toBe(1)

    // The request has unwound: a late span on the same trace is now
    // unattributable, which is only observable if the index slot was released.
    recordSpan(makeSpan(root))
    expect(trace.spans.length).toBe(1)
  })

  test('releases the traceId index entry when the body throws', async () => {
    const root = makeSpan()

    const failing = withRequestTrace(DECISION, async () => {
      recordSpan(root)
      recordSpan(makeSpan(root))
      throw new Error('handler blew up')
    })
    await expect(failing).rejects.toThrow('handler blew up')

    // The thrown box is unreachable, so the leak is observed through the index
    // instead: a LATER request recording a span on the dead request's traceId
    // must adopt it as its own root. Had the entry leaked, that span would have
    // been filed as a child of the dead box and this box would have no root at
    // all — and the leak would be permanent, one entry per throwing request.
    const late = makeSpan(root)
    const { trace } = await withRequestTrace(DECISION, async () => {
      recordSpan(late)
    })

    expect(trace.root).toBe(late)
    expect(trace.spans.length).toBe(0)
  })
})
