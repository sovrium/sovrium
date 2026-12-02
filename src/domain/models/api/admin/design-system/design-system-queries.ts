/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The query parameters of the design-system reads: the JSON export
 * (`GET /api/admin/design-system.json`) and the catalogue's fixture rows.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/**
 * The query the catalogue's fixture-row read carries.
 *
 * One optional cap, for the same reason the component-type detail carries one:
 * the console needs a SHORT list and an EMPTY one to draw the states a `table`
 * or a `form` specimen has, and the endpoint should not learn what "short"
 * means. It caps the fixture rather than generating rows — `?rows=0` is the
 * empty state, `?rows=2` is a short list, omitted is the whole fixture.
 *
 * A cap on the existing address rather than a sibling endpoint: no new path, no
 * new guard entry, nothing to keep in sync, and it is the idiom this family
 * already speaks (`?key=`, `?group=`, `?subject=`, `?routesLimit=`).
 *
 * ─── AND THE PAGE WINDOW A BOUND GRID SENDS ────────────────────────────────
 *
 * `page` and `limit` are DECLARED rather than tolerated, because the fixture is
 * now deeper than one page. A bound grid appends them to every request
 * (`buildSystemQueryString`), and while the fixture was three rows they were
 * harmlessly accepted and ignored — three rows are one page at any page size.
 * Past a page that stops being harmless: the grid renders a pager reading
 * `1-10 of 30` over a handler that serves all thirty rows and never moves the
 * window, so the pager announces pages it cannot reach.
 *
 * The cap applies FIRST and the window selects from what survives it, so
 * `?rows=10&limit=5` is five rows out of ten and never five out of thirty.
 *
 * `Schema.String` on all three because a query param always IS one. The
 * conversion to a number lives beside the handler that slices with it, so an
 * unusable value is ignored rather than turned into a 400 — see
 * `parseOptionalCap` and `parseOptionalPositive` there.
 *
 * ─── NOT `strictKeys`, UNLIKE EVERY OTHER QUERY IN THIS FAMILY ─────────────
 *
 * The sibling reads are addressed by a console page and nothing else, so a
 * param they do not declare is a typo worth refusing. This one is BOUND: a
 * `table`, `list`, `gallery` or `kanban` specimen points a system source at it,
 * and the same grid also sends `sort`, `q` and `cursor`. Under `strictKeys` the
 * first such grid would be answered 400, and the catalogue page documenting
 * `table` would draw a validation error instead of a table.
 *
 * So an undeclared key is still tolerated and simply not implemented. What is
 * no longer true is the old reason for being relaxed about ALL of them — that
 * "the fixture is three rows, which is one page at any page size and one order
 * at any sort". The two that carry a page now have a declaration; `sort` does
 * not, and a grid that sends one gets the fixture's own order.
 */
export const specimenRowsQuerySchema = Schema.Struct({
  rows: optionalField(
    Schema.String.annotate({
      description:
        'Cap the fixture at this many rows. `0` serves the empty state. Omitted, the whole fixture is served.',
      examples: ['0', '2'],
    })
  ),
  page: optionalField(
    Schema.String.annotate({
      description: '1-indexed page of the capped fixture. Ignored without a `limit`.',
      examples: ['1', '3'],
    })
  ),
  limit: optionalField(
    Schema.String.annotate({
      description:
        'Page size. Omitted, the whole capped fixture is served. `total` describes the capped fixture either way, so a pager can say `1-10 of 30`.',
      examples: ['10'],
    })
  ),
}).annotate({
  identifier: 'SpecimenRowsQuery',
})

/** @public */
export type SpecimenRowsQuery = typeof specimenRowsQuerySchema.Type

/**
 * The colour mode a token document describes.
 *
 * `light` is the document `GET /api/admin/design-system.json` has always
 * served, and it stays byte-identical: asking for it by name answers exactly
 * what asking for nothing answers. `dark` is the same tree with the colours the
 * app paints under `.dark` — the operator's `design.darkColors` over the
 * inherited dark defaults — and every other group unchanged, because a mode
 * changes colours and nothing else.
 *
 * Two literals and no more. A third value is refused rather than read as
 * light, for the reason the CLI refuses an unknown `--format`: a caller asking
 * for a mode the app does not have, and receiving the light document, has no
 * way to learn it was given something else.
 *
 * @public Read by the JSON export's query (below), the CLI's `--mode` and the
 * bundle manifest's `modes`.
 */
export const designSystemModeSchema = Schema.Literals(['light', 'dark']).annotate({
  description:
    'Which colour mode the token document describes. `light` (the default) is the document served without the parameter; `dark` swaps in the colours the app paints in dark mode.',
  identifier: 'DesignSystemMode',
})

/** @public */
export type DesignSystemMode = typeof designSystemModeSchema.Type

/**
 * Query parameters for `GET /api/admin/design-system.json`.
 *
 * `flat` is opt-in BY NAME and by PRESENCE: any value, empty included, switches
 * the body to the `{ items, total }` row projection (`flatTokensResponseSchema`);
 * absent, the body is the DTCG document, byte-identical to what it has always
 * been. A plain optional string because the handler tests presence, not value.
 *
 * `mode` is DECODED, unlike `flat`, because its value matters: an unknown mode
 * is a 400 naming the accepted values. Omitted, the document is the light one.
 * The two compose — `?flat=1&mode=dark` is the dark document as rows.
 *
 * One schema under the identifier the query has always been published as, so
 * the published contract gains an optional parameter and nothing else.
 *
 * @public The query schema the JSON export decodes and publishes.
 */
export const designSystemJsonQuerySchema = Schema.Struct({
  flat: optionalField(
    Schema.String.annotate({
      description:
        'Present (any value, `1` by convention) to receive the tokens as flat rows instead of the DTCG document.',
      examples: ['1'],
    })
  ),
  mode: optionalField(designSystemModeSchema),
}).annotate({ identifier: 'DesignSystemJsonQuery' })

/** @public */
export type DesignSystemJsonQuery = typeof designSystemJsonQuerySchema.Type
