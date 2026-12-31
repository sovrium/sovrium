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
 *     (`docs/architecture/decisions/`);
 *   - a user story: `US-` and an upper-case area name;
 *   - a spec id: an upper-case prefix, at least one hyphenated segment, and a
 *     three-digit number.
 *
 * Each points at a file of this repository, which someone reading the manual or
 * the release notes from the binary does not have.
 *
 * The manual's generator strips these ids from the Behaviour blocks it renders,
 * and `public-prose-references.ts` composes its own pattern from this one plus
 * {@link FORGE_HOST}, so the id grammar is written exactly once.
 */
export const INTERNAL_ID =
  /DEC-[0-9]{3}|GD-[0-9]{3}|ADR-[0-9]{3}|US-[A-Z][A-Z0-9-]+|[A-Z]{2,}-[A-Z0-9-]+-[0-9]{3}/

/**
 * The host of a self-hosted forge (`git.<company domain>`), which a reader
 * outside that company cannot open. A SHAPE, so it names no real one: the public
 * home of this project is a repository on GitHub, and an example is written on a
 * reserved domain (`git.example.com`), which passes.
 */
export const FORGE_HOST =
  /(?<![\w.-])(?:git|gitea|gitlab|forge|forgejo)\.(?!(?:[a-z0-9-]+\.)*example\.(?:com|net|org)\b)(?:[a-z0-9-]+\.)+(?:com|org|net|io|dev|fr|eu|de|co|app|cloud|sh|tech|xyz|me)\b/

/**
 * {@link INTERNAL_ID} without the ADR alternative: the grammar of the two
 * readers that do not take ADR ids.
 *
 *   - `Comment Internal-Id Drift` reads `src/` comments, where an ADR id is the
 *     sanctioned way to say why (the reader is inside the repository). Widening
 *     it would add every ADR citation to a shrink-only ratchet at once.
 *   - The manual generator strips these ids from the Behaviour lists it renders,
 *     and fails the build on a criterion it cannot clean. A published criterion
 *     that is nothing BUT an ADR citation would fail there, so the alternative
 *     is left out.
 *
 * Kept equal to {@link INTERNAL_ID} minus one alternative by a unit test, so the
 * two grammars cannot drift apart in any other way.
 */
export const RECORD_ID = /DEC-[0-9]{3}|GD-[0-9]{3}|US-[A-Z][A-Z0-9-]+|[A-Z]{2,}-[A-Z0-9-]+-[0-9]{3}/
