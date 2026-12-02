/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Open invite links (`auth.inviteLinks`).
 *
 * A person allowed to create links makes one through the API: it grants one
 * role, ends at a date, and may be limited to a number of accounts and to
 * email domains. Whoever holds the link asks for an invitation to her own
 * address; the invitation is mailed and accepted exactly as an
 * administrator's invitation is, and the link is judged again when it is
 * accepted.
 *
 * Checked here: the shape, that no list names a role twice, and the bounds of
 * `maxLifetime`. Checked against the rest of the app: that every role exists,
 * that no role a link may grant is an administrator role or the guest role of
 * an anonymous strategy, and that every creator role exists.
 */

const roleName = (description: string) =>
  Schema.String.pipe(Schema.annotate({ description }), Schema.check(Schema.isMinLength(1)))

const roleList = (key: string, description: string, itemDescription: string) =>
  Schema.Array(roleName(itemDescription)).pipe(
    Schema.annotate({ description }),
    Schema.check(
      Schema.makeFilter((names: readonly string[]) => {
        if (names.length === 0) {
          return `auth.inviteLinks.${key} is empty. Name at least one role, or leave the key out.`
        }
        const repeated = names.find((name, index) => names.indexOf(name) !== index)
        return repeated === undefined
          ? true
          : `auth.inviteLinks.${key} names ${JSON.stringify(repeated)} twice. Name each one once.`
      })
    )
  )

const LIFETIME_PATTERN = /^[1-9]\d*d$/

/** The longest a link may be set to last, in days. */
export const INVITE_LINK_LIFETIME_CEILING_DAYS = 90

export const AuthInviteLinksSchema = Schema.Struct({
  roles: roleList(
    'roles',
    'The roles a link may grant. None of them may be an administrator role or the guest role of an anonymous strategy.',
    'A role a link may grant.'
  ),
  creators: Schema.optional(
    roleList(
      'creators',
      'The roles whose members may create, list and revoke links. A creator may only make a link for a role at or below her own level.',
      'A role whose members may create links.'
    ).pipe(Schema.annotate({ defaultNote: 'every administrator role' }))
  ),
  maxLifetime: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        defaultNote: '7d',
        description:
          'The longest a link may last, as a number of days such as "7d", at most "90d". A link asked for longer is refused; one asked for no lifetime lasts this long.',
        examples: ['7d', '30d'],
      }),
      Schema.check(
        Schema.makeFilter((value: string) => {
          if (!LIFETIME_PATTERN.test(value)) {
            return `auth.inviteLinks.maxLifetime: ${JSON.stringify(value)} is not a number of days. Write a whole number followed by d, such as "7d".`
          }
          return Number(value.slice(0, -1)) <= INVITE_LINK_LIFETIME_CEILING_DAYS
            ? true
            : `auth.inviteLinks.maxLifetime: ${JSON.stringify(value)} is longer than ${String(INVITE_LINK_LIFETIME_CEILING_DAYS)}d, the longest a link may last.`
        })
      )
    )
  ),
}).pipe(
  Schema.annotate({
    title: 'Invite Links',
    description:
      'Open invite links: a link, created through the API, that lets whoever holds it ask for an invitation to her own address with one role, until it expires, is revoked or has been used its number of times.',
    examples: [
      { roles: ['member', 'viewer'] },
      { roles: ['viewer'], creators: ['admin', 'manager'], maxLifetime: '30d' },
    ],
  })
)

/** @public */
export type AuthInviteLinks = Schema.Schema.Type<typeof AuthInviteLinksSchema>
