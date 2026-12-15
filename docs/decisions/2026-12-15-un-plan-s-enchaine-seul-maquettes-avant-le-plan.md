# 2026-12-15 — Un plan s'enchaîne seul : maquettes tranchées avant sa rédaction, `validation-humaine` retirée

> Issue d'un cadrage court : **Chantier à mener** (un plan, P23). Entrée : demande de l'utilisateur du
> 2026-12-15 (« moins, voire plus, d'interruption pour validation humaine entre chaque vague ; une
> validation humaine seulement pour de vrais choix à faire sur maquette, en début de plan, puis le plan
> s'enchaîne seul »), et ses trois réponses du même jour (ci-dessous, « Tranché »).
> Resserre la règle du 2026-10-14 (« `validation-humaine` a un seul critère ») : elle n'a pas tenu.
> Brief : inchangé (pas de `PROJECT_BRIEF.md` dans ce dépôt). Règles : inchangées.

## Ce qui change, en clair

- **Un plan lancé va au bout sans te demander de valider une vague.** Le mot-clé `validation-humaine`
  ne s'écrit plus dans un nouveau plan : le contrôle du plan (`verifier-plan`) le refuse.
- **Un choix d'aspect qui décide de ce qu'on construit se tranche sur maquette, avant que le plan soit
  écrit.** `/nouveau-plan` dessine la maquette (Artifact, cases à cocher, recommandation pré-cochée),
  tu coches, ton choix est écrit dans `DESIGN_SPEC.md`, et les sessions sont rédigées en le connaissant.
  C'est le seul moment où ton jugement est attendu. Projet ou plan sans choix d'aspect : rien.
- **Un jugement sur le résultat (c'est beau, c'est clair, le ton est juste) n'arrête plus rien** : la
  session le consigne dans `VALIDATION.md`, le plan continue, tu le lis à la fin.
- **Ce que tu verras** : `/orchestrer-plan P<n>` ne rend la main qu'à la fin du plan, ou sur une
  question (échec sans issue, irréversible, contrat ou objectif qui bouge), jamais sur un « oui ? ».
- **Revers, à connaître** :
  - la session de découpe est plus longue quand il y a une maquette à dessiner, et elle tourne sur Opus ;
  - un choix d'aspect que la découpe n'a pas vu venir n'arrête plus la session : elle prend l'option
    la plus sobre, l'écrit dans `VALIDATION.md`, et ce qui en dépend est construit dessus. Si ton
    avis diffère, c'est une reprise après coup ;
  - les plans déjà écrits gardent leurs arrêts jusqu'à leur clôture (retirer le mot de la ligne de
    vague, à la main, lève l'arrêt).

## Constat

Relevé du 2026-12-15 sur les dossiers voisins : **81 plans sur 265** portent `validation-humaine`, sur
105 vagues, réparties sur toutes les positions (vague 1 : 18 · vague 2 : 20 · vague 3 : 16 · vague 4 :
21 · vagues 5 à 14 : 30). La règle « un seul critère : le `PASS` demande ton jugement »
(`nouveau-plan/SKILL.md`, Étape 3) et le contrôle n°5 de `verificateur-plan` n'ont pas contenu l'usage :
toute session qui touche un écran a une ligne `N2 humain` non vide, donc toute vague d'écran devient un
arrêt admissible.

Deuxième source d'arrêt, dans les textes : `WORKFLOW.md` §1 et le « Si bloqué » du squelette de session
rangent « un jugement N2 restant à rendre » parmi les quatre critères d'arrêt d'une session, alors que §6
dit que le N2 « n'arrête pas le plan ». La contradiction se résout ici en faveur de §6.

## Tranché

| Point | Décision |
| --- | --- |
| Où se tranchent les maquettes | **Avant la rédaction du plan**, dans `/nouveau-plan` (réponse de l'utilisateur, option « avant d'écrire le plan »). Nouvelle étape conditionnelle « Maquettes à trancher », après l'investigation et la critique, avant la découpe. Écarté : une vague 1 « maquette » suivie d'un arrêt — les sessions suivantes seraient écrites sans connaître le choix. |
| Forme de la maquette | Règle existante de `CLAUDE-BASE.md` § Maquettes, inchangée : Artifact ouvert d'office, choix à cocher dans la page, recommandation pré-cochée, bouton « Copier mes choix », source dans `design/maquettes/`. |
| Domicile du choix | `DESIGN_SPEC.md`, section « Maquette — retour » (lien de l'Artifact, choix retenus) ; projet sans `DESIGN_SPEC.md` : `docs/decisions/<date>-<slug>.md`. Les `S<k>.md` le citent en « Référence ». Commité avec le plan (Étape 6). |
| Déclencheur | Un choix d'aspect, de disposition ou de variante **qui décide de ce qu'une session construit** et que `DESIGN_SPEC.md` ne tranche pas déjà. Pas un déclencheur : le jugement sur le résultat une fois construit (N2). |
| `validation-humaine` | Ne s'écrit plus. `verifier-plan.mjs` : écart n°5 dans un plan neuf ; avertissement en `--extension` sur une vague non terminée ; rien sur une vague terminée. `reprise-manuelle` reste. |
| Plans déjà écrits | **Le moteur n'est pas touché** (réponse de l'utilisateur, option « garder leurs arrêts ») : `lire-index.mjs` lit toujours le mot, `prochaine-action.mjs` rend toujours `validation-humaine`, `--valider-vague` reste. La ligne de la table de `/orchestrer-plan` reste, marquée « plans écrits avant 0.71.0 ». |
| Critères d'arrêt d'une session | Trois au lieu de quatre : irréversible ; contrat public / schéma / dépendance ; objectif qui bouge. Un choix d'aspect rencontré en route : suivre `DESIGN_SPEC.md` et la maquette ; s'ils sont muets, l'option la plus sobre, consignée dans `VALIDATION.md` (ligne « choix pris sans toi : … »), et la session continue. Un choix **produit** qui change ce qui est livré relève du critère « objectif ». |
| Ce qui arrête encore un plan | Inchangé (`WORKFLOW.md` §9c) : les `question` à options (budget de reprise épuisé, prémisse confirmée fausse, revue à bloquant sur une dépendance, conflit de fusion, session arrêtée sur un des trois critères). |
| Livraison | Plan P23 (réponse de l'utilisateur), publié en 0.71.0. |

## Grille de préparation — état final

| Dimension | État | Preuve |
| --- | --- | --- |
| problème concret | READY | demande explicite ; relevé ci-dessus (81 plans sur 265) |
| résultat visé | READY | un plan neuf ne porte aucun arrêt sur `PASS` ; `verifier-plan` le refuse |
| vérification | READY | `tests/tester-scripts.mjs` (écart n°5 ; cas `moteur-validation-humaine` et `moteur-vh-*` inchangés = preuve que les plans écrits s'arrêtent encore) ; `tests/tester-renvois.mjs` |
| périmètre | READY | `verifier-plan.mjs` · `nouveau-plan` (skill, squelette de session) · `verificateur-plan` · `WORKFLOW.md` §1, §5b, §6 · `EXECUTANT.md` · `orchestrer-plan/SKILL.md` · `mode-enquete.md` · `CLAUDE-BASE.md` · publication |
| cohérence | READY | `verifier-plan.mjs` lit `vagues[].validationHumaine` rendu par `lire-index.mjs` (l. 192) : aucune lecture nouvelle à écrire |
| risque | OPEN (déclaré) | la découpe repère-t-elle d'elle-même les choix à dessiner ? Non sondable avant usage : risque H1 de l'index de P23 |

## Suite

Plan : `plans/P23/index.md`.

Fait en 0.71.0 (P23) : tag `v0.71.0`, publié sur le dépôt de diffusion (commit `4a29ea4`).
