/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The component-filter pipeline: everything that turns a DECLARED page's
 * component list into the list this caller is served.
 *
 * One ordered pass — capability gate, visibility, the two CRUD write gates,
 * `formRef` expansion, field specimens, table of contents, drawer dispatches,
 * command palette — and the order between them is load-bearing, which is why
 * the whole pipeline is one function in one file rather than a composition
 * spread across its callers.
 *
 * The gates themselves live next door (`page-access-gating.tsx`,
 * `page-crud-gating.tsx`); this module decides when each runs.
 */

import { answeredFormNamesIn } from '@/domain/models/app/forms/form-one-response-service'
import { isEngineOrganizationPage } from '@/domain/models/app/pages/engine-built-page-service'
import { withoutUnopenedOverlays } from '@/domain/models/app/pages/overlay-trigger-service'
import { resolvePageQueryValues } from '@/domain/models/app/pages/query-props'
import {
  drawsSeveralForms,
  repeatedFormNames,
  type FormRefOptionSets,
} from '@/presentation/render/forms/form-ref-option-sources'
import {
  expandFormRefs,
  type FormRefExpansionContext,
} from '@/presentation/render/forms/form-ref-resolver'
import { hostRecordTableOf } from '@/presentation/render/forms/record-prefill-resolver'
import { resolvePageLanguage } from '@/presentation/render/page/page-lang-resolver'
import { renderEnv } from '@/presentation/render/page/render-env'
import { isSpecimenDrawing } from '@/presentation/render/page/specimen-drawing'
import { markDrawerFieldAccess } from '@/presentation/render/props/resolve-record-drawer-access'
import { markRelatedGuestCaller } from '@/presentation/render/props/resolve-record-drawer-related'
import { applyCallerCapabilityGate } from '@/presentation/render/resolve/caller-capability-gate'
import { withoutWrittenMarks } from '@/presentation/render/resolve/carried-part-marks'
import { expandFieldSpecimens } from '@/presentation/render/resolve/field-specimen-resolver'
import { withMenuPrintButtons } from '@/presentation/render/resolve/menu-print-buttons'
import { groupMessageAuthors } from '@/presentation/render/resolve/message-author-resolver'
import { resolveOpenDrawerDispatches } from '@/presentation/render/resolve/open-drawer-dispatch-resolver'
import { withMenuImportButtons } from '@/presentation/render/resolve/open-import-gate'
import { markAddressedDialogs } from '@/presentation/render/resolve/overlay-triggers'
import { markRelatedCreates } from '@/presentation/render/resolve/related-create-stamp'
import { resolveRuntimeCapabilities } from '@/presentation/render/resolve/runtime-capability-resolver'
import { resolvePageToc } from '@/presentation/render/resolve/toc-resolver'
import { applyViewerIdentityConditions } from '@/presentation/render/resolve/viewer-identity-gate'
import { applyVisibilityToComponents } from '@/presentation/render/resolve/visibility-filter'
import {
  markSignInForms,
  stripAuthActionsIfUnconfigured,
  stripUnconfiguredOAuthForms,
} from './page-access-gating'
import {
  buildCommandPaletteComponent,
  hasAuthoredPalette,
  withNavigablePages,
  withSearchTableLabels,
} from './page-command-palette'
import {
  applyCrudCreatePermissions,
  applyCrudDeletePermissions,
  applyCrudUpdatePermissions,
  applyDrawerWritePermissions,
  withholdUnofferedFormRefs,
} from './page-crud-gating'
import { withDataReads, withRecordReads } from './page-data-reads'
import { withDrawnFields, type OpenedFields } from './page-drawn-fields'
import { withGridRecordLanguage } from './page-grid-record-language'
import { withholdClosedFieldWrites } from './page-step-gating'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { ViewerIdentity } from '@/domain/models/app/pages/component-session-visibility-service'
import type { CallerCapability } from '@/domain/models/app/pages/components/visibility'
import type { CallerFieldReader } from '@/domain/models/app/tables/field-read-filter-service'
import type { FormRefReaders } from '@/presentation/render/forms/form-ref-readers'

/**
 * Inputs to {@link applyPageComponentFilters}. An options object rather than a
 * positional list: the pipeline takes a per-request locale, a request query and
 * a URL-prefix locale, and a seventh positional argument is a call site nobody
 * can read.
 */
interface PageComponentFilterInput {
  readonly rawPage: Page
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly parentRecord: Readonly<Record<string, unknown>> | undefined
  readonly detectedLanguage?: string
  readonly requestQuery?: Readonly<Record<string, string>>
  readonly urlLanguage?: string
  /**
   * The app whose DECLARATIONS `visibility.declares` / `unlessDeclares` are
   * read from. A mounted console renders its own preset pages, but "does this
   * instance automate?" is a fact only the OPERATOR's config answers. Absent
   * for a standalone app, where the two are the same object.
   */
  readonly hostApp?: App
  /**
   * The caller's resolved powers, when the route layer knows them and the
   * renderer does not. A mounted console renders session-less by design, so
   * `visibility.capability` and an action column's `capability` would otherwise
   * be inert there — see `holdsCapability` in `visibility-filter.ts` for why
   * the POWERS travel and the session does not.
   */
  readonly callerCapabilities?: readonly CallerCapability[]
  /**
   * The mounted console caller's role and groups. Like the powers above, the
   * route layer knows them and the session-less render does not; they decide
   * only which fields her record sheet shows and lets her edit.
   */
  readonly callerFieldReader?: CallerFieldReader | undefined
  /** Who reads a mounted console, for the gates `viewer-identity-gate.ts` answers from it. */
  readonly viewerIdentity?: ViewerIdentity | undefined
  /** The table-backed choices of each embedded form, read before this pass. */
  readonly formOptions?: FormRefOptionSets
  /** The table each embedded form writes to, as this reader may see it. */
  readonly formReaders?: FormRefReaders
  /** The request's cookies: a form this browser has answered draws its notice in an embed. */
  readonly cookies?: Readonly<Record<string, string>> | undefined
  /** The embedded forms taking one answer per account that this reader has answered. */
  readonly answeredAccountForms?: ReadonlySet<string>
  /**
   * The tree {@link gatePageComponents} already produced for this request,
   * when the caller needed it first; computed here when absent.
   */
  readonly gatedComponents?: Page['components']
  /** What a role this reader has on a record opens to her on the page's boards. */
  readonly openedFields?: OpenedFields
}

/**
 * What an embedded `formRef` needs from the host request, with every absent
 * input left out rather than set to `undefined`.
 */
function formRefContext(
  input: PageComponentFilterInput,
  activeLang: string,
  components: Page['components']
): FormRefExpansionContext {
  const { parentRecord, requestQuery, formOptions, formReaders, session } = input
  const parentTable = hostRecordTableOf(input.rawPage)
  return {
    ...(parentRecord !== undefined ? { parentRecord } : {}),
    ...(parentTable !== undefined ? { parentTable } : {}),
    session,
    activeLang,
    repeatedForms: repeatedFormNames(components, session, input.app),
    severalForms: drawsSeveralForms(components, session, input.app),
    // Host request query for embedded `$query` prefill.
    ...(requestQuery !== undefined ? { query: requestQuery } : {}),
    ...(formOptions !== undefined ? { formOptions } : {}),
    ...(formReaders !== undefined ? { formReaders } : {}),
    answeredForms: new Set([
      ...answeredFormNamesIn(input.app.forms, input.cookies),
      ...(input.answeredAccountForms ?? []),
    ]),
  }
}

/**
 * The ACCESS half of {@link applyPageComponentFilters}: every gate that
 * removes a component this viewer may not have — auth-unconfigured actions,
 * caller powers, `when` / `roles` / `condition`, the overlays those left with
 * no trigger, and the CRUD create/update permissions.
 *
 * Exported because a read that must happen BEFORE the synchronous filter pass
 * (the choices of an embedded form, `resolveFormRefOptionSets`) has to walk
 * the tree this viewer will actually receive: a form inside a dialog whose
 * only trigger is gated away must not cost — or reveal to a log — a read of
 * its choices.
 */
export function gatePageComponents(
  input: Omit<
    PageComponentFilterInput,
    'formOptions' | 'formReaders' | 'gatedComponents' | 'answeredAccountForms' | 'openedFields'
  >
): Page['components'] {
  const { rawPage, app, session, requestQuery } = input
  const authStripped = stripAuthActionsIfUnconfigured(
    withoutWrittenMarks(rawPage.components),
    !!app.auth
  )
  // Resolved ONCE for the request (see R7 below): the sign-in forms' recovery
  // link reads its `email` member rather than the environment.
  const hostApp = input.hostApp ?? app
  const env = renderEnv()
  const runtimeCapabilities = resolveRuntimeCapabilities(hostApp, env)
  const oauthFiltered = markSignInForms(
    stripUnconfiguredOAuthForms(authStripped, app, env, isSpecimenDrawing()),
    app,
    runtimeCapabilities.includes('email')
  )
  // The CALLER-power gate runs before the three session gates below and EXCLUDES rather
  // than hiding — a CSS-hidden action column would still ship every row action's endpoint
  // to a caller forbidden to call it (S1/S4). Running it first is what makes the
  // composition an AND: a component whose capability is met still faces `when` / `roles` /
  // `condition` unchanged.
  //
  // The declaration gate rides the same pass: `declares` / `unlessDeclares` ask what the HOST
  // declares rather than what the caller may do, and they need the same exclusion — shipping
  // both halves of an alternating body and hiding one tells a reader-of-source the instance
  // has a capability it does not have.
  //
  // The URL-STATE gate rides it too: `visibility.query` must EXCLUDE (both halves of an
  // alternating body in the bytes is a lie to everything that reads HTML) and must RECURSE
  // (the gated body is a block inside the panel that frames it). The values are clamped here
  // rather than in the gate so a predicate can only ever be compared against a member of the
  // declared `enum`.
  //
  // `runtime` / `unlessRuntime` ride it as well, and are the one gate whose answer the
  // renderer cannot compute for itself — the env half is a fact about the DEPLOYMENT. It is
  // resolved HERE, once per request, rather than inside the gate: `isAiProviderConfigured`
  // takes its snapshot as an argument so it stays trivially testable. The resolver is handed
  // `hostApp`, never the preset — a mounted console must answer about the operator's app, not
  // about itself. A session-less render (a mounted console) answers its `$user.id` /
  // `$user.email` conditions and `when: authenticated` from the viewer's identity before the
  // session gates.
  const identityGated =
    session === undefined
      ? applyViewerIdentityConditions(oauthFiltered, input.viewerIdentity)
      : oauthFiltered
  // A menu's Import and print items press a hidden button, gated below as any is.
  const withMenuButtons = withMenuPrintButtons(withMenuImportButtons(identityGated))
  const capabilityGated = applyCallerCapabilityGate(withMenuButtons, {
    session,
    app,
    hostApp,
    lang: resolvePageLanguage(rawPage, app.languages, input.detectedLanguage, input.urlLanguage)
      .lang,
    runtimeCapabilities,
    queryValues: resolvePageQueryValues(rawPage.query, requestQuery),
    ...(input.callerCapabilities !== undefined
      ? { grantedCapabilities: input.callerCapabilities }
      : {}),
  })
  // An overlay goes with the triggers that open it: when the two gates above
  // left this viewer none of them, the dialog/drawer they addressed is removed
  // too, rather than shipped (and, for a dialog with no trigger to wait on,
  // shown open).
  //
  // Every dialog a trigger in the page config names is then marked as having
  // an opener, so it mounts closed and waits for it — even when that trigger is
  // not drawn yet (an unopened tab panel, another view of the page).
  const visibilityFiltered = markAddressedDialogs(
    oauthFiltered,
    withoutUnopenedOverlays(
      oauthFiltered,
      applyVisibilityToComponents(capabilityGated, session, app)
    )
  )
  const reader = { app, session }
  const createPermFiltered = withholdUnofferedFormRefs(
    applyCrudCreatePermissions(visibilityFiltered, reader),
    app,
    session
  )
  const updatePermFiltered = applyCrudUpdatePermissions(createPermFiltered, reader)
  const drawersGated = applyDrawerWritePermissions(updatePermFiltered, reader)
  const deletePermFiltered = applyCrudDeletePermissions(drawersGated, reader)
  return withholdClosedFieldWrites(deletePermFiltered, reader, rawPage)
}

/** Where this reader may create the record a link's picker did not find. */
const withRelatedCreates = (
  components: Parameters<typeof markRelatedCreates>[0],
  { app, session, callerCapabilities }: PageComponentFilterInput
) =>
  markRelatedCreates(components, {
    ...{ app, session },
    ...(callerCapabilities && { granted: new Set(callerCapabilities) }),
  })

/** Opted out, or the engine's page to choose or open an organisation, which nothing surrounds. */
const drawsNoPalette = (app: App, page: Page): boolean =>
  app.palette?.enabled === false || isEngineOrganizationPage(page)

export function applyPageComponentFilters(input: PageComponentFilterInput): Page {
  const { rawPage, app, session, detectedLanguage, urlLanguage } = input
  const updatePermFiltered = input.gatedComponents ?? gatePageComponents(input)
  // Resolve the host page's active language the SAME way the page's own `$t:`
  // components resolve (URL prefix > page.meta.lang > detectedLanguage >
  // default) so an embedded `formRef` localizes its `$t:` title/label/onSuccess
  // to match the rest of the page rather than always the default locale.
  const activeLang = resolvePageLanguage(rawPage, app.languages, detectedLanguage, urlLanguage).lang
  const expanded = expandFormRefs(
    updatePermFiltered,
    app,
    formRefContext(input, activeLang, updatePermFiltered)
  )
  // The design-system catalog's field-type specimens: render-time-only
  // descriptors the admin surface builder emits, expanded into the control the
  // crud form draws for that field type. Runs AFTER `expandFormRefs` (a
  // specimen is never inside an embedded form, but the walk is cheap and the
  // ordering keeps every synthesizer in one contiguous block) and BEFORE
  // `resolvePageToc`, which must see final markup. Recurses into `children` —
  // catalog specimens sit four levels deep, unlike a top-level `formRef`.
  //
  // `true` DEFERS a specimen whose `fieldType` is a `$record.` reference: the
  // rows it names are read later, in `expandSystemRowTemplates`, and expanding
  // it here would draw a generic control for the literal string `$record.type`.
  // `applyRowScopedPasses` finishes those, once per expanded row.
  const specimensExpanded = expandFieldSpecimens(expanded, true)
  // Assign anchor ids to heading components and plumb them onto any `type:
  // 'toc'` components on the page. Runs AFTER expandFormRefs so
  // collection-resolved + formRef-expanded headings are visible, BEFORE the
  // synthesized `command-palette` is appended (the palette is a sibling overlay
  // and never contains author headings). What each grid, board and list draws:
  // its reads ask those fields alone.
  const withToc = withDrawnFields(resolvePageToc(groupMessageAuthors(specimensExpanded)), input)
  // Tag any drawer referenced by a sibling `onRowClick.action ===
  // 'openSheet'` with `_openDrawerDispatchedById` so its island starts
  // closed (defaultOpen=false). The data-table row-click handler dispatches
  // a `sovrium:open-drawer` CustomEvent to open the matching drawer.
  // A drawer's `related` sections must answer an anonymous caller the way the
  // records API does, and only this pass knows whether the app has auth — see
  // `RELATED_GUEST_CALLER_KEY`.
  // Likewise its fields: what the reader may read and write needs the whole
  // `app`, which the drawer's renderer does not hold.
  const hostApp = input.hostApp ?? app
  const mounted = input.hostApp !== undefined && input.hostApp !== app
  const dataReader = { session, fieldReader: input.callerFieldReader }
  const withDrawerDispatches = withDataReads(
    withGridRecordLanguage(
      withSearchTableLabels(
        markDrawerFieldAccess(
          markRelatedGuestCaller(
            withRelatedCreates(resolveOpenDrawerDispatches(withToc ?? []), input),
            app.auth === undefined ? 'open' : session === undefined ? 'guest' : undefined
          ),
          app,
          session,
          { capabilities: input.callerCapabilities, hostApp, fieldReader: input.callerFieldReader }
        ),
        {
          hostApp,
          session,
          mounted,
          fieldReader: input.callerFieldReader,
          lang: activeLang,
          pagesApp: app,
        }
      ),
      // A grid of translatable content reads it in the console's default language,
      // or the page's own (`page-grid-record-language.ts`).
      { hostApp, mounted, lang: activeLang }
    ),
    // What each data element reads, so a write refreshes exactly those it concerns.
    hostApp,
    dataReader
  ) as ReturnType<typeof markDrawerFieldAccess>
  // And what the page's own record is computed from.
  const drawnWith = (components: Page['components']): Page => ({
    ...withRecordReads(rawPage, hostApp, dataReader),
    components,
  })
  // The platform Cmd+K command palette is appended to every page by default.
  // An app may opt out via `palette: { enabled: false }` — e.g. when it
  // ships its own search overlay also bound to Cmd+K, so both would otherwise
  // open on the same keystroke. When opted out, the synthesized component is
  // omitted entirely (and with it the palette's global keybinding).
  if (drawsNoPalette(app, rawPage)) {
    return drawnWith(withDrawerDispatches)
  }
  // A page that AUTHORS a palette carries exactly the one it declared. The
  // engine appends nothing on top — see `hasAuthoredPalette`.
  const synthesized = buildCommandPaletteComponent(app, session, hostApp)
  if (hasAuthoredPalette(withDrawerDispatches)) {
    return drawnWith(
      withNavigablePages(withDrawerDispatches, synthesized, app, session) as Page['components']
    )
  }
  return drawnWith([...withDrawerDispatches, synthesized])
}
