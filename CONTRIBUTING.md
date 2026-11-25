# Contributing to lib-openlanguagetoolclient

Thanks for the interest in the project. This is the library the OpenLanguageToolClient add-ons share: strict TypeScript with no runtime dependency, holding everything they do with a LanguageTool server, behind one contract each add-on implements in its own environment. The goal is that no two add-ons ever treat the same text differently. [`README.md`](README.md) says why it exists and what it will never do.

## Philosophy

- **KISS.** The simplest thing that answers the real need, never a demonstration of architecture. An abstraction is paid for when it has two concrete uses today. "In case" is a refusal, and a feature waits to be demanded by an add-on before it is built.
- **One logic, one contract.** Whatever does not depend on where an add-on runs lives here, once. What does depend on it is a member of the contract, and a function added to the library that needs something from the add-on adds a required member: an add-on that does not implement it no longer compiles. Nothing in the contract is optional, and no add-on works around the library.
- **No environment.** The library knows neither VS Code, nor a DOM, nor Node. It reads the text, reaches the server, draws and stores through the contract. The build holds that rule, not discipline: see [Checks](#checks).
- **No runtime dependency.** Everything in `package.json` is a devDependency, and nothing of it reaches an add-on.
- **Strict TypeScript.** No `any`. Prefer `unknown` and a type guard, or a discriminated union.
- **It marks and offers, it never writes.** The text changes when the add-on asks for a correction the writer chose, and on nothing else.
- **Silent on failure.** The library never throws at an add-on, whatever the server answers. A failure is reported, never thrown.
- **One source of truth.** A fact is declared once and referenced everywhere else. This file obeys it too: it says where things are, not what they are.

## Getting started

You need Node.js, at the floor the `engines` field of `package.json` sets. Install the dependencies with `npm ci`.

| Command | What it does |
| --- | --- |
| `npm test` | Type-checks the library and its tests as Node sees them, then runs the tests |
| `npm run test:watch` | The TDD loop |
| `npm run build` | Compiles the library into `dist/`, as a browser sees it |
| `npm run check` | Runs everything required before a commit (see [Checks](#checks)) |
| `npm run format` | Applies the formatting |

## Layout

| Path | Content |
| --- | --- |
| `src/host.ts` | The contract: all an add-on implements, and nothing but types |
| `src/session.ts` | The session: the check of one document as its host drives it, and the only module that calls the host |
| The other modules of `src/` | The logic under the session: the server client, the settings, the reading of prose, the blocks, the check of a document and of a selection, what describes a mistake, the scheduler |
| `src/index.ts` | The public entry point |
| `src/<module>.test.ts` | The test suite of each module, next to it |
| `test/` | What the suites share: the helpers and the captured server answers |
| `dist/` | The build output, which an add-on imports. Not tracked |
| `tsconfig.json` | The library and its tests as Node sees them. Nothing is emitted |
| `tsconfig.build.json` | The library as a browser sees it, compiled into `dist/` |
| `.gitlab-ci.yml` | The pipeline: the checks, and the publication of a version tag |

Every source file starts with the licence and copyright header:

```ts
// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara
```

## Tests

- **TDD.** The test comes first, and the code follows.
- **A test proves a contract**, so it covers the failure modes too: the hostile response, the unreachable server, the invalid setting, the boundaries, not only the path that works.
- **Every fix comes with the test that fails without it.**
- **Fixtures are real captures.** Everything under `test/fixtures/` except `cases.json` and `capture.mjs` was written by `capture.mjs` from a real LanguageTool server. Never edit a fixture by hand: an invented response proves nothing. Change `cases.json`, the only home of the server address, the texts and the parameters, then regenerate. The header of the script says how.
- **Live tests stay off.** The tests that reach a real server are skipped unless `LT_LIVE=1` is set.
- **A passing suite does not prove an add-on.** The library is proven by its tests, an add-on by its own trial in the application it extends.
- A test is never disabled, and a lint rule never turned off, without saying so.

## Checks

`npm run check` runs everything required before a commit:

- the type check of the library and its tests with the Node types and no DOM,
- the tests,
- Biome (formatting and lint), held at zero warnings,
- the build of the library with the DOM types and no Node types,
- `npm audit` for known vulnerabilities in the dependencies, failing at any severity.

The two compilations are what keeps the library free of any environment: a Node API fails the build, a DOM API fails the type check, so the library can only use what both have.

`.gitlab-ci.yml` runs the same command on `main`, on merge requests and on tags.

## Code conventions

### Languages

| Content | Language |
| --- | --- |
| Code, identifiers, comments | English |
| Commit messages | English |
| README | French as the source in `README.md`, English translation in `README.en.md`, both changed in the same commit |
| CONTRIBUTING | English |

The library shows nothing to the writer: an add-on gets values (a kind of failure, a family of mistake) and puts its own words on them, in its own languages.

### Style

- Files in `kebab-case.ts`. Named exports only, no `default export`, so `grep` stays useful.
- Types in `PascalCase`, functions and variables in `camelCase`, constants in `UPPER_SNAKE_CASE`.
- Relative imports carry the `.js` extension: the compiled modules ship as they are, without a bundler.
- Early return over nested conditionals.
- One responsibility per file. If a module grows past about 250 lines, consider a split.
- A comment explains the **why**, the constraint or the reason, never how the code works. File-header comments summarise the responsibility of the module in one to three lines. For a bug fix, a short pointer is enough.
- A position is never kept between two checks: offsets are placed again in the text as it stands.

## Commits

Conventional Commits, in English, enforced by the [MOGH](https://github.com/IGLOU-EU/mogh) hooks the owner installs through git templates: `type(scope): subject`, lowercase subject, 80 characters at most, no trailing period, `!` before the colon for a breaking change. The hook prefixes the matching gitmoji, so the history reads `✨ feat(session): ...`. Without the hooks, keep the format by hand. A message is its subject alone: the reason of a change goes in the code comments and in the documents changed with it.

Every commit is signed off (`git commit -s`). A commit whose content is mostly produced with assistance carries the trailer `Assisted-by: LLM`, before `Signed-off-by` and in the same trailer block. A commit where assistance only asked questions or proofread carries none.

## Contribution cycle

1. Work on a branch, never directly on `main`. A branch is merged into `main` with `--no-ff`.
2. Write the test first, then the code.
3. Run `npm run check` until it passes.
4. Update the document that owns the fact in the same commit, and only that one.
5. Commit, following the format above.

**What needs the owner's agreement first.**

- A change to the contract. Adding a member breaks every add-on until it implements it, which is the point, so it is decided before it is written.
- A change to one of the rules of the [Philosophy](#philosophy).
- A new dependency, unless it is a standard tool of the ecosystem. Before adding one, check whether the language already does the job.

## Releasing

A version is published by its tag: the pipeline of a tag `vX.Y.Z` publishes it in the package registry of this project, where the add-ons take it. `.gitlab-ci.yml` holds the jobs. They need no CI/CD variable: the publication authenticates with the token of its own job.

1. On a branch, raise `version` in `package.json`, then run `npm install --package-lock-only`, which carries it into the lockfile. Commit both as `chore: version X.Y.Z`.
2. Merge the branch, push `main` and wait for its pipeline to pass: a pushed tag is never moved.
3. Tag the merge commit with a signed annotated tag, `git tag -s vX.Y.Z -m "version X.Y.Z"`, and push it, `git push origin vX.Y.Z`.

The pipeline of the tag runs `npm run check`, stops if the tag is not the version of `package.json`, then publishes. A published version is never replaced: a mistake takes a new version.

An add-on points the scope `@iglou.eu` at the registry that `publishConfig` names in `package.json`, in its own `.npmrc`, then depends on a version. The project is public, so installing needs no token. Because `publishConfig` names that registry, a publication started by mistake from a machine can reach no other one, and fails there without a token.

No version has been published yet.

## License

The project is licensed under LGPL-3.0-or-later: [`COPYING.LESSER`](COPYING.LESSER) holds the GNU Lesser General Public License, and [`COPYING`](COPYING) the GNU General Public License it supplements. By submitting a contribution you license it under the same terms.
