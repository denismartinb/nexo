import ts from 'typescript'

const assertions = new Set(['ok', 'equal', 'notEqual', 'strictEqual', 'notStrictEqual', 'deepEqual', 'notDeepEqual',
  'deepStrictEqual', 'notDeepStrictEqual', 'throws', 'doesNotThrow', 'rejects', 'doesNotReject', 'match', 'doesNotMatch', 'ifError', 'partialDeepStrictEqual'])
const testFunctions = new Set(['test', 'it', 'describe', 'suite'])

export function testShape(code: string) {
  const file = ts.createSourceFile('app.test.js', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const bindings = new Map<string, { tests: boolean; namespace: boolean; callable: boolean }>()
  let checks = 0, cases = 0, disabled = 0
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
    const path = statement.moduleSpecifier.text.replace(/^node:/, '')
    if (!['test', 'assert', 'assert/strict'].includes(path) || !statement.importClause) continue
    const tests = path === 'test'
    const { name, namedBindings } = statement.importClause
    if (name) bindings.set(name.text, { tests, namespace: true, callable: true })
    if (namedBindings && ts.isNamespaceImport(namedBindings)) bindings.set(namedBindings.name.text, { tests, namespace: true, callable: false })
    if (namedBindings && ts.isNamedImports(namedBindings)) for (const specifier of namedBindings.elements) {
      const member = (specifier.propertyName ?? specifier.name).text
      bindings.set(specifier.name.text, { tests, namespace: member === 'strict' || tests && testFunctions.has(member),
        callable: member === 'strict' || (tests ? testFunctions : assertions).has(member) })
    }
  }
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      const receiver = ts.isPropertyAccessExpression(callee) ? callee.expression : callee
      const binding = ts.isIdentifier(receiver) ? bindings.get(receiver.text) : undefined
      const method = ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined
      if (binding?.tests) {
        if (method && ['skip', 'todo', 'only'].includes(method)) disabled++
        if (method ? binding.namespace && testFunctions.has(method) : binding.callable) {
          cases++
          const callback = node.arguments.at(-1)
          if (!callback || ts.isStringLiteral(callback) || ts.isObjectLiteralExpression(callback) ||
            (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) &&
            ts.isBlock(callback.body) && callback.body.statements.length === 0) disabled++
          if (node.arguments.some(arg => ts.isObjectLiteralExpression(arg) && arg.properties.some(prop =>
            prop.name && (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) &&
            ['skip', 'todo', 'only'].includes(prop.name.text) &&
            (!ts.isPropertyAssignment(prop) || prop.initializer.kind !== ts.SyntaxKind.FalseKeyword)))) disabled++
        }
      } else if (binding && (method ? binding.namespace && assertions.has(method) : binding.callable)) checks++
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return { checks, cases, disabled }
}
