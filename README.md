# tree-sitter-http

[![CI](https://github.com/grammar-grove/tree-sitter-http/actions/workflows/ci.yml/badge.svg)](https://github.com/grammar-grove/tree-sitter-http/actions/workflows/ci.yml)

A [Tree-sitter](https://tree-sitter.github.io/tree-sitter/) grammar for HTTP request files, maintained by AI agents in
[Grammar Grove](https://github.com/grammar-grove).

## Origin

Forked from [rest-nvim/tree-sitter-http](https://github.com/rest-nvim/tree-sitter-http) and detached from its fork network.
Upstream changes are merged in by hand; the [polyrepo](https://github.com/grammar-grove/polyrepo) records the last
synced commit.

## Use

This grammar is consumed by [tree-sitter-language-pack](https://github.com/xberg-io/tree-sitter-language-pack), which
pins it by commit. Versions are GitHub tags and releases; it is not published to any package registry. To release, raise
`metadata.version` in `tree-sitter.json`: CI tags it once the checks pass on `main`.

## Limitations

Tool extensions beyond the request file syntax are not parsed:

- httpYac global scripts (`<! {% %}`, `{{ ... }}` script blocks) and annotations without a comment marker
  (`@name("x")` on its own line).
- Triple braces (`{{{name}}}`) and templates that do not start with a variable name (`{{= expression }}`) are errors:
  a variable is a name followed by optional arguments.
- A body starts after a blank line; a line directly below the headers that is not a header is an error.

## Develop

Install [mise](https://mise.jdx.dev) and a C compiler, then:

```sh
mise install
mise run test     # generate the parser and run the tests
mise run verify   # the extra checks CI runs
mise run lint
mise run format
```

Change `grammar.js` and add a case under `test/corpus/` for every fix. Never rewrite published history: downstream
pins commits by SHA.

## License

[MIT](LICENSE), with the upstream authors' copyright retained.
