// Characters illegal in Windows, macOS, or Linux filenames
const INVALID_CHARS = /[<>:"/\\|?*\x00-\x1f]/g;

const WINDOWS_RESERVED = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);

const MAX_LENGTH = 150;

/**
 * `includeHost` prefixes the name with the URL's host. Used when one run
 * covers several hosts, so /about on two subdomains gets two distinct names.
 */
export function urlToFilename(urlString: string, includeHost = false): string {
  const url = new URL(urlString);
  const prefix = includeHost ? `${url.host.toLowerCase().replace(INVALID_CHARS, '_')}-` : '';
  let pathname = url.pathname;

  // Strip leading and trailing slashes
  pathname = pathname.replace(/^\/+|\/+$/g, '');

  // Root path → index
  if (pathname === '') return `${prefix}index`;

  // Decode percent-encoded characters so invalid char replacement works
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    // leave as-is if decoding fails
  }

  // Join segments with hyphens
  let name = pathname.split('/').join('-');

  // Replace invalid characters
  name = name.replace(INVALID_CHARS, '_');

  name = prefix + name;

  // Truncate
  if (name.length > MAX_LENGTH) {
    name = name.slice(0, MAX_LENGTH);
  }

  // Handle Windows reserved names
  if (WINDOWS_RESERVED.has(name.toUpperCase())) {
    name = name + '_';
  }

  return name;
}

/**
 * Callers must seed `usedNames` with any filenames already present in the
 * output directory to avoid overwriting files from a previous run.
 * The screenshot module (Task 9) handles this by reading the output dir.
 */
export function urlToFilenameDeduped(
  urlString: string,
  usedNames: Set<string>,
  includeHost = false,
): string {
  const base = urlToFilename(urlString, includeHost);
  let filename = `${base}.png`;

  if (!usedNames.has(filename)) {
    usedNames.add(filename);
    return filename;
  }

  let counter = 2;
  while (usedNames.has(filename)) {
    filename = `${base}-${counter}.png`;
    counter++;
  }

  usedNames.add(filename);
  return filename;
}
