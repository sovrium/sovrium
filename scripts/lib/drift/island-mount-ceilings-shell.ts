/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One part of the per-island mount-cost ceilings: the page and console shell: sign-in and account forms, the sidebar, navigation, the write runtime, the AI chat cards, and the parts of a page that arrive after its first bytes.
 *
 * Data only. The contract every row follows (the formula, why the values are
 * arrays, how a row is raised or lowered, the trailing reading) is the header of
 * `island-mount-ceilings.ts`, which merges the parts into `ISLAND_MOUNT_CEILINGS`
 * and refuses a key two parts both declare. A new island goes in the part its
 * surface belongs to.
 */
export const SHELL_ISLAND_CEILINGS: Readonly<Record<string, readonly number[]>> = {
  // The chat's conversation controls (`ai-chat-island/chat-branch-controls.tsx`): the
  // Conversations list, and a saved turn's Edit, Regenerate and pager between answers. Loaded
  // with the first saved turn or by a chat that lists its conversations.
  'chat-branch-controls': [18_000], // 17,842
  // Two lazy ai-chat cards: a cited number's hover card (Base UI's PreviewCard and the
  // hover-card recipe), and a tool line's Input / Output blocks, loaded the first time a tool
  // line is opened.
  'citation-card': [102_000], // 92,711
  'tool-card': [11_000], // 2,629
  // The chat's summary and drafts panels (`ai-chat-island/page-ai-action-panel.tsx`), loaded
  // when their button is pressed.
  'page-ai-action-panel': [15_000], // 6,694
  // The read gates' runtime, lazy.
  'read-state': [10_000], // 2,959
  // The sign-in and sign-up form, and the dispatch to the two-step, invitation, API-key and
  // session methods, whose FORMS are the next row.
  'auth-form-island': [106_122], // 105,990
  // Those forms, behind `account-method-boundary.tsx`'s `import()`; mostly chunks shared with
  // the auth form. Held tight rather than at the formula: 14 KB of slack here is where a library
  // would hide.
  'account-method-form': [100_160], // 99,955
  // One search box over several tables, an import() root of `page-search-island`. Its closure
  // counts chunks the page search already loaded.
  'record-search-box': [57_648], // 57,432
  'page-search-island': [48_054], // 47,849
  // The admin agent's chat composer draws from
  // `utils/recipes/{button,ai-chat}-default-classes.ts`, the same modules the public `ai-chat`
  // island and its server twin use, which is what stops the three drifting apart.
  'admin-agent-conversations-island': [40_000], // 31,567
  // The console run page's report link, console-only.
  'admin-report-link-island': [31_000], // 22,133
  // A native Dialog, Field and Input, an InputGroup with its copy action, Empty and a static
  // Table, every part a first-party recipe in a leaf module. Held at ~15% headroom rather than
  // the formula: no library is expected here, so one arriving should fail.
  'api-key-manager-island': [45_000], // 43,353
  // A fetch, a projection, a `<ul>`; the heading and the authored entries are server-rendered.
  'sidebar-groups-island': [11_600], // 11,484
  // A fetched row's Lucide icon.
  'sidebar-fetched-lucide-icon': [12_000], // 3,815
  'notification-bell-island': [15_500], // 13,571
  // The disclosure is reached by import(): a static edge would make this chunk a facade.
  'sidebar-fetched-children': [16_000], // 7,301
  // A fetch, a dot-path read and a number. Smaller than its sibling because it renders no markup
  // at all: the badge `<span>` is server-rendered and this island supplies only the count inside
  // it.
  'sidebar-badge-island': [10_000], // 4,645
  // The write runtime: an import() root loaded on a page's first write and held out of every
  // mount by the lazy-runtime assertion. It and its siblings below sit ~10% over their size
  // rather than at the formula, so growth is read here.
  'apply-write': [36_102], // 36,094
  // The application of other people's changes: an import() root loaded by the reading islands on
  // the first row event or announced write they hand over, never in a mount or the eager
  // closure.
  'apply-write-remote': [20_721], // 20,690
  // The fill of an action's address from a row: an import() root the action runtime loads on the
  // first press whose address has a value to fill. Most of the figure is chunks its caller
  // already holds when it asks.
  'request-address-fill': [15_300], // 7,830
  // The redraw of what a write's answer did not name: an import() root the refresh chunk loads
  // only when such a write happens, never in a mount or the eager closure.
  'apply-write-answer-drawn': [2940], // 2,728
  // The page's one batched read (`runtime/batched-read.ts`): an import() root the reconnect
  // loads on a page of lists alone (`apply-write-reconnect.ts`), never at mount and never in the
  // eager closure; the figures that batch import it statically.
  'batched-read': [14_000], // 6,461
  // The refresh half of the write runtime, on the same terms as `apply-write`.
  'apply-write-refresh': [15_455], // 15,435
  // The toggle, the child list and the one-shot fetch behind a `source`. The largest of the
  // three because it renders real markup — the list, the three fetched-list states and
  // `LucideGlyph` for a sub-entry icon — where its siblings render a `<ul>` of links and a
  // number. The entry's own link stays server-rendered, so no icon set and no badge fetch land
  // here. The icon import is the minimal shape, a single named `Icon`, against the 668 KB a
  // namespace import costs. Held at ~12% headroom rather than the formula.
  'sidebar-disclosure-island': [19_567], // 19,234
  // Renders NOTHING: the menu button, the empty `<dialog>` and the navigation are
  // server-rendered, and this island only lifts the navigation into the dialog and back, with a
  // handful of listeners. Re-rendering the entries inside the drawer would ship the icon set to
  // the browser and tear down every island the navigation holds, which is why it moves DOM
  // instead.
  'sidebar-drawer-island': [10_000], // 2,768
  // The console's in-page navigation: the outer-element swap, the partial echo, density and
  // client-script handling, and the canonical same-origin check on its full-navigation fallback.
  'spa-nav-island': [12_983], // 12,842
  'presence-indicator-island': [11_000], // 5,722
  // A page sent in parts (ADR-067, the streaming render): the small runtime that wakes the
  // islands of a section arriving after the page's first bytes. Loaded only by a page that was
  // sent in parts, so it is an import() root of its own.
  'arriving-parts': [10_000], // 994
  // The organisation switcher: its button, on every page that places it, and its menu, loaded
  // when the pointer or the focus reaches the button. The menu shares its closure with the other
  // menus. `organization-island` is the one registry entry the organisation blocks share: it
  // picks the block and loads its chunk.
  'organization-island': [9000], // 535
  'organization-switcher-island': [27_000], // 18,272
  'organization-switcher-menu': [252_000], // 218,795
  // The people of an organisation: its list, on every page that places it; the menu of a person,
  // the dialogs and the invitations, each loaded when the pointer or the focus reaches what
  // opens it. No dialog loads the class merge.
  'organization-people-island': [37_000], // 31,016
  'person-menu': [238_000], // 206,309
  'people-dialogs': [59_000], // 50,254
  'waiting-invitations': [41_000], // 32,670
  // Its settings and its API keys: each block on the pages that place it, each dialog loaded
  // when the pointer or the focus reaches what opens it.
  'organization-settings-island': [38_000], // 29,142
  'close-organization-dialog': [39_000], // 30,908
  'organization-api-keys-island': [35_000], // 26,292
  'create-api-key-dialog': [53_000], // 44,146
  'revoke-api-key-dialog': [45_000], // 36,205
  // The mark the design system's rail puts on the section being read, on the page that has the
  // rail. Three times its size, not the table's formula, which would let it grow nine times
  // unread.
  'design-system-rail-island': [3000], // 1,006
}
