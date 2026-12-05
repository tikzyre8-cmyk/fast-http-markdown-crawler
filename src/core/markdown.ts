import * as cheerio from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import type { ExtractedMarkdownDocument } from './types.js';

export interface MarkdownExtractionOptions {
  stripBoilerplate: boolean;
  extractMainContent: boolean;
  maxMarkdownChars: number;
}

const BOILERPLATE_CHROME_SELECTORS = [
  'nav',
  'footer',
  '[role="navigation"]',
  '[role="contentinfo"]',
  '[role="search"]',
  '[id*="cookie" i]',
  '[class*="cookie" i]',
  '[id*="consent" i]',
  '[class*="consent" i]',
  '[id*="onetrust" i]',
  '[class*="onetrust" i]',
  '[id*="cookiebot" i]',
  '[class*="cookiebot" i]',
  '[aria-label*="cookie" i]',
  '[aria-label*="consent" i]',
  'ins.adsbygoogle',
  '[id*="google_ads" i]',
  '[class*="advertisement" i]',
  '[aria-label*="advertisement" i]',
  '[class*="ad-slot" i]',
  '[class*="ad-container" i]',
  '[class*="share-buttons" i]',
  '[class*="social-share" i]',
  '[class*="newsletter" i]',
  '[class*="breadcrumb" i]',
  '[aria-label="Breadcrumb" i]',
  '.skip-link',
  '.skip-to-content',
];

const ALWAYS_STRIP_SELECTORS = [
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'object',
  'embed',
  'canvas',
  'svg',
  'dialog',
  '[hidden]',
  '[aria-hidden="true"]',
  '.sr-only',
  '.visually-hidden',
  'div[class*="language-"] > span.lang',
  '.vp-copy-ignore',
];

const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'dd',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'ul',
]);

function collapseSpaces(text: string): string {
  return text.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
}

function normalizeHostForLinkCompare(hostname: string): string {
  return hostname.replace(/^www\./i, '').toLowerCase();
}

function safeResolveHttpUrl(rawHref: string | null | undefined, baseUrl: string): string | null {
  if (!rawHref) return null;
  const trimmed = rawHref.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('#') ||
    lower.startsWith('javascript:') ||
    lower.startsWith('mailto:') ||
    lower.startsWith('tel:') ||
    lower.startsWith('data:') ||
    lower.startsWith('sms:')
  ) {
    return null;
  }

  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

function extractPublishedAtFromJsonLd($: cheerio.CheerioAPI): {
  publishedAt: string | null;
  author: string | null;
} {
  let publishedAt: string | null = null;
  let author: string | null = null;

  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }

    const rec = node as Record<string, unknown>;
    if (!publishedAt && typeof rec.datePublished === 'string' && rec.datePublished.trim()) {
      publishedAt = rec.datePublished.trim();
    }
    if (!author && rec.author) {
      if (typeof rec.author === 'string' && rec.author.trim()) {
        author = rec.author.trim();
      } else if (Array.isArray(rec.author)) {
        const first = rec.author[0] as Record<string, unknown> | undefined;
        if (first && typeof first.name === 'string' && first.name.trim()) {
          author = first.name.trim();
        }
      } else if (typeof rec.author === 'object') {
        const name = (rec.author as Record<string, unknown>).name;
        if (typeof name === 'string' && name.trim()) {
          author = name.trim();
        }
      }
    }

    if (rec['@graph']) {
      walk(rec['@graph']);
    }
  };

  $('script[type*="ld+json" i]').each((_, el) => {
    const raw = $(el).text().trim();
    if (!raw) return;
    try {
      walk(JSON.parse(raw));
    } catch {
      // Ignore invalid JSON-LD blocks
    }
  });

  return { publishedAt, author };
}

function detectCodeLanguage($el: cheerio.Cheerio<Element>, $: cheerio.CheerioAPI): string {
  const codeEl = $el.find('code').first();
  const candidates = [
    codeEl.attr('class') ?? '',
    $el.attr('class') ?? '',
    $el.parent().attr('class') ?? '',
    $el.closest('[class*="language-"], [class*="lang-"]').attr('class') ?? '',
    codeEl.attr('data-language') ?? '',
    $el.attr('data-language') ?? '',
  ];

  for (const candidate of candidates) {
    const langMatch = /(?:language-|lang-)([a-z0-9_+#-]+)/i.exec(candidate);
    if (langMatch) return langMatch[1].toLowerCase();
  }

  const dataLang = (codeEl.attr('data-language') ?? $el.attr('data-language') ?? '').trim();
  if (/^[a-z0-9_+#-]+$/i.test(dataLang)) return dataLang.toLowerCase();
  return '';
}

function isProtectedContentRoot(
  el: AnyNode,
  $: cheerio.CheerioAPI,
  activeRoot: AnyNode | null,
): boolean {
  const $el = $(el);
  if (
    activeRoot &&
    (el === activeRoot || ('tagName' in activeRoot && $el.find(activeRoot).length > 0))
  ) {
    return true;
  }
  return $el.find('main, article, [role="main"]').length > 0;
}

function selectMainContentRoot($: cheerio.CheerioAPI): cheerio.Cheerio<AnyNode> {
  const body = $('body').first();
  const bodyLen = collapseSpaces(body.text()).length;

  const candidates = [
    'main',
    '[role="main"]',
    'article',
    '#main-content',
    '#content',
    '.main-content',
    '.post-content',
    '.article-content',
    '.markdown-body',
    '.prose',
  ];

  for (const selector of candidates) {
    const matches = $(selector);
    if (matches.length === 0) continue;

    // If multiple <article> cards exist (e.g. blog index), prefer <main> or full body over just the first card.
    if (selector === 'article' && matches.length > 1) continue;

    const first = matches.first();
    const textLen = collapseSpaces(first.text()).length;
    const threshold = selector === 'main' || selector === '[role="main"]' || selector === 'article' ? 80 : 160;
    if (textLen >= threshold && (bodyLen === 0 || textLen >= bodyLen * 0.12)) {
      return first;
    }
  }

  return body.length > 0 ? body : $.root().children().first();
}

function wrapInlineMarker(marker: string, inner: string): string {
  const leading = /^\s+/.exec(inner)?.[0] ?? '';
  const trailing = /\s+$/.exec(inner)?.[0] ?? '';
  const core = inner.trim();
  if (!core) return '';
  return `${leading}${marker}${core}${marker}${trailing}`;
}

function formatInlineCode(text: string): string {
  const collapsed = text.replace(/\r?\n/g, ' ').trim();
  if (!collapsed) return '';
  if (collapsed.includes('`')) {
    return `\`\` ${collapsed} \`\``;
  }
  return `\`${collapsed}\``;
}

function renderTable($table: cheerio.Cheerio<Element>, renderInline: (node: AnyNode) => string): string {
  const rows: string[][] = [];

  $table.find('tr').each((_, tr) => {
    const cells: string[] = [];
    const $tr = $table.find(tr);
    // Avoid nesting tables inside tables flattening weirdly
    if ($tr.closest('table')[0] !== $table[0]) return;

    $tr.children('th, td').each((__, cell) => {
      const text = collapseSpaces(renderInline(cell)).replace(/\|/g, '\\|');
      cells.push(text);
    });

    if (cells.length > 0 && cells.some((c) => c.length > 0)) {
      rows.push(cells);
    }
  });

  if (rows.length === 0) return '';
  const colCount = Math.max(...rows.map((r) => r.length));
  if (colCount <= 1 && rows.length === 1) {
    // Single-cell layout table: emit plain content instead of a 1x1 table
    return `\n\n${rows[0][0]}\n\n`;
  }

  const normalizeRow = (row: string[]) => {
    const padded = [...row];
    while (padded.length < colCount) padded.push('');
    return `| ${padded.join(' | ')} |`;
  };

  const header = normalizeRow(rows[0]);
  const separator = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
  const bodyRows = rows.slice(1).map(normalizeRow);

  return `\n\n${[header, separator, ...bodyRows].join('\n')}\n\n`;
}

function convertDomToMarkdown(
  $root: cheerio.Cheerio<AnyNode>,
  $: cheerio.CheerioAPI,
  baseUrl: string,
): string {
  const renderChildren = (node: AnyNode, listDepth = 0, inAnchor = false): string => {
    if (!('children' in node) || !Array.isArray(node.children)) return '';
    let out = '';
    for (const child of node.children) {
      out += renderNode(child, listDepth, inAnchor);
    }
    return out;
  };

  const renderInlineContent = (node: AnyNode, inAnchor = false): string => {
    return renderChildren(node, 0, inAnchor).replace(/\n+/g, ' ');
  };

  const renderList = ($list: cheerio.Cheerio<Element>, ordered: boolean, depth: number): string => {
    const lines: string[] = [];
    const indent = '  '.repeat(depth);
    let itemNum = Number.parseInt($list.attr('start') ?? '1', 10);
    if (!Number.isFinite(itemNum) || itemNum < 1) itemNum = 1;

    $list.children('li').each((_, liEl) => {
      const $li = $(liEl);
      const checkbox = $li.children('input[type="checkbox"]').first();
      let taskPrefix = '';
      if (checkbox.length > 0) {
        taskPrefix = checkbox.is(':checked') ? '[x] ' : '[ ] ';
        checkbox.remove();
      }

      const nestedChunks: string[] = [];
      const inlineChunks: string[] = [];

      for (const child of liEl.children) {
        if (child.type === 'tag' && (child.tagName === 'ul' || child.tagName === 'ol')) {
          nestedChunks.push(renderList($(child), child.tagName === 'ol', depth + 1).trimEnd());
        } else {
          inlineChunks.push(renderNode(child, depth + 1));
        }
      }

      const inlineText = inlineChunks
        .join('')
        .replace(/\n{2,}/g, '\n')
        .split('\n')
        .map((part) => part.trim())
        .filter(Boolean)
        .join(' ');

      const bullet = ordered ? `${itemNum++}.` : '-';
      if (inlineText || taskPrefix) {
        lines.push(`${indent}${bullet} ${taskPrefix}${inlineText}`.trimEnd());
      }
      for (const nested of nestedChunks) {
        if (nested) lines.push(nested);
      }
    });

    if (lines.length === 0) return '';
    return depth === 0 ? `\n\n${lines.join('\n')}\n\n` : `\n${lines.join('\n')}`;
  };

  const renderNode = (node: AnyNode, listDepth = 0, inAnchor = false): string => {
    if (node.type === 'text') {
      const raw = node.data ?? '';
      if (!raw) return '';
      // Collapse pure formatting whitespace in HTML source while preserving single inline spaces
      return raw.replace(/[\t\r\n]+/g, ' ').replace(/ {2,}/g, ' ');
    }

    if (node.type !== 'tag') return '';

    const tag = node.tagName.toLowerCase();
    const $el = $(node);

    if (tag === 'br') return '  \n';
    if (tag === 'hr') return '\n\n---\n\n';

    if (tag === 'pre') {
      // Clone and remove UI copy buttons often embedded inside <pre>
      const clone = $el.clone();
      clone.find('button').remove();
      const lang = detectCodeLanguage($el, $);
      const rawCode = clone.text().replace(/\r\n/g, '\n').replace(/^\n+|\n+$/g, '');
      if (!rawCode.trim()) return '';
      const fence = rawCode.includes('```') ? '````' : '```';
      return `\n\n${fence}${lang}\n${rawCode}\n${fence}\n\n`;
    }

    if (tag === 'code' || tag === 'kbd' || tag === 'samp') {
      return formatInlineCode($el.text());
    }

    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      // Strip decorative permalink symbols (# or ¶) commonly placed inside docs headings
      const clone = $el.clone();
      clone.find('a').each((_, a) => {
        const linkText = collapseSpaces($(a).text());
        if (linkText === '#' || linkText === '¶' || linkText === '🔗') {
          $(a).remove();
        }
      });
      const headingText = collapseSpaces(renderInlineContent(clone[0], inAnchor))
        .replace(/^[#¶]+\s+/, '')
        .replace(/\s+[#¶]+$/, '');
      if (!headingText) return '';
      if (inAnchor) return `**${headingText}** `;
      return `\n\n${'#'.repeat(level)} ${headingText}\n\n`;
    }

    if (tag === 'strong' || tag === 'b') {
      return wrapInlineMarker('**', renderChildren(node, listDepth, inAnchor));
    }

    if (tag === 'em' || tag === 'i') {
      return wrapInlineMarker('*', renderChildren(node, listDepth, inAnchor));
    }

    if (tag === 'del' || tag === 's') {
      return wrapInlineMarker('~~', renderChildren(node, listDepth, inAnchor));
    }

    if (tag === 'a') {
      const rawHref = $el.attr('href');
      const inner = collapseSpaces(renderInlineContent(node, true));
      if (!inner) return '';
      if (inner === '#' || inner === '¶') return '';
      const resolved = safeResolveHttpUrl(rawHref, baseUrl);
      if (!resolved) return inner;
      return `[${inner}](${resolved})`;
    }

    if (tag === 'img') {
      const width = Number.parseInt($el.attr('width') ?? '', 10);
      const height = Number.parseInt($el.attr('height') ?? '', 10);
      if ((width === 1 && height === 1) || $el.attr('aria-hidden') === 'true') {
        return '';
      }
      const alt = collapseSpaces($el.attr('alt') ?? '');
      const rawSrc = $el.attr('src') || $el.attr('data-src');
      const resolvedSrc = safeResolveHttpUrl(rawSrc, baseUrl);
      if (!resolvedSrc || !alt) return '';
      return `![${alt}](${resolvedSrc})`;
    }

    if (tag === 'blockquote') {
      const inner = renderChildren(node, listDepth)
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (!inner) return '';
      const quoted = inner
        .split('\n')
        .map((line) => (line.trim() ? `> ${line}` : '>'))
        .join('\n');
      return `\n\n${quoted}\n\n`;
    }

    if (tag === 'ul') return renderList($el, false, listDepth);
    if (tag === 'ol') return renderList($el, true, listDepth);
    if (tag === 'table') return renderTable($el, renderInlineContent);

    if (tag === 'dt') {
      const text = collapseSpaces(renderInlineContent(node));
      return text ? `\n\n**${text}**\n` : '';
    }
    if (tag === 'dd') {
      const text = collapseSpaces(renderInlineContent(node));
      return text ? `: ${text}\n\n` : '';
    }

    if (tag === 'button' || tag === 'input' || tag === 'select' || tag === 'textarea') {
      return '';
    }

    if (tag === 'label') {
      const inner = collapseSpaces(renderInlineContent(node));
      return inner ? `${inner} ` : '';
    }

    const inner = renderChildren(node, listDepth, inAnchor);
    if (!inner.trim()) return '';

    if (BLOCK_TAGS.has(tag)) {
      return inAnchor ? ` ${inner.trim()} ` : `\n\n${inner.trim()}\n\n`;
    }
    return inner;
  };

  const rootEl = $root[0];
  if (!rootEl) return '';

  const rawMarkdown = renderChildren(rootEl, 0);
  return rawMarkdown
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function countReadableWords(markdown: string): number {
  if (!markdown.trim()) return 0;
  const plain = markdown
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[a-z0-9_+#-]*/gi, ' '))
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#>*`~|_]+/g, ' ')
    .trim();

  if (!plain) return 0;
  return plain.split(/\s+/).filter((token) => /[a-z0-9]/i.test(token)).length;
}

export function estimateTokens(markdown: string): number {
  if (!markdown) return 0;
  return Math.ceil(markdown.length / 4);
}

export function truncateMarkdownCleanly(markdown: string, maxChars: number): string {
  if (maxChars <= 0 || markdown.length <= maxChars) return markdown;
  const sliced = markdown.slice(0, maxChars);
  const lastBreak = Math.max(sliced.lastIndexOf('\n\n'), sliced.lastIndexOf(' '));
  const cleanCut = lastBreak > maxChars * 0.6 ? sliced.slice(0, lastBreak) : sliced;
  return `${cleanCut.trimEnd()}\n\n...[truncated]`;
}

/**
 * Parses HTML, strips boilerplate, extracts metadata + links, and converts content to clean Markdown.
 */
export function extractMarkdownFromHtml(
  html: string,
  finalUrl: string,
  options: MarkdownExtractionOptions,
): ExtractedMarkdownDocument {
  const $ = cheerio.load(html);
  const baseAttr = $('base[href]').first().attr('href');
  const baseUrl = safeResolveHttpUrl(baseAttr, finalUrl) ?? finalUrl;

  // 1. Extract metadata prior to DOM stripping
  const jsonLdMeta = extractPublishedAtFromJsonLd($);

  const metaByName = (key: string): string | null => {
    const val =
      $(`meta[name="${key}" i]`).first().attr('content') ??
      $(`meta[property="${key}" i]`).first().attr('content') ??
      $(`meta[itemprop="${key}" i]`).first().attr('content');
    return val ? collapseSpaces(val) || null : null;
  };

  const title =
    collapseSpaces($('title').first().text()) ||
    metaByName('og:title') ||
    metaByName('twitter:title') ||
    collapseSpaces($('h1').first().text()) ||
    null;

  const description =
    metaByName('description') ||
    metaByName('og:description') ||
    metaByName('twitter:description') ||
    null;

  const canonicalHref = $('link[rel~="canonical" i]').first().attr('href');
  const canonicalUrl = safeResolveHttpUrl(canonicalHref, baseUrl);

  const rawLang =
    $('html').first().attr('lang') ??
    metaByName('og:locale') ??
    $('meta[http-equiv="content-language" i]').first().attr('content') ??
    null;
  const language = rawLang ? collapseSpaces(rawLang) : null;

  const publishedAt =
    metaByName('article:published_time') ||
    metaByName('og:published_time') ||
    metaByName('publish-date') ||
    metaByName('pubdate') ||
    metaByName('date') ||
    metaByName('dc.date.issued') ||
    metaByName('datePublished') ||
    jsonLdMeta.publishedAt ||
    (() => {
      const dt =
        $('article time[datetime], main time[datetime], time[datetime]').first().attr('datetime') ??
        '';
      return collapseSpaces(dt) || null;
    })();

  const author =
    metaByName('author') ||
    metaByName('article:author') ||
    jsonLdMeta.author ||
    null;

  const siteName = metaByName('og:site_name');
  const ogImage = safeResolveHttpUrl(metaByName('og:image'), baseUrl);

  // 2. Extract deduplicated internal and external HTTP/HTTPS links before boilerplate stripping
  const pageHostnameNorm = normalizeHostForLinkCompare(new URL(finalUrl).hostname);
  const internalSet = new Set<string>();
  const externalSet = new Set<string>();

  $('a[href]').each((_, el) => {
    const resolved = safeResolveHttpUrl($(el).attr('href'), baseUrl);
    if (!resolved) return;
    try {
      const u = new URL(resolved);
      u.hash = '';
      const clean = u.toString();
      if (normalizeHostForLinkCompare(u.hostname) === pageHostnameNorm) {
        internalSet.add(clean);
      } else {
        externalSet.add(clean);
      }
    } catch {
      // Ignore malformed link
    }
  });

  // 3. Strip non-content elements and select content root
  $(ALWAYS_STRIP_SELECTORS.join(', ')).remove();

  const contentRoot = options.extractMainContent
    ? selectMainContentRoot($)
    : $('body').first().length > 0
      ? $('body').first()
      : $.root().children().first();

  const activeRootEl = contentRoot[0] ?? null;

  // Preserve leading document H1 if it lives outside <main>/<article>
  let leadingH1: string | null = null;
  if (options.extractMainContent && contentRoot.find('h1').length === 0) {
    const docH1 = collapseSpaces($('h1').first().text());
    if (docH1) leadingH1 = docH1;
  }

  if (options.stripBoilerplate) {
    for (const selector of BOILERPLATE_CHROME_SELECTORS) {
      $(selector).each((_, el) => {
        if (!isProtectedContentRoot(el, $, activeRootEl)) {
          $(el).remove();
        }
      });
    }

    // Remove site chrome <header> and <aside> that sit outside <article> or host <nav>
    $('header').each((_, el) => {
      const $el = $(el);
      const insideArticle = $el.closest('article').length > 0;
      if (!insideArticle && !isProtectedContentRoot(el, $, activeRootEl)) {
        if ($el.find('nav, [role="navigation"]').length > 0 || $el.attr('role') === 'banner' || $el.find('h1').length === 0) {
          $el.remove();
        }
      }
    });

    $('aside').each((_, el) => {
      if (!isProtectedContentRoot(el, $, activeRootEl)) {
        $(el).remove();
      }
    });
  }

  // 4. Convert DOM to clean Markdown
  let markdown = convertDomToMarkdown(contentRoot, $, baseUrl);
  if (leadingH1 && !markdown.startsWith(`# ${leadingH1}`)) {
    markdown = markdown ? `# ${leadingH1}\n\n${markdown}` : `# ${leadingH1}`;
  }

  if (options.maxMarkdownChars > 0) {
    markdown = truncateMarkdownCleanly(markdown, options.maxMarkdownChars);
  }

  return {
    title,
    description,
    canonicalUrl,
    language,
    publishedAt,
    author,
    siteName,
    ogImage,
    markdown,
    wordCount: countReadableWords(markdown),
    estimatedTokens: estimateTokens(markdown),
    internalLinks: [...internalSet],
    externalLinks: [...externalSet],
  };
}

/**
 * Normalizes raw text/markdown documents (such as /llms.txt or .md files) into a structured page document.
 */
export function extractMarkdownFromPlainText(
  text: string,
  finalUrl: string,
  maxMarkdownChars: number,
): ExtractedMarkdownDocument {
  let markdown = text.replace(/\r\n/g, '\n').trim();
  const h1Match = /^#\s+(.+)$/m.exec(markdown);
  const title = h1Match ? h1Match[1].trim() : null;

  const linkRe = /\[[^\]]+\]\((https?:\/\/[^)\s]+)\)/g;
  const pageHostnameNorm = normalizeHostForLinkCompare(new URL(finalUrl).hostname);
  const internalSet = new Set<string>();
  const externalSet = new Set<string>();

  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(markdown)) !== null) {
    try {
      const u = new URL(m[1]);
      u.hash = '';
      const clean = u.toString();
      if (normalizeHostForLinkCompare(u.hostname) === pageHostnameNorm) {
        internalSet.add(clean);
      } else {
        externalSet.add(clean);
      }
    } catch {
      // Ignore invalid URL
    }
  }

  if (maxMarkdownChars > 0) {
    markdown = truncateMarkdownCleanly(markdown, maxMarkdownChars);
  }

  return {
    title,
    description: null,
    canonicalUrl: finalUrl,
    language: null,
    publishedAt: null,
    author: null,
    siteName: null,
    ogImage: null,
    markdown,
    wordCount: countReadableWords(markdown),
    estimatedTokens: estimateTokens(markdown),
    internalLinks: [...internalSet],
    externalLinks: [...externalSet],
  };
}
