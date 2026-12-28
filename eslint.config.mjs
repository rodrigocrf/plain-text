import js from '@eslint/js';
import prettierConfig from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

const FORBIDDEN_DOM_AND_STORAGE_PROPERTIES = [
  { property: 'innerHTML', message: 'Uso proibido de innerHTML (prevenção de XSS).' },
  { property: 'outerHTML', message: 'Uso proibido de outerHTML (prevenção de XSS).' },
  {
    property: 'insertAdjacentHTML',
    message: 'Uso proibido de inserção HTML crua (prevenção de XSS).',
  },
  {
    object: 'storage',
    property: 'sync',
    message:
      'Nunca utilize storage sincronizado para configurações ou credenciais; use storage.local.',
  },
];

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      '.wxt/**',
      '.output/**',
      'node_modules/**',
      'coverage/**',
      'playwright-report/**',
      'test-results/**',
      '.agents/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['eslint.config.mjs', 'scripts/*.mjs'],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-expect-error': 'allow-with-description',
        },
      ],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-properties': ['error', ...FORBIDDEN_DOM_AND_STORAGE_PROPERTIES],
      'no-console': 'warn',
      complexity: ['warn', 10],
      'max-lines-per-function': ['warn', { max: 45, skipBlankLines: true, skipComments: true }],
    },
  },
  // Fronteiras de arquitetura (extension-mv3-architecture)
  {
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            '@/background/*',
            '@/content/*',
            '@/providers/*',
            '@/options/*',
            '@/editor/*',
            '@/popup/*',
            '@/entrypoints/*',
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'chrome', message: 'src/core/ deve ser agnóstico de navegador (sem chrome.*).' },
        { name: 'window', message: 'src/core/ deve ser agnóstico de DOM (sem window).' },
        { name: 'document', message: 'src/core/ deve ser agnóstico de DOM (sem document).' },
      ],
    },
  },
  {
    files: ['src/providers/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['@/content/*', '@/options/*', '@/editor/*', '@/popup/*', '@/entrypoints/*'],
        },
      ],
    },
  },
  {
    files: ['src/background/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['@/content/*', '@/options/*', '@/editor/*', '@/popup/*', '@/entrypoints/*'],
        },
      ],
    },
  },
  {
    files: ['src/content/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            '@/background/*',
            '@/providers/*',
            '@/options/*',
            '@/editor/*',
            '@/popup/*',
            '@/entrypoints/*',
          ],
        },
      ],
    },
  },
  {
    files: ['src/options/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            '@/background/*',
            '@/content/*',
            '@/providers/*',
            '@/editor/*',
            '@/popup/*',
            '@/entrypoints/*',
          ],
        },
      ],
    },
  },
  {
    files: ['src/editor/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            '@/background/*',
            '@/content/*',
            '@/providers/*',
            '@/options/*',
            '@/popup/*',
            '@/entrypoints/*',
          ],
        },
      ],
    },
  },
  {
    files: ['src/popup/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            '@/background/*',
            '@/content/*',
            '@/providers/*',
            '@/options/*',
            '@/editor/*',
            '@/entrypoints/*',
          ],
        },
      ],
    },
  },
  // Exceções estritas e auditáveis
  {
    files: ['src/shared/logger.ts'],
    rules: {
      'no-console': 'off',
    },
  },
  {
    files: ['tests/**/*.ts'],
    rules: {
      'max-lines-per-function': 'off',
    },
  },
  {
    files: ['eslint.config.mjs', 'scripts/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      globals: {
        Buffer: 'readonly',
        console: 'readonly',
        process: 'readonly',
      },
    },
    rules: {
      ...tseslint.configs.disableTypeChecked.rules,
      'no-console': 'off',
    },
  },
  prettierConfig
);
