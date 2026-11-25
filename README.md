# lib-openlanguagetoolclient

*English version: [README.en.md](README.en.md)*

La logique LanguageTool des clients OpenLanguageToolClient, écrite une seule fois : chaque client la branche sur son environnement en implémentant un contrat, et rien d'autre.

## Pourquoi

OpenLanguageToolClient est un client LanguageTool libre, qui existe pour [VS Code et VSCodium](https://gitlab.com/iglou.eu/vscode-openlanguagetoolclient) et pour [Thunderbird](https://gitlab.com/iglou.eu/openlanguagetoolclient). Les deux font le même travail : envoyer la prose à un serveur LanguageTool paragraphe par paragraphe, replacer ses réponses dans le texte, proposer les corrections. Chacun l'a pourtant écrit de son côté, l'un en TypeScript, l'autre en JavaScript. Les deux copies ont divergé, la même situation n'y est pas toujours traitée de la même façon, et chaque fonction nouvelle s'écrit deux fois.

Cette bibliothèque porte cette logique une seule fois. Un client n'écrit plus que ce qui tient à l'endroit où il tourne : lire le texte, joindre le serveur, fournir les réglages, dessiner les fautes, écrire une correction. C'est le contrat, une interface TypeScript. Quand une fonction ajoutée à la bibliothèque demande quelque chose de plus au client, le contrat gagne un membre obligatoire, et un client qui ne l'implémente pas ne compile plus : aucun client ne prend de retard sans le savoir.

## Ce que fait ce projet

Il vérifie un document auprès d'un serveur LanguageTool, pour le compte d'un client qui lui dit seulement où est le texte et où dessiner.

- **La session.** Pour un document, elle attend une pause dans la frappe, ne lance jamais deux vérifications à la fois et tient l'état : en cours, fait, en échec, adresse du serveur inutilisable. Elle n'écrit une correction que si le texte porte encore ce qu'elle remplace, et repart de zéro quand un réglage dont dépend la vérification change.
- **La vérification.** Seuls les paragraphes qui ont changé repartent au serveur, par morceaux, dans la langue imposée, réglée ou apprise du serveur. Les fautes sont replacées dans le texte tel qu'il est : aucune position n'est gardée d'une vérification à l'autre.
- **Le client du serveur.** Les requêtes de vérification et de liste des langues, et le classement de ce qui échoue : serveur injoignable, accès refusé, quota dépassé, réponse inattendue. Il ne lève jamais d'exception.
- **Les réglages.** La validation de ce que le client a stocké, et le jugement de l'adresse du serveur.
- **La lecture de la prose** d'un texte Markdown, MDX ou brut : le code, le front matter et les cibles des liens n'atteignent jamais le serveur. Un client dont le texte n'est pas de ceux-là dit lui-même où est sa prose.
- **Ce qui décrit une faute.** Sa famille parmi cinq, l'extrait qui l'entoure, la forme affichée de chaque correction proposée.

Les deux clients ne tournent pas encore sur cette bibliothèque, et aucune version n'en est publiée.

## Le contrat

Un client implémente l'interface `Host`, six membres, tous obligatoires :

| Membre | Ce que le client y met |
| --- | --- |
| `read` | Le texte du document tel qu'il est, et où est sa prose |
| `check` | L'envoi d'un texte au serveur |
| `settings` | Les réglages stockés, tels quels : la bibliothèque les valide |
| `show` | Le dessin des fautes et de l'état |
| `report` | L'état seul, quand une vérification vient d'être demandée |
| `write` | Le remplacement d'un passage du texte |

Il le confie à une session, puis lui dit ce qui se passe : le texte a changé, l'utilisateur demande une vérification, impose une langue, choisit une correction, les réglages ont changé, le document se ferme.

```ts
import {
  check,
  createSession,
  type Host,
  readingOf,
} from "@iglou.eu/lib-openlanguagetoolclient";

// `editor`, `store`, `draw` et `drawStatus` sont ceux du client.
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

## Ce qu'il ne fera pas

Aucune interface : ni page, ni panneau, ni menu, ni texte affiché. La bibliothèque rend des valeurs, et chaque client y met ses mots, ses couleurs et ses gestes.

Rien qui tienne à un environnement : ni API de VS Code, ni DOM, ni Node. Lire le texte d'un éditeur ou d'un message reste le travail du client.

Aucune correction automatique : elle marque et propose, et le texte ne change que sur une correction que l'utilisateur a choisie. Pas de serveur embarqué, pas de télémétrie, et rien pour la version payante de LanguageTool.

## Compiler et tester

La compilation demande Node.js 22 ou ultérieur. Installez les dépendances du fichier de verrouillage :

```sh
npm ci
```

Lancez les tests :

```sh
npm test
```

Compilez la bibliothèque dans `dist/` :

```sh
npm run build
```

## Licence

Copyright (C) 2026 Adrien Kara.

Cette bibliothèque est un logiciel libre, vous pouvez la redistribuer et la modifier selon les termes de la GNU Lesser General Public License publiée par la Free Software Foundation, soit la version 3 de la licence, soit (à votre choix) toute version ultérieure. Voir [COPYING.LESSER](COPYING.LESSER), et [COPYING](COPYING) pour la GNU General Public License qu'elle complète.

## Contribuer

[CONTRIBUTING.md](CONTRIBUTING.md) tient la philosophie, les conventions, les règles de test et le cycle de contribution, en anglais comme le reste du dépôt.
