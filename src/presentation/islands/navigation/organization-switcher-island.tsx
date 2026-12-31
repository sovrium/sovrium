/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lazy, Suspense, useCallback, useId, useRef, useState } from 'react'
import {
  computeOrganizationNameClasses,
  computeOrganizationSwitcherButtonClasses,
} from '@/presentation/design/organization-switcher-default-classes'
import {
  organizationSwitcherFace,
  type OrganizationSwitcherWords,
} from '@/presentation/design/organization-switcher-face'
import { renderOrganizationSwitcherFace } from '@/presentation/design/organization-switcher-markup'
import { deriveInitials } from '../runtime/session-resolver'
import { useOwnOrganizations } from './use-own-organizations'
import type { OwnOrganizations } from '@/domain/models/app/auth/organizations-service'
import type { KeyboardEvent, MouseEvent, ReactElement } from 'react'

/**
 * The menu's code: fetched as she reaches for the button (a pointer over it,
 * the focus on it), so that the first press finds it there, and never by a
 * page nobody reaches for it on.
 */
const loadMenu = () => import('./organization-switcher-menu')
const Menu = lazy(loadMenu)
const warmMenu = (): void => void loadMenu().catch(() => undefined)

/** How the menu was opened: from the keyboard, its first line takes the focus at once. */
type Opening = 'closed' | 'pointer' | 'keyboard'

/** Whether the menu is open and how, and the presses on the button that open or close it. */
const useOpening = () => {
  const [opening, setOpening] = useState<Opening>('closed')
  // Kept once opened, so that the menu closes the way it opened.
  const [placed, setPlaced] = useState(false)
  const toggle = useCallback((how: Opening) => {
    setPlaced(true)
    setOpening((now) => (now === 'closed' ? how : 'closed'))
  }, [])
  const close = useCallback(() => setOpening('closed'), [])
  const onClick = useCallback(
    // A click the keyboard made counts no press.
    (event: MouseEvent) => toggle(event.detail === 0 ? 'keyboard' : 'pointer'),
    [toggle]
  )
  const onKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      toggle('keyboard')
    },
    [toggle]
  )
  return { opening, placed, close, onClick, onKeyDown }
}

/** `organization-switcher`: the organisation its reader works in, and the menu to change it. */
export default function OrganizationSwitcherIsland({
  own: drawn,
  appName,
  words,
}: {
  readonly own: OwnOrganizations
  readonly appName: string
  readonly words: OrganizationSwitcherWords
}): ReactElement | null {
  const button = useRef<HTMLButtonElement>(null)
  const buttonId = useId()
  const { opening, placed, close, onClick, onKeyDown } = useOpening()
  const { own, reread } = useOwnOrganizations(drawn, opening !== 'closed')
  const face = organizationSwitcherFace(own, words, appName)
  if (face === undefined) return null
  if (!face.opens) {
    return (
      <div className={computeOrganizationNameClasses()}>
        {renderOrganizationSwitcherFace(face, deriveInitials)}
      </div>
    )
  }
  return (
    <>
      <button
        ref={button}
        id={buttonId}
        type="button"
        aria-haspopup="menu"
        aria-expanded={opening !== 'closed'}
        className={computeOrganizationSwitcherButtonClasses()}
        onPointerEnter={warmMenu}
        onFocus={warmMenu}
        onClick={onClick}
        onKeyDown={onKeyDown}
      >
        {renderOrganizationSwitcherFace(face, deriveInitials)}
      </button>
      {placed && (
        <Suspense fallback={null}>
          <Menu
            {...{ button, buttonId, own, words, reread }}
            open={opening !== 'closed'}
            focusFirst={opening === 'keyboard'}
            onClose={close}
          />
        </Suspense>
      )}
    </>
  )
}
