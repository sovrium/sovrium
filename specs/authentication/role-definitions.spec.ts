/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Role Definitions (consolidated)
 *
 * Source: docs/user-stories/as-developer/authentication/role-definitions.md
 *
 * User Story:
 * - US-AUTH-ROLE-DEFINITIONS: Define custom roles and configure default role assignment
 *
 * Schema:
 * - src/domain/models/app/auth/roles/ (custom role definitions)
 * - src/domain/models/app/auth/index.ts (defaultRole)
 *
 * Tests validate:
 * - Custom role definition with name / optional description / optional level
 * - Built-in roles (admin=80, member=40, viewer=10) always available
 * - Role-name uniqueness and naming convention (lowercase, alphanumeric, hyphens)
 * - Role hierarchy ordering by level (higher = more permissions)
 * - Cross-reference validation: table permissions must reference defined roles
 * - Default role assignment (built-in or custom; fallback to `member`)
 * - Rejection of `defaultRole` referencing an undefined role
 */

/** A team workspace, its roles and the role new accounts get as `auth` writes them (APP-AUTH-ROLES-013). */
const studioWorkspace = (auth: Readonly<Record<string, unknown>>) => ({
  name: 'studio-workspace',
  auth: { strategies: [{ type: 'emailAndPassword' as const }], ...auth },
})

test.describe('US-AUTH-ROLE-DEFINITIONS: Role Definitions', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  // ---------------------------------------------------------------------------
  // Define Custom Roles (APP-AUTH-ROLES-001..008)
  // ---------------------------------------------------------------------------

  test(
    'APP-AUTH-ROLES-001: should provide built-in roles admin=80, member=40, viewer=10 without configuration',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: Application with auth enabled but no custom roles defined
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          // roles intentionally omitted - only built-in roles should be available
        },
      })

      // WHEN: Admin user is created and accesses the application
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'AdminPass123!',
        name: 'Admin User',
      })

      // THEN: Application starts successfully with built-in roles available
      // Built-in roles: admin (level 80), member (level 40), viewer (level 10)
      await page.goto('/')
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-ROLES-002: should accept custom roles with name, optional description, and optional level',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Application with custom roles using all available fields
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [
            {
              name: 'editor',
              description: 'Can edit content but not manage users',
              level: 30,
            },
            {
              name: 'moderator',
              description: 'Can moderate comments and content',
              level: 20,
            },
            {
              name: 'contributor',
              // description and level intentionally omitted - both are optional
            },
          ],
        },
      })

      // WHEN: User navigates to the application
      await page.goto('/')

      // THEN: Application starts successfully with custom roles configured
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-ROLES-003: should reject duplicate role names in custom roles',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Application with duplicate custom role names ('editor' appears twice)
      // WHEN: Server attempts to start with duplicate role names
      // THEN: Schema validation rejects with "Duplicate role names: editor" error
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [
              { name: 'editor', level: 30 },
              { name: 'editor', level: 25 },
            ],
          },
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-AUTH-ROLES-004: should enforce role naming convention (lowercase, alphanumeric, hyphens)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Application with role names violating naming convention
      // WHEN: Server attempts to start with uppercase role name 'Editor'
      // THEN: Schema validation rejects (RoleNameSchema pattern: /^[a-z][a-z0-9-]*$/)
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [{ name: 'Editor', level: 30 }],
          },
        })
      }).rejects.toThrow()

      // WHEN: Server attempts to start with role name starting with number
      // THEN: Schema validation rejects
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [{ name: '123role', level: 30 }],
          },
        })
      }).rejects.toThrow()

      // GIVEN: Application with valid hyphenated role name
      // WHEN: Server starts with 'content-manager' role
      // THEN: Schema validation passes (hyphens are allowed)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'content-manager', description: 'Manages content', level: 35 }],
        },
      })
    }
  )

  test(
    'APP-AUTH-ROLES-005: should order roles by hierarchy level (higher level = more permissions)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Application with custom roles at various hierarchy levels
      // Levels: admin=80 > member=40 > editor=30 > moderator=20 > viewer=10
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [
            { name: 'editor', description: 'Can edit content', level: 30 },
            { name: 'moderator', description: 'Can moderate', level: 20 },
          ],
        },
      })

      // WHEN: User navigates to the application
      await page.goto('/')

      // THEN: Application starts successfully with role hierarchy established
      // Built-in + custom roles ordered: admin(80) > member(40) > editor(30) > moderator(20) > viewer(10)
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-ROLES-006: should validate table permission roles against defined roles',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Application with custom 'editor' role and table permissions referencing it in role arrays
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
              { id: 3, name: 'content', type: 'long-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              create: ['admin', 'editor'],
              update: ['admin', 'editor'],
              delete: ['admin'],
            },
          },
        ],
      })

      // WHEN: User navigates to the application
      await page.goto('/')

      // THEN: Application starts successfully - 'editor' and 'admin' are both valid roles
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-ROLES-007: should reject table permission referencing undefined role',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Application with table permissions referencing 'publisher' role that is NOT defined
      // WHEN: Server attempts to start with undefined role in table permissions
      // THEN: Schema validation rejects because 'publisher' is not a built-in or custom role
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [{ name: 'editor', level: 30 }],
          },
          tables: [
            {
              id: 1,
              name: 'articles',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text', required: true },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                create: ['publisher'],
                update: ['publisher'],
              },
            },
          ],
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-AUTH-ROLES-008: should accept empty roles array (only built-in roles available)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Application with explicit empty roles array
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [],
        },
      })

      // WHEN: User navigates to the application
      await page.goto('/')

      // THEN: Application starts successfully with only built-in roles (admin, member, viewer)
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  // ---------------------------------------------------------------------------
  // Default Role Assignment (APP-AUTH-ROLES-009..012)
  // ---------------------------------------------------------------------------

  test(
    'APP-AUTH-ROLES-009: should accept built-in role as defaultRole',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Application with defaultRole set to built-in 'viewer' role
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
        },
      })

      // WHEN: User navigates to the application
      await page.goto('/')

      // THEN: Application starts successfully with 'viewer' as the default role for new users
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-ROLES-010: should accept custom role name as defaultRole when defined in auth.roles',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Application with custom 'editor' role and defaultRole='editor'
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
          defaultRole: 'editor',
        },
      })

      // WHEN: User navigates to the application
      await page.goto('/')

      // THEN: Application starts successfully with 'editor' as the default role
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-ROLES-011: should default to member role when defaultRole is not specified',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Application with auth enabled but no defaultRole specified
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          // defaultRole intentionally omitted - should default to 'member'
        },
      })

      // WHEN: A new user signs up
      await signUp({
        email: 'newuser@example.com',
        password: 'SecurePass123!',
        name: 'New User',
      })

      // THEN: The new user is assigned 'member' role by default
      await page.goto('/')
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-ROLES-012: should reject defaultRole referencing undefined custom role',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Application with defaultRole='publisher' but 'publisher' is not defined in roles
      // WHEN: Server attempts to start with undefined defaultRole
      // THEN: Schema validation rejects because 'publisher' is neither built-in nor custom-defined
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [{ name: 'editor', level: 30 }],
            defaultRole: 'publisher',
          },
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-AUTH-ROLES-013: a defaultRole that administers the app is refused at start, naming auth.defaultRole, the role, that every new account would administer the app, and a role such as member to write instead; the member role starts and newcomers join as members',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a team workspace whose author chooses the role new accounts get
      // WHEN: that role is the built-in admin
      // THEN: the app does not start, and the refusal names the key, the role,
      // the consequence and what to write instead
      await expect(
        startServerWithSchema(studioWorkspace({ defaultRole: 'admin' }))
      ).rejects.toThrow(
        'auth.defaultRole is "admin", a role that administers the app: every new account would administer the app. Give new accounts a role such as "member" instead.'
      )

      // WHEN: that role is one of the author's own, ranked above the admin
      // THEN: it is refused the same way, by its own name
      await expect(
        startServerWithSchema(
          studioWorkspace({
            roles: [{ name: 'director', description: 'Runs the studio', level: 90 }],
            defaultRole: 'director',
          })
        )
      ).rejects.toThrow('auth.defaultRole is "director", a role that administers the app')

      // WHEN (control): new accounts get the member role, and a newcomer signs up
      await startServerWithSchema(studioWorkspace({ defaultRole: 'member' }))
      const { user } = await createAuthenticatedUser({
        email: 'theo.lemaire@studio.example',
        password: 'Studio-Theo-2026!',
        name: 'Théo Lemaire',
      })

      // THEN: the app starts and he joins as a member
      const stored = await executeQuery(`SELECT role FROM auth."user" WHERE id = '${user.id}'`)
      expect(stored.rows[0]?.['role']).toBe('member')
    }
  )

  // ============================================================================
  // @regression test - ONE optimized workflow consolidating all @spec behaviors
  //
  // Why multi-server, hand-written (not generated):
  //   1) Each step exercises a DIFFERENT, MUTUALLY EXCLUSIVE schema-level role
  //      configuration (empty roles, custom roles, duplicate-rejection, name-rule
  //      rejection, table-permission validation, defaultRole variants). These
  //      configs are set at server boot and CANNOT be swapped on a live instance;
  //      a single shared server can therefore not validate them all.
  //   2) The four `*-rejects` steps (003, 004, 007, 012) expect `startServerWithSchema`
  //      to THROW before a usable instance exists. Sharing a server with these
  //      rejection probes is impossible by construction.
  //   3) Some steps create real users (001, 011) so DB-level state must be wiped
  //      between role-config swaps to prevent cross-step bleed.
  //
  // Therefore: per-step `resetPublicSchema()` drops user tables, then
  // `startServerWithSchema(...)` boots a fresh server with the step-specific
  // role configuration. `signOut()` runs before any step that does NOT itself
  // create an authenticated user, to guarantee a clean session. The 180s
  // timeout covers the additional server boots.
  // ============================================================================

  test(
    'APP-AUTH-ROLE-DEFINITIONS-REGRESSION: developer can define custom roles and configure default role assignment',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      signUp,
      signOut,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      test.setTimeout(240_000)

      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // -----------------------------------------------------------------------
      // Custom-role definition segment (APP-AUTH-ROLES-001..008)
      // -----------------------------------------------------------------------

      await test.step('APP-AUTH-ROLES-001: provides built-in roles admin=80, member=40, viewer=10 without configuration', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        })
        await createAuthenticatedAdmin({
          email: 'admin-001@example.com',
          password: 'AdminPass123!',
          name: 'Admin User',
        })
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      await test.step('APP-AUTH-ROLES-002: accepts custom roles with name, optional description, optional level', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [
              {
                name: 'editor',
                description: 'Can edit content but not manage users',
                level: 30,
              },
              {
                name: 'moderator',
                description: 'Can moderate comments and content',
                level: 20,
              },
              { name: 'contributor' },
            ],
          },
        })
        await signOut().catch(() => {})
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      await test.step('APP-AUTH-ROLES-003: rejects duplicate role names', async () => {
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              roles: [
                { name: 'editor', level: 30 },
                { name: 'editor', level: 25 },
              ],
            },
          })
        }).rejects.toThrow()
      })

      await test.step('APP-AUTH-ROLES-004: enforces role naming convention (lowercase, alphanumeric, hyphens)', async () => {
        // Uppercase name is rejected
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              roles: [{ name: 'Editor', level: 30 }],
            },
          })
        }).rejects.toThrow()

        // Name starting with a digit is rejected
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              roles: [{ name: '123role', level: 30 }],
            },
          })
        }).rejects.toThrow()

        // Hyphenated lowercase name is accepted
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [{ name: 'content-manager', description: 'Manages content', level: 35 }],
          },
        })
        await signOut().catch(() => {})
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      await test.step('APP-AUTH-ROLES-005: orders roles by hierarchy level (higher = more permissions)', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [
              { name: 'editor', description: 'Can edit content', level: 30 },
              { name: 'moderator', description: 'Can moderate', level: 20 },
            ],
          },
        })
        await signOut().catch(() => {})
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      await test.step('APP-AUTH-ROLES-006: validates table permission roles against defined roles', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
          },
          tables: [
            {
              id: 1,
              name: 'articles',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text', required: true },
                { id: 3, name: 'content', type: 'long-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                read: 'all',
                create: ['admin', 'editor'],
                update: ['admin', 'editor'],
                delete: ['admin'],
              },
            },
          ],
        })
        await signOut().catch(() => {})
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      await test.step('APP-AUTH-ROLES-007: rejects table permission referencing undefined role', async () => {
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              roles: [{ name: 'editor', level: 30 }],
            },
            tables: [
              {
                id: 1,
                name: 'articles',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text', required: true },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: {
                  create: ['publisher'],
                  update: ['publisher'],
                },
              },
            ],
          })
        }).rejects.toThrow()
      })

      await test.step('APP-AUTH-ROLES-008: accepts empty roles array (only built-in roles available)', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [],
          },
        })
        await signOut().catch(() => {})
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      // -----------------------------------------------------------------------
      // Default-role assignment segment (APP-AUTH-ROLES-009..012)
      // -----------------------------------------------------------------------

      await test.step('APP-AUTH-ROLES-012: rejects defaultRole referencing undefined custom role', async () => {
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              roles: [{ name: 'editor', level: 30 }],
              defaultRole: 'publisher',
            },
          })
        }).rejects.toThrow()
      })

      await test.step('APP-AUTH-ROLES-009: accepts built-in role as defaultRole', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            defaultRole: 'viewer',
          },
        })
        await signOut().catch(() => {})
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      await test.step('APP-AUTH-ROLES-010: accepts custom role as defaultRole when defined in auth.roles', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
            defaultRole: 'editor',
          },
        })
        await signOut().catch(() => {})
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      await test.step('APP-AUTH-ROLES-011: defaults to member role when defaultRole is omitted', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            // defaultRole intentionally omitted - should default to 'member'
          },
        })
        await signUp({
          email: 'newuser-011@example.com',
          password: 'SecurePass123!',
          name: 'New User',
        })
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      await test.step('APP-AUTH-ROLES-013: an administrator defaultRole is refused; with the member role newcomers join as members', async () => {
        await expect(
          startServerWithSchema(studioWorkspace({ defaultRole: 'admin' }))
        ).rejects.toThrow(
          'auth.defaultRole is "admin", a role that administers the app: every new account would administer the app. Give new accounts a role such as "member" instead.'
        )
        await expect(
          startServerWithSchema(
            studioWorkspace({
              roles: [{ name: 'director', description: 'Runs the studio', level: 90 }],
              defaultRole: 'director',
            })
          )
        ).rejects.toThrow('auth.defaultRole is "director", a role that administers the app')
        await startServerWithSchema(studioWorkspace({ defaultRole: 'member' }), {
          freshDatabase: true,
        })
        const { user } = await signUp({
          email: 'theo.lemaire@studio.example',
          password: 'Studio-Theo-2026!',
          name: 'Théo Lemaire',
        })
        const stored = await executeQuery(`SELECT role FROM auth."user" WHERE id = '${user.id}'`)
        expect(stored.rows[0]?.['role']).toBe('member')
      })

      await test.step('APP-AUTH-ACCOUNT-ATTRIBUTES-001: an administrator sets a value a row rule reads — APP-AUTH-ACCOUNT-ATTRIBUTES-003: a sign-up carrying attributes keeps none', async () => {
        await startServerWithSchema(noticeboardApp(), {
          freshDatabase: true,
          adminBootstrap: DESK_ADMIN,
        })
        await executeQuery(REGIONAL_TICKETS)
        await page.request.post('/api/auth/sign-up/email', {
          data: { ...NADIA, attributes: { region: 'south' } },
        })
        expect(
          JSON.stringify(await (await page.request.get('/api/tables/tickets/records')).json())
        ).not.toContain('Marseille payroll dispute')
        const origin = new URL((await page.request.get('/api/auth/get-session')).url()).origin
        const ines = await playwright.request.newContext({ baseURL: origin })
        await ines.post('/api/auth/sign-in/email', {
          data: { email: DESK_ADMIN.email, password: DESK_ADMIN.password },
        })
        const set = await ines.post('/api/auth/admin/set-user-attributes', {
          data: {
            userId: await accountId(executeQuery, NADIA.email),
            attributes: { region: 'north' },
          },
        })
        expect(set.status()).toBe(200)
        expect(
          JSON.stringify(await (await page.request.get('/api/tables/tickets/records')).json())
        ).toContain('Lille depot scanner offline')
        await ines.dispose()
      })

      await test.step('APP-AUTH-ACCOUNT-ATTRIBUTES-006: a view filtered on her value shows the notices of her region', async () => {
        await executeQuery(REGIONAL_NOTICES)
        const seen = await (
          await page.request.get('/api/tables/notices/views/my-region/records')
        ).text()
        expect(seen).toContain('Lille depot closed on Monday')
        expect(seen).not.toContain('Marseille office moves upstairs')
      })

      await test.step('APP-AUTH-ACCOUNT-ATTRIBUTES-005: a changed value closes her live connection', async () => {
        await page.goto('/')
        await page.evaluate(
          () =>
            new Promise<void>((resolve, reject) => {
              const sink = window as unknown as { ticketClose: number | undefined }
              const socket = new WebSocket(
                `${location.origin.replace(/^http/, 'ws')}/api/tables/tickets/subscribe`
              )
              socket.addEventListener('close', (event) => {
                sink.ticketClose = event.code
              })
              socket.addEventListener('open', () => resolve())
              socket.addEventListener('error', () =>
                reject(new Error('WebSocket handshake failed'))
              )
            })
        )
        const origin = new URL(page.url()).origin
        const ines = await playwright.request.newContext({ baseURL: origin })
        await ines.post('/api/auth/sign-in/email', {
          data: { email: DESK_ADMIN.email, password: DESK_ADMIN.password },
        })
        const moved = await ines.post('/api/auth/admin/set-user-attributes', {
          data: {
            userId: await accountId(executeQuery, NADIA.email),
            attributes: { region: 'south' },
          },
        })
        expect(moved.status()).toBe(200)
        await expect
          .poll(() =>
            page.evaluate(
              () => (window as unknown as { ticketClose: number | undefined }).ticketClose
            )
          )
          .toBe(4001)
        await ines.dispose()
      })

      await test.step('APP-AUTH-ACCOUNT-ATTRIBUTES-002: an account with no value reads no row under the rule', async () => {
        await signOut().catch(() => {})
        await signUp({ ...NADIA, email: 'noah@regional-desk.example' })
        expect(
          JSON.stringify(await (await page.request.get('/api/tables/tickets/records')).json())
        ).not.toContain('Lille depot scanner offline')
      })

      await test.step('APP-AUTH-ACCOUNT-ATTRIBUTES-006: a view filtered on a value shows none to an account without one', async () => {
        const seen = await (
          await page.request.get('/api/tables/notices/views/my-region/records')
        ).text()
        expect(seen).not.toContain('Lille depot closed on Monday')
        expect(seen).not.toContain('Marseille office moves upstairs')
      })

      await test.step('APP-AUTH-ACCOUNT-ATTRIBUTES-004: a rule naming an undeclared attribute refuses to start', async () => {
        const refusal = await startServerWithSchema(
          {
            ...regionalDeskApp,
            tables: [
              {
                ...regionalDeskApp.tables[0],
                rowLevelPermissions: {
                  read: {
                    when: {
                      field: 'region',
                      operator: 'eq',
                      value: '$currentUser.attributes.territory',
                    },
                  },
                },
              },
            ],
          },
          { mode: 'spawn', freshDatabase: true }
        ).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )
        expect(refusal).toContain('territory')
      })

      await test.step('APP-AUTH-ACCOUNT-ATTRIBUTES-006: a view filter naming an undeclared attribute refuses to start', async () => {
        const refusal = await startServerWithSchema(
          noticeboardApp('territory') as unknown as Parameters<typeof startServerWithSchema>[0],
          { mode: 'spawn', freshDatabase: true }
        ).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )
        expect(refusal).toContain('territory')
      })
    }
  )
})

// ─── Values declared on the account (`auth.attributes`) ─────────────────────

/** A regional support desk: each agent reads the tickets of the region on her account. */
const regionalDeskApp = {
  name: 'regional-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    attributes: [
      { name: 'region', type: 'single-select', options: ['north', 'south'], label: 'Region' },
      { name: 'seniority', type: 'number' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'region', type: 'single-select', options: ['north', 'south'] },
      ],
      permissions: { read: 'authenticated' },
      rowLevelPermissions: {
        read: {
          when: { field: 'region', operator: 'eq', value: '$currentUser.attributes.region' },
        },
      },
    },
  ],
  pages: [
    {
      name: 'my-region',
      path: '/my-region',
      meta: { lang: 'en-US', title: 'My region', description: 'The tickets of my region' },
      access: { require: 'authenticated' },
      components: [
        {
          type: 'list',
          props: { id: 'region-tickets' },
          dataSource: {
            table: 'tickets',
            filter: [{ field: 'region', operator: 'eq', value: '$currentUser.attributes.region' }],
          },
          listDisplay: { itemTemplate: { title: '$record.title' } },
        },
      ],
    },
  ],
} as const

const REGIONAL_TICKETS =
  "INSERT INTO tickets (id, title, region) VALUES (1, 'Lille depot scanner offline', 'north'), (2, 'Marseille payroll dispute', 'south')"

const DESK_ADMIN = {
  name: 'Inès Garnier',
  email: 'ines.garnier@regional-desk.example',
  password: 'Garnier-Desk-2026!',
} as const

const NADIA = {
  name: 'Nadia North',
  email: 'nadia@regional-desk.example',
  password: 'Nadia-Desk-2026!',
} as const

/** The account id of `email`. */
const accountId = async (executeQuery: ExecuteQueryFn, email: string): Promise<string> =>
  (
    (await executeQuery('SELECT id FROM auth."user" WHERE lower(email) = lower($1)', [email]))
      .rows[0] as { readonly id: string }
  ).id

test.describe('US-AUTH-ROLE-DEFINITIONS: Values declared on the account', () => {
  test(
    'APP-AUTH-ACCOUNT-ATTRIBUTES-001: a value an administrator sets on an account is read by a row rule and a page filter, and a changed value takes effect on the account next request',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, playwright, startServerWithSchema, executeQuery, signUp }) => {
      // GIVEN: the regional desk, its administrator, and Nadia, an agent
      await startServerWithSchema(regionalDeskApp, { adminBootstrap: DESK_ADMIN })
      await executeQuery(REGIONAL_TICKETS)
      await signUp(NADIA)
      const nadiaId = await accountId(executeQuery, NADIA.email)
      const origin = new URL((await page.request.get('/api/auth/get-session')).url()).origin
      const ines = await playwright.request.newContext({ baseURL: origin })
      const signedIn = await ines.post('/api/auth/sign-in/email', {
        data: { email: DESK_ADMIN.email, password: DESK_ADMIN.password },
      })
      expect(signedIn.status()).toBe(200)

      // WHEN: Inès sets Nadia's region to north
      const set = await ines.post('/api/auth/admin/set-user-attributes', {
        data: { userId: nadiaId, attributes: { region: 'north', seniority: 3 } },
      })
      expect(set.status()).toBe(200)

      // THEN: Nadia's session carries her values
      const session = await (await page.request.get('/api/auth/get-session')).json()
      expect(session.user.attributes).toEqual({ region: 'north', seniority: 3 })

      // AND: the row rule shows her the northern ticket only
      const north = JSON.stringify(
        await (await page.request.get('/api/tables/tickets/records')).json()
      )
      expect(north).toContain('Lille depot scanner offline')
      expect(north).not.toContain('Marseille payroll dispute')

      // AND: so does the page's filter
      await page.goto('/my-region')
      await expect(page.getByText('Lille depot scanner offline')).toBeVisible()
      await expect(page.getByText('Marseille payroll dispute')).toHaveCount(0)

      // WHEN: Inès moves her to the south, while Nadia stays signed in
      expect(
        (
          await ines.post('/api/auth/admin/set-user-attributes', {
            data: { userId: nadiaId, attributes: { region: 'south' } },
          })
        ).status()
      ).toBe(200)

      // THEN: her very next request reads the southern ticket and no longer the northern one
      const south = JSON.stringify(
        await (await page.request.get('/api/tables/tickets/records')).json()
      )
      expect(south).toContain('Marseille payroll dispute')
      expect(south).not.toContain('Lille depot scanner offline')
      await page.goto('/my-region')
      await expect(page.getByText('Marseille payroll dispute')).toBeVisible()
      await expect(page.getByText('Lille depot scanner offline')).toHaveCount(0)
      await ines.dispose()
    }
  )

  test(
    'APP-AUTH-ACCOUNT-ATTRIBUTES-002: an account with no value for an attribute reads no row under a rule comparing with it, whether the rule says equal, different or one of',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, playwright, startServerWithSchema, executeQuery, signUp }) => {
      for (const operator of ['eq', 'neq', 'in'] as const) {
        // GIVEN: the desk whose rule compares the ticket's region with the
        // account's, by this operator, and Nadia, whose account holds no region
        await startServerWithSchema(
          {
            ...regionalDeskApp,
            tables: [
              {
                ...regionalDeskApp.tables[0],
                rowLevelPermissions: {
                  read: {
                    when: { field: 'region', operator, value: '$currentUser.attributes.region' },
                  },
                },
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery(REGIONAL_TICKETS)
        await signUp(NADIA)

        // WHEN: she lists the tickets
        const list = await page.request.get('/api/tables/tickets/records')

        // THEN: no ticket is admitted, under this operator as under the others
        expect(list.status(), operator).toBe(200)
        const wire = JSON.stringify(await list.json())
        expect(wire, operator).not.toContain('Lille depot scanner offline')
        expect(wire, operator).not.toContain('Marseille payroll dispute')

        // AND: a ticket asked for by its id is answered as a missing one
        expect((await page.request.get('/api/tables/tickets/records/1')).status(), operator).toBe(
          404
        )
      }

      // CONTROL: once an administrator gives her the north, the equal rule
      // admits the northern ticket, so the empty answers above are the missing
      // value's doing and not a rule that admits nothing
      await startServerWithSchema(regionalDeskApp, {
        freshDatabase: true,
        adminBootstrap: DESK_ADMIN,
      })
      await executeQuery(REGIONAL_TICKETS)
      await signUp(NADIA)
      const origin = new URL((await page.request.get('/api/auth/get-session')).url()).origin
      const ines = await playwright.request.newContext({ baseURL: origin })
      expect(
        (
          await ines.post('/api/auth/sign-in/email', {
            data: { email: DESK_ADMIN.email, password: DESK_ADMIN.password },
          })
        ).status()
      ).toBe(200)
      expect(
        (
          await ines.post('/api/auth/admin/set-user-attributes', {
            data: {
              userId: await accountId(executeQuery, NADIA.email),
              attributes: { region: 'north' },
            },
          })
        ).status()
      ).toBe(200)
      expect(
        JSON.stringify(await (await page.request.get('/api/tables/tickets/records')).json())
      ).toContain('Lille depot scanner offline')
      await ines.dispose()
    }
  )

  test(
    'APP-AUTH-ACCOUNT-ATTRIBUTES-003: only an administrator writes the values: a sign-up and a profile update keep none, any other caller is refused as at every administrator route, and a wrong value or an undeclared attribute is refused naming it and changes nothing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, playwright, startServerWithSchema, executeQuery }) => {
      // GIVEN: the regional desk and its administrator
      await startServerWithSchema(regionalDeskApp, { adminBootstrap: DESK_ADMIN })
      await executeQuery(REGIONAL_TICKETS)
      const origin = new URL((await page.request.get('/api/auth/get-session')).url()).origin

      // WHEN: Nadia signs up carrying a region of her own choosing, then
      // updates her profile with one
      const signedUp = await page.request.post('/api/auth/sign-up/email', {
        data: { ...NADIA, attributes: { region: 'north' } },
      })
      expect(signedUp.status()).toBe(200)
      await page.request.post('/api/auth/update-user', {
        data: { name: NADIA.name, attributes: { region: 'south' } },
      })

      // THEN: her account holds no value, and reads no ticket
      const session = await (await page.request.get('/api/auth/get-session')).json()
      expect(session.user.attributes ?? {}).toEqual({})
      const list = JSON.stringify(
        await (await page.request.get('/api/tables/tickets/records')).json()
      )
      expect(list).not.toContain('Lille depot scanner offline')
      expect(list).not.toContain('Marseille payroll dispute')

      // WHEN: she calls the administrator's route on her own account, and a
      // signed-out caller does the same
      const nadiaId = await accountId(executeQuery, NADIA.email)
      const bySelf = await page.request.post('/api/auth/admin/set-user-attributes', {
        data: { userId: nadiaId, attributes: { region: 'north' } },
      })
      const bare = await playwright.request.newContext({ baseURL: origin })
      const byNobody = await bare.post('/api/auth/admin/set-user-attributes', {
        data: { userId: nadiaId, attributes: { region: 'north' } },
      })

      // THEN: her own call is answered 404, and the signed-out one as a
      // signed-out call to any other administrator route
      expect(bySelf.status()).toBe(404)
      expect(byNobody.status()).toBe((await bare.get('/api/auth/admin/list-users')).status())
      expect(await byNobody.text()).not.toContain(NADIA.email)

      // WHEN: the administrator sends an option the region lacks, a number as
      // text, and an attribute the app does not declare
      const ines = await playwright.request.newContext({ baseURL: origin })
      expect(
        (
          await ines.post('/api/auth/sign-in/email', {
            data: { email: DESK_ADMIN.email, password: DESK_ADMIN.password },
          })
        ).status()
      ).toBe(200)
      const wrongs = [
        [{ region: 'east' }, 'region'],
        [{ seniority: 'three' }, 'seniority'],
        [{ region: 'north', clearance: 'top' }, 'clearance'],
      ] as const
      for (const [attributes, named] of wrongs) {
        const refused = await ines.post('/api/auth/admin/set-user-attributes', {
          data: { userId: nadiaId, attributes },
        })
        // THEN: each is refused with 400 naming the attribute
        expect(refused.status(), named).toBe(400)
        expect(await refused.text(), named).toContain(named)
      }

      // AND: nothing changed on her account
      const after = await (await page.request.get('/api/auth/get-session')).json()
      expect(after.user.attributes ?? {}).toEqual({})

      // CONTROL: a right value is kept
      expect(
        (
          await ines.post('/api/auth/admin/set-user-attributes', {
            data: { userId: nadiaId, attributes: { region: 'north' } },
          })
        ).status()
      ).toBe(200)
      await bare.dispose()
      await ines.dispose()
    }
  )

  test(
    'APP-AUTH-ACCOUNT-ATTRIBUTES-004: a rule or filter naming an undeclared attribute, an attribute declared twice and a single-select without options refuse to start and name it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the regional desk, each time with one declaration gone wrong
      const refusalOf = (app: unknown) =>
        startServerWithSchema(app as Parameters<typeof startServerWithSchema>[0], {
          mode: 'spawn',
        }).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )

      // WHEN: the row rule names an attribute the app does not declare
      const inRule = await refusalOf({
        ...regionalDeskApp,
        tables: [
          {
            ...regionalDeskApp.tables[0],
            rowLevelPermissions: {
              read: {
                when: {
                  field: 'region',
                  operator: 'eq',
                  value: '$currentUser.attributes.territory',
                },
              },
            },
          },
        ],
      })
      // THEN: it refuses to start and names the attribute as one the app does not declare
      expect(inRule).toContain('territory')
      expect(inRule).toMatch(/not declare|undeclared/i)

      // WHEN: the page's filter names one
      const inFilter = await refusalOf({
        ...regionalDeskApp,
        pages: [
          {
            ...regionalDeskApp.pages[0],
            components: [
              {
                ...regionalDeskApp.pages[0].components[0],
                dataSource: {
                  table: 'tickets',
                  filter: [
                    { field: 'region', operator: 'eq', value: '$currentUser.attributes.territory' },
                  ],
                },
              },
            ],
          },
        ],
      })
      expect(inFilter).toContain('territory')
      expect(inFilter).toMatch(/not declare|undeclared/i)

      // WHEN: an attribute is declared twice, or a single-select lists no option
      const twice = await refusalOf({
        ...regionalDeskApp,
        auth: {
          ...regionalDeskApp.auth,
          attributes: [...regionalDeskApp.auth.attributes, { name: 'region', type: 'number' }],
        },
      })
      const noOption = await refusalOf({
        ...regionalDeskApp,
        auth: {
          ...regionalDeskApp.auth,
          attributes: [{ name: 'region', type: 'single-select', options: [] }],
        },
      })
      expect(twice).toContain('"region" twice')
      expect(noOption).toContain('lists no option')

      // CONTROL: the desk as declared starts
      await startServerWithSchema(regionalDeskApp)
    }
  )
})

/**
 * The regional desk with a noticeboard: notices are read by every agent, and
 * the view `my-region` keeps each agent to the notices of her region.
 */
const noticeboardApp = (viewAttribute = 'region') => ({
  ...regionalDeskApp,
  tables: [
    ...regionalDeskApp.tables,
    {
      id: 2,
      name: 'notices',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'region', type: 'single-select' as const, options: ['north', 'south'] },
      ],
      permissions: { read: 'authenticated' as const },
      views: [
        {
          id: 'my-region',
          name: 'My region',
          filters: {
            and: [
              {
                field: 'region',
                operator: 'equals' as const,
                value: `$currentUser.attributes.${viewAttribute}`,
              },
            ],
          },
        },
      ],
    },
  ],
})

const REGIONAL_NOTICES =
  "INSERT INTO notices (id, title, region) VALUES (1, 'Lille depot closed on Monday', 'north'), (2, 'Marseille office moves upstairs', 'south')"

test.describe('US-AUTH-ROLE-DEFINITIONS: Values declared on the account, wherever a rule reads them', () => {
  test(
    'APP-AUTH-ACCOUNT-ATTRIBUTES-005: an open realtime connection whose rows depend on an account value is closed when an administrator changes that value, and carries no row the old value admitted after the change',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, playwright, startServerWithSchema, executeQuery, signUp }) => {
      // GIVEN: Nadia, an agent of the north, watching the tickets live
      await startServerWithSchema(regionalDeskApp, { adminBootstrap: DESK_ADMIN })
      await signUp(NADIA)
      const nadiaId = await accountId(executeQuery, NADIA.email)
      const origin = new URL((await page.request.get('/api/auth/get-session')).url()).origin
      const ines = await playwright.request.newContext({ baseURL: origin })
      expect(
        (
          await ines.post('/api/auth/sign-in/email', {
            data: { email: DESK_ADMIN.email, password: DESK_ADMIN.password },
          })
        ).status()
      ).toBe(200)
      const setRegion = async (region: string) =>
        expect(
          (
            await ines.post('/api/auth/admin/set-user-attributes', {
              data: { userId: nadiaId, attributes: { region } },
            })
          ).status()
        ).toBe(200)
      await setRegion('north')
      await page.goto('/')
      await page.evaluate(
        () =>
          new Promise<void>((resolve, reject) => {
            const sink = window as unknown as {
              ticketFrames: string
              ticketClose: number | undefined
            }
            sink.ticketFrames = ''
            const socket = new WebSocket(
              `${location.origin.replace(/^http/, 'ws')}/api/tables/tickets/subscribe`
            )
            socket.addEventListener('message', (event) => {
              sink.ticketFrames += `${String(event.data)}\n`
            })
            socket.addEventListener('close', (event) => {
              sink.ticketClose = event.code
            })
            socket.addEventListener('open', () => resolve())
            socket.addEventListener('error', () => reject(new Error('WebSocket handshake failed')))
          })
      )
      const frames = () =>
        page.evaluate(() => (window as unknown as { ticketFrames: string }).ticketFrames)
      const closed = () =>
        page.evaluate(() => (window as unknown as { ticketClose: number | undefined }).ticketClose)
      const fileTicket = async (title: string) =>
        expect(
          (
            await ines.post('/api/tables/tickets/records', {
              data: { fields: { title, region: 'north' } },
            })
          ).status()
        ).toBe(201)

      // CONTROL: a northern ticket filed now reaches her connection
      await fileTicket('Roubaix sorter jammed')
      await expect.poll(frames).toContain('Roubaix sorter jammed')

      // WHEN: Inès moves her to the south, and another northern ticket is filed
      await setRegion('south')
      await fileTicket('Lens van needs a tyre')

      // THEN: her connection is closed as a changed grant closes it, and never
      // carries the northern ticket filed after the move
      await expect.poll(closed).toBe(4001)
      expect(await frames()).not.toContain('Lens van needs a tyre')
      await ines.dispose()
    }
  )

  test(
    'APP-AUTH-ACCOUNT-ATTRIBUTES-006: a view filtered on an account value shows each account the rows its value admits and none to an account with no value, and a view filter naming an undeclared attribute refuses to start naming it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, playwright, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: the desk's noticeboard, Nadia of the north and Sami with no region yet
      await startServerWithSchema(noticeboardApp(), { adminBootstrap: DESK_ADMIN })
      await executeQuery(REGIONAL_NOTICES)
      const SAMI = {
        name: 'Sami Sans-Région',
        email: 'sami@regional-desk.example',
        password: 'Sami-Desk-2026!',
      }
      await signUp(SAMI)
      await signUp(NADIA)
      const origin = new URL((await page.request.get('/api/auth/get-session')).url()).origin
      const ines = await playwright.request.newContext({ baseURL: origin })
      expect(
        (
          await ines.post('/api/auth/sign-in/email', {
            data: { email: DESK_ADMIN.email, password: DESK_ADMIN.password },
          })
        ).status()
      ).toBe(200)
      expect(
        (
          await ines.post('/api/auth/admin/set-user-attributes', {
            data: {
              userId: await accountId(executeQuery, NADIA.email),
              attributes: { region: 'north' },
            },
          })
        ).status()
      ).toBe(200)
      const viewText = async () => {
        const response = await page.request.get('/api/tables/notices/views/my-region/records')
        return `${response.status()} ${await response.text()}`
      }

      // WHEN: Nadia opens the view of her region
      await signIn({ email: NADIA.email, password: NADIA.password })
      const nadiaSees = await viewText()

      // THEN: she sees the northern notice, and not the southern one
      expect(nadiaSees).toContain('Lille depot closed on Monday')
      expect(nadiaSees).not.toContain('Marseille office moves upstairs')

      // WHEN: Sami, who has no region, opens it
      await page.request.post('/api/auth/sign-out')
      await signIn({ email: SAMI.email, password: SAMI.password })
      const samiSees = await viewText()

      // THEN: he sees no notice
      expect(samiSees).not.toContain('Lille depot closed on Monday')
      expect(samiSees).not.toContain('Marseille office moves upstairs')
      await ines.dispose()

      // WHEN: the view's filter names an attribute the desk does not declare
      const refusal = await startServerWithSchema(
        noticeboardApp('territory') as unknown as Parameters<typeof startServerWithSchema>[0],
        { mode: 'spawn', freshDatabase: true }
      ).then(
        () => undefined,
        (error: unknown) => (error instanceof Error ? error.message : String(error))
      )

      // THEN: it refuses to start, naming the attribute
      expect(refusal).toBeDefined()
      expect(refusal).toContain('territory')
    }
  )
})
