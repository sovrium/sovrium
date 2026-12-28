/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useState } from 'react'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import {
  firstNameOfPerson,
  nameOfPerson,
  type OrganizationPerson,
} from '@/domain/models/app/auth/organization-people-service'
import { renderRefusal, type Refusal } from '@/presentation/design/organization-block-markup'
import { loadDocumentAt } from '../runtime/follow-address'
import { BlockDialog } from './block-dialog'
import { InviteDialog } from './invite-dialog'
import { LastOwnerDialog } from './last-owner-dialog'
import {
  CHOOSE_ORGANIZATION_PATH,
  ORGANIZATIONS_ADDRESS,
  type OrganizationWrite,
} from './organization-block'
import { failedRefusal } from './people-refusals'
import { addressesOf } from './use-people'
import { usePeopleAct } from './use-people-act'
import type { PeopleDialogProps, PeopleQuestion } from './people-question'
import type { ReactElement } from 'react'

type Asked = Exclude<PeopleQuestion, { readonly kind: 'invite' | 'last-owner' }>

type AskedOfPerson = Extract<Asked, { readonly person: OrganizationPerson }>

/** What a question says, and what its answer sends. */
interface Question {
  readonly title: string
  readonly text: string
  readonly confirm: string
  readonly keep?: string
  readonly primary?: boolean
  /** The line it was asked from goes with it. */
  readonly goes?: boolean
  readonly write: OrganizationWrite
}

/** The question asked before a person's role changes, or before she is removed. */
const questionOfPerson = (
  { kind, person }: AskedOfPerson,
  { words, organization, readerId }: PeopleDialogProps
): Question => {
  const said = (template: string): string =>
    fillPlaceholders(template, {
      organization: organization.name,
      name: nameOfPerson(person),
      firstName: firstNameOfPerson(person),
    })
  const changes = addressesOf(organization.id).people
  const address = `${changes}/${person.id}`
  if (kind === 'remove') {
    return {
      title: said(words['people.removeAsk.title']),
      text: said(words['people.removeAsk.body']),
      confirm: said(words['people.removeAsk.confirm']),
      goes: true,
      write: { method: 'DELETE', address, changes },
    }
  }
  const [ask, role] =
    kind === 'make-owner'
      ? (['people.makeOwnerAsk', 'owner'] as const)
      : (['people.makeMemberAsk', 'member'] as const)
  const own = kind === 'make-member' && person.userId === readerId
  return {
    title: said(words[`${ask}.title`]),
    text: said(words[own ? 'people.makeMemberAsk.bodyYou' : (`${ask}.body` as const)]),
    confirm: said(words[`${ask}.confirm`]),
    primary: true,
    goes: own,
    write: { method: 'PATCH', address, body: { role }, changes },
  }
}

const questionOf = (asked: Asked, props: PeopleDialogProps): Question => {
  const { words, organization } = props
  if (asked.kind === 'leave') {
    return {
      title: fillPlaceholders(words['people.leaveAsk.title'], { organization: organization.name }),
      text: words['people.leaveAsk.body'],
      confirm: words['people.leave'],
      // Nothing of the page is read again: another opens.
      write: {
        method: 'POST',
        address: `${ORGANIZATIONS_ADDRESS}/${organization.id}/leave`,
        changes: ORGANIZATIONS_ADDRESS,
      },
    }
  }
  if (asked.kind === 'cancel-invitation') {
    const { invitations } = addressesOf(organization.id)
    const { id, email } = asked.invitation
    return {
      title: words['invitations.cancel.title'],
      text: fillPlaceholders(words['invitations.cancel.body'], { email }),
      confirm: words['invitations.cancel.confirm'],
      keep: words['invitations.cancel.keep'],
      goes: true,
      write: { method: 'DELETE', address: `${invitations}/${id}`, changes: invitations },
    }
  }
  return questionOfPerson(asked, props)
}

/** A question answered yes or no. Once she left, it waits for the page that opens. */
function AskDialog({
  asked,
  props,
}: {
  readonly asked: Asked
  readonly props: PeopleDialogProps
}): ReactElement {
  const { words, onClose } = props
  const { title, text, confirm, keep, primary, goes, write } = questionOf(asked, props)
  const [refusal, setRefusal] = useState<Refusal>()
  const { pending, act } = usePeopleAct(props)
  const leaves = asked.kind === 'leave'
  const answered = useCallback(async () => {
    setRefusal(undefined)
    const outcome = await act(write)
    if (outcome === undefined) return
    if (!outcome.ok) {
      setRefusal(failedRefusal(words))
    } else if (!leaves || !loadDocumentAt(CHOOSE_ORGANIZATION_PATH)) onClose(goes)
  }, [act, write, words, leaves, goes, onClose])
  return (
    <BlockDialog
      role="alertdialog"
      title={title}
      text={text}
      cancel={keep ?? words.cancel}
      confirm={confirm}
      variant={primary === true ? 'default' : 'destructive'}
      pending={pending}
      onAnswer={() => void answered()}
      onClose={() => onClose()}
    >
      {refusal !== undefined && renderRefusal(refusal)}
    </BlockDialog>
  )
}

/** The question or the form an act of the block opens. */
export default function PeopleDialogs({
  question,
  ...props
}: PeopleDialogProps & { readonly question: PeopleQuestion }): ReactElement {
  if (question.kind === 'invite') return <InviteDialog {...props} />
  if (question.kind === 'last-owner') return <LastOwnerDialog {...props} />
  return (
    <AskDialog
      asked={question}
      props={props}
    />
  )
}
