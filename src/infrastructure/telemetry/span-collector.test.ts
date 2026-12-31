/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Option, Tracer } from 'effect'
import { currentRequestTrace, withRequestTrace } from './request-trace-context'
import { collectingTracer } from './span-collector'

const DECISION = { sampled: true, emitTransaction: true } as const

/** The option bag Effect hands to `Tracer.span`, with an optional parent. */
const spanOptions = (name: string, parent?: Tracer.AnySpan) => ({
  name,
  parent: parent === undefined ? Option.none<Tracer.AnySpan>() : Option.some(parent),
  annotations: Context.empty(),
  links: [],
  startTime: 0n,
  kind: 'internal' as const,
  root: false,
  sampled: true,
})

describe('span-collector (collecting tracer)', () => {
  test("returns the delegate's own span object, unwrapped", () => {
    // The no-Proxy guard. `OtlpTracer` dispatches `end()` through a shared
    // `SpanProto`, so any wrapper silently stops spans being exported.
    // Asserted with `toBe`, never `toEqual` — a structural wrapper would
    // satisfy `toEqual` and this regression would ship green.
    const delegateSpan = new Tracer.NativeSpan(spanOptions('from-delegate'))
    const delegate = Tracer.make({ span: () => delegateSpan })

    const produced = collectingTracer(delegate).span(spanOptions('ignored'))

    expect(produced).toBe(delegateSpan)
  })

  test("forwards the delegate's fiber-context evaluator", () => {
    const delegate = Tracer.make({
      span: () => new Tracer.NativeSpan(spanOptions('x')),
      context: <X>(primitive: Tracer.EffectPrimitive<X>) => primitive as unknown as X,
    })
    expect(collectingTracer(delegate).context).toBe(delegate.context)
    // With no delegate there is nothing to forward.
    expect(collectingTracer().context).toBeUndefined()
  })

  test('mints a real NativeSpan when no delegate is supplied', () => {
    const span = collectingTracer().span(spanOptions('standalone'))

    expect(span._tag).toBe('Span')
    expect(span.name).toBe('standalone')
    expect(span.spanId).toMatch(/^[0-9a-f]{16}$/)
    expect(span.traceId).toMatch(/^[0-9a-f]{32}$/)
  })

  test('records the first span of a request as that box root', async () => {
    const tracer = collectingTracer()
    const { trace } = await withRequestTrace(DECISION, async () => {
      tracer.span(spanOptions('GET /'))
    })
    expect(trace.root?.name).toBe('GET /')
    expect(trace.spans.length).toBe(0)
  })

  test('attributes a child by traceId alone, with the ALS store cleared', async () => {
    const tracer = collectingTracer()
    const rootReady = Promise.withResolvers<Tracer.Span>()
    const releaseBody = Promise.withResolvers<void>()

    // Keep the box open while the test's own async context — which was never
    // entered through `storage.run` — creates the child.
    const request = withRequestTrace(DECISION, async () => {
      rootReady.resolve(tracer.span(spanOptions('GET /')))
      await releaseBody.promise
    })

    const root = await rootReady.promise

    // Proof that the child cannot be attributed via AsyncLocalStorage: there is
    // no store here at all. Only the parent-derived traceId can place it.
    expect(currentRequestTrace()).toBeUndefined()
    const child = tracer.span(spanOptions('db.query', root))

    releaseBody.resolve()
    const { trace } = await request

    expect(trace.root).toBe(root)
    expect(trace.spans).toEqual([child])
    expect(child.traceId).toBe(root.traceId)
  })
})
