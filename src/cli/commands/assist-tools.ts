/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The builder's tools: exactly the window form's operations
 * (`compileWindowFormTools`), run in the window's app through the window form's
 * own door (`runWindowOperation`), so the jail, the guarded writer and the
 * refusals are the form's. Nothing else is offered: no whole-file tool, no
 * shell, no network.
 *
 * A plan only the person may allow (opening existing records to anyone, losing
 * data) is held by the guarded writer every door shares
 * (`mcp-config-write-hold.ts`); the builder alone carries the person's yes
 * back to it, with the labels the app had before the request so the card
 * names what the person knew. Here alone, letting anyone see a kind of thing
 * that has no records yet is held too: every record added later would be
 * seen. Each write keeps the configuration it replaced, so the History tab
 * can undo it.
 */

import { Data, Effect } from 'effect'
import { compileWindowFormTools } from '@/application/use-cases/config/config-mcp-apps-tools'
import { CORE_EDIT_OPERATIONS } from '@/domain/models/api/config'
import { logError } from '@/infrastructure/logging/logger'
import { runWindowOperation } from './mcp-apps'
import type { History } from './assist-history'
import type { ServedApp } from './mcp-apps-list'
import type { AssistTools } from '@/application/use-cases/ai/assist-turn-types'
import type { EditOperationResult } from '@/domain/models/api/config'

const SERVED = compileWindowFormTools({ writeEnabled: true })
const READ_ONLY = new Set(
  CORE_EDIT_OPERATIONS.filter((operation) => operation.readOnly).map(
    (operation) => `sovrium_${operation.name}`
  )
)

/** The configuration a write replaced and the one it wrote, for Undo. */
export interface LastWrite {
  before: string | undefined
  after: string | undefined
}

/** An operation that threw instead of answering. */
class OperationCrashed extends Data.TaggedError('OperationCrashed')<{ readonly cause: unknown }> {}

const COULD_NOT: EditOperationResult = {
  status: 'refused',
  reason: 'would-break-app',
  summary: 'The change could not be made. Nothing was written.',
}

/** The window a tool runs in, and where it notes what each write replaced. */
interface ToolWindow {
  readonly listPath: string
  readonly app: ServedApp
  readonly history: History
  readonly last: LastWrite
}

const runOne = async (
  window: ToolWindow,
  name: string,
  args: Readonly<Record<string, unknown>>,
  consent: string | undefined
): Promise<EditOperationResult> => {
  const before = await window.history.configText()
  const result = await runWindowOperation(
    { listPath: window.listPath, appId: window.app.listed.id },
    name,
    args,
    {
      consentedPlanHash: consent,
      namesAsOf: window.history.namesAsOf(),
      askEvenWhenEmpty: true,
      askForNewKinds: true,
      desktop: true,
    }
  )
  window.last.before = before
  window.last.after = result.status === 'done' ? await window.history.configText() : undefined
  return result
}

/** The window's tools, writing into `last` what each write replaced. */
export const windowTools = (window: ToolWindow): AssistTools => ({
  definitions: SERVED.map((tool) => ({
    type: 'function' as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema as Record<string, unknown>,
    },
  })),
  run: (name, args, consent) =>
    Effect.tryPromise({
      try: async () => runOne(window, name, args, consent === '' ? undefined : consent),
      catch: (cause) => new OperationCrashed({ cause }),
    }).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          logError('[assist] an operation failed', cause)
        })
      ),
      // effect-swallow: logged above; the model reads a refusal and nothing was written.
      Effect.orElseSucceed(() => COULD_NOT)
    ),
  readOnly: (name) => READ_ONLY.has(name),
})
