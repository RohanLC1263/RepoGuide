import typescriptEslint from "typescript-eslint";

export default [{
    // Verbatim third-party source (node-retry, tenacity) used as real-code test fixtures; editing
    // it to satisfy house style would make it no longer the code the tests claim to replay.
    ignores: ["src/test/fixtures/branch-claim-anchoring/**"],
}, {
    files: ["**/*.ts"],
}, {
    plugins: {
        "@typescript-eslint": typescriptEslint.plugin,
    },

    languageOptions: {
        parser: typescriptEslint.parser,
        ecmaVersion: 2022,
        sourceType: "module",
    },

    rules: {
        "@typescript-eslint/naming-convention": ["warn", {
            selector: "import",
            format: ["camelCase", "PascalCase"],
        }],

        curly: "warn",
        eqeqeq: "warn",
        "no-throw-literal": "warn",
        semi: "warn",
    },
}];