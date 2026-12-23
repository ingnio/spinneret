// A place for an add-on to record more about each page than the engine does.
//
// The engine itself records what a run needs to be listed, reported on and
// compared: each page's files, its size, and the plain facts in facts.ts. An
// add-on built on top of the engine can register here to add fields of its own
// to each page's entry in manifest.json, and rows to the capture report.
// Nothing is registered in Spinneret as released from this repository.

import type { ManifestEntry } from './manifest.js';

/** As much of a browser page as an add-on is given. */
export interface ExtrasPage {
  evaluate?: (fn: any, arg?: any) => Promise<any>;
  on?: (event: string, handler: (arg: any) => void) => unknown;
  url?: () => string;
}

/** Where a page's files are being written, for an add-on that keeps files of its own beside them. */
export interface ExtrasWhere {
  /** The run folder, which holds manifest.json. */
  runDir: string;
  /** The folder this page's screenshots go in: the run folder, or one inside it named for the width. */
  dir: string;
  /** The width the page is being captured at. */
  viewport: number;
}

export interface PageExtras {
  /**
   * Called as soon as a page exists, before it goes anywhere, so that what it
   * loads can be listened to. Returns the function the engine calls once the
   * page stands ready for its screenshot: what that resolves to is added to
   * the page's manifest entry, field by field. A field the engine writes
   * itself is never replaced.
   */
  watch(page: ExtrasPage, where?: ExtrasWhere): (pageUrl: string) => Promise<Record<string, unknown>>;
  /** Rows to add to a page's details in the capture report: a label and its text. */
  reportRows?(entries: ManifestEntry[]): [label: string, text: string][];
}

let registered: PageExtras | null = null;

/** Sets the add-on every capture from now on uses. Null takes it away again. */
export function registerExtras(extras: PageExtras | null): void {
  registered = extras;
}

export function registeredExtras(): PageExtras | null {
  return registered;
}
