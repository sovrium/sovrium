/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Explore mode: use every link, button and form of each console page, in a
 * fresh context per item, and record what the console ACTUALLY did — so the
 * behaviour record states today's behaviour rather than what the config says.
 *
 * Per item (desktop light, the role's session): open the page, settle, take a
 * `before` landmark snapshot and shot, act, wait up to three seconds for a
 * navigation, an overlay, a toast or a request, settle, take the `after`
 * snapshot and shot, and reduce the difference to a verdict (`dom-diff.ts`). An
 * item that opened a menu or a dialog is explored one level deeper: each child
 * is replayed as `parent > child`. Forms get one `valid` run and one run per
 * applicable invalid class (`value-picker.ts`), recording which layer refused.
 *
 * Nothing on the deny-list runs (`explore-safety.ts`); destructive confirms run
 * last, and only under `--explore-allow-destructive`. Plain async: the runner
 * bridges each page with `Effect.tryPromise`.
 */

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { openCaptureContext, type StorageState } from '../browser-context'
import { kebabSegment } from '../capture-file-names'
import { withMountPrefix } from '../capture-routes'
import { trackRequests, waitForSettled } from '../page-settle'
import { isSkipLink } from './action-signals'
import { censusFrom, type CensusItem } from './census'
import { isHarnessConsoleNoise } from './console-noise'
import { newestOverlaySelector, readForms, readInteractables, type RawForm } from './explore-dom'
import { finishObservation, observedVerdict, settle, startObservation } from './explore-observe'
import { denyReasonOf, liftedByAllowDestructive } from './explore-safety'
import { installClipboardStub, recordSignals, type SignalRecorder } from './explore-signals'
import { synthFile } from './synth-files'
import {
  invalidClassesFor,
  invalidValueFor,
  validValueFor,
  type FieldValue,
  type InvalidClass,
} from './value-picker'
import type { FormRun, ItemOutcome, ObservedRequest } from './explore-record'
import type { Browser, BrowserContext, Page } from '@playwright/test'

const ACT_TIMEOUT_MS = 5000

export interface ExploreContext {
  readonly browser: Browser
  readonly baseUrl: string
  readonly mount: string
  readonly clock: string
  readonly role: string
  /** The host × dataset explored: the evidence of each lands in its own folder. */
  readonly host: string
  readonly dataset: string
  /** The role's current jar, read per item: a renewed session replaces it. */
  readonly session: () => StorageState | undefined
  /** After each item: re-sign when the item ended the session; answers whether it did. */
  readonly renew: () => Promise<boolean>
  readonly allowDestructive: boolean
  /** Absolute run folder the evidence of this page lands in. */
  readonly runFolderAbs: string
}

interface Session {
  readonly context: BrowserContext
  readonly page: Page
  readonly requests: ObservedRequest[]
  readonly consoleErrors: string[]
  readonly pageErrors: string[]
  readonly signals: SignalRecorder
}

const IGNORED_TYPES = new Set([
  'image',
  'font',
  'stylesheet',
  'script',
  'media',
  'manifest',
  'other',
])

const open = async (ctx: ExploreContext, path: string): Promise<Session> => {
  const context = await openCaptureContext(ctx.browser, {
    viewport: { width: 1440, height: 900 },
    dpr: 1,
    scheme: 'light',
    clock: ctx.clock,
    ...(ctx.session() === undefined ? {} : { storageState: ctx.session() }),
  })
  await installClipboardStub(context)
  const page = await context.newPage()
  // A tab the action opens is recorded, then closed (`explore-signals.ts`):
  // registered AFTER the main page exists, since the event fires for it too.
  const signals = recordSignals(context, page)
  const session: Session = {
    context,
    page,
    requests: [],
    consoleErrors: [],
    pageErrors: [],
    signals,
  }
  const tracker = trackRequests(page)
  try {
    await page.goto(`${ctx.baseUrl}${withMountPrefix(path, ctx.mount)}`, {
      waitUntil: 'load',
      timeout: 60_000,
    })
    await waitForSettled(tracker, `explore ${path}`)
  } finally {
    tracker.dispose()
  }
  page.on('response', (r) => {
    const request = r.request()
    if (IGNORED_TYPES.has(request.resourceType()) || request.url().includes('/__sovrium_dev/'))
      return
    session.requests.push({
      method: request.method(),
      path: new URL(request.url()).pathname,
      status: r.status(),
    })
  })
  page.on('console', (m) => {
    if (m.type() === 'error' && !isHarnessConsoleNoise(m.text()))
      session.consoleErrors.push(m.text().slice(0, 300))
  })
  page.on('pageerror', (e) => session.pageErrors.push(e.message.slice(0, 300)))
  return session
}

const evidencePaths = (ctx: ExploreContext, page: string, key: string) => {
  const dir = [
    'captures',
    'explore',
    kebabSegment(ctx.host),
    ctx.dataset,
    kebabSegment(ctx.role),
    kebabSegment(page) || 'home',
    kebabSegment(key).slice(0, 80) || 'item',
  ].join('/')
  mkdirSync(join(ctx.runFolderAbs, dir), { recursive: true })
  return { before: `${dir}/before.png`, after: `${dir}/after.png` }
}

const firstLineOf = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? ''

const notExecuted = (
  item: CensusItem,
  reason: ItemOutcome['notExecuted'],
  parent?: string,
  detail?: string
): ItemOutcome => ({
  key: item.key,
  role: item.role,
  name: item.name,
  ...(parent === undefined ? {} : { parent }),
  ...(item.repeatCount === undefined ? {} : { repeatCount: item.repeatCount }),
  ...(item.chrome ? { chrome: true } : {}),
  verdict: 'not-executed',
  notExecuted: reason,
  ...(detail === undefined ? {} : { detail }),
  opened: [],
  requests: [],
  errors: { console: [], page: [] },
  durationMs: 0,
})

/** Run one item (after replaying its parent, when it has one). */
const runItem = async (
  ctx: ExploreContext,
  path: string,
  item: CensusItem,
  parent?: CensusItem
): Promise<{
  readonly outcome: ItemOutcome
  readonly children: readonly CensusItem[]
  readonly dialogForms: readonly RawForm[]
}> => {
  const started = Date.now()
  const session = await open(ctx, path)
  const { page } = session
  const snapshot = ACCOUNT_PAGES.has(path) ? await snapshotAccount(page, ctx.baseUrl) : undefined
  try {
    // A child is re-found the way it was found: re-perform the PARENT, census
    // the overlay it opens, and take the child by its stable key.
    let target = item
    if (parent !== undefined) {
      await clickItem(page, parent, false)
      await settle(page, 'parent')
      const scope = await newestOverlaySelector(page)
      const fresh =
        scope === undefined
          ? undefined
          : censusFrom(await readInteractables(page, scope)).items.find((c) => c.key === item.key)
      if (fresh !== undefined) target = fresh
    }
    const files = evidencePaths(
      ctx,
      path,
      parent === undefined ? item.key : `${parent.key} ${item.key}`
    )
    const skipLink = isSkipLink(target)
    const start = await startObservation(page, session.signals, {
      skipLink,
      shotFile: join(ctx.runFolderAbs, files.before),
    })
    session.requests.splice(0)
    try {
      await (skipLink
        ? followSkipLink(page, target)
        : clickItem(page, target, parent !== undefined))
    } catch (error) {
      return {
        outcome: notExecuted(
          item,
          'failed-to-act',
          parent?.key,
          (error instanceof Error ? error.message : String(error)).split('\n')[0]
        ),
        children: [],
        dialogForms: [],
      }
    }
    const observation = await finishObservation(page, session.signals, start, {
      label: 'outcome',
      shotFile: join(ctx.runFolderAbs, files.after),
    })
    const { after, diff, signals } = observation
    const { why } = signals
    const verdict = observedVerdict(observation, {
      requests: session.requests.length,
      serverErrors: session.requests.filter((r) => r.status >= 500).length,
      pageErrors: session.pageErrors.length,
    })
    const overlay =
      parent === undefined && verdict === 'dialog' ? await newestOverlaySelector(page) : undefined
    const children =
      overlay === undefined ? [] : censusFrom(await readInteractables(page, overlay)).items
    const dialogForms = overlay === undefined ? [] : await readForms(page, overlay)
    const outcome: ItemOutcome = {
      key: item.key,
      role: item.role,
      name: item.name,
      ...(parent === undefined ? {} : { parent: parent.key }),
      ...(item.repeatCount === undefined ? {} : { repeatCount: item.repeatCount }),
      ...(item.chrome ? { chrome: true } : {}),
      verdict,
      ...(diff.navigated || why.includes('url') || why.includes('document')
        ? {
            nav: {
              from: start.landmarks.url,
              // Where the page IS after the settle, never the href the census read.
              to: new URL(signals.urlAfter).pathname,
              status: null,
            },
          }
        : {}),
      opened: diff.opened,
      ...(diff.toast === undefined ? {} : { toast: diff.toast }),
      ...(diff.focusMoved ? { focus: after.activeElement } : {}),
      requests: [...session.requests],
      errors: { console: [...session.consoleErrors], page: [...session.pageErrors] },
      evidence: files,
      signals,
      durationMs: Date.now() - started,
    }
    return { outcome, children, dialogForms }
  } finally {
    // An item on an account page (a language select that saves on change) is put back too.
    if (snapshot !== undefined) await restoreAccount(page, ctx.baseUrl, snapshot).catch(() => false)
    await session.context.close()
  }
}

/**
 * Follow a skip link the way a keyboard does: it is hidden until it takes
 * focus, so a click times out on it (the first corpus recorded exactly that).
 */
const followSkipLink = async (page: Page, item: CensusItem): Promise<void> => {
  const link = page.locator(item.selector).first()
  await link.focus({ timeout: ACT_TIMEOUT_MS / 2 })
  await link.press('Enter', { timeout: ACT_TIMEOUT_MS / 2 })
}

/**
 * Click an item: by its DOM path first (exact on an unchanged page), then by
 * role and accessible name — the LAST match for an item inside an overlay,
 * which is appended at the end of the body, the first otherwise.
 */
const clickItem = async (page: Page, item: CensusItem, inOverlay: boolean): Promise<void> => {
  try {
    await page
      .locator(item.selector)
      .first()
      .click({ timeout: ACT_TIMEOUT_MS / 2 })
    return
  } catch (byPath) {
    if (item.name === '') throw byPath
  }
  const byName = page.getByRole(item.role as Parameters<Page['getByRole']>[0], {
    name: item.name,
    exact: true,
  })
  await (inOverlay ? byName.last() : byName.first()).click({ timeout: ACT_TIMEOUT_MS / 2 })
}

const fill = async (page: Page, selector: string, value: FieldValue): Promise<void> => {
  const field = page.locator(selector).first()
  switch (value.kind) {
    case 'text':
      return field.fill(value.value, { timeout: ACT_TIMEOUT_MS })
    case 'select':
      await field.selectOption(value.value, { timeout: ACT_TIMEOUT_MS })
      return
    case 'check':
      return field.check({ timeout: ACT_TIMEOUT_MS })
    case 'file':
      return field.setInputFiles(synthFile(value.name, value.synth), { timeout: ACT_TIMEOUT_MS })
    case 'skip':
      return
  }
}

/** Endpoints and pages through which explore can change the signed-in account itself. */
const ACCOUNT_ENDPOINTS = [
  '/api/auth/update-user',
  '/api/auth/change-email',
  '/api/auth/change-password',
]
const ACCOUNT_PAGES = new Set(['/profile'])

/** Whether a run on `path` (and `endpoint`) can change the signed-in account. Pure. */
export const touchesAccount = (path: string, endpoint: string | undefined): boolean =>
  ACCOUNT_PAGES.has(path) ||
  (endpoint !== undefined && ACCOUNT_ENDPOINTS.some((e) => endpoint.includes(e)))

interface AccountSnapshot {
  readonly name?: string
  readonly language?: string
}

/** The signed-in user's name and language, read through the session endpoint. */
const snapshotAccount = async (
  page: Page,
  baseUrl: string
): Promise<AccountSnapshot | undefined> => {
  const response = await page.request.get(`${baseUrl}/api/auth/get-session`, {
    failOnStatusCode: false,
  })
  if (!response.ok()) return undefined
  const body = (await response.json().catch(() => null)) as {
    user?: Record<string, unknown>
  } | null
  const user = body?.user
  if (user === undefined) return undefined
  return {
    ...(typeof user.name === 'string' ? { name: user.name } : {}),
    // An unset language renders as the console default; restoring `en` is the
    // nearest writable equivalent (the endpoint cannot unset a field).
    language: typeof user.language === 'string' ? user.language : 'en',
  }
}

/**
 * Put the account back: a profile form run can rename the admin and switch the
 * console's language, and every later shot of the run would then record the wrong
 * locale. Answers whether it held.
 */
const restoreAccount = async (
  page: Page,
  baseUrl: string,
  snapshot: AccountSnapshot | undefined
): Promise<boolean> => {
  if (snapshot === undefined || Object.keys(snapshot).length === 0) return false
  const response = await page.request.post(`${baseUrl}/api/auth/update-user`, {
    headers: { origin: baseUrl, referer: `${baseUrl}/` },
    data: snapshot,
    failOnStatusCode: false,
  })
  return response.ok()
}

/** One form run: every control valid, except `broken` (field index + class) when given. */
const runForm = async (
  ctx: ExploreContext,
  path: string,
  form: RawForm,
  broken?: { readonly index: number; readonly cls: InvalidClass },
  opener?: CensusItem
): Promise<FormRun> => {
  const session = await open(ctx, path)
  const { page } = session
  const run = broken === undefined ? 'valid' : broken.cls
  const brokenField = broken === undefined ? undefined : form.fields[broken.index]
  const account = touchesAccount(path, form.endpoint)
  const snapshot = account ? await snapshotAccount(page, ctx.baseUrl) : undefined
  try {
    // A form inside a dialog: re-open the dialog in this fresh context first.
    if (opener !== undefined) {
      await clickItem(page, opener, false)
      await settle(page, 'opener')
    }
    // The same window as a clicked item. A submitted form opens it after the
    // fill, so only the submission counts; an autosave form saves ON the fill,
    // so its window opens before it and nothing is pressed.
    const observeFill = form.autosave === true
    const before = observeFill
      ? await startObservation(page, session.signals, { skipLink: false })
      : undefined
    if (observeFill) session.requests.splice(0)
    for (const [i, field] of form.fields.entries()) {
      const value =
        broken !== undefined && i === broken.index
          ? invalidValueFor(broken.cls, field)
          : validValueFor(field, ctx.clock)
      if (value.kind !== 'skip') await fill(page, field.selector, value).catch(() => undefined)
    }
    const start = before ?? (await startObservation(page, session.signals, { skipLink: false }))
    if (!observeFill) session.requests.splice(0)
    if (form.submit !== undefined)
      await page.locator(form.submit).first().click({ timeout: ACT_TIMEOUT_MS })
    else if (!observeFill)
      await page.locator(form.selector).first().press('Enter', { timeout: ACT_TIMEOUT_MS })
    const observation = await finishObservation(page, session.signals, start, { label: 'form' })
    const { after, diff } = observation
    const sent = session.requests.find((r) => r.method !== 'GET')
    const nativeInvalid = await page
      .locator(form.selector)
      .first()
      .evaluate((f) => !(f as HTMLFormElement).checkValidity())
      .catch(() => false)
    const refusedBy =
      sent === undefined
        ? nativeInvalid
          ? ('native' as const)
          : after.invalidFields.length > 0 || diff.alerts.length > 0
            ? ('client' as const)
            : undefined
        : sent.status >= 400
          ? ('server' as const)
          : undefined
    const restored = account ? await restoreAccount(page, ctx.baseUrl, snapshot) : undefined
    return {
      form: opener === undefined ? form.key : `${opener.key} > ${form.key}`,
      run,
      ...(restored === undefined ? {} : { restored }),
      ...(brokenField?.name === undefined ? {} : { field: brokenField.name }),
      verdict: observedVerdict(observation, {
        requests: session.requests.length,
        serverErrors: sent !== undefined && sent.status >= 500 ? 1 : 0,
        pageErrors: session.pageErrors.length,
      }),
      ...(refusedBy === undefined ? {} : { refusedBy }),
      fieldErrors: after.invalidFields,
      alerts: diff.alerts,
      ...(sent === undefined ? {} : { request: sent }),
      ...(diff.toast === undefined ? {} : { toast: diff.toast }),
      signals: observation.signals,
    }
  } finally {
    await session.context.close()
  }
}

/** Explore one page as one role. `exploredChrome` carries chrome keys across pages. */
export const explorePage = async (
  ctx: ExploreContext,
  path: string,
  exploredChrome: Set<string>
): Promise<{
  readonly items: readonly ItemOutcome[]
  readonly forms: readonly FormRun[]
  readonly census: readonly CensusItem[]
}> => {
  const session = await open(ctx, path)
  const census = censusFrom(await readInteractables(session.page))
  const forms = await readForms(session.page)
  await session.context.close()
  const { origin } = new URL(ctx.baseUrl)
  const chrome = census.chrome.filter((c) => !exploredChrome.has(c.key))
  for (const c of chrome) exploredChrome.add(c.key)
  const queue: { readonly item: CensusItem; readonly parent?: CensusItem }[] = [
    ...chrome,
    ...census.items,
  ].map((item) => ({ item }))
  const last: typeof queue = []
  const pendingDialogForms: { readonly form: RawForm; readonly opener?: CensusItem }[] = []
  const items: ItemOutcome[] = []
  const deny = (item: CensusItem, inConfirmDialog: boolean) =>
    denyReasonOf({
      role: item.role,
      ...(item.variant === undefined ? {} : { variant: item.variant }),
      ...(item.href === undefined ? {} : { href: item.href }),
      origin,
      ...(item.actionType === undefined ? {} : { actionType: item.actionType }),
      ...(item.id === undefined ? {} : { id: item.id }),
      inConfirmDialog,
    })
  for (let i = 0; i < queue.length; i += 1) {
    const { item, parent } = queue[i] as (typeof queue)[number]
    const reason = deny(item, parent !== undefined)
    if (reason !== undefined && !(ctx.allowDestructive && liftedByAllowDestructive(reason))) {
      items.push(notExecuted(item, reason, parent?.key))
      continue
    }
    if (reason !== undefined) {
      last.push({ item, ...(parent === undefined ? {} : { parent }) })
      continue
    }
    const { outcome, children, dialogForms } = await runItem(ctx, path, item, parent).catch(
      (error: unknown) => ({
        outcome: notExecuted(item, 'failed-to-act', parent?.key, firstLineOf(error)),
        children: [] as readonly CensusItem[],
        dialogForms: [] as readonly RawForm[],
      })
    )
    const ended = await ctx.renew()
    items.push(
      ended
        ? { ...outcome, detail: [outcome.detail, 'ended the session'].filter(Boolean).join('; ') }
        : outcome
    )
    for (const child of children) queue.push({ item: child, parent: item })
    for (const form of dialogForms) pendingDialogForms.push({ form, opener: item })
  }
  for (const { item, parent } of last) {
    const ran = await runItem(ctx, path, item, parent).catch((error: unknown) => ({
      outcome: notExecuted(item, 'failed-to-act', parent?.key, firstLineOf(error)),
    }))
    items.push(ran.outcome)
    await ctx.renew()
  }
  const formRuns: FormRun[] = []
  for (const { form, opener } of [
    ...forms.map((form) => ({ form, opener: undefined })),
    ...pendingDialogForms,
  ]) {
    const reason = denyReasonOf({
      origin,
      inConfirmDialog: false,
      ...(form.endpoint === undefined ? {} : { endpoint: form.endpoint }),
      ...(form.method === undefined ? {} : { method: form.method }),
    })
    if (reason !== undefined) {
      formRuns.push({
        form: form.key,
        run: 'valid',
        verdict: 'not-executed',
        notExecuted: reason,
        fieldErrors: [],
        alerts: [],
      })
      continue
    }
    // One run that cannot act is recorded and the page goes on: a hung control
    // must cost its own row, never the host.
    const attempt = (broken?: { readonly index: number; readonly cls: InvalidClass }) =>
      runForm(ctx, path, form, broken, opener).catch((error: unknown): FormRun => ({
        form: opener === undefined ? form.key : `${opener.key} > ${form.key}`,
        run: broken === undefined ? 'valid' : broken.cls,
        ...(broken === undefined || form.fields[broken.index]?.name === undefined
          ? {}
          : { field: form.fields[broken.index]?.name }),
        verdict: 'not-executed',
        notExecuted: 'failed-to-act',
        detail: firstLineOf(error),
        fieldErrors: [],
        alerts: [],
      }))
    formRuns.push(await attempt())
    for (const [index, field] of form.fields.entries())
      for (const cls of invalidClassesFor(field)) formRuns.push(await attempt({ index, cls }))
  }
  return { items, forms: formRuns, census: [...census.chrome, ...census.items] }
}
