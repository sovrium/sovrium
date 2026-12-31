/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `specimenOpen` — the one question every open-capable renderer asks, and the
 * markup it gets back.
 *
 * ─── WHY THE RENDERERS DO NOT CALL THE BRIDGE THEMSELVES ────────────────────
 *
 * They could: the component renderers and the bridge are both
 * `src/presentation/render/**`. The bridge's whole value is that the files
 * importing an island module are a short, named list, and one caller in front
 * of it keeps the gate below in one place. So this module is the hop, exactly as
 * `field-specimen-resolver.ts` is the hop for the field-specimen bridge.
 *
 * It is not a bare re-export. {@link isOpenSpecimen} is the GATE, and owning it
 * in one place is what stops three renderers from each inventing their own
 * reading of the flag.
 *
 * ─── THE GATE IS `specimenOpen === true` ALONE ──────────────────────────────
 *
 * The two existing render-time readers — `command-palette`'s `specimenQuery`
 * and `ai-chat`'s `specimenStatus` — pair their flag with `specimen === true`,
 * because their catalogue entries already declare one for an unrelated reason
 * (the palette suppresses its runtime, `ai-chat` its island). `date-picker`,
 * `date-range-picker` and `dropdown-menu` carry no such flag and need none. The
 * `specimenOpen` branch is inert by construction: nothing reaches it without the
 * state vocabulary's own `open` reach, so a second gate would buy nothing.
 *
 * ─── AN ELEMENT, AND WHAT THE CALLER OWES IT ────────────────────────────────
 *
 * Each builder returns the island part as a `ReactElement`, drawn from DECODED
 * config — a label, an ISO date, a menu item's own text — and never from request
 * input. A caller renders it with `renderToStaticMarkup` straight into
 * `<StaticMarkup>` (`@/presentation/design/static-markup`), so the sanitize rule
 * proves the markup engine-rendered at the call site. What a caller must NOT do
 * is emit the island marker beside it: an open specimen that hydrates is a live
 * control wearing a depiction's label.
 */

import {
  openDatePickerPopupElement,
  openDateRangePanelElement,
  openMenuPopupElement,
} from '../elements/open-specimen-renderer'

/**
 * Is this component being drawn as an OPEN specimen?
 *
 * Read off `props` rather than off a component-level field for the reason
 * `props.adminSearch` is: it is set by the surface DRAWING the specimen — the
 * state vocabulary's `open` reach — never by an app author describing a control
 * they want to work.
 */
export const isOpenSpecimen = (rawProps: Record<string, unknown> | undefined): boolean =>
  rawProps?.['specimenOpen'] === true

export { openDatePickerPopupElement, openDateRangePanelElement, openMenuPopupElement }
export { openOverlayElement } from '../elements/open-overlay-specimen'
export type { OpenOverlayContent, OpenOverlayKind } from '../elements/open-overlay-specimen'
