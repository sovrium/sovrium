/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  computeOrganizationDetailClasses,
  computeOrganizationLinesClasses,
  computeOrganizationTileClasses,
  computeOrganizationTitleClasses,
} from './organization-switcher-default-classes'
import type { OrganizationSwitcherFace } from './organization-switcher-face'
import type { ReactElement } from 'react'

/** lucide geometry, by the only names the switcher draws. */
const GLYPHS = {
  'building-2': [
    'M10 12h4',
    'M10 8h4',
    'M14 21v-3a2 2 0 0 0-4 0v3',
    'M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2',
    'M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16',
  ],
  'chevrons-up-down': ['m7 15 5 5 5-5', 'm7 9 5-5 5 5'],
  check: ['M20 6 9 17l-5-5'],
} as const

/** One glyph of the switcher, 16px, silent to a screen reader. */
export const renderSwitcherGlyph = (name: keyof typeof GLYPHS): ReactElement => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="size-4 shrink-0"
  >
    {GLYPHS[name].map((path) => (
      <path
        key={path}
        d={path}
      />
    ))}
  </svg>
)

/** An organisation's name over a quiet line. */
export const renderOrganizationLines = (title: string, detail: string): ReactElement => (
  <span className={computeOrganizationLinesClasses()}>
    <span className={computeOrganizationTitleClasses()}>{title}</span>{' '}
    <span className={computeOrganizationDetailClasses()}>{detail}</span>
  </span>
)

/** An organisation's initials, for the eye: its name is beside them. */
export const renderOrganizationTile = (
  initials: string,
  kind: 'current' | 'line'
): ReactElement => (
  <span
    aria-hidden="true"
    className={computeOrganizationTileClasses(kind)}
  >
    {initials}
  </span>
)

/**
 * What the switcher shows before it is pressed, inside its button or its plain
 * box: drawn by the server and by the island from this one place, so nothing
 * moves when the script arrives. `initialsOf` is `deriveInitials`, handed in by
 * each tree: the browser already holds it in the chunk that names its reader.
 */
export const renderOrganizationSwitcherFace = (
  { organization, title, detail, opens }: OrganizationSwitcherFace,
  initialsOf: (name: string) => string
): ReactElement => (
  <>
    {organization === undefined ? (
      <span
        aria-hidden="true"
        className={computeOrganizationTileClasses('none')}
      >
        {renderSwitcherGlyph('building-2')}
      </span>
    ) : (
      renderOrganizationTile(initialsOf(organization.name), 'current')
    )}
    {renderOrganizationLines(title, detail)}
    {opens && renderSwitcherGlyph('chevrons-up-down')}
  </>
)
