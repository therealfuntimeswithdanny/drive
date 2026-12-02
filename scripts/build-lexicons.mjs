// Generates TypeScript schemas for the C&C Notes Spaces lexicons.
import { execFileSync } from 'node:child_process';

execFileSync('npx', [
  'lex', 'build',
  '--lexicons', 'lexicons',
  '--out', 'src/lexicons',
  '--clear',
  '--index-file',
  '--lib', '@atproto/lex',
  '--import-ext', '.js',
], { stdio: 'inherit' });
