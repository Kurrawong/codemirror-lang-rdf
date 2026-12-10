import type { SyntaxNode, Tree } from '@lezer/common';
import { parser as sparqlParser } from '@kurrawongai/codemirror-lang-sparql12';
import { srlConformanceDiagnosticsForTree } from './conformance';

const srlParser = sparqlParser.configure({ top: 'SrlUnit' });

/** A problem that prevents a lossless conversion. Offsets are document offsets. */
export interface ConversionDiagnostic {
  from: number;
  to: number;
  message: string;
}

/**
 * The result of a conversion. `text` is present only when there are no
 * diagnostics. `warnings`, present only when non-empty, flag places where the
 * converted text needs the reader's attention: it may not mean exactly the
 * same thing in every setting.
 */
export interface ConversionResult {
  text?: string;
  diagnostics: ConversionDiagnostic[];
  warnings?: ConversionDiagnostic[];
}

export type SrlExportForm = 'construct' | 'insert';

/**
 * Stands in for the graph holding the input data (SRL's base graph). It is
 * deliberately not a valid IRI, so the converted SPARQL shows a syntax error
 * until it is replaced with a real graph IRI.
 */
export const SRL_BASE_GRAPH_PLACEHOLDER = '<{baseGraph}>';

export interface SrlToSparqlOptions {
  /** `construct` is a query; `insert` produces a SPARQL Update. */
  form?: SrlExportForm;
  /** The graph `NOT GROUND` and `WHERE GROUND` match against. Defaults to `SRL_BASE_GRAPH_PLACEHOLDER`. */
  baseGraph?: string;
}

export interface SparqlToSrlOptions {
  /** The `GRAPH` term read as SRL's base graph. Defaults to `SRL_BASE_GRAPH_PLACEHOLDER`. */
  baseGraph?: string;
}

interface Span {
  name: string;
  from: number;
  to: number;
}

function spans(tree: Tree): Span[] {
  const found: Span[] = [];
  tree.iterate({
    enter: (node) => {
      found.push({ name: node.name, from: node.from, to: node.to });
    },
  });
  return found;
}

function errors(tree: Tree): ConversionDiagnostic[] {
  const found: ConversionDiagnostic[] = [];
  tree.iterate({
    enter: (node) => {
      if (node.type.isError)
        found.push({ from: node.from, to: node.to, message: 'Fix the syntax error before converting.' });
    },
  });
  return found;
}

/** Swap the invalid placeholder for a valid IRI of the same length so the rest can be parsed. */
function withParseablePlaceholder(text: string): string {
  return text.split(SRL_BASE_GRAPH_PLACEHOLDER).join(`<${'_'.repeat(SRL_BASE_GRAPH_PLACEHOLDER.length - 2)}>`);
}

function withWarnings(result: ConversionResult, warnings: ConversionDiagnostic[]): ConversionResult {
  return result.text !== undefined && warnings.length ? { ...result, warnings } : result;
}

function checkedSparqlResult(text: string, sourceRange: Span): ConversionResult {
  const targetDiagnostics = errors(sparqlParser.configure({ top: 'SparqlUnit' }).parse(withParseablePlaceholder(text)));
  return targetDiagnostics.length
    ? {
        diagnostics: [{
          from: sourceRange.from,
          to: sourceRange.to,
          message: `Conversion would produce invalid SPARQL: ${targetDiagnostics[0].message}`,
        }],
      }
    : { text, diagnostics: [] };
}

function checkedSrlResult(text: string, sourceRange: Span): ConversionResult {
  const tree = srlParser.parse(text);
  const targetDiagnostics = errors(tree);
  if (!targetDiagnostics.length) targetDiagnostics.push(...srlConformanceDiagnosticsForTree(text, tree));
  return targetDiagnostics.length
    ? {
        diagnostics: [{
          from: sourceRange.from,
          to: sourceRange.to,
          message: `Conversion would produce invalid SRL: ${targetDiagnostics[0].message}`,
        }],
      }
    : { text, diagnostics: [] };
}

function within(all: Span[], outer: Span, name: string): Span[] {
  return all.filter((node) => node.name === name && outer.from <= node.from && node.to <= outer.to);
}

function replace(text: string, changes: { from: number; to: number; insert: string }[]): string {
  return changes
    .sort((a, b) => b.from - a.from)
    .reduce((result, change) => result.slice(0, change.from) + change.insert + result.slice(change.to), text);
}

function removalSpan(source: string, from: number, to: number): { from: number; to: number } {
  const lineStart = source.lastIndexOf('\n', from - 1) + 1;
  const newline = source.indexOf('\n', to);
  const lineEnd = newline < 0 ? source.length : newline;
  if (!source.slice(lineStart, from).trim() && !source.slice(to, lineEnd).trim())
    return { from: lineStart, to: newline < 0 ? lineEnd : newline + 1 };
  return { from, to };
}

function unsupported(all: Span[], outer: Span, names: string[]): ConversionDiagnostic[] {
  return all
    .filter((node) => outer.from <= node.from && node.to <= outer.to && names.includes(node.name) && node.to > node.from)
    .map((node) => ({ from: node.from, to: node.to, message: `${node.name} cannot be represented in SRL.` }));
}

function varName(source: string, node: Span): string {
  return source.slice(node.from + 1, node.to);
}

function varsIn(all: Span[], source: string, outer: Span): Set<string> {
  return new Set(within(all, outer, 'Var').map((node) => varName(source, node)));
}

/** The elements directly inside `body`, in order, leaving out the ones nested in another element. */
function bodyElements(all: Span[], body: Span, names: string[]): Span[] {
  const candidates = all.filter((node) => names.includes(node.name) && body.from < node.from && node.to < body.to);
  return candidates.filter((node) => !candidates.some((outer) => outer !== node && outer.from <= node.from && node.to <= outer.to));
}

/**
 * SRL checks a negation where it is written, with only the variables bound
 * before it; SPARQL applies FILTER NOT EXISTS to its whole group. The two
 * agree unless the negation shares a variable that is bound only later.
 * Returns those variables for each negation element in `elements`.
 */
function lateBoundNegationVars(
  source: string,
  all: Span[],
  elements: Span[],
  isNegation: (element: Span) => boolean,
  binds: (element: Span) => string[],
): { element: Span; vars: string[] }[] {
  const found: { element: Span; vars: string[] }[] = [];
  elements.forEach((element, index) => {
    if (!isNegation(element)) return;
    const before = new Set(elements.slice(0, index).flatMap(binds));
    const after = new Set(elements.slice(index + 1).flatMap(binds));
    const vars = [...varsIn(all, source, element)].filter((name) => after.has(name) && !before.has(name));
    if (vars.length) found.push({ element, vars });
  });
  return found;
}

function varList(vars: string[]): string {
  return vars.map((name) => `?${name}`).join(', ');
}

function baseGraphWarning(from: number, to: number, keyword: string, baseGraph: string): ConversionDiagnostic {
  return {
    from,
    to,
    message: `SPARQL cannot tell input data from inferred triples, so ${keyword} was converted to GRAPH ${baseGraph}. `
      + `Load the input data into a named graph and use its IRI in place of ${baseGraph}; `
      + 'the default graph must hold the input data together with the inferred triples.',
  };
}

function expandRuleIri(source: string, ruleName: Span): string {
  const name = source.slice(ruleName.from, ruleName.to);
  if (name.startsWith('<')) return name;
  const colon = name.indexOf(':');
  if (colon < 0) return name;
  const prefix = name.slice(0, colon);
  const local = name.slice(colon + 1).replace(/\\([_~.!$&'()*+,;=/?#@%\-])/g, '$1');
  const declaration = new RegExp(`^\\s*PREFIX\\s+${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*<([^>]*)>`, 'im');
  const match = source.match(declaration);
  return match ? `<${match[1]}${local}>` : name;
}

function nodeAt(tree: Tree, span: Span): SyntaxNode | undefined {
  let node: SyntaxNode | null = tree.resolveInner(span.from, 1);
  while (node && !(node.name === span.name && node.from === span.from && node.to === span.to)) node = node.parent;
  return node ?? undefined;
}

const PATTERN_ITEMS = new Set(['TriplesBlock', 'Filter', 'Negation', 'Assignment', 'GroupAggregate']);
/** Aggregates that can raise an error. An error removes the group in SRL and leaves the variable unbound in SPARQL. */
const GUARDED_AGGREGATES = new Set(['KwMIN', 'KwMAX', 'KwSUM']);

function patternItems(container: SyntaxNode): SyntaxNode[] {
  const items: SyntaxNode[] = [];
  for (let child = container.firstChild; child; child = child.nextSibling) if (PATTERN_ITEMS.has(child.name)) items.push(child);
  return items;
}

/**
 * Translate a rule body as in "Translation of SPARQL-RL Text to SPARQL"
 * (`trPatternText` and `trGroupText`), with the simplifications of its
 * companion appendix: a close only where a later element uses a guarded
 * variable, and a key sub-query only where a key bound before the GROUP is
 * not bound inside its pattern. Text between the elements is copied, so the
 * layout of the rule is kept. `baseGraph` is undefined inside `WHERE GROUND`.
 */
function translateRuleBody(
  source: string,
  all: Span[],
  ruleVars: Set<string>,
  body: SyntaxNode,
  baseGraph: string | undefined,
  diagnostics: ConversionDiagnostic[],
): string {
  const used = new Set(ruleVars);
  let counter = 0;
  const freshVar = (): string => {
    let name: string;
    do name = `_t${counter++}`; while (used.has(name));
    used.add(name);
    return `?${name}`;
  };
  const labels = new Map<string, string>();
  const bnodeVar = (label: string): string => {
    if (!labels.has(label)) labels.set(label, freshVar());
    return labels.get(label)!;
  };
  const text = (node: SyntaxNode) => source.slice(node.from, node.to);
  const nameOf = (variable: SyntaxNode) => source.slice(variable.from + 1, variable.to);
  // A blank node label is one variable for the whole body, so each label token becomes that variable.
  const copy = (node: SyntaxNode): string => {
    const found = within(all, node, 'BlankNodeLabel').sort((a, b) => a.from - b.from);
    const inserts = found.map((label) => ({ from: label.from - node.from, to: label.to - node.from, insert: bnodeVar(source.slice(label.from + 2, label.to)) }));
    return replace(text(node), inserts);
  };
  const varsOf = (node: SyntaxNode) => varsIn(all, source, node);
  const binds = (item: SyntaxNode): string[] => {
    if (item.name === 'TriplesBlock') return [...varsOf(item)];
    if (item.name === 'Assignment') return item.getChildren('Var').slice(0, 1).map(nameOf);
    if (item.name === 'GroupAggregate') {
      const keys = item.getChild('ListVars')?.getChildren('Var') ?? [];
      const results = item.getChild('AggregationAssignments')?.getChildren('AggregationAssignment') ?? [];
      return [...keys.map(nameOf), ...results.flatMap((result) => result.getChildren('Var').slice(0, 1).map(nameOf))];
    }
    return [];
  };
  const close = (out: string) => ` { ${out.trim()} }`;

  const translateGroup = (group: SyntaxNode, before: string, scope: Set<string>): { text: string; guarded: string[] } | undefined => {
    const pattern = group.getChild('GroupPattern');
    if (!pattern) return undefined;
    const keys: SyntaxNode[] = [];
    for (const key of group.getChild('ListVars')?.getChildren('Var') ?? [])
      if (!keys.some((seen) => nameOf(seen) === nameOf(key))) keys.push(key);
    const results = group.getChild('AggregationAssignments')?.getChildren('AggregationAssignment') ?? [];
    const projection: string[] = keys.map(text);
    const guarded: string[] = [];
    for (const result of results) {
      const variable = result.getChild('Var');
      const aggregate = result.getChild('AggregationFunction');
      if (!variable || !aggregate) return undefined;
      projection.push(`(${copy(aggregate)} AS ${text(variable)})`);
      if (aggregate.firstChild && GUARDED_AGGREGATES.has(aggregate.firstChild.name)) guarded.push(text(variable));
    }
    const keysBefore = keys.filter((key) => scope.has(nameOf(key)));
    let inner = translatePattern(pattern, new Set(keysBefore.map(nameOf)));
    const boundInside = new Set(patternItems(pattern).flatMap(binds));
    if (keysBefore.some((key) => !boundInside.has(nameOf(key))))
      inner = `{ { SELECT DISTINCT ${keysBefore.map(text).join(' ')} WHERE { ${before.trim()} } } ${inner.slice(1, -1).trim()} }`;
    const guards = guarded.map((variable) => ` FILTER(BOUND(${variable}))`).join('');
    if (!keys.length) {
      if (!results.length) projection.push(`(COUNT(*) AS ${freshVar()})`);
      return { text: `{ SELECT ${projection.join(' ')} WHERE ${inner} }${guards}`, guarded };
    }
    if (!results.length) return { text: `{ SELECT DISTINCT ${projection.join(' ')} WHERE ${inner} }`, guarded };
    return { text: `{ SELECT ${projection.join(' ')} WHERE ${inner} GROUP BY ${keys.map(text).join(' ')} }${guards}`, guarded };
  };

  function translatePattern(container: SyntaxNode, scopeBefore: Set<string>): string {
    const items = patternItems(container);
    const scope = new Set(scopeBefore);
    let out = '';
    let position = container.from + 1;
    items.forEach((item, index) => {
      out += source.slice(position, item.from);
      position = item.to;
      const later = items.slice(index + 1);
      const usedLater = (variable: string) => later.some((next) => varsOf(next).has(variable.slice(1)));
      if (item.name === 'TriplesBlock' || item.name === 'Filter') {
        out += copy(item);
      } else if (item.name === 'Negation') {
        const nested = item.getChild('BodyPattern');
        if (!nested) {
          diagnostics.push({ from: item.from, to: item.to, message: 'This NOT pattern cannot be converted.' });
          return;
        }
        const inner = translatePattern(nested, scope);
        out += item.getChild('KwGROUND') && baseGraph ? `FILTER NOT EXISTS { GRAPH ${baseGraph} ${inner} }` : `FILTER NOT EXISTS ${inner}`;
      } else if (item.name === 'Assignment') {
        const variable = item.getChild('Var');
        const expression = item.getChild('Expression');
        if (!variable || !expression) {
          diagnostics.push({ from: item.from, to: item.to, message: 'This SET assignment cannot be converted.' });
          return;
        }
        out += `BIND(${copy(expression)} AS ${text(variable)}) FILTER(BOUND(${text(variable)}))`;
        if (usedLater(text(variable))) out = close(out);
      } else {
        const group = translateGroup(item, out, scope);
        if (!group) {
          diagnostics.push({ from: item.from, to: item.to, message: 'This GROUP cannot be converted.' });
          return;
        }
        out += group.text;
        if (group.guarded.some(usedLater)) out = close(out);
      }
      for (const name of binds(item)) scope.add(name);
    });
    return `{${out}${source.slice(position, container.to - 1)}}`;
  }

  return translatePattern(body, new Set());
}

/**
 * Lower one simple SRL rule or DATA block to SPARQL.
 *
 * `SET ( ?x := expr )` becomes `BIND(expr AS ?x) FILTER(BOUND(?x))`, bare
 * `NOT { ... }` becomes `FILTER NOT EXISTS { ... }`, and
 * `GROUP BY ?k { ... } [ ?n := COUNT(*) ]` becomes
 * `{ SELECT ?k (COUNT(*) AS ?n) WHERE { ... } GROUP BY ?k }`. Each blank node
 * label in the body becomes a variable. See `translateRuleBody`. SRL
 * constructs without a SPARQL query equivalent return ranges suitable for
 * CodeMirror diagnostics instead.
 */
export function srlToSparql(source: string, options: SrlToSparqlOptions = {}): ConversionResult {
  const tree = srlParser.parse(source);
  const diagnostics = srlConformanceDiagnosticsForTree(source, tree);
  if (diagnostics.length) return { diagnostics };
  diagnostics.push(...errors(tree));
  if (diagnostics.length) return { diagnostics };

  const all = spans(tree);
  const rules = all.filter((node) => node.name === 'Rule');
  const data = all.filter((node) => node.name === 'SrlDataBlock');
  const form = options.form ?? 'construct';
  if (rules.length + data.length !== 1)
    diagnostics.push({ from: 0, to: source.length, message: 'Export exactly one SRL RULE or DATA block at a time.' });
  if (diagnostics.length) return { diagnostics };

  if (data.length === 1) {
    const block = data[0];
    const template = within(all, block, 'DataTemplate')[0];
    if (!template)
      return { diagnostics: [{ from: block.from, to: block.to, message: 'This DATA block cannot be converted.' }] };
    const prologue = source.slice(0, block.from);
    const triples = source.slice(template.from, template.to);
    const text = form === 'construct'
      ? `${prologue}CONSTRUCT ${triples} WHERE {}\n`
      : `${prologue}INSERT DATA ${triples}\n`;
    return checkedSparqlResult(text, block);
  }

  const rule = rules[0];
  const heads = within(all, rule, 'HeadTemplate');
  const bodies = within(all, rule, 'BodyPattern');
  const headStart = heads[0]?.from ?? rule.to;
  const ruleName = all.find((node) =>
    node.from > rule.from && node.to <= headStart && (node.name === 'IRIRef' || node.name === 'PNameLN' || node.name === 'PNameNS')
  );
  const tuples = [...within(all, rule, 'TupleTemplate'), ...within(all, rule, 'TuplePattern')];
  for (const tuple of tuples)
    diagnostics.push({ from: tuple.from, to: tuple.to, message: 'TUPLE has no SPARQL graph-pattern equivalent.' });
  const body = bodies.reduce<Span | undefined>((outer, candidate) => !outer || candidate.to - candidate.from > outer.to - outer.from ? candidate : outer, undefined);
  if (heads.length !== 1 || !body) {
    diagnostics.push({ from: rule.from, to: rule.to, message: 'This rule does not have one convertible head and body.' });
    return { diagnostics };
  }
  if (diagnostics.length) return { diagnostics };

  const baseGraph = options.baseGraph ?? SRL_BASE_GRAPH_PLACEHOLDER;
  const warnings: ConversionDiagnostic[] = [];
  const whereData = all.find((node) => node.name === 'KwGROUND' && rule.from < node.from && node.to <= body.from);
  if (whereData) warnings.push(baseGraphWarning(whereData.from, whereData.to, 'WHERE GROUND', baseGraph));
  for (const negation of within(all, body, 'Negation')) {
    const nested = within(all, negation, 'BodyPattern')[0];
    const notData = nested && all.find((node) => node.name === 'KwGROUND' && negation.from < node.from && node.to <= nested.from);
    // Inside WHERE GROUND everything already matches the base graph.
    if (notData && !whereData) warnings.push(baseGraphWarning(negation.from, nested.from, 'NOT GROUND', baseGraph));
  }

  const bodyNode = nodeAt(tree, body);
  if (!bodyNode) return { diagnostics: [{ from: rule.from, to: rule.to, message: 'This rule does not have one convertible head and body.' }] };
  const convertedBody = translateRuleBody(source, all, varsIn(all, source, rule), bodyNode, whereData ? undefined : baseGraph, diagnostics);
  if (diagnostics.length) return { diagnostics };

  const elements = bodyElements(all, body, ['TriplesBlock', 'Negation', 'Filter', 'Assignment', 'GroupAggregate']);
  const groupOutputs = (group: Span) => [
    ...within(all, group, 'ListVars').flatMap((list) => [...varsIn(all, source, list)]),
    ...within(all, group, 'AggregationAssignment').map((assignment) => varName(source, within(all, assignment, 'Var')[0])),
  ];
  const binds = (element: Span) =>
    element.name === 'TriplesBlock' ? [...varsIn(all, source, element)]
      : element.name === 'Assignment' ? within(all, element, 'Var').slice(0, 1).map((node) => varName(source, node))
        : element.name === 'GroupAggregate' ? groupOutputs(element)
          : [];
  const late = lateBoundNegationVars(source, all, elements, (element) => element.name === 'Negation', binds);
  elements.forEach((element, index) => {
    if (element.name !== 'GroupAggregate') return;
    const pattern = within(all, element, 'GroupPattern')[0];
    const before = new Set(elements.slice(0, index).flatMap(binds));
    const keys = new Set(within(all, element, 'ListVars').flatMap((list) => [...varsIn(all, source, list)]));
    const vars = [...varsIn(all, source, pattern)].filter((name) => before.has(name) && !keys.has(name));
    if (vars.length)
      warnings.push({
        from: element.from,
        to: element.to,
        message: `${varList(vars)} ${vars.length === 1 ? 'is' : 'are'} bound before this GROUP but ${vars.length === 1 ? 'is' : 'are'} not a GROUP BY variable. `
          + `The SPARQL subquery is evaluated on its own and does not see the earlier ${vars.length === 1 ? 'value' : 'values'}, so the results can differ.`,
      });
  });
  for (const { element, vars } of late)
    warnings.push({
      from: element.from,
      to: element.to,
      message: `SRL checks this NOT before ${varList(vars)} ${vars.length === 1 ? 'is' : 'are'} bound, so inside it ${vars.length === 1 ? 'that variable matches' : 'those variables match'} anything. `
        + `SPARQL FILTER NOT EXISTS applies to the whole group and uses the later ${vars.length === 1 ? 'value' : 'values'}, so the results can differ.`,
    });

  const prologue = source.slice(0, rule.from);
  const ruleIriComment = ruleName ? `# SRL rule IRI: ${expandRuleIri(source, ruleName)}\n` : '';
  const where = whereData ? `{ GRAPH ${baseGraph} ${convertedBody} }` : convertedBody;
  const text = `${prologue}${ruleIriComment}${form === 'construct' ? 'CONSTRUCT' : 'INSERT'} ${source.slice(heads[0].from, heads[0].to)} WHERE ${where}\n`;
  return withWarnings(checkedSparqlResult(text, rule), warnings);
}

/**
 * Raise one simple SPARQL CONSTRUCT query or INSERT update to SRL.
 *
 * `BIND(expr AS ?x)` is represented as `SET ( ?x := expr )`; its immediately
 * following `FILTER(BOUND(?x))`, when present, is removed as redundant.
 */
export function sparqlToSrl(source: string, options: SparqlToSrlOptions = {}): ConversionResult {
  const baseGraph = options.baseGraph ?? SRL_BASE_GRAPH_PLACEHOLDER;
  // Offsets are unchanged, so every slice below is still taken from `source`.
  const tree = sparqlParser.configure({ top: 'SparqlUnit' }).parse(withParseablePlaceholder(source));
  const diagnostics = errors(tree);
  if (diagnostics.length) return { diagnostics };

  const all = spans(tree);
  const constructs = all.filter((node) => node.name === 'ConstructQuery');
  const inserts = all.filter((node) => node.name === 'InsertData');
  const modifies = all.filter((node) => node.name === 'Modify');
  if (constructs.length + inserts.length + modifies.length !== 1)
    diagnostics.push({ from: 0, to: source.length, message: 'Convert exactly one SPARQL CONSTRUCT or INSERT operation to SRL.' });
  if (diagnostics.length) return { diagnostics };

  if (inserts.length === 1) {
    const insert = inserts[0];
    diagnostics.push(...unsupported(all, insert, ['QuadsNotTriples']));
    const data = within(all, insert, 'QuadData')[0];
    if (!data) diagnostics.push({ from: insert.from, to: insert.to, message: 'This INSERT DATA operation cannot be converted.' });
    if (diagnostics.length) return { diagnostics };
    return checkedSrlResult(`${source.slice(0, insert.from)}DATA ${source.slice(data!.from, data!.to)}\n`, insert);
  }

  const operation = constructs[0] ?? modifies[0];
  const isInsert = modifies.length === 1;
  const templates = within(all, operation, isInsert ? 'QuadPattern' : 'ConstructTemplate');
  const groups = within(all, operation, 'GroupGraphPattern');
  const where = groups.reduce<Span | undefined>((outer, candidate) => !outer || candidate.to - candidate.from > outer.to - outer.from ? candidate : outer, undefined);

  // `GRAPH <base> { P }` as the only thing in a group is SRL's base-graph matching.
  const baseGraphInner = (group: Span): Span | undefined => {
    const graphs = bodyElements(all, group, ['GraphGraphPattern', 'TriplesBlock', 'Filter', 'Bind', 'GroupGraphPattern',
      'OptionalGraphPattern', 'MinusGraphPattern', 'ServiceGraphPattern', 'InlineData', 'GroupOrUnionGraphPattern']);
    if (graphs.length !== 1 || graphs[0].name !== 'GraphGraphPattern') return undefined;
    const graph = graphs[0];
    const keyword = within(all, graph, 'KwGRAPH')[0];
    const inner = within(all, graph, 'GroupGraphPattern')[0];
    if (!keyword || !inner || source.slice(keyword.to, inner.from).trim() !== baseGraph) return undefined;
    if (source.slice(group.from + 1, graph.from).trim() || source.slice(graph.to, group.to - 1).trim().replace(/^\.$/, '')) return undefined;
    return inner;
  };
  const whereData = where ? baseGraphInner(where) : undefined;
  const body = whereData ?? where;
  const notDataPatterns = new Map<Span, Span>();
  if (body) {
    for (const notExists of within(all, body, 'NotExistsFunc')) {
      const pattern = within(all, notExists, 'GroupGraphPattern')[0];
      const inner = pattern && baseGraphInner(pattern);
      if (inner) notDataPatterns.set(notExists, inner);
    }
  }
  const baseGraphPatterns = all.filter((node) => node.name === 'GraphGraphPattern' && (
    (whereData && node.to === whereData.to) || [...notDataPatterns.values()].some((inner) => node.to === inner.to)));

  diagnostics.push(...unsupported(all, operation, [
    'DatasetClause', 'GroupOrUnionGraphPattern', 'OptionalGraphPattern',
    'MinusGraphPattern', 'GraphGraphPattern', 'ServiceGraphPattern', 'InlineData',
    'SubSelect', 'SolutionModifier', 'DeleteClause', 'UsingClause', 'QuadsNotTriples',
  ]).filter((diagnostic) => !baseGraphPatterns.some((graph) => graph.from === diagnostic.from && graph.to === diagnostic.to)));
  if (templates.length !== 1 || !body) {
    diagnostics.push({ from: operation.from, to: operation.to, message: 'This operation does not have one convertible template and WHERE block.' });
    return { diagnostics };
  }
  if (diagnostics.length) return { diagnostics };

  const changes: { from: number; to: number; insert: string }[] = [];
  const filters = within(all, body, 'Filter');
  for (const filter of filters) {
    const notExists = within(all, filter, 'NotExistsFunc')[0];
    if (!notExists) continue;
    const pattern = within(all, notExists, 'GroupGraphPattern')[0];
    if (!pattern) {
      diagnostics.push({ from: filter.from, to: filter.to, message: 'This FILTER NOT EXISTS cannot be converted.' });
      continue;
    }
    const notData = notDataPatterns.get(notExists);
    changes.push({
      from: filter.from,
      to: filter.to,
      insert: notData ? `NOT GROUND ${source.slice(notData.from, notData.to)}` : `NOT ${source.slice(pattern.from, pattern.to)}`,
    });
  }
  for (const bind of within(all, body, 'Bind')) {
    const variables = within(all, bind, 'Var');
    const variable = variables[variables.length - 1];
    const expression = within(all, bind, 'Expression')[0];
    if (!variable || !expression) {
      diagnostics.push({ from: bind.from, to: bind.to, message: 'This BIND cannot be converted.' });
      continue;
    }
    const variableText = source.slice(variable.from, variable.to);
    changes.push({ from: bind.from, to: bind.to, insert: `SET ( ${variableText} := ${source.slice(expression.from, expression.to)} )` });
    const boundFilter = filters.find((filter) => {
      const bound = source.slice(filter.from, filter.to).match(/^FILTER\s*\(\s*BOUND\s*\(\s*([?$][\w\d\u00b7\u0300-\u036f\u203f-\u2040]+)\s*\)\s*\)$/i);
      return filter.from >= bind.to && bound?.[1] === variableText;
    });
    if (boundFilter) changes.push({ ...removalSpan(source, boundFilter.from, boundFilter.to), insert: '' });
  }
  if (diagnostics.length) return { diagnostics };

  const warnings: ConversionDiagnostic[] = [];
  const elements = bodyElements(all, body, ['TriplesBlock', 'Filter', 'Bind']);
  const late = lateBoundNegationVars(source, all, elements,
    (element) => element.name === 'Filter' && within(all, element, 'NotExistsFunc').length > 0,
    (element) => {
      if (element.name === 'TriplesBlock') return [...varsIn(all, source, element)];
      if (element.name !== 'Bind') return [];
      const variables = within(all, element, 'Var');
      return variables.slice(-1).map((node) => varName(source, node));
    });
  for (const { element, vars } of late)
    warnings.push({
      from: element.from,
      to: element.to,
      message: `SPARQL applies FILTER NOT EXISTS to the whole group, but SRL checks NOT where it is written, before ${varList(vars)} ${vars.length === 1 ? 'is' : 'are'} bound. `
        + `Move the NOT after the patterns that bind ${varList(vars)} to keep the SPARQL meaning.`,
    });

  const prologue = source.slice(0, operation.from);
  const converted = replace(source.slice(body.from, body.to), changes.map((change) => ({ ...change, from: change.from - body.from, to: change.to - body.from })));
  const text = `${prologue}RULE ${source.slice(templates[0].from, templates[0].to)} WHERE ${whereData ? 'GROUND ' : ''}${converted}\n`;
  return withWarnings(checkedSrlResult(text, operation), warnings);
}
