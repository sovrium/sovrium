/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe, beforeEach } from 'bun:test'
import { Context, Effect, Layer } from 'effect'

/**
 * Layer MemoMap sharing — the BOUNDARY, pinned.
 *
 * These tests pin how many times a Layer's construction effect actually RUNS.
 * Sharing follows NESTING, not repetition:
 *
 * - two SIBLING provides in one program build twice;
 * - an inner provide NESTED in an outer provide of the same layer builds once,
 *   as does a grandchild provide, or concurrent inner provides under one outer;
 * - nested siblings under an UNRELATED outer build twice;
 * - two separate `runSync` roots build twice;
 * - one dependency shared inside ONE built graph builds once, as do two runs
 *   off ONE `ManagedRuntime`.
 *
 * ## The mechanism (vendor/effect/packages/effect/src/Layer.ts)
 *
 * `Effect.provide(self, L)` -> `internal/layer.ts:provideLayer` ->
 * `Layer.buildWithScope` -> `CurrentMemoMap.forkOrCreate(fiber.context)`:
 *
 * - `CurrentMemoMap` ABSENT from the fiber context -> `makeMemoMapUnsafe()`, a
 *   fresh parentless map. Nothing is shared.
 * - `CurrentMemoMap` PRESENT -> `forkMemoMapUnsafe(current)`, a CHILD map.
 *   `MemoMapImpl.get` misses locally then delegates to `this.parent`, so the
 *   child REUSES anything the parent already built.
 *
 * `buildWithMemoMap` then puts its own map back into the context as
 * `CurrentMemoMap`, which is what makes the inheritance dynamic rather than
 * lexical. A child never writes back to its parent — upstream states this
 * outright on `forkMemoMapUnsafe`: *"child builds should see parent memoized
 * layers without writing newly built layers back to the parent"*. That single
 * sentence explains the whole list: inheritance flows DOWN only, so nesting
 * shares and siblings do not.
 *
 * So Effect's docstring — *"by default, layers are shared between provide
 * calls"* — is true only for a provide nested inside another provide of the
 * same layer, not of provide calls in general.
 *
 * ## Where it matters
 *
 * The exposed shape is narrow and nameable: **the SAME layer provided at two
 * different nesting depths in one dynamic extent**. Sharing is a bug only where
 * isolation is assumed AND construction is observable — a `Layer.effect` whose
 * effect has side effects or captures per-build state. A `Layer.succeed` cannot
 * be affected: its value is built once at module evaluation, so how many times
 * the layer is "built" is unobservable.
 *
 * Opt out with `Layer.fresh(layer)` or `Effect.provide(layer, { local: true })`
 * — both asserted below, on the NESTED shape where they actually matter.
 */
describe('Layer memoization — sharing boundary', () => {
  class BuildCounter extends Context.Service<BuildCounter, { readonly buildIndex: number }>()(
    'BuildCounter'
  ) {}

  let builds = 0

  const CounterLive = Layer.effect(
    BuildCounter,
    Effect.sync(() => {
      builds += 1
      return { buildIndex: builds }
    })
  )

  const readCounter = Effect.gen(function* () {
    const counter = yield* BuildCounter
    return counter.buildIndex
  })

  beforeEach(() => {
    builds = 0
  })

  // ---------------------------------------------------------------------
  // NOT shared: nothing inherits a MemoMap it was never handed.
  // ---------------------------------------------------------------------

  test('two SIBLING Effect.provide calls build the Layer TWICE', () => {
    const program = Effect.gen(function* () {
      const first = yield* readCounter.pipe(Effect.provide(CounterLive))
      const second = yield* readCounter.pipe(Effect.provide(CounterLive))
      return [first, second] as const
    })

    const result = Effect.runSync(program)

    // Repetition shares nothing; nesting does.
    expect(builds).toBe(2)
    expect(result).toEqual([1, 2])
  })

  test('two separate run ROOTS build the Layer TWICE', () => {
    const provided = readCounter.pipe(Effect.provide(CounterLive))

    const first = Effect.runSync(provided)
    const second = Effect.runSync(provided)

    // A run root starts with an empty context, so there is no `CurrentMemoMap`
    // to inherit.
    expect(builds).toBe(2)
    expect([first, second]).toEqual([1, 2])
  })

  test('nested SIBLINGS under an UNRELATED outer layer build TWICE', () => {
    // The decisive negative: the outer provide DOES install a `CurrentMemoMap`,
    // so both inners fork a child from it — but the outer never built
    // CounterLive, and a child never writes its own builds back to the parent.
    // Neither inner can see the other's.
    class Unrelated extends Context.Service<Unrelated, { readonly n: number }>()('Unrelated') {}
    const inner = readCounter.pipe(Effect.provide(CounterLive))

    const result = Effect.runSync(
      Effect.gen(function* () {
        const first = yield* inner
        const second = yield* inner
        return [first, second] as const
        // @effect-diagnostics-next-line provideLayerSucceedToProvideService:off -- the LAYER is the subject: this probes how an intervening provide of a Layer affects MemoMap inheritance, and `provideService` builds no layer at all
      }).pipe(Effect.provide(Layer.succeed(Unrelated, { n: 0 })))
    )

    expect(builds).toBe(2)
    expect(result).toEqual([1, 2])
  })

  // ---------------------------------------------------------------------
  // SHARED: a provide nested in another provide of the same layer.
  // ---------------------------------------------------------------------

  test('an inner provide NESTED in an outer provide of the same Layer builds ONCE', () => {
    const inner = readCounter.pipe(Effect.provide(CounterLive))

    const result = Effect.runSync(
      Effect.gen(function* () {
        const outerValue = yield* readCounter
        const innerValue = yield* inner
        return [outerValue, innerValue] as const
      }).pipe(Effect.provide(CounterLive))
    )

    // If this ever reads 2, Effect isolates each provide, and any code written
    // to expect one shared instance across a nested provide gets two.
    expect(builds).toBe(1)
    expect(result).toEqual([1, 1])
  })

  test('a GRANDCHILD provide reaches through an intervening layer to the same Layer', () => {
    // Inheritance is transitive: `MemoMapImpl.get` walks `this.parent`
    // recursively, so an unrelated layer in between does not break the chain.
    class Middle extends Context.Service<Middle, { readonly n: number }>()('Middle') {}

    const grandchild = readCounter.pipe(Effect.provide(CounterLive))
    // @effect-diagnostics-next-line provideLayerSucceedToProvideService:off -- the LAYER is the subject: this probes how an intervening provide of a Layer affects MemoMap inheritance, and `provideService` builds no layer at all
    const middle = grandchild.pipe(Effect.provide(Layer.succeed(Middle, { n: 0 })))

    const result = Effect.runSync(middle.pipe(Effect.provide(CounterLive)))

    expect(builds).toBe(1)
    expect(result).toBe(1)
  })

  test('CONCURRENT inner provides under one outer provide build ONCE in total', async () => {
    const inner = readCounter.pipe(Effect.provide(CounterLive))

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const [first, second] = yield* Effect.all([inner, inner], { concurrency: 2 })
        return [first, second] as const
      }).pipe(Effect.provide(CounterLive))
    )

    // Forked fibers inherit the parent's context, so both children reach the
    // same parent entry: one build, not three.
    expect(builds).toBe(1)
    expect(result).toEqual([1, 1])
  })

  // ---------------------------------------------------------------------
  // Shared WITHIN one built graph.
  // ---------------------------------------------------------------------

  test('one Layer referenced twice in a single graph builds ONCE', () => {
    const merged = Layer.merge(CounterLive, CounterLive)

    Effect.runSync(readCounter.pipe(Effect.provide(merged)))

    expect(builds).toBe(1)
  })

  test('a single provide serving two yields builds ONCE', () => {
    const program = Effect.gen(function* () {
      const first = yield* BuildCounter
      const second = yield* BuildCounter
      return [first.buildIndex, second.buildIndex] as const
    })

    const result = Effect.runSync(program.pipe(Effect.provide(CounterLive)))

    expect(builds).toBe(1)
    expect(result).toEqual([1, 1])
  })

  test('Layer.fresh defeats memoization within a single graph', () => {
    const merged = Layer.merge(Layer.fresh(CounterLive), Layer.fresh(CounterLive))

    Effect.runSync(readCounter.pipe(Effect.provide(merged)))

    expect(builds).toBe(2)
  })

  // ---------------------------------------------------------------------
  // The opt-outs, asserted on the NESTED shape — the only shape where they
  // change anything. Asserting them on a sibling pair would pass whether or not
  // they worked, because siblings never share.
  // ---------------------------------------------------------------------

  test('{ local: true } defeats sharing on a NESTED provide', () => {
    const inner = readCounter.pipe(Effect.provide(CounterLive, { local: true }))

    const result = Effect.runSync(
      Effect.gen(function* () {
        const outerValue = yield* readCounter
        const innerValue = yield* inner
        return [outerValue, innerValue] as const
      }).pipe(Effect.provide(CounterLive))
    )

    // `local` routes through `buildWithMemoMap(layer, makeMemoMapUnsafe(), …)` —
    // a fresh PARENTLESS map, so the inherited chain is cut.
    expect(builds).toBe(2)
    expect(result).toEqual([1, 2])
  })

  test('Layer.fresh also defeats sharing on a NESTED provide', () => {
    const inner = readCounter.pipe(Effect.provide(Layer.fresh(CounterLive)))

    const result = Effect.runSync(
      Effect.gen(function* () {
        const outerValue = yield* readCounter
        const innerValue = yield* inner
        return [outerValue, innerValue] as const
      }).pipe(Effect.provide(CounterLive))
    )

    expect(builds).toBe(2)
    expect(result).toEqual([1, 2])
  })

  test('a Layer.succeed cannot observe memoization at all', () => {
    // Every layer that Sovrium both merges into an outer composite AND provides
    // again at an inner site is a `Layer.succeed`. Its value is created once at
    // module evaluation, so "built once" and "built twice" hand out the same
    // object either way — memoization is unobservable.
    let constructions = 0
    class Constant extends Context.Service<Constant, { readonly id: number }>()('Constant') {}
    const value = ((): { readonly id: number } => {
      constructions += 1
      return { id: constructions }
    })()
    const ConstantLive = Layer.succeed(Constant, value)

    const read = Effect.gen(function* () {
      const c = yield* Constant
      return c
    })
    const nested = read.pipe(Effect.provide(ConstantLive))

    const [outer, inner] = Effect.runSync(
      Effect.gen(function* () {
        const o = yield* read
        const i = yield* nested
        return [o, i] as const
      }).pipe(Effect.provide(ConstantLive))
    )

    expect(constructions).toBe(1)
    expect(outer).toBe(inner)
  })
})
