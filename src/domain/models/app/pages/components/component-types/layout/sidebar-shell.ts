/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The sidebar's SHELL: how shadcn/ui's Sidebar folds, which side it stands
 * on, how it is framed, and the controls that fold it — plus the small action
 * a group heading or an entry row carries.
 *
 * Kept beside `sidebar.ts` rather than inside it: that file holds the
 * navigation's entries and groups, and this one holds the box around them.
 */

import { Schema } from 'effect'

/** A small icon control beside a group heading or an entry: shadcn/ui's SidebarGroupAction / SidebarMenuAction. */
export const SidebarActionSchema = Schema.Struct({
  icon: Schema.String.pipe(
    Schema.annotate({ description: 'Lucide icon drawn as the control', examples: ['plus'] }),
    Schema.check(Schema.isMinLength(1))
  ),
  label: Schema.String.pipe(
    Schema.annotate({
      description: "The control's accessible name; accepts a $t: key",
      examples: ['New project'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  href: Schema.String.pipe(
    Schema.annotate({ description: 'Where the control goes', examples: ['/projects/new'] }),
    Schema.check(Schema.isMinLength(1))
  ),
}).annotate({
  identifier: 'SidebarAction',
  title: 'Sidebar Action',
  description: 'A named icon control that goes where it says, beside a group heading or an entry',
})

/** @public */
export type SidebarAction = Schema.Schema.Type<typeof SidebarActionSchema>

/** What a disclosure's fetched list shows while it loads. */
export const SidebarSourceLoadingSchema = Schema.Literals(['label', 'skeleton']).annotate({
  description:
    "What the list shows while it loads: 'label' (the default) its loadingLabel line, or 'skeleton' placeholder rows (shadcn/ui's SidebarMenuSkeleton)",
})

/** The control that folds the sidebar: shadcn/ui's SidebarTrigger. */
const SidebarTriggerSchema = Schema.Struct({
  label: Schema.String.pipe(
    Schema.annotate({
      description: "The trigger's accessible name; accepts a $t: key",
      examples: ['Toggle navigation'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  shortcut: Schema.optional(
    Schema.Boolean.annotate({
      description: 'Whether Control or Command with B also folds the sidebar (default: true)',
    })
  ),
}).annotate({
  identifier: 'SidebarTrigger',
  title: 'Sidebar Trigger',
  description: 'The button that folds and unfolds a collapsible sidebar, and its keyboard shortcut',
})

/**
 * The sidebar folds into a DRAWER behind a menu button below a breakpoint.
 *
 * On a phone a sidebar of any width costs the reader the page it sits beside,
 * and a rail still spends a column the screen does not have. The drawer takes
 * the navigation out of the layout entirely and puts one button in its place:
 * pressing it opens the same groups as a modal panel over the page, and
 * closing it — Escape, the backdrop, or following a link — hands focus back to
 * the button. At the breakpoint and above, nothing changes: the sidebar renders
 * inline exactly as it does without the key.
 *
 * ─── IT COMPOSES WITH `rail`, AND THE ORDER IS CHECKED ─────────────────────
 *
 * A console may want the full sidebar on a desktop, a rail on a laptop and a
 * drawer on a phone. That reads as `rail: { below: xl }` with
 * `drawer: { below: md }`: the drawer owns the narrowest range, the rail the one
 * above it. A drawer whose breakpoint is at or above the rail's would own every
 * width the rail was declared for, so the rail could never render — a key that
 * decodes and does nothing. That pairing is refused at boot rather than
 * accepted and ignored.
 *
 * ─── THE BUTTON NEEDS A NAME ───────────────────────────────────────────────
 *
 * The one control the reader sees below the breakpoint is the menu button, and
 * an icon-only button is announced by its accessible name alone. `label` is that
 * name, translatable like every other sidebar label; omitted, it reads "Menu".
 */
export const SidebarDrawerSchema = Schema.Struct({
  /**
   * The breakpoint at which the inline sidebar returns.
   *
   * A strict lower bound, read the way `rail.below` is: the drawer applies at
   * every width BELOW it. `mobile` is refused for the same reason it is refused
   * there — "below the base" is the empty range, and a drawer that can never
   * apply is not a narrower drawer.
   */
  below: Schema.Literals(['sm', 'md', 'lg', 'xl', '2xl']).annotate({
    description:
      'Breakpoint at and above which the sidebar renders inline; below it the sidebar folds into a sheet behind a menu button',
    examples: ['md', 'lg'],
  }),
  /** Accessible name of the menu button, or a `$t:` translation key */
  label: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'Accessible name of the button that opens the sheet; accepts a $t: translation key (default: "Menu")',
        examples: ['Menu', '$t:nav.menu'],
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
  /**
   * Draw the menu button's name beside its icon, on a sidebar that folds.
   *
   * A sidebar that folds (`collapsible: icon` or `offcanvas`) draws its phone
   * menu button as shadcn/ui's SidebarTrigger: an icon, its name kept for
   * screen readers only. Below the breakpoint that button is the reader's only
   * way to the navigation, and an icon alone asks them to know what it means.
   * The word drawn is the button's accessible name, so what is seen and what is
   * announced cannot drift apart. A sidebar that does not fold already draws
   * its menu button with the word.
   */
  showLabel: Schema.optional(
    Schema.Boolean.annotate({
      defaultNote: 'false',
      description:
        'On a sidebar that folds (collapsible icon or offcanvas), draw the phone menu button’s label beside its icon (default: false, the icon alone, its label kept as the button’s accessible name). The word drawn is that name, the `label`, else "Menu". A sidebar that does not fold already shows the word.',
    })
  ),
}).annotate({
  identifier: 'SidebarDrawer',
  title: 'Sidebar Drawer',
  description: 'Folds the sidebar into a sheet opened by a menu button below the named breakpoint',
})

/** @public */
export type SidebarDrawer = Schema.Schema.Type<typeof SidebarDrawerSchema>

export const sidebarShellFields = {
  collapsible: Schema.optional(
    Schema.Literals(['none', 'icon', 'offcanvas']).annotate({
      description:
        "How the sidebar folds: 'none' (the default) never folds; 'icon' folds it to a strip of its entries' icons; 'offcanvas' moves it off the page and gives its width to the content beside it. shadcn/ui's Sidebar collapsible.",
    })
  ),
  trigger: Schema.optional(
    SidebarTriggerSchema.annotate({
      description:
        'The button that folds a collapsible sidebar; drawn only when collapsible is icon or offcanvas',
    })
  ),
  side: Schema.optional(
    Schema.Literals(['left', 'right']).annotate({
      description:
        "Which edge the sidebar stands against: 'left' (the default) or 'right', after the content beside it",
    })
  ),
  variant: Schema.optional(
    Schema.Literals(['sidebar', 'floating', 'inset']).annotate({
      description:
        "The sidebar's frame: 'sidebar' (the default) against the page edge, 'floating' as a rounded panel standing off it, or 'inset'. shadcn/ui's Sidebar variant.",
    })
  ),
  railHandle: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "Draw a thin rail along the sidebar's inner edge that folds and unfolds it when pressed (default: false). shadcn/ui's SidebarRail.",
    })
  ),
} as const
