/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A page as it is served to one reader: the tree a press of one of its buttons
 * is judged on.
 *
 * A page she is not served holds nothing for her: its `access` rule refuses
 * her, its shared password was not typed, it is a signing page she holds no
 * signing session of, a form it embeds does not let her in, or the record it is
 * about is one she may not read.
 *
 * Otherwise it takes the steps the page renderer takes, in its order and
 * through the same functions: the placements drawn
 * (`placement-expansion-service.ts`), what she is not shown dropped with all it
 * holds (`component-prune-service.ts`), the rows and columns kept from her
 * (`row-gates-service.ts`), a button opening a create sheet she may not create
 * through (`create-sheet-opener-service.ts`), the overlays nothing left on the
 * page opens (`overlay-trigger-service.ts`), the forms she is not offered
 * (`form-placement-service.ts`), and what the tables and the account lists she
 * may not read leave out (`unreadable-component-service.ts`).
 *
 * `record`, `query`, `declares` and `runtime` are not asked
 * (`component-session-visibility-service.ts`): they read a row, the address or
 * the deployment, none of which is the reader, so a component they keep off a
 * page still counts here, as an opener does whatever its `query`.
 */

import { pruneNodes } from './component-prune-service'
import { isShownToSession, sessionHoldsCapability } from './component-session-visibility-service'
import { createSheetTables, opensNoRefusedCreateSheet } from './create-sheet-opener-service'
import { readEmbeddedFormRef } from './embedded-form-ref'
import { embeddedFormsServe } from './embedded-forms-service'
import { isFormRefOffered, placesUnservedForm } from './form-placement-service'
import { withoutUnopenedOverlays } from './overlay-trigger-service'
import { checkPageAccess } from './page-access-check'
import { hasSharedPassword } from './password-page-lookup-service'
import { drawnItems } from './placement-expansion-service'
import { gateCapabilityColumns, gateCommandRows } from './row-gates-service'
import { isSigningPageName } from './signing-page-name-service'
import { readsPageRecord, withoutUnreadableComponents } from './unreadable-component-service'
import type { TableReader } from './component-read-plan-service'
import type { App } from '@/domain/models/app'

type Page = NonNullable<App['pages']>[number]

/** Who a page is served to: her session, and what the request says beside it. */
export interface PageReader extends TableReader {
  /** Whether she typed the shared password of `page`; absent, she typed none. */
  readonly hasUnlocked?: ((page: Page) => boolean) | undefined
  /** Whether this request carries a signing session shown on `page`; absent, it carries none. */
  readonly signsOn?: ((page: Page) => boolean) | undefined
  /** The time of the request, in milliseconds; absent, a role's dated access has ended. */
  readonly now?: number | undefined
}

/** What she is shown of `authored`, from who she is alone. */
const shownTo = (
  authored: readonly unknown[],
  app: App,
  { session }: PageReader
): readonly unknown[] => {
  const sheets = createSheetTables(authored)
  const keep = (node: unknown): boolean =>
    isShownToSession(node, session, app) &&
    opensNoRefusedCreateSheet(node, sheets, { session, app })
  return pruneNodes(authored, {
    keep,
    reshape: (node) =>
      gateCommandRows(
        gateCapabilityColumns(node, (capability) =>
          sessionHoldsCapability(capability, session, app)
        ),
        keep
      ),
  })
}

/** `components` less every form placed there that she is not offered. */
const withoutUnofferedForms = (
  components: readonly unknown[],
  app: App,
  { session, now = Number.POSITIVE_INFINITY }: PageReader
): readonly unknown[] =>
  pruneNodes(components, {
    keep: (node) => {
      const formRef = readEmbeddedFormRef(node)
      if (formRef === undefined) return true
      return (
        isFormRefOffered(formRef, app, session) && !placesUnservedForm(node, app, { session, now })
      )
    },
  })

/** Whether the page itself opens to her, before anything of it is drawn. */
const opensTo = (page: Page, app: App, reader: PageReader): boolean =>
  checkPageAccess(page.access, app, reader.session).allowed &&
  (!hasSharedPassword(page) || reader.hasUnlocked?.(page) === true) &&
  (!isSigningPageName(app, page.name) || reader.signsOn?.(page) === true) &&
  readsPageRecord(page, app, reader)

/**
 * The components of `page` served to `reader`, every placement of a template
 * inlined: none when the page is not served to her.
 */
export const drawnForReader = (page: Page, app: App, reader: PageReader): readonly unknown[] => {
  if (!opensTo(page, app, reader)) return []
  const authored = drawnItems(page.components ?? [], app.components ?? [])
  if (!embeddedFormsServe(authored, app, reader.session)) return []
  const opened = withoutUnopenedOverlays(authored, shownTo(authored, app, reader)) ?? []
  return withoutUnreadableComponents(withoutUnofferedForms(opened, app, reader), app, reader)
}
