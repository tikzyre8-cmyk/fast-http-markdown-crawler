import {
  collectSitemapUrls,
  discoverOriginMetadata,
  isPathAllowedByRobots,
} from './llms.js';
import {
  extractMarkdownFromHtml,
  extractMarkdownFromPlainText,
} from './markdown.js';
import type {
  CrawlRunSummary,
  CrawledMarkdownPage,
  OriginMetadata,
  ValidatedCrawlerOptions,
} from './types.js';
import { fetchPageWithTrace } from '../utils/http.js';
import { isLikelyBinaryAssetUrl, isRestrictedHost } from '../utils/validate.js';

function normalizeUrlDedupeKey(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    u.hash = '';
    return u.toString();
  } catch {
    return rawUrl;
  }
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const workerCount = Math.min(concurrency, items.length);
  const runners = Array.from({ length: workerCount }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

/**
 * Crawls seed URLs (in urls_only, same_domain, or sitemap mode), detects /llms.txt & /llms-full.txt,
 * strips boilerplate, and outputs clean RAG/MCP-ready Markdown pages.
 */
export async function crawlMarkdownPages(
  options: ValidatedCrawlerOptions,
  fetchImpl: typeof fetch = fetch,
): Promise<{ pages: CrawledMarkdownPage[]; summary: CrawlRunSummary }> {
  const startedAt = Date.now();
  const originMetaCache = new Map<string, Promise<OriginMetadata>>();

  const getOriginMeta = (url: string): Promise<OriginMetadata> => {
    const origin = new URL(url).origin;
    let cached = originMetaCache.get(origin);
    if (!cached) {
      cached = discoverOriginMetadata(
        origin,
        {
          detectLlmsTxt: options.detectLlmsTxt,
          needRobots: options.respectRobotsTxt || options.crawlMode === 'sitemap',
          timeoutMs: options.timeoutMs,
        },
        fetchImpl,
      );
      originMetaCache.set(origin, cached);
    }
    return cached;
  };

  const queued = new Set<string>();
  let frontier: Array<{ url: string; depth: number }> = [];

  if (options.crawlMode === 'sitemap') {
    for (const seed of options.seedUrls) {
      if (frontier.length >= options.maxPages) break;
      const meta = await getOriginMeta(seed);
      const remaining = options.maxPages - frontier.length;
      const sitemapUrls = await collectSitemapUrls(
        seed,
        meta,
        remaining * 2,
        options.timeoutMs,
        fetchImpl,
      );

      const candidates = sitemapUrls.length > 0 ? sitemapUrls : [seed];
      for (const candidate of candidates) {
        if (frontier.length >= options.maxPages) break;
        const key = normalizeUrlDedupeKey(candidate);
        if (queued.has(key)) continue;

        if (options.respectRobotsTxt && meta.hasRobotsTxt) {
          const parsed = new URL(candidate);
          if (!isPathAllowedByRobots(`${parsed.pathname}${parsed.search}`, meta.robotsRules)) {
            continue;
          }
        }

        queued.add(key);
        frontier.push({ url: candidate, depth: 0 });
      }
    }
  } else {
    for (const seed of options.seedUrls) {
      if (frontier.length >= options.maxPages) break;
      const key = normalizeUrlDedupeKey(seed);
      if (!queued.has(key)) {
        queued.add(key);
        frontier.push({ url: seed, depth: 0 });
      }
    }
  }

  const results: CrawledMarkdownPage[] = [];
  const seenFinalKeys = new Set<string>();

  while (frontier.length > 0 && results.length < options.maxPages) {
    const remainingCapacity = options.maxPages - results.length;
    const currentBatch = frontier.slice(0, remainingCapacity);
    frontier = frontier.slice(remainingCapacity);

    const batchResults = new Array<CrawledMarkdownPage | null>(currentBatch.length).fill(null);
    const nextLevelCandidates: Array<{ url: string; depth: number }> = [];

    await runPool(currentBatch, options.concurrency, async (item, idx) => {
      const originMetaPromise = getOriginMeta(item.url);
      const trace = await fetchPageWithTrace(
        item.url,
        { timeoutMs: options.timeoutMs, maxRetries: 1 },
        fetchImpl,
      );

      let originMeta = await originMetaPromise;
      const finalOrigin = (() => {
        try {
          return new URL(trace.finalUrl).origin;
        } catch {
          return originMeta.origin;
        }
      })();

      if (finalOrigin !== originMeta.origin) {
        const finalOriginMeta = await getOriginMeta(trace.finalUrl);
        if (
          finalOriginMeta.llmsTxt?.detected ||
          !originMeta.llmsTxt?.detected
        ) {
          originMeta = finalOriginMeta;
        }
      }

      const finalKey = normalizeUrlDedupeKey(trace.finalUrl);
      if (item.depth > 0 && seenFinalKeys.has(finalKey)) {
        return;
      }
      seenFinalKeys.add(finalKey);

      const crawledAt = new Date().toISOString();

      if (!trace.ok || !trace.bodyText) {
        batchResults[idx] = {
          url: trace.requestedUrl,
          finalUrl: trace.finalUrl,
          ok: false,
          statusCode: trace.statusCode,
          redirected: trace.redirected,
          redirectHops: trace.redirectHops,
          redirectChain: trace.redirectChain,
          contentType: trace.contentType,
          isHtml: trace.isHtml,
          title: null,
          description: null,
          canonicalUrl: null,
          language: null,
          publishedAt: null,
          author: null,
          siteName: null,
          markdown: null,
          wordCount: 0,
          estimatedTokens: 0,
          internalLinksCount: 0,
          externalLinksCount: 0,
          ...(options.includeLinks ? { internalLinks: [], externalLinks: [] } : {}),
          llmsTxt: options.detectLlmsTxt ? originMeta.llmsTxt : null,
          skippedReason: trace.skippedReason,
          error: trace.error,
          responseTimeMs: trace.responseTimeMs,
          depth: item.depth,
          crawledAt,
        };
        return;
      }

      const extracted = trace.isHtml
        ? extractMarkdownFromHtml(trace.bodyText, trace.finalUrl, {
            stripBoilerplate: options.stripBoilerplate,
            extractMainContent: options.extractMainContent,
            maxMarkdownChars: options.maxMarkdownChars,
          })
        : extractMarkdownFromPlainText(
            trace.bodyText,
            trace.finalUrl,
            options.maxMarkdownChars,
          );

      // Discard large raw HTML immediately after conversion
      trace.bodyText = '';

      batchResults[idx] = {
        url: trace.requestedUrl,
        finalUrl: trace.finalUrl,
        ok: true,
        statusCode: trace.statusCode,
        redirected: trace.redirected,
        redirectHops: trace.redirectHops,
        redirectChain: trace.redirectChain,
        contentType: trace.contentType,
        isHtml: trace.isHtml,
        title: extracted.title,
        description: extracted.description,
        canonicalUrl: extracted.canonicalUrl,
        language: extracted.language,
        publishedAt: extracted.publishedAt,
        author: extracted.author,
        siteName: extracted.siteName,
        markdown: extracted.markdown,
        wordCount: extracted.wordCount,
        estimatedTokens: extracted.estimatedTokens,
        internalLinksCount: extracted.internalLinks.length,
        externalLinksCount: extracted.externalLinks.length,
        ...(options.includeLinks
          ? {
              internalLinks: extracted.internalLinks,
              externalLinks: extracted.externalLinks,
            }
          : {}),
        llmsTxt: options.detectLlmsTxt ? originMeta.llmsTxt : null,
        skippedReason: null,
        error: null,
        responseTimeMs: trace.responseTimeMs,
        depth: item.depth,
        crawledAt,
      };

      if (options.crawlMode === 'same_domain' && item.depth < options.maxDepth) {
        for (const candidateUrl of extracted.internalLinks) {
          if (isLikelyBinaryAssetUrl(candidateUrl)) continue;
          let parsed: URL;
          try {
            parsed = new URL(candidateUrl);
          } catch {
            continue;
          }
          if (isRestrictedHost(parsed.hostname)) continue;

          if (options.respectRobotsTxt && originMeta.hasRobotsTxt) {
            if (
              !isPathAllowedByRobots(
                `${parsed.pathname}${parsed.search}`,
                originMeta.robotsRules,
              )
            ) {
              continue;
            }
          }

          const candKey = normalizeUrlDedupeKey(candidateUrl);
          if (!queued.has(candKey) && !seenFinalKeys.has(candKey)) {
            queued.add(candKey);
            nextLevelCandidates.push({ url: candidateUrl, depth: item.depth + 1 });
          }
        }
      }
    });

    for (const page of batchResults) {
      if (page && results.length < options.maxPages) {
        results.push(page);
      }
    }

    if (nextLevelCandidates.length > 0 && results.length < options.maxPages) {
      frontier.push(...nextLevelCandidates);
    }
  }

  const allMetas = await Promise.all(originMetaCache.values());
  const domainsWithLlmsTxt = [
    ...new Set(
      allMetas.filter((m) => m.llmsTxt?.llmsTxtUrl).map((m) => new URL(m.origin).hostname),
    ),
  ];
  const domainsWithLlmsFullTxt = [
    ...new Set(
      allMetas.filter((m) => m.llmsTxt?.hasLlmsFullTxt).map((m) => new URL(m.origin).hostname),
    ),
  ];

  const extractedPages = results.filter((r) => r.ok);
  const summary: CrawlRunSummary = {
    crawlMode: options.crawlMode,
    seedUrlsCount: options.seedUrls.length,
    pagesAttempted: results.length,
    pagesExtracted: extractedPages.length,
    pagesFailedOrSkipped: results.length - extractedPages.length,
    redirectedPages: results.filter((r) => r.redirected).length,
    totalWordsExtracted: extractedPages.reduce((sum, p) => sum + p.wordCount, 0),
    totalEstimatedTokens: extractedPages.reduce((sum, p) => sum + p.estimatedTokens, 0),
    domainsWithLlmsTxt,
    domainsWithLlmsFullTxt,
    durationMs: Date.now() - startedAt,
  };

  return { pages: results, summary };
}
