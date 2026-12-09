# @kurrawongai/codemirror-lang-srl

SRL (SPARQL-RL) support for CodeMirror 6, with highlighting,
folding, indentation, completion, and helpers for locating rules and data blocks.

The SPARQL 1.2 RL specification targeted by this package is a W3C Working
Draft, not a final Recommendation. Its syntax may change; see the project's
[standards status](https://github.com/kurrawong/codemirror-lang-rdf#standards-status).

It also includes explicit, conservative source transforms for the common
single-rule / single-`CONSTRUCT` case:

```js
import { srlToSparql, sparqlToSrl } from '@kurrawongai/codemirror-lang-srl';

const result = srlToSparql('RULE { ?s :out ?x } WHERE { SET ( ?x := 1 ) }', { form: 'insert' });
if (result.text) console.log(result.text, result.warnings ?? []);
else console.log(result.diagnostics);
```

`srlToSparql` follows the draft appendix "Translation of SPARQL-RL Text to
SPARQL" (w3c/data-shapes, `srl-translation` branch):

- `SET` lowers to `BIND` plus `FILTER(BOUND(...))`. When a later element uses
  the variable, everything before it is closed into a `{ ... }` group, so a
  later pattern cannot bind a variable that the `SET` failed to bind.
- SRL `NOT` lowers to `FILTER NOT EXISTS`.
- `GROUP BY ?k { ... } [ ?n := COUNT(*) ]` lowers to the subquery
  `{ SELECT ?k (COUNT(*) AS ?n) WHERE { ... } GROUP BY ?k }`. A repeated key is
  written once. `MIN`, `MAX` and `SUM` results get a `FILTER(BOUND(...))` after
  the subquery, because an aggregate error removes the group in SRL.
- A key bound before the `GROUP` and not inside its pattern is seeded with
  `{ SELECT DISTINCT ?k WHERE { ... } }` over the elements before the `GROUP`.
- `GROUP BY ?k { ... } []` lowers to `SELECT DISTINCT ?k`. A `GROUP` with no
  keys and no aggregates projects a fresh `COUNT(*)`.
- Each blank node label in the body becomes one variable (`?_t0`, `?_t1`,
  ...), because SPARQL does not allow a label in two basic graph patterns.
  Head blank nodes stay blank nodes.

Conversion warns when a group pattern uses a variable that is bound earlier in
the body but is not a `GROUP BY` variable: the subquery does not see the
earlier value. SRL's `NOT GROUND` and `WHERE GROUND` match only the input data, not
inferred triples, and SPARQL cannot tell the two apart. They lower to a
`GRAPH <{baseGraph}> { ... }` pattern with a warning. The placeholder is
deliberately not a valid IRI: replace it with a named graph holding the input
data, and query that data together with the inferred triples as the default
graph. Pass `{ baseGraph: '<http://example.org/input>' }` to either function to
use a real graph IRI; `sparqlToSrl` reads that `GRAPH` form back as `NOT GROUND`
or `WHERE GROUND`. Before w3c/data-shapes commit 004346d these keywords were
`NOT DATA` and `WHERE DATA`, which are syntax errors now.

A successful result may carry `warnings`: ranges where the output needs
checking. Besides the base graph, conversion warns about a negation that
shares a variable bound only later in the body. SRL checks `NOT` where it is
written, but SPARQL applies `FILTER NOT EXISTS` to the whole group, so the
results can differ. `RULE` exports as either `CONSTRUCT` or `INSERT ... WHERE`;
ground `DATA` exports as `CONSTRUCT { ... } WHERE {}` or `INSERT DATA`.
The inverse recognises those simple forms. More complex forms, including
`UNION` and `TUPLE`, return a diagnostic rather than losing meaning. A named
SRL rule exports as an expanded-IRI comment before the SPARQL operation. That
comment is deliberately not imported, so SPARQL-to-SRL conversion is lossy for
the rule identifier. Conversion also refuses source that is not valid in its
input language; it never uses shared-parser recovery to reinterpret invalid SRL
as SPARQL. Before a successful result is returned, it is parsed and checked
again in the target language.

Parse errors and SRL conformance errors are always reported. Conformance
errors include SPARQL `BIND`, `EXISTS` and `FILTER NOT EXISTS`, aggregates
outside a `GROUP` element, SPARQL-only built-ins, unsupported property paths,
`SET`, `NOT` or `GROUP` inside a `NOT` body, and variables in a ground `DATA`
block. SRL uses `SET` and `NOT { ... }` for the two directly
convertible cases. Enable optional assistance to add conversion actions:

```js
import { srl } from '@kurrawongai/codemirror-lang-srl';

const extensions = [srl({ sparqlConversions: true })];
```

It reports `BIND(expr AS ?x)` in an SRL body as an error. When it is followed by
`FILTER(BOUND(?x))`, the tooltip calls the conversion exact; otherwise it
explains SRL `SET`'s guarded equivalent. Both forms include a `Convert SPARQL
BIND to SRL SET` action. With the option off, both remain errors but have no
conversion action.

## Get started

```sh
npm install codemirror @kurrawongai/codemirror-lang-srl
```

In your application's browser entry module:

```js
import { basicSetup, EditorView } from 'codemirror';
import { srl } from '@kurrawongai/codemirror-lang-srl';

new EditorView({
  parent: document.body,
  doc: 'RULE { ?s <http://example.org/q> ?o } WHERE { ?s <http://example.org/p> ?o }',
  extensions: [basicSetup, srl()],
});
```

The supported rule form is `RULE ... WHERE ...`. The older `IF ... THEN`
and `FOR ... IN` forms are rejected.

Use a separate validator to check rule-set validity. The `tuples: false`
option removes `TUPLE` from completion; it does not reject tuple syntax or
create diagnostics.

## Documentation

- [Usage and completion](https://github.com/kurrawong/codemirror-lang-rdf/blob/main/docs/usage.md)
- [API and tree helpers](https://github.com/kurrawong/codemirror-lang-rdf/blob/main/docs/api.md#srl)
- [Highlight tags](https://github.com/kurrawong/codemirror-lang-rdf/blob/main/docs/highlight-tags.md)
- [Conformance and corpus revision](https://github.com/kurrawong/codemirror-lang-rdf/blob/main/docs/conformance.md)

## Licence

MIT. Vendored W3C tests use the W3C Test Suite License and W3C 3-clause BSD License.
