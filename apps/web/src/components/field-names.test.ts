/// <reference types="vite/client" />
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SOURCES = import.meta.glob<string>(['../**/*.tsx', '!../**/*.test.tsx', '!../test/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
});
const FIELDS = new Set(['input', 'select', 'textarea', 'NoAutofillInput']);
const NAMING_ATTRIBUTES = new Set(['aria-label', 'aria-labelledby', 'id']);

/** Fields that a screen reader would announce without a name, and labels linked to no field. */
function findUnnamed([path, code]: [string, string]): string[] {
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const attributeText = (node: ts.JsxOpeningLikeElement, name: string) =>
    node.attributes.properties
      .filter(ts.isJsxAttribute)
      .find((attribute) => attribute.name.getText() === name)
      ?.initializer?.getText();
  const isField = (node: ts.Node): node is ts.JsxOpeningLikeElement =>
    ts.isJsxOpeningLikeElement(node) && FIELDS.has(node.tagName.getText());

  const visit = (node: ts.Node, labelled: boolean): void => {
    const report = (reason: string) => {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      found.push(`${path}:${line + 1} ${reason}`);
    };
    if (isField(node) && !labelled) {
      const named = node.attributes.properties.some(
        (attribute) =>
          ts.isJsxSpreadAttribute(attribute) || NAMING_ATTRIBUTES.has(attribute.name.getText()),
      );
      if (!named) report('field without a name');
    }
    const isLabel = ts.isJsxElement(node) && node.openingElement.tagName.getText() === 'label';
    if (isLabel) {
      const target = attributeText(node.openingElement, 'htmlFor');
      const wraps = (child: ts.Node): boolean =>
        isField(child) || (ts.forEachChild(child, wraps) ?? false);
      if (target ? !code.includes(`id=${target}`) : !wraps(node)) report('label without a field');
    }
    ts.forEachChild(node, (child) => visit(child, labelled || isLabel));
  };
  visit(source, false);
  return found;
}

describe('form field names', () => {
  it('names every field and links every label', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(20);
    expect(Object.entries(SOURCES).flatMap(findUnnamed)).toEqual([]);
  });
});
