/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who an email of an automation goes to: one address as said, an email detail
 * of the record, the address of the account of the person a detail names, or
 * the owner of the app when the person says "me".
 *
 * The owner is the first administrator account, which only the app's own
 * records know: her address is handed in once it is read (`OwnerRead`). A
 * record whose person or email detail is empty has nobody to write to, so the
 * detail is handed back as one the record must hold (`needs`): one such record
 * never stops the emails of the others. A required email is always there. Pure.
 */

import { normalizeBusinessName } from '@/domain/kernel/matching/business-name-match'
import { isBareMailbox } from '@/domain/kernel/sanitize/email-validation'
import {
  kindOfType,
  resolveField,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import { unknownDetail } from './edit-operation-condition-service'
import {
  listWords,
  refuse,
  type EditPlan,
  type OwnerRead,
  type PlanInput,
} from './edit-operation-plan-service'

/** Where a step reads the record it acts on: the trigger's, or the current one of a loop. */
export type Scope = 'trigger.data.record' | 'loop.item'

/** Who an email goes to, as the step writes it and as the answer says it. */
export interface Recipient {
  readonly to: string
  readonly words: string
  /** The detail a record must hold for the email to have someone to go to. */
  readonly needs?: FieldPart
}

const NOTHING = 'Nothing was changed.'

/** What a person writes for herself, the owner of the app. */
const OWNER_WORDS: ReadonlySet<string> = new Set([
  'me',
  'myself',
  'moi',
  'moi meme',
  'owner',
  'the owner',
  'the owner of the app',
])

/** Whether `to` means the owner of the app: her word for it, unless a detail is called that. */
export const isOwnerSaid = (entity: EntityPart, to: string): boolean =>
  OWNER_WORDS.has(normalizeBusinessName(to)) &&
  resolveField(entity, to.replace(/^\s*the\s+/i, '')) === undefined

/** The owner as a recipient, or why "me" has no address to go to. */
export const ownerRecipient = (owner: OwnerRead, signIn: boolean): Recipient | EditPlan => {
  if (owner.kind === 'address')
    return { to: owner.address, words: `the owner of the app, ${owner.address}` }
  if (owner.kind === 'unknown')
    return refuse(
      'missing-prerequisite',
      `The accounts of the app could not be read just now, so the address of its owner is not known. ${NOTHING} Try again, or give the address the email goes to.`
    )
  return refuse(
    'missing-prerequisite',
    signIn
      ? `"me" is the owner of the app, and nobody has an owner's account yet. ${NOTHING} Open the app to make the owner's account, or give the address the email goes to.`
      : `"me" is the owner of the app, and this app has no accounts. ${NOTHING} Give the address the email goes to.`
  )
}

/** One bare mailbox, with nothing in it filled in when the automation runs. */
const isOneAddress = (address: string): boolean =>
  !address.includes('{') && !address.includes('}') && isBareMailbox(address)

/** The email details of `entity`. */
const emailDetailsOf = (entity: EntityPart): readonly FieldPart[] =>
  entity.fields.filter((known) => kindOfType(known.type) === 'email')

/** Whether a detail names one person at most, whose account has an address. */
const namesOnePerson = (field: FieldPart): boolean =>
  field.type === 'user' && field.raw['allowMultiple'] !== true

/** The refusal of a `to` that holds an `@` but is not one bare mailbox. */
const notOneAddress = (entity: EntityPart): EditPlan => {
  const emails = emailDetailsOf(entity)
  const detail =
    emails.length > 0
      ? `, or an email detail of ${entity.display}: ${listWords(emails.map((known) => known.display))}`
      : ''
  return refuse(
    'invalid-arguments',
    `An email goes to one address${detail}, or to "me", the owner of the app, as in {"to": "me"}. An address built from the record is not one. ${NOTHING}`,
    emails.map((known) => known.display)
  )
}

/** The refusal of a detail nobody can be written to at. */
const notADetailToWriteTo = (entity: EntityPart, field: FieldPart): EditPlan => {
  const reached = [...emailDetailsOf(entity), ...entity.fields.filter(namesOnePerson)].map(
    (known) => known.display
  )
  const why =
    field.type === 'user'
      ? `${field.display} can name several people, and an email goes to one.`
      : `${field.display} is not an email detail of ${entity.display}.`
  const choices = [...reached, '"me" (the owner of the app)', 'an address'].join(', ')
  return refuse(
    'invalid-arguments',
    `${why} It can go to: ${choices}, as in {"to": "${reached[0] ?? 'me'}"}. ${NOTHING}`,
    reached
  )
}

/** Whether `text` holds `address` whole, letter case ignored, and not the end of a longer one. */
const holdsAddress = (text: string, address: string): boolean => {
  const around = text.toLowerCase().split(address.trim().toLowerCase())
  return around
    .slice(1)
    .some((after, at) => !/[\w.%+-]$/.test(around[at] ?? '') && !/^(?:[\w-]|\.\w)/.test(after))
}

/**
 * `plan`, which writes to `to`, once that address is known to be the person's:
 * she wrote it in the conversation, or an account of the app has it. A small
 * model invents one when she gave none. Read in the call and in her messages,
 * never in the model's words; a door with no conversation takes any address.
 */
export const onlyToAGivenAddress = (
  { personSaid, signIn }: Pick<PlanInput, 'personSaid' | 'signIn'>,
  to: string,
  plan: EditPlan
): EditPlan => {
  if (personSaid === undefined || plan.kind !== 'write' || !to.includes('@')) return plan
  if (personSaid.some((text) => holdsAddress(text, to))) return plan
  const orMe = signIn ? ', or use "me" for the owner of the app' : ''
  return {
    kind: 'count',
    targets: [{ account: to.trim() }],
    then: ([accounts = 0]) =>
      accounts > 0
        ? plan
        : refuse(
            'missing-prerequisite',
            `The person never gave the address ${to.trim()}, and no account of the app has it. ${NOTHING} Ask the person which address the email goes to${orMe}.`
          ),
  }
}

/** The address an email detail holds, which only a required one is sure to. */
const inEmailDetail = (field: FieldPart, scope: Scope): Recipient => {
  const to = `{{${scope}.${field.name}}}`
  const words = `the ${field.display.toLowerCase()}`
  return field.raw['required'] === true
    ? { to, words }
    : { to, words: `${words}, when there is one`, needs: field }
}

/** Who an email about a record of `entity` goes to, the owner aside, or why it goes to nobody. */
export const recipientOf = (entity: EntityPart, to: string, scope: Scope): Recipient | EditPlan => {
  if (to.includes('@') || to.includes('{') || to.includes('}')) {
    const address = to.trim()
    return isOneAddress(address) ? { to: address, words: address } : notOneAddress(entity)
  }
  const field = resolveField(entity, to)
  if (field === undefined) return unknownDetail(entity, to, ' to email')
  if (kindOfType(field.type) === 'email') return inEmailDetail(field, scope)
  if (namesOnePerson(field))
    return {
      to: `{{${scope}.${field.name}.email}}`,
      words: `the person in ${field.display}, when there is one`,
      needs: field,
    }
  return notADetailToWriteTo(entity, field)
}
