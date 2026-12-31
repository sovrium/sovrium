/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The exception tables `Island Props Forwarding`
 * (`scripts/drift/check-island-props-forwarding.ts`) reads. Data only: the check
 * owns the walk, the stale-checks and the report; this module owns the committed
 * rows and the reason beside each. Every row is stale-checked by the check, so a
 * row that stops suppressing anything fails there and is deleted here.
 */

/**
 * Declared fields that legitimately stop before `data-island-props`, keyed
 * `<type>.<key>` or `*.<key>` for a stop that holds on every type.
 *
 * The justification is data, not a comment, because the check verifies it: an
 * entry that suppressed nothing on this run is reported as stale.
 *
 * NOTE on the `EDIT_META_KEYS` (`relatedTable`, `displayField`, `bucket`,
 * `timeZone`, …) that stop at the `resolve-field-cell-meta.ts` boundary by
 * design: no entry is needed for them here, because they are TABLE-FIELD keys
 * reaching `dataTableFieldMeta`, and this check walks the COMPONENT-field
 * dimension only (see scope note 2). They would arise only if this check grew
 * the second dimension.
 */
export const EXPECTED_STOPS: ReadonlyMap<string, string> = new Map([
  [
    '*.visibility',
    'consumed by `applyVisibilityToComponents` (src/presentation/render/resolve/visibility-filter.ts) BEFORE rendering — it decides whether the component exists at all, so by the time an island payload is built the decision is already made',
  ],
  [
    '*.responsive',
    'consumed by `mergeResponsiveProps` (src/presentation/render/elements/component-renderer.tsx) at render time — the active breakpoint is resolved server-side into the props actually used, so the raw declaration has no meaning in the browser',
  ],
  [
    '*.i18n',
    'consumed by the i18n content resolver (src/presentation/render/i18n/) — the per-language variants are collapsed into the rendered content/attributes server-side',
  ],
  [
    '*.content',
    'rendered into markup (text, or `renderedChildren`) rather than serialised; an island that needs its body receives it as `childrenHtml`, not as `content`',
  ],
])

/**
 * Types registered in `islandComponents` whose renderer DELIBERATELY ships no
 * island, with the reason. They are not walked: with no payload there is
 * nothing to forward, and walking them would read as the bare-marker state the
 * suite pins to zero. Each row is STALE-CHECKED by `scanIslandTypes` — a
 * listed type that starts emitting `data-island-props` throws, so the row is
 * deleted rather than left to hide a real island from this check.
 */
export const NO_ISLAND_TYPES: ReadonlyMap<string, string> = new Map([
  [
    'native-select',
    "the browser's own `<select>`: registered beside `select` and `combobox` for the form-island registry, but `nativeSelectComponent` renders the platform branch of `selectComponent`, which mounts no island",
  ],
])

/**
 * Island types whose `<type>Fields` export carries another name than the type:
 * the literals are `sheet` and `event-calendar` (ADR-045) while the domain
 * modules export `drawerFields` and `calendarFields`. Each row is STALE-CHECKED
 * by `resolveFieldsBinding`: once the conventional export exists the row
 * throws, so it is deleted rather than left to shadow the convention.
 */
export const FIELDS_BINDING_EXCEPTIONS: Readonly<Record<string, string>> = {
  sheet: 'drawerFields',
  'event-calendar': 'calendarFields',
}
