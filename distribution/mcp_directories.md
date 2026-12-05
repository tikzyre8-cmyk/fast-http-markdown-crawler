# MCP & Developer Directory Submission Kit (`fast-http-markdown-crawler`)

- **Actor Name:** Fast HTTP Markdown Crawler (RAG, llms.txt & MCP)
- **Actor ID:** `eWSJAJceJY9sWFJN1`
- **Live Apify Store URL:** https://apify.com/deliberate_gratitude_shj/fast-http-markdown-crawler
- **GitHub Repository:** https://github.com/tikzyre8-cmyk/fast-http-markdown-crawler
- **MCP Endpoint:** `https://mcp.apify.com/?actors=deliberate_gratitude_shj/fast-http-markdown-crawler`

---

## 1. Glama.ai Submission (`https://glama.ai/mcp/connectors`)
- **Server Name:** `apify-fast-http-markdown-crawler`
- **Category:** `Web Scraping / RAG / Developer Tools / AI`
- **Short Description (158 chars):**
  Zero-browser HTTP-to-Markdown MCP server in 128 MB RAM. Extracts clean RAG Markdown, metadata, token counts, links, and auto-parses /llms.txt + sitemaps.
- **Tags:** `mcp`, `apify`, `markdown`, `rag`, `llms-txt`, `web-crawler`, `ai-agents`, `typescript`, `n8n`
- **Connection Config (Remote Streamable HTTP via Apify MCP):**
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

---

## 2. ToolSDK / MCP Registry Entry (`toolsdk-ai/toolsdk-mcp-registry`)
- **Slug:** `apify-fast-http-markdown-crawler`
- **Repository URL:** `https://github.com/tikzyre8-cmyk/fast-http-markdown-crawler`
- **Summary:**
  Zero-browser Node.js/TypeScript MCP Actor (39.8 MB peak RAM, 0.0206 CU / 1,000 pages) that crawls single URLs, batches, same-domain trees, or XML sitemaps over pure HTTP. Strips nav/footer/cookie/ad boilerplate, converts HTML to clean GFM Markdown, extracts metadata (title, description, canonicalUrl, language, publishedAt), computes wordCount and estimatedTokens, extracts internal/external links, and auto-detects + parses /llms.txt and /llms-full.txt.

---

## 3. Awesome-MCP GitHub PR Entry (for `TensorBlock/awesome-mcp-servers`, `Sagargupta16/awesome-mcp-servers`)
```markdown
- [Fast HTTP Markdown Crawler](https://apify.com/deliberate_gratitude_shj/fast-http-markdown-crawler) - Zero-browser Node.js/TypeScript Actor & hosted MCP server converting URLs, sitemaps, and same-domain trees into clean RAG Markdown in 128 MB RAM (39.8 MB peak) with `/llms.txt` + `/llms-full.txt` auto-parsing, metadata, and token counts.
```
