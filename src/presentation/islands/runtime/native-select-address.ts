/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The address half of an island-less `select.native` declaring
 * `publishes.url`: its choice is written to the page address, and read back
 * from it, under `<bindTo>.<param>` — the spelling the themed select's
 * `publishes.url` writes, so a link built for one opens the other.
 *
 * Split from `native-select-publisher.ts`, which every page loads, because few
 * pages hold a mirrored select or search box.
 */

import { holdContribution } from './shared-filter-held'
import { publishOnChannel, publisherWire, valueInAddress } from './shared-filter-publish'

/** What publishes a value on a channel. */
type Publish = (bindTo: string, param: string, value: string) => void

/** The address key a mirrored choice is written under. */
export const addressKeyOf = (bindTo: string, param: string): string => `${bindTo}.${param}`

/** Write a mirrored choice in place in the address; an empty choice takes its key out. */
export function mirrorInAddress(bindTo: string, param: string, value: string): void {
  const url = new URL(window.location.href)
  const key = addressKeyOf(bindTo, param)
  if (value === '') url.searchParams.delete(key)
  else url.searchParams.set(key, value)
  window.history.replaceState(window.history.state, '', url)
  // A panel's control is gone once the panel closes: what it chose stays on the channel
  holdContribution(bindTo, { [param]: value })
}

/** Open one mirrored control on the value the address carries for it, and publish it. */
function restoreControl(
  control: HTMLSelectElement | HTMLInputElement,
  search: URLSearchParams,
  publish: Publish
): void {
  const bindTo = control.getAttribute('data-publishes-bind-to') ?? ''
  const param = control.getAttribute('data-publishes-param') ?? ''
  // A box opens on the address's term cut to the length it accepts, as typing would leave it.
  const { maxLength } = control as HTMLInputElement
  const value = search
    .get(addressKeyOf(bindTo, param))
    ?.slice(0, maxLength < 0 ? undefined : maxLength)
  if (value === undefined || value === control.value) return
  // eslint-disable-next-line no-param-reassign -- opening the box on the address's term IS the restore
  if (control instanceof HTMLInputElement) control.value = value
  else {
    const option = Array.from(control.options).find((candidate) => candidate.value === value)
    if (control.multiple || !option) return
    option.selected = true
  }
  publish(bindTo, param, value)
}

/**
 * The island hosts that draw a mirrored control only later, when they open (a
 * popover's panel): their props carry the panel as markup, which the page's
 * first read of its address never reaches. The panel holds either a select or
 * a search box carrying `data-publishes-url`, or an island control (a switch,
 * a toggle, a slider…) whose own props, escaped once more inside the panel's,
 * may declare `publishes.url`: the match is loose, kept short for the page
 * runtime that tests it too, and each control's props are read before it is
 * seeded.
 */
const PANEL_HOSTS = '[data-island-props*="publishes-url"],[data-island-props*="&quot;url"]'

/** The markup of every closed panel on the page, read off its host's props. */
function panelContents(): readonly DocumentFragment[] {
  return Array.from(document.querySelectorAll(PANEL_HOSTS)).flatMap((host) => {
    const html = islandProps(host)['childrenHtml']
    if (typeof html !== 'string') return []
    const template = document.createElement('template')
    template.innerHTML = html
    return [template.content]
  })
}

/** An island host's props, or none when they do not parse. */
function islandProps(host: Element): Readonly<Record<string, unknown>> {
  try {
    const props: unknown = JSON.parse(host.getAttribute('data-island-props') ?? '{}')
    return typeof props === 'object' && props !== null ? (props as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** The mirrored controls a closed panel holds, read off its host's markup. */
function panelControls(selector: string): readonly (HTMLSelectElement | HTMLInputElement)[] {
  return panelContents().flatMap((content) =>
    Array.from(content.querySelectorAll<HTMLSelectElement | HTMLInputElement>(selector))
  )
}

/**
 * Put the address's value on the channel for every island control a closed
 * panel holds whose `publishes` is mirrored in the address, as the control
 * does itself once it mounts: through the island publisher's own wire, so a
 * switch, a toggle, a slider or a period reads the address exactly as it would
 * drawn on the page. The control draws itself on that value when the panel
 * opens, since it reads the address at mount.
 */
function seedIslandsFromPanels(): void {
  const declared = panelContents()
    .flatMap((content) => Array.from(content.querySelectorAll('[data-island-props]')))
    .map((host) => islandProps(host)['publishes'])
    .filter((publishes) => (publishes as { readonly url?: unknown } | undefined)?.url === true)
  declared.forEach((publishes) => {
    const wire = publisherWire(publishes)
    const restored = valueInAddress(wire)
    if (wire !== undefined && restored !== undefined) publishOnChannel(wire, restored)
  })
}

/**
 * Put the address's value on the channel for a mirrored control a closed panel
 * holds, as a drawn one does at start-up: the subscribers read it, and one
 * mounting later finds it held. The control is drawn on that value once the
 * panel opens ({@link watchLateControls}).
 */
function seedFromPanels(selector: string, search: URLSearchParams, publish: Publish): void {
  panelControls(selector).forEach((control) => {
    const bindTo = control.getAttribute('data-publishes-bind-to') ?? ''
    const param = control.getAttribute('data-publishes-param') ?? ''
    const value = search.get(addressKeyOf(bindTo, param))
    if (value === null) return
    if (control instanceof HTMLSelectElement) {
      const offered = Array.from(control.options).some((candidate) => candidate.value === value)
      if (control.multiple || !offered) return
    }
    holdContribution(bindTo, { [param]: value })
    publish(bindTo, param, value)
  })
}

/** The watch open for each selector, on the current page only. */
const WATCHES = new Map<string, MutationObserver>()

/**
 * Close every watch when the page swaps: the restore that follows the swap
 * opens one again if, and only if, the new page holds a panel host.
 */
document.addEventListener('sovrium:navigated', () => {
  WATCHES.forEach((watch) => watch.disconnect())
  WATCHES.clear()
})

/**
 * Open each mirrored control that arrives after start-up (a popover's panel,
 * drawn when it opens) on the value the address carries for it. Opened only
 * on a page holding a panel host: every other page draws its mirrored controls
 * with its markup, and is spared a watch on each of its changes.
 */
function watchLateControls(selector: string, publish: Publish): void {
  if (WATCHES.has(selector) || document.querySelector(PANEL_HOSTS) === null) return
  const watch = new MutationObserver((records) => {
    const search = new URLSearchParams(window.location.search)
    records.forEach((record) =>
      record.addedNodes.forEach((node) => {
        if (!(node instanceof Element)) return
        const controls = node.matches(selector)
          ? [node]
          : Array.from(node.querySelectorAll(selector))
        controls.forEach((control) => {
          if (control instanceof HTMLSelectElement || control instanceof HTMLInputElement)
            restoreControl(control, search, publish)
        })
      })
    )
  })
  watch.observe(document.body, { childList: true, subtree: true })
  WATCHES.set(selector, watch)
}

/**
 * Open every mirrored `<select>` or search box on the value the address carries
 * for it, and publish that value, so a link carrying the filter lands on a
 * control that says what the list below it shows. A value no option of a
 * select offers is left alone: the control keeps what the server drew. A search
 * box takes any term. A control a closed panel holds publishes the address's
 * value too, an island control among them, and is drawn on it when the panel
 * opens.
 *
 * Run at start-up and again after every in-page navigation, since a swap
 * brings its controls in with the server's opening value and the address only
 * names the new page once the swap has announced itself.
 */
export function restoreFromAddress(selector: string, publish: Publish): void {
  const search = new URLSearchParams(window.location.search)
  document
    .querySelectorAll<HTMLSelectElement | HTMLInputElement>(selector)
    .forEach((control) => restoreControl(control, search, publish))
  seedFromPanels(selector, search, publish)
  seedIslandsFromPanels()
  watchLateControls(selector, publish)
}
