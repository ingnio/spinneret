// Shared helper: navigate to a URL with rate-limit throttling and retry on
// transient failures (403, 429, 5xx, network errors / timeouts).
//
// - `delayMs`: applied before every attempt (including the first) to throttle
//   request rate against bot-detection / rate-limited servers.
// - `maxRetries`: number of *additional* attempts after the first failure.
// - Backoff between retries is `max(delayMs, 1000 * 2^(attempt-1))`.
// - Non-retryable 4xx responses (e.g. 404) return immediately.

export interface GotoLikePage {
  goto: (
    url: string,
    opts?: { waitUntil?: string; timeout?: number },
  ) => Promise<{ status: () => number } | null>;
}

export interface GotoResult {
  ok: boolean;
  status?: number;
  error?: string;
}

export interface RetryConfig {
  delayMs: number;
  maxRetries: number;
  signal?: AbortSignal;
}

function isRetryableStatus(status: number): boolean {
  return status === 403 || status === 408 || status === 429 || status >= 500;
}

export async function gotoWithRetry(
  page: GotoLikePage,
  url: string,
  opts: { waitUntil?: string; timeout?: number },
  config: RetryConfig,
): Promise<GotoResult> {
  const { delayMs, maxRetries, signal } = config;
  let lastError = '';
  let lastStatus: number | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) return { ok: false, error: 'aborted' };

    // Pre-attempt delay: throttle on first attempt; exponential backoff on retries.
    const wait = attempt === 0
      ? delayMs
      : Math.max(delayMs, 1000 * 2 ** (attempt - 1));
    if (wait > 0) {
      await new Promise((r) => setTimeout(r, wait));
      if (signal?.aborted) return { ok: false, error: 'aborted' };
    }

    try {
      const response = await page.goto(url, opts);
      if (!response) {
        lastError = 'No response';
        continue;
      }
      const status = response.status();
      lastStatus = status;
      if (status < 400) return { ok: true, status };
      if (!isRetryableStatus(status)) {
        return { ok: false, status, error: `HTTP ${status}` };
      }
      lastError = `HTTP ${status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return { ok: false, status: lastStatus, error: lastError || 'Failed after retries' };
}
