# lib-openlanguagetoolclient

*Version française : [README.md](README.md)*

The LanguageTool logic of the OpenLanguageToolClient clients, written once: each client plugs it into its environment by implementing one contract, and nothing else.

## Why

OpenLanguageToolClient is a free LanguageTool client, which exists for [VS Code and VSCodium](https://gitlab.com/iglou.eu/vscode-openlanguagetoolclient) and for [Thunderbird](https://gitlab.com/iglou.eu/openlanguagetoolclient). Both do the same work: send the prose to a LanguageTool server paragraph by paragraph, place its answers back in the text, offer the corrections. Yet each wrote it on its own side, one in TypeScript, the other in JavaScript. The two copies drifted apart, the same situation is not always handled the same way in both, and every new function is written twice.

This library holds that logic once. A client only writes what depends on where it runs: reading the text, reaching the server, providing the settings, drawing the mistakes, writing a correction. That is the contract, a TypeScript interface. When a function added to the library asks something more of the client, the contract gains a required member, and a client that does not implement it no longer compiles: no client falls behind without knowing it.

## What this project does

It checks a document against a LanguageTool server, on behalf of a client that only tells it where the text is and where to draw.

- **The session.** For one document, it waits for a pause in the typing, never runs two checks at once and holds the status: checking, done, failed, server address unusable. It only writes a correction if the text still holds what it replaces, and starts over when a setting the check depends on changes.
- **The check.** Only the paragraphs that changed go back to the server, in chunks, in the language that was forced, set or learned from the server. The mistakes are placed again in the text as it stands: no position is kept from one check to the next.
- **The server client.** The requests for a check and for the list of languages, and the sorting of what fails: server unreachable, access refused, quota exceeded, unexpected answer. It never throws.
- **The settings.** The validation of what the client stored, and the judgement of the server address.
- **The reading of the prose** of a Markdown, MDX or plain text: the code, the front matter and the link targets never reach the server. A client whose text is none of these says itself where its prose is.
- **What describes a mistake.** Its family among five, the extract around it, the displayed form of each correction offered.

The two clients do not run on this library yet, and no version of it is released.

## The contract

A client implements the `Host` interface, six members, all required:

| Member | What the client puts in it |
| --- | --- |
| `read` | The text of the document as it stands, and where its prose is |
| `check` | The sending of a text to the server |
| `settings` | The stored settings, as they are: the library validates them |
| `show` | The drawing of the mistakes and of the status |
| `report` | The status alone, when a check was just asked for |
| `write` | The replacement of a span of the text |

It hands it to a session, then tells it what happens: the text changed, the user asks for a check, forces a language, chooses a correction, the settings changed, the document closes.

```ts
import {
  check,
  createSession,
  type Host,
  readingOf,
} from "@iglou.eu/lib-openlanguagetoolclient";

// `editor`, `store`, `draw` and `drawStatus` are the client's own.
const host: Host = {
  read: () => readingOf(editor.getText(), "markdown"),
  check: (text, config) => check(text, config),
  settings: () => store.get(),
  show: (picture, status) => draw(picture.mistakes, status),
  report: (status) => drawStatus(status),
  write: ({ offset, length, value }) => editor.replace(offset, length, value),
};

const session = createSession(host);

session.checkNow();
editor.onChange(() => session.edited());
store.onChange(() => session.settingsChanged());
```

## What it will never do

No interface: no page, no panel, no menu, no displayed text. The library returns values, and each client puts its own words, colours and gestures on them.

Nothing tied to an environment: no VS Code API, no DOM, no Node. Reading the text of an editor or of a message stays the work of the client.

No automatic correction: it marks and offers, and the text only changes on a correction the user chose. No bundled server, no telemetry, and nothing for the paid version of LanguageTool.

## Building and testing

Building requires Node.js 22 or later. Install the dependencies of the lockfile:

```sh
npm ci
```

Run the tests:

```sh
npm test
```

Build the library into `dist/`:

```sh
npm run build
```

## Licence

Copyright (C) 2026 Adrien Kara.

This library is free software, you can redistribute it and modify it under the terms of the GNU Lesser General Public License as published by the Free Software Foundation, either version 3 of the licence, or (at your option) any later version. See [COPYING.LESSER](COPYING.LESSER), and [COPYING](COPYING) for the GNU General Public License it supplements.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) holds the philosophy, the conventions, the test rules and the contribution cycle.
