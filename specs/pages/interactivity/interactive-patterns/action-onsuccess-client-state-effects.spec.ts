/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { Page, Request } from '@playwright/test'

/**
 * E2E Tests for a fetch action's onSuccess CLIENT-STATE effects — a persistent status badge, and a
 * refresh of what the write changed, both written as config.
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/interactive-patterns.md
 *   → US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-EFFECTS
 * Schema: src/domain/models/app/pages/components/action.ts
 *   → FetchActionSchema.onSuccess (`status`, `reload`, `navigate`)
 *
 * What this proves (the generic capabilities, on a PLAIN app — no admin):
 *   3a STATUS — a button fetch action whose `onSuccess.status` writes a PERSISTENT
 *      inline `role="status"` region (distinct from a transient toast): the
 *      "Export généré" badge that confirms the action completed and STAYS on screen.
 *   3b REFRESH — a write redraws the server-rendered region a confirm-gated button
 *      sits in, and the button still opens its dialog; a region holding an open
 *      confirmation waits for it to close. (A sibling element reading what a write
 *      changed is refreshed by the write itself, with no key: the write-refresh
 *      specs hold it.)
 *   3a STATUS (download composition) — a `mode: download` button whose `onSuccess.status`
 *      ALSO writes the persistent `role="status"` region: the native download AND the
 *      "Export généré" badge must both fire from one click (the GDPR export card needs a
 *      `mon-compte.json` download AND a lasting status badge).
 *   3c RESPONSE FIELDS — `status.message` interpolates `$response.<field>`, a DOT PATH
 *      into the JSON body the action's own request returned, so a value the SERVER
 *      produced can be shown once, where the operator is looking. Everything else on a
 *      fetch action is write-only or leaves the page: `$record.` carries values INTO the
 *      request, and `redirectKey` reads a body field only in order to navigate away from
 *      it. The minting case is the shape of it — `POST /api/admin/design-system/shares`
 *      emits its share token exactly once, and this is where a console built from config puts it.
 *
 *      Three criteria, because there are three failure modes: a path that resolves
 *      (-005), a value that must be written as TEXT rather than parsed as markup (-006,
 *      the S2 case — the region is filled with a text node, so no second sanitiser is
 *      introduced), and a path the body does not carry, which must resolve to the empty
 *      string rather than print its own name (-007).
 *
 * `applyFetchSuccessEffects` (`src/presentation/islands/runtime/action-executor.ts`) runs for the
 * default `fetch` mode (001) and for `mode: download` (004) alike, and is handed the response body
 * (005-007).
 */

/** Matches a records-list GET (the export GET + the grid reads). */
const NOTES_LIST_PATTERN = /\/api\/tables\/notes\/records(\?|$)/

/** One seeded note so each grid loads a non-empty baseline (exactly one row). */
const SEED_ONE_NOTE = ["INSERT INTO notes (text) VALUES ('Existing note')"]

/**
 * A PLAIN app (no auth) whose pages each isolate ONE onSuccess effect:
 *  - /status          — a button whose onSuccess writes a persistent status region;
 *  - /refresh-confirm — an add button whose write redraws a confirm-gated region.
 */
const actionEffectsApp = {
  name: 'action-success-effects-app',
  tables: [
    {
      name: 'notes',
      fields: [{ name: 'text', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    // 3a — STATUS region populated on success.
    {
      id: 'status',
      name: 'status',
      path: '/status',
      meta: { lang: 'fr-FR', title: 'Statut', description: 'Statut' },
      components: [
        {
          type: 'button',
          content: "Générer l'export",
          props: { id: 'export-btn' },
          action: {
            type: 'fetch',
            method: 'GET',
            url: '/api/tables/notes/records',
            onSuccess: {
              type: 'toast',
              variant: 'success',
              message: 'Export terminé',
              // The persistent inline status region (distinct from the transient toast).
              status: { target: 'export-status', message: 'Export généré' },
            },
          },
        },
        // The reserved status-region target the onSuccess.status fills + promotes to
        // role="status". Empty until the action succeeds.
        {
          type: 'text',
          element: 'p',
          props: { id: 'export-status', 'data-testid': 'export-status' },
          content: '',
        },
      ],
    },
    // 3a (composition) — a mode: download button whose onSuccess ALSO writes a
    // persistent status region. The native download and the status badge must
    // BOTH fire from the one click (the GDPR export card: a `mon-compte.json`
    // download + an "Export généré" badge).
    {
      id: 'download-status',
      name: 'download-status',
      path: '/download-status',
      meta: { lang: 'fr-FR', title: 'Téléchargement', description: 'Téléchargement' },
      components: [
        {
          type: 'button',
          content: "Télécharger l'export",
          props: { id: 'download-btn' },
          action: {
            type: 'fetch',
            mode: 'download',
            url: '/api/tables/notes/records',
            filename: 'export.json',
            onSuccess: {
              type: 'toast',
              variant: 'success',
              message: 'Export terminé',
              // The persistent inline status region — must fire on a download too.
              status: { target: 'download-status-region', message: 'Export généré' },
            },
          },
        },
        {
          type: 'text',
          element: 'p',
          props: { id: 'download-status-region', 'data-testid': 'download-status-region' },
          content: '',
        },
      ],
    },
    // 3e — A REFRESHED REGION'S NODES MUST STILL BE WIRED.
    //
    // The region refresh replaces a server-rendered subtree with freshly
    // rendered markup. The markup carries every `data-*` the renderer emits —
    // but the client runtime binds by `querySelectorAll(...).forEach(el =>
    // el.addEventListener(...))` at `DOMContentLoaded` (`client.ts`), so a node that arrives AFTER
    // that pass has the attributes and must be given its listeners too.
    //
    // A confirm gate is the sharpest case: without them the button still carries its
    // `data-confirm-config`, still looks armed, and clicking it does nothing at all. A destructive
    // control that silently stops asking is worse than one that visibly breaks.
    {
      id: 'refresh-confirm',
      name: 'refresh-confirm',
      path: '/refresh-confirm',
      meta: { lang: 'fr-FR', title: 'Refresh confirm', description: 'Refresh confirm' },
      components: [
        {
          type: 'button',
          content: 'Ajouter une fiche gardée',
          props: { id: 'add-guarded-btn' },
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/tables/notes/records',
            body: { text: 'Fiche gardée' },
            onSuccess: {
              type: 'toast',
              variant: 'success',
              message: 'Fiche ajoutée',
            },
          },
        },
        {
          type: 'container',
          props: { id: 'guarded-cards' },
          dataSource: {
            system: { endpoint: '/api/tables/notes/records', rowsKey: 'records', idKey: 'id' },
          },
          children: [
            {
              type: 'text',
              element: 'p',
              props: { 'data-testid': 'note-card-guarded' },
              content: 'Fiche $record.id',
            },
            {
              type: 'button',
              content: 'Supprimer',
              props: { 'data-testid': 'guarded-delete' },
              action: {
                type: 'fetch',
                method: 'DELETE',
                url: '/api/tables/notes/records/$record.id',
              },
              confirm: {
                title: 'Supprimer cette fiche ?',
                message: 'Cette action est définitive.',
                confirmLabel: 'Supprimer',
                cancelLabel: 'Garder',
              },
            },
          ],
        },
      ],
    },
    // 3c — RENDER A FIELD OF WHAT CAME BACK.
    //
    // `$response.<field>` is a DOT PATH into the JSON body this action's own
    // request returned. `POST /api/tables/notes/records` answers 201 with the
    // created record at the TOP level — `{ id, fields: { … } }`, per
    // `createRecordResponseSchema` — so `$response.fields.text` addresses the
    // value the button itself submitted, which is what makes the expectation
    // below a fixed string rather than a generated id.
    //
    // Three buttons, three regions, because the three criteria are three
    // different failure modes: a path that resolves, a value that must not be
    // parsed as markup, and a path that does not resolve.
    {
      id: 'response-fields',
      name: 'response-fields',
      path: '/response-fields',
      meta: { lang: 'fr-FR', title: 'Réponse', description: 'Réponse' },
      components: [
        // -005: a resolving path.
        {
          type: 'button',
          content: 'Créer une note partagée',
          props: { id: 'resp-value-btn' },
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/tables/notes/records',
            body: { text: 'Note partagée' },
            onSuccess: {
              type: 'toast',
              variant: 'success',
              message: 'Note ajoutée',
              status: { target: 'resp-value', message: 'Créée : $response.fields.text' },
            },
          },
        },
        {
          type: 'text',
          element: 'p',
          props: { id: 'resp-value', 'data-testid': 'resp-value' },
          content: '',
        },
        // -006: the SAME path, over a value that is markup. The region must show
        // the characters, not obey them.
        {
          type: 'button',
          content: 'Créer une note balisée',
          props: { id: 'resp-markup-btn' },
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/tables/notes/records',
            body: { text: '<b>gras</b>' },
            onSuccess: {
              type: 'toast',
              variant: 'success',
              message: 'Note ajoutée',
              status: { target: 'resp-markup', message: 'Créée : $response.fields.text' },
            },
          },
        },
        {
          type: 'text',
          element: 'p',
          props: { id: 'resp-markup', 'data-testid': 'resp-markup' },
          content: '',
        },
        // -007: one message carrying BOTH an absent path and a present one. The
        // present half is the control: without it, an empty region would be
        // indistinguishable from interpolation never having run at all.
        {
          type: 'button',
          content: 'Créer une note témoin',
          props: { id: 'resp-missing-btn' },
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/tables/notes/records',
            body: { text: 'Note témoin' },
            onSuccess: {
              type: 'toast',
              variant: 'success',
              message: 'Note ajoutée',
              // Both halves are BRACKETED so the empty resolution is visible in
              // a whitespace-normalised assertion: `toHaveText` collapses runs
              // of spaces, so `Lien : $response.token |` and `Lien : |` would
              // compare equal and the criterion would pass on either.
              status: {
                target: 'resp-missing',
                message: 'Lien:[$response.token] Note:[$response.fields.text]',
              },
            },
          },
        },
        {
          type: 'text',
          element: 'p',
          props: { id: 'resp-missing', 'data-testid': 'resp-missing' },
          content: '',
        },
      ],
    },
    // 3d RELOAD — the effect a write's own refresh cannot express: a value the
    // SERVER read before composing a byte is no element's read, so it cannot be
    // refreshed by the page that changes it. Three buttons: the one that reloads, the sibling that
    // does not (the control for "did anything navigate at all"), and the one
    // whose request FAILS (the control for "did it reload for the right reason").
    {
      id: 'reload',
      name: 'reload',
      path: '/reload',
      meta: { lang: 'fr-FR', title: 'Recomposition', description: 'Recomposition' },
      components: [
        {
          type: 'button',
          content: 'Enregistrer la langue',
          props: { id: 'reload-btn' },
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/tables/notes/records',
            body: { text: 'langue' },
            onSuccess: {
              type: 'toast',
              variant: 'success',
              message: 'Langue enregistrée',
              reload: true,
            },
          },
        },
        {
          // CONTROL: same action, same endpoint, no `reload`.
          type: 'button',
          content: 'Enregistrer le surnom',
          props: { id: 'no-reload-btn' },
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/tables/notes/records',
            body: { text: 'surnom' },
            onSuccess: { type: 'toast', variant: 'success', message: 'Surnom enregistré' },
          },
        },
        {
          // CONTROL: a request that CANNOT succeed (no such table), declaring
          // the same `reload`. An implementation reading the key off the config
          // rather than out of the success branch reloads here too, and a reader
          // then watches the page throw away the error they were meant to read.
          type: 'button',
          content: 'Enregistrer vers nulle part',
          props: { id: 'reload-fails-btn' },
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/tables/no-such-table/records',
            body: { text: 'perdu' },
            onSuccess: { type: 'toast', variant: 'success', message: 'Jamais vu', reload: true },
            onError: {
              type: 'toast',
              variant: 'destructive',
              message: 'Échec de l’enregistrement',
            },
          },
        },
      ],
    },
    // 3a — a STATUS target that hides itself while it has nothing to say.
    //
    // The same effect as `/status`, on the shape authors actually write: a
    // runtime-filled region declaring `empty:hidden`, nested inside a container
    // so it is a positional child (which is what reaches the contentless
    // placeholder branch of `buildElementProps`). `/status` cannot cover this —
    // its target declares no display utility at all, so it is the population
    // that is SUPPOSED to receive the placeholder.
    {
      id: 'empty-hidden-status',
      name: 'empty-hidden-status',
      path: '/empty-hidden-status',
      meta: { lang: 'fr-FR', title: 'Statut masqué', description: 'Statut masqué' },
      components: [
        {
          type: 'container',
          props: { id: 'save-card', className: 'flex flex-col gap-2' },
          children: [
            {
              type: 'button',
              content: 'Enregistrer le profil',
              props: { id: 'save-profile-btn' },
              action: {
                type: 'fetch',
                method: 'POST',
                url: '/api/tables/notes/records',
                body: { text: 'profil' },
                onSuccess: {
                  type: 'toast',
                  variant: 'success',
                  message: 'Profil enregistré',
                  status: { target: 'save-status', message: 'Profil enregistré' },
                },
              },
            },
            {
              // The target: no authored content, and a declared display that
              // removes it from the layout until the write answers.
              type: 'text',
              element: 'span',
              props: {
                id: 'save-status',
                'data-testid': 'save-status',
                className: 'text-sm empty:hidden',
              },
              content: '',
            },
            {
              // CONTROL — the SAME contentless runtime-filled shape, declaring NO
              // display utility. It must stay visible throughout: it is the
              // population the placeholder exists for, and without it "hidden
              // before the click" would also pass on an engine that hid every
              // empty element, or drew nothing at all.
              type: 'text',
              element: 'span',
              props: { id: 'plain-status', 'data-testid': 'plain-status', className: 'text-sm' },
              content: '',
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * Count the SERVER's document reads of one path.
 *
 * `reload` claims the server recomposes the document, so the server's own
 * second read is the thing that claim predicts — and the only observation that
 * separates a recompose from a client-side repaint. Collects URLs rather than
 * incrementing a counter so the helper needs no reassignment.
 */
function countDocumentLoads(page: Page, pathname: string): () => number {
  const loads: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() !== 'document') return
    if (new URL(request.url()).pathname === pathname) loads.push(request.url())
  })
  return () => loads.length
}

/**
 * Count the reads of `pathname` the page itself makes, from now on: a page
 * drawn again in place (`reload: true`, DEC-1667) reads itself by script, with
 * no document load.
 */
function countPageReads(page: Page, pathname: string): () => number {
  const reads: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() !== 'fetch') return
    if (new URL(request.url()).pathname === pathname) reads.push(request.url())
  })
  return () => reads.length
}

/**
 * A one-button settings page whose `fetch` action is `action` — the shape every
 * refusal below boots, so each one differs from an accepted config by the keys
 * under test alone.
 */
const oneButtonApp = (action: Record<string, unknown>) => ({
  name: 'invoice-desk',
  pages: [
    {
      name: 'invoices',
      path: '/invoices',
      meta: { lang: 'en-GB', title: 'Invoices', description: 'Open invoices' },
      components: [
        { type: 'text', props: { id: 'save-indicator' } },
        { type: 'button', content: 'Create the invoice', action: { type: 'fetch', ...action } },
      ],
    },
  ],
})

// ── A FAILURE SAID WHERE IT WAS ASKED FOR (-020 .. -023) ─────────────────────
//
// `onError.status` is the failure twin of `onSuccess.status`: a refused request
// writes its message into a named element and makes it a `role="alert"` region,
// INSTEAD of the error toast, which leaves with the reader's attention. The
// shape is a settings row — an export that could not be prepared is said under
// the button that asked for it, with a Retry, and stays there until the reader
// acts.
//
// The failure is injected at the browser (`page.route`), so the server stays
// real and the second press reaches it: a Retry that resent nothing would leave
// the alert in place, and one that sent a different request would not reach
// the export route the test lets through.

/** The export route the inline-error page calls, and the one each test refuses first. */
const EXPORT_ROUTE = '**/api/tables/notes/records'

/** What the refused export says, under the button. */
const EXPORT_FAILED = 'Couldn’t prepare your export. Nothing was sent.'

/** What the confirm gate in front of the export asks. */
const EXPORT_CONFIRM = 'Prepare the export now?'

/**
 * A settings-like page: an export behind a confirm whose failure is said inline
 * with a Retry, a download whose failure is said inline, and an archive whose
 * failure is said inline with NO Retry — the control for the button `-020`
 * says is absent.
 */
const inlineErrorApp = {
  name: 'notes-export-desk',
  tables: [
    {
      name: 'notes',
      fields: [{ name: 'text', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'export',
      path: '/export',
      meta: { lang: 'en-GB', title: 'Export', description: 'Export your notes' },
      components: [
        {
          type: 'button',
          content: 'Prepare export',
          confirm: EXPORT_CONFIRM,
          props: { id: 'export-btn' },
          action: {
            type: 'fetch',
            method: 'GET',
            url: '/api/tables/notes/records',
            onSuccess: {
              type: 'toast',
              variant: 'success',
              message: 'Export ready',
              status: { target: 'export-line', message: 'Export generated' },
            },
            onError: {
              status: { target: 'export-line', message: EXPORT_FAILED, retryLabel: 'Retry' },
            },
          },
        },
        { type: 'text', element: 'p', props: { id: 'export-line' }, content: '' },
        {
          type: 'button',
          content: 'Archive notes',
          props: { id: 'archive-btn' },
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/tables/notes/records',
            body: { text: 'Archived' },
            onError: { status: { target: 'archive-line', message: 'Couldn’t archive the notes.' } },
          },
        },
        { type: 'text', element: 'p', props: { id: 'archive-line' }, content: '' },
        {
          type: 'button',
          content: 'Download notes',
          props: { id: 'download-notes-btn' },
          action: {
            type: 'fetch',
            mode: 'download',
            url: '/api/tables/notes/records',
            filename: 'notes.json',
            onError: {
              status: {
                target: 'download-line',
                message: 'Couldn’t download your notes.',
                retryLabel: 'Retry',
              },
            },
          },
        },
        { type: 'text', element: 'p', props: { id: 'download-line' }, content: '' },
      ],
    },
  ],
}

/** Every toast the page raised, by the toaster's own item. */
const anyToast = (page: Page) => page.locator('[data-toast]')

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-EFFECTS: fetch onSuccess client-state effects (status region, reload, leaving the page)', () => {
  test(
    'APP-PAGES-INTERACTIVE-ACTION-EFFECTS-001: onSuccess.status writes a persistent role="status" region on success (distinct from the toast)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button whose fetch action declares an onSuccess.status target
      await startServerWithSchema(actionEffectsApp)
      await page.goto('/status')

      // Before the action, no status region with the message exists.
      await expect(page.getByRole('status', { name: 'Export généré' })).toHaveCount(0)

      const exportReq = page.waitForRequest(
        (req) => NOTES_LIST_PATTERN.test(req.url()) && req.method() === 'GET'
      )

      // WHEN: the export action succeeds
      await page.getByRole('button', { name: "Générer l'export" }).click()
      await exportReq

      // THEN: the reserved target is promoted to a persistent role="status" region
      // carrying the configured status message.
      await expect(page.getByRole('status', { name: 'Export généré' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-EFFECTS-004: a mode: download action runs onSuccess.status too — the native download AND the persistent role="status" badge both fire from one click',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button whose fetch action is mode: download AND declares an
      // onSuccess.status target (the GDPR export card: a native file download +
      // a lasting "Export généré" badge)
      await startServerWithSchema(actionEffectsApp)
      await page.goto('/download-status')

      // Before the action, no status region with the message exists.
      await expect(page.getByRole('status', { name: 'Export généré' })).toHaveCount(0)

      const exportReq = page.waitForRequest(
        (req) => NOTES_LIST_PATTERN.test(req.url()) && req.method() === 'GET'
      )
      const download = page.waitForEvent('download')

      // WHEN: the download action succeeds
      await page.getByRole('button', { name: "Télécharger l'export" }).click()
      await exportReq

      // THEN: the native file download fires (mode: download works — proving the
      // button dispatched through the shared runtime)...
      const file = await download
      expect(file.suggestedFilename()).toBe('export.json')

      // ...AND the persistent status region is populated from the SAME click.
      await expect(page.getByRole('status', { name: 'Export généré' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-EFFECTS-005: onSuccess.status.message renders a $response.<field> dot path from the body the action returned',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button whose status message quotes a field of its own response
      await startServerWithSchema(actionEffectsApp)
      await page.goto('/response-fields')

      // Before the action the region is empty — nothing below can pass on a
      // message that was already on the page.
      await expect(page.getByTestId('resp-value')).toHaveText('')

      const created = page.waitForRequest(
        (req) => NOTES_LIST_PATTERN.test(req.url()) && req.method() === 'POST'
      )

      // WHEN: the create succeeds
      await page.getByRole('button', { name: 'Créer une note partagée' }).click()
      await created

      // THEN: the region carries the VALUE the response came back with, not the
      // token that addressed it.
      await expect(page.getByTestId('resp-value')).toHaveText('Créée : Note partagée')

      // AND: the ACCESSIBLE NAME is the interpolated message too. The region's
      // name comes from the `aria-label` the same write sets, so interpolating only the text node
      // would read the raw token aloud.
      await expect(page.getByRole('status', { name: 'Créée : Note partagée' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-EFFECTS-006: a $response.<field> value carrying markup is written as text, not parsed as HTML',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a record whose own text field IS markup — the body is a server
      // response being placed in the DOM, which is the S2 case
      await startServerWithSchema(actionEffectsApp)
      await page.goto('/response-fields')
      await expect(page.getByTestId('resp-markup')).toHaveText('')

      const created = page.waitForRequest(
        (req) => NOTES_LIST_PATTERN.test(req.url()) && req.method() === 'POST'
      )

      // WHEN: the create succeeds and its value is interpolated
      await page.getByRole('button', { name: 'Créer une note balisée' }).click()
      await created

      // THEN — THE POSITIVE HALF FIRST: the region is populated, and populated
      // with the characters. Asserted before the negative below, because an
      // empty region carries no `<b>` either and would pass it for free.
      await expect(page.getByTestId('resp-markup')).toHaveText('Créée : <b>gras</b>')

      // AND: nothing was parsed. The value reaches the DOM as a text node, so
      // there is no element to find — never a sanitiser's opinion about which
      // tags are safe, just a value that was never markup to begin with.
      await expect(
        page.getByTestId('resp-markup').locator('b'),
        'the response value was parsed as HTML rather than written as text'
      ).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-EFFECTS-007: a $response.<field> path the body does not carry resolves to the empty string, never the literal token',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: one message carrying an absent path AND a present one
      await startServerWithSchema(actionEffectsApp)
      await page.goto('/response-fields')
      await expect(page.getByTestId('resp-missing')).toHaveText('')

      const created = page.waitForRequest(
        (req) => NOTES_LIST_PATTERN.test(req.url()) && req.method() === 'POST'
      )

      // WHEN: the create succeeds — the body carries `fields.text` and no `token`
      await page.getByRole('button', { name: 'Créer une note témoin' }).click()
      await created

      // THE CONTROL: the PRESENT half resolved. Without it an empty region would
      // be indistinguishable from interpolation never having run, and "the
      // absent path rendered nothing" would be true of a feature that does
      // nothing at all.
      await expect(
        page.getByTestId('resp-missing'),
        'neither path resolved, so this criterion says nothing about the absent one'
      ).toContainText('Note:[Note témoin]')

      // THEN: the absent path left the empty string exactly where it stood — the
      // surrounding literal text is untouched and the brackets close on nothing.
      await expect(page.getByTestId('resp-missing')).toHaveText('Lien:[] Note:[Note témoin]')

      // AND: it did not fall back to printing its own name. A literal
      // `$response.token` on screen reads as a value to anyone who did not write
      // the config — the same rule a form's `$record.<column>` already follows.
      await expect(page.getByTestId('resp-missing')).not.toContainText('$response')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-EFFECTS-009: a confirm-gated button inside a refreshed region still opens its dialog',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: one seeded note, listed by a bound container whose row carries a
      // destructive button behind a confirm gate
      await startServerWithSchema(actionEffectsApp)
      await executeQuery(SEED_ONE_NOTE)
      await page.goto('/refresh-confirm')
      await expect(page.getByTestId('guarded-delete')).toHaveCount(1)

      const dialog = page.getByRole('alertdialog', { name: /supprimer cette fiche/i })

      // THE CONTROL, BEFORE ANY REFRESH: the gate works on the server-rendered
      // node. Without it a dialog that never opens proves nothing about the
      // refresh — it would be equally consistent with a confirm gate that has
      // never worked on a bound row at all.
      await page.getByTestId('guarded-delete').first().click()
      await expect(dialog, 'the confirm gate does not work before any refresh').toBeVisible()
      await dialog.getByRole('button', { name: 'Garder' }).click()
      await expect(dialog).toHaveCount(0)

      // WHEN: a sibling action refreshes the region, replacing those nodes
      const created = page.waitForResponse(
        (res) => NOTES_LIST_PATTERN.test(res.url()) && res.request().method() === 'POST'
      )
      await page.getByRole('button', { name: 'Ajouter une fiche gardée' }).click()
      expect((await created).status()).toBe(201)
      await expect(page.getByTestId('guarded-delete')).toHaveCount(2)

      // THEN: the gate still works on the nodes that arrived with the refresh.
      // A swapped button with its `data-confirm-config` and no listener would do nothing on a
      // click.
      await page.getByTestId('guarded-delete').first().click()
      await expect(
        dialog,
        'a confirm-gated button swapped in by a refresh no longer opens its dialog'
      ).toBeVisible()
    }
  )

  // ==========================================================================
  // RELOAD (-010, -011)
  //
  // The onSuccess effect a write's own refresh cannot stand in for: a value the
  // SERVER read before composing a byte (the page's own language, the
  // operator's name in the chrome) is no element's read, so it cannot be
  // refreshed by the page that changes it. The write lands, the toast says so, and the page keeps
  // showing what it was composed with.
  //
  // Both criteria observe the SERVER's second read of the page rather than any
  // client-side symptom, because "the server recomposes it" is what the key
  // claims and nothing in the browser distinguishes a recompose from a repaint.
  //
  // Not specced here: "a `reload: true` response does not show its toast". A reload destroys the
  // toast by construction, so the assertion would hold on any implementation that reloads at all.
  // `status`, the same-page effect that CAN be refused, is refused beside `reload` when the config
  // is read.
  // ==========================================================================

  test(
    'APP-PAGES-INTERACTIVE-ACTION-EFFECTS-010: onSuccess.reload makes the server recompose the page, and a sibling action without it does not',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: two buttons differing only in `reload`
      await startServerWithSchema(actionEffectsApp)
      const documentLoads = countDocumentLoads(page, '/reload')
      const pageReads = countPageReads(page, '/reload')
      await page.goto('/reload')
      expect(documentLoads()).toBe(1)

      // WHEN: the operator fires the action that declares NO reload
      await page.getByRole('button', { name: 'Enregistrer le surnom' }).click()
      await expect(page.getByText('Surnom enregistré')).toBeVisible()

      // THEN: nothing is re-read. The control runs FIRST, so a stray navigation
      // cannot be mistaken for the effect under test.
      expect(documentLoads()).toBe(1)
      expect(pageReads()).toBe(0)

      // WHEN: they fire the one that declares `reload: true`
      await page.getByRole('button', { name: 'Enregistrer la langue' }).click()

      // THEN: the browser re-requests the page and the SERVER composes it again,
      // drawn in place with no document loaded (DEC-1667)
      await expect.poll(pageReads, { timeout: 10_000 }).toBe(1)
      expect(documentLoads()).toBe(1)
      await expect(page.getByRole('button', { name: 'Enregistrer la langue' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-EFFECTS-011: a failed request does not reload the page, so the error stays readable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an action declaring `reload: true` whose endpoint cannot succeed
      await startServerWithSchema(actionEffectsApp)
      const documentLoads = countDocumentLoads(page, '/reload')
      await page.goto('/reload')

      // WHEN: the operator fires it and the request fails
      await page.getByRole('button', { name: 'Enregistrer vers nulle part' }).click()

      // THEN: the error is on screen. This is the positive control: without it a
      // page that never reloads passes for the wrong reason — including one
      // where the click did nothing at all.
      await expect(
        page.getByText('Échec de l’enregistrement'),
        'the failing action produced no error toast, so the reload below proves nothing'
      ).toBeVisible()

      // AND: the page was NOT re-read. `reload` belongs to the SUCCESS branch;
      // an implementation reading it off the config object instead would
      // recompose here and throw away the very message the operator has to act
      // on. That is the failure this criterion exists for, and it is the one a
      // reload-on-success-only implementation cannot produce.
      expect(documentLoads()).toBe(1)
    }
  )

  // ==========================================================================
  // A STATUS TARGET THAT HIDES ITSELF UNTIL IT HAS SOMETHING TO SAY (-012)
  //
  // An author who knows a region is empty until an action answers writes
  // `empty:hidden` on it, so the box does not sit in the layout meanwhile. Two
  // things then have to hold, and only the pair is worth a spec:
  //
  //  1. it is genuinely NOT VISIBLE before the action answers, and
  //  2. it IS visible after.
  //
  // ─── WHY THIS IS NOT A STYLING DETAIL ──────────────────────────────────────
  //
  // Clause 1 is what makes a `toBeVisible()` barrier a barrier. A runtime-filled
  // element carries no authored `content`, so it reaches the contentless branch of
  // `buildElementProps`. A `display:inline-block` stamped INLINE there would beat the class: the
  // empty span would be "visible", and every `toBeVisible()` waiting on such a write would pass at
  // once against a span holding `""`.
  //
  // The guarantee is pinned here on a plain `text` child, where the engine lives.
  //
  // The CONTROL is the second span: same contentless runtime-filled shape,
  // no display utility, visible throughout. Without it clause 1 also passes on
  // an engine that hid every empty element — or drew nothing at all.
  // ==========================================================================

  test(
    'APP-PAGES-INTERACTIVE-ACTION-EFFECTS-012: a status target declaring empty:hidden is not visible before the action answers, and is visible after',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a runtime-filled status region declaring `empty:hidden`, beside a
      // contentless region declaring no display at all
      await startServerWithSchema(actionEffectsApp)
      await page.goto('/empty-hidden-status')

      const hiding = page.getByTestId('save-status')
      const control = page.getByTestId('plain-status')

      // THEN: the control is present and visible — the placeholder still does
      // its job for an element that asked for nothing.
      await expect(
        control,
        'the contentless control is not visible, so nothing below distinguishes the fix from an engine that draws no empty element'
      ).toBeVisible()

      // AND: the one that asked to disappear has disappeared. It is in the DOM —
      // `onSuccess.status` addresses it by id, so it must exist to be filled.
      await expect(hiding, 'the empty:hidden target is not in the document at all').toHaveCount(1)
      await expect(
        hiding,
        'an empty:hidden target is visible while empty, so a toBeVisible() barrier on it proves nothing'
      ).toBeHidden()

      // WHEN: the action succeeds and writes the region
      await page.getByRole('button', { name: 'Enregistrer le profil' }).click()

      // THEN: it becomes visible, because it now has something to say. This is
      // the clause that makes clause 1 safe to rely on: a barrier that never
      // lifts is as useless as one that never blocks.
      await expect(hiding).toBeVisible()
      await expect(hiding).toHaveText('Profil enregistré')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-EFFECTS-013: navigate is refused beside reload or status, and close beside reload, each naming both keys',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      const toast = { type: 'toast', message: 'Invoice created' }
      const create = { url: '/api/mock/invoices', method: 'POST' }

      // GIVEN/WHEN: a button that both leaves for the new invoice and reloads this page
      // THEN: refused — only one of the two could happen
      await expect(
        startServerWithSchema(
          oneButtonApp({
            ...create,
            onSuccess: { ...toast, reload: true, navigate: '/invoices/$response.id' },
          })
        )
      ).rejects.toThrow(/both 'reload' and 'navigate'/)

      // GIVEN/WHEN: a button that leaves while writing a status on the page it leaves
      // THEN: refused
      await expect(
        startServerWithSchema(
          oneButtonApp({
            ...create,
            onSuccess: {
              ...toast,
              navigate: '/invoices/$response.id',
              status: { target: 'save-indicator', message: 'Created' },
            },
          })
        )
      ).rejects.toThrow(/both 'navigate' and 'status'/)

      // GIVEN/WHEN: a button that closes its overlay and reloads the page it is on
      // THEN: refused
      await expect(
        startServerWithSchema(
          oneButtonApp({ ...create, onSuccess: { ...toast, reload: true, close: true } })
        )
      ).rejects.toThrow(/both 'reload' and 'close'/)

      // GIVEN/WHEN (control): the same button that only closes and moves on
      // THEN: it boots — the refusals above are about the pairings alone
      await startServerWithSchema(
        oneButtonApp({
          ...create,
          onSuccess: { ...toast, close: true, navigate: '/invoices/$response.id' },
        })
      )
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-EFFECTS-014: navigate is refused on a fetch action whose mode is navigate, download or oauth, naming the mode',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      const onSuccess = { type: 'toast', message: 'Done', navigate: '/invoices' }

      // GIVEN/WHEN: an export that saves a file and then asks to navigate
      // THEN: refused, naming the mode — a download waits for no answer to move on from
      await expect(
        startServerWithSchema(
          oneButtonApp({ mode: 'download', url: '/api/mock/invoices.csv', onSuccess })
        )
      ).rejects.toThrow(/'onSuccess.navigate' only applies .* mode is 'download'/)

      // GIVEN/WHEN: a navigation that would navigate again
      // THEN: refused, naming the mode
      await expect(
        startServerWithSchema(
          oneButtonApp({ mode: 'navigate', url: '/api/mock/invoices?format=csv', onSuccess })
        )
      ).rejects.toThrow(/'onSuccess.navigate' only applies .* mode is 'navigate'/)

      // GIVEN/WHEN: an OAuth round-trip that would navigate again
      // THEN: refused, naming the mode
      await expect(
        startServerWithSchema(
          oneButtonApp({ mode: 'oauth', url: '/api/mock/authorize', onSuccess })
        )
      ).rejects.toThrow(/'onSuccess.navigate' only applies .* mode is 'oauth'/)

      // GIVEN/WHEN (control): the same success in the default mode
      // THEN: it boots
      await startServerWithSchema(oneButtonApp({ url: '/api/mock/invoices', onSuccess }))
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-EFFECTS-020: a failed request whose onError declares status writes its message into the named element as a role="alert" region, raises no toast, and draws no button without a retryLabel',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an archive button whose failure is said inline, with no retryLabel,
      // on a page whose write the browser refuses
      await startServerWithSchema(inlineErrorApp)
      await page.goto('/export')
      await page.route(EXPORT_ROUTE, (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({
              status: 500,
              contentType: 'application/json',
              body: '{"error":"boom"}',
            })
          : route.continue()
      )
      const line = page.locator('#archive-line')
      await expect(line).toHaveText('')

      // WHEN: the operator archives the notes and the request fails
      const refused = page.waitForResponse(
        (res) => NOTES_LIST_PATTERN.test(res.url()) && res.request().method() === 'POST'
      )
      await page.getByRole('button', { name: 'Archive notes' }).click()
      await refused

      // THEN: the line under the button is an alert carrying the message
      await expect(
        page.getByRole('alert').filter({ hasText: 'Couldn’t archive the notes.' })
      ).toBeVisible()
      await expect(line).toHaveAttribute('role', 'alert')
      await expect(line).toHaveText('Couldn’t archive the notes.')

      // AND: no toast was raised for that failure — the alert replaces it
      await expect(anyToast(page)).toHaveCount(0)

      // AND: no retryLabel, so no button inside the alert
      await expect(line.getByRole('button')).toHaveCount(0)

      // AND: the button is given back, ready to be pressed again
      await expect(page.getByRole('button', { name: 'Archive notes' })).toBeEnabled()
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-EFFECTS-021: retryLabel draws a button inside the alert that sends the same request again without the confirmation, and a success clears the alert and runs onSuccess',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a confirm-gated export whose first request the browser refuses
      await startServerWithSchema(inlineErrorApp)
      await page.goto('/export')
      let refuseNext = true
      const exportRequests: string[] = []
      await page.route(EXPORT_ROUTE, (route) => {
        if (route.request().method() !== 'GET') return route.continue()
        exportRequests.push(route.request().url())
        if (refuseNext) {
          refuseNext = false
          return route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: '{"error":"boom"}',
          })
        }
        return route.continue()
      })

      // WHEN: the operator confirms the export and it fails
      await page.locator('#export-btn').click()
      const gate = page.getByRole('alertdialog', { name: EXPORT_CONFIRM })
      await gate.getByRole('button', { name: 'Prepare export' }).click()
      const line = page.locator('#export-line')
      await expect(line).toContainText(EXPORT_FAILED)
      await expect(line).toHaveAttribute('role', 'alert')
      expect(exportRequests).toHaveLength(1)

      // AND: presses Retry inside the alert
      const retried = page.waitForResponse(
        (res) => NOTES_LIST_PATTERN.test(res.url()) && res.request().method() === 'GET' && res.ok()
      )
      await line.getByRole('button', { name: 'Retry' }).click()

      // THEN: the confirmation is not asked a second time
      await expect(gate).toBeHidden()

      // AND: the same request is sent again and succeeds
      await retried
      expect(exportRequests).toHaveLength(2)
      expect(exportRequests[1]).toBe(exportRequests[0])

      // AND: the alert is gone, and the action's own onSuccess ran — the status
      // written into the same element, and the success toast
      await expect(page.getByRole('alert').filter({ hasText: EXPORT_FAILED })).toHaveCount(0)
      await expect(page.getByRole('status', { name: 'Export generated' })).toBeVisible()
      await expect(anyToast(page).filter({ hasText: 'Export ready' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-EFFECTS-022: a mode: download action whose download is refused writes its onError.status alert, and saves no file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a download whose request the browser refuses
      await startServerWithSchema(inlineErrorApp)
      await page.goto('/export')
      await page.route(EXPORT_ROUTE, (route) =>
        route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"busy"}' })
      )
      const downloads: string[] = []
      page.on('download', (download) => downloads.push(download.suggestedFilename()))

      // WHEN: the operator downloads the notes
      const refused = page.waitForResponse((res) => NOTES_LIST_PATTERN.test(res.url()))
      await page.getByRole('button', { name: 'Download notes' }).click()
      await refused

      // THEN: the refusal is said under the button, with its Retry
      const line = page.locator('#download-line')
      await expect(line).toHaveAttribute('role', 'alert')
      await expect(line).toContainText('Couldn’t download your notes.')
      await expect(line.getByRole('button', { name: 'Retry' })).toBeVisible()

      // AND: no toast, and no file was saved
      await expect(anyToast(page)).toHaveCount(0)
      expect(downloads).toEqual([])
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-EFFECTS-023: an onError declaring both a toast message and status is refused when the config is read, naming both; status alone needs no toast type or message',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      const create = { method: 'POST', url: '/api/mock/invoices' }
      const status = { target: 'save-indicator', message: 'Couldn’t create the invoice.' }

      // GIVEN/WHEN: an onError that says the failure twice, as a toast and inline
      // THEN: refused at boot, naming both
      await expect(
        startServerWithSchema(
          oneButtonApp({
            ...create,
            onError: { type: 'toast', variant: 'destructive', message: 'Failed', status },
          })
        )
      ).rejects.toThrow(/onError declares both a toast .*'status'/)

      // GIVEN/WHEN: an onError that says nothing at all
      // THEN: refused at boot
      await expect(
        startServerWithSchema(oneButtonApp({ ...create, onError: { variant: 'destructive' } }), {
          freshDatabase: true,
        })
      ).rejects.toThrow(/onError declares neither a toast nor 'status'/)

      // GIVEN/WHEN (control): status alone, with no toast type or message
      // THEN: it boots
      await startServerWithSchema(oneButtonApp({ ...create, onError: { status } }), {
        freshDatabase: true,
      })
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-EFFECTS-024: a region whose refresh waited for an open confirmation refreshes as soon as it is cancelled, and once, after the action, when it is answered',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: one seeded note, listed by a bound container whose row carries a
      // destructive button behind a confirm gate
      await startServerWithSchema(actionEffectsApp)
      await executeQuery(SEED_ONE_NOTE)
      const rereads: string[] = []
      page.on('request', (req) => {
        if (req.resourceType() === 'fetch' && new URL(req.url()).pathname === '/refresh-confirm')
          rereads.push(req.url())
      })
      await page.goto('/refresh-confirm')
      const list = page.locator('#guarded-cards')
      const cards = page.getByTestId('note-card-guarded')
      const deletes = page.getByTestId('guarded-delete')
      await expect(deletes).toHaveCount(1)
      await page.evaluate(() => {
        ;(window as unknown as { __heldMark?: string }).__heldMark = 'same-document'
      })
      const dialog = page.getByRole('alertdialog', { name: /supprimer cette fiche/i })
      const addNote = async (): Promise<void> => {
        const created = page.waitForResponse(
          (res) => NOTES_LIST_PATTERN.test(res.url()) && res.request().method() === 'POST'
        )
        await page.getByRole('button', { name: 'Ajouter une fiche gardée' }).click()
        expect((await created).status()).toBe(201)
      }

      // WHEN: the reader opens the delete question, and a sibling action that
      // refreshes the list succeeds while it is open
      await deletes.first().click()
      await expect(dialog).toBeVisible()
      await addNote()

      // THEN (control): the question survives, and the list, read again, waits
      await expect(list).toHaveAttribute('data-refresh-deferred', 'true')
      await expect(dialog).toBeVisible()
      await expect(deletes).toHaveCount(1)

      // WHEN: the reader cancels the question
      await dialog.getByRole('button', { name: 'Garder' }).click()

      // THEN: the list catches up at once, on the same document
      await expect(dialog).toHaveCount(0)
      await expect(deletes).toHaveCount(2)
      expect(
        await page.evaluate(() => (window as unknown as { __heldMark?: string }).__heldMark)
      ).toBe('same-document')

      // WHEN: the reader opens the question on the first note again, a third
      // note is added while it is open, and this time the reader confirms
      const [deletedCard, keptCard] = await cards.allTextContents()
      await deletes.first().click()
      await expect(dialog).toBeVisible()
      await addNote()
      // The list says it waits once its re-read for that note has been answered:
      // counted from here, no read of the held refresh falls after `before`.
      await expect(list).toHaveAttribute('data-refresh-deferred', 'true')
      await expect(deletes).toHaveCount(2)
      const before = rereads.length
      const deleted = page.waitForResponse(
        (res) =>
          NOTES_LIST_PATTERN.test(res.url().replace(/\/[^/]+$/, '')) &&
          res.request().method() === 'DELETE'
      )
      await dialog.getByRole('button', { name: 'Supprimer' }).click()
      expect((await deleted).ok()).toBe(true)

      // THEN: the list shows the note added while the question was open and
      // not the one just deleted
      await expect(cards).toHaveCount(2)
      await expect(cards.filter({ hasText: new RegExp(`^${deletedCard}$`) })).toHaveCount(0)
      await expect(cards.filter({ hasText: new RegExp(`^${keptCard}$`) })).toHaveCount(1)

      // AND: it was re-read once for that answer: a later refresh is the only
      // other read after it
      await addNote()
      await expect(cards).toHaveCount(3)
      expect(rereads.length - before).toBe(2)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the onSuccess effects,
  // dual-dialect (the refresh + export hit the dialect-sensitive records endpoint, so
  // both engines are exercised end to end). Behaviour-only.
  // ==========================================================================
  eachDialect(
    'US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-EFFECTS regression',
    (dialect) => {
      test(
        `APP-PAGES-INTERACTIVE-ACTION-EFFECTS-REGRESSION: onSuccess paints a persistent status region, a write redraws a confirm-gated region, and reload recomposes the page on ${dialect}`,
        { tag: ['@regression', '@domain:pages'] },
        async ({ page, startServerWithSchema, executeQuery }) => {
          await startServerWithSchema(actionEffectsApp, { databaseEngine: dialect })

          await test.step('APP-PAGES-INTERACTIVE-ACTION-EFFECTS-001: onSuccess.status populates a persistent role=status region', async () => {
            await page.goto('/status')
            await expect(page.getByRole('status', { name: 'Export généré' })).toHaveCount(0)
            const exportReq = page.waitForRequest(
              (req) => NOTES_LIST_PATTERN.test(req.url()) && req.method() === 'GET'
            )
            await page.getByRole('button', { name: "Générer l'export" }).click()
            await exportReq
            await expect(page.getByRole('status', { name: 'Export généré' })).toBeVisible()
          })

          await test.step('APP-PAGES-INTERACTIVE-ACTION-EFFECTS-004: a mode: download action fires the native download AND the persistent status region', async () => {
            await page.goto('/download-status')
            await expect(page.getByRole('status', { name: 'Export généré' })).toHaveCount(0)
            const exportReq = page.waitForRequest(
              (req) => NOTES_LIST_PATTERN.test(req.url()) && req.method() === 'GET'
            )
            const download = page.waitForEvent('download')
            await page.getByRole('button', { name: "Télécharger l'export" }).click()
            await exportReq
            const file = await download
            expect(file.suggestedFilename()).toBe('export.json')
            await expect(page.getByRole('status', { name: 'Export généré' })).toBeVisible()
          })

          await test.step('APP-PAGES-INTERACTIVE-ACTION-EFFECTS-009: a confirm-gated button swapped in by a refresh still opens its dialog', async () => {
            await executeQuery(['DELETE FROM notes', ...SEED_ONE_NOTE])
            await page.goto('/refresh-confirm')
            const dialog = page.getByRole('alertdialog', { name: /supprimer cette fiche/i })
            await page.getByTestId('guarded-delete').first().click()
            await expect(dialog).toBeVisible()
            await dialog.getByRole('button', { name: 'Garder' }).click()
            const created = page.waitForResponse(
              (res) => NOTES_LIST_PATTERN.test(res.url()) && res.request().method() === 'POST'
            )
            await page.getByRole('button', { name: 'Ajouter une fiche gardée' }).click()
            expect((await created).status()).toBe(201)
            await expect(page.getByTestId('guarded-delete')).toHaveCount(2)
            await page.getByTestId('guarded-delete').first().click()
            await expect(dialog).toBeVisible()
          })

          await test.step('APP-PAGES-INTERACTIVE-ACTION-EFFECTS-024: a region held by an open confirmation refreshes on cancel, and once after a confirmed action', async () => {
            await executeQuery(['DELETE FROM notes', ...SEED_ONE_NOTE])
            const rereads: string[] = []
            const onRequest = (req: Request): void => {
              if (
                req.resourceType() === 'fetch' &&
                new URL(req.url()).pathname === '/refresh-confirm'
              )
                rereads.push(req.url())
            }
            page.on('request', onRequest)
            await page.goto('/refresh-confirm')
            const list = page.locator('#guarded-cards')
            const cards = page.getByTestId('note-card-guarded')
            const deletes = page.getByTestId('guarded-delete')
            await expect(deletes).toHaveCount(1)
            const dialog = page.getByRole('alertdialog', { name: /supprimer cette fiche/i })
            const addNote = async (): Promise<void> => {
              const created = page.waitForResponse(
                (res) => NOTES_LIST_PATTERN.test(res.url()) && res.request().method() === 'POST'
              )
              await page.getByRole('button', { name: 'Ajouter une fiche gardée' }).click()
              expect((await created).status()).toBe(201)
            }
            await deletes.first().click()
            await expect(dialog).toBeVisible()
            await addNote()
            await expect(list).toHaveAttribute('data-refresh-deferred', 'true')
            await expect(dialog).toBeVisible()
            await expect(deletes).toHaveCount(1)
            await dialog.getByRole('button', { name: 'Garder' }).click()
            await expect(dialog).toHaveCount(0)
            await expect(deletes).toHaveCount(2)
            const [deletedCard, keptCard] = await cards.allTextContents()
            await deletes.first().click()
            await expect(dialog).toBeVisible()
            await addNote()
            await expect(list).toHaveAttribute('data-refresh-deferred', 'true')
            await expect(deletes).toHaveCount(2)
            const before = rereads.length
            const deleted = page.waitForResponse(
              (res) =>
                NOTES_LIST_PATTERN.test(res.url().replace(/\/[^/]+$/, '')) &&
                res.request().method() === 'DELETE'
            )
            await dialog.getByRole('button', { name: 'Supprimer' }).click()
            expect((await deleted).ok()).toBe(true)
            await expect(cards).toHaveCount(2)
            await expect(cards.filter({ hasText: new RegExp(`^${deletedCard}$`) })).toHaveCount(0)
            await expect(cards.filter({ hasText: new RegExp(`^${keptCard}$`) })).toHaveCount(1)
            await addNote()
            await expect(cards).toHaveCount(3)
            expect(rereads.length - before).toBe(2)
            page.off('request', onRequest)
          })

          await test.step('APP-PAGES-INTERACTIVE-ACTION-EFFECTS-005: the status message renders a $response.<field> dot path from the body the action returned', async () => {
            await page.goto('/response-fields')
            await expect(page.getByTestId('resp-value')).toHaveText('')
            const created = page.waitForRequest(
              (req) => NOTES_LIST_PATTERN.test(req.url()) && req.method() === 'POST'
            )
            await page.getByRole('button', { name: 'Créer une note partagée' }).click()
            await created
            await expect(page.getByTestId('resp-value')).toHaveText('Créée : Note partagée')
            await expect(page.getByRole('status', { name: 'Créée : Note partagée' })).toBeVisible()
          })

          await test.step('APP-PAGES-INTERACTIVE-ACTION-EFFECTS-006: a response value carrying markup is written as text, not parsed as HTML', async () => {
            const created = page.waitForRequest(
              (req) => NOTES_LIST_PATTERN.test(req.url()) && req.method() === 'POST'
            )
            await page.getByRole('button', { name: 'Créer une note balisée' }).click()
            await created
            await expect(page.getByTestId('resp-markup')).toHaveText('Créée : <b>gras</b>')
            await expect(page.getByTestId('resp-markup').locator('b')).toHaveCount(0)
          })

          await test.step('APP-PAGES-INTERACTIVE-ACTION-EFFECTS-007: an absent $response path resolves to the empty string, never the literal token', async () => {
            const created = page.waitForRequest(
              (req) => NOTES_LIST_PATTERN.test(req.url()) && req.method() === 'POST'
            )
            await page.getByRole('button', { name: 'Créer une note témoin' }).click()
            await created
            await expect(page.getByTestId('resp-missing')).toContainText('Note:[Note témoin]')
            await expect(page.getByTestId('resp-missing')).toHaveText('Lien:[] Note:[Note témoin]')
            await expect(page.getByTestId('resp-missing')).not.toContainText('$response')
          })

          // This step runs in the Postgres arm only.
          if (dialect === 'postgres') {
            const { documentLoads, pageReads } =
              await test.step('APP-PAGES-INTERACTIVE-ACTION-EFFECTS-REGRESSION-2: a successful action recomposes the page server-side, a failed one leaves the error readable', async () => {
                await startServerWithSchema(actionEffectsApp, {
                  freshDatabase: true,
                  databaseEngine: 'postgres',
                })
                const documentLoads = countDocumentLoads(page, '/reload')
                const pageReads = countPageReads(page, '/reload')
                await page.goto('/reload')

                return { documentLoads, pageReads }
              })

            await test.step('APP-PAGES-INTERACTIVE-ACTION-EFFECTS-010: reload recomposes the page', async () => {
              await page.getByRole('button', { name: 'Enregistrer le surnom' }).click()
              await expect(page.getByText('Surnom enregistré')).toBeVisible()
              expect(documentLoads()).toBe(1)
              await page.getByRole('button', { name: 'Enregistrer la langue' }).click()
              await expect.poll(pageReads, { timeout: 10_000 }).toBe(1)
              expect(documentLoads()).toBe(1)
            })

            await test.step('APP-PAGES-INTERACTIVE-ACTION-EFFECTS-011: a failure does not reload', async () => {
              await page.getByRole('button', { name: 'Enregistrer vers nulle part' }).click()
              await expect(page.getByText('Échec de l’enregistrement')).toBeVisible()
              expect(documentLoads()).toBe(1)
              expect(pageReads()).toBe(1)
            })

            await test.step('APP-PAGES-INTERACTIVE-ACTION-EFFECTS-012: an empty:hidden status target is hidden before the write and visible after', async () => {
              await page.goto('/empty-hidden-status')
              const hiding = page.getByTestId('save-status')
              await expect(page.getByTestId('plain-status')).toBeVisible()
              await expect(hiding).toBeHidden()
              await page.getByRole('button', { name: 'Enregistrer le profil' }).click()
              await expect(hiding).toBeVisible()
              await expect(hiding).toHaveText('Profil enregistré')
            })

            await test.step('APP-PAGES-INTERACTIVE-ACTION-EFFECTS-020: a failure with onError.status is said inline as an alert, with no toast and no button', async () => {
              await startServerWithSchema(inlineErrorApp, {
                freshDatabase: true,
                databaseEngine: 'postgres',
              })
              await page.goto('/export')
              await page.route(EXPORT_ROUTE, (route) =>
                route.request().method() === 'POST'
                  ? route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
                  : route.continue()
              )
              await page.getByRole('button', { name: 'Archive notes' }).click()
              const line = page.locator('#archive-line')
              await expect(line).toHaveAttribute('role', 'alert')
              await expect(line).toHaveText('Couldn’t archive the notes.')
              await expect(line.getByRole('button')).toHaveCount(0)
              await expect(anyToast(page)).toHaveCount(0)
              await expect(page.getByRole('button', { name: 'Archive notes' })).toBeEnabled()
              await page.unroute(EXPORT_ROUTE)
            })

            await test.step('APP-PAGES-INTERACTIVE-ACTION-EFFECTS-021: Retry resends the same request without the confirmation, and a success clears the alert', async () => {
              let refuseNext = true
              const exportRequests: string[] = []
              await page.route(EXPORT_ROUTE, (route) => {
                if (route.request().method() !== 'GET') return route.continue()
                exportRequests.push(route.request().url())
                if (!refuseNext) return route.continue()
                refuseNext = false
                return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
              })
              await page.locator('#export-btn').click()
              const gate = page.getByRole('alertdialog', { name: EXPORT_CONFIRM })
              await gate.getByRole('button', { name: 'Prepare export' }).click()
              const line = page.locator('#export-line')
              await expect(line).toHaveAttribute('role', 'alert')
              await line.getByRole('button', { name: 'Retry' }).click()
              await expect(gate).toBeHidden()
              await expect(page.getByRole('status', { name: 'Export generated' })).toBeVisible()
              expect(exportRequests).toHaveLength(2)
              expect(exportRequests[1]).toBe(exportRequests[0])
              await expect(anyToast(page).filter({ hasText: 'Export ready' })).toBeVisible()
              await page.unroute(EXPORT_ROUTE)
            })

            await test.step('APP-PAGES-INTERACTIVE-ACTION-EFFECTS-022: a refused download writes its alert and saves no file', async () => {
              await page.goto('/export')
              await page.route(EXPORT_ROUTE, (route) =>
                route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
              )
              const downloads: string[] = []
              page.on('download', (download) => downloads.push(download.suggestedFilename()))
              await page.getByRole('button', { name: 'Download notes' }).click()
              const line = page.locator('#download-line')
              await expect(line).toHaveAttribute('role', 'alert')
              await expect(line).toContainText('Couldn’t download your notes.')
              await expect(line.getByRole('button', { name: 'Retry' })).toBeVisible()
              await expect(anyToast(page)).toHaveCount(0)
              expect(downloads).toEqual([])
              await page.unroute(EXPORT_ROUTE)
            })

            await test.step('APP-PAGES-INTERACTIVE-ACTION-EFFECTS-013: navigate beside reload or status, and close beside reload, are refused', async () => {
              const toast = { type: 'toast', message: 'Invoice created' }
              const create = { url: '/api/mock/invoices', method: 'POST' }
              await expect(
                startServerWithSchema(
                  oneButtonApp({
                    ...create,
                    onSuccess: { ...toast, reload: true, navigate: '/x' },
                  }),
                  { freshDatabase: true, databaseEngine: 'postgres' }
                )
              ).rejects.toThrow(/both 'reload' and 'navigate'/)
              await expect(
                startServerWithSchema(
                  oneButtonApp({ ...create, onSuccess: { ...toast, reload: true, close: true } }),
                  { freshDatabase: true, databaseEngine: 'postgres' }
                )
              ).rejects.toThrow(/both 'reload' and 'close'/)
            })

            await test.step('APP-PAGES-INTERACTIVE-ACTION-EFFECTS-023: onError refuses a toast beside status, and accepts status alone', async () => {
              const create = { url: '/api/mock/invoices', method: 'POST' }
              const status = { target: 'save-indicator', message: 'Couldn’t create the invoice.' }
              await expect(
                startServerWithSchema(
                  oneButtonApp({
                    ...create,
                    onError: { type: 'toast', message: 'Failed', status },
                  }),
                  { freshDatabase: true, databaseEngine: 'postgres' }
                )
              ).rejects.toThrow(/onError declares both a toast .*'status'/)
              await startServerWithSchema(oneButtonApp({ ...create, onError: { status } }), {
                freshDatabase: true,
                databaseEngine: 'postgres',
              })
            })

            await test.step('APP-PAGES-INTERACTIVE-ACTION-EFFECTS-014: navigate is refused outside mode fetch', async () => {
              await expect(
                startServerWithSchema(
                  oneButtonApp({
                    mode: 'download',
                    url: '/api/mock/invoices.csv',
                    onSuccess: { type: 'toast', message: 'Done', navigate: '/invoices' },
                  }),
                  { freshDatabase: true, databaseEngine: 'postgres' }
                )
              ).rejects.toThrow(/mode is 'download'/)
            })
          }
        }
      )
    }
  )
})
