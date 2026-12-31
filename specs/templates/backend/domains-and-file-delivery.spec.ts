/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { scaffoldNotes } from './wrenfield'

/**
 * E2E Tests for the backend template: domains and file delivery (area APP)
 *
 * Source: docs/user-stories/template-apps/backend/stories.md (US-TEMPLATE-BACKEND-006)
 * Rows: docs/user-stories/template-apps/backend/stories.md, APP-01 to APP-03
 *
 * APP-01 and APP-02 read the scaffold notes; they assert what the template does not write yet and
 * are `test.fixme`. APP-03 (a CDN in front of the files) is Sovrium Cloud's and out of scope
 * (DEC-1566): its criterion, APP-TEMPLATE-BACKEND-034, is withdrawn and its id is not reused.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-BACKEND-032 — APP-01 */
async function expectApiDomainExplained(): Promise<void> {
  const notes = (await scaffoldNotes()).template
  expect(notes).toContain('BASE_URL')
  expect(notes).toMatch(/api\.[a-z-]+\.example|your own domain/i)
}

/** APP-TEMPLATE-BACKEND-033 — APP-02 */
async function expectSubdomainExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toMatch(/subdomain/i)
}

test.describe('US-TEMPLATE-BACKEND-006: Domains and file delivery', () => {
  test.fixme(
    'APP-TEMPLATE-BACKEND-032: APP-01 · the template tells, in its own notes, how to serve the API on the team own domain',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the domain note
      // WHEN: the template part of its notes are read
      // THEN: it names BASE_URL and the domain
      await expectApiDomainExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-BACKEND-033: APP-02 · the template tells, in its own notes, how to give the API a subdomain of its own',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the subdomain note
      // WHEN: the template part of its notes are read
      // THEN: it speaks of a subdomain
      await expectSubdomainExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-BACKEND-APP-REGRESSION: domains and file delivery, once the template declares them',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-BACKEND-032: the API on the team own domain', async () => {
        await expectApiDomainExplained()
      })

      await test.step('APP-TEMPLATE-BACKEND-033: a subdomain of its own', async () => {
        await expectSubdomainExplained()
      })
    }
  )
})
