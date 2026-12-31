# Overlay Components

> **Feature Area**: Pages - Overlay & Feedback Components
> **Schema**: `src/domain/models/app/pages/components/index.ts`, `src/domain/models/app/pages/components/form-controls.ts`, `src/domain/models/app/pages/components/shared-schemas.ts`
> **E2E Specs**: `specs/pages/overlays/`

---

## Overview

Sovrium pages support overlay and feedback components that layer on top of or alongside page content. These include modal-like dialogs, slide-out drawers, floating popover/tooltip elements, and visual indicators for loading and progress states. Overlay components follow the trigger/content pattern: the first child acts as the trigger element, and additional children or dedicated properties define the overlay content.

### Component Types Covered

| Component    | Schema Type    | Purpose                                                                                                                |
| ------------ | -------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Dialog       | `dialog`       | Generic modal (Escape + backdrop dismissable) for forms / content                                                      |
| Alert Dialog | `alert-dialog` | Blocking confirmation dialog (action-pair; Escape cancels, a click outside does not)                                   |
| Sheet        | `sheet`        | Slide-out side panel with size variants; carrying a `dataSource` it is the record-detail drawer                        |
| Popover      | `popover`      | Floating content panel triggered by click or hover                                                                     |
| Tooltip      | `tooltip`      | Floating text hint on hover/focus                                                                                      |
| Skeleton     | `skeleton`     | Loading placeholder with shape variants                                                                                |
| Progress     | `progress`     | Determinate progress bar with label                                                                                    |
| Scroll Area  | `scroll-area`  | Bounded region with a custom scrollbar, rendered at load, whose content may hold interactive components such as a form |

> **Note**: Toast notifications are page-level configuration. See `feedback/toast-notifications.md`.

---

## Comprehensive Overlay Component Reference

The following YAML demonstrates all overlay and floating component types available in Sovrium's page system, including alert dialogs, drawers, hover cards, popovers, toasts, and tooltips:

```yaml
pages:
  - name: overlay-showcase
    path: /overlay-showcase
    components:
      - type: button
        content: Delete Selected
        variant: destructive
        interactions: { click: { modal: confirm-delete } }
      - type: alert-dialog
        props:
          id: confirm-delete
        content: This action will permanently delete all selected records. This cannot be undone.
        confirmLabel: Delete All
        cancelLabel: Cancel

      - type: sheet
        props:
          id: filter-drawer
        drawerSide: right
        drawerSize: lg
        children:
          - type: button
            content: Open Filters
          - type: container
            props:
              className: p-6
            children:
              - type: text
                element: h2
                content: Filter Records
              - type: select
                props:
                  id: status-filter
                  placeholder: Filter by status
                options:
                  - label: Active
                    value: active
                  - label: Archived
                    value: archived

      - type: hover-card
        props:
          id: user-info-card
        floatingSide: bottom
        floatingAlign: start
        children:
          - type: image
            props:
              src: /images/alice.jpg
              alt: Alice Johnson
          - type: container
            props:
              className: p-4 w-72
            children:
              - type: text
                element: h4
                content: Alice Johnson
              - type: text
                content: Senior Engineer at Acme Corp
              - type: text
                element: span
                props:
                  className: text-sm text-muted-foreground
                content: alice@acme.example

      - type: popover
        props:
          id: color-palette
        floatingSide: bottom
        floatingAlign: center
        children:
          - type: button
            content: Choose Color
            variant: outline
          - type: container
            props:
              className: p-3
            children:
              - type: text
                element: h4
                content: Color Palette

      - type: toast
        props:
          id: save-toast
        content: Changes saved successfully!

      - type: toast
        props:
          id: error-toast
        content: Failed to connect to database.

      - type: tooltip
        tooltipContent: Click to copy the API key to clipboard
        floatingSide: top
        floatingAlign: center
        tooltipDelay: 150
        children:
          - type: button
            props:
              aria-label: Copy API key
            content: Copy Key
            variant: outline
            size: sm

      - type: tooltip
        tooltipContent: View detailed analytics for this metric
        floatingSide: right
        floatingAlign: start
        tooltipDelay: 300
        children:
          - type: icon
            props:
              name: info
              className: h-4 w-4 text-muted-foreground cursor-help
```

---

## US-PAGES-OVERLAYS-001: Alert Dialog

**As a** developer,
**I want to** add an alert dialog component to a page,
**so that** I can present a blocking confirmation that requires explicit user action before proceeding.

### Configuration

```yaml
pages:
  - name: user-management
    path: /users
    components:
      - type: button
        props:
          id: delete-trigger
        content: Delete User
        variant: destructive
        interactions: { click: { modal: delete-confirm } }
      - type: alert-dialog
        props:
          id: delete-confirm
        content: Are you sure you want to delete this user? This action cannot be undone.
        confirmLabel: Delete Permanently
        cancelLabel: Keep User
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-ALERTDIALOG-001             | `type: 'alert-dialog'` renders a blocking confirmation dialog                                                                                                            | ✅     |
| APP-PAGES-ALERTDIALOG-002             | Cancel button closes the dialog without action                                                                                                                           | ✅     |
| APP-PAGES-ALERTDIALOG-003             | Confirm button closes the dialog and triggers the action                                                                                                                 | ✅     |
| APP-PAGES-ALERTDIALOG-004             | Escape closes the alert dialog like Cancel; a click outside it does not                                                                                                  | ✅     |
| APP-PAGES-ALERTDIALOG-005             | An alert-dialog's confirm button with a configured `action: { type: 'automation' }` dispatches it (form-action POST with the resolved `inputData`) and closes the dialog | ✅     |
| APP-PAGES-ALERTDIALOG-006             | `size: sm` draws a narrower confirmation than the default size, names its size, and keeps both actions                                                                   | ✅     |
| APP-PAGES-ALERTDIALOG-007             | `icon` draws a Lucide icon in the media slot, above the title of a `size: sm` confirmation, hidden from assistive technology; the title stays the accessible name        | ✅     |
| APP-PAGES-ALERTDIALOG-008             | Confirming an alert dialog whose action is an awaited automation moves the reader to `onSuccess.navigate` once the run has ended                                         | ✅     |
| APP-PAGES-ALERTDIALOG-009             | Confirming an alert dialog whose awaited automation fails shows the `onError` toast and keeps the reader on the page                                                     | ✅     |
| APP-PAGES-ALERTDIALOG-010             | With `await` and `pendingLabel`, the confirm button reads the pending label beside a spinner, disabled and busy, until the run ends, as a button does                    | ✅     |
| APP-PAGES-ALERTDIALOG-011             | The body of an alert dialog written as a translation key (`content: $t:<key>`) reads in the page language, as its title and its two labels do                            | ✅     |
| APP-PAGES-ALERTDIALOG-SIZE-REGRESSION | A workspace owner confirms a cancellation from a small alert dialog with a warning icon                                                                                  | [ ]    |

> **Confirm action (APP-PAGES-ALERTDIALOG-005)**: the `alert-dialog` takes an `action` field (via `actionFields`, the same `ActionSchema` buttons use). The confirm button dispatches the configured automation the same way a plain automation button does: `POST /api/automations/:name/form-action` with the `$record.*`-substituted `inputData`, so the automation run row is created, then closes the dialog.

### Opened by a button that names it

An alert dialog is opened by a button beside it whose `interactions.click.modal` names its `props.id`. It draws no `children`: a button written inside it never appears, and an alert dialog nothing names opens on page load, as a dialog nothing names does.

### Size and media icon

Reference: shadcn/ui Alert Dialog

shadcn/ui's Alert Dialog comes in two sizes and can show an icon in a media slot beside its title: `size: default | sm` (default `default`) and `icon` (a Lucide name). The icon is decoration: the title still names the dialog for a screen reader. Where the icon sits is shadcn's: a small confirmation stacks it above the title on every screen, while a default-size confirmation puts it beside the title from the `sm` breakpoint up and above it only on a narrow screen. Criterion 007 is therefore read on a small confirmation.

A fragment of a page's `components`:

```yaml
- type: alert-dialog
  props:
    id: confirm-cancel
    title: Cancel your subscription?
  content: Your workspace stays readable until the end of the billing period.
  size: sm
  icon: triangle-alert
  cancelLabel: Keep subscription
  confirmLabel: Cancel subscription
```

### On the shadcn/ui anatomy

Reference: shadcn/ui Alert Dialog

The alert dialog is drawn with shadcn/ui's anatomy, and each part carries shadcn's `data-slot` name: `alert-dialog-overlay` (a light scrim that blurs the page where the browser supports it), `alert-dialog-content` (with `data-size="default"`), `alert-dialog-header` (centred on a narrow screen, aligned to the start from the `sm` breakpoint), `alert-dialog-title`, `alert-dialog-description`, `alert-dialog-footer` (the band that holds the actions, with a divider above it and a muted ground), `alert-dialog-cancel` and `alert-dialog-action`. Cancel is drawn as an outline button; the confirm button is the default button, or the destructive one for `variant: destructive`. Roles, accessible names, focus trapping and the dismissal rule of `-004` (Escape closes it like Cancel, a click outside does not) are the ones the criteria hold.

The destructive intent reads from the destructive action button alone: the popup draws a faint ring and no border. A typed confirmation (US-PAGES-OVERLAYS-ALERT-DIALOG-TYPED-CONFIRMATION) keeps its field, drawn above the footer.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/overlays/alert-dialog.ts` → `confirmLabel`, `cancelLabel`, `content`, `action` (via `actionFields`)
- **Confirm action**: `src/presentation/render/registry/island-overlay-props-builders.ts` (`buildAlertDialogProps`), `src/presentation/islands/overlays/dialog-confirm-action.ts`
- **Form-action endpoint**: `POST /api/automations/:name/form-action` (`src/presentation/api/automations/routes.ts`)
- **E2E Spec**: `specs/pages/overlays/alert-dialog.spec.ts`

---

## US-PAGES-OVERLAYS-002: Drawer

**As a** developer,
**I want to** add a drawer component to a page,
**so that** I can show supplementary content in a slide-out panel from any screen edge.

### Configuration

```yaml
pages:
  - name: dashboard
    path: /dashboard
    components:
      - type: sheet
        props:
          id: settings-drawer
        drawerSide: right
        drawerSize: md
        children:
          - type: button
            content: Open Settings
          - type: container
            props:
              className: p-6
            children:
              - type: text
                content: Settings
              - type: switch
                props:
                  id: notifications
                  label: Enable notifications
                checked: true
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                              | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-DRAWER-001              | `type: 'sheet'` renders a slide-in panel from the specified side                                                                                                                                       | ✅     |
| APP-PAGES-DRAWER-002              | `drawerSize: 'lg'` renders a larger panel width                                                                                                                                                        | ✅     |
| APP-PAGES-DRAWER-003              | Pressing Escape closes the drawer                                                                                                                                                                      | ✅     |
| APP-PAGES-DRAWER-004              | `drawerSide: 'left'` slides the panel in from the left edge                                                                                                                                            | ✅     |
| APP-PAGES-DRAWER-005              | A drawer bound to no record starts closed and opens only when its trigger is clicked                                                                                                                   | ✅     |
| APP-PAGES-DRAWER-006              | A drawer placed through a component reference starts closed and opens when its trigger is clicked                                                                                                      | ✅     |
| APP-PAGES-DRAWER-007              | A form placed with `formRef` inside a trigger-opened drawer submits through its runtime (one `fetch` `POST` to the form's submissions route), never a native browser submit, and the record is created | ✅     |
| APP-PAGES-DRAWER-008              | Opening, closing with Escape, reopening and submitting the drawer's form sends exactly one request and creates exactly one record                                                                      | ✅     |
| APP-PAGES-DRAWER-REGRESSION-2     | A drawer, inline or placed by reference, waits closed for its trigger, and a form inside it submits through its action                                                                                 | [ ]    |
| APP-PAGES-DRAWER-009              | A drawer's close button is named Close in the page language ("Fermer" in French) rather than by its glyph, closes the drawer, and returns focus to the button that opened it                           | ✅     |
| APP-PAGES-DRAWER-010              | While a form in a drawer is sending, Escape does not close the drawer and its close button is disabled; once the answer is in, Escape closes it again                                                  | ✅     |
| APP-PAGES-DRAWER-REGRESSION-3     | A reader closes a drawer by its named button in their language                                                                                                                                         | ✅     |
| APP-PAGES-DRAWER-011              | A button inside a drawer whose `onSuccess` sets `close` closes the drawer once its request succeeds, and a refused request leaves it open                                                              | ✅     |
| APP-PAGES-DRAWER-REGRESSION-5     | A reader archives a contact from its side panel and the panel closes behind them                                                                                                                       | [ ]    |
| APP-PAGES-DRAWER-016              | `type: drawer` with `drawerSide` is refused at boot, naming `type: sheet`                                                                                                                              | ✅     |
| APP-PAGES-DRAWER-017              | The retired `openDrawer` action is refused at boot, naming `action: openSheet`                                                                                                                         | ✅     |
| APP-PAGES-DRAWER-012              | A `sheet`'s `title` and `description` name and describe it: the title is its accessible name and the description its accessible description                                                            | ✅     |
| APP-PAGES-DRAWER-013              | `footer` draws its components in the sheet footer, below the body, in the order written                                                                                                                | ✅     |
| APP-PAGES-DRAWER-014              | `showCloseButton: false` draws no close button, and Escape still closes the sheet                                                                                                                      | ✅     |
| APP-PAGES-DRAWER-015              | A button whose action is `openSheet` opens the sheet it names, as a trigger naming its id does                                                                                                         | ✅     |
| APP-PAGES-DRAWER-018              | A form that writes a table record inside a sheet closes the sheet after its toast when `onSuccess.close` is unset or `true`, and leaves it open when `close` is `false`                                | ✅     |
| APP-PAGES-DRAWER-019              | A sheet named by an `openSheet` action anywhere in the page stays closed on load even when that opener is not drawn yet, as in a tab panel not shown, and opens when the opener is pressed             | ✅     |
| APP-PAGES-DRAWER-SHEET-REGRESSION | A sales assistant filters the contacts from a sheet with a titled header and a footer of actions                                                                                                       | [ ]    |

**An action inside it can close it (011).** A button, a form or a row action inside a drawer may set `onSuccess.close`; once its request succeeds the drawer closes, after the action's toast and before any navigation (DEC-508). A dialog, an alert dialog, a record drawer and a popover answer the same key the same way, and when two are nested only the innermost closes. A failed request closes nothing. The close the action asks for is not a dismissal: the rule that Escape and a click outside wait while an action inside is pending does not stop it.

**A form inside it submits like a form on a page (007–008).** The drawer's body does not exist until it opens, so a form inside it has to be brought to life at that moment. Otherwise the browser submits it natively — a navigation to the current page carrying the field values — instead of sending it through the form's action. Closing and reopening must leave exactly one live copy of the form: one submit, one request, one record.

**Closed while its opener is out of sight (019).** The rule is the one a dialog follows: a sheet named by any `openSheet` action in the page's configuration stays closed until it is opened, whether its opener is in a tab panel not shown, in another view of the page, or hidden by a `visibility` rule. A sheet nothing names opens with the page.

**Closed on load (005–006).** A drawer bound to no record has nothing to open it but its trigger, so it starts closed, as the record drawer, opened by a row click, does.

### The sheet's header, footer and open road

Reference: shadcn/ui Sheet

The side panel is `type: sheet` (shadcn/ui's name for a panel that slides in from an edge) and the action that opens it is `openSheet`; `drawerSide` and `drawerSize` place and size it. It takes shadcn's SheetHeader and SheetFooter: `title` and `description` as keys of their own, `footer` (a component array drawn below the body), and `showCloseButton` (default: a close button). It is opened by its `id` — with `action: openSheet`, including from `table.onRowClick` — and a trigger naming that `id` opens it too, as it opens a `dialog` (`-015` holds both roads on one sheet).

A fragment of a page's `components`:

```yaml
- type: button
  label: Refine the list
  action: { action: openSheet, component: filter-sheet }
- type: sheet
  props: { id: filter-sheet }
  drawerSide: right
  title: Filter contacts
  description: Narrow the list by company and city.
  children:
    - { type: input, props: { id: filter-company, name: company } }
  footer:
    - { type: button, variant: outline, label: Reset }
    - { type: button, label: Apply filters }
```

### On the shadcn/ui anatomy

Reference: shadcn/ui Sheet

The side panel is drawn with shadcn/ui's Sheet anatomy, each part carrying shadcn's `data-slot` name: `sheet-overlay`, `sheet-content` (which names its edge in `data-side`), `sheet-header`, `sheet-title`, `sheet-description` and `sheet-close` (an icon button in the top corner, still named Close in the page language, `-009`). The panel slides in over 200 ms and draws one border, on its inner edge: the left edge of a panel that comes from the right, the right edge of one that comes from the left. Its header draws no divider beneath it.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `drawerSide`, `drawerSize`
- **Schema**: `src/domain/models/app/pages/components/form-controls.ts` → `DrawerSideSchema`, `DrawerSizeSchema`
- **Bound to a record**: a sheet's `recordFields` entries and footer `actions` each take `visibleWhen` — see [`US-PAGES-OVERLAYS-RECORD-DRAWER-VISIBLE-WHEN`](overlays/record-drawer-visible-when.md)
- **Bound to a record**: a sheet's `recordFields` entries take the grid column's `valueLabels` — see [`US-PAGES-OVERLAYS-RECORD-DRAWER-VALUE-LABELS`](overlays/record-drawer-value-labels.md); a sheet's `dataSource.system` follows a channel with `bindTo` + `sharedFilter` — see [`US-PAGES-OVERLAYS-RECORD-DRAWER-SYSTEM-CHANNEL`](overlays/record-drawer-system-channel.md)

---

## US-PAGES-OVERLAYS-003: Popover

**As a** developer,
**I want to** add a popover component to a page,
**so that** I can display floating content anchored to a trigger element on click.

### Configuration

```yaml
pages:
  - name: toolbar
    path: /toolbar
    components:
      - type: popover
        props:
          id: color-picker
        floatingSide: bottom
        floatingAlign: start
        children:
          - type: button
            content: Pick Color
            variant: outline
          - type: container
            props:
              className: p-4 w-64
            children:
              - type: text
                content: Color Palette
              - type: text
                content: Select a color from the palette below.
```

> **Note**: `popover` opens on click. For hover behaviour use the `hover-card` type, which adds `openDelay` and `closeDelay`.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                               | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-POPOVER-001                | `type: 'popover'` renders content on trigger click                                                                                                                                                                      | ✅     |
| APP-PAGES-POPOVER-002                | Clicking the trigger again or clicking outside closes the popover                                                                                                                                                       | ✅     |
| APP-PAGES-POPOVER-003                | `floatingSide` and `floatingAlign` control popover positioning                                                                                                                                                          | ✅     |
| APP-PAGES-POPOVER-004                | A form placed with `formRef` inside a popover submits through its runtime (one `fetch` `POST` to the form's submissions route), never a native browser submit, and the record is created                                | ✅     |
| APP-PAGES-POPOVER-005                | While a form in a popover is sending, a click outside does not close the popover; once the answer is in, a click outside closes it again                                                                                | ✅     |
| APP-PAGES-POPOVER-006                | A button inside a popover whose `onSuccess` sets `close` closes the popover once its request succeeds, and a refused request leaves it open                                                                             | ✅     |
| APP-PAGES-POPOVER-007                | A popover opened inside a dialog closes alone when a button inside it asks to close: the dialog around it stays open                                                                                                    | ✅     |
| APP-PAGES-POPOVER-REGRESSION-2       | A reader applies a quick setting from a popover, inside a dialog and on its own, and only the popover closes                                                                                                            | [ ]    |
| APP-PAGES-POPOVER-008                | A popover trigger looks like the button beside it of the same kind (background, ink, radius, padding, height, weight) before its island mounts and after                                                                | ✅     |
| APP-PAGES-POPOVER-TRIGGER-REGRESSION | A popover trigger is drawn as a button, mounted or not                                                                                                                                                                  | [ ]    |
| APP-PAGES-POPOVER-009                | A first child that is a button is the trigger, named by the words that button shows on its own (its `label`, its `content` or its `props.label`), before the island mounts and after; the other children fill the panel | ✅     |
| APP-PAGES-POPOVER-010                | A popover whose first child is not a button keeps every child in its panel, and its trigger reads the built-in word in the page language ("Ouvrir" on a French page)                                                    | ✅     |
| APP-PAGES-POPOVER-011                | Two labelled fields with the same name, each in its own popover, get two different control ids, each label naming its own field; an id is the same each time the page is served, and an id the author writes is kept    | ✅     |

### On the shadcn/ui anatomy

Reference: shadcn/ui Popover

The popover is drawn with shadcn/ui's anatomy: its trigger carries `data-slot="popover-trigger"` and its panel `data-slot="popover-content"`, with `popover-header`, `popover-title` and `popover-description` for the title and description it already shows. The panel is 18rem wide by default, draws a faint ring and a shadow instead of a border, and draws no arrow.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `trigger`, `floatingSide`, `floatingAlign`
- **Schema**: `src/domain/models/app/pages/components/shared-schemas.ts` → `FloatingSideSchema`, `FloatingAlignSchema`

---

## US-PAGES-OVERLAYS-004: Tooltip

**As a** developer,
**I want to** add a tooltip component to a page,
**so that** I can display a brief text hint when users hover over or focus an element.

### Configuration

```yaml
pages:
  - name: actions
    path: /actions
    components:
      - type: tooltip
        tooltipContent: Add a new record to the table
        floatingSide: top
        floatingAlign: center
        tooltipDelay: 200
        children:
          - type: button
            props:
              aria-label: Add record
            content: +
            variant: outline
            size: sm
```

### Acceptance Criteria

| Spec ID               | Criterion                                                         | Status |
| --------------------- | ----------------------------------------------------------------- | ------ |
| APP-PAGES-TOOLTIP-001 | `type: 'tooltip'` shows content on hover over the trigger element | ✅     |
| APP-PAGES-TOOLTIP-002 | Tooltip disappears when the pointer leaves the trigger            | ✅     |
| APP-PAGES-TOOLTIP-003 | `tooltipDelay` controls the delay before showing the tooltip      | ✅     |

### On the shadcn/ui anatomy

Reference: shadcn/ui Tooltip

The tooltip is drawn with shadcn/ui's anatomy: `data-slot="tooltip-trigger"` on what it describes and `data-slot="tooltip-content"` on the hint, a small chip in the foreground colour with the background colour as its ink. Its arrow is shadcn's: a small square of the same colour, turned 45 degrees.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `tooltipContent`, `tooltipDelay`, `floatingSide`, `floatingAlign`

---

## US-PAGES-OVERLAYS-005: Skeleton

**As a** developer,
**I want to** add skeleton loading placeholders to a page,
**so that** I can show visual indicators of content shape while data is loading.

### Configuration

```yaml
pages:
  - name: loading-state
    path: /loading
    components:
      - type: skeleton
        skeletonVariant: circular
        skeletonWidth: 48px
        skeletonHeight: 48px

      - type: skeleton
        skeletonVariant: text
        skeletonWidth: 200px
        skeletonHeight: 20px
        animate: true

      - type: skeleton
        skeletonVariant: rectangular
        skeletonWidth: 100%
        skeletonHeight: 200px
        animate: false
```

### Acceptance Criteria

| Spec ID               | Criterion                                                                | Status |
| --------------------- | ------------------------------------------------------------------------ | ------ |
| APP-PAGES-OVERLAY-035 | `type: 'skeleton'` renders a loading placeholder element                 | ✅     |
| APP-PAGES-OVERLAY-036 | `skeletonVariant: 'text'` renders a rounded rectangle for text lines     | ✅     |
| APP-PAGES-OVERLAY-037 | `skeletonVariant: 'circular'` renders a circle (for avatars)             | ✅     |
| APP-PAGES-OVERLAY-038 | `skeletonVariant: 'rectangular'` renders a rectangle (for images/cards)  | ✅     |
| APP-PAGES-OVERLAY-039 | `skeletonWidth` and `skeletonHeight` set CSS dimensions                  | ✅     |
| APP-PAGES-OVERLAY-040 | `animate: true` enables a pulse animation (default behavior)             | ✅     |
| APP-PAGES-OVERLAY-041 | `animate: false` renders a static placeholder with no animation          | ✅     |
| APP-PAGES-OVERLAY-042 | Skeleton consumes theme muted color token for the placeholder background | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `skeletonVariant`, `skeletonWidth`, `skeletonHeight`, `animate`
- **Schema**: `src/domain/models/app/pages/components/form-controls.ts` → `SkeletonVariantSchema`
- **E2E Spec**: `specs/pages/overlays/skeleton.spec.ts`

---

## US-PAGES-OVERLAYS-006: Progress

**As a** developer,
**I want to** add a progress bar to a page,
**so that** I can visually indicate completion of a task or process.

### Configuration

```yaml
pages:
  - name: onboarding
    path: /onboarding
    components:
      - type: progress
        props:
          id: onboarding-progress
          aria-label: Onboarding progress
          className: w-full
        progressValue: 60
        progressMax: 100
        showLabel: true
        size: default
```

### Acceptance Criteria

| Spec ID               | Criterion                                                                                   | Status |
| --------------------- | ------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-OVERLAY-043 | `type: 'progress'` renders a horizontal progress bar                                        | ✅     |
| APP-PAGES-OVERLAY-044 | `progressValue` sets the filled portion of the bar                                          | ✅     |
| APP-PAGES-OVERLAY-045 | `progressMax` sets the maximum value (default: 100)                                         | ✅     |
| APP-PAGES-OVERLAY-046 | `showLabel: true` displays the percentage text alongside the bar                            | ✅     |
| APP-PAGES-OVERLAY-047 | `size` applies sm/md/lg track height                                                        | ✅     |
| APP-PAGES-OVERLAY-048 | Progress bar consumes theme primary color for the filled portion                            | ✅     |
| APP-PAGES-OVERLAY-049 | `progressValue: 0` renders an empty bar; `progressValue >= progressMax` fills it completely | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `progressValue`, `progressMax`, `showLabel`, `size`

---

## Regression Tests

| Spec ID                        | Workflow                                   | Status |
| ------------------------------ | ------------------------------------------ | ------ |
| `APP-PAGES-OVERLAY-REGRESSION` | All overlay components render and function | `[ ]`  |

---

## US-PAGES-OVERLAYS-007: Dialog

**As a** developer,
**I want to** add a generic modal dialog component to a page,
**so that** users can view focused content or complete forms in an overlay that can be dismissed via Escape key or backdrop click.

> **Difference from `alert-dialog`**: A `dialog` is a generic modal designed for forms or focused content and is freely dismissable (Escape, backdrop click). Use `alert-dialog` when you need a blocking confirmation that requires an explicit Cancel / Confirm action.

### Configuration

```yaml
pages:
  - name: settings
    path: /settings
    components:
      - type: button
        props:
          id: edit-profile-btn
          label: Edit Profile
          interactions:
            click:
              modal: edit-profile-dialog

      - type: dialog
        props:
          id: edit-profile-dialog
          title: Edit Profile
          description: Make changes to your profile here. Click save when you are done.
        children:
          - type: field
            props:
              id: display-name
            fieldLabel: Display Name
            children:
              - type: input
                props:
                  id: display-name-input
                  defaultValue: Alice Johnson
          - type: button
            props:
              id: save-btn
              label: Save changes
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                             | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DIALOG-001                      | `type: 'dialog'` renders a modal with title, description, and content                                                                                                                                                 | ✅     |
| APP-PAGES-DIALOG-002                      | Escape key closes the dialog                                                                                                                                                                                          | ✅     |
| APP-PAGES-DIALOG-003                      | Clicking the backdrop overlay closes the dialog                                                                                                                                                                       | ✅     |
| APP-PAGES-DIALOG-004                      | Dialog children (form fields and buttons) are interactive                                                                                                                                                             | ✅     |
| APP-PAGES-DIALOG-005                      | A standalone dialog hydrates on a dialog-only page (becomes interactive once its trigger opens it)                                                                                                                    | ✅     |
| APP-PAGES-DIALOG-006                      | A `dialog` mounts CLOSED by default: on initial page load the dialog content and its backdrop are NOT visible                                                                                                         | ✅     |
| APP-PAGES-DIALOG-007                      | While the dialog is closed, the backdrop does NOT intercept clicks: a sibling page element remains clickable                                                                                                          | ✅     |
| APP-PAGES-DIALOG-008                      | Activating the dialog's trigger opens it; the content + backdrop appear, and closing it restores the page                                                                                                             | ✅     |
| APP-PAGES-DIALOG-009                      | Every dialog on a page mounts as an island                                                                                                                                                                            | ✅     |
| APP-PAGES-DIALOG-010                      | A dialog opens from its trigger, renders its authored children and keeps the focus inside it while it is open                                                                                                         | ✅     |
| APP-PAGES-DIALOG-011                      | A dialog closed by Escape, by a click outside it or by its close button gives the focus back to its trigger                                                                                                           | ✅     |
| APP-PAGES-DIALOG-012                      | A dialog written with `hydrate` is refused at load, naming that every dialog mounts as an island                                                                                                                      | ✅     |
| APP-PAGES-DIALOG-013                      | A dialog whose every trigger is removed for a viewer by `visibility` is absent from that viewer's page: not in the served HTML, and not opened by the page's scripts                                                  | ✅     |
| APP-PAGES-DIALOG-014                      | For a viewer the trigger is shown to, the dialog is closed on arrival and opens from its trigger (guard)                                                                                                              | ✅     |
| APP-PAGES-DIALOG-015                      | A dialog whose declared trigger a `visibility.query` gate leaves off the current URL does not open on load; on the URL that draws the trigger, it stays closed until the trigger opens it                             | ✅     |
| APP-PAGES-DIALOG-016                      | A dialog whose declared trigger sits in a tab panel not yet opened stays closed on load, and opens once the reader opens that tab and presses the trigger                                                             | ✅     |
| APP-PAGES-DIALOG-REGRESSION-3             | A member never meets the HR dialog, and HR opens it from its button                                                                                                                                                   | [ ]    |
| APP-PAGES-DIALOG-REGRESSION-4             | A dialog whose declared trigger is not drawn yet waits closed for it                                                                                                                                                  | ✅     |
| APP-PAGES-DIALOG-017                      | A dialog whose only trigger a `visibility.record` rule hides on the bound record stays closed on that record's page; on a record where the rule shows the trigger, the dialog stays closed until the trigger opens it | ✅     |
| APP-PAGES-DIALOG-018                      | While a form in a dialog is sending, Escape and a click on the backdrop leave the dialog open; a success that asks to close it still closes it once the answer is in                                                  | ✅     |
| APP-PAGES-DIALOG-019                      | While an action in a dialog is in flight, Escape and a click on the backdrop leave it open and its close button is disabled; once the answer is in, Escape closes it again                                            | ✅     |
| APP-PAGES-DIALOG-REGRESSION-5             | A dialog whose trigger a record rule hides waits closed, and opens where the trigger shows                                                                                                                            | [ ]    |
| APP-PAGES-DIALOG-020                      | On a French page, the close control of two dialogs, a drawer and a record drawer is the same `aria-hidden` X icon inside a button named « Fermer »                                                                    | ✅     |
| APP-PAGES-DIALOG-CLOSE-CONTROL-REGRESSION | Every overlay closes with the same named glyph                                                                                                                                                                        | [ ]    |
| APP-PAGES-DIALOG-021                      | `footer` draws its components in the dialog's footer, under the body, in the order written                                                                                                                            | ✅     |
| APP-PAGES-DIALOG-022                      | `showCloseButton: false` draws no close button, and Escape still closes the dialog                                                                                                                                    | ✅     |
| APP-PAGES-DIALOG-023                      | A dropdown menu item whose action is `{ action: openDialog, component: <dialog id> }` opens that dialog, which stays closed until then, and Escape gives the focus back to the menu trigger                           | ✅     |
| APP-PAGES-DIALOG-024                      | Under reduced motion a dialog opens and closes without an entrance or exit animation                                                                                                                                  | ✅     |
| APP-PAGES-DIALOG-025                      | Under reduced motion a select opens and closes without an entrance or exit animation                                                                                                                                  | ✅     |
| APP-PAGES-DIALOG-026                      | Under reduced motion a dropdown menu opens and closes without an entrance or exit animation                                                                                                                           | ✅     |
| APP-PAGES-DIALOG-027                      | Under reduced motion the command palette opens and closes without an entrance or exit animation                                                                                                                       | ✅     |
| APP-PAGES-DIALOG-028                      | With no motion preference every overlay keeps its entrance animation                                                                                                                                                  | ✅     |
| APP-PAGES-DIALOG-FOOTER-REGRESSION        | A project lead renames a project from a dialog whose actions sit in its footer                                                                                                                                        | [ ]    |

#### A dialog is gated with the trigger that opens it (`-013`, `-014`)

An overlay addressed by triggers (`interactions.click.modal: <id>`) follows them: when every trigger that opens it is removed for a viewer, the overlay is removed with them, absent from the HTML as a gated component is; an overlay that declares its own `visibility` keeps it, combined with the triggers' (DEC-191). The same rule holds for the other overlays a trigger addresses by id.

#### A trigger a record rule hides (`-017`)

A dialog is closed whenever its trigger is absent, whatever removed it. On a page bound to one
record, a "Choose a membership" button declaring `visibility: { record: { field: membership,
isEmpty: true } }` is not drawn for a member who holds a membership, and the dialog it opens stays
closed on that member's page; on a record with no membership the same trigger opens it.

#### On the shadcn/ui anatomy

Reference: shadcn/ui Dialog

The dialog is drawn with shadcn/ui's anatomy, each part carrying shadcn's `data-slot` name: `dialog-overlay` (a light scrim that blurs the page where the browser supports it), `dialog-content` (a rounded panel with a faint ring and no border; its default width is shadcn's, and the `size` axis keeps its own widths), `dialog-header`, `dialog-title`, `dialog-description`, `dialog-close` and `dialog-footer`. The close control is an icon button in the top corner: shadcn's X icon, hidden from assistive technology, inside a button that keeps its name in the page language (`-020`). Where the dialog has actions, they sit in the footer band, with a divider above it and a muted ground; Cancel is an outline button and the confirm button the default or the destructive one.

#### Footer slot and close button (`-021`, `-022`)

Reference: shadcn/ui Dialog

shadcn/ui's Dialog puts its actions in a DialogFooter, below the body and aligned to the end, and lets an author drop the close button when the footer already offers a way out: `footer` (a component array) and `showCloseButton` (default: the close control `-020` holds). Escape keeps closing a dialog with no close button: the switch removes a control, not a way out. The footer is read through shadcn's `data-slot="dialog-footer"`.

A fragment of a page's `components`:

```yaml
- type: dialog
  props: { id: rename-dialog }
  title: Rename project
  description: The new name appears everywhere the project is listed.
  children:
    - { type: input, props: { id: project-name, name: name } }
  footer:
    - { type: button, variant: outline, label: Cancel }
    - { type: button, label: Save name }
```

### Implementation References

- **Island**: `src/presentation/islands/overlays/dialog-island.tsx`, whose dialog mounts closed; `use-external-open-trigger.ts` wires the `data-click-modal="<id>"` trigger that opens it
- **Schema**: `src/domain/models/app/pages/components/component-types/overlays/dialog.ts` → `title`, `description`, `formRef`. `hydrate` is refused at load (DEC-1620).
- **Renderer**: every dialog is rendered by `island-overlay-components.tsx` as an island.
- **Retirement**: `src/domain/models/app/pages/components/component-types/retired-types.ts` (`modal` → `dialog`).
- **Trigger wiring**: `src/presentation/render/styling/interaction-props-builder.ts` (`data-click-modal`), `interactions.click.modal` on the trigger component.
- **E2E Spec**: `specs/pages/overlays/dialog.spec.ts`

> **Standalone hydration (APP-PAGES-DIALOG-005)**: the island bundle hydrates and the dialog becomes interactive once its trigger opens it; the `data-island-ready` marker shows the hydration without the dialog being open.

---

## US-PAGES-OVERLAYS-008: Hover Card

**As a** developer,
**I want to** add a hover card component to a page,
**so that** users can preview rich content (user profiles, link previews) by hovering over a trigger element, with configurable open/close delays.

### Configuration

```yaml
pages:
  - name: team
    path: /team
    components:
      - type: hover-card
        floatingSide: bottom
        floatingAlign: start
        openDelay: 300
        closeDelay: 200
        children:
          - type: link
            props:
              href: /users/alice
              id: alice-link
            content: '@alice'
          - type: container
            props:
              className: p-4 w-80
            children:
              - type: text
                element: h2
                content: Alice Johnson
              - type: text
                element: p
                content: Senior Developer at Sovrium
```

### Acceptance Criteria

| Spec ID               | Criterion                                                                           | Status |
| --------------------- | ----------------------------------------------------------------------------------- | ------ |
| APP-PAGES-OVERLAY-029 | `type: 'hover-card'` shows rich content on hover of the trigger                     | ✅     |
| APP-PAGES-OVERLAY-030 | First child acts as trigger; remaining children form the hover card content         | ✅     |
| APP-PAGES-OVERLAY-031 | `openDelay` controls the delay before the hover card appears                        | ✅     |
| APP-PAGES-OVERLAY-032 | `closeDelay` controls the delay before the hover card disappears after pointer exit | ✅     |
| APP-PAGES-OVERLAY-033 | `floatingSide` and `floatingAlign` position the card relative to the trigger        | ✅     |
| APP-PAGES-OVERLAY-034 | Moving the pointer into the hover card content keeps it open                        | ✅     |

### On the shadcn/ui anatomy

Reference: shadcn/ui Hover Card

The hover card is drawn with shadcn/ui's anatomy: `data-slot="hover-card-trigger"` on the trigger and `data-slot="hover-card-content"` on the card, 16rem wide by default, with a faint ring and a shadow instead of a border, and no arrow.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `trigger`, `floatingSide`, `floatingAlign`, `openDelay`, `closeDelay`
- **Schema**: `src/domain/models/app/pages/components/shared-schemas.ts` → `FloatingSideSchema`, `FloatingAlignSchema`
- **E2E Spec**: `specs/pages/overlays/hover-card.spec.ts`

---

## US-PAGES-OVERLAYS-009: Record Drawer

**As a** developer,
**I want to** give a record-bound `drawer` a footer action slot, a configurable accessible role/name, per-field structured rendering, a composed-content slot, and a child that iterates an array on the loaded record,
**so that** any app config can express a record-detail surface that acts on the loaded record, presents as a named landmark, renders nested data readably, and draws one addressable row per element of a list the record carries.

A record-bound `sheet` — a `sheet` carrying a `dataSource`, called the record drawer in this story —
opens for a record (a `table` row click or a `?record=<id>` deep-link), fetches it, and renders a
schema-derived body. Its capabilities:

- **CAP-1 `actions`** — a footer slot of button-shaped actions that fire against the drawer's LOADED
  record (`$record.*` resolved at click time), reusing the standalone-button `action` + `confirm`
  dispatch (it does NOT reinvent dispatch).
- **CAP-2 `role`** — the surface's accessible role (`dialog` default | `region`) with a configurable
  accessible NAME (`props.title`), so a detail drill-down can present as `region "Détail de
l'exécution"` instead of the default `dialog "Détail de l'enregistrement"`.
- **CAP-3 `recordFields[].renderAs`** — a per-field structured renderer (`text` default | `json` |
  `list` | `key-value` | `code`) so a nested object or array-of-objects renders readably.
- **CAP-5 `children`** — a composed-content slot between the record fields and the footer, whose
  `$record.<field>` tokens resolve against the loaded record.
- **CAP-6 `container.repeat`** — a child of that slot rendered once per element of an array the
  record already carries, so a list of steps becomes a rail of addressable rows instead of a JSON
  blob.
- **CAP-7 `container.repeat.as`** — a name for the element, so a repeat can reach its element as
  `$<as>.<key>` while `$record.<key>` keeps meaning the drawer's record, and so one repeat can nest
  inside another (a trip's legs, and each leg's stops).
- **CAP-8 `related`** — sections listing the records of other tables that point at the opened
  record, each filtered to it when the drawer opens.
- **`visibleWhen`** on a `recordFields` entry or a footer action — the grid's per-record condition,
  so a field or a button appears only on the records it applies to. Specified in
  [`US-PAGES-OVERLAYS-RECORD-DRAWER-VISIBLE-WHEN`](overlays/record-drawer-visible-when.md).
- **`valueLabels`** on a `recordFields` entry — the grid column's map of stored value to words, so
  the sheet says what the row says. Specified in
  [`US-PAGES-OVERLAYS-RECORD-DRAWER-VALUE-LABELS`](overlays/record-drawer-value-labels.md).
- **`bindTo` + `sharedFilter`** on a `dataSource.system` — the rows source's channel pair on the
  detail read, so a submission sheet reads its answers while Reveal answers is on. Specified in
  [`US-PAGES-OVERLAYS-RECORD-DRAWER-SYSTEM-CHANNEL`](overlays/record-drawer-system-channel.md).

Together they express a run's detail pane as config: a `region "Détail de l'exécution"` (CAP-2)
whose step list renders per-step input/output/error (CAP-3 `list`) and whose "Réessayer" gesture is
a confirm-gated `POST …/runs/:runId/retry` footer action (CAP-1).

### Configuration

```yaml
pages:
  - name: runs
    path: /runs
    components:
      - type: sheet
        id: run-detail
        # CAP-2: present as a named region instead of the default dialog
        role: region
        props:
          title: Détail de l'exécution
        dataSource:
          system:
            endpoint: /api/admin/automations/runs/:runId
            param: runId
        recordFields:
          - { name: status, type: single-line-text }
          # CAP-3: render the nested step array as a readable list (not [object Object])
          - { name: steps, type: json, renderAs: list }
        # CAP-1: a confirm-gated footer action firing against the loaded record
        actions:
          - label: Réessayer
            confirm: Confirmer la nouvelle tentative
            action:
              type: fetch
              method: POST
              url: /api/admin/automations/runs/$record.id/retry
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                        | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-RECORD-DRAWER-001                  | CAP-1: the `actions` slot renders a footer button inside the opened drawer                                                                                                                                                                       | ✅     |
| APP-PAGES-RECORD-DRAWER-002                  | CAP-1: a confirm-gated footer action surfaces a confirm `alertdialog` and fires the fetch against the loaded record (`$record.id` resolved)                                                                                                      | ✅     |
| APP-PAGES-RECORD-DRAWER-003                  | CAP-2: `role: region` + `props.title` renders a named `region` (not the default `dialog`)                                                                                                                                                        | ✅     |
| APP-PAGES-RECORD-DRAWER-004                  | CAP-3: `renderAs: json` renders a nested object as readable JSON (not `[object Object]`, not a text input)                                                                                                                                       | ✅     |
| APP-PAGES-RECORD-DRAWER-005                  | CAP-3: `renderAs: list` renders an array-of-objects as a readable list (not `[object Object]`)                                                                                                                                                   | ✅     |
| APP-PAGES-RECORD-DRAWER-SYSTEM-001           | CAP-2 over `dataSource.system`: `role: region` + `props.title` names a system-bound drawer as a `region` (not the default `dialog`)                                                                                                              | ✅     |
| APP-PAGES-RECORD-DRAWER-SYSTEM-002           | CAP-3 over `dataSource.system`: `renderAs: list` renders a system-fetched array-of-objects field as a readable list (not `[object Object]`)                                                                                                      | ✅     |
| APP-PAGES-RECORD-DRAWER-SYSTEM-003           | CAP-1 over `dataSource.system`: a confirm-gated footer action fires EXACTLY once against the system-fetched record (`$record.id` resolved)                                                                                                       | ✅     |
| APP-PAGES-RECORD-DRAWER-006                  | A drawer with a `dataSource.table` and NO declared `recordFields` derives one labelled control per field of the bound table, carrying that record's values                                                                                       | ✅     |
| APP-PAGES-RECORD-DRAWER-007                  | CAP-4: `recordFields[].label` names a panel entry, overriding the bound field's own `label`                                                                                                                                                      | ✅     |
| APP-PAGES-RECORD-DRAWER-SYSTEM-004           | CAP-4 over `dataSource.system`: `recordFields[].label` names an entry on a drawer with NO table to resolve a field `label` from                                                                                                                  | ✅     |
| APP-PAGES-RECORD-DRAWER-008                  | CAP-1: while the drawer's record is still loading, its footer actions are disabled, so an action can never fire against an empty record id; once the record arrives they act on it                                                               | ✅     |
| APP-PAGES-RECORD-DRAWER-CHILDREN-001         | CAP-5: authored `children` render inside the opened drawer, between the record fields and the footer `actions`, a container child's own children included                                                                                        | ✅     |
| APP-PAGES-RECORD-DRAWER-CHILDREN-002         | CAP-5: a `$record.<field>` written inside a child resolves against the drawer's LOADED record rather than shipping as the literal token                                                                                                          | ✅     |
| APP-PAGES-RECORD-DRAWER-CHILDREN-003         | CAP-5: a drawer declaring no `children` renders no slot container, separator or spacer (control)                                                                                                                                                 | ✅     |
| APP-PAGES-RECORD-DRAWER-CHILDREN-REGRESSION  | CAP-5 workflow: an author composes content beside a record and it reads that record                                                                                                                                                              | [ ]    |
| APP-PAGES-RECORD-DRAWER-REPEAT-001           | CAP-6: a `repeat` container renders its children once per element of the record array, and zero times for an empty one, never one unsubstituted template                                                                                         | ✅     |
| APP-PAGES-RECORD-DRAWER-REPEAT-002           | CAP-6: inside a copy a `$record` token resolves against THAT element, not against the drawer record; an object-valued key stays a literal token                                                                                                  | ✅     |
| APP-PAGES-RECORD-DRAWER-REPEAT-003           | CAP-6: a drawer child with no `repeat` renders exactly once, against the drawer record (control)                                                                                                                                                 | ✅     |
| APP-PAGES-RECORD-DRAWER-REPEAT-004           | CAP-6: a container declaring both `repeat` and `dataSource` is refused at boot, naming both keys                                                                                                                                                 | ✅     |
| APP-PAGES-RECORD-DRAWER-REPEAT-005           | CAP-6: a `visibility.record` gate inside a `repeat` is refused at boot, because a server-side gate cannot fire in a browser-side expansion                                                                                                       | ✅     |
| APP-PAGES-RECORD-DRAWER-REPEAT-006           | A system read carrying a `$record.` reference inside the drawer slot is refused, instead of expanding at SSR to a silently empty region                                                                                                          | ✅     |
| APP-PAGES-RECORD-DRAWER-REPEAT-007           | CAP-6: inside a copy a `$record` token in a `data-*` prop resolves against THAT element exactly as the same token in content does: a record-only key resolving to nothing and an object-valued one staying a literal token                       | ✅     |
| APP-PAGES-RECORD-DRAWER-REPEAT-REGRESSION    | CAP-6 workflow: an author draws one addressable row per element of an array on the opened record                                                                                                                                                 | [ ]    |
| APP-PAGES-RECORD-DRAWER-REPEAT-008           | CAP-7: with `as`, `$<as>.<key>` inside a copy resolves against THAT element while `$record.<key>` keeps resolving against the drawer's record, so nothing is shadowed                                                                            | ✅     |
| APP-PAGES-RECORD-DRAWER-REPEAT-009           | CAP-7: a repeat nested inside a named repeat iterates the enclosing element's own array: each leg draws its own stops, the outer name stays reachable inside the inner copy, and an empty inner array draws zero copies                          | ✅     |
| APP-PAGES-RECORD-DRAWER-REPEAT-010           | CAP-7: an `as` that is a namespace the page grammar already reads, or that is not a plain identifier, is refused at boot, naming `repeat.as` and the value                                                                                       | ✅     |
| APP-PAGES-RECORD-DRAWER-REPEAT-011           | CAP-7: a repeat nested under a repeat that declares no `as`, and an `as` already used by an enclosing repeat, are each refused at boot, naming `repeat.as`                                                                                       | ✅     |
| APP-PAGES-RECORD-DRAWER-REPEAT-012           | CAP-7: a `$<as>.` token outside the repeat that declares it, and repeats nested deeper than two, are each refused at boot, naming the token or the depth bound                                                                                   | ✅     |
| APP-PAGES-RECORD-DRAWER-REPEAT-REGRESSION-2  | CAP-7 workflow: an author draws a two-level list — a trip's legs and each leg's stops — and every misnamed or misplaced `as` is refused                                                                                                          | ✅     |
| APP-PAGES-RECORD-DRAWER-RELATED-001          | CAP-8: each `related` entry renders, inside the opened drawer, as a section named by its `label` listing the related records under the declared `columns`, in the declared `sort` order                                                          | ✅     |
| APP-PAGES-RECORD-DRAWER-RELATED-002          | CAP-8: a related section lists only the records whose `field` points at the opened record (opening the drawer on another record lists that record's rows instead) and never more than `limit` rows                                               | ✅     |
| APP-PAGES-RECORD-DRAWER-RELATED-003          | CAP-8: a related section with no matching record shows its `emptyMessage` instead of an empty table                                                                                                                                              | ✅     |
| APP-PAGES-RECORD-DRAWER-RELATED-004          | CAP-8: clicking a related row follows the entry's `onRowClick`: `openSheet` replaces the drawer with the one bound to the related table, opened on that row; `navigate` follows the path with the row's `$record.*` values                       | ✅     |
| APP-PAGES-RECORD-DRAWER-RELATED-005          | CAP-8: a related section offers the create affordance only to a caller allowed to create in its `table`, and a related table the caller cannot read renders no section at all (no error, no empty shell), while a readable sibling still renders | ✅     |
| APP-PAGES-RECORD-DRAWER-RELATED-006          | CAP-8: two `related` entries render as two independent sections: each lists its own table's rows, and one being empty does not blank the other                                                                                                   | ✅     |
| APP-PAGES-RECORD-DRAWER-RELATED-007          | CAP-8: a `related[].field` that is not a relationship column of `table` pointing at the drawer's own table is refused at boot, naming the `related[n].field` path, the column and the drawer's table                                             | ✅     |
| APP-PAGES-RECORD-DRAWER-RELATED-REGRESSION   | CAP-8 workflow: an author lists the records related to the one a drawer opened, and a reader moves from one to the next                                                                                                                          | [ ]    |
| APP-PAGES-RECORD-DRAWER-LABELS-001           | CAP-9: a `user` field in a read-only drawer shows the account name, not the user id                                                                                                                                                              | ✅     |
| APP-PAGES-RECORD-DRAWER-LABELS-002           | CAP-9: a relationship with a `displayField` shows its label in the drawer, and a relationship without one keeps its key                                                                                                                          | ✅     |
| APP-PAGES-RECORD-DRAWER-LABELS-REGRESSION    | CAP-9 workflow: a reader opens a deal and reads its owner and its company by name                                                                                                                                                                | [ ]    |
| APP-PAGES-RECORD-DRAWER-LABELS-003           | CAP-9: a `multi-select` field in a read-only drawer shows each chosen option as its own chip, as the grid cell on the same field does                                                                                                            | ✅     |
| APP-PAGES-RECORD-DRAWER-LABELS-004           | CAP-9: a `currency` field in a read-only drawer reads as the same amount the grid cell prints: the column's currency and precision, in the page language                                                                                         | ✅     |
| APP-PAGES-RECORD-DRAWER-LABELS-REGRESSION-2  | CAP-9 workflow: a reader opens a deal and reads its contacts and its value as the grid shows them                                                                                                                                                | [ ]    |
| APP-PAGES-RECORD-DRAWER-RELATED-008          | CAP-10: a relationship column in a `related` section shows the related record's label when the field declares a `displayField`, as the grid cell on the same field does                                                                          | ✅     |
| APP-PAGES-RECORD-DRAWER-RELATED-009          | CAP-10: a `user` column in a `related` section shows the account name, never the account id                                                                                                                                                      | ✅     |
| APP-PAGES-RECORD-DRAWER-RELATED-010          | CAP-10: a `currency` column in a `related` section reads as the amount the grid cell prints: the column's currency and precision, in the page language                                                                                           | ✅     |
| APP-PAGES-RECORD-DRAWER-RELATED-REGRESSION-2 | CAP-10 workflow: a reader opens a company and reads its deals by stage, owner and amount                                                                                                                                                         | [ ]    |
| APP-PAGES-RECORD-DRAWER-RELATED-011          | A `related` section with no `columns` names only the fields its reader may read: no column header, in the section or in the page, for a field the records API withholds from her                                                                 | ✅     |
| APP-PAGES-RECORD-DRAWER-RELATED-REGRESSION-3 | A member reads a company's deals without a column she may not read                                                                                                                                                                               | ✅     |
| APP-PAGES-RECORD-DRAWER-TITLE-001            | CAP-11: a `$record.<field>` token in a record-bound drawer's `props.title` is the opened record's value (in the drawer's heading and its accessible name) and follows the record when another one opens                                          | ✅     |
| APP-PAGES-RECORD-DRAWER-TITLE-002            | CAP-11: a title mixing words and a `$record` token reads as one sentence, on a `region` drawer as on a dialog                                                                                                                                    | ✅     |
| APP-PAGES-RECORD-DRAWER-TITLE-003            | CAP-11: a title with no token stays exactly the author's words (control)                                                                                                                                                                         | ✅     |
| APP-PAGES-RECORD-DRAWER-TITLE-REGRESSION     | CAP-11 workflow: a reader opens two employees and each drawer is named after its person                                                                                                                                                          | [ ]    |

#### CAP-9 — a drawer reads in labels, not keys

The drawer reads the same label resolution as every other read surface (DEC-175): the account's display name for a `user` field (its email when it has none), the `displayField` value for a relationship that declares one, and the stored key for a relationship that declares none. The labels arrive under `_display` on the record the drawer fetches; the drawer's field renderer prints them in place of the value, and an editable drawer keeps the stored key in its control.

The same holds past labels, for how a value reads (`-003`, `-004`). The drawer draws a value with the renderer the grid cell uses for the same field type (`ArrayChipsCell` for a multi-select, the shared currency formatter for money — DEC-182): one rendering per field type, whichever surface shows it.

#### CAP-10 — a related section reads like the grid

A related section is a read surface like any other, so it follows the same two rules the grid and the drawer's own fields follow: labels come from `_display` (DEC-175) and money follows the column's currency in the page language (DEC-182). The field type decides; a related column needs no `format` key to read correctly.

#### CAP-11 — a record drawer is named by its record

`props.title` resolves `$record.<field>` against the loaded record exactly as a child does (CAP-5) — the same substitution, the same labels for a `user` or a labelled relationship — and re-resolves when the drawer opens on another record. While the record is still loading the title shows no token text. A title without a token is unchanged.

#### CAP-4 `recordFields[].label` / `[].description` — why the surface override exists

The field-level `label` and `description` (`US-TABLES-FIELD-TYPES-COMMON-LABEL`,
`US-TABLES-FIELD-TYPES-COMMON-DESCRIPTION`) cover a table-bound drawer: the entry resolves the bound
field's wording. A drawer bound to `dataSource.system` reads a system DETAIL endpoint, which has
**no table behind it**, so there is no field schema to read a `label` from.

The per-entry override names such an entry. It follows `FieldColumnSchema.label` ("Override header
text (default: field name)") on the table column and `FormFieldConfigSchema.label` on the form
component.

**Resolution order, on every surface**: `recordFields[].label` → the bound
field's `label` → the raw `name` verbatim.

#### CAP-5 `children` — composed content in the sheet

`sheet` is a container type, so `buildComponentUnion` gives it `children` as it does every other one
(`component-types/component-type-union.ts`), and the record-bound branch
(`src/presentation/render/registry/record-bound-drawer.tsx`) draws them.

**Where they go: after the record fields, before the footer `actions`.** The
fields are the record's FACTS; children are composed content ABOUT those facts,
so they read after them; and `actions` is a documented footer slot anchored at
the bottom, so children below it would sit under the commit affordance. One
position, not a `childrenPosition` key — a key with no call site is inert config.

**What the slot can see.** The drawer's record is fetched CLIENT-SIDE by the island, and at SSR its
id is not known (it arrives from a row click or a `?record=` deep link). Once the record lands, the
island resolves `$record.<field>` inside the slot (`-CHILDREN-002`) — the same grammar
(`pages/substitute-record-vars.ts`) and the same client-side timing as the footer actions.

#### CAP-6 `container.repeat` — one copy per element of an array the record carries

One child of the drawer's CAP-5 slot, in isolation — a `container` declaring
`repeat`:

```yaml
type: container
element: section
props:
  aria-label: Steps
# `record` names a field of the BOUND RECORD holding an array. One flat key:
# `$record.` walks no path, so a nested array is not addressable here.
repeat:
  record: steps
children:
  - type: text
    element: h3
    content: '$record.index. $record.name'
  - type: text
    content: 'Status: $record.status'
```

**One key, on one type, read by one renderer.** `repeat` is declared on `container`, not on every
container type and not as a third `dataSource` arm: `dataSource` means **"go and read"** to every
consumer in the tree, and `repeat` means **"look at what you already have"** (DEC-148).

It is a `{ record: '<field>' }` struct that names the field, without the `$record.` prefix: the
position is not a text interpolation.

**The scope inside a copy.** `$record.<key>` resolves against **the element**, not the drawer's
record — one grammar re-scoped, exactly as `expandDataSourceChildren` does per row. The drawer's own
fields stay reachable outside the repeat, where they already are.

**An empty array renders zero copies, never the template.** With nothing to substitute against,
`$record.name` would reach the browser as literal text. A missing field, or one holding a non-array,
is the same — zero copies.

**Scalars print; an object-valued key does not.** `substituteRecordVars` has ONE coercion contract
(`undefined`/`null` → `''`, everything else `String(value)`). Only an element's SCALARS reach a
label, and an **object-valued key is left as its own literal token** rather than printed: `[object
Object]` looks like data, an empty string is indistinguishable from a null column, and a literal
`$record.payload` can only mean "this binding did not resolve", and names the key.

**Four refusals, at decode**: a `repeat` beside a `dataSource` (two row sources on one node, nothing
to choose between them); a `repeat` outside a record-bound drawer's `children` or a page bound to
one record (no record, so nothing to iterate); a `repeat` inside another that names no element
(`$record.` would name a key on two elements at once — see CAP-7); and a `visibility.record` on or
under one, because that gate is evaluated on the server and a repeat expands in the browser.

**A fifth refusal: a system read that names the drawer's record.** `expandSystemRowTemplates` runs
at SSR, before the drawer has a record. A `dataSource.system` bound to `/…/runs/$record.id` inside
the slot has no value to read, so it is refused. A STATIC endpoint in the same slot is accepted: it
expands on the server and shows the same rows for every record, so the rule is anchored on the
reference rather than on the binding.

**Linked rows are not on the record.** An order's line items or a contact's activity live in another
table: the records API nests values under `fields` and links are ids, so `$record.lineItems`
resolves to nothing. That case takes a second READ — `related` in a drawer (CAP-8), or a system row
template on a page that knows its id from its own `path`.

The page position — `repeat` on a page bound to one record — is in
`US-PAGES-DATA-COMPONENTS-PAGE-SYSTEM-RECORD-SSR`.

#### CAP-7 `container.repeat.as` — a name for the element, and a second level

CAP-6 re-scopes `$record.` to the element, which answers one array. A step's LOG is an array under a
step, a trip's STOPS are an array under a leg, and inside the inner copy `$record.` would have to
name a key on two elements at once. So a repeat may name its element:

```yaml
type: container
element: section
props:
  aria-label: Legs
repeat:
  record: legs # a field of the drawer's record
  as: leg
children:
  - type: container
    element: article
    children:
      - { type: text, element: h2, content: '$leg.from → $leg.to' }
      # `$record.` still means the drawer's record: nothing is shadowed
      - { type: text, element: p, content: 'Traveller: $record.traveller' }
      - type: container
        repeat:
          record: stops # a field of the enclosing ELEMENT (this leg)
          as: stop
        children:
          - { type: text, element: h3, content: '$stop.city — from $leg.from' }
```

**Scope.** `record` names a field of the nearest record in scope: the enclosing repeat's element
when there is one, otherwise the bound record. Without `as`, `$record.<key>` points at the element.
With `as`, `$<as>.<key>` points at the element and `$record.<key>` keeps pointing at the bound
record. The coercion is CAP-6's: scalars print, an object-valued key stays its own literal token.

**Five refusals, at decode** — each one is otherwise a literal token shipped to
the browser, or a silently wrong copy:

1. an `as` that is a namespace the page grammar already reads (`record`,
   `parent`, `param`, `query`, `t`, `app`, `user`, `currentUser`, `session`,
   `window`) or is not a plain identifier;
2. a repeat nested under a repeat that declares no `as`: `$record.` would name a key on two elements
   at once;
3. an `as` already used by an enclosing repeat — the inner name would shadow the
   outer one;
4. a `$<as>.` token outside the repeat that declares it;
5. repeats nested deeper than two — the bound the system row templates carry.

The messages name `repeat.as` (1–3), the token (4) or the depth bound (5), so the author is pointed
at the key to change. CAP-6's `visibility.record` refusal and its `$record.`-in-the-slot refusal
hold here too.

There is no `$index` token and no third level. The page position — `repeat` under a page bound to
one record, expanded on the server — is the same key in a second place and is specified with that
binding.

#### CAP-8 `related` — the records that point at the one the drawer opened

A company's contacts, a project's tasks, an asset's loans are not ON the company, the project or the
asset — each lives in its own table and points back through a relationship column. Seeing them takes
a second read, filtered by the opened record's id. `dataSource.filters` accepts `$param.*` and
`$currentUser.*`, never `$record.*`, so that read is not a `table` nested in the drawer's slot.

`related` is that second read, declared as data:

```yaml
type: sheet
id: company-detail
role: region
props:
  title: Fiche entreprise
dataSource:
  table: companies
recordFields:
  - { name: name, type: single-line-text }
  - { name: city, type: single-line-text }
related:
  - label: Contacts
    table: contacts
    # the relationship column ON `contacts` that points at `companies`
    field: company
    columns:
      - { field: name, label: Nom }
      - { field: role, label: Fonction }
    sort:
      - { field: name, direction: asc }
    limit: 10
    emptyMessage: Aucun contact pour cette entreprise.
    onRowClick:
      action: openSheet
      component: contact-detail
  - label: Affaires
    table: deals
    field: company
    columns:
      - { field: title, label: Affaire }
      - { field: amount, label: Montant }
    onRowClick:
      type: navigate
      path: /deals?record=$record.id
```

**Options, each with the `description` it publishes:**

| Option         | Required | `description`                                                                                                                                                                                                       |
| -------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `related`      | no       | Lists of records from other tables that point at the record the drawer opened, each drawn as its own section below the record's fields.                                                                             |
| `label`        | yes      | Heading of the section, and the accessible name of the region that holds it.                                                                                                                                        |
| `table`        | yes      | Table whose records the section lists.                                                                                                                                                                              |
| `field`        | yes      | Relationship column on `table` that points at the drawer's own table; the section lists the records whose value in this column is the opened record.                                                                |
| `columns`      | no       | Columns the section shows, in order, each naming a field of `table` and an optional header label. When omitted, the section shows every field of `table` except `field` itself.                                     |
| `sort`         | no       | Order of the listed records, as field and direction pairs applied in turn. When omitted, records keep the order the table returns them in.                                                                          |
| `limit`        | no       | Maximum number of records the section lists. When omitted, it lists the first 10.                                                                                                                                   |
| `emptyMessage` | no       | Text shown in the section when no record points at the opened one.                                                                                                                                                  |
| `onRowClick`   | no       | What a click on a listed record does: `openSheet` opens that record in another sheet on the page, bound to `table`, in place of this one; `navigate` follows a path, with `$record.*` read from the clicked record. |

A drawer declared once in the app's `components` templates and placed on several
pages carries its related sections and their row clicks with it:

```yaml
components:
  - name: company-detail
    type: sheet
    id: company-detail
    dataSource:
      table: companies
    related:
      - label: Contacts
        table: contacts
        field: company
        onRowClick:
          action: openSheet
          component: contact-detail
```

**Why a key and not composition.** A `table` nested in the CAP-5 slot is the wrong answer for three
reasons. Its filter cannot say `$record.id` (above). A full grid inside a drawer carries a toolbar,
pagination, column controls and inline editing — a second workspace squeezed into a side panel,
where the reader wants a glance. And `field` is checkable: a key names a relationship the decoder
can verify against both tables, where a hand-written filter on an integer column would simply return
nothing when it points at the wrong table.

**What each section is.** A compact, read-only list of the related table's rows
— no inline editing, no toolbar, no column controls — fetched when the drawer
opens and again each time it opens on another record. It reads through the same
records endpoint, under the same table and field permissions, as any grid bound
to `table`. So a caller who cannot read `table` gets no section at all (not an
error, not an empty shell whose presence would say the records exist), and the
create affordance is offered under exactly the gate the grid uses: a caller
who may not create in `table` is never shown it. In an app with no `auth`
block, every caller is evaluated as the records API's `guest` role, so a
related table whose read is undeclared (or grants `guest`) shows its section,
exactly as the records API serves it.

**`onRowClick` reuses the grid's vocabulary**, the same two variants a `table` honours: `openSheet`
names another record-bound sheet on the page, which must be bound to `table`; it opens on the
clicked row and takes this drawer's place — one drawer at a time, the one the reader is reading.
`navigate` follows a path with the clicked row's `$record.*` substituted. Without `onRowClick` a row
is not a link.

**Refused at decode**, in a validation rule beside the schema: `table` naming no table; `field`
naming no column of `table`, or a column that is not a `relationship`, or a relationship whose
`relatedTable` is not the drawer's own table; `columns` or `sort` naming a field `table` does not
have; an `openSheet` naming a component that is not a sheet bound to `table`; and `related` on a
drawer with no `dataSource.table` — a system-bound drawer has no table for a relationship to point
at. Each refusal names its path (`related[0].field`), the value, and the table it was checked
against.

**One level.** A related row's own related records are reached by opening it (`onRowClick`), not by
nesting. A section does not follow a many-to-many link table, and it does not edit a row in place —
the drawer the row opens does that.

### Implementation References

- **Schema (the fields)**: `src/domain/models/app/pages/components/component-types/overlays/drawer.ts` → `dataSource`, `recordFields`, `canEdit`, `actions`, `role` and `id`, plus `drawerSide` / `drawerSize`
- **Schema (the shapes)**: `src/domain/models/app/pages/components/component-types/overlays/record-drawer.ts` → `RecordDrawerActionSchema`, `RecordDrawerRoleSchema`, `RecordDrawerFieldSchema` / `RecordDrawerFieldRenderAsSchema`
- **The slot (CAP-5)**: `src/presentation/render/registry/record-bound-drawer.tsx` and `src/presentation/islands/overlays/record-drawer-children.tsx`
- **Schema (CAP-6)**: `src/domain/models/app/pages/components/component-types/layout/container.ts` → `ContainerRepeatSchema`, and `containerFields.repeat` (optional)
- **Decode rules (CAP-6)**: `src/domain/models/app/pages/components/component-types/component-xor-rules.ts` (`repeat` XOR `dataSource`) and `src/domain/models/app/pages/component-rule-validation.ts` → `repeatPlacementViolations` (position, nesting, `visibility.record`, and the `$record.`-in-the-slot trap), registered in `collectPageBindingViolations`
- **Runtime (CAP-6)**: `src/presentation/islands/overlays/record-drawer-children.tsx` — the expansion is client-side, because the record is; `src/domain/models/app/pages/substitute-record-vars.ts` is the ONE substituter
- **Schema (CAP-7)**: `ContainerRepeatSchema.as` in the same file; the five refusals extend `repeatPlacementViolations`, and the drawer's expander (`record-drawer-repeat.ts`) resolves the named scope
- **Schema (CAP-8)**: `src/domain/models/app/pages/components/component-types/overlays/drawer.ts` → `drawerFields.related`, its entry shape beside `RecordDrawerActionSchema`; decode rules in `drawer-related-validation.ts` beside it
- **Runtime (CAP-8)**: `src/presentation/render/registry/record-bound-drawer.tsx` and `src/presentation/islands/overlays/record-drawer-related.tsx` — one section per entry, read at open time through the records endpoint
- **Decision (CAP-8)**: DEC-169
- **E2E Spec**: `specs/pages/overlays/record-drawer.spec.ts`

> **The type is `sheet`.** A sheet carrying a `dataSource` is the record-bound one. The engine's own names keep the word drawer: the island (`data-island="record-drawer"`), the `record-drawer-*.tsx` file set, the `RecordDrawer*Schema` names, and the `APP-PAGES-RECORD-DRAWER-*` spec IDs. `record-drawer` in this story always means one of those, never a `type:` an author may write.

#### `recordFields` is optional: the list is derived from the table (APP-PAGES-RECORD-DRAWER-006)

A sheet bound to a table that declares no `recordFields` derives one control per field of that
table, so one component serves EVERY table. An explicit `recordFields` wins.

---

## Regression Tests

| Spec ID                                        | Workflow                                                                                                 | Status |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-RECORD-DRAWER-REGRESSION`           | A record-drawer presents as a named region with a structured step list and a confirm-gated footer action | `[ ]`  |
| `APP-PAGES-RECORD-DRAWER-DERIVED-REGRESSION`   | A table-bound drawer with no declared `recordFields` still presents the full record and saves an edit    | `[ ]`  |
| `APP-PAGES-RECORD-DRAWER-RELATED-REGRESSION`   | A drawer lists the records related to the one it opened, and a reader moves from one to the next         | `[ ]`  |
| `APP-PAGES-RECORD-DRAWER-LABELS-REGRESSION`    | A reader opens a deal and reads its owner and company by name                                            | `[ ]`  |
| `APP-PAGES-RECORD-DRAWER-LABELS-REGRESSION-2`  | A reader opens a deal and reads its contacts and its value as the grid shows them                        | `[ ]`  |
| `APP-PAGES-RECORD-DRAWER-RELATED-REGRESSION-2` | A reader opens a company and reads its deals by stage, owner and amount                                  | `[ ]`  |
| `APP-PAGES-RECORD-DRAWER-TITLE-REGRESSION`     | A reader opens two employees and each drawer is named after its person                                   | `[ ]`  |

---

## US-PAGES-OVERLAYS-010: Record drawer AI refinement status

**As a** developer,
**I want to** see in the record drawer whether an AI-computed field was actually refined by the provider, is still being refined, or fell back to its deterministic baseline,
**so that** I can trust the value in front of me instead of reading an unrefined fallback as though an AI had produced it.

AI-compute fields resolve in two tiers ([DEC-030](../tables/field-types/ai/ai-compute-refinement.md)): a deterministic baseline is written synchronously, then a worker refines it with the real provider. When the provider fails, the baseline stays and the status records the failure. The baseline is honest, plausible-looking content, so the drawer says which values were not refined.

`GET /api/tables/:t/records/:id`, which the drawer already reads, carries the `_aiCompute` block; no `AppSchema` option is involved. The grid reads it from the LIST endpoint (`US-PAGES-DATA-COMPONENTS-DATA-TABLE-AI-STATUS`).

### The affordance, and why it is chrome

[ADR-024 A7](../../../architecture/decisions/024-restraint-as-the-design-default.md) ruling 1 decides this. Its operational test is _who chose the vocabulary_: colour is admitted where it renders **data** the app author declared, refused where it renders **the platform**. `pending` / `refined` / `failed` / `skipped` is a vocabulary the engine defines, so the indicator is chrome and stays monochrome. **`error` keeps its privilege** (ruling 2) as the one colour chrome may use, so a genuine failure may carry it.

| status    | affordance                                                       |
| --------- | ---------------------------------------------------------------- |
| `refined` | **none** — the value stands alone                                |
| `skipped` | **none** — the value is the user's own, and is trustworthy       |
| `pending` | monochrome marker, named "refining"                              |
| `failed`  | `error`-toned marker naming the failure, the fallback and reason |

`refined` and `skipped` carry **nothing**, so a healthy value is never decorated. Per [ADR-024 D4](../../../architecture/decisions/024-restraint-as-the-design-default.md) the failed state says what happened and what to do next rather than merely marking itself; the drawer has room to say it inline, and the next step it names is one the reader has — the field is editable in this very drawer, and a user edit marks the record `skipped`.

### Wire contract

```jsonc
"_aiCompute": { "summary": { "status": "failed", "error": "provider unavailable" } }
```

`status` is one of **four** values — `pending` | `refined` | `failed` | `skipped`. The projection carries `status` and an optional `error`; it drops `attempt`. A table with no `ai-*` field omits the block entirely.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                           | Status |
| ------------------------------------ | --------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RECORD-DRAWER-AISTATUS-001 | A value whose refinement failed is distinguishable from a refined one holding identical stored text | ✅     |
| APP-PAGES-RECORD-DRAWER-AISTATUS-002 | A value still being refined is distinguishable from both refined and failed                         | ✅     |
| APP-PAGES-RECORD-DRAWER-AISTATUS-003 | A refined or user-overridden value carries no persistent chrome                                     | ✅     |
| APP-PAGES-RECORD-DRAWER-AISTATUS-004 | The failed state says what happened, that the shown value is the fallback, and what to do next      | ✅     |
| APP-PAGES-RECORD-DRAWER-AISTATUS-005 | The marker is chrome: pending monochrome, failed allowed the one reserved `error` colour            | ✅     |
| APP-PAGES-RECORD-DRAWER-AISTATUS-006 | A table with no AI-compute fields renders no marker and omits `_aiCompute` entirely                 | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                              | Spec file                                                         |
| ---------------------------------------------------------- | ----------------------------------------------------------------- |
| APP-PAGES-RECORD-DRAWER-AISTATUS-001 .. -006 + -REGRESSION | `specs/pages/overlays/record-drawer-ai-refinement-status.spec.ts` |

### Implementation References

- **Per record, keyed by field name**: the refinement status sits beside the field's control in `DrawerField` (`src/presentation/islands/overlays/record-drawer-content.tsx`), not inside a `field.type` renderer.
- **Marker**: `src/presentation/islands/runtime/ai-refinement-marker.tsx` and `ai-refinement-status.ts`; the `_aiCompute` block is a top-level sibling of `fields` in the response.
- **Marker shape**: inline SVG at 14/16 px, stroke 1.5, carrying an accessible name — never an emoji and never unicode-as-icon (ADR-024 form rules).
- **No `AppSchema` option.** The signal is operational state, not configuration; it is modelled in `system.ai_compute_status` and projected by `status-projection.ts`.

---

## Regression Tests (US-PAGES-OVERLAYS-010)

| Spec ID                                       | Workflow                                                                             | Status |
| --------------------------------------------- | ------------------------------------------------------------------------------------ | ------ |
| `APP-PAGES-RECORD-DRAWER-AISTATUS-REGRESSION` | A reader can tell refined, unrefined and in-flight values apart in the record drawer | ✅     |

---

## US-PAGES-OVERLAYS-011: Scroll Area

**As a** developer,
**I want to** place interactive content, such as a form, inside a scroll area,
**so that** a long bounded panel keeps working exactly like the page around it.

### Configuration

```yaml
pages:
  - name: release-notes
    path: /release-notes
    components:
      - type: scroll-area
        scrollAreaHeight: 480px
        scrollOrientation: vertical
        children:
          - type: text
            element: h2
            content: Release 2.4
          - type: form
            dataSource:
              table: feedback
            action:
              type: crud
              operation: create
              table: feedback
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                    | Status |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SCROLL-AREA-001        | A form placed with `formRef` inside a scroll area submits through its runtime (one `fetch` `POST` to the form's submissions route), never a native browser submit, and the record is created | ✅     |
| APP-PAGES-SCROLL-AREA-REGRESSION | A form inside a scroll area submits through its action                                                                                                                                       | ✅     |

A scroll area renders at load, unlike an overlay, but its island replaces the server-rendered content when it hydrates. Interactive components inside that content — a form above all — have to be brought to life again in the replacement, or the form falls back to a native browser submit.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/display/scroll-area.ts` → `scrollAreaHeight`, `scrollOrientation`
- **E2E Spec**: `specs/pages/overlays/scroll-area.spec.ts`

---

## US-PAGES-OVERLAYS-012: Record drawer reads and edits

**As a** developer showing a record in a drawer,
**I want to** have the drawer print each value as the grid does, edit it with the control the form uses, open another drawer from its footer, and be addressed by name,
**so that** a reviewer can read a receipt, decide a claim and share a link to that very drawer without a workaround.

This story continues `US-PAGES-OVERLAYS-009` (CAP-12).

The drawer draws each value with the renderer the grid cell uses for its type — an attachment is its file name linking to the file — and an editable drawer draws each field with the control the form uses (DEC-180): a select of options for a `status` or select, a choice of named accounts for a `user`, saving the stored key. A footer action takes `openSheet`. `props.className` lands on the element carrying the drawer's role. And the address names the drawer, since a record id is per table: every `openSheet` writes `?record=<id>&drawer=<sheet id>`, and only that drawer opens from it, while a bare `?record=` opens exactly one, the first record-bound drawer declared (DEC-196). Pointers: `record-drawer-read-only-value.tsx` (attachment), `FieldInput` in `record-drawer-entry.tsx` (controls, sharing the form's renderers), `dispatchDrawerAction` in `record-drawer-actions.tsx` (`openSheet`), `src/presentation/render/registry/record-bound-drawer.tsx` (className), `record-drawer-address.ts` (the address).

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                                                      | Status |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RECORD-DRAWER-FILE-001           | An attachment in a drawer shows its file name as a link to the file — never an object, and never the signed address as text                                                                                                                                    | ✅     |
| APP-PAGES-RECORD-DRAWER-EDIT-001           | An editable drawer draws a status as a choice of its options and a user as a choice of accounts named, as the form does, and saves the stored value                                                                                                            | ✅     |
| APP-PAGES-RECORD-DRAWER-009                | A footer `openSheet` action opens the named drawer on the same record                                                                                                                                                                                          | ✅     |
| APP-PAGES-RECORD-DRAWER-010                | A drawer's `props.className` reaches the drawer surface the reader sees                                                                                                                                                                                        | ✅     |
| APP-PAGES-RECORD-DRAWER-ADDRESS-001        | On a page with several drawers the address names the drawer as well as the record, and exactly that drawer opens from it; a bare `?record=` opens only the first record-bound drawer the page declares                                                         | ✅     |
| APP-PAGES-RECORD-DRAWER-ADDRESS-002        | When two drawers on a page read the same table, a bare `?record=` opens the first one declared, and an address naming a drawer opens only that one                                                                                                             | ✅     |
| APP-PAGES-RECORD-DRAWER-REGRESSION-2       | A reviewer opens a claim, reads its receipt, decides it from the drawer, and a shared link reopens the same drawer                                                                                                                                             | [ ]    |
| APP-PAGES-RECORD-DRAWER-EDIT-002           | An editable drawer draws a relationship as a picker showing the linked record by its display field, offers the related records to choose from, and saving stores the picked record's key                                                                       | ✅     |
| APP-PAGES-RECORD-DRAWER-EDIT-003           | An optional relationship in an editable drawer offers a Clear control, and saving after clearing it unlinks the record                                                                                                                                         | ✅     |
| APP-PAGES-RECORD-DRAWER-EDIT-004           | A relationship picker in a drawer offers and names only the related records its reader may read                                                                                                                                                                | ✅     |
| APP-PAGES-RECORD-DRAWER-REGRESSION-3       | A member relinks an engagement to another client from its drawer, among the clients she may read, then unlinks it                                                                                                                                              | ✅     |
| APP-PAGES-RECORD-DRAWER-EDIT-005           | An editable drawer accepts no typing until its fields hold the record's values: the first moment a box can be typed in, it already shows the record                                                                                                            | ✅     |
| APP-PAGES-RECORD-DRAWER-REGRESSION-4       | A reviewer opens a claim in an editable drawer and its box holds the description the moment it accepts typing                                                                                                                                                  | ✅     |
| APP-PAGES-RECORD-DRAWER-VALUE-001          | A read-only drawer draws a single-select as a badge in its option colour, as the grid does                                                                                                                                                                     | ✅     |
| APP-PAGES-RECORD-DRAWER-VALUE-002          | A read-only drawer draws a user as an avatar beside the name, as the grid does                                                                                                                                                                                 | ✅     |
| APP-PAGES-RECORD-DRAWER-VALUE-003          | A read-only drawer writes a date through the cell formatter, as the grid does, never as the stored ISO string                                                                                                                                                  | ✅     |
| APP-PAGES-RECORD-DRAWER-VALUE-004          | A read-only drawer draws a checkbox as a check mark the reader cannot toggle, never as the word `true`                                                                                                                                                         | ✅     |
| APP-PAGES-RECORD-DRAWER-VALUE-005          | A read-only drawer names a relationship by its display label, never by its key                                                                                                                                                                                 | ✅     |
| APP-PAGES-RECORD-DRAWER-VALUE-006          | A read-only drawer lists its fields as a description list — each label a term, each value its detail — named `description-list`                                                                                                                                | ✅     |
| APP-PAGES-RECORD-DRAWER-EDIT-006           | An editable drawer draws each field with its own control — a date picker typed in the page’s date format, a number input, a text area, a checkbox, the Select for a status, a single-select or a user, a record picker, a file upload — one input (32 px) high | ✅     |
| APP-PAGES-RECORD-DRAWER-REGRESSION-5       | A lead reads a task in the drawer as the grid shows it, then edits it with the controls a form would draw                                                                                                                                                      | [ ]    |
| APP-PAGES-RECORD-DRAWER-EDIT-007           | An editable drawer saves a record whose multiple-attachments field holds files, and the record keeps them                                                                                                                                                      | ✅     |
| APP-PAGES-RECORD-DRAWER-REGRESSION-6       | A reviewer edits a claim that carries photos from its drawer, and the photos stay                                                                                                                                                                              | ✅     |
| APP-PAGES-RECORD-DRAWER-PERM-001           | A read-only drawer leaves out a field its reader may not read — no label and no empty value — while a reader who may read it sees it                                                                                                                           | ✅     |
| APP-PAGES-RECORD-DRAWER-PERM-002           | An editable drawer draws a field its reader may not write as its value with no editable control, and leaves out a field its reader may not read                                                                                                                | ✅     |
| APP-PAGES-RECORD-DRAWER-PERM-003           | Saving an editable drawer sends only the fields its reader may write, and its required-field check never blocks on a field the reader may not read or write                                                                                                    | ✅     |
| APP-PAGES-RECORD-DRAWER-EDIT-008           | An editable drawer that refuses to save a cleared required field says so in the page language, naming the field by its label, in the words the form uses                                                                                                       | ✅     |
| APP-PAGES-RECORD-DRAWER-REGRESSION-7       | A member opens a claim whose audit note and cost centre belong to an admin, edits the description, and saves                                                                                                                                                   | [ ]    |
| APP-PAGES-RECORD-DRAWER-VALUE-007          | A read-only drawer writes a date-time as the grid writes it — the date and the time in the page language and the operator time zone — never as the stored instant                                                                                              | ✅     |
| APP-PAGES-RECORD-DRAWER-VALUE-008          | Every read-only drawer writes a `date` and a `datetime` exactly as the grid cells beside it write them, a midnight instant included                                                                                                                            | ✅     |
| APP-PAGES-RECORD-DRAWER-FILE-002           | A drawer names a stored file by the name it was uploaded under, never by the storage key that keeps it unique                                                                                                                                                  | ✅     |
| APP-PAGES-RECORD-DRAWER-PERM-004           | With no session, a read-only drawer leaves out a field an anonymous reader may not read — no label and no empty value                                                                                                                                          | ✅     |
| APP-PAGES-RECORD-DRAWER-REGRESSION-8       | An operator reads a logged entry and a ticket in their drawers at the operator clock, a receipt by its name, and a visitor reads a claim without its admin-only note                                                                                           | [ ]    |
| APP-PAGES-RECORD-DRAWER-PERM-005           | A drawer bound to a table the visitor may not read renders nothing of that table — no island, no field name and no option in the page                                                                                                                          | ✅     |
| APP-PAGES-RECORD-DRAWER-REGRESSION-9       | A drawer shows nothing of a table its visitor may not read                                                                                                                                                                                                     | ✅     |
| APP-PAGES-RECORD-DRAWER-EDIT-009           | Saving an editable drawer whose row the read rule hid from its reader while it was open fails as it does on a deleted row — saying the record cannot be changed — and the row keeps its value                                                                  | ✅     |
| APP-PAGES-RECORD-DRAWER-REGRESSION-10      | A member saves from a drawer only the court files she may read                                                                                                                                                                                                 | ✅     |
| APP-PAGES-RECORD-DRAWER-EDIT-010           | A drawer addressed to a record that does not exist shows a not-found state with nothing to edit or save, and shows that same state for a record its reader may not read                                                                                        | ✅     |
| APP-PAGES-RECORD-DRAWER-EDIT-011           | While a record drawer's save is on its way, Escape does not close the drawer; the drawer closes itself once the save has landed                                                                                                                                | ✅     |
| APP-PAGES-RECORD-DRAWER-EDIT-012           | On a French page, a record drawer's Save in flight reads « Enregistrement… », never "Saving…"                                                                                                                                                                  | ✅     |
| APP-PAGES-RECORD-DRAWER-EDIT-013           | While a related record created from a drawer is being saved, its Save is busy and reads the page's pending word, and a second press creates nothing more                                                                                                       | ✅     |
| APP-PAGES-RECORD-DRAWER-EDIT-014           | An editable drawer offers Save only once a value differs from the record it loaded: Save is off when the drawer opens, turns on after a change, and turns off again when the value is put back; pressing Enter in an untouched drawer saves nothing            | ✅     |
| APP-PAGES-RECORD-DRAWER-REGRESSION-11      | A member meets the same not-found drawer for a missing and a sealed court file                                                                                                                                                                                 | ✅     |
| APP-PAGES-RECORD-DRAWER-011                | A footer action whose `onSuccess` sets `close` closes the record drawer once its request succeeds, and a refused request leaves it open on its record                                                                                                          | ✅     |
| APP-PAGES-RECORD-DRAWER-OUTCOME-REGRESSION | A reviewer approves a claim from its drawer and the drawer closes on the list                                                                                                                                                                                  | [ ]    |
| APP-PAGES-RECORD-DRAWER-015                | A footer action declaring a `variant` looks like a `button` of that variant; one declaring none keeps the outline look                                                                                                                                         | ✅     |
| APP-PAGES-RECORD-DRAWER-016                | A footer action that runs an automation runs it on the record the sheet shows, and its message reads the run that answered                                                                                                                                     | ✅     |
| APP-PAGES-RECORD-DRAWER-LABELS-005         | In a drawer that derives its fields from the table, an empty read-only value — an empty one-to-many relation — reads as the grid's muted em-dash, never an empty span, so an empty `Quotes` relation beside a `Quotes` count reads `Quotes —` and `0`          | ✅     |
| APP-PAGES-RECORD-DRAWER-EDIT-015           | A related record created from a drawer draws each column with the control the editable drawer draws for its type — a date typed in the page's format, a select of a status's options, a number input — and stores each value in its column's own kind          | ✅     |
| APP-PAGES-RECORD-DRAWER-EDIT-016           | A related record the server refuses on one field keeps its form open with what was typed, marks that field refused and says why beside it, never only that the record could not be created                                                                     | ✅     |
| APP-PAGES-RECORD-DRAWER-EDIT-017           | The record drawer draws a field a lock rule keeps from changing on the record as read-only, with the rule's message                                                                                                                                            | ✅     |
| APP-PAGES-RECORD-DRAWER-EDIT-018           | A drawer save a table rule refuses shows the rule's message, never only that the operation failed, and keeps what was typed                                                                                                                                    | ✅     |

**A relationship edits as a picker of named records (`-EDIT-002` … `-EDIT-004`).** The grid cell and the edit form offer a many-to-one link as a search over the related table's `displayField` that stores the key; the drawer offers that same control, with the same Clear gesture on an optional link. Its candidates come from the related table as the reader may read it, so a row that table's read rule hides is neither offered nor named. Pointer: `record-drawer-link-input.tsx`.

**Declaration order decides, whichever table a drawer reads (`-ADDRESS-002`, DEC-210).** A page declaring a "Reject this claim" drawer before the claim drawer, both on `expenses`, opens the reject drawer from `/review?record=<id>`: the first declared. There is no `default` key: a page that wants a drawer to answer a bare address declares it first, and every link it writes names its drawer anyway.

**A read-only drawer reads like the grid; an editable one draws typed controls (`-VALUE-001` … `-006`, `-EDIT-006`, DEC-252).** The read-only drawer lists its fields as a `description-list` and draws each value with the grid's rendering: a badge in the option colour, an avatar beside the name, the formatted date, a check. The editable drawer draws each field with the control a form draws for its type, one input (32 px) high. A relationship reads by its display label (`-VALUE-005`). Pointers: `record-drawer-read-only-value.tsx` and the field list in `record-drawer-content.tsx` (read-only), `FieldInput` in `record-drawer-entry.tsx` (controls).

**A related record is created with typed controls (`-EDIT-015`, `-EDIT-016`).** The inline create draws each column as the editable drawer draws it, and a refusal the server pins to a field is said on that field. Pointers: `RelatedCreateForm` in `record-drawer-related-create.tsx` (controls), `FieldInput` in `record-drawer-entry.tsx` (the controls it shares).

**The drawer honours field-level permissions (`-PERM-001` … `-003`, `-EDIT-008`, DEC-253).** A field the reader may not read is absent from either drawer, a field the reader may not write is drawn as its value with no editable control, Save sends only the fields the reader may write, and the required-field message comes from the interpreter strings (`form.requiredNamed`, the form's own wording) in the page language. The server enforces every rule, and the drawer promises nothing the server refuses. Pointers: `record-bound-drawer.tsx` (the server host has the session) and `useRecordSave` in `record-drawer-save.ts`.

### Implementation References

- **E2E Spec**: `specs/pages/overlays/record-drawer-reads-and-edits.spec.ts`
- **Island**: `src/presentation/islands/overlays/record-drawer-content.tsx`, `record-drawer-read-only-value.tsx`, `record-drawer-island.tsx`

---

## US-PAGES-OVERLAYS-013: Record drawer read failure and dates

**As a** developer showing a record in an editable drawer,
**I want to** have the drawer refuse to offer an edit until it holds the record, and draw a date with the date picker the forms draw,
**so that** a reader can never save blanks over a record the drawer failed to read, and never has to guess how to type a day.

This story continues `US-PAGES-OVERLAYS-012`.

**A record the drawer could not read offers nothing to edit (`-READ-001` … `-READ-003`).** The drawer retries a failed read once on its own; a read that still fails says « This record couldn’t be read. » (`recordDrawer.readFailed`, the words the system-table drawer uses) with a Retry button (`recordDrawer.retry`: Retry / Réessayer), and draws no field and no Save until a read succeeds. A record the server answers 404 for keeps its not-found state (`-EDIT-010`): a missing record is not retried. Both drawer bodies follow the rule — the one declaring `recordFields` and the one deriving its fields from its table — and so does a linked record stacked over the one it was reached from, which reads through the same hook. Pointers: `useTableRecordRead` in `src/presentation/islands/overlays/record-drawer-record-read.ts`, `record-drawer-body.tsx` (the not-found and read-failed states).

**A drawer's date is the forms' date picker (`-DATE-001`, `-DATE-002`).** The editable drawer and its inline create draw the picker a dialog form and a hosted form draw: the box typed in the page's date format, a « Pick a date » calendar button inside its end (`datePicker.pick`), and the page's date format as the box's placeholder (`MM/DD/YYYY` on an English (US) page). It holds and saves the day as `YYYY-MM-DD`. Pointers: `DateTextField` in `record-drawer-date-input.tsx`, reusing `DateTextBox` from `src/presentation/islands/parts/date-text-box.tsx`.

**A key-value entry reads its keys as words (`-KEYS-001`, `-KEYS-002`).** A system endpoint's `metadata` has no table schema to borrow labels from. A `key-value` entry takes `keyLabels`, a map from a key to the label it reads under, resolved like any other page string; a key the map leaves out reads in sentence case through the same rule the console uses to name an undeclared role or group; a list of plain values is joined with the page language's list pattern (`Intl.ListFormat`, a conjunction). The values themselves print as stored. Pointers: `KeyValueBlock` and `formatScalar` in `src/presentation/islands/overlays/record-drawer-structured-value.tsx`, `src/domain/models/app/auth/readable-name-service.ts`, the `keyLabels` option on `RecordDrawerFieldSchema`.

**A key-value entry says what a value means (`-KEYS-005`).** The entry's `valueLabels` also applies to the values a `key-value` block prints, at any depth and to each item of a list of plain values: a value the map names prints its label, resolved like any other page string, and a value it leaves out prints as stored. The map is flat, not per key: the same text under two keys reads the same way, which suits the codes a log records and keeps the option one shape across the grid and the sheet. Keys are named by `keyLabels` alone; a value label never renames a key. Pointers: `KeyValueBlock` and `formatScalar` in `src/presentation/islands/overlays/record-drawer-structured-value.tsx`, the `valueLabels` option on `RecordDrawerFieldSchema`.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                       | Status |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RECORD-DRAWER-READ-001        | An editable drawer whose record read keeps failing says the record could not be read and offers Retry, after the read and one retry of its own, and draws no field and no Save until Retry brings the record in | ✅     |
| APP-PAGES-RECORD-DRAWER-READ-002        | An editable drawer whose first record read fails retries it once on its own and opens on the record, never on empty editable fields                                                                             | ✅     |
| APP-PAGES-RECORD-DRAWER-READ-003        | A drawer that derives its fields from its table, whose record read is answered 503, says the record could not be read and draws no field and no Save until Retry brings the record in                           | ✅     |
| APP-PAGES-RECORD-DRAWER-DATE-001        | An editable drawer draws a date field as the forms' date picker, the box in the page's date format with the format as placeholder and a Pick a date calendar beside it, and saves the picked day as YYYY-MM-DD  | ✅     |
| APP-PAGES-RECORD-DRAWER-DATE-002        | A related record created from a drawer draws its date column as the forms' date picker, with the format as placeholder and a Pick a date calendar, and stores the picked day as YYYY-MM-DD                      | ✅     |
| APP-PAGES-RECORD-DRAWER-KEYS-001        | A `renderAs: key-value` entry prints each key of its value under the label `keyLabels` gives it, and a key the map leaves out in sentence case (`retry_after` reads Retry after), never as the raw key          | ✅     |
| APP-PAGES-RECORD-DRAWER-KEYS-002        | A `renderAs: key-value` entry prints a list of plain values as a list in the page language (`a, b, and c` in English, `a, b et c` in French), never as JSON text                                                | ✅     |
| APP-PAGES-RECORD-DRAWER-KEYS-003        | A `renderAs: key-value` entry draws a nested object as a group under its title, at least medium weight, its pairs one step further in than the top-level pairs                                                  | ✅     |
| APP-PAGES-RECORD-DRAWER-KEYS-004        | A `renderAs: key-value` entry prints the empty mark (a dash) for a key holding `null` or the empty text, never an empty definition                                                                              | ✅     |
| APP-PAGES-RECORD-DRAWER-KEYS-005        | A `renderAs: key-value` entry prints each plain value its `valueLabels` names under that label, the items of a list included, prints a value the map leaves out as stored, and never applies the map to a key   | ✅     |
| APP-PAGES-RECORD-DRAWER-READ-REGRESSION | A harbour master meets an unreadable mooring, retries it, and dates a mooring and a new inspection with the date picker                                                                                         | ✅     |

### Implementation References

- **E2E Spec**: `specs/pages/overlays/record-drawer-read-failure-and-dates.spec.ts`
- **Island**: `src/presentation/islands/overlays/record-drawer-record-read.ts`, `record-drawer-body.tsx`, `record-drawer-date-input.tsx`, `record-drawer-related-create.tsx`

---

## Coverage Summary

| User Story            | Title                                | Spec Count              | Status   |
| --------------------- | ------------------------------------ | ----------------------- | -------- |
| US-PAGES-OVERLAYS-001 | Alert Dialog                         | 11                      | Complete |
| US-PAGES-OVERLAYS-002 | Drawer                               | 19                      | Complete |
| US-PAGES-OVERLAYS-003 | Popover                              | 11                      | Complete |
| US-PAGES-OVERLAYS-004 | Tooltip                              | 3                       | Complete |
| US-PAGES-OVERLAYS-005 | Skeleton                             | 8                       | Complete |
| US-PAGES-OVERLAYS-006 | Progress                             | 7                       | Complete |
| US-PAGES-OVERLAYS-007 | Dialog                               | 28                      | Complete |
| US-PAGES-OVERLAYS-008 | Hover Card                           | 6                       | Complete |
| US-PAGES-OVERLAYS-009 | Record Drawer                        | 45                      | Complete |
| US-PAGES-OVERLAYS-010 | Record drawer AI refinement status   | 6                       | Complete |
| US-PAGES-OVERLAYS-011 | Scroll Area                          | 1                       | Complete |
| US-PAGES-OVERLAYS-012 | Record drawer reads and edits        | 41                      | Complete |
| US-PAGES-OVERLAYS-013 | Record drawer read failure and dates | 10                      | Complete |
| **Total**             |                                      | **196 + 38 regression** |          |

---
