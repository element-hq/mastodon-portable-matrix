# Portable: hadron rooms over this server

A patch that lets this Mastodon server carry hadron (end-to-end encrypted
Matrix rooms held by the members' devices, "Tachyon") for its accounts, and
a column of the web client that uses it. The server keeps three things per
account and reads none of them: a public record per device, a mailbox of
letters from other accounts, and private account data. Between servers a
letter is a `Create` of a `Letter` object and the device records are a
collection the actor names. The client talks to the server as that draft
has it, which Mastodon otherwise cannot do: it POSTs activities to the
actor's outbox and reads the actor's `messages` collection (resuming with
`seekItem`), and reads other servers' actors through `endpoints.proxyUrl`.
Each device's last-resort KeyPackage is also listed in `keyPackages`. The wire format, and how it relates to the
Social Web CG's draft for MLS over ActivityPub, is in the SDK's
`docs/transports/MSC-activitypub.md` (crate
`matrix-sdk-portable-activitypub`).

| | |
|---|---|
| Server | `app/controllers/activitypub/portable_controller.rb` (the outbox POST, `messages` and its seek, the device and KeyPackage collections), `app/controllers/api/v1/portable_controller.rb` (account data and `proxyUrl`), `app/lib/activitypub/activity/create.rb` (an incoming letter), `app/models/portable_{record,letter}.rb`, one migration |
| Web client | `app/javascript/mastodon/features/encrypted` (the column, at `/encrypted`), which loads `public/matrix-sdk/core.js` |
| SDK core | `matrix-sdk/core.ts`, bundled by `matrix-sdk/build.sh` with the SDK's browser bindings (`../aurora-tachyon`, built there with `build-wasm-bindings-photon.sh` on an SDK branch that has the transport) |

## The rig

Two servers that federate with each other, from the stock 4.7.9 image with
this checkout mounted over it (so no image is built), behind Caddy:

```sh
./matrix-sdk/build.sh                 # public/matrix-sdk (needs the bindings)
corepack yarn install --immutable && corepack yarn build:production   # public/packs
portable/up.sh                        # https://a.masto.localhost, https://b.masto.localhost
portable/new-account.sh a [name]      # {"server","acct","token","password"}; email <name>@example.com
```

The browser will object to Caddy's certificate once per server. API clients
on this machine use `http://localhost:3080` (a) and `:3081` (b). After
rebuilding the web client, restart `a-web` and `b-web` (they cache the
build's manifest).

```sh
# the SDK's tests: one server, two servers, a second device
PORTABLE_AP_NEW_ACCOUNT=$PWD/portable/new-account.sh cargo test -p matrix-sdk-portable-activitypub
# two browsers, one account on each server, through the column
PLAYWRIGHT=path/to/node_modules/playwright node matrix-sdk/e2e.mjs
```

## Other networks

With `PORTABLE_BRIDGE` set to the handle of a portable-matrix bridge (the
rig sets `bridge@a.masto.localhost`), the column also takes Matrix IDs
(`@user:server`) and atproto handles (`alice.bsky.social`), and shows
atproto users by their handle. Handles are resolved at
`PORTABLE_ATPROTO` (an XRPC host; `https://public.api.bsky.app` if
unset) and DIDs at `PORTABLE_PLC` (`https://plc.directory`); the rig
points both at the Bluesky app's mock network. The bridge is an ordinary account
here; give it a token and run it with its ActivityPub side:

```sh
portable/new-account.sh a bridge     # its token
portable-bridge --ap-server http://localhost:3080 --ap-acct bridge@a.masto.localhost --ap-token <token> ...
node matrix-sdk/interop.mjs          # a new account on b that prints its handle, waits to be invited, accepts and says hello
```

The rig turns request limits off (`portable/rig.rb`): a bridge relays
everything through one token.
