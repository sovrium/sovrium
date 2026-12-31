/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect } from 'effect'
import { messageRunOf } from '@/domain/models/app/automations/mail-origin-service'

/**
 * The run a received message started, while anything that message led to is
 * running: that run itself, what it calls, what its writes and its failure
 * start, and what each of these starts in turn.
 *
 * A run started in this scope records it (`automation_runs.message_run_id`), so
 * the message is erased with everything it led to by one link, whatever started
 * each run and whether the runs in between kept a row. It says where a run comes
 * from and nothing else: no permission reads it.
 *
 * It travels with the fiber, as the write context does (`write-context.ts`), so
 * no door that starts a run has to hand it on. Three do not start from the run
 * that led to them and name it themselves: a run taken up again from its row (a
 * replay, a resume, a release), and a request the app sends to itself, whose
 * mark carries it (`app-self-dispatch.ts`).
 */
export const MessageRun = Context.Reference<string | undefined>('sovrium/MessageRun', {
  defaultValue: () => undefined,
})

/** Run `program` as something the message `runId` answers led to; as it is when none is named. */
export const underMessageRun =
  (runId: string | undefined) =>
  <A, E, R>(program: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    runId === undefined ? program : Effect.provideService(program, MessageRun, runId)

/** Run `program`, which takes up the stored run `run` again, as something its message led to. */
export const underMessageRunOf = (
  run: Parameters<typeof messageRunOf>[0],
  trigger: Parameters<typeof messageRunOf>[1]
) => underMessageRun(messageRunOf(run, trigger))

/**
 * Run `program`, what the run `run` does and starts: on the run a message
 * started itself, under its own id; on any other, in the scope it is in.
 */
export const leadingFrom =
  (run: { readonly runId: string; readonly trigger: { readonly type: string } }) =>
  <A, E, R>(program: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    run.trigger.type !== 'email'
      ? program
      : Effect.flatMap(MessageRun, (led) => underMessageRun(led ?? run.runId)(program))
