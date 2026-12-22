import { run } from './run.ts';
import type { Runner } from './runner.ts';

process.exitCode = (await run(process.env as Runner)) ? 0 : 1;
