/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useMemo, useRef, useState } from 'react'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { renderRefusal, type Refusal } from '@/presentation/design/organization-block-markup'
import { renderToast } from '../runtime/toast'
import { BlockChoice } from './block-choice'
import { BlockDialog, BlockField } from './block-dialog'
import { refusalOfInvitation, toastRefusal, unsentInvitation } from './people-refusals'
import { addressesOf } from './use-people'
import { usePeopleAct } from './use-people-act'
import type { PeopleDialogProps } from './people-question'
import type { OrganizationPeopleWords } from '@/presentation/design/organization-people-words'
import type { ReactElement } from 'react'

/** The role she is invited to: a member unless said otherwise. */
function RoleField({
  words,
  role,
  onRole,
}: {
  readonly words: OrganizationPeopleWords
  readonly role: string
  readonly onRole: (role: string) => void
}): ReactElement {
  const roles = useMemo(
    () => [
      { value: 'member', label: words['role.member'] },
      { value: 'owner', label: words['role.owner'] },
    ],
    [words]
  )
  return (
    <BlockChoice
      label={words['invite.fields.role']}
      name="role"
      value={role}
      items={roles}
      onChoose={onRole}
    />
  )
}

/** Invite an address: its form keeps what she wrote until the invitation is sent. */
export function InviteDialog(props: PeopleDialogProps): ReactElement {
  const { words, organization, onClose } = props
  const input = useRef<HTMLInputElement>(null)
  const [role, setRole] = useState('member')
  const [refusal, setRefusal] = useState<Refusal>()
  const { pending, act } = usePeopleAct(props)
  const refuse = useCallback((said: Refusal) => {
    setRefusal(said)
    // Said of the address: she is back on it.
    if (said.title === undefined) input.current?.focus()
  }, [])
  const send = useCallback(async () => {
    const field = input.current
    if (!field?.checkValidity()) return refuse({ text: words['invite.addressInvalid'] })
    setRefusal(undefined)
    const email = field.value.trim()
    const { invitations } = addressesOf(organization.id)
    const outcome = await act({
      method: 'POST',
      address: invitations,
      body: { email, role },
      changes: invitations,
    })
    if (outcome === undefined) return
    if (!outcome.ok) {
      return refuse(refusalOfInvitation(outcome, words, { organization: organization.name, email }))
    }
    const unsent = unsentInvitation(outcome, words)
    if (unsent !== undefined) toastRefusal(unsent)
    else renderToast(fillPlaceholders(words['invite.sent'], { email }), 'success')
    onClose()
  }, [act, refuse, role, words, organization, onClose])
  return (
    <BlockDialog
      role="dialog"
      title={words['invite.title']}
      text={fillPlaceholders(words['invite.intro'], { organization: organization.name })}
      cancel={words.cancel}
      confirm={words['invite.send']}
      pending={pending}
      onAnswer={() => void send()}
      onClose={() => onClose()}
    >
      <BlockField
        ref={input}
        label={words['invite.fields.email']}
        refused={refusal?.title === undefined ? refusal?.text : undefined}
        name="email"
        type="email"
        required
        onChange={() => setRefusal(undefined)}
      />
      <RoleField
        {...{ words, role }}
        onRole={setRole}
      />
      {refusal?.title !== undefined && renderRefusal(refusal)}
    </BlockDialog>
  )
}
