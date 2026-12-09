# TASKS.md — bloquants et tâches en cours

## Revue des règles des projets (`docs/decisions/2026-10-08-regles-de-projet-validees.md`)

- [ ] ETP interactif · Tuto-onshape (dépôt git invalide d'abord) · torrent-uploader · annuaire-msp ·
  claude-mods · MYO · Lunii Studio upgrade · S&C · vostfr-CLI · EBM-perso
- [ ] Sans blocage, suspectes seules : cosme-diy · trieur-plex · extension-firefox · Veilleur · DrumsTraining
- Blocs clos (projets revus, P17) archivés : `docs/archives/TASKS-2026-10-16.md`

## Suites de la revue externe — plans 1 et 2 (`plans/P19/index.md`, `plans/P20/index.md`)
- [ ] À faire par l'utilisateur : retirer de `~/.claude/plugins/installed_plugins.json` l'entrée
  `workflow@templates` v0.55.0 (`projectPath` `C:\Users\kovu\Projets\Templates`), doublon dû à la casse du chemin
- [ ] Constats de la remesure, pour un plan suivant (analyse §8) : `cd` de l'orchestrateur et du relecteur ; avis
  « mods non installés » qui arrête l'orchestrateur Haiku (1 passage sur 13) ; `Plan: P<n>/S<k>/` sans `T<m>` lu comme
  commit de tâche (invalide la preuve N0) ; l'orchestrateur invente un identifiant d'agent pour `SendMessage` ;
  écart entre le protocole documenté (réponse committée) et le comportement observé de l'orchestrateur Haiku
- [ ] P14 d'EBM-MSP v2 : seul plan ouvert encore marqué `pastille` (voir `plugin/MIGRATION.md`, 0.67.0)

## Suites du plan P21 — à faire par l'utilisateur (`plans/P21/index.md`)
- [ ] Rapatriement fait le 2026-11-25 (15 projets dont MYO, sauvegardes supprimées) ; `.gitdirs` garde Outil-HE, Outils, PSA uploader (aucun dossier projet trouvé) : à trier. `rapatrier-git.mjs` refuse à tort EBM-MSPv2-chutes-life (simple worktree lié de EBM-MSPv2) et ne répare pas les worktrees liés (`git worktree repair`) : à corriger

## Plans en parallèle, copies retirées (`plans/P22/index.md`)
- T1-T2 — Les copies de session sont vraiment retirées · → plans/P22/S1.md
- T3 — Sonde : un plan dans un dossier frère · → plans/P22/S2.md
- T4-T5 — Le moteur crée la copie d'un plan et y travaille · → plans/P22/S3.md
- T6-T7 — Les hooks reconnaissent une copie de plan · → plans/P22/S4.md
- T8-T9 — Clôture par fusion, copie de plan retirée · → plans/P22/S5.md
- T10-T11 — Compatibilité entre plans, bandeau · → plans/P22/S6.md
- T12-T13 — Textes des plans en parallèle · → plans/P22/S7.md
- T14 — Publication 0.70.0 · → plans/P22/S8.md
- [ ] À faire par l'utilisateur, après S8 : `--retirer-copies` dans MYO, ebm-msp, extension-firefox, robots-compagnons ;
  apprendre à `/ranger-projets` (dossier parent, hors dépôt) les dossiers frères `<projet>-P<n>`

## Backlog des revues P21 (non bloquant, `plans/P21/S<k>.revue.md` versées)
- **S1** — `lire-index.mjs` existe en trois copies (`plugin/bin` + mods affichage et garde-fous) : dette de duplication à synchroniser.
- **S2** — `prochaine-action.mjs` (`leverBloquant`) réécrit `Dépendances` par regex ; à factoriser au troisième écrivain de revue.
- **S4** — `rapatrier-git.mjs` : `.git.gitfile.bak` pollue `git status` après rapatriement (à exclure ou à signaler).
- **S6** — consignes d'agent dupliquées entre moteur, EXECUTANT.md et SKILL.md ; balayage `run_in_background` par regex fragile.
- **S7** — `orchestrer-plan/SKILL.md:39` dit encore « un seul à la fois » pour `lancer` : à vérifier ; `fusionnerSession` à découper.
- **S8** — `orchestrer-plan/SKILL.md:73` : « n'ouvre AUCUN worktree » sans « (série) » ; ambigu avec « Vague parallèle ».

## Backlog de revue (non bloquant)

- Backlog ancien P9 à P16 : `docs/archives/TASKS-2026-10-16.md` ; P17 à P20 : `docs/archives/TASKS-2026-12-09.md`.
