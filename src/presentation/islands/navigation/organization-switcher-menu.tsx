/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Menu } from '@base-ui/react/menu'
import { useCallback, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { cn } from '@/presentation/design/class-merge'
import { computeDropdownMenuRadioItemClasses } from '@/presentation/design/dropdown-menu-default-classes'
import {
  computeOrganizationEntriesClasses,
  computeOrganizationMenuClasses,
  computeOrganizationMenuLineClasses,
} from '@/presentation/design/organization-switcher-default-classes'
import {
  renderOrganizationLines,
  renderOrganizationTile,
  renderSwitcherGlyph,
} from '@/presentation/design/organization-switcher-markup'
import { renderSpinnerMark } from '@/presentation/design/spinner-mark'
import {
  computeMenuLabelClasses,
  computeMenuPopupClasses,
  computeMenuRadioIndicatorClasses,
} from '../overlays/menu-default-classes'
import { MenuRows } from '../overlays/menu-rows'
import { modalPortalContainer } from '../runtime/modal-portal-container'
import { deriveInitials } from '../runtime/session-resolver'
import { useWorkIn } from './use-work-in'
import type { MenuItem } from '../overlays/menu-item-types'
import type {
  OwnOrganization,
  OwnOrganizations,
} from '@/domain/models/app/auth/organizations-service'
import type { OrganizationSwitcherWords } from '@/presentation/design/organization-switcher-face'
import type { ReactElement, Ref, RefObject } from 'react'

/** Where a person opens an organisation. */
const OPEN_ORGANIZATION_PATH = '/open-organization'

/** lucide's `plus`, each stroke keyed as its renderer reads it. */
const PLUS = [
  ['path', { d: 'M5 12h14', key: 'across' }],
  ['path', { d: 'M12 5v14', key: 'down' }],
]

/** The lines under her organisations: a rule, and the one that opens another. */
const openingLines = (label: string, disabled: boolean): readonly MenuItem[] => [
  { separator: true },
  {
    label,
    disabled,
    icon: 'plus',
    iconNode: PLUS,
    action: { type: 'navigate', path: OPEN_ORGANIZATION_PATH },
    className: computeOrganizationMenuLineClasses(),
  },
]

/** One organisation of hers: its initials, its name over her role there, and what marks it. */
function Entry({
  organization,
  role,
  choosing,
  onChoose,
}: {
  readonly organization: OwnOrganization
  readonly role: string
  readonly choosing: string | undefined
  readonly onChoose: (organization: OwnOrganization) => void
}): ReactElement {
  const { id, name } = organization
  const choose = useCallback(() => {
    if (choosing === undefined) onChoose(organization)
  }, [choosing, onChoose, organization])
  return (
    <Menu.RadioItem
      value={id}
      label={name}
      disabled={choosing !== undefined && choosing !== id}
      aria-busy={choosing === id || undefined}
      closeOnClick={false}
      onClick={choose}
      className={cn(computeDropdownMenuRadioItemClasses(), computeOrganizationMenuLineClasses())}
    >
      {renderOrganizationTile(deriveInitials(name), 'line')}
      {renderOrganizationLines(name, role)}
      {choosing === id ? (
        <span className={computeMenuRadioIndicatorClasses()}>{renderSpinnerMark()}</span>
      ) : (
        <Menu.RadioItemIndicator className={computeMenuRadioIndicatorClasses()}>
          {renderSwitcherGlyph('check')}
        </Menu.RadioItemIndicator>
      )}
    </Menu.RadioItem>
  )
}

/** Her organisations, the one she works in checked. */
function Organizations({
  own,
  words,
  choosing,
  focusFirst,
  onChoose,
}: {
  readonly own: OwnOrganizations
  readonly words: OrganizationSwitcherWords
  readonly choosing: string | undefined
  readonly focusFirst: boolean
  readonly onChoose: (organization: OwnOrganization) => void
}): ReactElement {
  const list = useRef<HTMLDivElement>(null)
  // Its lines are drawn anew each time it opens, once and for as long as it stays open.
  useLayoutEffect(() => {
    const current = list.current?.querySelector<HTMLElement>('[aria-checked="true"]')
    // In a list longer than its room, the one she works in is in view.
    if (current) list.current?.scrollTo({ top: current.offsetTop - current.offsetHeight })
    if (!focusFirst) return
    const line = current ?? list.current?.querySelector<HTMLElement>('[role="menuitemradio"]')
    line?.focus({ preventScroll: true })
  }, [focusFirst])
  return (
    <Menu.RadioGroup value={own.active}>
      <Menu.GroupLabel className={computeMenuLabelClasses()}>{words.menu}</Menu.GroupLabel>
      <div
        ref={list}
        role="presentation"
        className={computeOrganizationEntriesClasses()}
      >
        {own.organizations.map((organization) => (
          <Entry
            key={organization.id}
            {...{ organization, choosing, onChoose }}
            role={words[organization.role]}
          />
        ))}
      </div>
    </Menu.RadioGroup>
  )
}

/**
 * The menu's trigger, drawn as nothing: the button stands on the page before
 * this code arrives and is never drawn again, so that it keeps the focus. The
 * menu is handed that button instead: it opens under it, is named by it, leaves
 * it pressable while open and gives it the focus back.
 */
function StandingTrigger({
  button,
  ref,
}: {
  readonly button: RefObject<HTMLButtonElement | null>
  readonly ref?: Ref<HTMLElement>
}): null {
  useImperativeHandle<HTMLElement | null, HTMLElement | null>(ref, () => button.current, [button])
  return null
}

/**
 * The menu of the switcher, opened from the button of its island (`button`).
 * Opened from the keyboard (`focusFirst`), the line of the organisation she
 * works in has the focus as the menu appears.
 */
export default function OrganizationSwitcherMenu({
  button,
  buttonId,
  own,
  words,
  reread,
  open,
  focusFirst,
  onClose,
}: {
  readonly button: RefObject<HTMLButtonElement | null>
  readonly buttonId: string
  readonly own: OwnOrganizations
  readonly words: OrganizationSwitcherWords
  readonly reread: () => Promise<unknown>
  readonly open: boolean
  readonly focusFirst: boolean
  readonly onClose: () => void
}): ReactElement {
  const { choosing, workIn } = useWorkIn({ own, words, reread, onClose })
  const change = useCallback((next: boolean) => (next ? undefined : onClose()), [onClose])
  return (
    <Menu.Root
      open={open}
      onOpenChange={change}
    >
      <Menu.Trigger
        id={buttonId}
        render={<StandingTrigger button={button} />}
      />
      <Menu.Portal container={modalPortalContainer}>
        <Menu.Positioner
          align="start"
          sideOffset={4}
          className="isolate z-50 outline-none"
        >
          <Menu.Popup className={cn(computeMenuPopupClasses(), computeOrganizationMenuClasses())}>
            <Organizations
              {...{ own, words, choosing, focusFirst }}
              onChoose={workIn}
            />
            {own.canCreate && (
              <MenuRows
                items={openingLines(words.open, choosing !== undefined)}
                surface="default"
                container={modalPortalContainer}
              />
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
