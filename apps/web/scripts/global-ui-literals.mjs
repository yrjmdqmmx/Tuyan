import { readFileSync } from 'node:fs';
import ts from 'typescript';

// React emits jsx/jsxs calls with props objects. Inspect rendered literals,
// including conditional branches, arrays, interpolations and concatenation.
// Catalogs (e.g. journal rules), regexes, object keys and translator arguments
// are data, not React text. Never exempt a whole chunk or vendor by filename.
// workspaceState's Wave 2 generation / candidate names (第 … 次生成,
// 候选 …) currently live in version metadata. Do not exclude arbitrary
// labels containing either word, or waive checks for the workspace chunk.
const props = new Set(['children','title','label','placeholder','alt','aria-label','aria-description',
  'aria-valuetext','aria-placeholder','aria-roledescription','closeLabel','tooltip']);
const allowed = new Set(['中文','简体中文','繁體中文','日本語','宋体','黑体','微软雅黑','苹方','思源黑体']);
const han = /\p{Script=Han}/u;

function visitUiText(code, name, messages, report) {
  if (!han.test(code) && !code.includes('\\u')) return [];
  const ast = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  // Follow lexical literal bindings used as labels, even after a minifier
  // hoists them. Stop at a nearer declaration or parameter of the same name.
  const scopes = new Map();
  function collect(node) {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && ts.isIdentifier(node.name)) {
      let scope = node.parent;
      while (!ts.isSourceFile(scope) && !ts.isBlock(scope) && !ts.isFunctionLike(scope)) scope = scope.parent;
      if (!scopes.has(scope)) scopes.set(scope, new Map());
      scopes.get(scope).set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, collect);
  }
  collect(ast);
  function check(node) {
    if (han.test(node.text) && !allowed.has(node.text.trim())) report(node, ast);
  }
  function rendered(n) {
    if (!n) return;
    if (ts.isStringLiteralLike(n)) check(n);
    else if (ts.isIdentifier(n)) {
      for (let p=n.parent; p; p=p.parent) {
        const bindings = scopes.get(p);
        if (!bindings?.has(n.text)) continue;
        const value = bindings.get(n.text);
        if (value && ts.isStringLiteralLike(value)) check(value);
        break;
      }
    } else if (ts.isTemplateExpression(n)) {
      check(n.head);
      for (const span of n.templateSpans) { rendered(span.expression); check(span.literal); }
    } else if (ts.isArrayLiteralExpression(n)) n.elements.forEach(rendered);
    else if (ts.isParenthesizedExpression(n)) rendered(n.expression);
    else if (ts.isConditionalExpression(n)) { rendered(n.whenTrue); rendered(n.whenFalse); }
    else if (ts.isBinaryExpression(n)) {
      if ([ts.SyntaxKind.PlusToken,ts.SyntaxKind.BarBarToken,ts.SyntaxKind.QuestionQuestionToken].includes(n.operatorToken.kind)) rendered(n.left);
      rendered(n.right);
    } else if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      for (const arg of n.arguments) {
        if (ts.isStringLiteralLike(arg) && !messages.has(arg.text.trim())) check(arg);
      }
    }
  }
  function visit(n) {
    if (ts.isPropertyAssignment(n) && props.has(n.name.text)) {
      const call = n.parent.parent;
      if (ts.isCallExpression(call) && call.arguments[1] === n.parent) rendered(n.initializer);
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      if (n.expression.name.text === 'createElement') n.arguments.slice(2).forEach(rendered);
      if (n.expression.name.text === 'setAttribute' && props.has(n.arguments[0]?.text)) rendered(n.arguments[1]);
    }
    if (ts.isCallExpression(n) && /^(?:window\.)?(?:alert|confirm|prompt)$/.test(n.expression.getText(ast))) rendered(n.arguments[0]);
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(n.left) && (['innerText','textContent','innerHTML','ariaLabel','placeholder'].includes(n.left.name.text) ||
          n.left.name.text === 'title' && n.left.expression.getText(ast) === 'document')) rendered(n.right);
    ts.forEachChild(n, visit);
  }
  visit(ast);
}

export function globalUiLeaks(code, name, messages) {
  const leaks = new Set();
  visitUiText(code, name, messages, node => leaks.add(node.text.trim()));
  return [...leaks];
}

// Some older screens use plain JSX text instead of runtime i18n. Compile
// only these literal display positions to English in their own chunks.
// Unmapped literals remain intact so the independent dist scan rejects them.
export function localizeLegacyUi(code, name, messages, translations) {
  const edits = new Map();
  visitUiText(code, name, messages, (node, ast) => {
    const key = node.text.trim();
    if (!Object.hasOwn(translations, key)) return;
    const text = node.text.replace(key, () => translations[key]);
    if (ts.isStringLiteralLike(node)) edits.set(node.getStart(ast), [node.end, JSON.stringify(text)]);
    else {
      const end = node.end - (node.kind === ts.SyntaxKind.TemplateTail ? 1 : 2);
      edits.set(node.getStart(ast)+1, [end, text.replaceAll('`', '\\`').replaceAll('${','\\${')]);
    }
  });
  if (!edits.size) return null;
  for (const [start,[end,value]] of [...edits].sort(([a],[b]) => b-a)) {
    code = code.slice(0,start) + value + code.slice(end);
  }
  return { code, map: null };
}

export function globalMessages() {
  return new Map(['global.en','workbench.en','scientificTools.en','figure-inputs.en','account-pages.en','changelog.en',
  '../components/benchmarkMessages','../components/benchmarkPriceMessages'].flatMap(file =>
    Object.entries(JSON.parse(readFileSync(new URL('../src/i18n/' + file + '.json', import.meta.url), 'utf8'))).map(([key,value]) => [key,typeof value === 'string' ? value : value?.en]).filter(([,value]) => typeof value === 'string' && !han.test(value))));
}
