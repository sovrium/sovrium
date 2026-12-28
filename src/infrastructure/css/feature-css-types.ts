/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { drawsDeviceApproval } from '@/domain/models/app/auth/device-approval-page-service'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { isMarkdownSourceFile } from '@/domain/models/app/pages/markdown-source-file-service'
import { declaredFormCssParts } from '@/infrastructure/css/form-css-parts'
import type { App } from '@/domain/models/app'

/**
 * The page FEATURES whose classes ride a group of their own in the generated
 * stylesheet table, beside the component types.
 *
 * Six things a page draws are switched on by a config key rather than by a
 * component node, so no component-type walk can see them: the markdown article
 * a page renders in place of its components, the presence indicator a
 * `presence: true` page mounts, the consent banner an app with a `consent`
 * block shows, the neutral page a signing link that no longer works answers,
 * served only on the signing pages an app's `signatures` flows name, the pages
 * where a person chooses or opens an organisation, and the
 * hosted form an app's `forms` block serves on its own page or embeds in a
 * page or a dialog. Their classes are attributed to these pseudo-types, and an
 * app that switches a feature on declares the matching one
 * ({@link declaredFeatureCssTypes}); an app that never does is not sent them.
 *
 * The `form:*` entries are the hosted form's PARTS ([internal ref] Amendment 3): a
 * question kind, a layout or a screen whose renderer carries an `@cssPart` tag,
 * declared from the form config by `declaredFormCssParts`. `page:forms` is then
 * the base form every app with `forms` is served, and a part only the forms
 * that use it.
 *
 * Kept as a literal `new Set([...])` of string literals: the stylesheet
 * generator reads this declaration from source and fails when its own table
 * names a different set, so a feature it attributes can never be one the
 * runtime forgets to declare.
 */
export const FEATURE_CSS_TYPES: ReadonlySet<string> = new Set([
  'form:appointment',
  'form:choice',
  'form:closed',
  'form:draft-preview',
  'form:file',
  'form:matrix',
  'form:media',
  'form:multi-step',
  'form:one-question',
  'form:picture-choice',
  'form:progress',
  'form:question-columns',
  'form:ranking',
  'form:rating',
  'form:quiz',
  'form:results',
  'form:review',
  'form:rich-text',
  'form:save-for-later',
  'form:scale',
  'form:signature',
  'form:text-blocks',
  'form:time-limit',
  'form:welcome',
  'page:consent',
  'page:device-approval',
  'page:forms',
  'page:markdown',
  'page:organizations',
  'page:presence',
  'page:signing',
])

/** The hosted form's parts (`form:*`), in the order {@link FEATURE_CSS_TYPES} lists them. */
const FORM_CSS_PARTS: readonly string[] = [...FEATURE_CSS_TYPES].filter((type) =>
  type.startsWith('form:')
)

/** The slice of a page {@link pageRendersMarkdown} reads. */
type MarkdownTriggerPage = NonNullable<App['pages']>[number]

/**
 * Whether a page may render a markdown article: it declares `markdown`, a
 * `contentDir`, or a `.md` `source.file`, the three triggers of the markdown
 * page resolver. Over-including only adds classes; under-including would set
 * an article unstyled.
 */
const pageRendersMarkdown = (page: MarkdownTriggerPage): boolean =>
  page.markdown !== undefined ||
  page.contentDir !== undefined ||
  (typeof page.source?.file === 'string' && isMarkdownSourceFile(page.source.file))

/** The types of the pages the engine draws for a person's account, a set of its own each. */
const accountPageTypes = (app: App): readonly string[] => [
  ...(servesOrganizations(app) ? ['page:organizations'] : []),
  ...(drawsDeviceApproval(app) ? ['page:device-approval'] : []),
]

/**
 * The feature pseudo-types an app's config switches on.
 *
 *  - `page:markdown` when any page may render a markdown article;
 *  - `page:presence` when any page sets `presence: true`;
 *  - `page:consent` when the app declares a `consent` block, which is exactly
 *    when every page draws the consent banner;
 *  - `page:signing` when the app declares any `signatures` flow. The invalid
 *    signing-link page is served only on the signing pages those flows name
 *    (`signingPagesOf`), so this over-approximates "has a signing page": a
 *    flow whose page is missing or carries no `:token` still declares it,
 *    which only adds classes, the safe direction.
 *  - `page:organizations` when the app serves customer organisations: the
 *    pages the engine draws to choose one, to open one and to join one;
 *  - `page:device-approval` when programs sign their people in
 *    (`auth.deviceAuthorization`) and the app draws no `/device` of its own:
 *    the page where a person approves one;
 *  - `page:forms` when the app declares any `forms`: a hosted form is drawn on
 *    its own page, and a page or a dialog can embed one only by naming a form
 *    of that block, so an app with no `forms` never draws one;
 *  - each `form:*` part one of those forms draws (`declaredFormCssParts`).
 *
 * Pure, and read from the config alone: never from a rendered page or record
 * data, so the compile key it feeds stays a function of the config.
 */
export const declaredFeatureCssTypes = (app: App): ReadonlySet<string> => {
  const pages = app.pages ?? []
  return new Set([
    ...(pages.some(pageRendersMarkdown) ? ['page:markdown'] : []),
    ...(pages.some((page) => page.presence === true) ? ['page:presence'] : []),
    ...(app.consent === undefined ? [] : ['page:consent']),
    ...((app.forms ?? []).length > 0 ? ['page:forms'] : []),
    ...declaredFormCssParts(app, FORM_CSS_PARTS),
    ...((app.signatures ?? []).length > 0 ? ['page:signing'] : []),
    ...accountPageTypes(app),
  ])
}
