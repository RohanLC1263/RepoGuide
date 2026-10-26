import Parser = require('node-tree-sitter');
import * as crypto from 'crypto';
import { LogicalUnit } from './logicalUnitTypes';
import { FactRecord, FactType, FactValueKind } from './factTypes';
import { detectLanguage, getTreeSitterLanguage } from './languageDetector';
import { CondNode, ParsedConditionValue, hasOperator } from './conditionAstTypes';

export function extractFacts(unit: LogicalUnit): FactRecord[] {
    const facts: FactRecord[] = [];
    const language = detectLanguage(unit.filePath);
    if (!language) return facts;

    const languageModule = getTreeSitterLanguage(language);
    if (!languageModule) return facts;

    const parser = new Parser();
    parser.setLanguage(languageModule);
    let tree: Parser.Tree;
    try {
        tree = parser.parse(unit.content);
    } catch {
        extractFactsRegex(unit, language, facts);
        return dedupeFacts(facts);
    }

    const walk = (node: Parser.SyntaxNode) => {
        extractFromNode(node, unit, language, facts);
        for (let i = 0; i < node.childCount; i++) {
            const child = node.child(i);
            if (child) walk(child);
        }
    };
    walk(tree.rootNode);

    // Regex fallback
    extractFactsRegex(unit, language, facts);

    return dedupeFacts(facts);
}

function extractFactsRegex(unit: LogicalUnit, language: string, facts: FactRecord[]) {
    const content = unit.content;
    let regex: RegExp | undefined;
    if (language === 'python') {
        regex = /([\w.]+)\s*=\s*([A-Z]\w*)\s*\(/g;
    } else if (language === 'typescript' || language === 'javascript') {
        regex = /(?:const\s+|let\s+|var\s+|this\.)([\w.]+)\s*=\s*new\s+([\w.]+)\s*\(/g;
    }

    if (regex) {
        let match;
        while ((match = regex.exec(content)) !== null) {
            const varName = match[1];
            const className = match[2];
            
            // Calculate a rough line number
            const linesBefore = content.substring(0, match.index).split('\n');
            const localLine = linesBefore.length - 1;
            const startLine = unit.startLine + localLine;
            
            const factId = crypto.createHash('md5')
                .update(`${unit.id}:instantiation:${startLine}:${startLine}:${JSON.stringify({ instantiatedClass: className, args: [] })}`)
                .digest('hex');
                
            facts.push({
                factId,
                filePath: unit.filePath,
                unitId: unit.id,
                symbol: varName,
                factType: 'instantiation',
                value: { instantiatedClass: className, args: [] },
                valueKind: 'ast_node',
                startLine,
                endLine: startLine,
                extractionMethod: 'tree_sitter', // to match the schema
                confidence: 'medium',
                sourceText: match[0],
                role: unit.role
            });
        }
    }
}

function extractFromNode(node: Parser.SyntaxNode, unit: LogicalUnit, language: string, facts: FactRecord[]) {
    // Assignments and Variable Declarations
    if (language === 'python' && node.type === 'assignment') {
        const left = node.childForFieldName('left');
        const right = node.childForFieldName('right');
        if (left && right) {
            const varName = nodeText(left, unit.content);
            emitValueFacts(right, varName, unit, language, facts, 'assignment');
        }
    } else if ((language === 'typescript' || language === 'javascript') && (node.type === 'variable_declarator' || node.type === 'assignment_expression')) {
        const left = node.childForFieldName('name') || node.childForFieldName('left');
        const right = node.childForFieldName('value') || node.childForFieldName('right');
        if (left && right) {
            const varName = nodeText(left, unit.content);
            emitValueFacts(right, varName, unit, language, facts, 'assignment');
        }
    } else if ((language === 'typescript' || language === 'javascript') && node.type === 'pair') {
        // Object property key-value pairs, e.g. { timeout: 0, adapter: ['xhr', 'http', 'fetch'] }
        const key = node.childForFieldName('key');
        const value = node.childForFieldName('value');
        if (key && value) {
            const propName = nodeText(key, unit.content);
            emitValueFacts(value, propName, unit, language, facts, 'assignment');
        }
    }

    // Call sites (Instantiation / Env Var / Generic calls)
    if (node.type === 'call_expression' || node.type === 'new_expression' || node.type === 'call') {
        const callee = node.childForFieldName('function') || node.childForFieldName('constructor') || node.child(0);
        if (callee) {
            const calleeText = nodeText(callee, unit.content);
            
            // Env vars
            if (calleeText === 'os.environ.get' || calleeText === 'os.getenv') {
                const args = node.childForFieldName('arguments');
                if (args && args.childCount > 1) {
                    const firstArg = args.child(1); // skip `(`
                    if (firstArg && (firstArg.type === 'string' || firstArg.type === 'string_literal')) {
                        const envName = extractStringLiteral(firstArg, unit.content);
                        if (envName) {
                            addFact(facts, unit, node, 'environment_variable', envName, 'string', 'high');
                        }
                    }
                }
            }

            // Call site
            addFact(facts, unit, node, 'call_site', calleeText, 'string', 'high');
            
            if (callee.type === 'member_expression' || callee.type === 'attribute') {
                const objectNode = callee.childForFieldName('object') || callee.child(0);
                const propertyNode = callee.childForFieldName('property') || callee.child(2);
                if (objectNode && propertyNode) {
                    const objectText = nodeText(objectNode, unit.content);
                    const propertyText = nodeText(propertyNode, unit.content);
                    addFact(facts, unit, node, 'calls_method', `${objectText}.${propertyText}`, 'string', 'high');
                }
            }
        }
    }

    // TS/JS Member expressions (process.env.X)
    if (node.type === 'member_expression') {
        const objectNode = node.childForFieldName('object');
        const propertyNode = node.childForFieldName('property');
        if (objectNode && propertyNode) {
            const objectText = nodeText(objectNode, unit.content);
            if (objectText === 'process.env') {
                const envName = nodeText(propertyNode, unit.content);
                addFact(facts, unit, node, 'environment_variable', envName, 'string', 'high');
            }
        }
    }

    // Try/Catch/Except/Finally/Guards/Fallbacks
    if (node.type === 'try_statement') {
        const chain = ['try'];
        for (let i = 0; i < node.childCount; i++) {
            const child = node.child(i);
            if (child && (child.type === 'except_clause' || child.type === 'catch_clause')) chain.push('catch');
            if (child && child.type === 'finally_clause') chain.push('finally');
        }
        if (chain.length > 1) {
            addFact(facts, unit, node, 'fallback_chain', chain, 'list', 'high');
        }
    }
    
    // Binary coalescing/or
    if (node.type === 'binary_expression' && language !== 'python') {
        const operator = node.childForFieldName('operator');
        if (operator) {
            const opText = nodeText(operator, unit.content);
            if (opText === '??' || opText === '||') {
                const left = nodeText(node.childForFieldName('left')!, unit.content);
                const right = nodeText(node.childForFieldName('right')!, unit.content);
                addFact(facts, unit, node, 'fallback_chain', [left, right], 'list', 'high');
            }
        }
    } else if (node.type === 'boolean_operator' && language === 'python') {
        const opText = nodeText(node.child(1)!, unit.content);
        if (opText === 'or') {
            const left = nodeText(node.child(0)!, unit.content);
            const right = nodeText(node.child(2)!, unit.content);
            addFact(facts, unit, node, 'fallback_chain', [left, right], 'list', 'high');
        }
    }

    // Imports
    if (node.type === 'import_statement' || node.type === 'import_declaration' || node.type === 'import_from_statement') {
        addFact(facts, unit, node, 'import', nodeText(node, unit.content), 'string', 'high');
    }

    // Exports
    if (node.type === 'export_statement') {
        addFact(facts, unit, node, 'exported_symbol', nodeText(node, unit.content), 'string', 'high');
    }

    // Interfaces / Inheritance
    if (node.type === 'class_declaration' || node.type === 'class_definition' || node.type === 'class' || node.type === 'interface_declaration') {
        for (let i = 0; i < node.childCount; i++) {
            const child = node.child(i);
            if (child && (child.type === 'implements_clause' || child.type === 'extends_clause' || child.type === 'class_heritage')) {
                for (let j = 0; j < child.childCount; j++) {
                    const typeId = child.child(j);
                    if (typeId && typeId.isNamed && typeId.type !== 'extends' && typeId.type !== 'implements') {
                        addFact(facts, unit, typeId, 'implements_interface', nodeText(typeId, unit.content), 'string', 'high');
                    }
                }
            }
        }
        // Python superclasses
        const superclasses = node.childForFieldName('superclasses');
        if (superclasses) {
            for (let i = 0; i < superclasses.childCount; i++) {
                const child = superclasses.child(i);
                if (child && child.isNamed) {
                    addFact(facts, unit, child, 'implements_interface', nodeText(child, unit.content), 'string', 'high');
                }
            }
        }
    }

    // Guard clauses (if statement with return/throw)
    if (node.type === 'if_statement') {
        const consequence = node.childForFieldName('consequence');
        if (consequence) {
            const consText = nodeText(consequence, unit.content);
            if (consText.includes('return') || consText.includes('throw') || consText.includes('raise')) {
                const condition = node.childForFieldName('condition');
                if (condition) {
                    addFact(facts, unit, node, 'guard_clause', nodeText(condition, unit.content), 'string', 'high');
                }
            }
        }
        // Additive (Phase 3, gate check 6e): the same condition node, parsed into an evaluable
        // tree. Emitted for EVERY structured `if` condition, not only the guard-shaped subset
        // above -- a wrong conclusion about a non-guard branch is the same failure class -- and
        // carrying the branch body so an outcome-phrased claim ("returns false") can be mapped
        // back to a claim about the condition.
        const parsedConditionNode = node.childForFieldName('condition');
        if (parsedConditionNode) {
            const consequenceNode = node.childForFieldName('consequence');
            const consequenceText = consequenceNode
                ? nodeText(consequenceNode, unit.content).trim().slice(0, 200)
                : '';
            addParsedConditionFact(facts, unit, node, parsedConditionNode, language, 'if', undefined, consequenceText);
        }
    }

    // `return <boolean expression>` -- lets negation-through-assignment inlining follow a
    // resolvable call into the callee's own boolean logic (e.g. a predicate whose body is
    // `return not isinstance(...)`) instead of abstaining at the call leaf. Keyed by the
    // enclosing unit's symbol, which is how the inliner looks a callee up.
    if (node.type === 'return_statement') {
        const returned = node.namedChild(0);
        if (returned) {
            addParsedConditionFact(facts, unit, node, returned, language, 'return');
        }
    }

    // Dependency injection (constructors)
    if (node.type === 'constructor_declaration' || (node.type === 'method_definition' && node.childForFieldName('name') && nodeText(node.childForFieldName('name')!, unit.content) === 'constructor')) {
        const className = unit.metadata?.className || unit.parentSymbol || unit.symbol;
        const params = node.childForFieldName('parameters');
        if (params) {
            for (let i = 0; i < params.childCount; i++) {
                const p = params.child(i);
                if (p && (p.type === 'required_parameter' || p.type === 'optional_parameter' || p.type === 'formal_parameter')) {
                    addFact(facts, unit, p, 'dependency_injection', nodeText(p, unit.content), 'string', 'high', className);
                }
            }
        }
    } else if (language === 'python' && node.type === 'function_definition') {
        const nameNode = node.childForFieldName('name');
        if (nameNode && nodeText(nameNode, unit.content) === '__init__') {
            const params = node.childForFieldName('parameters');
            if (params) {
                for (let i = 0; i < params.childCount; i++) {
                    const p = params.child(i);
                    if (p && p.type === 'identifier' && nodeText(p, unit.content) !== 'self') {
                        addFact(facts, unit, p, 'dependency_injection', nodeText(p, unit.content), 'string', 'high');
                    }
                }
            }
        }
    }
}

/** React hook/setter calling convention: useState/useReducer/useRef/... or a
 * destructured setter like setMissionReport/setConfidenceScore. Matches on
 * the callee name alone (no import/type resolution available at this AST
 * layer), which is deliberately the same convention-based approach the rest
 * of this file already uses (e.g. the PascalCase-callee instantiation
 * heuristic just above). */
const REACT_STATE_CALL_PATTERN = /^(use[A-Z]\w*|set[A-Z]\w*)$/;
/** Node types a numeric literal can be nested through on its way up to an
 * enclosing call's arguments without ever leaving "this call's own argument
 * expression" -- bounds the ancestor walk below to real containment, not an
 * arbitrary depth cap that could wander into a sibling statement. */
const REACT_STATE_VALUE_CONTAINER_TYPES = new Set([
    'object', 'pair', 'array', 'arguments', 'call_expression', 'parenthesized_expression'
]);

/**
 * True when `node` sits inside an argument of a React-hook-shaped call
 * (useState(0.55)) or a React-setter-shaped call (setMissionReport({...,
 * confidence_score: 0, ...})) -- found live: CraftConnect's real
 * StudioContext.tsx builds a fallback report object via
 * setMissionReport({..., confidence_score: 0, ...}), and the recursive AST
 * walk visits that object literal's `confidence_score: 0` PAIR node
 * independently of the enclosing call, with no awareness that it's a UI
 * placeholder value rather than a real configurable threshold. Walking
 * node.parent through only the container types a literal can legitimately
 * be nested in en route to a call's arguments (object/pair/array/arguments/
 * call_expression) stops at the boundary of "this call's own argument
 * expression" rather than wandering into an unrelated enclosing statement.
 */
function isInsideReactStateCall(node: Parser.SyntaxNode, content: string): boolean {
    let current: Parser.SyntaxNode | null = node.parent;
    while (current && REACT_STATE_VALUE_CONTAINER_TYPES.has(current.type)) {
        if (current.type === 'call_expression') {
            const callee = current.childForFieldName('function');
            if (callee && REACT_STATE_CALL_PATTERN.test(nodeText(callee, content))) {
                return true;
            }
        }
        current = current.parent;
    }
    return false;
}

function emitValueFacts(node: Parser.SyntaxNode, varName: string, unit: LogicalUnit, language: string, facts: FactRecord[], factTypePrefix: string) {
    const isConst = varName.toUpperCase() === varName;
    const isPrompt = /prompt|template|instruction/i.test(varName);

    // Number
    if (node.type === 'number' || node.type === 'integer' || node.type === 'float') {
        const valStr = nodeText(node, unit.content);
        const num = parseFloat(valStr);
        if (!isNaN(num)) {
            // React state values (hook initializers, or fields of an object
            // literal passed to a React setter) are UI-side placeholders, not
            // real configurable thresholds -- excluded from numeric_threshold
            // specifically so AnswerGate's stale-vs-live contradiction check
            // never treats one as a competing "real" value for an unrelated
            // symbol. Other fact types (assignment, constant) are unaffected;
            // this only narrows what counts as a threshold-comparison anchor.
            const isReactStateValue = (language === 'typescript' || language === 'javascript')
                && isInsideReactStateCall(node, unit.content);
            if (!isReactStateValue) {
                addFact(facts, unit, node, 'numeric_threshold', num, 'number', 'high', varName);
            }
            if (isConst) addFact(facts, unit, node, 'constant', num, 'number', 'high', varName);
        }
    }

    // String
    if (node.type === 'string' || node.type === 'template_string') {
        const strVal = extractStringLiteral(node, unit.content);
        addFact(facts, unit, node, 'string_literal', strVal, 'string', 'high', varName);
        if (isConst) addFact(facts, unit, node, 'constant', strVal, 'string', 'high', varName);
        if (isPrompt || node.type === 'template_string' || (node.type === 'string' && strVal.includes('\n'))) {
            addFact(facts, unit, node, 'prompt_template', strVal, 'string', 'high', varName);
        }
    }

    // List/Array
    if (node.type === 'array' || node.type === 'list') {
        const elements = node.namedChildren;
        addFact(facts, unit, node, 'list_literal', nodeText(node, unit.content), 'ast_node', 'high', varName);
        addFact(facts, unit, node, 'list_count', elements.length, 'number', 'high', varName);
        if (isConst) addFact(facts, unit, node, 'constant', nodeText(node, unit.content), 'ast_node', 'high', varName);
    }

    // Dict/Object
    if (node.type === 'object' || node.type === 'dictionary') {
        addFact(facts, unit, node, 'dict_literal', nodeText(node, unit.content), 'ast_node', 'high', varName);
        if (isConst) addFact(facts, unit, node, 'constant', nodeText(node, unit.content), 'ast_node', 'high', varName);
    }

    // Instantiation (AST)
    if (node.type === 'call_expression' || node.type === 'new_expression' || node.type === 'call') {
        const callee = node.childForFieldName('function') || node.childForFieldName('constructor') || node.child(0);
        if (callee) {
            const calleeText = nodeText(callee, unit.content);
            if (node.type === 'new_expression' || (language === 'python' && /^[A-Z][a-zA-Z0-9_]*$/.test(calleeText.split('.').pop() || ''))) {
                const argsNode = node.childForFieldName('arguments');
                const args: string[] = [];
                if (argsNode) {
                    for (let i = 0; i < argsNode.childCount; i++) {
                        const child = argsNode.child(i);
                        if (child && child.isNamed) {
                            args.push(nodeText(child, unit.content));
                        }
                    }
                }
                addFact(facts, unit, node, 'instantiation', { instantiatedClass: calleeText, args }, 'ast_node', 'high', varName);
            }
        }
    }

    addFact(facts, unit, node, 'assignment', nodeText(node, unit.content), 'ast_node', 'high', varName);

    // Additive (Phase 3, gate check 6e): when the right-hand side is itself a boolean expression --
    // a negation, a comparison, an and/or -- record it as an evaluable tree keyed by the variable
    // it defines. This is the data negation-through-assignment inlining substitutes in: without it,
    // `q1 = !g1(p2)` followed by `if (q1)` leaves `q1` an opaque leaf, which is precisely the
    // failure LIMITATIONS.md §1.3 measured (traced correctly inline, never through the assignment).
    addParsedConditionFact(facts, unit, node, node, language, 'assignment', varName);
}

/**
 * Languages whose conditions are parsed into evaluable `parsed_condition` facts.
 *
 * Scoped to TS/JS/Python deliberately, per
 * `PHASE3_SCOPING_2026-09-16_BOOLEAN_EVALUATOR_PREREQS.md`: Go produces `guard_clause` facts but
 * NO `numeric_threshold`/`assignment` value facts (ledger #63 -- `emitValueFacts` is only reached
 * from the python/typescript/javascript branches above), so a Go condition could never bind its
 * leaves to real values and would abstain at the premise-completeness gate every time. Parsing it
 * would add fact volume and zero verification. Widening this is downstream of #63, not of this
 * parser's quality.
 */
const PARSED_CONDITION_LANGUAGES = new Set(['typescript', 'javascript', 'python']);

/**
 * Recurses a condition subtree into the small evaluable AST in `conditionAstTypes.ts`.
 *
 * This is the FULL subtree walk `fallback_chain` (`:171-188`) deliberately does not do: that one
 * captures a flat left/right pair for coalescing operators only and stops there. Here, nesting and
 * left-to-right (short-circuit) order are both preserved, because the evaluator needs to know that
 * `a && b`'s left operand is `a` -- a false `a` makes the whole expression false without `b` ever
 * needing a value, which is exactly how a real answer's premises usually under-specify a condition
 * without making it undeterminable.
 *
 * Anything not recognised as boolean structure bottoms out as a leaf holding its raw source text
 * (a call, an attribute chain, a subscript, a literal). That is deliberate: leaves are what the
 * premise-completeness gate must bind before evaluation is permitted, so an opaque leaf is a
 * signal to abstain, never a value to guess at.
 */
function parseConditionSubtree(node: Parser.SyntaxNode, content: string, language: string): CondNode {
    const leaf = () => nodeText(node, content).trim();

    // Parentheses carry no semantics here -- the tree already encodes grouping.
    if (node.type === 'parenthesized_expression') {
        const inner = node.namedChild(0);
        return inner ? parseConditionSubtree(inner, content, language) : leaf();
    }

    if (language === 'python') {
        // `a and b` / `a or b`
        if (node.type === 'boolean_operator') {
            const left = node.childForFieldName('left');
            const operator = node.childForFieldName('operator');
            const right = node.childForFieldName('right');
            if (left && operator && right) {
                return {
                    op: nodeText(operator, content).trim(),
                    left: parseConditionSubtree(left, content, language),
                    right: parseConditionSubtree(right, content, language)
                };
            }
            return leaf();
        }
        // `not a`
        if (node.type === 'not_operator') {
            const argument = node.childForFieldName('argument');
            return argument
                ? { op: 'not', operand: parseConditionSubtree(argument, content, language) }
                : leaf();
        }
        // `a >= b`, `a is None`, `a == b`. Python's grammar exposes the operator tokens through an
        // `operators` field rather than left/right fields, and allows chains (`a < b < c`); only
        // the simple three-child form is decomposed, and a chain stays a leaf rather than being
        // silently mis-associated.
        if (node.type === 'comparison_operator') {
            if (node.childCount === 3) {
                const left = node.child(0);
                const operator = node.child(1);
                const right = node.child(2);
                if (left && operator && right) {
                    return {
                        op: nodeText(operator, content).trim(),
                        left: parseConditionSubtree(left, content, language),
                        right: parseConditionSubtree(right, content, language)
                    };
                }
            }
            return leaf();
        }
        // Arithmetic inside a comparison (`elapsed + upcoming >= limit`).
        if (node.type === 'binary_operator') {
            const left = node.childForFieldName('left');
            const operator = node.childForFieldName('operator');
            const right = node.childForFieldName('right');
            if (left && operator && right) {
                return {
                    op: nodeText(operator, content).trim(),
                    left: parseConditionSubtree(left, content, language),
                    right: parseConditionSubtree(right, content, language)
                };
            }
            return leaf();
        }
        return leaf();
    }

    // TS/JS. `binary_expression` carries logical (`&&`, `||`, `??`), comparison (`===`, `>=`, ...)
    // and arithmetic operators alike, which is why this is not restricted to the coalescing pair
    // `fallback_chain` looks for.
    if (node.type === 'binary_expression') {
        const left = node.childForFieldName('left');
        const operator = node.childForFieldName('operator');
        const right = node.childForFieldName('right');
        if (left && operator && right) {
            return {
                op: nodeText(operator, content).trim(),
                left: parseConditionSubtree(left, content, language),
                right: parseConditionSubtree(right, content, language)
            };
        }
        return leaf();
    }
    if (node.type === 'unary_expression') {
        const operator = node.childForFieldName('operator');
        const argument = node.childForFieldName('argument');
        // Only logical negation is decomposed; `-x` / `+x` / `typeof x` stay leaves.
        if (operator && argument && nodeText(operator, content).trim() === '!') {
            return { op: 'not', operand: parseConditionSubtree(argument, content, language) };
        }
        return leaf();
    }
    return leaf();
}

/**
 * The name of the function a node sits inside, recovered from the TREE rather than from the
 * logical unit.
 *
 * Needed because `unit.symbol` is undefined for a whole-file fallback unit, and that is not an
 * edge case: node-retry's `lib/retry_operation.js` is written as
 * `RetryOperation.prototype.retry = function (err) {...}`, which the unit extractor cannot
 * decompose, so every condition in that file would otherwise be stored with no symbol at all and
 * be unreachable by any symbol-keyed lookup. Live-confirmed on that exact file.
 *
 * Returns undefined when no enclosing name is recoverable, which leaves the existing
 * `symbol || unit.symbol` behaviour in `addFact` unchanged.
 */
function enclosingFunctionName(node: Parser.SyntaxNode, content: string): string | undefined {
    const lastSegment = (text: string) => {
        const name = text.trim().split('.').pop()?.trim();
        return name && /^[A-Za-z_][\w]*$/.test(name) ? name : undefined;
    };

    let current: Parser.SyntaxNode | null = node.parent;
    let hops = 0;
    while (current && hops++ < 12) {
        // Directly-named forms (JS/TS `function foo`, a class method, Python `def foo`).
        if (
            current.type === 'function_declaration' ||
            current.type === 'function_definition' ||
            current.type === 'method_definition' ||
            current.type === 'generator_function_declaration'
        ) {
            const nameNode = current.childForFieldName('name');
            if (nameNode) {
                return lastSegment(nodeText(nameNode, content));
            }
        }
        // Anonymous function bound to a name by its parent: `X.y = function () {}`,
        // `const y = () => {}`, `{ y: function () {} }`.
        if (
            current.type === 'function_expression' ||
            current.type === 'function' ||
            current.type === 'arrow_function'
        ) {
            const parent = current.parent;
            if (parent) {
                if (parent.type === 'assignment_expression') {
                    const left = parent.childForFieldName('left');
                    if (left) { return lastSegment(nodeText(left, content)); }
                }
                if (parent.type === 'variable_declarator') {
                    const name = parent.childForFieldName('name');
                    if (name) { return lastSegment(nodeText(name, content)); }
                }
                if (parent.type === 'pair') {
                    const key = parent.childForFieldName('key');
                    if (key) { return lastSegment(nodeText(key, content)); }
                }
            }
        }
        current = current.parent;
    }
    return undefined;
}

/** Emits a `parsed_condition` fact when a condition has real boolean structure. Additive: every
 *  `guard_clause`/`fallback_chain`/`assignment` fact this file already produced is untouched. */
function addParsedConditionFact(
    facts: FactRecord[],
    unit: LogicalUnit,
    anchorNode: Parser.SyntaxNode,
    conditionNode: Parser.SyntaxNode,
    language: string,
    kind: ParsedConditionValue['kind'],
    symbol?: string,
    consequence?: string
) {
    if (!PARSED_CONDITION_LANGUAGES.has(language)) {
        return;
    }
    const ast = parseConditionSubtree(conditionNode, unit.content, language);
    if (!hasOperator(ast)) {
        return; // a bare `if (x)` adds nothing guard_clause does not already carry
    }
    const value: ParsedConditionValue = {
        kind,
        ast,
        raw: nodeText(conditionNode, unit.content).trim(),
        ...(consequence === undefined ? {} : { consequence })
    };
    // For if/return conditions the useful key is the enclosing function; fall back to the tree
    // when the logical unit has no symbol of its own (whole-file fallback units).
    const resolvedSymbol = symbol ?? unit.symbol ?? enclosingFunctionName(anchorNode, unit.content);
    addFact(facts, unit, anchorNode, 'parsed_condition', value, 'ast_node', 'high', resolvedSymbol);
}

function nodeText(node: Parser.SyntaxNode, content: string): string {
    return content.slice(node.startIndex, node.endIndex);
}

function extractStringLiteral(node: Parser.SyntaxNode, content: string): string {
    const raw = nodeText(node, content);
    if (raw.startsWith('"""') || raw.startsWith("'''")) return raw.slice(3, -3);
    if (raw.startsWith('"') || raw.startsWith("'") || raw.startsWith('`')) return raw.slice(1, -1);
    return raw;
}

function addFact(
    facts: FactRecord[],
    unit: LogicalUnit,
    node: Parser.SyntaxNode,
    factType: FactType,
    value: unknown,
    valueKind: FactValueKind,
    confidence: 'high' | 'medium' | 'low',
    symbol?: string
) {
    const startLine = unit.startLine + node.startPosition.row;
    const endLine = unit.startLine + node.endPosition.row;
    const sourceText = nodeText(node, unit.content);
    
    // Create deterministic ID based on exact span and type to avoid dupes across overlap
    const factId = crypto.createHash('md5')
        .update(`${unit.id}:${factType}:${startLine}:${endLine}:${JSON.stringify(value)}`)
        .digest('hex');

    facts.push({
        factId,
        filePath: unit.filePath,
        unitId: unit.id,
        symbol: symbol || unit.symbol,
        factType,
        value,
        valueKind,
        startLine,
        endLine,
        extractionMethod: 'tree_sitter',
        confidence,
        sourceText,
        role: unit.role
    });
}

function dedupeFacts(facts: FactRecord[]): FactRecord[] {
    const seen = new Set<string>();
    return facts.filter(f => {
        if (seen.has(f.factId)) return false;
        seen.add(f.factId);
        return true;
    });
}
