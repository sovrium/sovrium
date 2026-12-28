/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Resolving a page's ROWS, and the passes that are scoped to them.
 *
 * `resolveAndFilterPage` is the ordered pipeline: the host record, the
 * component filters, the page-scoped specimen pass, the option sources, the row
 * expansion, then the row-scoped second passes and the data sources. The order
 * is the content — a specimen resolved before its row exists draws a control
 * for the literal string `$record.type` — so the pipeline and the passes it
 * sequences live together.
 *
 * `definedOnly` lives here rather than in a helpers module because its two
 * heaviest callers are this pipeline and the collection resolver that wraps it;
 * exporting it from the wrapper instead would point the dependency backwards.
 */

import { resolveTranslation } from '@/domain/models/app/languages/translation-resolver'
import { resolveAnsweredAccountForms } from '@/presentation/render/forms/form-ref-answered-accounts'
import { resolveFormRefOptionSets } from '@/presentation/render/forms/form-ref-option-sources'
import { resolveFormRefReaders } from '@/presentation/render/forms/form-ref-readers'
import { resolveComponentTranslationTokens } from '@/presentation/render/i18n/translation-handler'
import { narrowChannelRowLists } from '@/presentation/render/resolve/channel-row-lists'
import { foldCodeContentFrom } from '@/presentation/render/resolve/code-content-fold-resolver'
import { resolveCustomHtmlSources } from '@/presentation/render/resolve/custom-html-resolver'
import { resolvePageDataSources } from '@/presentation/render/resolve/data-source-resolver'
import { gateOnData } from '@/presentation/render/resolve/data-visibility-gate'
import { expandFieldSpecimens } from '@/presentation/render/resolve/field-specimen-resolver'
import { resolveFilePreviews } from '@/presentation/render/resolve/file-preview-resolver'
import { resolveFilterBarFieldsFrom } from '@/presentation/render/resolve/filter-bar-fields-from-resolver'
import { resolveGraphs } from '@/presentation/render/resolve/graph-resolver'
import { tablesEnvelopeReaderFor } from '@/presentation/render/resolve/graph-tables-envelope'
import { withKeptReaderState } from '@/presentation/render/resolve/kept-filter-bar-pass'
import { resolveMatrixGraphs } from '@/presentation/render/resolve/matrix-graph-resolver'
import { resolvePageParentRecord } from '@/presentation/render/resolve/page-parent-resolver'
import { applyPageLevelRecordBinding } from '@/presentation/render/resolve/page-system-record-binding'
import { expandBoundRowTemplates } from '@/presentation/render/resolve/read-model-binding'
import { resolveRecordButtonFields } from '@/presentation/render/resolve/record-button-field-resolver'
import {
  organizationFilters,
  withOrganization,
} from '@/presentation/render/resolve/record-organization'
import { recordAddresser } from '@/presentation/render/resolve/row-attachment-addresses'
import { resolveSelectOptionSources } from '@/presentation/render/resolve/select-option-source-resolver'
import { resolveSelectOptionsFrom } from '@/presentation/render/resolve/select-options-from-resolver'
import {
  indexTemplatesByName,
  resolveSpecimenSubjects,
  type SpecimenSubjectResolution,
  type SpecimenTemplates,
} from '@/presentation/render/resolve/specimen-subject-resolver'
import { resolveSheets } from '@/presentation/render/resolve/spreadsheet-document-resolver'
import { drawSystemGridPages } from '@/presentation/render/resolve/system-grid-first-page'
import { applyPageComponentFilters, gatePageComponents } from './page-component-filters'
import { resolvePageLanguage, resolvePageLocale } from './page-lang-resolver'
import type {
  ReadEndpointRecord,
  ReadEndpointRows,
} from '@/application/ports/services/page-endpoint-reads'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { RunStatusTranslator } from '@/domain/models/app/pages/automation-run-status-language'
import type { Component } from '@/domain/models/app/pages/components'
import type { CallerCapability } from '@/domain/models/app/pages/components/visibility'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

/**
 * Drop every `undefined`-valued key from an options bag: `exactOptionalPropertyTypes` refuses an
 * explicit `undefined` for an optional property, and one helper replaces a spread per argument.
 */
export function definedOnly<T extends Record<string, unknown>>(bag: T): Partial<T> {
  return Object.fromEntries(Object.entries(bag).filter(([, v]) => v !== undefined)) as Partial<T>
}

/**
 * Everything {@link resolveAndFilterPage} needs about the request.
 *
 * A NAMED interface, as {@link PageComponentFilterInput} next door: inline, it
 * would count against the function's own line budget.
 */
interface ResolveAndFilterInput {
  readonly rawPage: Page
  readonly app: App
  readonly routeParams: Readonly<Record<string, string>>
  readonly session: SessionInfo | undefined
  readonly cookies: Readonly<Record<string, string>> | undefined
  readonly db: DataSourceDb
  /**
   * The host record of a collection page (already resolved by
   * `resolveCollectionPage`). Used as the `parentRecord` for an embedded
   * `formRef`'s `inlinePrefill` resolution when the page has no
   * `dataSource: single`.
   */
  readonly collectionRecord?: Readonly<Record<string, unknown>>
  /**
   * P9: the host page's active language (the `/:lang/` URL prefix →
   * `detectedLanguage`). Threaded into `applyPageComponentFilters` so an
   * embedded `formRef` resolves its `$t:` strings against the same locale as
   * the rest of the page.
   */
  readonly detectedLanguage?: string
  /**
   * [internal ref] / a forms spec: the host page's request query string, threaded into
   * `applyPageComponentFilters` so an embedded `formRef`'s `$query` prefill
   * resolves against the host page URL.
   */
  readonly requestQuery?: Readonly<Record<string, string>>
  /** The `/:lang/` URL-prefix locale, when present. */
  readonly urlLanguage?: string
  /**
   * P9: server-side reader for a SYSTEM-backed select option source, borrowing
   * the caller's credentials. Absent, such a source resolves to no options.
   */
  readonly fetchSystemRows?: ReadEndpointRows
  /**
   * server-side reader for a page-level `{ system }` record binding,
   * borrowing the caller's credentials. Absent, the binding falls back to the
   * client-side enhancer marker instead of 404ing a render that has no caller.
   */
  readonly fetchSystemRecord?: ReadEndpointRecord
  readonly retryAddress?: string // the address a failed read's Retry opens: this one, again
  /**
   * R2b: the app whose declarations gate a component. A mount's OPERATOR app;
   * absent for a standalone app, where it is `app`.
   */
  readonly hostApp?: App
  /**
   * P10/mount: the caller's resolved powers. A mounted console renders
   * session-less, so without this the capability gates are inert there — see
   * `holdsCapability` (`visibility-filter.ts`).
   */
  readonly callerCapabilities?: readonly CallerCapability[]
}

/**
 * Resolve every named specimen subject, under whichever authority decides
 * whether a routed subject's URL is real: the specimen, or the page.
 *
 * With no `page.params`, the specimen is the only authority — a subject naming a
 * type it cannot draw has no page to show, so the route 404s (`-014`). Once the
 * page declares which segments it serves, THAT statement outranks any one
 * component: the URL is one of this page's own whatever a single specimen can
 * draw, so the refusal is reported in place and the page answers 200 (`-023`).
 * Otherwise adding a specimen to a page would silently narrow the URLs the page
 * serves, and a kit documenting EVERY catalogued type — including the ones the
 * catalogue refuses to draw — could not be a config page at all.
 *
 * `templates` is what a `subject.component` resolves against — the RENDERING
 * app's own `components[]`. Under the admin mount that list is the console's
 * followed by the operator's, so a documented template resolves and cannot
 * shadow a piece of Sovrium's chrome.
 */
const resolveNamedSubjects = (
  filteredPage: Page,
  rawPage: Page,
  routeParams: Readonly<Record<string, string>>,
  templates: SpecimenTemplates
): SpecimenSubjectResolution =>
  resolveSpecimenSubjects(
    filteredPage.components,
    routeParams,
    rawPage.params === undefined ? 'route' : 'vouched',
    templates
  )

/**
 * The specimen pass and the page it produces, or the 404 a named subject forces.
 *
 * Extracted so `resolveAndFilterPage` stays inside its line cap: the template
 * index, the resolution and the rebuilt page are one step with one outcome, and
 * splitting them across the caller only spreads that step over its neighbours.
 */
const applySpecimenSubjects = (
  filteredPage: Page,
  rawPage: Page,
  routeParams: Readonly<Record<string, string>>,
  app: App
): { readonly page: Page; readonly templates: SpecimenTemplates } | undefined => {
  const templates = indexTemplatesByName(app.components)
  const resolution = resolveNamedSubjects(filteredPage, rawPage, routeParams, templates)
  return resolution.kind === 'not-found'
    ? undefined
    : { page: { ...filteredPage, components: resolution.components }, templates }
}

/**
 * The two passes that run over EXPANDED rows, after `expandSystemRowTemplates`
 * and before `resolvePageDataSources`.
 *
 * They are one helper because they share that window exactly, and because the
 * caller is at its statement cap — not because either depends on the other.
 *
 *  - The SECOND subject pass. A `$record.` subject had no record when the first
 *    pass ran — the rows had not expanded yet — so it was left alone there and
 *    is resolved here, once per expanded row, against the value its OWN row
 *    supplied. `row` mode is what makes an undrawable one report itself in
 *    place rather than 404 the page: a URL segment is one fact about one
 *    request, but a row is one of many, and blanking an index because its
 *    eleventh row is undrawable loses the ten that were fine.
 *  - The SECOND field-specimen pass, which is the same story one vocabulary
 *    over. A `field-specimen` whose `fieldType` is `$record.<field>` names a
 *    column of the row it is expanded from, so the page-scoped pass deferred it
 *    (`expandFieldSpecimens(..., true)`); here the rows exist and each one draws
 *    its own control. It runs BEFORE `resolvePageDataSources` for the same
 *    reason the subject pass does — the markup it mints must be final by the
 *    time anything reads `content`.
 *  - the facts-not-strings rule's `code.contentFrom` fold, which turns a system endpoint's rows
 *    into ONE code block's content. It runs after the row expansion (a
 *    `contentFrom` nested inside a row template is refused at DECODE, so
 *    nothing here was minted by that pass) and strictly BEFORE
 *    `resolvePageCodeHighlights`, which reads `component.content` alone — a
 *    fold running later would ship an unattributed, uncopyable block, the exact
 *    failure a children-based workaround already has.
 *  - The `matrix` GRAPH read, which shares that window for the same two reasons
 *    the fold does and for one of its own. It runs AFTER the filters, so a
 *    matrix a visibility gate removed never spends its render-path read — a
 *    component that is not on the page must not fetch for the reader it was
 *    hidden from. It runs BEFORE `resolvePageDataSources` because it SPENDS the
 *    binding, exactly as `expandSystemRowTemplates` does: the walk below keys
 *    off `component.dataSource`, would find no `table`, and would answer a
 *    `{ system }` graph binding with a `table "undefined" not found` banner over
 *    the grid just drawn. It is the one pass here that reads the RECORD fetcher
 *    rather than the rows one, which is why this helper takes the whole input
 *    bag rather than a single fetcher: a graph is two arrays and neither is
 *    "the rows", so one envelope read answers where two rows reads could not.
 *  - The `graph` GRAPH read, immediately after it and for every one of those
 *    reasons unchanged — same envelope shape, same borrowed identity, same
 *    spent binding. It is a SEPARATE pass rather than a widening of the matrix
 *    one because the two components project the same body differently, and a
 *    shared walk would have to carry both projections to tell them apart.
 *
 *    The two are deliberately SEQUENTIAL: the endpoint derives the whole graph
 *    per call either way, so running them in parallel would buy nothing.
 *  - The first page of each grid over a system endpoint, its channel's opening known.
 */
/**
 * The `$t:` resolver the graph and matrix passes project THROUGH, or
 * `undefined` for a page whose app declares no dictionary.
 *
 * Built here rather than inside those resolvers so they stay ignorant of i18n,
 * and derived from `resolvePageLanguage` rather than from a second reading of
 * the same inputs: the active language is a precedence — URL prefix, then the
 * page's own `meta.lang`, then detection, then the default — and a page whose
 * caption resolved against one language while its heading resolved against
 * another is the exact defect a second copy of that chain produces.
 */
function componentLocalizerFor(
  page: Page,
  input: ResolveAndFilterInput
): ((component: Component) => Component) | undefined {
  const { languages } = input.app
  if (!languages?.translations) return undefined
  const { lang } = resolvePageLanguage(page, languages, input.detectedLanguage, input.urlLanguage)
  return (component) => resolveComponentTranslationTokens(component, lang, languages)
}

/**
 * The key translator a run page's server-side read relabels its statuses through, or `undefined`
 * for an app with no dictionary. The same language precedence as {@link componentLocalizerFor}, so
 * a status reads in the language of the label beside it. A key the app does not translate answers
 * `undefined`, and the English word stands.
 */
function keyTranslatorFor(
  page: Page,
  input: ResolveAndFilterInput
): RunStatusTranslator | undefined {
  const { languages } = input.app
  if (!languages?.translations) return undefined
  const { lang } = resolvePageLanguage(page, languages, input.detectedLanguage, input.urlLanguage)
  return (key) => {
    const word = resolveTranslation(key, lang, languages)
    return word === key ? undefined : word
  }
}

async function applyRowScopedPasses(
  page: Page,
  routeParams: Readonly<Record<string, string>>,
  input: ResolveAndFilterInput,
  templates: SpecimenTemplates
): Promise<Page> {
  const rowSubjects = resolveSpecimenSubjects(page.components, routeParams, 'row', templates)
  const withRowSubjects: Page =
    rowSubjects.kind === 'resolved' ? { ...page, components: rowSubjects.components } : page
  const withRowFields: Page = {
    ...withRowSubjects,
    components: expandFieldSpecimens(withRowSubjects.components),
  }
  const folded = await foldCodeContentFrom(withRowFields, input.fetchSystemRows)
  const localize = componentLocalizerFor(page, input)
  const locale = resolvePageLocale(page, input)
  const tables = tablesEnvelopeReaderFor({ ...input, locale })
  const withMatrices = await resolveMatrixGraphs(folded, input.fetchSystemRecord, localize, tables)
  const graphed = await resolveGraphs(withMatrices, input.fetchSystemRecord, localize, tables)
  const narrowed = narrowChannelRowLists(graphed, input.requestQuery, input)
  return drawSystemGridPages(narrowed, { db: input.db, locale, localize })
}

/**
 * The component filters, with what every embedded form reads (its choices, and whether this
 * account answered it) read first: it renders inside that synchronous pass, which reads nothing.
 */
async function filterComponents(
  boundPage: Page,
  hostRecord: Readonly<Record<string, unknown>> | undefined,
  input: ResolveAndFilterInput
): Promise<Page> {
  const { app, session, cookies, db } = input
  const request = {
    rawPage: boundPage,
    app,
    session,
    parentRecord: hostRecord,
    detectedLanguage: input.detectedLanguage,
    requestQuery: input.requestQuery,
    urlLanguage: input.urlLanguage,
    callerFieldReader: db.callerFieldReader,
    viewerIdentity: db.viewerIdentity,
    ...definedOnly({ hostApp: input.hostApp, callerCapabilities: input.callerCapabilities }),
  }
  // Choices are read over the GATED tree, data gates included: a form gated away is not read.
  const gatedComponents = await gateOnData(gatePageComponents(request), input)
  const [formOptions, formReaders, answeredAccountForms] = await Promise.all([
    resolveFormRefOptionSets(gatedComponents, { app, db, session, cookies }),
    resolveFormRefReaders(gatedComponents, { app, db, session }),
    resolveAnsweredAccountForms(gatedComponents, { app, db, session }),
  ])
  const filters = { formOptions, formReaders, gatedComponents, cookies, answeredAccountForms }
  return applyPageComponentFilters({ ...request, ...filters })
}

/**
 * The page-level `dataSource: { mode: single }` record, gated for THIS visitor
 * the way the records API gates it (`resolvePageParentRecord`): `'not-found'`
 * for a record that does not exist AND for one the visitor may not read, so a
 * page cannot be used to learn which ids exist (S1). A readable record comes
 * back less the columns the visitor may not read. `undefined` when the page
 * declares no such binding.
 */
async function resolveGatedParentRecord(
  input: ResolveAndFilterInput
): Promise<Readonly<Record<string, unknown>> | 'not-found' | undefined> {
  const { rawPage, routeParams } = input
  const resolution = await resolvePageParentRecord(rawPage, routeParams, input)
  if (resolution.kind === 'none') return undefined
  return resolution.kind === 'not-found' ? 'not-found' : withOrganization(resolution.record, input)
}

/** A page past its head phase, resolved: the page, the 401 of a guarded filter, or its own 404. */
type ResolvedSections = Page | { readonly unauthorized: true } | undefined

/**
 * The HEAD PHASE of a page's resolution, then the rest through `from`.
 *
 * The head phase reads the page's own record: the Y-5 page-level
 * `dataSource: { mode: 'single' }`, gated as the records API gates it, and the
 * `{ system }` detail binding, read through `fetchSystemRecord` as the CALLER
 * (without a fetcher, a static build, the arm falls back to the client-side
 * `page-record-system` marker). A record that is missing or that this caller
 * cannot read is the page's own 404, `undefined`, decided here, before any
 * section is resolved. `from` is then handed the page as bound and the step
 * resolving its components (`resolveSections`): it finishes the page whole, or
 * in sections, each from the same bound page (`page-sections.ts`).
 */
export async function resolveAndFilterPage<R>(
  input: ResolveAndFilterInput,
  from: (bound: Page, finish: (page: Page) => Promise<ResolvedSections>) => Promise<R>
): Promise<R | undefined> {
  const { rawPage, app, routeParams, db, collectionRecord } = input
  const parentRecord = await resolveGatedParentRecord(input)
  if (parentRecord === 'not-found') return undefined
  const hostRecord = parentRecord ?? collectionRecord // the single-mode record, else the collection's
  const binding = await applyPageLevelRecordBinding(rawPage, routeParams, hostRecord, {
    fetchSystemRecord: input.fetchSystemRecord,
    retryAddress: input.retryAddress,
    translate: keyTranslatorFor(rawPage, input),
    recordText: db.recordText,
    addressRecord: recordAddresser(app, db.signFileUrl),
  })
  if (binding.kind === 'not-found') return undefined
  return from(binding.page, (page) => resolveSections(page, hostRecord, input))
}

/**
 * Resolve the components of a page whose own record is bound: the component
 * filters (`expandFormRefs` reads the host record for `inlinePrefill`), then
 * every data source. `{ unauthorized: true }` when a `$currentUser` filter
 * trips the auth guard; `undefined` for a 404 a component decides.
 */
async function resolveSections(
  boundPage: Page,
  hostRecord: Readonly<Record<string, unknown>> | undefined,
  input: ResolveAndFilterInput
): Promise<ResolvedSections> {
  const { rawPage, app, routeParams, session, cookies, db } = input
  const filteredPage = await filterComponents(boundPage, hostRecord, input)

  // A `$param` naming no drawable type is the page's own 404 (see {@link resolveNamedSubjects}).
  const specimens = applySpecimenSubjects(filteredPage, rawPage, routeParams, app)
  if (specimens === undefined) return undefined
  // Bars' fields and choice options BEFORE the rows walk (bindings REMOVED); no table is a 404.
  const organizationOf = await organizationFilters(input.requestQuery, input)
  const bars = resolveFilterBarFieldsFrom(specimens.page, { app, session, organizationOf })
  const fromFields = resolveSelectOptionsFrom(bars, { app, session, routeParams })
  if (fromFields === undefined) return undefined
  const withSelectOptions = await resolveSelectOptionSources(fromFields, {
    app,
    session,
    cookies,
    db,
    fetchSystemRows: input.fetchSystemRows,
    translate: keyTranslatorFor(rawPage, input),
  })

  // Bind each read model, then clone a child template once per row of a SYSTEM read endpoint
  // (`expandDataSourceChildren`), BEFORE `resolvePageDataSources`, which finds a spent binding tableless.
  const withSystemRows = await expandBoundRowTemplates(withSelectOptions, input, db)
  if ('unauthorized' in withSystemRows) return withSystemRows

  const rowScoped = await withKeptReaderState(withSystemRows, input, (page) =>
    applyRowScopedPasses(page, routeParams, input, specimens.templates)
  )
  const resolved = await resolvePageDataSources(rowScoped, app, routeParams, {
    session,
    cookies,
    db,
  })
  if (resolved === undefined) return undefined
  if ('unauthorized' in resolved) return { unauthorized: true }
  const withHtml = await resolveCustomHtmlSources(await resolveSheets(resolved, input))
  return resolveFilePreviews(await resolveRecordButtonFields(withHtml, input), { app, db })
}
