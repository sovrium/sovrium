/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Define Groups in Auth Config
 *
 * Source: docs/user-stories/as-developer/authentication/groups.md
 *
 * Validates that groups can be defined in the auth schema with name/description,
 * and that naming conventions and uniqueness are enforced at validation time.
 */

test.describe('US-AUTH-GROUPS-001: Define Groups in Auth Config', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTH-GROUPS-001: Groups defined in auth.groups array with name and optional description',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Auth config with groups defined including name and description
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [
            { name: 'marketing', description: 'Marketing department' },
            { name: 'finance', description: 'Finance team with access to financial data' },
            { name: 'project-alpha', description: 'Cross-functional team for Project Alpha' },
          ],
        },
      })

      // WHEN: Server starts with groups configured
      await page.goto('/')

      // THEN: Server starts successfully, groups are accepted in the schema
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-GROUPS-002: Group names must be unique (no duplicates)',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Auth config with duplicate group names
      // WHEN: Attempting to start the server
      // THEN: Schema validation rejects the config with a duplicate group name error
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            groups: [
              { name: 'marketing', description: 'First marketing group' },
              { name: 'marketing', description: 'Duplicate marketing group' },
            ],
          },
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-AUTH-GROUPS-003: Group names follow naming convention (lowercase, alphanumeric, hyphens)',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Auth config with a group name violating the naming convention
      // WHEN: Attempting to start the server with uppercase group name
      // THEN: Schema validation rejects with naming convention error
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            groups: [{ name: 'Marketing Team', description: 'Invalid name with spaces and caps' }],
          },
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-AUTH-GROUPS-004: Empty groups array is valid (no groups configured)',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Auth config with an explicit empty groups array
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [],
        },
      })

      // WHEN: Server starts with empty groups
      await page.goto('/')

      // THEN: Server starts successfully with no groups defined
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-GROUPS-005: Schema validation error for duplicate group names',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Auth config with three groups where two share a name
      // WHEN: Attempting to start the server
      // THEN: Validation fails with a meaningful error about duplicate group names
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            groups: [
              { name: 'engineering', description: 'Engineering team' },
              { name: 'design', description: 'Design team' },
              { name: 'engineering', description: 'Duplicate engineering group' },
            ],
          },
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-AUTH-GROUPS-006: Schema validation error for invalid group name format',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Auth config with a group name containing special characters
      // WHEN: Attempting to start the server
      // THEN: Validation fails with a naming convention error
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            groups: [{ name: 'my_group@123!', description: 'Invalid chars' }],
          },
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-AUTH-GROUPS-007: Group names cannot conflict with built-in or custom role names',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Auth config where a group name matches a built-in role name
      // WHEN: Attempting to start the server with group name 'admin'
      // THEN: Validation fails because 'admin' conflicts with the built-in admin role
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            groups: [{ name: 'admin', description: 'Conflicts with built-in role' }],
          },
        })
      }).rejects.toThrow()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTH-GROUPS-DEFINE-REGRESSION: developer configures groups in auth config',
    { tag: ['@regression', '@domain:authentication'] },
    async ({ startServerWithSchema, page }) => {
      await test.step('APP-AUTH-GROUPS-001: groups with name and description accepted', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            groups: [
              { name: 'marketing', description: 'Marketing department' },
              { name: 'finance', description: 'Finance team' },
            ],
          },
        })
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      await test.step('APP-AUTH-GROUPS-002: rejects duplicate group names', async () => {
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              groups: [{ name: 'marketing' }, { name: 'marketing' }],
            },
          })
        }).rejects.toThrow()
      })

      await test.step('APP-AUTH-GROUPS-003: enforces lowercase naming convention', async () => {
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              groups: [{ name: 'Marketing Team' }],
            },
          })
        }).rejects.toThrow()
      })

      await test.step('APP-AUTH-GROUPS-004: accepts empty groups array', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            groups: [],
          },
        })
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      await test.step('APP-AUTH-GROUPS-005: rejects duplicate group names with clear error', async () => {
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              groups: [{ name: 'engineering' }, { name: 'design' }, { name: 'engineering' }],
            },
          })
        }).rejects.toThrow()
      })

      await test.step('APP-AUTH-GROUPS-006: rejects invalid group name format', async () => {
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              groups: [{ name: 'my_group@123!' }],
            },
          })
        }).rejects.toThrow()
      })

      await test.step('APP-AUTH-GROUPS-007: rejects group name conflicting with role name', async () => {
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              groups: [{ name: 'admin' }],
            },
          })
        }).rejects.toThrow()
      })
    }
  )
})
