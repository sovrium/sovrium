/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The sections of a page that may arrive after the rest of it.
 *
 * A page is sent in the order it is written. What can hold it back is a read
 * the engine cannot bound: a section whose rows the SERVER draws from a system
 * source (an automation, an outside service), the one case
 * `system-rows-template-resolver.ts` expands. Each top-level component of the
 * main region holding such a binding is a LATE SECTION: once the head phase is
 * done (the page's access, its redirects and its own record are settled), the
 * page is resolved and drawn with a mark in each late section's place, and
 * each late section is resolved and drawn on its own, at the same position
 * among the page's components, every other position marked. They start in
 * page order once the page around them is known to be drawn; their reads take
 * their places in the page request's one read width, with every other read of
 * the page (`presentation/api/runtime/page-read-width.ts`).
 *
 * A section whose outcome could change the answer's status never leaves the
 * page: one holding a record binding (a missing record is the page's 404), a
 * specimen or a filter bar is resolved with the page, before the first byte.
 * So is every table-bound section (its read is the engine's own, bounded), and
 * an island reading a system source: its answer is the page data plan's, in
 * the page's one data block, under the plan's own deadline.
 *
 * The marks are plain containers carrying this request's nonce; the route cuts
 * the drawn documents at them (`presentation/api/pages/page-parts.ts`) and
 * none reaches the reader.
 */

import {
  OVERLAY_TYPES,
  declaresMainRegion,
  isContainerDrawnAs,
  leadingBannerCount,
} from '@/presentation/render/page/page-main-layout'
import { componentField, keyOf } from '@/presentation/render/resolve/component-rewrite'
import { someComponentInTree } from '@/presentation/render/resolve/component-template-walker'
import { readFailureAlert } from '@/presentation/render/resolve/read-failure-alert'
import { isSystemRowTemplate } from '@/presentation/render/resolve/system-rows-template-resolver'
import type { PageSections } from '@/application/ports/services/page-sections'
import type { Components } from '@/domain/models/app/components'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'

/** The attribute a section's mark carries: this request's nonce, then the section's position. */
export const SECTION_MARK_ATTRIBUTE = 'data-sovrium-section-mark'

type PageComponents = NonNullable<Page['components']>
type PageComponent = PageComponents[number]

/** The mark standing in a section's place; `held` keeps what it stands for, for the page's own decisions. */
const sectionMark = (nonce: string, slot: number, held?: PageComponent): Component =>
  ({
    type: 'container',
    props: { [SECTION_MARK_ATTRIBUTE]: `${nonce}-${String(slot)}` },
    ...(held === undefined ? {} : { children: [held] }),
  }) as Component

const isSectionMark = (component: unknown): boolean =>
  typeof keyOf(keyOf(component, 'props'), SECTION_MARK_ATTRIBUTE) === 'string'

/** The position a mark names, or `undefined` for any other component. */
const markedSlot = (component: unknown): number | undefined => {
  const mark = keyOf(keyOf(component, 'props'), SECTION_MARK_ATTRIBUTE)
  return typeof mark === 'string' ? Number(mark.slice(mark.lastIndexOf('-') + 1)) : undefined
}

/**
 * The page's components as they are DRAWN: each mark empty. What a mark holds
 * is read by the passes deciding what the document loads (its island runtime,
 * its scripts), never drawn in the mark's place.
 */
export function drawnSections<T>(components: ReadonlyArray<T>): ReadonlyArray<T> {
  if (!components.some((item) => isSectionMark(item) && keyOf(item, 'children') !== undefined))
    return components
  return components.map((item) =>
    isSectionMark(item) ? ({ ...item, children: undefined } as T) : item
  )
}

const bindingOf = (node: Component): unknown => componentField(node, 'dataSource')

/** Component types whose resolution can answer the page's own 404. */
const STATUS_DECIDING_TYPES: ReadonlySet<unknown> = new Set([
  'specimen',
  'field-specimen',
  'filter-bar',
])

/** A node whose resolution can change the answer's status: it stays with the page. */
export const decidesStatus = (node: Component): boolean => {
  const binding = bindingOf(node)
  const mode = keyOf(binding, 'mode')
  return (
    STATUS_DECIDING_TYPES.has(node.type) ||
    ((mode === 'single' || mode === 'search') && typeof keyOf(binding, 'table') === 'string')
  )
}

const isLateSection = (component: PageComponent, templates: Components | undefined): boolean => {
  if (typeof keyOf(component, 'type') !== 'string') return false
  if (OVERLAY_TYPES.has(keyOf(component, 'type'))) return false
  if (
    isContainerDrawnAs(component, templates, 'header') ||
    isContainerDrawnAs(component, templates, 'footer')
  )
    return false
  return (
    someComponentInTree([component], templates, isSystemRowTemplate) &&
    !someComponentInTree([component], templates, decidesStatus)
  )
}

/**
 * The positions, among `page`'s components, of the sections that may arrive
 * after the rest. None on a page whose layout is not the plain one: an article,
 * a collection page, a page naming its own main region.
 */
export const lateSlotsOf = (page: Page, templates: Components | undefined): readonly number[] => {
  const components = page.components ?? []
  if (page.markdown !== undefined || page.contentDir !== undefined) return []
  if (page.collection !== undefined) return []
  if (declaresMainRegion(components, templates)) return []
  const banner = leadingBannerCount(components, templates)
  return components.flatMap((component, index) =>
    index >= banner && isLateSection(component, templates) ? [index] : []
  )
}

const withComponents = (page: Page, components: readonly unknown[]): Page =>
  ({ ...page, components }) as Page

/** `page` with a mark in each late section's place. */
const pageAroundSections = (page: Page, slots: ReadonlySet<number>, nonce: string): Page =>
  withComponents(
    page,
    (page.components ?? []).map((component, index) =>
      slots.has(index) ? sectionMark(nonce, index) : component
    )
  )

/** `page` holding `section` alone at `slot`, every other position marked. */
const pageOfSection = (page: Page, slot: number, nonce: string, section?: PageComponent): Page =>
  withComponents(
    page,
    (page.components ?? []).map((component, index) =>
      index === slot ? (section ?? component) : sectionMark(nonce, index)
    )
  )

/**
 * `page` as the passes deciding what its document loads read it: each mark
 * holding the section it stands for, as the page was bound. Drawn through
 * {@link drawnSections}, which empties them again.
 */
export const pageWithHeldSections = (page: Page, bound: Page | undefined): Page => {
  const held = bound?.components
  if (held === undefined || page.components === undefined) return page
  if (!page.components.some(isSectionMark)) return page
  return withComponents(
    page,
    page.components.map((component) => {
      const slot = markedSlot(component)
      const original = slot === undefined ? undefined : held[slot]
      return original === undefined || isSectionMark(original)
        ? component
        : { ...(component as object), children: [original] }
    })
  )
}

/**
 * How a page goes on from the head phase, in two steps: `resolve` reads what
 * its components show and settles what they decide of the answer (a record
 * bound by a component that is missing is the page's 404); `draw` makes the
 * document of what was resolved, handed the page as it was bound for the
 * document's own decisions. `isPage` says whether a resolution is a page that
 * will be drawn, rather than a 404 or a refusal.
 */
export interface PageStages<S, R> {
  readonly resolve: (page: Page) => Promise<S>
  readonly draw: (resolved: S, bound?: Page) => Promise<R>
  readonly isPage: (resolved: S) => boolean
}

/** A section that never started: its turn came once the answer was over. */
const UNSTARTED: unique symbol = Symbol('unstarted section')

/** What a section's Retry opens, and the words of its failure. */
export interface SectionFailureWords {
  readonly retryAddress: string
  readonly words: Parameters<typeof readFailureAlert>[2]
}

/**
 * From the head phase on: the page finished whole, or, for a request that may
 * be answered in parts, finished around its late sections, each of them
 * handed to the request as its own document. A section whose resolution
 * fails, or answers anything but a document, is drawn as its own failure with
 * Retry: the page's status is no longer its to change.
 *
 * The page around its sections is resolved FIRST, since its components can
 * still decide the status: a page that will not be drawn starts none of its
 * sections, so no section's source is called for it. The sections of a page
 * that will be drawn then start beside its drawing, in page order.
 *
 * A request for the status and headers alone is finished around its late
 * sections like any other, and starts none of them: everything that decides
 * its status ran, and no late section was read or drawn.
 */
export async function finishInSections<S, R>(
  bound: Page,
  stages: PageStages<S, R>,
  request: {
    readonly sections: PageSections | undefined
    readonly templates: Components | undefined
    readonly failure: SectionFailureWords
    /** The last pass over a section's own document (the page's is the caller's to seal). */
    readonly sealed: (document: string) => string
  }
): Promise<R> {
  const { sections, templates, failure } = request
  const finish = async (page: Page, held?: Page): Promise<R> =>
    stages.draw(await stages.resolve(page), held)
  if (sections === undefined || !sections.allowed()) return finish(bound)
  const slots = lateSlotsOf(bound, templates)
  if (slots.length === 0) return finish(bound)
  const around = pageAroundSections(bound, new Set(slots), sections.nonce)
  if (sections.headOnly === true) return finish(around, bound)
  const resolved = await stages.resolve(around)
  if (!stages.isPage(resolved)) return stages.draw(resolved, bound)
  const failed = (slot: number): Promise<R> =>
    finish(
      pageOfSection(
        bound,
        slot,
        sections.nonce,
        readFailureAlert('page.sectionReadFailed', failure.retryAddress, failure.words)
      )
    )
  // A section whose reads come once the answer is over is neither read nor drawn.
  const ended = (): boolean => sections.ended?.() === true
  slots.forEach((slot) => {
    const started: Promise<R | typeof UNSTARTED> = ended()
      ? Promise.resolve(UNSTARTED)
      : finish(pageOfSection(bound, slot, sections.nonce))
    const document = started
      .then((drawn): R | typeof UNSTARTED | Promise<never> =>
        typeof drawn === 'string' || drawn === UNSTARTED
          ? drawn
          : Promise.reject(new Error('no document'))
      )
      .catch<R | typeof UNSTARTED>((error: unknown) => {
        sections.failed(slot, error)
        return ended() ? UNSTARTED : failed(slot)
      })
      .then((drawn) => (typeof drawn === 'string' ? request.sealed(drawn) : drawn))
    sections.hold(slot, document)
  })
  return stages.draw(resolved, bound)
}
