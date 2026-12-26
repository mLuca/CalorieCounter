import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  // Build output; android/ also contains a copy of the web bundle, and .claude/ may contain
  // complete copies of the repository (worktrees of other sessions)
  globalIgnores(['dist/', 'android/', 'coverage/', '.claude/']),
  js.configs.recommended,
  tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  {
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      // A leading underscore marks what is unused on purpose, e.g. in no-op implementations
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      // Warnings are easy to miss, and this rule finds real bugs
      'react-hooks/exhaustive-deps': 'error',
      // Only points out an extra render. Resetting a dialog when it opens, or following a value
      // that arrives later, is done this way on purpose.
      'react-hooks/set-state-in-effect': 'off',
    },
  },
);
