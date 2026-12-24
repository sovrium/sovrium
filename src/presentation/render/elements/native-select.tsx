/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { cn } from '@/presentation/design/class-merge'
import {
  computeNativeSelectClasses,
  computeNativeSelectIconClasses,
  computeNativeSelectOptionClasses,
  computeNativeSelectWrapperClasses,
  computeSelectLabelClasses,
} from '@/presentation/design/select-default-classes'
import { renderSsrSelectOptions } from './select-ssr-options'
import type { ReactElement, ReactNode } from 'react'

/**
 * The `select.native` rendering — the browser's own control, server-rendered
 * once and never replaced.
 *
 * **This is not a new renderer.** `island-form-components.tsx` already emitted
 * a real `<select>` carrying the resolved choices, and marked it `disabled`
 * only because an island was about to take its place. `native: true` is that
 * element left ENABLED, with no `data-island` marker beside it — so the control
 * costs no component code, works with scripting off, and answers a test
 * driver's `selectOption()` and a password manager alike.
 *
 * ─── WHY THE LABEL WRAPS THE CONTROL ────────────────────────────────────────
 *
 * An implicit label needs no `id` to associate, and `props.id` is optional on
 * every form control. An explicit `htmlFor` would therefore have to invent an
 * id for the unnamed case, and an invented id is one more thing that can
 * collide across two controls on a page. Nesting associates unconditionally.
 * The author's own `id` still lands on the `<select>` itself — the element IS
 * the control here, unlike the themed path where the id marks the island root.
 *
 * ─── WHY `publishes` IS A DATA ATTRIBUTE ────────────────────────────────────
 *
 * The shared-filter channel is a `document`-level `island:system-query` event,
 * and the publisher half is one line of DOM work. Mounting an island to make
 * that dispatch would give back the hydration this key exists to remove, so the
 * declaration rides on the element and the GLOBAL vanilla runtime
 * (`client.ts` → `setupNativeSelectPublishers`) binds the `change` listener —
 * the same seam a standalone action `button` already uses. The SUBSCRIBER half
 * reads these same two attributes at mount (`use-shared-filter.ts`), because a
 * control live from first paint can be used before any island exists.
 */
export interface NativeSelectProps {
  readonly options?: unknown
  readonly placeholder?: unknown
  readonly defaultValue?: unknown
  readonly multiple?: unknown
  readonly disabled?: unknown
  readonly label?: unknown
  /** The id of the `field` label naming the control when it draws no label. */
  readonly labelledBy?: unknown
  /** `props['aria-label']`: the control's name when it has no label and no field label. */
  readonly ariaLabel?: unknown
  readonly id?: unknown
  readonly className?: unknown
  readonly 'data-testid'?: unknown
  readonly publishes?: unknown
}

/** Utility tokens matching the themed control's resting surface. */
/** lucide `chevron-down`, shadcn/ui `NativeSelect`'s glyph. */
function renderNativeSelectIcon(): ReactElement {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={computeNativeSelectIconClasses()}
      data-slot="native-select-icon"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

/** shadcn/ui `NativeSelect`: the wrapper carrying the size, the `<select>`, its chevron. */
function renderNativeSelectFrame(
  children: ReactNode,
  listbox = false,
  rootClassName?: string
): ReactElement {
  return (
    <div
      className={
        rootClassName === undefined
          ? computeNativeSelectWrapperClasses()
          : cn(computeNativeSelectWrapperClasses(), rootClassName)
      }
      data-slot="native-select-wrapper"
      data-size="default"
    >
      {children}
      {/* A `multiple` select is a listbox, not a dropdown: it has no chevron. */}
      {!listbox && renderNativeSelectIcon()}
    </div>
  )
}

/**
 * A `multiple` select draws its rows in the box, so the one-line height and the
 * chevron's gutter shadcn's recipe sets for a dropdown are given back.
 */
const LISTBOX_CLASSES = 'h-auto py-1 pr-2.5'

/** Narrow an unknown field to a string, or drop it. */
function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

/**
 * A `multiple` select is uncontrolled with an ARRAY default; a single one takes
 * a scalar. Passing the wrong shape makes React drop the default in silence —
 * exactly the class of failure the removed `valueField` pair was.
 */
function toDefaultValue(defaultValue: unknown, multiple: boolean): string | string[] | undefined {
  if (defaultValue === undefined || defaultValue === null) return undefined
  if (!multiple) return String(defaultValue)
  return Array.isArray(defaultValue) ? defaultValue.map(String) : [String(defaultValue)]
}

/**
 * The `{ bindTo, param }` pair, when the author declared a publisher, and
 * whether the choice is mirrored in the page address (`url: true`) — which is
 * what lets the runtime open the control on the value a link carried.
 */
function publisherAttributes(publishes: unknown): Record<string, string | undefined> {
  const declaration = (publishes ?? {}) as { bindTo?: unknown; param?: unknown; url?: unknown }
  return {
    'data-publishes-bind-to': str(declaration.bindTo),
    'data-publishes-param': str(declaration.param),
    'data-publishes-url': declaration.url === true ? 'true' : undefined,
  }
}

/**
 * The DISABLED pre-hydration skeleton the themed control still renders.
 *
 * Kept beside the native rendering because they are the same markup with one
 * attribute between them — which is precisely what the `select.native` design observed, and what
 * makes it cheap for the two to drift apart if they live in different files.
 * Both are shadcn/ui's `NativeSelect`, from the same `select-default-classes.ts`
 * the hydrated trigger in `plain-select.tsx` / `searchable-select.tsx` reads, so
 * the skeleton stands at the trigger's height before the island replaces it.
 */
export function renderSsrSelectPlaceholder(props: NativeSelectProps): ReactElement {
  return renderNativeSelectFrame(
    <select
      className={computeNativeSelectClasses()}
      data-slot="native-select"
      data-size="default"
      // NOT `str()`: `defaultValue` is `string | number | boolean` in the
      // schema, and narrowing to a string here would silently DROP a numeric or
      // boolean default that the pre-extraction renderer passed through.
      defaultValue={toDefaultValue(props.defaultValue, false)}
      aria-labelledby={str(props.labelledBy)}
      aria-label={str(props.labelledBy) === undefined ? str(props.ariaLabel) : undefined}
      disabled
    >
      {renderSsrSelectOptions(
        props.options,
        str(props.placeholder),
        computeNativeSelectOptionClasses()
      )}
    </select>,
    false,
    str(props.className)
  )
}

/** Server-render the platform control, enabled, with its resolved choices. */
export function renderNativeSelect(
  props: NativeSelectProps,
  name: string | undefined
): ReactElement {
  const multiple = props.multiple === true
  const label = str(props.label)
  const control = renderNativeSelectFrame(
    <select
      className={
        multiple ? cn(computeNativeSelectClasses(), LISTBOX_CLASSES) : computeNativeSelectClasses()
      }
      data-slot="native-select"
      data-size="default"
      defaultValue={toDefaultValue(props.defaultValue, multiple)}
      multiple={multiple}
      disabled={props.disabled === true ? true : undefined}
      id={str(props.id)}
      aria-labelledby={str(props.label) === undefined ? str(props.labelledBy) : undefined}
      aria-label={
        str(props.label) === undefined && str(props.labelledBy) === undefined
          ? str(props.ariaLabel)
          : undefined
      }
      name={name}
      data-testid={str(props['data-testid'])}
      {...publisherAttributes(props.publishes)}
    >
      {renderSsrSelectOptions(
        props.options,
        str(props.placeholder),
        computeNativeSelectOptionClasses()
      )}
    </select>,
    multiple
  )

  if (label === undefined || label.length === 0) {
    return <div className={str(props.className)}>{control}</div>
  }
  return (
    <label className={str(props.className)}>
      <span
        className={computeSelectLabelClasses()}
        data-slot="label"
      >
        {label}
      </span>
      {control}
    </label>
  )
}
