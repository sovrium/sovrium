# Upgrade to 0.38: shadcn keys, variants and colour scheme

> The select, input, gallery, card, size and zone keys Sovrium 0.38 renames after shadcn/ui, the colour scheme to declare, and what validation cannot catch.

Use when the person asks: "size: md is refused on my button", "searchable is refused on my select", "my app turned dark after the update", "my integration reads the record before the automation ran".

## Operation

No operation ships for this yet: rename each key where `sovrium validate` points.

```yaml
design: { colorScheme: light } # an app meant to stay light
pages:
  - name: home
    path: /
    components:
      - { type: button, size: default, content: Save } # was size: md
```

## Upgrading from 0.37 to 0.38: keys and variants

| Removed                                                                    | Replace with                                                             |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `native: true` on a `select`                                               | `type: native-select`                                                    |
| `searchable`, `searchPlaceholder` or `allowCustomValue` on a `select`      | `type: combobox`, which keeps `searchPlaceholder` and `allowCustomValue` |
| `inputType: one-time-code` on an `input`                                   | `type: input-otp`                                                        |
| `layout: carousel` on a `gallery`                                          | `type: carousel`                                                         |
| `variant: bubble` on a `card`                                              | `type: bubble`                                                           |
| `side` on a `card` (`left` or `right`)                                     | `align` on a `bubble` (`start` or `end`)                                 |
| `size: md` on a `button`, `toggle`, `toggle-group`, `progress` or `avatar` | `size: default`                                                          |
| `accentBudget` on a `design.zones[]` entry                                 | Nothing: delete the key. A zone is `pattern`, `zone` and `voice`         |

## Upgrading from 0.37 to 0.38: colour scheme and code blocks

| Removed                                                                       | Replace with                                                                                         |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `design.colorScheme` left out, on an app meant to stay light                  | `design.colorScheme: light`                                                                          |
| `design.codeBlock` left out, on an app that wants dark code blocks everywhere | Nothing: code blocks follow the scheme (`design.codeBlock` was ignored from 0.40, refused from 0.41) |

What `validate` cannot catch:

- An app with no `design.colorScheme` follows the visitor's scheme. Declare `colorScheme: light` to stay light.
- A record write answers before its automations finish. A client reading their effect polls the run history.
- An `ai` step's error fails the step. Add `continueOnError: true` to carry on.
- Old utility classes and colour variables: **Upgrade notes for earlier releases**.

## Prove it live

`sovrium validate app.yaml` with 0.38 or later prints `Valid configuration: <app name>`, and the page stays light in a browser set to dark.
