import type {
  LlmsTxtInfo,
  LlmsTxtLink,
  LlmsTxtSection,
  OriginMetadata,
  RobotsRule,
} from './types.js';
import { fetchAuxiliaryText } from '../utils/http.js';
import { isLikelyBinaryAssetUrl, isRestrictedHost } from '../utils/validate.js';

export function isValidTextDocument(
  res: { status: number; contentType: string; text: string } | null,
): boolean {
  if (!res || res.status !== 200) return false;
  if (res.contentType.includes('text/html') || res.contentType.includes('application/xhtml+xml')) {
    return false;
  }
  const trimmed = res.text.trim();
  if (!trimmed) return false;
  if (/^(?:<!doctype\s+html\b|<html\b|<head\b)/i.test(trimmed)) {
    return false;
  }
  return true;
}

/**
 * Parses an llmstxt.org-formatted /llms.txt file into structured title, summary, and section links.
 */
export function parseLlmsTxt(
  rawText: string,
  origin: string,
): {
  title: string | null;
  summary: string | null;
  sections: LlmsTxtSection[];
  linksCount: number;
} {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  let title: string | null = null;
  const summaryLines: string[] = [];
  const sections: LlmsTxtSection[] = [];
  let currentSection: LlmsTxtSection | null = null;
  let linksCount = 0;

  const ensureSection = (heading: string): LlmsTxtSection => {
    const existing = sections.find((s) => s.heading === heading);
    if (existing) return existing;
    const created: LlmsTxtSection = { heading, links: [] };
    sections.push(created);
    return created;
  };

  const linkLineRe = /^\s*[-*+]\s+\[([^\]]+)\]\(([^)\s]+)\)(?:\s*:\s*(.+))?\s*$/;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (!title && line.startsWith('# ') && !line.startsWith('## ')) {
      title = line.slice(2).trim() || null;
      continue;
    }

    if (line.startsWith('> ')) {
      if (!currentSection) {
        summaryLines.push(line.slice(2).trim());
      }
      continue;
    }

    const h2Match = /^#{2,3}\s+(.+)$/.exec(line);
    if (h2Match) {
      currentSection = ensureSection(h2Match[1].trim());
      continue;
    }

    const linkMatch = linkLineRe.exec(rawLine);
    if (linkMatch) {
      const linkTitle = linkMatch[1].trim();
      const rawUrl = linkMatch[2].trim();
      const description = linkMatch[3]?.trim() || null;

      let resolvedUrl = rawUrl;
      try {
        const u = new URL(rawUrl, origin);
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          resolvedUrl = u.toString();
        }
      } catch {
        // Keep rawUrl if relative or unusual format
      }

      const targetSection: LlmsTxtSection = currentSection ?? ensureSection('General');
      currentSection = targetSection;

      const parsedLink: LlmsTxtLink = {
        title: linkTitle,
        url: resolvedUrl,
        description,
      };
      targetSection.links.push(parsedLink);
      linksCount++;
    }
  }

  const summary = summaryLines.length > 0 ? summaryLines.join(' ').trim() : null;
  return {
    title,
    summary,
    sections,
    linksCount,
  };
}

/**
 * Parses User-agent: * rules and Sitemap directives from robots.txt.
 */
export function parseRobotsTxt(content: string): { rules: RobotsRule[]; sitemaps: string[] } {
  const rules: RobotsRule[] = [];
  const sitemaps: string[] = [];

  let inWildcardAgent = false;
  let sawDirectiveInBlock = false;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) {
      sawDirectiveInBlock = false;
      continue;
    }

    const colonIndex = line.indexOf(':');
    if (colonIndex === -1) continue;

    const field = line.slice(0, colonIndex).trim().toLowerCase();
    const value = line.slice(colonIndex + 1).trim();

    if (field === 'sitemap' && value) {
      sitemaps.push(value);
      continue;
    }

    if (field === 'user-agent') {
      if (sawDirectiveInBlock) {
        inWildcardAgent = false;
        sawDirectiveInBlock = false;
      }
      if (value === '*') {
        inWildcardAgent = true;
      }
      continue;
    }

    if (inWildcardAgent && (field === 'disallow' || field === 'allow')) {
      sawDirectiveInBlock = true;
      if (value) {
        rules.push({
          allow: field === 'allow',
          prefix: value,
        });
      }
    }
  }

  return { rules, sitemaps };
}

export function isPathAllowedByRobots(pathWithQuery: string, rules: RobotsRule[]): boolean {
  if (rules.length === 0) return true;

  let bestMatchLength = -1;
  let bestAllow = true;

  for (const rule of rules) {
    const pattern = rule.prefix.replace(/\*+$/, '');
    if (!pattern) continue;

    if (pathWithQuery.startsWith(pattern)) {
      const matchLen = pattern.length;
      if (matchLen > bestMatchLength || (matchLen === bestMatchLength && rule.allow)) {
        bestMatchLength = matchLen;
        bestAllow = rule.allow;
      }
    }
  }

  return bestAllow;
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/**
 * Extracts <url><loc> page URLs and <sitemap><loc> child sitemap URLs from XML.
 */
export function parseSitemapXml(xmlText: string): {
  urls: string[];
  childSitemaps: string[];
} {
  const urls: string[] = [];
  const childSitemaps: string[] = [];

  const stripCdata = (raw: string) =>
    decodeXmlEntities(raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim());

  const sitemapBlockRe = /<sitemap\b[^>]*>([\s\S]*?)<\/sitemap>/gi;
  let smMatch: RegExpExecArray | null;
  while ((smMatch = sitemapBlockRe.exec(xmlText)) !== null) {
    const locMatch = /<loc\b[^>]*>([\s\S]*?)<\/loc>/i.exec(smMatch[1]);
    if (locMatch) {
      const val = stripCdata(locMatch[1]);
      if (val) childSitemaps.push(val);
    }
  }

  const urlBlockRe = /<url\b[^>]*>([\s\S]*?)<\/url>/gi;
  let urlMatch: RegExpExecArray | null;
  while ((urlMatch = urlBlockRe.exec(xmlText)) !== null) {
    const locMatch = /<loc\b[^>]*>([\s\S]*?)<\/loc>/i.exec(urlMatch[1]);
    if (locMatch) {
      const val = stripCdata(locMatch[1]);
      if (val) urls.push(val);
    }
  }

  return { urls, childSitemaps };
}

/**
 * Discovers /llms.txt, /llms-full.txt, and /robots.txt once per origin.
 */
export async function discoverOriginMetadata(
  origin: string,
  options: { detectLlmsTxt: boolean; needRobots: boolean; timeoutMs: number },
  fetchImpl: typeof fetch = fetch,
): Promise<OriginMetadata> {
  const llmsUrl = `${origin}/llms.txt`;
  const llmsFullUrl = `${origin}/llms-full.txt`;
  const robotsUrl = `${origin}/robots.txt`;

  const [llmsRes, llmsFullRes, robotsRes] = await Promise.all([
    options.detectLlmsTxt
      ? fetchAuxiliaryText(
          llmsUrl,
          { timeoutMs: Math.min(options.timeoutMs, 8000), maxBytes: 256_000 },
          fetchImpl,
        )
      : Promise.resolve(null),
    options.detectLlmsTxt
      ? fetchAuxiliaryText(
          llmsFullUrl,
          { timeoutMs: Math.min(options.timeoutMs, 8000), maxBytes: 512_000 },
          fetchImpl,
        )
      : Promise.resolve(null),
    options.needRobots
      ? fetchAuxiliaryText(
          robotsUrl,
          { timeoutMs: Math.min(options.timeoutMs, 8000), maxBytes: 128_000 },
          fetchImpl,
        )
      : Promise.resolve(null),
  ]);

  let llmsTxt: LlmsTxtInfo | null = null;
  if (options.detectLlmsTxt) {
    const hasLlms = isValidTextDocument(llmsRes);
    const hasLlmsFull = isValidTextDocument(llmsFullRes);

    const parsedLlms =
      hasLlms && llmsRes
        ? parseLlmsTxt(llmsRes.text, origin)
        : { title: null, summary: null, sections: [], linksCount: 0 };

    const llmsFullWords =
      hasLlmsFull && llmsFullRes
        ? llmsFullRes.text.trim().split(/\s+/).filter(Boolean).length
        : null;
    const llmsFullTokens =
      hasLlmsFull && llmsFullRes ? Math.ceil(llmsFullRes.text.length / 4) : null;

    llmsTxt = {
      detected: hasLlms || hasLlmsFull,
      llmsTxtUrl: hasLlms ? (llmsRes?.finalUrl ?? llmsUrl) : null,
      title: parsedLlms.title,
      summary: parsedLlms.summary,
      sectionsCount: parsedLlms.sections.length,
      linksCount: parsedLlms.linksCount,
      sections: parsedLlms.sections.slice(0, 25),
      hasLlmsFullTxt: hasLlmsFull,
      llmsFullTxtUrl: hasLlmsFull ? (llmsFullRes?.finalUrl ?? llmsFullUrl) : null,
      llmsFullTxtBytes: hasLlmsFull && llmsFullRes ? llmsFullRes.byteLength : null,
      llmsFullTxtWordCount: llmsFullWords,
      llmsFullTxtEstimatedTokens: llmsFullTokens,
    };
  }

  const hasRobotsTxt = isValidTextDocument(robotsRes);
  const parsedRobots =
    hasRobotsTxt && robotsRes ? parseRobotsTxt(robotsRes.text) : { rules: [], sitemaps: [] };

  return {
    origin,
    llmsTxt,
    hasRobotsTxt,
    robotsRules: parsedRobots.rules,
    sitemaps: parsedRobots.sitemaps,
  };
}

/**
 * Collects candidate page URLs from sitemap.xml or sitemap index files up to `maxCandidates`.
 */
export async function collectSitemapUrls(
  seedUrl: string,
  originMeta: OriginMetadata,
  maxCandidates: number,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
  const seedObj = new URL(seedUrl);
  const seedOrigin = seedObj.origin;
  const seedHostNorm = seedObj.hostname.replace(/^www\./i, '').toLowerCase();

  const sitemapQueue: string[] = [];
  const seenSitemaps = new Set<string>();

  const enqueueSitemap = (url: string) => {
    try {
      const u = new URL(url, seedOrigin);
      if ((u.protocol !== 'http:' && u.protocol !== 'https:') || isRestrictedHost(u.hostname)) {
        return;
      }
      const key = u.toString();
      if (!seenSitemaps.has(key)) {
        seenSitemaps.add(key);
        sitemapQueue.push(key);
      }
    } catch {
      // Ignore malformed sitemap URL
    }
  };

  if (/\.xml(?:$|\?)/i.test(seedObj.pathname) || /sitemap/i.test(seedObj.pathname)) {
    enqueueSitemap(seedUrl);
  }
  for (const sm of originMeta.sitemaps) {
    enqueueSitemap(sm);
  }
  enqueueSitemap(`${seedOrigin}/sitemap.xml`);
  enqueueSitemap(`${seedOrigin}/sitemap_index.xml`);

  const discoveredUrls: string[] = [];
  const seenUrls = new Set<string>();
  const maxSitemapsToFetch = 6;
  let fetchedSitemaps = 0;

  while (
    sitemapQueue.length > 0 &&
    fetchedSitemaps < maxSitemapsToFetch &&
    discoveredUrls.length < maxCandidates
  ) {
    const sitemapUrl = sitemapQueue.shift()!;
    fetchedSitemaps++;

    const res = await fetchAuxiliaryText(
      sitemapUrl,
      {
        timeoutMs: Math.min(timeoutMs, 10000),
        maxBytes: 1_000_000,
        accept: 'application/xml, text/xml, */*;q=0.5',
      },
      fetchImpl,
    );

    if (!res || res.status !== 200 || !res.text.trim()) continue;
    if (!/<(?:urlset|sitemapindex)\b/i.test(res.text)) continue;

    const { urls, childSitemaps } = parseSitemapXml(res.text);

    for (const child of childSitemaps) {
      if (discoveredUrls.length >= maxCandidates) break;
      enqueueSitemap(child);
    }

    for (const rawUrl of urls) {
      if (discoveredUrls.length >= maxCandidates) break;
      try {
        const parsed = new URL(rawUrl, seedOrigin);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
        if (isRestrictedHost(parsed.hostname)) continue;
        if (parsed.hostname.replace(/^www\./i, '').toLowerCase() !== seedHostNorm) continue;
        parsed.hash = '';
        const cleanUrl = parsed.toString();
        if (isLikelyBinaryAssetUrl(cleanUrl)) continue;
        if (!seenUrls.has(cleanUrl)) {
          seenUrls.add(cleanUrl);
          discoveredUrls.push(cleanUrl);
        }
      } catch {
        // Ignore malformed loc
      }
    }
  }

  return discoveredUrls;
}
