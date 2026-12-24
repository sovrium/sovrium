# Who Opens the Console

> Which roles the operator console at `/_admin` admits, which features need an admin-equivalent role, and what the read-only tier cannot do.

Use when the person asks: "let my assistant see the admin but not change anything", "who can open the back office", "why does my colleague get a 404 on the admin", "give the accountant read-only access to the console".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  roles:
    - name: accountant
      dashboardTier: admin-viewer # opens the console, read-only
```

## Constraints

- The console and its `/api/admin/*` routes admit: the built-in `admin`; `admin-editor` and `admin-viewer`; a role your config gives a `dashboardTier`; your app's top custom role, at level 80 or above; the legacy `operator` alias, unless your config declares a role of that name.
- Everyone else, signed in or not, gets a `404`, never a `401` or `403`. See **Security Hardening**.
- Every admitted role reads every console page, the users list included.
- These need an admin-equivalent role (the built-in `admin` or your top role): the analytics figures, moderating comments, access assignments, a connection's user roster, rebuilding the knowledge base, the MCP admin tools, revealing a submission's body and administering accounts. See **Roles & RBAC**.

## Constraints on the read-only tier

- `admin-viewer`, a role mapped to it and `operator` cannot retry, pause or resume runs, edit links, manage shares or connections, or clear the image cache. Those routes answer them as they answer a stranger.
- They can still upload a file to a bucket.
- Any console upload follows the bucket's `maxFileSize` and `allowedMimeTypes`: `413` too large, `400` wrong type.
- A bucket with no size cap takes files up to 10 MB from the console.
- An upload answered `504` keeps no file. Only a cut that lands while the file is being recorded may keep it, so look in the bucket before sending it again.

## Prove it live

Sign in as an `accountant` account: `/_admin` opens, and a failed run on `/_admin/runs` offers no Retry. Signed in as a plain member, `curl -s -o /dev/null -w '%{http_code}\n' -H 'Cookie: <member session>' http://localhost:3000/api/admin/overview` prints `404`.
