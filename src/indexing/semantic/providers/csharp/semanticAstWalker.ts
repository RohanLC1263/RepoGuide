import Parser = require('../../../treeSitter');
import { IdentityDescriptor, CSharpProgramHandle } from './internalModels';
import { DeclarationVisitor } from './declarationVisitor';
import { RelationshipVisitor } from './relationshipVisitor';
import { CSharpNameResolver } from './resolution/nameResolver';

export class SemanticAstWalker {
    constructor(
        private declarationVisitor: DeclarationVisitor,
        private relationshipVisitor: RelationshipVisitor
    ) {}

    public walk(handle: CSharpProgramHandle, nameResolver: CSharpNameResolver, moduleDescriptor: IdentityDescriptor): void {
        const visitNode = (node: Parser.SyntaxNode) => {
            this.declarationVisitor.processNode(node, handle);
            this.relationshipVisitor.processNode(node, handle, nameResolver, moduleDescriptor);
            for (const child of node.namedChildren) {
                visitNode(child);
            }
        };
        for (const child of handle.tree.rootNode.namedChildren) {
            visitNode(child);
        }
    }
}
