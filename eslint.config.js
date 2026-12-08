import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: [
      'out/**',
      'dist/**',
      'node_modules/**',
      'test-results/**',
      '.impeccable/**',
      '.playwright-cli/**',
      '.agents/**',
      '.grok/**',
      '.cursor/**',
      '.ai-filesystem-updates/**',
      'scripts/design/**',
      'scripts/*.py',
    ],
  },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mjs,js}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[object.name='Math'][property.name='random']",
          message: 'Math.random is banned (rules.md, Never).',
        },
        {
          selector: "CallExpression[callee.property.name='allocUnsafe']",
          message: 'Buffer.allocUnsafe is banned for key material (rules.md).',
        },
      ],
    },
  },
)
