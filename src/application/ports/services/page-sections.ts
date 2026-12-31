/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What one request asks of a render that may send its page in parts.
 *
 * A render handed this draws the page's document around the sections that may
 * arrive after the rest (each top-level component of the main region bound to
 * a source the engine cannot bound), leaving a mark where each belongs, and
 * hands back each such section's own document as soon as its data is read.
 * Everything that decides the answer's status (the page's access, its
 * redirects, its own record) is settled before any section is read.
 */
export interface PageSections {
  /** What marks this request's section places in the drawn document. */
  readonly nonce: string
  /**
   * Asked once the page's own record is read, before any section is: `false`
   * draws the page whole (its own read failed, and it is answered as such).
   */
  readonly allowed: () => boolean
  /**
   * A request that wants the status and the headers only: the page is finished
   * around its late sections, so everything that decides its status runs, and
   * no late section is read or drawn.
   */
  readonly headOnly?: boolean
  /**
   * A late section's place (its index among the page's components) and what
   * the render answers for that section alone: a document holding it between
   * the marks of its neighbours.
   */
  readonly hold: (slot: number, document: Promise<unknown>) => void
  /**
   * Told of a late section that could not be drawn, with its cause: the
   * request logs it, naming itself, and the section's failure is drawn in its place.
   */
  readonly failed: (slot: number, cause: unknown) => void
  /**
   * Whether the answer is over: its last part sent, or its reader gone. A
   * section asked for after it starts no read, nor does a read still waiting
   * for its place in the request's read width (SC3.1).
   */
  readonly ended?: () => boolean
}
