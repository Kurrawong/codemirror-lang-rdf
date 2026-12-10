# @kurrawongai/codemirror-lang-srl

## 0.10.0

### Minor Changes

- e4a4704: Make `srlToSparql` follow the draft "Translation of SPARQL-RL Text to SPARQL": close the group after `SET` and after a guarded aggregate when a later element uses the variable, seed GROUP keys bound before the GROUP, guard `MIN`, `MAX` and `SUM` results, write a repeated GROUP key once, convert `GROUP { ... } []` and `GROUP BY ?k { ... } []`, and replace body blank node labels with variables.

### Patch Changes

- b242e7b: Name the language SPARQL-RL in the package description and README.
  - @kurrawongai/codemirror-lang-sparql12@0.10.0

## 0.9.0

### Minor Changes

- ba24341: Rename the SRL keywords `WHERE DATA` and `NOT DATA` to `WHERE GROUND` and `NOT GROUND`, as w3c/data-shapes commit 004346d (2026-11-19) does. `WHERE DATA` and `NOT DATA` are now syntax errors. `DATA { … }` blocks do not change. `GROUND` is highlighted as a keyword and offered in completion. `srlToSparql` and `sparqlToSrl` read and write `GROUND`.

  The SRL syntax corpus is now gh-pages at eacdef4: 212 entries, up from 173. Three of the new negative entries parse without error, and `srlConformanceDiagnostics` reports each of them: a `GROUP` inside a `NOT`, and an aggregate function in a `FILTER` and in a `SET`.

### Patch Changes

- Updated dependencies [ba24341]
  - @kurrawongai/codemirror-lang-sparql12@0.9.0

## 0.8.0

### Minor Changes

- e5b9bb6: Add formatters that change only the whitespace between tokens:
  `formatTurtle(text, { dialect, indent })` for Turtle and TriG,
  `formatSparql(text, { lateral, indent })` and `formatSrl(text, { indent })`.
  Each returns the new text and the edits that produce it, and returns the input
  unchanged with the first error when the document has a parse error. Comments,
  prefix order and the text of every token are kept. Each package also exports a
  CodeMirror command (`formatTurtleDocument`, `formatSparqlDocument`,
  `formatSrlDocument`) that formats the editor's document in one transaction.

  The SPARQL grammar now declares the property path operator `/` as a token, so
  it has a node in the syntax tree, as `|` and `^` do, and is highlighted as an
  operator. Division is still `MulOp`.

### Patch Changes

- 5c1bd92: Accept characters from U+10000 to U+EFFFF in prefixed names, blank node labels and variables, as `PN_CHARS_BASE` allows. Accept nested negation such as `!!?v`, following SPARQL 1.2 rule 135. SRL shares the expression grammar, so it accepts `!!` too. Fixes [#21](https://github.com/Kurrawong/codemirror-lang-rdf/issues/21).
- Updated dependencies [e5b9bb6]
- Updated dependencies [5c1bd92]
  - @kurrawongai/codemirror-lang-sparql12@0.8.0

## 0.7.0

### Patch Changes

- 17550a4: Add opt-in `LATERAL` (SEP-0006) to SPARQL: `sparql({ lateral: true })` parses
  `A LATERAL { B }` as a `LateralGraphPattern`, highlights `LATERAL` as a keyword
  and offers it in completion. The grammar gains a `lateral` dialect, also
  exported as `sparqlLateralLanguage`. It is off by default, and `LATERAL` is
  still a parse error without it. SRL is unchanged and never enables the dialect;
  its package is bumped because it ships the regenerated shared parser.
- Updated dependencies [17550a4]
  - @kurrawongai/codemirror-lang-sparql12@0.7.0

## 0.6.0

### Minor Changes

- d010f32: Require a comma between the aggregation assignments of an SRL `GROUP`,
  following w3c/data-shapes pull request #1375:
  `[ ?n := COUNT(*), ?m := MAX(?o) ]`. Assignments separated only by whitespace,
  which 0.5.0 accepted, are now a parse error, and so is a trailing comma.

  The syntax tree adds an `AggregationAssignments` node around the list. The
  vendored SRL syntax suite now comes from the head of that pull request: 173
  tests, up from 172.

### Patch Changes

- Updated dependencies [d010f32]
  - @kurrawongai/codemirror-lang-sparql12@0.6.0

## 0.5.0

### Minor Changes

- a5c14c6: Parse SRL `GROUP` aggregates, following w3c/data-shapes pull request #1347:
  `GROUP BY ?k { ... } [ ?n := COUNT(*) ]` in a rule body. The group pattern
  holds triples, `FILTER` and `SET`. The aggregates are `COUNT`, `MIN`, `MAX` and
  `SUM` over one variable, plus `COUNT(*)`, and only `COUNT` accepts `DISTINCT`.
  An empty aggregate list is written `[]`.

  The syntax tree adds `GroupAggregate`, `GroupPattern`, `ListVars`,
  `AggregationAssignment` and `AggregationFunction`. Group patterns fold and
  indent like other SRL blocks, and SRL completion offers `GROUP`.

  The SRL conformance check no longer reports `COUNT`, `MIN`, `MAX`, `SUM` or
  `DISTINCT` inside a `GROUP` aggregate, and reports a `GROUP` inside a `NOT`
  body. `srlToSparql` lowers a `GROUP` to a SPARQL subquery.

  The vendored SRL syntax suite now comes from the head of that pull request:
  172 tests, up from 139.

### Patch Changes

- Updated dependencies [a5c14c6]
  - @kurrawongai/codemirror-lang-sparql12@0.5.0

## 0.4.0

### Minor Changes

- 0d779e8: Underline parse errors in the editor. `turtle()`, `trig()`, `ntriples()`,
  `nquads()`, `sparql()` and `srl()` now include a linter that marks each parse
  error, so an editor shows errors without a separate error list. Error nodes
  separated only by whitespace or comments are reported as one error.

  The Turtle and SPARQL packages export `parseErrors(state)`, which returns the
  same errors for display elsewhere, and `parseErrorLinter()`. The SRL package
  re-exports `parseErrors`. In `srl()`, a parse error that overlaps an SRL
  conformance error is left out.

  A SPARQL group or a SPARQL or SRL data block with more than about 1,000 triples
  reports false parse errors because of a parser stack limit. See
  docs/conformance.md.

### Patch Changes

- Updated dependencies [0d779e8]
  - @kurrawongai/codemirror-lang-sparql12@0.4.0

## 0.3.1

### Patch Changes

- 8af5dd5: Fix SRL/SPARQL conversion of `NOT DATA` and `WHERE DATA`, which were silently
  converted as plain `NOT` and `WHERE`.

  SRL's `DATA` forms match only the input data (the base graph), not inferred
  triples. SPARQL has no such distinction, so `srlToSparql` now converts them to
  a `GRAPH <{baseGraph}> { ... }` pattern and returns a warning. The placeholder
  is deliberately not a valid IRI, so the SPARQL shows a syntax error until it is
  replaced with the IRI of a named graph holding the input data. Pass
  `baseGraph` to use a real graph IRI instead. `sparqlToSrl` reads that `GRAPH`
  form back as `NOT DATA` or `WHERE DATA`.

  Conversion results gain an optional `warnings` array. Both directions now warn
  when a negation shares a variable that is bound only later in the body: SRL
  checks `NOT` where it is written, while SPARQL applies `FILTER NOT EXISTS` to
  the whole group, so the two can give different results.

  - @kurrawongai/codemirror-lang-sparql12@0.3.1

## 0.3.0

### Minor Changes

- d2f1f8a: Add SPARQL conversion and SRL conformance diagnostics.

  `srlToSparql` and `sparqlToSrl` convert between a single SRL `RULE` or `DATA`
  block and the corresponding SPARQL `CONSTRUCT`, `INSERT ... WHERE`, or
  `INSERT DATA` form. `SET` lowers to `BIND` plus `FILTER(BOUND(...))` and SRL
  `NOT` to `FILTER NOT EXISTS`, with the inverse recognising those spellings.
  Forms whose mapping is not well defined, including `UNION` and `TUPLE`, return
  a diagnostic instead of a lossy result, and every successful result is reparsed
  and checked in the target language.

  `srl()` now always reports SPARQL constructs that the shared grammar accepts
  but SRL does not, such as `BIND`, `EXISTS`, `FILTER NOT EXISTS`, SPARQL-only
  aggregates and built-ins, unsupported property paths, and variables in a ground
  `DATA` block. The new `sparqlConversions` option adds conversion actions to
  those diagnostics' tooltips for the forms that can be translated; it defaults to
  `false`, so the diagnostics appear without actions unless it is enabled.

  This adds `@codemirror/lint` as a dependency.

### Patch Changes

- Updated dependencies [d2f1f8a]
  - @kurrawongai/codemirror-lang-sparql12@0.3.0

## 0.2.0

### Minor Changes

- 9522121: Add CodeMirror 6 language support and Lezer parsers for RDF 1.2, SPARQL 1.2,
  and SRL.

  - `@kurrawongai/codemirror-lang-turtle12`: Turtle, TriG, N-Triples, and N-Quads parsers,
    with folding and indentation. Turtle and TriG include prefix completion.
  - `@kurrawongai/codemirror-lang-sparql12`: SPARQL query and update parsing, including
    property paths, aggregates, federation, and RDF 1.2 terms. Includes folding,
    indentation, and keyword, prefix, and variable completion.
  - `@kurrawongai/codemirror-lang-srl`: SRL support using the SPARQL grammar, with rule and
    data-block folding, completion, and helpers for rule, tuple, and variable ranges.

  These editor parsers accept some invalid documents. See the
  [conformance documentation](https://github.com/Kurrawong/codemirror-lang-rdf/blob/main/docs/conformance.md)
  for tested syntax, corpus revisions, and known limitations.

- 2eb4ecd: Assign distinct highlight tags to RDF 1.2 delimiters and reifiers:

  | Syntax          | Tag                     |
  | --------------- | ----------------------- |
  | `<< s p o >>`   | `special(angleBracket)` |
  | `<<( s p o )>>` | `special(paren)`        |
  | `{\| ... \|}`   | `special(brace)`        |
  | `~`             | `special(operator)`     |

  The delimiters previously used `brace`; `~` used `operator`.
  Styles targeting `bracket` or `operator` retain their fallback colours.
  Styles targeting only `brace` need rules for `angleBracket` and `paren`
  to cover reified-triple and triple-term delimiters.

- 7e85e5d: Tag the _contents_ of the RDF 1.2 nested-triple constructs, not just their
  brackets. Every token inside a reified triple, a triple term or an annotation
  block now also carries `quote`, **in addition** to its own tag — so an IRI in
  there is `quote url`, and a style can shade the whole construct while the terms
  inside keep their colours:

  ```js
  { tag: t.quote, backgroundColor: 'var(--reification-tint)' }
  ```

  Colouring the brackets says where a construct starts; tagging the contents says
  how far it reaches, which is the harder thing to see when `<< … >>` nests.

  One tag covers all three constructs, since the brackets already say which kind
  it is. `@kurrawongai/codemirror-lang-turtle12` now also exports `turtleProps` (parity with
  `sparqlProps`) so a consumer wanting per-kind region tags can re-configure the
  parser with props of their own.

  A style that never mentions `quote` produces byte-identical output to one
  written before this change. That is asserted, not assumed.

### Patch Changes

- Updated dependencies [9522121]
- Updated dependencies [2eb4ecd]
- Updated dependencies [7e85e5d]
  - @kurrawongai/codemirror-lang-sparql12@0.2.0
