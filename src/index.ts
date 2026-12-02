import { Hono } from 'hono';
import clientMetadata from '../media/oauth-client-metadata.json';

type Env = {
  ASSETS: Fetcher;
};

const app = new Hono<{ Bindings: Env }>();

function baseFor(pathname: string) {
  return pathname === '/docs' || pathname.startsWith('/docs/') ? '/docs' : '';
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function layout(input: {
  title: string;
  description: string;
  body: string;
  base: string;
  className?: string;
}) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>${escapeHtml(input.title)}</title>
  <meta name="description" content="${escapeHtml(input.description)}">
  <meta property="og:title" content="${escapeHtml(input.title)}">
  <meta property="og:description" content="${escapeHtml(input.description)}">
  <meta property="og:type" content="website">
  <link rel="icon" href="${input.base}/assets/icon.svg" type="image/svg+xml">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,600;9..144,700&family=Source+Sans+3:wght@400;500;600;700&display=swap">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,600;9..144,700&family=Source+Sans+3:wght@400;500;600;700&display=swap">
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.7.2/css/all.min.css" integrity="sha512-Evv84Mr4kqVGRNSgIGL/F/aIDqQb7xQ2vcrdIwxfjThSH8CSR7PBEakCr51Ck+w+/U6swU2Im1vVX0SVk9ABhg==" crossorigin="anonymous" referrerpolicy="no-referrer">
  <link rel="stylesheet" href="${input.base}/assets/styles.css">
  <script>window.CC_NOTES_BASE=${JSON.stringify(input.base)};</script>
  <script type="module" src="${input.base}/assets/app.js"></script>
</head>
<body class="${escapeHtml(input.className || '')}" data-base="${escapeHtml(input.base)}">
${input.body}
</body>
</html>`;
}

function landingBody(base: string) {
  return `
  <main class="landing">
    <header class="landing-masthead">
      <a class="wordmark" href="${base}/">C&amp;C Notes</a>
      <nav aria-label="Primary">
        <a href="${base}/app">Open app</a>
        <a href="${base}/auth">Sign in</a>
      </nav>
    </header>
    <section class="landing-hero">
      <p class="eyebrow">Coffee &amp; Code Drive</p>
      <h1>Private notes with the calm of a printed page.</h1>
      <p class="landing-dek">C&amp;C Notes is a Markdown-first writing space on the AT Protocol. Your documents live in your own personal drive Space—portable, private, and yours.</p>
      <div class="landing-actions">
        <a class="button button-primary" href="${base}/app">Start writing</a>
        <a class="button button-secondary" href="#how-it-works">How it works</a>
      </div>
    </section>
    <section class="landing-proof" id="how-it-works" aria-label="How C&C Notes works">
      <article>
        <i class="fa-solid fa-lock" aria-hidden="true"></i>
        <h2>Private by default</h2>
        <p>Each note is stored as a <code>cc.coffeencode.drive.doc</code> record inside your personal <code>cc.coffeencode.drive</code> Space.</p>
      </article>
      <article>
        <i class="fa-solid fa-pen-nib" aria-hidden="true"></i>
        <h2>Markdown without friction</h2>
        <p>Write in a focused WYSIWYG editor while the canonical document remains clean, interoperable Markdown.</p>
      </article>
      <article>
        <i class="fa-solid fa-cloud" aria-hidden="true"></i>
        <h2>Portable identity</h2>
        <p>Sign in with your AT Protocol account. Your notes follow your account rather than a closed application database.</p>
      </article>
    </section>
    <footer class="landing-footer">
      <span>From Coffee &amp; Code</span>
      <a href="${base}/privacy">Privacy</a>
      <a href="${base}/terms">Terms</a>
    </footer>
  </main>`;
}

function authBody(base: string) {
  return `
  <main class="auth-page">
    <a class="auth-back" href="${base}/"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i> C&amp;C Notes</a>
    <section class="auth-card" data-auth-card>
      <p class="eyebrow">AT Protocol sign-in</p>
      <h1>Open your drive</h1>
      <p>Enter your AT Protocol handle. You will approve access to your private C&amp;C drive Space with your account provider.</p>
      <form data-auth-form>
        <label for="auth-handle">Handle or DID</label>
        <div class="auth-input-row">
          <input id="auth-handle" name="handle" type="text" autocomplete="username" placeholder="you.bsky.social" required>
          <button class="button button-primary" type="submit">Continue</button>
        </div>
      </form>
      <p class="auth-error" data-auth-error hidden></p>
      <p class="auth-notice" data-auth-notice hidden></p>
      <div class="auth-signed-in" data-auth-signed-in hidden>
        <p>You are signed in as <strong data-auth-account-name></strong>.</p>
        <div class="auth-signed-in__actions">
          <a class="button button-primary" href="${base}/app">Open notes</a>
          <button class="button button-secondary" type="button" data-sign-out>Sign out</button>
        </div>
      </div>
    </section>
  </main>`;
}

function appBody(base: string, rkey?: string) {
  return `
  <div class="app-loading" data-app-loading>
    <span class="loader" aria-hidden="true"></span>
    <p>Opening C&amp;C Notes…</p>
  </div>

  <main class="app-gate" data-app-gate hidden>
    <section>
      <p class="eyebrow">Private drive</p>
      <h1>Sign in to open your notes</h1>
      <p>Your documents are stored in your personal AT Protocol Space.</p>
      <a class="button button-primary" href="${base}/auth?returnTo=${encodeURIComponent(`${base}/app${rkey ? `/${rkey}` : ''}`)}">Sign in</a>
    </section>
  </main>

  <div class="notes-shell" data-notes-shell hidden data-initial-rkey="${rkey ? escapeHtml(rkey) : ''}">
    <aside class="sidebar" data-sidebar>
      <div class="sidebar__brand">
        <a href="${base}/" class="wordmark wordmark-small">C&amp;C Notes</a>
        <button class="icon-button sidebar-close" type="button" data-sidebar-close aria-label="Close sidebar"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      </div>
      <button class="new-note-button" type="button" data-new-note>
        <i class="fa-solid fa-plus" aria-hidden="true"></i> New note
      </button>
      <label class="sidebar-search">
        <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
        <input type="search" placeholder="Search notes" data-note-search>
      </label>
      <div class="sidebar-section-title">Documents</div>
      <nav class="note-list" data-note-list aria-label="Your notes"></nav>
      <p class="sidebar-status" data-sidebar-status>Loading notes…</p>
      <div class="sidebar__footer">
        <span data-account-label>AT Protocol account</span>
        <button type="button" data-sign-out>Sign out</button>
      </div>
    </aside>
    <div class="sidebar-scrim" data-sidebar-scrim hidden></div>
    <main class="workspace">
      <header class="workspace-topbar">
        <button class="icon-button sidebar-open" type="button" data-sidebar-open aria-label="Open sidebar"><i class="fa-solid fa-bars" aria-hidden="true"></i></button>
        <div class="document-crumb">
          <span>Drive</span>
          <i class="fa-solid fa-chevron-right" aria-hidden="true"></i>
          <strong data-crumb-title>Notes</strong>
        </div>
        <div class="save-status" data-save-status role="status">Ready</div>
        <a class="account-chip" href="${base}/auth" data-account-chip>Account</a>
      </header>

      <section class="empty-workspace" data-empty-workspace>
        <div>
          <p class="eyebrow">Your private drive</p>
          <h1>Choose a note or start a new one.</h1>
          <p>Notes autosave as Markdown records in your personal AT Protocol Space.</p>
          <button class="button button-primary" type="button" data-empty-new-note><i class="fa-solid fa-plus" aria-hidden="true"></i> New note</button>
        </div>
      </section>

      <section class="document-workspace" data-document-workspace hidden>
        <div class="document-header">
          <input class="document-title" data-document-title type="text" maxlength="120" placeholder="Untitled note" aria-label="Document title">
          <div class="document-actions">
            <button class="button button-secondary" type="button" data-delete-note><i class="fa-regular fa-trash-can" aria-hidden="true"></i> Delete</button>
          </div>
        </div>
        <div class="editor-toolbar" role="toolbar" aria-label="Formatting">
          <select data-block-format aria-label="Paragraph style">
            <option value="paragraph">Normal text</option>
            <option value="h1">Heading 1</option>
            <option value="h2">Heading 2</option>
            <option value="h3">Heading 3</option>
          </select>
          <button type="button" data-command="bold" title="Bold" aria-label="Bold"><i class="fa-solid fa-bold" aria-hidden="true"></i></button>
          <button type="button" data-command="italic" title="Italic" aria-label="Italic"><i class="fa-solid fa-italic" aria-hidden="true"></i></button>
          <button type="button" data-command="code" title="Inline code" aria-label="Inline code"><i class="fa-solid fa-code" aria-hidden="true"></i></button>
          <span class="toolbar-divider"></span>
          <button type="button" data-command="bullet-list" title="Bulleted list" aria-label="Bulleted list"><i class="fa-solid fa-list-ul" aria-hidden="true"></i></button>
          <button type="button" data-command="ordered-list" title="Numbered list" aria-label="Numbered list"><i class="fa-solid fa-list-ol" aria-hidden="true"></i></button>
          <button type="button" data-command="quote" title="Quote" aria-label="Quote"><i class="fa-solid fa-quote-left" aria-hidden="true"></i></button>
          <button type="button" data-command="rule" title="Horizontal rule" aria-label="Horizontal rule"><i class="fa-solid fa-minus" aria-hidden="true"></i></button>
          <span class="toolbar-divider"></span>
          <button type="button" data-insert-link title="Insert link" aria-label="Insert link"><i class="fa-solid fa-link" aria-hidden="true"></i></button>
          <button type="button" data-insert-image title="Insert image" aria-label="Insert image"><i class="fa-regular fa-image" aria-hidden="true"></i></button>
          <button type="button" data-insert-embed title="Insert embed" aria-label="Insert embed"><i class="fa-solid fa-play" aria-hidden="true"></i></button>
        </div>
        <p class="editor-notice" data-editor-notice hidden></p>
        <article class="document-page" aria-label="Document editor">
          <div class="editor-mount" data-editor-mount></div>
        </article>
      </section>
    </main>
    <input type="file" accept="image/*" data-image-input hidden>
  </div>`;
}

function simplePage(base: string, title: string, body: string) {
  return `
  <main class="simple-page">
    <a class="auth-back" href="${base}/"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i> C&amp;C Notes</a>
    <article>
      <h1>${escapeHtml(title)}</h1>
      ${body}
    </article>
  </main>`;
}

// Static assets live under /assets locally and /docs/assets in the production
// path deployment. Strip the application prefix before asking the assets binding.
app.use('*', async (c, next) => {
  const url = new URL(c.req.url);
  if (!url.pathname.includes('/assets/')) return next();
  const assetPath = url.pathname.replace(/^\/docs(?=\/)/, '');
  const assetUrl = new URL(assetPath + url.search, url.origin);
  return c.env.ASSETS.fetch(new Request(assetUrl, c.req.raw));
});

for (const prefix of ['', '/docs']) {
  app.get(`${prefix}/oauth-client-metadata.json`, (c) => c.json(clientMetadata));

  app.get(`${prefix}/`, (c) => c.html(layout({
    title: 'C&C Notes — Private Markdown notes on AT Protocol',
    description: 'A private Markdown notes app from Coffee & Code, built on AT Protocol Spaces.',
    body: landingBody(prefix),
    base: prefix,
    className: 'landing-body',
  })));

  app.get(`${prefix}/auth`, (c) => c.html(layout({
    title: 'Sign in — C&C Notes',
    description: 'Sign in to C&C Notes with your AT Protocol account.',
    body: authBody(prefix),
    base: prefix,
    className: 'auth-body',
  })));

  app.get(`${prefix}/app`, (c) => c.html(layout({
    title: 'Notes — C&C Notes',
    description: 'Your private C&C Notes drive.',
    body: appBody(prefix),
    base: prefix,
    className: 'app-body',
  })));

  app.get(`${prefix}/app/:rkey`, (c) => c.html(layout({
    title: 'Note — C&C Notes',
    description: 'A private C&C Notes document.',
    body: appBody(prefix, c.req.param('rkey')),
    base: prefix,
    className: 'app-body',
  })));

  app.get(`${prefix}/privacy`, (c) => c.html(layout({
    title: 'Privacy — C&C Notes',
    description: 'Privacy information for C&C Notes.',
    base: prefix,
    className: 'simple-body',
    body: simplePage(prefix, 'Privacy', `
      <p>C&amp;C Notes stores your documents in your own AT Protocol personal data server as records in your private <code>cc.coffeencode.drive</code> Space. Coffee &amp; Code does not operate a separate document database for your notes.</p>
      <p>Authentication is handled by your AT Protocol account provider through OAuth. The application requests permission only for your C&amp;C drive Space and image blobs used in notes.</p>
    `),
  })));

  app.get(`${prefix}/terms`, (c) => c.html(layout({
    title: 'Terms — C&C Notes',
    description: 'Terms of use for C&C Notes.',
    base: prefix,
    className: 'simple-body',
    body: simplePage(prefix, 'Terms', `
      <p>C&amp;C Notes is provided as an independent writing tool from Coffee &amp; Code. You are responsible for the content you write and for complying with your AT Protocol account provider's terms.</p>
      <p>Because notes live in your own account repository, availability and retention also depend on your account provider.</p>
    `),
  })));
}

app.get('/docs', (c) => c.redirect('/docs/', 302));

app.all('*', (c) => c.html(layout({
  title: 'Page not found — C&C Notes',
  description: 'The requested page could not be found.',
  base: baseFor(new URL(c.req.url).pathname),
  className: 'simple-body',
  body: simplePage(baseFor(new URL(c.req.url).pathname), 'Page not found', '<p>The page you requested does not exist. Return to the C&amp;C Notes home page.</p>'),
}), 404));

export default {
  fetch: app.fetch,
};
