// spinneret.json: the options of a capture or comparison kept in a file, so a
// build script does not have to repeat a long line of flags.
//
// Keys are the long flag names, written either as on the command line
// ("max-pages") or in camelCase ("maxPages"). The file is turned back into
// flags and parsed by the same code as the command line, so both are checked
// the same way and anything given on the command line wins.

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { UsageError } from './cli-args.js';

export const CONFIG_FILENAME = 'spinneret.json';

/** Flags a file may set for a capture, and the kind of value each takes. */
const CAPTURE_KEYS: Record<string, 'boolean' | 'value' | 'list' | 'widths'> = {
  out: 'value',
  'map-only': 'boolean',
  json: 'boolean',
  pdf: 'boolean',
  'no-report': 'boolean',
  quiet: 'boolean',
  verbose: 'boolean',
  'max-depth': 'value',
  'max-pages': 'value',
  concurrency: 'value',
  delay: 'value',
  retries: 'value',
  include: 'list',
  exclude: 'list',
  subdomains: 'boolean',
  'no-sitemap': 'boolean',
  'ignore-robots': 'boolean',
  viewport: 'widths',
  'split-height': 'value',
  'screenshot-delay': 'value',
  'no-scroll': 'boolean',
  'by-screen': 'boolean',
  'no-auto-screen': 'boolean',
  'no-gates': 'boolean',
  video: 'boolean',
  'video-speed': 'value',
  hide: 'list',
  click: 'list',
  'keep-cookie-banners': 'boolean',
  'login-url': 'value',
  'login-user': 'value',
  headed: 'boolean',
};

const DIFF_KEYS: Record<string, 'boolean' | 'value' | 'list' | 'widths'> = {
  out: 'value',
  threshold: 'value',
  summary: 'value',
  junit: 'value',
  'fail-on': 'list',
  protect: 'list',
  'max-changed': 'value',
  json: 'boolean',
  quiet: 'boolean',
};

/** Things that are secrets and so never belong in a file kept with the code. */
const SECRET_KEYS: Record<string, string> = {
  cookie: 'pass cookies with --cookie on the command line, from a secret',
  'login-password': 'set the SPINNERET_LOGIN_PASSWORD environment variable instead',
  password: 'set the SPINNERET_LOGIN_PASSWORD environment variable instead',
};

export interface FileConfig {
  /** Where the file was read from, for messages. */
  path: string;
  /** Default start address, used when none is given on the command line. */
  url?: string;
  /** Flags for a capture, in command-line form. */
  captureArgs: string[];
  /** Flags for `spinneret diff`. */
  diffArgs: string[];
}

const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

function toArgs(
  section: Record<string, unknown>,
  allowed: Record<string, 'boolean' | 'value' | 'list' | 'widths'>,
  where: string,
): string[] {
  const args: string[] = [];
  for (const [rawKey, value] of Object.entries(section)) {
    const key = kebab(rawKey);
    if (key in SECRET_KEYS) throw new UsageError(`${where}: "${rawKey}" cannot be set in a file; ${SECRET_KEYS[key]}`);
    const kind = allowed[key];
    if (!kind) throw new UsageError(`${where}: unknown option "${rawKey}"`);
    if (value === null || value === undefined) continue;

    if (kind === 'boolean') {
      if (typeof value !== 'boolean') throw new UsageError(`${where}: "${rawKey}" must be true or false`);
      if (value) args.push(`--${key}`);
    } else if (kind === 'list') {
      const items = Array.isArray(value) ? value : [value];
      for (const item of items) {
        if (typeof item !== 'string') throw new UsageError(`${where}: "${rawKey}" must be text or a list of text`);
        args.push(`--${key}`, item);
      }
    } else if (kind === 'widths') {
      const items = Array.isArray(value) ? value : [value];
      if (items.some((w) => typeof w !== 'number' && typeof w !== 'string')) {
        throw new UsageError(`${where}: "${rawKey}" must be a width or a list of widths`);
      }
      args.push(`--${key}`, items.join(','));
    } else {
      if (typeof value !== 'string' && typeof value !== 'number') {
        throw new UsageError(`${where}: "${rawKey}" must be text or a number`);
      }
      args.push(`--${key}`, String(value));
    }
  }
  return args;
}

/** Turns the parsed contents of a config file into flags. Exported for tests. */
export function configFromJson(data: unknown, path: string): FileConfig {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new UsageError(`${path}: expected a JSON object of options`);
  }
  const { url, diff, $schema: _schema, ...capture } = data as Record<string, unknown>;
  if (url !== undefined && typeof url !== 'string') throw new UsageError(`${path}: "url" must be text`);
  if (diff !== undefined && (typeof diff !== 'object' || diff === null || Array.isArray(diff))) {
    throw new UsageError(`${path}: "diff" must be an object of options`);
  }
  return {
    path,
    ...(url ? { url } : {}),
    captureArgs: toArgs(capture, CAPTURE_KEYS, path),
    diffArgs: toArgs((diff ?? {}) as Record<string, unknown>, DIFF_KEYS, `${path} (diff)`),
  };
}

/**
 * Takes --config out of the arguments. Returns the remaining arguments, the
 * file asked for (null when not given) and whether --no-config was passed.
 * Exported for tests.
 */
export function extractConfigFlag(argv: string[]): { rest: string[]; path: string | null; disabled: boolean } {
  const rest: string[] = [];
  let path: string | null = null;
  let disabled = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--no-config') {
      disabled = true;
    } else if (arg === '--config') {
      const next = argv[++i];
      if (next === undefined) throw new UsageError('--config needs the path of a file');
      path = next;
    } else if (arg.startsWith('--config=')) {
      path = arg.slice('--config='.length);
    } else {
      rest.push(arg);
    }
  }
  if (path !== null && disabled) throw new UsageError('--config and --no-config cannot be combined');
  return { rest, path, disabled };
}

/**
 * Reads the file named by --config, or spinneret.json in the current folder
 * when there is one. Returns null when there is nothing to read.
 */
export async function loadConfig(explicitPath: string | null, cwd: string): Promise<FileConfig | null> {
  const path = resolve(cwd, explicitPath ?? CONFIG_FILENAME);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (err) {
    if (explicitPath === null && (err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new UsageError(`Could not read ${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^﻿/, ''));
  } catch (err) {
    throw new UsageError(`${path} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  return configFromJson(data, path);
}
