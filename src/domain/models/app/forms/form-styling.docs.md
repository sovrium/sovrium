# Styling One Form

> Classes on every part of one form, per state, and colours and corners of its own, without a stylesheet the next version of the renderer could break.

Use when the person asks: "make the contact form match our brand colour", "rounder fields on this form", "a paper background behind the form", "write Optional instead of the asterisks".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
forms:
  - id: 1
    name: studio-intake
    title: Studio intake
    submitTo: { storeSubmission: true }
    fields: [{ kind: standalone, name: email, inputType: email }]
    className: "bg-[url('/brand/paper.avif')] bg-cover" # on the form's root
    classes:
      parts:
        {
          title: font-serif text-3xl tracking-tight,
          field: rounded-xl border p-4,
          submit: rounded-full px-8,
        }
      states:
        invalid: { input: bg-destructive/5 } # a refused box only
        hover: { submit: bg-primary/90 } # no hover: prefix
    design: { colors: { primary: '#0f766e' }, radius: { base: '0.75rem' } }
    display: { requiredMark: optional } # Optional after optional labels, no asterisks
```

<!-- sovrium:options FormClassesSchema -->

<!-- sovrium:options FormDesignSchema -->

## Constraints

- `classes.parts` styles a named part, from `root` to `ending`; `classes.states` styles a part in one state only, written without the state prefix.
- `className` on a question lands after `classes.parts.field`.
- `design` takes `colors`, `darkColors` and `radius`, keyed as the app's `design`, and applies inside this form only, wherever it is drawn.
- Order: the app's `design.components.form`, the form's `classes`, `className`, then the `classes` of the page node placing the form. The focus ring always stays.
- Refused: a part name not in the list (the error lists the accepted names); `url()` to another host, a `//` or `data:` address, or a relative path (use a site path such as `/brand/paper.avif`); a stylesheet, a `<style>` or a selector.
- `requiredMark: optional` writes Optional in the page language; rename it under `sovrium.form.optional`, style it with the `optional` part of `design.components.form`.

## Prove it live

Open `/forms/studio-intake`: the submit button is a teal pill and optional fields say Optional.
