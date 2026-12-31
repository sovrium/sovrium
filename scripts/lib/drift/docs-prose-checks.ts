/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The drift checks on the manual as PROSE that `check-drift.ts` registers, kept
 * in a sibling on the `id-checks.ts` precedent: the registry file is frozen at
 * its size ceiling, so a registration grows a sibling rather than the registry.
 *
 *   - Docs Internal Reference Drift: whether the prose is fit to PUBLISH. It
 *     refuses a DEC/GD/ADR id, a US or spec id, or a self-hosted forge in
 *     public prose. ENFORCING, no ignore list.
 *   - Docs Readability: whether an AI can retrieve it. Bytes per article and
 *     per `## ` section, a copyable example and the "Use when" intent line,
 *     against a shrink-only per-file record. REPORT-ONLY: it prints its would-fail lines
 *     and returns `ok: true`; its canaries and floors still throw.
 *   - Refusal Version Drift: whether a promise in it is still true. A warning
 *     or a manual line announcing a refusal for the release being cut (or an
 *     earlier one) fails, the release computed from the commits since the last
 *     tag (ADR-039, DEC-1814). ENFORCING against a drain-only baseline.
 *   - Competitor Name Drift: whether it names competing products the way the
 *     naming rules allow: no "open alternative", no imitation wording next
 *     to a tool's name, no tool name inside a template's running app, no
 *     template named after a vendor, and the non-affiliation notice in place.
 *     ENFORCING, two of its rules against drain-only baselines.
 *   - Public Content: whether anything tracked, prose or not, is private,
 *     personal or archival, since every commit is public. ENFORCING against a
 *     per-rule, per-file baseline that fails both when a count rises and when
 *     it is stale. A rule that reached zero is held there: no row brings it back.
 */

import { runCompetitorNames } from '../../drift/check-competitor-names'
import { runDocsInternalReferences } from '../../drift/check-docs-internal-references'
import { runDocsReadability } from '../../drift/check-docs-readability'
import { runPublicContent } from '../../drift/check-public-content'
import { runRefusalVersionDrift } from '../../drift/check-refusal-version'
import { driftGate } from './registry-names'
import type { DriftOutcome } from '../drift-types'

/** The shape `check-drift.ts` declares as `DriftCheck`, restated to avoid a cycle. */
export interface DocsProseDriftCheck {
  readonly name: string
  readonly skipFlag: string
  readonly run: () => DriftOutcome | Promise<DriftOutcome>
}

export const DOCS_PROSE_DRIFT_CHECKS: readonly DocsProseDriftCheck[] = [
  {
    ...driftGate('Docs Internal Reference Drift'),
    run: () => runDocsInternalReferences(),
  },
  {
    ...driftGate('Docs Readability'),
    run: () => runDocsReadability(),
  },
  {
    ...driftGate('Refusal Version Drift'),
    run: () => runRefusalVersionDrift(),
  },
  {
    ...driftGate('Competitor Name Drift'),
    run: () => runCompetitorNames(),
  },
  {
    ...driftGate('Public Content'),
    run: () => runPublicContent(),
  },
]
