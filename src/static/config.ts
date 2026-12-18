import type { Linter } from "eslint";

export type StaticFile = {
  content: string;
  fileClass: "documentation" | "source" | "test" | "tool-config";
  path: string;
};

const order = [
  "eslint",
  "prettier",
  "knip",
  "typescript",
  "architecture",
  "comments",
] as const;
export type Diagnostic = {
  anchor?: string;
  code: string;
  column: number;
  line: number;
  path: string;
  tool: Tool;
};

export type StaticOptions = {
  anchors?: boolean;
  disabled?: readonly Tool[];
  forbiddenImports?: readonly string[];
  forbiddenTerms?: readonly string[];
};

type Tool = (typeof order)[number];

const selectors = [
  ["TSAnyKeyword", "no-explicit-any"],
  [
    "CatchClause > Identifier > TSTypeAnnotation > :not(TSUnknownKeyword)",
    "unknown-catch-variable",
  ],
  ["CallExpression[callee.property.name='sort']", "non-mutating-sort"],
  [
    "CallExpression[callee.property.name='hasOwnProperty']",
    "prefer-object-has-own",
  ],
  ["TSModuleDeclaration[kind='namespace']", "no-typescript-namespace"],
  ["TSNonNullExpression", "no-non-null-assertion"],
  [
    "ExportNamedDeclaration > FunctionDeclaration:not([returnType]), ExportDefaultDeclaration > FunctionDeclaration:not([returnType]), ExportNamedDeclaration > VariableDeclaration > VariableDeclarator > :matches(ArrowFunctionExpression, FunctionExpression):not([returnType])",
    "explicit-return-type",
  ],
];

export const coreRules = new Map([
  ["eqeqeq", "strict-equality"],
  ["no-array-constructor", "no-array-constructor"],
  ["no-sparse-arrays", "no-sparse-arrays"],
  ["no-var", "no-var"],
  ["prefer-const", "prefer-const"],
]);

export const implementedRuleIds = [
  ...coreRules.values(),
  ...selectors.map(([, id]) => id),
]
  .map((id) => `crux/code/${id}`)
  .toSorted();

export type Config = ReturnType<typeof generateConfig>;

/** Generate inert options only; no repository config discovery. */
export function generateConfig(options: StaticOptions = {}) {
  const eslint: Linter.RulesRecord = {
    ...Object.fromEntries([...coreRules.keys()].map((name) => [name, "error"])),
    "no-restricted-syntax": [
      "error",
      ...selectors.map(([selector, message]) => ({ message, selector })),
    ],
  };
  return {
    eslint,
    forbiddenImports: sorted(options.forbiddenImports),
    forbiddenTerms: sorted(options.forbiddenTerms),
    knip: {
      entry: [
        "{src/,}index.{js,jsx,ts,tsx,mjs,cjs,mts,cts}",
        "**/*.test.*",
        "test/**",
      ],
      node: false,
      project: ["**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}"],
    },
    order: order.filter((tool) => !options.disabled?.includes(tool)),
    prettier: {},
    typescript: {
      allowJs: true,
      esModuleInterop: true,
      forceConsistentCasingInFileNames: true,
      isolatedModules: true,
      jsx: "preserve",
      module: "ESNext",
      moduleResolution: "Bundler",
      noEmit: true,
      noFallthroughCasesInSwitch: true,
      noImplicitOverride: true,
      noUncheckedIndexedAccess: true,
      noUnusedLocals: true,
      noUnusedParameters: true,
      resolveJsonModule: true,
      skipLibCheck: true,
      strict: true,
      target: "ES2022",
      types: [],
      verbatimModuleSyntax: true,
    },
  };
}

function sorted(values: readonly string[] = []) {
  if (values.includes("")) throw new Error("Empty static policy term");
  return [...new Set(values)].toSorted();
}
