# Styling One Form

> Classes on every part of one form, per state, and colours and corners of its own, without a stylesheet the next version of the renderer could break.

`classes` styles each part of one form with Tailwind classes. `design` gives the form its own colours and corners.

```yaml
forms:
  - name: studio-intake
    className: "bg-[url('/brand/paper.avif')] bg-cover" # on the form's root
    classes:
      parts:
        title: font-serif text-3xl tracking-tight
        field: rounded-xl border p-4
        submit: rounded-full px-8
      states:
        invalid: { input: bg-destructive/5 } # a refused box only
        hover: { submit: bg-primary/90 }
    design:
      colors: { primary: '#0f766e' }
      radius: { base: '0.75rem' }
```

## Parts and states

`classes.parts` styles a named part, from `root` to `ending` (the full list is under Configuration). `classes.states` styles a part in one state only. Write those classes without the `hover:` prefix; Sovrium adds it. `className` on a question lands after `classes.parts.field`.

## Colours of its own

`design` takes `colors`, `darkColors` and `radius`, keyed as the app's `design`. They apply inside this form only, wherever it is drawn.

Classes apply in this order: the app's `design.components.form`, the form's `classes`, `className`, then the `classes` of the page node that places the form. The focus ring always stays.

:::details When a class or part is refused

- A part name not in the list. The error lists the accepted names.
- `url()` pointing at another host, a `//` or `data:` address, or a relative path. Use a path on this site, such as `/brand/paper.avif` from the public folder.
- A stylesheet, a `<style>` or a selector. A form takes classes only.

:::

<!-- sovrium:options FormClassesSchema -->

<!-- sovrium:options FormDesignSchema -->
