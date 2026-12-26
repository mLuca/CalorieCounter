// @vitest-environment node
import { resolve } from 'node:path';
import { ESLint } from 'eslint';
import { expect, it } from 'vitest';
import viteConfig from '../../../vite.config';

const repoRoot = resolve(__dirname, '../../..');

// Other coding sessions work in complete copies of the repository below `.claude/worktrees/`.
// Their unfinished code must not make lint or tests of this checkout fail.
it('checks this checkout, but no worktrees below .claude/', async () => {
  const eslint = new ESLint({ cwd: repoRoot });
  const isIgnored = (path: string) => eslint.isPathIgnored(resolve(repoRoot, path));
  expect(await isIgnored('.claude/worktrees/other/src/App.tsx')).toBe(true);
  expect(await isIgnored('src/App.tsx')).toBe(false);

  // Relative to the checkout, so it also works inside a worktree
  expect(viteConfig.test?.include).toEqual(['src/**/*.test.{ts,tsx}']);
});
