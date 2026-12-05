/// <reference path="../../node_modules/tree-sitter-runtime/tree-sitter.d.ts" />

// `tree-sitter-runtime` is an npm alias for the official `tree-sitter@0.21.1` package (see
// src/indexing/treeSitter.ts for why it is aliased). The package's own declarations describe an
// ambient module named "tree-sitter"; this maps the alias name onto them.
declare module 'tree-sitter-runtime' {
    import Parser = require('tree-sitter');
    export = Parser;
}
