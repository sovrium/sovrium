# Upgrade notes for earlier releases

> What changed between older Sovrium releases, for an app that moves across several versions at once, and the 0.38 utility classes and colour variables that validation cannot catch.

Use when the person asks: "I skipped several versions, what do I need to change?", "upgrade my app from 0.38 to the latest", "my text lost its muted colour", "which notes do I read for my version?".

## Operation

No operation ships for this yet. Follow **Upgrade and roll back a Sovrium app** once, with the newest version, then read each release between yours and the target, newest first:

```bash
sovrium changelog --since 0.44.0   # every breaking change since the version you run
sovrium validate app.yaml          # with the new version: names each refused key and its fix
```

Only the latest release receives fixes. Each release's notes keep what `sovrium validate` and the changelog do not tell you: a default to set before the first start, a step that rewrites data once, and what a client must change.

## Upgrading from 0.29 to 0.48: the notes by release

- 0.47 to 0.48: **Upgrade to 0.48: before you restart**, which lists the rest.
- 0.44 to 0.47: **Upgrade to 0.45 and 0.47: link tables and signatures**, **Upgrade to 0.46: closed defaults**, **Upgrade to 0.46: server settings and data changes**.
- 0.39 to 0.44: **Upgrade to 0.40, 0.41 and 0.44: buckets, code blocks and form fields**, **Upgrade to 0.39: search, filters and toolbars**.
- 0.37 to 0.38: **Upgrade to 0.38: shadcn component names**, **Upgrade to 0.38: shadcn keys, variants and colour scheme**, and the tables below.
- 0.29 to 0.36: **Upgrade to 0.33, 0.35 and 0.36: steps and unique fields**, **Upgrade to 0.31: grids and views**, **Upgrade to 0.30 and 0.32: page forms and permissions**.

## Upgrading from 0.37 to 0.38: utility classes

Old utility classes are not refused: they draw nothing. Search and replace them with the names in the table.

| Removed                                   | Replace with                  |
| ----------------------------------------- | ----------------------------- |
| `text-foreground-muted`                   | `text-muted-foreground`       |
| `bg-background-raised`                    | `bg-card`                     |
| `bg-background-subtle`                    | `bg-muted`                    |
| `bg-background-overlay`                   | `bg-popover`                  |
| `ring-focus-ring` and `border-focus-ring` | `ring-ring` and `border-ring` |
| `text-primary-fg`                         | `text-primary-foreground`     |
| `bg-error-solid`                          | `bg-destructive`              |

## Upgrading from 0.37 to 0.38: colour variables

| Removed                          | Replace with               |
| -------------------------------- | -------------------------- |
| `--sv-bg`                        | `--background`             |
| `--sv-fg`                        | `--foreground`             |
| `--sv-bg-raised`                 | `--card`                   |
| `--sv-bg-overlay`                | `--popover`                |
| `--sv-primary`                   | `--primary`                |
| `--sv-primary-fg`                | `--primary-foreground`     |
| `--sv-bg-subtle`                 | `--muted`                  |
| `--sv-fg-muted`                  | `--muted-foreground`       |
| `--sv-error-solid`               | `--destructive`            |
| `--sv-border`                    | `--border`                 |
| `--sv-focus-ring`                | `--ring`                   |
| `--sv-chart-1` to `--sv-chart-5` | `--chart-1` to `--chart-5` |

## Prove it live

`rg -n "text-foreground-muted|--sv-" config/ app.yaml` finds nothing, and `sovrium validate app.yaml` with the new version prints `Valid configuration: <app name>`.

## Related reading

- **Release Notes**: every release's changes, from the binary.
