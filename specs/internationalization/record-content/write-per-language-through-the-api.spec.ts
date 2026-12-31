/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E specs for writing translatable record content one language at a time
 * through the records API and an import.
 *
 * Source story: docs/user-stories/as-developer/internationalization/record-content.md
 *   → US-I18N-RECORD-CONTENT-003 (the console and public forms are
 *     US-I18N-RECORD-CONTENT-004, in `edit-per-language-in-the-console.spec.ts`)
 * Schema: src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts
 *         (`TranslatableOptionSchema`)
 *
 * Named after its story, as the story-to-spec mapping expects. These criteria write, and
 * each reads back what was STORED through `executeQuery`, never through the API that
 * wrote it, so a write path that resolved or dropped a language cannot hide behind a
 * read path doing the same.
 */

test.use({ serverMode: 'inprocess' })

/**
 * Atelier Lin's catalogue, written by signed-in members.
 *
 * - `products`: a SKU, a required translatable `name`;
 * - `reviews`: a reader's comment, translatable and optional, so a French
 *   visitor's answer can be the only language it holds;
 * - `review`: the public form writing a review.
 */
const catalogueApp = {
  name: 'atelier-lin-editing',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
      { code: 'de', locale: 'de-DE', label: 'Deutsch' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'name',
          type: 'single-line-text' as const,
          required: true,
          translatable: true,
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
    {
      id: 2,
      name: 'reviews',
      fields: [
        { id: 1, name: 'author', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'comment', type: 'long-text' as const, translatable: true },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'review',
      title: 'Leave a review',
      access: { require: 'all' as const },
      submitTo: { table: 'reviews' },
      fields: [
        { kind: 'table-field' as const, column: 'author', label: 'Name', required: true },
        { kind: 'table-field' as const, column: 'comment', label: 'Comment' },
      ],
    },
  ],
}

type Boot = ServerFixtures['startServerWithSchema']
type Query = ServerFixtures['executeQuery']

/**
 * The stored `name` of the product `sku`, parsed when it is a map. A column
 * that still holds plain text comes back as that text, so a criterion's
 * `toEqual({...})` shows exactly what was stored instead.
 */
async function storedName(executeQuery: Query, sku: string): Promise<unknown> {
  const result = await executeQuery(`SELECT name::text AS name FROM products WHERE sku = $1`, [sku])
  const raw = result.rows[0]?.name as string | undefined
  if (raw === undefined) return undefined
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

/** Create a product through the API and return its id. */
async function createProduct(
  request: APIRequestContext,
  fields: Readonly<Record<string, unknown>>,
  query = ''
): Promise<string> {
  const created = await request.post(`/api/tables/products/records${query}`, { data: { fields } })
  expect(created.status(), await created.text()).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

/** Update a product's fields through the API. */
const updateProduct = (
  request: APIRequestContext,
  id: string,
  fields: Readonly<Record<string, unknown>>,
  query = ''
) => request.patch(`/api/tables/products/records/${id}${query}`, { data: { fields } })

/** Boot the catalogue as a signed-in member. */
async function bootAsMember(
  startServerWithSchema: Boot,
  createAuthenticatedUser: ServerFixtures['createAuthenticatedUser']
): Promise<void> {
  await startServerWithSchema(catalogueApp)
  await createAuthenticatedUser({
    email: 'ines@atelier-lin.example',
    password: 'Atelier-Lin-2026!',
  })
}

/** API-I18N-RECORD-CONTENT-008: a plain string writes the active language and merges. */
async function expectPlainStringWritesActiveLanguage(
  request: APIRequestContext,
  executeQuery: Query
): Promise<void> {
  // WHEN: an apron is created with a plain English name and no language asked
  const id = await createProduct(request, { sku: 'LIN-010', name: 'Linen apron' })
  // THEN: the name is stored as the default language only
  expect(await storedName(executeQuery, 'LIN-010')).toEqual({ en: 'Linen apron' })

  // WHEN: the French name is written as a plain string with ?lang=fr
  const french = await updateProduct(request, id, { name: 'Tablier en lin' }, '?lang=fr')
  expect(french.status(), await french.text()).toBe(200)
  // THEN: French is added and English kept
  expect(await storedName(executeQuery, 'LIN-010')).toEqual({
    en: 'Linen apron',
    fr: 'Tablier en lin',
  })
}

/** API-I18N-RECORD-CONTENT-009: an object merges by language, and `null` removes one. */
async function expectObjectMergesByLanguage(
  request: APIRequestContext,
  executeQuery: Query
): Promise<void> {
  // GIVEN: a shirt named in English and French
  const id = await createProduct(request, {
    sku: 'LIN-011',
    name: { en: 'Linen shirt', fr: 'Chemise en lin' },
  })

  // WHEN: an object rewrites French and adds German
  const merged = await updateProduct(request, id, {
    name: { fr: 'Chemise en lin lavé', de: 'Leinenhemd' },
  })
  expect(merged.status(), await merged.text()).toBe(200)
  // THEN: English is kept, French replaced, German added
  expect(await storedName(executeQuery, 'LIN-011')).toEqual({
    en: 'Linen shirt',
    fr: 'Chemise en lin lavé',
    de: 'Leinenhemd',
  })

  // WHEN: German is set to null
  const removed = await updateProduct(request, id, { name: { de: null } })
  expect(removed.status(), await removed.text()).toBe(200)
  // THEN: German is gone and the others stay
  expect(await storedName(executeQuery, 'LIN-011')).toEqual({
    en: 'Linen shirt',
    fr: 'Chemise en lin lavé',
  })
}

/** API-I18N-RECORD-CONTENT-010: an undeclared language or a non-string value is a 400. */
async function expectBadMapsRefused(
  request: APIRequestContext,
  executeQuery: Query
): Promise<void> {
  // GIVEN: trousers named in English
  const id = await createProduct(request, { sku: 'LIN-012', name: 'Linen trousers' })

  // WHEN: an object names Italian, which the app does not declare
  const italian = await updateProduct(request, id, { name: { it: 'Pantaloni di lino' } })
  // THEN: 400, naming the field and the language
  expect(italian.status()).toBe(400)
  const italianBody = await italian.text()
  expect(italianBody).toContain('name')
  expect(italianBody).toMatch(/\bit\b/)

  // WHEN: an object holds a number for French
  const numeric = await updateProduct(request, id, { name: { fr: 42 } })
  // THEN: 400, naming the field
  expect(numeric.status()).toBe(400)
  expect(await numeric.text()).toContain('name')

  // AND: neither wrote anything
  expect(await storedName(executeQuery, 'LIN-012')).toEqual({ en: 'Linen trousers' })
}

/** API-I18N-RECORD-CONTENT-011: an empty string removes the language. */
async function expectEmptyStringRemoves(
  request: APIRequestContext,
  executeQuery: Query
): Promise<void> {
  // GIVEN: a scarf named in English, French and German
  const id = await createProduct(request, {
    sku: 'LIN-013',
    name: { en: 'Linen scarf', fr: 'Écharpe en lin', de: 'Leinenschal' },
  })

  // WHEN: German is emptied through an object, French through a plain string with ?lang=fr
  const viaObject = await updateProduct(request, id, { name: { de: '' } })
  expect(viaObject.status(), await viaObject.text()).toBe(200)
  const viaString = await updateProduct(request, id, { name: '' }, '?lang=fr')
  expect(viaString.status(), await viaString.text()).toBe(200)

  // THEN: both languages are absent from the map, not stored as empty strings
  expect(await storedName(executeQuery, 'LIN-013')).toEqual({ en: 'Linen scarf' })
}

/** API-I18N-RECORD-CONTENT-012: `required` asks for the default language only. */
async function expectRequiredMeansDefaultLanguage(
  request: APIRequestContext,
  executeQuery: Query
): Promise<void> {
  // WHEN: a product is created with a French name only
  const frenchOnly = await request.post('/api/tables/products/records', {
    data: { fields: { sku: 'LIN-014', name: { fr: 'Bob en lin' } } },
  })
  // THEN: 400, naming the field, and no row is written
  expect(frenchOnly.status()).toBe(400)
  expect(await frenchOnly.text()).toContain('name')
  expect(await storedName(executeQuery, 'LIN-014')).toBeUndefined()

  // WHEN: the same product is created with its English name only
  await createProduct(request, { sku: 'LIN-014', name: { en: 'Linen bucket hat' } })
  // THEN: it is accepted with French still missing
  expect(await storedName(executeQuery, 'LIN-014')).toEqual({ en: 'Linen bucket hat' })
}

/** API-I18N-RECORD-CONTENT-013: an import fills `name` and `name.fr` per language. */
async function expectImportFillsPerLanguageColumns(
  request: APIRequestContext,
  executeQuery: Query
): Promise<void> {
  // WHEN: two rows are imported the way a CSV file with name and name.fr columns arrives
  const imported = await request.post('/api/tables/products/records/import', {
    data: {
      records: [
        { fields: { sku: 'LIN-020', name: 'Linen cap', 'name.fr': 'Casquette en lin' } },
        { fields: { sku: 'LIN-021', name: 'Linen tote', 'name.de': 'Leinentasche' } },
      ],
    },
  })
  expect(imported.ok(), await imported.text()).toBe(true)

  // THEN: `name` filled English, and each suffixed column its own language
  expect(await storedName(executeQuery, 'LIN-020')).toEqual({
    en: 'Linen cap',
    fr: 'Casquette en lin',
  })
  expect(await storedName(executeQuery, 'LIN-021')).toEqual({
    en: 'Linen tote',
    de: 'Leinentasche',
  })
}

// ════════════════════════════════════════════════════════════════════════
// A `unique` translatable field: unique within each language (-027..-031).
//
// A bilingual café journal whose articles carry one translatable `slug`,
// unique in each language. A write taking a value another live article holds
// in the same language answers the taken-unique-value refusal every `unique`
// field answers, naming the field and the language — `slug (fr)` — and the
// same value in another language is accepted.
// ════════════════════════════════════════════════════════════════════════

/** The journal: articles with a translatable title and a slug unique in each language. */
const journalApp = (options: { readonly ownRows?: boolean } = {}) => ({
  name: 'cafe-journal',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  tables: [
    {
      id: 3,
      name: 'articles',
      fields: [
        {
          id: 1,
          name: 'title',
          type: 'single-line-text' as const,
          required: true,
          translatable: true,
        },
        {
          id: 2,
          name: 'slug',
          type: 'single-line-text' as const,
          translatable: true,
          unique: true,
        },
        { id: 3, name: 'owner_id', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
        delete: 'authenticated' as const,
      },
      // Each member sees and edits her own articles only, while the slug stays
      // unique across every article, the ones she cannot see included.
      ...(options.ownRows === true
        ? {
            rowLevelPermissions: {
              read: {
                when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' },
              },
              write: {
                when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' },
              },
            },
          }
        : {}),
    },
  ],
})

/** The refusal a write out of the caller's reach gets. */
const NOT_FOUND_REFUSAL = {
  success: false,
  error: 'Not Found',
  message: 'Resource not found',
  code: 'NOT_FOUND',
}

/** The stored `slug` of article `id`, parsed from its map; `undefined` when there is no such row. */
async function storedSlug(executeQuery: Query, id: string | number): Promise<unknown> {
  const result = await executeQuery(`SELECT slug::text AS slug FROM articles WHERE id = $1`, [
    Number(id),
  ])
  const raw = result.rows[0]?.slug as string | null | undefined
  return typeof raw === 'string' ? JSON.parse(raw) : raw
}

/** How many articles are stored, the trash included. */
const articleCount = async (executeQuery: Query): Promise<number> =>
  Number((await executeQuery(`SELECT count(*) AS n FROM articles`)).rows[0]?.n)

/** Create an article through the API and return its id. */
async function createArticle(
  request: APIRequestContext,
  fields: Readonly<Record<string, unknown>>
): Promise<string> {
  const created = await request.post('/api/tables/articles/records', { data: { fields } })
  expect(created.status(), await created.text()).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

/** Assert `response` is the taken-unique-value conflict naming the slug's French value. */
async function expectFrenchSlugConflict(
  response: Awaited<ReturnType<APIRequestContext['post']>>
): Promise<void> {
  expect(response.status(), await response.text()).toBe(409)
  const body = (await response.json()) as Record<string, unknown>
  expect(body).toMatchObject({
    success: false,
    code: 'CONFLICT',
    message: 'Resource already exists',
    field: 'slug (fr)',
  })
}

/** Boot the journal as one signed-in member. */
async function bootJournal(
  startServerWithSchema: Boot,
  createAuthenticatedUser: ServerFixtures['createAuthenticatedUser']
): Promise<void> {
  await startServerWithSchema(journalApp())
  await createAuthenticatedUser({ email: 'lea@cafe-journal.example', password: 'Cafe-Journal-26!' })
}

/** API-I18N-RECORD-CONTENT-027: a value taken in the same language is a 409 naming `slug (fr)`. */
async function expectTakenInSameLanguageConflicts(
  request: APIRequestContext,
  executeQuery: Query
): Promise<void> {
  // GIVEN: the opening-hours article, its slug in English and French
  await createArticle(request, {
    title: { en: 'Opening hours', fr: 'Horaires' },
    slug: { en: 'opening-hours', fr: 'horaires' },
  })

  // WHEN: a second article is created with the French slug the first one holds
  const taken = await request.post('/api/tables/articles/records', {
    data: { fields: { title: 'Timetable', slug: { en: 'timetable', fr: 'horaires' } } },
  })
  // THEN: 409, naming the field and the language, never the value — and nothing is stored
  await expectFrenchSlugConflict(taken)
  expect(await taken.text()).not.toContain('horaires')
  expect(await articleCount(executeQuery)).toBe(1)

  // WHEN: the second article takes that value as its ENGLISH slug instead
  const other = await createArticle(request, {
    title: 'Hours in French',
    slug: { en: 'horaires', fr: 'heures-d-ouverture' },
  })
  // THEN: it is accepted — the English slugs are compared with each other only
  expect(await storedSlug(executeQuery, other)).toEqual({
    en: 'horaires',
    fr: 'heures-d-ouverture',
  })

  // WHEN: an update gives it the French slug the first article holds
  const update = await request.patch(`/api/tables/articles/records/${other}`, {
    data: { fields: { slug: { fr: 'horaires' } } },
  })
  // THEN: the same 409, and its stored slug is unchanged
  await expectFrenchSlugConflict(update)
  expect(await storedSlug(executeQuery, other)).toEqual({
    en: 'horaires',
    fr: 'heures-d-ouverture',
  })
}

/** API-I18N-RECORD-CONTENT-028: a plain string is compared with its active language only. */
async function expectPlainStringComparedInActiveLanguage(
  request: APIRequestContext,
  executeQuery: Query
): Promise<void> {
  // GIVEN: the dish of the day in both languages, and the specials in English only
  await createArticle(request, {
    title: { en: 'Dish of the day', fr: 'Plat du jour' },
    slug: { en: 'dish-of-the-day', fr: 'menu-du-jour' },
  })
  const specials = await createArticle(request, { title: 'Specials', slug: 'specials' })

  // WHEN: "menu-du-jour" is written to the specials as a plain string in English
  const english = await request.patch(`/api/tables/articles/records/${specials}?lang=en`, {
    data: { fields: { slug: 'menu-du-jour' } },
  })
  // THEN: it is accepted — only a French value holds it
  expect(english.status(), await english.text()).toBe(200)
  expect(await storedSlug(executeQuery, specials)).toEqual({ en: 'menu-du-jour' })

  // WHEN: the same plain string is written in French
  const french = await request.patch(`/api/tables/articles/records/${specials}?lang=fr`, {
    data: { fields: { slug: 'menu-du-jour' } },
  })
  // THEN: 409 naming slug (fr), and the specials keep their English slug alone
  await expectFrenchSlugConflict(french)
  expect(await storedSlug(executeQuery, specials)).toEqual({ en: 'menu-du-jour' })
}

/** API-I18N-RECORD-CONTENT-029: a value held by an article the caller may not read answers the 404. */
async function expectHiddenHolderMasked(
  request: APIRequestContext,
  executeQuery: Query,
  createAuthenticatedMember: ServerFixtures['createAuthenticatedMember']
): Promise<void> {
  // GIVEN: Bruno's travel notebook, out of Léa's sight, and Léa's own recipes
  const bruno = await createAuthenticatedMember({ email: 'bruno@cafe-journal.example' })
  const lea = await createAuthenticatedMember({ email: 'lea@cafe-journal.example' })
  await executeQuery(
    `INSERT INTO articles (id, title, slug, owner_id) VALUES
       (101, '{"en":"Travel notebook"}', '{"en":"travel-notebook","fr":"carnet-de-voyage"}', '${bruno.user.id}'),
       (102, '{"en":"Recipes"}', '{"en":"recipes","fr":"recettes"}', '${lea.user.id}')`
  )
  // The refusal a write out of Léa's reach gets: an edit of Bruno's notebook
  const outOfReach = await request.patch('/api/tables/articles/records/101', {
    data: { fields: { title: 'Notebook' } },
  })
  expect(outOfReach.status()).toBe(404)

  // WHEN: Léa files an article whose French slug Bruno's notebook holds
  const hidden = await request.post('/api/tables/articles/records', {
    data: {
      fields: { title: 'Notebook', slug: { fr: 'carnet-de-voyage' }, owner_id: lea.user.id },
    },
  })
  // THEN: the same refusal, body for body — no conflict, no field named — and nothing stored
  expect(hidden.status()).toBe(404)
  expect(await hidden.json()).toEqual(await outOfReach.json())
  expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)
  expect(await articleCount(executeQuery)).toBe(2)

  // WHEN (control): she files one whose French slug her own recipes hold
  const visible = await request.post('/api/tables/articles/records', {
    data: { fields: { title: 'More recipes', slug: { fr: 'recettes' }, owner_id: lea.user.id } },
  })
  // THEN: the conflict, naming the field and the language
  await expectFrenchSlugConflict(visible)
}

/** API-I18N-RECORD-CONTENT-030: one clash in a batch stores none of it. */
async function expectBatchAllOrNothing(
  request: APIRequestContext,
  executeQuery: Query
): Promise<void> {
  // GIVEN: the terrace article, its French slug "terrasse"
  await createArticle(request, {
    title: { en: 'Our terrace', fr: 'Notre terrasse' },
    slug: { en: 'terrace', fr: 'terrasse' },
  })

  // WHEN: a batch of two is created, the second taking "terrasse" in French
  const batch = await request.post('/api/tables/articles/records/batch', {
    data: {
      records: [
        { fields: { title: 'Sunday brunch', slug: { en: 'brunch', fr: 'brunch' } } },
        { fields: { title: 'Garden', slug: { en: 'garden', fr: 'terrasse' } } },
      ],
    },
  })
  // THEN: 409, and the brunch article was not stored either
  expect(batch.status(), await batch.text()).toBe(409)
  expect((await batch.json()).code).toBe('CONFLICT')
  expect(await articleCount(executeQuery)).toBe(1)

  // WHEN (control): the same batch, the garden's French slug its own
  const accepted = await request.post('/api/tables/articles/records/batch', {
    data: {
      records: [
        { fields: { title: 'Sunday brunch', slug: { en: 'brunch', fr: 'brunch' } } },
        { fields: { title: 'Garden', slug: { en: 'garden', fr: 'jardin' } } },
      ],
    },
  })
  // THEN: both are stored
  expect(accepted.ok(), await accepted.text()).toBe(true)
  expect(await articleCount(executeQuery)).toBe(3)
}

/** API-I18N-RECORD-CONTENT-031: the trash frees a value, and a restore over it is a 409 naming the language. */
async function expectTrashFreesAndRestoreConflicts(
  request: APIRequestContext,
  executeQuery: Query
): Promise<void> {
  // GIVEN: last January's king cake article, now in the trash
  const old = await createArticle(request, {
    title: { en: "King's cake", fr: 'Galette des rois' },
    slug: { en: 'kings-cake', fr: 'galette-des-rois' },
  })
  expect((await request.delete(`/api/tables/articles/records/${old}`)).status()).toBe(204)

  // WHEN: this year's article takes its French slug
  const current = await createArticle(request, {
    title: 'Galette 2027',
    slug: { en: 'galette-2027', fr: 'galette-des-rois' },
  })
  // THEN: it is accepted — the trash holds the value for no one
  expect(await storedSlug(executeQuery, current)).toEqual({
    en: 'galette-2027',
    fr: 'galette-des-rois',
  })

  // WHEN: last year's article is restored
  const restore = await request.post(`/api/tables/articles/records/${old}/restore`, {})
  // THEN: 409, naming the field and the language, and it stays in the trash
  expect(restore.status(), await restore.text()).toBe(409)
  const body = (await restore.json()) as { code: string; message: string }
  expect(body.code).toBe('CONFLICT')
  expect(body.message).toContain('slug (fr)')
  expect(body.message).not.toContain('galette-des-rois')
  const trashed = await executeQuery(`SELECT deleted_at FROM articles WHERE id = $1`, [Number(old)])
  expect(trashed.rows[0]?.deleted_at).not.toBeNull()

  // WHEN (control): this year's article moves to another French slug, and the restore is tried again
  const moved = await request.patch(`/api/tables/articles/records/${current}`, {
    data: { fields: { slug: { fr: 'galette-2027' } } },
  })
  expect(moved.status(), await moved.text()).toBe(200)
  // THEN: the restore goes through
  const restored = await request.post(`/api/tables/articles/records/${old}/restore`, {})
  expect(restored.status(), await restored.text()).toBe(200)
}

test.describe('US-I18N-RECORD-CONTENT-003: Write per language through the API', () => {
  test(
    'API-I18N-RECORD-CONTENT-008: a plain string writes the active language: a create stores the default language, an update with ?lang=fr adds French and keeps English',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      // GIVEN: a signed-in member of the catalogue
      await bootAsMember(startServerWithSchema, createAuthenticatedUser)
      // WHEN: a product is created with a plain name, then updated with a plain French name
      // THEN: the stored map holds English, then English and French
      await expectPlainStringWritesActiveLanguage(request, executeQuery)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-009: an object merges by language, replacing the languages it names, keeping the others, and removing one set to null',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      // GIVEN: a signed-in member and a shirt named in English and French
      await bootAsMember(startServerWithSchema, createAuthenticatedUser)
      // WHEN: an object rewrites French and adds German, then sets German to null
      // THEN: English is kept throughout, French replaced, German added then removed
      await expectObjectMergesByLanguage(request, executeQuery)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-010: an object naming an undeclared language, or holding a non-string value, is answered 400 naming the field, and nothing is written',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      // GIVEN: a signed-in member and trousers named in English
      await bootAsMember(startServerWithSchema, createAuthenticatedUser)
      // WHEN: an update names Italian, then holds a number for French
      // THEN: both are 400 naming the field, and the stored name is unchanged
      await expectBadMapsRefused(request, executeQuery)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-011: an empty string removes that language from the map',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      // GIVEN: a signed-in member and a scarf named in three languages
      await bootAsMember(startServerWithSchema, createAuthenticatedUser)
      // WHEN: German is emptied by object, French by a plain string with ?lang=fr
      // THEN: only English remains in the map
      await expectEmptyStringRemoves(request, executeQuery)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-012: on a required translatable field, a create with no default-language value is 400, and one with only that value is accepted',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      // GIVEN: a signed-in member and a required translatable name
      await bootAsMember(startServerWithSchema, createAuthenticatedUser)
      // WHEN: a product is created with a French name only, then with an English name only
      // THEN: the first is 400 and writes nothing, the second is stored
      await expectRequiredMeansDefaultLanguage(request, executeQuery)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-013: an import record carrying name fills the default language and one carrying name.fr fills French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      // GIVEN: a signed-in member
      await bootAsMember(startServerWithSchema, createAuthenticatedUser)
      // WHEN: two products are imported with name, name.fr and name.de columns
      // THEN: each column fills its language of the stored map
      await expectImportFillsPerLanguageColumns(request, executeQuery)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-027: on a unique translatable field, a create or update taking a value another record holds in the same language is answered 409 naming slug (fr) and writes nothing, while the same value in another language is accepted',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      // GIVEN: a signed-in member of the journal and the opening-hours article
      await bootJournal(startServerWithSchema, createAuthenticatedUser)
      // WHEN: another article takes its French slug, in French, then in English, then in French by update
      // THEN: both French takes are 409 naming slug (fr) and write nothing, the English take is stored
      await expectTakenInSameLanguageConflicts(request, executeQuery)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-028: a plain string written with ?lang=fr to a unique translatable field is compared with French values only, accepted where only an English value matches it',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      // GIVEN: a signed-in member, the dish of the day with "menu-du-jour" in French, and the specials
      await bootJournal(startServerWithSchema, createAuthenticatedUser)
      // WHEN: "menu-du-jour" is written to the specials as a plain string with ?lang=en, then ?lang=fr
      // THEN: the English write is stored, the French one is 409 naming slug (fr)
      await expectPlainStringComparedInActiveLanguage(request, executeQuery)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-029: a write taking a value held in that language by an article the member may not read answers the same 404 as a write out of her reach, and a reader still gets the 409',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, executeQuery }) => {
      // GIVEN: the journal where each member reads her own articles, Bruno's notebook and Léa's recipes
      await startServerWithSchema(journalApp({ ownRows: true }))
      // WHEN: Léa takes the notebook's French slug, then her own recipes' French slug
      // THEN: the first is the out-of-reach 404 body for body and stores nothing, the second the 409
      await expectHiddenHolderMasked(request, executeQuery, createAuthenticatedMember)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-030: a batch create one of whose records takes a value another article holds in the same language is answered 409 and stores none of the batch',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      // GIVEN: a signed-in member and the terrace article, "terrasse" in French
      await bootJournal(startServerWithSchema, createAuthenticatedUser)
      // WHEN: a batch of two is created, its second record taking "terrasse" in French
      // THEN: 409, and neither record is stored, while the corrected batch stores both
      await expectBatchAllOrNothing(request, executeQuery)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-031: a value held in a language only by an article in the trash can be taken again, and restoring that article is then answered 409 naming slug (fr), leaving it in the trash',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      // GIVEN: a signed-in member and last year's king cake article, in the trash
      await bootJournal(startServerWithSchema, createAuthenticatedUser)
      // WHEN: this year's article takes its French slug, then last year's is restored
      // THEN: the take is stored, the restore is 409 naming slug (fr), and goes through once the slug moves
      await expectTrashFreesAndRestoreConflicts(request, executeQuery)
    }
  )
})

test.describe('US-I18N-RECORD-CONTENT-003: Write per language — regression', () => {
  test(
    'API-I18N-RECORD-CONTENT-WRITE-REGRESSION: a catalogue is written per language through the API and an import',
    { tag: ['@regression', '@domain:internationalization'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      request,
      executeQuery,
    }) => {
      // GIVEN: one boot serves every catalogue step, written by one member;
      // each step writes its own SKUs.
      await startServerWithSchema(catalogueApp)
      await createAuthenticatedUser({
        email: 'ines@atelier-lin.example',
        password: 'Atelier-Lin-2026!',
      })

      await test.step('API-I18N-RECORD-CONTENT-008: a plain string writes the active language', async () => {
        await expectPlainStringWritesActiveLanguage(request, executeQuery)
      })

      await test.step('API-I18N-RECORD-CONTENT-009: an object merges by language', async () => {
        await expectObjectMergesByLanguage(request, executeQuery)
      })

      await test.step('API-I18N-RECORD-CONTENT-010: a bad map is a 400', async () => {
        await expectBadMapsRefused(request, executeQuery)
      })

      await test.step('API-I18N-RECORD-CONTENT-011: an empty string removes the language', async () => {
        await expectEmptyStringRemoves(request, executeQuery)
      })

      await test.step('API-I18N-RECORD-CONTENT-012: required asks for the default language', async () => {
        await expectRequiredMeansDefaultLanguage(request, executeQuery)
      })

      await test.step('API-I18N-RECORD-CONTENT-013: an import fills each language column', async () => {
        await expectImportFillsPerLanguageColumns(request, executeQuery)
      })

      // The journal's steps each reboot on a fresh database: they count articles.
      const fresh: Boot = (config, options) =>
        startServerWithSchema(config, { ...options, freshDatabase: true })

      await test.step('API-I18N-RECORD-CONTENT-027: a value taken in the same language is a 409 naming slug (fr)', async () => {
        await bootJournal(fresh, createAuthenticatedUser)
        await expectTakenInSameLanguageConflicts(request, executeQuery)
      })

      await test.step('API-I18N-RECORD-CONTENT-028: a plain string is compared in its active language', async () => {
        await bootJournal(fresh, createAuthenticatedUser)
        await expectPlainStringComparedInActiveLanguage(request, executeQuery)
      })

      await test.step('API-I18N-RECORD-CONTENT-029: a value held by an unreadable article answers the 404', async () => {
        await fresh(journalApp({ ownRows: true }))
        await expectHiddenHolderMasked(request, executeQuery, createAuthenticatedMember)
      })

      await test.step('API-I18N-RECORD-CONTENT-030: one clash in a batch stores none of it', async () => {
        await bootJournal(fresh, createAuthenticatedUser)
        await expectBatchAllOrNothing(request, executeQuery)
      })

      await test.step('API-I18N-RECORD-CONTENT-031: the trash frees a value, and a restore over it is a 409', async () => {
        await bootJournal(fresh, createAuthenticatedUser)
        await expectTrashFreesAndRestoreConflicts(request, executeQuery)
      })
    }
  )
})
