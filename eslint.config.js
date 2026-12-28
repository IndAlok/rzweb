import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';

// the page and the server share code, and the build refuses such a page.
const behind = {
  selector: 'Literal[regex.pattern=/\\(\\?<[=!]/]',
  message: 'The oldest supported browsers cannot read an expression that looks behind.',
};

// sizes are written with a decimal point in every language, so the groups of a number are, too.
const grouped = {
  selector: "CallExpression[arguments.length=0][callee.property.name='toLocaleString']:not([callee.object.type='NewExpression'])",
  message: "Write a number with toLocaleString('en').",
};

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'mcp/dist', 'mcp/node_modules'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/__tests__/**'],
    rules: {
      // names and text of a file never become markup.
      'no-restricted-syntax': ['error', {
        selector: 'MemberExpression[property.name=/^(innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment|setHTMLUnsafe)$/], JSXAttribute[name.name=dangerouslySetInnerHTML], MemberExpression[object.name=document][property.name=/^write(ln)?$/]',
        message: 'Draw text as text, or build the elements.',
      }, behind, grouped],
    },
  },
  {
    files: ['mcp/src/**/*.ts'],
    languageOptions: { globals: globals.node },
    rules: {
      'react-hooks/rules-of-hooks': 'off',
      // names and text in a binary hold control characters.
      'no-control-regex': 'off',
      'require-yield': 'off',
      'no-restricted-syntax': ['error', behind, grouped],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['src/components/ui/**/*.{ts,tsx}'],
    rules: {
      'react-refresh/only-export-components': 'off',
    },
  }
);
