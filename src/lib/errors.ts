// Turns the raw text of a failure into something a person can act on. The
// original is kept as `detail`, for anyone who needs to look it up.

export interface Explained {
  message: string;
  /** The original wording, when `message` replaced it. */
  detail?: string;
}

const RULES: [RegExp, string][] = [
  [/ERR_NAME_NOT_RESOLVED|ENOTFOUND|EAI_AGAIN/i, 'That address could not be found. Check the spelling, and that you are online.'],
  [/ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ENETUNREACH|ERR_ADDRESS_UNREACHABLE/i, 'There is no connection to that address. Check that you are online.'],
  [/ERR_CONNECTION_REFUSED|ECONNREFUSED/i, 'The site refused the connection. It may be down, or not running on that port.'],
  [/ERR_CONNECTION_(RESET|CLOSED|ABORTED)|ECONNRESET|ERR_EMPTY_RESPONSE/i, 'The site closed the connection before answering.'],
  [/ERR_CONNECTION_TIMED_OUT|ETIMEDOUT|Timeout \d+ ?ms exceeded|timed out/i, 'The site took too long to answer.'],
  [/ERR_CERT|ERR_SSL|certificate/i, "The site's security certificate could not be verified."],
  [/ERR_TOO_MANY_REDIRECTS/i, 'The page redirects in a loop.'],
  [/Login failed/i, 'Signing in did not work. Check the login address, username and password in Settings.'],
  [/HTTP 40[13]\b/, 'The site refused access. The page may need a login, or the site may block automated visits.'],
  [/HTTP 404\b/, 'The page was not found (404).'],
  [/HTTP 429\b/, 'The site is limiting how fast it can be visited. Set a Request Delay in Settings and try again.'],
  [/HTTP 5\d\d\b/, 'The site answered with a server error.'],
  [/EACCES|EPERM|operation not permitted|permission denied/i, 'Spinneret is not allowed to write to that folder. Choose a different one.'],
  [/ENOSPC/i, 'The disk is full. Free some space, or choose a folder on another drive.'],
  [/ENAMETOOLONG/i, 'The folder path is too long. Choose a folder with a shorter path.'],
  [/EBUSY|EMFILE/i, 'A file is in use by another program. Close it and try again.'],
  [/Target (page, context or browser has been )?closed|browser has been closed|Browser not initialized/i, 'The browser closed while it was working. Try again.'],
];

const MAX_DETAIL = 300;

/** Explains a failure. Accepts anything a catch block can receive. */
export function explainError(raw: unknown): Explained {
  const text = (raw instanceof Error ? raw.message : String(raw ?? ''))
    .replace(/^(Uncaught )?Error:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return { message: 'Something went wrong, and no reason was given.' };

  const rule = RULES.find(([pattern]) => pattern.test(text));
  const clipped = text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL - 1)}…` : text;
  return rule ? { message: rule[1], detail: clipped } : { message: clipped };
}
