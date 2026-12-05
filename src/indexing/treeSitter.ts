/**
 * The single import point for the tree-sitter runtime. Every parser consumer imports `Parser`
 * from here, so a future change of binding (a newer `tree-sitter`, or `web-tree-sitter`) touches
 * this file and package.json only.
 *
 * The runtime is the official `tree-sitter@0.21.1` (the tree-sitter organisation's Node binding),
 * installed under the npm alias `tree-sitter-runtime`. Why the alias (T-017): the grammar packages
 * declare conflicting optional peer ranges on `tree-sitter` (c-sharp, cpp, go, java, javascript,
 * typescript `^0.21.x`; python, rust, c `^0.22.1`), so no version installed under the name
 * `tree-sitter` passes npm's peer check (ERESOLVE). All of them load at runtime: every grammar here
 * is ABI 14, which 0.21.1 supports. 0.21.1 is the exact source that the unofficial republished
 * package used before T-017 contained, so parse output is unchanged (verified per file by
 * scripts/compare_parser_equality.js).
 */
import Parser = require('tree-sitter-runtime');
export = Parser;
