/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ActionSchema } from './action'
import { ThemeActionSchema } from './action-client'
import { ButtonVariantSchema } from './button-variant'

// ---------------------------------------------------------------------------
// Optional-field helpers (described primitives)
// ---------------------------------------------------------------------------

/**
 * Optional `Schema.String` annotated with a `description`.
 *
 * Shorthand for the very common pattern across component schemas:
 *
 * ```ts
 * Schema.optional(Schema.String.annotate({ description: 'Field label' }))
 * ```
 *
 * Use when the field has no other annotations (no title, no examples,
 * no validation pipes). For richer annotations, expand to the full form.
 */
export const optStr = (description: string) =>
  Schema.optional(Schema.String.annotate({ description }))

/**
 * Optional `Schema.Boolean` annotated with a `description`.
 *
 * Shorthand for the very common pattern across component schemas:
 *
 * ```ts
 * Schema.optional(Schema.Boolean.annotate({ description: 'Toggle X' }))
 * ```
 *
 * Use when the field has no other annotations (no title, no examples,
 * no validation pipes). For richer annotations, expand to the full form.
 */
export const optBool = (description: string) =>
  Schema.optional(Schema.Boolean.annotate({ description }))

// ---------------------------------------------------------------------------
// Value labels (a grid column and a record-sheet entry)
// ---------------------------------------------------------------------------

/**
 * Display-label map for known stored values: stored value (key) -> the words a
 * reader reads (value).
 *
 * ONE shape for the two surfaces that show the same value side by side — a
 * grid column (`columns[].valueLabels`) and a record-sheet entry
 * (`recordFields[].valueLabels`) — so the grid and the sheet opened on its row
 * cannot say a status two ways. Render-only at both sites: the record, a save
 * and every API answer keep the stored value. Each site annotates it with its
 * own words; the node itself carries no identifier, so that does not fork a
 * definition.
 */
export const ValueLabelsSchema = Schema.Record(Schema.String, Schema.String)

// ---------------------------------------------------------------------------
// Size schema (reused by button, switch, progress, toggle, slider)
// ---------------------------------------------------------------------------

/**
 * Standard size options for UI components
 */
export const ComponentSizeSchema = Schema.Literals(['sm', 'default', 'lg']).annotate({
  title: 'Component Size',
  description:
    "Standard size variant for UI components: `sm`, `default` or `lg` (shadcn/ui's size scale).",
})

// ---------------------------------------------------------------------------
// Option item schema (reused by select, radio-group, combobox)
// ---------------------------------------------------------------------------

/**
 * Option item for selection-based form controls
 *
 * @example
 * ```yaml
 * options:
 *   - label: Active
 *     value: active
 *   - label: Inactive
 *     value: inactive
 *     disabled: true
 *   - label: Pending
 *     value: pending
 *     icon: clock
 * ```
 */
export const OptionItemSchema = Schema.Struct({
  /** Display text for the option */
  label: Schema.String.annotate({
    description: 'Display text shown to the user',
  }),
  /** Value submitted when option is selected */
  value: Schema.String.annotate({
    description: 'Value stored when this option is selected',
  }),
  /** Whether this option is disabled */
  disabled: Schema.optional(
    Schema.Boolean.annotate({
      description: 'If true, option cannot be selected',
    })
  ),
  /** Lucide icon name displayed alongside the option */
  icon: Schema.optional(
    Schema.String.annotate({
      description: 'Lucide icon name to display next to the option label',
    })
  ),
  /** The group the option is listed under, on a select */
  group: Schema.optional(
    Schema.String.annotate({
      description:
        "On a select, the label of the group the option is listed under: consecutive options with one group form that group, in the order written. shadcn/ui's SelectGroup and SelectLabel. Inert on a radio group and a toggle group.",
      examples: ['Domestic', 'International'],
    })
  ),
}).annotate({
  title: 'Option Item',
  description: 'A single option in a selection-based form control',
})

// ---------------------------------------------------------------------------
// Menu item schema (reused by dropdown-menu, context-menu, menubar)
// ---------------------------------------------------------------------------

/**
 * What a menu item does when chosen: any component action, or a `theme` action,
 * which only a menu item accepts because only a menu can draw the current
 * choice beside it.
 */
const MenuItemActionSchema = Schema.Union([ActionSchema, ThemeActionSchema]).annotate({
  identifier: 'MenuItemAction',
  title: 'Menu Item Action',
  description:
    'Action triggered when the item is chosen: any component action, or a theme action (light, dark or system), which a menu draws as a radio row checked on the current choice',
})

/**
 * Menu item for contextual menus and menubars
 *
 * Supports nested sub-menus via recursive `children`, separator dividers,
 * keyboard shortcuts, and action triggers.
 *
 * @example
 * ```yaml
 * menuItems:
 *   - label: Edit
 *     icon: pencil
 *     action:
 *       type: navigate
 *       path: /edit/$record.id
 *   - separator: true
 *   - label: Delete
 *     icon: trash
 *     variant: destructive
 *     action:
 *       type: crud
 *       operation: delete
 *   - label: Show archived
 *     toggle: unchecked
 * ```
 */
const menuItemFields = {
  /** Display text for the menu item */
  label: Schema.optional(
    Schema.String.annotate({
      description: 'Display text for the menu item (omit for separator)',
    })
  ),
  /** Lucide icon name displayed alongside the item */
  icon: Schema.optional(
    Schema.String.annotate({
      description: 'Lucide icon name displayed next to the label',
    })
  ),
  /** Action triggered when the item is clicked */
  action: Schema.optional(MenuItemActionSchema),
  /** Keyboard shortcut hint text */
  shortcut: Schema.optional(
    Schema.String.annotate({
      description: 'Keyboard shortcut hint displayed on the right (e.g. "Ctrl+C")',
    })
  ),
  /** Whether this item is disabled */
  disabled: Schema.optional(
    Schema.Boolean.annotate({
      description: 'If true, item is visible but cannot be clicked',
    })
  ),
  /** Render as a separator divider instead of a menu item */
  separator: Schema.optional(
    Schema.Boolean.annotate({
      description: 'If true, renders a divider line instead of a clickable item',
    })
  ),
  /** Visual variant for destructive actions */
  variant: Schema.optional(
    Schema.Literals(['default', 'destructive']).annotate({
      description: 'Visual style variant (destructive shows red text)',
    })
  ),
  /**
   * Render this item as a TOGGLE, and say which way it starts.
   *
   * ─── ONE KEY, BECAUSE A MENU ITEM HAS NO `type` ──────────────────────────
   *
   * Every other two-state control in the catalogue names its initial state
   * with a boolean — `switch.checked`, `toggle.pressed` — and can do so safely
   * because the component's own `type` already says what kind of control it is.
   * A menu item has no `type`: the struct below IS every kind of row a menu can
   * hold, and which kind is selected by which keys are present. So a bare
   * `checked: boolean` would have to do two jobs at once, and `checked: false`
   * would be unreadable — an author who meant "not a toggle" and an author who
   * meant "a toggle that starts off" would write the same line.
   *
   * Naming the KIND and the STATE in one key removes the ambiguity without
   * adding a second one that is inert on every other row: `toggle: checked`
   * says both things, and its absence says "an ordinary item".
   *
   * ─── THE VALUE IS AN INITIAL CONDITION, NOT A BINDING ────────────────────
   *
   * It maps to Base UI's `defaultChecked`, never to `checked`, so the row is
   * UNCONTROLLED and its live state lives only in the reader's browser.
   * Nothing here reads a record or writes one back, and an `action` beside
   * `toggle` is inert: the menu island renders the row as a toggle before it
   * looks at `action`, because a checkbox row that navigates on every flip is
   * not a toggle.
   *
   * ─── PRECEDENCE, STATED RATHER THAN REFUSED ──────────────────────────────
   *
   * `separator: true` still wins: a row that declares both draws the divider
   * and the toggle is inert. That matches how a separator already treats
   * `label`, `icon` and `action`, and refusing only this one pair would make
   * the same mistake report differently depending on which key it collided
   * with. `children` is inert beside it for a different reason — a submenu
   * trigger and a checkbox item are two different Base UI elements and cannot
   * be one row.
   */
  toggle: Schema.optional(
    Schema.Literals(['checked', 'unchecked']).annotate({
      description:
        'Render this item as a toggle whose switch sits at the right of its row, starting in the named state. The state is an INITIAL condition held in the reader\u2019s browser, not a binding. Inert on a `separator` row.',
    })
  ),
  radioGroup: Schema.optional(
    Schema.String.annotate({
      description:
        "Makes the row a radio item of the named group: consecutive rows sharing the name are one group, the one whose `toggle` is `checked` starts checked, and choosing another moves the check. shadcn/ui's DropdownMenuRadioGroup.",
    }).pipe(Schema.check(Schema.isMinLength(1)))
  ),
  heading: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "Draws the row's `label` as a group heading: not a menu item, passed over by the keyboard. shadcn/ui's DropdownMenuLabel.",
    })
  ),
}

/** One menu row, its sub-menu aside, decoded and as written. */
type MenuRow = Schema.Struct.Type<typeof menuItemFields>
type MenuRowEncoded = Schema.Struct.Encoded<typeof menuItemFields>

/**
 * A row of a sub-menu: every key of a menu row, and a sub-menu of its own.
 * Declared as explicit interfaces so `children` can name the row recursively,
 * as `NavItem` does, and so a sub-menu row is decoded as a menu row: a key a
 * menu row refuses is refused in a sub-menu too, at startup.
 */
export interface SubMenuItem extends MenuRow {
  readonly children?: readonly SubMenuItem[]
}
/** The written form of a {@link SubMenuItem}. */
export interface SubMenuItemEncoded extends MenuRowEncoded {
  readonly children?: readonly SubMenuItemEncoded[]
}

/** Nested sub-menu items, each one decoded as a menu row. */
const subMenuItems = (): Schema.Codec<readonly SubMenuItem[], readonly SubMenuItemEncoded[]> =>
  Schema.Array(Schema.suspend(() => SubMenuItemSchema)).pipe(
    Schema.annotate({
      description:
        'Nested sub-menu items: each is a menu row, with every key a menu row takes, drawn the same way. In a dropdown menu they take no `hiddenWhenRead`, `disabledWhenRead` or `openImport` action; startup refuses those there.',
      examples: [
        [
          { label: 'As CSV', action: { type: 'toast', message: 'CSV export started' } },
          { label: 'As PDF', action: { type: 'toast', message: 'PDF export started' } },
        ],
      ],
    }),
    Schema.check(Schema.isMinLength(1))
  )

/** One row of a sub-menu, decoded as a menu row. */
const SubMenuItemSchema: Schema.Codec<SubMenuItem, SubMenuItemEncoded> = Schema.Struct({
  ...menuItemFields,
  children: Schema.optional(subMenuItems()),
})

export const MenuItemSchema = Schema.Struct({
  ...menuItemFields,
  /** Sub-menu items (nested menus) */
  children: Schema.optional(subMenuItems()),
}).annotate({
  title: 'Menu Item',
  description: 'A single item in a dropdown menu, context menu, or menubar',
})

/**
 * Badge visual variants
 *
 * Declared here (above `NavItemSchema`) rather than beside the other variant
 * literals lower in the file because `NavItemSchema.badge` references it at
 * module-eval time — a later `const` would land in the temporal dead zone.
 */
export const BadgeVariantSchema = Schema.Literals([
  'default',
  'secondary',
  'destructive',
  'outline',
  'ghost',
  'link',
  'success',
  'warning',
  'info',
]).annotate({
  title: 'Badge Variant',
  defaultNote: 'default',
  description:
    "The badge's tone, shadcn/ui's Badge variants: 'default', 'secondary', 'destructive', 'outline', 'ghost' (no fill until hovered) or 'link' (text styled as a link; give the badge an `href`). Three status tones extend shadcn's set the way the alert's do ('success', 'warning' and 'info'), each tinted from the theme's status colour as 'destructive' is, so a status reads by colour as well as by word.",
})

// ---------------------------------------------------------------------------
// Nav item schema (reused by navigation-menu, breadcrumb)
// ---------------------------------------------------------------------------

/**
 * A single navigation item.
 *
 * Declared as an explicit interface so `children` can reference `NavItem`
 * recursively (a nav item's children are themselves nav items), which lets the
 * generated JSON Schema document child-level fields — including `badge` — via a
 * `$defs/NavItem` entry instead of an opaque record.
 */
export interface NavItem {
  readonly label: string
  readonly href?: string
  readonly description?: string
  readonly icon?: string
  readonly target?: '_self' | '_blank' | '_parent' | '_top'
  readonly rel?: string
  readonly badge?: {
    readonly text: string
    readonly variant?: BadgeVariant
  }
  readonly children?: readonly NavItem[]
}

/**
 * Navigation item for navigation menus and breadcrumbs
 *
 * @example
 * ```yaml
 * navItems:
 *   - label: Products
 *     href: /products
 *     icon: package
 *     children:
 *       - label: All Products
 *         href: /products
 *         description: Browse our complete catalog
 *       - label: New Arrivals
 *         href: /products/new
 *         badge:
 *           text: New
 *           variant: secondary
 * ```
 */
export const NavItemSchema: Schema.Codec<NavItem> = Schema.Struct({
  /** Display text for the navigation item */
  label: Schema.String.annotate({
    description: 'Display text for the navigation item',
  }),
  /** URL or path to navigate to */
  href: Schema.optional(
    Schema.String.annotate({
      description: 'URL or route path (omit for parent items with children)',
    })
  ),
  /** Descriptive text shown in mega-menu layouts */
  description: Schema.optional(
    Schema.String.annotate({
      description: 'Description text displayed below the label in mega-menu style',
    })
  ),
  /** Lucide icon name */
  icon: Schema.optional(
    Schema.String.annotate({
      description: 'Lucide icon name displayed next to the label',
    })
  ),
  /** Anchor target attribute (e.g. "_blank" for new tab) */
  target: Schema.optional(
    Schema.Literals(['_self', '_blank', '_parent', '_top']).annotate({
      description: 'Anchor target, typically "_blank" for external links',
    })
  ),
  /** Anchor rel attribute (e.g. "noopener noreferrer") */
  rel: Schema.optional(
    Schema.String.annotate({
      description: 'Anchor rel attribute, commonly "noopener noreferrer" with target=_blank',
    })
  ),
  /**
   * Optional pill rendered next to the item label (e.g. "New", "Beta"),
   * reusing the shared badge variant tones.
   */
  badge: Schema.optional(
    Schema.Struct({
      text: Schema.String.annotate({
        description: 'Short pill text rendered next to the item label (e.g. "New", "Beta")',
      }),
      variant: Schema.optional(BadgeVariantSchema),
    }).annotate({
      title: 'Nav Item Badge',
      description:
        'Optional pill rendered next to the navigation item label, reusing the badge variant tones',
    })
  ),
  /** Child navigation items (for sub-menus or mega-menus) */
  children: Schema.optional(
    Schema.Array(Schema.suspend((): Schema.Codec<NavItem> => NavItemSchema)).pipe(
      Schema.annotate({
        description: 'Child navigation items forming a sub-menu or mega-menu',
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'NavItem',
    title: 'Nav Item',
    description: 'A single item in a navigation menu or breadcrumb trail',
  })
)

// ---------------------------------------------------------------------------
// Breadcrumb item schema
// ---------------------------------------------------------------------------

/**
 * Breadcrumb trail item
 *
 * @example
 * ```yaml
 * breadcrumbItems:
 *   - label: Home
 *     href: /
 *     icon: home
 *   - label: Products
 *     href: /products
 *   - label: Widget Pro
 * ```
 */
export const BreadcrumbItemSchema = Schema.Struct({
  /** Display text for the breadcrumb segment */
  label: Schema.String.annotate({
    description: 'Display text for the breadcrumb segment',
  }),
  /** URL to navigate to (omit for current/last item) */
  href: Schema.optional(
    Schema.String.annotate({
      description: 'URL or route path (omit for the current page item)',
    })
  ),
  /** Lucide icon name */
  icon: Schema.optional(
    Schema.String.annotate({
      description: 'Lucide icon name displayed before the label',
    })
  ),
}).annotate({
  title: 'Breadcrumb Item',
  description: 'A single segment in a breadcrumb trail',
})

// ---------------------------------------------------------------------------
// Button variant schema
// ---------------------------------------------------------------------------

// The button vocabulary lives in its own leaf module so the auth action can
// read it without an import cycle; it is re-exported here for its readers.
export { ButtonVariantSchema }

/**
 * Alert visual variants
 */
export const AlertVariantSchema = Schema.Literals([
  'default',
  'destructive',
  'warning',
  'info',
  'success',
]).annotate({
  title: 'Alert Variant',
  description: 'Visual style variant for alert components',
})

// ---------------------------------------------------------------------------
// Tag item schema (reused by tags component)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Time format schema (reused by time-picker component)
// ---------------------------------------------------------------------------

/**
 * Time display format
 */
export const TimeFormatSchema = Schema.Literals(['12h', '24h']).annotate({
  title: 'Time Format',
  description: 'Time display format (12-hour with AM/PM or 24-hour)',
})

// ---------------------------------------------------------------------------
// Progress variant schema (enhancement to existing progress component)
// ---------------------------------------------------------------------------

/**
 * Progress visual variant
 */
export const ProgressVariantSchema = Schema.Literals(['bar', 'circle', 'steps']).annotate({
  title: 'Progress Variant',
  description:
    'Visual variant for the progress component: a linear bar, a circle, or a discrete step rail',
})

// ---------------------------------------------------------------------------
// Positioning schemas (reused by popover, tooltip, hover-card)
// ---------------------------------------------------------------------------

/**
 * Side positioning for floating elements
 */
export const FloatingSideSchema = Schema.Literals(['top', 'right', 'bottom', 'left']).annotate({
  title: 'Floating Side',
  description: 'Preferred side to place the floating element relative to trigger',
})

/**
 * Alignment for floating elements
 */
export const FloatingAlignSchema = Schema.Literals(['start', 'center', 'end']).annotate({
  title: 'Floating Align',
  description: 'Alignment of the floating element along the side axis',
})

// ---------------------------------------------------------------------------
// Aggregate function schema (reused by chart, kpi, data-table summary)
// ---------------------------------------------------------------------------

/**
 * Aggregate function for data summarization.
 *
 * Shared across chart axes, KPI metrics, and data-table summary rows.
 * Each consumer re-exports this with a domain-specific name (e.g.
 * `ChartAggregateFunctionSchema`, `KPIAggregateFunctionSchema`,
 * `SummaryFunctionSchema`) to keep public import names stable.
 */
export const AggregateFunctionSchema = Schema.Literals([
  'count',
  'sum',
  'avg',
  'min',
  'max',
]).annotate({
  title: 'Aggregate Function',
  description: 'Aggregate function applied to a numeric field (count, sum, avg, min, max)',
})

/** @public */
export type AggregateFunction = Schema.Schema.Type<typeof AggregateFunctionSchema>

/**
 * Percentile functions for a chart or a KPI.
 *
 * Kept OUT of the shared {@link AggregateFunctionSchema}, which a table
 * footer also reads: a footer reduces the rows on screen, and the slow tail
 * of a page of rows is not a figure anyone asks for. A chart and a KPI read
 * the aggregate read, which ranks every matching record.
 *
 * Five literals rather than a `percentile: N` key: the aggregate read's
 * grammar (`field:p95`) and its answer (`aggregations.p95`) name each one, so
 * the binding, the request and the answer spell it the same way. A
 * percentile is interpolated linearly between the two nearest values, the
 * same figure on SQLite and on PostgreSQL.
 */
export const AggregatePercentileFunctionSchema = Schema.Literals([
  'p50',
  'p75',
  'p90',
  'p95',
  'p99',
]).annotate({
  title: 'Aggregate Percentile Function',
  description:
    'A percentile of a numeric field, interpolated linearly between the two nearest values: p50 (the median), p75, p90, p95 or p99',
})

/** @public */
export type AggregatePercentileFunction = Schema.Schema.Type<
  typeof AggregatePercentileFunctionSchema
>

/**
 * The two value counts a chart or a KPI reads from the aggregate read.
 *
 * Kept OUT of the shared {@link AggregateFunctionSchema} for the reason the
 * percentiles are: a table footer reduces the rows on screen, and the number
 * of different values on one page is a wrong figure as soon as a second page
 * exists. A chart and a KPI read every matching record.
 *
 * Both take a field. `countDistinct` counts the different non-empty values the
 * field holds, compared as stored; `countEmpty` counts the records where the
 * field is empty, by the same rule as the `isEmpty` filter operator. Both are
 * whole numbers, 0 over no records.
 */
export const AggregateDistinctEmptyFunctionSchema = Schema.Literals([
  'countDistinct',
  'countEmpty',
]).annotate({
  title: 'Aggregate Value Count Function',
  description:
    'A count about the values of a field (a field is required): countDistinct counts its different non-empty values, countEmpty the records where it is empty',
})

/** @public */
export type AggregateDistinctEmptyFunction = Schema.Schema.Type<
  typeof AggregateDistinctEmptyFunctionSchema
>

// ---------------------------------------------------------------------------
// Type exports
// ---------------------------------------------------------------------------

/** @public */
export type ComponentSize = Schema.Schema.Type<typeof ComponentSizeSchema>
/** @public */
export type OptionItem = Schema.Schema.Type<typeof OptionItemSchema>
/** @public */
export type MenuItem = Schema.Schema.Type<typeof MenuItemSchema>
/**
 * @public
 * `NavItem` is declared as an explicit `interface` beside `NavItemSchema`
 * (required for the recursive `children` self-reference), so it is not
 * re-derived here — the interface IS the exported type.
 */
export type BreadcrumbItem = Schema.Schema.Type<typeof BreadcrumbItemSchema>
/** @public */
export type ButtonVariant = Schema.Schema.Type<typeof ButtonVariantSchema>
/** @public */
export type BadgeVariant = Schema.Schema.Type<typeof BadgeVariantSchema>
/** @public */
export type AlertVariant = Schema.Schema.Type<typeof AlertVariantSchema>
/** @public */
export type FloatingSide = Schema.Schema.Type<typeof FloatingSideSchema>
/** @public */
export type FloatingAlign = Schema.Schema.Type<typeof FloatingAlignSchema>
/** @public */
export type TimeFormat = Schema.Schema.Type<typeof TimeFormatSchema>
/** @public */
export type ProgressVariant = Schema.Schema.Type<typeof ProgressVariantSchema>

// ---------------------------------------------------------------------------
// Tone schema (reused by table cellStyle and kpi)
// ---------------------------------------------------------------------------

/**
 * A semantic colour for a value, named by what it MEANS rather than by a
 * utility class.
 *
 * Each tone is one of the app's colour roles, so it follows the theme in light
 * and dark. It paints the value AND whatever the engine draws inside it — a
 * chip, a link, a trend arrow — which a `className` on the outer element cannot
 * do without an arbitrary descendant selector (`[&_*]:text-error`).
 */
export const ToneSchema = Schema.Literals(['success', 'warning', 'error', 'muted']).annotate({
  title: 'Tone',
  description:
    "A semantic colour for the value and everything drawn inside it: 'success', 'warning', 'error' (the theme's status roles) or 'muted' (the secondary text colour).",
})

/** @public */
export type Tone = Schema.Schema.Type<typeof ToneSchema>
