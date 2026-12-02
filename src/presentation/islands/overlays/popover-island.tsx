/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Popover } from '@base-ui/react/popover'
import { useCallback, useState } from 'react'
import { modalPortalContainer } from '../runtime/modal-portal-container'
import { useLiveInjectedMarkup } from './live-injected-markup'
import { useOverlayPending } from './overlay-pending'
import {
  computeFloatingPositionerClasses,
  computePopoverContentClasses,
  computePopoverDescriptionClasses,
  computePopoverHeaderClasses,
  computePopoverTitleClasses,
} from './popover-default-classes'
import type { ReactElement, ReactNode } from 'react'

interface PopoverIslandProps {
  readonly title?: string
  readonly description?: string
  readonly floatingSide?: 'top' | 'right' | 'bottom' | 'left'
  readonly floatingAlign?: 'start' | 'center' | 'end'
  readonly triggerHtml?: string
  readonly triggerLabel?: string
  readonly triggerId?: string
  /** The declared button's size, named on the trigger beside its slot. */
  readonly triggerSize?: string
  readonly childrenHtml?: string
  readonly className?: string
  readonly id?: string
  readonly 'data-testid'?: string
}

/** SSR HTML placeholder rendered once during hydration. Isolated so the inline
 * `dangerouslySetInnerHTML` object lives in a tiny helper, not the island body. */
function SSRSkeletonSpan({ html }: { readonly html: string }): ReactElement {
  // eslint-disable-next-line react-perf/jsx-no-new-object-as-prop -- SSR-only first-paint skeleton
  return <span dangerouslySetInnerHTML={{ __html: html }} />
}

/**
 * The popup body, brought to life: injected when the popover opens, its scripts
 * run and its island markers mounted — so a form placed in a popover submits
 * through its action — and unmounted when it closes.
 *
 * SECURITY: `html` is server-rendered from the app's configuration, not user
 * input.
 */
function PopoverChildren({ html }: { readonly html: string }): ReactElement {
  const ref = useLiveInjectedMarkup(html)
  return <div ref={ref} />
}

/** The `popover-header` slot, omitted when the author declared neither line. */
function PopoverHeading({
  title,
  description,
}: {
  readonly title?: string
  readonly description?: string
}): ReactElement | undefined {
  if (!title && !description) return undefined
  return (
    <div
      data-slot="popover-header"
      className={computePopoverHeaderClasses()}
    >
      {title && (
        <Popover.Title
          data-slot="popover-title"
          className={computePopoverTitleClasses()}
        >
          {title}
        </Popover.Title>
      )}
      {description && (
        <Popover.Description
          data-slot="popover-description"
          className={computePopoverDescriptionClasses()}
        >
          {description}
        </Popover.Description>
      )}
    </div>
  )
}

/**
 * A popover opened from a control another island draws, for an island that
 * cannot pay for Base UI up front: it reaches this by the same `import()` the
 * island registry uses, and hands over the control's element, which becomes the
 * popover's trigger once this chunk has arrived. So the panel behaves as every
 * other popover does: Escape and a press outside close it and hand focus back
 * to the control, and Tab past its last control closes it and moves on in the
 * page order. Base UI's positioner keeps it on screen whatever container the
 * control sits in: aligned to the control's end, it flips to the side that has
 * room, and on a narrow screen it is never wider than the screen less a 16 px
 * gutter on each side.
 */
export function AnchoredPopover({
  open,
  onOpenChange,
  trigger,
  label,
  className,
  children,
}: {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly trigger: ReactElement
  readonly label: string
  readonly className?: string
  readonly children: ReactNode
}): ReactElement {
  return (
    <Popover.Root
      open={open}
      onOpenChange={onOpenChange}
    >
      <Popover.Trigger render={trigger} />
      <Popover.Portal container={modalPortalContainer}>
        <Popover.Positioner
          side="bottom"
          align="end"
          sideOffset={8}
          collisionPadding={16}
          className={computeFloatingPositionerClasses()}
        >
          <Popover.Popup
            aria-label={label}
            data-slot="popover-content"
            className={`${computePopoverContentClasses()} max-w-[calc(100vw-2rem)] ${className ?? ''}`}
          >
            {children}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

/**
 * Popover island — wraps Base UI Popover for floating content panels.
 *
 * Shows rich content in a floating panel triggered by click.
 * Supports positioning, close-on-outside-click, and focus management.
 */
export default function PopoverIsland({
  title,
  description,
  floatingSide = 'bottom',
  floatingAlign = 'center',
  triggerHtml,
  triggerLabel,
  triggerId,
  triggerSize,
  childrenHtml,
  className,
  id,
  'data-testid': testId,
}: PopoverIslandProps): ReactElement {
  // Controlled, so a pending control inside holds a press outside, and a control
  // inside can ask it to close (overlay-pending.ts).
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const { panelRef, onOpenChange } = useOverlayPending(setOpen, close)
  return (
    <Popover.Root
      open={open}
      onOpenChange={onOpenChange}
    >
      <Popover.Trigger
        data-slot="popover-trigger"
        data-size={triggerSize}
        className={className}
        id={triggerId ?? id}
        data-testid={testId}
      >
        {triggerHtml ? (
          <SSRSkeletonSpan html={triggerHtml} />
        ) : (
          <span>{triggerLabel ?? 'Open'}</span>
        )}
      </Popover.Trigger>
      <Popover.Portal container={modalPortalContainer}>
        <Popover.Positioner
          side={floatingSide}
          align={floatingAlign}
          sideOffset={4}
          className={computeFloatingPositionerClasses()}
        >
          <Popover.Popup
            ref={panelRef}
            data-slot="popover-content"
            className={computePopoverContentClasses()}
          >
            <PopoverHeading
              title={title}
              description={description}
            />
            {childrenHtml && <PopoverChildren html={childrenHtml} />}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
