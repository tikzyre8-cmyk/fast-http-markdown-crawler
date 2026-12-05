import type { HttpFetchTrace, RedirectHop } from '../core/types.js';
import { isRestrictedHost } from './validate.js';

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (compatible; FastHttpMarkdownCrawler/1.0; +https://apify.com/deliberate_gratitude_shj/fast-http-markdown-crawler)';

const DEFAULT_HEADERS: Record<string, string> = {
  'User-Agent': DEFAULT_USER_AGENT,
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 10;
export const DEFAULT_MAX_HTML_BYTES = 750_000;
export const DEFAULT_MAX_TEXT_BYTES = 512_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 408 || status === 502 || status === 503 || status === 504;
}

/**
 * Reads up to `maxBytes` UTF-8 bytes from a Fetch ReadableStream and cancels any remainder cleanly.
 */
export async function readBoundedText(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<{ text: string; byteLength: number; truncated: boolean }> {
  if (!body) return { text: '', byteLength: 0, truncated: false };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      const remaining = maxBytes - totalBytes;
      if (remaining <= 0) {
        truncated = true;
        break;
      }

      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        totalBytes += remaining;
        truncated = true;
        break;
      }

      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore stream cancel errors if already closed.
    }
  }

  return {
    text: Buffer.concat(chunks, totalBytes).toString('utf8'),
    byteLength: totalBytes,
    truncated,
  };
}

function classifyContentType(
  contentType: string | null,
  finalUrl: string,
): { isHtml: boolean; isMarkdownText: boolean; isSupported: boolean } {
  const lower = (contentType ?? '').toLowerCase();
  const pathname = (() => {
    try {
      return new URL(finalUrl).pathname.toLowerCase();
    } catch {
      return '';
    }
  })();

  if (lower.includes('text/html') || lower.includes('application/xhtml+xml')) {
    return { isHtml: true, isMarkdownText: false, isSupported: true };
  }

  if (lower.includes('text/markdown') || lower.includes('text/x-markdown')) {
    return { isHtml: false, isMarkdownText: true, isSupported: true };
  }

  if (lower.includes('text/plain')) {
    const looksTextDoc =
      pathname.endsWith('.md') ||
      pathname.endsWith('.mdx') ||
      pathname.endsWith('.txt') ||
      !pathname.includes('.');
    return { isHtml: false, isMarkdownText: looksTextDoc, isSupported: true };
  }

  if (!lower) {
    return { isHtml: true, isMarkdownText: false, isSupported: true };
  }

  return { isHtml: false, isMarkdownText: false, isSupported: false };
}

async function fetchSingleAttempt(
  url: string,
  timeoutMs: number,
  maxRetries: number,
  acceptHeader: string,
  fetchImpl: typeof fetch,
): Promise<Response> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        headers: {
          ...DEFAULT_HEADERS,
          Accept: acceptHeader,
        },
        signal: controller.signal,
        redirect: 'manual',
      });

      if (!isRetryableStatus(response.status) || attempt === maxRetries) {
        return response;
      }

      await response.body?.cancel().catch(() => {});

      const retryAfterSec = Number(response.headers.get('retry-after'));
      const baseDelay =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(retryAfterSec * 1000, 4000)
          : 250 * 2 ** attempt;
      const jitter = Math.floor(Math.random() * 120);
      await sleep(baseDelay + jitter);
    } catch (error) {
      lastError = error;
      const isAbort = error instanceof Error && error.name === 'AbortError';
      if (isAbort || attempt === maxRetries) {
        throw error;
      }
      await sleep(250 * 2 ** attempt + Math.floor(Math.random() * 120));
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`Failed to fetch ${url}`);
}

/**
 * Fetches an HTML/Markdown page with strict timeout, bounded stream read, and manual redirect tracing.
 */
export async function fetchPageWithTrace(
  url: string,
  options: { timeoutMs?: number; maxRetries?: number; maxBytes?: number } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<HttpFetchTrace> {
  const timeoutMs = options.timeoutMs ?? 12000;
  const maxRetries = options.maxRetries ?? 1;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_HTML_BYTES;

  const startedAt = Date.now();
  const redirectChain: RedirectHop[] = [];
  const visited = new Set<string>([url]);
  let currentUrl = url;

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await fetchSingleAttempt(
        currentUrl,
        timeoutMs,
        maxRetries,
        DEFAULT_HEADERS.Accept,
        fetchImpl,
      );

      const location = response.headers.get('location');
      if (REDIRECT_STATUSES.has(response.status) && location) {
        redirectChain.push({ url: currentUrl, statusCode: response.status });
        await response.body?.cancel().catch(() => {});

        let nextUrlObj: URL;
        try {
          nextUrlObj = new URL(location, currentUrl);
        } catch {
          return {
            ok: false,
            requestedUrl: url,
            finalUrl: currentUrl,
            statusCode: response.status,
            redirected: redirectChain.length > 0,
            redirectHops: redirectChain.length,
            redirectChain,
            hasRedirectLoop: false,
            contentType: response.headers.get('content-type'),
            isHtml: false,
            isMarkdownText: false,
            bodyText: '',
            responseTimeMs: Date.now() - startedAt,
            skippedReason: `Invalid redirect location: ${location}`,
            error: `Invalid redirect location: ${location}`,
          };
        }

        if (
          (nextUrlObj.protocol !== 'http:' && nextUrlObj.protocol !== 'https:') ||
          isRestrictedHost(nextUrlObj.hostname)
        ) {
          return {
            ok: false,
            requestedUrl: url,
            finalUrl: currentUrl,
            statusCode: response.status,
            redirected: redirectChain.length > 0,
            redirectHops: redirectChain.length,
            redirectChain,
            hasRedirectLoop: false,
            contentType: null,
            isHtml: false,
            isMarkdownText: false,
            bodyText: '',
            responseTimeMs: Date.now() - startedAt,
            skippedReason: `Blocked unsafe redirect target: ${nextUrlObj.toString()}`,
            error: `Blocked unsafe redirect target: ${nextUrlObj.toString()}`,
          };
        }

        nextUrlObj.hash = '';
        const nextUrl = nextUrlObj.toString();

        if (visited.has(nextUrl) || hop === MAX_REDIRECTS) {
          const isLoop = visited.has(nextUrl);
          return {
            ok: false,
            requestedUrl: url,
            finalUrl: nextUrl,
            statusCode: response.status,
            redirected: redirectChain.length > 0,
            redirectHops: redirectChain.length,
            redirectChain,
            hasRedirectLoop: isLoop,
            contentType: response.headers.get('content-type'),
            isHtml: false,
            isMarkdownText: false,
            bodyText: '',
            responseTimeMs: Date.now() - startedAt,
            skippedReason: isLoop ? 'Redirect loop detected' : `Exceeded ${MAX_REDIRECTS} redirects`,
            error: isLoop ? 'Redirect loop detected' : `Exceeded ${MAX_REDIRECTS} redirects`,
          };
        }

        visited.add(nextUrl);
        currentUrl = nextUrl;
        continue;
      }

      const contentType = response.headers.get('content-type');
      if (response.status >= 400) {
        await response.body?.cancel().catch(() => {});
        const msg = `HTTP ${response.status}`;
        return {
          ok: false,
          requestedUrl: url,
          finalUrl: currentUrl,
          statusCode: response.status,
          redirected: redirectChain.length > 0,
          redirectHops: redirectChain.length,
          redirectChain,
          hasRedirectLoop: false,
          contentType,
          isHtml: false,
          isMarkdownText: false,
          bodyText: '',
          responseTimeMs: Date.now() - startedAt,
          skippedReason: msg,
          error: msg,
        };
      }

      const kind = classifyContentType(contentType, currentUrl);
      if (!kind.isSupported) {
        await response.body?.cancel().catch(() => {});
        const msg = `Skipped non-HTML content-type: ${contentType ?? 'unknown'}`;
        return {
          ok: false,
          requestedUrl: url,
          finalUrl: currentUrl,
          statusCode: response.status,
          redirected: redirectChain.length > 0,
          redirectHops: redirectChain.length,
          redirectChain,
          hasRedirectLoop: false,
          contentType,
          isHtml: false,
          isMarkdownText: false,
          bodyText: '',
          responseTimeMs: Date.now() - startedAt,
          skippedReason: msg,
          error: null,
        };
      }

      const { text } = await readBoundedText(response.body, maxBytes);
      if (!text.trim()) {
        return {
          ok: false,
          requestedUrl: url,
          finalUrl: currentUrl,
          statusCode: response.status,
          redirected: redirectChain.length > 0,
          redirectHops: redirectChain.length,
          redirectChain,
          hasRedirectLoop: false,
          contentType,
          isHtml: kind.isHtml,
          isMarkdownText: kind.isMarkdownText,
          bodyText: '',
          responseTimeMs: Date.now() - startedAt,
          skippedReason: 'Empty response body',
          error: 'Empty response body',
        };
      }

      return {
        ok: true,
        requestedUrl: url,
        finalUrl: currentUrl,
        statusCode: response.status,
        redirected: redirectChain.length > 0,
        redirectHops: redirectChain.length,
        redirectChain,
        hasRedirectLoop: false,
        contentType,
        isHtml: kind.isHtml,
        isMarkdownText: kind.isMarkdownText,
        bodyText: text,
        responseTimeMs: Date.now() - startedAt,
        skippedReason: null,
        error: null,
      };
    }

    return {
      ok: false,
      requestedUrl: url,
      finalUrl: currentUrl,
      statusCode: null,
      redirected: redirectChain.length > 0,
      redirectHops: redirectChain.length,
      redirectChain,
      hasRedirectLoop: true,
      contentType: null,
      isHtml: false,
      isMarkdownText: false,
      bodyText: '',
      responseTimeMs: Date.now() - startedAt,
      skippedReason: 'Redirect loop detected',
      error: 'Redirect loop detected',
    };
  } catch (error) {
    const isAbort = error instanceof Error && error.name === 'AbortError';
    const message = isAbort
      ? `HTTP request timed out after ${timeoutMs}ms`
      : error instanceof Error
        ? error.message
        : String(error);

    return {
      ok: false,
      requestedUrl: url,
      finalUrl: currentUrl,
      statusCode: null,
      redirected: redirectChain.length > 0,
      redirectHops: redirectChain.length,
      redirectChain,
      hasRedirectLoop: false,
      contentType: null,
      isHtml: false,
      isMarkdownText: false,
      bodyText: '',
      responseTimeMs: Date.now() - startedAt,
      skippedReason: message,
      error: message,
    };
  }
}

/**
 * Lightweight bounded text fetch for robots.txt, llms.txt, llms-full.txt, and sitemap.xml.
 */
export async function fetchAuxiliaryText(
  url: string,
  options: { timeoutMs?: number; maxBytes?: number; accept?: string } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<{ status: number; finalUrl: string; contentType: string; text: string; byteLength: number } | null> {
  const timeoutMs = Math.min(options.timeoutMs ?? 8000, 10000);
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_TEXT_BYTES;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: options.accept ?? 'text/plain, text/markdown, application/xml, text/xml, */*;q=0.5',
      },
      signal: controller.signal,
      redirect: 'follow',
    });

    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return null;
    }

    const { text, byteLength } = await readBoundedText(response.body, maxBytes);
    return {
      status: response.status,
      finalUrl: response.url || url,
      contentType,
      text,
      byteLength,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
