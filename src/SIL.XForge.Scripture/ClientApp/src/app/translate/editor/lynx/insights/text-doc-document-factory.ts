import { DocumentChanges, DocumentData } from '@sillsdev/lynx';
import { ScriptureDeltaDocument, ScriptureDeltaDocumentFactory } from '@sillsdev/lynx-delta';
import Delta, { Op } from 'quill-delta';

/**
 * Creates and updates the Lynx documents for SF text docs, presenting the book's \id line to Lynx as a paragraph.
 *
 * A text doc ends the \id line with a newline that has a `book` attribute, but {@link ScriptureDeltaDocument} only
 * recognizes the `para` attribute as the end of a block. Given the `book` attribute, it would merge the \id line into
 * the chapter's first line, and any edit to the \id text would then displace every insight after it. Renaming `book`
 * to `para` avoids this, and leaves op lengths alone, so offsets in the Lynx document still match the text doc.
 *
 * TODO: Remove this class once `ScriptureDeltaDocument` in @sillsdev/lynx-delta handles the `book` attribute itself
 * (as a `ScriptureBook` node).
 */
export class TextDocDocumentFactory extends ScriptureDeltaDocumentFactory {
  create(uri: string, data: DocumentData<Delta | string>): ScriptureDeltaDocument {
    const content: Delta = typeof data.content === 'string' ? new Delta(JSON.parse(data.content)) : data.content;
    return super.create(uri, { ...data, content: new Delta(content.ops.map(bookToPara)) });
  }

  update(document: ScriptureDeltaDocument, changes: DocumentChanges<Op>): ScriptureDeltaDocument {
    return super.update(document, { ...changes, contentChanges: changes.contentChanges.map(bookToPara) });
  }
}

/**
 * Renames an op's `book` attribute to `para`. A removal (`{ book: null }`) is renamed too, so that it removes the
 * attribute that Lynx was given.
 */
function bookToPara(op: Op): Op {
  if (op.attributes == null || !('book' in op.attributes)) {
    return op;
  }
  const { book, ...attributes } = op.attributes;
  // An op can remove one attribute and set the other, e.g. { book: null, para: X } when the \id line becomes an
  // ordinary paragraph. Keep the one that is set.
  return { ...op, attributes: { ...attributes, para: attributes.para ?? book } };
}
