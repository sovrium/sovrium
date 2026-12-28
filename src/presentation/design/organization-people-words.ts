/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words of the people of an organisation, each under its key in the
 * engine's catalogue less `organizations.`. The server resolves them in the
 * page language, the author's own first, and hands them to the browser.
 */

/** What anybody of the organisation reads: the list, and the question of leaving it. */
export const MEMBER_WORDS = [
  'people.title',
  'people.introMember',
  'people.columns.name',
  'people.columns.email',
  'people.columns.role',
  'people.columns.joined',
  'people.you',
  'people.shown',
  'people.more',
  'people.leave',
  'people.leaveAsk.title',
  'people.leaveAsk.body',
  'role.owner',
  'role.member',
  'failed.title',
  'failed.body',
] as const

/** What only an owner reads. A member's page holds none of it. */
export const OWNER_WORDS = [
  'people.intro',
  'people.invite',
  'people.actions',
  'people.makeOwner',
  'people.makeMember',
  'people.remove',
  'people.noLongerOwner',
  'people.makeOwnerAsk.title',
  'people.makeOwnerAsk.body',
  'people.makeOwnerAsk.confirm',
  'people.makeMemberAsk.title',
  'people.makeMemberAsk.body',
  'people.makeMemberAsk.bodyYou',
  'people.makeMemberAsk.confirm',
  'people.removeAsk.title',
  'people.removeAsk.body',
  'people.removeAsk.confirm',
  'people.lastOwner.title',
  'people.lastOwner.body',
  'people.lastOwner.field',
  'people.lastOwner.nobody',
  'invite.title',
  'invite.intro',
  'invite.fields.email',
  'invite.fields.role',
  'invite.send',
  'invite.sent',
  'invite.unsent.title',
  'invite.unsent.body',
  'invite.failed.title',
  'invite.addressInvalid',
  'invite.domain',
  'invite.alreadyMember',
  'invite.addressWait',
  'invite.addressWaitOne',
  'invite.inviterWait.title',
  'invite.inviterWait.body',
  'invite.inviterWait.bodyOne',
  'invite.full.title',
  'invite.full.body',
  'invitations.tab',
  'invitations.columns.email',
  'invitations.columns.role',
  'invitations.columns.left',
  'invitations.left.days',
  'invitations.left.tomorrow',
  'invitations.left.hours',
  'invitations.left.hour',
  'invitations.empty.title',
  'invitations.empty.body',
  'invitations.shown',
  'invitations.resend',
  'invitations.resent.title',
  'invitations.resent.body',
  'invitations.cancel',
  'invitations.cancel.title',
  'invitations.cancel.body',
  'invitations.cancel.keep',
  'invitations.cancel.confirm',
] as const

/** The engine's own words the block borrows, by the key each has there. */
export const BORROWED_WORDS = { cancel: 'dialog.cancel', retry: 'page.retry' } as const

/** Every word of the block. */
export type OrganizationPeopleWord =
  (typeof MEMBER_WORDS)[number] | (typeof OWNER_WORDS)[number] | keyof typeof BORROWED_WORDS

/** The words as the block carries them: an owner's whole, a member's her part of them. */
export type OrganizationPeopleWords = Readonly<Record<OrganizationPeopleWord, string>>
