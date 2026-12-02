/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The shape of an identifier written for a reader INSIDE the repository — the
 * one list of id grammars every gate and generator that keeps them out of
 * public text reads from.
 *
 * The alternatives, in order:
 *
 *   - a decision record: `DEC-` or `GD-` and three digits;
 *   - an architecture decision record: `ADR-` and three digits
 * (`[internal ref]`, which the mirror does not ship either);
 *   - a user story: `US-` and an upper-case area name;
 *   - a spec id: an upper-case prefix, at least one hyphenated segment, and a
 *     three-digit number.
 *
 * Each points at a tree the public mirror does not ship, so a reader outside
 * the repository can only follow it to a 404.
 *
 * It lives in `[internal ref]` rather than in the release canary that first
 * declared it because a BUILD script reads it too: the manual's generator
 * strips these ids from the Behaviour blocks it renders, and `scripts/build/`
 * ships to the public mirror while `[internal ref]` does not. The mirror's
 * import closure copies this module on demand; it could never copy the canary.
 * The canary composes its own pattern from this one plus the private host name,
 * so the id grammar is still written exactly once.
 */
export const INTERNAL_ID =
  /DEC-[0-9]{3}|GD-[0-9]{3}|ADR-[0-9]{3}|US-[A-Z][A-Z0-9-]+|[A-Z]{2,}-[A-Z0-9-]+-[0-9]{3}/

/**
 * {@link INTERNAL_ID} without the ADR alternative: the grammar of the two
 * readers that do not take ADR ids yet.
 *
 *   - `Comment Internal-Id Drift` reads `src/` comments, where an ADR id is the
 *     sanctioned way to say why (the reader is inside the repository, and the
 *     mirror's comment scrub owns the public copy). Widening it would add every
 *     ADR citation to a shrink-only ratchet at once.
 *   - The manual generator strips these ids from the Behaviour lists it renders,
 *     and fails the build on a criterion it cannot clean. Measured 2026-11-27,
 *     one published criterion is nothing BUT an ADR citation, so adding the
 *     alternative there breaks `bun run build:docs` until that criterion is
 *     reworded at its source. It moves to {@link INTERNAL_ID} in that change.
 *
 * Kept equal to {@link INTERNAL_ID} minus one alternative by a unit test, so the
 * two grammars cannot drift apart in any other way.
 */
export const RECORD_ID = /DEC-[0-9]{3}|GD-[0-9]{3}|US-[A-Z][A-Z0-9-]+|[A-Z]{2,}-[A-Z0-9-]+-[0-9]{3}/
