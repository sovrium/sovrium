# Bringing this canvas back into Sovrium

Every board on this canvas is a page of a Sovrium app. Edit a board, then bring it back with:

```sh
sovrium design-system import <canvas folder> --pages --config <app config> --dry-run --json
```

The dry run gives one verdict per board: the nodes whose edit it carries, keeps and refuses. Fix what it refuses, then run it again with `--write`.

A component's `data-sovrium-*` attributes hold what it does, in the app config's own words: change the attribute to change the rule, and leave the text a bound component draws as it is, since it is a sample.

## Carried back into the config

| On the board | What the import does |
| --- | --- |
| A node moved among its siblings, or to another parent on the same page | Written as a move; its bindings, rules and interactions go with it |
| A node deleted | Removed from the page |
| A new node drawn with a kit component (`data-kit`) | Added with the rules drawn on it (`data-sovrium-*`), and named in the report; one naming what the config does not declare is refused and left out |
| A variant or a size (`data-kit-variant`, `data-kit-size`) | Written as drawn; a badge's tone as its `badgeVariant` |
| A container's gap, padding, direction, alignment or width, on the spacing scale, set in its inline `style`, its `class` list or its `data-kit-layout` | Written as the utility class of its token (`gap-6`); the inline style wins over the class list, and the class list over `data-kit-layout` |
| A breakpoint-prefixed class (`md:gap-12`) | Written to that breakpoint of the page |
| A colour or a text size equal to one of your tokens, by value or as its `var(--…)` | Written as the token's class: `bg-muted`, `text-primary`, `text-lead` |
| Literal text (`data-kit-content`) | Written as drawn |
| Translated text (a `$t:` key) | Written to your default language's entry for that key; the page keeps the key |
| A value a template placement passes as one text input | Written as that placement's `vars.<input>` |
| An edited `data-sovrium-bind`, `data-sovrium-visible`, `data-sovrium-source` or `data-sovrium-form` | Written as that node's binding, `visibility`, `dataSource` or `formRef` |
| A `data-sovrium-href` on a button | Written as its `navigate` action to that page |
| A board drawing a page the config does not declare, imported with `--new-pages` | A new page named after its root's `data-sovrium-page`, at its root's `data-sovrium-path` (else `/<name>`), with the access of the page its `data-sovrium-like` names, appended to a TypeScript config's `pages` literal |
| A colour changed in the canvas's Theme menu, imported with `--tokens` | `design.colors` of a JSON or YAML config; reported for a TypeScript one |

## Kept as the config has it, and reported

| On the board | What the import does |
| --- | --- |
| A length off the spacing scale (`gap-[13px]`, `padding: 13px`) | Reported with the nearest spacing token, never written |
| A colour or a text size no token holds | Reported with the nearest token, never written |
| A class or a style the import does not read (`italic`, a border) | Named on its node, never written |
| The sample text a bound node draws | Never read as copy; edit its `data-sovrium-bind` instead |
| What an island draws inside (a table's rows) | Not read; only its box is |
| A board drawing a page the config does not declare, without `--new-pages` | Skipped and named |

## Refused, and reported with its reason

| On the board | What the import does |
| --- | --- |
| Text a binding fills (`$record.*`, `$currentUser.*`), edited on the board | Refused, `BINDING_EDIT`; the binding stays |
| Anything inside a template, a library block or an expanded reference | Refused, `TEMPLATE_EDIT_OUT_OF_SCOPE`; the placement's own values are written |
| A layer that is no kit component, or an element wrapping a node's text (a `<span>`) | Refused, `NOT_A_KIT_COMPONENT`, by name; the kit components inside it are read |
| The page path, or its title and meta | Refused, `PAGE_SETTINGS_EDIT` |
| A new node missing a value its component requires (a collapsible's label) | Refused, `REQUIRED_VALUE_MISSING` |
| In a TypeScript config, an edit to a computed value (a helper's return, a template, an imported constant) | Refused, `NOT_A_LITERAL`, naming the file and line to change by hand |
| A rule or a link naming a table, a field, a form or a page the config does not declare | Refused, `UNDECLARED_REFERENCE`, naming it |

Anything new in kind — a table, a field, a form, an automation, a component outside the kit — is made in the app config, not on the canvas.
