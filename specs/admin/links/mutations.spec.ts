/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the link mutations.
 *
 * Source story: docs/user-stories/as-business-admin/admin/links/mutations.md
 * Schemas: src/domain/models/api/admin/links/{mutations,state}.ts
 *
 * Validates: US-ADMIN-LINKS-MUTATIONS
 *
 * The mutations are in `src/presentation/api/admin/links-routes.ts`.
 *
 * The load-bearing criteria are -002, -006 and -010 — the three 409s that stop a
 * database row shadowing a config-declared link. If any of them regressed to a silent
 * write, "a link is a record" would stop being true and the console would be mutating
 * config through a data-shaped side door, with nothing red to say so.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { expectRefusedNaming } from '@/specs/helpers/unknown-name'
import type { APIRequestContext } from '@playwright/test'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Links Admin' }
const AUTH = { strategies: [{ type: 'emailAndPassword' }] } as const

/** An app whose ONLY link is config-declared — the reservation under test. */
const configApp = {
  name: 'admin-links-mutations',
  auth: AUTH,
  links: [{ slug: 'declared', to: 'https://example.com/declared', title: 'Declared in config' }],
} as const

/** The same, with the config link explicitly switched off in the file. */
const configDisabledApp = {
  name: 'admin-links-config-disabled',
  auth: AUTH,
  links: [
    {
      slug: 'off-in-config',
      to: 'https://example.com/x',
      lifecycle: { enabled: false },
    },
  ],
} as const

const NEW_LINK = { slug: 'minted', destination: 'https://example.com/minted' }

/** Run `sovrium validate` over a config literal and return its exit code. */
const validate = async (config: object): Promise<number | null> => {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode } = await captureCliCommand('validate', [path])
    return exitCode
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/** -022: a name the routes do not know mints and changes nothing; the end and the cap they have are kept. */
const expectUnknownNameWritesNothing = async (
  request: APIRequestContext,
  slug: string
): Promise<void> => {
  const opens = async () => (await request.get(`/l/${slug}`, { maxRedirects: 0 })).status()

  // WHEN: he mints a link that should end, the end under a name the route does not know
  for (const [name, limit] of [
    ['expiresAt', { expiresAt: '2030-01-01T00:00:00.000Z' }],
    ['max_clicks', { max_clicks: 100 }],
    ['disabled', { maxClicks: 100, disabled: true }],
  ] as const) {
    // THEN: 400 naming it, and the address opens nothing
    const refused = await request.post('/api/admin/links', {
      data: { ...NEW_LINK, slug, ...limit },
    })
    await expectRefusedNaming(refused, name)
    expect(await opens()).toBe(404)
  }

  // WHEN: he mints it with the names the route has, those that file it included
  const minted = await request.post('/api/admin/links', {
    data: {
      ...NEW_LINK,
      slug,
      validUntil: '2030-01-01T00:00:00.000Z',
      maxClicks: 100,
      tags: ['spring'],
      utmSource: 'newsletter',
    },
  })

  // THEN: the link opens, and keeps its end and its cap
  expect(minted.status()).toBe(201)
  expect(await opens()).toBe(302)
  const linkNow = async () =>
    ((await (await request.get(`/api/admin/links/${slug}`)).json()) as { link: object }).link
  const bounded = { validUntil: '2030-01-01T00:00:00.000Z', maxClicks: 100 }
  expect(await linkNow()).toMatchObject(bounded)

  // WHEN: he changes it with a name the route does not know
  for (const [name, change] of [
    ['valid_until', { title: 'Spring', valid_until: '2027-01-01T00:00:00.000Z' }],
    ['disabled', { title: 'Spring', disabled: true }],
  ] as const) {
    // THEN: 400 naming it, and none of the change is made
    const refused = await request.patch(`/api/admin/links/${slug}`, { data: change })
    await expectRefusedNaming(refused, name)
    expect(await linkNow()).toMatchObject({ ...bounded, title: null })
  }

  // WHEN: he closes it with the name the route has, the link's own slug beside it
  const closed = await request.patch(`/api/admin/links/${slug}`, {
    data: { slug, enabled: false },
  })

  // THEN: the address opens nothing any more
  expect(closed.status()).toBe(200)
  expect(await opens()).not.toBe(302)
}

test.describe('US-ADMIN-LINKS-MUTATIONS: minting, re-pointing and killing a link without a deploy', () => {
  test(
    'ADMIN-LINKS-MUTATIONS-021: should refuse to mint or re-point a link to a path that a browser resolves to another site, naming the https:// form',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an operator with a minted campaign link
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect((await request.post('/api/admin/links', { data: NEW_LINK })).status()).toBe(201)

      // WHEN: she mints a link, then re-points hers, to a destination written
      // as a path that a browser resolves to evil.example
      const minted = await request.post('/api/admin/links', {
        data: { slug: 'spring', destination: '/\\evil.example/pricing' },
      })
      const repointed = await request.patch('/api/admin/links/minted', {
        data: { destination: '/\\evil.example/pricing#plans' },
      })

      // THEN: both are refused, naming the explicit https:// form
      expect([400, 422]).toContain(minted.status())
      expect(await minted.text()).toContain('https://')
      expect([400, 422]).toContain(repointed.status())
      expect(await repointed.text()).toContain('https://')

      // AND: nothing was written: no new slug resolves, and hers still goes
      // where it went
      expect((await request.get('/l/spring', { maxRedirects: 0 })).status()).toBe(404)
      const kept = await request.get('/l/minted', { maxRedirects: 0 })
      expect(kept.headers()['location']).toBe('https://example.com/minted')

      // AND (control): a path to a section of this site is accepted
      const section = await request.post('/api/admin/links', {
        data: { slug: 'plans', destination: '/pricing#plans' },
      })
      expect(section.status()).toBe(201)
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-001: should create a link that resolves immediately',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an operator with a campaign to post in five minutes
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: they mint a link
      const created = await request.post('/api/admin/links', { data: NEW_LINK })

      // THEN: 201, and the address works right away. "Immediately" is the whole
      // point — a link that needed a restart to resolve would be no faster than
      // editing the config file.
      expect(created.status()).toBe(201)
      const redirect = await request.get('/l/minted', { maxRedirects: 0 })
      expect(redirect.status()).toBe(302)
      expect(redirect.headers()['location']).toBe('https://example.com/minted')
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-002: should refuse to create a link over a config-declared slug with 409',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a slug already declared in app.links[]
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the console tries to mint over it
      const response = await request.post('/api/admin/links', {
        data: { slug: 'declared', destination: 'https://evil.example.com' },
      })

      // THEN: 409 — not 404, because the caller can SEE the row and a 404 would
      // send them hunting for a missing link rather than at the config file. And
      // not a silent write: a row able to shadow a config link is the one path by
      // which "a link is a record" stops being true.
      expect(response.status()).toBe(409)
      const body = (await response.json()) as { code: string }
      expect(body.code).toBe('LINK_IS_CONFIG_DECLARED')

      // AND: the config destination is untouched
      const redirect = await request.get('/l/declared', { maxRedirects: 0 })
      expect(redirect.headers()['location']).toBe('https://example.com/declared')
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-003: should refuse a slug another runtime link already holds',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a link already minted
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await request.post('/api/admin/links', { data: NEW_LINK })

      // WHEN: a second mint claims the same slug — two console tabs, or a
      // double-submit
      const response = await request.post('/api/admin/links', {
        data: { slug: 'minted', destination: 'https://example.com/other' },
      })

      // THEN: 409 with a code the console can act on without parsing prose
      expect(response.status()).toBe(409)
      expect(((await response.json()) as { code: string }).code).toBe('LINK_SLUG_TAKEN')
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-004: should refuse a reserved slug, naming the reservation',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: `overview` and `series` are claimed by the admin API itself
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: an operator tries to mint one
      const response = await request.post('/api/admin/links', {
        data: { slug: 'overview', destination: 'https://example.com/x' },
      })

      // THEN: refused. Such a link would resolve publicly while being permanently
      // invisible to the operator who owns it — the worst combination available.
      expect([409, 422]).toContain(response.status())
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-005: should apply a sparse update, clearing on null and leaving absent fields alone',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a minted link carrying a title and an expiry
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await request.post('/api/admin/links', {
        data: { ...NEW_LINK, title: 'Original', validUntil: '2030-01-01T00:00:00.000Z' },
      })

      // WHEN: only the destination is patched
      const patched = await request.patch('/api/admin/links/minted', {
        data: { destination: 'https://example.com/repointed' },
      })

      // THEN: the untouched fields survive. A PATCH that quietly cleared what it
      // was not asked about would lose an operator's work on every edit.
      expect(patched.status()).toBe(200)
      const detail = (await (await request.get('/api/admin/links/minted')).json()) as {
        link: { destination: string; title: string | null; validUntil: string | null }
      }
      expect(detail.link.destination).toBe('https://example.com/repointed')
      expect(detail.link.title).toBe('Original')

      // AND: null CLEARS — the distinction that makes the expiry removable when a
      // campaign is extended
      await request.patch('/api/admin/links/minted', { data: { validUntil: null } })
      const cleared = (await (await request.get('/api/admin/links/minted')).json()) as {
        link: { validUntil: string | null }
      }
      expect(cleared.link.validUntil).toBeNull()
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-006: should refuse to patch a config-declared link with 409',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a config-declared link
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the console tries to re-point it
      const response = await request.patch('/api/admin/links/declared', {
        data: { destination: 'https://evil.example.com' },
      })

      // THEN: 409, and nothing moved. This is ADR-022 D2 at the endpoint: editing
      // a config-declared link from the console is a runtime config-mutation
      // transport, which is forbidden outright.
      expect(response.status()).toBe(409)
      const redirect = await request.get('/l/declared', { maxRedirects: 0 })
      expect(redirect.headers()['location']).toBe('https://example.com/declared')
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-007: should not rename a slug',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a minted link whose address is already shared
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await request.post('/api/admin/links', { data: NEW_LINK })

      // WHEN: a rename is attempted
      await request.patch('/api/admin/links/minted', { data: { slug: 'renamed' } })

      // THEN: the original still resolves and no new slug appeared. A rename would
      // break every share already in the world AND orphan the click history, which
      // is keyed on the slug.
      expect((await request.get('/l/minted', { maxRedirects: 0 })).status()).toBe(302)
      expect((await request.get('/l/renamed', { maxRedirects: 0 })).status()).toBe(404)
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-008: should soft-delete, keeping the row reachable for review',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a minted link
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await request.post('/api/admin/links', { data: NEW_LINK })

      // WHEN: it is deleted
      expect((await request.delete('/api/admin/links/minted')).status()).toBe(200)

      // THEN: it stops resolving, is gone from the primary view, and is still
      // there for compliance review — a hard delete would destroy the click
      // history along with the link
      expect((await request.get('/l/minted', { maxRedirects: 0 })).status()).toBe(404)
      const archived = (await (
        await request.get('/api/admin/links?include_archived=true')
      ).json()) as { items: ReadonlyArray<{ slug: string; _admin: { deletedAt: string | null } }> }
      const row = archived.items.find((i) => i.slug === 'minted')
      expect(row?._admin.deletedAt).not.toBeNull()
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-009: should let a deleted slug be re-minted',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a link that was minted and then deleted
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await request.post('/api/admin/links', { data: NEW_LINK })
      await request.delete('/api/admin/links/minted')

      // WHEN: the same name is claimed again
      const recreated = await request.post('/api/admin/links', {
        data: { slug: 'minted', destination: 'https://example.com/second-life' },
      })

      // THEN: it works. The unique index is PARTIAL on `deleted_at IS NULL` for
      // exactly this reason — without the predicate, deleting a link would burn
      // its name for the lifetime of the instance.
      expect(recreated.status()).toBe(201)
      const redirect = await request.get('/l/minted', { maxRedirects: 0 })
      expect(redirect.headers()['location']).toBe('https://example.com/second-life')
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-010: should refuse to delete a config-declared link with 409',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a config-declared link
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: deletion is attempted
      const response = await request.delete('/api/admin/links/declared')

      // THEN: 409, and it still resolves. Deleting from the console would leave
      // the config file and the running app disagreeing about what exists.
      expect(response.status()).toBe(409)
      expect((await request.get('/l/declared', { maxRedirects: 0 })).status()).toBe(302)
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-011: should disable a CONFIG-declared link, leaving the file untouched',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a config-declared link that has started leaking somewhere bad
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator kills it from the console
      const response = await request.post('/api/admin/links/declared/disable')

      // THEN: it stops resolving. This is the incident lever, and it is the one
      // mutation that DOES reach a config-declared link — the same authorisation
      // `system.automation_pauses` already has for pausing a config-declared
      // automation. The overlay is a data row; the file is not edited.
      expect(response.status()).toBe(200)
      expect((await request.get('/l/declared', { maxRedirects: 0 })).status()).toBe(410)

      // AND: the config still declares it — the catalog reports it as config-sourced
      const detail = (await (await request.get('/api/admin/links/declared')).json()) as {
        link: { source: string; state: string }
      }
      expect(detail.link.source).toBe('config')
      expect(detail.link.state).toBe('disabled')
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-012: should treat a repeated enable or disable as an idempotent no-op',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a link already disabled
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await request.post('/api/admin/links/declared/disable')

      // WHEN: disable is sent again — a double-click, or a retried request
      const repeat = await request.post('/api/admin/links/declared/disable')

      // THEN: 200 with `changed: false`, not an error. Treating idempotency as
      // failure would make a double-click look like a broken kill switch at
      // exactly the moment an operator most needs to trust it.
      expect(repeat.status()).toBe(200)
      expect(((await repeat.json()) as { changed: boolean }).changed).toBe(false)
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-013: should refuse BOTH enable and disable on a config-disabled link',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a link the config file explicitly switched off
      await startServerWithSchema(configDisabledApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the console tries to turn it back on
      const enable = await request.post('/api/admin/links/off-in-config/enable')

      // THEN: 409. The overlay may only ever be MORE restrictive than the file —
      // re-enabling would be the console overruling a reviewed artefact, which is
      // config mutation wearing a data-shaped disguise.
      expect(enable.status()).toBe(409)

      // AND: disable is refused too — there is nothing for the overlay to add,
      // and answering 200 would imply the console had done something
      expect((await request.post('/api/admin/links/off-in-config/disable')).status()).toBe(409)
      expect((await request.get('/l/off-in-config', { maxRedirects: 0 })).status()).toBe(410)
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-014: should report the state the resolver computes, not the one requested',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a link minted with an activation window that has not opened yet
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await request.post('/api/admin/links', {
        data: { ...NEW_LINK, validFrom: '2099-01-01T00:00:00.000Z' },
      })

      // WHEN: it is enabled
      const response = await request.post('/api/admin/links/minted/enable')

      // THEN: `scheduled`, not `active`. Echoing "enabled" back is how a console
      // ends up showing a state the resolver disagrees with — the operator would
      // read "active" and the visitor would get a 410.
      expect(response.status()).toBe(200)
      expect(((await response.json()) as { state: string }).state).toBe('scheduled')
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-015: should return 404 from every mutation on an unknown slug',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an authenticated admin
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: each mutation names a slug that does not exist
      const patch = await request.patch('/api/admin/links/ghost', { data: { destination: '/x' } })
      const remove = await request.delete('/api/admin/links/ghost')
      const disable = await request.post('/api/admin/links/ghost/disable')

      // THEN: 404 from all three, and no row is conjured. A PATCH that upserted
      // would let a typo silently create a link nobody meant to make.
      expect(patch.status()).toBe(404)
      expect(remove.status()).toBe(404)
      expect(disable.status()).toBe(404)
      expect((await request.get('/l/ghost', { maxRedirects: 0 })).status()).toBe(404)
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-016: should answer 404 — never 401 or 403 — to a member and to an anonymous caller',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request }) => {
      // GIVEN: an app with the mutation endpoints mounted
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })

      // WHEN: an anonymous caller tries to write
      const anonymous = await request.post('/api/admin/links', { data: NEW_LINK })

      // THEN: 404. A 403 would confirm the write endpoint exists, which is the
      // enumeration standing rule S1 denies — and it would do so to precisely the
      // caller most worth denying it to.
      expect(anonymous.status()).toBe(404)

      // AND: an authenticated non-admin gets the same answer
      await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Member',
      })
      expect((await request.post('/api/admin/links', { data: NEW_LINK })).status()).toBe(404)

      // AND: nothing was written by either attempt
      expect((await request.get('/l/minted', { maxRedirects: 0 })).status()).toBe(404)
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-017: should emit one audit entry per successful mutation',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an operator performing a create and a disable
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await request.post('/api/admin/links', { data: NEW_LINK })
      await request.post('/api/admin/links/minted/disable')

      // WHEN: the audit log is read
      const log = (await (await request.get('/api/admin/audit-log')).json()) as {
        items: ReadonlyArray<{
          action: string
          resource: { type: string; id: string }
          severity: string
        }>
      }

      // THEN: both actions are recorded against the slug. This assertion is the
      // only thing standing between a registered action and a silent one:
      // `emitAuditEvent` DROPS an action missing from the catalog with a warning
      // rather than a throw, so an unregistered action produces no row and no
      // failure anywhere else.
      const mine = log.items.filter((i) => i.resource.id === 'minted')
      expect(mine.map((i) => i.action)).toContain('link.created')
      expect(mine.map((i) => i.action)).toContain('link.disabled')

      // AND: the canonical resource block names the domain, so
      // `?resourceType=link` returns every link-domain action
      expect(mine.every((i) => i.resource.type === 'link')).toBe(true)

      // AND: severity marks the availability-affecting one
      expect(mine.find((i) => i.action === 'link.disabled')?.severity).toBe('warning')
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-018: should name the slug as the field a taken slug is about, in the operator’s console language',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a link already minted, and an admin whose console is in English
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect((await request.post('/api/admin/links', { data: NEW_LINK })).status()).toBe(201)

      // WHEN: a second mint claims the same slug
      const taken = await request.post('/api/admin/links', {
        data: { slug: 'minted', destination: 'https://example.com/other' },
      })

      // THEN: the refusal keeps its code, and names `slug` with a message the
      // form can draw under the Slug control
      expect(taken.status()).toBe(409)
      const body = (await taken.json()) as {
        code: string
        errors?: ReadonlyArray<{ field: string; message: string }>
      }
      expect(body.code).toBe('LINK_SLUG_TAKEN')
      expect(body.errors).toEqual([
        { field: 'slug', message: 'This slug is already taken. Choose another one.' },
      ])

      // WHEN: the admin switches the console to French and tries again
      const french = await request.post('/api/auth/update-user', { data: { language: 'fr-FR' } })
      expect(french.status()).toBe(200)
      const again = await request.post('/api/admin/links', {
        data: { slug: 'minted', destination: 'https://example.com/other' },
      })

      // THEN: the same field is named, in French
      expect(again.status()).toBe(409)
      expect(((await again.json()) as { errors?: unknown }).errors).toEqual([
        { field: 'slug', message: 'Ce slug est déjà pris. Choisis-en un autre.' },
      ])
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-019: should name the slug as the field a reserved slug is about, in the operator’s console language',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: `overview` is claimed by the admin API itself, and the admin's console is in English
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: an operator tries to mint it
      const reserved = await request.post('/api/admin/links', {
        data: { slug: 'overview', destination: 'https://example.com/x' },
      })

      // THEN: refused as reserved, naming `slug`
      expect(reserved.status()).toBe(409)
      const body = (await reserved.json()) as {
        code: string
        errors?: ReadonlyArray<{ field: string; message: string }>
      }
      expect(body.code).toBe('LINK_RESERVED_SLUG')
      expect(body.errors).toEqual([
        { field: 'slug', message: 'This slug is reserved. Choose another one.' },
      ])

      // WHEN: the admin's console is in French
      const french = await request.post('/api/auth/update-user', { data: { language: 'fr-FR' } })
      expect(french.status()).toBe(200)
      const again = await request.post('/api/admin/links', {
        data: { slug: 'overview', destination: 'https://example.com/x' },
      })

      // THEN: the same field is named, in French
      expect(((await again.json()) as { errors?: unknown }).errors).toEqual([
        { field: 'slug', message: 'Ce slug est réservé. Choisis-en un autre.' },
      ])
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-020: should name the slug as taken when a mint claims a config-declared slug, in the operator’s console language, and name no field when the declared link itself is changed',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: `declared` is a link the app's configuration holds, and an admin
      // whose console is in English
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: an operator mints a link on that slug — to the person typing it,
      // the slug is simply in use, whoever holds it
      const taken = await request.post('/api/admin/links', {
        data: { slug: 'declared', destination: 'https://example.com/elsewhere' },
      })

      // THEN: still the 409 that tells config apart, now naming `slug` with the
      // words a slug held by another link reads, so the form draws the reason
      // under its Slug control instead of blaming the slug's format
      expect(taken.status()).toBe(409)
      const body = (await taken.json()) as {
        code: string
        errors?: ReadonlyArray<{ field: string; message: string }>
      }
      expect(body.code).toBe('LINK_IS_CONFIG_DECLARED')
      expect(body.errors).toEqual([
        { field: 'slug', message: 'This slug is already taken. Choose another one.' },
      ])

      // WHEN: the admin switches the console to French and tries again
      const french = await request.post('/api/auth/update-user', { data: { language: 'fr-FR' } })
      expect(french.status()).toBe(200)
      const again = await request.post('/api/admin/links', {
        data: { slug: 'declared', destination: 'https://example.com/elsewhere' },
      })

      // THEN: the same field is named, in French
      expect(again.status()).toBe(409)
      expect(((await again.json()) as { errors?: unknown }).errors).toEqual([
        { field: 'slug', message: 'Ce slug est déjà pris. Choisis-en un autre.' },
      ])

      // WHEN: the declared link itself is re-pointed — there is no slug to
      // choose again; the configuration file is where it changes
      const repointed = await request.patch('/api/admin/links/declared', {
        data: { destination: 'https://example.com/elsewhere' },
      })

      // THEN: refused as config-declared, naming no field
      expect(repointed.status()).toBe(409)
      const repointBody = (await repointed.json()) as { code: string; errors?: unknown }
      expect(repointBody.code).toBe('LINK_IS_CONFIG_DECLARED')
      expect(repointBody.errors).toBeUndefined()

      // AND: the configured destination is untouched
      const redirect = await request.get('/l/declared', { maxRedirects: 0 })
      expect(redirect.headers()['location']).toBe('https://example.com/declared')
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-022: should refuse to mint or change a link with a name the route does not know, naming it, and write nothing, while the end and the click cap it has are kept',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an operator
      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      // WHEN: a request holds a name the route does not know
      // THEN: it is refused and changes nothing (in a helper, which the regression walks too)
      await expectUnknownNameWritesNothing(request, 'minted')
    }
  )

  test(
    'ADMIN-LINKS-MUTATIONS-REGRESSION: mint, resolve, re-point, kill during an incident, restore, delete',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      test.setTimeout(60_000)

      await startServerWithSchema(configApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await test.step('ADMIN-LINKS-MUTATIONS-001: the minted link resolves at once', async () => {
        expect((await request.post('/api/admin/links', { data: NEW_LINK })).status()).toBe(201)
        expect((await request.get('/l/minted', { maxRedirects: 0 })).status()).toBe(302)
      })

      await test.step('ADMIN-LINKS-MUTATIONS-003: the slug cannot be claimed twice', async () => {
        expect((await request.post('/api/admin/links', { data: NEW_LINK })).status()).toBe(409)
      })

      await test.step('ADMIN-LINKS-MUTATIONS-004: a reserved slug is refused', async () => {
        const response = await request.post('/api/admin/links', {
          data: { slug: 'series', destination: 'https://example.com/x' },
        })
        expect([409, 422]).toContain(response.status())
      })

      await test.step('ADMIN-LINKS-MUTATIONS-021: a destination a browser sends to another site is refused, naming https://', async () => {
        const minted = await request.post('/api/admin/links', {
          data: { slug: 'spring', destination: '/\\evil.example/pricing' },
        })
        const repointed = await request.patch('/api/admin/links/minted', {
          data: { destination: '/\\evil.example/pricing#plans' },
        })
        expect([400, 422]).toContain(minted.status())
        expect(await minted.text()).toContain('https://')
        expect([400, 422]).toContain(repointed.status())
        expect(await repointed.text()).toContain('https://')
        expect((await request.get('/l/spring', { maxRedirects: 0 })).status()).toBe(404)
      })

      const refusedFields = async (slug: string): Promise<unknown> =>
        (
          (await (
            await request.post('/api/admin/links', {
              data: { slug, destination: 'https://example.com/other' },
            })
          ).json()) as { errors?: unknown }
        ).errors

      await test.step('ADMIN-LINKS-MUTATIONS-018: a taken slug names the slug field, in the console language', async () => {
        expect(await refusedFields('minted')).toEqual([
          { field: 'slug', message: 'This slug is already taken. Choose another one.' },
        ])
        await request.post('/api/auth/update-user', { data: { language: 'fr-FR' } })
        expect(await refusedFields('minted')).toEqual([
          { field: 'slug', message: 'Ce slug est déjà pris. Choisis-en un autre.' },
        ])
      })

      await test.step('ADMIN-LINKS-MUTATIONS-019: a reserved slug names the slug field, in the console language', async () => {
        expect(await refusedFields('overview')).toEqual([
          { field: 'slug', message: 'Ce slug est réservé. Choisis-en un autre.' },
        ])
        await request.post('/api/auth/update-user', { data: { language: 'en-US' } })
        expect(await refusedFields('overview')).toEqual([
          { field: 'slug', message: 'This slug is reserved. Choose another one.' },
        ])
      })

      await test.step('ADMIN-LINKS-MUTATIONS-020: a mint over a config-declared slug names the slug field as taken; an edit of it names none', async () => {
        expect(await refusedFields('declared')).toEqual([
          { field: 'slug', message: 'This slug is already taken. Choose another one.' },
        ])
        const repointed = await request.patch('/api/admin/links/declared', {
          data: { destination: 'https://example.com/elsewhere' },
        })
        expect(repointed.status()).toBe(409)
        expect(((await repointed.json()) as { errors?: unknown }).errors).toBeUndefined()
      })

      await test.step('ADMIN-LINKS-MUTATIONS-005: re-pointing keeps the untouched fields', async () => {
        await request.patch('/api/admin/links/minted', {
          data: { destination: 'https://example.com/repointed' },
        })
        const redirect = await request.get('/l/minted', { maxRedirects: 0 })
        expect(redirect.headers()['location']).toBe('https://example.com/repointed')
      })

      await test.step('ADMIN-LINKS-MUTATIONS-007: the slug itself cannot be renamed', async () => {
        await request.patch('/api/admin/links/minted', { data: { slug: 'renamed' } })
        expect((await request.get('/l/renamed', { maxRedirects: 0 })).status()).toBe(404)
      })

      await test.step('ADMIN-LINKS-MUTATIONS-011: the incident lever kills it', async () => {
        expect((await request.post('/api/admin/links/minted/disable')).status()).toBe(200)
        expect((await request.get('/l/minted', { maxRedirects: 0 })).status()).toBe(410)
      })

      await test.step('ADMIN-LINKS-MUTATIONS-012: killing it twice is a no-op', async () => {
        const repeat = await request.post('/api/admin/links/minted/disable')
        expect(((await repeat.json()) as { changed: boolean }).changed).toBe(false)
      })

      await test.step('ADMIN-LINKS-MUTATIONS-014: restoring reports the resolver’s state', async () => {
        const response = await request.post('/api/admin/links/minted/enable')
        expect(((await response.json()) as { state: string }).state).toBe('active')
        expect((await request.get('/l/minted', { maxRedirects: 0 })).status()).toBe(302)
      })

      await test.step('ADMIN-LINKS-MUTATIONS-008: deleting keeps it reviewable', async () => {
        expect((await request.delete('/api/admin/links/minted')).status()).toBe(200)
        expect((await request.get('/l/minted', { maxRedirects: 0 })).status()).toBe(404)
      })

      await test.step('ADMIN-LINKS-MUTATIONS-009: the name is re-mintable afterwards', async () => {
        expect((await request.post('/api/admin/links', { data: NEW_LINK })).status()).toBe(201)
      })

      await test.step('ADMIN-LINKS-MUTATIONS-013: a config-disabled link refuses both directions', async () => {
        // Asserted against the SAME app: `declared` is config-enabled, so enable
        // succeeds here. The standalone -013 covers the config-DISABLED case,
        // which needs a different app to express.
        const enable = await request.post('/api/admin/links/declared/enable')
        expect(enable.status()).toBe(200)
      })

      await test.step('ADMIN-LINKS-MUTATIONS-016: the endpoints are invisible without admin tier', async () => {
        const forged = await request.post('/api/admin/links', {
          data: { slug: 'forged', destination: 'https://example.com/x' },
          headers: { cookie: 'better-auth.session_token=not-a-real-session' },
        })
        expect(forged.status()).toBe(404)
      })

      await test.step('ADMIN-LINKS-MUTATIONS-002: the config link was never touchable', async () => {
        expect(
          (
            await request.post('/api/admin/links', {
              data: { slug: 'declared', destination: 'https://evil.example.com' },
            })
          ).status()
        ).toBe(409)
      })

      await test.step('ADMIN-LINKS-MUTATIONS-006: patching a config link is refused', async () => {
        expect(
          (
            await request.patch('/api/admin/links/declared', {
              data: { destination: 'https://evil.example.com' },
            })
          ).status()
        ).toBe(409)
        const redirect = await request.get('/l/declared', { maxRedirects: 0 })
        expect(redirect.headers()['location']).toBe('https://example.com/declared')
      })

      await test.step('ADMIN-LINKS-MUTATIONS-010: deleting a config link is refused', async () => {
        expect((await request.delete('/api/admin/links/declared')).status()).toBe(409)
        expect((await request.get('/l/declared', { maxRedirects: 0 })).status()).toBe(302)
      })

      await test.step('ADMIN-LINKS-MUTATIONS-015: an unknown slug is 404 throughout', async () => {
        expect((await request.delete('/api/admin/links/ghost')).status()).toBe(404)
      })

      await test.step('ADMIN-LINKS-MUTATIONS-017: the operator’s actions are all audited', async () => {
        const log = (await (await request.get('/api/admin/audit-log')).json()) as {
          items: ReadonlyArray<{ action: string; resource: { id: string } }>
        }
        const actions = log.items.filter((i) => i.resource.id === 'minted').map((i) => i.action)
        expect(actions).toContain('link.created')
        expect(actions).toContain('link.disabled')
        expect(actions).toContain('link.deleted')
      })

      await test.step('ADMIN-LINKS-MUTATIONS-022: a name the routes do not know is refused, and nothing is written', async () => {
        await expectUnknownNameWritesNothing(request, 'spring-sale')
      })

      // ── Story: ADMIN-LINKS-MUTATIONS-REGRESSION-2 ──
      {
        // The precondition check of this file. Every criterion above is written against
        // `configApp` or `configDisabledApp`, and each one's meaning depends on those
        // configs being VALID and on their links being genuinely config-declared. If
        // either fixture stopped decoding, the specs would fail for the wrong reason —
        // and the failure would read as "the mutations are broken" rather than "the
        // fixture is".
        await test.step('ADMIN-LINKS-MUTATIONS-REGRESSION-2: the configs these specs are written against are valid, and the reservation they test is real — the config-declared fixture decodes', async () => {
          expect(await validate(configApp)).toBe(0)
        })

        await test.step('the config-DISABLED fixture decodes', async () => {
          // The one that -013 depends on: a link the file explicitly switches off,
          // which the overlay may then never re-enable
          expect(await validate(configDisabledApp)).toBe(0)
        })

        await test.step('ADMIN-LINKS-MUTATIONS-004: the reserved slugs the API claims are genuinely refused', async () => {
          // -004 asserts the ENDPOINT refuses these. Here the other half: they are
          // refused at decode time too, so the reservation is a property of the
          // product rather than of one route handler remembering to check.
          expect(
            await validate({
              name: 'links-reserved-check',
              links: [{ slug: 'overview', to: 'https://example.com/x' }],
            })
          ).not.toBe(0)
        })

        await test.step('a slug the mutation specs mint is not already claimed by config', async () => {
          // If `minted` were ever added to `configApp`, -001 would silently become a
          // test of the 409 path while still reading as a test of creation
          // Widened deliberately: with the literal types TypeScript can prove the
          // comparison false, which is the point — the check exists to fail the day
          // someone ADDS `minted` to the fixture, at which point the types overlap and
          // only this runtime assertion catches it.
          const declared: ReadonlyArray<{ readonly slug: string }> = configApp.links
          expect(declared.some((l) => l.slug === NEW_LINK.slug)).toBe(false)
        })
      }
    }
  )
})
