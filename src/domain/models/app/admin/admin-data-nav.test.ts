/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DESIGN_SYSTEM_NAV_CHILDREN,
  isOperatorConsoleApp,
  OPERATOR_CONSOLE_APP_NAME,
} from './admin-data-nav'

// The Data-tab taxonomy — its destinations, their sections and their hrefs —
// is authored in `src/admin/config/components/console-shell-frame.ts` and asserted where it
// is observable, against a live console, by `specs/admin/console/dashboard/data-nav.spec.ts`
// (`-003` the rows, `-011` the two sections, `-012`/`-013` the disclosures).
//
// There is no unit test for it here. A unit test over the config would assert
// that a literal in one file equals a literal in another; what matters is the
// sidebar the taxonomy produces, and only a spec running the real sidebar can
// see that.

describe('DESIGN_SYSTEM_NAV_CHILDREN — the console addresses global search indexes', () => {
  test('lists the five design-system pages in reading order', () => {
    expect(DESIGN_SYSTEM_NAV_CHILDREN.map((child) => child.key)).toEqual([
      'overview',
      'foundations',
      'components',
      'brand',
      'voice',
    ])
  })

  test('the Overview child points at the section ROOT, every other at a named sub-path', () => {
    // The section root IS the Overview page, so `/design-system/overview` does
    // not exist. A search row addressing it would 404 — and this asymmetry is
    // the likeliest thing to be "tidied" into consistency by someone reading
    // only the key list above.
    expect(DESIGN_SYSTEM_NAV_CHILDREN[0]?.href).toBe('/_admin/design-system')
    for (const child of DESIGN_SYSTEM_NAV_CHILDREN.slice(1)) {
      expect(child.href).toBe(`/_admin/design-system/${child.key}`)
    }
  })

  test('every child carries a non-empty English label', () => {
    for (const child of DESIGN_SYSTEM_NAV_CHILDREN) {
      expect(child.label.length).toBeGreaterThan(0)
    }
  })
})

describe('isOperatorConsoleApp — end-user chrome suppression', () => {
  test('matches the embedded operator-console config by its reserved name', () => {
    // The name is asserted literally: it is the contract with the `name` key of
    // `src/admin/app.ts`, frozen into `embedded-admin-preset.generated.ts` at
    // build time. Renaming one side without the other would silently leak
    // end-user chrome — the demo context notice — onto the /_admin console.
    expect(OPERATOR_CONSOLE_APP_NAME).toBe('sovrium-admin-dashboard')
    expect(isOperatorConsoleApp({ name: OPERATOR_CONSOLE_APP_NAME })).toBe(true)
  })

  test('does not match an operator application', () => {
    expect(isOperatorConsoleApp({ name: 'client-portal' })).toBe(false)
    expect(isOperatorConsoleApp({ name: 'crm' })).toBe(false)
  })

  test('does not match a near-miss name or an unnamed app', () => {
    expect(isOperatorConsoleApp({ name: 'sovrium-admin' })).toBe(false)
    expect(isOperatorConsoleApp({ name: 'sovrium-admin-dashboard-clone' })).toBe(false)
    expect(isOperatorConsoleApp({})).toBe(false)
    expect(isOperatorConsoleApp({ name: undefined })).toBe(false)
  })
})
