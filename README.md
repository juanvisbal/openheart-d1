# openheart-d1

An [Open Heart](https://openheart.fyi) emoji-reaction endpoint for Cloudflare Pages
Functions, backed by [D1](https://developers.cloudflare.com/d1/).

Pages are anonymous, `POST` is unauthenticated by design, and the whole thing is one
function file plus three SQLite tables.

**Features**

- `GET` returns the reaction counts for a page; `POST` adds one.
- One heart per network address per page per day, so a single visitor can't stuff the
  counter. Only a SHA-256 of IP + page + day is stored — no addresses.
- **Unhearting**, which the protocol leaves optional: the button sends a random
  per-browser id with the heart, and `DELETE` with that id takes it back. Only a hash of
  the id is stored.
- A page's `POST` is checked against the real static site, so hearts can't be invented
  for pages that don't exist. This relies on your host answering 404 for missing pages
  (see the caveat under [Notes and limits](#notes-and-limits)).

This started as the hearts feature of <https://juanvisbal.com> and was extracted so it
can be reused. It is not the reference implementation of Open Heart and has no
affiliation with it.

## How it fits together

```mermaid
flowchart LR
  browser["Browser<br/>client/openheart.js"] -- "GET / POST / DELETE<br/>/openheart&lt;path&gt;" --> fn["Pages Function<br/>functions/openheart/[[path]].js"]
  fn -- "SQL" --> d1["D1 database<br/>(SQLite)"]
  fn -- "does this page exist?" --> assets["Static assets<br/>ASSETS binding"]
```

## Deploy

1. **Create the database** and apply the schema:

   ```sh
   wrangler d1 create openheart-d1
   wrangler d1 execute openheart-d1 --remote --file migrations/0001_hearts.sql
   wrangler d1 execute openheart-d1 --remote --file migrations/0002_heart_visitors.sql
   ```

2. **Bind it** to your Pages project as `HEARTS` — dashboard → Pages project →
   Settings → Bindings → D1 database, or a `wrangler.toml` as in
   [`wrangler.toml.example`](wrangler.toml.example).

3. **Make sure `functions/` is deployed with the site.** For a Hugo/static build that
   means the Pages project's root directory has to be this repo (or this `functions/`
   directory has to sit at the build root), with the built site as the output directory.

4. **Point a button at it** — see below.

## API

| Request | Body | Response |
|---|---|---|
| `GET /openheart<path>` | — | `{"❤️": 3}` |
| `POST /openheart<path>` | `❤️` | counts (200), `429` daily limit from this network, `409` this browser already hearted |
| `DELETE /openheart<path>` | the visitor id | counts (200), `404` that visitor had no heart |

`<path>` is the page's path as the site serves it, without the `/openheart` prefix:
`/openheart/blog/2026/10/13/hello.html` hearts `/blog/2026/10/13/hello.html`.

## Client

```html
<button type="button" class="openheart" data-openheart="/openheart/blog/2026/10/13/hello.html" hidden>
  <span aria-hidden="true">❤️</span><span data-openheart-count></span><span class="openheart-label" data-openheart-label>Send a heart</span>
</button>
<script src="/openheart.js"></script>
```

`client/openheart.js` wires up every `[data-openheart]` button. `client/openheart.css`
styles it and reads its colours from `--surface`, `--text`, `--border-strong`,
`--surface-hover` and `--text-subtle` if your site defines them, with visible
fallbacks if it doesn't. Keeping the button `hidden` until counts load avoids showing
a heart that then jumps to "3".

## Configuration

Four constants at the top of `functions/openheart/[[path]].js`:

| Constant | Meaning |
|---|---|
| `EMOJIS` | Accepted reactions. The first is what `DELETE` decrements. |
| `PATH_PATTERN` | Which page paths may be hearted. The default matches `/blog/YYYY/MM/DD/slug.html`. |
| `VISITOR_ID` | Shape of the browser id accepted by `POST`/`DELETE` (a UUID). |
| `VOTE_RETENTION_DAYS` | How long rate-limit rows are kept before being pruned. |

The `ASSETS` binding is optional: with it, a `POST` for a page that 404s is refused;
without it, any path matching `PATH_PATTERN` is accepted.

## Tests

```sh
node test/run.mjs
```

The tests run the endpoint against a real SQLite database (`node:sqlite`) behind a
stand-in for the D1 binding, so the SQL is exercised, not mocked: counting, the daily
limit, the per-browser duplicate, unhearting, and the refusal paths. Node 22.5+.

## Notes and limits

- **Pages-specific.** `functions/[[path]].js` is a Pages directory convention, and the
  binding only exists inside the Workers runtime. The *schema and queries* are plain
  SQLite and travel (`wrangler d1 export`); the plumbing does not.
- **D1 is a Cloudflare-account resource**, not a Pages one — one database can back
  several projects.
- Counts are uncached and read on every page view; that's one D1 read per view of a
  page that shows hearts. If that ever matters, cache the `GET` at the edge.
- No moderation of reaction counts beyond the daily limit: someone with many addresses
  can still inflate a counter.
- **The existence check needs 404s.** Pages answers `308` for an existing `.html` page
  and `404` for a missing one, which is what the check keys off (anything `>= 400` is
  refused). A host that answers `200` for every path — a single-page-app fallback, or a
  catch-all rule — makes every path heartable. Nothing here can detect that; the
  function only sees the status. The demo ships an `example/404.html` for exactly this
  reason: without one, `wrangler pages dev` serves `200` for missing paths, unlike
  production.

## Used by

<https://juanvisbal.com> vendors this endpoint verbatim — this file and the migrations —
kept in step by that repo's `tools/sync-hearts.py`. Edits belong here.

## Licence

MIT — see [LICENSE](LICENSE).

Prior art, none of it copied: the [Open Heart protocol](https://openheart.fyi) is by
Mu-An Chiou (spec repo, no licence); [HeartHeartStore](https://codeberg.org/axiixc/HeartHeartStore)
is a PHP/SQLite implementation of the same protocol (MIT) and the closest sibling to this one.
