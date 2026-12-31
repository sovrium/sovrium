/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useState } from 'react'
import { tabIds, type PeopleTab } from '@/presentation/design/organization-people-markup'
import { reaching } from './organization-block'
import type { OrganizationPerson } from '@/domain/models/app/auth/organization-people-service'
import type { ButtonDoes } from '@/presentation/design/organization-block-markup'
import type { KeyboardEvent, MouseEvent } from 'react'

/** Fetched as she reaches for what opens each, so that the first press finds it there. */
export const loadMenu = () => import('./person-menu')
export const loadDialogs = () => import('./people-dialogs')
export const loadInvitations = () => import('./waiting-invitations')

export const FOR_DIALOG = reaching(loadDialogs)
const FOR_MENU = reaching(loadMenu, loadDialogs)
const FOR_INVITATIONS = reaching(loadInvitations, loadDialogs)

/** The menu that is open: whose, from which button, and whether a key opened it. */
interface OpenMenu {
  readonly person: OrganizationPerson
  readonly button: HTMLElement
  readonly focusFirst: boolean
}

/** Which tab is open, whether the invitations ever were, and what each tab does. */
export const usePeopleTabs = (id: string) => {
  const [open, setOpen] = useState<PeopleTab>('people')
  const [read, setRead] = useState(false)
  const show = useCallback((tab: PeopleTab) => {
    if (tab === 'invitations') setRead(true)
    setOpen(tab)
  }, [])
  const doesOf = (tab: PeopleTab): ButtonDoes => ({
    ...(tab === 'invitations' && FOR_INVITATIONS),
    onClick: () => show(tab),
    onKeyDown: ({ key }: KeyboardEvent) => {
      const other = tab === 'people' ? 'invitations' : 'people'
      const next = { ArrowLeft: other, ArrowRight: other, Home: 'people', End: 'invitations' }[
        key
      ] as PeopleTab | undefined
      if (next === undefined) return
      show(next)
      document.getElementById(tabIds(id, next).tab)?.focus()
    },
  })
  return { open, read, doesOf }
}

/** What the button of a person's menu does. */
export const usePersonMenu = (id: string) => {
  const [open, setMenu] = useState<OpenMenu>()
  const close = useCallback(() => setMenu(undefined), [])
  const doesOf = (person: OrganizationPerson): ButtonDoes => ({
    ...FOR_MENU,
    id: `${id}-${person.id}`,
    'aria-expanded': open?.person.id === person.id,
    onClick: (event: MouseEvent<HTMLElement>) => {
      const button = event.currentTarget
      // A click the keyboard made counts no press.
      const focusFirst = event.detail === 0
      setMenu((now) => (now?.button === button ? undefined : { person, button, focusFirst }))
    },
  })
  return { open, close, doesOf }
}
