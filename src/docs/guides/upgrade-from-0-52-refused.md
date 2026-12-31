# Upgrade from 0.52: refused configs

> The config shapes Sovrium 0.53 refuses and 0.52 started, each with the fix, and the three it still starts with a warning.

Use when the person asks: "after updating to 0.53 my app won't start", "what must I fix before going to 0.53?".

## Operation

No operation ships for this yet: edit the config where `sovrium validate` points.

```bash
sovrium validate app.yaml   # run with 0.53: names the place and the fix
```

## Upgrading from 0.52 to 0.53: a removed key

| Removed                                  | Replace with                                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `maxEventsPerDay` on an `event-calendar` | Nothing: delete it. A month cell shows the events that fit, then a "+N more" that lists them all. |

## Upgrading from 0.52 to 0.53: refused shapes

0.51 and 0.52 started an app holding one of these and printed a warning. 0.53 does not start it.

- **A `defaultRole` that administers the app** (`admin`, or a role as high). Give new accounts `member`, or a role below `admin`. Accounts created before keep the role they got: check who administers the app.
- **A `$design.colors.<name>` the design does not declare.** Declare the colour under `design.colors`, or name one it declares.
- **An empty `confirm` on a bulk action.** Write the question, or remove the key. Without the key, an action that deletes or is `destructive` still asks a question of its own; any other runs at once.
- **A list, a table, a chart or another data component in a card**, brought in by a template, written inside a container of the card, in a gallery's `hoverOverlay` or in a carousel's card. The card never drew it: place it on the page, or link to a page that shows it.
- **A form question, an appointment's start or end, or `dateDependencies` that write `created_at`, `updated_at` or `deleted_at`.** The value was never stored. Add a date field of your own and bind it instead.

## Upgrading from 0.52 to 0.53: two checks that look everywhere

0.53 reads the whole page for these two, a card's footer, an item's media and a template's named slot included.

- **A form with `access.countries` placed on a page with `formRef`.** A page is cached for everyone: link to the form's own address instead.
- **A button in a named slot, on a page anyone may open, that starts an automation whose `ssh` step takes data of the run.** Give the command literal arguments, or start the automation from a page only the team opens.

## Upgrading from 0.52 to 0.53: three warnings until 0.54.0

0.53 starts an app holding one of these and prints a warning; 0.54.0 refuses it. 0.52 had said 0.53.0 would refuse the first two.

- **An `AUTH_SECRET` shorter than 32 characters, or published in examples.** Generate one with `sovrium secret generate auth`. Replacing it signs everyone out.
- **A field named `created_at`, `updated_at` or `deleted_at` of another type, such as `datetime`.** Declare it as `type: created-at`, `updated-at` or `deleted-at`, or give your own date another name.
- **A variable declared with `fromStore` under the name of a server setting**, such as `SOVRIUM_TIMEZONE`. It sets nothing for the server: give it another name.

## Prove it live

`sovrium validate app.yaml` run with 0.53 prints `Valid configuration: <app name>` and no warning.
