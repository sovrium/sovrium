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
import { renderMore } from '@/presentation/design/organization-people-more'
import { BlockChoice } from './block-choice'
import { BlockDialog } from './block-dialog'
import { failedRefusal } from './people-refusals'
import { addressesOf } from './use-people'
import { usePeopleAct } from './use-people-act'
import type { PeopleDialogProps } from './people-question'
import type { ReactElement } from 'react'

/** The person as she is told apart in a list: her address beside a name two people have. */
const labelOf = (person: OrganizationPerson, others: readonly OrganizationPerson[]): string => {
  const name = nameOfPerson(person)
  return others.some((other) => other.id !== person.id && nameOfPerson(other) === name)
    ? `${name} (${person.email})`
    : name
}

/** The people one of whom may be named an owner; the next ones are read when she asks. */
function NewOwnerField({
  others,
  chosen,
  onChoose,
  props: { words, members, total, more },
}: {
  readonly others: readonly OrganizationPerson[]
  readonly chosen: string
  readonly onChoose: (id: string) => void
  readonly props: PeopleDialogProps
}): ReactElement {
  return (
    <>
      <BlockChoice
        label={words['people.lastOwner.field']}
        name="owner"
        value={chosen}
        items={others.map((person) => ({ value: person.id, label: labelOf(person, others) }))}
        onChoose={onChoose}
      />
      {renderMore(
        words['people.shown'],
        { shown: members.length, total },
        words['people.more'],
        more
      )}
    </>
  )
}

/**
 * The only owner cannot go before there is another: she names one of the others
 * here, and stays an owner. With nobody else, she is asked to invite somebody.
 */
export function LastOwnerDialog(props: PeopleDialogProps): ReactElement {
  const { words, organization, readerId, members, onAsk, onClose } = props
  const others = members.filter((person) => person.userId !== readerId)
  const [picked, setPicked] = useState<string>()
  const chosen = others.find((person) => person.id === picked) ?? others[0]
  const [refusal, setRefusal] = useState<Refusal>()
  const { pending, act } = usePeopleAct(props)
  const name = useCallback(async () => {
    if (chosen === undefined) return onAsk({ kind: 'invite' })
    setRefusal(undefined)
    const { people } = addressesOf(organization.id)
    const outcome = await act({
      method: 'PATCH',
      address: `${people}/${chosen.id}`,
      body: { role: 'owner' },
      changes: people,
    })
    if (outcome?.ok) onClose()
    else if (outcome) setRefusal(failedRefusal(words))
  }, [act, chosen, words, organization, onAsk, onClose])
  return (
    <BlockDialog
      role="alertdialog"
      title={words['people.lastOwner.title']}
      text={fillPlaceholders(words['people.lastOwner.body'], { organization: organization.name })}
      cancel={words.cancel}
      confirm={
        chosen === undefined
          ? words['invite.title']
          : fillPlaceholders(words['people.makeOwnerAsk.confirm'], {
              firstName: firstNameOfPerson(chosen),
            })
      }
      pending={pending}
      onAnswer={() => void name()}
      onClose={() => onClose()}
    >
      {chosen === undefined ? (
        <p>{words['people.lastOwner.nobody']}</p>
      ) : (
        <NewOwnerField
          {...{ others, props }}
          chosen={chosen.id}
          onChoose={setPicked}
        />
      )}
      {refusal !== undefined && renderRefusal(refusal)}
    </BlockDialog>
  )
}
