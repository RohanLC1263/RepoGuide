import Parser = require('../../../../treeSitter');
import { goDocFor } from '../astHelpers';

export class DocumentationExtractor {
    public extract(node: Parser.SyntaxNode): string | undefined {
        return goDocFor(node);
    }
}
