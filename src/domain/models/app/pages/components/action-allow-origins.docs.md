# Sending a member to another site after an action

> `onSuccess.allowOrigins`: the sites one action may send the reader to, when the address is one its run returned.

Use when the person asks: "send members to the payment page after they click Join", "open the checkout once the button is clicked", "redirect to Stripe after signing up".

## Operation

No operation ships for this yet: edit the config below.

## Config

A payment checkout answers with the address of its own page. List the sites the action trusts in `allowOrigins`; the member is sent to the returned address when it is on one of them.

```yaml
pages:
  - name: membership
    path: /membership
    components:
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
              { message: The payment page could not be opened. Please try again., variant: error }
```

## Constraints

- The returned address must match an entry exactly. Anything else keeps the member on the page and shows `onError`.
- Without `allowOrigins`, only an address on your own site is followed.
- An endpoint form's `onSuccess` follows the same rule.
- The page receives the values its controls name, and no other output of the run.
- Refused when the config is read: a `navigate` written out as another site's address, whatever the list says. Return it from the run instead.
- Refused at startup: `allowOrigins` beside any `navigate` other than a lone `$response.<path>`.
- Refused: an entry with a path or a wildcard. Write the bare origin, such as `https://checkout.stripe.com`.
- `https://checkout.stripe.com.example.net` never passes for `https://checkout.stripe.com`.
- A returned `javascript:` address, another site, or a value that is not an address shows `onError`.
- `http://localhost`, on any port, is accepted for testing on your machine and refused in production, like any `http://` origin.

## Prove it live

Click Join on `/membership`: the browser lands on the checkout address the automation returned. Point the automation at another site and the error toast shows instead.
