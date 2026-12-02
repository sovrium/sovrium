# Sending a member to another site after an action

> `onSuccess.allowOrigins`: the sites one action may send the reader to, when the address is one its run returned.

A payment checkout answers with the address of its own page. List the sites the action trusts in `allowOrigins`, and the member is sent to the returned address when it is on one of them.

```yaml
- type: button
  content: Join
  action:
    type: automation
    name: create-checkout-session
    await: true
    onSuccess:
      navigate: $response.output.url # a lone $response.<path>
      allowOrigins: ['https://checkout.stripe.com'] # exact origin, no path, no wildcard
    onError:
      toast:
        message: The payment page could not be opened. Please try again.
        variant: error
```

The returned address must match an entry exactly. Anything else keeps the member on the page and shows `onError`. Without the list, only an address on your own site is followed. An endpoint form's `onSuccess` follows the same rule.

:::details When an address or the list is refused

- A `navigate` written out as another site's address is refused when the config is read, whatever the list says.
- `allowOrigins` beside any `navigate` other than a lone `$response.<path>` is refused at startup.
- An entry with a path or a wildcard is refused. `https://checkout.stripe.com.example.net` never passes for `https://checkout.stripe.com`.
- A returned `javascript:` address, another site, or a value that is not an address shows `onError`.
- `http://localhost`, on any port, is accepted for testing on your machine and refused in production, like any `http://` origin.

:::
