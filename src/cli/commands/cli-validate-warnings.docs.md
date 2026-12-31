# Validation Warnings

> The `Warning:` lines `sovrium validate`, `start` and `build` print about a config that still runs, and the one spelling `validate` refuses.

Use when the person asks: "validate printed a warning, what do I change?", "it says the key is deprecated", "my $currentUser filter matches nothing".

## Operation

No operation ships for this yet: edit the config below. A warning prints one `Warning:` line on stderr and leaves the exit code unchanged.

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
tables:
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: owner, type: created-by }
    permissions: { read: authenticated }
    rowLevelPermissions:
      read: { when: { field: owner, operator: eq, value: $currentUser.id } } # never $currentUser.name
```

## The warnings

- **A deprecated key**, from `validate`, `start` and `build`, with its path, the release that will refuse it, and what to write.
- **A bare attachment token in a files address** (`/files/$record.<attachment>`): write `$record.<attachment>.key`.
- **An automation comparing with a value that starts like a relative date and is not one** (`$today+1m`, `$now-1y`), naming the automation, the field and the value. It is compared as plain text: write `$startOfNextMonth`, or a number of days such as `$today+30d`.
- **A `navigation-menu` with a third level** (`pages[0].components[0].navItems[0].children[0].children`). The menu holds two levels; the third is not drawn.
- **A `markdown.file` that does not exist**, or a `contentDir` whose `directory` does not exist (`pages[1].contentDir.directory content/notes/fr does not exist`), from `validate` and `bundle`. An empty directory is not warned about. Under `--json` the line still goes to stderr.
- **Muted text under 4.5:1 on its background**, per scheme, naming the colour, the ratio and which way to move it. A scheme declaring neither `background` nor `muted-foreground` is not measured.
- **Sign-in on and no page at the sign-in path** (`auth.loginPage`, `/login` unless set), from `validate` and `start`, naming the path. The app still works: the engine serves its own sign-in page there. To brand it, declare a page at that path, or set `auth.loginPage` to the page that signs in.
- **A session-authenticated webhook answering `Cache-Control: public` or `s-maxage`**, from `validate` and `start`. A shared cache could serve one person's answer to the next caller: declare `private`.
- **A fixed file of a private bucket, in an app serving several organisations**, once for each page, shared component or step naming it. Staff alone read a file they put there: a customer finds nothing on the page, and a run she starts is refused the file. A page or a component only administrators see gets no warning. Make the bucket public, or name the file in a record of a shared table.

## Constraints on `$currentUser`

- `$currentUser` in a spelling the engine does not resolve (`$currentUser.name`, a space, another letter case), in a row rule, view filter, page data-source filter or form choice filter: refused by `sovrium validate` with exit 1. `start` and `build` warn and start with the value matching no row. Write `$currentUser.id`, `$currentUser.email`, `$currentUser.role`, `$currentUser.isUnrestricted` or `$currentUser.assignments.<table>`.
- In the `filters` of a `count`, `rollup` or `lookup`, or a choice filter of a form without `access.require`, any `$currentUser` is refused by `start` too.

## Prove it live

After the fix, `sovrium validate app.yaml 2>&1 | grep Warning:` prints nothing for that path.
