/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Islands of a page sent in parts start when their part arrives.
 *
 * Such a page names the island runtime `async` in its first part, so the
 * runtime runs while the document is still `loading`. Each part ends with its
 * data block (`script[data-sovrium-page-data]`), and something always follows
 * a block that is not the last: the line saying the rest is loading, then the
 * next part. So a block with a next sibling has wholly arrived, and so has
 * every island before it.
 *
 * When a block has arrived, its answers join the page's data block (the one
 * `seed-page-data.ts` reads, replaced by one holding both, so the reader reads
 * it again), then the islands before it are mounted, from those answers,
 * without waiting for the rest of the page. The last part's block and islands
 * are taken when the document is parsed.
 *
 * @param mount - mounts the islands `arrived` admits, or every one without it
 */
export function mountAsPartsArrive(mount: (arrived?: (el: HTMLElement) => boolean) => void): void {
  const joined = new WeakSet<Element>()
  const blocks = (): readonly Element[] =>
    Array.from(document.querySelectorAll('script[data-sovrium-page-data]'))
  const answersOf = (block: Element | null): object => {
    try {
      return (JSON.parse(block?.textContent ?? '') as { answers?: object }).answers ?? {}
    } catch {
      return {}
    }
  }
  /** Each block before `until` (every block without it) joined to the page's own, once. */
  const join = (until?: Element): void => {
    const page = document.querySelector('script#sovrium-page-data')
    const late = blocks().filter(
      (block) =>
        block !== page &&
        !joined.has(block) &&
        (until === undefined ||
          block === until ||
          (until.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_PRECEDING) !== 0)
    )
    if (page === null || late.length === 0) return
    const merged = page.cloneNode(false) as Element
    merged.textContent = JSON.stringify({
      answers: Object.assign({}, ...[page, ...late].map(answersOf)) as object,
    })
    late.forEach((block) => joined.add(block))
    page.replaceWith(merged)
  }
  const seen: { block?: Element } = {}
  const mountArrived = (): void => {
    const block = blocks().findLast((candidate) => candidate.nextSibling)
    if (block === undefined || block === seen.block) return
    seen.block = block
    join(block)
    mount((el) => (block.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) !== 0)
  }
  const whole = (): void => {
    join()
    mount()
  }
  if (document.readyState !== 'loading') return whole()
  const parts = new MutationObserver(mountArrived)
  parts.observe(document.documentElement, { childList: true, subtree: true })
  // The parts already here when the runtime starts.
  mountArrived()
  document.addEventListener('DOMContentLoaded', () => {
    parts.disconnect()
    whole()
  })
}
