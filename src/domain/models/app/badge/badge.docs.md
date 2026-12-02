# Built with Sovrium Badge

> The `badge` root property: the small "Built with Sovrium" link every page carries by default, where it sits, and the one line that removes it.

Every page carries a small "Built with Sovrium" link in the bottom-right corner. Remove it with one line, free and never licence-gated:

```yaml
name: my-app
badge: false # removes the badge from every page
```

<!-- sovrium:options BadgeSchema -->

| Value                   | Behaviour                                                 |
| ----------------------- | --------------------------------------------------------- |
| (omitted)               | Badge shown: the default.                                 |
| `true`                  | Badge shown, explicitly.                                  |
| `false`                 | Badge removed from every page.                            |
| `{ placement: footer }` | Badge shown as a line in a footer after the page content. |

## Placement

The badge floats over the page by default. When it covers content in the last row, such as a submit button or a pager, move it into a line after the content:

```yaml
badge:
  placement: footer # a footer line instead of a floating pill
```

The line never covers anything, and a page's own footer stays. On a window-high shell (a sidebar beside an inset that scrolls with `overflow-y-auto`), it is the inset's last line instead, including in a shell template filled through `$children`.

A toast rises above a floating badge rather than covering it.

:::details When `placement` is refused

An unknown `placement` is refused at startup. `sovrium validate` names the property. Use `floating` (the default) or `footer`.

:::

## Where it appears

The badge is one static link, with no tracking and no script. Its label follows the page's language and cannot be changed, and it reads in dark mode.

It appears on app pages, the default home page, error pages and standalone form pages. The operator console and embedded forms never show it.

## Related reading

- **App Metadata**: the other identity properties at the root of the config: `name`, `displayName`, `version` and `description`.
- **Reusable Components**: templates, `$ref` and the `$children` slot a page shell is written with.
