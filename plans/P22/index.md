# Plan P22 — Plans en parallèle : une copie par plan, fusion à la clôture, copies retirées   (rédigé par Opus)

Workflow : v0.69.1
Preuve N0 : requise
Clos : 2026-12-10
Parallèle : oui

## Objectif d'ensemble
Aujourd'hui deux plans lancés en même temps dans un projet se bloquent l'un l'autre : contrôle N0, push
et fin de tour regardent tout le dossier. Et les copies de session laissent des dossiers et des branches
derrière elles. À la fin de P22 : un plan lancé pendant qu'un autre tourne s'exécute dans sa propre copie
du projet (dossier frère `<projet>-P<n>`, branche `plan/P<n>`), se fusionne dans `main` une seule fois, à
sa clôture, et n'écrit les fichiers de suivi communs qu'à ce moment-là. Plus aucune copie ni branche ne
reste après une collecte ou une clôture. Publié en 0.70.0.
Décision : `docs/decisions/2026-12-09-plans-en-parallele-une-copie-par-plan.md` (dont « Constat du
cadrage de P22 »).

**Risques du plan** : H1 — une conversation ouverte dans un dossier frère lié au dépôt (worktree) fonctionne
avec nos hooks, le contrôle N0 et sa preuve. Ce qui la réfuterait : les mesures M1-M3 de S2 ; alors S2 rend
`FAIL prémisse` et le plan s'arrête après S1 (le retrait des copies reste acquis). H2 — après fusion de
`main` dans la branche du plan puis avance rapide de `main`, les preuves N0 des sessions restent
vérifiables. Ce qui la réfuterait : M4 de S2 ; même arrêt. H3 — le dépôt source lui-même (plugin chargé par
un réglage local au chemin absolu) peut exécuter un plan en copie. Ce qui la réfuterait : M6 de S2 ; alors
la copie de plan est refusée dans le dépôt source, avec le motif, et le plan continue. Déjà sondé au
cadrage : les copies de session restées sur disque dans quatre projets et leur cause probable.

## Sessions
| Session | Tâches | Titre | Modèle | Effort | Env. | Dépend de | Zone modifiée | Statut |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [S1](S1.md) | T1-T2 | Les copies de session sont vraiment retirées | Sonnet | high | — | — | `plugin/bin/prochaine-action.mjs` · `plugin/mods/` · `tests/tester-scripts.mjs` · `tests/fixtures/plans/` | [x] 2026-12-09 |
| [S2](S2.md) | T3 | Sonde : un plan dans un dossier frère | Sonnet | high | — | — | `docs/analyses/2026-12-09-sonde-copie-de-plan.md` | [x] 2026-12-09 |
| [S3](S3.md) | T4-T5 | Le moteur crée la copie d'un plan et y travaille | Opus | high | — | S1, S2 | `plugin/bin/prochaine-action.mjs` · `plugin/mods/` · `tests/tester-scripts.mjs` · `tests/fixtures/plans/` | [x] 2026-12-09 |
| [S4](S4.md) | T6-T7 | Les hooks reconnaissent une copie de plan | Sonnet | high | — | S2 | `plugin/hooks/` · `tests/tester-hooks.mjs` | [x] 2026-12-09 |
| [S5](S5.md) | T8-T9 | Clôture par fusion, copie de plan retirée | Opus | high | — | S3 | `plugin/bin/prochaine-action.mjs` · `plugin/mods/` · `tests/tester-scripts.mjs` · `tests/fixtures/plans/` | [x] 2026-12-09 |
| [S6](S6.md) | T10-T11 | Compatibilité entre plans, bandeau | Sonnet | medium | — | S5 | `plugin/bin/verifier-plan.mjs` · `plugin/mods/` · `tests/tester-scripts.mjs` · `tests/tester-mods.mjs` · `tests/fixtures/plans/` | [x] 2026-12-09 |
| [S7](S7.md) | T12-T13 | Textes des plans en parallèle | Sonnet | medium | — | S4, S6 | `plugin/WORKFLOW.md` · `plugin/EXECUTANT.md` · `plugin/skills/orchestrer-plan/SKILL.md` · `plugin/skills/nouveau-plan/SKILL.md` · `plugin/skills/reprendre/SKILL.md` · `plugin/skills/reprendre-echec/SKILL.md` · `plugin/skills/fin-de-tache/` · `tests/tester-renvois.mjs` | [x] 2026-12-09 |
| [S8](S8.md) | T14 | Publication 0.70.0 | Haiku | medium | — | S7 | `plugin/.claude-plugin/plugin.json` · `plugin/mods/garde-fous/.claude-plugin/plugin.json` · `plugin/mods/affichage/.claude-plugin/plugin.json` · `CHANGELOG.md` · `plugin/MIGRATION.md` · `docs/decisions/2026-12-09-plans-en-parallele-une-copie-par-plan.md` | [x] 2026-12-09 |

<!-- Statut : [ ] à faire · [x] fait, revue sans bloquant · [x]! fait, revue à bloquant non trié -->

## Ordonnancement
- **Vague 1** : S1 · S2 (aucune dépendance).
  *Pourquoi maintenant* : le retrait des copies est un défaut d'aujourd'hui, indépendant du reste ; et la
  sonde doit dire, avant qu'on écrive le moteur, si un plan peut vivre dans un dossier frère.
  - **S1** — Après la collecte d'une session parallèle, son dossier et sa branche disparaissent vraiment,
    même quand Windows retient des fichiers ; ce qui n'a pas pu partir est repris au passage suivant, et
    une commande nettoie les restes des projets. Tu le verras sur MYO, ebm-msp, extension-firefox et
    robots-compagnons : plus de dossier `agent-…` après la commande.
  - **S2** — Une mesure dit si une conversation ouverte dans un dossier frère du projet travaille
    normalement (commits, contrôle N0, fin de tour), si les preuves tiennent après la fusion finale, et ce
    qui manque dans ce dossier. Tu le verras dans `docs/analyses/2026-12-09-sonde-copie-de-plan.md`.
- **Vague 2** : S3 (après S1, S2) · S4 (après S2).
  *Pourquoi maintenant* : le moteur s'écrit sur les mesures de la sonde et sur le retrait corrigé ; les
  hooks, dans d'autres fichiers, peuvent avancer en même temps.
  - **S3** — Quand tu lances un plan alors qu'un autre est commencé, le moteur te demande « dans une
    copie » ou « ici », crée le dossier `<projet>-P<n>` et te dit d'y ouvrir la conversation. Dans la
    copie, le plan avance sur sa branche et la pousse. Tu le verras au scénario de test : deux plans, deux
    dossiers, aucun ne voit les fichiers de l'autre.
  - **S4** — Dans une copie de plan, l'ouverture de session n'avertit plus à tort que tu n'es pas sur
    `main`, annonce le bon plan, et la fin de tour juge le push sur la branche du plan. Tu le verras aux
    messages d'ouverture d'une conversation dans la copie.
- **Vague 3** : S5 (après S3).
  *Pourquoi maintenant* : la clôture fusionne ce que S3 a fait naître ; elle se teste sur une copie créée
  par le moteur.
  - **S5** — À la clôture d'un plan en copie, le moteur fusionne `main`, relance le contrôle N0 sur le
    résultat, écrit les fichiers de suivi et avance `main` ; un conflit ou un contrôle rouge t'arrête
    avec une question. Le dossier et la branche de la copie sont retirés au passage suivant dans le
    dossier principal. Tu le verras au scénario : deux plans clos, un seul `main`, aucun dossier restant.
- **Vague 4** : S6 (après S5).
  *Pourquoi maintenant* : même fichier de tests que le moteur ; écrit après lui, il ne se fusionne pas.
  - **S6** — Dès la rédaction, le contrôle du plan te dit avec quels plans ouverts il partage des
    fichiers, et lesquels. Le bandeau affiche le plan du dossier où tu es. Tu le verras à ton prochain
    `/nouveau-plan` et dans le bandeau d'une copie.
- **Vague 5** : S7 (après S4, S6).
  *Pourquoi maintenant* : les textes décrivent les gestes exacts du moteur et des hooks ; écrits après
  eux, ils ne le sont qu'une fois.
  - **S7** — Les règles et les skills disent comment lancer un second plan, ce qu'une session n'écrit
    plus tant qu'une copie de plan existe, et comment se clôt un plan en copie. Tu le verras à la
    relecture de `/orchestrer-plan` et de la fin de plan.
- **Vague 6** : S8 (après S7).
  *Pourquoi maintenant* : les projets ne reçoivent les changements qu'à la publication.
  - **S8** — Le workflow 0.70.0 est publié et installé ; la note de migration dit comment lancer deux
    plans et comment nettoyer les copies restées dans tes projets. Tu le verras à `claude plugin list`.
- **Vague 7 — clôture** : contexte (`TASKS.md`) et push. Pas de commits de code à rattraper : chaque
  session a commité les siens.
