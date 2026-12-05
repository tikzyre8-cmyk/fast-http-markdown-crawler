# Fast HTTP Markdown Crawler (RAG, llms.txt & MCP)

Convert any webpage, batch URL list, same-domain site tree, or XML sitemap into **clean, LLM/RAG-ready Markdown**—plus **page metadata**, **word & estimated token counts**, **deduplicated internal/external links**, and **automatic `/llms.txt` & `/llms-full.txt` discovery**—at **\$1.00 per 1,000 extracted pages** (`$0.001 / page`, `$0` start fee) inside **128 MB RAM**.

Built in pure Node.js + TypeScript (`fetch` + `cheerio`)—**zero Playwright, zero Puppeteer, zero headless browsers**.

---

## Why Use This Actor Instead of Browser Scrapers?

- **Pure HTTP Speed in 128 MB RAM:** Native `fetch` with bounded streaming reads, manual redirect tracing (`301`/`302`/`307`/`308` + loop detection), and strict `AbortController` timeouts—no Chromium startup tax or bloated container memory.
- **Automatic `/llms.txt` & `/llms-full.txt` Discovery:** Probes each target origin once per run, validates against SPA HTML soft-404s, and parses `llmstxt.org` sections, links, descriptions, and `/llms-full.txt` word/token sizes.
- **Surgical Boilerplate Stripping:** Removes `<nav>`, `<footer>`, `<script>`, `<style>`, UI `Copy` buttons inside `<pre>`, cookie consent modals, and ad containers while preserving `<main>` / `<article>` content, GFM tables, fenced code blocks with language tags, nested lists, blockquotes, and resolved absolute links.
- **Rich RAG Metadata + Token Budgeting:** Extracts `title`, `description`, `canonicalUrl`, `language`, `publishedAt` (OpenGraph, meta tags, JSON-LD `datePublished`, `<time>`), `author`, `siteName`, `wordCount`, `estimatedTokens`, `internalLinks`, and `externalLinks`.
- **Fair Pay-Per-Event Billing:** You are charged **\$0.001 only for successfully extracted Markdown pages (`ok: true`)**—`404`s, timeouts, and non-HTML assets (PDFs/images) are still reported cleanly in the dataset at **\$0.00 charge**.

---

## Quick Start Input

Click **Start** immediately using the built-in defaults, or customize:

```json
{
  "urls": [
    "https://docs.apify.com/academy",
    "https://modelcontextprotocol.io/introduction",
    "https://hono.dev/docs/",
    "https://simonwillison.net/",
    "https://en.wikipedia.org/wiki/Model_Context_Protocol"
  ],
  "crawlMode": "urls_only",
  "maxPages": 10,
  "detectLlmsTxt": true,
  "stripBoilerplate": true,
  "extractMainContent": true,
  "includeLinks": true
}
```

### Crawl Modes & Key Options
- **`urls` / `url`**: Pass a batch list of URLs (`urls`) or a quick single `url` shorthand for MCP calls.
- **`crawlMode`**:
  - `urls_only` *(default)*: Extract clean Markdown for the exact input URL(s).
  - `same_domain`: Breadth-first crawl of same-domain internal links up to `maxDepth` and `maxPages`.
  - `sitemap`: Auto-discover URLs from `/robots.txt` `Sitemap:` directives, `/sitemap.xml`, or `/sitemap_index.xml` and crawl up to `maxPages`.
- **`maxPages`**: Cost-safety cap (`1`–`5000`, default `10`).
- **`detectLlmsTxt`**: Automatically detect and parse `/llms.txt` and `/llms-full.txt` per origin (`default: true`).
- **`stripBoilerplate` & `extractMainContent`**: Strip site chrome, ads, and cookie banners while targeting `<main>` / `<article>`.
- **`maxMarkdownChars`**: Optional clean boundary truncation (`0` = unlimited) for compact LLM context windows.

---

## Sample Output JSON (Verified Live Cloud Run)

In a verified live Apify Cloud benchmark at **128 MB RAM** across 5 real sites (`docs.apify.com/academy`, `modelcontextprotocol.io/introduction`, `hono.dev/docs/`, `simonwillison.net/`, and `en.wikipedia.org/wiki/Model_Context_Protocol`), the run completed in **2.97s total** (**0.62s** crawl & extraction time), extracting **9,055 words** (**25,062 estimated tokens**) and discovering `/llms.txt` + `/llms-full.txt` across all 3 documentation domains using **`0.0001031` Compute Units** (`~0.0206 CU / 1,000 pages`) and **`39.8 MB` peak container RAM** (`$0.0001536` platform cost).

```json
{
  "url": "https://hono.dev/docs/",
  "finalUrl": "https://hono.dev/docs",
  "ok": true,
  "statusCode": 200,
  "redirected": true,
  "redirectHops": 1,
  "redirectChain": [
    {
      "url": "https://hono.dev/docs/",
      "statusCode": 307
    }
  ],
  "contentType": "text/html",
  "isHtml": true,
  "title": "Hono - Web framework built on Web Standards",
  "description": "Web framework built on Web Standards for Cloudflare Workers, Fastly Compute, Deno, Bun, Vercel, Node.js, and others.",
  "canonicalUrl": null,
  "language": "en-US",
  "publishedAt": "2026-12-04T08:19:22.000Z",
  "author": null,
  "siteName": null,
  "markdown": "# Hono\n\nHono - ***means flame🔥 in Japanese*** - is a small, simple, and ultrafast web framework built on Web Standards...",
  "wordCount": 828,
  "estimatedTokens": 1955,
  "internalLinksCount": 93,
  "externalLinksCount": 22,
  "internalLinks": ["https://hono.dev/", "https://hono.dev/llms.txt"],
  "externalLinks": ["https://cdnjs.com/", "https://github.com/honojs/node-server"],
  "llmsTxt": {
    "detected": true,
    "llmsTxtUrl": "https://hono.dev/llms.txt",
    "title": "Hono",
    "sectionsCount": 1,
    "linksCount": 146,
    "hasLlmsFullTxt": true,
    "llmsFullTxtUrl": "https://hono.dev/llms-full.txt",
    "llmsFullTxtBytes": 402923,
    "llmsFullTxtWordCount": 52861,
    "llmsFullTxtEstimatedTokens": 100585
  },
  "skippedReason": null,
  "error": null,
  "responseTimeMs": 1948,
  "depth": 0,
  "crawledAt": "2026-12-05T12:24:38.900Z"
}
```

---

## Native MCP Integration Guide (`mcp.apify.com`)

Connect this Actor directly to **Claude Desktop**, **Cursor**, or **Windsurf** via Apify's official Streamable HTTP MCP server. Replace `<YOUR_APIFY_TOKEN>` with your Apify API token.

### Claude Desktop (`claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "apify-markdown-crawler": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://mcp.apify.com/?actors=deliberate_gratitude_shj/fast-http-markdown-crawler",
        "--header",
        "Authorization: Bearer <YOUR_APIFY_TOKEN>"
      ]
    }
  }
}
```

### Cursor (`.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "apify-markdown-crawler": {
      "url": "https://mcp.apify.com/?actors=deliberate_gratitude_shj/fast-http-markdown-crawler",
      "headers": {
        "Authorization": "Bearer <YOUR_APIFY_TOKEN>"
      }
    }
  }
}
```

### Windsurf (`~/.codeium/windsurf/mcp_config.json`)
```json
{
  "mcpServers": {
    "apify-markdown-crawler": {
      "serverUrl": "https://mcp.apify.com/?actors=deliberate_gratitude_shj/fast-http-markdown-crawler",
      "headers": {
        "Authorization": "Bearer <YOUR_APIFY_TOKEN>"
      }
    }
  }
}
```

---

## n8n & Make.com Quick Guide

### n8n Setup (HTTP Request Node)
- **Method:** `POST`
- **URL:** `https://api.apify.com/v2/acts/deliberate_gratitude_shj~fast-http-markdown-crawler/run-sync-get-dataset-items?token=<YOUR_APIFY_TOKEN>`
- **Headers:** `Content-Type: application/json`
- **Body:**
```json
{
  "urls": [
    "https://docs.apify.com/platform",
    "https://modelcontextprotocol.io/introduction"
  ],
  "crawlMode": "urls_only",
  "maxPages": 10,
  "detectLlmsTxt": true,
  "stripBoilerplate": true
}
```

---

## Transparent Pay-Per-Event Pricing

Simple, predictable **Pay-Per-Event (PPE)** billing — **\$0.00 actor start fee** and **\$0.001 per extracted page** (`$1.00` per `1,000` pages). Test free with Apify's monthly \$5 developer credit (up to 5,000 pages/month free).

| Extracted Pages | Event Rate (`page-extracted`) | Estimated Total Cost |
|---:|---:|---:|
| **10 pages** (Default Batch) | \$0.001 / page | **\$0.01** |
| **100 pages** | \$0.001 / page | **\$0.10** |
| **1,000 pages** | \$0.001 / page | **\$1.00** |
| **5,000 pages** | \$0.001 / page | **\$5.00** |

*404 responses, timeouts, and skipped non-HTML assets are returned in the dataset at **\$0.00 charge**.*
