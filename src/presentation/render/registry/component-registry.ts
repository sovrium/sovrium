/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { aiChatComponent } from './ai-chat-component'
import { aspectRatioComponents } from './aspect-ratio-component'
import { attachmentComponents } from './attachment-component'
import { backlinksComponent } from './backlinks-component'
import { bottomDrawerComponents } from './bottom-drawer-component'
import { codeBlockComponent } from './code-block-component'
import { collapsibleComponents } from './collapsible-component'
import { commandPaletteComponent } from './command-palette-component'
import { consentChoiceComponent } from './consent-choice-component'
import { dayCalendarComponents } from './day-calendar-component'
import { designComponents } from './design-components'
import { displayComponents } from './display-components'
import { favoritesButtonComponent } from './favorites-button-component'
import { filePreviewComponent } from './file-preview-component'
import { interactiveComponents } from './interactive-components'
import { islandComponents } from './island-components'
import { islandGraphComponent } from './island-graph-component'
import { labelComponents } from './label-component'
import { mapComponent } from './map-component'
import { markerComponents } from './marker-component'
import { marqueeComponent } from './marquee-component'
import { matrixComponent } from './matrix-component'
import { mediaComponents } from './media-components'
import { messageComponents } from './message-component'
import { messageScrollerComponents } from './message-scroller-component'
import { navigationComponents } from './navigation-components'
import { progressComponent } from './progress-component'
import { questionnaireComponents } from './questionnaire-component'
import { ratingComponent } from './rating-component'
import { recordFieldComponent } from './record-field-component'
import { reorderableListComponent } from './reorderable-list-component'
import { signaturePadComponent } from './signature-pad-component'
import { skeletonComponent } from './skeleton-component'
import { commentsComponent } from './social-components'
import { specialComponents } from './special-components'
import { splitPaneComponent } from './split-pane-component'
import { spreadsheetComponent } from './spreadsheet-component'
import { stepperComponent } from './stepper-component'
import { structuralComponents } from './structural-components'
import { textComponents } from './text-components'
import { themeToggleComponent } from './theme-toggle-component'
import { tocComponent } from './toc-component'
import { treeComponent } from './tree-component'
import type { ComponentRegistry } from './component-dispatch-config'

/**
 * Component registry mapping component types to their renderer functions
 *
 * This registry combines all component categories:
 * - Structural: section, header, footer, div, container, etc.
 * - Text: h1-h6, heading, text, paragraph, code, etc.
 * - Media: image, video, audio, iframe, etc.
 * - Interactive: button, link, form, input, icon, badge, etc.
 * - Special: card-*, navigation, list, etc.
 * - Islands: data-table, search-input (SSR placeholders for client-side React)
 */
export const COMPONENT_REGISTRY: ComponentRegistry = {
  ...structuralComponents,
  ...textComponents,
  ...mediaComponents,
  ...interactiveComponents,
  ...specialComponents,
  ...displayComponents,
  ...navigationComponents,
  ...islandComponents,
  // The four components a design system is documented WITH: the scope
  // boundary, the token swatch, the contrast badge and the specimen. Ordinary
  // page components any config may declare — the design-system console is their
  // first consumer, not their owner.
  ...designComponents,
  // The shadcn/ui primitives a config draws with no island of their own.
  ...aspectRatioComponents,
  ...labelComponents,
  ...collapsibleComponents,
  ...markerComponents,
  ...attachmentComponents,
  ...messageComponents,
  ...messageScrollerComponents,
  ...questionnaireComponents,
  ...bottomDrawerComponents,
  ...dayCalendarComponents,
  // `code` — standalone code block with optional frame chrome (filename header,
  // terminal marker, command output) and a working copy button. Extracted from
  // `textComponents` so neither file carries two growing dispatches.
  code: codeBlockComponent,
  // `marquee` — a continuously scrolling band of children. CSS-only (no island):
  // the animation, the seam clone's inertness and the pause states are all
  // driven by the `[data-marquee-*]` rules in `marquee-styles-generator.ts`.
  marquee: marqueeComponent,
  // `matrix` — two sets of graph nodes crossed, each intersection a glyph. It
  // renders SERVER-SIDE and is deliberately NOT an island: nothing on it is
  // dragged, typed into or re-fetched, so the grid and its accessible twin ship
  // in the first response and it adds nothing to the client bundle (eco R2).
  // The bound graph is read one pass earlier by `matrix-graph-resolver.ts`,
  // which attaches the drawing as a render-time `matrixView` field — the same
  // shape `toc` uses for `tocHeadings`.
  matrix: matrixComponent,
  // `graph` — the same wire as `matrix`, read the other way: a layered
  // node-link drawing of the edges themselves rather than of the intersections.
  // A HYBRID, and the opposite call to its sibling's: the bound graph is read
  // on the render path by `graph-resolver.ts` (so the accessible twin, the
  // degraded notice and the empty state all ship in the first response, read
  // with the caller's own credentials), while the DRAWING mounts as a lazy
  // island — because selection, the reach highlight and the dimming are client
  // state that changes after the document has been delivered.
  graph: islandGraphComponent,
  'ai-chat': aiChatComponent,
  // `split-pane` — resizable two-pane layout.
  // SSR renders the static side-by-side structure; a sibling `data-island`
  // marker hydrates the drag-to-resize behaviour in place.
  resizable: splitPaneComponent,
  'record-field': recordFieldComponent,
  // `spreadsheet` — a record's `sheet` field: the `spreadsheet` island over the
  // document `spreadsheet-document-resolver.ts` read for this visitor.
  spreadsheet: spreadsheetComponent,
  stepper: stepperComponent,
  rating: ratingComponent,
  'file-preview': filePreviewComponent,
  'signature-pad': signaturePadComponent,
  tree: treeComponent,
  map: mapComponent,
  progress: progressComponent,
  skeleton: skeletonComponent,
  'reorderable-list': reorderableListComponent,
  // `favorites-button` is never schema-authored — it is synthesized at render
  // time by `data-source-resolver` and injected into single-record-bound
  // containers. It is keyed through `SynthesizedOnlyComponentType`, which keeps
  // the render-time-only type out of the schema-facing `Component['type']` union.
  'favorites-button': favoritesButtonComponent,
  // `command-palette` is never schema-authored — it is synthesized at render
  // time by `render-page` and appended to every page so the global `Cmd+K`
  // palette is available app-wide.
  command: commandPaletteComponent,
  // ONE entry for both comment surfaces: `commentsComponent` reads `display`
  // and hands a `display: 'count'` component to the inline-total renderer. The
  // registry is keyed by `type`, and the two are now one type.
  comments: commentsComponent,
  // `theme-toggle` — runtime light/dark switch. Emits an accessible button;
  // its click behaviour is wired by the body-end theme-toggle runtime and the
  // no-FOUC head script (see PageBodyScripts / PageHead).
  'theme-toggle': themeToggleComponent,
  // `consent-choice` — a visitor's own on-or-off choice about one purpose.
  // Drawn hidden; the body-end consent runtime (`consent-choice-script.ts`)
  // reads the stored choice, sets the real state and reveals it.
  'consent-choice': consentChoiceComponent,
  // `toc` — table of contents. Schema author writes `{ type: 'toc' }`; the
  // page-level `resolvePageToc` pass walks the tree, assigns ids to every
  // heading, and plumbs the collected headings onto each toc component as
  // a render-time `tocHeadings` field that this renderer consumes.
  toc: tocComponent,
  // `backlinks` — the pages that link to this one. The `resolvePageBacklinks`
  // pass judges each linking page for this reader and attaches the survivors as
  // a render-time `backlinkEntries` field; none left, the component is removed.
  backlinks: backlinksComponent,
}
