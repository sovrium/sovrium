# OAuth Sign-In Return

> A signed-out user an app or AI client sends to authorize lands on your sign-in page, and every way in there carries the request on to the consent screen.

Use when the person asks: "Claude sends users to my login page, does it come back?", "brand the page users sign in on before connecting an app".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
pages:
  - name: login
    path: /login # auth.loginPage, /login unless set
    components:
      - type: form
        action: { type: auth, method: login, strategy: email, onSuccess: { navigate: /apps } } # onSuccess only when no app sent the user
```

With no page at that path, the engine serves its own (**Built-In Sign-In Page**). Declare a sign-in form there to brand it.

## Constraints on the way in

- Every way in on that page continues the request to the consent screen or the application: a password, a passkey, a single sign-on or social provider, a sign-in link, a sign-up, and the two-step code that finishes any of them.
- Cancelling at a provider returns to the sign-in page with the request. A signed-in user is sent on at once.
- A user who owes a two-step code keeps the request on the code page.
- A user already signed in still sees the sign-in form when the application asked for a fresh sign-in (`prompt=login`) or a new account (`prompt=create`), or when the request carries `max_age`: the page cannot tell how old the session is.
- A request altered on the way or past its lifetime is ignored: the user is signed in to the form's own destination, and no application gets a code. A sign-in link checks the request again when it is opened.

## Constraints on the consent screen redirect

- The consent screen redirects a signed-out user to `/login` with its own path and query as `callbackURL`, also when the session ends while the screen is open. An API key is answered as a signed-out user.
- The redirect is the same for a known and an unknown client, and stays on your origin. A `callbackURL` written into the consent link is carried, never obeyed.

## Prove it live

Signed out, open `/oauth/consent?client_id=…` from a client's link: the browser lands on `/login?callbackURL=…`, and signing in there shows the consent screen.
