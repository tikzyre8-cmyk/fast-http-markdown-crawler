# Problem-First Launch Posts (`fast-http-markdown-crawler`)

---

## 1. Dev.to Technical Engineering Article

**Title:** Building a 40 MB RAM Web-to-Markdown Crawler in Pure Node.js (0.62s for 5 Sites, Auto `/llms.txt` Parsing, Zero Browsers)

**Tags:** `ai`, `typescript`, `webdev`, `automation`

Most web-to-Markdown scrapers for RAG and AI agents boot an entire headless Chromium process just to read static documentation pages, marketing sites, and blog articles. That adds 3–5 seconds of cold-start latency, 400+ MB of container RAM, and extra compute costs—even when 90% of target pages serve complete HTML over a plain HTTP `GET`.

We built an open-source TypeScript + Cheerio Apify Actor ([GitHub](https://github.com/tikzyre8-cmyk/fast-http-markdown-crawler) | [Apify Store](https://apify.com/deliberate_gratitude_shj/fast-http-markdown-crawler)) that converts single URLs, batches, same-domain trees, and XML sitemaps into clean RAG-ready Markdown inside a **128 MB RAM** container at **\$1.00 / 1,000 extracted pages**.

### Key Engineering Decisions

1. **Bounded Streaming & Direct Node Entrypoint (`39.8 MB` Peak RAM):**
   Launching directly via `CMD ["node", "--max-old-space-size=88", "dist/main.js"]`, streaming response bodies with a `750 KB` byte cap, immediately cancelling non-HTML streams (`application/pdf`, images, binary assets), and discarding raw HTML strings right after DOM conversion kept live cloud peak RAM at **39.8 MB** (`22.8 MB` average).
2. **Automatic `/llms.txt` & `/llms-full.txt` Discovery (With Soft-404 Protection):**
   Each unique origin is probed once per run for `/llms.txt` and `/llms-full.txt`. Because many SPAs return HTTP `200 OK` with `text/html` fallback pages for missing files, the parser explicitly rejects `text/html` payloads and HTML doctypes, then extracts `llmstxt.org` sections, structured links, and bounded `/llms-full.txt` word/token estimates.
3. **Surgical Boilerplate Stripping + Clean GFM Conversion:**
   Before walking the DOM, we extract `title`, `description`, `canonicalUrl`, `language`, `publishedAt` (OpenGraph, meta tags, JSON-LD `datePublished`, `<time>`), `author`, and deduplicated internal/external links. Then we target `<main>` / `<article>`, strip `<nav>`, `<footer>`, cookie banners, ads, zero-width heading anchors, and `<button>Copy</button>` labels inside `<pre>` blocks while preserving fenced code block languages from parent VitePress/Docusaurus wrappers (`language-ts`, `language-sh`), GFM pipe tables, nested lists, and absolute-resolved URLs.
4. **Fair Pay-Per-Event Charging:**
   Successful Markdown extractions (`ok: true`) emit `page-extracted` (`$0.001`), while `404`s, timeouts, and skipped non-HTML files are still logged in the dataset at **$0.00** charge.

### Verified Live Apify Cloud Benchmark (128 MB RAM)
Across 5 real sites (`docs.apify.com/academy`, `modelcontextprotocol.io/introduction`, `hono.dev/docs/`, `simonwillison.net/`, and `en.wikipedia.org/wiki/Model_Context_Protocol`):
- **Total Run Time:** `2.97s` (**`0.621s`** crawl & extraction time)
- **Peak Container RAM:** **`39.8 MB`** (`22.8 MB` average)
- **Extracted:** `9,055` words (`25,062` estimated tokens) across 5 pages, plus `/llms.txt` + `/llms-full.txt` parsed on all 3 documentation domains
- **Compute Units:** `0.0001031 CU` (`~0.0206 CU / 1,000 pages`, `$0.0001536` platform cost)

### Use as a Hosted Streamable HTTP MCP Server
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

### Run via API / n8n (`n8n_workflow.json` included)
```bash
curl -X POST "https://api.apify.com/v2/acts/deliberate_gratitude_shj~fast-http-markdown-crawler/run-sync-get-dataset-items?token=<YOUR_APIFY_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://hono.dev/docs/",
    "detectLlmsTxt": true,
    "stripBoilerplate": true
  }'
```

---

## 2. Reddit `r/n8n` / `r/Rag` Post

**Title:** Built a \$1/1k pure-HTTP Web-to-Markdown Crawler + `/llms.txt` parser for n8n & RAG (39.8 MB peak RAM, 0.62s for 5 sites)

**Body:**
```markdown
If you're feeding docs, blog posts, or sitemaps into an n8n RAG pipeline, spinning up Playwright/Puppeteer just to grab clean Markdown burns way too much RAM and latency.

I open-sourced a TypeScript + Cheerio Apify Actor ([GitHub](https://github.com/tikzyre8-cmyk/fast-http-markdown-crawler) | [Apify Store](https://apify.com/deliberate_gratitude_shj/fast-http-markdown-crawler)) that runs in 128 MB RAM (peaked at **39.8 MB** in live cloud tests):
- Crawls single `url`, batch `urls`, `same_domain` trees, or `sitemap` XMLs (capped by `maxPages`)
- Auto-detects and parses `/llms.txt` + `/llms-full.txt` per domain (rejecting SPA HTML soft-404s)
- Strips `<nav>`, `<footer>`, cookie banners, ads, and code-block copy buttons while keeping fenced code languages, GFM tables, metadata (`title`, `description`, `canonicalUrl`, `language`, `publishedAt`), `wordCount`, `estimatedTokens`, and internal/external links
- Charges `$0.001` only per successfully extracted page (`404`s and skipped binary assets are `$0`)

Live cloud benchmark across 5 real sites: **2.97s** total (**0.62s** crawl), **39.8 MB** peak RAM, `0.0001031` CU. Includes a ready-to-import `distribution/n8n_workflow.json`.
```

---

## 3. Reddit `r/mcp` / `r/LocalLLaMA` Post

**Title:** [Show r/mcp] Fast HTTP Markdown Crawler MCP server in 39.8 MB RAM — auto-parses `/llms.txt`, strips boilerplate, returns token counts

**Body:**
```markdown
Published an open-source TypeScript MCP-ready Actor ([GitHub](https://github.com/tikzyre8-cmyk/fast-http-markdown-crawler) | [Apify Store](https://apify.com/deliberate_gratitude_shj/fast-http-markdown-crawler)) so Claude Desktop, Cursor, and Windsurf can crawl single URLs, batches, same-domain docs, or XML sitemaps into clean RAG Markdown in under a second.

- **MCP Endpoint:** `https://mcp.apify.com/?actors=deliberate_gratitude_shj/fast-http-markdown-crawler`
- **Features:** Auto `/llms.txt` & `/llms-full.txt` discovery, boilerplate stripping, metadata + `publishedAt`, `wordCount` + `estimatedTokens`, internal/external links, and `maxMarkdownChars` truncation.
- **Live Cloud Benchmark (128 MB RAM):** 5 sites in **2.97s** (**0.62s** crawl), **39.8 MB** peak RAM, `0.0001031` CU.
```
