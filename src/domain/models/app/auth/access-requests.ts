/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Access requests (`auth.accessRequests`).
 *
 * A signed-in person asks an administrator for access she cannot give
 * herself: to invite someone with a role (`invite`), or to hold a role
 * herself (`role`). An approver decides from the email she is sent or
 * through the API; an approved invitation request sends the invitation, an
 * approved role request changes the requester's role.
 *
 * Checked here: the shape, and that no list names a role twice. Checked
 * against the rest of the app: that every role exists, that no role a
 * request may ask for is an administrator role, and that every approver role
 * is one.
 */

const roleName = (description: string) =>
  Schema.String.pipe(Schema.annotate({ description }), Schema.check(Schema.isMinLength(1)))

const noRepeat =
  (key: string) =>
  (names: readonly string[]): true | string => {
    const repeated = names.find((name, index) => names.indexOf(name) !== index)
    return repeated === undefined
      ? true
      : `auth.accessRequests.${key} names ${JSON.stringify(repeated)} twice. Name each one once.`
  }

const roleList = (key: string, description: string, itemDescription: string) =>
  Schema.Array(roleName(itemDescription)).pipe(
    Schema.annotate({ description }),
    Schema.check(
      Schema.makeFilter((names: readonly string[]) =>
        names.length > 0
          ? noRepeat(key)(names)
          : `auth.accessRequests.${key} is empty. Name at least one role, or leave the key out.`
      )
    )
  )

export const AccessRequestKindSchema = Schema.Literals(['invite', 'role']).annotate({
  description:
    'What a request may ask for: `invite` to have someone invited with a role, `role` to hold a role oneself.',
})

/** @public */
export type AccessRequestKind = Schema.Schema.Type<typeof AccessRequestKindSchema>

export const AuthAccessRequestsSchema = Schema.Struct({
  roles: roleList(
    'roles',
    'The roles a request may ask for. None of them may be an administrator role: an administrator is made by an administrator, never through a request.',
    'A role a request may ask for.'
  ),
  kinds: Schema.optional(
    Schema.Array(AccessRequestKindSchema).pipe(
      Schema.annotate({
        defaultNote: '[invite, role]',
        description:
          'The kinds of request the app accepts: `invite` (have someone invited) and `role` (hold a role oneself). Both by default.',
      }),
      Schema.check(
        Schema.makeFilter((kinds: readonly string[]) =>
          kinds.length > 0
            ? noRepeat('kinds')(kinds)
            : 'auth.accessRequests.kinds is empty. Name invite, role or both, or leave the key out.'
        )
      )
    )
  ),
  requesters: Schema.optional(
    roleList(
      'requesters',
      'The roles whose members may make a request. By default, every role that is not an approver.',
      'A role whose members may make a request.'
    )
  ),
  approvers: Schema.optional(
    roleList(
      'approvers',
      'The roles whose members decide on requests. Each must be an administrator role; by default, every administrator role of the app.',
      'A role whose members decide on requests.'
    )
  ),
}).pipe(
  Schema.annotate({
    title: 'Access Requests',
    description:
      'Let signed-in people ask an administrator to invite someone or to give them a role. An approver decides from the email she receives or through the API.',
    examples: [{ roles: ['viewer', 'member'], kinds: ['invite', 'role'] }],
  })
)

/** @public */
export type AuthAccessRequests = Schema.Schema.Type<typeof AuthAccessRequestsSchema>
