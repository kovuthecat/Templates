# Plan P2 — Fixture moteur, second de deux plans (P22/S3)

## Objectif d'ensemble
Fixture dédiée aux tests du second plan et de la copie de plan — pas un plan réel. Lancé pendant que P1 est
commencé : il part dans sa copie (`<projet>-P2`, branche `plan/P2`). Une vague de deux sessions aux zones
disjointes, `Parallèle : oui` : dans la copie, elle repasse en série.

Workflow : v0.39.0
Preuve N0 : requise
Parallèle : oui

## Sessions
| Session | Tâches | Titre | Modèle | Effort | Env. | Dépend de | Zone modifiée | Statut |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [S1](S1.md) | T1 | Première session du second plan | Sonnet | medium | — | — | `src/p2a.mjs` | [ ] |
| [S2](S2.md) | T2 | Deuxième session du second plan | Haiku | low | — | — | `src/p2b.mjs` | [ ] |

## Ordonnancement
- **Vague 1** : S1 · S2.
  *Pourquoi maintenant* : les deux sessions n'ont rien en commun.
  - **S1** — La première session écrit `src/p2a.mjs`.
  - **S2** — La deuxième session écrit `src/p2b.mjs`.
