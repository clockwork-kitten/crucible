import eslint from "@eslint/js";
import depend from "eslint-plugin-depend";
import perfectionist from "eslint-plugin-perfectionist";
import security from "eslint-plugin-security";
import unicorn from "eslint-plugin-unicorn";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**", "coverage/**", "node_modules/**"] },
  {
    files: ["**/*.js", "**/*.mjs"],
    languageOptions: { globals: globals.node },
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  unicorn.configs.recommended,
  perfectionist.configs["recommended-natural"],
  depend.configs["flat/recommended"],
  security.configs.recommended,
  {
    files: ["src/index.ts", "src/index.test.ts"],
    rules: { "unicorn/no-null": "off" },
  },
);
