/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one mail a person receives when a record is shared with her (not a
 * group): the sharer, the record's label, the level, a link to the page with
 * the record opened, and the end date. A mail that cannot be sent is logged
 * and never fails the share.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { EmailSender } from '@/application/ports/services/email-sender'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { mailDisplayNameOf } from '@/domain/models/app/display-name-service'
import { shareMail, shareMailPath } from '@/domain/models/app/tables/record-share-mail-service'
import { logError } from '@/infrastructure/logging/logger'
import { recordLabelFor, type ShareCaller, type ShareMade } from './record-share-programs'
import { getUserGroups } from './user-groups'
import { getUserRole } from './user-role'
import type { App, Table } from '@/domain/models/app'

/** What the mail is sent about. */
export interface ShareMailRequest {
  readonly table: Table
  readonly recordId: string
  readonly caller: ShareCaller
  readonly made: ShareMade
  readonly request: { readonly page?: string | undefined }
}

const FALLBACK_LABEL = { en: 'this record', fr: 'cet enregistrement' } as const

/** The two people whose field rules decide the label: the recipient, then the sharer. */
const labelReaders = (app: App, recipientId: string, caller: ShareCaller) =>
  Effect.gen(function* () {
    // effect-swallow: a role that cannot be read reads nothing, so the label stays generic.
    const role = yield* Effect.orElseSucceed(getUserRole(recipientId, app), () => '')
    const groups = yield* getUserGroups(recipientId)
    return [
      { role, groups, adminEquivalent: isAdminEquivalent(role, app) },
      {
        role: caller.role,
        groups: caller.groups,
        adminEquivalent: isAdminEquivalent(caller.role, app),
      },
    ]
  })

/** The name and address of an account, `undefined` when it cannot be read. */
const contactOf = (userId: string) =>
  Effect.gen(function* () {
    const auth = yield* AuthRepository
    // effect-swallow: an account that cannot be read is named and mailed nothing.
    return yield* Effect.orElseSucceed(auth.findUserContactById(userId), () => undefined)
  })

/** The paths of the app's pages, as the mail may link to them. */
const pagePathsOf = (app: App): readonly string[] =>
  (app.pages ?? []).flatMap((page) => (typeof page.path === 'string' ? [page.path] : []))

/** Hand one mail to the transport, logging a refusal rather than failing the share. */
const sendMail = (
  app: App,
  message: {
    readonly to: string
    readonly subject: string
    readonly text: string
    readonly html: string
  }
) =>
  Effect.gen(function* () {
    const sent = yield* Effect.result(
      (yield* EmailSender).send({ ...message, fromName: mailDisplayNameOf(app) })
    )
    if (sent._tag === 'Failure') {
      // The error names the transport's refusal, never the recipient or the record.
      logError('[tables] a record-share email could not be sent', sent.failure.message)
    }
  })

/** The app's default language as the mail is written in: French, else English. */
const mailLanguageOf = (app: App): 'en' | 'fr' =>
  (app.languages?.default ?? 'en').startsWith('fr') ? 'fr' : 'en'

/** The day an end date falls on, as the mail writes it. */
const dayOf = (instant: string | null): string | undefined =>
  instant === null ? undefined : instant.slice(0, 10)

/** Mail the person a record was just shared with. */
export const notifyShareRecipient = Effect.fn('tables.record-share.notify')(function* (
  app: App,
  input: ShareMailRequest
) {
  const recipientId = input.made.recipientUserId
  if (recipientId === undefined) return
  const recipient = yield* contactOf(recipientId)
  if (recipient === undefined || recipient.email.length === 0) return
  const sharer = yield* contactOf(input.caller.userId)
  const people = yield* labelReaders(app, recipientId, input.caller)
  const language = mailLanguageOf(app)
  const label = yield* recordLabelFor(app, input.table, input.recordId, people)
  const origin = yield* (yield* ServerOrigin).current
  const path = shareMailPath(input.request.page, pagePathsOf(app), input.recordId)
  const mail = shareMail({
    language,
    sharer: sharer?.name ?? '',
    label: label ?? FALLBACK_LABEL[language],
    app: mailDisplayNameOf(app),
    level: input.made.share.level,
    link: `${origin}${path}`,
    endsOn: dayOf(input.made.share.expiresAt),
  })
  yield* sendMail(app, { to: recipient.email, ...mail })
})
