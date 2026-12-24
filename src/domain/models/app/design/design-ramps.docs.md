# Colour Ramps & Roles

> `design.ramps` declares lightness ladders and `design.colorRoles` points a named colour into them, with a dark value and what the colour is for.

Use when the person asks: "build our palette from shades", "use the darkest grey in dark mode", "define our colours in OKLCH", "say what the page background colour is for".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
design:
  ramps:
    neutral:
      '50': 'oklch(0.985 0 0)'
      '500': 'oklch(0.56 0 0)'
      '950': 'oklch(0.14 0 0)'
    info:
      '50': neutral-50 # a step can name another ramp's step
      '500': neutral-500
  colorRoles:
    background:
      value: neutral-50
      dark: neutral-950 # omitted means the same in both modes
      usage: The page ground. Never a fill on a control.
```

<!-- sovrium:options RampSchema -->

<!-- sovrium:options ColorRoleSchema -->

## Constraints

- A ramp is an ordered lightness ladder. Declare only the steps you use.
- A step is reached only through a role: `bg-plum-500` is not a utility.
- A role with a `value` defines its colour token, so `text-<name>`, `bg-<name>` and `border-<name>` paint in it, in its `dark` value in dark mode. It need not be in `design.colors`.
- `design.colors` wins in each scheme it declares, and a role's `dark` gives a palette colour with no dark value its dark value.
- A role without a `value` only documents, so its key must name a colour in `design.colors`. Refused otherwise; the error lists the colours you declared.
- Refused: a role name that is not a colour name (kebab-case, starting with a letter).
- Refused: a reference to a step that does not exist, or steps that lead back to themselves. The error lists the ramps that do, or the loop.
- Refused: a value that is not one colour. Write a hex, or one complete `rgb()`, `hsl()` or `oklch()` call with nothing after it.
- Refused: `var()` and `color-mix()`, which no export or contrast check can resolve. Reference a ramp step instead.
- `pairsWith` names the token the role sits against; it is not checked.

## Prove it live

`sovrium validate app.yaml` passes, and a page's ground is near-white in light mode and near-black in dark mode.
