export type UrlEntry = string | { url?: string };

export type CrawlMode = 'urls_only' | 'same_domain' | 'sitemap';

export interface MarkdownCrawlerInput {
  url?: string;
  urls?: UrlEntry[];
  startUrls?: UrlEntry[];
  crawlMode?: CrawlMode;
  maxPages?: number;
  maxDepth?: number;
  detectLlmsTxt?: boolean;
  stripBoilerplate?: boolean;
  extractMainContent?: boolean;
  includeLinks?: boolean;
  maxMarkdownChars?: number;
  respectRobotsTxt?: boolean;
  concurrency?: number;
  timeoutMs?: number;
}

export interface ValidatedCrawlerOptions {
  seedUrls: string[];
  crawlMode: CrawlMode;
  maxPages: number;
  maxDepth: number;
  detectLlmsTxt: boolean;
  stripBoilerplate: boolean;
  extractMainContent: boolean;
  includeLinks: boolean;
  maxMarkdownChars: number;
  respectRobotsTxt: boolean;
  concurrency: number;
  timeoutMs: number;
}

export interface RedirectHop {
  url: string;
  statusCode: number;
}

export interface HttpFetchTrace {
  ok: boolean;
  requestedUrl: string;
  finalUrl: string;
  statusCode: number | null;
  redirected: boolean;
  redirectHops: number;
  redirectChain: RedirectHop[];
  hasRedirectLoop: boolean;
  contentType: string | null;
  isHtml: boolean;
  isMarkdownText: boolean;
  bodyText: string;
  responseTimeMs: number;
  skippedReason: string | null;
  error: string | null;
}

export interface LlmsTxtLink {
  title: string;
  url: string;
  description: string | null;
}

export interface LlmsTxtSection {
  heading: string;
  links: LlmsTxtLink[];
}

export interface LlmsTxtInfo {
  detected: boolean;
  llmsTxtUrl: string | null;
  title: string | null;
  summary: string | null;
  sectionsCount: number;
  linksCount: number;
  sections: LlmsTxtSection[];
  hasLlmsFullTxt: boolean;
  llmsFullTxtUrl: string | null;
  llmsFullTxtBytes: number | null;
  llmsFullTxtWordCount: number | null;
  llmsFullTxtEstimatedTokens: number | null;
}

export interface RobotsRule {
  allow: boolean;
  prefix: string;
}

export interface OriginMetadata {
  origin: string;
  llmsTxt: LlmsTxtInfo | null;
  hasRobotsTxt: boolean;
  robotsRules: RobotsRule[];
  sitemaps: string[];
}

export interface ExtractedMarkdownDocument {
  title: string | null;
  description: string | null;
  canonicalUrl: string | null;
  language: string | null;
  publishedAt: string | null;
  author: string | null;
  siteName: string | null;
  ogImage: string | null;
  markdown: string;
  wordCount: number;
  estimatedTokens: number;
  internalLinks: string[];
  externalLinks: string[];
}

export interface CrawledMarkdownPage {
  url: string;
  finalUrl: string;
  ok: boolean;
  statusCode: number | null;
  redirected: boolean;
  redirectHops: number;
  redirectChain: RedirectHop[];
  contentType: string | null;
  isHtml: boolean;
  title: string | null;
  description: string | null;
  canonicalUrl: string | null;
  language: string | null;
  publishedAt: string | null;
  author: string | null;
  siteName: string | null;
  markdown: string | null;
  wordCount: number;
  estimatedTokens: number;
  internalLinksCount: number;
  externalLinksCount: number;
  internalLinks?: string[];
  externalLinks?: string[];
  llmsTxt: LlmsTxtInfo | null;
  skippedReason: string | null;
  error: string | null;
  responseTimeMs: number;
  depth: number;
  crawledAt: string;
}

export interface CrawlRunSummary {
  crawlMode: CrawlMode;
  seedUrlsCount: number;
  pagesAttempted: number;
  pagesExtracted: number;
  pagesFailedOrSkipped: number;
  redirectedPages: number;
  totalWordsExtracted: number;
  totalEstimatedTokens: number;
  domainsWithLlmsTxt: string[];
  domainsWithLlmsFullTxt: string[];
  durationMs: number;
}
