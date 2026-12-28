# Component Types by Category

> Every component type a page can use, grouped by category, with the old type names that are refused and the name that replaced each.

Use when the person asks: "what blocks can I put on a page", "is there a date picker", "my old divider is refused now", "which component shows a chart".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: home
    path: /
    components:
      - { type: text, element: h1, content: Riverside Studio } # Content
      - { type: separator } # Structural; once called divider
      - { type: calendar, name: visit_day } # Form controls: a month to pick a day
      - { type: badge, content: Open on Saturdays } # Interactive
```

## Constraints on the categories

- Interactive: `alert`, `badge`, `button`, `button-group`, `consent-choice`, `link`, `theme-toggle`.
- Form controls: `calendar`, `checkbox`, `code-editor`, `combobox`, `date-picker`, `date-range-picker`, `field`, `input`, `input-group`, `input-otp`, `label`, `native-select`, `radio-group`, `record-picker`, `rich-text-editor`, `select`, `slider`, `switch`, `textarea`, `toggle`, `toggle-group`.
- Data: `carousel`, `chart`, `event-calendar`, `filter-bar`, `form`, `gallery`, `graph`, `kanban`, `kpi`, `list`, `matrix`, `questionnaire`, `table`.
- Layout: `aspect-ratio`, `card`, `container`, `flex`, `grid`, `message-scroller`, `resizable`, `sidebar`.
- Content: `attachment`, `audio`, `code`, `icon`, `iframe`, `image`, `kbd`, `qr-code`, `search-input`, `text`, `toc`, `video`.
- Display: `accordion`, `avatar`, `bubble`, `collapsible`, `description-list`, `empty`, `item`, `marker`, `marquee`, `message`, `record-field`, `scroll-area`, `swatch`, `tabs`, `timeline`.
- Navigation: `breadcrumb`, `command`, `context-menu`, `dropdown-menu`, `menubar`, `navigation-menu`, `pagination`.
- Overlays: `alert-dialog`, `dialog`, `drawer`, `hover-card`, `popover`, `sheet`, `toast`, `tooltip`.
- Feedback: `progress`, `skeleton`, `spinner`. Structural: `separator`, `spacer`. AI: `ai-chat`. Custom: `customHTML`.
- Specialty: `comments`, `field-specimen`, `file-upload`, `language-switcher`, `number-input`, `organization-api-keys`, `organization-people`, `organization-settings`, `organization-switcher`, `preview`, `reorderable-list`, `specimen`, `time-picker`.

## Constraints on old names

- An unknown type name is refused at load. An old name is refused with the name that replaced it.
- Renamed, every key carried over: `divider` is `separator`, `empty-state` is `empty`, `list-item` is `item`, `split-pane` is `resizable`, `command-palette` is `command`, `responsive-grid` is `grid`, `modal` is `dialog`, `tab-panel` is `tabs`, `speech-bubble` is `bubble`.
- `commentCount` is `comments` with `display: count`.
- `drawer` is now the panel that rises from the bottom edge: a side-panel key on it (`drawerSide`, `dataSource`, `recordFields`…) is refused with a message naming `sheet`.
- `calendar` is now a month of days to pick a date: a record-view key on it (`dataSource`, `dateField`, `defaultView`…) is refused with a message naming `event-calendar`.
- The four schema-editor types were withdrawn, with no replacement: edit the config file instead.

## Constraints on where a property is documented

- An option of one type (`chartType`, `htmlSrc`, `swimlanes`) is in that type's option table on its own page.
- The shared properties (`props`, `children`, `content`, `visibility`, `responsive`, `interactions`, `action`, `i18n`) are in **Shared Component Modules**, and in no type's table.
- `dataSource` is the exception: it appears in the table of each of the sixteen types that accept it, since each reads it differently.

## Prove it live

`sovrium validate app.yaml` passes; changing `separator` back to `divider` fails, naming `separator`.
