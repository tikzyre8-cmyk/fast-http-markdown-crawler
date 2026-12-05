import { Actor, log } from 'apify';
import { crawlMarkdownPages } from './core/crawler.js';
import type { MarkdownCrawlerInput } from './core/types.js';
import { InputValidationError, validateInput } from './utils/validate.js';

const CHARGE_EVENT_NAME = 'page-extracted';
const CHARGE_BATCH_SIZE = 10;

await Actor.init();

try {
  const rawInput = await Actor.getInput<MarkdownCrawlerInput>();

  let options;
  try {
    options = validateInput(rawInput);
  } catch (error) {
    const message = error instanceof InputValidationError ? error.message : String(error);
    await Actor.fail(message);
    process.exit(1);
  }

  if (options.seedUrls.length === 0) {
    log.warning(
      'No URLs were provided in "urls" or "url". Returning 0 results. Provide at least one HTTP/HTTPS URL such as "https://docs.apify.com/platform".',
    );
    await Actor.setValue('RUN_SUMMARY', {
      status: 'EMPTY_INPUT',
      pagesAttempted: 0,
      pagesExtracted: 0,
      pagesPushed: 0,
      finishedAt: new Date().toISOString(),
    });
    await Actor.exit();
  }

  log.info('Starting Fast HTTP Markdown crawl', {
    seedUrlsCount: options.seedUrls.length,
    crawlMode: options.crawlMode,
    maxPages: options.maxPages,
    maxDepth: options.maxDepth,
    detectLlmsTxt: options.detectLlmsTxt,
    stripBoilerplate: options.stripBoilerplate,
    extractMainContent: options.extractMainContent,
    concurrency: options.concurrency,
    timeoutMs: options.timeoutMs,
  });

  const { pages, summary } = await crawlMarkdownPages(options);

  const okPages = pages.filter((p) => p.ok);
  const failedOrSkippedPages = pages.filter((p) => !p.ok);

  const pricingInfo = Actor.getChargingManager().getPricingInfo();
  let chargedPagesCount = 0;
  let totalPushedCount = 0;
  let chargeLimitReached = false;

  // Charge PPE only for successfully extracted Markdown pages.
  for (let i = 0; i < okPages.length; i += CHARGE_BATCH_SIZE) {
    const batch = okPages.slice(i, i + CHARGE_BATCH_SIZE);
    const chargeResult = await Actor.pushData(batch, CHARGE_EVENT_NAME);

    if (pricingInfo.isPayPerEvent) {
      chargedPagesCount += chargeResult.chargedCount;
      totalPushedCount += chargeResult.chargedCount;
      if (chargeResult.eventChargeLimitReached) {
        chargeLimitReached = true;
        log.info(
          `User spending limit reached after pushing ${chargedPagesCount} extracted Markdown pages. Stopping cleanly while preserving partial results.`,
        );
        break;
      }
    } else {
      chargedPagesCount += batch.length;
      totalPushedCount += batch.length;
    }
  }

  // Push 404 / unreachable / non-HTML diagnostic rows at $0 charge unless user hit spending limit.
  if (!chargeLimitReached && failedOrSkippedPages.length > 0) {
    for (let i = 0; i < failedOrSkippedPages.length; i += CHARGE_BATCH_SIZE) {
      const batch = failedOrSkippedPages.slice(i, i + CHARGE_BATCH_SIZE);
      await Actor.pushData(batch);
      totalPushedCount += batch.length;
    }
  }

  const runSummary = {
    status: chargeLimitReached ? 'CHARGE_LIMIT_REACHED' : 'SUCCEEDED',
    ...summary,
    pagesCharged: chargedPagesCount,
    pagesPushed: totalPushedCount,
    finishedAt: new Date().toISOString(),
  };

  await Actor.setValue('RUN_SUMMARY', runSummary);
  log.info('Fast HTTP Markdown crawl complete', {
    pagesAttempted: summary.pagesAttempted,
    pagesExtracted: summary.pagesExtracted,
    pagesFailedOrSkipped: summary.pagesFailedOrSkipped,
    pagesCharged: chargedPagesCount,
    totalWordsExtracted: summary.totalWordsExtracted,
    totalEstimatedTokens: summary.totalEstimatedTokens,
    domainsWithLlmsTxt: summary.domainsWithLlmsTxt,
    domainsWithLlmsFullTxt: summary.domainsWithLlmsFullTxt,
    durationMs: summary.durationMs,
    rssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
  });
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  log.error(`Unexpected Actor error: ${message}`);
  await Actor.fail(message);
}

await Actor.exit();
