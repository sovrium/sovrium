# Console Design Cascade

> Which keys of your `design` repaint the built-in admin console, which never reach it, and the size and focus floor it keeps whatever you declare.

Use when the person asks: "make the admin console use our brand colours", "use our font in the console", "why did my spacing not change the console?", "put our logo on the admin".

## Operation

No operation ships for this yet: edit the config below.

## Config

The console wears your colours, typefaces, radius, elevation, motion and component styling. Anything you did not declare keeps Sovrium's value, one token at a time:

```yaml
design:
  colors: { primary: '#1d4ed8' } # moves the console's primary and nothing else
```

## Constraints on what reaches the console

- `design`: your colour roles above all: the console's chrome paints from `background`, `foreground`, `primary` and their siblings in some 350 places. Radii and fonts follow wherever a step you named matches a utility the console uses.
- `typeScale`: your `families` only: the console is set in your typefaces. Your steps do not reach it, and the console keeps its own text sizes.
- `components`: your classes on every engine component the console draws, without their size classes (heights, widths, padding, margin, gap, font sizes and leading). A `replace: true` is not carried.
- `ramps`, `colorRoles`: a role with a `value` paints its colour token in the console, as a `colors` entry does. A ramp step reaches it only through a role.

## Constraints on what never reaches it

- `spacing`, `density`: sizes. The console keeps its own spacing and control sizes, so your ladder never makes it denser or looser.
- `zones`: a map from your route patterns to zones. Against console paths it matches nothing, so importing it would leave the console with no zone at all.
- `logo`: identity, not a token. The console is Sovrium's; putting your mark on it would credit our product to you.
- `voice`, `principles`, `imagery`: writing and asset guidance for the surfaces you author. The console's own words are ours.
- Its sizes stay its own, large so anyone can read and hit them: 48px controls, 17px body text, 15px secondary text, 32px page headings (28px on a phone).
- Your classes are added to the console's own recipe, never put in its place, and the focus ring is applied after them. You can make a console button look like anything; you cannot make it unfocusable. Whatever you declare, the console still starts, renders and works with a keyboard.

## Prove it live

Set `design.colors.primary`, reload `/_admin`: its primary buttons take your colour, and its controls stay 48px tall.
