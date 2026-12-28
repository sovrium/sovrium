/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Menu } from '@base-ui/react/menu'
import { useCallback, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { computeMenuPopupClasses } from '../overlays/menu-default-classes'
import { MenuItemBody } from '../overlays/menu-popup-body'
import { MenuRows } from '../overlays/menu-rows'
import { useMenuItemClasses } from '../overlays/menu-slot-context'
import { modalPortalContainer } from '../runtime/modal-portal-container'
import type { MenuItem } from '../overlays/menu-item-types'
import type { PeopleQuestion } from './people-question'
import type { OrganizationPerson } from '@/domain/models/app/auth/organization-people-service'
import type { OrganizationPeopleWords } from '@/presentation/design/organization-people-words'
import type { ReactElement, Ref } from 'react'

/** lucide geometry, each stroke keyed as its renderer reads it. */
const SHIELD = [
  [
    'path',
    {
      d: 'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z',
      key: 'shield',
    },
  ],
]
const USER = [
  ['circle', { cx: '12', cy: '8', r: '5', key: 'head' }],
  ['path', { d: 'M20 21a8 8 0 0 0-16 0', key: 'body' }],
]
const USER_MINUS = [
  ['path', { d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', key: 'body' }],
  ['circle', { cx: '9', cy: '7', r: '4', key: 'head' }],
  ['line', { x1: '22', x2: '16', y1: '11', y2: '11', key: 'minus' }],
]

/** What stands between her role and removing her. */
const DIVIDER: readonly MenuItem[] = [{ separator: true }]

/** One act on a person, which opens the question it asks first. */
function Act({
  ref,
  item,
  onPick,
}: {
  readonly ref?: Ref<HTMLElement>
  readonly item: MenuItem
  readonly onPick: () => void
}): ReactElement {
  const { variant = 'default' } = item
  return (
    <Menu.Item
      ref={ref}
      data-slot="dropdown-menu-item"
      data-variant={variant}
      onClick={onPick}
      className={useMenuItemClasses({ variant, surface: 'default' })}
    >
      <MenuItemBody item={item} />
    </Menu.Item>
  )
}

/** What an owner may do to this person, the one that removes her apart. */
function Acts({
  person,
  words,
  focusFirst,
  onAsk,
}: {
  readonly person: OrganizationPerson
  readonly words: OrganizationPeopleWords
  readonly focusFirst: boolean
  readonly onAsk: (question: PeopleQuestion) => void
}): ReactElement {
  const first = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (focusFirst) first.current?.focus()
  }, [focusFirst])
  const kind = person.role === 'owner' ? 'make-member' : 'make-owner'
  const role =
    kind === 'make-owner'
      ? { label: words['people.makeOwner'], icon: 'shield', iconNode: SHIELD }
      : { label: words['people.makeMember'], icon: 'user-round', iconNode: USER }
  const remove = {
    label: words['people.remove'],
    icon: 'user-minus',
    iconNode: USER_MINUS,
    variant: 'destructive',
  } as const
  return (
    <>
      <Act
        ref={first}
        item={role}
        onPick={() => onAsk({ kind, person })}
      />
      <MenuRows
        items={DIVIDER}
        surface="default"
      />
      <Act
        item={remove}
        onPick={() => onAsk({ kind: 'remove', person })}
      />
    </>
  )
}

/** The trigger, drawn as nothing: the menu opens from the button of the person's own line. */
function StandingTrigger({
  button,
  ref,
}: {
  readonly button: HTMLElement
  readonly ref?: Ref<HTMLElement>
}): null {
  useImperativeHandle(ref, () => button, [button])
  return null
}

/**
 * What an owner may do to one person: change her role, or remove her. Opened
 * from the `button` of her line, which gets the focus back; from the keyboard
 * (`focusFirst`), its first line has the focus as it appears.
 */
export default function PersonMenu({
  button,
  person,
  words,
  focusFirst,
  onAsk,
  onClose,
}: {
  readonly button: HTMLElement
  readonly person: OrganizationPerson
  readonly words: OrganizationPeopleWords
  readonly focusFirst: boolean
  readonly onAsk: (question: PeopleQuestion) => void
  readonly onClose: () => void
}): ReactElement {
  const change = useCallback((open: boolean) => (open ? undefined : onClose()), [onClose])
  return (
    <Menu.Root
      open
      onOpenChange={change}
      modal={false}
    >
      <Menu.Trigger
        id={button.id}
        render={<StandingTrigger button={button} />}
      />
      <Menu.Portal container={modalPortalContainer}>
        <Menu.Positioner
          align="end"
          sideOffset={4}
          className="isolate z-50 outline-none"
        >
          <Menu.Popup className={computeMenuPopupClasses()}>
            <Acts {...{ person, words, focusFirst, onAsk }} />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
