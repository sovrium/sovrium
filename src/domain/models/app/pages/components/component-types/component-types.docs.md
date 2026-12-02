# The Component Model

> How Sovrium's component types are built: the tree, the property bag, and the category map that points at each reference page.

A page's `components` is a tree. Each entry names a `type` and its properties, and containers hold `children`.

```yaml
components:
  - type: container
    props: { className: 'max-w-4xl mx-auto' }
    children:
      - { type: text, element: h1, content: 'Tasks' }
      - type: table
        dataSource: { table: tasks }
```

Every type takes `props` and `children`; the other shared properties are opt-in per type. Each category page lists what its types accept, and **Shared Component Modules** explains the shared ones once.

Each rendered component carries its type in `data-component-type`, so a test or a stylesheet can find a `select` as it finds a `text`. `props.className` lands on the component's own element.

## Unknown keys are refused

A key a type does not declare stops the app at load, with the keys it accepts:

```
Unknown property 'onClick' on component type 'text'
  Accepted here: type, key, children, props, classes, content, interactions, ...
```

Check the spelling against the type's page. Only `props` is open: a key there that nothing reads does nothing.

## A `props` value may not be empty

A `props` value is a string, a number, a boolean, an object or a list. A key with no value is refused:

```
Expected string | number | boolean | object | array
```

In YAML, `props: { size: }` is refused. In a `.ts` config, so is a key holding `undefined`, which a conditional value produces. Leave the key out instead:

```ts
props: { size: isLarge ? 'lg' : undefined } // refused
props: { ...(isLarge ? { size: 'lg' } : {}) } // accepted
```

## A node `key`

`key` names a node, unique within its page. Visitors see no change. Design tools use it to keep a node's identity when it moves; without one, a node is matched by its position.

```yaml
components:
  - type: flex
    key: kpi-row
    children:
      - { component: stat-card, key: kpi-open, vars: { label: Open tickets, value: '42' } }
```

:::details When a key is refused

- The same `key` twice on one page is refused, naming the page, the key and both nodes. The same key on two pages is fine.

:::

## Categories

Each category has its own reference page.

| Category      | Types                                                                                                                                                                                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Interactive   | `alert`, `badge`, `button`, `button-group`, `consent-choice`, `link`, `theme-toggle`                                                                                                                                                                                                  |
| Form controls | `calendar`, `checkbox`, `code-editor`, `combobox`, `date-picker`, `date-range-picker`, `field`, `input`, `input-group`, `input-otp`, `label`, `native-select`, `radio-group`, `record-picker`, `rich-text-editor`, `select`, `slider`, `switch`, `textarea`, `toggle`, `toggle-group` |
| Data          | `carousel`, `chart`, `event-calendar`, `filter-bar`, `form`, `gallery`, `graph`, `kanban`, `kpi`, `list`, `matrix`, `questionnaire`, `table`                                                                                                                                          |
| Layout        | `aspect-ratio`, `card`, `container`, `flex`, `grid`, `message-scroller`, `resizable`, `sidebar`                                                                                                                                                                                       |
| Content       | `attachment`, `audio`, `code`, `icon`, `iframe`, `image`, `kbd`, `qr-code`, `search-input`, `text`, `toc`, `video`                                                                                                                                                                    |
| Display       | `accordion`, `avatar`, `bubble`, `collapsible`, `description-list`, `empty`, `item`, `marker`, `marquee`, `message`, `record-field`, `scroll-area`, `swatch`, `tabs`, `timeline`                                                                                                      |
| Navigation    | `breadcrumb`, `command`, `context-menu`, `dropdown-menu`, `menubar`, `navigation-menu`, `pagination`                                                                                                                                                                                  |
| Overlays      | `alert-dialog`, `dialog`, `drawer`, `hover-card`, `popover`, `sheet`, `toast`, `tooltip`                                                                                                                                                                                              |
| Feedback      | `progress`, `skeleton`, `spinner`                                                                                                                                                                                                                                                     |
| Structural    | `separator`, `spacer`                                                                                                                                                                                                                                                                 |
| Specialty     | `comments`, `field-specimen`, `file-upload`, `language-switcher`, `number-input`, `preview`, `reorderable-list`, `specimen`, `time-picker`                                                                                                                                            |
| AI            | `ai-chat`                                                                                                                                                                                                                                                                             |
| Custom        | `customHTML`                                                                                                                                                                                                                                                                          |

:::details Old type names that are refused

- An unknown type name is refused at load. An old name is refused with the name that replaced it.
- `divider` is `separator`, `empty-state` is `empty`, `list-item` is `item`, `split-pane` is `resizable`, `command-palette` is `command`, `drawer` is `sheet`, and `calendar` is `event-calendar`.
- `commentCount` is `comments` with `display: count`.
- The four schema-editor types were withdrawn.

:::

## Where a property is documented

- An option of one type (`chartType`, `htmlSrc`, `swimlanes`) is in that type's table on its category page.
- The shared properties (`props`, `children`, `content`, `visibility`, `responsive`, `interactions`, `action`, `i18n`) are in **Shared Component Modules**, and in no type's table.
- `dataSource` is the exception: it appears in the table of each of the sixteen types that accept it, since each reads it differently.

:::details Why a table's controls arrive after its rows

- A `kpi`, `table` or `list` bound directly to a table arrives with its first rows already drawn for the reader. Its sorting, paging and row actions work once its code has loaded.
- A `table`, `kpi`, `chart`, `kanban` or `list` over a table or one of its views starts from the answer the page carries and sends no read. It reads again when the reader filters, sorts, pages or searches, or when a change concerns it.
- An answer over 64 KiB, failed, or not ready within five seconds is left out of the page, and its component reads it once it starts.
- A page plans at most 50 reads. The components past the fiftieth read theirs once they start.
- A system source that runs an automation runs it again when its component reads after load. Put an automation that writes or sends behind an action instead.
- A component far below the first screen loads its code when the reader scrolls near it. An `ai-chat` loads on the first focus or key press inside it.

:::
