# Base UI - Headless UI Primitives

## Overview

**Package**: `@base-ui/react`
**Version**: ^1.10.0
**Purpose**: Headless UI primitive layer providing accessible, unstyled interactive components with built-in focus trapping, floating positioning, keyboard navigation, and ARIA patterns
**Full Reference**: https://base-ui.com/llms.txt
**Role**: shadcn/ui's default primitive library; Sovrium's design system is shadcn/ui on Base UI ([ADR-045](../../architecture/decisions/045-shadcn-as-the-design-system.md), [shadcn.md](./shadcn.md))

## Why Base UI for Sovrium

- **Headless Architecture**: Zero imposed styles; full control over rendering with Tailwind CSS (matches TanStack Table, @dnd-kit philosophy)
- **Accessibility-First**: WAI-ARIA compliant out of the box with keyboard navigation, focus management, and screen reader support
- **React 19 Compatible**: Designed for modern React with hooks-based API
- **TypeScript Native**: Complete type definitions with excellent inference
- **Data-Attribute Styling**: Style component states via `data-[open]:`, `data-[disabled]:` etc. (native Tailwind v4 support)
- **Built-in Focus Trapping**: No manual `focusTrap` implementation needed for dialogs, popovers, dropdowns
- **Floating Positioning**: Anchored positioning for tooltips, popovers, menus with collision detection
- **Tree-Shakable**: Subpath imports ensure only used components are bundled
- **4x Faster**: Replaces manual JS injection for focus trapping, floating positioning, keyboard navigation, and ARIA patterns

## Installation

Already installed in Sovrium:

```json
{
  "dependencies": {
    "@base-ui/react": "^1.10.0"
  }
}
```

No additional installation needed.

## Import Pattern

Base UI uses tree-shakable subpath imports. Always import from the component subpath, not the package root.

```tsx
// CORRECT - Tree-shakable subpath import
import { Dialog } from '@base-ui/react/dialog'
import { Select } from '@base-ui/react/select'
import { Menu } from '@base-ui/react/menu'
import { Tooltip } from '@base-ui/react/tooltip'

// AVOID - Barrel import (bundles everything)
import { Dialog } from '@base-ui/react'
```

## Core Concepts

### Data-Attribute Styling

Base UI exposes component state via data attributes. Tailwind v4 supports these natively with the `data-[attr]:` variant.

| Data Attribute        | Tailwind Variant         | Usage                            |
| --------------------- | ------------------------ | -------------------------------- |
| `data-open`           | `data-[open]:`           | When popup/trigger is open       |
| `data-disabled`       | `data-[disabled]:`       | Disabled state                   |
| `data-highlighted`    | `data-[highlighted]:`    | Focused/hovered item in list     |
| `data-selected`       | `data-[selected]:`       | Selected option in select/menu   |
| `data-starting-style` | `data-[starting-style]:` | Enter animation start keyframe   |
| `data-ending-style`   | `data-[ending-style]:`   | Exit animation start keyframe    |
| `data-pressed`        | `data-[pressed]:`        | Active/pressed state             |
| `data-checked`        | `data-[checked]:`        | Checked state (checkbox, switch) |
| `data-unchecked`      | `data-[unchecked]:`      | Unchecked state                  |
| `data-valid`          | `data-[valid]:`          | Valid form field                 |
| `data-invalid`        | `data-[invalid]:`        | Invalid form field               |
| `data-side`           | `data-[side=top]:`       | Popup placement side             |

```tsx
// Example: Dialog trigger with data-attribute styling
<Dialog.Trigger className="rounded bg-blue-600 px-4 py-2 text-white data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[open]:bg-blue-700">
  Open Dialog
</Dialog.Trigger>
```

### Animations with Data Attributes

Use `data-[starting-style]` and `data-[ending-style]` for CSS-only enter/exit animations:

```tsx
<Dialog.Popup className="rounded-lg bg-white p-6 shadow-xl transition-all duration-200 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
  {/* Content */}
</Dialog.Popup>
```

### Render Props

Base UI components expose state via render props for conditional rendering:

```tsx
<Select.Trigger
  render={(props, state) => (
    <button
      {...props}
      className={state.open ? 'border-blue-500' : 'border-gray-300'}
    >
      {state.value || 'Select...'}
    </button>
  )}
/>
```

## Component Coverage

Base UI provides 23 interactive component primitives. The table below maps each to the Sovrium schema component types they serve.

| Base UI Component  | Sovrium Usage                                  | Island Required |
| ------------------ | ---------------------------------------------- | --------------- |
| **Dialog**         | Modal, confirmation dialogs, detail panels     | Yes             |
| **AlertDialog**    | Destructive action confirmation                | Yes             |
| **Popover**        | Rich tooltips, inline edit popovers            | Yes             |
| **Tooltip**        | Simple hover hints                             | Yes             |
| **Menu**           | Context menus, action dropdowns                | Yes             |
| **Select**         | Dropdown select fields in forms                | Yes             |
| **Checkbox**       | Form checkboxes, bulk selection                | No (SSR)        |
| **Switch**         | Toggle settings                                | Yes             |
| **Radio**          | Single-choice option groups                    | No (SSR)        |
| **Toggle**         | Toolbar toggle buttons                         | Yes             |
| **ToggleGroup**    | Exclusive/multi toolbar groups                 | Yes             |
| **Slider**         | Range inputs, filters                          | Yes             |
| **NumberField**    | Numeric input with increment/decrement         | Yes             |
| **Accordion**      | Collapsible content sections                   | Yes             |
| **Collapsible**    | Single expandable region                       | Yes             |
| **Tabs**           | Tab navigation panels                          | Yes             |
| **NavigationMenu** | Top-level site navigation                      | Yes             |
| **Progress**       | Progress bars, loading indicators              | No (SSR)        |
| **Separator**      | Visual dividers                                | No (SSR)        |
| **Field**          | Form field wrapper (label, description, error) | No (SSR)        |
| **Fieldset**       | Form group wrapper                             | No (SSR)        |
| **Form**           | Form validation integration                    | Yes             |
| **ScrollArea**     | Custom scrollbar regions                       | Yes             |

**Components NOT handled by Base UI** (dedicated libraries):

| Concern        | Library                                                                                   | Why                                                  |
| -------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Data tables    | TanStack Table                                                                            | Server-side pagination, sorting, virtual rows        |
| Calendar views | FullCalendar (`@fullcalendar/*`, see fullcalendar.md)                                     | Month/week/day views, drag-and-drop event management |
| Charts         | recharts through shadcn's chart anatomy (see recharts.md)                                 | Bar, line, area, scatter, pie and donut; lazy-only   |
| Date pickers   | react-day-picker through shadcn's calendar anatomy (see react-day-picker.md)              | Day grid, range selection; lazy-only                 |
| Command menu   | cmdk through shadcn's command anatomy, in a Base UI dialog (see cmdk.md)                  | The ⌘K palette; lazy-only                            |
| Resizable      | react-resizable-panels through shadcn's resizable anatomy (see react-resizable-panels.md) | Two panels and a draggable handle; lazy-only         |
| Carousel       | Embla through shadcn's carousel anatomy (see embla-carousel.md)                           | A carousel gallery's track; lazy-only                |
| One-time code  | input-otp through shadcn's input-otp anatomy (see input-otp.md)                           | One box per character over one input; lazy-only      |
| Drag and drop  | @dnd-kit                                                                                  | Multi-container DnD, sortable lists                  |

## Sovrium Island Architecture

Base UI components live exclusively in `src/presentation/islands/` as client-side React islands. This architecture enables SSR with progressive enhancement.

### How Islands Work

1. **Server renders** an accessible HTML skeleton with `data-island` markers
2. **Client script** discovers markers and mounts interactive React components
3. **React.lazy()** provides code splitting per island type
4. **Suspense fallback** preserves the SSR skeleton during lazy loading

### Creating a New Base UI Island

Each Base UI component gets its own island file following this pattern.

**Step 1: Create the island component**

```tsx
// src/presentation/islands/dialog-island.tsx
import { Dialog } from '@base-ui/react/dialog'

interface DialogIslandProps {
  readonly triggerId?: string
  readonly title?: string
  readonly children?: React.ReactNode
}

export default function DialogIsland({ triggerId, title }: DialogIslandProps) {
  return (
    <Dialog.Root>
      <Dialog.Trigger
        id={triggerId}
        className="rounded bg-blue-600 px-4 py-2 text-white transition-colors hover:bg-blue-700 data-[open]:bg-blue-700"
      >
        {title ?? 'Open'}
      </Dialog.Trigger>

      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/50 transition-opacity duration-200 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Dialog.Popup className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl">
            {title && (
              <Dialog.Title className="mb-4 text-xl font-semibold text-gray-900">
                {title}
              </Dialog.Title>
            )}
            <Dialog.Close
              className="absolute top-4 right-4 text-gray-400 hover:text-gray-600"
              aria-label="Close"
            >
              x
            </Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
```

**Step 2: Register in `island-registry.ts`**

```tsx
// src/presentation/islands/island-registry.ts
import { lazy } from 'react'

export const ISLANDS: Record<string, React.ComponentType<any>> = {
  // Existing islands
  'data-table': lazy(() => import('./data-table-island')),
  'search-list': lazy(() => import('./search-list-island')),
  'auth-form': AuthFormIsland,
  'crud-form': CrudFormIsland,
  // New Base UI islands
  dialog: lazy(() => import('./dialog-island')),
}
```

**Step 3: Add SSR placeholder in `island-components.tsx`**

```tsx
// In island-components.tsx
dialog: ({ elementProps }) => {
  const propsJson = JSON.stringify(elementProps)
  return (
    <div
      data-island="dialog"
      data-island-props={propsJson}
      data-testid={elementProps['data-testid'] as string | undefined}
    >
      {/* Accessible SSR skeleton */}
      <button
        type="button"
        className="rounded bg-blue-600 px-4 py-2 text-white"
        disabled
      >
        {(elementProps.title as string) ?? 'Open'}
      </button>
    </div>
  )
},
```

### Theme Token Integration

Base UI components consume Sovrium theme tokens via CSS variables already injected by the CSS compiler. No additional configuration is needed.

```tsx
// Theme tokens available as CSS variables
<Dialog.Popup
  className="rounded-lg bg-background text-foreground shadow-xl
             border border-muted"
>
  <Dialog.Title className="text-lg font-semibold text-foreground">
    {title}
  </Dialog.Title>
</Dialog.Popup>

// Falls back to Tailwind defaults if theme tokens not defined
<Select.Trigger
  className="rounded border border-gray-300 bg-white px-3 py-2
             data-[open]:border-primary data-[open]:ring-1 data-[open]:ring-primary"
/>
```

## Usage Patterns

### Dialog (Modal)

```tsx
import { Dialog } from '@base-ui/react/dialog'

function ConfirmDeleteDialog({ onConfirm }: { onConfirm: () => void }) {
  return (
    <Dialog.Root>
      <Dialog.Trigger className="rounded bg-red-600 px-3 py-1.5 text-sm text-white hover:bg-red-700">
        Delete
      </Dialog.Trigger>

      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Popup className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-lg bg-white p-6 shadow-xl">
            <Dialog.Title className="text-lg font-semibold">Confirm Deletion</Dialog.Title>
            <Dialog.Description className="mt-2 text-sm text-gray-600">
              This action cannot be undone.
            </Dialog.Description>
            <div className="mt-4 flex justify-end gap-3">
              <Dialog.Close className="rounded border px-4 py-2 text-gray-700 hover:bg-gray-50">
                Cancel
              </Dialog.Close>
              <Dialog.Close
                className="rounded bg-red-600 px-4 py-2 text-white hover:bg-red-700"
                onClick={onConfirm}
              >
                Delete
              </Dialog.Close>
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
```

**To refuse a close, call `details.cancel()`** in `onOpenChange`, as well as leaving your state alone (`overlay-pending.ts` does, while a write is running):

```tsx
<Dialog.Root
  open={open}
  onOpenChange={(next, details) => {
    if (!next && isSaving) {
      details.cancel()
      return
    }
    setOpen(next)
  }}
/>
```

An early return without `cancel()` is not a refusal: Base UI still records the close in its own store and tells its interactions about it, and an uncontrolled root (no `open` prop) closes.

### Select (Dropdown)

```tsx
import { Select } from '@base-ui/react/select'

interface Option {
  value: string
  label: string
}

function StatusSelect({
  options,
  value,
  onChange,
}: {
  options: readonly Option[]
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Select.Root
      value={value}
      onValueChange={onChange}
    >
      <Select.Trigger className="flex w-full items-center justify-between rounded border border-gray-300 bg-white px-3 py-2 text-sm data-[open]:border-blue-500 data-[open]:ring-1 data-[open]:ring-blue-500">
        <Select.Value placeholder="Select status..." />
        <Select.Icon className="ml-2 text-gray-400" />
      </Select.Trigger>

      <Select.Portal>
        <Select.Positioner className="isolate z-50">
          <Select.Popup className="rounded-lg border bg-white py-1 shadow-lg transition-all duration-150 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
            {options.map((option) => (
              <Select.Item
                key={option.value}
                value={option.value}
                className="cursor-pointer px-3 py-2 text-sm data-[highlighted]:bg-blue-50 data-[highlighted]:text-blue-900 data-[selected]:font-medium"
              >
                <Select.ItemText>{option.label}</Select.ItemText>
                <Select.ItemIndicator className="ml-auto text-blue-600">✓</Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  )
}
```

**The z-index goes on the `Positioner`**, for every positioned popup (Select, Menu, Popover, Tooltip). The Positioner carries the `transform` that places the popup, and a transform forms a stacking context: a `z-50` on the `Popup` inside it stays under a sticky header at `z-40`. The product's recipe is `isolate z-50`.

**`onValueChange` fires for more than a pick.** Typing on the closed trigger and browser autofill call it too (reason `none`), and picking the value already held calls it again. When an action must follow a real pick only, read the second argument: `details.reason === 'item-press'`.

### Tooltip

```tsx
import { Tooltip } from '@base-ui/react/tooltip'

function InfoTooltip({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Tooltip.Provider>
      <Tooltip.Root>
        <Tooltip.Trigger className="inline-flex">{children}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Positioner className="isolate z-50">
            <Tooltip.Popup className="rounded bg-gray-900 px-2 py-1 text-xs text-white shadow-lg transition-all duration-150 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
              {label}
              <Tooltip.Arrow className="fill-gray-900" />
            </Tooltip.Popup>
          </Tooltip.Positioner>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  )
}
```

### Accordion

```tsx
import { Accordion } from '@base-ui/react/accordion'

interface AccordionItem {
  title: string
  content: string
}

function FAQAccordion({ items }: { items: readonly AccordionItem[] }) {
  return (
    <Accordion.Root className="divide-y rounded-lg border">
      {items.map((item, index) => (
        <Accordion.Item
          key={index}
          className="group"
        >
          <Accordion.Header>
            <Accordion.Trigger className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium hover:bg-gray-50 data-[open]:bg-gray-50">
              {item.title}
              <span className="transition-transform duration-200 group-data-[open]:rotate-180">
                ▾
              </span>
            </Accordion.Trigger>
          </Accordion.Header>
          <Accordion.Panel className="overflow-hidden px-4 pb-3 text-sm text-gray-600">
            {item.content}
          </Accordion.Panel>
        </Accordion.Item>
      ))}
    </Accordion.Root>
  )
}
```

## Form Validation

Sovrium's forms are **hand-rolled** — there is no form library and no schema
library in the client bundle. The shipped pattern lives in
`src/presentation/islands/auth-form/`:

- Inputs are **uncontrolled** (`defaultValue`), so the SSR skeleton's markup
  survives hydration unchanged.
- Validation runs **on blur**, one field at a time, through a plain function
  returning `string | undefined` (`validateField` in
  `auth-form-validation.ts`).
- Errors live in a `FieldErrors` map (`Record<string, string>`), updated
  immutably (`withFieldError`); an empty map means the form is valid.
- Each row renders an error region that is **always present** with a reserved
  `min-height`, so an error appearing or clearing never shifts the layout.

Base UI's `Field` primitives express that same shape, with `Field.Root`'s
`invalid` prop driving the `data-[invalid]` variants instead of a hand-written
`aria-invalid`:

```tsx
import { useState } from 'react'
import { Field } from '@base-ui/react/field'

type FieldErrors = Readonly<Record<string, string>>

const validateEmail = (value: string): string | undefined => {
  const trimmed = value.trim()
  if (trimmed === '') return 'Email is required'
  if (!trimmed.includes('@')) return 'Email must be a valid email address'
  return undefined
}

function UserForm() {
  const [errors, setErrors] = useState<FieldErrors>({})

  return (
    <form>
      <Field.Root
        name="email"
        invalid={Boolean(errors.email)}
      >
        <Field.Label className="block text-sm font-medium text-gray-700">Email</Field.Label>
        <Field.Control
          type="email"
          className="mt-1 w-full rounded border border-gray-300 px-3 py-2 data-[invalid]:border-red-500 data-[invalid]:ring-1 data-[invalid]:ring-red-500"
          onBlur={(event) => {
            const message = validateEmail(event.target.value)
            setErrors((prev) => {
              const { email: _dropped, ...rest } = prev
              return message ? { ...rest, email: message } : rest
            })
          }}
        />
        <Field.Error className="mt-1 min-h-5 text-sm text-red-600">{errors.email}</Field.Error>
      </Field.Root>
    </form>
  )
}
```

Server-side validation is a separate concern and does not use these primitives
at all: API routes decode the request body with `effectValidator` over an Effect
Schema from `src/domain/models/api/` (see
`@docs/infrastructure/framework/hono.md`), which answers **400** with the
canonical `{ success, message, code, errors[] }` envelope. Mapping those
`errors[]` entries back onto `FieldErrors` is how a form surfaces server-side
failures.

## Key Differences from Generic Usage

- **Island architecture**: Base UI components are mounted as client-side islands, not rendered inline in SSR
- **SSR placeholders**: Each island has an accessible HTML skeleton rendered server-side
- **Subpath imports only**: Always use `@base-ui/react/dialog`, never `@base-ui/react`
- **Data-attribute styling**: Use Tailwind `data-[attr]:` variants instead of custom CSS
- **Theme tokens via CSS variables**: Colors, spacing, radii come from Sovrium's CSS compiler output
- **No component library wrapper**: Use Base UI primitives directly; do not wrap in a component library abstraction
- **Code splitting**: All Base UI islands use `React.lazy()` for on-demand loading

## Best Practices for Sovrium

1. **Always use subpath imports** from `@base-ui/react/{component}` for tree shaking
2. **Style exclusively with data attributes** and Tailwind classes; never override Base UI internals with custom CSS
3. **Use `Dialog.Portal`** for dialogs and popovers to escape stacking context issues
4. **Provide SSR skeletons** in `island-components.tsx` that are accessible (proper `role`, `aria-label`)
5. **Register all islands** in `island-registry.ts` with `React.lazy()` for code splitting
6. **Use `data-[starting-style]` and `data-[ending-style]`** for enter/exit animations instead of JS animation libraries
7. **Consume theme tokens** via CSS variables (`bg-primary`, `text-foreground`) already injected by the CSS compiler
8. **Keep islands focused** - one Base UI component per island file
9. **Test with keyboard navigation** - Base UI handles ARIA, but verify tab order in E2E specs
10. **Use `Tooltip.Provider`** at the island root to configure delay and skip-delay for all tooltips

## Common Pitfalls

- Do not import from `@base-ui/react` barrel (bundles all components, defeats tree shaking)
- Do not apply styles with inline `style` props; use Tailwind `data-[attr]:` variants
- Do not forget `Dialog.Portal` for floating elements (they render inline by default and get clipped)
- Do not skip the SSR placeholder in `island-components.tsx` (causes layout shift on hydration)
- Do not create Base UI components outside `src/presentation/islands/` (they need client-side hydration)
- Do not use `data-[starting-style]` without `transition-*` classes (animation won't work)
- Do not wrap Base UI in a generic component library; use primitives directly per island
- Do not forget to add new islands to `island-registry.ts` (component silently won't mount)

## References

- Documentation: https://base-ui.com/
- LLM-optimized: https://base-ui.com/llms.txt
- GitHub: https://github.com/mui/base-ui
- React integration: https://base-ui.com/react/getting-started
- Styling guide: https://base-ui.com/react/handbook/styling
- Animation guide: https://base-ui.com/react/handbook/animation
