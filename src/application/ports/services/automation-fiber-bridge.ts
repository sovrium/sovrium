/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two places the automation run loop must leave the fiber it runs on, as a
 * capability the loop declares rather than performs (standing rule E1: a use
 * case declares `R` and never runs).
 *
 * - {@link AutomationFiberBridge.promiseRunner}: the code-action sandbox and
 *   `automation:call` hand user code a function that must return a Promise.
 *   The runner crosses that boundary on the CALLER's services — nothing is
 *   constructed on the far side.
 * - {@link AutomationFiberBridge.trackBackground}: a record event a step writes
 *   starts automations the step does not wait for. Tracking them is what lets a
 *   stopping server drain them instead of cutting them off mid-write.
 */

import { Context, type Effect } from 'effect'

/**
 * What a unit of work the server finishes after its answer is, from a closed
 * list: its statements are counted by kind (`background.work.*`), and a kind is
 * never free text, so the series stay bounded.
 */
export const BACKGROUND_WORK_KINDS = [
  'record-event',
  'comment-event',
  'signature-event',
  'form',
  'form-opening',
  'config-applied',
  'inbound-email',
  'webhook',
  'function-endpoint',
  'telemetry-ingest',
  'approval',
  'mail',
  'ai-compute',
  'webhook-delivery',
  'link-preview',
  'auth-task',
  'cron-tick',
] as const

/** One kind of {@link BACKGROUND_WORK_KINDS}. */
export type BackgroundWorkKind = (typeof BACKGROUND_WORK_KINDS)[number]

export class AutomationFiberBridge extends Context.Service<
  AutomationFiberBridge,
  {
    readonly promiseRunner: <R>(
      services: Context.Context<R>
    ) => <A, E>(program: Effect.Effect<A, E, R>) => Promise<A>
    /**
     * `awaited`: the request that starts it waits for it within its answer
     * budget, so what it counts before the answer is in the request's count.
     */
    readonly trackBackground: <A, E, R>(
      kind: BackgroundWorkKind,
      program: Effect.Effect<A, E, R>,
      awaited?: 'awaited-by-request'
    ) => Effect.Effect<A, E, R>
  }
>()('AutomationFiberBridge') {}
