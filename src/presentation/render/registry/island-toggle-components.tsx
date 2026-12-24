/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { hostComponentType } from '@/presentation/render/registry/island-host-attributes'
import { baseProps, controlLabel, pickFromComponent, standInClass } from './island-form-props'
import type { ComponentRegistry } from './component-dispatch-config'

/**
 * The on-off controls' island hosts: a `switch`, a `toggle` and a
 * `toggle-group`, each drawing a stand-in until its island mounts.
 */
export const islandToggleComponents: ComponentRegistry = {
  switch: ({ rawProps, elementProps, component }) => {
    const c = component // `checked` and `size` are top-level fields (switch.ts)
    const props = {
      checked: pickFromComponent(c, rawProps, 'checked'),
      disabled: rawProps?.disabled,
      size: pickFromComponent(c, rawProps, 'size'),
      label: controlLabel(rawProps),
      name: rawProps?.name,
      ariaLabelledBy: rawProps?.['aria-labelledby'],
      ariaLabel: elementProps['aria-label'] as string | undefined,
      publishes: pickFromComponent(c, rawProps, 'publishes'),
      ...baseProps(elementProps),
    }
    return (
      <div
        data-island="switch"
        data-component-type={hostComponentType(elementProps)}
        data-island-props={JSON.stringify(props)}
        data-testid={elementProps['data-testid'] as string | undefined}
      >
        <label
          className={standInClass(
            elementProps,
            'inline-flex items-center gap-2 text-sm leading-none font-medium select-none'
          )}
        >
          <div className="bg-input h-[18.4px] w-[32px] animate-pulse rounded-full" />
          <span>{controlLabel(rawProps) ?? ''}</span>
        </label>
      </div>
    )
  },

  toggle: ({ rawProps, elementProps, component }) => {
    // `pressed`, `toggleType`, `size` and `toggleVariant` are top-level fields (toggle.ts).
    const c = component
    const props = {
      pressed: pickFromComponent(c, rawProps, 'pressed'),
      disabled: rawProps?.disabled,
      variant:
        pickFromComponent(c, rawProps, 'toggleVariant') ??
        pickFromComponent(c, rawProps, 'variant'),
      size: pickFromComponent(c, rawProps, 'size'),
      label: controlLabel(rawProps) ?? rawProps?.['aria-label'],
      publishes: pickFromComponent(c, rawProps, 'publishes'),
      ...baseProps(elementProps),
    }
    return (
      <div
        data-island="toggle"
        data-component-type={hostComponentType(elementProps)}
        data-island-props={JSON.stringify(props)}
        data-testid={elementProps['data-testid'] as string | undefined}
      >
        <button
          type="button"
          disabled
          data-label={typeof props.label === 'string' ? props.label : undefined}
          className={standInClass(
            elementProps,
            'inline-flex h-8 min-w-8 items-center justify-center rounded-lg px-2.5 text-sm font-medium whitespace-nowrap'
          )}
        >
          {controlLabel(rawProps) ?? 'Toggle'}
        </button>
      </div>
    )
  },

  'toggle-group': ({ rawProps, elementProps, component }) => {
    // `OptionsSchema` `{ label, value }` becomes the island's `{ id, label }` items.
    const c = component
    const rawOptions = pickFromComponent(c, rawProps, 'options') ?? rawProps?.items
    const items = Array.isArray(rawOptions)
      ? rawOptions.map((option) => {
          const o = option as {
            readonly value?: unknown
            readonly id?: unknown
            readonly label?: unknown
            readonly disabled?: unknown
          }
          return {
            id: (o.value ?? o.id ?? '') as string,
            label: (o.label ?? o.value ?? o.id ?? '') as string,
            disabled: o.disabled as boolean | undefined,
          }
        })
      : undefined
    const props = {
      items,
      toggleType: pickFromComponent(c, rawProps, 'toggleType'),
      orientation: pickFromComponent(c, rawProps, 'orientation'),
      size: pickFromComponent(c, rawProps, 'size'),
      variant: pickFromComponent(c, rawProps, 'toggleVariant'),
      spacing: pickFromComponent(c, rawProps, 'spacing'),
      label: rawProps?.['aria-label'],
      defaultValue: pickFromComponent(c, rawProps, 'defaultValue'),
      publishes: pickFromComponent(c, rawProps, 'publishes'),
      ...baseProps(elementProps),
    }
    return (
      <div
        data-island="toggle-group"
        data-component-type={hostComponentType(elementProps)}
        data-island-props={JSON.stringify(props)}
        data-testid={elementProps['data-testid'] as string | undefined}
      >
        <div className={standInClass(elementProps, 'inline-flex gap-2')}>
          <div className="bg-muted h-8 w-16 animate-pulse rounded-lg" />
          <div className="bg-muted h-8 w-16 animate-pulse rounded-lg" />
        </div>
      </div>
    )
  },
}
