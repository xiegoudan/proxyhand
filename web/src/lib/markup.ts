export type MarkupKind = 'xml' | 'html';

/** The tags that never have a closing tag in HTML. */
const HTML_VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

/**
 * Guess whether a textual body is XML or HTML. Content-Type wins; otherwise a
 * document declaration (or a tag pair) is enough to treat it as markup.
 */
export function sniffMarkup(mime: string | undefined, text: string): MarkupKind | null {
  const type = (mime ?? '').toLowerCase();
  const t = text.trimStart();
  if (type.includes('html') || /^<!doctype\s+html/i.test(t) || /^<html[\s>]/i.test(t)) return 'html';
  if (type.includes('xml') || /^<\?xml[\s>]/i.test(t)) return 'xml';
  if (/^<[a-z][\w:.-]*[\s>]/i.test(t) && /<\/[a-z][\w:.-]*>/i.test(t)) return 'xml';
  return null;
}

interface TagInfo {
  name: string;
  closing: boolean;
  selfClosing: boolean;
}

function tagInfo(token: string): TagInfo | null {
  if (!token.startsWith('<')) return null;
  if (token.startsWith('</')) {
    const match = /^<\/\s*([^\s>]+)/.exec(token);
    return match ? { name: match[1].toLowerCase(), closing: true, selfClosing: false } : null;
  }
  if (token.startsWith('<!') || token.startsWith('<?')) return null;
  const match = /^<\s*([^\s/>]+)/.exec(token);
  if (!match) return null;
  return { name: match[1].toLowerCase(), closing: false, selfClosing: /\/\s*>$/.test(token) };
}

/**
 * Lightweight pretty-printer for XML/HTML bodies (no DOM: the viewer also shows
 * malformed payloads). Keeps text, comments, CDATA and processing instructions.
 */
export function formatMarkup(text: string, kind: MarkupKind): string {
  const source = text.replace(/\r\n?/g, '\n');
  const tokens = source.match(
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>|<\/?[A-Za-z][\w:.-]*(?:\s[^<>]*?)?\/?>|[^<]+|</gi,
  );
  if (!tokens) return source;

  const lines: string[] = [];
  const pad = (level: number) => '  '.repeat(Math.max(0, level));
  let depth = 0;
  let textBuf = '';
  const flushText = () => {
    const txt = textBuf.replace(/\s+/g, ' ').trim();
    if (txt) lines.push(pad(depth) + txt);
    textBuf = '';
  };

  for (const raw of tokens) {
    if (!raw) continue;
    if (
      raw.startsWith('<!--') ||
      raw.startsWith('<![CDATA[') ||
      raw.startsWith('<?') ||
      /^<!doctype/i.test(raw)
    ) {
      flushText();
      lines.push(pad(depth) + raw.replace(/\s*\n\s*/g, ' ').trim());
      continue;
    }
    // script/style are raw text: keep the content verbatim instead of tokenizing `<`.
    const rawBlock = /^<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>$/i.exec(raw);
    if (rawBlock) {
      flushText();
      const openEnd = raw.indexOf('>');
      const closeStart = raw.lastIndexOf('</');
      const open = raw.slice(0, openEnd + 1).replace(/\s*\n\s*/g, ' ').trim();
      const inner = raw.slice(openEnd + 1, closeStart);
      const close = raw.slice(closeStart).trim();
      lines.push(pad(depth) + open);
      for (const line of inner.replace(/\r\n?/g, '\n').split('\n')) {
        const trimmed = line.trim();
        if (trimmed) lines.push(pad(depth + 1) + trimmed);
      }
      lines.push(pad(depth) + close);
      continue;
    }
    const info = tagInfo(raw);
    if (!info) {
      textBuf += raw;
      continue;
    }
    flushText();
    if (info.closing) {
      depth = Math.max(0, depth - 1);
      lines.push(pad(depth) + raw.replace(/\s*\n\s*/g, ' ').trim());
      continue;
    }
    lines.push(pad(depth) + raw.replace(/\s*\n\s*/g, ' ').trim());
    const isVoid = kind === 'html' && HTML_VOID.has(info.name);
    if (!info.selfClosing && !isVoid) depth++;
  }
  flushText();
  return lines.join('\n');
}
