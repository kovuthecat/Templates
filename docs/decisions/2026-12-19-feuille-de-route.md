# 2026-12-19 — Une feuille de route à part, tenue à chaque cadrage, chaque plan, chaque clôture

## Ce que ça change

Chaque projet a désormais un fichier `ROADMAP.md` : la vision, les jalons (MVP, version 1) et les
idées reportées, chaque item avec son état — `à cadrer`, `cadré → <décision>`, `planifié → P<n>`,
`[x] livré P<n> (date)`. C'est là qu'on voit où en est le projet sans ouvrir un plan.

- **`/nouveau-projet` la crée** (Phase C, étape 7b) à partir des questions 1, 4 et 6 de l'interview,
  chaque item `à cadrer`.
- **`/cadrer` la met à jour à sa sortie** (Étape 5), dans le commit de la décision : l'item visé passe
  à `cadré`, une idée reportée y entre avec son signal, une idée écartée en sort.
- **`/nouveau-plan` la met à jour avant son commit** (Étape 6) : les items que le plan couvre passent
  à `planifié → P<n>`.
- **La clôture de plan la met à jour** (`fin-de-plan.md` point 6) : les items livrés passent à `[x]`,
  un item non livré redevient `à cadrer` ; dans une copie de plan, avec le reste du suivi commun.
- La section « Roadmap / jalons » sort du gabarit de `PROJECT_BRIEF.md` (un renvoi la remplace).
  Un projet ancien garde la sienne jusqu'au premier `/cadrer` ou `/nouveau-plan`, qui **déplace**
  cette section dans `ROADMAP.md` sans la réécrire.

Revers : un fichier de plus à tenir, et une ligne de plus à écrire à chacun des trois gestes. Le
choix d'un fichier à part plutôt que la section du brief tient à un point : le brief serait réécrit à
chaque cadrage et chaque plan, et chacune de ces écritures rajeunirait sa date — or `brief-a-jour.mjs`
compare des dates pour les décisions sans ligne `Brief :`, et une écriture fréquente du brief y
masquerait une décision non appliquée.

## Contexte

Demande de l'utilisateur, 2026-12-19 : « rajouter dans /nouveau-projet la création de la roadmap et
sa mise à jour à la fin de chaque session de cadrage, de nouveau plan ou de clôture de plan ».
Jusque-là, la roadmap était une section du brief, cochée à la seule clôture (décision du
2026-09-23) : le cadrage n'y écrivait que les idées reportées, le plan n'y écrivait rien, et rien ne
disait quel plan portait quel jalon.

## Alternatives envisagées

- **Garder la section du brief, la mettre à jour aux trois gestes** : aucun fichier de plus, mais le
  brief bouge à chaque geste (date rajeunie, cf. ci-dessus) et mêle le durable (objectif, périmètre)
  au mobile (états). Écartée.
- **États dans `TASKS.md`** : `TASKS.md` est le backlog plafonné à 60 lignes et purgé à chaque
  clôture ; il ne garde pas la mémoire des jalons livrés. Écartée.

## Conséquences

- `plugin/templates/ROADMAP.md` (nouveau) ; `plugin/templates/PROJECT_BRIEF.md` (section remplacée par un renvoi).
- `plugin/skills/nouveau-projet/SKILL.md` (questions 4 et 6, Phase C étapes 3, 7b, 9 ; Phase D).
- `plugin/skills/cadrer/SKILL.md` (Étapes 0 et 5, Interdits) ; `cadrer/references/deplier-une-idee.md`.
- `plugin/skills/nouveau-plan/SKILL.md` (Étape 1 point 2, Étape 6).
- `plugin/skills/fin-de-tache/references/fin-de-plan.md` (point 6, suivi commun en copie de plan).
- `plugin/skills/migrer-projet/references/voies-migration.md` (table des fichiers de contexte).
- `plugin/bin/prochaine-action.mjs` (textes de clôture et du suivi reporté), `plugin/bin/verifier-plan.mjs`
  (fichier commun entre plans), `plugin/bin/preuve-n0.mjs` (hors empreinte, comme `TASKS.md`).
- Remplace, pour la roadmap, le point « la clôture coche la roadmap du brief » du 2026-09-23 ; le reste de
  cette décision (le brief tenu par les décisions) est inchangé.

Brief : inchangé (dépôt source, pas de `PROJECT_BRIEF.md` de projet ici).
Règles : inchangées.
