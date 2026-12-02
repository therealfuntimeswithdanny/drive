import { Window } from 'happy-dom';
import { MarkdownDocumentEditor } from '../src/client/editor';

const window = new Window();
for (const [key, value] of Object.entries({
  window,
  document: window.document,
  navigator: window.navigator,
  HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement,
  Node: window.Node,
  Text: window.Text,
  Element: window.Element,
  DocumentFragment: window.DocumentFragment,
  DOMParser: window.DOMParser,
  XMLSerializer: window.XMLSerializer,
  MutationObserver: window.MutationObserver,
  Selection: window.Selection,
  Range: window.Range,
  CustomEvent: window.CustomEvent,
  Event: window.Event,
  KeyboardEvent: window.KeyboardEvent,
  ClipboardEvent: window.ClipboardEvent,
  DragEvent: window.DragEvent,
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  addEventListener: window.addEventListener.bind(window),
  removeEventListener: window.removeEventListener.bind(window),
  dispatchEvent: window.dispatchEvent.bind(window),
})) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

const mount = window.document.createElement('div');
window.document.body.append(mount);
let changed = 0;
const editor = new MarkdownDocumentEditor(mount as unknown as HTMLElement, {
  onMarkdownChanged: () => { changed += 1; },
});
void (async () => {
  const canonical = 'atblob://did:plc:example/bafyexample';
  const source = `# Hello\n\nThis is **Markdown**.\n\n- one\n- two\n\n![Alt](${canonical} "Alt")\n`;
  const uris = editor.canonicalImageUris(source);
  if (uris.length !== 1 || uris[0] !== canonical) throw new Error(`Image reference scan failed: ${uris.join(',')}`);
  const display = editor.displayUrlForCanonical(canonical, new Blob(['image'], { type: 'image/png' }));
  const prepared = editor.prepareMarkdownForDisplay(source, (uri) => uri === canonical ? display : undefined);
  if (!prepared.includes(display) || prepared.includes(canonical)) throw new Error('Image display preparation failed');
  await editor.create(prepared);
  const markdown = editor.markdown();
  if (!markdown.includes('# Hello') || !markdown.includes('**Markdown**')) {
    throw new Error(`Markdown round-trip failed: ${markdown}`);
  }
  if (!markdown.includes(canonical) || markdown.includes(display)) {
    throw new Error(`Private image reference did not round-trip: ${markdown}`);
  }
  editor.run('h1');
  editor.run('bold');
  editor.run('quote');
  editor.insertImage(display, 'Inserted image');
  const withImage = editor.markdown();
  if ((withImage.match(/!\[/g) || []).length < 2) {
    throw new Error(`Image insertion did not serialize: ${withImage}`);
  }
  await editor.destroy();
  console.log('editor smoke test passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
