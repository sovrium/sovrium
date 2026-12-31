/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// Analytics — the audience of the operator's own pages.
//
// A flat Plausible-style dashboard, not an object rail: audience is app-wide,
// and there is no "pick a page first". Six panels, every one of them a generic
// system-bound component over an endpoint.
//
// ─── THE WINDOW ────────────────────────────────────────────────────────────
//
// Every `/api/analytics/*` reader requires ABSOLUTE ISO `from` / `to`, while a
// `dataSource.system.query` value is a static literal, which cannot say "thirty
// days back, ending now".
//
// `page.window` closes exactly that: a closed list of look-back presets,
// resolved ONCE per render into `$window.start` / `$window.end` /
// `$window.granularity`. Once per render is the load-bearing half — a page whose
// panels each resolved `now` for themselves would drift their windows apart by
// however long the render took, and a surface reporting two periods at once
// invites the operator to compare them.
//
// ─── WHY ONE PRESET, AND NO PERIOD RAIL ────────────────────────────────────
//
// The window is fixed at 30 days. Offering the three presets the Links console
// has would be a new capability on this surface: it changes what an operator can
// do and moves the `@regression` screenshot baseline. So this declares the one
// window the surface has, which is what makes `$window.*` usable here.
//
// Adding `{ id: '24h' }` and `{ id: '7d' }` plus a `link` rail marked with
// `activeWhen` is the two-part edit that would add them.
//
// ─── EVERY LITERAL IS PINNED ───────────────────────────────────────────────
//
// The `@regression` test takes an UNMASKED full-page screenshot, so every string
// on this page is pixel-pinned — including the six section headings, every
// column header and every empty message, none of which any locator names. A
// change of wording is a change of baseline.

import dashboardDataPages from './dashboard-data-pages.page.json'
import type { Page as PageConfig } from '@/domain/models/app'

export default [dashboardDataPages as PageConfig] satisfies readonly PageConfig[]
