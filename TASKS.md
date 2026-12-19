# TASKS.md — bloquants et tâches en cours

## Revue des règles des projets (`docs/decisions/2026-10-08-regles-de-projet-validees.md`)

- [ ] ETP interactif · Tuto-onshape (dépôt git invalide d'abord) · torrent-uploader · annuaire-msp ·
  claude-mods · MYO · Lunii Studio upgrade · S&C · vostfr-CLI · EBM-perso
- [ ] Sans blocage, suspectes seules : cosme-diy · trieur-plex · extension-firefox · Veilleur · DrumsTraining
- Blocs clos (projets revus, P17) archivés : `docs/archives/TASKS-2026-10-16.md`

## Suites du plan P23 — à faire par l'utilisateur (`plans/P23/index.md`, publié en 0.71.0)
- [ ] Mesurer H1 sur les trois prochains plans d'un projet à écrans : une ligne « choix pris sans toi » dans
  `VALIDATION.md` pour un choix qui aurait dû passer par une maquette resserre l'étape « Maquettes à trancher »
- [ ] Les plans déjà écrits gardent leurs arrêts `validation-humaine` ; en lever un à la main : voir `plugin/MIGRATION.md`, 0.71.0

## Suites de la revue externe — plans 1 et 2 (`plans/P19/index.md`, `plans/P20/index.md`)
- [ ] À faire par l'utilisateur : retirer de `~/.claude/plugins/installed_plugins.json` l'entrée
  `workflow@templates` v0.55.0 (`projectPath` `C:\Users\kovu\Projets\Templates`), doublon dû à la casse du chemin
- [ ] Constats de la remesure, pour un plan suivant (analyse §8) : `cd` de l'orchestrateur et du relecteur ; avis
  « mods non installés » qui arrête l'orchestrateur Haiku (1 passage sur 13) ; `Plan: P<n>/S<k>/` sans `T<m>` lu comme
  commit de tâche (invalide la preuve N0) ; l'orchestrateur invente un identifiant d'agent pour `SendMessage` ;
  écart entre le protocole documenté (réponse committée) et le comportement observé de l'orchestrateur Haiku
- [ ] P14 d'EBM-MSP v2 : seul plan ouvert encore marqué `pastille` (voir `plugin/MIGRATION.md`, 0.67.0)
- [ ] `/cadrer` — gestes irréversibles prévus par un plan et refusés par le mode auto, gestes plus longs qu'une commande (G12-G13 de `docs/incidents/2026-12-19-synthese.md`) · modèle: Opus, effort: high

## Suites du plan P21 — à faire par l'utilisateur (`plans/P21/index.md`)
- [ ] Rapatriement fait le 2026-11-25 (15 projets dont MYO, sauvegardes supprimées) ; `.gitdirs` garde Outil-HE, Outils, PSA uploader (aucun dossier projet trouvé) : à trier. `rapatrier-git.mjs` refuse à tort EBM-MSPv2-chutes-life (simple worktree lié de EBM-MSPv2) et ne répare pas les worktrees liés (`git worktree repair`) : à corriger

## Suites du plan P22 — à faire par l'utilisateur (`plans/P22/index.md`, publié en 0.70.0)
- [ ] `--retirer-copies` dans MYO, ebm-msp, extension-firefox, robots-compagnons ; apprendre à `/ranger-projets`
  (dossier parent, hors dépôt) les dossiers frères `<projet>-P<n>`
- [ ] Limite relevée à la clôture : `--retirer-copies` ne reconnaît pas comme fusionnée une copie de session dont les
  commits ont été rejoués sous un autre hash (merge par le moteur) ; retrait manuel après `git cherry main <branche>`

## Backlog des revues P23 (non bloquant, `plans/P23/S<k>.revue.md` versées)
- **S1** — `verifier-plan.mjs:121` : le motif de l'écart n°5 (~250 caractères) est reconstruit à chaque vague ; une constante de module suffirait.
- **S2** — `verificateur-plan.md:29` et `:37` : `gate` cité dans les contrôles 5 et 9 (doublon) ; `WORKFLOW.md:134` (§6) et `mode-enquete.md:43` : lignes allongées, à resserrer à la prochaine passe.
- **S3** — rien.

## Backlog des revues P22 (non bloquant, `plans/P22/S<k>.revue.md` versées)
- **S1** — `prochaine-action.mjs` : espace manquante après « Puis rappeler : » ; `inventaireCopies()` appelé deux fois par passage ; un orphelin sans `.git` est supprimé sans autre contrôle (fenêtre étroite).
- **S2** — durée du N0 : un premier passage a dépassé 600 s (machine chargée) ; à surveiller.
- **S3** — `ouvrir-copie` (SKILL.md:40) à vérifier repris par S7 ; `tester-scripts` dure ~650 s, délai relevé à 20 min dans `.claude/n0.json` : à surveiller ou scinder ; code de T5 entier dans le commit de T4.
- **S4** — `lib.mjs` : `branchesDePlan` compte les refs `origin/plan/P<x>` sans copie locale ; `copieDePlan` à mémoïser par `cwd` ; `stop-contexte` sans mention « merge, jamais rebase » quand l'amont est nul.
- **S5** — `fusionnerMainDansCopie(...) ?? n0ApresFusion(...)` écrit à deux endroits : à factoriser.
- **S6** — `verifier-plan.mjs` : `FICHIERS_DE_SUIVI` filtre par nom de base (peut masquer un recoupement sur un `package.json` de sous-projet) ; heuristique « chemin le plus long » non documentée.
- **S7** — `fin-de-plan.md` étape 5 : `copies-restantes` aussi rendue pour une copie de plan ; WORKFLOW.md §5b +8 lignes ; assertion 10 de `tester-renvois` par sous-chaîne.
- **S8** — version du mod garde-fous relevée sans changement (imposé par `tester-mods`) : reformuler l'Objectif au prochain cadrage.

## Backlog des revues P21 (non bloquant, `plans/P21/S<k>.revue.md` versées)
- **S1** — `lire-index.mjs` existe en trois copies (`plugin/bin` + mods affichage et garde-fous) : dette de duplication à synchroniser.
- **S2** — `prochaine-action.mjs` (`leverBloquant`) réécrit `Dépendances` par regex ; à factoriser au troisième écrivain de revue.
- **S4** — `rapatrier-git.mjs` : `.git.gitfile.bak` pollue `git status` après rapatriement (à exclure ou à signaler).
- **S6** — consignes d'agent dupliquées entre moteur, EXECUTANT.md et SKILL.md ; balayage `run_in_background` par regex fragile.
- **S7** — `orchestrer-plan/SKILL.md:39` dit encore « un seul à la fois » pour `lancer` : à vérifier ; `fusionnerSession` à découper.
- **S8** — `orchestrer-plan/SKILL.md:73` : « n'ouvre AUCUN worktree » sans « (série) » ; ambigu avec « Vague parallèle ».

## Backlog de revue (non bloquant)

- Backlog ancien P9 à P16 : `docs/archives/TASKS-2026-10-16.md` ; P17 à P20 : `docs/archives/TASKS-2026-12-09.md`.
