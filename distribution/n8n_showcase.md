# n8n Showcase Post: Zero-Browser Web-to-Markdown Crawler + `/llms.txt` Parser at \$1/1k Pages

**Title:** Free n8n Template: Crawl Docs, Blogs & Sitemaps to Clean RAG Markdown + `/llms.txt` Indexes (39.8 MB RAM, Zero Playwright)

AI pipelines and n8n RAG agents regularly burn huge compute credits booting headless Chromium browsers just to turn documentation pages and articles into Markdown—or hit timeouts and 404 bloat.

I built an importable n8n template (`n8n_workflow.json`) powered by **[Fast HTTP Markdown Crawler](https://apify.com/deliberate_gratitude_shj/fast-http-markdown-crawler)** (Actor ID: `eWSJAJceJY9sWFJN1`) in pure Node.js + Cheerio at **\$1.00 / 1,000 extracted pages** (`$0.001 / page`, `$0` start fee):

1. Accepts a single `url`, batch `urls`, same-domain BFS crawl (`crawlMode: "same_domain"`), or XML sitemap crawl (`crawlMode: "sitemap"`), capped by `maxPages`.
2. Automatically probes each domain once for `/llms.txt` and `/llms-full.txt`, parsing `llmstxt.org` sections, links, and token sizes while filtering SPA HTML soft-404s.
3. Strips `<nav>`, `<footer>`, `<script>`, `<style>`, UI `Copy` buttons inside code blocks, cookie banners, and ads to output clean GFM Markdown, page metadata (`title`, `description`, `canonicalUrl`, `language`, `publishedAt`), `wordCount`, `estimatedTokens`, and internal/external links.
4. Splits results in n8n into:
   - **Extracted RAG Payload Branch:** Passes clean `markdown`, `title`, `estimatedTokens`, and `llmsTxtUrl` straight to Supabase/Pinecone/Qdrant vector upserts or LLM summarization nodes.
   - **Error / Non-HTML Branch:** Logs `404`s, redirects, or skipped binary assets cleanly at **$0.00** PPE charge.

### Setup (2 Minutes)
1. Import `n8n_workflow.json` into n8n.
2. Add an HTTP Query Auth credential (`token=<YOUR_APIFY_TOKEN>`) to **Crawl Pages to RAG Markdown (Apify eWSJAJceJY9sWFJN1)**.
3. Pass your target URLs (or switch `crawlMode` to `same_domain` / `sitemap`) and execute!
