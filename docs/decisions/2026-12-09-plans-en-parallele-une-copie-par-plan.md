# 2026-12-09 — Plans en parallèle : une copie du projet par plan, fusion à la clôture

> Issue de `/cadrer` : **Chantier à mener** (un plan). Entrée : demande de l'utilisateur (exécuter en
> même temps deux plans qui ne touchent pas, ou presque pas, aux mêmes fichiers).
> Prolonge `docs/decisions/2026-11-25-vagues-paralleles-au-choix-et-incidents.md` (parallèle à
> l'intérieur d'un plan), qui ne traitait pas le cas de deux plans à la fois.
> Brief : inchangé (pas de `PROJECT_BRIEF.md` dans ce dépôt). Règles : inchangées.

## Ce qui change, en clair

- **Deux plans peuvent s'exécuter en même temps dans un même projet.** Chaque plan lancé pendant
  qu'un autre est en cours travaille dans **sa propre copie du projet** (un dossier à part, sur sa
  branche `plan/P<n>`), avec sa propre conversation. Les deux plans ne voient pas les fichiers en
  cours l'un de l'autre : contrôle N0, commits, push et hooks restent ceux de chaque plan.
- **Le plan se rédige toujours sur `main`** (`/nouveau-plan` y pousse le plan, ce qui réserve son
  numéro). Seule l'exécution part en copie.
- **À la rédaction, tu sais si le plan est compatible** : le contrôle du plan compare ses fichiers à
  ceux des plans déjà ouverts et rend « parallélisable avec P<x> » ou la liste des fichiers communs.
- **La fusion se fait une seule fois, à la clôture du plan** : le moteur fusionne `plan/P<n>` dans
  `main`, relance le contrôle N0 sur le résultat, écrit les fichiers communs, pousse, retire la copie.
  Un conflit arrête la clôture et pose la question — il n'est jamais résolu seul.
- **Les fichiers communs à tous les plans ne s'écrivent qu'à ce moment-là**, sur `main` : `TASKS.md`,
  `STATUS.md`, `VALIDATION.md`, cases du brief, et dans ce dépôt la version du plugin et
  `CHANGELOG.md`.
- **Les copies ne traînent plus** : une copie (de plan ou de session) que le moteur n'arrive pas à
  retirer n'est plus une simple ligne « à retirer à la main ». Le retrait est corrigé, réessayé, et la
  clôture ne se déclare faite que copies retirées.
- **Revers, à connaître** :
  - dans une copie de plan, les vagues parallèles **internes** repassent en série (l'outil qui crée
    les copies de session refuse de partir d'une copie) : parallèle entre plans, pas dans chacun en
    plus ;
  - chaque copie réinstalle ses dépendances, et ce qui vit hors git (`.env`, corpus, réglages locaux)
    n'y est pas : à fournir à la création de la copie ;
  - tant qu'un plan n'est pas clos, `main` ne contient pas son travail ; plus les deux plans durent,
    plus un conflit à la fusion est possible sur le « presque » ;
  - le quota part plus vite, comme pour les vagues parallèles.

## Tranché

| Point | Décision |
| --- | --- |
| Isolation | Une copie par plan : worktree git créé par le moteur (pas par l'outil `Agent`), branche `plan/P<n>` partie de `main` à jour, poussée sur le distant à chaque fin de session (reprise à froid et cloud possibles). |
| Déclenchement | `/orchestrer-plan P<n>` crée la copie quand un autre plan est déjà en cours d'exécution dans le dépôt, puis rend le dossier où ouvrir la conversation. Un plan seul reste dans le dossier principal sur `main` : comportement 0.69 inchangé. |
| Rédaction | `/nouveau-plan` sur `main`, un plan à la fois, poussé avant toute exécution : c'est l'allocation du numéro `P<n>`. Les identifiants `T-0xx` de `TASKS.md` ne sont attribués qu'à la clôture ou restent ceux de la rédaction sur `main` — au plan de choisir, sans allocateur concurrent. |
| Compatibilité | `verifier-plan.mjs` croise les zones du plan avec celles des sessions non cochées des autres plans ouverts. Recoupement = avertissement nommant les fichiers, pas un refus : c'est l'humain qui décide de lancer quand même. |
| Fichiers communs | Interdits d'écriture dans une copie de plan (même règle que les sessions de vague parallèle, `EXECUTANT.md:89-91`) ; écrits par la clôture, sur `main`, après fusion. L'index `plans/P<n>/index.md` est propre au plan : il se coche dans la copie. |
| Fusion | À la clôture seulement. `merge --no-ff` sans réécriture des commits (la preuve N0 de chaque session reste vérifiable), puis N0 sur `main` fusionné. Conflit ou N0 rouge → `question`, copie et branche conservées. |
| Hooks et affichage | Sur `plan/P<n>` : l'avertissement « branche ≠ main » se tait ; le « plan courant » (alerte de modèle du SessionStart, bandeau du mod affichage) se déduit de la branche, plus du numéro le plus haut ; `ranger()` ne committe que les incidents de son plan et ne supprime que sa vague. |
| Retrait des copies | Défaut à corriger (signalé par l'utilisateur : les sessions échouent souvent à supprimer leurs copies). Aujourd'hui `fusionnerSession` fait un `git worktree remove` sans force et, en cas d'échec, écrit « conservée — à retirer à la main » puis continue (`prochaine-action.mjs:2557-2568`) : rien ne réessaie. Cause à établir par sonde sur les copies restantes (hypothèses : dépendances installées ou fichiers non suivis qui rendent la copie « non propre », fichiers tenus ouverts ou chemins longs sous Windows). Exigé : retrait sûr d'une copie fusionnée (rien de non fusionné n'y est perdu), nouvel essai à la clôture, clôture non déclarée tant qu'une copie du plan reste, `git worktree prune` des entrées mortes. Vaut pour les copies de session (0.69) comme pour les copies de plan. |
| Écarté | **Même dossier, zones disjointes** : refonte de la preuve N0, des hooks et des commits — écarté le 2026-10-14 et le 2026-11-25 pour ce coût. **Fusion après chaque session** : `main` toujours à jour, mais des conflits en pleine session autonome ; refusé par l'utilisateur. **Clone complet par plan** : garde les vagues internes parallèles mais dossier lourd et distant à synchroniser ; à rouvrir si la limite « série dans la copie » gêne. **Ne rien changer** : un plan à la fois, ou des copies tenues à la main comme `nova-os-nebula` / `nova-os-binary`. |

## Grille de préparation — état final

| Dimension | État | Preuve |
| --- | --- | --- |
| problème concret | READY | demande explicite ; couplages relevés : empreinte N0 de tout l'arbre (`preuve-n0.mjs:26`), gate de push et règle « code sans suivi » du Stop (`stop-contexte.mjs:53-84`, `:107-167`), `arbreTrackedSale` (`prochaine-action.mjs:1069-1077`), une seule vague en vol par dépôt (`:2469-2478`) |
| résultat visé | READY | deux plans exécutés en même temps, chacun clos par une fusion ; aucune copie restante après clôture |
| vérification | OPEN | jamais essayé : worktree créé par le moteur + session ouverte dedans + hooks (`racineDepot`) + N0 + fusion de plan + N0 après fusion → **expérience** : sonde en S1 du plan, deux plans factices sur un projet de test. Cause des échecs de retrait de copie → **sonde** en S1 (relever les copies restantes des projets et le message d'échec) |
| périmètre | READY | `orchestrer-plan`, `nouveau-plan`, `reprendre`, `fin-de-tache` (`fin-de-plan.md`), `WORKFLOW.md` §4b et §5, `EXECUTANT.md`, `prochaine-action.mjs`, `verifier-plan.mjs`, `lire-index.mjs`, `lib.mjs`, `sessionstart-contexte.mjs`, mod `affichage`, `/ranger-projets` ; mention périmée `wave.lock` (`reprendre-echec/SKILL.md:180`) |
| cohérence | OPEN | `.claude/vague-en-cours.json` et `.claude/n0/` sont-ils bien propres à chaque copie (non suivis, donc absents de la copie) ? une modification de `.claude/n0.json` par un plan et pas l'autre → à vérifier par `explorateur` en S1 ; projets dont `.git` est encore un fichier : copie de plan refusée avec le motif, comme pour les vagues |

## Constat du cadrage de P22 (`/nouveau-plan`, 2026-12-09)

- **Copies de session restées sur disque (sonde dans `C:/Users/Kovu/Projets`)** : des dossiers
  `.claude/worktrees/agent-*` restent dans MYO (5), ebm-msp (3), extension-firefox (1) et
  robots-compagnons (1) alors que `git worktree list` ne les connaît plus ; la plupart sont réduits à
  `node_modules` ou à un sous-dossier, et les branches `worktree-agent-*` restent (MYO 5,
  robots-compagnons 1). Lecture : `git worktree remove` retire l'enregistrement même quand il n'arrive pas
  à vider le dossier (fichiers retenus, chemins longs) ; le moteur lit un échec, garde la branche, ne
  réessaie pas. Les trois dossiers d'ebm-msp sont complets, `.git` compris : cas distinct, à ne pas
  supprimer sans regarder.
- **Emplacement de la copie de plan** : dossier **frère** `<projet>-P<n>` (comme `EBM-MSPv2-chutes-life`),
  pas sous `.claude/worktrees/` — une conversation ouverte dans un sous-dossier chargerait aussi le
  `CLAUDE.md` du dossier parent.
- **Mécanisme de clôture** : dans une copie, `main` ne peut pas être extrait (il l'est dans le dossier
  principal, où un autre plan peut travailler). La clôture fusionne donc `origin/main` **dans**
  `plan/P<n>`, relance N0 sur ce résultat, écrit les fichiers communs, puis avance `main` par un push en
  avance rapide (`plan/P<n>:main`). Même résultat que la ligne « Fusion » ci-dessus, sans toucher au
  dossier principal. La copie est retirée ensuite depuis le dossier principal (une copie ne se retire pas
  depuis elle-même sous Windows).
- **`racineDepot` rend le dossier principal depuis une copie** (`plugin/hooks/lib.mjs:234-243`) : chaque
  usage est à trier entre « racine de la copie » et « dossier principal » (sonde de S2, correction en S4).
- **Réponses de l'utilisateur** : plan `Parallèle : oui` ; **tant qu'une copie de plan existe, aucun plan
  n'écrit les fichiers de suivi communs avant sa clôture** — y compris celui resté dans le dossier
  principal (l'avancement se lit dans l'index de chaque plan).
- **Identifiants `T-0xx`** : ceux de la rédaction sur `main` ; une copie n'en crée pas.
- **Critique du plan** (rôle `critique-plan`), retenu : un plan en copie relancé dans le dossier principal
  est renvoyé vers sa copie ; inscription « plan commencé » dès le premier lancement ; réponse « ici »
  gardée ; pas de copie quand le `.git` du dossier principal est un fichier ; création de la copie reprise
  étape par étape ; clôture poussée vers la branche du plan **et** `main`, branche distante supprimée au
  retrait ; le dossier principal ne rebase pas une preuve locale sur une clôture entrante.

Ordre conseillé au plan : retrait des copies d'abord (défaut actuel, indépendant), puis la sonde, puis
la copie par plan — elle ne s'ouvre qu'une fois la sonde verte.

## Suite

Fait en 0.70.0 (P22) ; sonde : `docs/analyses/2026-12-09-sonde-copie-de-plan.md`. Publié le 2026-12-09
(tag `v0.70.0` sur le dépôt de diffusion). Le plugin local lit encore `plugin/` du dossier principal :
`claude plugin update workflow@templates --scope local` ne passe qu'après la fusion de P22/S8 dans `main`.
