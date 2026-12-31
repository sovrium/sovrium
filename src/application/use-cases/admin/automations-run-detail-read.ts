/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import {
  judgeOf,
  maskedRunRow,
  runMaskOf,
  withPasswordsMasked,
  type RecordedRun,
} from '@/application/use-cases/automations/run-password-view'
import { logError } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'

/**
 * A run and its steps as its page shows them, what it hides masked in both.
 *
 * The run's own row IS the answer, so steps that cannot be read are shown as none rather
 * than failing the page. They are then judged as unread, never as a run that had none:
 * what they alone would have named as a password is hidden with every other text.
 */
export const runDetailAsRead = Effect.fn('admin.run-detail-as-read')(function* <
  R extends RecordedRun & { readonly id: string },
>(app: App, found: R) {
  const judge = yield* judgeOf(app)
  const recorded = yield* AutomationRunRepository.use((repo) =>
    repo.findStepsByRunId(found.id)
  ).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[admin] the steps of a run could not be read', cause))
    ),
    // effect-swallow: logged above; the page shows the run without its steps, and hides more of it.
    Effect.orElseSucceed(() => undefined)
  )
  return recorded === undefined
    ? { run: maskedRunRow(found, yield* runMaskOf(judge, found)), steps: [] }
    : yield* withPasswordsMasked(judge, found, recorded)
})
