/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { DataSourceSchema } from '../../data-source'
import { TabsOrientationSchema } from '../../form-controls'
import { VariantOverridesSchema } from '../../responsive'
import { coreFields } from '../modules/core'
import { i18nFields } from '../modules/i18n'
import { visibilityFields } from '../modules/visibility'

/**
 * One tab: what the trigger says, and which panel it selects.
 *
 * ─── WHY THIS IS A STRUCT AND NOT A COMPONENT TYPE ─────────────────────────
 *
 * It was `tab-panel`, a component type with no renderer of its own — the tabs
 * island filtered its parent's `children` for that literal and folded each one
 * into an `items` array. So the type existed to be a marker, and a reader who
 * looked it up found a component that draws nothing.
 *
 * As a struct it is what it always was: the tab STRIP's data. The panel BODY
 * stays where a body belongs, in the parent's `children`.
 *
 * ─── THE INDEX CORRELATION, AND WHY IT IS NOT IMPLICIT ─────────────────────
 *
 * `panels[i]` names the tab; `children[i]` is what that tab shows. That is the
 * one thing about this shape a reader could get wrong, so it is not left to be
 * noticed: declaring a different number of each is REFUSED by name at decode
 * (see `component-xor-rules.ts`), because a silent off-by-one puts the wrong
 * body under every tab after the mistake and nothing on the page says so.
 *
 * The alternative — nesting each panel's children inside its own entry —
 * needs the render pipeline to walk a second children position, and the whole
 * pipeline (data-source expansion, `$t:` substitution, island detection,
 * visibility) currently walks exactly one. Index alignment buys the same
 * authoring shape for none of that, and pays for it with a refusal a reader
 * meets once.
 */
export const TabPanelSchema = Schema.Struct({
  /**
   * Stable id for the tab, and the value `defaultTab` names.
   *
   * Optional: when omitted it is slugified from the authored label. Supply it
   * when the label is a `$t:` reference, whose slug would be the translation
   * key rather than anything an author would write in `defaultTab`.
   */
  id: Schema.optional(
    Schema.String.annotate({
      description: 'Stable id for the tab; defaults to a slug of the label',
    })
  ),
  /**
   * The trigger's caption. On a page bound to one record it reads
   * `$record.<field>` and `$param.*` like the page's own title does, so a tab
   * can say "Editor · 2" from a field the record carries.
   */
  label: Schema.String.annotate({
    description:
      'Text on the tab trigger button. On a page bound to one record it may read `$record.<field>` and `$param.<name>`, resolved on the server like the page title; a `$t:` reference is translated.',
    examples: ['Health', 'Editor · $record.pending_changes'],
  }),
  description: Schema.optional(
    Schema.String.annotate({
      description:
        'Secondary line rendered beneath the label on the tab trigger; associated with the trigger via aria-describedby, and never part of its accessible name',
    })
  ),
  disabled: Schema.optional(
    Schema.Boolean.annotate({ description: 'Render the trigger as disabled' })
  ),
  body: Schema.optional(
    Schema.String.annotate({
      description:
        'Text content of the panel, shown exactly as written: markup in it, and any value a reference in it fills, reads as text. A body that needs markup is a component in the parent’s `children` instead, at the same index; omit `body` then.',
    })
  ),
  /**
   * A live figure drawn after the label, as `Label · N`: how many records of a
   * table match. The binding is the same one a `kpi` or a `table` takes (the
   * table, its filter or view), so the figure is read as the reader, through
   * the table's row rules. For a signed-in reader it follows the table: it is
   * read again after a write made on the page and when another person changes
   * the table. A table the reader may not read draws the bare label.
   */
  count: Schema.optional(DataSourceSchema),
  /**
   * The noun written after the figure, singular and plural: `Health · 1
   * problem`, `Health · 2 problems`. Without it the figure stands alone.
   */
  countLabel: Schema.optional(
    Schema.Struct({
      one: Schema.String.pipe(
        Schema.annotate({
          description: 'The word written after a count of exactly 1.',
          examples: ['problem'],
        }),
        Schema.check(Schema.isMinLength(1))
      ),
      other: Schema.String.pipe(
        Schema.annotate({
          description: 'The word written after any other count.',
          examples: ['problems'],
        }),
        Schema.check(Schema.isMinLength(1))
      ),
    }).annotate({
      title: 'Tab Count Label',
      description:
        'The word written after the figure, singular (`one`) and plural (`other`): Health · 1 problem, Health · 2 problems. Omitted, the figure stands alone. Inert without `count`.',
    })
  ),
  showZero: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Draws the figure when the count is 0 (Backlog · 0). Omitted, a count of 0 draws the bare label. Inert without `count`.',
      defaultNote: 'false',
    })
  ),
}).pipe(
  Schema.annotate({
    identifier: 'TabPanel',
    title: 'Tab Panel',
    description:
      'One tab: the trigger label, plus an optional id, description, disabled flag, body and live count. A counted trigger reads Label · N, and the figure is part of its accessible name.',
  })
)

export const TabsTypeLiteral = Schema.Literal('tabs')

/**
 * How a `tabs` set occupies the space its parent gives it.
 *
 * ─── WHAT THIS EXISTS FOR ──────────────────────────────────────────────────
 *
 * A `table` declaring `layout: 'fill'` needs an unbroken chain of bounded flex
 * parents above it — every link a column that may shrink below its content. A
 * tab set is a link an author cannot dress: the mount host the tabs island
 * renders is deliberately LAYOUT-NEUTRAL, carrying no class of its own, and
 * that is the whole fix behind the pages tabs specs — the
 * layout must live on exactly ONE element in each state, or the real tab set
 * becomes a non-growing item of a clone of its own layout and shrink-fits.
 *
 * So a grid inside a tab panel could not fill however carefully the page around
 * it was authored: a page that dresses every reachable link and skips only
 * that host was measured to leave the grid at its natural height, exactly as
 * if it had dressed none of them. This key is how an author says the tab set
 * is part of the chain.
 *
 * ─── WHY A KEY, AND NOT AUTOMATIC ──────────────────────────────────────────
 *
 * The obvious alternative is for the tabs renderer to pass a bounded chain
 * through whenever a panel's content declares `layout: 'fill'`, adding nothing
 * to the config surface. It was rejected on three grounds, and the first is
 * decisive:
 *
 *  - the renderer can only see a panel's DIRECT children, and a panel's grid is
 *    rarely one: the operator console's own run history wraps its table in a
 *    container for padding. Detection would work for the trivial shape and
 *    silently not work for the real one, which is worse than not detecting at
 *    all — it makes a missing bound look like a bug in the grid;
 *  - it would bind EVERY panel, including a short prose panel in the same set
 *    that never asked to become a bounded column;
 *  - nothing in the config would then say the tab set is a fill host, so an
 *    author debugging a grid that does not fill has no line to read.
 *
 * `fill` is also not harmful where it is pointless: a tab set in an ordinary
 * flowing document has no height to claim, so declaring it there degrades to
 * the natural height. Like the table's own key, it is a contract about
 * behaviour INSIDE a bounded parent and does not create the bound.
 *
 * ─── THE DEFAULT IS THE OLD BEHAVIOUR, BYTE FOR BYTE ───────────────────────
 *
 * Omitted means `flow`: the tab set takes its natural height, the panel grows
 * with its content, and the page scrolls — which is what every config written
 * before this key existed already renders, and what a pages tabs spec /
 * `-018` measure. Those two assert the DEFAULT path, so they hold by
 * construction rather than by care.
 */
export const TabsLayoutSchema = Schema.Literals(['flow', 'fill']).annotate({
  title: 'Tabs Layout',
  description:
    "How the tab set occupies its parent. 'flow' (default) takes its natural height and lets the page scroll. 'fill' makes the tab set fill the remaining height of a bounded parent and passes that bound through to the active panel, so a table declaring layout: fill inside a panel can own its own scroll. 'fill' needs an ancestor with a resolved height; in an ordinary flowing document it degrades to the natural height.",
  examples: ['fill'],
})

// No `TabsLayout` type alias yet, deliberately: nothing consumes one, and Knip
// reports an exported type with no consumer. `DataTableLayout` earned its export
// by being the prop type three island modules read; add this one beside its
// first reader, not ahead of it.

/**
 * A tab set's per-breakpoint overrides: the overrides every adaptive component
 * reads, plus `defaultTab`.
 *
 * ─── WHY HERE, AND NOT ON THE SHARED OVERRIDES ─────────────────────────────
 *
 * A page that offers a list (good on a phone) and a board (good on a desktop)
 * wants a different tab open on arrival per width. `defaultTab` keeps its one
 * string type and becomes overridable per breakpoint, so a reader meets one
 * spelling for "this value from md up" across every component. It is admitted
 * on the tab set's `responsive` only: on the shared overrides it would be a
 * key every other component accepts and ignores.
 *
 * Rejected: a per-breakpoint map on `defaultTab` itself (`{ mobile, md }`),
 * which would give one key two types.
 */
const TabsVariantOverridesSchema = Schema.Struct({
  ...VariantOverridesSchema.fields,
  defaultTab: Schema.optional(
    Schema.String.annotate({
      description:
        'ID of the tab open on arrival from this breakpoint up, in place of the base defaultTab. Ignored when defaultTab reads the address (`$query.<name>`): the address decides.',
      examples: ['board'],
    })
  ),
}).annotate({
  title: 'Tabs Variant Overrides',
  description:
    'Overrides for a tab set at this breakpoint: the overrides every adaptive component reads, plus the tab open on arrival',
})

const TabsResponsiveSchema = Schema.Struct({
  mobile: Schema.optional(TabsVariantOverridesSchema),
  sm: Schema.optional(TabsVariantOverridesSchema),
  md: Schema.optional(TabsVariantOverridesSchema),
  lg: Schema.optional(TabsVariantOverridesSchema),
  xl: Schema.optional(TabsVariantOverridesSchema),
  '2xl': Schema.optional(TabsVariantOverridesSchema),
}).annotate({
  title: 'Tabs Responsive Variants',
  description:
    'Breakpoint-specific overrides for a tab set, mobile first: a breakpoint left out inherits the nearest narrower one. `defaultTab` here names the tab open on arrival from that width up.',
})

export const tabsFields = {
  ...coreFields,
  responsive: Schema.optional(TabsResponsiveSchema),
  ...visibilityFields,
  ...i18nFields,
  tabsOrientation: Schema.optional(TabsOrientationSchema),
  tabsVariant: Schema.optional(
    Schema.Literals(['default', 'line']).annotate({
      title: 'Tabs Variant',
      defaultNote: 'default',
      description:
        "The tab list's style, named on it: 'default' or 'line' (the triggers underlined, on no ground). shadcn/ui's TabsList variant.",
    })
  ),
  /**
   * Whether the tab set fills its bounded parent and passes that bound through
   * to the active panel.
   *
   * Omitted, the tab set renders exactly as it does today. See
   * {@link TabsLayoutSchema} for what `fill` requires of the page, and for why
   * it is a declaration rather than something the renderer infers.
   *
   * @example
   * ```yaml
   * # a console surface whose run history is a filling grid inside a tab
   * - type: tabs
   *   layout: fill
   *   panels:
   *     - { id: runs, label: Runs }
   *   children:
   *     - type: table
   *       layout: fill
   *       dataSource: { system: { endpoint: /api/admin/automations/runs } }
   * ```
   */
  layout: Schema.optional(TabsLayoutSchema),
  defaultTab: Schema.optional(
    Schema.String.annotate({
      description:
        'ID of the tab that is active by default. A per-breakpoint `responsive` override (`responsive: { md: { defaultTab: board } }`) opens a different tab from that width up; a `$query.<name>` binding ignores those overrides.',
    })
  ),
  /**
   * The tab strip. `panels[i]` names the tab that shows `children[i]`.
   *
   * Optional only so a `tabs` with no panels decodes; a strip with no tabs
   * renders nothing, which is the honest outcome of declaring none.
   */
  panels: Schema.optional(
    Schema.Array(TabPanelSchema).annotate({
      title: 'Tabs Panels',
      description:
        'One entry per tab, in order. Each names the trigger; the body is the index-aligned entry of `children` (or the entry’s own `body` string).',
    })
  ),
} as const
