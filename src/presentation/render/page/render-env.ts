/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'

/**
 * The environment one render reads its operator tuning from.
 *
 * The render is Promise code with no fiber of its own, so it cannot
 * `yield* ProcessEnv` the way a use-case does. The page renderer's Layer reads
 * `ProcessEnv` once, where it is built, and binds it around each render it
 * draws; every read below — the instance time zone, which capabilities the
 * deployment serves, the published origin, the dev-mode notice — is parsed
 * from that record by the env model's own parsers.
 *
 * ## Why a scope and not a parameter
 *
 * For the reason the render clock gives (`render-clock.ts`): the reads sit at
 * every depth of the render — a record formatter, a form field, a registry
 * component — most of them reached through functions that take no context of
 * their own. A render outside any scope (a CLI verb, a document drawn by a
 * route, a unit test) reads `ProcessEnv`'s own default, the live process
 * environment, exactly as before; a composition root provides that same
 * object, never a copy, so a variable set after boot is still seen.
 */
const scope = new AsyncLocalStorage<ProcessEnvShape>()

/** The environment of the render in progress, else `ProcessEnv`'s default. */
export const renderEnv = (): ProcessEnvShape => scope.getStore() ?? ProcessEnv.defaultValue()

/**
 * Run one render against an environment.
 *
 * @param env - the environment every env read of the render answers from.
 * @param render - the render, which may be asynchronous.
 */
export const withRenderEnv = <T>(env: ProcessEnvShape, render: () => T): T => scope.run(env, render)
