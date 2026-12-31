/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an in-process boot rejects with when `startServer` fails.
 *
 * WHY
 * ---
 * `startInProcessServer` runs `startServer` through `Effect.runPromise`, whose
 * Effect 4 rejection is the squashed failure VALUE. Most boot gates fail with a
 * `createTaggedError` instance (`AppValidationError` among them): a plain object
 * of an anonymous class, `{ _tag, cause }`, with no `message`, no stack, and
 * `constructor.name === ''`. The CLI never shows that object: `start()` in
 * `src/index.ts` catches it and rethrows an `Error` whose message is
 * `formatRuntimeError(failure)`, e.g.
 * `[AppValidationError] AI_BASE_URL is required for the Ollama provider.`
 *
 * Without this module a spec asserting a refused boot would see two different things by
 * mode. Spawned, it gets an Error carrying that text. In process, it would get the raw
 * object: `expect(boot).rejects.toThrow(/…/)` reads only error-like rejections and
 * reports "Received function did not throw", and `toBeInstanceOf(Error)` reports an
 * empty constructor name, although the refusal itself fired.
 *
 * THE RULE
 * --------
 * A rejection that is already an `Error` passes through untouched, so every spec
 * asserting on a real Error class keeps doing so. Anything else becomes the Error
 * the CLI would have raised: `Sovrium failed to start: <formatted>`, with the
 * original value as `cause`. The formatter is injected because it lives in the
 * `src/` graph, which the harness imports only after the boot's environment is
 * applied (`server-inprocess.ts`).
 */
export const toBootFailure = (failure: unknown, format: (failure: unknown) => string): Error =>
  failure instanceof Error
    ? failure
    : new Error(`Sovrium failed to start: ${format(failure)}`, { cause: failure })
