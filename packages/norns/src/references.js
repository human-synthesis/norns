import { parse } from 'svelte/compiler';

/**
 * Which names does a file use without declaring them? That is exactly the set
 * auto-import may fill in. It reads the syntax tree, so words in text, class
 * names, attribute names, strings, object keys and `x.text` never count, and
 * neither does a parameter that happens to be called `page`.
 */

const RUNES = new Set(['$state', '$derived', '$effect', '$props', '$bindable', '$inspect', '$host']);

/** Keys that hold positions or analysis, never code. */
const SKIP = new Set(['type', 'start', 'end', 'loc', 'name_loc', 'range', 'metadata', 'css', 'options', 'comments', 'leadingComments', 'trailingComments', 'typeAnnotation', 'returnType', 'typeParameters', 'typeArguments']);

class Scope {
	names = new Set();
	/** @param {Scope | null} parent */
	constructor(parent = null) {
		this.parent = parent;
	}
	has(name) {
		return this.names.has(name) || (this.parent?.has(name) ?? false);
	}
}

/** Names bound by a pattern. */
function bind(pattern, scope) {
	if (!pattern) return;
	switch (pattern.type) {
		case 'Identifier':
			scope.names.add(pattern.name);
			break;
		case 'ObjectPattern':
		case 'ObjectExpression': // `let:item={{ a }}` is parsed as an expression
			for (const p of pattern.properties) bind(p.argument ?? p.value, scope);
			break;
		case 'ArrayPattern':
		case 'ArrayExpression':
			for (const el of pattern.elements) bind(el, scope);
			break;
		case 'AssignmentPattern':
			bind(pattern.left, scope);
			break;
		case 'RestElement':
		case 'SpreadElement':
			bind(pattern.argument, scope);
			break;
	}
}

/** Declare what the statements of a block introduce, before walking them. */
function hoist(statements, scope) {
	for (const s of statements ?? []) {
		const node = s.type === 'ExportNamedDeclaration' || s.type === 'ExportDefaultDeclaration' ? s.declaration : s;
		if (!node) continue;
		if (node.type === 'VariableDeclaration') for (const d of node.declarations) bind(d.id, scope);
		else if (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') bind(node.id, scope);
		else if (node.type === 'ImportDeclaration') for (const sp of node.specifiers) scope.names.add(sp.local.name);
		else if (node.type === 'LabeledStatement' && node.label.name === '$') {
			const e = node.body.expression;
			if (e?.type === 'AssignmentExpression') bind(e.left, scope);
		}
	}
}

/** `var` belongs to the function, however deep it is written. */
function hoistVars(node, scope) {
	if (!node || typeof node !== 'object') return;
	if (Array.isArray(node)) {
		for (const n of node) hoistVars(n, scope);
		return;
	}
	if (/Function|Class/.test(node.type ?? '')) return;
	if (node.type === 'VariableDeclaration' && node.kind === 'var') {
		for (const d of node.declarations) bind(d.id, scope);
	}
	for (const key in node) if (!SKIP.has(key)) hoistVars(node[key], scope);
}

class Walker {
	/** @type {Set<string>} */
	free = new Set();

	ref(name, scope) {
		if (scope.has(name)) return;
		if (name.length > 1 && name[0] === '$' && name[1] !== '$' && !RUNES.has(name)) {
			const store = name.slice(1);
			if (!scope.has(store)) this.free.add(store);
		}
		this.free.add(name);
	}

	list(nodes, scope) {
		for (const n of nodes ?? []) this.walk(n, scope);
	}

	/** Default values and computed keys inside a binding pattern. */
	defaults(pattern, scope) {
		if (!pattern) return;
		switch (pattern.type) {
			case 'ObjectPattern':
				for (const p of pattern.properties) {
					if (p.computed) this.walk(p.key, scope);
					this.defaults(p.argument ?? p.value, scope);
				}
				break;
			case 'ArrayPattern':
				for (const el of pattern.elements) this.defaults(el, scope);
				break;
			case 'AssignmentPattern':
				this.defaults(pattern.left, scope);
				this.walk(pattern.right, scope);
				break;
			case 'RestElement':
				this.defaults(pattern.argument, scope);
				break;
		}
	}

	fn(node, outer) {
		const scope = new Scope(outer);
		if (node.id && node.type === 'FunctionExpression') bind(node.id, scope);
		if (node.type !== 'ArrowFunctionExpression') scope.names.add('arguments');
		for (const p of node.params) bind(p, scope);
		for (const p of node.params) this.defaults(p, scope);
		if (node.body.type === 'BlockStatement') {
			hoistVars(node.body.body, scope);
			hoist(node.body.body, scope);
			this.list(node.body.body, scope);
		} else this.walk(node.body, scope);
	}

	program(node, scope) {
		hoistVars(node.body, scope);
		hoist(node.body, scope);
		this.list(node.body, scope);
	}

	fragment(node, outer) {
		const scope = new Scope(outer);
		for (const n of node?.nodes ?? []) {
			if (n.type === 'SnippetBlock') bind(n.expression, scope);
			else if (n.declaration) hoist([n.declaration], scope);
		}
		this.list(node?.nodes, scope);
	}

	walk(node, scope) {
		if (!node || typeof node !== 'object') return;
		if (Array.isArray(node)) return this.list(node, scope);
		if (typeof node.type !== 'string') return;

		switch (node.type) {
			/* JavaScript */
			case 'Identifier':
				return this.ref(node.name, scope);
			case 'MemberExpression':
				this.walk(node.object, scope);
				if (node.computed) this.walk(node.property, scope);
				return;
			case 'Property':
			case 'MethodDefinition':
			case 'PropertyDefinition':
				if (node.computed) this.walk(node.key, scope);
				return this.walk(node.value, scope);
			case 'FunctionDeclaration':
			case 'FunctionExpression':
			case 'ArrowFunctionExpression':
				return this.fn(node, scope);
			case 'ClassDeclaration':
			case 'ClassExpression': {
				const inner = new Scope(scope);
				bind(node.id, inner);
				this.walk(node.superClass, scope);
				return this.list(node.body.body, inner);
			}
			case 'VariableDeclarator':
				this.defaults(node.id, scope);
				return this.walk(node.init, scope);
			case 'BlockStatement':
			case 'StaticBlock': {
				const inner = new Scope(scope);
				hoist(node.body, inner);
				return this.list(node.body, inner);
			}
			case 'SwitchStatement': {
				this.walk(node.discriminant, scope);
				const inner = new Scope(scope);
				for (const c of node.cases) hoist(c.consequent, inner);
				for (const c of node.cases) {
					this.walk(c.test, inner);
					this.list(c.consequent, inner);
				}
				return;
			}
			case 'ForStatement':
			case 'ForInStatement':
			case 'ForOfStatement': {
				const inner = new Scope(scope);
				hoist([node.init ?? node.left].filter(Boolean), inner);
				for (const key of ['init', 'left', 'right', 'test', 'update', 'body']) this.walk(node[key], inner);
				return;
			}
			case 'CatchClause': {
				const inner = new Scope(scope);
				bind(node.param, inner);
				this.defaults(node.param, inner);
				return this.walk(node.body, inner);
			}
			case 'LabeledStatement':
				return this.walk(node.body, scope);
			case 'BreakStatement':
			case 'ContinueStatement':
			case 'ImportDeclaration':
			case 'ExportAllDeclaration':
			case 'MetaProperty':
				return;
			case 'ExportNamedDeclaration':
				if (node.source) return;
				this.walk(node.declaration, scope);
				for (const s of node.specifiers) this.walk(s.local, scope);
				return;
			case 'TSAsExpression':
			case 'TSSatisfiesExpression':
			case 'TSNonNullExpression':
				return this.walk(node.expression, scope);

			/* Template */
			case 'Fragment':
				return this.fragment(node, scope);
			case 'Component':
				this.ref(node.name.split('.')[0], scope);
				return this.element(node, scope);
			case 'UseDirective':
			case 'TransitionDirective':
			case 'AnimateDirective':
				this.ref(node.name.split('.')[0], scope);
				return this.walk(node.expression, scope);
			case 'StyleDirective':
				if (node.value === true) return this.ref(node.name, scope);
				return this.walk(node.value, scope);
			case 'LetDirective':
				return;
			case 'EachBlock': {
				this.walk(node.expression, scope);
				const inner = new Scope(scope);
				bind(node.context, inner);
				if (node.index) inner.names.add(node.index);
				this.defaults(node.context, inner);
				this.walk(node.key, inner);
				this.walk(node.body, inner);
				return this.walk(node.fallback, scope);
			}
			case 'AwaitBlock': {
				this.walk(node.expression, scope);
				this.walk(node.pending, scope);
				for (const [pattern, body] of [[node.value, node.then], [node.error, node.catch]]) {
					const inner = new Scope(scope);
					bind(pattern, inner);
					this.defaults(pattern, inner);
					this.walk(body, inner);
				}
				return;
			}
			case 'SnippetBlock': {
				const inner = new Scope(scope);
				for (const p of node.parameters) bind(p, inner);
				for (const p of node.parameters) this.defaults(p, inner);
				return this.walk(node.body, inner);
			}
		}

		if (node.type.startsWith('TS')) return;
		if (node.attributes && node.fragment) return this.element(node, scope);
		for (const key in node) if (!SKIP.has(key)) this.walk(node[key], scope);
	}

	element(node, scope) {
		this.walk(node.expression, scope);
		this.walk(node.tag, scope);
		this.list(node.attributes, scope);
		const inner = new Scope(scope);
		for (const a of node.attributes) {
			if (a.type !== 'LetDirective') continue;
			if (a.expression) bind(a.expression, inner);
			else inner.names.add(a.name);
		}
		this.walk(node.fragment, inner);
	}
}

/**
 * Names a component uses but does not declare, over both scripts and the
 * markup. `null` when it does not parse.
 *
 * @param {string} source Svelte source (Pug and Civet already compiled)
 * @returns {Set<string> | null}
 */
export function componentReferences(source) {
	let ast;
	try {
		ast = parse(source, { modern: true });
	} catch {
		return null;
	}
	const walker = new Walker();
	const module = new Scope();
	const instance = new Scope(module);
	if (ast.module) walker.program(ast.module.content, module);
	for (const n of ast.fragment.nodes) if (n.type === 'SnippetBlock') bind(n.expression, instance);
	if (ast.instance) walker.program(ast.instance.content, instance);
	walker.fragment(ast.fragment, instance);
	return walker.free;
}

/**
 * The same for a JavaScript or TypeScript module.
 *
 * @param {string} code
 * @returns {Set<string> | null}
 */
export function moduleReferences(code) {
	const body = `\n${code.replace(/<\/script/gi, '<\\/script')}\n</script>`;
	return componentReferences(`<script>${body}`) ?? componentReferences(`<script lang="ts">${body}`);
}
