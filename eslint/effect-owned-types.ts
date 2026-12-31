/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Annotation prefixes that name a type declared by the `effect` package, for
 * `functional/prefer-immutable-types`.
 *
 * ## Why this exists
 *
 * `functional/prefer-immutable-types` is TYPE-AWARE, so under Effect 4 it
 * evaluates Effect's own `Effect<A, E, R>` interface and reports every function
 * returning one as `"Mutable"` — including returns as plain as
 * `Effect.Effect<{ readonly total: number }>`, whose payload is already
 * readonly. Measured at the end of the v3 -> v4 migration: **496 reports, 481 of
 * them an `Effect.Effect<…>` or `Layer.Layer<…>` annotation**, in files with no
 * dependency on the config surface at all. The migration's own edit sets lint
 * CLEAN, so this is v4's interface shape meeting a rule written against v3's —
 * not code debt, and not something any amount of editing our code can fix.
 *
 * ## Why not the other two levers
 *
 * - **Downgrade `error` -> `warn`** does NOT soften the gate. `bun run quality`
 *   runs ESLint with `--max-warnings 0`, so a warning fails it exactly like an
 *   error. (This is why `eslint/infrastructure.config.ts` once needed the same
 *   treatment for its `warn`-level copy; the rule is now off in that layer.)
 * - **Accept a new baseline** leaves ~500 permanently-red positions, which is
 *   the state in which the next genuine violation is invisible.
 *
 * ## Why a TEXT pattern and not `overrides`
 *
 * `overrides` + `{ from: 'package', package: 'effect' }` would be the precise
 * lever — it matches a type by where it is DECLARED rather than by how it is
 * spelled. It was tried first and does not work for this rule: for a return
 * position the plugin resolves the override against the type of the FUNCTION
 * (`() => Effect<…>`), which is declared in our file, not against the return
 * type. Measured with the fixture below — the Effect-typed return was still
 * reported. `ignoreTypePattern` is applied to `node.returnType` / the
 * parameter's annotation directly, which is the position that matters.
 *
 * The cost of the weaker lever, stated rather than discovered later: this
 * matches ANNOTATION TEXT, so a local alias (`type Program = Effect.Effect<…>`;
 * `(): Program =>`) is NOT exempted and will still be reported. That is a
 * false positive on a real Effect type, not a false negative, so it fails in the
 * safe direction — but it is why the list below is a prefix list rather than a
 * blanket `.*`.
 *
 * ## The guard
 *
 * Narrowing a rule is one character from disabling it, and a rule that reports
 * nothing passes every gate — the exact failure this repo hit three times with
 * AST walkers during the migration. So the decision is pinned by a PAIR of
 * assertions, not a single case:
 * `eslint/prefer-immutable-types-scope.test.ts` requires that
 * a mutable NON-Effect return is still reported AND that a mutable Effect-typed
 * one is not.
 */
export const EFFECT_OWNED_TYPE_PATTERNS: readonly string[] = [
  // The namespace-qualified spellings this repo uses everywhere
  // (`import { Effect } from 'effect'` -> `Effect.Effect<…>`). Anchored at the
  // start so a type of ours merely CONTAINING the word is not exempted.
  '^Effect\\.',
  '^Layer\\.',
  '^Stream\\.',
  '^Scope\\.',
  '^Queue\\.',
  '^Fiber\\.',
  '^Context\\.',
  '^SchemaAST\\.',
  '^SchemaIssue\\.',
  '^ManagedRuntime\\.',
  // OTLP payload types from `effect/observability/*` (`effect/unstable/observability`
  // until Effect 4.0.0 GA moved it). `LogsData`
  // declares `scopeLogs: Array<…>` (mutable) upstream, so annotating it reports
  // as "Mutable" for the same reason `Effect.Effect<…>` does — a shape we do not
  // own and cannot make readonly. Added when `observability-runtime.ts` became
  // the first file to annotate one.
  '^OtlpLogger\\.',
]
