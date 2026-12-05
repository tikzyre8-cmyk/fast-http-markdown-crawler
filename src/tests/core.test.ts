import assert from 'node:assert/strict';
import test from 'node:test';
import { crawlMarkdownPages } from '../core/crawler.js';
import {
  isPathAllowedByRobots,
  parseLlmsTxt,
  parseRobotsTxt,
  parseSitemapXml,
} from '../core/llms.js';
import {
  countReadableWords,
  estimateTokens,
  extractMarkdownFromHtml,
  truncateMarkdownCleanly,
} from '../core/markdown.js';
import { InputValidationError, normalizeTargetUrl, validateInput } from '../utils/validate.js';

test('validateInput & normalizeTargetUrl handle single url, batch urls, defaults, and restricted hosts', () => {
  const defaults = validateInput({});
  assert.equal(defaults.seedUrls.length, 5);

  const explicitEmpty = validateInput({ urls: [] });
  assert.equal(explicitEmpty.seedUrls.length, 0);

  assert.equal(normalizeTargetUrl('docs.apify.com/platform#intro'), 'https://docs.apify.com/platform');

  const singleOverride = validateInput({
    url: 'https://example.org/docs',
    urls: [
      'https://docs.apify.com/academy',
      'https://modelcontextprotocol.io/introduction',
      'https://hono.dev/docs/',
      'https://simonwillison.net/',
      'https://en.wikipedia.org/wiki/Model_Context_Protocol',
    ],
    maxPages: 10,
  });
  assert.deepEqual(singleOverride.seedUrls, ['https://example.org/docs']);
  assert.equal(singleOverride.maxPages, 10);

  const batch = validateInput({
    urls: ['https://example.com/a', 'https://example.com/a#section', { url: 'example.org/b' }],
  });
  assert.deepEqual(batch.seedUrls, ['https://example.com/a', 'https://example.org/b']);

  assert.throws(() => validateInput({ url: 'http://127.0.0.1:8080/admin' }), InputValidationError);
  assert.throws(() => validateInput({ url: 'ftp://example.com/file' }), InputValidationError);
});

test('extractMarkdownFromHtml strips boilerplate, extracts metadata & links, and produces clean GFM Markdown', () => {
  const html = `
    <!doctype html>
    <html lang="en-US">
      <head>
        <title>Building Fast RAG Crawlers | Apex Blog</title>
        <meta name="description" content="Pure HTTP Markdown extraction without Chromium overhead." />
        <meta property="article:published_time" content="2026-11-15T10:00:00Z" />
        <meta name="author" content="Ada Lovelace" />
        <meta property="og:site_name" content="Apex Engineering" />
        <link rel="canonical" href="/blog/fast-rag-crawlers" />
      </head>
      <body>
        <header role="banner">
          <nav><a href="/home">Home</a><a href="/pricing">Pricing</a></nav>
        </header>
        <div id="cookie-consent-banner">Accept all cookies to continue</div>
        <main>
          <article>
            <h1>Building Fast RAG Crawlers <a href="#top">#</a></h1>
            <p>Read the <a href="/docs/intro">intro guide</a> or visit <a href="https://openai.com">OpenAI</a>.</p>
            <p>Use <strong>clean Markdown</strong> and <code>fetch()</code> instead of headless browsers.</p>
            <pre><code class="language-ts"><button>Copy</button>const res = await fetch('https://example.com');
console.log(res.status);</code></pre>
            <ul>
              <li>Fast HTTP fetches</li>
              <li>Zero Chromium RAM
                <ul><li>Runs in 128 MB</li></ul>
              </li>
            </ul>
            <table>
              <tr><th>Metric</th><th>Value</th></tr>
              <tr><td>RAM</td><td>64 MB</td></tr>
            </table>
            <blockquote>Simplicity scales.</blockquote>
          </article>
        </main>
        <aside class="sidebar">Related links</aside>
        <footer>Copyright 2026 Apex Automation Labs</footer>
        <script>console.log('noise');</script>
      </body>
    </html>
  `;

  const extracted = extractMarkdownFromHtml(html, 'https://apex.example/blog/fast-rag-crawlers', {
    stripBoilerplate: true,
    extractMainContent: true,
    maxMarkdownChars: 0,
  });

  assert.equal(extracted.title, 'Building Fast RAG Crawlers | Apex Blog');
  assert.equal(extracted.description, 'Pure HTTP Markdown extraction without Chromium overhead.');
  assert.equal(extracted.canonicalUrl, 'https://apex.example/blog/fast-rag-crawlers');
  assert.equal(extracted.language, 'en-US');
  assert.equal(extracted.publishedAt, '2026-11-15T10:00:00Z');
  assert.equal(extracted.author, 'Ada Lovelace');
  assert.equal(extracted.siteName, 'Apex Engineering');

  assert.ok(extracted.markdown.includes('# Building Fast RAG Crawlers'));
  assert.ok(extracted.markdown.includes('[intro guide](https://apex.example/docs/intro)'));
  assert.ok(extracted.markdown.includes('[OpenAI](https://openai.com/)'));
  assert.ok(extracted.markdown.includes('```ts\nconst res = await fetch'));
  assert.ok(!extracted.markdown.includes('Copy'));
  assert.ok(extracted.markdown.includes('| Metric | Value |'));
  assert.ok(extracted.markdown.includes('> Simplicity scales.'));
  assert.ok(!extracted.markdown.includes('Accept all cookies'));
  assert.ok(!extracted.markdown.includes('Copyright 2026'));
  assert.ok(!extracted.markdown.includes('Related links'));

  assert.ok(extracted.wordCount >= 20);
  assert.equal(extracted.estimatedTokens, estimateTokens(extracted.markdown));
  assert.ok(extracted.internalLinks.includes('https://apex.example/docs/intro'));
  assert.ok(extracted.externalLinks.includes('https://openai.com/'));
});

test('parseLlmsTxt & parseSitemapXml & parseRobotsTxt parse standard formats accurately', () => {
  const llms = `
# Apex Docs
> Lightweight APIs for autonomous AI agents.

## Core Guides
- [Quickstart](/docs/quickstart): Get running in 60 seconds
- [API Reference](https://docs.apex.example/api): Full OpenAPI spec
  `;

  const parsedLlms = parseLlmsTxt(llms, 'https://docs.apex.example');
  assert.equal(parsedLlms.title, 'Apex Docs');
  assert.equal(parsedLlms.summary, 'Lightweight APIs for autonomous AI agents.');
  assert.equal(parsedLlms.linksCount, 2);
  assert.equal(parsedLlms.sections[0]?.heading, 'Core Guides');
  assert.equal(parsedLlms.sections[0]?.links[0]?.url, 'https://docs.apex.example/docs/quickstart');

  const sitemapXml = `
    <?xml version="1.0" encoding="UTF-8"?>
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://docs.apex.example/a</loc></url>
      <url><loc><![CDATA[https://docs.apex.example/b?x=1&amp;y=2]]></loc></url>
    </urlset>
  `;
  const parsedSitemap = parseSitemapXml(sitemapXml);
  assert.deepEqual(parsedSitemap.urls, [
    'https://docs.apex.example/a',
    'https://docs.apex.example/b?x=1&y=2',
  ]);

  const robots = parseRobotsTxt('User-agent: *\nDisallow: /private/\nAllow: /private/public-doc\nSitemap: https://docs.apex.example/sitemap.xml');
  assert.equal(isPathAllowedByRobots('/private/secret', robots.rules), false);
  assert.equal(isPathAllowedByRobots('/private/public-doc', robots.rules), true);
  assert.deepEqual(robots.sitemaps, ['https://docs.apex.example/sitemap.xml']);
});

test('crawlMarkdownPages handles redirects, 404s, non-HTML assets, llms.txt, and same_domain BFS', async () => {
  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url === 'https://site.test/llms.txt') {
      return new Response('# Site Test\n> Test docs.\n## Docs\n- [Guide](https://site.test/guide): Main guide\n', {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }
    if (url === 'https://site.test/llms-full.txt') {
      return new Response('# Full Docs\nLots of documentation words here.\n', {
        status: 200,
        headers: { 'content-type': 'text/markdown; charset=utf-8' },
      });
    }
    if (url === 'https://site.test/robots.txt') {
      return new Response('User-agent: *\nAllow: /\n', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      });
    }
    if (url === 'https://site.test/old') {
      return new Response(null, {
        status: 301,
        headers: { location: 'https://site.test/guide' },
      });
    }
    if (url === 'https://site.test/guide') {
      return new Response(
        '<!doctype html><html lang="en"><head><title>Guide</title></head><body><main><h1>Guide</h1><p>Hello world from guide page.</p><a href="/subpage">Subpage</a></main></body></html>',
        { status: 200, headers: { 'content-type': 'text/html' } },
      );
    }
    if (url === 'https://site.test/subpage') {
      return new Response(
        '<!doctype html><html lang="en"><head><title>Subpage</title></head><body><main><h1>Subpage</h1><p>Second level page content.</p></main></body></html>',
        { status: 200, headers: { 'content-type': 'text/html' } },
      );
    }
    if (url === 'https://site.test/file.pdf') {
      return new Response('%PDF-1.4 binary', {
        status: 200,
        headers: { 'content-type': 'application/pdf' },
      });
    }
    return new Response('Not Found', {
      status: 404,
      headers: { 'content-type': 'text/html' },
    });
  };

  // Test 1: urls_only with redirect, non-HTML PDF, and 404
  const optionsBatch = validateInput({
    urls: ['https://site.test/old', 'https://site.test/file.pdf', 'https://site.test/missing'],
    crawlMode: 'urls_only',
    maxPages: 10,
  });
  const batchRun = await crawlMarkdownPages(optionsBatch, mockFetch);
  assert.equal(batchRun.pages.length, 3);
  assert.equal(batchRun.pages[0]?.ok, true);
  assert.equal(batchRun.pages[0]?.redirected, true);
  assert.equal(batchRun.pages[0]?.redirectHops, 1);
  assert.equal(batchRun.pages[0]?.finalUrl, 'https://site.test/guide');
  assert.equal(batchRun.pages[0]?.llmsTxt?.detected, true);
  assert.equal(batchRun.pages[0]?.llmsTxt?.hasLlmsFullTxt, true);

  assert.equal(batchRun.pages[1]?.ok, false);
  assert.ok(batchRun.pages[1]?.skippedReason?.includes('non-HTML'));

  assert.equal(batchRun.pages[2]?.ok, false);
  assert.equal(batchRun.pages[2]?.statusCode, 404);

  // Test 2: same_domain BFS crawl
  const optionsBfs = validateInput({
    url: 'https://site.test/guide',
    crawlMode: 'same_domain',
    maxDepth: 1,
    maxPages: 10,
  });
  const bfsRun = await crawlMarkdownPages(optionsBfs, mockFetch);
  assert.equal(bfsRun.pages.length, 2);
  assert.equal(bfsRun.pages.every((p) => p.ok), true);
  assert.ok(bfsRun.pages.some((p) => p.finalUrl === 'https://site.test/subpage'));
});

test('truncateMarkdownCleanly and countReadableWords stay clean', () => {
  const md = 'One two three four.\n\nFive six seven eight.';
  assert.equal(countReadableWords(md), 8);
  const truncated = truncateMarkdownCleanly(md, 22);
  assert.ok(truncated.endsWith('...[truncated]'));
});
