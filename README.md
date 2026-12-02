# C&C Notes

Private Markdown notes from Coffee & Code, built on AT Protocol Spaces.

C&C Notes is a Hono + Cloudflare Worker application. It uses AT Protocol OAuth in the browser and stores every note as a `cc.coffeencode.drive.doc` record in the writer's personal `cc.coffeencode.drive` Space. Notes are private working documents, not public posts.

## Routes

The production worker is path-scoped under `https://drive.coffeencode.cc/docs/*`:

- `/docs/` — landing page
- `/docs/auth` — AT Protocol OAuth sign-in/callback
- `/docs/app` — notes home
- `/docs/app/{note-rkey}` — owner-only editor for one note

For local development the same routes also work without the `/docs` prefix: `/`, `/auth`, `/app`, and `/app/{note-rkey}`.

## Authentication handoff

In production, direct visits to `/docs/auth` redirect to `https://coffeencode.cc/auth?service=drive`. The central Coffee & Code page is only the account picker/provisioning step: it sends a handle, `provider=coffee`, and optionally `create=1` back to `/docs/auth?auto=1`. C&C Notes then starts its own AT Protocol OAuth flow on the drive origin and requests the private drive Space scope. OAuth tokens and app-password sessions are never copied across origins; app passwords cannot authorize Spaces and are not offered in drive mode.

## Implementation

- Server-rendered Hono shell in `src/index.ts`.
- Browser application in `src/client/`.
- Milkdown WYSIWYG editing with Markdown as the storage format.
- Personal AT Protocol Space access through `@atproto/lex-space`.
- Lexicons in `lexicons/`; generated TypeScript in `src/lexicons/`.
- Coffee & Code visual system adapted from the publication design reference.

Documents currently use the lean schema:

```json
{
  "title": "Note title",
  "content": "Markdown",
  "createdAt": "datetime",
  "updatedAt": "datetime"
}
```

Images are uploaded as image blobs, referenced in Markdown with internal `atblob://` URIs, and fetched through the private Space when the owner opens the document. Embeds are represented as portable Markdown link cards so the record remains valid Markdown.

## Commands

```sh
npm install
npm run dev
npm run build
npm run deploy
```

Regenerate lexicon types after changing files in `lexicons/`:

```sh
npm run build:lexicons
```

Publish lexicon schema records after changing lexicons:

```sh
LEXICON_PUBLISH_HANDLE=example.coffeencode.cc \
LEXICON_PUBLISH_PASSWORD=xxxx \
npm run publish:lexicons
```

The publishing account must control the Coffee & Code lexicon authority DID. This step matters because OAuth authorization servers resolve lexicon permissions from published `com.atproto.lexicon.schema` records, not from this repository.

## Deployment notes

`wrangler.toml` routes `drive.coffeencode.cc/docs/*` in the `coffeencode.cc` zone. Cloudflare Custom Domains cannot be path-scoped, so this intentionally uses a zone route rather than `custom_domain = true`.

The OAuth client metadata is in `media/oauth-client-metadata.json` and is also served at `/docs/oauth-client-metadata.json`. If the production hostname or base path changes, update that file before deploying; OAuth client IDs and redirect URIs must match exactly.

Local development uses AT Protocol OAuth's deterministic loopback client. Visit the Wrangler URL as `http://127.0.0.1:8787` (rather than `http://localhost:8787`) for the most reliable callback behavior. Loopback sessions are development-only and may have short refresh-token lifetimes; production uses the discoverable client metadata at `https://drive.coffeencode.cc/docs/oauth-client-metadata.json`.
