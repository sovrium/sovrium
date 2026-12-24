# Built with Sovrium Badge

> The `badge` root property: the small "Built with Sovrium" link every page carries by default, where it sits, and the one line that removes it.

Use when the person asks: "remove the Built with Sovrium link", "the badge covers my submit button", "hide the logo in the corner", "move the badge to the bottom of the page".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
name: riverside-studio
badge: false # removes the badge from every page
```

<!-- sovrium:options BadgeSchema -->

To keep it but stop it covering the last row (a submit button, a pager):

```yaml
badge:
  placement: footer # a line after the content instead of a floating pill
```

## Constraints

- Omitted or `true`: the badge floats in the bottom-right corner of every page. `false`: removed from every page. Removing it is free and never licence-gated.
- `placement` takes `floating` (the default) or `footer`. Any other value is refused at startup and `sovrium validate` names the property.
- A `footer` line never covers anything, and a page's own footer stays. On a window-high shell (a sidebar beside an inset that scrolls with `overflow-y-auto`) it is the inset's last line, including in a shell template filled through `$children`.
- A toast rises above a floating badge rather than covering it.
- The badge is one static link, with no tracking and no script. Its label follows the page's language, cannot be changed, and reads in dark mode.
- It appears on app pages, the default home page, error pages and standalone form pages. The operator console and embedded forms never show it.
- The other identity properties at the root (`name`, `displayName`, `version`, `description`) are in **App Metadata**.

## Prove it live

With `badge: false`, open any page: no "Built with Sovrium" link in the corner or at the bottom.
