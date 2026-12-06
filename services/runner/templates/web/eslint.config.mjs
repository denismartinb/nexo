import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ['src/**/*.{js,jsx,ts,tsx}'], languageOptions: { globals: globals.browser } },
  { files: ['**/*.test.{js,mjs,ts}', '**/*.config.{js,mjs,ts}'], languageOptions: { globals: globals.node } },
)
