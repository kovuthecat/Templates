# Plan P23 — Un plan s'enchaîne seul : maquettes tranchées avant sa rédaction   (rédigé par Opus)

Workflow : v0.70.0
Preuve N0 : requise
Clos : 2026-12-15
Parallèle : non

## Objectif d'ensemble
Aujourd'hui un plan sur trois s'arrête entre deux vagues pour te demander un « oui » (81 plans sur 265
portent `validation-humaine`, sur toutes les vagues). À la fin de P23 : un nouveau plan n'a plus aucun
arrêt de ce genre. Un choix d'aspect qui décide de ce qu'on construit se tranche sur maquette pendant
`/nouveau-plan`, avant que les sessions soient écrites ; un jugement sur le résultat se consigne dans
`VALIDATION.md` sans rien arrêter. Les plans déjà écrits gardent leurs arrêts. Publié en 0.71.0.
Décision : `docs/decisions/2026-12-15-un-plan-s-enchaine-seul-maquettes-avant-le-plan.md`.

**Risques du plan** : H1 — pendant la découpe, `/nouveau-plan` repère de lui-même les choix d'aspect à
dessiner. Ce qui la réfuterait : sur les trois prochains plans d'un projet à écrans, une ligne « choix
pris sans toi » dans `VALIDATION.md` pour un choix qui aurait dû passer par une maquette ; alors le
déclencheur de l'étape « Maquettes à trancher » se resserre (question posée d'office sur tout plan à
écran).

## Sessions
| Session | Tâches | Titre | Modèle | Effort | Env. | Dépend de | Zone modifiée | Statut |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [S1](S1.md) | T1 | Le contrôle du plan refuse `validation-humaine` | Sonnet | medium | — | — | `plugin/bin/verifier-plan.mjs` · `tests/tester-scripts.mjs` · `tests/fixtures/plans/` | [x] 2026-12-15 |
| [S2](S2.md) | T2-T3 | Textes : maquettes avant le plan, N2 qui n'arrête rien | Sonnet | high | — | S1 | `plugin/skills/nouveau-plan/` · `plugin/agents/verificateur-plan.md` · `plugin/WORKFLOW.md` · `plugin/EXECUTANT.md` · `plugin/CLAUDE-BASE.md` · `plugin/skills/orchestrer-plan/SKILL.md` · `plugin/skills/reprendre-echec/references/mode-enquete.md` · `tests/tester-renvois.mjs` | [x] 2026-12-15 |
| [S3](S3.md) | T4 | Publication 0.71.0 | Haiku | medium | — | S2 | `plugin/.claude-plugin/plugin.json` · `plugin/mods/garde-fous/.claude-plugin/plugin.json` · `plugin/mods/affichage/.claude-plugin/plugin.json` · `plugin/mods/affichage/tests/fixtures-plan.ts` · `plugin/mods/garde-fous/tests/fixture-index.ts` · `CHANGELOG.md` · `plugin/MIGRATION.md` · `docs/decisions/2026-12-15-un-plan-s-enchaine-seul-maquettes-avant-le-plan.md` | [x] 2026-12-15 |

<!-- Statut : [ ] à faire · [x] fait, revue sans bloquant · [x]! fait, revue à bloquant non trié -->

## Ordonnancement
- **Vague 1** : S1 (aucune dépendance).
  *Pourquoi maintenant* : les textes de la vague 2 citent le message exact du refus ; écrit d'abord, il
  n'est cité qu'une fois.
  - **S1** — Un plan neuf qui porte `validation-humaine` sur une vague est refusé au contrôle, avec la
    marche à suivre (maquette avant le plan, ou jugement consigné). Un plan déjà écrit n'est pas
    touché : il s'arrête comme avant. Tu le verras à ton prochain `/nouveau-plan`, et aux tests du
    moteur restés verts sans modification.
- **Vague 2** : S2 (après S1).
  *Pourquoi maintenant* : c'est par ces textes que la découpe apprend à dessiner avant d'écrire, et
  qu'une session apprend à ne plus s'arrêter sur un jugement d'aspect.
  - **S2** — `/nouveau-plan` gagne une étape « Maquettes à trancher » : s'il reste un choix d'aspect qui
    décide de ce qu'on construit, il te présente la maquette à cocher avant d'écrire les sessions. Les
    règles ne comptent plus que trois raisons d'arrêter une session ; un jugement d'aspect rencontré en
    route est consigné dans `VALIDATION.md` et la session continue. Tu le verras à la relecture de
    `/nouveau-plan` et de `WORKFLOW.md` §1.
- **Vague 3** : S3 (après S2).
  *Pourquoi maintenant* : les projets ne reçoivent le changement qu'à la publication.
  - **S3** — Le workflow 0.71.0 est publié et installé ; la note de migration dit que les plans déjà
    écrits gardent leurs arrêts et comment en lever un à la main. Tu le verras à `claude plugin list`.
- **Vague 4 — clôture** : contexte (`TASKS.md`) et push. Pas de commits de code à rattraper : chaque
  session a commité les siens.
