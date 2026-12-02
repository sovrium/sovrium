/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { takesOneAnswerPerAccount } from '@/domain/models/app/forms/form-one-response-service'
import { embeddedFormNames } from './form-ref-option-sources'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

/**
 * The embedded forms taking one answer per account (`oneResponsePer: account`)
 * that the signed-in reader has already answered: each embed of one draws the
 * "already answered" notice in place of the form, as the form's own page does.
 * Read before the synchronous filter pass, over the tree this reader receives;
 * nothing is read for a visitor who is not signed in, or a page embedding no
 * such form.
 */
export async function resolveAnsweredAccountForms(
  components: Page['components'],
  ctx: {
    readonly app: App
    readonly db: DataSourceDb
    readonly session: SessionInfo | undefined
  }
): Promise<ReadonlySet<string>> {
  const { app, db, session } = ctx
  const read = db.readAnsweredForms
  if (session === undefined || read === undefined) return new Set()
  const names = embeddedFormNames(components, session, app).filter((name) =>
    (app.forms ?? []).some((form) => form.name === name && takesOneAnswerPerAccount(form))
  )
  return names.length === 0 ? new Set() : read(names, session.userId)
}
