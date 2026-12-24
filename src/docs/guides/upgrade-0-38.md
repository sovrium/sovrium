# Upgrade to 0.38: shadcn component names

> Sovrium 0.38 takes the names shadcn/ui gives its components: each old component type and action with its new spelling.

Use when the person asks: "type: divider is refused since 0.38", "openDrawer is refused", "my drawer now opens from the bottom".

## Operation

No operation ships for this yet: rename each type where `sovrium validate` points.

```yaml
pages:
  - name: home
    path: /
    components:
      - { type: separator } # was divider
      - { type: sheet } # was a side drawer
```

## Upgrading from 0.37 to 0.38: component types

| Removed                 | Replace with      |
| ----------------------- | ----------------- |
| `type: divider`         | `type: separator` |
| `type: empty-state`     | `type: empty`     |
| `type: list-item`       | `type: item`      |
| `type: split-pane`      | `type: resizable` |
| `type: command-palette` | `type: command`   |

## Upgrading from 0.37 to 0.38: drawers and calendars

| Removed                                            | Replace with                                                                                                                                                                                                                       |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type: drawer`                                     | `type: sheet`, when it carries `drawerSide`, `drawerSize` or another side-panel key; every key carries over. A bare `type: drawer` is now the panel that rises from the bottom edge                                                |
| `type: calendar`                                   | `type: event-calendar`, when it carries `dataSource`, `dateField` or another event-view key; every key carries over. A bare `type: calendar` is now a month of days to pick a date from                                            |
| `action: openDrawer`                               | `action: openSheet`                                                                                                                                                                                                                |
| `design.components.<one of the seven names above>` | `design.components.<its new name>`, for example `design.components.separator`; `command-palette` never took an entry, and `design.components.drawer` and `design.components.calendar` now style the new bottom drawer and day grid |

## Prove it live

`sovrium validate app.yaml` with 0.38 or later prints `Valid configuration: <app name>`, and the page draws a separator.

## Related reading

- **Upgrade to 0.38: shadcn keys, variants and colour scheme**: the other 0.38 renames.
- **Upgrade notes for earlier releases**: the 0.38 utility classes and colour variables.
