/// <reference types="vite/client" />
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SOURCES = import.meta.glob<string>(['../**/*.tsx', '!../**/*.test.tsx', '!../test/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
});
const TEXT_ATTRIBUTES = new Set(['aria-label', 'alt', 'title', 'placeholder', 'label']);

// Product names, identifiers, units and sample values that are not translated
const ALLOWED = [
  /^(?:Snow-BAM|ServiceNow|Centreon(?: 26\.10)?|Teams|Slack)$/,
  /^(?:EN|FR|ES|DE|PNG|SVG|IP|FQDN|CMDB|CI:|\.json\.gz)$/,
  /^(?:GLOBAL|DOMAIN|TEAM)_[A-Z]+$/,
  /^(?:it_application_owner|owned_by|stakeholders|\/Common\/)$/,
  /^(?:https:\/\/\S+|admin@example\.com)$/,
  /^-----BEGIN CERTIFICATE-----/,
  /^Centreon: \( \)$/,
];

function looksLikeText(value: string): boolean {
  const text = value.replace(/\s+/g, ' ').trim();
  return /\p{L}{2,}/u.test(text) && !ALLOWED.some((pattern) => pattern.test(text));
}

function findHardcodedText([path, code]: [string, string]): string[] {
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const report = (node: ts.Node, text: string) => {
    if (!looksLikeText(text)) return;
    const { line } = source.getLineAndCharacterOfPosition(node.getStart());
    found.push(`${path}:${line + 1} ${text.replace(/\s+/g, ' ').trim()}`);
  };
  const visitExpression = (expression: ts.Expression): void => {
    if (ts.isStringLiteralLike(expression)) report(expression, expression.text);
    else if (ts.isTemplateExpression(expression)) {
      report(
        expression,
        [expression.head.text, ...expression.templateSpans.map((s) => s.literal.text)].join(' '),
      );
    } else if (ts.isConditionalExpression(expression)) {
      visitExpression(expression.whenTrue);
      visitExpression(expression.whenFalse);
    } else if (ts.isBinaryExpression(expression)) visitExpression(expression.right);
    else if (ts.isParenthesizedExpression(expression)) visitExpression(expression.expression);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText() === 'code') return;
    if (ts.isJsxText(node)) report(node, node.text);
    else if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)) {
      visitExpression(node.expression);
    } else if (ts.isJsxAttribute(node) && TEXT_ATTRIBUTES.has(node.name.getText())) {
      if (node.initializer && ts.isStringLiteral(node.initializer)) {
        report(node, node.initializer.text);
      } else if (
        node.initializer &&
        ts.isJsxExpression(node.initializer) &&
        node.initializer.expression
      ) {
        visitExpression(node.initializer.expression);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('hardcoded interface text', () => {
  it('routes every visible string through i18n', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(20);
    expect(Object.entries(SOURCES).flatMap(findHardcodedText)).toEqual([]);
  });
});
