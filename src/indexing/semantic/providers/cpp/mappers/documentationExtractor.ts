import Parser = require('../../../../treeSitter');
import { cppDocFor } from '../astHelpers';

export class DocumentationExtractor {
    public extract(node: Parser.SyntaxNode): string | undefined {
        return cppDocFor(node);
    }
}
