import js from "@eslint/js";
import globals from "globals";

export default [
  {
    ignores: ["node_modules/**", ".next/**", "dist/**"],
  },
  js.configs.recommended,
  {
    files: ["app/api/**/*.js", "lib/**/*.js", "scripts/**/*.mjs", "tests/**/*.mjs", "next.config.mjs"],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
      },
      ecmaVersion: "latest",
      sourceType: "module",
    },
    rules: {
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  {
    files: ["app/**/*.js", "components/**/*.{js,jsx}"],
    ignores: ["app/api/**/*.js"],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    rules: {
      // Plain @eslint/js does not track JSX identifier references without eslint-plugin-react
      "no-unused-vars": "off",
    },
  },
];
