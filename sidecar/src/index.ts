import { createInterface } from 'node:readline';
import { parseCommand, serializeResponse, type Command } from './protocol.js';

function emit(line: string): void {
  process.stdout.write(line + '\n');
}

function log(...args: unknown[]): void {
  console.error('[sidecar]', ...args);
}

export async function handleCommand(
  cmd: Command,
  send: (json: string) => void,
): Promise<void> {
  switch (cmd.type) {
    case 'ping':
      send(serializeResponse({ id: cmd.id, type: 'pong' }));
      break;

    case 'crawl':
      // Stub — implemented in Task 7 (crawl.ts)
      send(serializeResponse({ id: cmd.id, type: 'error', error: 'Crawl not yet implemented' }));
      break;

    case 'screenshot':
      // Stub — implemented in Task 9 (screenshot.ts)
      send(serializeResponse({ id: cmd.id, type: 'error', error: 'Screenshot not yet implemented' }));
      break;

    case 'cancel-crawl':
      // Stub — implemented in Task 7 (crawl.ts)
      send(serializeResponse({ id: cmd.id, type: 'error', error: 'Cancel not yet implemented' }));
      break;
  }
}

// Only start readline loop when run as main entry point (env var is the reliable cross-platform way)
if (process.env.SPINNERET_SIDECAR_MAIN === '1') {
  log('Sidecar starting...');

  const rl = createInterface({ input: process.stdin, terminal: false });

  rl.on('line', async (line: string) => {
    if (!line.trim()) return;
    try {
      const cmd = parseCommand(line);
      log('Received command:', cmd.type, cmd.id);
      await handleCommand(cmd, emit);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      log('Error processing command:', error);
      emit(serializeResponse({ id: 'unknown', type: 'error', error }));
    }
  });

  rl.on('close', () => {
    log('stdin closed, exiting.');
    process.exit(0);
  });
}
