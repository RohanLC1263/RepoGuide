import Parser = require('../../../../treeSitter');
import { rustDocFor } from '../astHelpers';

export class DocumentationExtractor {
    public extract(node: Parser.SyntaxNode): string | undefined {
        return rustDocFor(node);
    }
}
