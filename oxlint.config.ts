import { builtinModules } from "node:module";

import { defineConfig } from "oxlint";

import manifest from "./package.json" with { type: "json" };

const dependencyGroups: {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
} = manifest;
const publishedImports = [
    "**",
    "!./**",
    "!../**",
    ...[
        manifest.name,
        ...Object.keys({
            ...dependencyGroups.dependencies,
            ...dependencyGroups.optionalDependencies,
            ...dependencyGroups.peerDependencies,
        }),
    ].map((name) => `!${name}{,/**}`),
];
const toolingImports = [
    ...publishedImports,
    "!node:*{,/**}",
    ...[
        ...builtinModules,
        ...Object.keys(dependencyGroups.devDependencies ?? {}),
    ].map((name) => `!${name}{,/**}`),
];

/**
 * Rules turned off (each group says why they do not fit this code).
 *
 * @param rules - The names of the rules.
 * @returns The rules, each turned off.
 */
function off(...rules: string[]): Record<string, "off"> {
    return Object.fromEntries(rules.map((rule) => [rule, "off"]));
}

export default defineConfig({
    plugins: [
        "eslint",
        "typescript",
        "unicorn",
        "oxc",
        "import",
        "jsdoc",
        "node",
        "promise",
        "vitest",
    ],
    // Enable these categories broadly and opt in to restriction rules individually.
    categories: {
        correctness: "error",
        suspicious: "error",
        pedantic: "error",
        perf: "error",
        style: "error",
    },
    options: { typeAware: true, reportUnusedDisableDirectives: "error" },
    rules: {
        "no-restricted-imports": [
            "error",
            {
                patterns: [
                    {
                        group: toolingImports,
                        message:
                            "Declare tooling dependencies in package.json before importing them.",
                    },
                ],
            },
        ],
        eqeqeq: ["error", "smart"],
        "one-var": ["error", "never"],
        "func-style": ["error", "declaration", { allowTypeAnnotation: true }],
        // In a module, a function declared in a block is scoped to that block.
        "no-inner-declarations": [
            "error",
            "functions",
            { blockScopedFunctions: "allow" },
        ],
        "prefer-arrow-callback": ["error", { allowNamedFunctions: true }],
        "prefer-destructuring": ["error", { object: true, array: false }],
        "capitalized-comments": [
            "error",
            "always",
            // (Lines continuing a comment continue its sentence.)
            { ignorePattern: "oxfmt-ignore", ignoreConsecutiveComments: true },
        ],
        yoda: ["error", "never"],
        "no-unused-vars": [
            "error",
            { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
        ],
        // `_compileUnsafe` is public API.
        "no-underscore-dangle": ["error", { allow: ["_compileUnsafe"] }],
        "unicorn/numeric-separators-style": [
            "error",
            { hexadecimal: { onlyIfContainsSeparator: true } },
        ],
        "typescript/explicit-member-accessibility": [
            "error",
            { accessibility: "no-public" },
        ],
        "typescript/no-confusing-void-expression": [
            "error",
            { ignoreArrowShorthand: true },
        ],
        "typescript/no-unnecessary-condition": [
            "error",
            { allowConstantLoopConditions: "only-allowed-literals" },
        ],
        "typescript/switch-exhaustiveness-check": [
            "error",
            { considerDefaultExhaustiveForUnions: true },
        ],
        "vitest/consistent-test-filename": [
            "error",
            { pattern: String.raw`\.spec\.ts$` },
        ],
        "vitest/consistent-test-it": ["error", { fn: "it" }],

        // Opt in to individual restriction rules.
        "no-alert": "error",
        "no-console": "error",
        "no-div-regex": "error",
        "no-empty": "error",
        "no-empty-function": "error",
        "no-implicit-globals": "error",
        "no-proto": "error",
        "no-regex-spaces": "error",
        "no-restricted-globals": "error",
        "no-restricted-properties": "error",
        "no-sequences": "error",
        "no-var": "error",
        "no-void": "error",
        "unicode-bom": "error",
        "import/extensions": "error",
        "import/no-amd": "error",
        "import/no-commonjs": "error",
        "import/no-cycle": "error",
        "import/no-dynamic-require": "error",
        "import/no-webpack-loader-syntax": "error",
        "import/unambiguous": "error",
        "jsdoc/check-access": "error",
        "jsdoc/empty-tags": "error",
        "node/handle-callback-err": "error",
        "node/no-new-require": "error",
        "node/no-path-concat": "error",
        "node/no-process-env": "error",
        "oxc/bad-bitwise-operator": "error",
        "oxc/no-barrel-file": "error",
        "promise/catch-or-return": "error",
        "promise/spec-only": "error",
        "typescript/explicit-module-boundary-types": "error",
        "typescript/no-dynamic-delete": "error",
        "typescript/no-empty-object-type": "error",
        "typescript/no-explicit-any": "error",
        "typescript/no-import-type-side-effects": "error",
        "typescript/no-invalid-void-type": "error",
        "typescript/no-namespace": "error",
        "typescript/no-non-null-assertion": "error",
        "typescript/no-require-imports": "error",
        "typescript/no-restricted-types": "error",
        "typescript/no-var-requires": "error",
        "typescript/prefer-literal-enum-member": "error",
        "typescript/prefer-optional-chain": "error",
        "typescript/use-unknown-in-catch-callback-variable": "error",
        "unicorn/import-style": "error",
        "unicorn/no-abusive-eslint-disable": "error",
        "unicorn/no-anonymous-default-export": "error",
        "unicorn/no-array-for-each": "error",
        "unicorn/no-array-reduce": ["error", { allowSimpleOperations: true }],
        "unicorn/no-document-cookie": "error",
        "unicorn/no-length-as-slice-end": "error",
        "unicorn/no-magic-array-flat-depth": "error",
        "unicorn/no-process-exit": "error",
        "unicorn/no-useless-iterator-to-array": "error",
        "unicorn/prefer-modern-math-apis": "error",
        "unicorn/prefer-module": "error",
        "unicorn/prefer-node-protocol": "error",
        "unicorn/prefer-number-properties": "error",

        // Array offsets, traversal limits, and position flags are intentional literals.
        ...off("no-magic-numbers", "id-length"),
        // Passing these callbacks directly avoids wrapper functions.
        ...off("unicorn/no-array-callback-reference"),
        // Null is part of the public traversal and query APIs.
        ...off("unicorn/no-null"),
        // `next` is the next compiled matcher, not a Node.js callback.
        ...off("node/callback-return"),
        // Labelled loops leave nested selector scans without extra flags.
        ...off("no-labels"),
        // Some regexes match UTF-16 code units, including lone surrogates.
        ...off("require-unicode-regexp", "prefer-named-capture-group"),
        // Switches over selector types return in every case, as `noImplicitReturns` checks.
        ...off("typescript/consistent-return"),
        // Escaped strings keep the backslashes of the CSS they build or match.
        ...off("unicorn/prefer-string-raw"),
        // Modern syntax and the runtime's features are fine.
        ...off(
            "no-continue",
            "no-ternary",
            "no-nested-ternary",
            "unicorn/no-nested-ternary",
            "promise/avoid-new",
            "node/no-sync",
            "import/no-nodejs-modules",
        ),
        // Use the type-aware rule so returning an existing promise also counts.
        "require-await": "off",
        "typescript/require-await": "error",
        // Sizes, and orders that do not follow the code's structure.
        ...off(
            "max-params",
            "max-statements",
            "max-lines",
            "max-lines-per-function",
            "max-classes-per-file",
            "unicorn/max-nested-calls",
            "sort-keys",
            "no-inline-comments",
            "init-declarations",
        ),
        // Title capitalization and test padding do not affect assertions.
        ...off(
            "vitest/prefer-lowercase-title",
            "vitest/padding-around-test-blocks",
            "vitest/padding-around-all",
            "vitest/padding-around-expect-groups",
        ),
        // Oxfmt orders imports. Leave export order and module structure to each file.
        ...off(
            "sort-imports",
            "import/consistent-type-specifier-style",
            "import/no-named-export",
            "import/prefer-default-export",
            "import/group-exports",
            "import/exports-last",
        ),
        // The formatter writes hex digits in lowercase.
        ...off("unicorn/number-literal-case"),
        // TypeScript declares types for parameters, returns, yields, and throws.
        ...off(
            "jsdoc/require-param-type",
            "jsdoc/require-returns-type",
            "jsdoc/require-yields-type",
            "jsdoc/require-throws-type",
        ),
        // Keep existing parameter types.
        ...off("typescript/prefer-readonly-parameter-types"),
        // Keep Vitest's explicit imports and direct assertions.
        ...off(
            "vitest/prefer-expect-assertions",
            "vitest/no-importing-vitest-globals",
            "vitest/prefer-describe-function-title",
        ),
        // Existing suites share setup and use structural and truthiness assertions.
        ...off(
            "vitest/no-hooks",
            "vitest/prefer-strict-equal",
            "vitest/prefer-strict-boolean-matchers",
            "vitest/max-expects",
            "vitest/prefer-to-be-truthy",
            "vitest/prefer-to-be-falsy",
        ),
        // Not yet applied to this code: each needs its own change to it.
        ...off(
            "no-duplicate-imports",
            "no-implicit-coercion",
            "no-shadow",
            "no-warning-comments",
            "curly",
            "import/no-namespace",
            "jsdoc/require-returns",
            "typescript/explicit-function-return-type",
            "typescript/no-base-to-string",
            "typescript/no-deprecated",
            "typescript/no-duplicate-type-constituents",
            "typescript/no-unnecessary-type-assertion",
            "typescript/no-unnecessary-type-parameters",
            "typescript/no-unsafe-type-assertion",
            "typescript/prefer-regexp-exec",
            "typescript/restrict-template-expressions",
            "typescript/strict-boolean-expressions",
            "unicorn/prefer-string-replace-all",
            "unicorn/prefer-string-slice",
        ),
    },
    overrides: [
        {
            // The published selector engine also runs in browsers.
            files: ["src/**/*.ts"],
            excludeFiles: ["**/*.spec.ts"],
            rules: {
                "import/no-nodejs-modules": "error",
                "no-restricted-imports": [
                    "error",
                    {
                        patterns: [
                            {
                                group: publishedImports,
                                message:
                                    "Published source may only import runtime dependencies.",
                            },
                        ],
                    },
                ],
            },
        },
        {
            // Pseudo-classes import `compileToken` to compile the selectors
            // inside them, which closes a cycle with the compiler. It only
            // runs once every module has loaded.
            files: [
                "src/compile.ts",
                "src/general.ts",
                "src/pseudo-selectors/{index,filters,subselects}.ts",
            ],
            rules: off("import/no-cycle"),
        },
        {
            // Attribute values are compared by UTF-16 code unit.
            files: ["src/attributes.ts"],
            rules: off("unicorn/prefer-code-point"),
        },
        {
            files: ["**/*.spec.ts", "test/**"],
            rules: {
                // Test helpers use mocks and local closures.
                ...off(
                    "vitest/require-mock-type-parameters",
                    "unicorn/consistent-function-scoping",
                ),
                // The test documents are parser DOMs with their own lookup functions.
                ...off("unicorn/prefer-query-selector"),
                // Not yet applied to the tests: each needs its own change to them.
                ...off(
                    "new-cap",
                    "import/first",
                    "import/no-duplicates",
                    "typescript/dot-notation",
                    "typescript/method-signature-style",
                    "typescript/no-unsafe-argument",
                    "typescript/no-unsafe-call",
                    "typescript/no-unsafe-enum-comparison",
                    "typescript/no-unsafe-member-access",
                    "typescript/no-unsafe-return",
                    "unicorn/prefer-at",
                    "unicorn/prefer-module",
                    "vitest/no-conditional-in-test",
                    "vitest/no-disabled-tests",
                    "vitest/prefer-called-once",
                    "vitest/prefer-comparison-matcher",
                    "vitest/prefer-to-be",
                    "vitest/prefer-to-have-length",
                    "vitest/require-hook",
                    "vitest/require-to-throw-message",
                    "vitest/require-top-level-describe",
                ),
            },
        },
    ],
});
