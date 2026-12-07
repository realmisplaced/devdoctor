#!/usr/bin/env node
import { main } from '../src/cli.js';

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    console.error(`devdoctor crashed: ${err?.stack || err}`);
    process.exitCode = 2;
  },
);
