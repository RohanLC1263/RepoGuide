import Parser = require('../../../../treeSitter');
import { xmlDocFor } from '../astHelpers';

export class DocumentationExtractor {
    public extract(node: Parser.SyntaxNode): string | undefined {
        return xmlDocFor(node);
    }
}
