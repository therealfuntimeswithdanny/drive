import { defaultValueCtx, Editor, editorViewCtx, rootCtx } from '@milkdown/core';
import { listener, ListenerManager, listenerCtx } from '@milkdown/plugin-listener';
import { commonmark } from '@milkdown/preset-commonmark';
import { gfm } from '@milkdown/preset-gfm';
import { callCommand, getMarkdown } from '@milkdown/utils';
import {
  insertHrCommand,
  insertImageCommand,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleLinkCommand,
  toggleStrongCommand,
  turnIntoTextCommand,
  wrapInBlockquoteCommand,
  wrapInBulletListCommand,
  wrapInHeadingCommand,
  wrapInOrderedListCommand,
} from '@milkdown/preset-commonmark';

export type MarkdownEditorEvents = {
  onMarkdownChanged: (markdown: string) => void;
};

function replaceAllLiteral(input: string, search: string, replacement: string) {
  return search ? input.split(search).join(replacement) : input;
}

function safeExternalUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  try {
    const url = new URL(/^mailto:/i.test(trimmed) ? trimmed : /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (!/^https?:$|^mailto:$/i.test(url.protocol)) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

export class MarkdownDocumentEditor {
  private editor: Editor | undefined;
  private listenerManager = new ListenerManager();
  private objectToCanonical = new Map<string, string>();
  private objectUrls = new Set<string>();
  private currentMarkdown = '';

  constructor(
    private readonly mount: HTMLElement,
    private readonly events: MarkdownEditorEvents,
  ) {}

  async create(markdown: string) {
    if (this.editor) await this.destroy();
    this.listenerManager = new ListenerManager();
    this.currentMarkdown = markdown;
    this.listenerManager.markdownUpdated((_ctx, next) => {
      this.currentMarkdown = next;
      this.events.onMarkdownChanged(this.serialize());
    });
    this.editor = Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, this.mount);
        ctx.set(defaultValueCtx, markdown);
        ctx.set(listenerCtx, this.listenerManager);
      })
      .use(commonmark)
      .use(gfm)
      .use(listener);
    await this.editor.create();
  }

  async destroy() {
    const hadEditor = Boolean(this.editor);
    if (this.editor) {
      await this.editor.destroy().catch(() => undefined);
      this.editor = undefined;
    }
    if (hadEditor) this.mount.replaceChildren();
    for (const url of this.objectUrls) URL.revokeObjectURL(url);
    this.objectUrls.clear();
    this.objectToCanonical.clear();
  }

  markdown() {
    if (!this.editor) return this.serialize(this.currentMarkdown);
    return this.serialize(this.editor.action(getMarkdown()));
  }

  private serialize(markdown = this.currentMarkdown) {
    let output = markdown;
    for (const [objectUrl, canonical] of this.objectToCanonical) {
      output = replaceAllLiteral(output, objectUrl, canonical);
    }
    return output;
  }

  registerObjectUrl(objectUrl: string, canonicalUri: string) {
    this.objectToCanonical.set(objectUrl, canonicalUri);
    this.objectUrls.add(objectUrl);
  }

  canonicalImageUris(markdown: string) {
    const uris = new Set<string>();
    const pattern = /!\[[^\]]*\]\((atblob:\/\/did:[^)\s]+)(?:\s+[^)]*)?\)/g;
    for (const match of markdown.matchAll(pattern)) {
      const uri = match[1];
      if (uri) uris.add(uri);
    }
    return [...uris];
  }

  displayUrlForCanonical(canonicalUri: string, blob: Blob) {
    for (const [objectUrl, canonical] of this.objectToCanonical) {
      if (canonical === canonicalUri) return objectUrl;
    }
    const objectUrl = URL.createObjectURL(blob);
    this.registerObjectUrl(objectUrl, canonicalUri);
    return objectUrl;
  }

  prepareMarkdownForDisplay(markdown: string, resolveImage: (canonicalUri: string) => string | undefined) {
    let output = markdown;
    for (const canonicalUri of this.canonicalImageUris(markdown)) {
      const displayUrl = resolveImage(canonicalUri);
      if (displayUrl) output = replaceAllLiteral(output, canonicalUri, displayUrl);
    }
    return output;
  }

  run(command: string) {
    if (!this.editor) return;
    const action = (() => {
      switch (command) {
        case 'paragraph': return callCommand(turnIntoTextCommand.key);
        case 'h1': return callCommand(wrapInHeadingCommand.key, 1);
        case 'h2': return callCommand(wrapInHeadingCommand.key, 2);
        case 'h3': return callCommand(wrapInHeadingCommand.key, 3);
        case 'bold': return callCommand(toggleStrongCommand.key);
        case 'italic': return callCommand(toggleEmphasisCommand.key);
        case 'code': return callCommand(toggleInlineCodeCommand.key);
        case 'quote': return callCommand(wrapInBlockquoteCommand.key);
        case 'bullet-list': return callCommand(wrapInBulletListCommand.key);
        case 'ordered-list': return callCommand(wrapInOrderedListCommand.key);
        case 'rule': return callCommand(insertHrCommand.key);
        default: return undefined;
      }
    })();
    if (action) this.editor.action(action);
  }

  insertImage(displayUrl: string, alt: string) {
    if (!this.editor) return;
    this.editor.action(callCommand(insertImageCommand.key, { src: displayUrl, alt, title: alt }));
  }

  insertLink() {
    if (!this.editor) return;
    const input = window.prompt('Link URL');
    if (!input) return;
    const href = safeExternalUrl(input);
    if (!href) {
      window.alert('Enter a valid http, https, or mailto URL.');
      return;
    }
    const view = this.editor.action((ctx) => ctx.get(editorViewCtx));
    const { from, to } = view.state.selection;
    if (from !== to) {
      this.editor.action(callCommand(toggleLinkCommand.key, { href }));
      return;
    }
    const label = window.prompt('Link text', href) || href;
    const linkType = view.state.schema.marks.link;
    if (!linkType) return;
    const node = view.state.schema.text(label, [linkType.create({ href })]);
    view.dispatch(view.state.tr.replaceSelectionWith(node));
    view.focus();
  }

  insertEmbed() {
    if (!this.editor) return;
    const input = window.prompt('Embed URL');
    if (!input) return;
    const href = safeExternalUrl(input);
    if (!href || !/^https?:$/.test(new URL(href).protocol)) {
      window.alert('Enter a valid http or https embed URL.');
      return;
    }
    const label = window.prompt('Embed title', 'Embedded media') || 'Embedded media';
    const view = this.editor.action((ctx) => ctx.get(editorViewCtx));
    const linkType = view.state.schema.marks.link;
    if (!linkType) return;
    const node = view.state.schema.text(label, [linkType.create({ href, title: 'Embedded media' })]);
    view.dispatch(view.state.tr.replaceSelectionWith(node));
    view.focus();
  }
}
