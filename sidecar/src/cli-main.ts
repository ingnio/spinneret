// Entry point for running the CLI directly (npm run cli, or the bundled
// spinneret-cli). Importing cli.ts on its own does nothing, which keeps it
// testable.
import { main } from './cli.js';

process.exit(await main(process.argv.slice(2)));
