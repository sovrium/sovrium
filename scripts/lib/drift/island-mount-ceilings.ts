/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The per-island mount-cost ceilings `Island Payload Budget`
 * (`scripts/drift/check-island-payload-budget.ts`) compares every lazy island against. Data only:
 * the check owns the measurement, the comparison and the `derivedCeiling` formula; this module owns
 * the committed numbers. The rows live in four sibling parts, split by surface
 * (`island-mount-ceilings-records.ts`, `-views.ts`, `-primitives.ts`, `-shell.ts`); this module
 * holds the contract and merges them. Who raises a row, and how: `.claude/rules/quality-gates.md`
 * ("Raising an `Island Payload Budget` row").
 */

/**
 * Mount-cost ceilings, in bytes, per lazy island, measured by THIS check
 * against the real builder, each derived as
 * `max(measured × 1.15, measured + 8 KB)` rounded up to the nearest KB. The
 * trailing comment on each row is a reading of the island's size; refresh it
 * when you edit a number, and give the reason for the change in the commit
 * message.
 *
 * "Mount cost" is the island's transitive static closure MINUS the universal
 * eager closure the visitor already has. Without that subtraction the shared
 * React runtime would sit under every row and swamp the signal.
 *
 * WHY A TABLE AND NOT ONE NUMBER
 * ---------------------------------------------------------------
 * A single ceiling is far cheaper, but it has to clear the LARGEST island, at
 * several hundred KB. The regression this assertion exists for — a 15 KB island
 * pulling in Lucide's whole icon set — passes under that ceiling comfortably. A
 * single number cannot catch a small island growing 45x, because it is
 * calibrated on a large one.
 *
 * The cost of the table is a bulk edit whenever a SHARED chunk moves, since ~25
 * of these closures overlap on Base UI and floating-ui. The 15% headroom is what
 * makes that tolerable: ordinary drift is absorbed, and only a large shared
 * change forces the sweep. There is deliberately no `--update` flag; every
 * number here is a conscious edit, for the reason `check-performance-budget.ts`
 * gives in its own header.
 *
 * WHY THE VALUES ARE ARRAYS
 * -------------------------
 * The key is the emitted chunk name with its content hash stripped, which is the
 * only stable identity the built output offers — and it is not unique. Bun names
 * a chunk after its source MODULE, so several islands registered as
 * `import('./x/index')` all emit `index-<hash>.js` and collapse onto the key
 * `index`. Their ceilings are therefore a sorted list compared elementwise
 * against the group's sorted measurements, which keeps each member budgeted
 * individually. A single group-max ceiling would reintroduce, in miniature,
 * exactly the blind spot the table exists to close.
 *
 * A group whose member COUNT changes fails, in both directions: a new island
 * needs a ceiling before it can be unbudgeted, and a deleted one leaves a
 * ceiling that would silently cover the wrong member. Both fixes are a one-line
 * edit here in the same commit. Note this is not a floor on a finding count —
 * the finding count's healthy value is zero and it is floored nowhere.
 *
 * PROVENANCE — RE-DERIVE FROM THE DECLARED RUNTIME, NEVER INHERIT ACROSS A BUMP
 * -----------------------------------------------------------------------------
 * Every number in this table is a property of the BUNDLER as much as of the
 * source. A ceiling carried across a runtime bump is a measurement of a compiler
 * nobody runs any more. So: re-derive the whole table from a `dist/` built by the
 * runtime `package.json`'s `packageManager` field declares. `--table` prints
 * `Bun.version` in its own header for exactly this reason — a table you cannot
 * attribute to a runtime is not evidence.
 *
 * Re-derive with:
 *
 *     bun run scripts/drift/check-island-payload-budget.ts --table
 *
 * which prints, per island, measured / ceiling / headroom / the re-derived
 * ceiling, and flags `LOOSE` where a ceiling sits above the formula. It always
 * rebuilds into a temp dir, so its measurement cannot itself go stale.
 *
 * THIS CHECK CANNOT SEE STALENESS ITS OWN TOOLCHAIN SHARES
 * --------------------------------------------------------
 * A guard that compares a COMMITTED artifact against one it builds locally
 * proves only that the two agree — and if the local toolchain is stale in the
 * same way the commit is, they agree perfectly. Stale-against-stale passes.
 * `Generated Assets Drift` is that shape.
 *
 * This check is not that shape (it never reads a committed artifact) — but its
 * CEILINGS are committed numbers, and those inherit across a bump unless someone
 * deliberately re-derives them. That is what the paragraph above asks for.
 *
 * A STALE CEILINGS TABLE LOOKS EXACTLY LIKE A NON-DETERMINISTIC BUNDLER
 * ---------------------------------------------------------------------
 * Two checkouts on the same Bun can disagree because one of them lacks a commit
 * that raised a few rows, which reads as non-determinism and is not.
 *
 * The rule: THE CEILINGS TABLE AND THE RUNTIME MUST TRAVEL TOGETHER. The cheapest
 * discriminator is to rebuild and diff against the committed embed — if it
 * matches, the bundler is fine and the table is the variable.
 *
 * CHANGING A CEILING
 * ------------------
 * - Shrink first. A row whose island got smaller is lowered to the formula in
 *   the same change-set; when the shrink is a product commit, the lowered row
 *   goes in its own `chore(drift)` commit beside it, never mixed into it.
 * - A raise needs a measurement: `check-island-payload-budget.ts --table` run
 *   on the declared Bun runtime. It lands in the same change as the growth it
 *   absorbs. Re-deriving a row back up to the formula's headroom is not a raise:
 *   it needs a ruling.
 * - THE HEADROOM RULE. A row raised for a legitimate, measured growth is set to
 *   `measured + max(previous headroom, 256 B)`, where the previous headroom is
 *   the old ceiling minus the measurement on the tree before the growth. Raising
 *   by the measured delta only would keep a single-digit headroom, and stop the
 *   next legitimate change. The rule is arithmetic only: a raise still needs its
 *   reason and its per-chunk evidence (the module map of both builds). It
 *   applies to every row of this table and to the lazy client chunks
 *   (`lazy-client-chunk-ceilings.ts`); the eager closure stays on the measured
 *   delta (every page pays it), and the chunk counts stay a ratchet.
 * - The row's trailing comment is the reading, nothing else.
 *
 * LOOSE ROWS
 * ---------------------------------------------
 * A ceiling that sits well above the formula stops guarding. `--table` names any
 * row that goes LOOSE; lowering one is a deliberate edit of its own, since it can
 * fail a build.
 *
 * A chunk several islands share is charged to each of them. Charging it once
 * would change the guard's own accounting, and the whole table would then have
 * to be re-measured.
 */
import { PRIMITIVE_ISLAND_CEILINGS } from './island-mount-ceilings-primitives'
import { RECORD_ISLAND_CEILINGS } from './island-mount-ceilings-records'
import { SHELL_ISLAND_CEILINGS } from './island-mount-ceilings-shell'
import { VIEW_ISLAND_CEILINGS } from './island-mount-ceilings-views'

type CeilingTable = Readonly<Record<string, readonly number[]>>

/**
 * Merge the parts into one table, refusing a key two parts both declare.
 *
 * An object spread would let the later part win without a word, which would
 * leave an island budgeted by a row nobody is reading: the earlier row's number
 * would be dead text. The throw is at module load, so the gate, its tests and
 * every reader fail on the same line.
 */
export const mergeCeilingParts = (parts: Readonly<Record<string, CeilingTable>>): CeilingTable => {
  const owner = new Map<string, string>()
  for (const [part, table] of Object.entries(parts)) {
    for (const key of Object.keys(table)) {
      const first = owner.get(key)
      if (first !== undefined) {
        throw new Error(
          `ISLAND_MOUNT_CEILINGS: \`${key}\` is declared in both the ${first} part and the ${part} part. Keep one row.`
        )
      }
      owner.set(key, part)
    }
  }
  return Object.assign({}, ...Object.values(parts)) as CeilingTable
}

/**
 * The parts, by surface.
 */
export const ISLAND_MOUNT_CEILINGS: CeilingTable = mergeCeilingParts({
  records: RECORD_ISLAND_CEILINGS,
  views: VIEW_ISLAND_CEILINGS,
  primitives: PRIMITIVE_ISLAND_CEILINGS,
  shell: SHELL_ISLAND_CEILINGS,
})

/** The least headroom a raise keeps under THE HEADROOM RULE in the header. */
export const MIN_RAISE_HEADROOM_BYTES = 256

/**
 * The ceiling THE HEADROOM RULE gives a row raised for a legitimate growth:
 * `measured + max(previousHeadroom, 256 B)`, rounded up to `step` bytes (1 for a
 * mount-cost row, 10 for a lazy client chunk row). `previousHeadroom` is the old
 * ceiling minus the measurement on the tree before the growth; left out, the
 * result is the rule's floor, which the exact figure can only exceed.
 */
export const headroomRaise = (measured: number, previousHeadroom = 0, step = 1): number =>
  Math.ceil((measured + Math.max(previousHeadroom, MIN_RAISE_HEADROOM_BYTES)) / step) * step

/**
 * What an over-ceiling message says a raise would allow: the floor of the
 * headroom rule, and the command that prints the exact figure. The gate
 * measures one tree, so it cannot know the size and the ceiling before the
 * growth; `bun run raise:allowance --base <branch>` builds the base too
 * (`scripts/dev/raise-allowance.ts`).
 */
export const raiseAllowance = (measured: number, ceiling: number, step = 1): string =>
  `A raise, if the growth is legitimate, allows at least ${headroomRaise(measured, 0, step)} B ` +
  `(measured ${measured} + 256; ceiling now ${ceiling}); the exact figure, measured + ` +
  `max(the ceiling minus the size on the tree before the growth, 256)` +
  `${step > 1 ? ` rounded up to ${step} B` : ''}, is printed by ` +
  '`bun run raise:allowance --base <the branch this one started from>`.'
