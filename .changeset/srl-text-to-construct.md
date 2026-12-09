---
"@kurrawongai/codemirror-lang-srl": minor
---

Make `srlToSparql` follow the draft "Translation of SPARQL-RL Text to SPARQL": close the group after `SET` and after a guarded aggregate when a later element uses the variable, seed GROUP keys bound before the GROUP, guard `MIN`, `MAX` and `SUM` results, write a repeated GROUP key once, convert `GROUP { ... } []` and `GROUP BY ?k { ... } []`, and replace body blank node labels with variables.
