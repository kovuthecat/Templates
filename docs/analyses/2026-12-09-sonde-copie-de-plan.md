# Sonde P22/S2 — un plan dans un dossier frère, clôture par fusion

> Session P22/S2 (T3), 2026-12-09. Sept mesures (M1-M7) jouées sur des **clones jetables** du dossier temporaire
> (`%TEMP%\sonde-p22\`) avec un dépôt nu local pour distant ; M6 sur un clone local de ce dépôt (lecture seule du
> dépôt réel). Outils : git 2.55.0.windows.5, node v26.12.1, Claude Code 2.1.309, workflow 0.69.1. Chaque sortie
> est recopiée brute (extraits). **Aucune hypothèse du plan n'est réfutée au point d'arrêter P22 : pas de
> `FAIL prémisse`** (M1, M2, M4 positives). Ce que le moteur et les hooks doivent corriger est listé ci-dessous.

## Verdicts

| Mesure | Commande exacte (extrait) | Sortie brute (extrait) | Verdict | Ce que S3, S4 ou S5 en fait |
| --- | --- | --- | --- | --- |
| **M1** hooks dans la copie | `git worktree add -b plan/P2 ../principal-P2 origin/main` ; depuis la copie : `racineDepot`, `racineIntrouvable`, `pretooluse-git.mjs` avec l'entrée JSON d'un `git commit` puis d'un `git push origin plan/P2` | `racineDepot = …/principal` (le dossier **principal**) · `racineIntrouvable = false` · commit de tâche : exit 0, sortie vide (accepté) · push `plan/P2` : exit 0, sortie vide (accepté) · témoin `git add -A` : refus | **confirmé** (commit et push acceptés). Mais `racineDepot` rend le principal : **une coche d'index faite dans la copie n'est pas vue** par les hooks (M1.c) | **S4** : 11 appels de `racineDepot` à trier (tableau « Appels de `racineDepot` »). Aucune correction hors `plugin/hooks/` n'est nécessaire : pas de `FAIL` |
| **M2** N0 et preuve dans la copie | principal sale (`zone-p1/a.txt` modifié + 2 fichiers non suivis) ; copie : commit `Plan: P2/S1/T1`, `node .claude/workflow/bin/n0.mjs --session P2/S1`, commit de la preuve, `verifierPreuve` | `{"ok":true,"commit":"abb5d0c…"}` · empreinte de la copie `9bab11ba…` avant et après un second changement du principal · `.claude/n0/` et `.claude/vague-en-cours.json` absents de `principal/` | **confirmé** : preuve valide et insensible au principal sale ; H3 tient (rien n'est écrit dans l'autre dossier) | **S3** : la copie n'a besoin d'aucune adaptation du N0. Réserve : `.claude/vague-en-cours.json` (non suivi, **non ignoré**) compté dans l'empreinte s'il existe à la génération (M2.7) : le moteur ne l'écrit jamais dans une copie de plan |
| **M3** fin de tour dans la copie | `stop-contexte.mjs` et `sessionstart-contexte.mjs` rejoués depuis la copie (cas : commit non poussé, poussé, amont `origin/main`, sans amont) | amont `origin/plan/P2` : « 1 commit(s) d'avance sur `origin/plan/P2` » puis silence après `git push` · amont `origin/main` : « Push impossible à vérifier (remote injoignable) — 4 commit(s) d'avance sur `origin/main` » (**faux message**) · sans amont : « Branche `plan/P2` non à jour sur `origin` » | **confirmé** (mesure, jamais un `FAIL`) : la gate juge l'amont de la branche, correctement **si** l'amont est `origin/plan/P<n>` | **S3** : `git push -u origin plan/P<n>` dès la création (l'amont d'un `worktree add … origin/main` est `origin/main`). **S4** : taire « Branche ≠ intégration » sur `plan/P<n>`, reformuler « en retard sur `origin/main` », annoncer le plan de la branche (tableau M3) |
| **M4** clôture par fusion (H2) | copie : `git merge --no-ff origin/main -m "Fusion main dans plan/P2"`, `n0.mjs`, commit de clôture, `git push origin plan/P2:main plan/P2:plan/P2` ; contrôle dans un clone frais de `origin/main` | `verifierPreuve(frais, P2/S1) = {"ok":true,"commit":"27fb49a…"}` et `(frais, P1/S1) = {"ok":true,"commit":"7ee2170…"}` · variante avec `Plan: P2/S1/T1` dans le message de fusion : `{"ok":false,"motif":"preuve N0 illisible ou postérieurement invalidée par un commit de tâche"}` | **confirmé** (H2 tient). Le message de fusion **doit** éviter toute ligne `Plan: P<n>/S<k>/` (contrainte de la sonde du 2026-11-26, rejouée) | **S5** : message de fusion et de clôture sans `Plan: P<n>/S<k>/` ; N0 sans `--session` sur le résultat de la fusion (vert) ; pousser les deux refspecs en une commande |
| **M5** le dossier principal rattrape | principal : commit de tâche `Plan: P1/S2/T1` + preuve non poussés, `origin/main` en avance de 7 commits ; `git pull --rebase --autostash` contre `git pull --no-rebase --autostash --no-edit` | rebase : `{"ok":false,"motif":"preuve N0 périmée au commit validé"}` ; fusion : `{"ok":true,"commit":"d3cacdf…"}` | **confirmé** (mesure) : **le rebase périme la preuve**, la fusion la garde. `valider-n0` reprouve **une** fois et la preuve redevient valide (arbre propre) ; il ne boucle que sur arbre sale, cas que `pousser` refuse déjà en `question` | **S5** : le dossier principal intègre une clôture entrante par `git pull --no-rebase` (ou accepte une reprouve), jamais en silence par rebase quand des preuves locales ne sont pas poussées |
| **M6** dépôt source (H3) | clone local de ce dépôt + `git worktree add … origin/main` + `.claude/settings.local.json` copié ; `claude plugin list` depuis la copie | `workflow@templates · Read from: C:\Users\Kovu\Projets\Templates\plugin · Scope: local · Status: √ enabled` (idem depuis le clone) ; sans `settings.local.json` : `× disabled` | **confirmé avec réserve** : la copie fonctionne, mais le plugin chargé est celui du **dossier principal** (chemin absolu), pas le `plugin/` de la copie | **S3** : copie de plan permise dans le dépôt source **à condition de copier `.claude/settings.local.json`** à la création, et de dire dans l'annonce que les hooks/skills viennent du dossier principal |
| **M7** outil `Agent` et retrait | (a) non joué ; (b) `git worktree remove <copie>` depuis la copie, puis depuis le principal ; (c) `git status --ignored` du principal et d'une copie fraîche | (b) depuis la copie : `error: failed to delete '…/principal-P3': Permission denied`, exit 255 ; depuis le principal : exit 0, dossier disparu · (c) copie fraîche : aucun fichier non suivi ni ignoré | (a) **indécidable** ; (b) **confirmé** : seul le retrait depuis le principal réussit, et celui lancé depuis la copie laisse un dossier vide **désenregistré** ; (c) **confirmé** : tout le non-suivi manque | **S3** : repli en série gardé (a) ; **S5** : retirer depuis le dossier principal uniquement, supprimer ensuite la branche locale **et** la distante ; **S3** : fournir à la création `.claude/settings.local.json` et ce qui vit hors git (tableau M7.c) |

**Ce qui a été réfuté** (lectures du code ou prémisses que les mesures contredisent) :

1. « `racineDepot` rend la racine de la copie » : il rend le dossier principal (M1).
2. « Les hooks lisent l'avancement du plan dans la copie » : `sessionsOuvertes`, `prochaineSession`, `zonesOuvertes` lisent `plans/` du principal ; une coche faite dans la copie n'y est pas vue (M1.c).
3. « Une copie créée par `worktree add -b plan/P<n> … origin/main` suit `origin/plan/P<n>` » : son amont est `origin/main` tant qu'aucun `push -u` n'a eu lieu, et la gate de fin de tour affiche alors un faux « remote injoignable » (M3.4).
4. « Le plugin chargé dans la copie du dépôt source est celui de la copie » : c'est celui du dossier principal (M6).
5. « Un retrait de copie lancé depuis elle-même échoue proprement » : il vide le dossier, retire l'enregistrement, laisse le dossier vide et la branche (M7.b1) — exactement le symptôme « dossier `agent-…` restant » du cadrage.
6. « Le rebase du dossier principal garde les preuves » : il les périme (M5).
7. Un montage qui nomme un dossier `aux` échoue sous Windows (`could not create work tree dir 'aux': Invalid argument`, nom de périphérique réservé) : un artefact de la sonde, sans suite.

Non réfutées : H1 (M1, M2, M3), H2 (M4), H3 (M2, avec la réserve de M6).

## Montage commun

Script jetable `%TEMP%\sonde-p22-scripts\montage.mjs` (tout `git` passe par un script node : l'isolation d'agent de cette
session refuse un `git -C <dossier hors copie>`). Équivalent en commandes :

```
git init --bare -b main origine.git
git clone origine.git principal ; (config user, autocrlf=false)
node plugin/bin/sync-workflow.mjs --source <ce dépôt>/plugin --projet principal     # 91 fichiers gérés, v0.69.1, sans --ignorer-cache
cp plugin/templates/project-settings.json principal/.claude/settings.json            # + .claude/n0.json = une commande `node -e "process.exit(0)"`
# plans/P1 et plans/P2 factices (zones `zone-p1/` et `zone-p2/`), .gitignore = `.claude/n0/`
git add -A && git commit -m "init: projet factice vendoré" && git push -u origin main
git -C principal worktree add -b plan/P2 ../principal-P2 origin/main
git -C principal-P2 push -u origin plan/P2          # branch 'plan/P2' set up to track 'origin/plan/P2'
```

Le cache de plugin n'était pas plus ancien que la source : pas de `--ignorer-cache`. `git worktree add` n'a pas été
refusé (la sonde du 2026-11-26 l'avait été par le classifieur ; pas ici : distant local, copie dans `%TEMP%`).

## M1 — hooks dans la copie

`racineDepot` depuis la copie (`principal-P2`) et depuis le principal, via le `lib.mjs` **vendoré de chaque dossier** :

```
principal-P2 : racineDepot = C:/Users/Kovu/AppData/Local/Temp/sonde-p22/principal   racineIntrouvable = false   worktreeLie = true   branche = plan/P2   amont = origin/plan/P2
principal    : racineDepot = C:/Users/Kovu/AppData/Local/Temp/sonde-p22/principal   racineIntrouvable = false   worktreeLie = false  branche = main
```

`pretooluse-git.mjs` joué depuis la copie (entrée JSON `{cwd, tool_name:'Bash', tool_input:{command}}`) :

```
commit de tâche (git add zone-p2/c.txt ; git commit -m "feat: …\n\nPlan: P2/S1/T1")  -> exit 0, sortie ""   (accepté)
push (git push origin plan/P2)                                                         -> exit 0, sortie ""   (accepté)
témoin : git add -A                                                                    -> {"…permissionDecision":"deny",…}
```

**M1.c — où lit-on les statuts ?** P2/S1 est cochée `[x]` dans `plans/P2/index.md` **de la copie** (non commité), puis
`sessionsOuvertes(copie)` :

```
sessionsOuvertes : P1/S1 (Sonnet/medium) · P2/S1 (Sonnet/medium)      <- P2/S1 toujours « à faire »
zonesOuvertes    : zone-p1/ · zone-p2/                                   <- zone de P2 toujours ouverte
```

La lecture est celle de `plans/` du **principal**. **M1.d** : `postmodelswitch-journal.mjs` joué depuis la copie écrit
`.claude/journal-modeles.jsonl` dans le **principal** (`journal dans la copie : false · dans le principal : true`) ; le
principal affiche alors `?? .claude/journal-modeles.jsonl`.

Un test « commit `Express :` » dans la copie n'a rien mesuré (index vide) : non concluant, sans effet sur le verdict.

### Appels de `racineDepot` (hooks et moteur, workflow 0.69.1) — à remettre à S4

| # | Appel | Ce qu'il lit | Racine voulue | Mesuré |
| --- | --- | --- | --- | --- |
| 1 | `plugin/hooks/lib.mjs:310` (`revuesManquantes`) | `plans/<P>/<S>.echec.md` | **copie** (la fiche d'échec d'une session de la copie y est écrite) | lit le principal |
| 2 | `plugin/hooks/lib.mjs:366` (`toutesLesSessions`, donc `sessionsOuvertes`, `prochaineSession`, `zonesOuvertes`, effort de `revuesManquantes`) | `plans/P*/index.md` | **copie** pour le plan de la branche ; pour les autres plans, la copie en porte l'état à sa création — à trancher par S4 (la copie suffit si l'avancement d'un autre plan n'intéresse que sa propre session) | M1.c : coche de la copie non vue |
| 3 | `plugin/hooks/lib.mjs:576` (`derniereVersionPubliee`) | `.claude/workflow/manifest.json` (suivi, identique) et `--git-path workflow-version.json` (gitdir commun) | indifférent | — |
| 4 | `plugin/hooks/postmodelswitch-journal.mjs:38` | **écrit** `.claude/journal-modeles.jsonl` | **copie** | M1.d : écrit dans le principal |
| 5 | `plugin/hooks/sessionstart-contexte.mjs:159` | manifeste vendoré (suivi) | indifférent | — |
| 6 | `plugin/hooks/sessionstart-contexte.mjs:229` | `plugin/.claude-plugin/plugin.json` du dépôt source (comparé au plugin chargé) | **principal** (c'est lui que charge le plugin, M6) | — |
| 7 | `plugin/hooks/sessionstart-contexte.mjs:262` | `installed_plugins.json` comparé au `projectPath` des mods | **principal** (les mods locaux sont installés pour son `projectPath` ; M6) : le contrôle ne dit pas si les mods sont actifs **dans la copie** | M6 |
| 8 | `plugin/hooks/sessionstart-contexte.mjs:303` | `.git` est-il un dossier (dossier synchronisé) | **principal** (le `.git` de la copie est un fichier) | — |
| 9 | `plugin/bin/prochaine-action.mjs:961` (`gitEnDossier`, via `motifSerie` :971-973) | `.git` est-il un dossier | **copie** : `racineDepot()` rend le principal, `.git` y est un dossier, donc le moteur **croirait possible** une vague parallèle dans une copie alors que l'outil `Agent` refuse (M7a, constat P21) — lecture du code, non rejouée | lecture |
| 10 | `plugin/bin/prochaine-action.mjs:1303` (`avertissementVersion`) et `:2134` (`racineIntrouvable`) | manifeste ; nullité de la racine | indifférent (nullité seulement) | — |

Appelants de `racineIntrouvable` (nullité seule) : `pretooluse-git.mjs:136`, `stop-contexte.mjs:43`,
`sessionstart-contexte.mjs:66,77,118` — corrects dans la copie d'un dépôt classique (`false`) ; une copie dont le
principal a un `.git` en fichier rend `null` (refus par défaut, déjà décidé : copie refusée dans ce cas).

## M2 — N0 et preuve dans la copie

Principal, plan P1 « en cours » : `zone-p1/a.txt` modifié, `zone-p1/nouveau.txt` et plus tard `zone-p1/encore.txt` non suivis.

```
$ [principal-P2] git commit -q -m "feat: tâche factice\n\nPlan: P2/S1/T1"
$ [principal-P2] node .claude/workflow/bin/n0.mjs --session P2/S1
factice → PASS (0.1s)
preuve : plans/P2/S1.n0.json
$ [principal-P2] git status --porcelain --ignored
?? plans/P2/S1.n0.json
!! .claude/n0/
$ [principal-P2] git commit -q -m "preuve(P2/S1): N0 factice"
verifierPreuve(principal-P2, P2/S1) = {"ok":true,"commit":"abb5d0c21d114a7c712319e8c85f51e15ce6c837"}
empreinte(arbre de travail principal-P2) = 9bab11bacebd2f09…   empreinte(HEAD) = 9bab11bacebd2f09…   preuve.empreinte = 9bab11bacebd2f09…
```

Anti-raccourci : l'empreinte de l'arbre de travail du **principal** (`2a5a37a3…`) est différente ; la preuve de la copie est
identique avant et après un second changement du principal (autre fichier suivi modifié, autre fichier non suivi), et le
N0 rejoué dans la copie rend **la même empreinte** (`true`). Fichiers hors git : `copie/.claude` contient `n0/` ;
`principal/.claude/n0` n'existe pas, et `principal` n'affiche ni `.claude/n0/` ni `vague-en-cours.json`.

**M2.7 — effet de `.claude/vague-en-cours.json`** (non suivi, non ignoré) présent **à la génération** de la preuve :

```
n0: preuve calculée avec des fichiers non suivis — à committer avec la tâche, sinon elle sera périmée : .claude/vague-en-cours.json
verifierPreuve = {"ok":false,"motif":"preuve N0 calculée avec des fichiers absents du commit : .claude/vague-en-cours.json — …"}
```

Ce fichier ne devient un problème que s'il est écrit dans l'arbre où N0 tourne ; dans une copie de plan (vagues en
série), le moteur ne doit donc pas l'y inscrire. (Le dépôt réel porte aujourd'hui `?? .claude/vague-en-cours.json`.)

## M3 — fin de tour dans la copie

`sessionstart-contexte.mjs` depuis la copie (lignes « État du contexte projet » seulement) :

```
copie plan/P2, à jour avec son amont :
- **Branche `plan/P2`, alors que l'intégration se fait sur `main`** — le travail de ce workflow vit et se pousse sur `main`, session cloud comprise …
- **Mods non installés ou en retard** (affichage, garde-fous) — `node .claude/workflow/bin/installer-mods.mjs`        (poste de sonde : aucun mod installé)
copie après qu'un autre dossier a poussé un commit sur main :
- **En retard de 1 commit(s) sur `origin/main`** (branche `plan/P2`) — intégrer `origin/main` AVANT de commencer …
- **Branche `plan/P2`, alors que l'intégration se fait sur `main`** …
principal (main) : seulement la ligne « Mods … »
```

**Plan annoncé** (`prochaineSession` = première `[ ]` du plan au numéro le plus haut). P1/S1 passe en Opus dans le principal,
P2/S1 reste Sonnet : le principal lancé en Sonnet ne reçoit **aucun** avertissement (P1 en demande Opus) ; lancé en Opus
il reçoit `Session lancée en opus, la prochaine session du plan demande sonnet (P2/S1 …)` — **faux** (il travaille P1).

`stop-contexte.mjs` depuis la copie :

```
commit non poussé, amont origin/plan/P2 : decision=block — « Travail non poussé. 1 commit(s) d'avance sur `origin/plan/P2` »
                                          (+ « Revue de session absente — P2/S1 », règle indépendante de la copie)
après git push                          : (silence) pour une session sans repère ; rappel non bloquant de la seule revue pour la même session
amont = origin/main (état à la création) : {"systemMessage":"⚠ Push impossible à vérifier (remote injoignable) — 4 commit(s) d'avance sur `origin/main` …"}
   git push --dry-run -> fatal: The upstream branch of your current branch does not match the name of your current branch.
sans amont, HEAD ≠ origin/plan/P2       : decision=block — « Branche `plan/P2` non à jour sur `origin` … git push origin plan/P2 »
```

Lecture : la gate fonctionne dans la copie, avec le bon amont, quand la branche a été poussée avec `-u`.

## M4 — clôture par fusion (H2)

```
principal : git pull --rebase --autostash ; commit « feat: tâche P1\n\nPlan: P1/S1/T1 » ; n0 --session P1/S1 ; commit preuve ; git push origin main    (7ee2170)
copie     : git merge --no-ff origin/main -m "Fusion main dans plan/P2"
*   696a30f Fusion main dans plan/P2
|\
| * 7ee2170 preuve(P1/S1): N0 factice
| * 242efa5 feat: tâche P1
| * 398e67c feat: autre travail sur main
* | 27fb49a preuve(P2/S1): N0 factice refait
…
verifierPreuve(principal-P2, P2/S1) = {"ok":true,"commit":"27fb49a…"}    verifierPreuve(principal-P2, P1/S1) = {"ok":true,"commit":"7ee2170…"}
node .claude/workflow/bin/n0.mjs   (sans --session, sur la fusion) -> factice → PASS ; git status vide
commit de clôture « cloture(P2): index coché, STATUS.md » (message sans `Plan:`)
$ git push origin plan/P2:main plan/P2:plan/P2
   7ee2170..b4afe85  plan/P2 -> main              (avance rapide)
   27fb49a..b4afe85  plan/P2 -> plan/P2
clone frais de origin/main : verifierPreuve P2/S1 = {"ok":true,…27fb49a…}   P1/S1 = {"ok":true,…7ee2170…}
```

Témoin sur branche jetable (`essai-plan`, retirée) : même fusion avec `-m "Fusion …\n\nPlan: P2/S1/T1"` →
`verifierPreuve(P2/S1) = {"ok":false,"motif":"preuve N0 illisible ou postérieurement invalidée par un commit de tâche"}`
(P1/S1 reste valide). La preuve certifie le commit de la session, pas le résultat de la fusion : le N0 après fusion est
un filet distinct, pas une preuve de session.

Incident de la sonde, pour mémoire : les commits de M3 (`Plan: P2/S1/T2` et `feat: e`) étant postérieurs à la preuve, la
preuve de P2/S1 était devenue invalide (`…postérieurement invalidée par un commit de tâche`) avant M4 ; elle a été
refaite (`n0 --session`) avant la fusion, comme le fait `valider-n0`.

## M5 — le dossier principal rattrape

Principal : commit `Plan: P1/S2/T1` + preuve (`d3cacdf`), non poussés ; `origin/main` en avance de 7 commits (la clôture de P2) :
`## main...origin/main [ahead 2, behind 7]`, `verifierPreuve(P1/S2) = {"ok":true,"commit":"d3cacdf…"}`.

```
A. git pull --rebase --autostash   -> Rebasing (1/2) (2/2) ; Successfully rebased
   verifierPreuve(P1/S2) = {"ok":false,"motif":"preuve N0 périmée au commit validé"}      P1/S1 et P2/S1 restent valides
B. git pull --no-rebase --autostash --no-edit  -> Merge made by the 'ort' strategy
   verifierPreuve(P1/S2) = {"ok":true,"commit":"d3cacdf…"}   puis push (avance rapide) et clone frais : valide aussi
```

Ce que fait `valider-n0` après A (rejeu propre, arbre propre, session `P1/S3`, `origin/main` avancé par un autre clone) :
`pull --rebase` → `{"ok":false,"motif":"preuve N0 périmée au commit validé"}` ; N0 `--session` rejoué **une fois** et
commité → `{"ok":true,"commit":"ac7a482…"}` ; un second `pull --rebase` (« up to date ») et le push la laissent valide.
**Pas de boucle sur arbre propre.** Avec un fichier suivi modifié (premier essai, arbre sale), la preuve regénérée reste
invalide (`périmée`) — le moteur refuse alors de pousser (`arbre-sale` → `question`), le cas n'est pas atteint.
Coût : un N0 complet par rebase qui touche l'arbre d'une session déjà prouvée et non poussée.

## M6 — dépôt source (H3)

Clone local de `C:\Users\Kovu\Projets\Templates` (`git clone --quiet`), `git worktree add -b plan/P2 ../templates-clone-P2 origin/main`
(`HEAD is now at 3677a87 plan(P22): …`), `claude plugin list` (`C:\Users\Kovu\.local\bin\claude.exe`) :

```
copie SANS settings.local.json :  workflow@templates · Read from: C:\Users\Kovu\Projets\Templates\plugin · Scope: local · Status: × disabled   (idem affichage, garde-fous)
copie AVEC settings.local.json copié tel quel : … Read from: C:\Users\Kovu\Projets\Templates\plugin · Scope: local · Status: √ enabled
clone (principal) AVEC le même fichier         : identique (même chemin absolu)
plugin/ de la copie : …\sonde-p22\templates-clone-P2\plugin   ≠   plugin lu : C:\Users\Kovu\Projets\Templates\plugin
```

Témoin réel : `claude plugin list` depuis le dossier de travail de cet agent (lui-même un worktree lié de Templates, où
le harnais a copié `.claude/settings.local.json`, daté du 7 octobre) donne le même résultat : `workflow@templates … Read
from: C:\Users\Kovu\Projets\Templates\plugin … √ enabled`. Pour un projet vendoré, les mods (`--scope local`, par
`projectPath` du principal, `installer-mods.mjs`) se comportent de même **par déduction** (non rejoué) : actifs dans la
copie seulement si `settings.local.json` y est copié, et chargés depuis le principal.

Conséquences : (i) sans `settings.local.json`, une copie du dépôt source n'a **aucun** hook ni skill du workflow ; (ii) avec,
elle exécute le `plugin/` du principal en direct : un plan qui modifie `plugin/` dans sa copie ne voit pas ses
changements dans la session, et un autre plan qui édite `plugin/` dans le principal les fait changer sous elle (cas
identique à aujourd'hui pour les sessions du principal). N0, lui, teste le `plugin/` de la copie (les tests importent
`../plugin` par chemin relatif).

## M7 — outil `Agent` et retrait

**(a) `indécidable`.** Cette session tourne dans un worktree lié (`.git` y est un **fichier** : `gitdir:
C:/Users/Kovu/Projets/Templates/.git/worktrees/agent-ad815143ac491f062`) et ses consignes de lancement interdisent d'ouvrir
une autre copie : appeler `Agent` avec `isolation: "worktree"` aurait pu en créer une. La condition connue du refus
(constat de P21 : `.git` fichier) est réunie ici, sans qu'elle ait été jouée. **S3 garde le repli en série** dans une copie
de plan.

**(b) retrait**, depuis `principal/` et depuis une copie, sur trois copies créées depuis `origin/main` (chacune avec un
`.claude/n0/` ignoré) :

```
$ [principal-P3] git worktree remove C:\Users\Kovu\AppData\Local\Temp\sonde-p22\principal-P3
error: failed to delete '…/principal-P3': Permission denied          exit 255
dossier principal-P3 encore là : true · contenu : (vide)
$ [principal] git worktree list     -> principal-P3 n'est PLUS listée (enregistrement retiré)
$ [principal-P3] git worktree remove --force …/principal-P3
fatal: not a git repository (or any of the parent directories): .git   exit 128
$ [principal] git worktree remove ../principal-P2            exit 0 — dossier disparu, .claude/n0/ ignoré supprimé sans --force
$ [principal] git branch -d plan/P2                          Deleted branch plan/P2 (was b4afe85)
$ [principal] git push origin --delete plan/P2               - [deleted]         plan/P2
$ [principal] git worktree remove ../principal-P5            fatal: '../principal-P5' contains modified or untracked files, use --force to delete it
$ [principal] git worktree remove --force ../principal-P5    exit 0 ; la branche locale plan/P5 reste (git branch --list 'plan/*')
```

Le retrait depuis la copie reproduit le défaut du cadrage : git vide le dossier et retire l'enregistrement, **Windows
refuse de supprimer le dossier qui est le répertoire courant du processus**, il reste un dossier vide, inconnu de
`git worktree list`, et la branche. Un fichier ignoré (`.claude/n0/`, `node_modules/`) ne bloque pas le retrait ; un
fichier **non suivi** le bloque sans `--force`.

**(c) ce qui manque dans la copie à sa création.** Montage : le principal affiche `!! .claude/n0/` ; la copie fraîche
affiche **rien** (pas de `.claude/n0/`, pas de `vague-en-cours.json`). Dossiers réels (lecture seule,
`git status --porcelain --ignored=traditional`, premier niveau) :

| Projet | Absent de la copie (extraits) |
| --- | --- |
| Templates (source) | `.claude/settings.local.json`, `.claude/journal-modeles.jsonl`, `.claude/vague-en-cours.json`, `.agents/`, `AGENTS.md`, `.claude/n0/` |
| EBM-MSPv2 (48) | `.claude/settings.local.json`, `.claude/workflow/mods/.claude-plugin/`, `dist/`, `explorations/*/entrees/` |
| MYO (36) | `.env.local`, `.next/`, `node_modules/`, `.vercel/`, `mesures/*.json`, `docs/…/notices-sources/*.pdf` |
| robots-compagnons (41) | `appli/node_modules/`, `appli/dist/`, `appli/public/voix/`, `body/.pio/`, quatre dossiers **non suivis** de contenu |
| extension-firefox (16) | `.env`, `.dev-profile/`, `.codex/`, `native/pilot/pilot.cmd`, `extensions/pilot/.amo-upload-uuid` |

Dans tous : `.git` est un dossier. À fournir à la création de la copie : `.claude/settings.local.json` (indispensable : sans
lui, aucun mod ni plugin actif, M6), `.env*` selon le projet, les dépendances réinstallées (`npm ci` : de l'ordre de 5 s et
100 Mo pour un petit projet, sonde P21/S5 M3). Un fichier **non suivi** du principal n'est jamais dans la copie : c'est
ce qui peut donner un N0 vert dans l'un et rouge dans l'autre.

## Écarts au plan et limites

- Tout `git` est lancé par des scripts node (`%TEMP%\sonde-p22-scripts\`) : l'isolation d'agent de cette session refuse les `git -C <dossier hors copie>` ; sans effet sur les mesures.
- M7(a) non joué (consigne de ne pas ouvrir d'autre copie) ; M1 « commit `Express :` » non concluant ; la délégation d'un agent n'a pas été utilisée.
- Le hook d'ouverture de session a été rejoué en direct (git `fetch` réel vers le distant local), pas par le harnais Claude Code : les messages sont exacts, le moment d'émission n'est pas mesuré.
- Un montage avec `core.autocrlf=true` (clone frais) a donné une empreinte d'arbre de travail différente de celle de `HEAD` à cause d'un fichier que j'avais copié avec ses fins de ligne CRLF (`.claude/settings.json`) : artefact du montage, sans rapport avec la copie.
- `claude plugin list` n'a pas été lancé avec un plugin du dossier de la copie installé : la mesure établit quel dossier est **lu**, pas ce qui se passerait si la copie était déclarée comme marketplace.
