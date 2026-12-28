/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect } from 'effect'
import type { App } from '@/domain/models/app'

/**
 * What the rules of a record write are judged on (`record-rules.ts`): the app,
 * the table and who writes. Every door that files a record provides one, so a
 * rule reads its caller here and never from a request.
 */
export class ValidationContext extends Context.Service<
  ValidationContext,
  {
    readonly app: App
    readonly tableName: string
    readonly userRole: string
    /** The caller's groups: a field the caller may not read is not hers to write. */
    readonly userGroups: readonly string[]
    /**
     * The caller is a visitor who is not signed in — decided from the
     * session's identity, never from the name of her role: an app may call one
     * of its own roles `guest`.
     */
    readonly signedOut: boolean
    /** The signed-in writer's user id — the uploader of any file the write stores. */
    readonly writerId?: string
    /**
     * The fields whose values the app author wrote (a record template's), not
     * the caller: the caller's write rule does not judge them.
     */
    readonly authorFields?: ReadonlySet<string>
    /**
     * The accounts whose own files the record may take, when it describes an
     * organisation being opened (`ValidateAttachmentReferencesInput.givenBy`).
     */
    readonly filesGivenBy?: readonly string[]
  }
>()('ValidationContext') {}

/**
 * Discharge a validation program's {@link ValidationContext} from the app,
 * the table and the writing caller.
 *
 * `Effect.provideService` for the one tag rather than a `Layer`: the context
 * is a request VALUE, so there is nothing to build, and a layer per call would
 * be a per-request service graph for a record of five fields.
 */
export const provideValidationContext =
  (
    app: App,
    tableName: string,
    writer: {
      readonly role: string
      readonly groups: readonly string[]
      readonly signedOut: boolean
      readonly id?: string
      /** Fields the app author set (a record template's values): not judged by the write rule. */
      readonly authorFields?: readonly string[]
      /** Whose files the record of an organisation being opened may take. */
      readonly filesGivenBy?: readonly string[]
    }
  ) =>
  <A, E, R>(program: Effect.Effect<A, E, R>): Effect.Effect<A, E, Exclude<R, ValidationContext>> =>
    Effect.provideService(program, ValidationContext, {
      app,
      tableName,
      userRole: writer.role,
      userGroups: writer.groups,
      signedOut: writer.signedOut,
      ...(writer.id === undefined || writer.signedOut ? {} : { writerId: writer.id }),
      ...(writer.authorFields === undefined ? {} : { authorFields: new Set(writer.authorFields) }),
      ...(writer.filesGivenBy === undefined ? {} : { filesGivenBy: writer.filesGivenBy }),
    })
