# Actions & Responses

> What a button or form does with `action`, what follows with `onSuccess` and `onError`, and how the page shows and refreshes the result.

An `action` says what pressing a button or submitting a form does. `onSuccess` and `onError` say what follows.

```yaml
tables:
  - name: tasks
    fields:
      - { name: title, type: single-line-text }
pages:
  - name: Task
    path: /tasks/:id
    components:
      - type: button
        content: Delete
        action:
          type: crud
          operation: delete # create, update or delete; table is required too
          table: tasks
          confirm: true
          confirmMessage: 'Delete this task? This cannot be undone.'
          onSuccess: { type: navigate, navigate: /tasks }
          onError: { toast: { variant: error, message: 'Delete failed' } }
```

The types are `crud`, `auth`, `navigate`, `fetch`, `automation`, `fill` and `seek` (a media player). On a record page, update and delete act on the page's record, or on the record of the component bound with `mode: single` around it.

## Confirming and responding

`confirm` may be an object (`title`, `message`, `confirmLabel`, `cancelLabel`). `irreversible: true` draws its confirm button as a solid destructive fill.

A handler's `type` is `navigate`, `reset`, `message`, `successPage` or `role-landing`. Beside it, `toast` shows a notification, `message` and `title` set inline copy, `actions` adds follow-up buttons to a success page, and `close` closes the overlay the control sits in (see [Once the action has answered](/en/docs/interactive-components#once-the-action-has-answered)).

A toast with a button, such as Undo, stays until closed. Alt+T (Option+T on macOS) moves the focus to the newest toast.

:::details When a target address is refused, or a button is missing

- `navigate` and a success page's `redirect` stay on this site. `sovrium validate` refuses `http://`, `https://` or `//` there, naming the page. Use a link for another site.
- A follow-up button's `url` takes `http(s)://` or a path. `javascript:`, `data:`, `mailto:` and `//` are refused, naming the field.
- A delete button shows only to readers the table's `permissions.delete` admits. With no `content`, it reads the page language's word for delete.

:::

## While the action runs

An `automation`, `fetch` or `crud` button is disabled and shows a spinner and "Saving…", "Running…" or "Sending…" until the answer. `pendingLabel` renames it. A second press sends nothing.

```yaml
- type: button
  content: Send invoices
  action:
    type: automation
    name: send-invoices
    await: true # wait for the run to end before onSuccess or onError
    pendingLabel: Sending invoices…
    onSuccess: { toast: { variant: success, message: Invoices sent } }
```

Without `await`, `onSuccess` shows once the run is accepted.

:::details Long runs, repeated presses, and pages without scripts

- A run outlasting the request (about 8 seconds) is answered `202`. With `await: true`, the button reads "Started. It finishes in the background." (`sovrium.action.startedInBackground`) and runs neither handler.
- Each automation press sends a random `Idempotency-Key`. A repeat within five minutes gets the first answer with `Idempotency-Replayed: true`; the same key with other `inputData` answers `422` `IDEMPOTENCY_MISMATCH`. Answers over 64 KB are not kept.
- A `fetch`, `automation`, `auth` or `toast` button stays disabled until the page's script has run. An automation button stays disabled with JavaScript off.

:::

## Showing what came back

A `fetch` action's `onSuccess.status` writes a message into the element named by its id, as a live region. `$response.<path>` reads the JSON body; `$record.<field>` fills the request.

```yaml
- type: button
  content: Create token
  action:
    type: fetch
    url: /api/tokens
    method: POST
    body: { owner: $record.id, tags: $record.tags } # a list field is sent as an array
    onSuccess:
      type: toast
      message: Token created
      status: { target: token-status, message: 'Token $response.token created' } # stays on screen
    onError:
      status: { target: token-status, message: Could not create a token, retryLabel: Try again }
- { type: badge, props: { id: token-status } }
```

A missing `$response` path prints nothing, and values print as text. A page form posting to an `endpoint` can quote `$response` in its success toast too.

`bindTo` on a `mode: download` or `mode: navigate` action adds the channel's filter values to the `url`, so an export carries the reader's filters.

:::details When a response handler is refused

- An `onError` with both a toast `message` and `status` is refused at config load.
- `bindTo` on a `fetch` or `oauth` mode button is refused at startup, naming the button.
- In `mode: download`, `$response` resolves empty: the answer is a file.

:::

## Refreshing after a write

A write refreshes every element reading a table it changed, once each, with nothing to declare. An element fed by a `system` endpoint is read again after any write of the page. `onSuccess.reload: true` redraws the whole page in place, keeping scroll and focus, for values the server read when it drew the page.

:::details When `reload` is refused, or holds back

- `status` beside `reload` is refused at config load. Keep one.
- `onSuccess.refetch` has been removed and is refused at load. Delete the line; the write already refreshes what it changed.
- `reload` needs a toast `message`, and runs only on success.
- A list already showing the edited record takes the saved record from the answer. One whose filter or order names a changed field reads again, and the record leaves it with « Saved. This list does not show it. »
- A write whose answer does not say what it changed (an account or file route) changes no table: only elements reading an endpoint read again.
- A write sent to another site refreshes nothing. End its action with `reload: true`.
- Set `await: true` on an automation action when the refresh must show what the run wrote. A run that answers before it ends is followed for thirty seconds.
- Lists and cards the server drew are redrawn in place. A part holding unsaved input waits, marked `data-refresh-deferred="true"`, and so does one whose text field has the focus.

:::

## Opening an address in a new tab

`openInNewTab: true` opens a navigate action's address in a new tab with no handle on your page. Addresses from records are checked first.

```yaml
action:
  type: fetch
  mode: navigate
  url: 'https://docs.google.com/spreadsheets/d/$record.sheet_id'
  openInNewTab: true # refused in any other fetch mode
```

## Filling a form field

`fill` writes a value into a form control, as if typed: a saved reply into a composer. `target` names a `form` (with `field`) or an `input` or `textarea`.

```yaml
forms:
  - name: new-message
    submitTo: { table: messages }
    fields: [{ kind: table-field, column: body, label: Message }]
pages:
  - name: Inbox
    path: /inbox
    components:
      - type: list
        props: { aria-label: Scripts }
        dataSource: { table: scripts }
        listDisplay: { itemTemplate: { title: $record.title } }
        onRowClick:
          type: fill
          target: composer
          field: body
          value: $record.content
          mode: append # replace (default) overwrites
      - type: form
        props: { id: composer }
        formRef: new-message
```

:::details Where `fill` runs, and when it is refused

- It runs from a button, a list row's button, a list item's `onRowClick` and a board's drop hook. Elsewhere (a sheet footer, a stepper's `onFinish`, an upload) it is refused at validation.
- A `target` naming no component on its page is refused at startup, unless the page places a template.
- A target not on screen (a form in a closed dialog) is left alone.

:::

## Account forms

A form with an `auth` action signs in, out, or manages the reader's account. `method: logout` draws only its button.

```yaml
components:
  - type: form
    action: { type: auth, method: logout, submitLabel: Sign out }
```

- **Second factor**: `verifyTwoFactor` (`factor: totp` or `backupCode`), `enableTwoFactor`, `disableTwoFactor`, `regenerateBackupCodes`. `onTwoFactor.navigate` on a `login` form sends a two-step account to a code page.
- **Invitations**: `acceptInvitation`, `declineInvitation`, `resendInvitation`, `revokeInvitation`.
- **Credentials**: `createApiKey`, `revokeApiKey`, `revokeOtherSessions`, `revokeSession`, `renamePasskey`, `removePasskey`.
- **Roles**: `setRole`, for readers who may administer accounts.

`target: $record.id` names the item a method acts on. `submitVariant` weighs a lesser form (`outline`, `ghost`). `credentialError` on `login` answers a refused password with a next step and a `recovery` link.

:::details What an account form refuses or hides

- An item not the reader's own, or a member she may not administer, answers as one that does not exist.
- A form on the reader's own account is not drawn for a visitor; one acting on other members needs the power to administer accounts.
- A code page opened with no sign-in waiting, or after ten minutes, shows that the sign-in expired and links to `auth.loginPage`.
- `onTwoFactor.navigate` and `recovery.href` must be paths on this app.

:::
