# Page Components

> **Feature Area**: Pages - Reusable Components
> **Schema**: `src/domain/models/app/components/`
> **E2E Specs**: `specs/pages/page-components/`

---

## Overview

Components in Sovrium are reusable content components that can be included in page components. They support variable substitution for dynamic content, allowing a single component definition to be customized per usage. Components also include specialized components like language switchers for internationalization, hierarchical children for composite structures, configurable props, and references-by-name for cross-page reuse.

---

## US-PAGES-PAGE-COMPONENTS-001: Component Children & Language Switcher

**As a** developer,
**I want to** nest child elements within components and include a language switcher,
**so that** I can create complex hierarchical UI structures and let users change the application language.

### Configuration

**Children sub-story** — full hierarchical composition with nested table demonstrating the breadth of children-level configuration paths:

```yaml
components:
  - name: card-with-children
    type: container
    element: section
    children:
      - type: text
        element: h2
        content: '$title'
      - type: search-input
        publishes: { bindTo: tasks-filter, param: q }
        placeholder: Search...
      - type: filter-bar
        publishes: { bindTo: tasks-filter }
        fieldsFrom: { table: tasks }
      - type: table
        dataSource:
          table: tasks
          bindTo: tasks-filter
          sharedFilter: {}
          filter:
            - field: active
              operator: eq
              value: true
          sort:
            - field: created
              direction: desc
          pagination:
            pageSize: 10
            style: numbered
        columns:
          - field: name
            label: Name
            width: 200
            cellStyle:
              - when:
                  eq: urgent
                className: text-red-600
          - type: actions
            actions:
              - label: View
                action:
                  type: navigate
                  path: /view
                  onSuccess:
                    toast:
                      message: Opened
                      variant: info
                  onError:
                    toast:
                      message: Failed
                      variant: error
        selection:
          mode: multiple
          showCheckboxes: true
        bulkActions:
          - label: Archive
            action:
              type: crud
              operation: update
              table: tasks
              onSuccess:
                toast:
                  message: Done
                  variant: success
              onError:
                toast:
                  message: Failed
                  variant: error
        autoSave:
          saveMode: auto
        onRowClick:
          type: navigate
          path: /detail/$id
          onSuccess:
            toast:
              message: Opened
              variant: info
          onError:
            toast:
              message: Failed
              variant: error
        pagination:
          pageSize: 10
          position: bottom
        summary:
          - field: total
            function: sum
            label: Total
        visibility:
          when: authenticated
          roles:
            - admin
          condition:
            field: visible
            operator: eq
            value: 'true'
        responsive:
          mobile:
            props:
              className: p-1
          sm:
            props:
              className: p-2
          md:
            props:
              className: p-3
          lg:
            props:
              className: p-4
          xl:
            props:
              className: p-6
          2xl:
            props:
              className: p-8
        i18n:
          en:
            content: Tasks
      - type: card
        interactions:
          hover:
            scale: 1.01
            transform: translateY(-1px)
            opacity: 1
            backgroundColor: '#fff'
            color: '#000'
            borderColor: '#ccc'
            shadow: sm
            duration: 150ms
            easing: ease
          entrance:
            animation: fadeIn
            duration: 200ms
            delay: 0ms
          scroll:
            animation: fadeInUp
            threshold: 0.1
            once: true
          click:
            animation: pulse
      - type: kanban
        dataSource:
          table: tasks
        kanbanGroupBy:
          field: status
        drag:
          enabled: true
        card:
          children:
            - type: text
              content: '$name'
          onClick:
            type: navigate
            path: /detail
            onSuccess:
              toast:
                message: Opened
                variant: info
            onError:
              toast:
                message: Failed
                variant: error
      - type: kpi
        dataSource:
          table: tasks
        label: Revenue
        kpiAggregate:
          function: sum
          field: amount
        kpiFormat:
          type: currency
        sparkline:
          field: daily
          groupBy: created_at
          interval: day
          days: 30
        thresholds:
          - value: 100
            color: green
        trend:
          comparisonPeriod: previousMonth
          direction: up
          changePercent: 8.4
      - type: chart
        dataSource:
          table: revenue
        chartType: bar
        chartAggregate:
          function: sum
          groupBy: date
        legend:
          position: bottom
          visible: true
        xAxis:
          field: date
          label: Date
        yAxis:
          field: amount
          label: Amount
        series:
          - field: revenue
            label: Revenue
            color: blue
        tooltip:
          format: currency
      - type: list
        dataSource:
          table: tasks
        listDisplay:
          itemTemplate:
            title: name
            subtitle: desc
            metadata:
              - field: date
                format: relative
      - type: form
        dataSource:
          table: tasks
          mode: single
        fields:
          - field: name
            label: Name
        action:
          type: crud
          operation: update
          table: tasks
      - type: gallery
        dataSource:
          table: photos
        galleryCard:
          coverImage: image
          aspectRatio: '4/3'
          children:
            - type: text
              content: '$caption'
          onClick:
            type: navigate
            path: /item/$id
            onSuccess:
              toast:
                message: Opened
                variant: info
            onError:
              toast:
                message: Failed
                variant: error
        gridColumns:
          mobile: 1
          md: 2
          lg: 3
      - type: event-calendar
        dataSource:
          table: events
        dateField: start
        endDateField: end
        labelField: title
        colorField: category
        calendarEvent:
          onEventClick:
            type: navigate
            path: /event/$id
            onSuccess:
              toast:
                message: Opened
                variant: info
            onError:
              toast:
                message: Failed
                variant: error
        calendarInteraction:
          showCurrentTimeIndicator: true
          onDateClick:
            type: crud
            operation: create
            table: events
            onSuccess:
              toast:
                message: Created
                variant: success
            onError:
              toast:
                message: Failed
                variant: error
      - type: breadcrumb
        breadcrumbItems:
          - label: Home
            href: /
            icon: home
      - type: menubar
        menus:
          - label: actions
            items:
              - label: Edit
                action:
                  type: navigate
                  path: /edit
                  onSuccess:
                    toast:
                      message: Opened
                      variant: info
                  onError:
                    toast:
                      message: Failed
                      variant: error
      - type: context-menu
        menuItems:
          - label: Delete
            action:
              type: crud
              operation: delete
              table: tasks
              onSuccess:
                toast:
                  message: Deleted
                  variant: success
              onError:
                toast:
                  message: Failed
                  variant: error
      - type: select
        options:
          - label: Choice A
            value: a
      - type: navigation-menu
        navItems:
          - label: Home
            href: /
      - type: reorderable-list
        onReorder:
          type: toast
          message: Reordered
          variant: success
      - type: file-upload
        uploadAction:
          type: crud
          operation: create
          table: files
          onSuccess:
            toast:
              message: Uploaded
              variant: success
          onError:
            toast:
              message: Failed
              variant: error
      - type: pagination
      - type: container
        children:
          - type: text
            content: '$description'
          - type: container
            children:
              - type: button
                content: '$buttonText'
                props:
                  href: '$buttonLink'
```

**Drawer-trigger action sub-story** — every interactive component template can wire the `openSheet` quick-edit action (discriminated by `action: openSheet`, with a per-trigger `props.width` override) instead of a `crud`/`navigate` action. This lets a reusable component-library template open a slide-in record-detail drawer from a row click, bulk action, column action, kanban card, calendar event or date, gallery card, menu item, or file upload — without a full page navigation. One action slot deliberately does NOT accept it: `onReorder` (a toast action, which confirms in place). Each action context is shown twice: once directly on a top-level template and once nested inside a parent template's `children` so authors can wire the same drawer trigger at any nesting depth:

```yaml
components:
  # Generic button template — bare `action` field opens the drawer on click
  - name: open-detail-button
    type: button
    content: View details
    action:
      action: openSheet
      component: record-detail
      props:
        width: 560
  # Data-table template — row click, bulk action, and column action all open the drawer
  - name: contacts-grid
    type: table
    dataSource:
      table: contacts
    columns:
      - field: name
        label: Name
      - type: actions
        actions:
          - label: Quick view
            action:
              action: openSheet
              component: record-detail
              props:
                width: 520
    onRowClick:
      action: openSheet
      component: record-detail
      props:
        width: 600
    bulkActions:
      - label: Review selected
        action:
          action: openSheet
          component: record-detail
          props:
            width: 600
    autoSave:
      saveMode: onBlur
  # Kanban template — card click opens the drawer
  - name: tasks-board
    type: kanban
    dataSource:
      table: tasks
    card:
      onClick:
        action: openSheet
        component: record-detail
        props:
          width: 500
    drag:
      enabled: true
  # Gallery template — card click opens the drawer
  - name: products-gallery
    type: gallery
    dataSource:
      table: products
    galleryCard:
      coverImage: image
      onClick:
        action: openSheet
        component: record-detail
        props:
          width: 520
  # Calendar template — event click and date click open the drawer
  - name: schedule-calendar
    type: event-calendar
    dataSource:
      table: events
    dateField: start
    labelField: title
    calendarEvent:
      onEventClick:
        action: openSheet
        component: record-detail
        props:
          width: 580
    calendarInteraction:
      onDateClick:
        action: openSheet
        component: record-detail
        props:
          width: 460
  # Dropdown-menu template — menu item opens the drawer
  - name: row-actions-menu
    type: dropdown-menu
    triggerLabel: Actions
    menuItems:
      - label: Quick view
        action:
          action: openSheet
          component: record-detail
          props:
            width: 480
  # Menubar template — nested menu item opens the drawer
  - name: app-menubar
    type: menubar
    menus:
      - label: Record
        items:
          - label: Open detail
            action:
              action: openSheet
              component: record-detail
              props:
                width: 520
  # File-upload template — upload action opens a confirmation drawer
  - name: attachment-upload
    type: file-upload
    accept: image/*
    uploadAction:
      action: openSheet
      component: record-detail
      props:
        width: 500
  # Reorderable-list template — `onReorder` is a toast action, so a reorder
  # confirms in place rather than opening a drawer.
  - name: ranked-list
    type: reorderable-list
    reorderable: true
    onReorder:
      type: toast
      message: Order saved
      variant: success
  # Nested variant — the same drawer triggers wired inside a parent template's `children`
  - name: detail-dashboard
    type: container
    element: section
    children:
      - type: button
        content: View details
        action:
          action: openSheet
          component: record-detail
          props:
            width: 560
      - type: table
        dataSource:
          table: contacts
        columns:
          - field: name
            label: Name
          - type: actions
            actions:
              - label: Quick view
                action:
                  action: openSheet
                  component: record-detail
                  props:
                    width: 520
        onRowClick:
          action: openSheet
          component: record-detail
          props:
            width: 600
        bulkActions:
          - label: Review selected
            action:
              action: openSheet
              component: record-detail
              props:
                width: 600
        autoSave:
          saveMode: onBlur
      - type: kanban
        dataSource:
          table: tasks
        card:
          onClick:
            action: openSheet
            component: record-detail
            props:
              width: 500
        drag:
          enabled: true
      - type: gallery
        dataSource:
          table: products
        galleryCard:
          coverImage: image
          onClick:
            action: openSheet
            component: record-detail
            props:
              width: 520
      - type: event-calendar
        dataSource:
          table: events
        dateField: start
        labelField: title
        calendarEvent:
          onEventClick:
            action: openSheet
            component: record-detail
            props:
              width: 580
        calendarInteraction:
          onDateClick:
            action: openSheet
            component: record-detail
            props:
              width: 460
      - type: dropdown-menu
        triggerLabel: Actions
        menuItems:
          - label: Quick view
            action:
              action: openSheet
              component: record-detail
              props:
                width: 480
      - type: menubar
        menus:
          - label: Record
            items:
              - label: Open detail
                action:
                  action: openSheet
                  component: record-detail
                  props:
                    width: 520
      - type: file-upload
        accept: image/*
        uploadAction:
          action: openSheet
          component: record-detail
          props:
            width: 500
      - type: reorderable-list
        reorderable: true
        onReorder:
          type: toast
          message: Order saved
          variant: success
```

**Language switcher sub-story** — dropdown/flags/list variant configuration:

```yaml
languages:
  default: en
  supported:
    - locale: en
      label: English
    - locale: fr
      label: Français
    - locale: es
      label: Español

components:
  - name: lang-switcher
    type: language-switcher
    props:
      style: dropdown # dropdown | flags | list
      showNames: true
      showFlags: true

pages:
  - id: home
    name: home
    path: /
    components:
      - $ref: lang-switcher
```

### Acceptance Criteria

| Spec ID                                              | Criterion                                                                                                                                                                                     | Status |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-COMPONENTS-CHILDREN-001                          | Component renders nested child components                                                                                                                                                     | ✅     |
| APP-COMPONENTS-CHILDREN-002                          | Each child renders the element chosen by its `type`: container, text, and button children all appear as `child-0` through `child-3`                                                           | ✅     |
| APP-COMPONENTS-CHILDREN-003                          | A child's `props` render as the specified HTML properties and attributes: `card-header` class, `id`, and `aria-label`                                                                         | ✅     |
| APP-COMPONENTS-CHILDREN-004                          | Unlimited nesting depth is supported                                                                                                                                                          | ✅     |
| APP-COMPONENTS-CHILDREN-005                          | A child's `content` string substitutes its `$variable` values into the rendered text and attributes                                                                                           | ✅     |
| APP-COMPONENTS-CHILDREN-006                          | Composite children from multiple sources render                                                                                                                                               | ✅     |
| APP-COMPONENTS-CHILDREN-007                          | SVG icons render within children                                                                                                                                                              | ✅     |
| APP-COMPONENTS-CHILDREN-008                          | Text elements render correctly in children                                                                                                                                                    | ✅     |
| APP-COMPONENTS-CHILDREN-009                          | Substituted values reach every level of the children tree: the root carries `alert-success` and the nested h4 renders "Success!"                                                              | ✅     |
| APP-COMPONENTS-CHILDREN-010                          | The children array renders a hierarchical DOM tree with proper nesting: `.container .row .col` resolves to the innermost content                                                              | ✅     |
| APP-COMPONENTS-LANGUAGE-SWITCHER-001                 | The `dropdown` variant renders a menu listing every supported language: en-US, fr-FR, and es-ES                                                                                               | ✅     |
| APP-COMPONENTS-LANGUAGE-SWITCHER-002                 | With `showFlags` enabled each option displays its flag emoji next to the language label, English and Français                                                                                 | ✅     |
| APP-COMPONENTS-LANGUAGE-SWITCHER-003                 | Language switcher uses dropdown variant by default                                                                                                                                            | ✅     |
| APP-COMPONENTS-LANGUAGE-SWITCHER-004                 | A declared `fallback` language is exposed as `data-fallback-language` on the switcher and never printed under it                                                                              | ✅     |
| APP-COMPONENTS-LANGUAGE-SWITCHER-005                 | The opened menu's options are full-width, padded rows in the foreground role, at least 28 pixels tall, styled by the design system, not bare browser buttons                                  | ✅     |
| APP-COMPONENTS-CHILDREN-LANG-REGRESSION              | User can complete full children + language-switcher workflow                                                                                                                                  | ✅     |
| APP-COMPONENTS-LANGUAGE-SWITCHER-CHROME-REGRESSION   | A visitor opens a styled language menu that prints no fallback line                                                                                                                           | [ ]    |
| APP-COMPONENTS-LANGUAGE-SWITCHER-006                 | With two languages, `variant: toggle` is one link to the same page in the other language, reading its code and named by that code then its label                                              | ✅     |
| APP-COMPONENTS-LANGUAGE-SWITCHER-TOGGLE-REGRESSION   | A visitor switches a two-language page with one click                                                                                                                                         | [ ]    |
| APP-COMPONENTS-LANGUAGE-SWITCHER-007                 | The `toggle` variant's element is named `language-switcher` by `data-component-type`, and it is the only element on the page so named                                                         | ✅     |
| APP-COMPONENTS-LANGUAGE-SWITCHER-008                 | The `dropdown` variant's element is named `language-switcher` by `data-component-type`, and it is the only element on the page so named                                                       | ✅     |
| APP-COMPONENTS-LANGUAGE-SWITCHER-009                 | The `dropdown` variant is drawn as a dropdown menu: an outline trigger that reports the menu open, and a menu of radio rows whose current language shows a check                              | ✅     |
| APP-COMPONENTS-LANGUAGE-SWITCHER-010                 | The `toggle` variant's link is drawn as a button                                                                                                                                              | ✅     |
| APP-COMPONENTS-LANGUAGE-SWITCHER-011                 | With `triggerLabel: code` the menu trigger reads EN on the English page and FR on the French one, named EN English, the opened rows keep the names, and a menu without it still reads English | ✅     |
| APP-COMPONENTS-LANGUAGE-SWITCHER-TOGGLE-REGRESSION-2 | Each switcher variant is named `language-switcher`, once                                                                                                                                      | [ ]    |

### The switcher's chrome

The switcher prints nothing about its own configuration, and the options of its menu are drawn by the design system.

A declared `languages.fallback` is on the switcher as `data-fallback-language` (`-004`), where a script or a stylesheet can read it. Every option is a full-width flex row, padded, in the foreground role, at least 28 pixels tall, the height of a shadcn/ui menu row (`-005`).

Selecting a language navigates to the localised path and persists the choice; `APP-LANGUAGES-010` in the multi-language story covers that, and reads the fallback from the same attribute.

### Two languages, one link (`-006`)

With two languages there is nothing to choose from a menu, only the other language to reach. `variant: toggle` renders one link to the same page in the other language, reading that language's code (`FR`), named by that code followed by its label (`FR Français`, so the name contains the visible text a voice-control user says, WCAG 2.5.3 Label in Name) and carrying its `hreflang`; on the French page it leads back to English. It is for an app with exactly two languages; the dropdown is the default.

### The switcher is named by its type (`-007`, `-008`)

Every page component's outermost element carries `data-component-type` naming the type its author wrote; that is how a reader of the rendered page — a test, a stylesheet — finds a component without knowing its markup.

The switcher's element carries `data-component-type="language-switcher"`, whichever variant it draws, and no other element on the page carries that name. The controls are the header the switcher sits in, which is named `container`, and the switcher's own `data-variant`, which proves the right variant was drawn.

### On the shadcn/ui anatomy (`-009`, `-010`)

Reference: shadcn/ui Dropdown Menu, Button

The `dropdown` variant is drawn as shadcn/ui's Dropdown Menu (`-009`). The root is named `language-switcher` and keeps `data-testid`, `data-variant` and `data-fallback-language`. The trigger is an outline button (`dropdown-menu-trigger`): a globe glyph, the current language's label and a chevron, painted on the page background with a border. It reports `aria-haspopup="menu"` and `aria-expanded`, which turns `true` while the menu is open. The menu is `dropdown-menu-content` with the `menu` role, on the popover surface. Each language is a `dropdown-menu-radio-item` with the `menuitemradio` role; the current language is `aria-checked="true"` and shows a check in its indicator (`dropdown-menu-radio-item-indicator`), and the others show none. The menu follows the menu keyboard pattern: the arrow keys move between languages, Enter picks one and Escape closes the menu and reports it closed. The options keep their `language-option-<locale>` test ids, and a pick navigates and persists the choice.

The `toggle` variant's one link is drawn as a ghost button (`-010`): it carries shadcn/ui's `button` name and keeps its `hreflang`, its code as text and its label as name. Any other `variant` value draws the dropdown.

### Implementation References

- `specs/pages/page-components/component-children-language-switcher.spec.ts`
- `src/domain/models/app/components/children.ts`, `src/domain/models/app/components/reference.ts`, `src/domain/models/app/pages/components/props.ts`
- `src/domain/models/app/pages/components/component-types/specialty/language-switcher.ts`
- `src/presentation/render/page/language-switcher.tsx`, `src/presentation/render/scripts/client/language-switcher.js`, `src/presentation/design/dropdown-menu-default-classes.ts`

---

## US-PAGES-PAGE-COMPONENTS-002: Reusable Components & Variable Substitution

**As a** developer,
**I want to** define reusable content components and substitute variables at each usage,
**so that** I can share common components across pages and customize their content per instance.

### Configuration

```yaml
components:
  - name: cta-banner
    type: container
    element: section
    children:
      - type: text
        element: h2
        content: '$title'
      - type: text
        content: '$description'
      - type: button
        content: '$buttonText'
        props:
          href: "$buttonLink | default: '#'"

pages:
  - id: home
    name: home
    path: /
    components:
      - component: cta-banner
        vars:
          title: Get Started Today
          description: Join thousands of users
          buttonText: Sign Up
          buttonLink: /signup
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                     | Status |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-COMPONENTS-001                    | A minimal component definition (`name` plus `type`) is accepted at build time and renders where it is referenced                                                                              | ✅     |
| APP-COMPONENTS-002                    | Component name uses URL-friendly kebab-case for data-testid                                                                                                                                   | ✅     |
| APP-COMPONENTS-003                    | Component names validate against `^[a-z][a-z0-9-]*$` pattern                                                                                                                                  | ✅     |
| APP-COMPONENTS-004                    | Two components sharing one `name` fail component naming uniqueness validation: boot rejects with a duplicate/unique error                                                                     | ✅     |
| APP-COMPONENTS-005                    | Components array structure validates against component schema                                                                                                                                 | ✅     |
| APP-COMPONENTS-006                    | Components defined globally in the app configuration are available for reference from a page's own components list                                                                            | ✅     |
| APP-COMPONENTS-007                    | Component type determines rendered HTML element                                                                                                                                               | ✅     |
| APP-COMPONENTS-008                    | Component props support variable substitution                                                                                                                                                 | ✅     |
| APP-COMPONENTS-009                    | Component can declare children referencing nested components                                                                                                                                  | ✅     |
| APP-COMPONENTS-010                    | Variables use $variableName syntax                                                                                                                                                            | ✅     |
| APP-COMPONENTS-011                    | Variables are replaced with provided values                                                                                                                                                   | ✅     |
| APP-COMPONENTS-012                    | Missing variable without default renders fallback                                                                                                                                             | ✅     |
| APP-COMPONENTS-013                    | Variables support default values via pipe syntax                                                                                                                                              | ✅     |
| APP-COMPONENTS-014                    | Variables support nested object access                                                                                                                                                        | ✅     |
| APP-COMPONENTS-015                    | Variables are type-safe when schema defined                                                                                                                                                   | ✅     |
| APP-COMPONENTS-016                    | Empty variable value renders empty string                                                                                                                                                     | ✅     |
| APP-COMPONENTS-017                    | Variables support array iteration                                                                                                                                                             | ✅     |
| APP-COMPONENTS-018                    | Variables support conditional rendering                                                                                                                                                       | ✅     |
| APP-COMPONENTS-019                    | An explicit `data-testid` on a component template (literal or from a var) is kept on every placement, while a template declaring none keeps the id derived from its name                      | ✅     |
| APP-COMPONENTS-020                    | A template text whose variable is passed as an empty string renders its element, empty, with its attributes                                                                                   | ✅     |
| APP-COMPONENTS-021                    | A template fills its variables in its own type-specific options: a `code` template's `filename: $file` captions and names the block with the passed value                                     | ✅     |
| APP-COMPONENTS-022                    | A template fills its variables in the type-specific options of a nested child, such as the `filename` of a `code` block inside a container                                                    | ✅     |
| APP-COMPONENTS-023                    | A template fills its variables at any depth of a structured option, such as a column label of a `table` template, each placement heading the same rows with its own label                     | ✅     |
| APP-COMPONENTS-024                    | A template's sharing image filled from `$imageAlt` takes the `imageAlt` value, never the `image` value followed by the rest of the name, whatever order the placement writes its variables in | ✅     |
| APP-COMPONENTS-025                    | A template's sharing title reads exactly as the template's heading does, character for character, even when the value holds `$&` or `$'`                                                      | ✅     |
| APP-COMPONENTS-DEFINE-VARS-REGRESSION | User can complete full definitions + variables workflow                                                                                                                                       | ✅     |

### A template's sharing tags (`-024`, `-025`)

A template may declare the sharing values of the page it is placed on (`props.meta`: `title`, `description`, `image`), filled from the placement's variables when the page declares a `meta` of its own. They are filled by the one token rule the template's body uses: a token is the whole variable name, so `$image` never fills the start of `$imageAlt`, a name the placement does not pass stays as written, and a value is inserted exactly as written, whatever characters it holds. A value therefore reads the same in the page and in its sharing tags, and the order of the variables changes nothing.

### Implementation References

- `specs/pages/page-components/reusable-components-variable-substitution.spec.ts`
- `src/domain/models/app/components/component.ts`
- `src/domain/models/app/components/components.ts`

---

## US-PAGES-PAGE-COMPONENTS-003: Component Properties

**As a** developer,
**I want to** define properties on components,
**so that** I can pass configuration values and control rendering behavior.

### Configuration

```yaml
components:
  - name: styled-card
    type: container
    props:
      className: featured-card
      data-testid: card-1
      aria-label: Featured content
      disabled: false
      style:
        backgroundColor: '#f5f5f5'
```

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                | Status |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-COMPONENTS-PROPS-001        | Props validates any valid prop name                                                                                                                                                      | ✅     |
| APP-COMPONENTS-PROPS-002        | Props render as HTML attributes                                                                                                                                                          | ✅     |
| APP-COMPONENTS-PROPS-003        | String values render correctly                                                                                                                                                           | ✅     |
| APP-COMPONENTS-PROPS-004        | Numeric values render correctly                                                                                                                                                          | ✅     |
| APP-COMPONENTS-PROPS-005        | Boolean renders as data attribute                                                                                                                                                        | ✅     |
| APP-COMPONENTS-PROPS-006        | Object renders as JSON data attribute                                                                                                                                                    | ✅     |
| APP-COMPONENTS-PROPS-007        | Array renders as JSON data attribute                                                                                                                                                     | ✅     |
| APP-COMPONENTS-PROPS-008        | Every `$variable` in a multi-variable className is substituted: `text-blue`, `bg-gray-100`, and `border-gray-300`                                                                        | ✅     |
| APP-COMPONENTS-PROPS-009        | A className combining static utilities with dynamic `$variable` parts renders both: `container mx-auto` alongside `max-w-7xl px-4`                                                       | ✅     |
| APP-COMPONENTS-PROPS-010        | Complete component renders with all props                                                                                                                                                | ✅     |
| APP-COMPONENTS-PROPS-011        | Props resolve translation keys                                                                                                                                                           | ✅     |
| APP-COMPONENTS-PROPS-012        | Props resolve nested translation keys                                                                                                                                                    | ✅     |
| APP-COMPONENTS-PROPS-013        | Props resolve translation with fallback                                                                                                                                                  | ✅     |
| APP-COMPONENTS-PROPS-014        | Props work with both translations and variables                                                                                                                                          | ✅     |
| APP-COMPONENTS-PROPS-015        | A container drawn as `ul` or `ol` holding `li` containers renders an HTML list whose items hold their own content                                                                        | ✅     |
| APP-COMPONENTS-PROPS-016        | An `li` container that is not a direct child of a `ul` or `ol` container is refused at boot, naming its path                                                                             | ✅     |
| APP-COMPONENTS-PROPS-017        | A `ul` or `ol` container with a direct child that is not an `li` container is refused at boot, naming its path                                                                           | ✅     |
| APP-COMPONENTS-PROPS-018        | A `text` authored with empty content renders its element, empty, with every attribute it declares, whether or not it has an `id`                                                         | ✅     |
| APP-COMPONENTS-PROPS-019        | A `text` whose content is a reference resolving to nothing (an undeclared `$app.version`, an empty `$record` field) draws no element, unless it carries an `id`, a `role` or `aria-live` | ✅     |
| APP-COMPONENTS-PROPS-REGRESSION | User can complete full props workflow                                                                                                                                                    | ✅     |

### Lists and empty text (`-015` … `-019`)

- **Lists.** `container.element` takes `ul`, `ol` and `li`, so a strip of links or a set of steps is the HTML list a screen reader counts, not `div`s carrying `role: list`. The nesting is checked when the app is read: the direct children of a `ul` or `ol` container are `li` containers, and an `li` container sits only directly in a `ul` or `ol` one. A placement of a template whose root is an `li` container counts as an `li`. Data-bound lists stay the `list` component.
- **Empty text.** Two cases, told apart by what the author wrote. Content AUTHORED as an empty string, including a template variable the placement passes as `""`, is a slot a script or a `::before` fills: its element is drawn, empty, with its attributes. Content that is a REFERENCE resolving to nothing, such as `$app.version` in an app that declares none or a `$record` field left empty, draws no element, because an empty paragraph is still announced by a screen reader; an `id`, a `role` or `aria-live` keeps it, since something can still fill it. (`-019`)

### Implementation References

- `specs/pages/page-components/component-properties.spec.ts`
- `src/domain/models/app/components/children.ts`, `src/domain/models/app/components/reference.ts`, `src/domain/models/app/pages/components/props.ts`

---

## US-PAGES-PAGE-COMPONENTS-004: Component References

**As a** developer,
**I want to** reference components by name or ID,
**so that** I can reuse component definitions across pages and components.

### Configuration

```yaml
components:
  - name: hero-section
    type: container
    element: section
    children:
      - type: text
        element: h1
        content: '$title'

pages:
  - id: home
    name: home
    path: /
    components:
      - component: hero-section # Reference by name
        vars:
          title: Welcome Home
      - component: hero-section # Reference by name again (reused)
        vars:
          title: Welcome Again
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                                              | Status |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-COMPONENTS-REFERENCE-001          | The minimal reference shape (bare `component` shorthand with no `vars`) is accepted at build time and instantiates the template's own content                                                                                          | ✅     |
| APP-COMPONENTS-REFERENCE-002          | Looks up the matching component template by name and instantiates it with its own `vars`: `icon-badge` renders "New", `cta-button` renders "Click"                                                                                     | ✅     |
| APP-COMPONENTS-REFERENCE-003          | Kebab-case names matching `^[a-z][a-z0-9-]*$` render; PascalCase and snake_case names are rejected at build time                                                                                                                       | ✅     |
| APP-COMPONENTS-REFERENCE-004          | A reference whose name matches a template declared in the `components` array renders that template                                                                                                                                     | ✅     |
| APP-COMPONENTS-REFERENCE-005          | `vars` provides all the data needed for template substitution: name, role, and email each land in their own child element                                                                                                              | ✅     |
| APP-COMPONENTS-REFERENCE-006          | camelCase `vars` names substitute into content and className: `titleText` and `color` both resolve (the key pattern itself is not enforced at decode)                                                                                  | ✅     |
| APP-COMPONENTS-REFERENCE-007          | Primitive `vars` data types (string, number, and boolean) are substituted into the template as text content and class names                                                                                                            | ✅     |
| APP-COMPONENTS-REFERENCE-008          | The `icon-badge` reference renders with an orange background class, a users icon, and its French badge text                                                                                                                            | ✅     |
| APP-COMPONENTS-REFERENCE-009          | The `section-header` reference renders a centred header whose h2 carries the purple title and whose paragraph carries the French content                                                                                               | ✅     |
| APP-COMPONENTS-REFERENCE-010          | Substitution transforms the abstract template into a concrete rendered component: `alert-success` class, the message text, and no leftover `$` placeholders                                                                            | ✅     |
| APP-COMPONENTS-REFERENCE-011          | The same `team-member` template generates three different instances, each with its own photo, name, and position                                                                                                                       | ✅     |
| APP-COMPONENTS-REFERENCE-012          | Three references to one template maintain an identical class structure while varying data fills each instance                                                                                                                          | ✅     |
| APP-COMPONENTS-REFERENCE-013          | A template with no placeholders is placed with `$ref` alone, with no `vars` key, and renders as written                                                                                                                                | ✅     |
| APP-COMPONENTS-REFERENCE-014          | A `component:` placement naming no declared template is refused at boot, alone, with `vars` or with `variables`, naming the template                                                                                                   | ✅     |
| APP-COMPONENTS-REFERENCE-015          | A referenced container drawn as a landmark element (`nav`, `header`, `footer`, `aside`, `article`, `section`, `main`) keeps its own landmark role and is never announced as a group; a plain `div` container still groups its children | ✅     |
| APP-COMPONENTS-REFERENCE-REGRESSION   | User can complete full reference workflow                                                                                                                                                                                              | ✅     |
| APP-COMPONENTS-REFERENCE-REGRESSION-2 | An author who mistypes a template name placed with `component` is told at boot                                                                                                                                                         | ✅     |
| APP-COMPONENTS-REFERENCE-REGRESSION-3 | An author places landmark templates and each keeps its landmark role                                                                                                                                                                   | ⏳     |
| APP-COMPONENTS-REFERENCE-016          | A template declared `render: transparent` draws, when placed, exactly the HTML its tree draws written inline at the same position                                                                                                      | ✅     |
| APP-COMPONENTS-REFERENCE-017          | The root of a transparent placement carries no `data-component`, no `data-type` and no `component-<name>` test id, and keeps the test id its position gives it inline                                                                  | ✅     |
| APP-COMPONENTS-REFERENCE-018          | A transparent template placed twice at the top of a page draws the same markup as its two inline copies, while a named template placed twice keeps its numbered test ids                                                               | ✅     |
| APP-COMPONENTS-REFERENCE-019          | A template input of kind `json` fills a whole field of any shape, such as a table's `columns` or its `dataSource`, and the placed table draws those columns and rows                                                                   | ✅     |
| APP-COMPONENTS-REFERENCE-020          | An optional input the placement leaves out removes the field that names it, and a required input left out is refused at boot naming the page, the placement and the input                                                              | ✅     |
| APP-COMPONENTS-REFERENCE-021          | A value of the wrong shape for the field it fills is refused at boot, naming the page, the placement and the input                                                                                                                     | ✅     |
| APP-COMPONENTS-REFERENCE-022          | A `$t:` key and a `$query` token inside an input value resolve as they would written inline, and the query value stays limited to the values the page declares                                                                         | ✅     |
| APP-COMPONENTS-REFERENCE-023          | An input value that itself contains a `$name` is drawn as written and never substituted a second time                                                                                                                                  | ✅     |
| APP-COMPONENTS-REFERENCE-024          | A `json` input written inside a longer string, and an input named after a binding source (`record`, `query`, `app`), are refused at boot                                                                                               | ✅     |
| APP-COMPONENTS-REFERENCE-025          | A transparent placement whose `json` input keys are written in any order draws exactly the markup of its tree written inline                                                                                                           | ✅     |
| APP-COMPONENTS-REFERENCE-026          | An input named after any binding root a page resolves (`currentUser`, `session`, `design`, `env`, a relative date and the rest) is refused at boot, and a placeholder word such as `label` stays free                                  | ✅     |
| APP-COMPONENTS-REFERENCE-027          | A template places another template by name with its own `vars`, in the `component` and `$ref` forms, and the page draws both placements                                                                                                | ✅     |
| APP-COMPONENTS-REFERENCE-028          | A template that places itself, directly or through other templates, is refused at boot naming every template in the cycle                                                                                                              | ✅     |
| APP-COMPONENTS-REFERENCE-029          | An outer template's variables feed the `vars` of a placement inside it, so each placement of the outer template passes its own values down                                                                                             | ✅     |

### Transparent templates and structured inputs (`-016` … `-024`)

Two optional keys on a template make it a part an app can draw its own furniture from — an application shell, a grid, a tab strip — without a single attribute of difference from the same tree written inline.

```yaml
components:
  - name: console-grid
    type: table
    render: transparent # draws exactly what the inline tree draws
    rowActions: { display: menu } # the one decision the block makes
    inputs:
      label: { kind: text, required: true }
      dataSource: { kind: json, required: true }
      columns: { kind: json }
      pagination: { kind: json }
    props: { aria-label: $label }
    dataSource: $dataSource
    columns: $columns
    pagination: $pagination # removed when the placement leaves it out

pages:
  - name: users
    path: /users
    components:
      - component: console-grid
        vars:
          label: Users
          dataSource: { table: users }
          columns:
            - { field: email, label: Email }
```

- **`render: transparent`.** A placed template is normally named by its template: its root carries `data-component`, `data-type` and a `component-<name>` test id, and it loses the test id its position would give it. A transparent template carries none of them, and its root keeps every attribute the same tree takes inline — its positional test id, its role — so the rendered page is byte-identical to the inline one. A transparent template is furniture, not a part an author browses: the Design System pages do not list it. It stays a template for a design tool, so an edit made inside it there is still refused.
- **`inputs`.** A template that declares inputs may name one as the _whole_ value of any field, at any depth — a root field such as `columns`, `dataSource`, `panels` or `action`, a prop, an array element. A `json` input takes any JSON value. An optional input the placement leaves out removes that field; a required one left out, or a value of the wrong shape once placed, is refused at boot. A value is inserted as written and never scanned again: the `$t:` keys and binding tokens inside it are resolved by the page, exactly as if it had been written inline.
- **Scope.** Input values come from the config only. An input named like a binding source (`record`, `query`, `param`, `app`, `window`, `t`) would hide that source inside the template, so it is refused.

### Templates placing templates (`-027` … `-029`)

A template's children accept a placement of another template, in the same forms a page writes: `{ component: <name>, vars }`, `{ $ref: <name>, vars }`, `variables`, or the bare name.

```yaml
components:
  - name: nav-item
    type: link
    props: { href: $href }
    content: $label
  - name: site-header
    type: container
    element: nav
    children:
      - { component: nav-item, vars: { href: /pricing, label: Pricing } }
      - { $ref: nav-item, vars: { href: /docs, label: $docsLabel } }
```

A site header made of ten `nav-item` placements is written once, in the header's template, and every page places the header. A placement inside a template is the page's placement, read one level down.

- An inner placement's `vars` may read the outer template's variables (`label: $docsLabel`), so each placement of the outer template passes its own values down.
- A template that reaches itself through its placements, directly or through others, is refused when the app is read, naming the templates in the cycle (`menu → submenu → menu`).
- Out of scope: inheriting from a template or overriding parts of one.

### Implementation References

- `specs/pages/page-components/component-references.spec.ts`
- `src/domain/models/app/components/children.ts`, `src/domain/models/app/components/reference.ts`, `src/domain/models/app/components/component.ts` (`render`, `inputs`), `src/domain/models/app/pages/components/props.ts`
- Rendering: `-016` … `-018` are one branch where the renderer names an expanded reference (`component-renderer.tsx`, `section-renderer.tsx`, `component-utils.ts`). `-019` … `-024` substitute in `src/presentation/render/registry/component-resolution.ts`, and each placed node is decoded as a page component at boot

---

## US-PAGES-PAGE-COMPONENTS-005: Placement-independent rendering

**As a** developer composing pages from reusable components,
**I want to** a component to render the same whether I write it on the page, nest it inside a container, or declare it once in `components` and place it by reference,
**so that** a block I reuse — or install from the library — never renders empty because of where it sits.

### Overview

Several components read something the page resolves around them: a form bound to one record reads that record, a breadcrumb derived from the path reads the path, a data-bound list reads its rows, a table of contents reads the headings. Each reads the same thing wherever the component is placed: inline, nested in a container, or through a reference.

The regression places every page-reading component three times on one page — inline, nested and referenced — so a pass that forgets a placement is caught by the same test.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                                                                             | Status |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-COMPONENTS-PLACEMENT-001          | A form bound to one record pre-fills its fields when nested inside a container                                                                                                                                                                                        | ✅     |
| APP-COMPONENTS-PLACEMENT-002          | A form bound to one record pre-fills its fields when placed through a component reference                                                                                                                                                                             | ✅     |
| APP-COMPONENTS-PLACEMENT-003          | A breadcrumb derived from the path builds its trail when placed through a component reference                                                                                                                                                                         | ✅     |
| APP-COMPONENTS-PLACEMENT-REGRESSION   | Every component that reads the page renders the same inline, nested and through a reference                                                                                                                                                                           | ✅     |
| APP-COMPONENTS-PLACEMENT-004          | A data component placed through a reference shows only the rows of the signed-in user, as the same component written inline does                                                                                                                                      | ✅     |
| APP-COMPONENTS-PLACEMENT-005          | A create dialog placed through a reference opens on the fields of the form it names                                                                                                                                                                                   | ✅     |
| APP-COMPONENTS-PLACEMENT-006          | A page whose referenced dialog embeds a form the caller may not use answers 404                                                                                                                                                                                       | ✅     |
| APP-COMPONENTS-PLACEMENT-REGRESSION-2 | A signed-in reader uses blocks placed by reference exactly as blocks written inline                                                                                                                                                                                   | ✅     |
| APP-COMPONENTS-PLACEMENT-007          | A template placed in a card footer shows a record value passed through its vars as text                                                                                                                                                                               | ✅     |
| APP-COMPONENTS-PLACEMENT-008          | A template placed in an item header and a message footer shows a record value passed through its vars as text                                                                                                                                                         | ✅     |
| APP-COMPONENTS-PLACEMENT-009          | A component in a single-component slot shows a record value as text                                                                                                                                                                                                   | ✅     |
| APP-COMPONENTS-PLACEMENT-010          | A template gated on a role and placed in a card footer reaches only the readers that role admits                                                                                                                                                                      | ✅     |
| APP-COMPONENTS-PLACEMENT-011          | A component gated on a role and written inline in an item header reaches only the readers that role admits                                                                                                                                                            | ✅     |
| APP-COMPONENTS-PLACEMENT-012          | A component gated on what the caller may do reaches only the callers who may, in a card footer and in an item header                                                                                                                                                  | ✅     |
| APP-COMPONENTS-PLACEMENT-013          | Every declared slot of every component type withholds a gated component from the readers its gate excludes                                                                                                                                                            | ✅     |
| APP-COMPONENTS-PLACEMENT-014          | A component gated on a role in a gallery card, in its body or its hover overlay, reaches only the readers that role admits, in the HTML and in the gallery's properties                                                                                               | ✅     |
| APP-COMPONENTS-PLACEMENT-015          | A component gated on a role in a board card reaches only the readers that role admits, in the HTML and in the board's properties                                                                                                                                      | ✅     |
| APP-COMPONENTS-PLACEMENT-016          | A component gated on what the caller may do in a gallery card and in a board card reaches only the callers who may                                                                                                                                                    | ✅     |
| APP-COMPONENTS-PLACEMENT-017          | A component gated on a role inside a specimen is left out of the drawing and of the printed configuration for every reader the role excludes                                                                                                                          | ✅     |
| APP-COMPONENTS-PLACEMENT-018          | A data component placed in a card footer serves a reader the table refuses no field list, no select option and no row, as among children                                                                                                                              | ✅     |
| APP-COMPONENTS-PLACEMENT-019          | A table placed in a card footer with a filter on the current user shows the signed-in reader's own rows, as among children                                                                                                                                            | ✅     |
| APP-COMPONENTS-PLACEMENT-020          | A record drawer placed in a card footer or in a breakpoint shows a signed-out visitor no related section of a table they may not read                                                                                                                                 | ✅     |
| APP-COMPONENTS-PLACEMENT-021          | A record value that begins a link's address or an image's source is written only when it is a web address or a path on this site, as inside HTML content                                                                                                              | ✅     |
| APP-COMPONENTS-PLACEMENT-022          | A list bound to a table the reader may not read is served without the option labels of its select fields, among children and in a card footer                                                                                                                         | ✅     |
| APP-COMPONENTS-PLACEMENT-023          | An edit form bound to one record of a table the reader may not read leaves the page, with every field name and option label of the table, among children and in a card footer                                                                                         | ✅     |
| APP-COMPONENTS-PLACEMENT-024          | An edit form bound to one record of a table whose reader may update it but not read it leaves the page for her, as the records API answers her update as one of a record that does not exist                                                                          | ✅     |
| APP-COMPONENTS-PLACEMENT-025          | A map and a tree bound to a table the reader may not read leave the page, with every field name of the table, among children and in a card footer                                                                                                                     | ✅     |
| APP-COMPONENTS-PLACEMENT-026          | A list bound to a table the reader may not read leaves the page, with the field names its item template refers to                                                                                                                                                     | ✅     |
| APP-COMPONENTS-PLACEMENT-027          | A public form writing to a table its visitor may not read asks a signed-out visitor its questions, with the options of its choice questions, and files her answer                                                                                                     | ✅     |
| APP-COMPONENTS-PLACEMENT-028          | A component bound to a table the reader may not read leaves the page in the rows of a section and in a section bound to one record, as among children                                                                                                                 | ✅     |
| APP-COMPONENTS-PLACEMENT-029          | A component bound to a table the reader may not read leaves a specimen's drawing and the footer of a card placed in a gallery card's hover overlay, with everything of the table                                                                                      | ✅     |
| APP-COMPONENTS-PLACEMENT-030          | A record value that begins a badge's or a marker's link, an attachment's link or thumbnail, or an avatar's picture is written only when it is a web address or a path on this site                                                                                    | ✅     |
| APP-COMPONENTS-PLACEMENT-031          | A member who may read a table but not one of its fields is served no option label and no input of that field, in the rows of a section and in a section bound to one record                                                                                           | ✅     |
| APP-COMPONENTS-PLACEMENT-032          | A section drawing its own rows, placed in a card footer or a breakpoint of another section's row, is drawn for that row as among its children                                                                                                                         | ✅     |
| APP-COMPONENTS-PLACEMENT-033          | A template placed by reference in a board card draws in every card, its variables filled and the record values they carry taken from that card's record, as the same template does in a list row                                                                      | ✅     |
| APP-COMPONENTS-PLACEMENT-034          | A template placed by reference in a gallery card, in its body and in its hover overlay, draws in every card, its variables filled from that card's record                                                                                                             | ✅     |
| APP-COMPONENTS-PLACEMENT-035          | A reference in a board card or a gallery card to a template that does not exist is refused when the app is read, naming the missing template                                                                                                                          | ✅     |
| APP-COMPONENTS-PLACEMENT-036          | A template holding a data component, placed in a board card or a gallery card, is refused at validate and at start, naming where it is placed, the template, the data component and to place it on the page instead; placed on the page beside the board, it is drawn | ✅     |
| APP-COMPONENTS-PLACEMENT-037          | On a collection page, a badge's and a marker's link, and an attachment's link and image, written at the component's top level, take the record's value, as the same address under `props` does                                                                        | ✅     |
| APP-COMPONENTS-PLACEMENT-038          | On a collection page, a record value the address rule refuses leaves such a top-level link or image out, and the badge, the marker and the attachment are still drawn                                                                                                 | ✅     |
| APP-COMPONENTS-PLACEMENT-039          | Every data component placed anywhere in a card is refused by one `validate` run, each once, naming where it is placed: a template inside a container in a board card, a template or a data component in a gallery's hover overlay, and a template in a carousel card  | ✅     |

### Named slots (`-007` … `-013`)

Six component types hold components beside `children`, in named slots: a card's `action` and `footer`, an item's `media`, `header`, `actions` and `footer`, a dialog's and a sheet's `footer`, a message's `header` and `footer`, a sidebar's `header` and `footer`. `action` and `media` hold one component; the others hold a list, which may place a template. A component placed in a slot behaves exactly as the same component placed in `children`: a template is expanded with its `vars`, a record value reaching text is drawn as text, and a `visibility` gate (a role, what the caller may do, or any other gate) withholds the component from the page of every reader it excludes. `-013` reads the slots from the same table the renderer reads, so a slot added to a type later is covered by the same criterion.

References are expanded before the page is filtered for its reader and before a form named by `formRef` is expanded and checked, so a component placed by reference is judged as the same component written inline (`-004` … `-006`).

### Card templates, specimens, data in slots and record addresses (`-014` … `-021`)

A gallery's card (`galleryCard.children` and `galleryCard.hoverOverlay.children`), a board's card (`card.children`) and a specimen's `component` place components too. Every gate the page judges for the reader asking (a role, what the caller may do, signed in or not, and the others) is judged on the server before the card template is handed to the browser, so a component withheld from a reader is in neither the page nor the properties the gallery or board is drawn from; `visibility.record` alone is judged per card, against that card's record. A specimen prints the configuration of what it drew, so a withheld component is missing from both (`-014` … `-017`).

A data component placed in a slot reads its data exactly as among children: a reader the table refuses is served no field list, no select option and no row, a filter on the current user reads the signed-in reader, and a record drawer in a slot or a breakpoint draws no related section of a table the reader may not read (`-018` … `-020`). A list bound to a table the reader may not read is served without the option labels of its select fields (`-022`).

### A component bound to a table its reader may not read (`-023` … `-027`)

A component bound to a table its reader may not read either leaves the page or keeps only a shape that names nothing of the table: a grid keeps its empty frame and a figure its label, and every other bound component leaves the page with its properties, since they are built from the table's fields and the labels of their options. An edit form, a map, a tree and a list are among those that leave (`-023`, `-025`, `-026`), among children and in a slot alike; a list's item template goes with it, because the fields it names are the table's. An edit form needs a read: a reader the table refuses is offered none, even when her role may update the table, since the records API answers her update as one of a record that does not exist (`-024`). Inside a table she may read, an edit form offers a control only for a field she may write and names no field she may not read, and a form embedded on a page offers her only the fields she may read or write (`APP-PAGES-CRUD-072`, `APP-FORMS-342`).

A public form is not a view of its table. Its own rule decides who may answer it, so a visitor who may not read the table it writes to is still asked every question the author wrote, with the options of its choice questions (without them the question could not be answered), and nothing of a field the form does not ask (`-027`).

A record value that begins an address is held to one rule wherever the address is written: in HTML `content`, and in a link's `href` or an image's `src`, it is written only when it is a web address or a path on this site, and the address is left empty otherwise. A value placed after the author's own text (`/members/$record.slug`, `mailto:$record.email`) is filled as written (`-021`). The same rule holds for the address fields a component declares of its own: a badge's and a marker's link, an attachment's link and thumbnail, an avatar's picture, in the rows a section draws as on a page (`-030`).

### Rows, record-bound sections, specimens and card overlays (`-028` … `-032`)

The rows a section draws from its template, and a section bound to one record, are placements like any other. A component bound to a table its reader may not read leaves them as it leaves the page's children (`-028`); so does the component a specimen draws, and a chart in the footer of a card placed in a gallery card's hover overlay (`-029`). A chart placed straight in that overlay, or in a container's children there, is refused when the app is read (`-039`), as a board's card refuses it; one held in a named slot, a breakpoint or a specimen inside a card is not refused, and answers the read gate.

Field rules narrow a row as they narrow the page: a member who may read a table but not one of its fields gets no column of a board grouped by that field, no category of a chart drawn from it and no input for it in an edit form (`-031`). A section drawing its own rows, placed in a card footer or a breakpoint of another section's row, is filled for that row, as among the row's children (`-032`).

Which bound components keep a shape over a table their reader may not read: a grid its empty frame, a figure its label, a section its frame with no row, a choice control with no option, a record value and an avatar their empty state, a matrix and a graph only what she may read. Every other bound component leaves the page.

### Templates in cards, addresses at the top level (`-033` … `-038`)

A board's card (`card.children`) and a gallery's card (`galleryCard.children`, `galleryCard.hoverOverlay.children`) are lists of components like any other, so a template placed there by `$ref` or `component` is expanded on the server before the card is handed to the browser: its placement variables are filled, and a `$record.*` value they carry is filled from each card's own record, exactly as in a list row (`-033`, `-034`). What a card refuses is judged on the expanded tree: a reference to a template that does not exist is refused when the app is read (`-035`). A data component is refused wherever a card would place it, since a card draws only components bound to its own record: written inline, brought in by a template (`-036`), inside a container of the card, in a gallery's hover overlay or in a carousel's card (`-039`). Each refusal names the place, the template when there is one, the data component, and to place it on the page instead.

A collection page fills its record into the address options a component declares at its top level (a badge's and a marker's `href`, an attachment's `href` and `src`) as it fills them under `props`, and holds them to the same address rule as `-021` and `-030`: a web address or a path on this site is written, any other value leaves the address out, and the component is still drawn (`-037`, `-038`). A list row follows the same rule (`-030`).

### Implementation References

- `specs/pages/page-components/placement-independent-rendering.spec.ts`
- The page passes in `src/presentation/render/page/page-component-filters.tsx` and the data-source resolution in `src/presentation/render/resolve/`: references are expanded first, so that every later pass sees one tree whatever the placement.

---

## US-PAGES-PAGE-COMPONENTS-006: Component template slot

**As a** developer building a signed-in space of several pages,
**I want to** declare the app shell — the sidebar and the frame around the page — once as a component template with a slot,
**so that** each page places the shell and passes only its own components, instead of repeating the frame on every page.

### Configuration

```yaml
components:
  - name: varendouce-shell
    type: flex
    props: { className: 'min-h-screen flex flex-col lg:flex-row' }
    children:
      - type: sidebar
        groups:
          - label: Facturation
            items:
              - { label: Factures, href: /varendouce/factures, icon: file-text }
              - { label: Clients, href: /varendouce/clients, icon: users }
      - type: container
        element: main
        props: { className: 'flex-1 min-w-0 px-4 py-8' }
        children: $children # the slot

pages:
  - name: factures
    path: /varendouce/factures
    components:
      - component: varendouce-shell
        children:
          - { type: text, element: h1, content: Factures }
          - { component: stat-card, vars: { label: Encours, value: '12 480 €' } }
```

A template marks at most one of its nodes with `children: $children`. A placement — `component:` or `$ref:` — passes the page's components as `children`, and they are drawn there. They are read in the page's scope: the page's record, `$t:` keys and visibility rules apply, a reference among them expands like any other, and the template's `vars` never reach them. A slotted template placed without `children` draws its slot empty.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                        | Status |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-COMPONENTS-SLOT-001        | The same shell is drawn on every page, with each page's own components in its slot                                                                                               | ✅     |
| APP-COMPONENTS-SLOT-002        | The slotted components are read in the page's scope, so a page bound to a record shows that record inside the shell                                                              | ✅     |
| APP-COMPONENTS-SLOT-003        | A reference written among the slotted components expands like any reference on the page                                                                                          | ✅     |
| APP-COMPONENTS-SLOT-004        | The slot is drawn empty when a slotted template is placed without children                                                                                                       | ✅     |
| APP-COMPONENTS-SLOT-005        | A placement passing children to a template that has no slot is refused at boot, in both forms                                                                                    | ✅     |
| APP-COMPONENTS-SLOT-006        | A template that declares two slots is refused at boot                                                                                                                            | ✅     |
| APP-COMPONENTS-SLOT-007        | A placement that fills a slot through a value named children is refused at boot                                                                                                  | ✅     |
| APP-COMPONENTS-SLOT-008        | The sidebar shell block installs from the library and fills its main region with the page's components                                                                           | ✅     |
| APP-COMPONENTS-SLOT-REGRESSION | A developer declares the app shell once and every page of the space places it with its own content                                                                               | ✅     |
| APP-COMPONENTS-SLOT-009        | A template declares named slots beside its default slot, and a placement fills each one from `slots.<name>`                                                                      | ✅     |
| APP-COMPONENTS-SLOT-010        | A placement filling a slot its template does not declare is refused at boot, naming the slot                                                                                     | ✅     |
| APP-COMPONENTS-SLOT-011        | The template's inputs never reach the components of a named slot, which are read in the page's scope                                                                             | ✅     |
| APP-COMPONENTS-SLOT-012        | A button in a named slot starts its automation for whoever the page shows it to, and answers anyone else as for an automation that does not exist                                | ✅     |
| APP-COMPONENTS-SLOT-014        | A button passed to the default slot starts its automation for whoever the template draws that slot for, and answers anyone else as for an automation that does not exist         | ✅     |
| APP-COMPONENTS-SLOT-015        | A button in the footer of a card passed to a named slot starts its automation for whoever the page shows it to, and answers anyone else as for an automation that does not exist | ✅     |

A slot may not sit inside a template node that binds rows (`dataSource`, `contentFrom`) or repeats (`repeat`) — the page's components would then read each row instead of the page — and that refusal is pinned by unit test.

### Named slots (`-009` … `-011`)

A shell has more than one region a page fills: the breadcrumb trail in its header as well as the body in its main region. A template declares each extra region as an input of kind `slot` and marks it with `children: $slots.<name>`; `$children` stays the default slot. A placement fills it with `slots`:

```yaml
components:
  - name: varendouce-shell
    type: flex
    inputs:
      trail: { kind: slot }
    children:
      - type: container
        element: header
        children: $slots.trail
      - type: container
        element: main
        children: $children

pages:
  - name: facture
    path: /varendouce/factures/:id
    components:
      - component: varendouce-shell
        slots:
          trail:
            - { type: text, content: Factures }
        children:
          - { type: text, element: h1, content: Facture }
```

A named slot follows every rule of `$children`: it is marked once, filled after the template's inputs are substituted, read in the page's scope, and drawn empty when the placement leaves it out. A slot the template does not declare is refused. The components a placement passes to any slot are the page's own, so a design tool shows them as page nodes it may edit, while the template around them stays locked.

### What a named slot holds is on the page (`-012`)

What the app asks about a page (may this reader press that button, does a page hold a search or an assistant, which page fills that form, may this page be kept in cache) is asked of the page as it is drawn. A component passed to a named slot counts exactly as one passed to `$children`, at any depth, and no more than that: a component the page withholds from a reader, by its own `visibility` or by that of a component around it, is not there for her.

`-012` holds both halves for a press. The other questions go through the same walk, so they are held by its unit tests, one placement in a named slot for each, and take no E2E of their own.

The template has its say too (`-014`): when it hides the region holding a slot, whatever the page passed there is not on the page for that reader. And a component passed to a slot keeps its own places, a card's footer for one (`-015`).

### Implementation References

- `specs/pages/page-components/component-template-slot.spec.ts`
- `src/domain/models/app/components/children.ts` (`ComponentSlotSchema`), `src/domain/models/app/components/reference.ts` (a reference's `children`), `src/domain/models/app/pages/component-slot-validation.ts`
- Rendering: the reference expansion in `src/presentation/render/resolve/component-reference-expansion.ts` substitutes the template's `vars` first, then puts the placement's `children` in place of `$children`, unsubstituted — so every page pass sees them as page components.

---

## Comprehensive Component Configuration Reference

The following YAML block demonstrates the full range of component configuration options across all module schemas. This serves as the canonical reference for component template features.

```yaml
components:
  - name: task-search
    type: search-input
    publishes: { bindTo: task-filter, param: q }
    placeholder: Search tasks...
  - name: task-status-facet
    type: select
    props: { id: status-facet, label: Status }
    options: [{ value: active, label: Active }, { value: blocked, label: Blocked }]
    publishes: { bindTo: task-filter, field: status, operator: eq }
  - name: task-filter-bar
    type: filter-bar
    publishes: { bindTo: task-filter }
    fieldsFrom: { table: tasks }
  - name: task-table
    type: table
    dataSource:
      table: tasks
      mode: list
      bindTo: task-filter
      sharedFilter: {}
      filter:
        - field: status
          operator: eq
          value: active
      sort:
        - field: created_at
          direction: desc
      pagination:
        pageSize: 25
        style: numbered
    columns:
      - field: name
        label: Task Name
        width: 250
        cellStyle:
          - when:
              eq: high
            className: font-bold text-red-600
      - field: status
        label: Status
        width: 120
      - type: actions
        actions:
          - label: Edit
            icon: pencil
            action:
              type: navigate
              path: /tasks/$id/edit
              onSuccess:
                toast:
                  message: Opened
                  variant: info
              onError:
                toast:
                  message: Failed
                  variant: error
    selection:
      mode: multiple
      showCheckboxes: true
    pagination:
      pageSize: 25
      position: bottom
      serverSide: true
    summary:
      - field: revenue
        function: sum
        label: Total revenue
    bulkActions:
      - label: Archive
        icon: archive
        confirm: Archive selected tasks?
        action:
          type: crud
          operation: update
          table: tasks
          data:
            status: archived
          confirm: true
          confirmMessage: Archive selected tasks?
          onSuccess:
            toast:
              message: Tasks archived
              variant: success
              duration: 3000
          onError:
            toast:
              message: Archive failed
              variant: error
              duration: 5000
    rowHeight: short
    rowColorField: priority
    striped: true
    bordered: true
    emptyMessage: No tasks found
    noMatchMessage: No tasks match your search
    showRowNumbers: true
    onRowClick:
      type: navigate
      path: /tasks/$id
      onSuccess:
        toast:
          message: Row opened
          variant: info
      onError:
        toast:
          message: Failed to open
          variant: error
    autoSave:
      saveMode: auto
      saveIndicatorPosition: toolbar
    responsive:
      mobile:
        props:
          className: p-2
      sm:
        props:
          className: p-3
      md:
        props:
          className: p-4
      lg:
        props:
          className: p-6
      xl:
        props:
          className: p-8
      2xl:
        props:
          className: p-10
    visibility:
      when: authenticated
      roles:
        - admin
        - editor
      condition:
        field: isActive
        operator: eq
        value: 'true'
    i18n:
      en:
        content: Task List
      fr:
        content: Liste des tâches
    props:
      className: shadow-lg rounded-lg

  # Row-expand grid — `rowExpand` and `onRowClick` are mutually exclusive
  # (a row has one click), so the inline record panel gets its own template.
  - name: task-table-expandable
    type: table
    dataSource:
      table: tasks
    rowExpand:
      fields:
        - description
      canEdit: true
      title: Task detail

  # Presentational card — the home of `interactions` (hover / entrance / scroll / click)
  - name: task-card
    type: card
    interactions:
      hover:
        scale: 1.02
        transform: translateY(-2px)
        opacity: 0.95
        backgroundColor: '#f8fafc'
        color: '#1e293b'
        borderColor: '#3b82f6'
        shadow: lg
        duration: 200ms
        easing: ease-out
      entrance:
        animation: fadeIn
        duration: 300ms
        delay: 100ms
        stagger: 50ms
      scroll:
        animation: fadeInUp
        threshold: 0.2
        once: true
      click:
        animation: pulse

  - name: create-task-button
    type: button
    content: $tableTitle
    label: Create Task
    variant: default
    size: default
    action:
      type: crud
      operation: create
      table: tasks
      data:
        status: draft
      confirm: true
      confirmMessage: Create a new task?
      onSuccess:
        toast:
          message: Task created
          variant: success
          duration: 3000
      onError:
        toast:
          message: Failed to create task
          variant: error
          duration: 5000

  - name: task-breadcrumb
    type: breadcrumb
    separator: /
    breadcrumbItems:
      - label: Home
        href: /
        icon: home
      - label: Tasks
        href: /tasks

  - name: revenue-chart
    type: chart
    dataSource:
      table: revenue
    chartType: bar
    xAxis:
      field: date
      label: Date
      format: date
      scale: linear
      gridLines: true
    yAxis:
      field: amount
      label: Revenue ($)
      format: currency
    series:
      - field: revenue
        label: Revenue
        color: blue
      - field: profit
        label: Profit
        color: green
        stack: totals
    legend:
      position: bottom
      visible: true
    chartAggregate:
      function: sum
      groupBy: date
    tooltip:
      format: currency
    emptyState:
      role: region
      name: Revenue chart
      title: No revenue recorded yet

  # An edit form as a reusable template: it edits the task the page shows.
  # Conditional fields, field groups and a multi-step layout belong to a form
  # that takes something in — a top-level `forms[]` entry placed with
  # `formRef`, as the `payment-card` wrapper below does.
  - name: task-form
    type: form
    dataSource:
      table: tasks
      mode: single
    layout: single-column
    fields:
      - field: name
        label: Task Name
        control: text
      - field: description
        label: Description
        control: textarea
      - field: priority
        label: Priority
        control: select
        options:
          - value: high
            label: High
          - value: low
            label: Low
      - field: due_date
        label: Due Date
    action:
      type: crud
      operation: update
      table: tasks

  # Reusable wrapper component that places a top-level form inside a
  # container. The `checkout` form declares its own conditional fields
  # (`forms[].fields[].visibleWhen` / `requiredWhen` / `disabledWhen`); the
  # wrapper only places it with `formRef`.
  - name: payment-card
    type: container
    element: section
    children:
      - type: form
        formRef: checkout

  - name: project-gallery
    type: gallery
    dataSource:
      table: projects
    layout: grid
    gridColumns:
      mobile: 1
      md: 2
      lg: 3
    galleryCard:
      coverImage: cover_image
      aspectRatio: '16/9'
      children:
        - type: text
          content: '$name'
        - type: text
          content: '$summary'
      onClick:
        type: navigate
        path: /projects/$id
        onSuccess:
          toast:
            message: Opened
            variant: info
        onError:
          toast:
            message: Failed
            variant: error
    emptyMessage: No projects yet

  - name: task-board
    type: kanban
    dataSource:
      table: tasks
    kanbanGroupBy:
      field: status
    colorField: priority
    emptyColumnMessage: Nothing here yet
    card:
      children:
        - type: text
          content: '$name'
      onClick:
        type: navigate
        path: /tasks/$id
        onSuccess:
          toast:
            message: Opened
            variant: info
            duration: 1000
        onError:
          toast:
            message: Cannot open
            variant: error
            duration: 3000
    drag:
      enabled: true

  - name: revenue-kpi
    type: kpi
    dataSource:
      table: revenue
    label: Revenue
    icon: trending-up
    kpiAggregate:
      function: sum
      field: amount
    kpiFormat:
      type: currency
    sparkline:
      field: daily_revenue
      groupBy: created_at
      interval: day
      days: 30
    trend:
      comparisonPeriod: previousMonth
      direction: up
      changePercent: 12.5
      color: green
    thresholds:
      - value: 1000000
        color: green
      - value: 500000
        color: yellow
      - value: 0
        color: red

  - name: events-calendar
    type: event-calendar
    dataSource:
      table: events
    defaultView: month
    dateField: start_date
    endDateField: end_date
    labelField: title
    colorField: category_color
    calendarEvent:
      onEventClick:
        type: navigate
        path: /events/$id
        onSuccess:
          toast:
            message: Event opened
            variant: info
        onError:
          toast:
            message: Failed to open event
            variant: error
    calendarInteraction:
      showCurrentTimeIndicator: true
      onDateClick:
        type: crud
        operation: create
        table: events
        onSuccess:
          toast:
            message: Event created
            variant: success
        onError:
          toast:
            message: Failed to create event
            variant: error

  - name: activity-list
    type: list
    dataSource:
      table: activities
    listDisplay:
      itemTemplate:
        title: name
        subtitle: description
        image: avatar_url
        badge: kind
        metadata:
          - field: created_at
            format: relative
      emptyMessage: No activity yet
      loadMore: button
      divider: true
      maxItems: 50

  - name: activity-timeline
    type: timeline
    props:
      className: max-w-2xl

  - name: task-menubar
    type: menubar
    menus:
      - label: row-actions
        items:
          - label: Edit
            icon: pencil
            shortcut: Ctrl+E
            action:
              type: navigate
              path: /tasks/$id/edit
              onSuccess:
                toast:
                  message: Navigated
                  variant: info
              onError:
                toast:
                  message: Navigation failed
                  variant: error
          - label: Delete
            variant: destructive
            action:
              type: crud
              operation: delete
              table: tasks

  - name: task-context-menu
    type: context-menu
    menuItems:
      - label: Edit
        icon: pencil
        action:
          type: navigate
          path: /edit
          onSuccess:
            toast:
              message: Opened editor
              variant: success
          onError:
            toast:
              message: Failed to open
              variant: error
      - label: Delete
        icon: trash
        action:
          type: crud
          operation: delete
          table: tasks

  - name: main-nav
    type: navigation-menu
    openOnHover: true
    navItems:
      - label: Dashboard
        href: /dashboard
        icon: home
      - label: Settings
        href: /settings
        badge:
          text: New
          variant: secondary
        children:
          - label: Profile
            href: /settings/profile
          - label: Security
            href: /settings/security

  - name: urgent-badge
    type: badge
    content: Urgent
    badgeVariant: destructive
    status: online
    pulse: true

  - name: file-uploader
    type: file-upload
    accept: image/*
    maxFiles: 5
    maxFileSize: 5242880
    dropZone: true
    uploadAction:
      type: crud
      operation: create
      table: attachments
      onSuccess:
        toast:
          message: File uploaded
          variant: success
      onError:
        toast:
          message: Upload failed
          variant: error

  - name: sortable-items
    type: reorderable-list
    reorderable: true
    children:
      - type: text
        content: '$label'
    onReorder:
      type: toast
      message: Order saved
      variant: success

  - name: quantity-input
    type: number-input
    min: 0
    max: 100
    step: 1
    showStepper: true

  - name: meeting-time
    type: time-picker
    timeFormat: 24h
    minuteStep: 15

  - name: custom-widget
    type: customHTML
    content: <div class="custom">Custom content</div>

  - name: chat-assistant
    type: ai-chat
    agent: support-assistant
    placeholder: Ask a question...
    chatHeight: 400
    showHistory: true
    allowAttachments: true
```

---

## Action Handler Reference

Every interactive component carries `onSuccess` / `onError` response handlers. Beyond a `toast`, a handler may declare a `type: successPage` with an `actions:` list of follow-up buttons (`reset` and/or `navigate`). The block below is the canonical reference for the `onSuccess.actions` / `onError.actions` shape across every component handler — at the top level, nested inside a component's `children`, and inside a page's `components`.

```yaml
components:
  - name: top-form-action
    type: form
    action:
      type: crud
      operation: update
      table: tasks
      onSuccess:
        type: successPage
        title: Succeeded
        actions:
          - { label: Continue, action: reset }
          - { label: Go home, action: navigate, url: / }
      onError:
        type: successPage
        title: Failed
        actions:
          - { label: Continue, action: reset }
          - { label: Go home, action: navigate, url: / }
  - name: top-autosave-grid
    type: table
    autoSave:
      saveMode: auto
  - name: top-bulk-grid
    type: table
    bulkActions:
      - label: Update selected
        action:
          type: crud
          operation: update
          table: tasks
          onSuccess:
            type: successPage
            title: Succeeded
            actions:
              - { label: Continue, action: reset }
              - { label: Go home, action: navigate, url: / }
          onError:
            type: successPage
            title: Failed
            actions:
              - { label: Continue, action: reset }
              - { label: Go home, action: navigate, url: / }
  - name: top-calendar-event
    type: event-calendar
    calendarEvent:
      onEventClick:
        type: crud
        operation: update
        table: tasks
        onSuccess:
          type: successPage
          title: Succeeded
          actions:
            - { label: Continue, action: reset }
            - { label: Go home, action: navigate, url: / }
        onError:
          type: successPage
          title: Failed
          actions:
            - { label: Continue, action: reset }
            - { label: Go home, action: navigate, url: / }
  - name: top-calendar-interact
    type: event-calendar
    calendarInteraction:
      onDateClick:
        type: crud
        operation: update
        table: tasks
        onSuccess:
          type: successPage
          title: Succeeded
          actions:
            - { label: Continue, action: reset }
            - { label: Go home, action: navigate, url: / }
        onError:
          type: successPage
          title: Failed
          actions:
            - { label: Continue, action: reset }
            - { label: Go home, action: navigate, url: / }
  - name: top-column-action-grid
    type: table
    columns:
      - type: actions
        actions:
          - label: Update
            action:
              type: crud
              operation: update
              table: tasks
              onSuccess:
                type: successPage
                title: Succeeded
                actions:
                  - { label: Continue, action: reset }
                  - { label: Go home, action: navigate, url: / }
              onError:
                type: successPage
                title: Failed
                actions:
                  - { label: Continue, action: reset }
                  - { label: Go home, action: navigate, url: / }
  - name: top-kanban-drag
    type: kanban
    drag:
  - name: top-gallery
    type: gallery
    galleryCard:
      onClick:
        type: navigate
        path: /tasks/$record.id
        onSuccess:
          type: successPage
          title: Succeeded
          actions:
            - { label: Continue, action: reset }
            - { label: Go home, action: navigate, url: / }
        onError:
          type: successPage
          title: Failed
          actions:
            - { label: Continue, action: reset }
            - { label: Go home, action: navigate, url: / }
  - name: top-menu-list
    type: context-menu
    menuItems:
      - action:
          type: crud
          operation: update
          table: tasks
          onSuccess:
            type: successPage
            title: Succeeded
            actions:
              - { label: Continue, action: reset }
              - { label: Go home, action: navigate, url: / }
          onError:
            type: successPage
            title: Failed
            actions:
              - { label: Continue, action: reset }
              - { label: Go home, action: navigate, url: / }
  - name: top-menu-bar
    type: menubar
    menus:
      - label: Row actions
        items:
          - action:
              type: crud
              operation: update
              table: tasks
              onSuccess:
                type: successPage
                title: Succeeded
                actions:
                  - { label: Continue, action: reset }
                  - { label: Go home, action: navigate, url: / }
              onError:
                type: successPage
                title: Failed
                actions:
                  - { label: Continue, action: reset }
                  - { label: Go home, action: navigate, url: / }
  - name: top-reorderable
    type: reorderable-list
    onReorder:
      type: toast
      message: Order saved
      variant: success
  - name: top-row-click-grid
    type: table
    onRowClick:
      type: navigate
      path: /tasks/$id
      onSuccess:
        type: successPage
        title: Succeeded
        actions:
          - { label: Continue, action: reset }
          - { label: Go home, action: navigate, url: / }
      onError:
        type: successPage
        title: Failed
        actions:
          - { label: Continue, action: reset }
          - { label: Go home, action: navigate, url: / }
  - name: top-uploader
    type: file-upload
    uploadAction:
      type: crud
      operation: update
      table: tasks
      onSuccess:
        type: successPage
        title: Succeeded
        actions:
          - { label: Continue, action: reset }
          - { label: Go home, action: navigate, url: / }
      onError:
        type: successPage
        title: Failed
        actions:
          - { label: Continue, action: reset }
          - { label: Go home, action: navigate, url: / }
  - name: nested-handlers
    type: container
    children:
      # child-form-action
      - type: form
        action:
          type: crud
          operation: update
          table: tasks
          onSuccess:
            type: successPage
            title: Succeeded
            actions:
              - { label: Continue, action: reset }
              - { label: Go home, action: navigate, url: / }
          onError:
            type: successPage
            title: Failed
            actions:
              - { label: Continue, action: reset }
              - { label: Go home, action: navigate, url: / }
      # child-autosave-grid
      - type: table
        autoSave:
          saveMode: auto
      # child-bulk-grid
      - type: table
        bulkActions:
          - label: Update selected
            action:
              type: crud
              operation: update
              table: tasks
              onSuccess:
                type: successPage
                title: Succeeded
                actions:
                  - { label: Continue, action: reset }
                  - { label: Go home, action: navigate, url: / }
              onError:
                type: successPage
                title: Failed
                actions:
                  - { label: Continue, action: reset }
                  - { label: Go home, action: navigate, url: / }
      # child-calendar-event
      - type: event-calendar
        calendarEvent:
          onEventClick:
            type: crud
            operation: update
            table: tasks
            onSuccess:
              type: successPage
              title: Succeeded
              actions:
                - { label: Continue, action: reset }
                - { label: Go home, action: navigate, url: / }
            onError:
              type: successPage
              title: Failed
              actions:
                - { label: Continue, action: reset }
                - { label: Go home, action: navigate, url: / }
      # child-calendar-interact
      - type: event-calendar
        calendarInteraction:
          onDateClick:
            type: crud
            operation: update
            table: tasks
            onSuccess:
              type: successPage
              title: Succeeded
              actions:
                - { label: Continue, action: reset }
                - { label: Go home, action: navigate, url: / }
            onError:
              type: successPage
              title: Failed
              actions:
                - { label: Continue, action: reset }
                - { label: Go home, action: navigate, url: / }
      # child-column-action-grid
      - type: table
        columns:
          - type: actions
            actions:
              - label: Update
                action:
                  type: crud
                  operation: update
                  table: tasks
                  onSuccess:
                    type: successPage
                    title: Succeeded
                    actions:
                      - { label: Continue, action: reset }
                      - { label: Go home, action: navigate, url: / }
                  onError:
                    type: successPage
                    title: Failed
                    actions:
                      - { label: Continue, action: reset }
                      - { label: Go home, action: navigate, url: / }
      # child-kanban-drag
      - type: kanban
        drag:
      # child-gallery
      - type: gallery
        galleryCard:
          onClick:
            type: navigate
            path: /tasks/$record.id
            onSuccess:
              type: successPage
              title: Succeeded
              actions:
                - { label: Continue, action: reset }
                - { label: Go home, action: navigate, url: / }
            onError:
              type: successPage
              title: Failed
              actions:
                - { label: Continue, action: reset }
                - { label: Go home, action: navigate, url: / }
      # child-menu-list
      - type: context-menu
        menuItems:
          - action:
              type: crud
              operation: update
              table: tasks
              onSuccess:
                type: successPage
                title: Succeeded
                actions:
                  - { label: Continue, action: reset }
                  - { label: Go home, action: navigate, url: / }
              onError:
                type: successPage
                title: Failed
                actions:
                  - { label: Continue, action: reset }
                  - { label: Go home, action: navigate, url: / }
      # child-menu-bar
      - type: menubar
        menus:
          - label: Row actions
            items:
              - action:
                  type: crud
                  operation: update
                  table: tasks
                  onSuccess:
                    type: successPage
                    title: Succeeded
                    actions:
                      - { label: Continue, action: reset }
                      - { label: Go home, action: navigate, url: / }
                  onError:
                    type: successPage
                    title: Failed
                    actions:
                      - { label: Continue, action: reset }
                      - { label: Go home, action: navigate, url: / }
      # child-reorderable
      - type: reorderable-list
        onReorder:
          type: toast
          message: Order saved
          variant: success
      # child-row-click-grid
      - type: table
        onRowClick:
          type: navigate
          path: /tasks/$id
          onSuccess:
            type: successPage
            title: Succeeded
            actions:
              - { label: Continue, action: reset }
              - { label: Go home, action: navigate, url: / }
          onError:
            type: successPage
            title: Failed
            actions:
              - { label: Continue, action: reset }
              - { label: Go home, action: navigate, url: / }
      # child-uploader
      - type: file-upload
        uploadAction:
          type: crud
          operation: update
          table: tasks
          onSuccess:
            type: successPage
            title: Succeeded
            actions:
              - { label: Continue, action: reset }
              - { label: Go home, action: navigate, url: / }
          onError:
            type: successPage
            title: Failed
            actions:
              - { label: Continue, action: reset }
              - { label: Go home, action: navigate, url: / }
pages:
  - name: action-handlers-page
    path: /reference/action-handlers
    components:
      # page-form-action
      - type: form
        action:
          type: crud
          operation: update
          table: tasks
          onSuccess:
            type: successPage
            title: Succeeded
            actions:
              - { label: Continue, action: reset }
              - { label: Go home, action: navigate, url: / }
          onError:
            type: successPage
            title: Failed
            actions:
              - { label: Continue, action: reset }
              - { label: Go home, action: navigate, url: / }
      # page-autosave-grid
      - type: table
        autoSave:
          saveMode: auto
      # page-bulk-grid
      - type: table
        bulkActions:
          - label: Update selected
            action:
              type: crud
              operation: update
              table: tasks
              onSuccess:
                type: successPage
                title: Succeeded
                actions:
                  - { label: Continue, action: reset }
                  - { label: Go home, action: navigate, url: / }
              onError:
                type: successPage
                title: Failed
                actions:
                  - { label: Continue, action: reset }
                  - { label: Go home, action: navigate, url: / }
      # page-calendar-event
      - type: event-calendar
        calendarEvent:
          onEventClick:
            type: crud
            operation: update
            table: tasks
            onSuccess:
              type: successPage
              title: Succeeded
              actions:
                - { label: Continue, action: reset }
                - { label: Go home, action: navigate, url: / }
            onError:
              type: successPage
              title: Failed
              actions:
                - { label: Continue, action: reset }
                - { label: Go home, action: navigate, url: / }
      # page-calendar-interact
      - type: event-calendar
        calendarInteraction:
          onDateClick:
            type: crud
            operation: update
            table: tasks
            onSuccess:
              type: successPage
              title: Succeeded
              actions:
                - { label: Continue, action: reset }
                - { label: Go home, action: navigate, url: / }
            onError:
              type: successPage
              title: Failed
              actions:
                - { label: Continue, action: reset }
                - { label: Go home, action: navigate, url: / }
      # page-column-action-grid
      - type: table
        columns:
          - type: actions
            actions:
              - label: Update
                action:
                  type: crud
                  operation: update
                  table: tasks
                  onSuccess:
                    type: successPage
                    title: Succeeded
                    actions:
                      - { label: Continue, action: reset }
                      - { label: Go home, action: navigate, url: / }
                  onError:
                    type: successPage
                    title: Failed
                    actions:
                      - { label: Continue, action: reset }
                      - { label: Go home, action: navigate, url: / }
      # page-kanban-drag
      - type: kanban
        drag:
      # page-gallery
      - type: gallery
        galleryCard:
          onClick:
            type: navigate
            path: /tasks/$record.id
            onSuccess:
              type: successPage
              title: Succeeded
              actions:
                - { label: Continue, action: reset }
                - { label: Go home, action: navigate, url: / }
            onError:
              type: successPage
              title: Failed
              actions:
                - { label: Continue, action: reset }
                - { label: Go home, action: navigate, url: / }
      # page-menu-list
      - type: context-menu
        menuItems:
          - action:
              type: crud
              operation: update
              table: tasks
              onSuccess:
                type: successPage
                title: Succeeded
                actions:
                  - { label: Continue, action: reset }
                  - { label: Go home, action: navigate, url: / }
              onError:
                type: successPage
                title: Failed
                actions:
                  - { label: Continue, action: reset }
                  - { label: Go home, action: navigate, url: / }
      # page-menu-bar
      - type: menubar
        menus:
          - label: Row actions
            items:
              - action:
                  type: crud
                  operation: update
                  table: tasks
                  onSuccess:
                    type: successPage
                    title: Succeeded
                    actions:
                      - { label: Continue, action: reset }
                      - { label: Go home, action: navigate, url: / }
                  onError:
                    type: successPage
                    title: Failed
                    actions:
                      - { label: Continue, action: reset }
                      - { label: Go home, action: navigate, url: / }
      # page-reorderable
      - type: reorderable-list
        onReorder:
          type: toast
          message: Order saved
          variant: success
      # page-row-click-grid
      - type: table
        onRowClick:
          type: navigate
          path: /tasks/$id
          onSuccess:
            type: successPage
            title: Succeeded
            actions:
              - { label: Continue, action: reset }
              - { label: Go home, action: navigate, url: / }
          onError:
            type: successPage
            title: Failed
            actions:
              - { label: Continue, action: reset }
              - { label: Go home, action: navigate, url: / }
      # page-uploader
      - type: file-upload
        uploadAction:
          type: crud
          operation: update
          table: tasks
          onSuccess:
            type: successPage
            title: Succeeded
            actions:
              - { label: Continue, action: reset }
              - { label: Go home, action: navigate, url: / }
          onError:
            type: successPage
            title: Failed
            actions:
              - { label: Continue, action: reset }
              - { label: Go home, action: navigate, url: / }
```

---

## Regression Tests

| Spec ID                                   | Workflow                                                                   | Status |
| ----------------------------------------- | -------------------------------------------------------------------------- | ------ |
| `APP-COMPONENTS-CHILDREN-LANG-REGRESSION` | Children hierarchy renders correctly and language switcher works with i18n | ✅     |
| `APP-COMPONENTS-DEFINE-VARS-REGRESSION`   | Developer defines reusable components and substitutes variables            | ✅     |
| `APP-COMPONENTS-PROPS-REGRESSION`         | Component props pass to rendered elements                                  | ✅     |
| `APP-COMPONENTS-REFERENCE-REGRESSION`     | Component references resolve and render correctly                          | ✅     |
| `APP-COMPONENTS-SLOT-REGRESSION`          | The app shell is declared once and every page fills its slot               | ✅     |

---

## Coverage Summary

| User Story                   | Title                                       | Spec Count | Status   |
| ---------------------------- | ------------------------------------------- | ---------- | -------- |
| US-PAGES-PAGE-COMPONENTS-001 | Component Children & Language Switcher      | 21         | Complete |
| US-PAGES-PAGE-COMPONENTS-002 | Reusable Components & Variable Substitution | 25         | Complete |
| US-PAGES-PAGE-COMPONENTS-003 | Component Properties                        | 19         | Complete |
| US-PAGES-PAGE-COMPONENTS-004 | Component References                        | 29         | Complete |
| US-PAGES-PAGE-COMPONENTS-005 | Placement-independent rendering             | 39         | Complete |
| US-PAGES-PAGE-COMPONENTS-006 | Component template slot                     | 14         | Complete |
| **Total**                    |                                             | **147**    |          |
