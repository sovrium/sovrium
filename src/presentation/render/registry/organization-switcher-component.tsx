/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { deriveInitials } from '@/presentation/design/avatar-initials'
import {
  computeOrganizationNameClasses,
  computeOrganizationSwitcherButtonClasses,
} from '@/presentation/design/organization-switcher-default-classes'
import {
  organizationSwitcherFace,
  type OrganizationSwitcherWords,
} from '@/presentation/design/organization-switcher-face'
import { renderOrganizationSwitcherFace } from '@/presentation/design/organization-switcher-markup'
import { stampedOrganizationFacts } from '@/presentation/render/resolve/organization-blocks-stamp'
import {
  organizationBlockHost,
  organizationBlockIsland,
  organizationBlockWords,
} from './organization-block-host'
import type { ComponentRenderer } from './component-dispatch-config'

/** The catalogue key of each word of the block. */
const WORDS: Readonly<Record<keyof OrganizationSwitcherWords, string>> = {
  menu: 'organizations.switcher.menu',
  open: 'organizations.switcher.open',
  choose: 'organizations.switcher.choose',
  gone: 'organizations.switcher.gone',
  goneChoose: 'organizations.switcher.goneChoose',
  removed: 'organizations.switcher.removed',
  removedChoose: 'organizations.switcher.removedChoose',
  failed: 'organizations.switcher.failed',
  owner: 'organizations.role.owner',
  member: 'organizations.role.member',
}

/**
 * The server's draw of an `organization-switcher`: the whole button, named,
 * from the reader's own organisations, disabled only until its script arrives.
 * A person of one who may not open another reads a name: no script, nothing to
 * press, unless the page also holds the settings that rename it. Nothing at all
 * is drawn for somebody there is nothing to name to.
 */
export const organizationSwitcherComponent: ComponentRenderer<'organization-switcher'> = ({
  component,
  elementProps,
  currentLang,
  languages,
}) => {
  const facts = stampedOrganizationFacts(component)
  if (facts === undefined) return null
  const words = organizationBlockWords(WORDS, currentLang, languages)
  const face = organizationSwitcherFace(facts.own, words, facts.appName)
  if (face === undefined) return null
  const host = organizationBlockHost(elementProps)
  const island = organizationBlockIsland('switcher', {
    own: facts.own,
    appName: facts.appName,
    words,
  })
  if (!face.opens) {
    return (
      <div
        {...host}
        {...(facts.renamable === true && island)}
      >
        <div className={computeOrganizationNameClasses()}>
          {renderOrganizationSwitcherFace(face, deriveInitials)}
        </div>
      </div>
    )
  }
  return (
    <div
      {...host}
      {...island}
    >
      <button
        type="button"
        disabled
        aria-haspopup="menu"
        className={computeOrganizationSwitcherButtonClasses()}
      >
        {renderOrganizationSwitcherFace(face, deriveInitials)}
      </button>
    </div>
  )
}
