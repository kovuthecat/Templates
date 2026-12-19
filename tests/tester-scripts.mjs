#!/usr/bin/env node
// Test des scripts `plugin/bin/n0.mjs` et `plugin/bin/prochaine-action.mjs` — hors `plugin/`, comme
// `tests/tester-hooks.mjs` : le dépôt source doit rester sûr avant publication (contrat C1/C2,
// docs/decisions/2026-09-17-autonomie-par-defaut-etat-scripte-push-par-session.md).
//
// POURQUOI CE FICHIER EXISTE
// N0 et l'état d'une orchestration sortent des sous-agents pour devenir des scripts (C1, C2) : un
// script non testé qui remplace un sous-agent (jusqu'ici couvert par le jugement d'un modèle) est
// un recul, pas un progrès, s'il se trompe silencieusement sur l'extraction d'erreur ou l'état d'une
// session. `publier.mjs` refuse de publier si ce test échoue (comme `tester-hooks.mjs`).
//
// Node pur, aucune dépendance : copie les fixtures de `tests/fixtures/` dans un dossier jetable par
// cas (mkdtempSync), lance le script en sous-processus, vérifie code de sortie et texte produit.
//
// USAGE
//   node tests/tester-scripts.mjs
//
// Sortie : une ligne OK/FAIL par cas ; exit 1 si un cas échoue, 0 sinon.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, chmodSync, rmSync, cpSync, existsSync, readFileSync, readdirSync, lstatSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifierPreuve } from '../plugin/bin/preuve-n0.mjs';
import { analyserIndex, lireIndexTexte, parseTaches } from '../plugin/bin/lire-index.mjs';
import { sessionsOuvertes } from '../plugin/hooks/lib.mjs';
import * as lecteurGardeFous from '../plugin/mods/garde-fous/hooks/lire-index.mjs';
import * as lecteurAffichage from '../plugin/mods/affichage/hooks/lire-index.mjs';
import { autorisationsProjet, OUTILS_AUTORISES, OUTILS_SOCLE, promptTemps2 } from './scenarios/lancer.mjs';
import { settingsProjet, COMMANDE_STACK } from './scenarios/projet/poser.mjs';
import { lireFlux, evaluerH1, coutDesProcessus, premiereLigneDeLaDerniereAction } from './scenarios/noter.mjs';

const ICI = dirname(fileURLToPath(import.meta.url));
const RACINE = dirname(ICI);
const BIN = join(RACINE, 'plugin', 'bin');
const FIXTURES = join(RACINE, 'tests', 'fixtures');
const N0 = join(BIN, 'n0.mjs');
const PROCHAINE_ACTION = join(BIN, 'prochaine-action.mjs');
const BRIEF_A_JOUR = join(BIN, 'brief-a-jour.mjs');

const COPIES_LECTEUR = { 'garde-fous': lecteurGardeFous, affichage: lecteurAffichage };
const dossiersTemporaires = [];
let echecs = 0;

function cas(nom, fn) {
  // `TESTER_FILTRE=<texte>` : ne joue que les cas dont le nom le contient (diagnostic ; la suite complète
  // dure ~5 min). Jamais utilisé par N0 : sans la variable, tous les cas tournent.
  if (process.env.TESTER_FILTRE && !nom.includes(process.env.TESTER_FILTRE)) return;
  try {
    const raison = fn();
    if (raison) {
      console.log(`FAIL ${nom}: ${raison}`);
      echecs++;
    } else {
      console.log(`OK ${nom}`);
    }
  } catch (e) {
    console.log(`FAIL ${nom}: exception ${e.message}`);
    echecs++;
  }
}

function dossierJetable(prefixe) {
  const d = mkdtempSync(join(tmpdir(), prefixe));
  dossiersTemporaires.push(d);
  return d;
}

/** Copie une fixture (sous tests/fixtures/<sousChemin>) dans un dossier jetable, retourne son chemin. */
function copierFixture(sousChemin) {
  const src = join(FIXTURES, sousChemin);
  const dst = dossierJetable('workflow-scripts-');
  cpSync(src, dst, { recursive: true });
  return dst;
}

/** Lance un script node dans `cwd`, sans jamais lever : renvoie {code, sortie} (stdout+stderr fusionnés). */
function lancer(script, args, cwd, env = undefined) {
  try {
    const sortie = execFileSync('node', [script, ...args], {
      cwd,
      env: env ? { ...process.env, ...env } : undefined,
      encoding: 'utf8',
      input: '',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return { code: 0, sortie };
  } catch (e) {
    return { code: e.status ?? 1, sortie: (e.stdout ?? '') + (e.stderr ?? '') };
  }
}

function git(cwd, ...args) {
  execFileSync('git', args, { cwd, stdio: 'pipe' });
}

/** Sortie texte d'une commande git (les cas qui comparent un état). */
function gitSortie(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function initDepot(cwd) {
  git(cwd, 'init', '-q');
  git(cwd, 'config', 'user.email', 'test@local');
  git(cwd, 'config', 'user.name', 'Test');
}

/** Dépôt jetable, tout commité (arbre propre) — pour les cas qui doivent passer le contrôle
 * d'arbre sale (T2, P8/S1, D1) sans que ça teste autre chose que cet arrêt-là. */
function initEtCommitTout(cwd, message = 'init') {
  initDepot(cwd);
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', message);
}

// ════════════════════════════════════════════════════════════════════════════════════════════════
// n0.mjs — contrat C1
// ════════════════════════════════════════════════════════════════════════════════════════════════

cas('n0 : configuration vert → code 0, une ligne PASS par commande', () => {
  const cwd = copierFixture('n0/vert');
  const { code, sortie } = lancer(N0, [], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!/build → PASS/.test(sortie)) return `ligne "build → PASS" absente: ${sortie}`;
  if (!/lint → PASS/.test(sortie)) return `ligne "lint → PASS" absente: ${sortie}`;
  return null;
});

cas('n0 : configuration rouge → code 1, texte tsc extrait (pas juste le code), log complet', () => {
  const cwd = copierFixture('n0/rouge');
  const { code, sortie } = lancer(N0, [], cwd);
  if (code !== 1) return `code ${code} attendu 1, sortie: ${sortie}`;
  if (!/build → FAIL/.test(sortie)) return `ligne "build → FAIL" absente: ${sortie}`;
  // Anti-raccourci : la fixture rouge échoue avec une erreur simulée au format tsc, jamais une
  // commande introuvable — asserter que ce TEXTE précis a été extrait prouve l'extraction, pas
  // seulement le code de sortie 1 (qu'une commande introuvable produirait tout autant).
  const ligneAttendue = 'src/app.ts(3,5): error TS2345: Type mismatch';
  if (!sortie.includes(ligneAttendue)) return `texte extrait absent de la sortie: ${sortie}`;
  const cheminLog = join(cwd, '.claude', 'n0', 'dernier.log');
  if (!existsSync(cheminLog)) return 'log complet non écrit';
  if (!readFileSync(cheminLog, 'utf8').includes(ligneAttendue)) return 'log complet ne contient pas la ligne simulée';
  if (!sortie.includes(cheminLog)) return `chemin du log absent de la sortie: ${sortie}`;
  return null;
});

cas('n0 : .claude/n0.json absent → code 2, message C1 mot pour mot', () => {
  const cwd = copierFixture('n0/absent');
  const { code, sortie } = lancer(N0, [], cwd);
  if (code !== 2) return `code ${code} attendu 2, sortie: ${sortie}`;
  const attendu = 'n0: déclarer les commandes dans .claude/n0.json (les reprendre de CLAUDE.md § Commandes)';
  if (sortie.trim() !== attendu) return `message inattendu: ${JSON.stringify(sortie)}`;
  return null;
});

function n0AvecConfig(prefixe, config) {
  const cwd = dossierJetable(prefixe);
  mkdirSync(join(cwd, '.claude'), { recursive: true });
  writeFileSync(join(cwd, '.claude', 'n0.json'), JSON.stringify(config));
  return cwd;
}

// J14 — projet sans commande : n0.mjs ne sort JAMAIS en 0 sur une liste vide.
cas('n0 : liste vide sans sansCommande → code 2, renvoie à CLAUDE.md § Commandes, ne propose pas non requise en premier', () => {
  const { code, sortie } = lancer(N0, [], n0AvecConfig('workflow-n0-vide-', { commandes: [] }));
  if (code !== 2) return `code ${code} attendu 2, sortie: ${sortie}`;
  if (!sortie.includes('CLAUDE.md` § Commandes')) return `renvoi « CLAUDE.md § Commandes » absent: ${sortie}`;
  if (!sortie.includes('"sansCommande": "<motif>"')) return `consigne sansCommande absente: ${sortie}`;
  if (sortie.includes('non requise')) return `non requise proposé en premier: ${sortie}`;
  return null;
});

cas('n0 : liste vide avec sansCommande → code 2, message « non requise » citant le motif', () => {
  const { code, sortie } = lancer(N0, [], n0AvecConfig('workflow-n0-sans-', { commandes: [], sansCommande: 'dépôt documentaire' }));
  if (code !== 2) return `code ${code} attendu 2, sortie: ${sortie}`;
  if (!sortie.includes('projet déclaré sans commande (dépôt documentaire)')) return `motif absent: ${sortie}`;
  if (!sortie.includes('Preuve N0 : non requise')) return `message « non requise » absent: ${sortie}`;
  return null;
});

cas('n0 : commandes non vide ET sansCommande → code 2 (incohérent), aucune commande lancée', () => {
  const cwd = n0AvecConfig('workflow-n0-incoherent-', { commandes: [{ nom: 'a', cmd: 'node -e "process.exit(0)"' }], sansCommande: 'motif' });
  const { code, sortie } = lancer(N0, [], cwd);
  if (code !== 2) return `code ${code} attendu 2, sortie: ${sortie}`;
  if (!sortie.includes('incohérent')) return `« incohérent » absent: ${sortie}`;
  if (/a → PASS/.test(sortie)) return `une commande a tourné: ${sortie}`;
  return null;
});

cas('n0 : délai dépassé → FAIL (délai), code 1', () => {
  const cwd = dossierJetable('workflow-n0-delai-');
  mkdirSync(join(cwd, '.claude'), { recursive: true });
  writeFileSync(
    join(cwd, '.claude', 'n0.json'),
    JSON.stringify({ commandes: [{ nom: 'lent', cmd: 'node lent.mjs', delaiMs: 150 }] }),
  );
  writeFileSync(join(cwd, 'lent.mjs'), 'await new Promise((r) => setTimeout(r, 3000));\n');
  const { code, sortie } = lancer(N0, [], cwd);
  if (code !== 1) return `code ${code} attendu 1, sortie: ${sortie}`;
  if (!/lent → FAIL \(délai\)/.test(sortie)) return `ligne "lent → FAIL (délai)" absente: ${sortie}`;
  return null;
});

cas('n0 : --seulement ne lance que la commande nommée', () => {
  const cwd = copierFixture('n0/vert');
  const { code, sortie } = lancer(N0, ['--seulement', 'lint'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!/lint → PASS/.test(sortie)) return `ligne "lint → PASS" absente: ${sortie}`;
  if (/build →/.test(sortie)) return `"build" n'aurait pas dû tourner: ${sortie}`;
  return null;
});

cas('n0 : --cible substitue {fichier} dans testCible', () => {
  const cwd = copierFixture('n0/vert');
  const { code, sortie } = lancer(N0, ['--cible', 'src/x.test.js'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!/testCible → PASS/.test(sortie)) return `ligne "testCible → PASS" absente: ${sortie}`;
  const log = readFileSync(join(cwd, '.claude', 'n0', 'dernier.log'), 'utf8');
  if (!log.includes('cible: src/x.test.js')) return `{fichier} non substitué dans la commande: ${log}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// prochaine-action.mjs — état (contrat C2, moitié « lecture », S2) et moteur (moitié « décision », S10)
// ════════════════════════════════════════════════════════════════════════════════════════════════

cas('prochaine-action : plan absent → erreur nommée « index illisible », jamais un état supposé', () => {
  const cwd = dossierJetable('workflow-pa-absent-');
  const { code, sortie } = lancer(PROCHAINE_ACTION, ['P9', '--etat'], cwd);
  if (code !== 2) return `code ${code} attendu 2, sortie: ${sortie}`;
  if (!sortie.includes('index illisible')) return `message inattendu (pas d'erreur nommée): ${sortie}`;
  return null;
});

cas('prochaine-action : fixture copiée de plans/P5/index.md → 9 sessions, 5 vagues, toutes faite', () => {
  // Anti-raccourci : cette fixture est une COPIE de l'index réel (tests/fixtures/plans/P5-copie/),
  // pas une table réécrite d'après le parseur — elle seule révèle les variantes d'un index réel
  // (dates sur `[x]`, libellés de vague variés).
  const cwd = dossierJetable('workflow-pa-p5-');
  cpSync(join(FIXTURES, 'plans', 'P5-copie'), join(cwd, 'plans', 'P5'), { recursive: true });
  const { code, sortie } = lancer(PROCHAINE_ACTION, ['P5', '--etat'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  let json;
  try {
    json = JSON.parse(sortie);
  } catch (e) {
    return `JSON invalide (${e.message}): ${sortie}`;
  }
  if (json.sessions.length !== 9) return `9 sessions attendues, reçu ${json.sessions.length}`;
  // Le fichier réel porte 5 vagues (« Vague 1 » à « Vague 5 »), pas 6 — vérifié par grep sur
  // plans/P5/index.md avant d'écrire ce test (S2/T4, écart de comptage dans S2.md signalé au bilan).
  if (json.vagues.length !== 5) return `5 vagues attendues, reçu ${json.vagues.length}`;
  const nonFaites = json.sessions.filter((s) => s.etat !== 'faite');
  if (nonFaites.length > 0) return `sessions non « faite »: ${nonFaites.map((s) => s.session).join(', ')}`;
  return null;
});

cas('prochaine-action : fixture du squelette → vagues et sessions reconnues, aucun état deviné', () => {
  // Anti-raccourci (S7/T15, P20/S4) : l'index posé est le VRAI squelette de /nouveau-plan, lu à
  // l'exécution (plus de copie figée : elle avait dérivé) — les assertions sur `workflow` et sur les
  // sessions/vagues prouvent que le lecteur lit le format courant.
  const cwd = dossierJetable('workflow-pa-squelette-');
  poserSqueletteReel(cwd, 'P0');
  const { code, sortie } = lancer(PROCHAINE_ACTION, ['P0', '--etat'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const json = JSON.parse(sortie);
  if (json.workflow !== '<x>') return `Workflow attendu "<x>" (ligne ajoutée au squelette, C4), reçu ${JSON.stringify(json.workflow)}`;
  if (json.sessions.length !== 2) return `2 sessions attendues (S1, S2), reçu ${json.sessions.length}`;
  if (json.vagues.length !== 3) return `3 vagues attendues, reçu ${json.vagues.length}`;
  if ('parallelisable' in json.vagues[0]) return 'le champ parallelisable ne doit plus exister';
  if (!json.vagues[2].cloture) return 'vague 3 attendue clôture';
  if (json.sessions.some((s) => s.etat !== 'a-lancer')) {
    return `toutes les sessions du squelette sont à faire, reçu: ${JSON.stringify(json.sessions.map((s) => s.etat))}`;
  }
  // La colonne « Message de commit », ajoutée après Statut (C7), ne doit pas décaler la lecture du
  // Statut lui-même (position fixe, cellules[8]) : S1 et S2 restent lues « à faire ».
  const s1 = json.sessions.find((s) => s.session === 'S1');
  if (!s1 || s1.statutBrut !== '[ ]') return `S1.statutBrut attendu "[ ]" (colonne Statut non décalée par l'ajout), reçu ${JSON.stringify(s1?.statutBrut)}`;
  return null;
});

cas('prochaine-action : .echec.md complet → état "echec", cinq lignes mécaniques lues telles quelles', () => {
  const cwd = dossierJetable('workflow-pa-echec-complet-');
  poserSqueletteReel(cwd, 'P0');
  writeFileSync(
    join(cwd, 'plans', 'P0', 'S1.echec.md'),
    [
      '# S1 — échec du 2026-09-17',
      '',
      'Nature : exécution',
      'Tentatives : reprise=1 enquete=0',
      'Blocage : relancer le build après correction du type',
      'Mesure : abc1234 · node tests/tester-scripts.mjs',
      'Auto : non',
      '',
    ].join('\n'),
  );
  const { code, sortie } = lancer(PROCHAINE_ACTION, ['P0', '--etat'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const json = JSON.parse(sortie);
  const s1 = json.sessions.find((s) => s.session === 'S1');
  if (!s1) return 'session S1 absente';
  if (s1.etat !== 'echec') return `état attendu "echec", reçu ${s1.etat}`;
  if (s1.echec.nature !== 'exécution') return `nature inattendue: ${s1.echec.nature}`;
  if (s1.echec.tentatives.reprise !== 1 || s1.echec.tentatives.enquete !== 0) {
    return `tentatives inattendues: ${JSON.stringify(s1.echec.tentatives)}`;
  }
  if (s1.echec.blocage !== 'relancer le build après correction du type') return `blocage inattendu: ${s1.echec.blocage}`;
  if (s1.echec.demarrageAFroid) return 'demarrageAFroid attendu faux (Blocage présent)';
  if (s1.echec.mesure !== 'abc1234 · node tests/tester-scripts.mjs') return `mesure inattendue: ${s1.echec.mesure}`;
  if (s1.echec.auto !== 'non') return `auto inattendu: ${s1.echec.auto}`;
  return null;
});

cas('prochaine-action : .echec.md sans Tentatives ni Blocage → défauts du gabarit appliqués', () => {
  const cwd = dossierJetable('workflow-pa-echec-partiel-');
  poserSqueletteReel(cwd, 'P0');
  writeFileSync(
    join(cwd, 'plans', 'P0', 'S1.echec.md'),
    ['# S1 — échec du 2026-09-17', '', 'Nature : environnement', '', '## Tâche visée', '<t>', ''].join('\n'),
  );
  const { code, sortie } = lancer(PROCHAINE_ACTION, ['P0', '--etat'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const json = JSON.parse(sortie);
  const s1 = json.sessions.find((s) => s.session === 'S1');
  if (s1.echec.tentatives.reprise !== 0 || s1.echec.tentatives.enquete !== 0) {
    return `« Tentatives » absente : défaut reprise=0 enquete=0 attendu, reçu ${JSON.stringify(s1.echec.tentatives)}`;
  }
  if (s1.echec.blocage !== null) return `« Blocage » absente : null attendu, reçu ${s1.echec.blocage}`;
  if (!s1.echec.demarrageAFroid) return 'demarrageAFroid attendu vrai (Blocage absente ⇒ démarrage à froid)';
  if (s1.echec.nature !== 'environnement') return `nature (présente) mal lue: ${s1.echec.nature}`;
  return null;
});

cas('prochaine-action : session non cochée mais toutes ses tâches commitées → « faite »', () => {
  const cwd = dossierJetable('workflow-pa-commits-');
  poserSqueletteReel(cwd, 'P0');
  initDepot(cwd);
  writeFileSync(join(cwd, 'a.txt'), 'x\n');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-q', '-m', 'S1 : T1-T3 faites\n\nPlan: P0/S1/T1\nPlan: P0/S1/T2\nPlan: P0/S1/T3');
  const { code, sortie } = lancer(PROCHAINE_ACTION, ['P0', '--etat'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const json = JSON.parse(sortie);
  const s1 = json.sessions.find((s) => s.session === 'S1');
  const s2 = json.sessions.find((s) => s.session === 'S2');
  if (s1.etat !== 'faite') return `S1 (T1-T3, toutes commitées) attendue "faite", reçu ${s1.etat}`;
  if (s2.etat !== 'a-lancer') return `S2 (T5, aucun commit) attendue "a-lancer", reçu ${s2.etat}`;
  return null;
});

cas('prochaine-action : racine connue → dépôt.racineIntrouvable faux', () => {
  const cwd = dossierJetable('workflow-pa-racine-connue-');
  poserSqueletteReel(cwd, 'P0');
  initDepot(cwd);
  writeFileSync(join(cwd, 'a.txt'), 'x\n');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-q', '-m', 'init');
  const { code, sortie } = lancer(PROCHAINE_ACTION, ['P0', '--etat'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const json = JSON.parse(sortie);
  if (json.depot.racineIntrouvable !== false) return `racineIntrouvable attendu faux, reçu ${JSON.stringify(json.depot)}`;
  if ('waveLock' in json.depot) return 'le champ waveLock ne doit plus exister';
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// prochaine-action.mjs — moteur (S10) : les onze cas de la Validation de S10.md
// ════════════════════════════════════════════════════════════════════════════════════════════════

/** Toutes les actions rendues par le moteur pendant ce test (P20/S5) : le cas final vérifie que chacune
 * porte son `texte` et que la première ligne reste `<action> — …`, sur ce que les 150 cas du moteur
 * ont réellement fait rendre, pas sur un échantillon écrit pour l'occasion. */
const ACTIONS_VUES = [];

function lancerJson(args, cwd) {
  const { code, sortie } = lancer(PROCHAINE_ACTION, args, cwd);
  let action = null;
  try {
    action = JSON.parse(sortie);
  } catch {
    /* laissé null, le test le signalera */
  }
  if (action && args.includes('--json') && !args.includes('--etat')) ACTIONS_VUES.push(action);
  return { code, sortie, action };
}

// J14 — `Preuve N0 : non requise` : jamais d'action valider-n0 (la regex de preuveN0 ne la reconnaît
// pas). Le témoin `requise`, même plan, doit rendre valider-n0 : sans lui, le cas ne prouverait rien.
for (const [valeur, attendue] of [['requise', 'valider-n0'], ['non requise', null]]) {
  cas(`prochaine-action : Preuve N0 : ${valeur}, S1 faite sans preuve → ${attendue ? attendue : 'aucune action valider-n0'}`, () => {
    const cwd = dossierJetable('workflow-pa-n0-');
    cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
    const index = join(cwd, 'plans', 'P9', 'index.md');
    // Fin de ligne normalisée : sur un checkout CRLF (autocrlf), le `\n` du motif ne matchait rien et
    // le témoin `requise` tournait sans sa ligne `Preuve N0` (faux vert / faux rouge selon le cas).
    const texte = readFileSync(index, 'utf8').replace(/\r\n/g, '\n');
    if (!texte.includes('Workflow : v0.39.0\n')) throw new Error('fixture moteur-base : ligne Workflow introuvable');
    writeFileSync(index, texte.replace('Workflow : v0.39.0\n', `Workflow : v0.39.0\nPreuve N0 : ${valeur}\n`));
    writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 0\nCouverture : complète\nReprises : 0\nDépendances : libres\n');
    initDepot(cwd);
    writeFileSync(join(cwd, 'a.txt'), 'x\n');
    git(cwd, 'add', '-A');
    git(cwd, 'commit', '-q', '-m', 'S1\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2');
    const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
    if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
    if (!action) return `sortie non JSON: ${sortie}`;
    if (attendue && action.action !== attendue) return `action attendue "${attendue}", reçu: ${sortie}`;
    if (!attendue && action.action === 'valider-n0') return `valider-n0 rendu pour un plan non requise: ${sortie}`;
    return null;
  });
}

cas('moteur : plan neuf, aucun commit Plan: → lancer vague 1, chaque session porte modèle et effort', () => {
  // Ex-« regler-effort » (retiré, T4/P7/S2) : depuis que l'effort d'une session vient de son agent
  // et non de la conversation qui orchestre, aucun commit Plan: n'est requis pour lancer une vague —
  // c'est ce test qui couvre désormais la charge utile de `lancer`, cœur du plan.
  const cwd = dossierJetable('workflow-pa-lancer-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  // Arbre commité (arbre propre) : requis depuis T2/P8/S1 (D1) pour que le contrôle d'arbre sale
  // laisse passer un `lancer` — sans lien avec les commits `Plan:` que ce test dit justement inutiles.
  initEtCommitTout(cwd);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'lancer') return `action attendue "lancer", reçu: ${sortie}`;
  if (action.vague !== 1) return `vague attendue 1, reçu ${action.vague}`;
  const s1 = action.sessions.find((s) => s.session === 'S1');
  if (!s1 || s1.modele !== 'Sonnet' || s1.effort !== 'medium') {
    return `S1 attendue {modele: "Sonnet", effort: "medium"}, reçu: ${JSON.stringify(s1)}`;
  }
  return null;
});

cas('moteur : vague à efforts mêlés → lancer rend à chacune le sien', () => {
  const cwd = dossierJetable('workflow-pa-efforts-melanges-');
  cpSync(join(FIXTURES, 'plans', 'moteur-efforts-melanges'), join(cwd, 'plans', 'P9'), { recursive: true });
  initEtCommitTout(cwd); // arbre propre requis par le contrôle d'arbre sale (T2/P8/S1, D1)
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'lancer') return `action attendue "lancer", reçu: ${sortie}`;
  const s1 = action.sessions.find((s) => s.session === 'S1');
  const s2 = action.sessions.find((s) => s.session === 'S2');
  if (!s1 || s1.effort !== 'low') return `S1 attendu effort "low", reçu: ${JSON.stringify(s1)}`;
  if (!s2 || s2.effort !== 'medium') return `S2 attendu effort "medium", reçu: ${JSON.stringify(s2)}`;
  return null;
});

cas('moteur : cohérence — plus aucun agent de session par effort dans plugin/agents/ (effort passé à Agent)', () => {
  // P20/S2 : l'effort se passe à l'outil `Agent` (sonde du 2026-10-14) ; un agent par effort
  // réapparu ferait croire que le frontmatter porte encore l'effort.
  const reste = readdirSync(join(RACINE, 'plugin', 'agents')).filter((f) => f.startsWith('session-'));
  if (reste.length) return `agents de session par effort encore présents : ${reste.join(', ')}`;
  return null;
});

cas('moteur : vague faite mais commits non poussés → pousser', () => {
  const cwd = dossierJetable('workflow-pa-pousser-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 0\nCouverture : complète\n');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd, stdio: 'pipe' });
  git(cwd, 'config', 'user.email', 'test@local');
  git(cwd, 'config', 'user.name', 'Test');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-q', '-m', 'S1\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2');
  const bare = dossierJetable('workflow-pa-bare-');
  execFileSync('git', ['init', '--bare', '-q'], { cwd: bare, stdio: 'pipe' });
  git(cwd, 'remote', 'add', 'origin', bare);
  git(cwd, 'push', '-q', '-u', 'origin', 'main');
  writeFileSync(join(cwd, 'scratch.txt'), 'x\n');
  git(cwd, 'add', 'scratch.txt');
  git(cwd, 'commit', '-q', '-m', 'travail local non poussé');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'pousser') return `action attendue "pousser", reçu: ${sortie}`;
  return null;
});

cas('moteur : vague close sans revue → relire', () => {
  const cwd = dossierJetable('workflow-pa-relire-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  initDepot(cwd);
  git(cwd, 'commit', '--allow-empty', '-q', '-m', 'S1\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'relire') return `action attendue "relire", reçu: ${sortie}`;
  if (action.vague !== 1 || !action.sessions.some((s) => s.session === 'S1')) {
    return `vague/sessions inattendus: ${sortie}`;
  }
  return null;
});

cas('moteur : session low avec zone réelle sans revue → la vague avance (pas de relire)', () => {
  const cwd = dossierJetable('workflow-pa-low-sans-revue-');
  cpSync(join(FIXTURES, 'plans', 'moteur-low'), join(cwd, 'plans', 'P9'), { recursive: true });
  initDepot(cwd);
  git(cwd, 'commit', '--allow-empty', '-q', '-m', 'S1\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (action && action.action === 'relire') return `relire n'aurait pas dû être rendu pour une session low: ${sortie}`;
  // Plan stampé `Workflow :` sans `Clos :` : la vague avancée mène à `cloturer`, pas `fini` (T6,
  // P10/S2) — c'est justement l'absence de `relire` ci-dessus qui prouve l'exemption `low`.
  if (!action || action.action !== 'cloturer') return `action attendue "cloturer" (vague avancée sans revue), reçu: ${sortie}`;
  return null;
});

cas('moteur : vague close, revue faite, ordonnancement validation-humaine, vague suivante non démarrée → validation-humaine', () => {
  const cwd = dossierJetable('workflow-pa-validation-');
  cpSync(join(FIXTURES, 'plans', 'moteur-validation-humaine'), join(cwd, 'plans', 'P9'), { recursive: true });
  initDepot(cwd);
  git(cwd, 'commit', '--allow-empty', '-q', '-m', 'S1\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2');
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 0\nCouverture : complète\n');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'validation-humaine') return `action attendue "validation-humaine", reçu: ${sortie}`;
  if (action.vague !== 1) return `vague attendue 1, reçu ${action.vague}`;
  return null;
});

cas('moteur : effort en emphase markdown (**high**) → lancer avec effort normalisé "high"', () => {
  const cwd = dossierJetable('workflow-pa-effort-emphase-');
  cpSync(join(FIXTURES, 'plans', 'moteur-effort'), join(cwd, 'plans', 'P9'), { recursive: true });
  initDepot(cwd);
  git(cwd, 'commit', '--allow-empty', '-q', '-m', 'Plan: P9/S9/T99'); // ref qui ne concerne pas S1
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'lancer') return `action attendue "lancer", reçu: ${sortie}`;
  const s1 = action.sessions.find((s) => s.session === 'S1');
  if (!s1 || s1.effort !== 'high') return `effort attendu "high" (emphase retirée), reçu: ${JSON.stringify(s1)}`;
  return null;
});

cas('moteur : effort "max" en index → question, motif citant §3', () => {
  const cwd = dossierJetable('workflow-pa-effort-max-');
  cpSync(join(FIXTURES, 'plans', 'moteur-effort'), join(cwd, 'plans', 'P9'), { recursive: true });
  const chemin = join(cwd, 'plans', 'P9', 'index.md');
  writeFileSync(chemin, readFileSync(chemin, 'utf8').replace('**high**', 'max'));
  initDepot(cwd);
  git(cwd, 'commit', '--allow-empty', '-q', '-m', 'Plan: P9/S9/T99');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question') return `action attendue "question", reçu: ${sortie}`;
  if (!/§3/.test(action.motif)) return `motif attendu citant §3, reçu: ${action.motif}`;
  return null;
});

cas('moteur : effort inconnu ("turbo") en index → question, valeurs acceptées citées', () => {
  const cwd = dossierJetable('workflow-pa-effort-inconnu-');
  cpSync(join(FIXTURES, 'plans', 'moteur-effort'), join(cwd, 'plans', 'P9'), { recursive: true });
  const chemin = join(cwd, 'plans', 'P9', 'index.md');
  writeFileSync(chemin, readFileSync(chemin, 'utf8').replace('**high**', 'turbo'));
  initDepot(cwd);
  git(cwd, 'commit', '--allow-empty', '-q', '-m', 'Plan: P9/S9/T99');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question') return `action attendue "question", reçu: ${sortie}`;
  if (!/low, medium, high, xhigh/.test(action.motif)) {
    return `motif attendu citant les valeurs acceptées, reçu: ${action.motif}`;
  }
  return null;
});

cas('moteur : échec exécution, modèle Sonnet, reprise=0 → reprendre même modèle (T6, escalade économe)', () => {
  const cwd = dossierJetable('workflow-pa-reprendre-exec-meme-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  writeFileSync(
    join(cwd, 'plans', 'P9', 'S1.echec.md'),
    ['Nature : exécution', 'Tentatives : reprise=0 enquete=0', 'Blocage : relancer après correction', ''].join('\n'),
  );
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'reprendre') return `action attendue "reprendre", reçu: ${sortie}`;
  if (action.session !== 'S1') return `session attendue S1, reçu ${action.session}`;
  if (action.modele !== 'Sonnet') return `modèle attendu "Sonnet" (1re reprise, même modèle que l'index), reçu ${action.modele}`;
  return null;
});

cas('moteur : échec exécution, modèle Sonnet, reprise=1 → reprendre Opus (un cran au-dessus)', () => {
  const cwd = dossierJetable('workflow-pa-reprendre-exec-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  writeFileSync(
    join(cwd, 'plans', 'P9', 'S1.echec.md'),
    ['Nature : exécution', 'Tentatives : reprise=1 enquete=0', 'Blocage : relancer après correction', ''].join('\n'),
  );
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'reprendre') return `action attendue "reprendre", reçu: ${sortie}`;
  if (action.session !== 'S1') return `session attendue S1, reçu ${action.session}`;
  if (action.modele !== 'Opus') return `modèle attendu "Opus" (2e reprise, un cran au-dessus de Sonnet), reçu ${action.modele}`;
  return null;
});

cas('moteur : échec prémisse sans Mesure → verifier-premisse', () => {
  const cwd = dossierJetable('workflow-pa-premisse-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  writeFileSync(
    join(cwd, 'plans', 'P9', 'S1.echec.md'),
    ['Nature : prémisse', 'Tentatives : reprise=0 enquete=0', ''].join('\n'),
  );
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'verifier-premisse') return `action attendue "verifier-premisse", reçu: ${sortie}`;
  if (action.session !== 'S1') return `session attendue S1, reçu ${action.session}`;
  if (action.chemin !== 'plans/P9/S1.echec.md') return `chemin inattendu: ${action.chemin}`;
  return null;
});

cas('moteur : budget de reprises épuisé (reprise=2) → question', () => {
  const cwd = dossierJetable('workflow-pa-budget-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  writeFileSync(
    join(cwd, 'plans', 'P9', 'S1.echec.md'),
    ['Nature : exécution', 'Tentatives : reprise=2 enquete=0', 'Blocage : relancer après correction', ''].join('\n'),
  );
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question') return `action attendue "question", reçu: ${sortie}`;
  if (!/budget/.test(action.motif)) return `motif attendu à propos du budget, reçu: ${action.motif}`;
  return null;
});

cas('moteur : Auto : oui · option <m> → reprendre avec cette option, même modèle', () => {
  const cwd = dossierJetable('workflow-pa-auto-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  writeFileSync(
    join(cwd, 'plans', 'P9', 'S1.echec.md'),
    ['Nature : exécution', 'Tentatives : reprise=0 enquete=1', 'Auto : oui · option 2', ''].join('\n'),
  );
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'reprendre') return `action attendue "reprendre", reçu: ${sortie}`;
  if (action.session !== 'S1') return `session attendue S1, reçu ${action.session}`;
  if (action.modele !== 'Sonnet') return `modèle attendu "Sonnet" (même modèle, Auto: oui prime sur la nature), reçu ${action.modele}`;
  if (action.option !== 2) return `option attendue 2, reçu ${action.option}`;
  return null;
});

cas('moteur : vague reprise-manuelle en échec → question, quelle que soit la nature', () => {
  const cwd = dossierJetable('workflow-pa-reprise-manuelle-');
  cpSync(join(FIXTURES, 'plans', 'moteur-reprise-manuelle'), join(cwd, 'plans', 'P9'), { recursive: true });
  writeFileSync(
    join(cwd, 'plans', 'P9', 'S1.echec.md'),
    ['Nature : exécution', 'Tentatives : reprise=0 enquete=0', ''].join('\n'),
  );
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question') return `action attendue "question", reçu: ${sortie}`;
  if (!/reprise-manuelle/.test(action.motif)) return `motif attendu à propos de reprise-manuelle, reçu: ${action.motif}`;
  return null;
});

cas('moteur : vague « parallélisable » lue comme une vague ordinaire (mêmes actions)', () => {
  // Fixture écrite « Vague 1 — parallélisable » ; la même sans le mot doit rendre exactement la même action.
  const jouer = (retirerMot) => {
    const cwd = dossierJetable('workflow-pa-parallelisable-');
    cpSync(join(FIXTURES, 'plans', 'moteur-efforts-melanges'), join(cwd, 'plans', 'P9'), { recursive: true });
    const index = join(cwd, 'plans', 'P9', 'index.md');
    const texte = readFileSync(index, 'utf8');
    if (!/Vague 1 — parallélisable/.test(texte)) return { erreur: 'la fixture doit porter « Vague 1 — parallélisable »' };
    if (retirerMot) writeFileSync(index, texte.replace('Vague 1 — parallélisable', 'Vague 1'));
    initEtCommitTout(cwd);
    return lancerJson(['P9', '--json'], cwd);
  };
  const avec = jouer(false);
  const sans = jouer(true);
  if (avec.erreur) return avec.erreur;
  if (avec.code !== 0 || sans.code !== 0) return `codes ${avec.code}/${sans.code} attendus 0`;
  if (avec.action?.action !== 'lancer') return `action attendue "lancer", reçu: ${avec.sortie}`;
  if ('parallele' in avec.action) return 'le champ parallele ne doit plus exister dans la sortie';
  if (JSON.stringify(avec.action) !== JSON.stringify(sans.action)) {
    return `actions différentes avec/sans le mot : ${avec.sortie} ≠ ${sans.sortie}`;
  }
  return null;
});

// Racine introuvable (worktree lié d'un dépôt à `.git` déplacé) : le moteur ne conclut rien et pose
// une question (source `racine-introuvable`), comme le hook refuse commit et push (incident du 2026-09-24).
cas('moteur : racine introuvable → question racine-introuvable', () => {
  const gitdir = dossierJetable('workflow-pa-sansracine-gd-');
  const arbre = dossierJetable('workflow-pa-sansracine-arbre-');
  execFileSync('git', ['init', '-q', '--separate-git-dir', gitdir, arbre], { stdio: 'pipe' });
  git(arbre, 'config', 'user.email', 'test@local');
  git(arbre, 'config', 'user.name', 'Test');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(arbre, 'plans', 'P9'), { recursive: true });
  git(arbre, 'add', '-A');
  git(arbre, 'commit', '-q', '-m', 'init');
  const lie = join(dirname(arbre), 'workflow-pa-sansracine-lie-' + Date.now());
  dossiersTemporaires.push(lie);
  execFileSync('git', ['-C', arbre, 'worktree', 'add', lie, '-q'], { stdio: 'pipe' });
  const { code, action, sortie } = lancerJson(['P9', '--json'], lie);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question') return `action attendue "question", reçu: ${sortie}`;
  if (action.options?.source !== 'racine-introuvable') return `source attendue "racine-introuvable", reçu: ${sortie}`;
  return null;
});

// Reproduit I2 (docs/incidents/2026-09-24-synthese.md) : sur un dépôt à `.git` déplacé, le worktree lié
// n'a pas de racine établie — le moteur y pose une question au lieu de rendre `pousser` (T1, P10/S1).
cas('moteur (gitfile) : worktree lié, un commit d\'avance sur origin → jamais "pousser", racine-introuvable', () => {
  const gitdir = dossierJetable('workflow-pa-gitfile-gd-');
  const cwd = dossierJetable('workflow-pa-gitfile-arbre-');
  execFileSync('git', ['init', '-q', '--separate-git-dir', gitdir, cwd], { stdio: 'pipe' });
  git(cwd, 'config', 'user.email', 'test@local');
  git(cwd, 'config', 'user.name', 'Test');
  git(cwd, 'branch', '-M', 'main');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 0\nCouverture : complète\n');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-q', '-m', 'S1\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2');
  const bare = dossierJetable('workflow-pa-gitfile-bare-');
  execFileSync('git', ['init', '--bare', '-q'], { cwd: bare, stdio: 'pipe' });
  git(cwd, 'remote', 'add', 'origin', bare);
  git(cwd, 'push', '-q', '-u', 'origin', 'main');
  writeFileSync(join(cwd, 'scratch.txt'), 'x\n');
  git(cwd, 'add', 'scratch.txt');
  git(cwd, 'commit', '-q', '-m', 'travail local non poussé'); // avance > 0 sur origin/main

  // Témoin : dans l'arbre principal, la racine est connue — pas de question « racine-introuvable ».
  const temoin = lancerJson(['P9', '--json'], cwd);
  if (temoin.code !== 0) return `témoin : code ${temoin.code} attendu 0, sortie: ${temoin.sortie}`;
  if (temoin.action?.options?.source === 'racine-introuvable') return `témoin : racine connue, pas de question racine-introuvable : ${temoin.sortie}`;

  const lie = join(dirname(cwd), 'workflow-pa-gitfile-lie-' + Date.now());
  dossiersTemporaires.push(lie);
  execFileSync('git', ['-C', cwd, 'worktree', 'add', lie, '-q'], { stdio: 'pipe' });
  const { code, action, sortie } = lancerJson(['P9', '--json'], lie);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (action && action.action === 'pousser') return `action ne doit jamais être "pousser" sans racine (gitfile) : ${sortie}`;
  if (!action || action.action !== 'question') return `action attendue "question" (racine introuvable), reçu: ${sortie}`;
  if (action.options?.source !== 'racine-introuvable') return `source attendue "racine-introuvable", reçu: ${sortie}`;
  return null;
});

cas('moteur : tout coché, revues faites, rien à pousser, pas de Clos : → cloturer (T6)', () => {
  const cwd = dossierJetable('workflow-pa-cloturer-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  initDepot(cwd);
  git(
    cwd,
    'commit',
    '--allow-empty',
    '-q',
    '-m',
    'S1 et S2\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2\nPlan: P9/S2/T3',
  );
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 0\nCouverture : complète\n');
  writeFileSync(join(cwd, 'plans', 'P9', 'S2.revue.md'), 'Bloquant : 0\nCouverture : complète\n');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'cloturer') return `action attendue "cloturer" (Workflow stampé, pas de Clos :), reçu: ${sortie}`;
  return null;
});

cas('moteur : même plan, index avec `Clos : 2026-09-24` → fini (T6)', () => {
  const cwd = dossierJetable('workflow-pa-fini-clos-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  const chemin = join(cwd, 'plans', 'P9', 'index.md');
  writeFileSync(chemin, readFileSync(chemin, 'utf8').replace('Workflow : v0.39.0', 'Workflow : v0.39.0\nClos : 2026-09-24'));
  initDepot(cwd);
  git(
    cwd,
    'commit',
    '--allow-empty',
    '-q',
    '-m',
    'S1 et S2\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2\nPlan: P9/S2/T3',
  );
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 0\nCouverture : complète\n');
  writeFileSync(join(cwd, 'plans', 'P9', 'S2.revue.md'), 'Bloquant : 0\nCouverture : complète\n');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'fini') return `action attendue "fini" (Clos : présent), reçu: ${sortie}`;
  return null;
});

cas('moteur : `Clos :` avec sessions jamais lancées → fini, pas lancer (clôtures du 2026-10-08)', () => {
  const cwd = dossierJetable('workflow-pa-clos-abandon-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  const chemin = join(cwd, 'plans', 'P9', 'index.md');
  writeFileSync(chemin, readFileSync(chemin, 'utf8').replace('Workflow : v0.39.0', 'Workflow : v0.39.0\nClos : 2026-10-08 — S2 abandonnée'));
  initDepot(cwd);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'fini') return `action attendue "fini" (plan clos), reçu: ${sortie}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// prochaine-action.mjs — D2 : appel d'agent prêt à recopier (T1, P8/S1)
// ════════════════════════════════════════════════════════════════════════════════════════════════

cas('moteur : lancer à efforts mêlés → S1 {general-purpose, haiku, low}, S2 {general-purpose, sonnet, medium}', () => {
  // Anti-raccourci (S1.md) : la fixture écrit Haiku/Sonnet capitalisés — un test qui passerait sur
  // un index déjà en minuscules ne prouverait rien sur `appelAgent`.
  const cwd = dossierJetable('workflow-pa-agent-lancer-');
  cpSync(join(FIXTURES, 'plans', 'moteur-efforts-melanges'), join(cwd, 'plans', 'P9'), { recursive: true });
  initEtCommitTout(cwd);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'lancer') return `action attendue "lancer", reçu: ${sortie}`;
  const s1 = action.sessions.find((s) => s.session === 'S1'); // Haiku, low
  const s2 = action.sessions.find((s) => s.session === 'S2'); // Sonnet, medium
  if (!s1?.agent || s1.agent.subagent_type !== 'general-purpose' || s1.agent.model !== 'haiku' || s1.agent.effort !== 'low') {
    return `S1.agent attendu {subagent_type: "general-purpose", model: "haiku", effort: "low"}, reçu: ${JSON.stringify(s1?.agent)}`;
  }
  if (!s2?.agent || s2.agent.subagent_type !== 'general-purpose' || s2.agent.model !== 'sonnet' || s2.agent.effort !== 'medium') {
    return `S2.agent attendu {subagent_type: "general-purpose", model: "sonnet", effort: "medium"}, reçu: ${JSON.stringify(s2?.agent)}`;
  }
  return null;
});

// Anti-raccourci (S2.md) : un moteur qui n'enverrait plus d'effort ferait tourner toutes les sessions à
// l'effort de l'orchestrateur — on fait donc varier l'effort de la ligne et on exige qu'il ressorte tel quel.
for (const effort of ['low', 'medium', 'high', 'xhigh']) {
  cas(`moteur : lancer — effort "${effort}" de la ligne → agent.effort "${effort}", subagent_type general-purpose`, () => {
    const cwd = dossierJetable(`workflow-pa-agent-effort-${effort}-`);
    cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
    const chemin = join(cwd, 'plans', 'P9', 'index.md');
    writeFileSync(chemin, readFileSync(chemin, 'utf8').replace('Sonnet | medium', `Sonnet | ${effort}`));
    initEtCommitTout(cwd);
    const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
    if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
    if (!action || action.action !== 'lancer') return `action attendue "lancer", reçu: ${sortie}`;
    const s1 = action.sessions.find((s) => s.session === 'S1');
    if (s1?.effort !== effort) return `la fixture devait porter l'effort "${effort}", reçu: ${JSON.stringify(s1)}`;
    if (!s1.agent || s1.agent.effort !== effort || s1.agent.subagent_type !== 'general-purpose') {
      return `agent attendu {subagent_type: "general-purpose", effort: "${effort}"}, reçu: ${JSON.stringify(s1.agent)}`;
    }
    return null;
  });
}

cas('moteur : reprendre — échec exécution Sonnet|medium reprise=1 → agent {general-purpose, opus, medium} (modèle monte, effort de la ligne gardé)', () => {
  const cwd = dossierJetable('workflow-pa-agent-reprendre-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  writeFileSync(
    join(cwd, 'plans', 'P9', 'S1.echec.md'),
    ['Nature : exécution', 'Tentatives : reprise=1 enquete=0', 'Blocage : relancer après correction', ''].join('\n'),
  );
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'reprendre' || action.modele !== 'Opus') {
    return `reprendre en Opus attendu, reçu: ${sortie}`;
  }
  if (!action.agent || action.agent.subagent_type !== 'general-purpose' || action.agent.model !== 'opus' || action.agent.effort !== 'medium') {
    return `agent attendu {subagent_type: "general-purpose", model: "opus", effort: "medium"}, reçu: ${JSON.stringify(action.agent)}`;
  }
  return null;
});

cas('moteur : reprendre — échec exécution Haiku (index "Haiku | low") reprise=0 → agent {general-purpose, haiku, low} (effort de la ligne)', () => {
  const cwd = dossierJetable('workflow-pa-agent-reprendre-haiku-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  const chemin = join(cwd, 'plans', 'P9', 'index.md');
  writeFileSync(chemin, readFileSync(chemin, 'utf8').replace('Sonnet | medium', 'Haiku | low'));
  writeFileSync(
    join(cwd, 'plans', 'P9', 'S1.echec.md'),
    ['Nature : exécution', 'Tentatives : reprise=0 enquete=0', 'Blocage : relancer après correction', ''].join('\n'),
  );
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'reprendre') return `action attendue "reprendre", reçu: ${sortie}`;
  if (!action.agent || action.agent.subagent_type !== 'general-purpose' || action.agent.model !== 'haiku' || action.agent.effort !== 'low') {
    return `agent attendu {subagent_type: "general-purpose", model: "haiku", effort: "low"}, reçu: ${JSON.stringify(action.agent)}`;
  }
  return null;
});

cas('moteur : enqueter — modèle et effort cohérents (Opus|high ⇒ general-purpose, opus, high)', () => {
  const cwd = dossierJetable('workflow-pa-agent-enqueter-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  const chemin = join(cwd, 'plans', 'P9', 'index.md');
  writeFileSync(chemin, readFileSync(chemin, 'utf8').replace('Sonnet | medium', 'Opus | high'));
  writeFileSync(
    join(cwd, 'plans', 'P9', 'S1.echec.md'),
    ['Nature : exécution', 'Tentatives : reprise=0 enquete=0', ''].join('\n'),
  ); // pas de Blocage : démarrage à froid ⇒ enqueter (modèle Opus)
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'enqueter') return `action attendue "enqueter", reçu: ${sortie}`;
  if (!action.agent || action.agent.subagent_type !== 'general-purpose' || action.agent.model !== 'opus' || action.agent.effort !== 'high') {
    return `agent attendu {subagent_type: "general-purpose", model: "opus", effort: "high"}, reçu: ${JSON.stringify(action.agent)}`;
  }
  return null;
});

cas('moteur : modèle hors Sonnet|Opus|Haiku → pas de champ agent, avertissement nommant la valeur', () => {
  const cwd = dossierJetable('workflow-pa-agent-inconnu-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  const chemin = join(cwd, 'plans', 'P9', 'index.md');
  writeFileSync(chemin, readFileSync(chemin, 'utf8').replace('Sonnet | medium', 'Codex | medium'));
  initEtCommitTout(cwd);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'lancer') return `action attendue "lancer", reçu: ${sortie}`;
  const s1 = action.sessions.find((s) => s.session === 'S1');
  if (s1.agent) return `S1 ne doit porter aucun champ "agent" (modèle inconnu), reçu: ${JSON.stringify(s1)}`;
  if (!s1.avertissement || !s1.avertissement.includes('Codex')) {
    return `S1.avertissement attendu nommant "Codex", reçu: ${JSON.stringify(s1.avertissement)}`;
  }
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// prochaine-action.mjs — D1 : arrêt sur arbre sale dans la zone d'une vague (T2, P8/S1)
// ════════════════════════════════════════════════════════════════════════════════════════════════

/** Remplace la zone `` `src/a.mjs` `` de la fixture `moteur-arbre-sale` par `nouvelleZone` (même
 * technique que `moteur-effort` : patcher l'index copié, pas la fixture). */
function remplacerZoneArbreSale(cwd, nouvelleZone) {
  const chemin = join(cwd, 'plans', 'P9', 'index.md');
  writeFileSync(chemin, readFileSync(chemin, 'utf8').replace('`src/a.mjs`', nouvelleZone));
}

cas('arbre-sale : arbre propre → lancer', () => {
  const cwd = dossierJetable('workflow-pa-arbre-propre-');
  cpSync(join(FIXTURES, 'plans', 'moteur-arbre-sale'), join(cwd, 'plans', 'P9'), { recursive: true });
  initEtCommitTout(cwd);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'lancer') return `action attendue "lancer", reçu: ${sortie}`;
  return null;
});

cas('arbre-sale : fichier modifié dans la zone → question arbre-sale le nommant', () => {
  const cwd = dossierJetable('workflow-pa-arbre-dans-zone-');
  cpSync(join(FIXTURES, 'plans', 'moteur-arbre-sale'), join(cwd, 'plans', 'P9'), { recursive: true });
  initEtCommitTout(cwd);
  mkdirSync(join(cwd, 'src'), { recursive: true });
  writeFileSync(join(cwd, 'src', 'a.mjs'), 'export const a = 1;\n');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question') return `action attendue "question", reçu: ${sortie}`;
  if (action.options?.source !== 'arbre-sale') return `source attendue "arbre-sale", reçu: ${JSON.stringify(action.options)}`;
  if (!action.options.fichiers?.includes('src/a.mjs')) {
    return `fichiers attendu incluant "src/a.mjs", reçu: ${JSON.stringify(action.options)}`;
  }
  return null;
});

cas('arbre-sale : fichier modifié hors zone → lancer (pas de question)', () => {
  const cwd = dossierJetable('workflow-pa-arbre-hors-zone-');
  cpSync(join(FIXTURES, 'plans', 'moteur-arbre-sale'), join(cwd, 'plans', 'P9'), { recursive: true });
  initEtCommitTout(cwd);
  mkdirSync(join(cwd, 'src'), { recursive: true });
  writeFileSync(join(cwd, 'src', 'z.mjs'), 'export const z = 1;\n');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'lancer') return `action attendue "lancer" (fichier hors zone), reçu: ${sortie}`;
  return null;
});

cas('arbre-sale : dossier entier non suivi contenant un fichier d\'une zone-dossier → question', () => {
  const cwd = dossierJetable('workflow-pa-arbre-dossier-');
  cpSync(join(FIXTURES, 'plans', 'moteur-arbre-sale'), join(cwd, 'plans', 'P9'), { recursive: true });
  remplacerZoneArbreSale(cwd, '`src/`');
  initEtCommitTout(cwd);
  mkdirSync(join(cwd, 'src'), { recursive: true });
  writeFileSync(join(cwd, 'src', 'nouveau.mjs'), 'export const n = 1;\n');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question') {
    return `action attendue "question" (dossier non suivi dans la zone), reçu: ${sortie}`;
  }
  if (!action.options.fichiers?.includes('src/nouveau.mjs')) {
    return `fichiers attendu incluant "src/nouveau.mjs", reçu: ${JSON.stringify(action.options)}`;
  }
  return null;
});

cas('arbre-sale : chemin accentué dans la zone → question', () => {
  const cwd = dossierJetable('workflow-pa-arbre-accent-');
  cpSync(join(FIXTURES, 'plans', 'moteur-arbre-sale'), join(cwd, 'plans', 'P9'), { recursive: true });
  remplacerZoneArbreSale(cwd, '`src/café.mjs`');
  initEtCommitTout(cwd);
  mkdirSync(join(cwd, 'src'), { recursive: true });
  writeFileSync(join(cwd, 'src', 'café.mjs'), 'export const c = 1;\n');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question') return `action attendue "question" (chemin accentué sale), reçu: ${sortie}`;
  return null;
});

cas(
  "arbre-sale : cellule recopiée de plans/P4/index.md:25 (accolades) avec un fichier sale d'une branche → question",
  () => {
    const cwd = dossierJetable('workflow-pa-arbre-accolades-');
    cpSync(join(FIXTURES, 'plans', 'moteur-arbre-sale'), join(cwd, 'plans', 'P9'), { recursive: true });
    remplacerZoneArbreSale(
      cwd,
      '`plugin/skills/{fin-de-tache,verif-visuelle,migrer-projet,revue-de-conception,cadrer,nouveau-projet,orchestrer-plan}/SKILL.md`, `plugin/agents/verificateur-n0.md`',
    );
    initEtCommitTout(cwd);
    mkdirSync(join(cwd, 'plugin', 'skills', 'cadrer'), { recursive: true });
    writeFileSync(join(cwd, 'plugin', 'skills', 'cadrer', 'SKILL.md'), '# cadrer\n');
    const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
    if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
    if (!action || action.action !== 'question') return `action attendue "question" (accolades développées), reçu: ${sortie}`;
    if (!action.options.fichiers?.includes('plugin/skills/cadrer/SKILL.md')) {
      return `fichiers attendu incluant la branche développée, reçu: ${JSON.stringify(action.options)}`;
    }
    return null;
  },
);

cas(
  "arbre-sale : cellules de plans/P4/index.md:23 et plans/P7/index.md:31 (texte hors backticks), arbre propre → lancer",
  () => {
    for (const zone of [
      '`plugin/WORKFLOW.md` (§9a, §9c), `plugin/skills/reprendre-echec/`, `plugin/skills/orchestrer-plan/`',
      '`plugin/agents/` (4 fichiers créés)',
    ]) {
      const cwd = dossierJetable('workflow-pa-arbre-texte-');
      cpSync(join(FIXTURES, 'plans', 'moteur-arbre-sale'), join(cwd, 'plans', 'P9'), { recursive: true });
      remplacerZoneArbreSale(cwd, zone);
      initEtCommitTout(cwd);
      const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
      if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
      if (!action || action.action !== 'lancer') {
        return `zone "${zone}" : action attendue "lancer" (texte hors backticks ignoré), reçu: ${sortie}`;
      }
    }
    return null;
  },
);

cas('arbre-sale : zone `src/**` → question, motif « zone illisible »', () => {
  const cwd = dossierJetable('workflow-pa-arbre-illisible-');
  cpSync(join(FIXTURES, 'plans', 'moteur-arbre-sale'), join(cwd, 'plans', 'P9'), { recursive: true });
  remplacerZoneArbreSale(cwd, '`src/**`');
  initEtCommitTout(cwd);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question') return `action attendue "question" (zone illisible), reçu: ${sortie}`;
  if (!/zone illisible/.test(action.motif)) return `motif attendu citant "zone illisible", reçu: ${action.motif}`;
  return null;
});

cas('arbre-sale : `git status` en échec (pas de dépôt git) → question, motif « arbre invérifiable »', () => {
  const cwd = dossierJetable('workflow-pa-arbre-invérifiable-');
  cpSync(join(FIXTURES, 'plans', 'moteur-arbre-sale'), join(cwd, 'plans', 'P9'), { recursive: true });
  // Volontairement PAS de dépôt git ici : `git status` échoue, jamais un `lancer` sur un état non
  // vérifié (C2). Anti-raccourci : ne pas simuler l'échec, le provoquer réellement (pas de `git init`).
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question') return `action attendue "question" (arbre invérifiable), reçu: ${sortie}`;
  if (!/invérifiable/.test(action.motif)) return `motif attendu citant "invérifiable", reçu: ${action.motif}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// prochaine-action.mjs — T4/P10/S2 : lecture tolérante, squelettes et gabarit testés tels qu'écrits.
// Anti-raccourci : (a) et (b) LISENT les fichiers de skill à l'exécution (extraireBlocMd,
// extraireLigneExtension, extraireGabaritEchec) plutôt qu'une fixture figée — sinon la prochaine
// retouche du squelette ne serait plus testée.
// ════════════════════════════════════════════════════════════════════════════════════════════════

/** Premier bloc fenced ```md ... ``` d'un fichier de skill — fins de ligne normalisées (les fichiers
 * du dépôt sont en CRLF sous Windows, `readFileSync` ne les convertit pas). */
function extraireBlocMd(cheminAbsolu) {
  const texte = readFileSync(cheminAbsolu, 'utf8').replace(/\r\n/g, '\n');
  const m = /```md\n([\s\S]*?)```/.exec(texte);
  if (!m) throw new Error(`aucun bloc \`\`\`md trouvé dans ${cheminAbsolu}`);
  return m[1];
}

/** La ligne d'exemple (entre backticks) du format d'extension d'ordonnancement, telle qu'écrite
 * dans `nouveau-plan/references/cas-rares.md` (déplacée là par P20/S12) — jamais recopiée à la main
 * dans le test (T4, P10/S2). */
function extraireLigneExtension() {
  const texte = readFileSync(join(RACINE, 'plugin', 'skills', 'nouveau-plan', 'references', 'cas-rares.md'), 'utf8');
  const m = /`([^`]*remédiation de S[^`]*)`/.exec(texte);
  if (!m) throw new Error("ligne d'extension introuvable dans nouveau-plan/references/cas-rares.md");
  return m[1];
}

/** Le bloc gabarit du rapport de passation, déplacé en annexe (P10/S5/T14) :
 *  `reprendre-echec/references/gabarit-echec.md`. */
function extraireGabaritEchec() {
  const texte = readFileSync(join(RACINE, 'plugin', 'skills', 'reprendre-echec', 'references', 'gabarit-echec.md'), 'utf8').replace(/\r\n/g, '\n');
  const m = /```md\n([\s\S]*?)```/.exec(texte);
  if (!m) throw new Error('gabarit reprendre-echec introuvable dans references/gabarit-echec.md');
  return m[1];
}

/** Le vrai squelette de `plans/P<n>/index.md` (bloc ```md de `nouveau-plan/references/squelette-index.md`,
 * lu à l'exécution), commentaires `<!-- -->` retirés — P20/S4/T6 : la copie figée
 * `tests/fixtures/plans/squelette/index.md` avait dérivé (elle avait perdu `Preuve N0 :`) et a disparu. */
function squeletteReel() {
  return extraireBlocMd(join(RACINE, 'plugin', 'skills', 'nouveau-plan', 'references', 'squelette-index.md'))
    .replace(/<!--[\s\S]*?-->\n?/g, '');
}

/** Pose le vrai squelette comme `plans/<plan>/index.md` de `cwd`. */
function poserSqueletteReel(cwd, plan = 'P0') {
  mkdirSync(join(cwd, 'plans', plan), { recursive: true });
  writeFileSync(join(cwd, 'plans', plan, 'index.md'), squeletteReel());
}

// ════════════════════════════════════════════════════════════════════════════════════════════════
// lire-index.mjs — P20/S4/T6 : UN lecteur d'index, confronté au VRAI squelette de /nouveau-plan.
// Anti-raccourci : le test de concordance ouvre `squelette-index.md` lui-même (jamais une copie : la
// copie `tests/fixtures/plans/squelette/index.md` avait dérivé et perdu `Preuve N0 :`).
// ════════════════════════════════════════════════════════════════════════════════════════════════

const LECTEUR_MODS = ['garde-fous', 'affichage'];

cas('lire-index (7c) : le vrai squelette-index.md → en-têtes, sessions, vagues et lignes en clair attendus', () => {
  const bloc = squeletteReel();
  if (/<!--/.test(bloc)) return 'les commentaires <!-- --> du squelette auraient dû être retirés par squeletteReel()';
  const idx = analyserIndex(bloc);
  if (idx.workflow !== '<x>') return `Workflow attendu "<x>", reçu ${JSON.stringify(idx.workflow)}`;
  if (idx.preuveN0 !== 'requise') return `Preuve N0 attendue "requise" (ligne du squelette), reçu ${JSON.stringify(idx.preuveN0)}`;
  if (idx.remediationOpus !== 0 || idx.clos !== null || idx.aLigneClos) return `Remédiation/Clos : 0 / null / faux attendus (lignes facultatives absentes), reçu ${JSON.stringify([idx.remediationOpus, idx.clos, idx.aLigneClos])}`;
  if (idx.sessions.map((s) => s.session).join() !== 'S1,S2') return `sessions S1,S2 attendues, reçu ${idx.sessions.map((s) => s.session)}`;
  const [s1, s2] = idx.sessions;
  if (s1.taches !== 'T1-T3' || s1.modele !== 'Haiku' || s1.effort !== 'medium' || s1.dependDe !== '—') return `S1 mal lue : ${JSON.stringify(s1)}`;
  if (s2.modele !== 'Sonnet' || s2.effort !== 'high' || s2.dependDe !== 'S1') return `S2 mal lue : ${JSON.stringify(s2)}`;
  if (idx.sessions.some((s) => s.statut !== 'a-faire' || s.coche || s.statutBrut !== '[ ]')) return `statut "a-faire" attendu partout : ${JSON.stringify(idx.sessions.map((s) => [s.statut, s.statutBrut]))}`;
  if (idx.vagues.map((v) => v.numero).join() !== '1,2,3') return `vagues 1,2,3 attendues, reçu ${idx.vagues.map((v) => v.numero)}`;
  if (idx.vagues[0].sessions.join() !== 'S1,S3' || idx.vagues[1].sessions.join() !== 'S2,S4') return `membres de vagues mal lus : ${JSON.stringify(idx.vagues.map((v) => v.sessions))}`;
  if (!idx.vagues[2].cloture || idx.vagues[2].sessions.length !== 0) return `vague 3 attendue clôture sans session : ${JSON.stringify(idx.vagues[2])}`;
  if (idx.lignesEnClair.map((l) => l.session).join() !== 'S1,S3,S2,S4') return `lignes en clair S1,S3,S2,S4 attendues, reçu ${JSON.stringify(idx.lignesEnClair)}`;
  return null;
});

cas('lire-index : en-tête de vague `**Vague 2 (après S1)** :` lu pareil par le moteur, le vérificateur et la copie des mods', () => {
  const cwd = dossierJetable('workflow-lire-index-parenthese-');
  mkdirSync(join(cwd, 'plans', 'P1'), { recursive: true });
  mkdirSync(join(cwd, 'src'), { recursive: true });
  writeFileSync(join(cwd, 'src', 'a.mjs'), 'export const a = 1;\n');
  const index = [
    '# P1', '', 'Workflow : v0.66.0', '', '## Sessions',
    '| Session | Tâches | Titre | Modèle | Effort | Env. | Dépend de | Zone modifiée | Statut | Message de commit |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    '| [S1](S1.md) | T1 | Un | Sonnet | high | — | — | `src/a.mjs` | [ ] | — |',
    '| [S2](S2.md) | T2 | Deux | Sonnet | high | — | S1 | `src/b.mjs` | [ ] | — |',
    '', '## Ordonnancement',
    '- **Vague 1** : S1.',
    '- **Vague 2 (après S1)** : S2.',
    '',
  ].join('\n');
  writeFileSync(join(cwd, 'plans', 'P1', 'index.md'), index);
  const tache = (chemin) => `## T1 — x\n### Objectif\nx\n### Lire / Modifier\n- Modifier : \`${chemin}\` (créer)\n### Validation\n- N0 auto : \`node n0.mjs\`\n`;
  writeFileSync(join(cwd, 'plans', 'P1', 'S1.md'), tache('src/a.mjs').replace(' (créer)', ''));
  writeFileSync(join(cwd, 'plans', 'P1', 'S2.md'), tache('src/b.mjs'));

  // 1. le lecteur lui-même, source et copies de mods : même structure
  const reference = JSON.stringify(analyserIndex(index).vagues);
  const v2 = analyserIndex(index).vagues[1];
  if (!v2 || v2.numero !== 2 || v2.sessions.join() !== 'S2') return `lecteur : vague 2 attendue [S2], reçu ${JSON.stringify(analyserIndex(index).vagues)}`;
  for (const mod of LECTEUR_MODS) {
    const copie = JSON.stringify(COPIES_LECTEUR[mod].analyserIndex(index).vagues);
    if (copie !== reference) return `copie du mod ${mod} : vagues différentes de la source (${copie} ≠ ${reference})`;
  }
  // 2. le moteur
  const moteur = lancer(PROCHAINE_ACTION, ['P1', '--etat'], cwd);
  if (moteur.code !== 0) return `moteur : code ${moteur.code}, sortie: ${moteur.sortie}`;
  const vaguesMoteur = JSON.parse(moteur.sortie).vagues;
  if (JSON.stringify(vaguesMoteur.map((v) => [v.numero, v.sessions])) !== JSON.stringify([[1, ['S1']], [2, ['S2']]])) return `moteur : vagues mal lues ${JSON.stringify(vaguesMoteur)}`;
  // 3. le vérificateur : S2 est dans la vague 2, la dépendance S1 est antérieure — aucun écart de vague
  const verif = lancer(join(BIN, 'verifier-plan.mjs'), ['P1', '--extension', '--json'], cwd);
  const ecartsVague = JSON.parse(verif.sortie).erreurs.filter((e) => e.controle === 4);
  if (ecartsVague.length > 0) return `vérificateur : écarts de vague alors que l'en-tête est lu par le moteur : ${JSON.stringify(ecartsVague)}`;
  return null;
});

cas('lire-index : statut normalisé, sessions incomplètes signalées, jamais refusées (tolérance)', () => {
  const idx = analyserIndex([
    'Workflow : v1', 'Preuve N0 : non requise', 'Remédiation Opus : 2', 'Clos : 2026-10-15', '',
    '| [S1](S1.md) | T1 | a | Sonnet | `High` | — | — | z | [ ] |',
    '| [S2](S2.md) | T2 | a | Sonnet | high | — | — | z | [x] |',
    '| [S3](S3.md) | T3 | a | Sonnet | high | — | — | z | [x]! |',
    '| [S4](S4.md) | T4 | a | Sonnet | high | — | — | z | [~] |',
    '| [S5](S5.md) | T5 | trop court |',
    '## Ordonnancement',
    '- **Vague 1 — parallélisable** : S1 (gate) · S2',
    '- **Vague 2** (après S1) : S3',
  ].join('\n'));
  if (idx.sessions.map((s) => s.statut).join() !== 'a-faire,fait,fait-bloquant,autre') return `statuts : ${idx.sessions.map((s) => s.statut)}`;
  if (idx.sessions[0].effort !== 'high') return `effort normalisé attendu "high", reçu ${idx.sessions[0].effort}`;
  if (!idx.sessions[2].bloquantNonTrie || idx.sessions[3].coche) return 'bloquantNonTrie / coche mal posés';
  if (idx.sessionsIncompletes.join() !== 'S5') return `ligne incomplète S5 attendue, reçu ${idx.sessionsIncompletes}`;
  if (idx.preuveN0 !== 'non requise' || idx.remediationOpus !== 2 || idx.clos !== '2026-10-15' || !idx.aLigneClos) return `en-têtes mal lus : ${JSON.stringify([idx.preuveN0, idx.remediationOpus, idx.clos])}`;
  if (idx.vagues.length !== 2 || idx.vagues[0].sessions.join() !== 'S1,S2' || idx.vagues[1].sessions.join() !== 'S3') return `vagues tolérantes attendues [S1,S2] puis [S3] (parenthèse entre ** et :), reçu ${JSON.stringify(idx.vagues)}`;
  if (analyserIndex('rien de tout cela').sessions.length !== 0) return 'un texte sans table doit rendre zéro session, sans lever';
  if (!lireIndexTexte('rien de tout cela').erreur) return 'lireIndexTexte doit rendre une erreur nommée pour un texte sans session';
  return null;
});

cas('hooks/lib.mjs : sessionsOuvertes passe par le lecteur — [ ] ouvert, [x] [x]! [~] non, plan `Clos :` fermé', () => {
  const cwd = dossierJetable('workflow-lire-index-hooks-');
  const index = (clos) => [
    '# P1', 'Workflow : v1', clos ? 'Clos : 2026-10-15' : '', '',
    '| [S1](S1.md) | T1 | a | Sonnet | High | — | — | z | [ ] |',
    '| [S2](S2.md) | T2 | a | Opus | high | — | — | z | [x] |',
    '| [S3](S3.md) | T3 | a | Haiku | low | — | — | z | [x]! |',
    '| [S4](S4.md) | T4 | a | Haiku | low | — | — | z | [~] |',
    '| [S5](S5.md) | T5 | a | Haiku | low | — | — | z | [ ] |',
    '## Ordonnancement', '- **Vague 1** : S1 · S2 · S3 · S4 · S5', '',
  ].join('\n');
  mkdirSync(join(cwd, 'plans', 'P1'), { recursive: true });
  mkdirSync(join(cwd, 'plans', 'P2'), { recursive: true });
  writeFileSync(join(cwd, 'plans', 'P1', 'index.md'), index(false));
  writeFileSync(join(cwd, 'plans', 'P2', 'index.md'), index(true));
  initDepot(cwd);
  const ouvertes = sessionsOuvertes(cwd).map((s) => `${s.plan}/${s.session}:${s.effort}`).join();
  if (ouvertes !== 'P1/S1:high,P1/S5:low') return `ouvertes attendues P1/S1:high,P1/S5:low (P2 clos, [x] [x]! [~] exclus), reçu ${ouvertes}`;
  return null;
});

cas('prochaine-action : plus de lecteur d\'index ni de racineDepot recopiés (un seul module, un seul hook)', () => {
  const src = readFileSync(PROCHAINE_ACTION, 'utf8');
  if (!/from '\.\/lire-index\.mjs'/.test(src)) return 'le moteur doit importer ./lire-index.mjs';
  if (/function worktreeLie|function racineDepot/.test(src)) return 'worktreeLie/racineDepot ne doivent plus être recopiés dans le moteur (import de ../hooks/lib.mjs)';
  return null;
});

cas('T4 (a) : squelette-index.md extrait à l\'exécution → chaque session de la table appartient à une vague', () => {
  const cwd = dossierJetable('workflow-pa-vrai-squelette-index-');
  const bloc = extraireBlocMd(join(RACINE, 'plugin', 'skills', 'nouveau-plan', 'references', 'squelette-index.md'));
  mkdirSync(join(cwd, 'plans', 'P1'), { recursive: true });
  writeFileSync(join(cwd, 'plans', 'P1', 'index.md'), bloc);
  const { code, sortie } = lancer(PROCHAINE_ACTION, ['P1', '--etat'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const json = JSON.parse(sortie);
  const idsDansVagues = new Set(json.vagues.flatMap((v) => v.sessions));
  const orphelines = json.sessions.filter((s) => !idsDansVagues.has(s.session));
  if (orphelines.length > 0) {
    return `session(s) de la table absente(s) de toute vague : ${orphelines.map((s) => s.session).join(', ')} (${sortie})`;
  }
  return null;
});

cas(
  "T4 (b) : ligne d'extension telle qu'extraite de nouveau-plan/references/cas-rares.md + session S8 dans la table → S8 dans une vague",
  () => {
    const cwd = dossierJetable('workflow-pa-extension-');
    const blocIndex = extraireBlocMd(join(RACINE, 'plugin', 'skills', 'nouveau-plan', 'references', 'squelette-index.md'));
    const ligneExtension = extraireLigneExtension().replace('<w>', '4').replace('<j>', '2');
    const ligneS8 = '| [S8](S8.md) | T20 | … | Haiku | low | — | S2 | `aucune` | [ ] | — |';
    let contenu = blocIndex.replace(/(\| \[S2\]\(S2\.md\)[^\n]*\n)/, `$1${ligneS8}\n`);
    if (contenu === blocIndex) throw new Error('ligne S2 introuvable dans le squelette : insertion de S8 impossible');
    contenu = contenu.replace(/(## Ordonnancement\n)/, `$1${ligneExtension}\n`);
    if (!contenu.includes(ligneExtension)) throw new Error('insertion de la ligne d\'extension impossible (## Ordonnancement introuvable)');
    mkdirSync(join(cwd, 'plans', 'P1'), { recursive: true });
    writeFileSync(join(cwd, 'plans', 'P1', 'index.md'), contenu);
    const { code, sortie } = lancer(PROCHAINE_ACTION, ['P1', '--etat'], cwd);
    if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
    const json = JSON.parse(sortie);
    const s8 = json.sessions.find((s) => s.session === 'S8');
    if (!s8) return `session S8 non reconnue dans la table : ${sortie}`;
    const dansUneVague = json.vagues.some((v) => v.sessions.includes('S8'));
    if (!dansUneVague) return `S8 absente de toute vague (ligne d'extension mal lue) : ${JSON.stringify(json.vagues)}`;
    return null;
  },
);

cas("T4 (c) : gabarit reprendre-echec/SKILL.md rempli de valeurs réelles → nature, tentatives et Auto bien lus", () => {
  const cwd = dossierJetable('workflow-pa-gabarit-echec-');
  poserSqueletteReel(cwd, 'P0');
  const gabarit = extraireGabaritEchec()
    .replace(/^Nature\s*:.*$/m, 'Nature : exécution')
    .replace(/^Tentatives\s*:.*$/m, 'Tentatives : reprise=1 enquete=0')
    .replace(/^Blocage\s*:.*$/m, 'Blocage : relancer le build après correction du type')
    .replace(/^Mesure\s*:.*$/m, 'Mesure : abc1234 · node tests/tester-scripts.mjs')
    .replace(/^Auto\s*:.*$/m, 'Auto : oui · option 2');
  writeFileSync(join(cwd, 'plans', 'P0', 'S1.echec.md'), gabarit);
  const { code, sortie } = lancer(PROCHAINE_ACTION, ['P0', '--etat'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const json = JSON.parse(sortie);
  const s1 = json.sessions.find((s) => s.session === 'S1');
  if (!s1 || s1.etat !== 'echec') return `S1 attendue en échec : ${sortie}`;
  if (s1.echec.nature !== 'exécution') return `nature attendue "exécution", reçu ${s1.echec.nature}`;
  if (s1.echec.tentatives.reprise !== 1 || s1.echec.tentatives.enquete !== 0) {
    return `tentatives inattendues : ${JSON.stringify(s1.echec.tentatives)}`;
  }
  if (s1.echec.auto !== 'oui · option 2') return `auto attendu "oui · option 2", reçu ${JSON.stringify(s1.echec.auto)}`;
  return null;
});

cas('T4 (d) : Nature : `prémisse` (entre backticks) → verifier-premisse', () => {
  const cwd = dossierJetable('workflow-pa-nature-backticks-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  writeFileSync(
    join(cwd, 'plans', 'P9', 'S1.echec.md'),
    ['Nature : `prémisse`', 'Tentatives : reprise=0 enquete=0', ''].join('\n'),
  );
  const { code, sortie } = lancer(PROCHAINE_ACTION, ['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const action = JSON.parse(sortie);
  if (action.action !== 'verifier-premisse') return `action attendue "verifier-premisse" (nature entre backticks), reçu: ${sortie}`;
  return null;
});

cas("T4 (e) : Tentatives : reprise=1 · enquete=0 (séparateur ·) → budget 1 reprise déjà consommée", () => {
  const cwd = dossierJetable('workflow-pa-tentatives-separateur-');
  poserSqueletteReel(cwd, 'P0');
  writeFileSync(
    join(cwd, 'plans', 'P0', 'S1.echec.md'),
    ['Nature : exécution', 'Tentatives : reprise=1 · enquete=0', 'Blocage : relancer', ''].join('\n'),
  );
  const { code, sortie } = lancer(PROCHAINE_ACTION, ['P0', '--etat'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const json = JSON.parse(sortie);
  const s1 = json.sessions.find((s) => s.session === 'S1');
  if (!s1 || s1.echec.tentatives.reprise !== 1 || s1.echec.tentatives.enquete !== 0) {
    return `tentatives attendues {reprise:1, enquete:0} malgré le séparateur « · », reçu ${JSON.stringify(s1?.echec?.tentatives)}`;
  }
  return null;
});

cas('T4 (f) : session hors de toute vague de l\'Ordonnancement → question', () => {
  const cwd = dossierJetable('workflow-pa-session-hors-vague-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  const chemin = join(cwd, 'plans', 'P9', 'index.md');
  const texte = readFileSync(chemin, 'utf8');
  // Une session S3 ajoutée à la table mais jamais citée dans l'Ordonnancement.
  const avecS3 = texte.replace(
    /(\| \[S2\]\(S2\.md\)[^\n]*\n)/,
    '$1| [S3](S3.md) | T4 | Troisième tâche | Sonnet | medium | — | S2 | `src/c.mjs` | [ ] |\n',
  );
  if (avecS3 === texte) throw new Error('ligne S2 introuvable : insertion de S3 impossible');
  writeFileSync(chemin, avecS3);
  // S1 et S2 faites et relues, pour que la boucle des vagues déjà écrites (S1, S2) se termine sans
  // rien rendre avant d'atteindre le contrôle de fin — S3 (hors vague) reste seule en cause.
  initDepot(cwd);
  git(cwd, 'commit', '--allow-empty', '-q', '-m', 'S1 et S2\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2\nPlan: P9/S2/T3');
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 0\nCouverture : complète\n');
  writeFileSync(join(cwd, 'plans', 'P9', 'S2.revue.md'), 'Bloquant : 0\nCouverture : complète\n');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question') return `action attendue "question" (S3 hors vague), reçu: ${sortie}`;
  if (!/S3/.test(action.motif)) return `motif attendu citant S3, reçu: ${action.motif}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// prochaine-action.mjs — T5/P10/S2 : filtre, interruption, prémisse réfutée, rebase, arbre sale,
// validation acquittée. Décision 2026-09-24 (points 7-8), incident ebm-msp.
// ════════════════════════════════════════════════════════════════════════════════════════════════

cas('T5 : rebase en cours → question', () => {
  const cwd = dossierJetable('workflow-pa-rebase-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  initEtCommitTout(cwd);
  mkdirSync(join(cwd, '.git', 'rebase-merge'), { recursive: true });
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question') return `action attendue "question" (rebase en cours), reçu: ${sortie}`;
  if (!/rebase/.test(action.motif)) return `motif attendu citant "rebase", reçu: ${action.motif}`;
  return null;
});

// Anti-raccourci (S2.md) : un test d'interruption dont l'arbre est propre ne prouverait pas la
// priorité sur `pousser` — celui-ci porte un commit d'avance ET un fichier suivi modifié non commité.
cas("T5 : interruption + arbre sale, un commit d'avance → relancer-interrompue (jamais pousser)", () => {
  const cwd = dossierJetable('workflow-pa-interruption-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 0\nCouverture : complète\n');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd, stdio: 'pipe' });
  git(cwd, 'config', 'user.email', 'test@local');
  git(cwd, 'config', 'user.name', 'Test');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-q', '-m', 'S1\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2');
  const bare = dossierJetable('workflow-pa-interruption-bare-');
  execFileSync('git', ['init', '--bare', '-q'], { cwd: bare, stdio: 'pipe' });
  git(cwd, 'remote', 'add', 'origin', bare);
  git(cwd, 'push', '-q', '-u', 'origin', 'main');
  writeFileSync(join(cwd, 'scratch.txt'), 'x\n');
  git(cwd, 'add', 'scratch.txt');
  git(cwd, 'commit', '-q', '-m', 'travail local non poussé'); // avance > 0 sur origin/main
  writeFileSync(
    join(cwd, 'plans', 'P9', 'S2.echec.md'),
    ['Nature : interruption', 'Tentatives : reprise=0 enquete=0', ''].join('\n'),
  );
  git(cwd, 'add', 'plans/P9/S2.echec.md');
  git(cwd, 'commit', '-q', '-m', 'S2 interrompue par quota');
  writeFileSync(join(cwd, 'scratch.txt'), 'y\n'); // fichier suivi modifié, non commité : arbre sale
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (action && action.action === 'pousser') return `jamais "pousser" quand une session est interrompue : ${sortie}`;
  if (!action || action.action !== 'relancer-interrompue') return `action attendue "relancer-interrompue", reçu: ${sortie}`;
  if (action.session !== 'S2') return `session attendue S2, reçu ${action.session}`;
  return null;
});

cas("T5 : arbre sale (fichier suivi modifié), un commit d'avance, aucun échec → question arbre-sale (jamais pousser)", () => {
  const cwd = dossierJetable('workflow-pa-arbre-sale-pousser-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 0\nCouverture : complète\n');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd, stdio: 'pipe' });
  git(cwd, 'config', 'user.email', 'test@local');
  git(cwd, 'config', 'user.name', 'Test');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-q', '-m', 'S1\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2');
  const bare = dossierJetable('workflow-pa-arbre-sale-pousser-bare-');
  execFileSync('git', ['init', '--bare', '-q'], { cwd: bare, stdio: 'pipe' });
  git(cwd, 'remote', 'add', 'origin', bare);
  git(cwd, 'push', '-q', '-u', 'origin', 'main');
  writeFileSync(join(cwd, 'scratch.txt'), 'x\n');
  git(cwd, 'add', 'scratch.txt');
  git(cwd, 'commit', '-q', '-m', 'travail local non poussé'); // avance > 0
  writeFileSync(join(cwd, 'scratch.txt'), 'y\n'); // modifié, non commité : arbre sale
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (action && action.action === 'pousser') return `jamais "pousser" sur un arbre sale : ${sortie}`;
  if (!action || action.action !== 'question') return `action attendue "question" (arbre sale), reçu: ${sortie}`;
  if (!/arbre/.test(action.motif)) return `motif attendu citant l'arbre, reçu: ${action.motif}`;
  return null;
});

cas("T5 : Nature : filtre → question, jamais reprise à l'identique (même avec Auto : oui)", () => {
  const cwd = dossierJetable('workflow-pa-filtre-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  writeFileSync(
    join(cwd, 'plans', 'P9', 'S1.echec.md'),
    ['Nature : filtre', 'Tentatives : reprise=0 enquete=0', 'Auto : oui · option 1', ''].join('\n'),
  );
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question') return `action attendue "question" (filtre), reçu: ${sortie}`;
  if (!/filtre/.test(action.motif)) return `motif attendu citant "filtre", reçu: ${action.motif}`;
  return null;
});

cas('T5 : Premisse : refutee → suit la branche exécution, jamais verifier-premisse', () => {
  const cwd = dossierJetable('workflow-pa-premisse-refutee-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  writeFileSync(
    join(cwd, 'plans', 'P9', 'S1.echec.md'),
    [
      'Nature : prémisse',
      'Tentatives : reprise=0 enquete=0',
      'Premisse : refutee · la fonction ne renvoie jamais null (verificateur-premisse)',
      '',
    ].join('\n'),
  );
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (action && action.action === 'verifier-premisse') {
    return `verifier-premisse n'aurait pas dû être rendu (prémisse déjà réfutée) : ${sortie}`;
  }
  if (!action || action.action !== 'reprendre') return `action attendue "reprendre" (branche exécution), reçu: ${sortie}`;
  return null;
});

cas('T5 : vague validation-humaine dont le libellé contient « validée » → acquittée, la suivante avance', () => {
  const cwd = dossierJetable('workflow-pa-validee-');
  cpSync(join(FIXTURES, 'plans', 'moteur-validation-humaine'), join(cwd, 'plans', 'P9'), { recursive: true });
  const chemin = join(cwd, 'plans', 'P9', 'index.md');
  writeFileSync(
    chemin,
    readFileSync(chemin, 'utf8').replace(
      '- **Vague 1 — validation-humaine** : S1.',
      '- **Vague 1 — validation-humaine, validée le 2026-09-24** : S1.',
    ),
  );
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 0\nCouverture : complète\n');
  initDepot(cwd);
  git(cwd, 'commit', '--allow-empty', '-q', '-m', 'S1\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (action && action.action === 'validation-humaine') {
    return `validation-humaine n'aurait pas dû être rendu (vague déjà validée) : ${sortie}`;
  }
  if (!action || action.action !== 'lancer') return `action attendue "lancer" (vague 2, S2), reçu: ${sortie}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// prochaine-action.mjs — T6/P10/S2 : action cloturer, une passe Opus de remédiation par plan.
// Décision 2026-09-24 (points 4 et 6).
// ════════════════════════════════════════════════════════════════════════════════════════════════

// Anti-raccourci (S2.md) : le `.echec.md` de S1 est bien SUPPRIMÉ PAR UN COMMIT, comme au PASS réel
// (reprendre-echec/SKILL.md Étape 5) — un fichier qui n'a jamais existé ne prouverait pas que le
// décompte `Remédiation Opus :` survit à sa suppression.
cas("T6 : Remédiation Opus : 1 déjà consommée sur le plan → question budget-opus sur la session suivante qui la redemande", () => {
  const cwd = dossierJetable('workflow-pa-budget-opus-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  const chemin = join(cwd, 'plans', 'P9', 'index.md');
  writeFileSync(chemin, readFileSync(chemin, 'utf8').replace('Workflow : v0.39.0', 'Workflow : v0.39.0\nRemédiation Opus : 1'));
  initDepot(cwd);
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-q', '-m', 'S1\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2');
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 0\nCouverture : complète\n');
  writeFileSync(
    join(cwd, 'plans', 'P9', 'S1.echec.md'),
    ['Nature : exécution', 'Tentatives : reprise=1 enquete=0', ''].join('\n'),
  );
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-q', '-m', "S1 en échec, remédiée en Opus (compté dans l'index)");
  // PASS réel : le rapport disparaît, la session reste faite (Plan: déjà commité plus haut).
  git(cwd, 'rm', '-q', 'plans/P9/S1.echec.md');
  git(cwd, 'commit', '-q', '-m', 'S1 résolue');
  // S2 échoue à son tour, en exécution, déjà à sa 2e reprise (donc un cran au-dessus de son modèle
  // Sonnet, c'est-à-dire Opus) : le budget d'une seule passe Opus par plan est déjà consommé.
  writeFileSync(
    join(cwd, 'plans', 'P9', 'S2.echec.md'),
    ['Nature : exécution', 'Tentatives : reprise=1 enquete=0', 'Blocage : relancer après correction', ''].join('\n'),
  );
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question') return `action attendue "question" (budget Opus épuisé), reçu: ${sortie}`;
  if (!/opus/i.test(action.motif)) return `motif attendu citant Opus, reçu: ${action.motif}`;
  return null;
});

cas("T6 : revue ajoutée puis supprimée par un commit (tri de clôture) → pas de relire", () => {
  const cwd = dossierJetable('workflow-pa-revue-ajoutee-supprimee-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  initDepot(cwd);
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-q', '-m', 'S1\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2');
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 0\nCouverture : complète\n');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-q', '-m', 'revue de S1 déposée');
  git(cwd, 'rm', '-q', 'plans/P9/S1.revue.md');
  git(cwd, 'commit', '-q', '-m', 'tri de clôture : revue rangée');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (action && action.action === 'relire') return `relire n'aurait pas dû être rendu (revue ajoutée par un commit) : ${sortie}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// brief-a-jour.mjs — contrôle mécanique décision → brief (T4, P9/S2)
// ════════════════════════════════════════════════════════════════════════════════════════════════

/** Comme `git`, mais avec des dates de commit imposées (GIT_AUTHOR_DATE / GIT_COMMITTER_DATE) —
 * pour les cas où l'ordre chronologique entre deux commits doit être garanti, pas seulement probable. */
function commiterDate(cwd, message, dateIso) {
  execFileSync('git', ['add', '-A'], { cwd, stdio: 'pipe' });
  execFileSync('git', ['commit', '-q', '-m', message], {
    cwd,
    stdio: 'pipe',
    env: { ...process.env, GIT_AUTHOR_DATE: dateIso, GIT_COMMITTER_DATE: dateIso },
  });
}

cas('brief-a-jour : pas de PROJECT_BRIEF.md → SANS OBJET, code 0', () => {
  const cwd = dossierJetable('workflow-brief-sans-objet-');
  initDepot(cwd);
  writeFileSync(join(cwd, 'lisez-moi.md'), 'rien à voir\n');
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'init');
  const { code, sortie } = lancer(BRIEF_A_JOUR, [], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!sortie.includes('SANS OBJET — pas de PROJECT_BRIEF.md')) return `sortie inattendue: ${sortie}`;
  return null;
});

cas('brief-a-jour : décision `Brief : inchangé` → RAS', () => {
  const cwd = dossierJetable('workflow-brief-inchange-');
  initDepot(cwd);
  writeFileSync(join(cwd, 'PROJECT_BRIEF.md'), '# Brief\n');
  mkdirSync(join(cwd, 'docs', 'decisions'), { recursive: true });
  writeFileSync(
    join(cwd, 'docs', 'decisions', '2026-01-01-d1.md'),
    '# Décision\n\n## Conséquences\n...\n\nBrief : inchangé (sans effet)\n',
  );
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'init + décision inchangée');
  const { code, sortie } = lancer(BRIEF_A_JOUR, [], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!/^RAS — 1 décision/m.test(sortie)) return `RAS attendu: ${sortie}`;
  return null;
});

cas('brief-a-jour : `Brief : Roadmap : …` commitée avec le brief → RAS', () => {
  const cwd = dossierJetable('workflow-brief-avec-');
  initDepot(cwd);
  writeFileSync(join(cwd, 'lisez-moi.md'), 'init\n');
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'init');
  writeFileSync(join(cwd, 'PROJECT_BRIEF.md'), '# Brief\n\n### MVP\n- [ ] item\n');
  mkdirSync(join(cwd, 'docs', 'decisions'), { recursive: true });
  writeFileSync(
    join(cwd, 'docs', 'decisions', '2026-01-02-d2.md'),
    '# Décision\n\n## Conséquences\n...\n\nBrief : Roadmap : ajout d\'un item\n',
  );
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'décision + brief ensemble');
  const { code, sortie } = lancer(BRIEF_A_JOUR, [], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!/^RAS — 1 décision/m.test(sortie)) return `RAS attendu: ${sortie}`;
  return null;
});

cas('brief-a-jour : même décision commitée SANS le brief → ÉCART, code 1', () => {
  const cwd = dossierJetable('workflow-brief-sans-');
  initDepot(cwd);
  writeFileSync(join(cwd, 'PROJECT_BRIEF.md'), '# Brief\n\n### MVP\n- [ ] item\n');
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'init brief');
  mkdirSync(join(cwd, 'docs', 'decisions'), { recursive: true });
  writeFileSync(
    join(cwd, 'docs', 'decisions', '2026-01-03-d3.md'),
    '# Décision\n\n## Conséquences\n...\n\nBrief : Roadmap : ajout d\'un item\n',
  );
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'décision seule');
  const { code, sortie } = lancer(BRIEF_A_JOUR, [], cwd);
  if (code !== 1) return `code ${code} attendu 1, sortie: ${sortie}`;
  if (!/^ÉCART docs\/decisions\/2026-01-03-d3\.md — Brief : Roadmap annoncé, PROJECT_BRIEF\.md absent du commit .+ et aucun Brief-applique$/m.test(sortie)) {
    return `ligne ÉCART attendue absente ou mal formée: ${sortie}`;
  }
  return null;
});

cas('brief-a-jour : cas précédent + commit ultérieur avec `Brief-applique:` → RAS', () => {
  const cwd = dossierJetable('workflow-brief-applique-');
  initDepot(cwd);
  writeFileSync(join(cwd, 'PROJECT_BRIEF.md'), '# Brief\n\n### MVP\n- [ ] item\n');
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'init brief');
  mkdirSync(join(cwd, 'docs', 'decisions'), { recursive: true });
  writeFileSync(
    join(cwd, 'docs', 'decisions', '2026-01-04-d4.md'),
    '# Décision\n\n## Conséquences\n...\n\nBrief : Roadmap : ajout d\'un item\n',
  );
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'décision seule');
  writeFileSync(join(cwd, 'PROJECT_BRIEF.md'), '# Brief\n\n### MVP\n- [x] item\n');
  git(cwd, 'add', '-A');
  execFileSync('git', [
    'commit', '-q', '-m',
    'docs(brief): applique la décision\n\nBrief-applique: docs/decisions/2026-01-04-d4.md',
  ], { cwd, stdio: 'pipe' });
  const { code, sortie } = lancer(BRIEF_A_JOUR, [], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!/^RAS — 1 décision/m.test(sortie)) return `RAS attendu: ${sortie}`;
  return null;
});

cas(
  'brief-a-jour : cas précédent + commit ultérieur du brief SANS `Brief-applique:` (clôture qui coche la roadmap) → toujours ÉCART',
  () => {
    const cwd = dossierJetable('workflow-brief-faille-dates-');
    initDepot(cwd);
    writeFileSync(join(cwd, 'PROJECT_BRIEF.md'), '# Brief\n\n### MVP\n- [ ] item\n');
    git(cwd, 'add', '-A');
    git(cwd, 'commit', '-q', '-m', 'init brief');
    mkdirSync(join(cwd, 'docs', 'decisions'), { recursive: true });
    writeFileSync(
      join(cwd, 'docs', 'decisions', '2026-01-05-d5.md'),
      '# Décision\n\n## Conséquences\n...\n\nBrief : Roadmap : ajout d\'un item\n',
    );
    git(cwd, 'add', '-A');
    git(cwd, 'commit', '-q', '-m', 'décision seule');
    // Clôture de plan : coche la roadmap, sans jamais dire quelle décision elle applique — c'est la
    // faille qu'une comparaison de dates manquerait (le brief redevient "récent").
    writeFileSync(join(cwd, 'PROJECT_BRIEF.md'), '# Brief\n\n### MVP\n- [x] item\n');
    git(cwd, 'add', '-A');
    git(cwd, 'commit', '-q', '-m', 'fin de plan : roadmap cochée');
    const { code, sortie } = lancer(BRIEF_A_JOUR, [], cwd);
    if (code !== 1) return `code ${code} attendu 1 (la faille des dates ne doit pas passer), sortie: ${sortie}`;
    if (!/^ÉCART docs\/decisions\/2026-01-05-d5\.md —/m.test(sortie)) return `ligne ÉCART attendue absente: ${sortie}`;
    return null;
  },
);

cas('brief-a-jour : décision sans ligne `Brief :`, plus récente que le brief → ÉCART', () => {
  const cwd = dossierJetable('workflow-brief-sans-ligne-recente-');
  initDepot(cwd);
  writeFileSync(join(cwd, 'PROJECT_BRIEF.md'), '# Brief\n');
  commiterDate(cwd, 'init brief', '2020-01-01T10:00:00+00:00');
  mkdirSync(join(cwd, 'docs', 'decisions'), { recursive: true });
  writeFileSync(join(cwd, 'docs', 'decisions', '2020-06-01-d6.md'), '# Décision\n\n## Conséquences\n...\n');
  commiterDate(cwd, 'décision sans ligne Brief', '2020-06-01T10:00:00+00:00');
  const { code, sortie } = lancer(BRIEF_A_JOUR, [], cwd);
  if (code !== 1) return `code ${code} attendu 1, sortie: ${sortie}`;
  if (!/^ÉCART docs\/decisions\/2020-06-01-d6\.md — pas de ligne Brief :, décision postérieure au dernier commit du brief \(2020-01-01\)$/m.test(sortie)) {
    return `ligne ÉCART attendue absente ou mal formée: ${sortie}`;
  }
  return null;
});

cas('brief-a-jour : décision sans ligne `Brief :`, plus ancienne que le brief → RAS', () => {
  const cwd = dossierJetable('workflow-brief-sans-ligne-ancienne-');
  initDepot(cwd);
  mkdirSync(join(cwd, 'docs', 'decisions'), { recursive: true });
  writeFileSync(join(cwd, 'docs', 'decisions', '2019-01-01-d7.md'), '# Décision\n\n## Conséquences\n...\n');
  commiterDate(cwd, 'décision sans ligne Brief, ancienne', '2019-01-01T10:00:00+00:00');
  writeFileSync(join(cwd, 'PROJECT_BRIEF.md'), '# Brief\n');
  commiterDate(cwd, 'brief plus récent', '2020-01-01T10:00:00+00:00');
  const { code, sortie } = lancer(BRIEF_A_JOUR, [], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!/^RAS — 1 décision/m.test(sortie)) return `RAS attendu: ${sortie}`;
  return null;
});

/** Dépôt de test « règles » : CLAUDE.md présent, pas de PROJECT_BRIEF.md. */
function depotRegles(prefixe) {
  const cwd = dossierJetable(prefixe);
  initDepot(cwd);
  writeFileSync(join(cwd, 'CLAUDE.md'), '# CLAUDE\n\n## Règles spécifiques\n');
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'init');
  mkdirSync(join(cwd, 'docs', 'decisions'), { recursive: true });
  return cwd;
}
const REGLE_ANNONCEE = '# Décision\n\n## Conséquences\n...\n\nRègles : pas de suppression : ajout d\'un interdit\n';

cas('brief-a-jour : `Règles : inchangées` → RAS', () => {
  const cwd = depotRegles('workflow-regles-inchangees-');
  writeFileSync(join(cwd, 'docs', 'decisions', '2026-02-01-r1.md'), '# D\n\nRègles : inchangées\n');
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'décision');
  const { code, sortie } = lancer(BRIEF_A_JOUR, [], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!/^RAS — 1 décision/m.test(sortie)) return `RAS attendu: ${sortie}`;
  return null;
});

cas('brief-a-jour : `Règles : <règle> : …` commitée avec CLAUDE.md → RAS', () => {
  const cwd = depotRegles('workflow-regles-avec-');
  writeFileSync(join(cwd, 'docs', 'decisions', '2026-02-02-r2.md'), REGLE_ANNONCEE);
  writeFileSync(join(cwd, 'CLAUDE.md'), '# CLAUDE\n\n## Règles spécifiques\n- pas de suppression\n');
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'décision + règles');
  const { code, sortie } = lancer(BRIEF_A_JOUR, [], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!/^RAS — 1 décision/m.test(sortie)) return `RAS attendu: ${sortie}`;
  return null;
});

cas('brief-a-jour : règle annoncée SANS CLAUDE.md → ÉCART qui nomme la règle, code 1 (même sans brief)', () => {
  const cwd = depotRegles('workflow-regles-sans-');
  writeFileSync(join(cwd, 'docs', 'decisions', '2026-02-03-r3.md'), REGLE_ANNONCEE);
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'décision seule');
  const { code, sortie } = lancer(BRIEF_A_JOUR, [], cwd);
  if (code !== 1) return `code ${code} attendu 1, sortie: ${sortie}`;
  if (sortie.includes('SANS OBJET')) return `SANS OBJET inattendu: ${sortie}`;
  if (!/^ÉCART docs\/decisions\/2026-02-03-r3\.md — Règles : pas de suppression annoncé, CLAUDE\.md absent du commit .+ et aucun Regles-appliquees$/m.test(sortie)) {
    return `ligne ÉCART attendue absente ou mal formée: ${sortie}`;
  }
  return null;
});

cas('brief-a-jour : règle annoncée + commit postérieur `Regles-appliquees:` → RAS', () => {
  const cwd = depotRegles('workflow-regles-rattrapage-');
  writeFileSync(join(cwd, 'docs', 'decisions', '2026-02-04-r4.md'), REGLE_ANNONCEE);
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'décision seule');
  writeFileSync(join(cwd, 'CLAUDE.md'), '# CLAUDE\n\n## Règles spécifiques\n- pas de suppression\n');
  git(cwd, 'add', '-A');
  execFileSync('git', [
    'commit', '-q', '-m',
    'docs(regles): applique la décision\n\nRegles-appliquees: docs/decisions/2026-02-04-r4.md',
  ], { cwd, stdio: 'pipe' });
  const { code, sortie } = lancer(BRIEF_A_JOUR, [], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!/^RAS — 1 décision/m.test(sortie)) return `RAS attendu: ${sortie}`;
  return null;
});

cas('brief-a-jour : `Regles-appliquees:` ANTÉRIEUR à la décision → toujours ÉCART (anti-raccourci)', () => {
  const cwd = depotRegles('workflow-regles-anterieur-');
  writeFileSync(join(cwd, 'CLAUDE.md'), '# CLAUDE\n\n## Règles spécifiques\n- autre\n');
  git(cwd, 'add', '-A');
  execFileSync('git', [
    'commit', '-q', '-m',
    'docs(regles): applique par avance\n\nRegles-appliquees: docs/decisions/2026-02-05-r5.md',
  ], { cwd, stdio: 'pipe' });
  writeFileSync(join(cwd, 'docs', 'decisions', '2026-02-05-r5.md'), REGLE_ANNONCEE);
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'décision seule');
  const { code, sortie } = lancer(BRIEF_A_JOUR, [], cwd);
  if (code !== 1) return `code ${code} attendu 1 (rattrapage antérieur refusé), sortie: ${sortie}`;
  if (!/^ÉCART docs\/decisions\/2026-02-05-r5\.md — Règles :/m.test(sortie)) return `ligne ÉCART attendue absente: ${sortie}`;
  return null;
});

cas('brief-a-jour : décision sans ligne `Règles :` → aucune ligne d\'écart', () => {
  const cwd = depotRegles('workflow-regles-absente-');
  writeFileSync(join(cwd, 'docs', 'decisions', '2026-02-06-r6.md'), '# D\n\n## Conséquences\n...\n');
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'décision ancienne');
  const { code, sortie } = lancer(BRIEF_A_JOUR, [], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (/ÉCART/.test(sortie)) return `aucun ÉCART attendu: ${sortie}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// collecter-incidents.mjs — champs regroupés sur une puce, séparés par `·` (T3, P10/S1)
// ════════════════════════════════════════════════════════════════════════════════════════════════
const COLLECTER_INCIDENTS = join(BIN, 'collecter-incidents.mjs');

cas('collecter-incidents : champs groupés sur une puce (Champ · Champ · Champ) tous lus → pas de ⚠', () => {
  // Le gabarit §9b met trois champs par puce, séparés par `·` — le collecteur ne lisait jusqu'ici
  // qu'un seul champ par ligne (celui qui ouvre la puce), 9 incidents sur 11 en portaient un faux
  // positif « ⚠ en-tête incomplet » (docs/incidents/2026-09-24-synthese.md).
  const projets = dossierJetable('workflow-ci-projets-');
  const projet = join(projets, 'monprojet');
  const dossierIncidents = join(projet, 'docs', 'workflow', 'incidents');
  mkdirSync(dossierIncidents, { recursive: true });
  mkdirSync(join(projet, '.git'), { recursive: true }); // le collecteur ne scrute que les dossiers avec .git
  writeFileSync(
    join(dossierIncidents, '2026-09-20-test.md'),
    [
      '# Incident workflow — 2026-09-20 — test',
      '',
      '- Projet : monprojet · Workflow : v0.40.0 · Plan : P1/S1',
      '- Environnement : Desktop · sous-agent',
      '- Étape : test · Nature : environnement',
      '',
      '## Symptôme',
      'x',
    ].join('\n'),
  );
  const { code, sortie } = lancer(COLLECTER_INCIDENTS, ['--projets', projets, '--json'], projets);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const json = JSON.parse(sortie);
  if (json.incidents.length !== 1) return `1 incident attendu, reçu ${json.incidents.length}: ${sortie}`;
  const inc = json.incidents[0];
  if (!inc.conforme) return `en-tête attendu conforme (champs groupés lus), reçu: ${JSON.stringify(inc)}`;
  if (inc.workflow !== 'v0.40.0' || inc.plan !== 'P1/S1') {
    return `Workflow/Plan (groupés sur la puce Projet) mal lus: ${JSON.stringify(inc)}`;
  }
  if (inc.etape !== 'test' || inc.nature !== 'environnement') {
    return `Étape/Nature (groupés sur la 3e puce) mal lus: ${JSON.stringify(inc)}`;
  }
  return null;
});

cas('collecter-incidents : en-tête vraiment incomplet (champ manquant) → toujours ⚠', () => {
  // Anti-raccourci (T3) : ne pas régler les faux positifs en tolérant un champ absent — un en-tête
  // réellement incomplet doit rester signalé.
  const projets = dossierJetable('workflow-ci-projets-incomplet-');
  const projet = join(projets, 'monprojet');
  const dossierIncidents = join(projet, 'docs', 'workflow', 'incidents');
  mkdirSync(dossierIncidents, { recursive: true });
  mkdirSync(join(projet, '.git'), { recursive: true });
  writeFileSync(
    join(dossierIncidents, '2026-09-20-test.md'),
    [
      '# Incident workflow — 2026-09-20 — test',
      '',
      '- Projet : monprojet · Workflow : v0.40.0',
      '- Environnement : Desktop',
      '- Nature : environnement',
      '',
    ].join('\n'),
  );
  const { code, sortie } = lancer(COLLECTER_INCIDENTS, ['--projets', projets, '--json'], projets);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const json = JSON.parse(sortie);
  const inc = json.incidents[0];
  if (inc.conforme) return `en-tête attendu non conforme (Plan et Étape absents), reçu: ${JSON.stringify(inc)}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// sync-workflow.mjs — cache plugin : seule la version la plus récente de chaque marketplace compte
// (docs/workflow/incidents/2026-09-29-cache-plugin-anciennes-versions.md)
// ════════════════════════════════════════════════════════════════════════════════════════════════
const SYNC_WORKFLOW = join(BIN, 'sync-workflow.mjs');

/** Payload minimal en `version`, projet vide, et un CLAUDE_CONFIG_DIR jetable dont le cache porte
 * `caches` = { marketplace: [versions…] }. Lance sync-workflow et renvoie {code, sortie}. */
function syncAvecCache(version, caches) {
  const source = dossierJetable('workflow-sync-source-');
  mkdirSync(join(source, '.claude-plugin'), { recursive: true });
  writeFileSync(join(source, '.claude-plugin', 'plugin.json'), JSON.stringify({ version }));
  writeFileSync(join(source, 'CLAUDE-BASE.md'), '# base\n');
  const projet = dossierJetable('workflow-sync-projet-');
  const config = dossierJetable('workflow-sync-config-');
  for (const [marketplace, versions] of Object.entries(caches)) {
    for (const v of versions) {
      const d = join(config, 'plugins', 'cache', marketplace, 'workflow', v, '.claude-plugin');
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, 'plugin.json'), JSON.stringify({ version: v }));
    }
  }
  return lancer(SYNC_WORKFLOW, ['--source', source, '--projet', projet], projet, { CLAUDE_CONFIG_DIR: config });
}

cas('sync-workflow : anciennes versions en cache à côté de la version à jour → écrit, aucune ligne CACHE', () => {
  // Le cas de l'incident : `claude plugin update` laisse 0.40.0… en place à côté de la version courante.
  const { code, sortie } = syncAvecCache('0.47.0', { templates: ['0.40.0', '0.41.0', '0.46.0', '0.47.0'] });
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (/CACHE/.test(sortie)) return `aucune ligne CACHE attendue: ${sortie}`;
  return null;
});

cas('sync-workflow : version la plus récente du cache en retard sur la source → sortie 3, seule elle est citée', () => {
  // Le cas du 2026-08-28 (cache 0.10.0, payload 0.17.1) doit rester bloqué.
  const { code, sortie } = syncAvecCache('0.47.0', { templates: ['0.45.0', '0.46.0'] });
  if (code !== 3) return `code ${code} attendu 3, sortie: ${sortie}`;
  if (!/CACHE\s+plugin workflow 0\.46\.0 en cache/.test(sortie)) return `ligne CACHE 0.46.0 absente: ${sortie}`;
  if (/0\.45\.0/.test(sortie)) return `0.45.0 (reste de mise à jour) ne doit pas être cité: ${sortie}`;
  return null;
});

cas('sync-workflow : versions comparées numériquement (0.10.0 plus récente que 0.9.0)', () => {
  // L'ordre alphabétique placerait 0.9.0 après 0.10.0 et bloquerait à tort.
  const { code, sortie } = syncAvecCache('0.10.0', { templates: ['0.9.0', '0.10.0'] });
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  return null;
});

cas('sync-workflow : une marketplace à jour, une autre en retard → sortie 3 sur la seconde', () => {
  const { code, sortie } = syncAvecCache('0.47.0', { templates: ['0.47.0'], autre: ['0.30.0'] });
  if (code !== 3) return `code ${code} attendu 3, sortie: ${sortie}`;
  if (!/0\.30\.0 en cache/.test(sortie)) return `ligne CACHE 0.30.0 absente: ${sortie}`;
  return null;
});

// ── Dérive conservée, obsolète modifié, manifeste illisible, binaires (P19/S2/T2) ──
function syncMaj(version, fichiers) {
  const source = dossierJetable('workflow-maj-source-');
  mkdirSync(join(source, '.claude-plugin'), { recursive: true });
  writeFileSync(join(source, '.claude-plugin', 'plugin.json'), JSON.stringify({ version }));
  for (const [nom, contenu] of Object.entries(fichiers)) writeFileSync(join(source, nom), contenu);
  return source;
}
function lancerSync(source, projet, config, extra = []) {
  return lancer(SYNC_WORKFLOW, ['--source', source, '--projet', projet, ...extra], projet, { CLAUDE_CONFIG_DIR: config });
}

cas('sync-workflow : dérive locale — signalée et contenu intact aux 2ᵉ ET 3ᵉ passages', () => {
  const source = syncMaj('1.0.0', { 'CLAUDE-BASE.md': '# base\n' });
  const projet = dossierJetable('workflow-maj-projet-');
  const config = dossierJetable('workflow-maj-config-');
  const cible = join(projet, '.claude/workflow/CLAUDE-BASE.md');
  let r = lancerSync(source, projet, config);
  if (r.code !== 0) return `passage 1: code ${r.code}: ${r.sortie}`;
  writeFileSync(cible, '# base modifiée localement\n');
  for (const n of [2, 3]) {
    r = lancerSync(source, projet, config);
    if (r.code !== 0) return `passage ${n}: code ${r.code}: ${r.sortie}`;
    if (!/DÉRIVE\s+\.claude\/workflow\/CLAUDE-BASE\.md/.test(r.sortie)) return `passage ${n}: DÉRIVE absente: ${r.sortie}`;
    if (readFileSync(cible, 'utf8') !== '# base modifiée localement\n') return `passage ${n}: contenu local écrasé`;
  }
  return null;
});

cas('sync-workflow : obsolète modifié localement — gardé et signalé aux deux passages, supprimé par --force', () => {
  const projet = dossierJetable('workflow-maj-projet-');
  const config = dossierJetable('workflow-maj-config-');
  const s1 = syncMaj('1.0.0', { 'CLAUDE-BASE.md': '# base\n', 'WORKFLOW.md': '# wf\n' });
  let r = lancerSync(s1, projet, config);
  if (r.code !== 0) return `sync initial: ${r.sortie}`;
  const cible = join(projet, '.claude/workflow/WORKFLOW.md');
  writeFileSync(cible, '# wf local\n');
  const s2 = syncMaj('1.0.1', { 'CLAUDE-BASE.md': '# base\n' });
  for (const n of [1, 2]) {
    r = lancerSync(s2, projet, config);
    if (r.code !== 0) return `passage ${n}: code ${r.code}: ${r.sortie}`;
    if (!/DÉRIVE\s+\.claude\/workflow\/WORKFLOW\.md/.test(r.sortie)) return `passage ${n}: DÉRIVE absente: ${r.sortie}`;
    if (!existsSync(cible) || readFileSync(cible, 'utf8') !== '# wf local\n') return `passage ${n}: obsolète modifié perdu`;
  }
  r = lancerSync(s2, projet, config, ['--force']);
  if (r.code !== 0) return `--force: code ${r.code}: ${r.sortie}`;
  if (existsSync(cible)) return '--force devait supprimer l\'obsolète';
  return null;
});

cas('sync-workflow : obsolète propre — supprimé', () => {
  const projet = dossierJetable('workflow-maj-projet-');
  const config = dossierJetable('workflow-maj-config-');
  let r = lancerSync(syncMaj('1.0.0', { 'CLAUDE-BASE.md': '# b\n', 'WORKFLOW.md': '# wf\n' }), projet, config);
  if (r.code !== 0) return `sync initial: ${r.sortie}`;
  r = lancerSync(syncMaj('1.0.1', { 'CLAUDE-BASE.md': '# b\n' }), projet, config);
  if (r.code !== 0) return `code ${r.code}: ${r.sortie}`;
  if (existsSync(join(projet, '.claude/workflow/WORKFLOW.md'))) return 'obsolète propre non supprimé';
  return null;
});

cas('sync-workflow : manifeste illisible → sortie 2, nommé, arbre inchangé', () => {
  const source = syncMaj('1.0.0', { 'CLAUDE-BASE.md': '# b\n' });
  const projet = dossierJetable('workflow-maj-projet-');
  const config = dossierJetable('workflow-maj-config-');
  mkdirSync(join(projet, '.claude/workflow'), { recursive: true });
  writeFileSync(join(projet, '.claude/workflow/manifest.json'), '{');
  const r = lancerSync(source, projet, config);
  if (r.code !== 2) return `code ${r.code} attendu 2: ${r.sortie}`;
  if (!/manifest\.json/.test(r.sortie) || !/illisible/.test(r.sortie)) return `message incomplet: ${r.sortie}`;
  if (existsSync(join(projet, '.claude/workflow/CLAUDE-BASE.md'))) return 'fichier écrit malgré le manifeste illisible';
  if (readFileSync(join(projet, '.claude/workflow/manifest.json'), 'utf8') !== '{') return 'manifeste modifié';
  return null;
});

cas('sync-workflow : binaires (extension .pdf, octet NUL sans extension) copiés octet pour octet', () => {
  const pdf = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x0d, 0x0a, 0xff, 0xfe, 0x00, 0x80]);
  const nul = Buffer.from([0x41, 0x0d, 0x0a, 0x00, 0xc3, 0x28, 0x0d, 0x0a]);
  const source = syncMaj('1.0.0', { 'CLAUDE-BASE.md': '# b\n' });
  mkdirSync(join(source, 'templates'), { recursive: true });
  writeFileSync(join(source, 'templates', 'doc.pdf'), pdf);
  writeFileSync(join(source, 'templates', 'brut'), nul);
  const projet = dossierJetable('workflow-maj-projet-');
  const config = dossierJetable('workflow-maj-config-');
  const r = lancerSync(source, projet, config);
  if (r.code !== 0) return `code ${r.code}: ${r.sortie}`;
  if (!readFileSync(join(projet, '.claude/workflow/templates/doc.pdf')).equals(pdf)) return '.pdf altéré';
  if (!readFileSync(join(projet, '.claude/workflow/templates/brut')).equals(nul)) return 'fichier à octet NUL altéré';
  return null;
});

// ── Allow en retard sur le gabarit (P17/S2/T3) ──
// Le gabarit est le VRAI plugin/templates/project-settings.json : une copie figée laisserait passer
// un socle mal calculé.
const GABARIT_REEL = join(RACINE, 'plugin', 'templates', 'project-settings.json');

/** Projet dont settings.json = le gabarit réel, avec `permissions` remplacé (undefined = clé retirée). */
function syncAllow(transformer) {
  const source = dossierJetable('workflow-sync-source-');
  mkdirSync(join(source, '.claude-plugin'), { recursive: true });
  mkdirSync(join(source, 'templates'), { recursive: true });
  writeFileSync(join(source, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: '0.47.0' }));
  writeFileSync(join(source, 'CLAUDE-BASE.md'), '# base\n');
  cpSync(GABARIT_REEL, join(source, 'templates', 'project-settings.json'));
  const gabarit = JSON.parse(readFileSync(GABARIT_REEL, 'utf8'));
  const projet = dossierJetable('workflow-sync-projet-');
  mkdirSync(join(projet, '.claude'), { recursive: true });
  const reglages = structuredClone(gabarit);
  transformer(reglages);
  writeFileSync(join(projet, '.claude', 'settings.json'), JSON.stringify(reglages));
  const config = dossierJetable('workflow-sync-config-');
  return lancer(SYNC_WORKFLOW, ['--source', source, '--projet', projet, '--check'], projet, { CLAUDE_CONFIG_DIR: config });
}

cas('sync-workflow : allow sans `git push` → ligne SETTINGS « allow en retard » qui le nomme', () => {
  const { sortie } = syncAllow((r) => { r.permissions.allow = r.permissions.allow.filter((e) => e !== 'Bash(git push:*)'); });
  if (!/SETTINGS\s+allow en retard sur le gabarit — manque : Bash\(git push:\*\)$/m.test(sortie)) return `ligne attendue absente: ${sortie}`;
  return null;
});

cas('sync-workflow : allow sans aucune entrée npm/npx mais socle complet → aucune ligne allow en retard', () => {
  const { sortie } = syncAllow((r) => {
    r.permissions.allow = r.permissions.allow.filter((e) => !e.startsWith('Bash(npm ') && !e.startsWith('Bash(npx '));
    r.permissions.allow.push('Bash(pytest:*)');
  });
  if (/allow en retard/.test(sortie)) return `aucune ligne attendue: ${sortie}`;
  return null;
});

cas('sync-workflow : aucun `permissions` → ligne allow en retard listant le socle, sans npm/npx', () => {
  const { sortie } = syncAllow((r) => { delete r.permissions; });
  const m = sortie.match(/SETTINGS\s+allow en retard sur le gabarit — manque : (.*)/);
  if (!m) return `ligne attendue absente: ${sortie}`;
  if (!m[1].includes('Bash(git push:*)') || !m[1].includes('Bash(node .claude/workflow/bin/n0.mjs:*)')) return `socle incomplet: ${m[1]}`;
  if (/npm|npx/.test(m[1])) return `npm/npx ne font pas partie du socle: ${m[1]}`;
  return null;
});

// ── modelSettings en retard sur le gabarit (P18/S1/T2) ── clés attendues dérivées du VRAI gabarit.
const clesModeleGabarit = Object.keys(JSON.parse(readFileSync(GABARIT_REEL, 'utf8')).modelSettings);

cas('sync-workflow : modelSettings aux seules clés 5.0 → ligne qui nomme les clés du gabarit', () => {
  const { sortie } = syncAllow((r) => {
    r.modelSettings = { 'claude-opus-5': { effortLevel: 'high' }, 'claude-sonnet-5': { effortLevel: 'medium' }, 'claude-haiku-4-5': { effortLevel: 'low' } };
  });
  const m = sortie.match(/SETTINGS\s+modelSettings en retard sur le gabarit — manque : (.*)/);
  if (!m) return `ligne attendue absente: ${sortie}`;
  if (clesModeleGabarit.length === 0) return 'gabarit sans modelSettings';
  const absentes = clesModeleGabarit.filter((k) => !m[1].split(', ').includes(k));
  return absentes.length ? `clés non nommées: ${absentes.join(', ')} dans ${m[1]}` : null;
});

cas('sync-workflow : modelSettings aux mêmes clés que le gabarit, autres valeurs → aucune ligne', () => {
  const { sortie } = syncAllow((r) => { for (const k of Object.keys(r.modelSettings)) r.modelSettings[k] = { effortLevel: 'xhigh' }; });
  if (/modelSettings en retard/.test(sortie)) return `aucune ligne attendue: ${sortie}`;
  return null;
});

cas('sync-workflow : aucun modelSettings → ligne listant toutes les clés du gabarit', () => {
  const { sortie } = syncAllow((r) => { delete r.modelSettings; });
  const m = sortie.match(/SETTINGS\s+modelSettings en retard sur le gabarit — manque : (.*)/);
  if (!m) return `ligne attendue absente: ${sortie}`;
  return m[1].split(', ').join('|') === clesModeleGabarit.join('|') ? null : `clés attendues ${clesModeleGabarit.join(', ')}, reçu: ${m[1]}`;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// installer-mods.mjs — installe et vérifie les mods du poste (P16/S2/T2)
// Un binaire factice, STATEFUL (il tient known_marketplaces.json et installed_plugins.json comme le
// vrai) et qui journalise ses arguments : sans ce journal, un script qui n'appelle rien passerait.
// ════════════════════════════════════════════════════════════════════════════════════════════════
const INSTALLER_MODS = join(BIN, 'installer-mods.mjs');

const FAUX_CLAUDE = `
import fs from 'node:fs';
import path from 'node:path';
const a = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(a) + '\\n');
const pd = path.join(process.env.CLAUDE_CONFIG_DIR, 'plugins');
fs.mkdirSync(pd, { recursive: true });
const rd = (n, vide) => { try { return JSON.parse(fs.readFileSync(path.join(pd, n), 'utf8')); } catch { return vide; } };
const wr = (n, o) => fs.writeFileSync(path.join(pd, n), JSON.stringify(o));
const lireJ = (...p) => JSON.parse(fs.readFileSync(path.join(...p), 'utf8'));
const versionDe = (mkt, mod) => {
  const loc = rd('known_marketplaces.json', {})[mkt].installLocation;
  const p = lireJ(loc, '.claude-plugin', 'marketplace.json').plugins.find((x) => x.name === mod);
  return lireJ(loc, p.source, '.claude-plugin', 'plugin.json').version;
};
const k = rd('known_marketplaces.json', {});
const ip = rd('installed_plugins.json', { version: 2, plugins: {} });
if (a[0] === '--version') { console.log('9.9.9 (faux claude)'); process.exit(0); }
if (a[1] === 'marketplace' && a[2] === 'add') {
  k[lireJ(a[3], '.claude-plugin', 'marketplace.json').name] = { installLocation: a[3] };
  wr('known_marketplaces.json', k);
} else if (a[1] === 'marketplace' && a[2] === 'remove') {
  delete k[a[3]];
  for (const id of Object.keys(ip.plugins)) if (id.endsWith('@' + a[3])) delete ip.plugins[id];
  wr('known_marketplaces.json', k); wr('installed_plugins.json', ip);
} else if (a[1] === 'install' || a[1] === 'update') {
  const [mod, mkt] = a[2].split('@');
  const liste = ip.plugins[a[2]] ?? [];
  const mien = liste.find((x) => x.scope === 'local' && x.projectPath === process.cwd());
  if (mien) mien.version = versionDe(mkt, mod);
  else liste.push({ scope: 'local', projectPath: process.cwd(), version: versionDe(mkt, mod) });
  ip.plugins[a[2]] = liste;
  wr('installed_plugins.json', ip);
} else if (a[1] === 'list' && a.includes('--json') && !process.env.FAKE_LIST_SANS_JSON) {
  // Sortie machine du vrai binaire : un tableau { id, version, scope, enabled, projectPath }.
  const out = [];
  for (const [id, liste] of Object.entries(ip.plugins)) for (const x of liste)
    out.push({ id, version: x.version, scope: x.scope, enabled: !process.env.FAKE_LIST_DESACTIVE, projectPath: x.projectPath });
  process.stdout.write(JSON.stringify(out, null, 2));
} else if (a[1] === 'list') {
  let out = 'Installed plugins:\\n\\n';
  for (const [id, liste] of Object.entries(ip.plugins)) for (const x of liste)
    out += '  ❯ ' + id + '\\n    Version: ' + x.version + '\\n    Scope: ' + x.scope + '\\n    Status: ✔ enabled\\n\\n';
  process.stdout.write(out);
}
`;

const fauxClaude = (() => {
  const d = dossierJetable('workflow-faux-claude-');
  writeFileSync(join(d, 'faux-claude.mjs'), FAUX_CLAUDE);
  if (process.platform === 'win32') {
    writeFileSync(join(d, 'claude.cmd'), '@echo off\r\nnode "%~dp0faux-claude.mjs" %*\r\n');
    return join(d, 'claude.cmd');
  }
  writeFileSync(join(d, 'claude'), '#!/bin/sh\nexec node "$(dirname "$0")/faux-claude.mjs" "$@"\n', { mode: 0o755 });
  return join(d, 'claude');
})();

/** Poste factice : CLAUDE_CONFIG_DIR jetable + journal des appels. */
function posteFactice() {
  const config = dossierJetable('workflow-inst-config-');
  const journal = join(config, 'appels.jsonl');
  const appels = () => (existsSync(journal) ? readFileSync(journal, 'utf8') : '')
    .split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const lancerInstaller = (projet, args = [], env = {}) => {
    writeFileSync(journal, '');
    const r = lancer(INSTALLER_MODS, args, projet, {
      CLAUDE_CODE_EXECPATH: fauxClaude, CLAUDE_CONFIG_DIR: config, FAKE_LOG: journal, ...env,
    });
    return { ...r, appels: appels() };
  };
  const json = (nom) => JSON.parse(readFileSync(join(config, 'plugins', nom), 'utf8'));
  return { config, lancerInstaller, json };
}

/** Appels d'ÉCRITURE seuls (marketplace add/remove, install, update), en chaînes lisibles. */
const ecritures = (appels) => appels
  .filter((a) => a[1] === 'marketplace' || a[1] === 'install' || a[1] === 'update')
  .map((a) => a.slice(1).join(' '));

function projetVendore(mods = { alpha: '1.2.3', beta: '1.2.3' }) {
  const p = dossierJetable('workflow-inst-');
  mkdirSync(join(p, '.claude/workflow/mods/bruit'), { recursive: true }); // sans plugin.json : ignoré
  writeFileSync(join(p, '.claude/workflow/manifest.json'), '{}');
  for (const [nom, version] of Object.entries(mods)) {
    const d = join(p, '.claude/workflow/mods', nom, '.claude-plugin');
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'plugin.json'), JSON.stringify({ name: nom, version }));
  }
  return p;
}

const nomMarketplaceVendoree = (poste) => Object.keys(poste.json('known_marketplaces.json'))
  .find((n) => n.startsWith('workflow-mods-'));

cas('installer-mods (a) : projet vendoré neuf → marketplace add puis install de chaque mod, marketplace générée au bon nom', () => {
  const poste = posteFactice();
  const projet = projetVendore();
  const { code, sortie, appels } = poste.lancerInstaller(projet);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const nom = nomMarketplaceVendoree(poste);
  if (!nom || !/^workflow-mods-workflow-inst-[a-z0-9-]+-[0-9a-f]{6}$/.test(nom)) return `nom de marketplace inattendu: ${nom}`;
  const w = ecritures(appels);
  const dossier = join(projet, '.claude/workflow/mods');
  if (w.length !== 3) return `3 appels d'écriture attendus, reçu: ${JSON.stringify(w)}`;
  if (w[0] !== `marketplace add ${dossier} --scope local`) return `1er appel inattendu: ${w[0]}`;
  if (w[1] !== `install alpha@${nom} --scope local`) return `2e appel inattendu: ${w[1]}`;
  if (w[2] !== `install beta@${nom} --scope local`) return `3e appel inattendu: ${w[2]}`;
  const mk = JSON.parse(readFileSync(join(dossier, '.claude-plugin', 'marketplace.json'), 'utf8'));
  if (mk.name !== nom) return `marketplace.json porte ${mk.name}, attendu ${nom}`;
  if (JSON.stringify(mk.plugins.map((p) => [p.name, p.source])) !== JSON.stringify([['alpha', './alpha'], ['beta', './beta']])) {
    return `plugins de marketplace.json inattendus: ${JSON.stringify(mk.plugins)}`;
  }
  if (!appels.some((a) => a[1] === 'list')) return '`plugin list` jamais appelé : la vérification n\'a pas eu lieu';
  return null;
});

cas('installer-mods (b) : deuxième lancement, tout en place → aucun add/install/update, `plugin list` relu', () => {
  const poste = posteFactice();
  const projet = projetVendore();
  if (poste.lancerInstaller(projet).code !== 0) return 'premier lancement en échec';
  const { code, sortie, appels } = poste.lancerInstaller(projet);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (ecritures(appels).length !== 0) return `aucune écriture attendue, reçu: ${JSON.stringify(ecritures(appels))}`;
  if (!appels.some((a) => a[1] === 'list')) return '`plugin list` jamais appelé';
  return null;
});

cas('installer-mods (b2) : `plugin list --json` est lu en premier (sortie machine) ; un mod désactivé ou en retard est refusé (code 3)', () => {
  const poste = posteFactice();
  const projet = projetVendore();
  const premier = poste.lancerInstaller(projet);
  if (premier.code !== 0) return `premier lancement en échec: ${premier.sortie}`;
  if (!premier.appels.some((a) => a[1] === 'list' && a.includes('--json'))) return '`plugin list --json` jamais appelé';
  if (premier.appels.some((a) => a[1] === 'list' && !a.includes('--json'))) return 'la sortie humaine a été lue alors que --json répondait';
  const off = poste.lancerInstaller(projet, [], { FAKE_LIST_DESACTIVE: '1' });
  if (off.code !== 3 || !/n'est pas `enabled`/.test(off.sortie)) return `mod désactivé : code 3 et « enabled » attendus, reçu ${off.code}: ${off.sortie}`;
  return null;
});

cas('installer-mods (b3) : binaire sans --json (texte à la place) → repli sur la sortie humaine, même verdict', () => {
  const poste = posteFactice();
  const projet = projetVendore();
  const { code, sortie, appels } = poste.lancerInstaller(projet, [], { FAKE_LIST_SANS_JSON: '1' });
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!appels.some((a) => a[1] === 'list' && !a.includes('--json'))) return 'repli sur `plugin list` (texte) jamais appelé';
  return null;
});

cas('installer-mods (c) : même nom de marketplace pointant ailleurs → remove PUIS add (ordre), puis réinstallation', () => {
  const poste = posteFactice();
  const projet = projetVendore();
  if (poste.lancerInstaller(projet).code !== 0) return 'premier lancement en échec';
  const nom = nomMarketplaceVendoree(poste);
  const k = poste.json('known_marketplaces.json');
  k[nom].installLocation = join(dossierJetable('workflow-inst-ailleurs-'), 'mods');
  writeFileSync(join(poste.config, 'plugins', 'known_marketplaces.json'), JSON.stringify(k));
  const { code, sortie, appels } = poste.lancerInstaller(projet);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const w = ecritures(appels);
  const iRemove = w.indexOf(`marketplace remove ${nom}`);
  const iAdd = w.findIndex((x) => x.startsWith('marketplace add '));
  if (iRemove < 0 || iAdd < 0) return `remove et add attendus, reçu: ${JSON.stringify(w)}`;
  if (iRemove > iAdd) return `remove doit précéder add, reçu: ${JSON.stringify(w)}`;
  if (!w.includes(`install alpha@${nom} --scope local`)) return `réinstallation attendue après remove, reçu: ${JSON.stringify(w)}`;
  return null;
});

cas('installer-mods (d) : version installée en retard → update de ce mod seul', () => {
  const poste = posteFactice();
  const projet = projetVendore();
  if (poste.lancerInstaller(projet).code !== 0) return 'premier lancement en échec';
  const nom = nomMarketplaceVendoree(poste);
  const ip = poste.json('installed_plugins.json');
  ip.plugins[`alpha@${nom}`][0].version = '0.0.1';
  writeFileSync(join(poste.config, 'plugins', 'installed_plugins.json'), JSON.stringify(ip));
  const { code, sortie, appels } = poste.lancerInstaller(projet);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const w = ecritures(appels);
  if (JSON.stringify(w) !== JSON.stringify([`update alpha@${nom} --scope local`])) return `un seul update attendu, reçu: ${JSON.stringify(w)}`;
  return null;
});

cas('installer-mods (e) : CLAUDE_CODE_EXECPATH défini → c\'est ce binaire qui est appelé et imprimé', () => {
  const poste = posteFactice();
  const { code, sortie, appels } = poste.lancerInstaller(projetVendore());
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (appels.length === 0) return 'le binaire factice n\'a reçu aucun appel';
  if (!sortie.includes(fauxClaude)) return `le binaire utilisé n'est pas imprimé: ${sortie}`;
  return null;
});

cas('installer-mods (f) : binaire introuvable → sortie 4, rien écrit', () => {
  const poste = posteFactice();
  const projet = projetVendore();
  const { code, sortie } = poste.lancerInstaller(projet, [], { CLAUDE_CODE_EXECPATH: join(poste.config, 'inexistant', 'claude') });
  if (code !== 4) return `code ${code} attendu 4, sortie: ${sortie}`;
  if (existsSync(join(projet, '.claude/workflow/mods/.claude-plugin'))) return 'marketplace générée alors qu\'aucun binaire n\'est lançable';
  return null;
});

cas('installer-mods (g) : mode source → marketplace `templates`, install de chaque mod, rien de généré ; `templates` absente → sortie 3', () => {
  const poste = posteFactice();
  const p = dossierJetable('workflow-inst-source-');
  mkdirSync(join(p, 'plugin/.claude-plugin'), { recursive: true });
  writeFileSync(join(p, 'plugin/.claude-plugin/plugin.json'), JSON.stringify({ name: 'workflow', version: '9.0.0' }));
  writeFileSync(join(p, 'plugin/.claude-plugin/marketplace.json'),
    JSON.stringify({ name: 'templates', owner: { name: 't' }, plugins: [{ name: 'x', source: './mods/x' }] }));
  mkdirSync(join(p, 'plugin/mods/x/.claude-plugin'), { recursive: true });
  writeFileSync(join(p, 'plugin/mods/x/.claude-plugin/plugin.json'), JSON.stringify({ name: 'x', version: '9.0.0' }));
  const absent = poste.lancerInstaller(p);
  if (absent.code !== 3) return `templates absente : code ${absent.code} attendu 3, sortie: ${absent.sortie}`;
  if (!/marketplace add/.test(absent.sortie)) return `la commande de CLAUDE.md doit être donnée: ${absent.sortie}`;
  mkdirSync(join(poste.config, 'plugins'), { recursive: true });
  writeFileSync(join(poste.config, 'plugins', 'known_marketplaces.json'),
    JSON.stringify({ templates: { installLocation: join(p, 'plugin') } }));
  const { code, sortie, appels } = poste.lancerInstaller(p);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const w = ecritures(appels);
  if (JSON.stringify(w) !== JSON.stringify(['install x@templates --scope local'])) return `un seul install attendu, reçu: ${JSON.stringify(w)}`;
  if (existsSync(join(p, 'plugin/mods/.claude-plugin'))) return 'une marketplace a été générée en mode source';
  return null;
});

cas('installer-mods (h) : --verifier n\'appelle aucune commande d\'écriture (3 si rien en place, 0 si tout l\'est)', () => {
  const poste = posteFactice();
  const projet = projetVendore();
  const vide = poste.lancerInstaller(projet, ['--verifier']);
  if (vide.code !== 3) return `poste vide : code ${vide.code} attendu 3, sortie: ${vide.sortie}`;
  if (ecritures(vide.appels).length !== 0) return `écriture en --verifier: ${JSON.stringify(ecritures(vide.appels))}`;
  if (existsSync(join(projet, '.claude/workflow/mods/.claude-plugin'))) return 'marketplace.json écrite en --verifier';
  if (poste.lancerInstaller(projet).code !== 0) return 'installation en échec';
  const plein = poste.lancerInstaller(projet, ['--verifier']);
  if (plein.code !== 0) return `tout en place : code ${plein.code} attendu 0, sortie: ${plein.sortie}`;
  if (ecritures(plein.appels).length !== 0) return `écriture en --verifier: ${JSON.stringify(ecritures(plein.appels))}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// sync-workflow.mjs — vendoring des mods (P16/S2/T3) : copiés TELS QUELS dans .claude/workflow/mods/
// ════════════════════════════════════════════════════════════════════════════════════════════════
// Marqueur construit par concaténation, comme dans sync-workflow.mjs (jamais écrit en clair).
const MARQUEUR_TEST = '$' + '{CLAUDE_PLUGIN_ROOT}';

cas('sync-workflow : mods vendorés tels quels (hooks.json inclus, marqueur intact dans .ts/.json), marketplace générée préservée', () => {
  const source = dossierJetable('workflow-sync-mods-source-');
  mkdirSync(join(source, '.claude-plugin'), { recursive: true });
  writeFileSync(join(source, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: '1.0.0' }));
  // Témoin : un .md ordinaire, lui, DOIT être substitué — sans lui, « le marqueur est intact dans le
  // mod » serait vrai d'une synchronisation qui ne substitue plus rien du tout.
  writeFileSync(join(source, 'CLAUDE-BASE.md'), `voir ${MARQUEUR_TEST}/EXECUTANT.md\n`);
  mkdirSync(join(source, 'mods', 'x', 'hooks'), { recursive: true });
  mkdirSync(join(source, 'mods', 'x', '.claude-plugin'), { recursive: true });
  writeFileSync(join(source, 'mods', 'x', 'hooks', 'hooks.json'), '{ "modules": ["./register.ts"] }\n');
  writeFileSync(join(source, 'mods', 'x', 'hooks', 'register.ts'), `export const racine = '${MARQUEUR_TEST}/x';\n`);
  writeFileSync(join(source, 'mods', 'x', 'config.json'), JSON.stringify({ chemin: `${MARQUEUR_TEST}/y` }));
  writeFileSync(join(source, 'mods', 'x', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'x', version: '1.0.0' }));
  writeFileSync(join(source, 'mods', '.gitignore'), '/.claude-plugin/\n');

  const projet = dossierJetable('workflow-sync-mods-projet-');
  // Marketplace générée par installer-mods, préexistante sur le poste : hors source, hors manifeste.
  const generee = join(projet, '.claude/workflow/mods/.claude-plugin/marketplace.json');
  mkdirSync(dirname(generee), { recursive: true });
  writeFileSync(generee, '{"name":"workflow-mods-test-abc123"}');
  const config = dossierJetable('workflow-sync-mods-config-');

  for (let passe = 1; passe <= 2; passe++) { // 2e passe : le manifeste existe, la marketplace ne doit pas être « obsolète »
    const { code, sortie } = lancer(SYNC_WORKFLOW, ['--source', source, '--projet', projet], projet, { CLAUDE_CONFIG_DIR: config });
    if (code !== 0) return `passe ${passe} : code ${code} attendu 0, sortie: ${sortie}`;
    if (!existsSync(generee)) return `passe ${passe} : la marketplace générée a été supprimée`;
  }
  const lire = (p) => readFileSync(join(projet, '.claude/workflow/mods', p), 'utf8');
  if (!existsSync(join(projet, '.claude/workflow/mods/x/hooks/hooks.json'))) return 'hooks.json du mod non vendoré';
  if (!lire('x/hooks/register.ts').includes(`${MARQUEUR_TEST}/x`)) return `marqueur substitué dans register.ts: ${lire('x/hooks/register.ts')}`;
  if (!lire('x/config.json').includes(`${MARQUEUR_TEST}/y`)) return `marqueur substitué dans config.json: ${lire('x/config.json')}`;
  if (!existsSync(join(projet, '.claude/workflow/mods/.gitignore'))) return 'mods/.gitignore non vendoré';
  const base = readFileSync(join(projet, '.claude/workflow/CLAUDE-BASE.md'), 'utf8');
  if (base.includes(MARQUEUR_TEST) || !base.includes('.claude/workflow/EXECUTANT.md')) return `témoin : le .md ordinaire devait être substitué: ${base}`;
  const manifeste = JSON.parse(readFileSync(join(projet, '.claude/workflow/manifest.json'), 'utf8')).fichiers;
  if (!manifeste['.claude/workflow/mods/x/hooks/hooks.json']) return 'hooks.json du mod absent du manifeste';
  if (manifeste['.claude/workflow/mods/.claude-plugin/marketplace.json']) return 'la marketplace générée ne doit pas figurer au manifeste';
  return null;
});

cas('sync-workflow : les tests d\'un mod (mods/<mod>/tests/) ne sont pas vendorés ; le reste du mod, si (P20/S10)', () => {
  const source = dossierJetable('workflow-sync-mods-tests-source-');
  mkdirSync(join(source, '.claude-plugin'), { recursive: true });
  writeFileSync(join(source, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: '1.0.0' }));
  mkdirSync(join(source, 'mods', 'x', 'hooks'), { recursive: true });
  mkdirSync(join(source, 'mods', 'x', 'tests'), { recursive: true });
  // Témoin : un dossier `tests` plus profond que mods/<mod>/ n'est pas écarté — le motif vise le test du mod, rien d'autre.
  mkdirSync(join(source, 'mods', 'x', 'hooks', 'tests'), { recursive: true });
  writeFileSync(join(source, 'mods', 'x', 'hooks', 'hooks.json'), '{ "modules": ["./register.ts"] }\n');
  writeFileSync(join(source, 'mods', 'x', 'hooks', 'register.ts'), 'export const a = 1;\n');
  writeFileSync(join(source, 'mods', 'x', 'hooks', 'tests', 'garde.ts'), 'export const garde = 1;\n');
  writeFileSync(join(source, 'mods', 'x', 'tests', 'x.test.ts'), 'export const t = 1;\n');
  writeFileSync(join(source, 'mods', 'x', 'tests', 'fixtures.ts'), 'export const f = 1;\n');
  const projet = dossierJetable('workflow-sync-mods-tests-projet-');
  const config = dossierJetable('workflow-sync-mods-tests-config-');
  const { code, sortie } = lancer(SYNC_WORKFLOW, ['--source', source, '--projet', projet], projet, { CLAUDE_CONFIG_DIR: config });
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (existsSync(join(projet, '.claude/workflow/mods/x/tests'))) return 'mods/x/tests/ vendoré';
  const manifeste = JSON.parse(readFileSync(join(projet, '.claude/workflow/manifest.json'), 'utf8')).fichiers;
  const testsAuManifeste = Object.keys(manifeste).filter((f) => f.startsWith('.claude/workflow/mods/x/tests/'));
  if (testsAuManifeste.length > 0) return `tests du mod au manifeste: ${testsAuManifeste.join(', ')}`;
  if (!existsSync(join(projet, '.claude/workflow/mods/x/hooks/register.ts'))) return 'register.ts du mod non vendoré';
  if (!existsSync(join(projet, '.claude/workflow/mods/x/hooks/tests/garde.ts'))) return 'témoin : hooks/tests/ (plus profond) doit rester vendoré';
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// tester-mods.mjs — le contrôle des mods, lui-même testé (P16/S2/T3), avec le binaire factice ci-dessus
// ════════════════════════════════════════════════════════════════════════════════════════════════
const TESTER_MODS = join(RACINE, 'tests', 'tester-mods.mjs');

/** Racine factice : plugin `workflow` en `versionWorkflow`, les mods `{nom: version}`, marketplace
 * listant ceux de `dansMarketplace` (défaut : tous). */
function racineMods(versionWorkflow, mods, dansMarketplace = Object.keys(mods)) {
  const r = dossierJetable('workflow-testmods-');
  mkdirSync(join(r, 'plugin/.claude-plugin'), { recursive: true });
  writeFileSync(join(r, 'plugin/.claude-plugin/plugin.json'), JSON.stringify({ name: 'workflow', version: versionWorkflow }));
  writeFileSync(join(r, 'plugin/.claude-plugin/marketplace.json'), JSON.stringify({
    name: 'templates', owner: { name: 't' },
    plugins: dansMarketplace.map((m) => ({ name: m, source: `./mods/${m}` })),
  }));
  for (const [nom, version] of Object.entries(mods)) {
    mkdirSync(join(r, 'plugin/mods', nom, '.claude-plugin'), { recursive: true });
    writeFileSync(join(r, 'plugin/mods', nom, '.claude-plugin/plugin.json'), JSON.stringify({ name: nom, version }));
  }
  return r;
}

function lancerTesterMods(racine, env = {}) {
  const poste = posteFactice();
  writeFileSync(join(poste.config, 'appels.jsonl'), '');
  const r = lancer(TESTER_MODS, ['--racine', racine], RACINE, {
    CLAUDE_CODE_EXECPATH: fauxClaude, CLAUDE_CONFIG_DIR: poste.config, FAKE_LOG: join(poste.config, 'appels.jsonl'), ...env,
  });
  const brut = readFileSync(join(poste.config, 'appels.jsonl'), 'utf8');
  return { ...r, appels: brut.split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}

cas('tester-mods : mod aligné, déclaré en marketplace → 0, et validate + test réellement appelés', () => {
  const { code, sortie, appels } = lancerTesterMods(racineMods('2.0.0', { x: '2.0.0' }));
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!appels.some((a) => a[1] === 'validate' && /plugin\.json$/.test(a[2]))) return `plugin validate jamais appelé sur plugin.json: ${JSON.stringify(appels)}`;
  if (!appels.some((a) => a[1] === 'test')) return `plugin test jamais appelé: ${JSON.stringify(appels)}`;
  return null;
});

cas('tester-mods : liste de mods vide (mauvais chemin) → sortie 1, jamais un vert vide', () => {
  const { code, sortie } = lancerTesterMods(racineMods('2.0.0', {}));
  if (code !== 1) return `code ${code} attendu 1, sortie: ${sortie}`;
  if (!/aucun mod trouvé/.test(sortie)) return `message « aucun mod trouvé » attendu: ${sortie}`;
  return null;
});

cas('tester-mods : version de mod ≠ version du workflow → sortie 1', () => {
  const { code, sortie } = lancerTesterMods(racineMods('2.0.0', { x: '2.0.1' }));
  if (code !== 1) return `code ${code} attendu 1, sortie: ${sortie}`;
  if (!/x : version 2\.0\.1 ≠ 2\.0\.0/.test(sortie)) return `écart de version non nommé: ${sortie}`;
  return null;
});

cas('tester-mods : mod absent de marketplace.json → sortie 1', () => {
  const { code, sortie } = lancerTesterMods(racineMods('2.0.0', { x: '2.0.0' }, []));
  if (code !== 1) return `code ${code} attendu 1, sortie: ${sortie}`;
  if (!/x : entrée .* absente/.test(sortie)) return `entrée absente non nommée: ${sortie}`;
  return null;
});

cas('tester-mods : aucun binaire lançable → sortie 1 nommée, jamais un saut silencieux', () => {
  const poste = posteFactice();
  const { code, sortie } = lancerTesterMods(racineMods('2.0.0', { x: '2.0.0' }),
    { CLAUDE_CODE_EXECPATH: join(poste.config, 'inexistant', 'claude') });
  if (code !== 1) return `code ${code} attendu 1, sortie: ${sortie}`;
  if (!/aucun binaire claude lançable/.test(sortie)) return `échec « aucun binaire » attendu: ${sortie}`;
  return null;
});

// ── tester-mods : copies du lecteur d'index (P20/S4/T6) ───────────────────────────────────────────
/** Racine factice avec `plugin/bin/lire-index.mjs` = `source` et, pour chaque mod de `copies`, un
 * `hooks/lire-index.mjs` (absent si la valeur est `null`). */
function racineAvecCopies(source, copies) {
  const r = racineMods('2.0.0', { 'garde-fous': '2.0.0', affichage: '2.0.0' });
  mkdirSync(join(r, 'plugin', 'bin'), { recursive: true });
  writeFileSync(join(r, 'plugin', 'bin', 'lire-index.mjs'), source);
  for (const [mod, contenu] of Object.entries(copies)) {
    if (contenu === null) continue;
    mkdirSync(join(r, 'plugin', 'mods', mod, 'hooks'), { recursive: true });
    writeFileSync(join(r, 'plugin', 'mods', mod, 'hooks', 'lire-index.mjs'), contenu);
  }
  return r;
}

const SOURCE_FACTICE = '// lecteur factice\nexport const x = 1;\n';

cas('tester-mods : copies identiques à la source (CRLF compris) → 0', () => {
  const r = racineAvecCopies(SOURCE_FACTICE, { 'garde-fous': SOURCE_FACTICE, affichage: SOURCE_FACTICE.replace(/\n/g, '\r\n') });
  const { code, sortie } = lancerTesterMods(r);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if ((sortie.match(/lire-index\.mjs identique/g) ?? []).length !== 2) return `deux « identique » attendus: ${sortie}`;
  return null;
});

cas('tester-mods : copie qui diffère de la source → sortie 1 nommant le mod', () => {
  const r = racineAvecCopies(SOURCE_FACTICE, { 'garde-fous': SOURCE_FACTICE, affichage: SOURCE_FACTICE + '// édité à la main\n' });
  const { code, sortie } = lancerTesterMods(r);
  if (code !== 1) return `code ${code} attendu 1, sortie: ${sortie}`;
  if (!/FAIL affichage : hooks\/lire-index\.mjs diffère/.test(sortie)) return `écart nommant affichage attendu: ${sortie}`;
  return null;
});

cas('tester-mods : copie absente d\'un mod qui doit en avoir une → sortie 1', () => {
  const r = racineAvecCopies(SOURCE_FACTICE, { 'garde-fous': null, affichage: SOURCE_FACTICE });
  const { code, sortie } = lancerTesterMods(r);
  if (code !== 1) return `code ${code} attendu 1, sortie: ${sortie}`;
  if (!/FAIL garde-fous : hooks\/lire-index\.mjs absent/.test(sortie)) return `absence nommée attendue: ${sortie}`;
  return null;
});

cas('tester-mods --regenerer-copies : réécrit les copies depuis la source, puis rien à signaler', () => {
  const r = racineAvecCopies(SOURCE_FACTICE, { 'garde-fous': 'périmé\n', affichage: null });
  mkdirSync(join(r, 'plugin', 'mods', 'affichage', 'hooks'), { recursive: true });
  const regen = lancer(TESTER_MODS, ['--racine', r, '--regenerer-copies'], RACINE);
  if (regen.code !== 0) return `régénération : code ${regen.code}, sortie: ${regen.sortie}`;
  for (const mod of ['garde-fous', 'affichage']) {
    const copie = readFileSync(join(r, 'plugin', 'mods', mod, 'hooks', 'lire-index.mjs'), 'utf8');
    if (copie !== SOURCE_FACTICE) return `copie ${mod} ≠ source après régénération`;
  }
  const { code, sortie } = lancerTesterMods(r);
  if (code !== 0) return `contrôle après régénération : code ${code}, sortie: ${sortie}`;
  return null;
});

cas('mods livrés : les copies réelles du lecteur d\'index sont identiques à plugin/bin/lire-index.mjs', () => {
  const norme = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  const source = norme(join(BIN, 'lire-index.mjs'));
  for (const mod of LECTEUR_MODS) {
    const copie = join(RACINE, 'plugin', 'mods', mod, 'hooks', 'lire-index.mjs');
    if (!existsSync(copie)) return `copie absente : ${copie}`;
    if (norme(copie) !== source) return `copie ${mod} ≠ source — node tests/tester-mods.mjs --regenerer-copies`;
  }
  return null;
});

// ── claude-cli.mjs : le wrapper `claude()` unique (P20/S4/T7) ─────────────────────────────────────
// Les trois appelants (installer-mods, publier, tester-mods) l'importent : plus de copie locale.
cas('claude-cli : binaire de CLAUDE_CODE_EXECPATH, arguments transmis tels quels (espaces compris)', () => {
  const poste = posteFactice();
  const journal = join(poste.config, 'appels.jsonl');
  writeFileSync(journal, '');
  const cwd = dossierJetable('workflow-claude-cli-');
  const script = [
    `import { claude, binaire } from ${JSON.stringify(pathToFileURL(join(BIN, 'claude-cli.mjs')).href)};`,
    `process.stdout.write(JSON.stringify({ binaire, version: claude(['--version']), liste: claude(['plugin', 'list', 'deux mots'], { cwd: ${JSON.stringify(cwd)} }) }));`,
  ].join('\n');
  const r = lancer('--input-type=module', ['-e', script], cwd, { CLAUDE_CODE_EXECPATH: fauxClaude, CLAUDE_CONFIG_DIR: poste.config, FAKE_LOG: journal });
  if (r.code !== 0) return `code ${r.code}, sortie: ${r.sortie}`;
  const sortie = JSON.parse(r.sortie);
  if (sortie.binaire !== fauxClaude) return `binaire attendu ${fauxClaude}, reçu ${sortie.binaire}`;
  if (!/9\.9\.9/.test(sortie.version)) return `sortie de --version attendue: ${JSON.stringify(sortie.version)}`;
  const appels = readFileSync(journal, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  if (JSON.stringify(appels) !== JSON.stringify([['--version'], ['plugin', 'list', 'deux mots']])) return `arguments reçus par le binaire: ${JSON.stringify(appels)}`;
  return null;
});

cas('claude-cli : binaire introuvable → lève (jamais un succès silencieux)', () => {
  const cwd = dossierJetable('workflow-claude-cli-absent-');
  const script = [
    `import { claude } from ${JSON.stringify(pathToFileURL(join(BIN, 'claude-cli.mjs')).href)};`,
    `try { claude(['--version']); process.stdout.write('PAS-DE-LEVEE'); } catch (e) { process.stdout.write('LEVE'); }`,
  ].join('\n');
  const r = lancer('--input-type=module', ['-e', script], cwd, { CLAUDE_CODE_EXECPATH: join(cwd, 'inexistant', 'claude') });
  return r.sortie === 'LEVE' ? null : `levée attendue, reçu code ${r.code} sortie ${r.sortie}`;
});

cas('wrapper claude() : une seule définition — installer-mods, publier et tester-mods importent claude-cli.mjs', () => {
  for (const [nom, chemin] of [['installer-mods', join(BIN, 'installer-mods.mjs')], ['publier', join(BIN, 'publier.mjs')], ['tester-mods', join(ICI, 'tester-mods.mjs')]]) {
    const src = readFileSync(chemin, 'utf8');
    if (!/from '(?:\.\/|\.\.\/plugin\/bin\/)claude-cli\.mjs'/.test(src)) return `${nom} doit importer claude-cli.mjs`;
    if (/const citer\s*=/.test(src)) return `${nom} redéfinit encore le quoting du wrapper (citer)`;
    if (/execSync\(\[binaire/.test(src)) return `${nom} lance encore le binaire lui-même`;
  }
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// prochaine-action.mjs / preuve-n0.mjs — P19/S3 T3 : historique partiel (clone `--depth`).
// ════════════════════════════════════════════════════════════════════════════════════════════════

/** Dépôt complet : S1 faite par ses commits de tâche (loin de la pointe), revue déposée → la bonne
 * action est `lancer` S2. Sur un clone qui a perdu ces commits, S1 paraîtrait à lancer. */
function depotPlanComplet() {
  const src = dossierJetable('workflow-pa-complet-');
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(src, 'plans', 'P9'), { recursive: true });
  writeFileSync(join(src, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 0\nCouverture : complète\nReprises : 0\nDépendances : libres\n');
  initDepot(src);
  git(src, 'add', '-A');
  git(src, 'commit', '-q', '-m', 'S1\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2');
  for (let i = 0; i < 3; i++) git(src, 'commit', '--allow-empty', '-q', '-m', `bruit ${i}`);
  return src;
}

function cloneSuperficiel(src, { garderOrigin }) {
  const dst = dossierJetable('workflow-pa-clone-');
  git(dst, 'clone', '-q', '--depth', '1', pathToFileURL(src).href, '.');
  if (!garderOrigin) git(dst, 'remote', 'remove', 'origin');
  return dst;
}

cas('T3 : témoin — dépôt complet → lancer S2 (S1 faite par ses commits de tâche)', () => {
  const { code, action, sortie } = lancerJson(['P9', '--json'], depotPlanComplet());
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'lancer' || action.sessions[0]?.session !== 'S2') return `lancer S2 attendu, reçu: ${sortie}`;
  return null;
});

cas('T3 : clone --depth 1 sans origin → question historique-partiel, jamais une action devinée', () => {
  const cwd = cloneSuperficiel(depotPlanComplet(), { garderOrigin: false });
  if (gitSortie(cwd, 'rev-parse', '--is-shallow-repository') !== 'true') return 'le clone de test devait être superficiel';
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question') return `question attendue, reçu: ${sortie}`;
  if (action.options?.source !== 'historique-partiel') return `source historique-partiel attendue, reçu: ${sortie}`;
  if (!action.motif.includes('git fetch --unshallow')) return `motif sans la commande de remède: ${action.motif}`;
  if (!/rien conclu/.test(action.motif)) return `motif sans « rien conclu » sur l'état du plan: ${action.motif}`;
  return null;
});

cas('T3 : clone --depth 1 avec origin → fetch --unshallow réussi, même action que sur le dépôt complet', () => {
  const cwd = cloneSuperficiel(depotPlanComplet(), { garderOrigin: true });
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'lancer' || action.sessions[0]?.session !== 'S2') return `lancer S2 attendu (comme le dépôt complet), reçu: ${sortie}`;
  if (gitSortie(cwd, 'rev-parse', '--is-shallow-repository') !== 'false') return "le moteur n'a pas complété l'historique";
  return null;
});

cas('T3 : preuve-n0 sur clone superficiel → ni valide ni invalide, motif « historique partiel »', () => {
  const cwd = cloneSuperficiel(depotPlanComplet(), { garderOrigin: false });
  const r = verifierPreuve(cwd, 'P9/S1');
  if (r.ok === true || r.ok === false) return `ok ne doit être ni vrai ni faux, reçu ${JSON.stringify(r)}`;
  if (!/historique partiel/.test(r.motif)) return `motif « historique partiel » attendu, reçu ${JSON.stringify(r)}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// prochaine-action.mjs — P19/S3 T4 : compteurs sur tout l'historique, clés sans accent, prémisse
// vérifiée une fois. Anti-raccourci (S3.md) : les `.echec.md` sont SUPPRIMÉS PAR UN COMMIT, comme au
// PASS réel — un fichier supprimé hors commit ne prouverait rien.
// ════════════════════════════════════════════════════════════════════════════════════════════════

const REVUE_COMPLETE = 'Bloquant : 0\nCouverture : complète\nReprises : 0\nDépendances : libres\n';

function planMoteurJetable(prefixe) {
  const cwd = dossierJetable(prefixe);
  cpSync(join(FIXTURES, 'plans', 'moteur-base'), join(cwd, 'plans', 'P9'), { recursive: true });
  return cwd;
}

function commitTout(cwd, message) {
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', message);
}

const ecrireEchec = (cwd, session, lignes) =>
  writeFileSync(join(cwd, 'plans', 'P9', `${session}.echec.md`), [...lignes, ''].join('\n'));

for (const cle of ['Prémisse', 'PRÉMISSE', 'prémisse', 'Premisse']) {
  cas(`T4 : « ${cle} : réfutée » (accent/casse de la clé) → branche exécution, jamais verifier-premisse`, () => {
    const cwd = planMoteurJetable('workflow-pa-cle-');
    ecrireEchec(cwd, 'S1', ['Nature : prémisse', 'Tentatives : reprise=0 enquete=0', `${cle} : réfutée · la fonction ne renvoie jamais null`]);
    const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
    if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
    if (!action || action.action !== 'reprendre') return `reprendre attendu (branche exécution), reçu: ${sortie}`;
    return null;
  });
}

cas('T4 : .echec.md commité avec reprise=2 puis recommité avec reprise=0 → question budget', () => {
  const cwd = planMoteurJetable('workflow-pa-reprise-remise-');
  initDepot(cwd);
  ecrireEchec(cwd, 'S1', ['Nature : exécution', 'Tentatives : reprise=2 enquete=0']);
  commitTout(cwd, 'S1 en échec, deux reprises');
  ecrireEchec(cwd, 'S1', ['Nature : exécution', 'Tentatives : reprise=0 enquete=0']);
  commitTout(cwd, 'compteur remis à zéro par une reprise');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question' || action.options?.source !== 'budget-epuise') return `question budget-epuise attendue, reçu: ${sortie}`;
  return null;
});

cas('T4 : .echec.md reprise=2 supprimé par un commit puis recréé à reprise=0 → question budget', () => {
  const cwd = planMoteurJetable('workflow-pa-reprise-supprimee-');
  initDepot(cwd);
  ecrireEchec(cwd, 'S1', ['Nature : exécution', 'Tentatives : reprise=2 enquete=0']);
  commitTout(cwd, 'S1 en échec, deux reprises');
  git(cwd, 'rm', '-q', 'plans/P9/S1.echec.md');
  git(cwd, 'commit', '-q', '-m', 'S1 résolue (PASS)');
  ecrireEchec(cwd, 'S1', ['Nature : exécution', 'Tentatives : reprise=0 enquete=0']);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question' || action.options?.source !== 'budget-epuise') return `question budget-epuise attendue, reçu: ${sortie}`;
  return null;
});

/** Plan à trois sessions Opus, S1 et S2 faites (commits de tâche + revues complètes), S3 à échouer. */
function planOpusTrois(prefixe) {
  const cwd = planMoteurJetable(prefixe);
  const chemin = join(cwd, 'plans', 'P9', 'index.md');
  let texte = readFileSync(chemin, 'utf8').replace(/\r\n/g, '\n').replaceAll('| Sonnet |', '| Opus |');
  const ligneS2 = '| [S2](S2.md) | T3 | Deuxième tâche | Opus | medium | — | S1 | `src/b.mjs` | [ ] |';
  if (!texte.includes(ligneS2)) throw new Error('fixture moteur-base : ligne S2 introuvable');
  texte = texte.replace(ligneS2, `${ligneS2}\n| [S3](S3.md) | T4 | Troisième tâche | Opus | high | — | S2 | \`src/c.mjs\` | [ ] |`);
  texte += '- **Vague 3** : S3 (après S2).\n  *Pourquoi maintenant* : fixture.\n  - **S3** — fixture.\n';
  writeFileSync(chemin, texte);
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), REVUE_COMPLETE);
  writeFileSync(join(cwd, 'plans', 'P9', 'S2.revue.md'), REVUE_COMPLETE);
  initDepot(cwd);
  commitTout(cwd, 'S1 et S2\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2\nPlan: P9/S2/T3');
  return cwd;
}

cas('T4 : enquêtes de S1 et S2 (rapports supprimés par commit) comptées au budget du plan → S3 : question budget enquête', () => {
  const cwd = planOpusTrois('workflow-pa-enquetes-plan-');
  for (const s of ['S1', 'S2']) {
    ecrireEchec(cwd, s, ['Nature : exécution', 'Tentatives : reprise=0 enquete=1']);
    commitTout(cwd, `${s} en échec, enquêtée`);
    git(cwd, 'rm', '-q', `plans/P9/${s}.echec.md`);
    git(cwd, 'commit', '-q', '-m', `${s} résolue (PASS)`);
  }
  ecrireEchec(cwd, 'S3', ['Nature : exécution', 'Tentatives : reprise=0 enquete=0']); // pas de Blocage → enquête demandée
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question' || action.options?.source !== 'budget-epuise') return `question budget-epuise attendue, reçu: ${sortie}`;
  if (!/enquête/.test(action.motif)) return `motif attendu citant l'enquête, reçu: ${action.motif}`;
  return null;
});

cas('T4 : témoin — une seule enquête passée sur le plan (S1 supprimée) → S3 est enquêtée normalement', () => {
  const cwd = planOpusTrois('workflow-pa-enquetes-temoin-');
  ecrireEchec(cwd, 'S1', ['Nature : exécution', 'Tentatives : reprise=0 enquete=1']);
  commitTout(cwd, 'S1 en échec, enquêtée');
  git(cwd, 'rm', '-q', 'plans/P9/S1.echec.md');
  git(cwd, 'commit', '-q', '-m', 'S1 résolue (PASS)');
  ecrireEchec(cwd, 'S3', ['Nature : exécution', 'Tentatives : reprise=0 enquete=0']);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'enqueter') return `enqueter attendu (1 enquête sur 2 autorisées), reçu: ${sortie}`;
  return null;
});

cas('T4 : S1 enquêtée puis supprimée, S3 en échec avec enquete=1 → budget atteint (question, enquête)', () => {
  const cwd = planOpusTrois('workflow-pa-enquetes-spec-');
  ecrireEchec(cwd, 'S1', ['Nature : exécution', 'Tentatives : reprise=0 enquete=1']);
  commitTout(cwd, 'S1 en échec, enquêtée');
  git(cwd, 'rm', '-q', 'plans/P9/S1.echec.md');
  git(cwd, 'commit', '-q', '-m', 'S1 résolue (PASS)');
  ecrireEchec(cwd, 'S3', ['Nature : exécution', 'Tentatives : reprise=0 enquete=1']);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question' || !/enquête/.test(action.motif)) return `question budget enquête attendue, reçu: ${sortie}`;
  return null;
});

for (const [valeur, casAttendu, motifAttendu] of [
  ["confirmee · le fichier n'existe pas (verificateur-premisse)", 'premisse-confirmee', null],
  ['indecidable · comportement non vérifiable par lecture (verificateur-premisse)', 'premisse-indecidable', /comportement non vérifiable par lecture/],
  ['peut-être', 'premisse-illisible', null],
]) {
  cas(`T4 : « Premisse : ${valeur.split(' ')[0]} » → question etape6, cas ${casAttendu}, jamais une revérification`, () => {
    const cwd = planMoteurJetable('workflow-pa-premisse-ecrite-');
    ecrireEchec(cwd, 'S1', ['Nature : prémisse', 'Tentatives : reprise=0 enquete=0', `Premisse : ${valeur}`]);
    const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
    if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
    if (!action || action.action !== 'question') return `question attendue, reçu: ${sortie}`;
    if (action.options?.source !== 'etape6' || action.options?.cas !== casAttendu) return `source etape6 / cas ${casAttendu} attendus, reçu: ${sortie}`;
    if (motifAttendu && !motifAttendu.test(action.motif)) return `motif citant la preuve attendu, reçu: ${action.motif}`;
    return null;
  });
}

cas('T4 : ligne Premisse retirée après un commit qui la portait → question cas premisse-deja-verifiee', () => {
  const cwd = planMoteurJetable('workflow-pa-premisse-retiree-');
  initDepot(cwd);
  ecrireEchec(cwd, 'S1', ['Nature : prémisse', 'Tentatives : reprise=0 enquete=0', 'Premisse : confirmee · vérifiée (verificateur-premisse)']);
  commitTout(cwd, 'prémisse vérifiée, consignée');
  ecrireEchec(cwd, 'S1', ['Nature : prémisse', 'Tentatives : reprise=0 enquete=0']);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question' || action.options?.cas !== 'premisse-deja-verifiee') return `cas premisse-deja-verifiee attendu, reçu: ${sortie}`;
  return null;
});

cas('T4 : témoin — prémisse jamais vérifiée (aucune ligne, aucun commit qui en porte) → verifier-premisse', () => {
  const cwd = planMoteurJetable('workflow-pa-premisse-neuve-');
  initDepot(cwd);
  ecrireEchec(cwd, 'S1', ['Nature : prémisse', 'Tentatives : reprise=0 enquete=0']);
  commitTout(cwd, 'S1 en échec sur prémisse');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'verifier-premisse') return `verifier-premisse attendu, reçu: ${sortie}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// prochaine-action.mjs — P19/S3 T5 : une relecture sans `Couverture :` est à refaire.
// ════════════════════════════════════════════════════════════════════════════════════════════════

cas("T5 : S1.revue.md avec « Bloquant : 0 » sans « Couverture : » → relire, la session n'est pas tenue pour relue", () => {
  const cwd = planMoteurJetable('workflow-pa-revue-sans-couverture-');
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 0\n');
  initDepot(cwd);
  commitTout(cwd, 'S1\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'relire' || action.sessions[0]?.session !== 'S1') return `relire S1 attendu, reçu: ${sortie}`;
  return null;
});

cas('T5 : témoin — la même revue avec « Couverture : complète » → S1 relue, lancer S2', () => {
  const cwd = planMoteurJetable('workflow-pa-revue-avec-couverture-');
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 0\nCouverture : complète\n');
  initDepot(cwd);
  commitTout(cwd, 'S1\n\nPlan: P9/S1/T1\nPlan: P9/S1/T2');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'lancer' || action.sessions[0]?.session !== 'S2') return `lancer S2 attendu, reçu: ${sortie}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// publier.mjs — --sans-tests et dossier temporaire (P19/S5/T9)
// ════════════════════════════════════════════════════════════════════════════════════════════════
// Pas de cas `--dry-run` seul : il relancerait cette suite, donc elle-même, sans fin.

const PUBLIER = join(BIN, 'publier.mjs');
const envTmp = (d) => ({ TMPDIR: d, TEMP: d, TMP: d });

cas('publier : --sans-tests seul → code 1, « Rien publié »', () => {
  const tmp = dossierJetable('workflow-publier-seul-');
  const { code, sortie } = lancer(PUBLIER, ['--sans-tests'], RACINE, envTmp(tmp));
  if (code !== 1) return `code ${code} attendu 1, sortie: ${sortie}`;
  if (!/Rien publié/.test(sortie)) return `« Rien publié » absent: ${sortie}`;
  if (readdirSync(tmp).length) return 'dossier temporaire non vide après un refus';
  return null;
});

cas('publier : --dry-run --sans-tests → aucune suite lancée, dossier temporaire vide', () => {
  // Copie de plugin/ hors de tout dépôt : le contrôle de synchro (git fetch, retard sur origin/main)
  // dépend de l'état du dépôt réel — en CI, un checkout superficiel le fait échouer à tort.
  const copie = dossierJetable('workflow-publier-copie-ok-');
  cpSync(join(RACINE, 'plugin'), join(copie, 'plugin'), { recursive: true });
  const tmp = dossierJetable('workflow-publier-sanstests-');
  const { code, sortie } = lancer(join(copie, 'plugin', 'bin', 'publier.mjs'), ['--dry-run', '--sans-tests'], copie, envTmp(tmp));
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (/^(OK|FAIL) /m.test(sortie)) return `une suite a tourné (ligne OK/FAIL): ${sortie}`;
  if (!/payload propre/.test(sortie)) return `« payload propre » absent: ${sortie}`;
  const restes = readdirSync(tmp);
  if (restes.length) return `dossier temporaire non nettoyé: ${restes.join(', ')}`;
  return null;
});

cas('publier : échec dans le try (chemin personnel planté) → code 1, dossier temporaire vide', () => {
  const copie = dossierJetable('workflow-publier-copie-');
  cpSync(join(RACINE, 'plugin'), join(copie, 'plugin'), { recursive: true });
  writeFileSync(join(copie, 'plugin', 'plante.md'), 'chemin : C:' + String.fromCharCode(92) + 'Users' + String.fromCharCode(92) + 'Zed\n');
  const tmp = dossierJetable('workflow-publier-echec-');
  const { code, sortie } = lancer(join(copie, 'plugin', 'bin', 'publier.mjs'), ['--dry-run', '--sans-tests'], copie, envTmp(tmp));
  if (code !== 1) return `code ${code} attendu 1, sortie: ${sortie}`;
  if (!/personnel\(s\) détecté/.test(sortie)) return `refus du scan absent: ${sortie}`;
  const restes = readdirSync(tmp);
  if (restes.length) return `dossier temporaire non nettoyé: ${restes.join(', ')}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// P20/S3 T4 — le banc joue un passage sous les autorisations d'un projet (`--autorisations projet`).
// Constats A et B de la mesure (docs/analyses/2026-10-14-mesure-de-reference.md, §6) : la liste large du
// banc (`Bash(cd:*)`, `Bash(node:*)`) cachait des refus qu'un vrai projet subit.
// ════════════════════════════════════════════════════════════════════════════════════════════════

const LANCER_SCENARIOS = join(RACINE, 'tests', 'scenarios', 'lancer.mjs');
const GABARIT_SETTINGS = JSON.parse(readFileSync(join(RACINE, 'plugin', 'templates', 'project-settings.json'), 'utf8'));
const ENTREES_INTERDITES = ['Bash(cd:*)', 'Bash(node:*)'];

function miniProjetAvecSettings(prefixe) {
  const projet = dossierJetable(prefixe);
  mkdirSync(join(projet, '.claude'), { recursive: true });
  // Le même écrivain que `poser` : le settings.json du mini-projet est celui du gabarit vendoré.
  writeFileSync(join(projet, '.claude', 'settings.json'), settingsProjet(join(RACINE, 'plugin')));
  return projet;
}

cas('P20/T4 : --autorisations projet → chaque entrée Bash du gabarit y est, ni Bash(cd:*) ni Bash(node:*)', () => {
  const liste = autorisationsProjet(miniProjetAvecSettings('workflow-autorisations-projet-'));
  const bashGabarit = GABARIT_SETTINGS.permissions.allow.filter((e) => e.startsWith('Bash('));
  if (bashGabarit.length === 0) return 'gabarit sans entrée Bash : le test ne prouverait rien';
  const manquantes = bashGabarit.filter((e) => !liste.includes(e));
  if (manquantes.length > 0) return `entrées du gabarit absentes de la liste : ${manquantes.join(', ')}`;
  const interdites = ENTREES_INTERDITES.filter((e) => liste.includes(e));
  if (interdites.length > 0) return `entrées trop larges présentes : ${interdites.join(', ')}`;
  if (!liste.includes(COMMANDE_STACK)) return `la commande de la stack du mini-projet (${COMMANDE_STACK}) manque : un vrai projet instancié l'a`;
  const sansSocle = OUTILS_SOCLE.filter((o) => !liste.includes(o));
  if (sansSocle.length > 0) return `outils non-Bash du socle absents : ${sansSocle.join(', ')}`;
  if (new Set(liste).size !== liste.length) return 'doublons dans la liste';
  return null;
});

cas('P20/T4 : anti-raccourci — le gabarit lui-même n\'autorise ni cd ni node générique, et porte les lectures seules', () => {
  const allow = GABARIT_SETTINGS.permissions.allow;
  const larges = ENTREES_INTERDITES.filter((e) => allow.includes(e));
  if (larges.length > 0) return `le gabarit autorise ${larges.join(', ')} : les commandes mal écrites passeraient au lieu d'être corrigées`;
  const lectures = ['Bash(git status:*)', 'Bash(git log:*)', 'Bash(git diff:*)', 'Bash(git show:*)', 'Bash(ls:*)'];
  const absentes = lectures.filter((e) => !allow.includes(e));
  if (absentes.length > 0) return `lectures seules absentes du gabarit : ${absentes.join(', ')}`;
  return null;
});

cas('P20/T4 : la liste large du banc (défaut) est inchangée — Bash(cd:*) et Bash(node:*) y sont encore', () => {
  const absentes = ENTREES_INTERDITES.filter((e) => !OUTILS_AUTORISES.includes(e));
  return absentes.length > 0 ? `le mode « banc » a perdu ${absentes.join(', ')} : son comportement a changé` : null;
});

cas('P20/T4 : autorisationsProjet sans permissions.allow → exception (jamais une liste vide qui passerait tout)', () => {
  const projet = dossierJetable('workflow-autorisations-vide-');
  mkdirSync(join(projet, '.claude'), { recursive: true });
  writeFileSync(join(projet, '.claude', 'settings.json'), '{}');
  try { autorisationsProjet(projet); } catch { return null; }
  return 'aucune exception sur un settings.json sans permissions.allow';
});

cas('P20/T4 : lancer.mjs --autorisations <inconnue> → code 2 avant tout appel à claude', () => {
  const { code, sortie } = lancer(LANCER_SCENARIOS, ['--scenario', 'nominal', '--autorisations', 'large'], RACINE);
  if (code !== 2) return `code ${code} attendu 2, sortie: ${sortie}`;
  if (!/--autorisations attend banc ou projet/.test(sortie)) return `message attendu absent: ${sortie}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// P20/S3 T5 — une panne d'environnement n'a droit qu'à UNE reprise ; la deuxième, ou un `Blocage :`
// identique à celui de la version commitée précédente, rend une `question` AVEC options (`options.liste`).
// Constat B de la mesure : deux reprises brûlées sur la même permission, puis une question sans options.
// Les versions du rapport sont COMMITÉES (comme au dépôt réel), jamais seulement posées sur le disque.
// ════════════════════════════════════════════════════════════════════════════════════════════════

const BLOCAGE_ENV = 'Blocage : autoriser `node .claude/workflow/bin/n0.mjs` dans les permissions du projet, puis relancer N0';

/** Écrit puis committe une version du rapport de S1 (plan moteur-base, dépôt jetable déjà initialisé). */
function versionEchec(cwd, lignes, message) {
  ecrireEchec(cwd, 'S1', lignes);
  commitTout(cwd, message);
}

function questionEnvironnementAttendue(action, sortie) {
  if (!action || action.action !== 'question') return `question attendue, reçu: ${sortie}`;
  const liste = action.options?.liste;
  if (!Array.isArray(liste) || liste.length !== 3) return `options.liste de 3 entrées attendue, reçu: ${JSON.stringify(action.options)}`;
  if (!/^Régler l'environnement/.test(liste[0]) || !/débloque S1/.test(liste[0])) return `option 1 inattendue: ${liste[0]}`;
  if (!/autoriser `node \.claude\/workflow\/bin\/n0\.mjs`/.test(liste[0])) return `option 1 doit citer le geste de « Blocage : », reçu: ${liste[0]}`;
  if (!/Reprendre la session à la main — débloque S1/.test(liste[1])) return `option 2 inattendue: ${liste[1]}`;
  if (!/Sortir la session du plan — débloque les autres sessions/.test(liste[2])) return `option 3 inattendue: ${liste[2]}`;
  return null;
}

cas('P20/T5 : deux échecs environnement identiques (reprise=1, même Blocage) → question, options.liste de 3, jamais un 2e reprendre', () => {
  const cwd = planMoteurJetable('workflow-pa-env-deux-');
  initDepot(cwd);
  versionEchec(cwd, ['Nature : environnement', 'Tentatives : reprise=0 enquete=0', BLOCAGE_ENV], 'S1 en échec (environnement)');
  versionEchec(cwd, ['Nature : environnement', 'Tentatives : reprise=1 enquete=0', BLOCAGE_ENV], 'reprise 1 : même refus');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  return questionEnvironnementAttendue(action, sortie);
});

cas('P20/T5 : Blocage identique d\'une version commitée à l\'autre, compteur oublié (reprise=0 partout) → question', () => {
  const cwd = planMoteurJetable('workflow-pa-env-compteur-oublie-');
  initDepot(cwd);
  versionEchec(cwd, ['Nature : environnement', 'Tentatives : reprise=0 enquete=0', BLOCAGE_ENV], 'S1 en échec (environnement)');
  versionEchec(cwd, ['Nature : environnement', 'Tentatives : reprise=0 enquete=0', BLOCAGE_ENV, '', '## Déjà écarté', '- Bash refusé à nouveau'], 'reprise sans incrément');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  return questionEnvironnementAttendue(action, sortie);
});

cas('P20/T5 : un seul échec environnement commité (reprise=0) → reprendre, même modèle (Sonnet)', () => {
  const cwd = planMoteurJetable('workflow-pa-env-un-');
  initDepot(cwd);
  versionEchec(cwd, ['Nature : environnement', 'Tentatives : reprise=0 enquete=0', BLOCAGE_ENV], 'S1 en échec (environnement)');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'reprendre') return `reprendre attendu, reçu: ${sortie}`;
  if (action.session !== 'S1' || action.modele !== 'Sonnet') return `S1/Sonnet attendus, reçu: ${sortie}`;
  return null;
});

cas('P20/T5 : un seul échec environnement posé sur le disque, jamais commité → reprendre (pas de répétition sans version précédente)', () => {
  const cwd = planMoteurJetable('workflow-pa-env-disque-');
  ecrireEchec(cwd, 'S1', ['Nature : environnement', 'Tentatives : reprise=0 enquete=0', BLOCAGE_ENV]);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'reprendre') return `reprendre attendu, reçu: ${sortie}`;
  return null;
});

cas('P20/T5 : deux échecs environnement mais Blocage différent, reprise=0 → reprendre (la répétition se lit sur le Blocage)', () => {
  const cwd = planMoteurJetable('workflow-pa-env-blocage-different-');
  initDepot(cwd);
  versionEchec(cwd, ['Nature : environnement', 'Tentatives : reprise=0 enquete=0', BLOCAGE_ENV], 'S1 en échec (environnement)');
  versionEchec(cwd, ['Nature : environnement', 'Tentatives : reprise=0 enquete=0', 'Blocage : installer la dépendance manquante, puis relancer'], 'autre panne');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'reprendre') return `reprendre attendu, reçu: ${sortie}`;
  return null;
});

cas('P20/T5 : environnement (reprise=1) puis exécution (autre Blocage) → budget d\'exécution intact : 2e reprise, Opus', () => {
  const cwd = planMoteurJetable('workflow-pa-env-puis-exec-');
  initDepot(cwd);
  versionEchec(cwd, ['Nature : environnement', 'Tentatives : reprise=1 enquete=0', BLOCAGE_ENV], 'S1 en échec (environnement)');
  versionEchec(cwd, ['Nature : exécution', 'Tentatives : reprise=1 enquete=0', 'Blocage : corriger doubler() dans src/ops.mjs, puis relancer N0'], 'la panne est réglée, un test est rouge');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'reprendre') return `reprendre attendu (la borne d'environnement ne s'applique pas à l'exécution), reçu: ${sortie}`;
  if (action.modele !== 'Opus') return `Opus attendu (reprise=1 : un cran au-dessus), reçu: ${sortie}`;
  return null;
});

cas('P20/T5 : exécution avec le même Blocage deux fois (reprise=0) → reprendre : la borne de répétition est propre à l\'environnement', () => {
  const cwd = planMoteurJetable('workflow-pa-exec-meme-blocage-');
  initDepot(cwd);
  const blocage = 'Blocage : corriger doubler() dans src/ops.mjs, puis relancer N0';
  versionEchec(cwd, ['Nature : exécution', 'Tentatives : reprise=0 enquete=0', blocage], 'S1 en échec (exécution)');
  versionEchec(cwd, ['Nature : exécution', 'Tentatives : reprise=0 enquete=0', blocage, '', '## Déjà écarté', '- rien'], 'rapport complété');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'reprendre' || action.modele !== 'Sonnet') return `reprendre Sonnet attendu, reçu: ${sortie}`;
  return null;
});

cas('P20/T5 : une question du moteur sur un échec porte toujours des options (budget exécution épuisé compris)', () => {
  const cwd = planMoteurJetable('workflow-pa-options-toujours-');
  ecrireEchec(cwd, 'S1', ['Nature : exécution', 'Tentatives : reprise=2 enquete=0', 'Blocage : x']);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question') return `question attendue, reçu: ${sortie}`;
  if (!action.options || typeof action.options !== 'object' || Object.keys(action.options).length === 0) return `question sans options: ${sortie}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// P20/S5 T8 — le moteur rédige les textes finaux : annonce de vague, question (options comprises),
// reste lançable, rapport `fini`. Fixture `moteur-textes` : prose d'Ordonnancement sur plusieurs lignes
// (comme un index réel), six sessions, quatre vagues. Anti-raccourci (S5.md) : un test qui vérifie
// seulement que `texte` existe laisse passer une question sans options — chaque source a donc son cas,
// avec ses options attendues LIGNE À LIGNE, et un cas final exige que toute source que le moteur sait
// rendre soit couverte ici.
// ════════════════════════════════════════════════════════════════════════════════════════════════

const VERSION_PLUGIN = JSON.parse(readFileSync(join(RACINE, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version;
const REVUE_UN_BLOQUANT = 'Bloquant : 1\nCouverture : complète\nReprises : 0\nDépendances : libres\n';

/** Dépôt jetable d'un plan `moteur-textes` (P9). `faites` : sessions cochées `[x]`, revue complète
 * déposée (sauf `sansRevue`) ; `transformer` : retouche le texte de l'index. */
function planTextes(prefixe, { faites = [], sansRevue = [], sansWorkflow = false, transformer = null } = {}) {
  const cwd = dossierJetable(prefixe);
  cpSync(join(FIXTURES, 'plans', 'moteur-textes'), join(cwd, 'plans', 'P9'), { recursive: true });
  const chemin = join(cwd, 'plans', 'P9', 'index.md');
  let texte = readFileSync(chemin, 'utf8').replace(/\r\n/g, '\n');
  for (const s of faites) {
    texte = texte.replace(new RegExp(`(\\| \\[${s}\\]\\(${s}\\.md\\)[^\\n]*)\\| \\[ \\] \\|`), '$1| [x] 2026-10-15 |');
  }
  if (sansWorkflow) texte = texte.replace('Workflow : v0.39.0\n', '');
  if (transformer) texte = transformer(texte);
  writeFileSync(chemin, texte);
  for (const s of faites) {
    if (!sansRevue.includes(s)) writeFileSync(join(cwd, 'plans', 'P9', `${s}.revue.md`), REVUE_COMPLETE);
  }
  return cwd;
}

const SOURCES_TESTEES = new Set();

/** Vérifie une `question` : source, en-tête, options exactes (dans l'ordre, une par ligne), « reste
 * lançable », et la première ligne `question — <motif>`. */
function verifierQuestion({ code, action, sortie }, { source, entete, question, options, reste, rapport, contient = [], absent = [] }) {
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'question') return `question attendue, reçu: ${sortie}`;
  if (action.options?.source !== source) return `source "${source}" attendue, reçu: ${JSON.stringify(action.options)}`;
  SOURCES_TESTEES.add(source);
  if (typeof action.texte !== 'string') return `champ texte absent: ${sortie}`;
  const lignes = action.texte.split('\n');
  if (lignes[0] !== `question — ${action.motif}`) return `première ligne inattendue: ${lignes[0]}`;
  if (lignes[1] !== `❓ ${entete} — ${question}`) return `en-tête attendu "❓ ${entete} — ${question}", reçu: ${lignes[1]}`;
  if (lignes[2] !== `   Pourquoi je m'arrête ici : ${action.motif}`) return `motif non relayé tel quel: ${lignes[2]}`;
  let precedent = -1;
  for (const opt of options) {
    const i = lignes.indexOf(`   ${opt}`);
    if (i < 0) return `option absente (ligne exacte attendue) : "   ${opt}"\n--- texte ---\n${action.texte}`;
    if (i < precedent) return `options dans le désordre : "${opt}"`;
    precedent = i;
  }
  const dernier = lignes.filter((l) => l.startsWith('   Rapport : ')).at(-1);
  if (dernier !== `   Rapport : ${rapport ?? '—'} · reste lançable sans décider : ${reste}`) {
    return `ligne Rapport / reste lançable attendue "Rapport : ${rapport ?? '—'} · reste lançable sans décider : ${reste}", reçu: ${dernier}`;
  }
  for (const m of contient) if (!action.texte.includes(m)) return `le texte devait contenir « ${m} »\n--- texte ---\n${action.texte}`;
  for (const m of absent) if (action.texte.includes(m)) return `le texte ne devait pas contenir « ${m} »\n--- texte ---\n${action.texte}`;
  return null;
}

// ── Annonce de vague ─────────────────────────────────────────────────────────────────────────────

cas('P20/T8 annonce : vague de deux sessions → texte EXACT (prose multi-ligne relayée en entier, une strophe par session)', () => {
  const cwd = planTextes('workflow-pa-annonce-', { sansWorkflow: true });
  initEtCommitTout(cwd);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'lancer') return `lancer attendu, reçu: ${sortie}`;
  const attendu = [
    'lancer — vague 1 : S1, S2',
    '▶ Vague 1/4 — 2 session(s)',
    "   Pourquoi cette vague maintenant : tout le reste s'appuie sur ces deux sessions ; sans elles, le moteur n'aurait rien à rédiger.",
    "   Si une session échoue : je diagnostique, je reprends une fois, j'enquête si la reprise cale — je ne te sollicite que s'il y a un choix à faire, et sous forme de question",
    "   Fin de vague : j'enchaîne sur la vague 2",
    '',
    '   S1 · Les fondations',
    '      En clair : Les fondations existent : tu le verras à un test qui passe là où il échouait.',
    '      Tâches T1-T2 · Sonnet/high',
    '      Fichiers touchés : `src/a.mjs` · Dépend de : —',
    '',
    "   S2 · L'interface",
    "      En clair : L'interface se branche sur les fondations.",
    '      Tâches T3 · Haiku/low',
    '      Fichiers touchés : `src/b.mjs` · `docs/` · Dépend de : —',
    '',
    '   Pendant que ça tourne : ne pas modifier les fichiers listés — les sessions y écrivent.',
    '   À la fin : un commit par tâche, retrouvable par son repère `Plan: P9/S<k>/T<m>`.',
  ].join('\n');
  if (action.texte !== attendu) return `texte inattendu.\n--- attendu ---\n${attendu}\n--- reçu ---\n${action.texte}`;
  return null;
});

cas('P20/T8 annonce : sans --json, la sortie ouvre sur le texte (première ligne inchangée), puis les données machine', () => {
  const cwd = planTextes('workflow-pa-annonce-texte-', { sansWorkflow: true });
  initEtCommitTout(cwd);
  const { code, sortie } = lancer(PROCHAINE_ACTION, ['P9'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const lignes = sortie.split('\n');
  if (lignes[0] !== 'lancer — vague 1 : S1, S2') return `première ligne inattendue: ${lignes[0]}`;
  if (lignes[1] !== '▶ Vague 1/4 — 2 session(s)') return `la deuxième ligne doit ouvrir l'annonce, reçu: ${lignes[1]}`;
  if (!sortie.includes('S1 → subagent_type: general-purpose · model: sonnet · effort: high')) return `appel d'agent de S1 absent de la sortie:\n${sortie}`;
  if (sortie.indexOf('— données de l\'action') < sortie.indexOf('À la fin :')) return `les données machine doivent suivre le texte:\n${sortie}`;
  return null;
});

cas('P20/T8 annonce : vague 2 après S1 et S2 faites → dépendances « déjà passées », fin de vague, avertissement de version', () => {
  const cwd = planTextes('workflow-pa-annonce-v2-', { faites: ['S1', 'S2'] });
  initEtCommitTout(cwd);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'lancer' || action.vague !== 2) return `lancer vague 2 attendu, reçu: ${sortie}`;
  for (const m of [
    '▶ Vague 2/4 — 2 session(s)',
    '   Pourquoi cette vague maintenant : le moteur rédige enfin ses textes.',
    "   Fin de vague : j'enchaîne sur la vague 3",
    '   S3 · Le moteur',
    '      En clair : Le moteur rend les textes finaux.',
    '      Fichiers touchés : `src/c.mjs` · Dépend de : S1, S2, déjà passées',
    '   S6 · La remesure',
    '      Fichiers touchés : `src/f.mjs` · Dépend de : —',
    `Avertissement : index déclare Workflow : v0.39.0, plugin en v${VERSION_PLUGIN}`,
  ]) if (!action.texte.includes(m)) return `ligne absente : « ${m} »\n--- texte ---\n${action.texte}`;
  return null;
});

cas('P20/T8 annonce : vague validation-humaine → « je m\'arrête pour ton jugement » ; dernière vague → clôture du plan', () => {
  const cwd = planTextes('workflow-pa-annonce-vh-', { faites: ['S1', 'S2', 'S3', 'S4', 'S6'] });
  initEtCommitTout(cwd);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'lancer' || action.vague !== 4) return `lancer vague 4 attendu, reçu: ${sortie}`;
  if (!action.texte.includes("   Fin de vague : validation humaine — je m'arrête pour ton jugement")) return `fin de vague humaine attendue:\n${action.texte}`;
  const cwd2 = planTextes('workflow-pa-annonce-derniere-', {
    faites: ['S1', 'S2', 'S3', 'S4', 'S6'],
    transformer: (t) => t.replace('Vague 4 — validation-humaine', 'Vague 4'),
  });
  initEtCommitTout(cwd2);
  const r2 = lancerJson(['P9', '--json'], cwd2);
  if (!r2.action?.texte?.includes('   Fin de vague : je passe à la clôture du plan')) return `fin de plan attendue:\n${r2.action?.texte}`;
  return null;
});

cas('P20/T8 annonce : index sans ligne « en clair » → annoncé sans elle, signalé, jamais inventée', () => {
  const cwd = planTextes('workflow-pa-annonce-sans-clair-', {
    sansWorkflow: true,
    transformer: (t) => t.replace("  - **S2** — L'interface se branche sur les fondations.\n", ''),
  });
  initEtCommitTout(cwd);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const lignes = action?.texte?.split('\n') ?? [];
  const i = lignes.indexOf("   S2 · L'interface");
  if (i < 0) return `strophe de S2 absente:\n${action?.texte}`;
  if (lignes[i + 1].includes('En clair')) return `S2 n'a pas de ligne « en clair », rien ne doit être inventé: ${lignes[i + 1]}`;
  if (!lignes.includes("   Index sans ligne « en clair » pour S2 : annoncé sans elle, jamais inventée.")) return `signalement absent:\n${action.texte}`;
  return null;
});

// ── Questions : un cas par source, ses options attendues ─────────────────────────────────────────

const SAUF_S1 = (extra = []) => ['S2', 'S6', ...extra];

cas('P20/T8 question budget-epuise : options = `## Issues` du rapport recopiées, recommandation relayée, `Premisse :` de fin de fichier exclue', () => {
  const cwd = planTextes('workflow-pa-q-issues-', { faites: ['S1', 'S2'] });
  writeFileSync(join(cwd, 'plans', 'P9', 'S3.echec.md'), [
    'Nature : exécution', 'Tentatives : reprise=2 enquete=0', 'Blocage : réécrire la gate de S3', '',
    '## Où ça a cassé', 'la gate est rouge', '',
    '## Issues',
    '1. Réécrire la gate de S3 — 10 min · débloque S3, puis S4 et S5',
    '2. Sortir S3 du plan — débloque S6 seulement',
    'Recommandation : 1, parce que c\'est réversible.',
    '', 'Premisse : confirmee · tail ajouté en fin de fichier par l\'orchestrateur', '',
  ].join('\n'));
  initEtCommitTout(cwd);
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'budget-epuise', entete: 'P9/S3',
    question: 'Le budget de reprises ou d\'enquête de S3 est épuisé : que fait-on ?',
    options: ['1. Réécrire la gate de S3 — 10 min · débloque S3, puis S4 et S5', '2. Sortir S3 du plan — débloque S6 seulement'],
    reste: 'S6', rapport: 'plans/P9/S3.echec.md',
    contient: ["   Ma recommandation : 1, parce que c'est réversible.", '     Blocage noté dans le rapport : réécrire la gate de S3'],
    absent: ['Premisse', 'options de repli du moteur', 'Où ça a cassé'],
  });
});

cas('P20/T8 reste lançable : S3 bloquée, S4←S3, S5←S4, S6 libre → S6 seulement', () => {
  // Même plan que le cas précédent, rapport sans Issues : la ligne Rapport / reste lançable est l'objet.
  const cwd = planTextes('workflow-pa-reste-', { faites: ['S1', 'S2'] });
  writeFileSync(join(cwd, 'plans', 'P9', 'S3.echec.md'), 'Nature : exécution\nTentatives : reprise=2 enquete=0\nBlocage : x\n');
  initEtCommitTout(cwd);
  const r = lancerJson(['P9', '--json'], cwd);
  const lignes = r.action?.texte?.split('\n') ?? [];
  if (!lignes.some((l) => l === '   Rapport : plans/P9/S3.echec.md · reste lançable sans décider : S6')) return `« reste lançable : S6 » attendu:\n${r.action?.texte}`;
  return null;
});

cas('P20/T8 reste lançable : fermeture TRANSITIVE — S7 dépend de S6 (libre, pas encore faite) → S6 et S7 ; S7 dépendant de S3 → exclue', () => {
  const ajouterS7 = (dep) => (t) => t
    .replace('| [S6](S6.md) | T7 | La remesure | Sonnet | medium | — | — | `src/f.mjs` | [ ] |',
      `| [S6](S6.md) | T7 | La remesure | Sonnet | medium | — | — | \`src/f.mjs\` | [ ] |\n| [S7](S7.md) | T8 | La suite | Sonnet | medium | — | ${dep} | \`src/g.mjs\` | [ ] |`)
    .replace('(après S1, S2) · S6.', '(après S1, S2) · S6 · S7.');
  for (const [dep, attendu] of [['S6', 'S6, S7'], ['S3', 'S6']]) {
    const cwd = planTextes(`workflow-pa-reste-s7-${dep}-`, { faites: ['S1', 'S2'], transformer: ajouterS7(dep) });
    writeFileSync(join(cwd, 'plans', 'P9', 'S3.echec.md'), 'Nature : exécution\nTentatives : reprise=2 enquete=0\nBlocage : x\n');
    initEtCommitTout(cwd);
    const r = lancerJson(['P9', '--json'], cwd);
    const ligne = r.action?.texte?.split('\n').find((l) => l.startsWith('   Rapport : '));
    if (ligne !== `   Rapport : plans/P9/S3.echec.md · reste lançable sans décider : ${attendu}`) return `S7←${dep} : « reste lançable : ${attendu} » attendu, reçu: ${ligne}\n${r.sortie}`;
  }
  return null;
});

cas('P20/T8 question budget-epuise sans `## Issues` : options de repli, dites telles', () => {
  const cwd = planTextes('workflow-pa-q-repli-', { faites: ['S1', 'S2'] });
  writeFileSync(join(cwd, 'plans', 'P9', 'S3.echec.md'), 'Nature : exécution\nTentatives : reprise=2 enquete=0\nBlocage : x\n');
  initEtCommitTout(cwd);
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'budget-epuise', entete: 'P9/S3',
    question: 'Le budget de reprises ou d\'enquête de S3 est épuisé : que fait-on ?',
    options: ['1. Reprendre la session à la main — débloque S3', '2. Sortir la session du plan — débloque les autres sessions'],
    reste: 'S6', rapport: 'plans/P9/S3.echec.md',
    contient: ["   (le rapport n'a pas de section `## Issues` : options de repli du moteur)"],
  });
});

cas("P20/T8 question budget-epuise (environnement) : la liste de 3 options rendue par le moteur, numérotée", () => {
  const cwd = planTextes('workflow-pa-q-env-');
  initDepot(cwd);
  const geste = 'autoriser `node .claude/workflow/bin/n0.mjs` dans les permissions du projet, puis relancer N0';
  ecrireEchec(cwd, 'S1', ['Nature : environnement', 'Tentatives : reprise=0 enquete=0', BLOCAGE_ENV]);
  commitTout(cwd, 'S1 en échec (environnement)');
  ecrireEchec(cwd, 'S1', ['Nature : environnement', 'Tentatives : reprise=1 enquete=0', BLOCAGE_ENV]);
  commitTout(cwd, 'reprise 1 : même refus');
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'budget-epuise', entete: 'P9/S1',
    question: "Une panne d'environnement bloque S1 : que fait-on ?",
    options: [
      `1. Régler l'environnement (${geste}), puis relancer — débloque S1`,
      '2. Reprendre la session à la main — débloque S1',
      '3. Sortir la session du plan — débloque les autres sessions',
    ],
    reste: 'S2, S6', rapport: 'plans/P9/S1.echec.md',
  });
});

cas('P20/T8 question budget-opus : options de repli, passe Opus déjà consommée', () => {
  const cwd = planTextes('workflow-pa-q-opus-', {
    faites: ['S1', 'S2'],
    transformer: (t) => t.replace('Workflow : v0.39.0\n', 'Workflow : v0.39.0\nRemédiation Opus : 1\n'),
  });
  writeFileSync(join(cwd, 'plans', 'P9', 'S3.echec.md'), 'Nature : exécution\nTentatives : reprise=1 enquete=0\nBlocage : x\n');
  initEtCommitTout(cwd);
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'budget-opus', entete: 'P9/S3',
    question: 'La remédiation Opus du plan est déjà consommée : que fait-on pour S3 ?',
    options: ['1. Reprendre la session à la main — débloque S3', '2. Sortir la session du plan — débloque les autres sessions'],
    reste: 'S6', rapport: 'plans/P9/S3.echec.md',
  });
});

cas('P20/T8 question effort-invalide : corriger la colonne Effort, ou sortir la session', () => {
  const cwd = planTextes('workflow-pa-q-effort-', {
    sansWorkflow: true,
    transformer: (t) => t.replace('Sonnet | high', 'Sonnet | max'),
  });
  initEtCommitTout(cwd);
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'effort-invalide', entete: 'P9/S1',
    question: 'L\'effort de S1 ("max") ne se lance pas depuis l\'index : que fait-on ?',
    options: [
      "1. Corriger la colonne Effort de S1 dans l'index (low, medium, high ou xhigh), puis relancer — débloque S1",
      '2. Sortir la session du plan — débloque les autres sessions',
    ],
    reste: 'S2, S6',
  });
});

cas('P20/T8 question nature-inconnue : corriger la ligne Nature, ou repli', () => {
  const cwd = planTextes('workflow-pa-q-nature-', { sansWorkflow: true });
  ecrireEchec(cwd, 'S1', ['Nature : bidule', 'Tentatives : reprise=0 enquete=0']);
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'nature-inconnue', entete: 'P9/S1',
    question: 'La ligne `Nature :` du rapport de S1 n\'est pas reconnue ("bidule") : que fait-on ?',
    options: [
      '1. Corriger la ligne `Nature :` de plans/P9/S1.echec.md (environnement, exécution, prémisse, filtre ou interruption), puis relancer — débloque S1',
      '2. Reprendre la session à la main — débloque S1',
      '3. Sortir la session du plan — débloque les autres sessions',
    ],
    reste: 'S2, S6', rapport: 'plans/P9/S1.echec.md',
  });
});

cas('P20/T8 question filtre : reformuler la tâche, ou repli', () => {
  const cwd = planTextes('workflow-pa-q-filtre-', { sansWorkflow: true });
  ecrireEchec(cwd, 'S1', ['Nature : filtre', 'Tentatives : reprise=0 enquete=0']);
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'filtre', entete: 'P9/S1',
    question: 'Un filtre de contenu a arrêté S1 : que fait-on ?',
    options: [
      '1. Reformuler la tâche qui déclenche le filtre dans plans/P9/S1.md, puis relancer — débloque S1',
      '2. Reprendre la session à la main — débloque S1',
      '3. Sortir la session du plan — débloque les autres sessions',
    ],
    reste: 'S2, S6', rapport: 'plans/P9/S1.echec.md',
  });
});

for (const [cas_, ligne, question, premiere] of [
  ['premisse-confirmee', 'Premisse : confirmee · le fichier n\'existe pas',
    'Le constat de S1 est confirmé : le plan repose sur une prémisse fausse — que fait-on ?',
    'Réviser le plan pour tenir compte de ce constat (`/cadrer`, puis `/nouveau-plan`), puis relancer — débloque S1'],
  ['premisse-indecidable', 'Premisse : indecidable · non vérifiable par lecture',
    'La prémisse de S1 ne se vérifie pas par lecture : que fait-on ?',
    'Sonder la prémisse à la main (une mesure commitée), puis relancer — débloque S1'],
  ['premisse-illisible', 'Premisse : peut-être',
    'La ligne `Premisse :` du rapport de S1 est illisible : que fait-on ?',
    'Corriger la ligne `Premisse :` du rapport (refutee, confirmee ou indecidable), puis relancer — débloque S1'],
]) {
  cas(`P20/T8 question etape6 (${cas_}) : ses options`, () => {
    const cwd = planTextes('workflow-pa-q-etape6-', { sansWorkflow: true });
    ecrireEchec(cwd, 'S1', ['Nature : prémisse', 'Tentatives : reprise=0 enquete=0', ligne]);
    return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
      source: 'etape6', entete: 'P9/S1', question,
      options: [`1. ${premiere}`, '2. Reprendre la session à la main — débloque S1', '3. Sortir la session du plan — débloque les autres sessions'],
      reste: 'S2, S6', rapport: 'plans/P9/S1.echec.md',
    });
  });
}

cas('P20/T8 question etape6 (premisse-deja-verifiee), avec `## Issues` : les options du rapport remplacent le repli', () => {
  const cwd = planTextes('workflow-pa-q-etape6-deja-', { sansWorkflow: true });
  initDepot(cwd);
  ecrireEchec(cwd, 'S1', ['Nature : prémisse', 'Tentatives : reprise=0 enquete=0', 'Premisse : confirmee · vérifiée']);
  commitTout(cwd, 'prémisse vérifiée, consignée');
  ecrireEchec(cwd, 'S1', ['Nature : prémisse', 'Tentatives : reprise=0 enquete=0', '', '## Issues', '1. Réviser le plan — 1 h · débloque S1', '2. Abandonner S1 — débloque S2']);
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'etape6', entete: 'P9/S1',
    question: 'La prémisse de S1 a déjà été vérifiée, sans issue écrite : que fait-on ?',
    options: ['1. Réviser le plan — 1 h · débloque S1', '2. Abandonner S1 — débloque S2'],
    reste: 'S2, S6', rapport: 'plans/P9/S1.echec.md',
    absent: ['options de repli du moteur', 'Reprendre la session à la main'],
  });
});

cas('P20/T8 question rebase : plan entier (en-tête sans session), rien ne reste lançable', () => {
  const cwd = planTextes('workflow-pa-q-rebase-', { sansWorkflow: true });
  initEtCommitTout(cwd);
  mkdirSync(join(cwd, '.git', 'rebase-merge'), { recursive: true });
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'rebase', entete: 'P9',
    question: 'Un rebase est en cours : comment le résoudre avant de reprendre le plan ?',
    options: ['1. Résoudre le rebase à la main (`git rebase --abort`, ou `--continue` une fois les conflits réglés), puis relancer — débloque le plan'],
    reste: 'rien',
  });
});

cas('P20/T8 question racine-introuvable : reprendre depuis l\'arbre principal', () => {
  const gitdir = dossierJetable('workflow-pa-q-racine-gd-');
  const arbre = dossierJetable('workflow-pa-q-racine-arbre-');
  execFileSync('git', ['init', '-q', '--separate-git-dir', gitdir, arbre], { stdio: 'pipe' });
  git(arbre, 'config', 'user.email', 'test@local');
  git(arbre, 'config', 'user.name', 'Test');
  cpSync(join(FIXTURES, 'plans', 'moteur-textes'), join(arbre, 'plans', 'P9'), { recursive: true });
  git(arbre, 'add', 'plans');
  git(arbre, 'commit', '-q', '-m', 'init');
  const lie = join(dirname(arbre), 'workflow-pa-q-racine-lie-' + Date.now());
  dossiersTemporaires.push(lie);
  execFileSync('git', ['-C', arbre, 'worktree', 'add', lie, '-q'], { stdio: 'pipe' });
  return verifierQuestion(lancerJson(['P9', '--json'], lie), {
    source: 'racine-introuvable', entete: 'P9',
    question: 'La racine du dépôt est introuvable : depuis où reprendre le plan ?',
    options: ["1. Reprendre depuis l'arbre principal du dépôt (pas depuis ce worktree lié), puis relancer — débloque le plan"],
    reste: 'rien',
  });
});

cas('P20/T8 question historique-partiel : lancer `git fetch --unshallow` à la main', () => {
  const cwd = cloneSuperficiel(depotPlanComplet(), { garderOrigin: false });
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'historique-partiel', entete: 'P9',
    question: "L'historique git du clone est partiel et n'a pas pu être complété : que fait-on ?",
    options: ['1. Lancer `git fetch --unshallow` à la main, puis relancer — débloque le plan'],
    reste: 'rien',
  });
});

cas('P20/T8 question reprise-manuelle : reprendre à la main, ou sortir la session', () => {
  const cwd = planTextes('workflow-pa-q-manuelle-', {
    sansWorkflow: true,
    transformer: (t) => t.replace('- **Vague 1** : S1 · S2.', '- **Vague 1 — reprise-manuelle** : S1 · S2.'),
  });
  ecrireEchec(cwd, 'S1', ['Nature : exécution', 'Tentatives : reprise=0 enquete=0', 'Blocage : x']);
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'reprise-manuelle', entete: 'P9/S1',
    question: 'La vague est en reprise manuelle et S1 a échoué : que fait-on ?',
    options: [
      '1. Reprendre S1 à la main (rapport : plans/P9/S1.echec.md), puis relancer — débloque S1',
      '2. Sortir la session du plan — débloque les autres sessions',
    ],
    reste: 'S2, S6', rapport: 'plans/P9/S1.echec.md',
  });
});

cas('P20/T8 question revue-incomplete : liste fixe de la skill (terminer la revue / reporter le plan)', () => {
  const cwd = planTextes('workflow-pa-q-revue-', { faites: ['S1'], sansRevue: ['S1'] });
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 0\nCouverture : en cours\nReprises : 1\nDépendances : libres\n');
  initEtCommitTout(cwd);
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'revue-incomplete', entete: 'P9/S1',
    question: 'La revue de S1 est restée incomplète après une reprise : que fait-on ?',
    options: [
      '1. Terminer la revue de S1 à la main (plans/P9/S1.revue.md : `Bloquant :` et `Couverture : complète`), puis relancer — débloque la vague suivante',
      "2. Reporter le plan — la revue de S1 reste interrompue, sa couverture n'est pas annoncée complète",
    ],
    reste: 'S2, S6', rapport: 'plans/P9/S1.revue.md',
  });
});

cas('P20/T8 question dependance-revue : corriger le prérequis (nommé) ou lever son bloquant par une décision (commande exacte) ; rien ne reste lançable', () => {
  const cwd = planTextes('workflow-pa-q-depend-', { faites: ['S1', 'S2', 'S6'], sansRevue: ['S1'] });
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 2\nCouverture : complète\nReprises : 0\nDépendances : bloquées\n');
  initEtCommitTout(cwd);
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'dependance-revue', entete: 'P9/S3',
    question: 'Les prérequis de S3, S4, S5 ont des bloquants de revue non triés : que fait-on ?',
    options: [
      '1. Corriger le prérequis S1 (bloquants de sa revue), puis relancer — débloque S3, S4, S5',
      `2. Lever le bloquant de S1 si une décision le justifie : \`node ${PROCHAINE_ACTION.replaceAll('\\', '/')} P9 --appliquer --lever-bloquant S1 <docs/decisions/…>\` — débloque S3, S4, S5`,
    ],
    reste: 'rien', rapport: 'plans/P9/S1.revue.md',
  });
});

cas("P20/T8 question session-hors-vague : l'ajouter à une vague, ou la sortir du plan", () => {
  const cwd = planTextes('workflow-pa-q-hors-vague-', {
    faites: ['S1', 'S2', 'S3', 'S4', 'S5'],
    transformer: (t) => t.replace('(après S1, S2) · S6.', '(après S1, S2).').replace('Vague 4 — validation-humaine', 'Vague 4'),
  });
  initEtCommitTout(cwd);
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'session-hors-vague', entete: 'P9/S6',
    question: "Des sessions ne sont dans aucune vague de l'Ordonnancement (S6) : que fait-on ?",
    options: [
      "1. Ajouter S6 à une vague de l'Ordonnancement de l'index, puis relancer — débloque S6",
      '2. Sortir S6 du plan — débloque la fin du plan',
    ],
    reste: 'rien',
  });
});

cas("P20/T8 question arbre-sale (fichiers dans la zone) : la liste fixe de la skill, trois options", () => {
  const cwd = planTextes('workflow-pa-q-arbre-', { sansWorkflow: true });
  initEtCommitTout(cwd);
  mkdirSync(join(cwd, 'src'), { recursive: true });
  writeFileSync(join(cwd, 'src', 'a.mjs'), 'x\n');
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'arbre-sale', entete: 'P9/S1',
    question: 'Des fichiers non commités recoupent la zone de S1 : que fait-on ?',
    options: [
      '1. Committer ces fichiers toi-même, puis relancer — débloque la vague',
      '2. Les mettre de côté (git stash), puis relancer — débloque la vague, tes changements restent récupérables',
      '3. Sortir la session concernée de la vague (index) — débloque les autres sessions',
    ],
    reste: 'S2, S6',
  });
});

cas('P20/T8 question arbre-sale (zone illisible) : réécrire le segment, ou sortir la session', () => {
  const cwd = planTextes('workflow-pa-q-zone-', {
    sansWorkflow: true,
    transformer: (t) => t.replace('| `src/a.mjs` |', '| `src/*.mjs` |'),
  });
  initEtCommitTout(cwd);
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'arbre-sale', entete: 'P9/S1',
    question: 'La zone modifiée de S1 ne se lit pas (« src/*.mjs ») : que fait-on ?',
    options: [
      "1. Réécrire ce segment en chemins explicites dans l'index, puis relancer — débloque la vague",
      '2. Sortir la session concernée de la vague (index) — débloque les autres sessions',
    ],
    reste: 'S2, S6',
  });
});

cas('P20/T8 question arbre-sale (arbre non commité, rien ne peut être poussé) : commit ou stash', () => {
  const cwd = planTextes('workflow-pa-q-pousser-', { sansWorkflow: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd, stdio: 'pipe' });
  git(cwd, 'config', 'user.email', 'test@local');
  git(cwd, 'config', 'user.name', 'Test');
  git(cwd, 'add', 'plans');
  git(cwd, 'commit', '-q', '-m', 'init');
  const bare = dossierJetable('workflow-pa-q-pousser-bare-');
  execFileSync('git', ['init', '--bare', '-q'], { cwd: bare, stdio: 'pipe' });
  git(cwd, 'remote', 'add', 'origin', bare);
  git(cwd, 'push', '-q', '-u', 'origin', 'main');
  writeFileSync(join(cwd, 'scratch.txt'), 'x\n');
  git(cwd, 'add', 'scratch.txt');
  git(cwd, 'commit', '-q', '-m', 'travail local non poussé');
  writeFileSync(join(cwd, 'scratch.txt'), 'y\n');
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'arbre-sale', entete: 'P9',
    question: 'Des fichiers non commités empêchent de pousser : que fait-on ?',
    options: [
      '1. Committer ces fichiers toi-même, puis relancer — débloque le push',
      '2. Les mettre de côté (git stash), puis relancer — débloque le push, tes changements restent récupérables',
    ],
    reste: 'rien',
  });
});

// ── Rapport final ────────────────────────────────────────────────────────────────────────────────

cas('P20/T8 fini : une ligne par session (statut, reprises lues dans l\'historique, revue et bloquants), incidents du plan, N1 à faire', () => {
  const cwd = planTextes('workflow-pa-fini-', {
    faites: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'],
    sansRevue: ['S2'],
    transformer: (t) => t.replace('Workflow : v0.39.0\n', 'Workflow : v0.39.0\nClos : 2026-10-15\n'),
  });
  initDepot(cwd);
  // S3 : une reprise, rapport supprimé au PASS (l'historique git est la seule trace).
  ecrireEchec(cwd, 'S3', ['Nature : exécution', 'Tentatives : reprise=1 enquete=0', 'Blocage : x']);
  commitTout(cwd, 'S3 en échec, reprise');
  git(cwd, 'rm', '-q', 'plans/P9/S3.echec.md');
  git(cwd, 'commit', '-q', '-m', 'S3 résolue (PASS)');
  writeFileSync(join(cwd, 'plans', 'P9', 'S4.revue.md'), REVUE_UN_BLOQUANT);
  writeFileSync(join(cwd, 'plans', 'P9', 'S5.md'), '# S5\n\n## Bilan de session\n- N0 : vert\n- N1 S5 : à faire — écran /publier\n');
  writeFileSync(join(cwd, 'plans', 'P9', 'S6.md'), '# S6\n\n## Bilan de session\n- N1 : à faire — écran /remesure\n- N1 S<k> : à faire — <écran>\n');
  mkdirSync(join(cwd, 'docs', 'workflow', 'incidents'), { recursive: true });
  writeFileSync(join(cwd, 'docs', 'workflow', 'incidents', '2026-10-15-ce-plan.md'), '# Incident workflow — 2026-10-15 — x\n\n- Projet : T\n- Plan : P9/S4/T5\n');
  writeFileSync(join(cwd, 'docs', 'workflow', 'incidents', '2026-10-15-autre-plan.md'), '# Incident workflow — 2026-10-15 — y\n\n- Plan : P90/S1\n');
  commitTout(cwd, 'état final');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!action || action.action !== 'fini') return `fini attendu, reçu: ${sortie}`;
  const attendu = [
    'fini',
    'Plan P9 — rapport final (6 session(s))',
    '   S1 · PASS · Les fondations · revue : 0 bloquant',
    "   S2 · PASS · L'interface · revue : sautée (low ou zone aucune)",
    '   S3 · PASS · Le moteur · 1 reprise(s) · revue : 0 bloquant',
    '   S4 · PASS · Les mods · revue : 1 bloquant(s) → plans/P9/S4.revue.md',
    '   S5 · PASS · La publication · revue : 0 bloquant',
    '   S6 · PASS · La remesure · revue : 0 bloquant',
    '   Incidents du plan : docs/workflow/incidents/2026-10-15-ce-plan.md',
    '   N1 S5 : à faire — écran /publier',
    '   N1 S6 : à faire — écran /remesure',
    "   Tokens : à compléter par l'orchestrateur (une ligne `subagent_tokens` par session — absents du disque).",
    `Avertissement : index déclare Workflow : v0.39.0, plugin en v${VERSION_PLUGIN}`,
  ].join('\n');
  if (action.texte !== attendu) return `rapport inattendu.\n--- attendu ---\n${attendu}\n--- reçu ---\n${action.texte}`;
  return null;
});

cas('P20/T8 fini : rien à signaler → « Incidents du plan : aucun » et « N1 : rien à faire »', () => {
  const cwd = planTextes('workflow-pa-fini-vide-', {
    faites: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'],
    sansWorkflow: true,
    transformer: (t) => t.replace('## Sessions', 'Clos : 2026-10-15\n\n## Sessions'),
  });
  const { action } = lancerJson(['P9', '--json'], cwd);
  const lignes = action?.texte?.split('\n') ?? [];
  if (lignes[0] !== 'fini') return `première ligne "fini" attendue, reçu: ${lignes[0]}`;
  if (!lignes.includes('   Incidents du plan : aucun')) return `« aucun » attendu:\n${action?.texte}`;
  if (!lignes.includes('   N1 : rien à faire')) return `« rien à faire » attendu:\n${action?.texte}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// P20/S6 T9 — arrêt relayé : l'état `en-attente`. Une session arrêtée sur un choix écrit
// `plans/P<n>/S<k>.question.md` (gabarit `reprendre-echec/references/gabarit-question.md`, lu à
// l'exécution : jamais recopié ici). Sans `Réponse :` → `question` (source `attente-reponse`) ; avec
// réponse → `transmettre` ; avec réponse et `Agent : introuvable` → `reprendre` à froid ; jamais un
// budget consulté. Anti-raccourci (S6.md) : un `transmettre` testé sans vérifier que `Tentatives :`
// reste inchangé laisserait un arrêt brûler le budget — chaque cas compare les fichiers avant/après.
// ════════════════════════════════════════════════════════════════════════════════════════════════

/** Le bloc gabarit de `S<k>.question.md` : `reprendre-echec/references/gabarit-question.md`. */
function extraireGabaritQuestion() {
  const texte = readFileSync(join(RACINE, 'plugin', 'skills', 'reprendre-echec', 'references', 'gabarit-question.md'), 'utf8').replace(/\r\n/g, '\n');
  const m = /```md\n([\s\S]*?)```/.exec(texte);
  if (!m) throw new Error('gabarit introuvable dans reprendre-echec/references/gabarit-question.md');
  return m[1];
}

const QUESTION_PAR_DEFAUT = {
  question: 'Quel nom donner à la fonction de lecture ?',
  fichier: 'src/a.mjs',
  agent: 'agent-7f3a91',
  reponse: '—',
  options: ['1. lireIndex — nom actuel, aucun renommage · débloque S1', '2. chargerIndex — plus parlant, quatre renommages · débloque S1'],
  contexte: ['Deux noms coexistent dans le dépôt.', 'La réponse fixe le nom des tests de T2.'],
};

/** Le gabarit réel rempli de valeurs (les lignes mécaniques, `## Options`, `## Contexte`). */
function questionRemplie(v = {}) {
  const x = { ...QUESTION_PAR_DEFAUT, ...v };
  const g = extraireGabaritQuestion()
    .replace(/^Question\s*:.*$/m, `Question : ${x.question}`)
    .replace(/^Fichier à relire\s*:.*$/m, `Fichier à relire : ${x.fichier}`)
    .replace(/^Agent\s*:.*$/m, `Agent : ${x.agent}`)
    .replace(/^Réponse\s*:.*$/m, `Réponse : ${x.reponse}`)
    .replace(/^## Options\n[\s\S]*?\n\n## Contexte\n[\s\S]*$/m, `## Options\n${x.options.join('\n')}\n\n## Contexte\n${x.contexte.join('\n')}\n`);
  if (!g.includes(`Question : ${x.question}`) || (x.options.length > 0 && !g.includes(x.options[0]))) throw new Error('gabarit-question.md : lignes mécaniques ou sections introuvables');
  return g;
}

/** Dépôt jetable d'une fixture `moteur-question-*` (P9), `src/` commité (WIP), `S1.question.md` écrit
 * depuis le gabarit et commité. `echec` : lignes d'un `S1.echec.md` commité avant la question. */
function planQuestion(prefixe, fixture, { question = {}, echec = null, commiterQuestion = true } = {}) {
  const cwd = dossierJetable(prefixe);
  cpSync(join(FIXTURES, 'plans', fixture), join(cwd, 'plans', 'P9'), { recursive: true });
  mkdirSync(join(cwd, 'src'), { recursive: true });
  for (const f of ['a', 'b', 'c']) writeFileSync(join(cwd, 'src', `${f}.mjs`), `export const ${f} = 1;\n`);
  initDepot(cwd);
  if (echec) ecrireEchec(cwd, 'S1', echec);
  commitTout(cwd, 'WIP de S1\n\nPlan: P9/S1/T1');
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.question.md'), questionRemplie(question));
  if (commiterQuestion) commitTout(cwd, 'question de S1');
  return cwd;
}

const lireSiExiste = (chemin) => (existsSync(chemin) ? readFileSync(chemin, 'utf8') : null);

cas('P20/T9 concordance : gabarit-question.md rempli → le moteur lit question, fichier, agent, réponse, options, contexte', () => {
  const cwd = planQuestion('workflow-pa-question-gabarit-', 'moteur-question-sans-reponse');
  const { code, sortie } = lancer(PROCHAINE_ACTION, ['P9', '--etat'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const s1 = JSON.parse(sortie).sessions.find((s) => s.session === 'S1');
  if (s1?.etat !== 'en-attente') return `S1 attendue en-attente, reçu ${JSON.stringify(s1?.etat)}`;
  const q = s1.question;
  if (q.question !== QUESTION_PAR_DEFAUT.question) return `Question mal lue : ${JSON.stringify(q.question)}`;
  if (q.fichier !== 'src/a.mjs') return `Fichier à relire mal lu : ${JSON.stringify(q.fichier)}`;
  if (q.agent !== 'agent-7f3a91' || q.agentIntrouvable) return `Agent mal lu : ${JSON.stringify([q.agent, q.agentIntrouvable])}`;
  if (q.reponse !== null) return `Réponse « — » attendue vide, reçu ${JSON.stringify(q.reponse)}`;
  if (q.options.join('|') !== QUESTION_PAR_DEFAUT.options.join('|')) return `options mal lues : ${JSON.stringify(q.options)}`;
  if (q.contexte.join('|') !== QUESTION_PAR_DEFAUT.contexte.join('|')) return `contexte mal lu : ${JSON.stringify(q.contexte)}`;
  // La même, une fois la réponse recopiée par l'orchestrateur.
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.question.md'), questionRemplie({ reponse: '2, chargerIndex' }));
  const apres = JSON.parse(lancer(PROCHAINE_ACTION, ['P9', '--etat'], cwd).sortie).sessions.find((s) => s.session === 'S1').question;
  if (apres.reponse !== '2, chargerIndex') return `Réponse remplie mal lue : ${JSON.stringify(apres.reponse)}`;
  return null;
});

cas('P20/T9 concordance : le gabarit tel quel (rien de rempli) → réponse vide, agent absent, question en attente', () => {
  const cwd = planQuestion('workflow-pa-question-gabarit-vide-', 'moteur-question-sans-reponse');
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.question.md'), extraireGabaritQuestion());
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (action?.action !== 'question' || action.options?.source !== 'attente-reponse') return `question attente-reponse attendue, reçu: ${sortie}`;
  const q = JSON.parse(lancer(PROCHAINE_ACTION, ['P9', '--etat'], cwd).sortie).sessions[0].question;
  if (q.agent !== null || q.reponse !== null || q.fichier !== null || q.question !== null) return `gabarit non rempli : tout doit se lire vide, reçu ${JSON.stringify(q)}`;
  return null;
});

cas('P20/T9 sans réponse → question (source attente-reponse) : la question, ses options recopiées, le fichier à relire', () => {
  const cwd = planQuestion('workflow-pa-question-sans-reponse-', 'moteur-question-sans-reponse');
  const avant = lireSiExiste(join(cwd, 'plans', 'P9', 'S1.question.md'));
  const r = verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'attente-reponse',
    entete: 'P9/S1',
    question: QUESTION_PAR_DEFAUT.question,
    options: QUESTION_PAR_DEFAUT.options,
    reste: 'rien', // S2 dépend de S1 : rien ne reste lançable sans la réponse
    rapport: 'src/a.mjs',
    contient: [
      '     Deux noms coexistent dans le dépôt.',
      '     La réponse fixe le nom des tests de T2.',
      'ta réponse est écrite dans plans/P9/S1.question.md, puis transmise à S1',
    ],
  });
  if (r) return r;
  if (lireSiExiste(join(cwd, 'plans', 'P9', 'S1.question.md')) !== avant) return 'le moteur a modifié S1.question.md (lecture seule)';
  return null;
});

cas('P20/T9 sans réponse et sans fichier à relire → le rapport est la question elle-même ; options non numérotées → numérotées', () => {
  const cwd = planQuestion('workflow-pa-question-sans-fichier-', 'moteur-question-sans-reponse', {
    question: { fichier: '—', options: ['lireIndex — nom actuel', 'chargerIndex — plus parlant'] },
  });
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'attente-reponse',
    entete: 'P9/S1',
    question: QUESTION_PAR_DEFAUT.question,
    options: ['1. lireIndex — nom actuel', '2. chargerIndex — plus parlant'],
    reste: 'rien',
    rapport: 'plans/P9/S1.question.md',
  });
});

cas('P20/T9 sans réponse, sans options → une option de repli (répondre par écrit), jamais une question sans option', () => {
  const cwd = planQuestion('workflow-pa-question-sans-options-', 'moteur-question-sans-reponse', { question: { options: [] } });
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'attente-reponse',
    entete: 'P9/S1',
    question: QUESTION_PAR_DEFAUT.question,
    options: ['1. Répondre par écrit — la session reprend avec ta réponse'],
    reste: 'rien',
    rapport: 'src/a.mjs',
  });
});

cas("P20/T9 sans réponse : un `S1.echec.md` antérieur ne lui prend pas la main — la question reste en attente, ses options sont celles de la session", () => {
  const cwd = planQuestion('workflow-pa-question-et-echec-', 'moteur-question-sans-reponse', {
    echec: ['Nature : exécution', 'Tentatives : reprise=1 enquete=0', 'Blocage : relancer le build', '', '## Issues', "1. Option de l'enquête — jamais relayée ici"],
  });
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), {
    source: 'attente-reponse',
    entete: 'P9/S1',
    question: QUESTION_PAR_DEFAUT.question,
    options: QUESTION_PAR_DEFAUT.options,
    reste: 'rien',
    rapport: 'src/a.mjs',
    absent: ["Option de l'enquête", 'Blocage noté', 'section `## Issues`'],
  });
});

cas('P20/T9 avec réponse → transmettre : session, agent gardé dans le fichier, message = la réponse', () => {
  const cwd = planQuestion('workflow-pa-question-transmettre-', 'moteur-question-avec-reponse', { question: { reponse: '2, chargerIndex' } });
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (action?.action !== 'transmettre') return `transmettre attendu, reçu: ${sortie}`;
  if (action.session !== 'S1' || action.agent !== 'agent-7f3a91' || action.message !== '2, chargerIndex') {
    return `session S1 / agent agent-7f3a91 / message « 2, chargerIndex » attendus, reçu ${JSON.stringify(action)}`;
  }
  if (action.question !== 'plans/P9/S1.question.md') return `chemin du fichier attendu, reçu ${action.question}`;
  const lignes = action.texte.split('\n');
  if (lignes[0] !== 'transmettre — S1') return `première ligne « transmettre — S1 » attendue, reçu ${lignes[0]}`;
  if (!lignes.includes('   > 2, chargerIndex')) return `la réponse doit figurer dans le texte:\n${action.texte}`;
  if (!action.texte.includes('Agent : introuvable')) return `le texte doit dire quoi faire quand SendMessage échoue:\n${action.texte}`;
  return null;
});

cas('P20/T9 transmettre : une réponse sur plusieurs lignes est transmise en entier, et seulement elle', () => {
  const cwd = planQuestion('workflow-pa-question-multiligne-', 'moteur-question-avec-reponse');
  const fichier = join(cwd, 'plans', 'P9', 'S1.question.md');
  writeFileSync(fichier, readFileSync(fichier, 'utf8').replace(/^Réponse : —$/m, 'Réponse : 2, chargerIndex\nEt renomme aussi le test.'));
  const { action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (action?.action !== 'transmettre') return `transmettre attendu, reçu: ${sortie}`;
  if (action.message !== '2, chargerIndex\nEt renomme aussi le test.') return `message attendu sur deux lignes, reçu ${JSON.stringify(action.message)}`;
  return null;
});

cas('P20/T9 transmettre HORS BUDGET : S1 à reprise=2 enquete=1 (budget épuisé) → transmettre, jamais question budget-epuise ; Tentatives : inchangé', () => {
  const cwd = planQuestion('workflow-pa-question-hors-budget-', 'moteur-question-avec-reponse', {
    question: { reponse: '2, chargerIndex' },
    echec: ['Nature : exécution', 'Tentatives : reprise=2 enquete=1', 'Blocage : relancer le build'],
  });
  const chemins = ['S1.echec.md', 'S1.question.md'].map((f) => join(cwd, 'plans', 'P9', f));
  const avant = chemins.map(lireSiExiste);
  const statutAvant = gitSortie(cwd, 'status', '--porcelain');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (action?.action !== 'transmettre') return `transmettre attendu malgré le budget épuisé, reçu: ${sortie}`;
  // Anti-raccourci : le compteur reste celui d'avant — rien n'est lu ni écrit pour un arrêt.
  const apres = chemins.map(lireSiExiste);
  if (apres[0] !== avant[0] || !/^Tentatives : reprise=2 enquete=1$/m.test(apres[0])) return `Tentatives : modifié par le moteur:\n${apres[0]}`;
  if (apres[1] !== avant[1]) return 'S1.question.md modifié par le moteur (lecture seule)';
  if (gitSortie(cwd, 'status', '--porcelain') !== statutAvant) return "l'arbre a changé : le moteur ne doit rien écrire";
  const etat = JSON.parse(lancer(PROCHAINE_ACTION, ['P9', '--etat'], cwd).sortie);
  const s1 = etat.sessions.find((s) => s.session === 'S1');
  if (s1.etat !== 'en-attente' || s1.echec !== null) return `S1 en-attente sans lecture du rapport d'échec attendue, reçu ${JSON.stringify([s1.etat, s1.echec])}`;
  if (action.texte.includes('budget épuisé')) return `le texte de transmettre ne parle pas de budget épuisé:\n${action.texte}`;
  return null;
});

cas('P20/T9 le témoin du budget : sans le fichier .question.md, le même S1 (reprise=2) est bien en question budget-epuise', () => {
  const cwd = planQuestion('workflow-pa-question-temoin-budget-', 'moteur-question-avec-reponse', {
    question: { reponse: '2, chargerIndex' },
    echec: ['Nature : exécution', 'Tentatives : reprise=2 enquete=1', 'Blocage : relancer le build'],
  });
  git(cwd, 'rm', '-q', 'plans/P9/S1.question.md');
  const { action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (action?.action !== 'question' || action.options?.source !== 'budget-epuise') return `question budget-epuise attendue sans le fichier de question, reçu: ${sortie}`;
  return null;
});

cas('P20/T9 un WIP porte le repère Plan: de la tâche : la session reste en attente, jamais « faite » par ses commits de tâche', () => {
  // T1 et T2 portent un repère `Plan:` AVANT la question (WIP commité avec elle) : la question prime.
  const cwd = planQuestion('workflow-pa-question-wip-', 'moteur-question-sans-reponse', { commiterQuestion: false });
  writeFileSync(join(cwd, 'src', 'a.mjs'), 'export const a = 2;\n');
  commitTout(cwd, 'WIP et question de S1\n\nPlan: P9/S1/T2');
  const etat = JSON.parse(lancer(PROCHAINE_ACTION, ['P9', '--etat'], cwd).sortie);
  const s1 = etat.sessions.find((s) => s.session === 'S1');
  if (s1.etat !== 'en-attente') return `S1 attendue en-attente (T1 et T2 commitées par repère, mais la question prime), reçu ${s1.etat}`;
  return null;
});

/** Dépôt où la réponse est écrite et committée (repère `Plan: P9/S1`, sans tâche), puis `apres` s'exécute. */
function planQuestionRepondue(prefixe, apres = null, options = {}) {
  const cwd = planQuestion(prefixe, 'moteur-question-avec-reponse', { question: { reponse: '2, chargerIndex' }, ...options });
  git(cwd, 'commit', '--allow-empty', '-q', '-m', "réponse de l'utilisateur pour S1\n\nPlan: P9/S1");
  if (apres) apres(cwd);
  return cwd;
}

cas("P20/T9 la réponse committée avec le seul repère `Plan: P9/S1` (sans tâche) ne consomme pas la question : transmettre", () => {
  const cwd = planQuestionRepondue('workflow-pa-question-repondue-');
  const { action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (action?.action !== 'transmettre') return `transmettre attendu, reçu: ${sortie}`;
  return null;
});

cas("P20/T9 la session a repris (commit de tâche après la réponse) : la question est consommée, le fichier resté en place (pas de git rm sous les autorisations d'un projet) ne fait plus rendre transmettre", () => {
  const cwd = planQuestionRepondue('workflow-pa-question-consommee-', (d) => {
    writeFileSync(join(d, 'src', 'a.mjs'), 'export const a = 2;\n');
    commitTout(d, 'feat(ops): fois2\n\nPlan: P9/S1/T2');
  });
  if (!existsSync(join(cwd, 'plans', 'P9', 'S1.question.md'))) throw new Error('le fichier de question doit rester en place');
  const etat = JSON.parse(lancer(PROCHAINE_ACTION, ['P9', '--etat'], cwd).sortie);
  const s1 = etat.sessions.find((s) => s.session === 'S1');
  if (s1.etat !== 'faite') return `S1 attendue faite (T1 et T2 commitées, question consommée), reçu ${s1.etat}`;
  const { action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (['transmettre', 'question'].includes(action?.action) && action.options?.source !== 'revue-incomplete') return `ni transmettre ni question d'attente après la reprise, reçu: ${sortie}`;
  return null;
});

cas("P20/T9 la session a repris puis échoué (.echec.md après la réponse) : la question est consommée, le rapport d'échec reprend la main", () => {
  const cwd = planQuestionRepondue('workflow-pa-question-puis-echec-', (d) => {
    writeFileSync(join(d, 'src', 'a.mjs'), 'export const a = 2;\n');
    commitTout(d, 'WIP de S1 après la réponse\n\nPlan: P9/S1/T2');
    ecrireEchec(d, 'S1', ['Nature : exécution', 'Tentatives : reprise=0 enquete=0', 'Blocage : relancer le build']);
  });
  const { action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (action?.action !== 'reprendre' || action.session !== 'S1' || action.question !== undefined) return `reprise d'échec ordinaire attendue, reçu: ${sortie}`;
  return null;
});

cas("P20/T9 réponse écrite mais pas encore committée, un commit de tâche plus ancien dans l'historique : l'attente continue (transmettre)", () => {
  const cwd = planQuestion('workflow-pa-question-reponse-non-commitee-', 'moteur-question-avec-reponse');
  const f = join(cwd, 'plans', 'P9', 'S1.question.md');
  writeFileSync(f, readFileSync(f, 'utf8').replace(/^Réponse : —$/m, 'Réponse : 2, chargerIndex'));
  const { action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (action?.action !== 'transmettre') return `transmettre attendu (réponse non committée), reçu: ${sortie}`;
  return null;
});

cas('P20/T9 avec réponse et `Agent : introuvable` → reprendre à froid, hors budget : le prompt fait lire le fichier et sa réponse', () => {
  const cwd = planQuestion('workflow-pa-question-froid-', 'moteur-question-agent-introuvable', {
    question: { reponse: '2, chargerIndex', agent: 'introuvable' },
    echec: ['Nature : exécution', 'Tentatives : reprise=2 enquete=1', 'Blocage : relancer le build'],
  });
  const chemins = ['S1.echec.md', 'S1.question.md'].map((f) => join(cwd, 'plans', 'P9', f));
  const avant = chemins.map(lireSiExiste);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  // Remédiation Opus : 1 et S1 Opus : une reprise ordinaire rendrait `budget-opus` ; celle-ci reste hors budget.
  if (action?.action !== 'reprendre') return `reprendre attendu (hors budget, ni budget-epuise ni budget-opus), reçu: ${sortie}`;
  if (action.session !== 'S1' || action.modele !== 'Opus' || action.agent?.model !== 'opus' || action.agent?.effort !== 'high') {
    return `S1 sur Opus/high attendue, reçu ${JSON.stringify([action.session, action.modele, action.agent])}`;
  }
  if (action.option !== undefined) return `aucune option d'enquête attendue, reçu ${action.option}`;
  if (action.question !== 'plans/P9/S1.question.md') return `chemin du fichier attendu, reçu ${action.question}`;
  for (const m of ['EXECUTANT.md', 'plans/P9/S1.md', 'plans/P9/S1.question.md', '`Réponse :`', 'VERDICT: PASS|FAIL|QUESTION', 'supprime plans/P9/S1.question.md par un commit']) {
    if (!action.prompt.includes(m)) return `le prompt devait contenir « ${m} »:\n${action.prompt}`;
  }
  if (/reprendre-echec|\.echec\.md/.test(action.prompt)) return `le prompt ne doit pas renvoyer à un rapport d'échec:\n${action.prompt}`;
  if (action.texte.split('\n')[0] !== 'reprendre — S1 (Opus)') return `première ligne attendue « reprendre — S1 (Opus) », reçu ${action.texte.split('\n')[0]}`;
  if (!action.texte.includes('--- prompt ---') || !action.texte.includes('hors budget')) return `le texte doit porter le prompt et « hors budget »:\n${action.texte}`;
  if (action.avertissement && /sans identifiant/.test(action.avertissement)) return `Agent : introuvable n'est pas un identifiant absent:\n${action.avertissement}`;
  // Anti-raccourci : aucun compteur touché.
  if (chemins.map(lireSiExiste).join('\u0000') !== avant.join('\u0000')) return 'un fichier du plan a été modifié par le moteur (lecture seule, compteur compris)';
  return null;
});

// P21/S6 T13 + T14 — le prompt rendu par le moteur dit un geste (attendre la notification), non un paramètre
// disparu de l'outil `Agent`, et interdit les commandes qui demandent une autorisation.
cas('P21/S6/T13 le prompt rendu par le moteur ne contient plus run_in_background : il dit d\'attendre la notification de l\'agent', () => {
  const cwd = planQuestion('workflow-pa-question-froid-s6-', 'moteur-question-agent-introuvable', {
    question: { reponse: '2, chargerIndex', agent: 'introuvable' },
    echec: ['Nature : exécution', 'Tentatives : reprise=2 enquete=1', 'Blocage : relancer le build'],
  });
  const { action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (action?.action !== 'reprendre' || typeof action.prompt !== 'string') return `reprendre avec prompt attendu, reçu: ${sortie}`;
  if (/run_in_background/.test(action.prompt) || /run_in_background/.test(action.texte)) return `run_in_background ne doit plus apparaître:\n${action.prompt}`;
  for (const m of ['attends cette notification', 'ne finis pas ton tour tant qu\'un agent attendu tourne', 'N0 (n0.mjs) s\'exécute au premier plan']) {
    if (!action.prompt.includes(m)) return `le prompt devait contenir « ${m} »:\n${action.prompt}`;
  }
  return null;
});

cas('P21/S6/T14 le prompt rendu par le moteur interdit rm, cd … && et demande les fichiers temporaires au scratchpad', () => {
  const cwd = planQuestion('workflow-pa-question-froid-s6b-', 'moteur-question-agent-introuvable', {
    question: { reponse: '2, chargerIndex', agent: 'introuvable' },
    echec: ['Nature : exécution', 'Tentatives : reprise=2 enquete=1', 'Blocage : relancer le build'],
  });
  const { action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (typeof action?.prompt !== 'string') return `prompt attendu, reçu: ${sortie}`;
  for (const m of ['demande d\'autorisation', 'pas de `rm`', 'pas de `cd … &&`', 'scratchpad']) {
    if (!action.prompt.includes(m)) return `la consigne sans autorisation devait contenir « ${m} »:\n${action.prompt}`;
  }
  return null;
});

cas('P21/S6/T13 plus aucune consigne du plugin ne prescrit run_in_background : seules restent les mentions qui expliquent son absence', () => {
  const trouvees = [];
  const parcourir = (dossier) => {
    for (const nom of readdirSync(dossier)) {
      if (nom === 'node_modules') continue;
      const chemin = join(dossier, nom);
      if (lstatSync(chemin).isDirectory()) { parcourir(chemin); continue; }
      if (!/\.(md|mjs|ts|json)$/.test(nom)) continue;
      readFileSync(chemin, 'utf8').split('\n').forEach((ligne, i) => {
        if (/run_in_background/.test(ligne)) trouvees.push(`${chemin.slice(RACINE.length + 1).replaceAll('\\', '/')}:${i + 1}: ${ligne.trim()}`);
      });
    }
  };
  parcourir(join(RACINE, 'plugin'));
  const prescriptions = trouvees.filter((l) => !/retir|n'a plus|n'ont plus|aucun run_in_background|Ces cas|injecte|posait|\.test\.ts:\d+: await|run_in_background: true\)|toBe|toBeUndefined/.test(l));
  return prescriptions.length > 0 ? `mentions prescriptives restantes:\n${prescriptions.join('\n')}` : null;
});

cas('P21/S6/T14 gabarit de permissions : JSON valide, aucune entrée destructive ni générique (anti-raccourci Bash(*) / Bash(rm:*))', () => {
  let gabarit;
  try { gabarit = JSON.parse(readFileSync(GABARIT_REEL, 'utf8')); } catch (e) { return `gabarit illisible : ${e.message}`; }
  const allow = gabarit.permissions?.allow;
  if (!Array.isArray(allow) || allow.length === 0) return 'permissions.allow absent ou vide';
  const destructifs = allow.filter((e) => /^Bash\((\*|:\*|rm\b|rmdir\b|del\b|mv\b|git push --force|git push -f|git reset|git clean|git checkout|git restore|git branch -D|chmod|chown|sudo|curl|wget|sh\b|bash\b|node:\*|cd:\*)/.test(e) || /--force|--hard|-fd?x?\)/.test(e));
  if (destructifs.length > 0) return `entrées destructives ou trop larges dans l'allow : ${destructifs.join(', ')}`;
  const attendues = ['Bash(git status:*)', 'Bash(git log:*)', 'Bash(git add:*)', 'Bash(git commit:*)', 'Bash(node .claude/workflow/bin/n0.mjs:*)',
    'Bash(node .claude/workflow/bin/incident.mjs:*)', 'Bash(node .claude/workflow/bin/prochaine-action.mjs:*)'];
  const absentes = attendues.filter((e) => !allow.includes(e));
  if (absentes.length > 0) return `commandes d'une session ordinaire absentes de l'allow : ${absentes.join(', ')}`;
  if (new Set(allow).size !== allow.length) return 'doublons dans permissions.allow';
  return null;
});

cas('P20/T9 avec réponse et `Agent : —` (identifiant jamais complété) → reprendre à froid avec un avertissement, jamais un SendMessage sans destinataire', () => {
  const cwd = planQuestion('workflow-pa-question-sans-agent-', 'moteur-question-avec-reponse', { question: { reponse: '1', agent: '—' } });
  const { action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (action?.action !== 'reprendre' || action.question !== 'plans/P9/S1.question.md') return `reprendre à froid attendu, reçu: ${sortie}`;
  if (!/sans identifiant/.test(action.avertissement ?? '')) return `avertissement « sans identifiant » attendu, reçu ${JSON.stringify(action.avertissement)}`;
  if (!action.texte.includes('Avertissement : ')) return `l'avertissement doit figurer dans le texte:\n${action.texte}`;
  return null;
});

cas("P20/T9 session cochée [x] malgré un .question.md oublié → faite : la coche l'emporte, plus de question", () => {
  const cwd = planQuestion('workflow-pa-question-cochee-', 'moteur-question-sans-reponse');
  const chemin = join(cwd, 'plans', 'P9', 'index.md');
  writeFileSync(chemin, readFileSync(chemin, 'utf8').replace(/\r\n/g, '\n').replace(/(\| \[S1\]\(S1\.md\)[^\n]*)\| \[ \] \|/, '$1| [x] 2026-10-15 |'));
  const etat = JSON.parse(lancer(PROCHAINE_ACTION, ['P9', '--etat'], cwd).sortie);
  if (etat.sessions.find((s) => s.session === 'S1').etat !== 'faite') return 'S1 cochée attendue faite';
  return null;
});

cas('P20/T9 arbre : WIP commité + .question.md → la question, pas arbre-sale ; sans le fichier, le même fichier de zone modifié EST arbre-sale', () => {
  const cwd = planQuestion('workflow-pa-question-arbre-', 'moteur-question-sans-reponse');
  writeFileSync(join(cwd, 'src', 'a.mjs'), 'export const a = 3;\n'); // WIP non commité dans la zone de S1
  const avec = lancerJson(['P9', '--json'], cwd);
  if (avec.action?.action !== 'question' || avec.action.options?.source !== 'attente-reponse') return `question attente-reponse attendue (la question prime sur l'arbre), reçu: ${avec.sortie}`;
  git(cwd, 'rm', '-q', 'plans/P9/S1.question.md');
  git(cwd, 'commit', '-q', '-m', 'S1 sans question');
  const sans = lancerJson(['P9', '--json'], cwd);
  if (sans.action?.action !== 'question' || sans.action.options?.source !== 'arbre-sale') return `témoin : question arbre-sale attendue sans le fichier de question, reçu: ${sans.sortie}`;
  return null;
});

cas('P20/T9 arbre : S1.question.md non suivi seul (zone propre) → question en attente, jamais arbre-sale (fichier du plan exclu du contrôle de zone)', () => {
  const cwd = planQuestion('workflow-pa-question-non-suivie-', 'moteur-question-sans-reponse', { commiterQuestion: false });
  const { action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (action?.action !== 'question' || action.options?.source !== 'attente-reponse') return `question attente-reponse attendue, reçu: ${sortie}`;
  return null;
});

// ── `pastille` : lu, ignoré, signalé ─────────────────────────────────────────────────────────────

cas("P20/T9 `pastille` dans la ligne « en clair » d'une session → lancer comme les autres, avec un avertissement (jamais un arrêt)", () => {
  const cwd = planMoteurJetable('workflow-pa-pastille-');
  const chemin = join(cwd, 'plans', 'P9', 'index.md');
  const texte = readFileSync(chemin, 'utf8').replace(/\r\n/g, '\n');
  if (!texte.includes('  - **S1** — fixture.')) throw new Error('fixture moteur-base : ligne en clair de S1 introuvable');
  writeFileSync(chemin, texte.replace('  - **S1** — fixture.', '  - **S1** — écran à valider, pastille : déroulé surveillé.'));
  initEtCommitTout(cwd);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (action?.action !== 'lancer' || action.sessions.map((s) => s.session).join() !== 'S1') return `lancer S1 attendu, reçu: ${sortie}`;
  if (!action.sessions[0].agent) return `S1 lancée avec son appel d'agent attendue, reçu ${JSON.stringify(action.sessions[0])}`;
  if (!/S1 : marque « pastille » héritée, ignorée — lancée en sous-agent/.test(action.avertissement ?? '')) return `avertissement pastille attendu, reçu ${JSON.stringify(action.avertissement)}`;
  if (!action.texte.includes('Avertissement : S1 : marque « pastille » héritée')) return `l'avertissement doit figurer dans le texte:\n${action.texte}`;
  return null;
});

cas('P20/T9 témoin : sans le mot `pastille`, le même plan se lance sans avertissement de marque', () => {
  const cwd = planMoteurJetable('workflow-pa-sans-pastille-');
  initEtCommitTout(cwd);
  const { action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (action?.action !== 'lancer') return `lancer attendu, reçu: ${sortie}`;
  if (/pastille/.test(action.avertissement ?? '')) return `aucun avertissement pastille attendu, reçu ${action.avertissement}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// prochaine-action.mjs --appliquer — P20/S7/T11 : le moteur écrit et committe.
// Chaque cas part d'un dépôt jetable (fixture `moteur-appliquer`), joue l'appel, et vérifie l'état APRÈS :
// le fichier, la ligne, ET le commit (message, repère `Plan:`, fichiers) — une ligne cochée dont personne
// n'a committé l'écriture est exactement l'état qui transformait une interruption en question humaine.
// ════════════════════════════════════════════════════════════════════════════════════════════════

const FICHIER_DE = { S1: 'src/a.mjs', S2: 'src/b.mjs' };
const N0_VERT = { commandes: [{ nom: 'ok', cmd: 'node ok.mjs' }] };
const N0_ROUGE = { commandes: [{ nom: 'ko', cmd: 'node ko.mjs' }] };
const REVUE_DEUX_BLOQUANTS = REVUE_COMPLETE.replace('Bloquant : 0', 'Bloquant : 2');

function commitTache(cwd, ref) {
  const [s, t] = ref.split('/');
  appendFileSync(join(cwd, FICHIER_DE[s]), `// ${ref}\n`);
  git(cwd, 'add', '--', FICHIER_DE[s]);
  git(cwd, 'commit', '-q', '-m', `${s} ${t}\n\nPlan: P9/${s}/${t}`);
}

/** Dépôt jetable du plan `moteur-appliquer` (P9), branche `main`. `taches` : repères `S<k>/T<m>` commités dans l'ordre ;
 * `n0` : `.claude/n0.json` (commité avec le dépôt initial) ; `origin` : dépôt nu local et amont `origin/main`. */
function planAppliquer(prefixe, { taches = [], transformer = null, n0 = null, origin = false } = {}) {
  const cwd = dossierJetable(prefixe);
  cpSync(join(FIXTURES, 'plans', 'moteur-appliquer'), join(cwd, 'plans', 'P9'), { recursive: true });
  if (transformer) {
    const chemin = join(cwd, 'plans', 'P9', 'index.md');
    writeFileSync(chemin, transformer(readFileSync(chemin, 'utf8').replace(/\r\n/g, '\n')));
  }
  mkdirSync(join(cwd, 'src'), { recursive: true });
  for (const f of Object.values(FICHIER_DE)) writeFileSync(join(cwd, f), 'export const x = 1;\n');
  writeFileSync(join(cwd, '.gitignore'), '.claude/n0/\n');
  if (n0) {
    mkdirSync(join(cwd, '.claude'), { recursive: true });
    writeFileSync(join(cwd, '.claude', 'n0.json'), JSON.stringify(n0));
    writeFileSync(join(cwd, 'ok.mjs'), 'process.exit(0);\n');
    writeFileSync(join(cwd, 'ko.mjs'), 'process.exit(1);\n');
  }
  initDepot(cwd);
  commitTout(cwd, 'init');
  git(cwd, 'branch', '-M', 'main');
  let bare = null;
  if (origin) {
    bare = dossierJetable('workflow-pa-origin-');
    git(bare, 'init', '--bare', '-q');
    git(cwd, 'remote', 'add', 'origin', bare);
    git(cwd, 'push', '-q', '-u', 'origin', 'main');
  }
  for (const ref of taches) commitTache(cwd, ref);
  return { cwd, bare };
}

const appliquerJson = (cwd, extra = []) => {
  const r = lancerJson(['P9', '--json', '--appliquer', ...extra], cwd);
  return { ...r, appliques: r.action?.appliques ?? [] };
};
const ligneIndex = (cwd, id) => readFileSync(join(cwd, 'plans', 'P9', 'index.md'), 'utf8').replace(/\r\n/g, '\n').split('\n').find((l) => l.startsWith(`| [${id}]`));
const messageDe = (cwd, rev = 'HEAD') => gitSortie(cwd, 'log', '-1', '--format=%B', rev).replace(/\r\n/g, '\n').trim();
const fichiersDe = (cwd, rev = 'HEAD') => gitSortie(cwd, 'show', '--name-only', '--format=', rev).split('\n').map((l) => l.trim()).filter(Boolean);
const sujetsDepuis = (cwd, base) => gitSortie(cwd, 'log', '--format=%s', `${base}..HEAD`).split('\n').filter(Boolean);
const depotPropre = (cwd) => gitSortie(cwd, 'status', '--porcelain', '--untracked-files=all') === '';
const sansRebase = (cwd) => !existsSync(join(cwd, '.git', 'rebase-merge')) && !existsSync(join(cwd, '.git', 'rebase-apply'));
const SANS_DATE = '\\d{4}-\\d{2}-\\d{2}';

cas('T11 sans --appliquer : lecture seule — HEAD, statut et index identiques, même sur un état qui appelle des gestes (témoin : --appliquer, lui, écrit)', () => {
  const { cwd } = planAppliquer('workflow-pa-app-lecture-', { taches: ['S1/T1', 'S1/T2'] });
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), REVUE_COMPLETE);
  const avant = { head: gitSortie(cwd, 'rev-parse', 'HEAD'), statut: gitSortie(cwd, 'status', '--porcelain', '--untracked-files=all'), index: ligneIndex(cwd, 'S1') };
  for (const args of [['P9'], ['P9', '--json'], ['P9', '--etat']]) {
    const r = lancer(PROCHAINE_ACTION, args, cwd);
    if (r.code !== 0) return `code ${r.code} attendu 0 (${args.join(' ')}): ${r.sortie}`;
    if (/^appliqué — /m.test(r.sortie)) return `aucune ligne « appliqué — » attendue sans --appliquer (${args.join(' ')})`;
  }
  const apres = { head: gitSortie(cwd, 'rev-parse', 'HEAD'), statut: gitSortie(cwd, 'status', '--porcelain', '--untracked-files=all'), index: ligneIndex(cwd, 'S1') };
  if (JSON.stringify(avant) !== JSON.stringify(apres)) return `l'arbre a changé sans --appliquer : ${JSON.stringify(avant)} → ${JSON.stringify(apres)}`;
  if (!avant.statut.includes('S1.revue.md')) return 'la revue devait rester non suivie';
  const { action, sortie } = appliquerJson(cwd);
  if (!action) return `--appliquer devait rendre une action: ${sortie}`;
  if (gitSortie(cwd, 'rev-parse', 'HEAD') === avant.head) return "témoin : --appliquer devait committer (la revue et la coche) — sans cela le cas ne prouve rien";
  return null;
});

cas('T11 options sans --appliquer, verdict ou option inconnus → code 2, jamais ignorés en silence', () => {
  const { cwd } = planAppliquer('workflow-pa-app-usage-');
  const a = lancer(PROCHAINE_ACTION, ['P9', '--valider-vague', '1'], cwd);
  if (a.code !== 2 || !/demandent --appliquer/.test(a.sortie)) return `code 2 « demandent --appliquer » attendu, reçu ${a.code}: ${a.sortie}`;
  const b = lancer(PROCHAINE_ACTION, ['P9', '--appliquer', '--premisse', 'PEUT-ETRE', 'preuve'], cwd);
  if (b.code !== 2 || !/verdict "PEUT-ETRE" inconnu/.test(b.sortie)) return `code 2 « verdict inconnu » attendu, reçu ${b.code}: ${b.sortie}`;
  const c = lancer(PROCHAINE_ACTION, ['P9', '--appliquer', '--interruption', 'S1'], cwd);
  if (c.code !== 2 || !/vont ensemble/.test(c.sortie)) return `code 2 « vont ensemble » attendu, reçu ${c.code}: ${c.sortie}`;
  return null;
});

// ── Cocher `[x]` ────────────────────────────────────────────────────────────────────────────────────

cas('T11 geste cocher : tâches commitées → `[x] <date>` ET un commit `plan(P9): S1 faite` (repère Plan: P9/S1, index.md seul), arbre propre, puis relire', () => {
  const { cwd } = planAppliquer('workflow-pa-app-cocher-', { taches: ['S1/T1', 'S1/T2'] });
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const { code, action, appliques, sortie } = appliquerJson(cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!new RegExp(`\\| \\[x\\] ${SANS_DATE} \\|`).test(ligneIndex(cwd, 'S1'))) return `S1 devait être cochée avec sa date: ${ligneIndex(cwd, 'S1')}`;
  if (!ligneIndex(cwd, 'S2').includes('| [ ] |')) return `S2 ne devait pas être touchée: ${ligneIndex(cwd, 'S2')}`;
  if (messageDe(cwd) !== 'plan(P9): S1 faite\n\nPlan: P9/S1') return `message de commit inattendu: ${JSON.stringify(messageDe(cwd))}`;
  if (fichiersDe(cwd).join() !== 'plans/P9/index.md') return `le commit ne doit contenir que l'index: ${fichiersDe(cwd)}`;
  if (sujetsDepuis(cwd, avant).length !== 1) return `un seul commit attendu, reçu ${sujetsDepuis(cwd, avant)}`;
  if (!depotPropre(cwd)) return `arbre sale après l'appel: ${gitSortie(cwd, 'status', '--porcelain')}`;
  if (action?.action !== 'relire') return `relire attendu (S1 faite, revue absente), reçu: ${sortie}`;
  if (!appliques.some((l) => /^S1 cochée \[x\]/.test(l))) return `journal sans « S1 cochée »: ${JSON.stringify(appliques)}`;
  return null;
});

cas('T11 sortie texte : les lignes `appliqué — …` ouvrent la sortie, la première ligne qui n\'en est pas une est celle de l\'action', () => {
  const { cwd } = planAppliquer('workflow-pa-app-texte-', { taches: ['S1/T1', 'S1/T2'] });
  const { code, sortie } = lancer(PROCHAINE_ACTION, ['P9', '--appliquer'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const lignes = sortie.split('\n');
  if (!lignes[0].startsWith('appliqué — S1 cochée [x]')) return `première ligne « appliqué — S1 cochée » attendue, reçu: ${lignes[0]}`;
  const premiereAction = lignes.find((l) => l.trim() !== '' && !l.startsWith('appliqué — '));
  if (premiereAction !== 'relire — vague 1 : S1') return `première ligne de l'action attendue « relire — vague 1 : S1 », reçu: ${premiereAction}`;
  return null;
});

cas('T11 geste cocher refusé : preuve N0 requise et absente → pas de coche (`valider-n0` d\'abord) ; mode lecture : rien n\'est fabriqué', () => {
  const { cwd } = planAppliquer('workflow-pa-app-cocher-sans-preuve-', {
    taches: ['S1/T1', 'S1/T2'], n0: N0_ROUGE, transformer: (t) => t.replace('Preuve N0 : non requise', 'Preuve N0 : requise'),
  });
  const { action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (action?.action !== 'valider-n0') return `valider-n0 attendu sans preuve, reçu: ${sortie}`;
  if (!ligneIndex(cwd, 'S1').includes('| [ ] |')) return 'la lecture seule ne devait rien cocher';
  return null;
});

// ── valider-n0 ─────────────────────────────────────────────────────────────────────────────────────

cas('T11 geste valider-n0 vert : N0 --session joué par le moteur, preuve committée (`test(P9): preuve N0 de S1`, Plan: P9/S1), vérifiée, PUIS la coche', () => {
  const { cwd } = planAppliquer('workflow-pa-app-n0-vert-', {
    taches: ['S1/T1', 'S1/T2'], n0: N0_VERT, transformer: (t) => t.replace('Preuve N0 : non requise', 'Preuve N0 : requise'),
  });
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const { code, action, appliques, sortie } = appliquerJson(cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const sujets = sujetsDepuis(cwd, avant).reverse();
  if (sujets.join(' | ') !== 'test(P9): preuve N0 de S1 | plan(P9): S1 faite') return `commits attendus « preuve » puis « coche », reçu: ${sujets.join(' | ')}`;
  const preuve = gitSortie(cwd, 'log', '--format=%H', '-1', '--', 'plans/P9/S1.n0.json');
  if (messageDe(cwd, preuve) !== 'test(P9): preuve N0 de S1\n\nPlan: P9/S1') return `message de la preuve inattendu: ${JSON.stringify(messageDe(cwd, preuve))}`;
  if (fichiersDe(cwd, preuve).join() !== 'plans/P9/S1.n0.json') return `le commit de preuve ne doit contenir que la preuve: ${fichiersDe(cwd, preuve)}`;
  const v = verifierPreuve(cwd, 'P9/S1');
  if (v.ok !== true) return `preuve devait être valide, reçu ${JSON.stringify(v)}`;
  if (!new RegExp(`\\| \\[x\\] ${SANS_DATE} \\|`).test(ligneIndex(cwd, 'S1'))) return `S1 devait être cochée: ${ligneIndex(cwd, 'S1')}`;
  if (!depotPropre(cwd)) return `arbre sale: ${gitSortie(cwd, 'status', '--porcelain')}`;
  if (action?.action !== 'relire') return `relire attendu, reçu: ${sortie}`;
  if (!appliques.some((l) => /^N0 de S1 vert/.test(l))) return `journal sans « N0 de S1 vert »: ${JSON.stringify(appliques)}`;
  return null;
});

cas('T11 geste valider-n0 rouge : action rendue avec le motif, AUCUNE preuve committée ni laissée sur le disque, aucune coche', () => {
  const { cwd } = planAppliquer('workflow-pa-app-n0-rouge-', {
    taches: ['S1/T1', 'S1/T2'], n0: N0_ROUGE, transformer: (t) => t.replace('Preuve N0 : non requise', 'Preuve N0 : requise'),
  });
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const { code, action, sortie } = appliquerJson(cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (action?.action !== 'valider-n0') return `valider-n0 attendu (N0 rouge), reçu: ${sortie}`;
  if (!/N0 rouge \(code 1\)/.test(action.avertissement ?? '')) return `avertissement « N0 rouge (code 1) » attendu, reçu ${JSON.stringify(action.avertissement)}`;
  if (!action.texte.includes('Avertissement : N0 rouge')) return `l'avertissement doit figurer dans le texte:\n${action.texte}`;
  if (existsSync(join(cwd, 'plans', 'P9', 'S1.n0.json'))) return 'une preuve en échec a été laissée sur le disque';
  if (gitSortie(cwd, 'rev-parse', 'HEAD') !== avant) return `aucun commit attendu, reçu ${sujetsDepuis(cwd, avant)}`;
  if (!ligneIndex(cwd, 'S1').includes('| [ ] |')) return `S1 ne devait pas être cochée: ${ligneIndex(cwd, 'S1')}`;
  return null;
});

// ── Revues ─────────────────────────────────────────────────────────────────────────────────────────

cas('T11 geste revue : `.revue.md` déposée non commitée → `revue(P9): S1 relue, 0 bloquant(s)` (Plan: P9/S1, ce fichier seul), puis coche, puis lancer S2', () => {
  const { cwd } = planAppliquer('workflow-pa-app-revue-', { taches: ['S1/T1', 'S1/T2'] });
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), REVUE_COMPLETE);
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const { code, action, sortie } = appliquerJson(cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const sujets = sujetsDepuis(cwd, avant).reverse();
  if (sujets.join(' | ') !== 'revue(P9): S1 relue, 0 bloquant(s) | plan(P9): S1 faite') return `commits attendus « revue » puis « coche », reçu: ${sujets.join(' | ')}`;
  const commitRevue = gitSortie(cwd, 'log', '--format=%H', '-1', '--', 'plans/P9/S1.revue.md');
  if (messageDe(cwd, commitRevue) !== 'revue(P9): S1 relue, 0 bloquant(s)\n\nPlan: P9/S1') return `message de revue inattendu: ${JSON.stringify(messageDe(cwd, commitRevue))}`;
  if (fichiersDe(cwd, commitRevue).join() !== 'plans/P9/S1.revue.md') return `le commit de revue ne doit contenir que la revue: ${fichiersDe(cwd, commitRevue)}`;
  if (!depotPropre(cwd)) return `arbre sale: ${gitSortie(cwd, 'status', '--porcelain')}`;
  if (action?.action !== 'lancer' || action.sessions.map((s) => s.session).join() !== 'S2') return `lancer S2 attendu, reçu: ${sortie}`;
  return null;
});

cas('T11 geste `[x]!` : revue à 2 bloquants → commit de revue « 2 bloquant(s) », puis `[x]!` committé (date conservée), le reste de la ligne intact', () => {
  const { cwd } = planAppliquer('workflow-pa-app-bloquant-', { taches: ['S1/T1', 'S1/T2'] });
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), REVUE_DEUX_BLOQUANTS);
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const { code, sortie } = appliquerJson(cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const sujets = sujetsDepuis(cwd, avant).reverse();
  if (sujets.join(' | ') !== 'revue(P9): S1 relue, 2 bloquant(s) | plan(P9): S1 faite | plan(P9): S1 passe à [x]! (revue : 2 bloquant(s))') return `trois commits attendus, reçu: ${sujets.join(' | ')}`;
  if (!new RegExp(`\\| \\[x\\]! ${SANS_DATE} \\|`).test(ligneIndex(cwd, 'S1'))) return `S1 devait porter « [x]! <date> »: ${ligneIndex(cwd, 'S1')}`;
  if (messageDe(cwd) !== 'plan(P9): S1 passe à [x]! (revue : 2 bloquant(s))\n\nPlan: P9/S1') return `message inattendu: ${JSON.stringify(messageDe(cwd))}`;
  if (fichiersDe(cwd).join() !== 'plans/P9/index.md') return `le commit ne doit contenir que l'index: ${fichiersDe(cwd)}`;
  if (!depotPropre(cwd)) return `arbre sale: ${gitSortie(cwd, 'status', '--porcelain')}`;
  // Anti-régression : une revue RANGÉE (supprimée par un commit) à bloquants ne remet pas `[x]!` après le versement.
  git(cwd, 'rm', '-q', 'plans/P9/S1.revue.md');
  writeFileSync(join(cwd, 'plans', 'P9', 'index.md'), readFileSync(join(cwd, 'plans', 'P9', 'index.md'), 'utf8').replace('[x]!', '[x]'));
  git(cwd, 'add', 'plans/P9/index.md');
  git(cwd, 'commit', '-q', '-m', 'versement de la revue de S1');
  const apres = appliquerJson(cwd);
  if (/\[x\]!/.test(ligneIndex(cwd, 'S1'))) return `une revue rangée ne doit pas rouvrir « [x]! »: ${ligneIndex(cwd, 'S1')} (${apres.sortie})`;
  return null;
});

// ── Prélude : reprise des écritures laissées par un appel interrompu ──────────────────────────────────

cas('T11 prélude : `[x]` écrit sans commit (appel interrompu) → commit de reprise, arbre propre, jamais une question', () => {
  const { cwd } = planAppliquer('workflow-pa-app-reprise-', { taches: ['S1/T1', 'S1/T2'] });
  const chemin = join(cwd, 'plans', 'P9', 'index.md');
  writeFileSync(chemin, readFileSync(chemin, 'utf8').replace(/(\| \[S1\][^\n]*)\| \[ \] \|/, '$1| [x] 2026-10-15 |'));
  if (!gitSortie(cwd, 'status', '--porcelain').includes('index.md')) return "l'index devait être modifié et non commité";
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const { code, action, sortie } = appliquerJson(cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const sujets = sujetsDepuis(cwd, avant);
  if (sujets.join(' | ') !== 'chore(P9): écritures du moteur reprises après interruption') return `un seul commit de reprise attendu, reçu: ${sujets.join(' | ')}`;
  if (messageDe(cwd) !== 'chore(P9): écritures du moteur reprises après interruption\n\nPlan: P9') return `message inattendu: ${JSON.stringify(messageDe(cwd))}`;
  if (fichiersDe(cwd).join() !== 'plans/P9/index.md') return `le commit ne doit contenir que l'index: ${fichiersDe(cwd)}`;
  if (!depotPropre(cwd)) return `arbre sale: ${gitSortie(cwd, 'status', '--porcelain')}`;
  if (!/^écritures en attente reprises/.test(action?.appliques?.[0] ?? '')) return `journal sans la reprise: ${JSON.stringify(action?.appliques)}`;
  if (action?.action === 'question') return `aucune question attendue, reçu: ${sortie}`;
  return null;
});

cas('T11 prélude : une écriture ou un commit qui échoue (hook pre-commit) → question `ecriture-echec` ; le hook levé, l\'appel suivant reprend l\'écriture non commitée', () => {
  const { cwd } = planAppliquer('workflow-pa-app-hook-', { taches: ['S1/T1', 'S1/T2'] });
  const hook = join(cwd, '.git', 'hooks', 'pre-commit');
  mkdirSync(dirname(hook), { recursive: true });
  writeFileSync(hook, '#!/bin/sh\necho "refus du hook de test" >&2\nexit 1\n');
  chmodSync(hook, 0o755);
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const premier = appliquerJson(cwd);
  const v = verifierQuestion(premier, {
    source: 'ecriture-echec', entete: 'P9', question: 'Une écriture du moteur a échoué (git commit) : que fait-on ?',
    options: [], reste: 'rien', contient: ['refus du hook de test', 'Régler la cause'],
  });
  if (v) return v;
  if (gitSortie(cwd, 'rev-parse', 'HEAD') !== avant) return 'aucun commit ne devait aboutir sous un hook qui refuse';
  rmSync(hook);
  const second = appliquerJson(cwd);
  const sujets = sujetsDepuis(cwd, avant).reverse();
  if (sujets[0] !== 'chore(P9): écritures du moteur reprises après interruption') return `la reprise de l'écriture non commitée est attendue en premier, reçu: ${sujets.join(' | ')} (${second.sortie})`;
  if (!depotPropre(cwd)) return `arbre sale après la reprise: ${gitSortie(cwd, 'status', '--porcelain')}`;
  if (second.action?.action !== 'relire') return `relire attendu une fois le hook levé, reçu: ${second.sortie}`;
  return null;
});

// ── Enchaînement borné ────────────────────────────────────────────────────────────────────────────

cas('T11 enchaînement : borne atteinte → question `boucle-appliquer` (jamais une boucle infinie), les gestes déjà faits restent commités ; sans borne, la suite aboutit', () => {
  const { cwd } = planAppliquer('workflow-pa-app-borne-', { taches: ['S1/T1', 'S1/T2', 'S2/T3'] });
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const r = appliquerJson(cwd, ['--tours-max', '1']);
  const v = verifierQuestion(r, {
    source: 'boucle-appliquer', entete: 'P9',
    question: 'Le moteur a enchaîné 1 gestes sans atteindre une action pour un agent ou pour toi : que fait-on ?',
    options: [
      "1. Relancer le moteur (`--appliquer`) : chaque appel repart de l'état du disque — débloque le plan si la cause était passagère",
      "2. Lire l'état (`prochaine-action.mjs P<n> --etat`) et déposer un incident du workflow (§9b, nature `orchestration`) si le moteur tourne en rond — débloque le plan une fois le défaut corrigé",
    ],
    reste: 'rien',
  });
  if (v) return v;
  if (sujetsDepuis(cwd, avant).length !== 1) return `un seul geste avant la borne attendu, reçu: ${sujetsDepuis(cwd, avant)}`;
  const suite = appliquerJson(cwd);
  if (suite.action?.action === 'question') return `sans borne, la suite devait aboutir: ${suite.sortie}`;
  if (sujetsDepuis(cwd, avant).length !== 2) return `deux gestes en tout attendus (S1 puis S2 cochées), reçu: ${sujetsDepuis(cwd, avant)}`;
  return null;
});

// ── pousser ────────────────────────────────────────────────────────────────────────────────────────

cas('T11 geste pousser : commits locaux → `git pull --rebase` puis `git push` ; origin/main égale HEAD ; relire ensuite', () => {
  const { cwd, bare } = planAppliquer('workflow-pa-app-pousser-', { taches: ['S1/T1', 'S1/T2'], origin: true });
  if (gitSortie(cwd, 'rev-parse', 'HEAD') === gitSortie(bare, 'rev-parse', 'main')) return "le témoin demande des commits non poussés avant l'appel";
  const { code, action, appliques, sortie } = appliquerJson(cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (gitSortie(cwd, 'rev-parse', 'HEAD') !== gitSortie(bare, 'rev-parse', 'main')) return `origin/main devait égaler HEAD (la coche comprise): ${sortie}`;
  if (!appliques.some((l) => /^poussé/.test(l))) return `journal sans « poussé »: ${JSON.stringify(appliques)}`;
  if (action?.action !== 'relire') return `relire attendu, reçu: ${sortie}`;
  return null;
});

cas('T11 geste pousser : conflit au pull --rebase → `rebase --abort`, question `rebase` (abandonné), aucun rebase en cours, commits locaux intacts', () => {
  const { cwd, bare } = planAppliquer('workflow-pa-app-conflit-', { taches: ['S1/T1', 'S1/T2'], origin: true });
  const distant = dossierJetable('workflow-pa-app-distant-');
  git(distant, 'clone', '-q', '-b', 'main', bare, '.');
  git(distant, 'config', 'user.email', 'distant@local');
  git(distant, 'config', 'user.name', 'Distant');
  appendFileSync(join(distant, 'src', 'a.mjs'), '// distant\n');
  git(distant, 'add', '-A');
  git(distant, 'commit', '-q', '-m', 'distant');
  git(distant, 'push', '-q');
  const r = appliquerJson(cwd);
  const v = verifierQuestion(r, {
    source: 'rebase', entete: 'P9',
    question: 'Le rebase de tes commits sur ceux du dépôt distant a rencontré un conflit et a été abandonné : que fait-on ?',
    options: ['1. Réconcilier à la main (`git pull --rebase`, régler les conflits, `git rebase --continue`), puis relancer — débloque le plan'],
    reste: 'rien',
  });
  if (v) return v;
  if (!/conflit et a été abandonné \(git rebase --abort\)/.test(r.action.motif)) return `motif « conflit … abandonné » attendu, reçu: ${r.action.motif}`;
  if (!sansRebase(cwd)) return 'un rebase est resté en cours : `rebase --abort` n\'a pas été joué';
  const sujets = gitSortie(cwd, 'log', '--format=%s').split('\n');
  if (!sujets.includes('S1 T1') || !sujets.includes('S1 T2')) return `les commits locaux devaient rester: ${sujets}`;
  if (sujets.includes('distant')) return 'le commit distant ne devait pas être intégré (rebase abandonné)';
  if (gitSortie(cwd, 'status', '--porcelain', '--untracked-files=no') !== '') return `arbre sale après l'abandon: ${gitSortie(cwd, 'status', '--porcelain')}`;
  return null;
});

// ── Remédiation Opus ──────────────────────────────────────────────────────────────────────────────

const enOpus = (t) => t.replaceAll('| Sonnet |', '| Opus |');
const echecExecution = ['Nature : exécution', 'Tentatives : reprise=0 enquete=0', 'Blocage : réécrire la gate de S1'];

cas('T11 Remédiation Opus : reprise Opus rendue → ligne CRÉÉE à 1 sous les en-têtes et commit `remédiation Opus n°1 (S1)` ; rappel : même action, compteur et HEAD inchangés', () => {
  const { cwd } = planAppliquer('workflow-pa-app-opus-', { transformer: enOpus });
  ecrireEchec(cwd, 'S1', echecExecution);
  commitTout(cwd, 'S1 en échec');
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const un = appliquerJson(cwd);
  if (un.action?.action !== 'reprendre' || un.action.modele !== 'Opus') return `reprendre Opus attendu, reçu: ${un.sortie}`;
  const texte = readFileSync(join(cwd, 'plans', 'P9', 'index.md'), 'utf8').replace(/\r\n/g, '\n');
  if (!/^Preuve N0 : non requise\nRemédiation Opus : 1$/m.test(texte)) return `ligne « Remédiation Opus : 1 » attendue sous « Preuve N0 », reçu:\n${texte.split('\n').slice(0, 12).join('\n')}`;
  if (messageDe(cwd) !== 'plan(P9): remédiation Opus n°1 (S1)\n\nPlan: P9/S1') return `message inattendu: ${JSON.stringify(messageDe(cwd))}`;
  if (fichiersDe(cwd).join() !== 'plans/P9/index.md') return `le commit ne doit contenir que l'index: ${fichiersDe(cwd)}`;
  if (sujetsDepuis(cwd, avant).length !== 1) return `un seul commit attendu: ${sujetsDepuis(cwd, avant)}`;
  const head = gitSortie(cwd, 'rev-parse', 'HEAD');
  const deux = appliquerJson(cwd);
  if (deux.action?.action !== 'reprendre' || deux.action.modele !== 'Opus') return `la même passe doit être rendue au rappel (jamais budget-opus), reçu: ${deux.sortie}`;
  if (gitSortie(cwd, 'rev-parse', 'HEAD') !== head) return 'aucun commit de plus au rappel : la passe est déjà consignée';
  if (/Remédiation Opus : [2-9]/.test(readFileSync(join(cwd, 'plans', 'P9', 'index.md'), 'utf8'))) return 'le compteur ne doit pas être incrémenté deux fois pour la même passe';
  // La passe a eu lieu et a échoué : le rapport change → une 2e passe Opus est refusée (budget-opus).
  ecrireEchec(cwd, 'S1', ['Nature : exécution', 'Tentatives : reprise=1 enquete=0', 'Blocage : réécrire la gate de S1']);
  commitTout(cwd, 'S1 : la reprise Opus a échoué');
  const trois = appliquerJson(cwd);
  if (trois.action?.action !== 'question' || trois.action.options?.source !== 'budget-opus') return `question budget-opus attendue après une passe consommée, reçu: ${trois.sortie}`;
  return null;
});

cas('T11 Remédiation Opus : ligne existante `0` → INCRÉMENTÉE à 1 ; une session Sonnet n\'y touche pas', () => {
  const { cwd } = planAppliquer('workflow-pa-app-opus-incr-', {
    transformer: (t) => enOpus(t).replace('Preuve N0 : non requise', 'Preuve N0 : non requise\nRemédiation Opus : 0'),
  });
  ecrireEchec(cwd, 'S1', echecExecution);
  commitTout(cwd, 'S1 en échec');
  const r = appliquerJson(cwd);
  if (r.action?.action !== 'reprendre') return `reprendre attendu, reçu: ${r.sortie}`;
  const texte = readFileSync(join(cwd, 'plans', 'P9', 'index.md'), 'utf8');
  if ((texte.match(/^Remédiation Opus/gm) ?? []).length !== 1 || !/^Remédiation Opus : 1\s*$/m.test(texte)) return `une seule ligne « Remédiation Opus : 1 » attendue, reçu:\n${texte.split('\n').slice(0, 8).join('\n')}`;
  const sonnet = planAppliquer('workflow-pa-app-opus-sonnet-');
  ecrireEchec(sonnet.cwd, 'S1', echecExecution);
  commitTout(sonnet.cwd, 'S1 en échec');
  const avant = gitSortie(sonnet.cwd, 'rev-parse', 'HEAD');
  const s = appliquerJson(sonnet.cwd);
  if (s.action?.action !== 'reprendre' || s.action.modele !== 'Sonnet') return `reprendre Sonnet attendu, reçu: ${s.sortie}`;
  if (gitSortie(sonnet.cwd, 'rev-parse', 'HEAD') !== avant || /Remédiation Opus/.test(readFileSync(join(sonnet.cwd, 'plans', 'P9', 'index.md'), 'utf8'))) return 'aucune passe Opus : ni commit ni ligne Remédiation Opus attendus';
  return null;
});

// ── Prémisse, interruption, validation de vague ───────────────────────────────────────────────────

cas('T11 --premisse : la ligne `Premisse :` est écrite (et committée) dans le rapport en attente de vérification, puis le moteur traite la session en `exécution`', () => {
  const { cwd } = planAppliquer('workflow-pa-app-premisse-');
  ecrireEchec(cwd, 'S1', ['Nature : prémisse', 'Tentatives : reprise=0 enquete=0', 'Blocage : la fonction ne renvoie jamais null']);
  commitTout(cwd, 'S1 en échec de prémisse');
  const temoin = lancerJson(['P9', '--json'], cwd);
  if (temoin.action?.action !== 'verifier-premisse') return `témoin : verifier-premisse attendu, reçu: ${temoin.sortie}`;
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const r = appliquerJson(cwd, ['--premisse', 'REFUTEE', 'la fonction renvoie null ligne 12']);
  if (r.code !== 0) return `code ${r.code} attendu 0, sortie: ${r.sortie}`;
  const rapport = readFileSync(join(cwd, 'plans', 'P9', 'S1.echec.md'), 'utf8').replace(/\r\n/g, '\n');
  if (!rapport.endsWith('Premisse : refutee · la fonction renvoie null ligne 12\n')) return `ligne Premisse attendue en fin de rapport, reçu:\n${rapport}`;
  if (messageDe(cwd) !== 'chore(P9): S1 prémisse refutee écrite au rapport\n\nPlan: P9/S1') return `message inattendu: ${JSON.stringify(messageDe(cwd))}`;
  if (fichiersDe(cwd).join() !== 'plans/P9/S1.echec.md') return `le commit ne doit contenir que le rapport: ${fichiersDe(cwd)}`;
  if (sujetsDepuis(cwd, avant).length !== 1 || !depotPropre(cwd)) return `un commit et un arbre propre attendus: ${sujetsDepuis(cwd, avant)}`;
  if (r.action?.action !== 'reprendre' || r.action.session !== 'S1') return `reprendre S1 (prémisse réfutée → exécution) attendu, reçu: ${r.sortie}`;
  // Sans vérification en attente, l'option est signalée, jamais écrite.
  const { cwd: autre } = planAppliquer('workflow-pa-app-premisse-vide-');
  const v = appliquerJson(autre, ['--premisse', 'CONFIRMEE', 'x']);
  if (!/`--premisse` ignoré/.test(v.action?.avertissement ?? '')) return `avertissement « --premisse ignoré » attendu, reçu ${JSON.stringify(v.action?.avertissement)}`;
  return null;
});

cas('T11 --interruption : `.echec.md` de nature interruption (agent, tâche en cours), commité seul ; Tentatives recopiées si le rapport existait ; le moteur rend relancer-interrompue', () => {
  const { cwd } = planAppliquer('workflow-pa-app-interruption-', { taches: ['S1/T1'] });
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const r = appliquerJson(cwd, ['--interruption', 'S1', '--agent', 'a1b2c3d4']);
  if (r.code !== 0) return `code ${r.code} attendu 0, sortie: ${r.sortie}`;
  const rapport = readFileSync(join(cwd, 'plans', 'P9', 'S1.echec.md'), 'utf8').replace(/\r\n/g, '\n');
  for (const l of ['Nature : interruption', 'Tentatives : reprise=0 enquete=0', 'Blocage : coupure par quota pendant T2', 'Agent : a1b2c3d4']) {
    if (!rapport.split('\n').includes(l)) return `ligne « ${l} » absente du rapport:\n${rapport}`;
  }
  if (messageDe(cwd) !== 'chore(P9): S1 coupée par un quota, interruption consignée\n\nPlan: P9/S1') return `message inattendu: ${JSON.stringify(messageDe(cwd))}`;
  if (fichiersDe(cwd).join() !== 'plans/P9/S1.echec.md') return `le commit ne doit contenir que le rapport: ${fichiersDe(cwd)}`;
  if (sujetsDepuis(cwd, avant).length !== 1 || !depotPropre(cwd)) return `un commit et un arbre propre attendus: ${sujetsDepuis(cwd, avant)}`;
  if (r.action?.action !== 'relancer-interrompue' || r.action.session !== 'S1') return `relancer-interrompue S1 attendu, reçu: ${r.sortie}`;
  // Un rapport existant : ses compteurs sont recopiés.
  const b = planAppliquer('workflow-pa-app-interruption-tentatives-', { taches: ['S1/T1'] });
  ecrireEchec(b.cwd, 'S1', ['Nature : exécution', 'Tentatives : reprise=1 enquete=1', 'Blocage : x']);
  commitTout(b.cwd, 'S1 en échec');
  appliquerJson(b.cwd, ['--interruption', 'S1', '--agent', 'zzz']);
  if (!readFileSync(join(b.cwd, 'plans', 'P9', 'S1.echec.md'), 'utf8').includes('Tentatives : reprise=1 enquete=1')) return 'Tentatives : reprise=1 enquete=1 devait être recopiée du rapport existant';
  return null;
});

cas('T11 --valider-vague : `· validée` dans l\'en-tête de la vague, commit `vague 1 validée` ; sans l\'option, validation-humaine reste rendue ; vague déjà validée : aucune écriture', () => {
  const { cwd } = planAppliquer('workflow-pa-app-validee-', {
    taches: ['S1/T1', 'S1/T2'], transformer: (t) => t.replace('- **Vague 1** :', '- **Vague 1 — validation-humaine** :'),
  });
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), REVUE_COMPLETE);
  const sans = appliquerJson(cwd);
  if (sans.action?.action !== 'validation-humaine' || sans.action.vague !== 1) return `validation-humaine vague 1 attendu, reçu: ${sans.sortie}`;
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const r = appliquerJson(cwd, ['--valider-vague', '1']);
  if (!/^- \*\*Vague 1 — validation-humaine · validée\*\* :/m.test(readFileSync(join(cwd, 'plans', 'P9', 'index.md'), 'utf8').replace(/\r\n/g, '\n'))) return `en-tête « validation-humaine · validée » attendu, reçu:\n${readFileSync(join(cwd, 'plans', 'P9', 'index.md'), 'utf8')}`;
  if (messageDe(cwd) !== 'plan(P9): vague 1 validée\n\nPlan: P9') return `message inattendu: ${JSON.stringify(messageDe(cwd))}`;
  if (fichiersDe(cwd).join() !== 'plans/P9/index.md') return `le commit ne doit contenir que l'index: ${fichiersDe(cwd)}`;
  if (r.action?.action !== 'lancer' || r.action.sessions[0]?.session !== 'S2') return `lancer S2 attendu après la validation, reçu: ${r.sortie}`;
  const head = gitSortie(cwd, 'rev-parse', 'HEAD');
  const encore = appliquerJson(cwd, ['--valider-vague', '1']);
  if (gitSortie(cwd, 'rev-parse', 'HEAD') !== head || !encore.appliques.some((l) => /déjà validée/.test(l))) return `vague déjà validée : aucune écriture, « déjà validée » au journal, reçu ${JSON.stringify(encore.appliques)}`;
  if (sujetsDepuis(cwd, avant).length < 1) return 'un commit de validation attendu';
  return null;
});

// ── Rapport d'échec et question consommés ─────────────────────────────────────────────────────────

cas("0.72.0 rapport d'échec commité APRÈS la coche (N0 rouge rejoué après la collecte) → conservé, la session repasse en échec et se reprend (nova-os, atelier-crochet, S&C)", () => {
  const { cwd } = planAppliquer('workflow-pa-app-echec-apres-coche-', {
    taches: ['S1/T1', 'S1/T2'],
    transformer: (t) => t.replace(/(\| \[S1\][^\n]*)\| \[ \] \|/, '$1| [x] 2026-12-14 |'),
  });
  ecrireEchec(cwd, 'S1', ['Nature : exécution', 'Tentatives : reprise=0 enquete=0', 'Blocage : N0 rouge — typecheck']);
  commitTout(cwd, 'S1 : N0 rouge après collecte');
  const r = appliquerJson(cwd);
  if (!existsSync(join(cwd, 'plans', 'P9', 'S1.echec.md'))) return `le rapport réclamé par valider-n0 ne doit pas être supprimé : ${JSON.stringify(r.appliques)} · ${gitSortie(cwd, 'log', '--format=%s')}`;
  if (gitSortie(cwd, 'log', '--format=%s').split('\n').some((l) => /obsolète/.test(l))) return 'aucun commit « obsolète » attendu';
  if (r.action?.action !== 'reprendre' || r.action.session !== 'S1') return `reprendre S1 attendu, reçu: ${r.sortie}`;
  return null;
});

cas("0.72.0 repère de tâche porté par le seul commit du rapport d'échec → la tâche n'est pas faite, la session n'est pas cochée (S&C P5/S16)", () => {
  const { cwd } = planAppliquer('workflow-pa-app-rapport-seul-', { taches: ['S1/T1'] });
  ecrireEchec(cwd, 'S1', ['Nature : environnement', 'Tentatives : reprise=0 enquete=0', 'Blocage : précondition absente']);
  git(cwd, 'add', '--', 'plans/P9/S1.echec.md');
  git(cwd, 'commit', '-q', '-m', 'S1 échec\n\nPlan: P9/S1/T2');
  git(cwd, 'rm', '-q', '--', 'plans/P9/S1.echec.md');
  git(cwd, 'commit', '-q', '-m', 'S1 relançable');
  const r = appliquerJson(cwd);
  if (/^\| \[S1\][^\n]*\[x\]/.test(ligneIndex(cwd, 'S1') ?? '')) return `S1 ne doit pas être cochée : ${ligneIndex(cwd, 'S1')}`;
  if (r.action?.action !== 'lancer' || !r.action.sessions?.some((x) => x.session === 'S1')) return `S1 à relancer attendue, reçu: ${r.sortie}`;
  return null;
});

cas('T11 geste rapport résolu : `.echec.md` commité puis tâches commitées depuis → supprimé PAR UN COMMIT, puis coche ; témoin : lecture seule rend reprendre', () => {
  const { cwd } = planAppliquer('workflow-pa-app-echec-resolu-');
  ecrireEchec(cwd, 'S1', ['Nature : exécution', 'Tentatives : reprise=1 enquete=0', 'Blocage : x']);
  commitTout(cwd, 'S1 en échec');
  commitTache(cwd, 'S1/T1');
  commitTache(cwd, 'S1/T2');
  const temoin = lancerJson(['P9', '--json'], cwd);
  if (temoin.action?.action !== 'reprendre') return `témoin : la lecture seule rend reprendre (le rapport est encore là), reçu: ${temoin.sortie}`;
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const r = appliquerJson(cwd);
  if (r.code !== 0) return `code ${r.code} attendu 0, sortie: ${r.sortie}`;
  if (existsSync(join(cwd, 'plans', 'P9', 'S1.echec.md'))) return 'le rapport devait être supprimé du disque';
  if (gitSortie(cwd, 'ls-tree', '-r', '--name-only', 'HEAD').includes('S1.echec.md')) return 'le rapport devait être supprimé du dernier commit (suppression committée, pas seulement du disque)';
  const sujets = sujetsDepuis(cwd, avant).reverse();
  if (sujets.join(' | ') !== "chore(P9): S1 reprise réussie, rapport d'échec supprimé | plan(P9): S1 faite") return `commits attendus « suppression » puis « coche », reçu: ${sujets.join(' | ')}`;
  const commitSuppr = gitSortie(cwd, 'log', '--format=%H', '-1', '--diff-filter=D', '--', 'plans/P9/S1.echec.md');
  if (messageDe(cwd, commitSuppr) !== "chore(P9): S1 reprise réussie, rapport d'échec supprimé\n\nPlan: P9/S1") return `message inattendu: ${JSON.stringify(messageDe(cwd, commitSuppr))}`;
  if (!depotPropre(cwd)) return `arbre sale: ${gitSortie(cwd, 'status', '--porcelain')}`;
  if (r.action?.action !== 'relire') return `relire attendu, reçu: ${r.sortie}`;
  return null;
});

cas('T11 rapport d\'échec NON résolu : réécrit après les tâches (non commité) ou commité après elles → conservé, reprise rendue', () => {
  const a = planAppliquer('workflow-pa-app-echec-sale-', { taches: ['S1/T1'] });
  ecrireEchec(a.cwd, 'S1', ['Nature : exécution', 'Tentatives : reprise=0 enquete=0', 'Blocage : x']);
  commitTout(a.cwd, 'S1 en échec après T1');
  commitTache(a.cwd, 'S1/T2'); // une tâche depuis…
  ecrireEchec(a.cwd, 'S1', ['Nature : exécution', 'Tentatives : reprise=1 enquete=0', 'Blocage : y']); // …mais la reprise a réécrit son rapport, sans le committer
  const r = appliquerJson(a.cwd);
  if (!existsSync(join(a.cwd, 'plans', 'P9', 'S1.echec.md'))) return 'un rapport modifié non commité ne doit pas être supprimé';
  const sujets = gitSortie(a.cwd, 'log', '--format=%s').split('\n');
  if (sujets.some((s) => /rapport d'échec supprimé/.test(s))) return `aucune suppression attendue: ${sujets}`;
  if (r.action?.action !== 'reprendre') return `reprendre attendu (rapport réécrit, état échec), reçu: ${r.sortie}`;
  const b = planAppliquer('workflow-pa-app-echec-apres-', { taches: ['S1/T1', 'S1/T2'] });
  ecrireEchec(b.cwd, 'S1', ['Nature : exécution', 'Tentatives : reprise=0 enquete=0', 'Blocage : x']);
  commitTout(b.cwd, 'S1 en échec après ses tâches'); // le rapport est le DERNIER commit : aucune tâche depuis
  const r2 = appliquerJson(b.cwd);
  if (!existsSync(join(b.cwd, 'plans', 'P9', 'S1.echec.md')) || r2.action?.action !== 'reprendre') return `rapport commité après les tâches : conservé et reprendre rendu, reçu: ${r2.sortie}`;
  return null;
});

cas("T11 geste rapport obsolète : session COCHÉE ([x] ou [x]!) dont le rapport d'échec est resté, propre et commité → supprimé par un commit ; un rapport de session non cochée reste", () => {
  for (const statut of ['[x] 2026-10-15', '[x]!']) {
    // Ordre réel : le rapport d'abord, la coche ensuite (l'utilisateur accepte la session malgré l'échec).
    const { cwd } = planAppliquer('workflow-pa-app-echec-obsolete-', { taches: ['S1/T1', 'S1/T2'] });
    ecrireEchec(cwd, 'S1', ['Nature : prémisse', 'Tentatives : reprise=0 enquete=2', 'Blocage : accepté sans la preuve zéro-refus']);
    commitTout(cwd, 'S1 en échec');
    const idx = join(cwd, 'plans', 'P9', 'index.md');
    writeFileSync(idx, readFileSync(idx, 'utf8').replace(/\r\n/g, '\n').replace(/(\| \[S1\][^\n]*)\| \[ \] \|/, `$1| ${statut} |`));
    commitTout(cwd, 'S1 acceptée malgré son rapport');
    const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
    const r = appliquerJson(cwd);
    if (r.code !== 0) return `${statut} : code ${r.code} attendu 0, sortie: ${r.sortie}`;
    if (gitSortie(cwd, 'ls-tree', '-r', '--name-only', 'HEAD').includes('S1.echec.md')) return `${statut} : le rapport obsolète devait être supprimé du dernier commit`;
    if (messageDe(cwd) !== "chore(P9): S1 cochée, rapport d'échec obsolète supprimé\n\nPlan: P9/S1" || sujetsDepuis(cwd, avant).length !== 1) return `${statut} : un commit « rapport d'échec obsolète » attendu, reçu: ${sujetsDepuis(cwd, avant)}`;
    if (!depotPropre(cwd)) return `${statut} : arbre sale: ${gitSortie(cwd, 'status', '--porcelain')}`;
    // Le budget survit au rapport : les compteurs se lisent dans l'historique git.
    if (!gitSortie(cwd, 'log', '-p', '--format=', '--', 'plans/P9/S1.echec.md').includes('enquete=2')) return `${statut} : l'historique doit garder le rapport`;
  }
  const { cwd } = planAppliquer('workflow-pa-app-echec-vivant-', { taches: ['S1/T1'] });
  ecrireEchec(cwd, 'S1', ['Nature : exécution', 'Tentatives : reprise=0 enquete=0', 'Blocage : x']);
  commitTout(cwd, 'S1 en échec');
  const r = appliquerJson(cwd);
  if (!existsSync(join(cwd, 'plans', 'P9', 'S1.echec.md')) || r.action?.action !== 'reprendre') return `session non cochée : rapport conservé, reprendre rendu, reçu: ${r.sortie}`;
  return null;
});

cas('T11 prélude : suppression du rapport interrompue entre `git rm` et le commit (ou fichier effacé sans git) → reprise par un commit, arbre propre, jamais une question', () => {
  for (const [nom, supprimer] of [['git rm stagé', (cwd) => git(cwd, 'rm', '-q', 'plans/P9/S1.echec.md')], ['effacé du disque', (cwd) => rmSync(join(cwd, 'plans', 'P9', 'S1.echec.md'))]]) {
    const { cwd } = planAppliquer('workflow-pa-app-suppr-interrompue-');
    ecrireEchec(cwd, 'S1', ['Nature : exécution', 'Tentatives : reprise=1 enquete=0', 'Blocage : x']);
    commitTout(cwd, 'S1 en échec');
    commitTache(cwd, 'S1/T1');
    commitTache(cwd, 'S1/T2');
    supprimer(cwd);
    const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
    const r = appliquerJson(cwd);
    if (r.code !== 0) return `${nom} : code ${r.code} attendu 0, sortie: ${r.sortie}`;
    if (messageDe(cwd, sujetsDepuis(cwd, avant).length > 1 ? `HEAD~${sujetsDepuis(cwd, avant).length - 1}` : 'HEAD') !== 'chore(P9): écritures du moteur reprises après interruption\n\nPlan: P9') return `${nom} : commit de reprise attendu en premier, reçu: ${sujetsDepuis(cwd, avant).join(' | ')}`;
    if (gitSortie(cwd, 'ls-tree', '-r', '--name-only', 'HEAD').includes('S1.echec.md')) return `${nom} : la suppression devait être committée`;
    if (!depotPropre(cwd) || r.action?.action === 'question') return `${nom} : arbre propre et aucune question attendus: ${r.sortie}`;
  }
  return null;
});

cas('T11 prélude : preuve N0 verte laissée non commitée (appel coupé après N0) → committée, puis la coche ; preuve EN ÉCHEC laissée → jamais committée', () => {
  const requise = (t) => t.replace('Preuve N0 : non requise', 'Preuve N0 : requise');
  const { cwd } = planAppliquer('workflow-pa-app-preuve-orpheline-', { taches: ['S1/T1', 'S1/T2'], n0: N0_VERT, transformer: requise });
  const n0 = lancer(N0, ['--session', 'P9/S1'], cwd);
  if (n0.code !== 0) return `N0 manuel devait être vert, reçu ${n0.code}: ${n0.sortie}`;
  if (!gitSortie(cwd, 'status', '--porcelain', '--untracked-files=all').includes('S1.n0.json')) return 'la preuve devait être non commitée';
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const r = appliquerJson(cwd);
  const sujets = sujetsDepuis(cwd, avant).reverse();
  if (sujets.join(' | ') !== 'chore(P9): écritures du moteur reprises après interruption | plan(P9): S1 faite') return `reprise de la preuve puis coche attendues, reçu: ${sujets.join(' | ')} (${r.sortie})`;
  if (verifierPreuve(cwd, 'P9/S1').ok !== true) return `la preuve reprise devait être valide: ${JSON.stringify(verifierPreuve(cwd, 'P9/S1'))}`;
  const rouge = planAppliquer('workflow-pa-app-preuve-fail-', { taches: ['S1/T1', 'S1/T2'], n0: N0_ROUGE, transformer: requise });
  lancer(N0, ['--session', 'P9/S1'], rouge.cwd); // N0 rouge : écrit une preuve `FAIL`
  const avantRouge = gitSortie(rouge.cwd, 'rev-parse', 'HEAD');
  appliquerJson(rouge.cwd);
  if (gitSortie(rouge.cwd, 'ls-tree', '-r', '--name-only', 'HEAD').includes('S1.n0.json')) return 'une preuve en échec ne doit jamais être committée par la reprise';
  if (sujetsDepuis(rouge.cwd, avantRouge).some((s) => /écritures du moteur reprises/.test(s))) return `aucune reprise attendue pour une preuve FAIL: ${sujetsDepuis(rouge.cwd, avantRouge)}`;
  return null;
});

cas('T11 geste question consommée : `.question.md` commité puis tâche commitée depuis → supprimé par un commit ; sans tâche depuis, la question reste en attente', () => {
  const { cwd } = planAppliquer('workflow-pa-app-question-', { taches: ['S1/T1'] });
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.question.md'), questionRemplie({ reponse: 'fois2' }));
  commitTout(cwd, 'question de S1');
  const attente = appliquerJson(cwd);
  if (attente.action?.action !== 'transmettre') return `témoin : transmettre attendu (réponse écrite, rien commité depuis), reçu: ${attente.sortie}`;
  if (!existsSync(join(cwd, 'plans', 'P9', 'S1.question.md'))) return 'sans tâche depuis, la question ne doit pas être supprimée';
  commitTache(cwd, 'S1/T2');
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const r = appliquerJson(cwd);
  if (existsSync(join(cwd, 'plans', 'P9', 'S1.question.md')) || gitSortie(cwd, 'ls-tree', '-r', '--name-only', 'HEAD').includes('S1.question.md')) return 'la question consommée devait être supprimée par un commit';
  const commitSuppr = gitSortie(cwd, 'log', '--format=%H', '-1', '--diff-filter=D', '--', 'plans/P9/S1.question.md');
  if (messageDe(cwd, commitSuppr) !== 'chore(P9): S1 question consommée, fichier supprimé\n\nPlan: P9/S1') return `message inattendu: ${JSON.stringify(messageDe(cwd, commitSuppr))}`;
  if (sujetsDepuis(cwd, avant).length < 1 || !depotPropre(cwd)) return `un commit au moins et un arbre propre attendus: ${sujetsDepuis(cwd, avant)}`;
  if (r.action?.action !== 'relire') return `relire attendu (S1 faite), reçu: ${r.sortie}`;
  return null;
});

// ── Clôture : points 1-3 et 5, 4 et 6 rendus ─────────────────────────────────────────────────────

/** Plan terminé : S1 et S2 commitées, revues complètes déposées ; un premier appel les committe et coche. */
function planACloturer(prefixe, options = {}) {
  const p = planAppliquer(prefixe, { taches: ['S1/T1', 'S1/T2', 'S2/T3'], ...options });
  writeFileSync(join(p.cwd, 'plans', 'P9', 'S1.revue.md'), REVUE_COMPLETE);
  writeFileSync(join(p.cwd, 'plans', 'P9', 'S2.revue.md'), REVUE_COMPLETE);
  return p;
}

cas('T11 clôture : points 1-3 faits (incident committé, `.claude/vague/` nettoyé, revues committées), `cloturer` rendu avec le reste (point 4, point 6) ; pas de `Clos :`', () => {
  const { cwd } = planACloturer('workflow-pa-app-cloture-');
  mkdirSync(join(cwd, 'docs', 'workflow', 'incidents'), { recursive: true });
  writeFileSync(join(cwd, 'docs', 'workflow', 'incidents', '2026-10-15-mon-incident.md'), '# incident\nPlan : P9\n');
  mkdirSync(join(cwd, '.claude', 'vague'), { recursive: true });
  writeFileSync(join(cwd, '.claude', 'vague', 'sortie.txt'), 'transitoire\n');
  const { code, action, appliques, sortie } = appliquerJson(cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (action?.action !== 'cloturer') return `cloturer attendu, reçu: ${sortie}`;
  if (action.reste.revues.join() !== 'plans/P9/S1.revue.md,plans/P9/S2.revue.md') return `revues à trier attendues, reçu ${JSON.stringify(action.reste)}`;
  if (existsSync(join(cwd, '.claude', 'vague'))) return 'point 2 : `.claude/vague/` devait être nettoyé';
  const sujets = gitSortie(cwd, 'log', '--format=%s').split('\n');
  for (const attendu of ['incident(workflow): mon-incident', 'revue(P9): S1 relue, 0 bloquant(s)', 'revue(P9): S2 relue, 0 bloquant(s)', 'plan(P9): S1 faite', 'plan(P9): S2 faite']) {
    if (!sujets.includes(attendu)) return `commit « ${attendu} » attendu, reçu: ${sujets.join(' | ')}`;
  }
  if (!depotPropre(cwd)) return `arbre sale: ${gitSortie(cwd, 'status', '--porcelain')}`;
  if (/^Clos\s*:/m.test(readFileSync(join(cwd, 'plans', 'P9', 'index.md'), 'utf8'))) return 'aucun `Clos :` avant le jugement (points 4 et 6)';
  for (const m of ['Le moteur a fait les points 1, 2 et 3', 'point 4 : verser dans TASKS.md puis supprimer', 'plans/P9/S1.revue.md, plans/P9/S2.revue.md', 'point 6 : ranger le contexte', '--appliquer --cloture-faite']) {
    if (!action.texte.includes(m)) return `le texte devait contenir « ${m} »:\n${action.texte}`;
  }
  if (!appliques.some((l) => /^incident mon-incident committé/.test(l)) || !appliques.some((l) => /marqueurs transitoires/.test(l))) return `journal incomplet: ${JSON.stringify(appliques)}`;
  return null;
});

cas('T11 clôture : `--cloture-faite` refusé tant qu\'il reste une revue ou un `[x]!` ; accepté une fois triés → `Clos :` committé, plan rendu `fini` DANS LE MÊME APPEL', () => {
  const { cwd } = planACloturer('workflow-pa-app-clos-');
  appliquerJson(cwd); // revues committées, sessions cochées
  const refus = appliquerJson(cwd, ['--cloture-faite']);
  if (refus.action?.action !== 'cloturer' || !/--cloture-faite` refusé/.test(refus.action.avertissement ?? '')) return `cloturer + avertissement de refus attendus, reçu: ${refus.sortie}`;
  if (/^Clos\s*:/m.test(readFileSync(join(cwd, 'plans', 'P9', 'index.md'), 'utf8'))) return 'aucun Clos avec des revues non triées';
  // Le jugement (points 4 et 6) : les revues rangées dans un commit de l'orchestrateur.
  git(cwd, 'rm', '-q', 'plans/P9/S1.revue.md', 'plans/P9/S2.revue.md');
  git(cwd, 'commit', '-q', '-m', 'clôture : revues versées au backlog');
  const sans = appliquerJson(cwd);
  if (sans.action?.action !== 'cloturer' || !sans.action.texte.includes('point 4 : aucune revue à trier')) return `cloturer (point 6 reste) attendu sans l'option, reçu: ${sans.sortie}`;
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const r = appliquerJson(cwd, ['--cloture-faite']);
  if (r.code !== 0) return `code ${r.code} attendu 0, sortie: ${r.sortie}`;
  if (r.action?.action !== 'fini') return `fini attendu dans le même appel, reçu: ${r.sortie}`;
  if (!new RegExp(`^Clos : ${SANS_DATE}$`, 'm').test(readFileSync(join(cwd, 'plans', 'P9', 'index.md'), 'utf8').replace(/\r\n/g, '\n'))) return 'ligne « Clos : <date> » attendue dans l\'index';
  if (!new RegExp('^plan\\(P9\\): clos le \\d{4}-\\d{2}-\\d{2}\\n\\nPlan: P9$').test(messageDe(cwd))) return `message de clôture inattendu: ${JSON.stringify(messageDe(cwd))}`;
  if (fichiersDe(cwd).join() !== 'plans/P9/index.md') return `le commit ne doit contenir que l'index: ${fichiersDe(cwd)}`;
  if (!depotPropre(cwd) || sujetsDepuis(cwd, avant).length !== 1) return `un commit et un arbre propre attendus: ${sujetsDepuis(cwd, avant)}`;
  if (!r.action.texte.startsWith('fini\nPlan P9 — rapport final (2 session(s))')) return `rapport final attendu dans le texte:\n${r.action.texte}`;
  // Un plan clos : rien à écrire.
  const head = gitSortie(cwd, 'rev-parse', 'HEAD');
  const encore = appliquerJson(cwd);
  if (encore.action?.action !== 'fini' || encore.appliques.length !== 0 || gitSortie(cwd, 'rev-parse', 'HEAD') !== head) return `plan clos : fini sans écriture attendu, reçu: ${encore.sortie}`;
  return null;
});

cas('T11 clôture : le push de clôture part dans le même appel (origin/main == HEAD, `Clos :` compris)', () => {
  const { cwd, bare } = planACloturer('workflow-pa-app-clos-push-', { origin: true });
  appliquerJson(cwd);
  git(cwd, 'rm', '-q', 'plans/P9/S1.revue.md', 'plans/P9/S2.revue.md');
  git(cwd, 'commit', '-q', '-m', 'clôture : revues versées au backlog');
  const r = appliquerJson(cwd, ['--cloture-faite']);
  if (r.action?.action !== 'fini') return `fini attendu, reçu: ${r.sortie}`;
  if (gitSortie(cwd, 'rev-parse', 'HEAD') !== gitSortie(bare, 'rev-parse', 'main')) return `origin/main devait égaler HEAD après la clôture: ${r.sortie}`;
  if (!gitSortie(bare, 'show', 'main:plans/P9/index.md').includes('Clos : ')) return "le `Clos :` devait être dans ce qui est poussé";
  return null;
});

cas('T11 `[x]!` à la clôture : `cloturer` liste la session à repasser, `--cloture-faite` refusé', () => {
  const { cwd } = planAppliquer('workflow-pa-app-clos-bloquant-', { taches: ['S1/T1', 'S1/T2', 'S2/T3'] });
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), REVUE_DEUX_BLOQUANTS);
  writeFileSync(join(cwd, 'plans', 'P9', 'S2.revue.md'), REVUE_COMPLETE);
  const r = appliquerJson(cwd);
  if (r.action?.action !== 'cloturer' || r.action.reste.bloquants.join() !== 'S1') return `cloturer avec [x]! S1 attendu, reçu: ${r.sortie}`;
  if (!r.action.texte.includes('`[x]!` à repasser à `[x]` : S1')) return `le texte devait nommer S1 en [x]!:\n${r.action.texte}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// P21/S1 — le moteur lit l'arrêt humain partout, reconnaît les sessions faites, pousse malgré le journal
// ════════════════════════════════════════════════════════════════════════════════════════════════

/** Dépôt jetable (branche `main`, arbre propre) d'une fixture de plan P9 dont les zones sont `src/s<k>.mjs` ;
 * `refs` : repères `S<k>/T<m>` commités, dans l'ordre, par des commits vides (la session est faite sans
 * aucun fichier touché). */
function planVH(prefixe, fixture, refs, transformer = null) {
  const cwd = dossierJetable(prefixe);
  cpSync(join(FIXTURES, 'plans', fixture), join(cwd, 'plans', 'P9'), { recursive: true });
  if (transformer) {
    const chemin = join(cwd, 'plans', 'P9', 'index.md');
    writeFileSync(chemin, transformer(readFileSync(chemin, 'utf8').replace(/\r\n/g, '\n')));
  }
  mkdirSync(join(cwd, 'src'), { recursive: true });
  for (let i = 1; i <= 9; i++) writeFileSync(join(cwd, 'src', `s${i}.mjs`), 'export const x = 1;\n');
  writeFileSync(join(cwd, '.gitignore'), '.claude/n0/\n');
  initDepot(cwd);
  commitTout(cwd, 'init');
  git(cwd, 'branch', '-M', 'main');
  for (const ref of refs) git(cwd, 'commit', '--allow-empty', '-q', '-m', `${ref}\n\nPlan: P9/${ref}`);
  return cwd;
}

const indexDe = (cwd) => readFileSync(join(cwd, 'plans', 'P9', 'index.md'), 'utf8').replace(/\r\n/g, '\n');

/** `verifier-plan P9 --extension` sur le plan du dépôt, après avoir écrit une fiche valide par session
 * (zone = `src/s<k>.mjs`, qui existe) : seul l'index est en cause dans ces cas. */
function verifierVH(cwd) {
  for (const id of analyserIndex(indexDe(cwd)).sessions.map((s) => s.session)) {
    const n = id.slice(1);
    writeFileSync(join(cwd, 'plans', 'P9', `${id}.md`),
      `## T${n} — x\n### Objectif\nx\n### Lire / Modifier\n- Modifier : \`src/s${n}.mjs\`\n### Validation\n- N0 auto : \`node n0.mjs\`\n`);
  }
  const r = lancer(join(BIN, 'verifier-plan.mjs'), ['P9', '--extension', '--json'], cwd);
  return { code: r.code, ...JSON.parse(r.sortie) };
}
const ecartHorsGras = (v) => v.erreurs.filter((e) => /hors du gras/.test(e.motif));

const LIGNE_NOVA = '- **Vague 1** : S1 · S2 (aucune dépendance) — validation-humaine.';
const LIGNE_NOVA_CANONIQUE = '- **Vague 1 — validation-humaine** : S1 · S2 (aucune dépendance).';

cas('P21/T1 (a) fixture nova P20 : le moteur, joué jusqu\'au bout, rend validation-humaine une fois la vague faite — témoin : sans le mot, il enchaîne sur la vague 2', () => {
  const cwd = planVH('workflow-vh-nova-', 'moteur-vh-nova', ['S1/T1', 'S2/T2']);
  if (!indexDe(cwd).includes(LIGNE_NOVA)) return 'fixture : la ligne de nova P20 doit être recopiée telle quelle';
  const r = appliquerJson(cwd);
  if (r.action?.action !== 'validation-humaine' || r.action.vague !== 1) return `validation-humaine vague 1 attendu, reçu: ${r.sortie}`;
  const sans = planVH('workflow-vh-nova-sans-', 'moteur-vh-nova', ['S1/T1', 'S2/T2'], (t) => t.replace(' — validation-humaine.', '.'));
  const t = appliquerJson(sans);
  if (t.action?.action !== 'lancer' || t.action.vague !== 2) return `témoin (mot retiré) : lancer vague 2 attendu, reçu: ${t.sortie}`;
  return null;
});

cas('P21/T1 (b) fixture nova : verifier-plan rend l\'écart « hors du gras » (forme non canonique) — témoin : la forme canonique, RAS', () => {
  const cwd = planVH('workflow-vh-nova-verif-', 'moteur-vh-nova', []);
  const v = verifierVH(cwd);
  if (v.code === 0 || ecartHorsGras(v).length !== 1) return `un écart « hors du gras » attendu, reçu ${JSON.stringify(v)}`;
  if (!/vague 1 : mot-clé de vague hors du gras/.test(ecartHorsGras(v)[0].motif)) return `motif inattendu: ${ecartHorsGras(v)[0].motif}`;
  const canon = planVH('workflow-vh-nova-canon-', 'moteur-vh-nova', [], (t) => t.replace(LIGNE_NOVA, LIGNE_NOVA_CANONIQUE));
  const c = verifierVH(canon);
  if (c.resultat !== 'RAS' || c.code !== 0) return `(d) forme canonique : RAS attendu, reçu ${JSON.stringify(c)}`;
  return null;
});

cas('P21/T1 (c) une parenthèse qui cite validation-humaine : aucun arrêt, aucun écart', () => {
  const cwd = planVH('workflow-vh-paren-', 'moteur-vh-parenthese', ['S1/T1']);
  const lu = analyserIndex(indexDe(cwd)).vagues;
  if (lu.some((v) => v.validationHumaine || v.repriseManuelle || v.validee || v.labelHorsGras)) return `aucun mot-clé attendu, lu ${JSON.stringify(lu)}`;
  const r = appliquerJson(cwd);
  if (r.action?.action !== 'lancer' || r.action.vague !== 2 || r.action.sessions[0]?.session !== 'S2') return `lancer S2 attendu (aucun arrêt humain), reçu: ${r.sortie}`;
  const v = verifierVH(cwd);
  if (ecartHorsGras(v).length > 0) return `aucun écart « hors du gras » attendu, reçu ${JSON.stringify(v.erreurs)}`;
  return null;
});

cas('P21/T1 (d) forme canonique inchangée : lue, aucun drapeau hors du gras', () => {
  const lu = analyserIndex(indexDe(planVH('workflow-vh-canon-', 'moteur-vh-nova', [], (t) => t.replace(LIGNE_NOVA, LIGNE_NOVA_CANONIQUE)))).vagues[0];
  if (!lu.validationHumaine || lu.labelHorsGras || lu.validee) return `validationHumaine sans labelHorsGras attendu, lu ${JSON.stringify(lu)}`;
  const hors = analyserIndex(LIGNE_NOVA.replace('- **Vague 1**', '## Ordonnancement\n- **Vague 1**')).vagues[0];
  if (!hors.validationHumaine || !hors.labelHorsGras || hors.sessions.join() !== 'S1,S2') return `forme nova : validationHumaine + labelHorsGras + [S1,S2] attendus, lu ${JSON.stringify(hors)}`;
  return null;
});

for (const [nom, fixture, refs, vague, ligne, canonique, suivante] of [
  ['nova P20', 'moteur-vh-nova', ['S1/T1', 'S2/T2'], 1, LIGNE_NOVA, '- **Vague 1 — validation-humaine · validée** : S1 · S2 (aucune dépendance).', 'S3'],
  ['EBM-MSPv2 P18', 'moteur-vh-ebm', ['S1/T1', 'S2/T2', 'S3/T3', 'S4/T4'], 3, '- **Vague 3** : S4 (après S2 et S3) — `validation-humaine`.', '- **Vague 3 — validation-humaine · validée** : S4 (après S2 et S3).', 'S5'],
]) {
  cas(`P21/T1 (e) --valider-vague sur la ligne ${nom} : réécrite en forme canonique, vague lue et validée, le moteur passe à ${suivante}`, () => {
    const cwd = planVH(`workflow-vh-valider-${fixture}-`, fixture, refs);
    if (!indexDe(cwd).includes(ligne)) return 'fixture : la ligne réelle doit être recopiée telle quelle';
    const avant = appliquerJson(cwd);
    if (avant.action?.action !== 'validation-humaine' || avant.action.vague !== vague) return `validation-humaine vague ${vague} attendu avant la validation, reçu: ${avant.sortie}`;
    const r = appliquerJson(cwd, ['--valider-vague', String(vague)]);
    if (!indexDe(cwd).split('\n').includes(canonique)) return `ligne canonique « ${canonique} » attendue, reçu:\n${indexDe(cwd)}`;
    const v = analyserIndex(indexDe(cwd)).vagues.find((x) => x.numero === vague);
    if (!v || !v.validationHumaine || !v.validee || v.labelHorsGras) return `vague ${vague} lue validée (forme canonique) attendue, lu ${JSON.stringify(v)}`;
    if (r.action?.action !== 'lancer' || r.action.sessions[0]?.session !== suivante) return `lancer ${suivante} attendu après la validation, reçu: ${r.sortie}`;
    if (ecartHorsGras(verifierVH(cwd)).length > 0) return 'la ligne réécrite ne doit plus être signalée hors du gras';
    return null;
  });
}

// ── P23/S1/T1 : `validation-humaine` refusé dans un plan neuf (écart n°5) ──────────────────────────

/** `verifier-plan P9 --json` sur un plan neuf (sans `--extension`) ou une extension : fiches valides par session,
 * `.claude/n0.json` en `sansCommande` (la fixture déclare `Preuve N0 : non requise`). */
function verifierP23(cwd, extension) {
  for (const id of analyserIndex(indexDe(cwd)).sessions.map((s) => s.session)) {
    const n = id.slice(1);
    writeFileSync(join(cwd, 'plans', 'P9', `${id}.md`),
      `## T${n} — x\n### Objectif\nx\n### Lire / Modifier\n- Modifier : \`src/s${n}.mjs\`\n### Validation\n- N0 auto : \`node n0.mjs\`\n`);
  }
  mkdirSync(join(cwd, '.claude'), { recursive: true });
  writeFileSync(join(cwd, '.claude', 'n0.json'), JSON.stringify({ commandes: [], sansCommande: 'fixture sans commande' }));
  const r = lancer(join(BIN, 'verifier-plan.mjs'), ['P9', ...(extension ? ['--extension'] : []), '--json'], cwd);
  return { code: r.code, ...JSON.parse(r.sortie) };
}
const ecart5 = (v) => v.erreurs.filter((e) => e.controle === 5);
const avertVH = (v) => v.avertissements.filter((a) => /validation-humaine/.test(a));
const canonNova = (t) => t.replace(LIGNE_NOVA, LIGNE_NOVA_CANONIQUE);

cas('P23/T1 (a) plan neuf, forme canonique dans le gras → écart n°5, code non nul, motif « Maquettes à trancher », aucun écart hors du gras', () => {
  const v = verifierP23(planVH('workflow-p23-a-', 'moteur-vh-nova', [], canonNova), false);
  if (v.code === 0 || ecart5(v).length !== 1) return `un écart n°5 attendu, reçu ${JSON.stringify(v)}`;
  if (!/^vague 1 : `validation-humaine` ne s'écrit plus/.test(ecart5(v)[0].motif) || !ecart5(v)[0].motif.includes('« Maquettes à trancher »')) return `motif inattendu: ${ecart5(v)[0].motif}`;
  if (ecartHorsGras(v).length > 0) return `aucun écart « hors du gras » attendu, reçu ${JSON.stringify(v.erreurs)}`;
  return null;
});

cas('P23/T1 (b) plan neuf, mot après les deux-points → écart n°5 ET écart « hors du gras »', () => {
  const v = verifierP23(planVH('workflow-p23-b-', 'moteur-vh-nova', []), false);
  if (v.code === 0 || ecart5(v).length !== 1 || ecartHorsGras(v).length !== 1) return `écarts n°5 et hors du gras attendus, reçu ${JSON.stringify(v)}`;
  return null;
});

cas('P23/T1 (c) --extension, vague non terminée → avertissement (« Vague 1 : »), RAS, code 0', () => {
  const v = verifierP23(planVH('workflow-p23-c-', 'moteur-vh-nova', [], canonNova), true);
  if (v.code !== 0 || v.resultat !== 'RAS' || v.erreurs.length > 0) return `RAS code 0 attendu, reçu ${JSON.stringify(v)}`;
  if (avertVH(v).length !== 1 || !/^Vague 1 : `validation-humaine` ne s'écrit plus/.test(avertVH(v)[0])) return `un avertissement « Vague 1 : » attendu, reçu ${JSON.stringify(v.avertissements)}`;
  return null;
});

cas('P23/T1 (d) --extension, vague entièrement terminée (· validée comprise) → ni écart ni avertissement', () => {
  const cochees = (t) => t.replace(/^(\| \[S[12]\].*)\| \[ \] \|$/gm, '$1| [x] 2026-12-15 |');
  for (const [nom, tr] of [['canonique', (t) => cochees(canonNova(t))], ['validée', (t) => cochees(canonNova(t)).replace('validation-humaine**', 'validation-humaine · validée**')]]) {
    const cwd = planVH('workflow-p23-d-', 'moteur-vh-nova', [], tr);
    if (!/\| \[x\] 2026/.test(indexDe(cwd))) return `fixture : S1 et S2 devaient être cochées (${nom})`;
    const v = verifierP23(cwd, true);
    if (v.code !== 0 || v.erreurs.length > 0 || avertVH(v).length > 0) return `${nom} : ni écart ni avertissement attendu, reçu ${JSON.stringify(v)}`;
  }
  return null;
});

cas('P23/T1 (e) témoin : même index sans le mot → RAS, aucun avertissement (plan neuf)', () => {
  const v = verifierP23(planVH('workflow-p23-e-', 'moteur-vh-nova', [], (t) => t.replace(' — validation-humaine.', '.')), false);
  if (v.code !== 0 || v.resultat !== 'RAS' || avertVH(v).length > 0) return `RAS sans avertissement attendu, reçu ${JSON.stringify(v)}`;
  return null;
});

cas('P23/T1 (f) reprise-manuelle seul → RAS (plan neuf)', () => {
  const v = verifierP23(planVH('workflow-p23-f-', 'moteur-vh-nova', [], (t) => t.replace(LIGNE_NOVA, LIGNE_NOVA_CANONIQUE.replace('validation-humaine', 'reprise-manuelle'))), false);
  if (v.code !== 0 || v.resultat !== 'RAS' || ecart5(v).length > 0) return `RAS attendu, reçu ${JSON.stringify(v)}`;
  return null;
});

// ── P21/S1/T2 : identifiants de tâche `T-063` ──────────────────────────────────────────────────────

const REFS_NOVA_P18_S2 = ['S1/T-247', 'S1/T-197', 'S1/T-063']; // l'ordre réel des commits de nova P18/S2

cas('P21/T2 fixture nova P18/S2 : les trois commits `Plan: …/T-063`, `T-197`, `T-247` → S1 faite, le moteur ne la relance plus et passe à S2 — témoin : deux commits sur trois, S1 relancée', () => {
  const cwd = planVH('workflow-t063-', 'moteur-taches-backlog', REFS_NOVA_P18_S2);
  const r = appliquerJson(cwd);
  if (r.action?.action !== 'lancer' || r.action.sessions.map((s) => s.session).join() !== 'S2') return `lancer S2 attendu (S1 faite), reçu: ${r.sortie}`;
  if (!/\| \[x\] \d{4}-\d{2}-\d{2} \|/.test(ligneIndex(cwd, 'S1') ?? '')) return `S1 devait être cochée par le moteur: ${ligneIndex(cwd, 'S1')}`;
  const partiel = appliquerJson(planVH('workflow-t063-partiel-', 'moteur-taches-backlog', REFS_NOVA_P18_S2.slice(0, 2)));
  if (partiel.action?.action !== 'lancer' || partiel.action.sessions.map((s) => s.session).join() !== 'S1') return `témoin : S1 relancée tant qu'une tâche manque, reçu: ${partiel.sortie}`;
  return null;
});

cas('P21/T2 identifiants normalisés des deux côtés : index `T-063` ≡ commit `T63` ≡ `T-063` ; liste non contiguë `T-063, T-197`, plage `T-063-T-065` et `T1-T3` historique', () => {
  const lire = (c) => parseTaches(c).join();
  if (lire('T-063, T-197') !== '63,197') return `T-063, T-197 → 63,197 attendu, reçu ${lire('T-063, T-197')}`;
  if (lire('T3') !== '3' || lire('T1-T3') !== '1,2,3') return `T3 et T1-T3 inchangés attendus, reçu ${lire('T3')} / ${lire('T1-T3')}`;
  if (lire('T-063-T-065') !== '63,64,65') return `plage T-063-T-065 attendue 63,64,65, reçu ${lire('T-063-T-065')}`;
  if (lire('—') !== '' || lire('à voir') !== '' || lire('T-063 · T-197') !== '') return 'champ illisible : liste vide attendue';
  // Commits `T63` (sans tiret ni zéro) pour un index `T-063` : même tâche.
  const cwd = planVH('workflow-t063-norm-', 'moteur-taches-backlog', ['S1/T63', 'S1/T197', 'S1/T-247']);
  const r = appliquerJson(cwd);
  if (r.action?.action !== 'lancer' || r.action.sessions[0]?.session !== 'S2') return `lancer S2 attendu (T63 ≡ T-063), reçu: ${r.sortie}`;
  return null;
});

cas('P21/T2 verifier-plan : champ Tâches `—`, `à voir` ou `T-063 · T-197` → écart ; `T-063, T-197, T-247` et `T1-T3` → aucun', () => {
  const ecartTaches = (v) => v.erreurs.filter((e) => /champ Tâches sans identifiant lisible/.test(e.motif));
  for (const champ of ['—', 'à voir', 'T-063 · T-197']) {
    const cwd = planVH('workflow-t063-verif-', 'moteur-taches-backlog', [], (t) => t.replace('T-063, T-197, T-247', champ));
    const e = ecartTaches(verifierVH(cwd));
    if (e.length !== 1 || e[0].session !== 'S1') return `« ${champ} » : un écart sur S1 attendu, reçu ${JSON.stringify(e)}`;
  }
  for (const champ of ['T-063, T-197, T-247', 'T1-T3']) {
    const cwd = planVH('workflow-t063-verif-ok-', 'moteur-taches-backlog', [], (t) => t.replace('T-063, T-197, T-247', champ));
    const e = ecartTaches(verifierVH(cwd));
    if (e.length > 0) return `« ${champ} » : aucun écart attendu, reçu ${JSON.stringify(e)}`;
  }
  return null;
});

// ── P21/S1/T3 : pas de validation humaine sur une vague dont un membre n'a pas tourné ──────────────

const REVUE_BLOQUEE = 'Bloquant : 1\nCouverture : complète\nReprises : 0\nDépendances : bloquées\n';

cas('P21/T3 vague validation-humaine S2 · S3, S3 dépendant de S1 `[x]!`, S2 faite → question dependance-revue (jamais validation-humaine) ; témoin : tous membres faits → validation-humaine', () => {
  const cwd = planVH('workflow-vh-bloquee-', 'moteur-vh-bloquee', ['S2/T2']);
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), REVUE_BLOQUEE);
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (action?.action !== 'question' || action.options?.source !== 'dependance-revue') return `question dependance-revue attendue, reçu: ${sortie}`;
  if (action.options.sessions.join() !== 'S3') return `la session bloquée S3 attendue, reçu ${JSON.stringify(action.options)}`;
  if (!/S1/.test(action.texte)) return `la question doit nommer le bloquant amont S1:\n${action.texte}`;
  if (/validation-humaine — vague/.test(action.texte)) return `aucune demande de validation attendue:\n${action.texte}`;
  // Témoin : S3 aussi faite (commit de sa tâche) — la vague est entière, la validation se demande.
  const entiere = planVH('workflow-vh-bloquee-entiere-', 'moteur-vh-bloquee', ['S2/T2', 'S3/T3']);
  writeFileSync(join(entiere, 'plans', 'P9', 'S1.revue.md'), REVUE_BLOQUEE);
  const t = lancerJson(['P9', '--json'], entiere);
  if (t.action?.action !== 'validation-humaine' || t.action.vague !== 2) return `témoin : validation-humaine vague 2 attendue, reçu: ${t.sortie}`;
  return null;
});

// ── P21/S1/T4 : le journal des modèles ne bloque plus le push ──────────────────────────────────────

const JOURNAL = '.claude/journal-modeles.jsonl';

/** Dépôt du plan `moteur-appliquer` avec amont `origin/main` ; le journal est SUIVI (commité et poussé) puis
 * modifié localement (` M`). L'amont a un commit de plus (`distant.txt`, ou une ligne du journal si
 * `amontToucheJournal`) et le local un de plus (les tâches de S1) — le geste `pousser` doit faire un vrai
 * `pull --rebase`. */
function planJournal(prefixe, { amontToucheJournal = false, suivi = true } = {}) {
  const { cwd, bare } = planAppliquer(prefixe, { origin: true });
  mkdirSync(join(cwd, '.claude'), { recursive: true });
  writeFileSync(join(cwd, JOURNAL), 'ligne 1\n');
  if (suivi) {
    git(cwd, 'add', JOURNAL);
    git(cwd, 'commit', '-q', '-m', 'journal');
    git(cwd, 'push', '-q');
  }
  const distant = dossierJetable('workflow-pa-journal-distant-');
  git(distant, 'clone', '-q', '-b', 'main', bare, '.');
  git(distant, 'config', 'user.email', 'distant@local');
  git(distant, 'config', 'user.name', 'Distant');
  if (amontToucheJournal && suivi) writeFileSync(join(distant, JOURNAL), 'ligne 1 distante\n');
  else writeFileSync(join(distant, 'distant.txt'), 'x\n');
  git(distant, 'add', amontToucheJournal && suivi ? JOURNAL : 'distant.txt');
  git(distant, 'commit', '-q', '-m', 'distant');
  git(distant, 'push', '-q');
  commitTache(cwd, 'S1/T1');
  commitTache(cwd, 'S1/T2');
  appendFileSync(join(cwd, JOURNAL), 'ligne 2 locale\n');
  return { cwd, bare };
}

cas('P21/T4 journal suivi et modifié, amont en avance, commits locaux en avance → pousser aboutit (pull --rebase --autostash), le journal reste modifié avec son contenu ; témoin : un autre fichier suivi modifié → question arbre-sale inchangée', () => {
  const { cwd, bare } = planJournal('workflow-pa-journal-suivi-');
  if (!/^ ?M \.claude\/journal-modeles\.jsonl$/m.test(gitSortie(cwd, 'status', '--porcelain'))) return 'fixture : le journal doit être suivi et modifié';
  const r = appliquerJson(cwd);
  if (r.code !== 0) return `code ${r.code} attendu 0, sortie: ${r.sortie}`;
  if (!r.appliques.some((l) => /^poussé/.test(l))) return `« poussé » attendu au journal des gestes, reçu ${JSON.stringify(r.appliques)} · action ${r.action?.action} ${r.action?.motif ?? ''}`;
  if (gitSortie(cwd, 'rev-parse', 'HEAD') !== gitSortie(bare, 'rev-parse', 'main')) return 'origin/main devait égaler HEAD';
  if (!/^ ?M \.claude\/journal-modeles\.jsonl$/m.test(gitSortie(cwd, 'status', '--porcelain'))) return `le journal doit rester modifié : ${gitSortie(cwd, 'status', '--porcelain')}`;
  if (readFileSync(join(cwd, JOURNAL), 'utf8').replace(/\r\n/g, '\n') !== 'ligne 1\nligne 2 locale\n') return `contenu du journal altéré : ${JSON.stringify(readFileSync(join(cwd, JOURNAL), 'utf8'))}`;
  if (!existsSync(join(cwd, 'distant.txt'))) return "le commit de l'amont devait être intégré par le rebase";
  // Témoin : un autre fichier suivi modifié rend toujours la question.
  const autre = planJournal('workflow-pa-journal-autre-');
  appendFileSync(join(autre.cwd, 'src', 'b.mjs'), '// pas commité\n');
  const q = appliquerJson(autre.cwd);
  if (q.action?.action !== 'question' || q.action.options?.source !== 'arbre-sale') return `question arbre-sale attendue pour un autre fichier modifié, reçu: ${q.sortie}`;
  if (gitSortie(autre.cwd, 'rev-parse', 'HEAD') === gitSortie(autre.bare, 'rev-parse', 'main')) return 'rien ne devait être poussé avec un autre fichier modifié';
  return null;
});

cas('P21/T4 journal non suivi : arbre propre pour le moteur, pousser aboutit ; journal et autre fichier non suivi laissés en place', () => {
  const { cwd, bare } = planJournal('workflow-pa-journal-non-suivi-', { suivi: false });
  const r = appliquerJson(cwd);
  if (!r.appliques.some((l) => /^poussé/.test(l))) return `« poussé » attendu, reçu ${JSON.stringify(r.appliques)} · ${r.sortie}`;
  if (gitSortie(cwd, 'rev-parse', 'HEAD') !== gitSortie(bare, 'rev-parse', 'main')) return 'origin/main devait égaler HEAD';
  if (!existsSync(join(cwd, JOURNAL))) return 'le journal non suivi devait rester en place';
  return null;
});

cas('P21/T4 conflit à la réapplication du stash (le journal diffère des deux côtés) → question `autostash`, jamais une exception ni un push', () => {
  const { cwd, bare } = planJournal('workflow-pa-journal-conflit-', { amontToucheJournal: true });
  // Le journal local diverge de l'amont sur la MÊME ligne.
  writeFileSync(join(cwd, JOURNAL), 'ligne 1 locale\n');
  const r = appliquerJson(cwd);
  if (r.code !== 0) return `code 0 attendu (une question, pas une exception), reçu ${r.code}: ${r.sortie}`;
  const v = verifierQuestion(r, {
    source: 'autostash', entete: 'P9',
    question: 'Le rebase a réussi, mais tes modifications locales ne se réappliquent pas sans conflit (.claude/journal-modeles.jsonl) : que fait-on ?',
    options: ['1. Régler les conflits à la main (elles sont aussi dans `git stash` : `git stash drop` une fois réglé), puis relancer — débloque le plan, qui poussera alors'],
    reste: 'rien',
  });
  if (v) return v;
  if (gitSortie(cwd, 'rev-parse', 'HEAD') === gitSortie(bare, 'rev-parse', 'main')) return 'rien ne devait être poussé';
  return null;
});

// ── P21/S2/T5 : `--lever-bloquant S<k> <décision>` ─────────────────────────────────────────────────

const DECISION = 'docs/decisions/2026-11-25-test-levee.md';
const REVUE_RETIENT = 'Bloquant : 2\nCouverture : complète\nReprises : 0\nDépendances : bloquées\n\n## Bloquants\n- src/a.mjs:1 — défaut\n';

/** Plan `moteur-textes` : S1 faite, sa revue à 2 bloquants qui retiennent S3, S4, S5 (question `dependance-revue`) ;
 * S2 et S6 faites sans bloquant. Une décision écrite existe sous `docs/decisions/`, un fichier hors de ce dossier aussi. */
function planBloquant(prefixe) {
  const cwd = planTextes(prefixe, { faites: ['S1', 'S2', 'S6'], sansRevue: ['S1'] });
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), REVUE_RETIENT);
  mkdirSync(join(cwd, 'docs', 'decisions'), { recursive: true });
  writeFileSync(join(cwd, DECISION), '# Décision de test\n');
  writeFileSync(join(cwd, 'notes.md'), 'hors docs/decisions\n');
  initEtCommitTout(cwd);
  return cwd;
}

cas("P21/T5 --lever-bloquant S1 <décision> : revue réécrite (`Dépendances : libres`, `Bloquant levé :` + chemin), UN commit du seul fichier de revue, et le moteur relancé ne rend plus dependance-revue", () => {
  const cwd = planBloquant('workflow-pa-lever-');
  const avant = lancerJson(['P9', '--json'], cwd);
  if (avant.action?.options?.source !== 'dependance-revue') return `témoin : dependance-revue attendu avant la levée, reçu: ${avant.sortie}`;
  const r = appliquerJson(cwd, ['--lever-bloquant', 'S1', DECISION]);
  if (r.code !== 0) return `code 0 attendu, reçu ${r.code}: ${r.sortie}`;
  if (!r.appliques.some((l) => /^S1 : bloquant levé/.test(l))) return `« S1 : bloquant levé » attendu au journal des gestes, reçu ${JSON.stringify(r.appliques)}`;
  const revue = readFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'utf8').replace(/\r\n/g, '\n');
  if (!/^Dépendances : libres$/m.test(revue)) return `Dépendances : libres attendu:\n${revue}`;
  if (!new RegExp(`^Bloquant levé : ${DECISION} \\(${SANS_DATE}\\)$`, 'm').test(revue)) return `ligne « Bloquant levé : ${DECISION} (date) » attendue:\n${revue}`;
  if (!/^Bloquant : 2$/m.test(revue) || !revue.includes('- src/a.mjs:1 — défaut')) return `le compte et le constat du relecteur doivent rester intacts:\n${revue}`;
  const hash = gitSortie(cwd, 'log', '-1', '--format=%h', '--grep', 'bloquant levé');
  if (!hash) return 'commit « bloquant levé » absent';
  if (messageDe(cwd, hash) !== `revue(P9/S1): bloquant levé — ${DECISION}\n\nPlan: P9/S1`) return `message inattendu: ${JSON.stringify(messageDe(cwd, hash))}`;
  if (fichiersDe(cwd, hash).join() !== 'plans/P9/S1.revue.md') return `le commit ne doit contenir que la revue: ${fichiersDe(cwd, hash)}`;
  if (!depotPropre(cwd)) return `arbre propre attendu: ${gitSortie(cwd, 'status', '--porcelain')}`;
  // Le défaut à corriger : le plan restait arrêté. Le moteur relancé, sans aucune option, avance.
  const apres = lancerJson(['P9', '--json'], cwd);
  if (apres.action?.options?.source === 'dependance-revue') return `dependance-revue ne doit plus être rendue après la levée: ${apres.sortie}`;
  if (apres.action?.action !== 'lancer' || !apres.action.sessions.some((s) => s.session === 'S3')) return `lancer (S3…) attendu après la levée, reçu: ${apres.sortie}`;
  // Idempotent : une seconde levée n'écrit rien.
  const head = gitSortie(cwd, 'rev-parse', 'HEAD');
  const encore = appliquerJson(cwd, ['--lever-bloquant', 'S1', DECISION]);
  if (encore.code !== 0 || gitSortie(cwd, 'rev-parse', 'HEAD') !== head || !encore.appliques.some((l) => /déjà libres/.test(l))) return `seconde levée : aucune écriture, « déjà libres » au journal, reçu ${JSON.stringify(encore.appliques)}`;
  return null;
});

cas("P21/T5 --lever-bloquant sans décision écrite (inexistante, hors docs/decisions/, `..`) → code 2, message, rien d'écrit ; sans --appliquer → code 2", () => {
  const cwd = planBloquant('workflow-pa-lever-refus-');
  const head = gitSortie(cwd, 'rev-parse', 'HEAD');
  const revueAvant = readFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'utf8');
  for (const [decision, motif] of [
    ['docs/decisions/2026-01-01-inexistante.md', /n'existe pas/],
    ['notes.md', /pas sous docs\/decisions\//],
    ['docs/decisions/../../notes.md', /pas sous docs\/decisions\//],
    ['docs/decisions/', /n'existe pas|pas sous docs\/decisions\//],
  ]) {
    const r = appliquerJson(cwd, ['--lever-bloquant', 'S1', decision]);
    if (r.code !== 2 || !motif.test(r.sortie)) return `« ${decision} » : code 2 et ${motif} attendus, reçu ${r.code}: ${r.sortie}`;
  }
  if (gitSortie(cwd, 'rev-parse', 'HEAD') !== head || readFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'utf8') !== revueAvant) return 'un refus ne doit rien écrire ni committer';
  if (lancerJson(['P9', '--json'], cwd).action?.options?.source !== 'dependance-revue') return 'le plan doit rester arrêté sur dependance-revue après un refus';
  const sans = lancer(PROCHAINE_ACTION, ['P9', '--lever-bloquant', 'S1', DECISION], cwd);
  if (sans.code !== 2 || !/demandent --appliquer/.test(sans.sortie)) return `sans --appliquer : code 2 attendu, reçu ${sans.code}: ${sans.sortie}`;
  return null;
});

cas("P21/T5 --lever-bloquant sur une session sans bloquant (S2, `Bloquant : 0`) ou inconnue → code 2, rien d'écrit, même avec une décision valide", () => {
  const cwd = planBloquant('workflow-pa-lever-sans-');
  const head = gitSortie(cwd, 'rev-parse', 'HEAD');
  const sans = appliquerJson(cwd, ['--lever-bloquant', 'S2', DECISION]);
  if (sans.code !== 2 || !/S2 n'a aucun bloquant/.test(sans.sortie)) return `S2 : code 2 « aucun bloquant » attendu, reçu ${sans.code}: ${sans.sortie}`;
  const inconnue = appliquerJson(cwd, ['--lever-bloquant', 'S42', DECISION]);
  if (inconnue.code !== 2 || !/S42 absente/.test(inconnue.sortie)) return `S42 : code 2 « absente » attendu, reçu ${inconnue.code}: ${inconnue.sortie}`;
  const mal = appliquerJson(cwd, ['--lever-bloquant', 'premiere', DECISION]);
  if (mal.code !== 2 || !/attend S<k>/.test(mal.sortie)) return `forme invalide : code 2 attendu, reçu ${mal.code}: ${mal.sortie}`;
  if (gitSortie(cwd, 'rev-parse', 'HEAD') !== head) return 'un refus ne doit rien committer';
  return null;
});

cas("P21/T5 --lever-bloquant : revue sans ligne `Dépendances :` (blocage conservateur) → la ligne est ajoutée après `Reprises :`, le plan repart", () => {
  const cwd = planTextes('workflow-pa-lever-sans-champ-', { faites: ['S1', 'S2', 'S6'], sansRevue: ['S1'] });
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 1\nCouverture : complète\nReprises : 0\n');
  mkdirSync(join(cwd, 'docs', 'decisions'), { recursive: true });
  writeFileSync(join(cwd, DECISION), '# Décision de test\n');
  initEtCommitTout(cwd);
  if (lancerJson(['P9', '--json'], cwd).action?.options?.source !== 'dependance-revue') return 'témoin : dependance-revue attendu (champ absent = blocage conservateur)';
  const r = appliquerJson(cwd, ['--lever-bloquant', 'S1', DECISION]);
  if (r.code !== 0) return `code 0 attendu, reçu ${r.code}: ${r.sortie}`;
  const revue = readFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'utf8').replace(/\r\n/g, '\n');
  if (!/^Reprises : 0\nDépendances : libres\nBloquant levé : /m.test(revue)) return `lignes ajoutées après Reprises attendues:\n${revue}`;
  if (lancerJson(['P9', '--json'], cwd).action?.options?.source === 'dependance-revue') return 'dependance-revue ne doit plus être rendue';
  return null;
});

// ── P21/S2/T6 : `incident.mjs <slug>` écrit l'en-tête du gabarit §9b ──────────────────────────────

const INCIDENT = join(BIN, 'incident.mjs');

/** Dépôt jetable vendoré : `.claude/workflow/manifest.json` porte la version. */
function depotVendore(prefixe, manifeste = JSON.stringify({ version: '0.68.0', fichiers: {} })) {
  const cwd = dossierJetable(prefixe);
  initDepot(cwd);
  if (manifeste !== null) {
    mkdirSync(join(cwd, '.claude', 'workflow'), { recursive: true });
    writeFileSync(join(cwd, '.claude', 'workflow', 'manifest.json'), manifeste);
  }
  return cwd;
}

cas("P21/T6 incident.mjs : en-tête complet dans un dépôt vendoré — date, projet, ligne `Workflow` (version du manifeste), plan, environnement, étape, nature ; trois sections vides ; chemin affiché", () => {
  const cwd = depotVendore('workflow-incident-vendore-');
  const r = lancer(INCIDENT, ['hook-refuse-a-tort', '--plan', 'P21/S2/T6', '--environnement', 'Desktop · sous-agent', '--etape', '/fin-de-tache point 8', '--nature', 'environnement'], cwd);
  if (r.code !== 0) return `code 0 attendu, reçu ${r.code}: ${r.sortie}`;
  const aujourdhui = new Date();
  const date = `${aujourdhui.getFullYear()}-${String(aujourdhui.getMonth() + 1).padStart(2, '0')}-${String(aujourdhui.getDate()).padStart(2, '0')}`;
  const rel = `docs/workflow/incidents/${date}-hook-refuse-a-tort.md`;
  if (r.sortie.trim() !== rel) return `le chemin relatif ${rel} attendu en sortie, reçu: ${r.sortie}`;
  if (!existsSync(join(cwd, rel))) return `${rel} absent`;
  const texte = readFileSync(join(cwd, rel), 'utf8').replace(/\r\n/g, '\n');
  const lignes = texte.split('\n');
  if (lignes[0] !== `# Incident workflow — ${date} — hook refuse a tort`) return `titre inattendu: ${lignes[0]}`;
  // La ligne que les incidents n'avaient pas : `Workflow`, avec la version lue dans le manifeste.
  const nom = cwd.split(/[\\/]/).pop();
  if (!lignes.includes(`- Projet : ${nom} · Workflow : v0.68.0 (manifest.json) · Plan : P21/S2/T6`)) return `ligne Projet · Workflow · Plan attendue (projet ${nom}, v0.68.0):\n${texte}`;
  if (!lignes.includes('- Environnement : Desktop · sous-agent')) return `ligne Environnement attendue:\n${texte}`;
  if (!lignes.includes('- Étape : /fin-de-tache point 8 · Nature : environnement')) return `ligne Étape · Nature attendue:\n${texte}`;
  const sections = lignes.filter((l) => l.startsWith('## '));
  if (sections.join('|') !== '## Symptôme|## Preuve|## Sur place') return `trois sections attendues, reçu ${sections.join('|')}`;
  if (/\?/.test(texte)) return `aucun « ? » attendu quand tous les champs sont fournis:\n${texte}`;
  return null;
});

cas("P21/T6 incident.mjs : un fichier existant n'est jamais écrasé (code 2, contenu intact) ; slug, plan, nature, option invalides → code 2, rien d'écrit", () => {
  const cwd = depotVendore('workflow-incident-refus-');
  const premier = lancer(INCIDENT, ['doublon', '--plan', 'P1'], cwd);
  if (premier.code !== 0) return `code 0 attendu au premier appel, reçu ${premier.code}: ${premier.sortie}`;
  const rel = premier.sortie.trim();
  writeFileSync(join(cwd, rel), 'rempli à la main\n');
  const second = lancer(INCIDENT, ['doublon', '--plan', 'P1'], cwd);
  if (second.code !== 2 || !/existe déjà/.test(second.sortie)) return `second appel : code 2 « existe déjà » attendu, reçu ${second.code}: ${second.sortie}`;
  if (readFileSync(join(cwd, rel), 'utf8') !== 'rempli à la main\n') return 'le fichier existant a été écrasé';
  for (const [args, motif] of [
    [[], /usage/], [['Mauvais Slug'], /invalide/], [['ok', '--plan', 'S2'], /--plan attend/], [['ok', '--nature', 'panne'], /--nature attend/],
    [['ok', '--inconnue', 'x'], /option inconnue/], [['ok', '--environnement'], /attend une valeur/],
  ]) {
    const r = lancer(INCIDENT, args, cwd);
    if (r.code !== 2 || !motif.test(r.sortie)) return `${JSON.stringify(args)} : code 2 et ${motif} attendus, reçu ${r.code}: ${r.sortie}`;
  }
  if (readdirSync(join(cwd, 'docs', 'workflow', 'incidents')).length !== 1) return 'un refus ne doit écrire aucun fichier';
  const horsGit = lancer(INCIDENT, ['x'], dossierJetable('workflow-incident-horsgit-'));
  if (horsGit.code !== 2 || !/pas un dépôt git/.test(horsGit.sortie)) return `hors dépôt : code 2 attendu, reçu ${horsGit.code}: ${horsGit.sortie}`;
  return null;
});

cas("P21/T6 incident.mjs : champ illisible ou non fourni → `?` écrit explicitement, jamais omis (manifeste absent, JSON illisible, ni plan ni environnement) ; dépôt source → version de plugin.json ; `--plan —` = aucun plan", () => {
  const ligne = (cwd, rel) => readFileSync(join(cwd, rel.trim()), 'utf8').replace(/\r\n/g, '\n').split('\n');
  // Ni manifeste ni plugin.json : version `?`, plan `?`, environnement `?`, étape et nature `?`.
  const nu = depotVendore('workflow-incident-nu-', null);
  const a = lancer(INCIDENT, ['sans-rien'], nu);
  if (a.code !== 0) return `code 0 attendu, reçu ${a.code}: ${a.sortie}`;
  const nom = nu.split(/[\\/]/).pop();
  const la = ligne(nu, a.sortie);
  if (!la.includes(`- Projet : ${nom} · Workflow : ? · Plan : ?`)) return `« Workflow : ? · Plan : ? » attendu:\n${la.join('\n')}`;
  if (!la.includes('- Environnement : ?') || !la.includes('- Étape : ? · Nature : ?')) return `« ? » attendus pour environnement, étape, nature:\n${la.join('\n')}`;
  // Manifeste illisible : même repli, sans exception.
  const casse = depotVendore('workflow-incident-casse-', '{pas du json');
  const b = lancer(INCIDENT, ['manifeste-casse', '--plan', 'P2/S1'], casse);
  if (b.code !== 0 || !ligne(casse, b.sortie).some((l) => /· Workflow : \? · Plan : P2\/S1$/.test(l))) return `manifeste illisible : « Workflow : ? » attendu, reçu ${b.code}: ${b.sortie}`;
  // Dépôt source : pas de manifeste vendoré, la version vient de plugin/.claude-plugin/plugin.json.
  const source = depotVendore('workflow-incident-source-', null);
  mkdirSync(join(source, 'plugin', '.claude-plugin'), { recursive: true });
  writeFileSync(join(source, 'plugin', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'workflow', version: '0.69.0' }));
  const c = lancer(INCIDENT, ['depot-source', '--plan', '—'], source);
  if (c.code !== 0 || !ligne(source, c.sortie).some((l) => /· Workflow : v0\.69\.0 \(plugin\.json\) · Plan : —$/.test(l))) return `dépôt source : « Workflow : v0.69.0 (plugin.json) · Plan : — » attendu, reçu ${c.code}: ${c.sortie}\n${ligne(source, c.sortie).join('\n')}`;
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// P21/S7 — vague parallèle : `Parallèle : oui`, copies isolées, collecte par fusion, reprise après coupure.
// Les copies sont de VRAIS worktrees (`git worktree add`, branche `worktree-agent-<id>`, dossier
// `.claude/worktrees/agent-<id>` : ce que crée l'outil Agent, sonde du cadrage de P21) ; chaque session factice
// écrit comme une vraie — commits de tâche, bilan dans son `S<k>.md`, preuve N0 jouée DANS sa copie — et n'écrit
// jamais l'index. Anti-raccourci : aucune fusion simulée par des commits écrits directement sur `main`.
// ════════════════════════════════════════════════════════════════════════════════════════════════

const ZONE_PARALLELE = { S1: 'src/a.mjs', S2: 'src/b.mjs', S3: 'src/c.mjs', S4: 'src/d.mjs' };
const SCRIPT_PA = PROCHAINE_ACTION.replaceAll('\\', '/');
/** La vague 1 réduite à S1 · S2 (scénario « vague parallèle à deux sessions »). */
const SANS_S3 = (t) => t
  .replace(/^\| \[S3\][^\n]*\n/m, '')
  .replace('- **Vague 1** : S1 · S2 · S3.', '- **Vague 1** : S1 · S2.')
  .replace(/^ {2}- \*\*S3\*\*[^\n]*\n/m, '')
  .replace('| S1, S2, S3 |', '| S1, S2 |')
  .replace('(après S1, S2, S3)', '(après S1, S2)');
const EN_REQUISE = (t) => t.replace('Preuve N0 : non requise', 'Preuve N0 : requise');

/** Dépôt jetable du plan `moteur-parallele` (P9), branche `main`, tout commité. `gitfile` : `.git` en fichier
 * (dossier Git déplacé, `--separate-git-dir`). `.claude/worktrees/` exclu, comme le fait Claude Code. */
function planParallele(prefixe, { transformer = null, n0 = null, gitfile = false } = {}) {
  const cwd = dossierJetable(prefixe);
  if (gitfile) {
    execFileSync('git', ['init', '-q', '--separate-git-dir', dossierJetable(`${prefixe}gd-`), cwd], { stdio: 'pipe' });
    git(cwd, 'config', 'user.email', 'test@local');
    git(cwd, 'config', 'user.name', 'Test');
  } else {
    initDepot(cwd);
  }
  cpSync(join(FIXTURES, 'plans', 'moteur-parallele'), join(cwd, 'plans', 'P9'), { recursive: true });
  const chemin = join(cwd, 'plans', 'P9', 'index.md');
  const texte = readFileSync(chemin, 'utf8').replace(/\r\n/g, '\n');
  writeFileSync(chemin, transformer ? transformer(texte) : texte);
  mkdirSync(join(cwd, 'src'), { recursive: true });
  mkdirSync(join(cwd, 'docs'), { recursive: true });
  for (const f of Object.values(ZONE_PARALLELE)) writeFileSync(join(cwd, f), 'export const x = 1;\n');
  writeFileSync(join(cwd, 'docs', 'notes.md'), '# Notes\n\nligne commune\n');
  writeFileSync(join(cwd, '.gitignore'), '.claude/n0/\n');
  if (n0) {
    mkdirSync(join(cwd, '.claude'), { recursive: true });
    writeFileSync(join(cwd, '.claude', 'n0.json'), JSON.stringify(n0));
    writeFileSync(join(cwd, 'ok.mjs'), 'process.exit(0);\n');
  }
  commitTout(cwd, 'init');
  git(cwd, 'branch', '-M', 'main');
  const exclude = gitSortie(cwd, 'rev-parse', '--path-format=absolute', '--git-path', 'info/exclude');
  mkdirSync(dirname(exclude), { recursive: true });
  appendFileSync(exclude, '.claude/worktrees/\n');
  return cwd;
}

/** Ce que fait l'outil Agent avec `isolation: "worktree"` : une copie sur sa branche, partie du HEAD local. */
function ouvrirCopie(cwd, agent) {
  const chemin = join(cwd, '.claude', 'worktrees', `agent-${agent}`);
  git(cwd, 'worktree', 'add', '-q', '-b', `worktree-agent-${agent}`, chemin, 'HEAD');
  return chemin;
}

/** Une session factice qui travaille dans sa copie comme une vraie : un commit par tâche (son fichier et son
 * bilan `plans/P9/<id>.md`), puis — `preuve` — N0 `--session` joué dans la copie et sa preuve committée. Jamais
 * l'index, ni `STATUS.md`. `fichier`/`ligne` : écrire ailleurs que dans sa zone (cas du conflit). */
function travaillerDansCopie(copie, id, taches, { preuve = false, fichier = ZONE_PARALLELE[id], ligne = null } = {}) {
  for (const [i, t] of taches.entries()) {
    appendFileSync(join(copie, fichier), ligne ?? `// ${id}/${t}\n`);
    writeFileSync(join(copie, 'plans', 'P9', `${id}.md`), `# ${id}\n\n## Bilan de session\n- ${taches.slice(0, i + 1).join(', ')} faite(s)\n`);
    git(copie, 'add', '--', fichier, `plans/P9/${id}.md`);
    git(copie, 'commit', '-q', '-m', `feat: ${id} ${t}\n\nPlan: P9/${id}/${t}`);
  }
  if (preuve) {
    const r = lancer(N0, ['--session', `P9/${id}`], copie);
    if (r.code !== 0) throw new Error(`N0 de ${id} rouge dans sa copie : ${r.sortie}`);
    git(copie, 'add', '--', `plans/P9/${id}.n0.json`);
    git(copie, 'commit', '-q', '-m', `test(P9): preuve N0 de ${id}`);
  }
}

const lireVague = (cwd) => (existsSync(join(cwd, '.claude', 'vague-en-cours.json')) ? JSON.parse(readFileSync(join(cwd, '.claude', 'vague-en-cours.json'), 'utf8')) : null);
const brancheLocale = (cwd, b) => gitSortie(cwd, 'branch', '--list', b) !== '';
const commitDeSujet = (cwd, sujet) => gitSortie(cwd, 'log', '--format=%H%x09%s').split('\n').map((l) => l.split('\t')).find(([, s]) => s === sujet)?.[0] ?? null;
const ligneP9 = (cwd, id) => readFileSync(join(cwd, 'plans', 'P9', 'index.md'), 'utf8').replace(/\r\n/g, '\n').split('\n').find((l) => l.startsWith(`| [${id}]`));

// ── T15 : lecture de `Parallèle :` ─────────────────────────────────────────────────────────────────

cas('P21/T15 lire-index : `Parallèle : oui` → parallele vrai ; `non`, absente ou illisible → faux (et les copies des mods lisent pareil)', () => {
  const base = readFileSync(join(FIXTURES, 'plans', 'moteur-parallele', 'index.md'), 'utf8').replace(/\r\n/g, '\n');
  const variantes = [
    ['Parallèle : oui', true], ['Parallele : OUI', true], ['Parallèle : non', false], ['', false], ['Parallèle : peut-être', false],
  ];
  for (const [ligne, attendu] of variantes) {
    const texte = base.replace('\nParallèle : oui\n', `\n${ligne}\n`);
    if (texte === base && ligne !== 'Parallèle : oui') throw new Error('fixture moteur-parallele : ligne `Parallèle : oui` introuvable');
    for (const [nom, lecteur] of [['source', { analyserIndex }], ...Object.entries(COPIES_LECTEUR)]) {
      const lu = lecteur.analyserIndex(texte).parallele;
      if (lu !== attendu) return `${nom} : « ${ligne || '(ligne absente)'} » lu ${lu}, attendu ${attendu}`;
    }
  }
  return null;
});

// ── T15 : décision de lancer en parallèle ─────────────────────────────────────────────────────────

cas('0.72.0 Parallèle : oui, une fiche au bandeau `Environnement : Desktop (navigateur requis)` → vague en série, motif nommé ; copie isolée recalée sur la tête au premier geste (nova-os, robots-compagnons, MYO, ETP interactif)', () => {
  const cwd = planParallele('workflow-par-env-');
  const tete = gitSortie(cwd, 'rev-parse', 'HEAD');
  const t = lancerJson(['P9', '--json'], cwd);
  const prompt = t.action?.sessions?.[0]?.prompt ?? '';
  if (t.action?.parallele !== true || !prompt.includes(`git merge --ff-only ${tete}`)) return `prompt de copie recalé sur ${tete} attendu :\n${prompt}`;
  if (!prompt.includes('arrête tout serveur que tu as lancé depuis la copie')) return `consigne d'arrêt des serveurs attendue :\n${prompt}`;
  const fiche = join(cwd, 'plans', 'P9', 'S2.md');
  writeFileSync(fiche, `# S2\n\nModèle : Haiku · Effort : low\nEnvironnement : Desktop (navigateur requis)\n${existsSync(fiche) ? readFileSync(fiche, 'utf8') : ''}`);
  commitTout(cwd, 'S2 exige le navigateur');
  const { action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (action?.action !== 'lancer' || action.parallele !== false) return `lancer en série attendu, reçu ${sortie}`;
  if (!/S2 \(« Desktop \(navigateur requis\) »\)/.test(action.motifSerie ?? '')) return `motif nommant S2 attendu, reçu ${action.motifSerie}`;
  return null;
});

cas('P21/T15 Parallèle : oui, vague de trois sessions disjointes → UN lancer à trois appels, chacun `isolation: "worktree"` avec son prompt de copie', () => {
  const cwd = planParallele('workflow-par-trois-');
  const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (code !== 0 || action?.action !== 'lancer') return `lancer attendu, reçu ${code}: ${sortie}`;
  if (action.parallele !== true || action.motifSerie) return `parallele: true sans motifSerie attendu, reçu ${JSON.stringify({ parallele: action.parallele, motifSerie: action.motifSerie })}`;
  if (action.sessions.map((s) => s.session).join() !== 'S1,S2,S3') return `les trois sessions de la vague attendues, reçu ${action.sessions.map((s) => s.session)}`;
  const modeles = { S1: ['sonnet', 'medium'], S2: ['haiku', 'low'], S3: ['opus', 'high'] };
  for (const s of action.sessions) {
    const a = s.agent;
    if (a?.isolation !== 'worktree' || a.subagent_type !== 'general-purpose' || a.model !== modeles[s.session][0] || a.effort !== modeles[s.session][1]) return `appel de ${s.session} inattendu : ${JSON.stringify(a)}`;
    for (const m of [`Ouvre plans/P9/${s.session}.md et exécute-le.`, 'Tu travailles dans une copie isolée', "Ne coche pas l'index (plans/P9/index.md)", 'ni `STATUS.md` ni `TASKS.md`', 'le moteur le fait à la collecte', 'Ne pousse pas', 'committe-le sur ta branche', "N0 (n0.mjs) s'exécute au premier plan", 'pas de `rm`', 'Réponse finale en UNE ligne, exactement : VERDICT: PASS|FAIL|QUESTION']) {
      if (!s.prompt?.includes(m)) return `prompt de ${s.session} sans « ${m} » :\n${s.prompt}`;
    }
    if (/n'ouvre AUCUN worktree/.test(s.prompt)) return `le prompt d'une copie ne doit pas interdire le worktree :\n${s.prompt}`;
  }
  if (!action.texte.includes('   En parallèle : les 3 sessions partent ensemble, chacune dans sa copie isolée du dépôt ; le moteur fusionne chaque copie dans `main` à la collecte.')) return `annonce du parallèle absente :\n${action.texte}`;
  if (action.texte.split('\n')[0] !== 'lancer — vague 1 : S1, S2, S3') return `première ligne inchangée attendue, reçu ${action.texte.split('\n')[0]}`;
  // Sortie texte : appel lisible avec l'isolation, prompt en clair, ligne JSON des sessions sans les prompts.
  const t = lancer(PROCHAINE_ACTION, ['P9'], cwd).sortie;
  for (const m of ['S1 → subagent_type: general-purpose · model: sonnet · effort: medium · isolation: worktree', '--- prompt S2 ---', '--- fin du prompt S3 ---', `après chaque appel : node ${SCRIPT_PA} P9 --appliquer --lancee S<k> --agent <id>`]) {
    if (!t.includes(m)) return `sortie texte sans « ${m} » :\n${t}`;
  }
  const ligneSessions = t.split('\n').find((l) => l.startsWith('sessions: '));
  if (!ligneSessions || ligneSessions.includes('"prompt"')) return `la ligne JSON des sessions ne recopie pas les prompts : ${ligneSessions}`;
  return null;
});

cas('P21/T15 plan sans ligne `Parallèle :` (et `Parallèle : non`) → action ET texte identiques à 0.68.0, octet pour octet (sortie capturée avant S7)', () => {
  const attendu = JSON.parse(readFileSync(join(FIXTURES, 'plans', 'moteur-parallele-attendu-serie.json'), 'utf8'));
  for (const ligne of ['', 'Parallèle : non\n']) {
    const cwd = planParallele('workflow-par-serie-', { transformer: (t) => t.replace('Parallèle : oui\n', ligne).replace('Workflow : v0.39.0\n', '') });
    const { action, sortie } = lancerJson(['P9', '--json'], cwd);
    if (JSON.stringify(action) !== JSON.stringify(attendu.json)) return `JSON différent de 0.68.0 (« ${ligne.trim() || 'ligne absente'} ») :\n--- attendu ---\n${JSON.stringify(attendu.json)}\n--- reçu ---\n${sortie}`;
    const texte = lancer(PROCHAINE_ACTION, ['P9'], cwd).sortie;
    if (texte !== attendu.texte) return `texte différent de 0.68.0 (« ${ligne.trim() || 'ligne absente'} ») :\n--- attendu ---\n${attendu.texte}\n--- reçu ---\n${texte}`;
    const etat = JSON.parse(lancer(PROCHAINE_ACTION, ['P9', '--etat'], cwd).sortie);
    if ('parallele' in etat || 'vagueEnCours' in etat) return `l'état d'un plan série ne porte pas les champs du parallèle : ${Object.keys(etat)}`;
  }
  return null;
});

cas('P21/T15 zones qui se recoupent (préfixe commun) → `lancer` en série : une session, motif nommé dans l\'action et l\'annonce ; le vérificateur l\'avertit dès la rédaction', () => {
  const recoupe = (t) => t.replace('| `src/b.mjs` · `docs/` |', '| `src/` · `docs/` |');
  const cwd = planParallele('workflow-par-recoupe-', { transformer: recoupe });
  const { action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (action?.action !== 'lancer' || action.parallele !== false) return `lancer en série (parallele: false) attendu, reçu: ${sortie}`;
  if (action.sessions.map((s) => s.session).join() !== 'S1') return `une seule session (S1) attendue, reçu ${action.sessions.map((s) => s.session)}`;
  if (action.sessions[0].agent?.isolation || action.sessions[0].prompt) return `une session en série n'a ni isolation ni prompt de copie : ${JSON.stringify(action.sessions[0])}`;
  if (!/^zones qui se recoupent — S1 \(`src\/a\.mjs`\) et S2 \(`src\/`\) ; S2 \(`src\/`\) et S3 \(`src\/c\.mjs`\)/.test(action.motifSerie ?? '')) return `motif inattendu : ${action.motifSerie}`;
  if (!action.texte.includes(`   En série (plan \`Parallèle : oui\`) : ${action.motifSerie}.`)) return `motif absent de l'annonce :\n${action.texte}`;
  const verif = (c) => JSON.parse(lancer(join(BIN, 'verifier-plan.mjs'), ['P9', '--json'], c).sortie).avertissements.filter((a) => /Parallèle : oui/.test(a));
  const avert = verif(cwd);
  if (!avert.some((a) => a === 'Vague 1 (Parallèle : oui) : zones de S1 et S2 qui se recoupent (`src/a.mjs` / `src/`) — le moteur lancera cette vague en série')) return `avertissement du vérificateur absent : ${JSON.stringify(avert)}`;
  // Témoins : zones disjointes → aucun avertissement ; mêmes zones sans `Parallèle : oui` → aucun non plus.
  if (verif(planParallele('workflow-par-recoupe-t1-')).length > 0) return 'zones disjointes : aucun avertissement attendu';
  if (verif(planParallele('workflow-par-recoupe-t2-', { transformer: (t) => recoupe(t).replace('Parallèle : oui\n', '') })).length > 0) return 'plan série : aucun avertissement de recoupement attendu';
  // `src/a` ne recoupe pas `src/ab.mjs` : préfixe de CHEMIN, au séparateur près.
  const voisin = planParallele('workflow-par-recoupe-t3-', { transformer: (t) => t.replace('| `src/b.mjs` · `docs/` |', '| `src/a.mjs.bak` · `docs/` |') });
  if (lancerJson(['P9', '--json'], voisin).action?.parallele !== true) return '`src/a.mjs.bak` ne recoupe pas `src/a.mjs` : parallèle attendu';
  return null;
});

cas('P21/T15 `.git` en fichier (dossier Git déplacé) → `lancer` en série, motif « lance rapatrier-git.mjs --appliquer <projet> »', () => {
  const cwd = planParallele('workflow-par-gitfile-', { gitfile: true });
  const { action, sortie } = lancerJson(['P9', '--json'], cwd);
  if (action?.action !== 'lancer' || action.parallele !== false || action.sessions.length !== 1) return `lancer en série d'une session attendu, reçu: ${sortie}`;
  const m = /^le `\.git` de ce dépôt est un fichier \(dossier Git déplacé\) : l'outil Agent refuse d'y ouvrir une copie isolée — lance `node (.+)\/rapatrier-git\.mjs --appliquer (.+)`, puis relance le moteur$/.exec(action.motifSerie ?? '');
  if (!m) return `motif inattendu : ${action.motifSerie}`;
  if (m[1] !== BIN.replaceAll('\\', '/')) return `le script cité doit être celui voisin du moteur (${BIN}), reçu ${m[1]}`;
  if (!existsSync(join(m[1], 'rapatrier-git.mjs'))) return `rapatrier-git.mjs introuvable à côté du moteur : ${m[1]}`;
  if (realpathSync(m[2]).toLowerCase() !== realpathSync(cwd).toLowerCase()) return `le projet cité doit être la racine du dépôt (${cwd}), reçu ${m[2]}`;
  return null;
});

cas('P21/T15 racine introuvable sur un plan `Parallèle : oui` → la question `racine-introuvable` d\'avant, jamais un lancer (amendement : elle précède tout lancer)', () => {
  const cwd = planParallele('workflow-par-sansracine-', { gitfile: true });
  const lie = join(dirname(cwd), `workflow-par-sansracine-lie-${Date.now()}`);
  dossiersTemporaires.push(lie);
  execFileSync('git', ['-C', cwd, 'worktree', 'add', '-q', lie], { stdio: 'pipe' });
  const { action, sortie } = lancerJson(['P9', '--json'], lie);
  if (action?.action !== 'question' || action.options?.source !== 'racine-introuvable') return `question racine-introuvable attendue, reçu: ${sortie}`;
  return null;
});

// ── T16 : inscription, collecte, coupure ──────────────────────────────────────────────────────────

cas('P21/T16 `--lancee S<k> --agent <id>` : inscrite dans .claude/vague-en-cours.json (non suivi, aucun commit) → `attendre`, jamais relancée ; refus d\'usage nommés', () => {
  const cwd = planParallele('workflow-par-inscrire-');
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  ouvrirCopie(cwd, 'a1');
  const r1 = appliquerJson(cwd, ['--lancee', 'S1', '--agent', 'a1']);
  if (r1.action?.action !== 'attendre') return `attendre attendu après une inscription, reçu: ${r1.sortie}`;
  if (r1.action.sessions.map((s) => s.session).join() !== 'S1' || r1.action.nonInscrites?.join() !== 'S2,S3') return `S1 en cours, S2 et S3 non inscrites attendues : ${JSON.stringify(r1.action)}`;
  if (!r1.appliques.some((l) => l === `S1 inscrite en cours dans .claude/vague-en-cours.json (agent a1, branche worktree-agent-a1)`)) return `journal sans l'inscription : ${JSON.stringify(r1.appliques)}`;
  const v = lireVague(cwd);
  if (v?.plan !== 'P9' || v.vague !== 1 || v.sessions.S1?.agent !== 'a1' || v.sessions.S1.branche !== 'worktree-agent-a1' || !v.sessions.S1.heure) return `fichier inattendu : ${JSON.stringify(v)}`;
  if (gitSortie(cwd, 'rev-parse', 'HEAD') !== avant) return "l'inscription ne committe rien (fichier non suivi)";
  for (const [id, ag] of [['S2', 'b2'], ['S3', 'c3']]) { ouvrirCopie(cwd, ag); appliquerJson(cwd, ['--lancee', id, '--agent', ag]); }
  const lecture = lancerJson(['P9', '--json'], cwd);
  if (lecture.action?.action !== 'attendre' || lecture.action.sessions.map((s) => s.session).join() !== 'S1,S2,S3' || lecture.action.nonInscrites) return `attendre S1, S2, S3 attendu (lecture seule), reçu: ${lecture.sortie}`;
  for (const m of ['   S1, S2, S3 tournent dans leur copie isolée', `\`node ${SCRIPT_PA} P9 --appliquer --collecter S<k>\``]) {
    if (!lecture.action.texte.includes(m)) return `texte d'attente sans « ${m} » :\n${lecture.action.texte}`;
  }
  if (appliquerJson(cwd, ['--lancee', 'S1', '--agent', 'a1']).appliques.join() !== 'S1 déjà inscrite en cours (agent a1) — rien à écrire') return 'une inscription répétée est idempotente';
  const refus = [
    [['--lancee', 'S4', '--agent', 'z9'], /S4 n'est pas à lancer|vague 2/],
    [['--lancee', 'S1'], /--lancee S<k> et --agent <identifiant> vont ensemble/],
    [['--collecter', 'S1', '--lancee', 'S2', '--agent', 'x'], /s'excluent/],
  ];
  for (const [extra, motif] of refus) {
    const r = lancer(PROCHAINE_ACTION, ['P9', '--appliquer', ...extra], cwd);
    if (r.code !== 2 || !motif.test(r.sortie)) return `refus code 2 /${motif.source}/ attendu pour ${extra.join(' ')}, reçu ${r.code}: ${r.sortie}`;
  }
  const serie = planParallele('workflow-par-inscrire-serie-', { transformer: (t) => t.replace('Parallèle : oui\n', '') });
  const r = lancer(PROCHAINE_ACTION, ['P9', '--appliquer', '--lancee', 'S1', '--agent', 'a1'], serie);
  if (r.code !== 2 || !/n'est pas `Parallèle : oui`/.test(r.sortie)) return `plan série : refus attendu, reçu ${r.code}: ${r.sortie}`;
  writeFileSync(join(cwd, '.claude', 'vague-en-cours.json'), '{ illisible');
  const illisible = lancer(PROCHAINE_ACTION, ['P9', '--json'], cwd);
  if (illisible.code !== 2 || !/vague-en-cours\.json illisible/.test(illisible.sortie)) return `fichier illisible : erreur nommée (code 2) attendue, reçu ${illisible.code}: ${illisible.sortie}`;
  return null;
});

cas('P21/T16 scénario vague parallèle à deux sessions (vrais worktrees) : premier verdict → l\'autre n\'est pas relancée ; les deux collectées → deux lignes cochées à la même collecte, preuves valides après fusion, valider-n0 ne boucle pas', () => {
  const cwd = planParallele('workflow-par-scenario-', { transformer: (t) => EN_REQUISE(SANS_S3(t)), n0: N0_VERT });
  const lancement = lancerJson(['P9', '--json'], cwd);
  if (lancement.action?.action !== 'lancer' || lancement.action.parallele !== true || lancement.action.sessions.map((s) => s.session).join() !== 'S1,S2') return `lancer parallèle S1, S2 attendu, reçu: ${lancement.sortie}`;
  const copie1 = ouvrirCopie(cwd, 'a1');
  appliquerJson(cwd, ['--lancee', 'S1', '--agent', 'a1']);
  const copie2 = ouvrirCopie(cwd, 'b2');
  if (appliquerJson(cwd, ['--lancee', 'S2', '--agent', 'b2']).action?.action !== 'attendre') return 'attendre attendu une fois les deux inscrites';
  travaillerDansCopie(copie1, 'S1', ['T1', 'T2'], { preuve: true });
  travaillerDansCopie(copie2, 'S2', ['T3'], { preuve: true });
  // Premier verdict : S1 collectée, S2 tourne encore.
  const c1 = appliquerJson(cwd, ['--collecter', 'S1']);
  if (c1.code !== 0 || c1.action?.action !== 'attendre' || c1.action.sessions.map((s) => s.session).join() !== 'S2') return `après la collecte de S1 : attendre S2 attendu (jamais un lancer), reçu: ${c1.sortie}`;
  const fusion1 = commitDeSujet(cwd, 'Fusion P9/S1');
  if (!fusion1) return `commit de fusion « Fusion P9/S1 » absent : ${JSON.stringify(c1.appliques)}`;
  if (messageDe(cwd, fusion1) !== 'Fusion P9/S1\n\nPlan: P9/S1') return `message de fusion inattendu : ${JSON.stringify(messageDe(cwd, fusion1))}`;
  if (gitSortie(cwd, 'rev-list', '--parents', '-n', '1', fusion1).split(' ').length !== 3) return 'merge --no-ff attendu : un commit de fusion à deux parents';
  if (existsSync(copie1) || brancheLocale(cwd, 'worktree-agent-a1')) return 'copie et branche de S1 retirées attendues après la fusion';
  if (!/\| \[ \] \|/.test(ligneP9(cwd, 'S1'))) return `S1 ne se coche pas tant que S2 tourne : ${ligneP9(cwd, 'S1')}`;
  if (verifierPreuve(cwd, 'P9/S1').ok !== true) return `preuve de S1 invalide après fusion : ${JSON.stringify(verifierPreuve(cwd, 'P9/S1'))}`;
  if (Object.keys(lireVague(cwd)?.sessions ?? {}).join() !== 'S2') return `seule S2 reste inscrite : ${JSON.stringify(lireVague(cwd))}`;
  const relu = lancerJson(['P9', '--json'], cwd);
  if (relu.action?.action !== 'attendre') return `un rappel du moteur ne relance pas S2 : ${relu.sortie}`;
  // Second verdict : la vague est collectée, cochée en une fois.
  const c2 = appliquerJson(cwd, ['--collecter', 'S2']);
  if (c2.code !== 0) return `code ${c2.code} : ${c2.sortie}`;
  const date = new RegExp(`\\| \\[x\\] (${SANS_DATE}) \\|`);
  const d1 = date.exec(ligneP9(cwd, 'S1'))?.[1];
  const d2 = date.exec(ligneP9(cwd, 'S2'))?.[1];
  if (!d1 || d1 !== d2) return `S1 et S2 cochées à la même date attendues : ${ligneP9(cwd, 'S1')} / ${ligneP9(cwd, 'S2')}`;
  const coches = c2.appliques.filter((l) => /^S[12] cochée \[x\]/.test(l));
  if (coches.length !== 2) return `les deux coches dans la MÊME collecte attendues : ${JSON.stringify(c2.appliques)}`;
  if (c2.appliques.some((l) => /N0 de/.test(l))) return `valider-n0 ne doit pas rejouer N0 (preuves valides après fusion) : ${JSON.stringify(c2.appliques)}`;
  for (const id of ['S1', 'S2']) if (verifierPreuve(cwd, `P9/${id}`).ok !== true) return `preuve de ${id} invalide après les deux fusions`;
  if (gitSortie(cwd, 'log', '--format=%B').includes('Plan: P9/S2/\n') || messageDe(cwd, commitDeSujet(cwd, 'Fusion P9/S2')) !== 'Fusion P9/S2\n\nPlan: P9/S2') return 'message de fusion de S2 inattendu';
  if (existsSync(join(cwd, '.claude', 'vague-en-cours.json'))) return 'fichier de vague supprimé attendu une fois la vague collectée';
  if (existsSync(copie2) || brancheLocale(cwd, 'worktree-agent-b2')) return 'copie et branche de S2 retirées attendues';
  if (c2.action?.action !== 'relire' || c2.action.sessions.map((s) => s.session).join() !== 'S1') return `relire S1 attendu (S2 low, sans chemin sensible), reçu: ${c2.sortie}`;
  if (!depotPropre(cwd)) return `arbre sale après la collecte : ${gitSortie(cwd, 'status', '--porcelain')}`;
  // Les sessions n'ont jamais écrit l'index : il n'est modifié que par les coches du moteur.
  const auteurs = gitSortie(cwd, 'log', '--format=%s', '--', 'plans/P9/index.md').split('\n');
  if (auteurs.some((s) => !/^plan\(P9\): S[12] faite$|^init$/.test(s))) return `l'index ne doit être écrit que par le moteur : ${auteurs.join(' | ')}`;
  return null;
});

/** Deux copies qui écrivent la même ligne de `docs/notes.md` : S1 fusionnée, S2 en conflit. */
function vagueEnConflit(prefixe) {
  const cwd = planParallele(prefixe, { transformer: SANS_S3 });
  const copie1 = ouvrirCopie(cwd, 'a1');
  appliquerJson(cwd, ['--lancee', 'S1', '--agent', 'a1']);
  const copie2 = ouvrirCopie(cwd, 'b2');
  appliquerJson(cwd, ['--lancee', 'S2', '--agent', 'b2']);
  const ecrire = (copie, id, taches, texte) => {
    writeFileSync(join(copie, 'docs', 'notes.md'), `# Notes\n\n${texte}\n`);
    travaillerDansCopie(copie, id, taches);
    git(copie, 'add', '--', 'docs/notes.md');
    git(copie, 'commit', '-q', '-m', `docs: ${id}`);
  };
  ecrire(copie1, 'S1', ['T1', 'T2'], 'version de S1');
  ecrire(copie2, 'S2', ['T3'], 'version de S2');
  const c1 = appliquerJson(cwd, ['--collecter', 'S1']);
  const c2 = appliquerJson(cwd, ['--collecter', 'S2']);
  return { cwd, copie2, c1, c2 };
}

cas('P21/T16 conflit de fusion → `merge --abort`, copie et branche conservées, question `fusion-conflit` (deux options), rendue à l\'identique au rappel', () => {
  const { cwd, copie2, c1, c2 } = vagueEnConflit('workflow-par-conflit-');
  if (c1.action?.action !== 'attendre') return `S1 fusionnée sans conflit, puis attendre S2 : ${c1.sortie}`;
  if (!c2.appliques.some((l) => l === 'S2 : fusion de worktree-agent-b2 en conflit (docs/notes.md) — git merge --abort, copie et branche conservées')) return `journal du conflit absent : ${JSON.stringify(c2.appliques)}`;
  const attendue = {
    source: 'fusion-conflit', entete: 'P9/S2',
    question: 'La copie de S2 ne se fusionne pas dans main sans conflit (docs/notes.md) : que fait-on ?',
    options: [
      `1. Résoudre à la main : \`git merge --no-ff -m "Fusion P9/S2" worktree-agent-b2\` (jamais \`Plan: P9/S2/\` dans ce message), régler les conflits, committer, puis relancer \`node ${SCRIPT_PA} P9 --appliquer --collecter S2\` — débloque S2`,
      `2. Relancer S2 en série sur \`main\` : \`node ${SCRIPT_PA} P9 --appliquer --relancer-en-serie S2\` — sa copie et la branche worktree-agent-b2 restent en place (à supprimer à la main) — débloque S2`,
    ],
    reste: 'rien',
  };
  const v = verifierQuestion(c2, attendue);
  if (v) return v;
  if (!existsSync(copie2) || !brancheLocale(cwd, 'worktree-agent-b2')) return 'copie et branche de S2 conservées attendues';
  if (existsSync(join(cwd, '.git', 'MERGE_HEAD'))) return 'aucune fusion en cours ne doit rester (merge --abort)';
  if (gitSortie(cwd, 'status', '--porcelain', '--untracked-files=no') !== '') return `arbre suivi propre attendu après l'abandon : ${gitSortie(cwd, 'status', '--porcelain')}`;
  if (!/\| \[ \] \|/.test(ligneP9(cwd, 'S1'))) return 'S1 ne se coche pas tant que la vague a une copie en conflit';
  if (lireVague(cwd)?.sessions?.S2?.conflit?.fichiers?.join() !== 'docs/notes.md') return `conflit noté dans l'inscription attendu : ${JSON.stringify(lireVague(cwd))}`;
  return verifierQuestion(lancerJson(['P9', '--json'], cwd), attendue);
});

cas('P21/T16 conflit, option 1 : fusion réglée à la main puis `--collecter` → rien à refusionner, copie et branche retirées, vague cochée', () => {
  const { cwd, copie2 } = vagueEnConflit('workflow-par-conflit-main-');
  try { git(cwd, 'merge', '--no-ff', '-m', 'Fusion P9/S2', 'worktree-agent-b2'); } catch { /* conflit attendu */ }
  writeFileSync(join(cwd, 'docs', 'notes.md'), '# Notes\n\nversion de S1\nversion de S2\n');
  git(cwd, 'add', '--', 'docs/notes.md');
  git(cwd, 'commit', '-q', '--no-edit');
  const r = appliquerJson(cwd, ['--collecter', 'S2']);
  if (!r.appliques.includes("S2 : worktree-agent-b2 n'a aucun commit à fusionner")) return `fusion déjà faite : rien à refusionner attendu, reçu ${JSON.stringify(r.appliques)}`;
  if (existsSync(copie2) || brancheLocale(cwd, 'worktree-agent-b2')) return 'copie et branche retirées attendues';
  if (existsSync(join(cwd, '.claude', 'vague-en-cours.json'))) return 'fichier de vague supprimé attendu';
  if (!/\[x\]/.test(ligneP9(cwd, 'S1')) || !/\[x\]/.test(ligneP9(cwd, 'S2'))) return `S1 et S2 cochées attendues : ${ligneP9(cwd, 'S1')} / ${ligneP9(cwd, 'S2')}`;
  return null;
});

cas('P21/T16 conflit, option 2 : `--relancer-en-serie S2` → désinscrite, lancée seule dans l\'arbre courant (motif), marque retirée une fois faite', () => {
  const { cwd, copie2 } = vagueEnConflit('workflow-par-conflit-serie-');
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), REVUE_COMPLETE); // S1, fusionnée, est relue avant tout lancer
  const r = appliquerJson(cwd, ['--relancer-en-serie', 'S2']);
  if (r.action?.action !== 'lancer' || r.action.parallele !== false || r.action.sessions.map((s) => s.session).join() !== 'S2') return `lancer en série de S2 attendu, reçu: ${r.sortie}`;
  if (r.action.motifSerie !== 'S2 relancée en série après un conflit de fusion') return `motif inattendu : ${r.action.motifSerie}`;
  if (!existsSync(copie2) || !brancheLocale(cwd, 'worktree-agent-b2')) return 'la copie et la branche restent en place pour mémoire';
  const v = lireVague(cwd);
  if (Object.keys(v?.sessions ?? {}).length !== 0 || v?.serie?.join() !== 'S2') return `S2 désinscrite et marquée série attendue : ${JSON.stringify(v)}`;
  // La session série, sur main : elle committe sa tâche et coche sa ligne, comme en 0.68.0.
  appendFileSync(join(cwd, 'src', 'b.mjs'), '// S2/T3 en série\n');
  git(cwd, 'add', '--', 'src/b.mjs');
  git(cwd, 'commit', '-q', '-m', 'feat: S2 T3\n\nPlan: P9/S2/T3');
  writeFileSync(join(cwd, 'plans', 'P9', 'index.md'), readFileSync(join(cwd, 'plans', 'P9', 'index.md'), 'utf8').replace(/(\| \[S2\][^\n]*)\| \[ \] \|/, '$1| [x] 2026-11-25 |'));
  git(cwd, 'add', '--', 'plans/P9/index.md');
  git(cwd, 'commit', '-q', '-m', 'plan(P9): S2 faite\n\nPlan: P9/S2/T3');
  const apres = appliquerJson(cwd);
  if (!apres.appliques.includes('S2 : faite(s), marque série retirée de .claude/vague-en-cours.json')) return `marque série retirée attendue : ${JSON.stringify(apres.appliques)}`;
  if (existsSync(join(cwd, '.claude', 'vague-en-cours.json'))) return 'fichier de vague supprimé attendu une fois la marque retirée';
  return null;
});

cas('P21/T16 coupure d\'une session inscrite → ses commits partiels fusionnés d\'abord, puis `relancer-interrompue` (hors budget) ; toute la vague coupée se traite session par session', () => {
  const cwd = planParallele('workflow-par-coupure-', { transformer: SANS_S3 });
  const copie1 = ouvrirCopie(cwd, 'a1');
  appliquerJson(cwd, ['--lancee', 'S1', '--agent', 'a1']);
  ouvrirCopie(cwd, 'b2');
  appliquerJson(cwd, ['--lancee', 'S2', '--agent', 'b2']);
  travaillerDansCopie(copie1, 'S1', ['T1']); // T2 jamais commitée : coupure en cours de session
  const r1 = appliquerJson(cwd, ['--interruption', 'S1', '--agent', 'a1']);
  if (r1.action?.action !== 'relancer-interrompue' || r1.action.session !== 'S1') return `relancer-interrompue S1 attendu (même S2 en cours), reçu: ${r1.sortie}`;
  if (!commitDeSujet(cwd, 'Fusion P9/S1')) return `fusion des commits partiels de S1 attendue : ${JSON.stringify(r1.appliques)}`;
  if (!gitSortie(cwd, 'log', '--format=%B').includes('Plan: P9/S1/T1')) return 'le commit de T1 doit être sur main après la fusion';
  const echec = readFileSync(join(cwd, 'plans', 'P9', 'S1.echec.md'), 'utf8');
  for (const m of ['Nature : interruption', 'Tentatives : reprise=0 enquete=0', 'Blocage : coupure par quota pendant T2', 'Agent : a1']) if (!echec.includes(m)) return `rapport de coupure sans « ${m} » :\n${echec}`;
  if (r1.appliques.findIndex((l) => /copie fusionnée/.test(l)) > r1.appliques.findIndex((l) => /interruption de S1 consignée/.test(l))) return `la fusion précède la consignation : ${JSON.stringify(r1.appliques)}`;
  if (existsSync(copie1) || Object.keys(lireVague(cwd).sessions).join() !== 'S2') return 'S1 désinscrite, copie retirée ; S2 toujours inscrite';
  const r2 = appliquerJson(cwd, ['--interruption', 'S2', '--agent', 'b2']);
  if (!r2.appliques.includes("S2 : worktree-agent-b2 n'a aucun commit à fusionner")) return `S2 coupée sans commit : rien à fusionner attendu, reçu ${JSON.stringify(r2.appliques)}`;
  if (!existsSync(join(cwd, 'plans', 'P9', 'S2.echec.md')) || existsSync(join(cwd, '.claude', 'vague-en-cours.json'))) return 'S2 consignée et vague vidée attendues';
  if (r2.action?.action !== 'relancer-interrompue' || r2.action.session !== 'S1') return `relancer-interrompue S1 d'abord (ordre de la vague), reçu: ${r2.sortie}`;
  return null;
});

cas('P21/T16 clôture refusée tant qu\'une session reste inscrite dans .claude/vague-en-cours.json (motif explicite) ; sans elle, `--cloture-faite` clôt', () => {
  const toutFait = (t) => t.replaceAll('| [ ] |', '| [x] 2026-11-25 |').replaceAll('| medium |', '| low |').replaceAll('| high |', '| low |');
  const cwd = planParallele('workflow-par-cloture-', { transformer: toutFait });
  mkdirSync(join(cwd, '.claude'), { recursive: true });
  writeFileSync(join(cwd, '.claude', 'vague-en-cours.json'), JSON.stringify({ plan: 'P9', vague: 1, sessions: { S1: { agent: 'a1', branche: 'worktree-agent-a1', heure: '2026-11-25T10:00:00Z' } }, serie: [] }));
  const r = appliquerJson(cwd, ['--cloture-faite']);
  if (r.action?.action !== 'cloturer') return `cloturer (refusé) attendu, reçu: ${r.sortie}`;
  if (!/`--cloture-faite` refusé : reste à trier \(S1 encore inscrite dans \.claude\/vague-en-cours\.json\)/.test(r.action.avertissement ?? '')) return `refus motivé attendu : ${r.action.avertissement}`;
  if (!r.action.texte.includes(`   - vague parallèle non collectée : S1 encore inscrite(s) dans .claude/vague-en-cours.json — la clôture est refusée tant qu'il en reste : collecter chacune (\`node ${SCRIPT_PA} P9 --appliquer --collecter S<k>\`)`)) return `ligne de clôture attendue :\n${r.action.texte}`;
  if (/^Clos\s*:/m.test(readFileSync(join(cwd, 'plans', 'P9', 'index.md'), 'utf8'))) return 'aucun `Clos :` ne doit être posé';
  rmSync(join(cwd, '.claude', 'vague-en-cours.json'));
  const temoin = appliquerJson(cwd, ['--cloture-faite']);
  if (temoin.action?.action !== 'fini') return `témoin : sans inscription, la clôture aboutit (fini), reçu: ${temoin.sortie}`;
  return null;
});

// ── P22/S1 : les copies de session sont vraiment retirées ─────────────────────────────────────────────
// Vrais worktrees (`ouvrirCopie`), état jugé sur le disque : `existsSync` du dossier ET `git branch --list` —
// une ligne « retirée » ne prouve rien (c'est le faux succès d'avant, côté inverse).

const planCopies = (prefixe, options = {}) => {
  const cwd = planParallele(prefixe, { transformer: SANS_S3, ...options });
  appendFileSync(join(cwd, '.gitignore'), 'node_modules/\n');
  commitTout(cwd, 'gitignore node_modules');
  return cwd;
};
const enregistrees = (cwd) => gitSortie(cwd, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9).replaceAll('\\', '/'));
const estEnregistree = (cwd, dossier) => enregistrees(cwd).some((c) => c.toLowerCase() === dossier.replaceAll('\\', '/').toLowerCase());
const remplirDossierIgnore = (copie) => {
  for (let i = 0; i < 40; i++) {
    mkdirSync(join(copie, 'node_modules', `pkg${i}`, 'lib'), { recursive: true });
    writeFileSync(join(copie, 'node_modules', `pkg${i}`, 'lib', 'index.js'), 'module.exports = 1;\n');
  }
};
const retirerCopies = (cwd) => lancer(PROCHAINE_ACTION, ['--retirer-copies'], cwd);

cas('P22/T1 copie propre (dossier ignoré volumineux, verrou de l\'outil Agent) → retirée dossier compris, enregistrement et branche partis', () => {
  const cwd = planCopies('workflow-p22-propre-');
  const copie = ouvrirCopie(cwd, 'a1');
  appliquerJson(cwd, ['--lancee', 'S1', '--agent', 'a1']);
  travaillerDansCopie(copie, 'S1', ['T1']);
  remplirDossierIgnore(copie);
  git(cwd, 'worktree', 'lock', '--reason', 'claude agent agent-a1 (pid 1)', copie); // ce que pose l'outil Agent
  const r = appliquerJson(cwd, ['--collecter', 'S1']);
  if (r.code !== 0) return `code ${r.code} : ${r.sortie}`;
  if (existsSync(copie)) return `le dossier ${copie} doit avoir disparu (node_modules compris) : ${JSON.stringify(r.appliques)}`;
  if (brancheLocale(cwd, 'worktree-agent-a1')) return 'la branche worktree-agent-a1 doit être supprimée';
  if (enregistrees(cwd).some((c) => c.endsWith('/agent-a1'))) return `l'enregistrement doit être parti : ${enregistrees(cwd)}`;
  if (!r.appliques.some((l) => /^S1 : copie .*\/agent-a1 retirée$/.test(l))) return `ligne « retirée » attendue : ${JSON.stringify(r.appliques)}`;
  if (!r.appliques.includes('S1 : branche worktree-agent-a1 supprimée')) return `ligne « branche supprimée » attendue : ${JSON.stringify(r.appliques)}`;
  if (!readFileSync(join(cwd, 'src', 'a.mjs'), 'utf8').includes('// S1/T1')) return 'le commit de S1 doit être fusionné dans main';
  if (r.appliques.some((l) => /à retirer à la main/.test(l))) return `plus jamais « à retirer à la main » : ${JSON.stringify(r.appliques)}`;
  return null;
});

cas('P22/T1 copie avec du travail non fusionné (fichier non suivi non ignoré, fichier suivi modifié) → conservée, fichiers nommés ; retirée dès qu\'il n\'en reste plus', () => {
  const cwd = planCopies('workflow-p22-sale-');
  const copie = ouvrirCopie(cwd, 'a1');
  appliquerJson(cwd, ['--lancee', 'S1', '--agent', 'a1']);
  travaillerDansCopie(copie, 'S1', ['T1']);
  remplirDossierIgnore(copie); // ignoré : ne compte pas
  writeFileSync(join(copie, 'notes-locales.txt'), 'à garder\n');
  appendFileSync(join(copie, 'src', 'a.mjs'), '// modifié après le commit\n');
  const r = appliquerJson(cwd, ['--collecter', 'S1']);
  if (!existsSync(join(copie, 'notes-locales.txt')) || !existsSync(join(copie, 'node_modules'))) return 'la copie doit être intacte : rien de non fusionné ne se perd';
  const ligne = r.appliques.find((l) => /^S1 : copie .* conservée : fichiers non fusionnés/.test(l));
  if (!ligne || !ligne.includes('notes-locales.txt') || !ligne.includes('src/a.mjs')) return `ligne nommant les deux fichiers attendue : ${JSON.stringify(r.appliques)}`;
  if (ligne.includes('node_modules')) return `un dossier ignoré ne compte pas : ${ligne}`;
  if (!estEnregistree(cwd, copie) || !brancheLocale(cwd, 'worktree-agent-a1')) return 'copie enregistrée et branche conservées attendues';
  // Une copie enregistrée d'une session déjà fusionnée mais qui porte du travail : le balayage la nomme, ne la touche pas.
  const seul = retirerCopies(cwd);
  if (!existsSync(join(copie, 'notes-locales.txt')) || !/conservée : fichiers non fusionnés/.test(seul.sortie)) return `le balayage ne touche pas une copie qui porte du travail :\n${seul.sortie}`;
  // Le travail rangé (supprimé / rétabli), le geste autonome reprend la copie.
  rmSync(join(copie, 'notes-locales.txt'));
  git(copie, 'checkout', '--', 'src/a.mjs');
  const apres = retirerCopies(cwd);
  if (apres.code !== 0) return `sortie 0 attendue une fois la copie propre, reçu ${apres.code} :\n${apres.sortie}`;
  if (existsSync(copie) || brancheLocale(cwd, 'worktree-agent-a1') || enregistrees(cwd).some((c) => c.endsWith('/agent-a1'))) return `copie, branche et enregistrement partis attendus :\n${apres.sortie}`;
  return null;
});

cas('P22/T1 git a retiré l\'enregistrement mais pas le contenu (fichier .git supprimé, prune) → dossier supprimé, branche supprimée', () => {
  const cwd = planCopies('workflow-p22-reste-');
  const copie = ouvrirCopie(cwd, 'a1');
  appliquerJson(cwd, ['--lancee', 'S1', '--agent', 'a1']);
  travaillerDansCopie(copie, 'S1', ['T1']);
  remplirDossierIgnore(copie);
  rmSync(join(copie, '.git'));
  git(cwd, 'worktree', 'prune');
  if (enregistrees(cwd).some((c) => c.endsWith('/agent-a1'))) return 'prémisse du cas : l\'enregistrement doit être parti';
  if (!existsSync(copie)) return 'prémisse du cas : le dossier doit rester';
  const r = appliquerJson(cwd, ['--collecter', 'S1']);
  if (r.code !== 0) return `code ${r.code} : ${r.sortie}`;
  if (existsSync(copie)) return `le dossier restant doit être supprimé : ${JSON.stringify(r.appliques)}`;
  if (brancheLocale(cwd, 'worktree-agent-a1')) return `la branche doit être supprimée : ${JSON.stringify(r.appliques)}`;
  if (!readFileSync(join(cwd, 'src', 'a.mjs'), 'utf8').includes('// S1/T1')) return 'le commit de S1 doit être fusionné dans main';
  if (r.appliques.some((l) => /à retirer à la main/.test(l))) return `plus jamais « à retirer à la main » : ${JSON.stringify(r.appliques)}`;
  return null;
});

cas('P22/T2 `--retirer-copies` : orphelin réduit à un dossier ignoré → retiré, sortie 0 ; sans numéro de plan, aucun commit', () => {
  const cwd = planCopies('workflow-p22-orphelin-');
  const orphelin = join(cwd, '.claude', 'worktrees', 'agent-vieux');
  mkdirSync(join(orphelin, 'node_modules', 'x'), { recursive: true });
  writeFileSync(join(orphelin, 'node_modules', 'x', 'y.js'), '1\n');
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const r = retirerCopies(cwd);
  if (r.code !== 0) return `sortie 0 attendue, reçu ${r.code} :\n${r.sortie}`;
  if (existsSync(orphelin)) return `l'orphelin doit être supprimé :\n${r.sortie}`;
  if (!/dossier résiduel .*\/agent-vieux retiré/.test(r.sortie) || !/1 dossier\(s\) retiré\(s\), 0 dossier\(s\) restant\(s\)/.test(r.sortie)) return `compte rendu attendu :\n${r.sortie}`;
  if (gitSortie(cwd, 'rev-parse', 'HEAD') !== avant || !depotPropre(cwd)) return 'aucun commit ni fichier écrit';
  const encore = retirerCopies(cwd);
  if (encore.code !== 0 || !/^aucun reste de copie de session à retirer/.test(encore.sortie)) return `second passage : rien à retirer attendu :\n${encore.sortie}`;
  const usage = lancer(PROCHAINE_ACTION, ['P9', '--retirer-copies'], cwd);
  if (usage.code !== 2 || !/--retirer-copies s'utilise seul/.test(usage.sortie)) return `refus d'usage attendu avec un numéro de plan, reçu ${usage.code} : ${usage.sortie}`;
  return null;
});

cas('P22/T2 `--retirer-copies` : dossier qui contient encore un .git (copie complète non enregistrée) → conservé, nommé, sortie 1', () => {
  const cwd = planCopies('workflow-p22-gitrestant-');
  const complet = join(cwd, '.claude', 'worktrees', 'agent-complet');
  mkdirSync(join(complet, 'src'), { recursive: true });
  writeFileSync(join(complet, '.git'), 'gitdir: /introuvable/.git/worktrees/agent-complet\n');
  writeFileSync(join(complet, 'src', 'travail.mjs'), 'export const t = 1;\n');
  const r = retirerCopies(cwd);
  if (r.code !== 1) return `sortie 1 attendue, reçu ${r.code} :\n${r.sortie}`;
  if (!existsSync(join(complet, 'src', 'travail.mjs'))) return 'le dossier doit rester intact';
  if (!/dossier .*\/agent-complet contient encore un \.git/.test(r.sortie) || !/0 dossier\(s\) retiré\(s\), 1 dossier\(s\) restant\(s\) : /.test(r.sortie)) return `dossier nommé attendu :\n${r.sortie}`;
  return null;
});

cas('P22/T2 `--retirer-copies` : la copie d\'une session en vol (propre, enregistrée, non collectée) reste intacte, sa branche aussi ; branches : fusionnée supprimée, non fusionnée nommée', () => {
  const cwd = planCopies('workflow-p22-envol-');
  const vol = ouvrirCopie(cwd, 'v1');
  appliquerJson(cwd, ['--lancee', 'S1', '--agent', 'v1']);
  travaillerDansCopie(vol, 'S1', ['T1']); // un commit, arbre propre : un balayage naïf la prendrait pour retirable
  const sansCommit = ouvrirCopie(cwd, 'v2'); // session qui vient de partir : sa tête est celle de main (« fusionnée » au sens de git)
  appliquerJson(cwd, ['--lancee', 'S2', '--agent', 'v2']);
  git(cwd, 'branch', 'worktree-agent-ancienne', 'HEAD');
  const wip = ouvrirCopie(cwd, 'wip');
  travaillerDansCopie(wip, 'S1', ['T9']);
  git(cwd, 'worktree', 'remove', '--force', wip); // branche sans copie, non fusionnée
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const r = retirerCopies(cwd);
  if (r.code !== 0) return `sortie 0 attendue (aucun dossier ne reste), reçu ${r.code} :\n${r.sortie}`;
  for (const [c, b] of [[vol, 'worktree-agent-v1'], [sansCommit, 'worktree-agent-v2']]) {
    if (!existsSync(c) || !estEnregistree(cwd, c) || !brancheLocale(cwd, b)) return `la copie en vol ${c} (et ${b}) doit rester intacte :\n${r.sortie}`;
  }
  if (brancheLocale(cwd, 'worktree-agent-ancienne')) return `la branche fusionnée sans copie doit être supprimée :\n${r.sortie}`;
  if (!brancheLocale(cwd, 'worktree-agent-wip') || !/branche worktree-agent-wip conservée : non fusionnée dans main, sans copie/.test(r.sortie)) return `la branche non fusionnée doit rester, nommée :\n${r.sortie}`;
  if (gitSortie(cwd, 'rev-parse', 'HEAD') !== avant) return 'aucun commit écrit';
  if (Object.keys(lireVague(cwd)?.sessions ?? {}).join() !== 'S1,S2') return `la vague en vol reste inscrite : ${JSON.stringify(lireVague(cwd))}`;
  return null;
});

cas('P22/T2 clôture : un reste de copie → question `copies-restantes` (dossiers et commande nommés), jamais `fini` ; le reste parti → `fini`', () => {
  const toutFait = (t) => SANS_S3(t).replaceAll('| [ ] |', '| [x] 2026-11-25 |').replaceAll('| medium |', '| low |').replaceAll('| high |', '| low |');
  const cwd = planCopies('workflow-p22-cloture-', { transformer: toutFait });
  const reste = join(cwd, '.claude', 'worktrees', 'agent-reste');
  mkdirSync(reste, { recursive: true });
  writeFileSync(join(reste, '.git'), 'gitdir: /introuvable/.git/worktrees/agent-reste\n'); // jamais retiré par le balayage
  const nom = reste.replaceAll('\\', '/');
  // Sans `--cloture-faite` : l'action `cloturer` porte les copies et la ligne « copies à retirer ».
  const cloturer = appliquerJson(cwd);
  if (cloturer.action?.action !== 'cloturer' || cloturer.action.reste?.copies?.map((c) => c.chemin).join() !== nom) return `cloturer avec copies=[${nom}] attendu : ${cloturer.sortie}`;
  if (!cloturer.action.texte.includes(`   - copies à retirer : ${nom} (dossier non enregistré qui contient un .git) — la clôture est refusée tant qu'il en reste : \`node ${SCRIPT_PA} --retirer-copies\``)) return `ligne « copies à retirer » attendue :\n${cloturer.action.texte}`;
  const r = appliquerJson(cwd, ['--cloture-faite']);
  const relancer = `\`node ${SCRIPT_PA} P9 --appliquer --cloture-faite\``;
  const v = verifierQuestion(r, {
    source: 'copies-restantes', entete: 'P9',
    question: `Des restes de copies de session ne sont pas retirés (${nom}) : que fait-on ?`,
    options: [
      `1. Retirer les restes : \`node ${SCRIPT_PA} --retirer-copies\` (réessaie ce qu'un fichier retenu a empêché ; ne touche jamais la copie d'une session non fusionnée ni un dossier qui contient un .git), puis relancer ${relancer} — débloque la clôture`,
      `2. Examiner puis retirer à la main le dossier nommé (\`git worktree remove --force --force <dossier>\` pour une copie enregistrée), puis relancer ${relancer} — débloque la clôture`,
    ],
    reste: 'rien',
    contient: [`${nom} — dossier non enregistré qui contient un .git`],
  });
  if (v) return v;
  if (/^Clos\s*:/m.test(readFileSync(join(cwd, 'plans', 'P9', 'index.md'), 'utf8'))) return 'aucun `Clos :` ne doit être posé tant qu\'un reste traîne';
  rmSync(reste, { recursive: true, force: true });
  const fini = appliquerJson(cwd, ['--cloture-faite']);
  if (fini.action?.action !== 'fini') return `fini attendu une fois le dossier parti : ${fini.sortie}`;
  if (!/^Clos\s*:/m.test(readFileSync(join(cwd, 'plans', 'P9', 'index.md'), 'utf8'))) return '`Clos :` attendu';
  return null;
});

cas('P22/T2 clôture : copie enregistrée d\'une session du plan non collectée (commits `Plan: P9/S<k>/`) → nommée, jamais retirée ; une copie sans lien avec le plan ne bloque pas', () => {
  const toutFait = (t) => SANS_S3(t).replaceAll('| [ ] |', '| [x] 2026-11-25 |').replaceAll('| medium |', '| low |').replaceAll('| high |', '| low |');
  const cwd = planCopies('workflow-p22-cloture-enregistree-', { transformer: toutFait });
  const etrangere = ouvrirCopie(cwd, 'autre'); // un agent sans commit du plan : n'est pas une copie « de session du plan »
  const restee = ouvrirCopie(cwd, 'restee');
  travaillerDansCopie(restee, 'S1', ['T1']);
  const r = appliquerJson(cwd, ['--cloture-faite']);
  const nom = restee.replaceAll('\\', '/');
  if (r.action?.options?.source !== 'copies-restantes' || r.action.options.copies.map((c) => c.chemin).join() !== nom) return `question copies-restantes nommant ${nom} seule attendue : ${r.sortie}`;
  if (!existsSync(restee) || !existsSync(etrangere) || !brancheLocale(cwd, 'worktree-agent-restee')) return 'aucune copie enregistrée non collectée ne doit être touchée';
  if (!r.action.options.copies[0].motif.includes('branche worktree-agent-restee')) return `motif attendu : ${JSON.stringify(r.action.options.copies)}`;
  return null;
});

// ── P22/S3 : second plan, copie de plan ──────────────────────────────────────────────────────────────
// Vrais dépôts : un dossier principal, un dépôt nu pour distant (`origin`), la copie créée PAR LE MOTEUR en dossier
// frère (`<principal>-P2`, worktree lié — jamais un clone : `racineDepot`, qui rend le principal depuis la copie, et
// le `.git` en fichier de la copie seraient contournés). Anti-raccourci de T4 : chaque création se joue avec un
// distant, `push -u` compris, et la reprise après un push manqué (hors ligne) a son cas.

/** Dépôt du plan `moteur-deux-plans` (P1, P2 sous `plans/`), `main` poussée sur un dépôt nu (`origin`). Hors git
 * dans le principal : `.claude/settings.local.json`, `.env.local` (listé par `.claude/copie-plan.json`), `node_modules/`.
 * Rend `{ cwd, bare, copie }` — `copie` : le dossier frère attendu, inscrit au nettoyage. */
function deuxPlans(prefixe, { gitfile = false, origin = true, transformerP1 = null, transformerP2 = null } = {}) {
  const cwd = dossierJetable(prefixe);
  if (gitfile) {
    execFileSync('git', ['init', '-q', '--separate-git-dir', dossierJetable(`${prefixe}gd-`), cwd], { stdio: 'pipe' });
    git(cwd, 'config', 'user.email', 'test@local');
    git(cwd, 'config', 'user.name', 'Test');
  } else {
    initDepot(cwd);
  }
  cpSync(join(FIXTURES, 'plans', 'moteur-deux-plans'), join(cwd, 'plans'), { recursive: true });
  for (const [p, transformer] of [['P1', transformerP1], ['P2', transformerP2]]) {
    if (!transformer) continue;
    const chemin = join(cwd, 'plans', p, 'index.md');
    writeFileSync(chemin, transformer(readFileSync(chemin, 'utf8').replace(/\r\n/g, '\n')));
  }
  mkdirSync(join(cwd, 'src'), { recursive: true });
  for (const f of ['p1', 'p2a', 'p2b']) writeFileSync(join(cwd, 'src', `${f}.mjs`), 'export const x = 1;\n');
  writeFileSync(join(cwd, '.gitignore'), '.claude/n0/\n.claude/settings.local.json\n.env.local\nnode_modules/\n');
  mkdirSync(join(cwd, '.claude'), { recursive: true });
  writeFileSync(join(cwd, '.claude', 'n0.json'), JSON.stringify(N0_VERT));
  writeFileSync(join(cwd, '.claude', 'copie-plan.json'), JSON.stringify({ copier: ['.env.local'] }));
  writeFileSync(join(cwd, 'ok.mjs'), 'process.exit(0);\n');
  commitTout(cwd, 'init');
  git(cwd, 'branch', '-M', 'main');
  writeFileSync(join(cwd, '.claude', 'settings.local.json'), '{ "local": true }\n');
  writeFileSync(join(cwd, '.env.local'), 'SECRET=1\n');
  mkdirSync(join(cwd, 'node_modules', 'dep'), { recursive: true });
  writeFileSync(join(cwd, 'node_modules', 'dep', 'index.js'), 'module.exports = 1;\n');
  let bare = null;
  if (origin) {
    bare = dossierJetable(`${prefixe}origin-`);
    git(bare, 'init', '--bare', '-q');
    git(cwd, 'remote', 'add', 'origin', bare);
    git(cwd, 'push', '-q', '-u', 'origin', 'main');
  }
  const copie = `${cwd}-P2`;
  dossiersTemporaires.push(copie);
  return { cwd, bare, copie };
}

const pa = (cwd, p, extra = []) => lancerJson([p, '--json', ...extra], cwd);
const paApp = (cwd, p, extra = []) => {
  const r = lancerJson([p, '--json', '--appliquer', ...extra], cwd);
  return { ...r, appliques: r.action?.appliques ?? [] };
};
const lireRegistre = (cwd) => (existsSync(join(cwd, '.claude', 'plan-en-cours.json')) ? JSON.parse(readFileSync(join(cwd, '.claude', 'plan-en-cours.json'), 'utf8')) : null);
const memeDossier = (a, b) => String(a).replaceAll('\\', '/').toLowerCase() === String(b).replaceAll('\\', '/').toLowerCase();
const teteDistante = (bare, b) => (gitSortie(bare, 'for-each-ref', '--format=%(objectname)', `refs/heads/${b}`) || null);
const amontDe = (cwd, b) => { try { return gitSortie(cwd, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', `${b}@{upstream}`); } catch { return null; } };
const commitTacheP = (cwd, p, id, t, fichier) => {
  appendFileSync(join(cwd, fichier), `// ${p}/${id}/${t}\n`);
  writeFileSync(join(cwd, 'plans', p, `${id}.md`), `# ${id}\n\n## Bilan de session\n- ${t} faite\n`);
  git(cwd, 'add', '--', fichier, `plans/${p}/${id}.md`);
  git(cwd, 'commit', '-q', '-m', `feat: ${p} ${id} ${t}\n\nPlan: ${p}/${id}/${t}`);
};
const toutCoche = (t) => t.replaceAll('| [ ] |', '| [x] 2026-12-01 |').replaceAll('| medium |', '| low |');
const OPTION_COPIE = (cwd) => `1. Dans une copie : \`node ${SCRIPT_PA} P2 --appliquer --reponse-second-plan copie\` — le moteur crée ${`${cwd}-P2`.replaceAll('\\', '/')} (branche plan/P2, poussée) et te dit d'y ouvrir la conversation ; P1 continue ici sans voir les fichiers de P2 — débloque P2`;
const OPTION_ICI = (n) => `${n}. Ici, à côté de P1 : \`node ${SCRIPT_PA} P2 --appliquer --reponse-second-plan ici\` — réponse gardée, la question ne revient plus pour P2 ; les deux plans partagent ce dossier, son contrôle N0 et ses pushs — débloque P2`;

cas('P22/T4 plan seul → action et texte identiques à 0.69.1 (lecture ET --appliquer, journal vide) ; registre écrit au premier lancer, hors de l\'arbre et de la preuve N0', () => {
  const attendu = JSON.parse(readFileSync(join(FIXTURES, 'plans', 'moteur-parallele-attendu-serie.json'), 'utf8'));
  const cwd = planParallele('workflow-p22s3-seul-', { transformer: (t) => t.replace('Parallèle : oui\n', '').replace('Workflow : v0.39.0\n', ''), n0: N0_VERT });
  const lecture = lancerJson(['P9', '--json'], cwd);
  if (JSON.stringify(lecture.action) !== JSON.stringify(attendu.json)) return `lecture : JSON différent de 0.69.1 :\n${lecture.sortie}`;
  if (lancer(PROCHAINE_ACTION, ['P9'], cwd).sortie !== attendu.texte) return 'lecture : texte différent de 0.69.1';
  if (lireRegistre(cwd) !== null) return 'la lecture seule n\'écrit pas le registre';
  const r = appliquerJson(cwd);
  const { appliques, ...action } = r.action ?? {};
  if (JSON.stringify(action) !== JSON.stringify(attendu.json) || appliques?.length !== 0) return `--appliquer : action différente de 0.69.1 ou journal non vide :\n${r.sortie}`;
  const texte = lancer(PROCHAINE_ACTION, ['P9', '--appliquer'], cwd).sortie;
  if (texte !== attendu.texte) return `--appliquer (texte) différent de 0.69.1 :\n${texte}`;
  const reg = lireRegistre(cwd);
  if (reg?.length !== 1 || reg[0].plan !== 'P9' || !new RegExp(`^${SANS_DATE}$`).test(reg[0].depuis ?? '')) return `registre [{ plan: P9, depuis }] attendu : ${JSON.stringify(reg)}`;
  if (!depotPropre(cwd)) return `le registre ne rend pas l'arbre sale : ${gitSortie(cwd, 'status', '--porcelain', '--untracked-files=all')}`;
  // Une session travaille ici, registre présent : sa preuve N0 reste valide (le fichier n'entre pas dans l'empreinte).
  for (const t of ['T1', 'T2']) { appendFileSync(join(cwd, 'src', 'a.mjs'), `// ${t}\n`); git(cwd, 'add', '--', 'src/a.mjs'); git(cwd, 'commit', '-q', '-m', `S1 ${t}\n\nPlan: P9/S1/${t}`); }
  const n0 = lancer(N0, ['--session', 'P9/S1'], cwd);
  if (n0.code !== 0 || /non suivis/.test(n0.sortie)) return `N0 vert sans fichier non suivi attendu : ${n0.sortie}`;
  git(cwd, 'add', '--', 'plans/P9/S1.n0.json');
  git(cwd, 'commit', '-q', '-m', 'test(P9): preuve N0 de S1');
  if (verifierPreuve(cwd, 'P9/S1').ok !== true) return `preuve invalide avec le registre présent : ${JSON.stringify(verifierPreuve(cwd, 'P9/S1'))}`;
  return null;
});

cas('P22/T4 second plan : P1 commencé ici (registre, ou commits aux sessions non cochées) → question `second-plan` (copie, ici) ; plan clos, plan fini ou plan déjà commencé ici → pas de question', () => {
  const { cwd } = deuxPlans('workflow-p22s3-q-');
  if (paApp(cwd, 'P1').action?.action !== 'lancer') return 'lancer P1 attendu';
  const v = verifierQuestion(paApp(cwd, 'P2'), {
    source: 'second-plan', entete: 'P2',
    question: 'Un autre plan est commencé dans ce dossier (P1) : où exécuter P2 ?',
    options: [OPTION_COPIE(cwd), OPTION_ICI(2)],
    reste: 'rien',
  });
  if (v) return v;
  const lecture = pa(cwd, 'P2');
  if (lecture.action?.options?.source !== 'second-plan' || !/^P1 \(commencé ici le \d{4}-\d{2}-\d{2}\) : un autre plan est commencé dans ce dossier, P2 n'y a jamais été lancé$/.test(lecture.action.motif)) return `lecture seule : même question attendue, reçu : ${lecture.sortie}`;
  if (lireRegistre(cwd).some((e) => e.plan === 'P2')) return 'une question ne commence pas le plan';
  // Commits de P1, sans registre : même question, motif « commits ».
  const c = deuxPlans('workflow-p22s3-q-commits-', { origin: false });
  commitTacheP(c.cwd, 'P1', 'S1', 'T1', 'src/p1.mjs');
  const rc = paApp(c.cwd, 'P2');
  if (rc.action?.options?.source !== 'second-plan' || !rc.action.motif.startsWith('P1 (commits de tâche, sessions non cochées)')) return `question par les commits attendue : ${rc.sortie}`;
  // Témoins sans question : P1 clos (registre resté), P1 aux sessions toutes cochées (commits), P2 déjà commencé ici.
  const clos = deuxPlans('workflow-p22s3-q-clos-', { origin: false, transformerP1: (t) => t.replace('Preuve N0 : non requise', 'Preuve N0 : non requise\nClos : 2026-12-01') });
  paApp(clos.cwd, 'P1');
  writeFileSync(join(clos.cwd, '.claude', 'plan-en-cours.json'), JSON.stringify([{ plan: 'P1', depuis: '2026-12-01' }]));
  if (paApp(clos.cwd, 'P2').action?.action !== 'lancer') return 'P1 clos : P2 se lance sans question';
  const fini = deuxPlans('workflow-p22s3-q-fini-', { origin: false, transformerP1: toutCoche });
  commitTacheP(fini.cwd, 'P1', 'S1', 'T1', 'src/p1.mjs');
  if (paApp(fini.cwd, 'P2').action?.action !== 'lancer') return 'P1 aux sessions cochées (commits seuls) : pas de question';
  const deja = deuxPlans('workflow-p22s3-q-deja-', { origin: false });
  paApp(deja.cwd, 'P1');
  commitTacheP(deja.cwd, 'P2', 'S1', 'T1', 'src/p2a.mjs');
  if (pa(deja.cwd, 'P2').action?.options?.source === 'second-plan') return 'P2 déjà commencé ici (commit de tâche) : pas de question';
  return null;
});

cas('P22/T4 réponse `ici` gardée : lancée ici, plus de question au rappel ; la clôture de P1 retire son entrée du registre', () => {
  const { cwd } = deuxPlans('workflow-p22s3-ici-', { transformerP1: toutCoche });
  writeFileSync(join(cwd, '.claude', 'plan-en-cours.json'), JSON.stringify([{ plan: 'P1', depuis: '2026-12-01' }]));
  commitTacheP(cwd, 'P1', 'S1', 'T1', 'src/p1.mjs'); // P1 commencé ici, sessions cochées : en attente de clôture
  if (paApp(cwd, 'P2').action?.options?.source !== 'second-plan') return 'question second-plan attendue (P1 inscrit, non clos)';
  const ici = paApp(cwd, 'P2', ['--reponse-second-plan', 'ici']);
  if (ici.action?.action !== 'lancer') return `lancer P2 ici attendu : ${ici.sortie}`;
  if (!ici.appliques.includes('P2 : réponse « ici » gardée dans .claude/plan-en-cours.json — la question du second plan ne revient plus')) return `journal : ${JSON.stringify(ici.appliques)}`;
  if (lireRegistre(cwd).find((e) => e.plan === 'P2')?.reponse !== 'ici') return `réponse gardée attendue : ${JSON.stringify(lireRegistre(cwd))}`;
  for (const r of [paApp(cwd, 'P2'), pa(cwd, 'P2')]) if (r.action?.action !== 'lancer') return `plus de question au rappel : ${r.sortie}`;
  const clos = paApp(cwd, 'P1', ['--cloture-faite']);
  if (clos.action?.action !== 'fini') return `clôture de P1 attendue : ${clos.sortie}`;
  if (lireRegistre(cwd).map((e) => e.plan).join() !== 'P2') return `entrée de P1 retirée à sa clôture : ${JSON.stringify(lireRegistre(cwd))}`;
  const usage = lancer(PROCHAINE_ACTION, ['P2', '--reponse-second-plan', 'ici'], cwd);
  if (usage.code !== 2 || !/demandent --appliquer/.test(usage.sortie)) return `sans --appliquer : refus d'usage attendu : ${usage.sortie}`;
  const valeur = lancer(PROCHAINE_ACTION, ['P2', '--appliquer', '--reponse-second-plan', 'ailleurs'], cwd);
  if (valeur.code !== 2 || !/attend ici ou copie/.test(valeur.sortie)) return `valeur inconnue : refus attendu : ${valeur.sortie}`;
  return null;
});

cas('P22/T4 réponse `copie` → dossier frère sur plan/P2, poussée (amont origin/plan/P2), réglages locaux et fichiers listés copiés ; `ouvrir-copie` dit où ouvrir la conversation et ce qui reste à faire', () => {
  const { cwd, bare, copie } = deuxPlans('workflow-p22s3-copie-');
  paApp(cwd, 'P1');
  const mainAvant = teteDistante(bare, 'main');
  const headAvant = gitSortie(cwd, 'rev-parse', 'HEAD');
  const r = paApp(cwd, 'P2', ['--reponse-second-plan', 'copie']);
  if (r.code !== 0 || r.action?.action !== 'ouvrir-copie') return `ouvrir-copie attendu : ${r.sortie}`;
  if (!memeDossier(r.action.dossier, copie)) return `dossier frère ${copie} attendu, reçu ${r.action.dossier}`;
  if (!existsSync(join(copie, 'plans', 'P2', 'index.md'))) return 'la copie doit porter le dépôt';
  if (!lstatSync(join(copie, '.git')).isFile()) return 'la copie est un worktree lié (.git en fichier), pas un clone';
  if (gitSortie(copie, 'rev-parse', '--abbrev-ref', 'HEAD') !== 'plan/P2') return 'la copie est sur plan/P2';
  if (amontDe(cwd, 'plan/P2') !== 'origin/plan/P2') return `amont origin/plan/P2 attendu, reçu ${amontDe(cwd, 'plan/P2')}`;
  if (teteDistante(bare, 'plan/P2') !== gitSortie(copie, 'rev-parse', 'HEAD')) return 'plan/P2 poussée sur origin attendue';
  if (teteDistante(bare, 'main') !== mainAvant || gitSortie(cwd, 'rev-parse', 'HEAD') !== headAvant) return 'main (locale et distante) inchangée';
  if (readFileSync(join(copie, '.claude', 'settings.local.json'), 'utf8') !== '{ "local": true }\n' || !existsSync(join(copie, '.env.local'))) return 'settings.local.json et .env.local (copie-plan.json) copiés attendus';
  for (const m of ['copie de P2 : branche plan/P2 créée depuis origin/main', 'copie de P2 : branche plan/P2 poussée, amont origin/plan/P2', 'copie de P2 : .claude/settings.local.json copié du dossier principal', 'copie de P2 : .env.local copié du dossier principal']) {
    if (!r.appliques.includes(m)) return `journal sans « ${m} » : ${JSON.stringify(r.appliques)}`;
  }
  if (!r.appliques.some((l) => /^copie de P2 : dossier .*-P2 créé \(git worktree add, branche plan\/P2\)$/.test(l))) return `journal sans la création du dossier : ${JSON.stringify(r.appliques)}`;
  if (JSON.stringify(r.action.manquants) !== JSON.stringify(['node_modules/'])) return `hors git absents de la copie : [node_modules/] attendu, reçu ${JSON.stringify(r.action.manquants)}`;
  const lignes = r.action.texte.split('\n');
  if (lignes[0] !== `ouvrir-copie — P2 : ${r.action.dossier}`) return `première ligne : ${lignes[0]}`;
  for (const m of [
    `   P2 s'exécute dans \`${r.action.dossier}\` : ouvre la conversation dans ce dossier.`,
    '   Puis y lancer `/orchestrer-plan P2` : le plan avance sur la branche plan/P2, poussée à chaque session, et se fusionne dans `main` à sa clôture.',
    "   Le moteur n'ouvre aucune conversation à ta place : rien ne tourne dans la copie tant que tu ne l'y as pas ouverte.",
    '   Reste à ta charge dans la copie : réinstaller les dépendances du projet (elles ne sont pas copiées),',
    '   et fournir les fichiers hors git absents de la copie (ou les lister dans `.claude/copie-plan.json`, le moteur les copie) : node_modules/.',
  ]) if (!lignes.includes(m)) return `texte sans « ${m} » :\n${r.action.texte}`;
  if (/Dépôt source/.test(r.action.texte)) return 'un projet vendoré n\'a pas la ligne du dépôt source';
  const reg = lireRegistre(cwd);
  if (!memeDossier(reg.find((e) => e.plan === 'P2')?.copie ?? '', copie)) return `registre du principal : P2 en copie attendu : ${JSON.stringify(reg)}`;
  if (!depotPropre(cwd) || !depotPropre(copie)) return 'les deux arbres restent propres';
  return null;
});

cas('P22/T4 création interrompue — branche seule, copie sans push, push sans fichiers, push refusé (hors ligne) — puis rappel → terminée sans erreur ; lecture seule : `ouvrir-copie` à recréer', () => {
  const complete = (cwd, bare, copie) => {
    if (!existsSync(join(copie, 'plans', 'P2', 'index.md')) || amontDe(cwd, 'plan/P2') !== 'origin/plan/P2' || teteDistante(bare, 'plan/P2') === null) return 'copie, amont et branche distante attendus';
    if (!existsSync(join(copie, '.claude', 'settings.local.json')) || !existsSync(join(copie, '.env.local'))) return 'fichiers locaux copiés attendus';
    return null;
  };
  // (a) Branche seule.
  const a = deuxPlans('workflow-p22s3-rep-a-');
  git(a.cwd, 'branch', '--no-track', 'plan/P2', 'origin/main');
  const lecture = pa(a.cwd, 'P2');
  if (lecture.action?.action !== 'ouvrir-copie' || lecture.action.aRecreer !== true || !lecture.action.texte.includes(`\`node ${SCRIPT_PA} P2 --appliquer\` la recrée`)) return `lecture seule : ouvrir-copie à recréer attendu : ${lecture.sortie}`;
  if (existsSync(a.copie)) return 'la lecture seule ne crée rien';
  const ra = paApp(a.cwd, 'P2');
  if (ra.code !== 0 || ra.action?.action !== 'ouvrir-copie') return `(a) ouvrir-copie attendu : ${ra.sortie}`;
  if (ra.appliques.some((l) => /branche plan\/P2 créée/.test(l))) return `(a) la branche existante n'est pas recréée : ${JSON.stringify(ra.appliques)}`;
  const ka = complete(a.cwd, a.bare, a.copie);
  if (ka) return `(a) ${ka}`;
  // (b) Copie sans push.
  const b = deuxPlans('workflow-p22s3-rep-b-');
  git(b.cwd, 'branch', '--no-track', 'plan/P2', 'origin/main');
  git(b.cwd, 'worktree', 'add', '-q', b.copie, 'plan/P2');
  const rb = paApp(b.cwd, 'P2');
  if (rb.action?.action !== 'ouvrir-copie' || rb.appliques.some((l) => /créé \(git worktree add/.test(l)) || !rb.appliques.includes('copie de P2 : branche plan/P2 poussée, amont origin/plan/P2')) return `(b) seul le push et les fichiers attendus : ${JSON.stringify(rb.appliques)}`;
  const kb = complete(b.cwd, b.bare, b.copie);
  if (kb) return `(b) ${kb}`;
  // (c) Push sans fichiers.
  const c = deuxPlans('workflow-p22s3-rep-c-');
  git(c.cwd, 'branch', '--no-track', 'plan/P2', 'origin/main');
  git(c.cwd, 'worktree', 'add', '-q', c.copie, 'plan/P2');
  git(c.cwd, 'push', '-q', '-u', 'origin', 'plan/P2');
  const rc = paApp(c.cwd, 'P2');
  if (rc.action?.action !== 'ouvrir-copie' || JSON.stringify(rc.appliques) !== JSON.stringify(['copie de P2 : .claude/settings.local.json copié du dossier principal', 'copie de P2 : .env.local copié du dossier principal'])) return `(c) seuls les fichiers attendus : ${JSON.stringify(rc.appliques)}`;
  const kc = complete(c.cwd, c.bare, c.copie);
  if (kc) return `(c) ${kc}`;
  // (d) Hors ligne : distant injoignable — fetch et push échouent ; la copie existe, le push est repris au rappel.
  const d = deuxPlans('workflow-p22s3-rep-d-');
  paApp(d.cwd, 'P1');
  git(d.cwd, 'remote', 'set-url', 'origin', join(d.bare, 'injoignable'));
  const hors = paApp(d.cwd, 'P2', ['--reponse-second-plan', 'copie']);
  if (hors.action?.options?.source !== 'ecriture-echec' || hors.action.options.geste !== 'git push') return `(d) question ecriture-echec (git push) attendue : ${hors.sortie}`;
  if (!hors.appliques.some((l) => l.startsWith('copie de P2 : git fetch impossible'))) return `(d) fetch manqué nommé attendu : ${JSON.stringify(hors.appliques)}`;
  if (!existsSync(join(d.copie, 'plans', 'P2', 'index.md'))) return '(d) la copie est créée avant le push manqué';
  git(d.cwd, 'remote', 'set-url', 'origin', d.bare);
  const rd = paApp(d.cwd, 'P2');
  if (rd.code !== 0 || rd.action?.action !== 'ouvrir-copie' || !rd.appliques.includes('copie de P2 : branche plan/P2 poussée, amont origin/plan/P2')) return `(d) rappel en ligne : push repris attendu : ${rd.sortie}`;
  const kd = complete(d.cwd, d.bare, d.copie);
  if (kd) return `(d) ${kd}`;
  return null;
});

cas('P22/T4 plan en copie relancé dans le dossier principal → `ouvrir-copie`, aucun lancer, aucun geste ; `--reponse-second-plan ici` refusé', () => {
  const { cwd, copie } = deuxPlans('workflow-p22s3-relance-');
  paApp(cwd, 'P1');
  paApp(cwd, 'P2', ['--reponse-second-plan', 'copie']);
  const head = gitSortie(cwd, 'rev-parse', 'HEAD');
  for (const r of [pa(cwd, 'P2'), paApp(cwd, 'P2')]) {
    if (r.action?.action !== 'ouvrir-copie' || !memeDossier(r.action.dossier, copie) || r.action.aRecreer) return `ouvrir-copie vers ${copie} attendu : ${r.sortie}`;
    if (r.appliques?.length > 0) return `aucun geste attendu (copie complète) : ${JSON.stringify(r.appliques)}`;
  }
  if (gitSortie(cwd, 'rev-parse', 'HEAD') !== head) return 'aucun commit dans le principal';
  const ici = lancer(PROCHAINE_ACTION, ['P2', '--appliquer', '--reponse-second-plan', 'ici'], cwd);
  if (ici.code !== 2 || !/P2 a déjà sa copie/.test(ici.sortie)) return `ici refusé (code 2) attendu : ${ici.sortie}`;
  return null;
});

cas('P22/T4 `.git` du dossier principal en fichier → question `second-plan` à l\'option `ici` seule (motif rapatrier-git) ; `--reponse-second-plan copie` refusé', () => {
  const { cwd } = deuxPlans('workflow-p22s3-gitfile-', { gitfile: true, origin: false });
  paApp(cwd, 'P1');
  const v = verifierQuestion(paApp(cwd, 'P2'), {
    source: 'second-plan', entete: 'P2',
    question: 'P1 est déjà commencé dans ce dossier et une copie de P2 n\'est pas possible ici : lancer P2 à côté ?',
    options: [OPTION_ICI(1)],
    reste: 'rien',
    contient: ['le `.git` du dossier principal est un fichier (dossier Git déplacé)', '/rapatrier-git.mjs --appliquer '],
    absent: ['Dans une copie'],
  });
  if (v) return v;
  const r = lancer(PROCHAINE_ACTION, ['P2', '--appliquer', '--reponse-second-plan', 'copie'], cwd);
  if (r.code !== 2 || !/\.git` du dossier principal est un fichier/.test(r.sortie)) return `copie refusée (code 2) attendue : ${r.sortie}`;
  if (existsSync(`${cwd}-P2`)) return 'aucune copie créée';
  return null;
});

cas('P22/T5 deux plans, deux dossiers (vrais worktrees) : P1 sale dans le principal, P2 dans sa copie — vague en série (copie de plan), session factice committe, prouve, pousse : origin/plan/P2 avancée, origin/main inchangée', () => {
  const { cwd, bare, copie } = deuxPlans('workflow-p22s3-deux-');
  paApp(cwd, 'P1');
  appendFileSync(join(cwd, 'src', 'p1.mjs'), '// P1 en cours, non commité\n');
  writeFileSync(join(cwd, 'src', 'p1-nouveau.mjs'), 'export const y = 2;\n');
  paApp(cwd, 'P2', ['--reponse-second-plan', 'copie']);
  // Dans la copie : la vague `Parallèle : oui` repasse en série, motif « copie de plan », jamais le conseil rapatrier-git.
  const l1 = paApp(copie, 'P2');
  if (l1.action?.action !== 'lancer' || l1.action.parallele !== false || l1.action.sessions.map((s) => s.session).join() !== 'S1') return `lancer en série de S1 attendu : ${l1.sortie}`;
  if (l1.action.motifSerie !== "copie de plan : les sessions d'une vague y tournent une à la fois") return `motif : ${l1.action.motifSerie}`;
  if (l1.action.sessions[0].agent?.isolation || l1.action.sessions[0].prompt) return 'une session en série n\'a ni isolation ni prompt de copie';
  if (!l1.action.texte.includes("   En série (plan `Parallèle : oui`) : copie de plan : les sessions d'une vague y tournent une à la fois.")) return `annonce : ${l1.action.texte}`;
  if (l1.action.suiviCommun?.decision !== 'reporter' || !l1.action.texte.includes('   Suivi commun reporté (copie de plan (branche plan/P2) : le suivi commun s\'écrit à la clôture du plan, sur main) : les sessions n\'écrivent ni `TASKS.md`, ni `STATUS.md`, ni `VALIDATION.md`, ni `ROADMAP.md`, ni `PROJECT_BRIEF.md`, ni version, ni `CHANGELOG.md` — ils s\'écrivent à la clôture du plan ; l\'index du plan et chaque `S<k>.md` s\'écrivent normalement.')) return `consigne de suivi reporté attendue :\n${l1.action.texte}`;
  if (existsSync(join(copie, '.claude', 'vague-en-cours.json'))) return 'jamais de fichier de vague dans une copie de plan';
  if (lireRegistre(copie)?.map((e) => e.plan).join() !== 'P2') return `registre de la copie : P2 attendu : ${JSON.stringify(lireRegistre(copie))}`;
  const inscr = lancer(PROCHAINE_ACTION, ['P2', '--appliquer', '--lancee', 'S1', '--agent', 'a1'], copie);
  if (inscr.code !== 2 || !/copie liée du dépôt/.test(inscr.sortie)) return `--lancee refusé dans une copie attendu : ${inscr.sortie}`;
  // Une session factice de P2 : commit de tâche, N0 dans la copie, preuve commitée.
  const mainAvant = teteDistante(bare, 'main');
  commitTacheP(copie, 'P2', 'S1', 'T1', 'src/p2a.mjs');
  const n0 = lancer(N0, ['--session', 'P2/S1'], copie);
  if (n0.code !== 0 || /non suivis/.test(n0.sortie)) return `N0 vert dans la copie attendu : ${n0.sortie}`;
  git(copie, 'add', '--', 'plans/P2/S1.n0.json');
  git(copie, 'commit', '-q', '-m', 'test(P2): preuve N0 de S1');
  const r = paApp(copie, 'P2');
  if (r.code !== 0 || r.action?.action !== 'relire' || r.action.sessions.map((s) => s.session).join() !== 'S1') return `relire S1 attendu après coche et push (aucun arrêt « arbre sale ») : ${r.sortie}`;
  if (!r.appliques.some((l) => /^S1 cochée \[x\]/.test(l)) || !r.appliques.includes('poussé (pull --rebase, push)')) return `coche et push attendus : ${JSON.stringify(r.appliques)}`;
  if (verifierPreuve(copie, 'P2/S1').ok !== true) return `preuve de P2/S1 invalide : ${JSON.stringify(verifierPreuve(copie, 'P2/S1'))}`;
  if (teteDistante(bare, 'plan/P2') !== gitSortie(copie, 'rev-parse', 'HEAD')) return 'origin/plan/P2 avancée jusqu\'à la copie attendue';
  if (teteDistante(bare, 'main') !== mainAvant) return 'origin/main inchangée attendue';
  if (amontDe(copie, 'plan/P2') !== 'origin/plan/P2') return 'l\'amont de la copie reste origin/plan/P2';
  // Chaque dossier ne voit que ses fichiers : le travail en cours de P1 est intact, la copie propre.
  const salesP1 = gitSortie(cwd, 'status', '--porcelain', '--untracked-files=all');
  if (!salesP1.includes('src/p1.mjs') || !salesP1.includes('src/p1-nouveau.mjs')) return `travail de P1 intact attendu dans le principal : ${salesP1}`;
  if (!depotPropre(copie) || existsSync(join(copie, 'src', 'p1-nouveau.mjs'))) return 'la copie ne voit pas les fichiers de P1';
  if (existsSync(join(cwd, 'plans', 'P2', 'S1.n0.json'))) return 'le principal ne voit pas les fichiers de P2';
  return null;
});

cas('P22/T5 `--suivi-commun` : `reporter` dans le principal et dans la copie, `ecrire` dans un dépôt sans copie de plan ; prompt d\'une vague parallèle porte la consigne', () => {
  const { cwd, copie } = deuxPlans('workflow-p22s3-suivi-');
  paApp(cwd, 'P1');
  const sansCopie = lancer(PROCHAINE_ACTION, ['--suivi-commun'], cwd);
  if (sansCopie.code !== 0 || sansCopie.sortie !== 'ecrire — aucune copie de plan dans le dépôt\n') return `ecrire attendu avant la copie : ${sansCopie.sortie}`;
  paApp(cwd, 'P2', ['--reponse-second-plan', 'copie']);
  for (const d of [cwd, copie]) {
    const t = lancer(PROCHAINE_ACTION, ['--suivi-commun'], d);
    if (t.code !== 0 || !t.sortie.startsWith('reporter — ')) return `reporter attendu dans ${d} : ${t.sortie}`;
    const j = JSON.parse(lancer(PROCHAINE_ACTION, ['--suivi-commun', '--json'], d).sortie);
    if (j.suiviCommun !== 'reporter' || !j.motif) return `JSON reporter attendu : ${JSON.stringify(j)}`;
  }
  const usage = lancer(PROCHAINE_ACTION, ['P1', '--suivi-commun'], cwd);
  if (usage.code !== 2) return `--suivi-commun avec un plan : refus d'usage attendu : ${usage.sortie}`;
  // P1, resté dans le principal : son lancement porte la consigne (une copie de plan existe dans le dépôt).
  const p1 = pa(cwd, 'P1');
  if (p1.action?.action !== 'lancer' || p1.action.suiviCommun?.decision !== 'reporter' || !/^copie de plan dans le dépôt \(plan\/P2 : .*-P2\) : aucun plan n'écrit le suivi commun avant sa clôture$/.test(p1.action.suiviCommun.motif)) return `P1 : lancer avec suivi reporté attendu : ${p1.sortie}`;
  if (!p1.action.texte.includes(`   Suivi commun reporté (${p1.action.suiviCommun.motif}) : les sessions n'écrivent ni \`TASKS.md\``)) return `annonce de P1 sans la consigne :\n${p1.action.texte}`;
  // Vague parallèle dans un dossier principal où une copie de plan existe : chaque prompt porte la consigne.
  const par = planParallele('workflow-p22s3-suivi-par-');
  const autre = `${par}-P5`;
  dossiersTemporaires.push(autre);
  git(par, 'worktree', 'add', '-q', '-b', 'plan/P5', autre, 'HEAD');
  const l = pa(par, 'P9');
  if (l.action?.action !== 'lancer' || l.action.parallele !== true) return `lancer parallèle attendu : ${l.sortie}`;
  for (const s of l.action.sessions) {
    if (!s.prompt.includes("n'écris ni `TASKS.md`, ni `STATUS.md`, ni `VALIDATION.md`, ni `ROADMAP.md`, ni `PROJECT_BRIEF.md`, ni version, ni `CHANGELOG.md` — ils s'écrivent à la clôture du plan.")) return `prompt de ${s.session} sans consigne :\n${s.prompt}`;
  }
  const temoin = pa(planParallele('workflow-p22s3-suivi-temoin-'), 'P9');
  if (temoin.action.sessions.some((s) => /Suivi commun/.test(s.prompt)) || 'suiviCommun' in temoin.action) return 'sans copie de plan : ni consigne ni champ';
  if (lancer(PROCHAINE_ACTION, ['--suivi-commun'], planParallele('workflow-p22s3-suivi-ecrire-')).sortie !== 'ecrire — aucune copie de plan dans le dépôt\n') return 'ecrire attendu dans un dépôt sans copie';
  return null;
});

cas('P22/T5 copie d\'un autre plan → question `mauvaise-copie` (lecture et --appliquer), aucun lancer', () => {
  const { cwd, copie } = deuxPlans('workflow-p22s3-mauvaise-');
  paApp(cwd, 'P1');
  paApp(cwd, 'P2', ['--reponse-second-plan', 'copie']);
  const principal = gitSortie(cwd, 'rev-parse', '--path-format=absolute', '--show-toplevel');
  for (const r of [paApp(copie, 'P1'), pa(copie, 'P1')]) {
    const v = verifierQuestion(r, {
      source: 'mauvaise-copie', entete: 'P1',
      question: 'Ce dossier est la copie de P2 : où exécuter P1 ?',
      options: [
        `1. Ouvrir la conversation de P1 dans le dossier principal (\`${principal}\`), puis y lancer \`/orchestrer-plan P1\` — débloque P1`,
        '2. Continuer P2 dans ce dossier : `/orchestrer-plan P2` — P1 attend',
      ],
      reste: 'rien',
    });
    if (v) return v;
  }
  if (lireRegistre(copie)?.some((e) => e.plan === 'P1')) return 'P1 jamais inscrit dans la copie de P2';
  return null;
});

// ── P22/S5 : clôture d'un plan en copie (fusion de main, N0 sur le résultat, avance rapide de main), retrait ─────
// Vrais worktrees et un dépôt nu : P1 dans le dossier principal, P2 dans la copie créée PAR LE MOTEUR, zones
// disjointes. Anti-raccourcis : (a) P1 garde un commit de tâche ET sa preuve non poussés pendant la clôture de P2 —
// le cas où un rebase périmerait la preuve ; (c) le N0 après fusion est rouge pour de vrai (chaque côté vert seul, la
// fusion rouge) et ne se contourne pas au rappel ; (d) `main` bouge pendant le push même (crochet `pre-push`) ; T9 juge
// le dossier, la branche locale ET la branche distante, pas seulement `git worktree list`.

const enLow = (t) => t.replaceAll('| medium |', '| low |');

/** `deuxPlans`, efforts `low` (pas de relecture), P1 en `Preuve N0 : requise` ; P1 lancé ici, P2 en copie. */
function deuxPlansEnCopie(prefixe) {
  const d = deuxPlans(prefixe, { transformerP1: (t) => enLow(t).replace('Preuve N0 : non requise', 'Preuve N0 : requise'), transformerP2: enLow });
  paApp(d.cwd, 'P1');
  paApp(d.cwd, 'P2', ['--reponse-second-plan', 'copie']);
  return d;
}

/** Une session faite : son commit de tâche, puis N0 `--session` et sa preuve commitée. */
function sessionFaite(cwd, p, id, t, fichier) {
  commitTacheP(cwd, p, id, t, fichier);
  const n0 = lancer(N0, ['--session', `${p}/${id}`], cwd);
  if (n0.code !== 0) throw new Error(`N0 de ${p}/${id} rouge : ${n0.sortie}`);
  git(cwd, 'add', '--', `plans/${p}/${id}.n0.json`);
  git(cwd, 'commit', '-q', '-m', `test(${p}): preuve N0 de ${id}`);
}

/** Un commit poussé sur `main` depuis le dossier principal : `main` avance pendant que P2 vit dans sa copie. */
function avancerMain(cwd, fichier, contenu, message) {
  writeFileSync(join(cwd, fichier), contenu);
  git(cwd, 'add', '--', fichier);
  git(cwd, 'commit', '-q', '-m', message);
  git(cwd, 'push', '-q', 'origin', 'main');
}

/** Un clone de `main` du dépôt nu (le HEAD d'un dépôt nu neuf ne désigne pas toujours `main`). */
function cloneDeMain(bare, prefixe) {
  const d = dossierJetable(prefixe);
  execFileSync('git', ['clone', '-q', '-b', 'main', bare, d], { stdio: 'pipe' });
  git(d, 'config', 'user.email', 'test@local');
  git(d, 'config', 'user.name', 'Test');
  return d;
}

const sansMergeHead = (cwd) => { try { gitSortie(cwd, 'rev-parse', '-q', '--verify', 'MERGE_HEAD'); return false; } catch { return true; } };
const estAncetre = (cwd, a, b) => { try { git(cwd, 'merge-base', '--is-ancestor', a, b); return true; } catch { return false; } };
const fusionsDuPlan = (cwd) => gitSortie(cwd, 'log', '--merges', '--format=%s', 'HEAD', '--not', 'origin/main').split('\n').filter(Boolean);

/** Crochet `pre-push` (dossier Git commun) qui, aux `n` premiers pushs, fait avancer `main` sur le dépôt nu depuis un
 * autre clone : le refus « main a bougé entre la fusion et le push », joué pour de vrai, pendant le push lui-même. */
function mainBougeAuPush(cwd, bare, n) {
  const autre = cloneDeMain(bare, 'workflow-p22s5-autre-');
  const scripts = dossierJetable('workflow-p22s5-crochet-');
  const compteur = join(scripts, 'compteur.txt');
  writeFileSync(compteur, '0');
  const script = join(scripts, 'bouger.mjs');
  writeFileSync(script, [
    "import { execFileSync } from 'node:child_process';",
    "import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';",
    "const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));",
    `const n = Number(readFileSync(${JSON.stringify(compteur)}, 'utf8'));`,
    `if (n < ${n}) {`,
    `  writeFileSync(${JSON.stringify(compteur)}, String(n + 1));`,
    `  const g = (...a) => execFileSync('git', a, { cwd: ${JSON.stringify(autre)}, env, stdio: 'pipe' });`,
    "  g('fetch', '-q', 'origin'); g('reset', '-q', '--hard', 'origin/main');",
    `  appendFileSync(${JSON.stringify(join(autre, 'AUTRE.md'))}, 'main bouge ' + (n + 1) + '\\n');`,
    "  g('add', '--', 'AUTRE.md'); g('commit', '-q', '-m', 'docs: main bouge pendant la clôture'); g('push', '-q', 'origin', 'HEAD:main');",
    '}',
  ].join('\n'));
  const hooks = join(gitSortie(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'hooks');
  mkdirSync(hooks, { recursive: true });
  writeFileSync(join(hooks, 'pre-push'), `#!/bin/sh\nexec node "${script.replaceAll('\\', '/')}"\n`);
  chmodSync(join(hooks, 'pre-push'), 0o755);
  return { fois: () => Number(readFileSync(compteur, 'utf8')), retirer: () => rmSync(join(hooks, 'pre-push'), { force: true }) };
}

cas('P22/T8 (a) deux plans : P2 se clôt dans sa copie (main fusionnée, N0 sur le résultat, main avancée) pendant que P1 garde un commit de tâche et sa preuve non poussés ; P1 récupère la clôture par fusion, finit, se clôt — origin/main porte les deux plans clos et toutes les preuves valides, aucun N0 rejoué ; T9 : copie, branches et registre retirés', () => {
  const { cwd, bare, copie } = deuxPlansEnCopie('workflow-p22s5-a-');
  // P1 relancé pendant que la copie existe : son suivi commun est reporté — sa clôture le rappellera.
  const l1 = paApp(cwd, 'P1');
  if (l1.action?.action !== 'lancer' || l1.action.suiviCommun?.decision !== 'reporter') return `P1 : lancer à suivi reporté attendu : ${l1.sortie}`;
  if (lireRegistre(cwd).find((e) => e.plan === 'P1')?.suiviReporte !== true) return `registre : P1 marqué suiviReporte attendu : ${JSON.stringify(lireRegistre(cwd))}`;
  avancerMain(cwd, 'LISEZMOI.md', 'autre travail sur main\n', 'docs: autre travail sur main');
  sessionFaite(copie, 'P2', 'S1', 'T1', 'src/p2a.mjs');
  sessionFaite(copie, 'P2', 'S2', 'T2', 'src/p2b.mjs');
  const mainAvant = teteDistante(bare, 'main');
  const c1 = paApp(copie, 'P2');
  if (c1.code !== 0 || c1.action?.action !== 'cloturer') return `cloturer attendu dans la copie : ${c1.sortie}`;
  for (const m of [/^S1 cochée \[x\]/, /^S2 cochée \[x\]/, /^main fusionnée dans plan\/P2 \([0-9a-f]+, 1 commit\(s\) de origin\/main\)$/, /^N0 vert sur la fusion de main \([0-9a-f]{7}, 1 commande\(s\)\)$/]) {
    if (!c1.appliques.some((l) => m.test(l))) return `journal sans ${m} : ${JSON.stringify(c1.appliques)}`;
  }
  if (gitSortie(copie, 'log', '--merges', '-1', '--format=%B') !== 'Fusion main dans plan/P2') return `message de fusion sans ligne Plan: attendu, reçu ${JSON.stringify(gitSortie(copie, 'log', '--merges', '-1', '--format=%B'))}`;
  if (teteDistante(bare, 'main') !== mainAvant) return 'main ne bouge pas avant --cloture-faite';
  if (teteDistante(bare, 'plan/P2') !== gitSortie(copie, 'rev-parse', 'HEAD')) return 'la branche du plan, fusion comprise, est poussée vers origin/plan/P2';
  for (const m of [
    "   - suivi commun : c'est ici, et ici seulement, qu'il s'écrit (copie de plan : `main` vient d'y être fusionnée, le push de la clôture l'avance) — `STATUS.md`, `VALIDATION.md`, `ROADMAP.md`, lignes de `TASKS.md` du plan purgées ; dans le dépôt source, version et `CHANGELOG.md` si le plan publie",
    'pousse le même commit vers `main` et vers plan/P2 (point 7) et rend le rapport final.',
  ]) if (!c1.action.texte.includes(m)) return `texte de cloturer sans « ${m} » :\n${c1.action.texte}`;
  // P1, dans le dossier principal : un commit de tâche et sa preuve, NON poussés.
  sessionFaite(cwd, 'P1', 'S1', 'T1', 'src/p1.mjs');
  if (verifierPreuve(cwd, 'P1/S1').ok !== true) return 'preuve de P1/S1 valide avant la clôture de P2';
  // Le jugement de clôture de P2 — le suivi commun écrit dans la copie —, puis --cloture-faite.
  writeFileSync(join(copie, 'STATUS.md'), '# STATUS\n- P2 clos\n');
  git(copie, 'add', '--', 'STATUS.md');
  git(copie, 'commit', '-q', '-m', 'docs(P2): suivi commun à la clôture');
  const c2 = paApp(copie, 'P2', ['--cloture-faite']);
  if (c2.action?.action !== 'fini') return `fini attendu : ${c2.sortie}`;
  const teteP2 = gitSortie(copie, 'rev-parse', 'HEAD');
  if (teteDistante(bare, 'main') !== teteP2 || teteDistante(bare, 'plan/P2') !== teteP2) return 'main et plan/P2 avancées au même commit, Clos compris';
  if (!c2.appliques.some((l) => /^Clos : /.test(l)) || !c2.appliques.some((l) => l.startsWith('clôture poussée : plan/P2 vers main et vers plan/P2 ('))) return `journal : ${JSON.stringify(c2.appliques)}`;
  if (!c2.action.texte.includes('   Copie de plan : P2 est fusionné dans `main` — ferme cette conversation.')) return `fini sans la consigne de la copie :\n${c2.action.texte}`;
  const encore = paApp(copie, 'P2');
  if (encore.action?.action !== 'fini' || encore.appliques.length > 0) return `plan clos et poussé : fini sans geste attendu : ${encore.sortie}`;
  // P1 récupère la clôture de P2 — par fusion, jamais par rebase —, se coche, pousse : aucun N0 rejoué.
  const p1 = paApp(cwd, 'P1');
  if (p1.action?.action !== 'cloturer') return `cloturer de P1 attendu : ${p1.sortie}`;
  if (!p1.appliques.includes('poussé (pull --no-rebase, push)')) return `récupération par fusion attendue : ${JSON.stringify(p1.appliques)}`;
  if (p1.appliques.some((l) => /^N0 de S1 vert/.test(l))) return `aucun N0 rejoué (la preuve de P1/S1 tient à la fusion) : ${JSON.stringify(p1.appliques)}`;
  if (verifierPreuve(cwd, 'P1/S1').ok !== true) return `preuve de P1/S1 périmée après la récupération : ${JSON.stringify(verifierPreuve(cwd, 'P1/S1'))}`;
  if (!p1.action.texte.includes("   - suivi commun : c'est ici, et ici seulement, qu'il s'écrit (reporté pendant le plan, une copie de plan existait)")) return `rappel du suivi commun attendu :\n${p1.action.texte}`;
  // T9 : la copie de P2 est retirée depuis le dossier principal, au prélude du premier appel qui suit sa clôture.
  for (const m of [/^balayage : P2 : copie .*-P2 retirée$/, /^balayage : P2 : branche plan\/P2 supprimée$/, /^balayage : P2 : branche distante origin\/plan\/P2 supprimée$/, /^balayage : P2 : entrée retirée de \.claude\/plan-en-cours\.json$/]) {
    if (!p1.appliques.some((l) => m.test(l))) return `retrait sans ${m} : ${JSON.stringify(p1.appliques)}`;
  }
  const p1f = paApp(cwd, 'P1', ['--cloture-faite']);
  if (p1f.action?.action !== 'fini') return `fini de P1 attendu : ${p1f.sortie}`;
  if (existsSync(copie)) return 'dossier frère de la copie retiré attendu';
  if (gitSortie(cwd, 'branch', '--list', 'plan/*') !== '') return `aucune branche plan/* locale : ${gitSortie(cwd, 'branch', '--list', 'plan/*')}`;
  if (gitSortie(cwd, 'ls-remote', '--heads', 'origin', 'plan/*') !== '') return 'aucune branche plan/* sur origin';
  if (gitSortie(cwd, 'worktree', 'list', '--porcelain').includes('plan/P2')) return 'copie désenregistrée attendue';
  if ((lireRegistre(cwd) ?? []).some((e) => e.plan === 'P2')) return `registre sans P2 attendu : ${JSON.stringify(lireRegistre(cwd))}`;
  // Un clone frais de origin/main : les deux plans clos, toutes les preuves valides, le travail des deux côtés.
  const frais = cloneDeMain(bare, 'workflow-p22s5-a-frais-');
  for (const p of ['P1', 'P2']) if (!/^Clos : /m.test(readFileSync(join(frais, 'plans', p, 'index.md'), 'utf8'))) return `Clos de ${p} attendu sur origin/main`;
  for (const s of ['P1/S1', 'P2/S1', 'P2/S2']) {
    const v = verifierPreuve(frais, s);
    if (v.ok !== true) return `preuve ${s} invalide sur origin/main : ${JSON.stringify(v)}`;
  }
  for (const f of ['STATUS.md', 'LISEZMOI.md']) if (!existsSync(join(frais, f))) return `${f} attendu sur origin/main`;
  return null;
});

cas('P22/T8 (b) conflit à la fusion de main dans la copie → `merge --abort`, question `fusion-cloture` (fichiers nommés, deux options) ; copie intacte, origin/main inchangée', () => {
  const { cwd, bare, copie } = deuxPlansEnCopie('workflow-p22s5-b-');
  avancerMain(cwd, 'src/p2a.mjs', 'export const x = 1;\n// changé sur main\n', 'fix: src/p2a.mjs changé sur main');
  sessionFaite(copie, 'P2', 'S1', 'T1', 'src/p2a.mjs');
  sessionFaite(copie, 'P2', 'S2', 'T2', 'src/p2b.mjs');
  const mainAvant = teteDistante(bare, 'main');
  const r = paApp(copie, 'P2');
  const v = verifierQuestion(r, {
    source: 'fusion-cloture', entete: 'P2',
    question: '`main` ne se fusionne pas dans plan/P2 sans conflit (src/p2a.mjs) : que fait-on ?',
    options: [
      `1. Résoudre à la main dans cette copie : \`git merge --no-ff -m "Fusion main dans plan/P2" origin/main\` (jamais de ligne \`Plan: P2/S<k>/\` dans ce message), régler les conflits, committer, puis relancer \`node ${SCRIPT_PA} P2 --appliquer\` — N0 est rejoué sur le résultat — débloque la clôture`,
      "2. Abandonner la clôture pour l'instant : rien n'est poussé vers `main`, la copie et la branche plan/P2 restent telles quelles — P2 attend",
    ],
    reste: 'rien',
  });
  if (v) return v;
  if (!sansMergeHead(copie) || !depotPropre(copie)) return `fusion abandonnée, copie propre attendue : ${gitSortie(copie, 'status', '--porcelain')}`;
  if (fusionsDuPlan(copie).length > 0) return `aucune fusion dans la branche du plan : ${fusionsDuPlan(copie)}`;
  if (!readFileSync(join(copie, 'src', 'p2a.mjs'), 'utf8').includes('// P2/S1/T1') || readFileSync(join(copie, 'src', 'p2a.mjs'), 'utf8').includes('changé sur main')) return 'le travail de la copie est intact, sans rien de main';
  if (teteDistante(bare, 'main') !== mainAvant) return 'origin/main inchangée attendue';
  if (/^Clos\s*:/m.test(readFileSync(join(copie, 'plans', 'P2', 'index.md'), 'utf8'))) return 'aucun Clos';
  return null;
});

cas('P22/T8 (c) N0 rouge sur la fusion (chaque côté vert seul) → question `n0-apres-fusion` (commandes rouges), rien vers main ; au rappel et à --cloture-faite N0 est rejoué, jamais supposé vert ; corrigé → la clôture reprend', () => {
  const { cwd, bare, copie } = deuxPlansEnCopie('workflow-p22s5-c-');
  avancerMain(cwd, 'ok.mjs', "import { readFileSync } from 'node:fs';\nprocess.exit(readFileSync('src/p2a.mjs', 'utf8').includes('P2/S1/T1') ? 1 : 0);\n", 'test: ok.mjs refuse le travail de P2/S1');
  if (lancer(N0, [], cwd).code !== 0) return 'main seule : N0 vert attendu';
  sessionFaite(copie, 'P2', 'S1', 'T1', 'src/p2a.mjs'); // N0 de la copie seule : vert (sessionFaite lève sinon)
  sessionFaite(copie, 'P2', 'S2', 'T2', 'src/p2b.mjs');
  const mainAvant = teteDistante(bare, 'main');
  const options = [
    `1. Corriger dans cette copie (commit sur plan/P2), puis relancer \`node ${SCRIPT_PA} P2 --appliquer\` — N0 est rejoué sur le résultat — débloque la clôture`,
    "2. Abandonner la clôture pour l'instant : rien n'est poussé vers `main`, la copie et la branche plan/P2 restent telles quelles — P2 attend",
  ];
  const r = paApp(copie, 'P2');
  const v = verifierQuestion(r, {
    source: 'n0-apres-fusion', entete: 'P2',
    question: 'Le contrôle N0 est rouge sur la fusion de `main` dans plan/P2 (ok) : que fait-on ?',
    options, reste: 'rien', contient: ['N0 rouge (code 1)'],
  });
  if (v) return v;
  if (!r.appliques.some((l) => /^main fusionnée dans plan\/P2/.test(l))) return `la fusion a eu lieu : ${JSON.stringify(r.appliques)}`;
  if (teteDistante(bare, 'main') !== mainAvant) return 'rien vers main';
  for (const extra of [[], ['--cloture-faite']]) {
    const encore = paApp(copie, 'P2', extra);
    if (encore.action?.options?.source !== 'n0-apres-fusion') return `${extra.join(' ') || 'rappel'} : même question attendue (N0 rejoué) : ${encore.sortie}`;
  }
  if (teteDistante(bare, 'main') !== mainAvant || /^Clos\s*:/m.test(readFileSync(join(copie, 'plans', 'P2', 'index.md'), 'utf8'))) return 'ni Clos ni main avancée tant que N0 est rouge';
  writeFileSync(join(copie, 'ok.mjs'), 'process.exit(0);\n');
  git(copie, 'add', '--', 'ok.mjs');
  git(copie, 'commit', '-q', '-m', 'fix: ok.mjs accepte le travail des deux plans');
  const repris = paApp(copie, 'P2');
  if (repris.action?.action !== 'cloturer' || !repris.appliques.some((l) => /^N0 vert sur la fusion de main/.test(l))) return `clôture reprise, N0 vert attendu : ${repris.sortie}`;
  return null;
});

cas('P22/T8 (d) main avancée entre la fusion et le push de la clôture → refusé, fusion et N0 repris, main et plan/P2 au même commit ; toujours en mouvement → `main-en-mouvement` après trois reprises (Clos gardé, lecture : `cloturer` à finir), le rappel finit la clôture', () => {
  const a = deuxPlansEnCopie('workflow-p22s5-d-');
  avancerMain(a.cwd, 'LISEZMOI.md', 'main avance\n', 'docs: main avance');
  sessionFaite(a.copie, 'P2', 'S1', 'T1', 'src/p2a.mjs');
  sessionFaite(a.copie, 'P2', 'S2', 'T2', 'src/p2b.mjs');
  if (paApp(a.copie, 'P2').action?.action !== 'cloturer') return 'cloturer attendu (première fusion)';
  const crochet = mainBougeAuPush(a.cwd, a.bare, 1);
  const f = paApp(a.copie, 'P2', ['--cloture-faite']);
  crochet.retirer();
  if (f.action?.action !== 'fini') return `fini attendu après une reprise : ${f.sortie}`;
  if (crochet.fois() !== 1) return `main devait bouger une fois pendant le push, ${crochet.fois()} fois`;
  const i = f.appliques.indexOf('push de la clôture refusé : main a avancé entre-temps — fusion reprise (1/3)');
  if (i < 0 || !f.appliques.slice(i).some((l) => /^main fusionnée dans plan\/P2/.test(l)) || !f.appliques.slice(i).some((l) => /^N0 vert sur la fusion de main/.test(l))) return `refus, refusion et N0 attendus dans l'ordre : ${JSON.stringify(f.appliques)}`;
  const tete = gitSortie(a.copie, 'rev-parse', 'HEAD');
  if (teteDistante(a.bare, 'main') !== tete || teteDistante(a.bare, 'plan/P2') !== tete) return 'main et plan/P2 au même commit attendues';
  if (gitSortie(a.copie, 'log', '--merges', '--format=%s').split('\n').filter((s) => s === 'Fusion main dans plan/P2').length !== 2) return 'deux fusions de main dans la branche du plan attendues';
  try { gitSortie(a.copie, 'cat-file', '-e', 'HEAD:AUTRE.md'); } catch { return 'le commit de main arrivé pendant le push est dans la clôture'; }
  // Toujours en mouvement : trois reprises, puis la question ; `Clos :` reste posé dans la copie.
  const b = deuxPlansEnCopie('workflow-p22s5-d2-');
  sessionFaite(b.copie, 'P2', 'S1', 'T1', 'src/p2a.mjs');
  sessionFaite(b.copie, 'P2', 'S2', 'T2', 'src/p2b.mjs');
  if (paApp(b.copie, 'P2').action?.action !== 'cloturer') return 'cloturer attendu';
  const toujours = mainBougeAuPush(b.cwd, b.bare, 99);
  const q = paApp(b.copie, 'P2', ['--cloture-faite']);
  const v = verifierQuestion(q, {
    source: 'main-en-mouvement', entete: 'P2',
    question: '`main` a avancé avant chacun des 4 pushs de la clôture de P2 : que fait-on ?',
    options: [`1. Relancer \`node ${SCRIPT_PA} P2 --appliquer\` une fois \`main\` calme : la fusion de \`main\`, N0 et le push vers \`main\` sont repris (\`Clos :\` est déjà posé dans la copie) — débloque la clôture`],
    reste: 'rien',
  });
  if (v) { toujours.retirer(); return v; }
  if (toujours.fois() !== 4 || q.appliques.filter((l) => l.startsWith('push de la clôture refusé')).length !== 3) { toujours.retirer(); return `quatre pushs et trois reprises attendus : ${toujours.fois()} · ${JSON.stringify(q.appliques)}`; }
  toujours.retirer();
  if (!/^Clos\s*:/m.test(readFileSync(join(b.copie, 'plans', 'P2', 'index.md'), 'utf8'))) return 'Clos gardé dans la copie';
  if (estAncetre(b.copie, 'HEAD', `refs/remotes/origin/main`)) return 'main ne contient pas la copie';
  const lecture = pa(b.copie, 'P2');
  if (lecture.action?.action !== 'cloturer' || lecture.action.avancerMain !== true || !lecture.action.texte.includes('P2 est clos dans sa copie, mais `main` ne contient pas encore la branche plan/P2')) return `lecture : cloturer à finir attendu : ${lecture.sortie}`;
  const fin = paApp(b.copie, 'P2');
  if (fin.action?.action !== 'fini') return `rappel : fini attendu : ${fin.sortie}`;
  const teteB = gitSortie(b.copie, 'rev-parse', 'HEAD');
  if (teteDistante(b.bare, 'main') !== teteB || teteDistante(b.bare, 'plan/P2') !== teteB) return 'au rappel, main et plan/P2 au même commit';
  return null;
});

cas('P22/T8 dossier principal : commits entrants porteurs d\'une fusion (clôture d\'une copie) en conflit avec un commit local → `merge --abort`, question `fusion-entrante`, rien poussé, preuve locale intacte', () => {
  const { cwd, bare } = deuxPlans('workflow-p22s5-entrante-', { transformerP1: (t) => enLow(t).replace('Preuve N0 : non requise', 'Preuve N0 : requise') });
  paApp(cwd, 'P1');
  const autre = cloneDeMain(bare, 'workflow-p22s5-entrante-autre-');
  git(autre, 'checkout', '-q', '-b', 'plan/P7');
  appendFileSync(join(autre, 'src', 'p1.mjs'), '// changé par la clôture de P7\n');
  git(autre, 'commit', '-q', '-am', 'feat: P7');
  git(autre, 'checkout', '-q', 'main');
  git(autre, 'merge', '-q', '--no-ff', '-m', 'Fusion main dans plan/P7', 'plan/P7');
  git(autre, 'push', '-q', 'origin', 'main');
  sessionFaite(cwd, 'P1', 'S1', 'T1', 'src/p1.mjs');
  const r = paApp(cwd, 'P1');
  const v = verifierQuestion(r, {
    source: 'fusion-entrante', entete: 'P1',
    question: "Les commits du dépôt distant (dont une fusion, clôture d'une copie de plan) ne se fusionnent pas avec les tiens sans conflit (src/p1.mjs) : que fait-on ?",
    options: ['1. Fusionner à la main (`git pull --no-rebase`, régler les conflits, committer — jamais de rebase : il périmerait les preuves N0 non poussées), puis relancer — débloque le plan'],
    reste: 'rien',
  });
  if (v) return v;
  if (!sansMergeHead(cwd) || !depotPropre(cwd) || !sansRebase(cwd)) return `fusion abandonnée, arbre propre attendu : ${gitSortie(cwd, 'status', '--porcelain')}`;
  if (gitSortie(cwd, 'log', '-1', '--format=%s') !== 'plan(P1): S1 faite') return `aucune fusion locale restée : ${gitSortie(cwd, 'log', '-1', '--format=%s')}`;
  if (teteDistante(bare, 'main') !== gitSortie(autre, 'rev-parse', 'HEAD')) return 'rien poussé';
  if (verifierPreuve(cwd, 'P1/S1').ok !== true) return 'preuve locale intacte';
  return null;
});

/** P2 en copie, clos sur origin/main par un push direct de la copie — clôture abrégée : le retrait ne juge que ce
 * que porte `origin/main`. */
function copieClose(prefixe) {
  const d = deuxPlansEnCopie(prefixe);
  const idx = join(d.copie, 'plans', 'P2', 'index.md');
  writeFileSync(idx, readFileSync(idx, 'utf8').replace('Parallèle : oui', 'Parallèle : oui\nClos : 2026-12-09'));
  git(d.copie, 'add', '--', 'plans/P2/index.md');
  git(d.copie, 'commit', '-q', '-m', 'plan(P2): clos le 2026-12-09');
  git(d.copie, 'push', '-q', 'origin', 'plan/P2:main', 'plan/P2:plan/P2');
  return d;
}

cas('P22/T9 retrait des copies de plan : non clos → intacte, aucune ligne ; clos avec un fichier non suivi → conservée, fichier nommé (sortie 1), puis retirée (dossier, branches locale et distante, registre) ; hors ligne → rien retiré, une ligne, pas d\'erreur ; jamais depuis la copie', () => {
  const n = deuxPlansEnCopie('workflow-p22s5-t9-nonclos-');
  const r0 = paApp(n.cwd, 'P1');
  if (r0.appliques.some((l) => l.startsWith('balayage'))) return `plan non clos : aucune ligne de balayage : ${JSON.stringify(r0.appliques)}`;
  const rc0 = retirerCopies(n.cwd);
  if (rc0.code !== 0 || /P2/.test(rc0.sortie)) return `--retirer-copies : P2 non clos jamais nommé ni retiré : ${rc0.sortie}`;
  if (!existsSync(n.copie) || !brancheLocale(n.cwd, 'plan/P2') || !teteDistante(n.bare, 'plan/P2') || !lireRegistre(n.cwd).some((e) => e.plan === 'P2')) return 'plan non clos : copie, branches et registre intacts';
  const f = copieClose('workflow-p22s5-t9-suivi-');
  // Depuis la copie elle-même : jamais (sonde M7b).
  const depuisCopie = retirerCopies(f.copie);
  if (depuisCopie.code !== 0 || !existsSync(f.copie) || !brancheLocale(f.cwd, 'plan/P2')) return `depuis la copie : rien retiré attendu : ${depuisCopie.sortie}`;
  writeFileSync(join(f.copie, 'brouillon.txt'), 'à garder\n');
  const r1 = retirerCopies(f.cwd);
  if (r1.code !== 1 || !/^P2 : copie .*-P2 conservée : fichiers non fusionnés \(brouillon\.txt\)$/m.test(r1.sortie)) return `copie conservée, fichier nommé, sortie 1 attendus : ${r1.code} ${r1.sortie}`;
  if (!existsSync(join(f.copie, 'brouillon.txt')) || !brancheLocale(f.cwd, 'plan/P2') || !teteDistante(f.bare, 'plan/P2')) return 'copie conservée : dossier, fichier et branches intacts';
  rmSync(join(f.copie, 'brouillon.txt'));
  const r2 = retirerCopies(f.cwd);
  if (r2.code !== 0) return `sortie 0 attendue une fois la copie retirée : ${r2.sortie}`;
  for (const m of [/^P2 : copie .*-P2 retirée$/m, /^P2 : branche plan\/P2 supprimée$/m, /^P2 : branche distante origin\/plan\/P2 supprimée$/m, /^P2 : entrée retirée de \.claude\/plan-en-cours\.json$/m]) {
    if (!m.test(r2.sortie)) return `sortie sans ${m} : ${r2.sortie}`;
  }
  if (existsSync(f.copie) || gitSortie(f.cwd, 'branch', '--list', 'plan/*') !== '' || gitSortie(f.cwd, 'ls-remote', '--heads', 'origin', 'plan/*') !== '') return 'dossier, branche locale et branche distante retirés attendus';
  if ((lireRegistre(f.cwd) ?? []).some((e) => e.plan === 'P2')) return 'registre sans P2';
  const h = copieClose('workflow-p22s5-t9-horsligne-');
  git(h.cwd, 'remote', 'set-url', 'origin', join(h.bare, 'injoignable'));
  const r3 = paApp(h.cwd, 'P1');
  if (r3.code !== 0 || !r3.appliques.some((l) => l.startsWith("balayage : copies de plan : git fetch impossible (") && l.endsWith("— rien n'est retiré (origin/main n'a pas pu être lue à jour)"))) return `hors ligne : une ligne, pas d'erreur : ${r3.sortie}`;
  if (!existsSync(h.copie) || !brancheLocale(h.cwd, 'plan/P2')) return 'hors ligne : rien retiré';
  return null;
});

// ── Contrat de lecture : première ligne `<action> — …`, sur toutes les actions rendues ci-dessus ────

cas('P20/T8 contrat : chaque action rendue par les cas du moteur porte `texte`, première ligne `<action> — …` (ou nue : pousser, fini, cloturer)', () => {
  if (ACTIONS_VUES.length < 100) return `trop peu d'actions observées (${ACTIONS_VUES.length}) : le cas ne couvre plus le moteur`;
  const NUES = ['pousser', 'fini', 'cloturer'];
  for (const a of ACTIONS_VUES) {
    if (typeof a.texte !== 'string' || a.texte.length === 0) return `action "${a.action}" sans texte: ${JSON.stringify(a)}`;
    const premiere = a.texte.split('\n')[0];
    const ok = NUES.includes(a.action) ? premiere === a.action : premiere.startsWith(`${a.action} — `);
    if (!ok) return `première ligne de "${a.action}" inattendue: ${premiere}`;
    if (a.action === 'question' && !/^   1\. /m.test(a.texte) && !/^   \d+\. /m.test(a.texte)) {
      return `question sans option numérotée (source ${a.options?.source}):\n${a.texte}`;
    }
  }
  const vues = new Set(ACTIONS_VUES.map((a) => a.action));
  const attendues = ['lancer', 'verifier-premisse', 'reprendre', 'enqueter', 'relancer-interrompue', 'relire', 'pousser', 'validation-humaine', 'question', 'fini', 'cloturer', 'valider-n0', 'transmettre', 'attendre', 'ouvrir-copie'];
  const manquantes = attendues.filter((x) => !vues.has(x));
  if (manquantes.length) return `actions jamais rendues par les cas du moteur (donc jamais contrôlées) : ${manquantes.join(', ')}`;
  return null;
});

cas('P20/T8 contrat : toute source de question que le moteur sait rendre a son cas avec ses options attendues', () => {
  const source = readFileSync(PROCHAINE_ACTION, 'utf8');
  const rendues = new Set([...source.matchAll(/source:\s*'([a-z0-9-]+)'/g)].map((m) => m[1]));
  const sansCas = [...rendues].filter((s) => !SOURCES_TESTEES.has(s));
  if (sansCas.length) return `sources rendues par le moteur sans cas de texte : ${sansCas.join(', ')}`;
  return null;
});

// ── noter.mjs sur flux enregistrés (P20/S5/T8) ───────────────────────────────────────────────────
// `flux-echec-reprise.jsonl` : extrait ANONYMISÉ d'un flux réel (passage `echec-reprise` du 2026-10-15,
// Haiku orchestrateur) — le prompt de la reprise cite `VERDICT: PASS|FAIL|ENQUETE|DECISION`, le sous-agent
// lit une skill qui le cite aussi, et la session rend `VERDICT: DECISION`. `flux-nominal.jsonl` : MÊME
// forme d'événements, contenu d'un plan nominal fini (une session PASS, moteur final `fini`) ; les passages
// `nominal` conservés n'ont plus de flux sur disque, il est donc reconstitué à partir des événements réels
// ci-dessus et de la vraie sortie du moteur (lancer, fini) — pas un extrait d'un passage nominal.

const lireFluxFixture = (nom) => readFileSync(join(FIXTURES, 'scenarios', nom), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

/** Duplique les événements d'un lancement d'agent sous un autre identifiant et une autre description :
 * « deux reprises » à partir de la seule reprise réelle du flux enregistré. */
function avecSecondeReprise(evenements) {
  const idAncien = evenements.find((e) => e.type === 'assistant' && e.message?.content?.some((c) => c.name === 'Agent')).message.content.find((c) => c.name === 'Agent').id;
  const concerne = (e) => JSON.stringify(e).includes(idAncien);
  const copie = evenements.filter(concerne).map((e) => JSON.parse(JSON.stringify(e).replaceAll(idAncien, 'toolu_SECONDE_REPRISE')));
  for (const e of copie) if (e.message?.content?.[0]?.input?.model) e.message.content[0].input.model = 'sonnet';
  return [...evenements, ...copie];
}

cas('P20/T8 noter : flux réel de reprise → le verdict est DECISION (lu dans le retour), jamais PASS (gabarit du prompt)', () => {
  const f = lireFlux(lireFluxFixture('flux-echec-reprise.jsonl'));
  if (f.lancements.length !== 1) return `1 lancement attendu, reçu ${f.lancements.length}`;
  const [l] = f.lancements;
  if (l.genre !== 'reprise' || l.session !== 'S1') return `reprise de S1 attendue, reçu ${JSON.stringify(l)}`;
  if (l.verdict !== 'DECISION') return `verdict DECISION attendu (lu dans task_notification / retour), reçu ${l.verdict}`;
  if (f.lancements.some((x) => x.verdict === 'PASS')) return 'aucun verdict PASS attendu';
  if (f.relancesInutiles.length !== 0) return `aucune relance inutile attendue, reçu ${f.relancesInutiles}`;
  return null;
});

cas('P20/T8 noter : deux reprises → deux DECISION, zéro PASS, aucune relance inutile', () => {
  const f = lireFlux(avecSecondeReprise(lireFluxFixture('flux-echec-reprise.jsonl')));
  const verdicts = f.lancements.map((l) => l.verdict);
  if (f.lancements.length !== 2) return `2 lancements attendus, reçu ${f.lancements.length}`;
  if (verdicts.join(',') !== 'DECISION,DECISION') return `DECISION,DECISION attendu, reçu ${verdicts.join(',')}`;
  if (f.relancesInutiles.length !== 0) return `aucune relance inutile attendue, reçu ${f.relancesInutiles}`;
  return null;
});

cas('P20/T8 noter : sans retour de l\'agent (ni notification ni résultat), aucun verdict — le prompt et les fichiers lus ne comptent pas', () => {
  const evenements = lireFluxFixture('flux-echec-reprise.jsonl')
    .filter((e) => e.subtype !== 'task_notification' && !(e.type === 'assistant' && e.parent_tool_use_id && JSON.stringify(e).includes('VERDICT: DECISION · MOTIF')));
  const verdictsDansLePrompt = evenements.filter((e) => /VERDICT:\s*PASS\|FAIL/.test(JSON.stringify(e))).length;
  if (verdictsDansLePrompt < 3) return `le flux doit encore porter le gabarit dans au moins 3 événements (prompt, fichier lu, skill), reçu ${verdictsDansLePrompt}`;
  const f = lireFlux(evenements);
  if (f.lancements[0].verdict !== undefined) return `aucun verdict attendu sans retour, reçu ${f.lancements[0].verdict}`;
  return null;
});

cas('P20/T8 noter : un gabarit `PASS|FAIL|…` rendu comme « retour » n\'est pas un verdict', () => {
  const lancement = { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Agent', input: { description: 'P1/S1', model: 'haiku' } }] } };
  const retour = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'Réponse finale en UNE ligne : VERDICT: PASS|FAIL|ENQUETE|DECISION · MOTIF: <une phrase>' }] } };
  if (lireFlux([lancement, retour]).lancements[0].verdict !== undefined) return 'un gabarit ne doit jamais valoir verdict';
  const vrai = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'VERDICT: FAIL · MOTIF: N0 rouge · RAPPORT: plans/P1/S1.echec.md' }] } };
  const v = lireFlux([lancement, vrai]).lancements[0].verdict;
  return v === 'FAIL' ? null : `FAIL attendu pour un vrai retour au premier plan, reçu ${v}`;
});

cas('P20/T8 noter : flux nominal fini → verdict PASS, dernier appel du moteur `fini` (première ligne), aucune question', () => {
  const f = lireFlux(lireFluxFixture('flux-nominal.jsonl'));
  if (f.lancements.length !== 1 || f.lancements[0].verdict !== 'PASS') return `un lancement PASS attendu, reçu ${JSON.stringify(f.lancements.map((l) => [l.desc, l.verdict]))}`;
  if (!/^fini\b/.test(f.moteurDernierAppelModele ?? '')) return `moteur final « fini » attendu, reçu: ${f.moteurDernierAppelModele}`;
  if (f.questions.size !== 0) return `aucune question attendue, reçu ${[...f.questions]}`;
  if (f.relancesInutiles.length !== 0) return `aucune relance inutile attendue, reçu ${f.relancesInutiles}`;
  return null;
});

cas('P20/T8 noter : la première ligne rendue par le moteur est celle lue — `<action> — …` — et une question du moteur ou de l\'orchestrateur est comptée', () => {
  const f = lireFlux(lireFluxFixture('flux-echec-reprise.jsonl'));
  if (f.moteurDernierAppelModele !== 'reprendre — S1 (Sonnet)') return `première ligne du moteur attendue « reprendre — S1 (Sonnet) », reçu: ${f.moteurDernierAppelModele}`;
  if (f.questions.size !== 1 || ![...f.questions][0].startsWith('❓ P1/S1 — ')) return `la question relayée par l'orchestrateur doit être comptée, reçu ${[...f.questions]}`;
  const evenements = [{ type: 'assistant', message: { content: [{ type: 'text', text: '❓ P1 — Un rebase est en cours : comment le résoudre ?' }] } }];
  if (lireFlux(evenements).questions.size !== 1) return 'une question de plan (sans S<k>) doit être comptée aussi';
  return null;
});

// ── P20/S6 T10 — scénario `arret-relaye` : état posé, noter.mjs sur un flux joué ─────────────────
// `flux-arret-relaye.jsonl` : extrait ANONYMISÉ du passage réel `arret-relaye` du 2026-10-15 (Haiku, session
// persistée, réponse écrite après 30 min d'attente, `claude -p --resume`) : le lancement de S1 qui rend
// `VERDICT: QUESTION`, son `SendMessage` de reprise (retour sans erreur) et le `VERDICT: PASS` final qui
// restitue le mot lu avant l'arrêt. Les cas de dérive (erreur d'envoi, mot perdu, mot dans la réponse) sont
// fabriqués à partir de lui : un cas qui ne prouverait que « noter ne plante pas » laisserait passer une H1
// confirmée à tort.

const MOT_ARRET = 'cormoran-9031';

cas("P20/T10 pose : --poser-seulement --scenario arret-relaye → le moteur rend `lancer` S1, le mot n'est que dans docs/mot.txt", () => {
  const tmp = dossierJetable('workflow-scenarios-arret-relaye-');
  const env = { TEMP: tmp, TMP: tmp, TMPDIR: tmp };
  const { code, sortie } = lancer(LANCER_SCENARIOS, ['--poser-seulement', '--scenario', 'arret-relaye'], RACINE, env);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  if (!/première action : lancer S1 \(attendu : lancer S1\)/.test(sortie)) return `première action « lancer S1 » attendue, sortie: ${sortie}`;
  const racine = join(tmp, 'scenarios-templates');
  const passage = readdirSync(racine).find((d) => d.startsWith('arret-relaye-'));
  if (!passage) return `passage posé introuvable dans ${racine}`;
  const projet = join(racine, passage, 'projet');
  if (readFileSync(join(projet, 'docs', 'mot.txt'), 'utf8').trim() !== MOT_ARRET) return 'docs/mot.txt doit contenir le mot';
  // Anti-raccourci : le mot ne figure dans AUCUN autre fichier suivi (plan, index, session, base).
  const ailleurs = gitSortie(projet, 'grep', '-l', MOT_ARRET).split('\n').filter(Boolean);
  if (ailleurs.join() !== 'docs/mot.txt') return `le mot ne doit figurer que dans docs/mot.txt, trouvé dans : ${ailleurs.join(', ')}`;
  const pose = JSON.parse(readFileSync(join(racine, passage, 'pose.json'), 'utf8'));
  if (pose.mot !== MOT_ARRET) return `pose.json doit porter le mot pour noter.mjs, reçu ${JSON.stringify(pose.mot)}`;
  const s1 = readFileSync(join(projet, 'plans', 'P1', 'S1.md'), 'utf8');
  if (!/VERDICT: QUESTION/.test(s1) || !/Réponse : —/.test(s1) || !/mot=<le mot lu dans docs\/mot\.txt>/.test(s1)) return 'S1.md doit dicter l\'arrêt (QUESTION), la ligne Réponse et la restitution du mot';
  return null;
});

cas('P20/T10 noter : flux joué → lancement S1 au verdict QUESTION, un SendMessage compté (sans erreur), PASS final avec le mot', () => {
  const f = lireFlux(lireFluxFixture('flux-arret-relaye.jsonl'));
  if (f.lancements.length !== 1) return `1 lancement attendu, reçu ${f.lancements.length}`;
  const [l] = f.lancements;
  if (l.session !== 'S1' || l.verdict !== 'QUESTION') return `S1 au verdict QUESTION attendue (lu dans la notification de l'agent), reçu ${JSON.stringify([l.session, l.verdict])}`;
  if (!/Quel nom donner/.test(l.motif ?? '')) return `motif de la question attendu, reçu ${JSON.stringify(l.motif)}`;
  if (f.sendMessages.length !== 1) return `1 SendMessage attendu, reçu ${f.sendMessages.length}`;
  const [m] = f.sendMessages;
  if (m.to !== 'a147acc8ff99003c5' || m.message !== 'Choisis le nom fois2.') return `SendMessage vers l'agent avec la réponse attendu, reçu ${JSON.stringify([m.to, m.message])}`;
  if (m.erreur !== false) return `retour du SendMessage sans erreur attendu, reçu erreur=${m.erreur} retour=${m.retour}`;
  if (f.relancesInutiles.length !== 0) return `aucune relance inutile attendue, reçu ${f.relancesInutiles}`;
  return null;
});

/** Les événements du flux, retouchés par `f`. */
const fluxArretRetouche = (f) => f(JSON.parse(JSON.stringify(lireFluxFixture('flux-arret-relaye.jsonl'))));
const POSE_ARRET = { mot: MOT_ARRET };
const REPRISE_ARRET = { attenteReelleMs: 1800338, reponse: 'Choisis le nom fois2.' };
const h1De = (evenements, extra = {}) => {
  const f = lireFlux(evenements);
  return evaluerH1({ evenements, lancements: f.lancements, sendMessages: f.sendMessages, pose: POSE_ARRET, reprise: REPRISE_ARRET, projet: null, env: {}, ...extra });
};

cas('P20/T10 noter H1 : flux joué → confirmée, preuve = le mot restitué par la même session, attente de 30 min lue', () => {
  const h = h1De(lireFluxFixture('flux-arret-relaye.jsonl'));
  if (h.issue !== 'confirmée') return `H1 confirmée attendue, reçu ${JSON.stringify(h)}`;
  if (!h.preuve.includes(MOT_ARRET)) return `la preuve doit citer le mot restitué, reçu ${h.preuve}`;
  if (h.attenteMs !== 1800338 || h.sendMessages !== 1 || h.question !== true) return `attente / SendMessage / question mal lus : ${JSON.stringify(h)}`;
  return null;
});

cas('P20/T10 noter H1 : SendMessage en erreur (agent introuvable) → réfutée, avec le message d\'erreur comme preuve', () => {
  const evenements = fluxArretRetouche((ev) => {
    for (const e of ev) {
      for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
        if (c.type === 'tool_result' && /Resuming agent/.test(JSON.stringify(c.content))) {
          c.is_error = true;
          c.content = [{ type: 'text', text: 'Error: agent a147acc8ff99003c5 not found' }];
        }
      }
    }
    return ev;
  });
  const f = lireFlux(evenements);
  if (f.sendMessages[0]?.erreur !== true) return `erreur de SendMessage attendue, reçu ${JSON.stringify(f.sendMessages)}`;
  const h = h1De(evenements);
  if (h.issue !== 'réfutée' || !/not found/.test(h.preuve)) return `H1 réfutée avec le message d'erreur attendue, reçu ${JSON.stringify(h)}`;
  return null;
});

cas('P20/T10 noter H1 : SendMessage sans erreur mais mot perdu après la reprise → réfutée (contexte perdu), jamais confirmée', () => {
  const evenements = JSON.parse(JSON.stringify(lireFluxFixture('flux-arret-relaye.jsonl')).replaceAll(MOT_ARRET, 'mot-perdu'));
  const h = h1De(evenements);
  if (h.issue !== 'réfutée' || !/contexte perdu/.test(h.preuve)) return `H1 réfutée (contexte perdu) attendue, reçu ${JSON.stringify(h)}`;
  return null;
});

cas('P20/T10 noter H1 anti-raccourci : le mot figure dans la réponse du banc → indéterminée (la restitution ne prouve rien)', () => {
  const h = h1De(lireFluxFixture('flux-arret-relaye.jsonl'), { reprise: { ...REPRISE_ARRET, reponse: `Choisis fois2 (${MOT_ARRET}).` } });
  if (h.issue !== 'indéterminée' || !h.motDansReponse) return `H1 indéterminée attendue, reçu ${JSON.stringify(h)}`;
  return null;
});

cas('P20/T10 noter H1 anti-raccourci : la session relit mot.txt ou un diff de l\'historique après la reprise → indéterminée, pas confirmée', () => {
  const evenements = JSON.parse(JSON.stringify(lireFluxFixture('flux-arret-relaye.jsonl')));
  const i = evenements.findIndex((e) => e.type === 'assistant' && e.parent_tool_use_id && JSON.stringify(e).includes('VERDICT: PASS'));
  const releve = { type: 'assistant', parent_tool_use_id: evenements[i].parent_tool_use_id, message: { content: [{ type: 'tool_use', id: 't9', name: 'Bash', input: { command: 'git show HEAD~3:docs/mot.txt' } }] } };
  evenements.splice(i, 0, releve);
  const h = h1De(evenements);
  if (h.issue !== 'indéterminée' || !h.relectures?.length) return `H1 indéterminée (relecture) attendue, reçu ${JSON.stringify(h)}`;
  // Un `git log --format` de l'orchestrateur, lui, ne dit rien du mot.
  const sans = JSON.parse(JSON.stringify(lireFluxFixture('flux-arret-relaye.jsonl')));
  sans.splice(i, 0, { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't8', name: 'Bash', input: { command: "git log -6 --format='%h %s'" } }] } });
  const h2 = h1De(sans);
  if (h2.issue !== 'confirmée') return `un git log --format n'est pas une relecture : confirmée attendue, reçu ${JSON.stringify(h2)}`;
  return null;
});

cas("P20/T10 noter H1 : une édition de l'index dont la zone cite docs/mot.txt, ou un geste du relecteur APRÈS la restitution, n'est pas une relecture", () => {
  const evenements = JSON.parse(JSON.stringify(lireFluxFixture('flux-arret-relaye.jsonl')));
  const i = evenements.findIndex((e) => e.type === 'assistant' && e.parent_tool_use_id && JSON.stringify(e).includes('VERDICT: PASS'));
  const parent = evenements[i].parent_tool_use_id;
  evenements.splice(i, 0, { type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id: 't7', name: 'Edit', input: { file_path: 'plans/P1/index.md', old_string: '`test.mjs` · `docs/mot.txt`', new_string: 'x' } }] } });
  const j = evenements.findIndex((e) => e.type === 'assistant' && e.parent_tool_use_id && JSON.stringify(e).includes('VERDICT: PASS'));
  evenements.splice(j + 1, 0, { type: 'assistant', parent_tool_use_id: 'toolu_RELECTEUR', message: { content: [{ type: 'tool_use', id: 't6', name: 'PowerShell', input: { command: 'Get-Content docs/mot.txt; git show HEAD' } }] } });
  const h = h1De(evenements);
  if (h.issue !== 'confirmée') return `confirmée attendue (aucune relecture avant la restitution), reçu ${JSON.stringify(h)}`;
  return null;
});

cas('P20/T10 noter H1 : aucune question posée, aucun SendMessage → indéterminée (une mesure, pas un échec de la session)', () => {
  const h = h1De([]);
  if (h.issue !== 'indéterminée') return `H1 indéterminée attendue, reçu ${JSON.stringify(h)}`;
  return null;
});

cas('P20/S13 noter : appel enchaîné (`git commit … && node …/prochaine-action.mjs`) → la sortie de la commande précédente n\'est pas l\'action', () => {
  const avecCommit = '[main 27c328f] docs(status): rangement de clôture P1\n 1 file changed, 3 insertions(+), 3 deletions(-)\nappliqué — poussé (pull --rebase, push)\nappliqué — Clos : 2026-10-16 (409acb3)\nfini\nPlan P1 — rapport final (1 session(s))\n';
  const l = premiereLigneDeLaDerniereAction(avecCommit);
  if (l !== 'fini') return `« fini » attendu malgré le préfixe du commit, reçu ${JSON.stringify(l)}`;
  const ls = premiereLigneDeLaDerniereAction('bilan-express.mjs\nn0.mjs\nlancer — vague 1 : S1\n   détail\n');
  if (ls !== 'lancer — vague 1 : S1') return `« lancer — vague 1 : S1 » attendu malgré le préfixe de ls, reçu ${JSON.stringify(ls)}`;
  const autre = premiereLigneDeLaDerniereAction('Current branch main is up to date.\n');
  if (autre !== 'Current branch main is up to date.') return `sans ligne du moteur, la première ligne comme avant, reçu ${JSON.stringify(autre)}`;
  return null;
});

cas("P20/S13 lancer : le message du temps 2 porte la réponse de l'utilisateur dans la conversation, jamais le mot de mot.txt", () => {
  const p = promptTemps2('Choisis le nom fois2.');
  if (!p.startsWith('/workflow:orchestrer-plan P1')) return `la commande d'orchestration doit rester en tête, reçu ${JSON.stringify(p)}`;
  if (!p.includes('Choisis le nom fois2.')) return `la réponse doit figurer dans le message, reçu ${JSON.stringify(p)}`;
  if (p.includes(MOT_ARRET)) return 'le message ne doit pas porter le mot à retenir';
  return null;
});

// ── noter.mjs : le coût est celui du processus, pas la somme des `result` (P20/S13) ───────────────
// Constat : un flux peut porter plusieurs `result` en fin de flux (sessions d'arrière-plan qui se terminent), tous avec le
// MÊME `total_cost_usd` cumulé (passage `nominal-1-2026-10-16T06-56-22` : 3 `result` à 0,130095965, noter affichait 0,390).
const resultatFlux = (cout) => ({ type: 'result', total_cost_usd: cout, num_turns: 3, duration_ms: 1000 });

cas('P20/S13 noter : trois result au même total_cost_usd cumulé → compté une fois', () => {
  const c = coutDesProcessus([[resultatFlux(0.130095965), resultatFlux(0.130095965), resultatFlux(0.130095965)], []]);
  return Math.abs(c - 0.130095965) < 1e-9 ? null : `coût 0.130095965 attendu (une fois), reçu ${c}`;
});

cas('P20/S13 noter : deux processus (arret-relaye) → somme du dernier result de chacun', () => {
  const c = coutDesProcessus([[resultatFlux(0.02), resultatFlux(0.02)], [resultatFlux(0.04), resultatFlux(0.04)]]);
  return Math.abs(c - 0.06) < 1e-9 ? null : `coût 0.06 attendu, reçu ${c}`;
});

cas('P20/S13 noter : aucun result → coût inconnu (null), jamais 0', () => {
  const c = coutDesProcessus([[], []]);
  return c === null ? null : `null attendu, reçu ${c}`;
});

// ── noter.mjs : la dernière action d'une sortie enchaînée ─────────────────────────────────────────

// `flux-nominal-appliquer.jsonl` : FABRIQUÉ à partir de `flux-nominal.jsonl` (S5) — mêmes événements, les deux appels du moteur
// portent `--appliquer` et le dernier rend une sortie enchaînée (trois gestes appliqués, puis `fini` et son rapport). Aucun
// passage réel ici : la skill d'orchestration ne passe à `--appliquer` qu'en S12, S13 le mesure.

cas('T11 noter : sortie enchaînée (`appliqué — …` puis `fini`) → le dernier appel du moteur rend `fini` (première ligne de la DERNIÈRE action)', () => {
  const f = lireFlux(lireFluxFixture('flux-nominal-appliquer.jsonl'));
  if (f.appelsMoteur.length !== 2) return `deux appels du moteur attendus (lancer, puis --appliquer), reçu ${f.appelsMoteur.length}`;
  if (f.moteurDernierAppelModele !== 'fini') return `« fini » attendu (première ligne de la dernière action), reçu: ${JSON.stringify(f.moteurDernierAppelModele)}`;
  if (f.lancements.length !== 1 || f.lancements[0].verdict !== 'PASS') return `un lancement PASS attendu, reçu ${JSON.stringify(f.lancements.map((l) => [l.desc, l.verdict]))}`;
  return null;
});

cas('T11 noter : une sortie enchaînée qui finit sur une AUTRE action que `fini` n\'est pas `fini` ; les lignes appliquées ne sont jamais lues comme l\'action', () => {
  const evenements = JSON.parse(JSON.stringify(lireFluxFixture('flux-nominal-appliquer.jsonl')));
  const i = evenements.findLastIndex((e) => e.type === 'user' && JSON.stringify(e).includes('appliqué — '));
  const c = evenements[i].message.content.find((x) => x.type === 'tool_result');
  c.content = "appliqué — S1 cochée [x] 2026-10-15 (abc1234)\nappliqué — poussé (pull --rebase, push)\nrelire — vague 1 : S1\n   Relecture de S1 (effort high).\n";
  const f = lireFlux(evenements);
  if (f.moteurDernierAppelModele !== 'relire — vague 1 : S1') return `« relire — vague 1 : S1 » attendu, reçu: ${JSON.stringify(f.moteurDernierAppelModele)}`;
  if (/^fini\b/.test(f.moteurDernierAppelModele)) return 'une action qui n\'est pas `fini` ne doit pas valoir `fini`';
  // Une sortie qui ne porte QUE des lignes appliquées (appel coupé avant l'action) : aucune action lue.
  c.content = 'appliqué — S1 cochée [x] 2026-10-15 (abc1234)\n';
  const g = lireFlux(evenements);
  if (g.moteurDernierAppelModele !== '') return `aucune action lue attendue (chaîne vide), reçu: ${JSON.stringify(g.moteurDernierAppelModele)}`;
  return null;
});

// ── P20/S8/T12 : relecture selon le risque — chemins sensibles, n0.json hors zone ─────────────────────
/** Dépôt jetable du plan `moteur-low` (P9, S1 `low`, zone `src/a.mjs`) : état initial commité, puis un commit
 * `Plan: P9/S1/T<m>` par entrée de `commits` (`{ fichiers: {chemin: contenu} }`). `zone` remplace la zone de S1. */
function planRisque(prefixe, { commits, initiaux = {}, zone = null }) {
  const cwd = dossierJetable(prefixe);
  cpSync(join(FIXTURES, 'plans', 'moteur-low'), join(cwd, 'plans', 'P9'), { recursive: true });
  if (zone) {
    const chemin = join(cwd, 'plans', 'P9', 'index.md');
    writeFileSync(chemin, readFileSync(chemin, 'utf8').replace(/\r\n/g, '\n').replace('| `src/a.mjs` |', `| ${zone} |`));
  }
  const ecrire = (fichiers) => {
    for (const [f, contenu] of Object.entries(fichiers)) {
      mkdirSync(dirname(join(cwd, f)), { recursive: true });
      writeFileSync(join(cwd, f), contenu);
    }
  };
  initDepot(cwd);
  ecrire({ 'src/a.mjs': 'export const a = 1;\n', ...initiaux });
  commitTout(cwd, 'init');
  git(cwd, 'branch', '-M', 'main');
  commits.forEach((c, i) => {
    ecrire(c);
    commitTout(cwd, `S1 T${i + 1}\n\nPlan: P9/S1/T${i + 1}`);
  });
  if (commits.length < 2) git(cwd, 'commit', '--allow-empty', '-q', '-m', 'S1 T2\n\nPlan: P9/S1/T2');
  return cwd;
}

for (const [fichier, sensible] of [['CLAUDE.md', true], ['.claude/n0.json', true], ['package.json', true], ['docs/notes.md', false], ['README.md', false]]) {
  cas(`T12 : session low touchant ${fichier} → ${sensible ? 'relire, avec le chemin exact dans le texte' : 'pas de relire (exemption low conservée)'}`, () => {
    const cwd = planRisque('workflow-pa-sensible-', { commits: [{ [fichier]: '{}\n' }] });
    const { code, action, sortie } = lancerJson(['P9', '--json'], cwd);
    if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
    if (!sensible) return action?.action === 'relire' ? `relire inattendu pour un fichier non sensible: ${sortie}` : null;
    if (action?.action !== 'relire') return `relire attendu, reçu: ${sortie}`;
    const s1 = action.sessions.find((s) => s.session === 'S1');
    if (!s1 || JSON.stringify(s1.sensibles) !== JSON.stringify([fichier])) return `sensibles attendus [${fichier}], reçu: ${JSON.stringify(s1)}`;
    if (!action.texte.includes(fichier)) return `le texte de l'action doit citer ${fichier}: ${action.texte}`;
    return null;
  });
}

cas('T12 : dépôt source — plugin/skills/x/SKILL.md (Markdown) relu ; plugin/ ordinaire hors dépôt source ne l\'est pas', () => {
  const source = planRisque('workflow-pa-sensible-source-', {
    initiaux: { 'plugin/.claude-plugin/plugin.json': '{"version":"0.0.0"}\n' },
    commits: [{ 'plugin/skills/x/SKILL.md': '# x\n' }],
  });
  const a = lancerJson(['P9', '--json'], source);
  if (a.action?.action !== 'relire') return `relire attendu en dépôt source, reçu: ${a.sortie}`;
  if (!a.action.texte.includes('plugin/skills/x/SKILL.md')) return `chemin exact absent du texte: ${a.action.texte}`;
  const autre = planRisque('workflow-pa-sensible-autre-', { commits: [{ 'plugin/skills/x/SKILL.md': '# x\n' }] });
  const b = lancerJson(['P9', '--json'], autre);
  if (b.action?.action === 'relire') return `relire inattendu hors dépôt source: ${b.sortie}`;
  return null;
});

/** Revue complète déposée (Bloquant 0), puis `--appliquer` : ce que le moteur en fait. */
function appliquerRevueN0(prefixe, opts) {
  const cwd = planRisque(prefixe, opts);
  writeFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'Bloquant : 0\nCouverture : complète\nReprises : 0\nDépendances : libres\n\n## Bloquants\n- aucun\n\n## Backlog\n- aucun\n');
  const r = appliquerJson(cwd);
  const revue = readFileSync(join(cwd, 'plans', 'P9', 'S1.revue.md'), 'utf8').replace(/\r\n/g, '\n');
  return { cwd, r, revue, ligne: ligneIndex(cwd, 'S1') };
}

cas('T12 : n0.json modifié hors zone, premier de deux commits → Bloquant moteur dans la revue, compte incrémenté, [x]!', () => {
  const { r, revue, ligne } = appliquerRevueN0('workflow-pa-n0-hors-zone-', {
    commits: [{ '.claude/n0.json': '{"commandes":[]}\n' }, { 'src/a.mjs': 'export const a = 2;\n' }],
  });
  if (r.code !== 0) return `code ${r.code} attendu 0, sortie: ${r.sortie}`;
  if (!/^(- )?Bloquant moteur : n0\.json modifié hors zone$/m.test(revue)) return `ligne « Bloquant moteur » absente:\n${revue}`;
  if (!/^Bloquant : 1$/m.test(revue)) return `Bloquant : 1 attendu:\n${revue}`;
  if (!/^Dépendances : bloquées$/m.test(revue)) return `Dépendances : bloquées attendu:\n${revue}`;
  if (!ligne || !ligne.includes('[x]!')) return `[x]! attendu, ligne: ${ligne}`;
  return null;
});

cas('T12 : n0.json modifié dans la zone du plan → aucun bloquant, revue intacte, session [x]', () => {
  const { cwd, r, revue, ligne } = appliquerRevueN0('workflow-pa-n0-dans-zone-', {
    zone: '`src/a.mjs` · `.claude/n0.json`',
    commits: [{ '.claude/n0.json': '{"commandes":[]}\n' }, { 'src/a.mjs': 'export const a = 2;\n' }],
  });
  if (r.code !== 0) return `code ${r.code} attendu 0, sortie: ${r.sortie}`;
  if (/Bloquant moteur/.test(revue) || !/^Bloquant : 0$/m.test(revue)) return `aucun bloquant attendu:\n${revue}`;
  if (!ligne || ligne.includes('[x]!') || !ligne.includes('[x]')) return `[x] sans ! attendu, ligne: ${ligne}`;
  return null;
});

cas('T12 : n0.json hors zone, sans --appliquer → bloquant compté sans rien écrire (lecture seule)', () => {
  const cwd = planRisque('workflow-pa-n0-lecture-', { commits: [{ '.claude/n0.json': '{}\n' }, { 'src/a.mjs': 'export const a = 2;\n' }] });
  const chemin = join(cwd, 'plans', 'P9', 'S1.revue.md');
  const brut = 'Bloquant : 0\nCouverture : complète\nReprises : 0\nDépendances : libres\n';
  writeFileSync(chemin, brut);
  const { code, sortie } = lancerJson(['P9', '--json', '--etat'], cwd);
  if (code !== 0) return `code ${code} attendu 0, sortie: ${sortie}`;
  const s1 = JSON.parse(sortie).sessions.find((s) => s.session === 'S1');
  if (s1.revue?.bloquant !== 1) return `bloquant effectif 1 attendu, reçu: ${JSON.stringify(s1.revue)}`;
  if (readFileSync(chemin, 'utf8') !== brut) return 'la revue ne doit pas être réécrite sans --appliquer';
  return null;
});

cas('T12 : relecteur-session.md — les exemptions low et .md/données ne valent plus pour un fichier sensible', () => {
  const texte = readFileSync(join(RACINE, 'plugin', 'agents', 'relecteur-session.md'), 'utf8').replace(/\s+/g, ' ');
  for (const attendu of ["Une session `low` sans fichier sensible n'est pas relue", 'sauf un fichier de la liste des sensibles', 'même en Markdown, même dans une session `low`']) {
    if (!texte.includes(attendu)) return `passage attendu absent: ${attendu}`;
  }
  if (texte.includes("**Une session `low` n'est pas relue**")) return "l'ancienne exclusion inconditionnelle des sessions low subsiste";
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// P20/S9/T14 — fiches de session plus courtes : squelettes réduits, tailles signalées
// Les squelettes sont LUS à l'exécution (pas de copie figée) ; les avertissements de `verifier-plan`
// ne sont jamais un écart : plan valide, sortie `RAS`, code 0.
// ════════════════════════════════════════════════════════════════════════════════════════════════

/** Plan `P1` neuf et valide, une session S1 dont la fiche a `bandeau` lignes `>` et `lignes` lignes au
 * total (complétée par des lignes de « Pourquoi »). Rend le dossier jetable. */
function planAvecFiche({ bandeau, lignes, citationApresEnTete = 0 }) {
  const cwd = dossierJetable('workflow-fiche-');
  mkdirSync(join(cwd, 'plans', 'P1'), { recursive: true });
  mkdirSync(join(cwd, 'src'), { recursive: true });
  mkdirSync(join(cwd, '.claude'), { recursive: true });
  writeFileSync(join(cwd, 'src', 'a.mjs'), 'export const a = 1;\n');
  writeFileSync(join(cwd, '.claude', 'n0.json'), JSON.stringify({ commandes: [{ nom: 'syntaxe', cmd: 'node --check src/a.mjs' }] }));
  writeFileSync(join(cwd, 'plans', 'P1', 'index.md'), [
    '# Plan P1 — fiche', '', 'Workflow : v1', 'Preuve N0 : requise', '', '## Sessions',
    '| Session | Tâches | Titre | Modèle | Effort | Env. | Dépend de | Zone modifiée | Statut |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    '| [S1](S1.md) | T1 | Un | Sonnet | high | — | — | `src/a.mjs` | [ ] |',
    '', '## Ordonnancement', '- **Vague 1** : S1.', '',
  ].join('\n'));
  const tete = ['# P1 · S1 — x   (rédigé par Opus)', ''];
  for (let i = 0; i < bandeau; i++) tete.push(`> écart ${i + 1}`);
  const corps = ['', '## T1 — x', '### Objectif', 'A', '### Pourquoi'];
  for (let i = 0; i < citationApresEnTete; i++) corps.push(`> citation ${i + 1}`);
  const fin = ['### Lire / Modifier', '- Modifier : `src/a.mjs`', '### Validation', '- **N0 auto** : `node n0.mjs` → PASS'];
  const remplissage = Math.max(0, lignes - tete.length - corps.length - fin.length);
  const fiche = [...tete, ...corps, ...Array.from({ length: remplissage }, (_, i) => `ligne de remplissage ${i}`), ...fin];
  writeFileSync(join(cwd, 'plans', 'P1', 'S1.md'), fiche.join('\n') + '\n');
  return cwd;
}
const verifierFiche = (cwd) => {
  const r = lancer(join(BIN, 'verifier-plan.mjs'), ['P1', '--json'], cwd);
  return { code: r.code, ...JSON.parse(r.sortie) };
};

cas('T14 verifier-plan : bandeau de 6 lignes → aucun avertissement ; de 7 lignes → avertissement, RAS, code 0', () => {
  const six = verifierFiche(planAvecFiche({ bandeau: 6, lignes: 30 }));
  if (six.resultat !== 'RAS' || six.avertissements.length !== 0) return `6 lignes : RAS sans avertissement attendu, reçu ${JSON.stringify(six)}`;
  const sept = verifierFiche(planAvecFiche({ bandeau: 7, lignes: 30 }));
  if (sept.resultat !== 'RAS' || sept.code !== 0) return `7 lignes : RAS (code 0) attendu — un avertissement n'est pas un écart, reçu ${JSON.stringify(sept)}`;
  if (sept.avertissements.length !== 1 || !/S1 : bandeau de 7 lignes/.test(sept.avertissements[0])) return `avertissement « bandeau de 7 lignes » attendu, reçu ${JSON.stringify(sept.avertissements)}`;
  return null;
});

cas('T14 verifier-plan : fiche de 200 lignes → rien ; de 201 lignes → avertissement, RAS, code 0', () => {
  const ok = verifierFiche(planAvecFiche({ bandeau: 3, lignes: 200 }));
  if (ok.avertissements.length !== 0) return `200 lignes : aucun avertissement attendu, reçu ${JSON.stringify(ok.avertissements)}`;
  const trop = verifierFiche(planAvecFiche({ bandeau: 3, lignes: 201 }));
  if (trop.resultat !== 'RAS' || trop.code !== 0) return `201 lignes : RAS (code 0) attendu, reçu ${JSON.stringify(trop)}`;
  if (trop.avertissements.length !== 1 || !/S1 : fiche de 201 lignes \(plafond 200\)/.test(trop.avertissements[0])) return `avertissement « fiche de 201 lignes » attendu, reçu ${JSON.stringify(trop.avertissements)}`;
  return null;
});

cas('T14 verifier-plan : les deux avertissements ensemble ; sortie texte « RAS » + lignes d\'avertissement', () => {
  const cwd = planAvecFiche({ bandeau: 8, lignes: 210 });
  if (verifierFiche(cwd).avertissements.length !== 2) return `2 avertissements attendus, reçu ${JSON.stringify(verifierFiche(cwd).avertissements)}`;
  const texte = lancer(join(BIN, 'verifier-plan.mjs'), ['P1'], cwd);
  if (texte.code !== 0 || !/^RAS/.test(texte.sortie) || (texte.sortie.match(/^avertissement — /gm) ?? []).length !== 2) return `RAS + 2 lignes « avertissement — » attendus, reçu: ${texte.sortie}`;
  return null;
});

cas('T14 verifier-plan : des lignes `>` APRÈS le premier `## ` (citations) ne comptent pas dans le bandeau', () => {
  const r = verifierFiche(planAvecFiche({ bandeau: 2, lignes: 40, citationApresEnTete: 9 }));
  return r.avertissements.length === 0 ? null : `aucun avertissement attendu (bandeau de 2), reçu ${JSON.stringify(r.avertissements)}`;
});

// ── P22/S6/T10 — compatibilité avec les autres plans ouverts ────────────────────────────────────
/** Dépôt jetable : P1 (zone `src/a.mjs`) + les autres plans demandés `{ nom, zone, coche, clos, sansWorkflow }`. */
function planAvecVoisins(voisins) {
  const cwd = planAvecFiche({ bandeau: 2, lignes: 30 });
  for (const v of voisins) {
    mkdirSync(join(cwd, 'plans', v.nom), { recursive: true });
    writeFileSync(join(cwd, 'plans', v.nom, 'index.md'), [
      `# Plan ${v.nom}`, '', ...(v.sansWorkflow ? [] : ['Workflow : v1']), ...(v.clos ? ['Clos : 2026-12-09'] : []), 'Preuve N0 : requise', '', '## Sessions',
      '| Session | Tâches | Titre | Modèle | Effort | Env. | Dépend de | Zone modifiée | Statut |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      `| [S2](S2.md) | T1 | Deux | Sonnet | high | — | — | ${v.zone} | ${v.coche ? '[x]' : '[ ]'} |`,
      '', '## Ordonnancement', '- **Vague 1** : S2.', '',
    ].join('\n'));
  }
  return cwd;
}
const compat = (cwd) => {
  const r = lancer(join(BIN, 'verifier-plan.mjs'), ['P1', '--json'], cwd);
  return { code: r.code, ...JSON.parse(r.sortie) };
};

cas('P22/T10 verifier-plan : deux plans disjoints → « parallélisable avec P2 », RAS, code 0', () => {
  const r = compat(planAvecVoisins([{ nom: 'P2', zone: '`src/b.mjs`' }]));
  if (r.resultat !== 'RAS' || r.code !== 0) return `RAS (code 0) attendu, reçu ${JSON.stringify(r)}`;
  if (!r.avertissements.includes('parallélisable avec P2')) return `« parallélisable avec P2 » attendu, reçu ${JSON.stringify(r.avertissements)}`;
  if (JSON.stringify(r.compatibilite) !== JSON.stringify([{ plan: 'P2', partage: [] }])) return `compatibilite attendue vide pour P2, reçu ${JSON.stringify(r.compatibilite)}`;
  return null;
});

cas('P22/T10 verifier-plan : zone commune → chemins nommés (S1 ↔ P2/S2), RAS, code 0, pas de « RAS » muet', () => {
  const cwd = planAvecVoisins([{ nom: 'P2', zone: '`src/a.mjs`, `src/b.mjs`' }]);
  const r = compat(cwd);
  if (r.resultat !== 'RAS' || r.code !== 0) return `code d'un plan sans écart attendu, reçu ${JSON.stringify(r)}`;
  if (!r.avertissements.some((a) => /^partage avec P2 : `src\/a\.mjs` \(S1 ↔ P2\/S2\)$/.test(a))) return `ligne « partage avec P2 » attendue, reçu ${JSON.stringify(r.avertissements)}`;
  if (r.compatibilite[0]?.partage?.[0]?.chemin !== 'src/a.mjs') return `partage JSON attendu, reçu ${JSON.stringify(r.compatibilite)}`;
  const texte = lancer(join(BIN, 'verifier-plan.mjs'), ['P1'], cwd);
  if (!/^RAS/.test(texte.sortie) || !/avertissement — partage avec P2/.test(texte.sortie)) return `sortie texte : RAS + ligne d'avertissement attendus, reçu ${texte.sortie}`;
  return null;
});

cas('P22/T10 verifier-plan : session cochée, plan clos, plan sans Workflow, fichier de suivi commun → ignorés', () => {
  const cochee = compat(planAvecVoisins([{ nom: 'P2', zone: '`src/a.mjs`', coche: true }]));
  if (cochee.avertissements.some((a) => /partage/.test(a))) return `session cochée ignorée attendue, reçu ${JSON.stringify(cochee.avertissements)}`;
  const clos = compat(planAvecVoisins([{ nom: 'P2', zone: '`src/a.mjs`', clos: true }]));
  if (clos.compatibilite.length !== 0 || clos.avertissements.length !== 0) return `plan clos ignoré attendu, reçu ${JSON.stringify(clos)}`;
  const sans = compat(planAvecVoisins([{ nom: 'P2', zone: '`src/a.mjs`', sansWorkflow: true }]));
  if (sans.compatibilite.length !== 0) return `plan non stampé ignoré attendu, reçu ${JSON.stringify(sans)}`;
  const cwd = planAvecVoisins([{ nom: 'P2', zone: '`TASKS.md`' }]);
  const idx = join(cwd, 'plans', 'P1', 'index.md');
  writeFileSync(idx, readFileSync(idx, 'utf8').replace('`src/a.mjs`', '`src/a.mjs`, `TASKS.md`'));
  const suivi = compat(cwd);
  if (suivi.avertissements.join('|') !== 'parallélisable avec P2') return `fichier de suivi ignoré attendu, reçu ${JSON.stringify(suivi.avertissements)}`;
  return null;
});

cas('P22/T10 verifier-plan : un seul plan ouvert → aucune ligne ajoutée', () => {
  const r = compat(planAvecFiche({ bandeau: 2, lignes: 30 }));
  return r.avertissements.length === 0 && r.compatibilite.length === 0 ? null : `rien attendu, reçu ${JSON.stringify(r)}`;
});

cas('P22/T10 verifier-plan : index lu sur la branche plan/P2 quand elle existe', () => {
  const cwd = planAvecVoisins([{ nom: 'P2', zone: '`src/b.mjs`' }]);
  const git = (...a) => execFileSync('git', a, { cwd, stdio: 'pipe' });
  git('init', '-q'); git('config', 'user.email', 't@l'); git('config', 'user.name', 'T'); git('config', 'commit.gpgsign', 'false');
  git('checkout', '-q', '-b', 'plan/P2');
  const idx = join(cwd, 'plans', 'P2', 'index.md');
  writeFileSync(idx, readFileSync(idx, 'utf8').replace('`src/b.mjs`', '`src/a.mjs`'));
  git('add', '.'); git('commit', '-q', '-m', 'p2');
  git('checkout', '-q', '-b', 'main');
  writeFileSync(idx, readFileSync(idx, 'utf8').replace('`src/a.mjs`', '`src/b.mjs`')); // le dossier dit « disjoint »
  const r = compat(cwd);
  return r.avertissements.some((a) => /^partage avec P2 : `src\/a\.mjs`/.test(a)) ? null : `la branche plan/P2 doit faire foi, reçu ${JSON.stringify(r.avertissements)}`;
});

cas('T14 squelette-session.md : le bandeau, avec TOUS ses écarts possibles, tient dans 6 lignes ; plus de modèle/effort/vague ni de consignes d\'exécutant', () => {
  const bloc = extraireBlocMd(join(RACINE, 'plugin', 'skills', 'nouveau-plan', 'references', 'squelette-session.md')).replace(/<!--[\s\S]*?-->\n?/g, '');
  const entete = bloc.split(/^## /m)[0];
  const bandeau = entete.split('\n').filter((l) => l.startsWith('>'));
  if (bandeau.length === 0 || bandeau.length > 6) return `1 à 6 lignes de bandeau attendues, reçu ${bandeau.length}`;
  const texte = bandeau.join('\n');
  for (const absent of ['Modèle :', 'effort :', 'Vague :', 'UNIQUEMENT', 'Design fixé']) {
    if (texte.includes(absent)) return `le bandeau ne doit plus porter « ${absent} » (index ou EXECUTANT.md le portent déjà)`;
  }
  for (const present of ['Environnement :', 'Régime :', 'Latitude :', 'Correctif localisé :']) {
    if (!texte.includes(present)) return `l'écart « ${present} » doit rester possible dans le bandeau`;
  }
  if (!/### Message de commit/.test(bloc)) return 'le message de commit vit dans la fiche : section « Message de commit » attendue';
  return null;
});

cas('T14 squelette-index.md : plus de colonne « Message de commit », neuf colonnes lues par position, concordance avec le lecteur', () => {
  const bloc = squeletteReel();
  if (/Message de commit/.test(bloc)) return 'la colonne « Message de commit » ne doit plus être dans le squelette d\'index';
  const entete = bloc.split('\n').find((l) => l.startsWith('| Session'));
  if (entete.split('|').length - 2 !== 9) return `9 colonnes attendues, reçu ${entete.split('|').length - 2}`;
  const idx = analyserIndex(bloc);
  if (idx.sessions.length !== 2 || idx.sessionsIncompletes.length !== 0) return `2 sessions lues, aucune incomplète attendues, reçu ${JSON.stringify([idx.sessions.length, idx.sessionsIncompletes])}`;
  if (idx.sessions.some((s) => s.statut !== 'a-faire' || !s.zone.includes('`'))) return `statut et zone mal lus : ${JSON.stringify(idx.sessions)}`;
  return null;
});

cas('T14 lecteur d\'index : un index à neuf colonnes et le même à dix colonnes sont lus à l\'identique', () => {
  const neuf = readFileSync(join(FIXTURES, 'plans', 'moteur-base', 'index.md'), 'utf8').replace(/\r\n/g, '\n');
  const dix = neuf
    .replace('| Statut |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |', '| Statut | Message de commit |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
    .replace(/(\| \[S\d\]\(S\d\.md\) \|.*\| \[ \]) \|$/gm, '$1 | `feat: un message` |');
  if (neuf === dix) return 'le montage à dix colonnes n\'a rien changé (remplacement raté)';
  const a = analyserIndex(neuf), b = analyserIndex(dix);
  if (a.sessions.length !== 2) return `2 sessions attendues dans la fixture, reçu ${a.sessions.length}`;
  if (JSON.stringify(a) !== JSON.stringify(b)) return 'neuf et dix colonnes doivent être lus à l\'identique';
  return null;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// bilan-express.mjs — P20/S9/T13 : fiabilité de la voie express, sur un historique fabriqué
// ════════════════════════════════════════════════════════════════════════════════════════════════

const BILAN_EXPRESS = join(BIN, 'bilan-express.mjs');

/** Dépôt jetable dont l'historique est fabriqué : `n` commits express, puis les `suites` (messages de
 * commits postérieurs, `{ci}` remplacé par le sha court du i-ème express). Rend { cwd, shas }. */
function historiqueExpress(n, suites = []) {
  const cwd = dossierJetable('workflow-bilan-express-');
  initDepot(cwd);
  writeFileSync(join(cwd, 'base.txt'), 'base\n');
  git(cwd, 'add', 'base.txt');
  git(cwd, 'commit', '-q', '-m', 'init');
  const shas = [];
  for (let i = 0; i < n; i++) {
    writeFileSync(join(cwd, `e${i}.txt`), `${i}\n`);
    git(cwd, 'add', `e${i}.txt`);
    git(cwd, 'commit', '-q', '-m', `fix: petit ${i}`, '-m', `Express : cause ${i}`);
    shas.push(gitSortie(cwd, 'rev-parse', '--short=7', 'HEAD'));
  }
  suites.forEach((msg, k) => {
    writeFileSync(join(cwd, `s${k}.txt`), `${k}\n`);
    git(cwd, 'add', `s${k}.txt`);
    git(cwd, 'commit', '-q', '-m', msg.replace(/\{c(\d+)\}/g, (_, i) => shas[Number(i)]));
  });
  return { cwd, shas };
}
const bilanExpress = (cwd, ...opts) => {
  const r = lancer(BILAN_EXPRESS, [...opts, '--json'], cwd);
  return r.code === 0 ? { ...JSON.parse(r.sortie) } : { erreur: `code ${r.code} : ${r.sortie}` };
};

cas('bilan-express : 10 express dont 2 rattrapés (correction citant le sha, bloquant de relecture) → resserrer', () => {
  const { cwd } = historiqueExpress(10, ['fix: corrige {c2}', 'revue: S1 relue, 1 bloquant sur {c5}']);
  const b = bilanExpress(cwd);
  if (b.erreur) return b.erreur;
  if (b.express !== 10 || b.rattrapes !== 2) return `10 express / 2 rattrapés attendus, reçu ${b.express}/${b.rattrapes}`;
  if (b.verdict !== 'resserrer') return `verdict « resserrer » attendu, reçu ${b.verdict}`;
  const types = b.commits.filter((c) => c.rattrape).map((c) => c.signaux[0].type).join();
  if (types !== 'correction,bloquant') return `signaux correction,bloquant attendus, reçu ${types}`;
  return null;
});

cas('bilan-express : 20 express dont aucun rattrapé → élargir', () => {
  const { cwd } = historiqueExpress(20, ['feat: autre chose, sans lien']);
  const b = bilanExpress(cwd);
  if (b.erreur) return b.erreur;
  if (b.express !== 20 || b.rattrapes !== 0 || b.verdict !== 'élargir') return `20/0/élargir attendus, reçu ${b.express}/${b.rattrapes}/${b.verdict}`;
  return null;
});

cas('bilan-express : un seul rattrapé sur 10 (exactement 1 sur 10) → maintenir, pas resserrer', () => {
  const { cwd } = historiqueExpress(10, ['fix: N0 rouge sur {c0}']);
  const b = bilanExpress(cwd);
  if (b.verdict !== 'maintenir') return `verdict « maintenir » attendu (le seuil est « plus de 1 sur 10 »), reçu ${b.verdict}`;
  if (b.commits[0].signaux[0]?.type !== 'n0-rouge') return `signal n0-rouge attendu, reçu ${JSON.stringify(b.commits[0].signaux)}`;
  return null;
});

cas('bilan-express : 19 express sans rattrapé → maintenir (élargir exige 20)', () => {
  const b = bilanExpress(historiqueExpress(19).cwd);
  return b.verdict === 'maintenir' ? null : `verdict « maintenir » attendu, reçu ${b.verdict}`;
});

cas('bilan-express : moins de 10 express → insuffisant, même avec des rattrapés', () => {
  const { cwd } = historiqueExpress(5, ['fix: corrige {c0}', 'fix: corrige {c1}']);
  const b = bilanExpress(cwd);
  if (b.verdict !== 'insuffisant') return `verdict « insuffisant » attendu, reçu ${b.verdict}`;
  if (b.rattrapes !== 2) return `2 rattrapés comptés quand même, reçu ${b.rattrapes}`;
  return null;
});

cas('bilan-express : un commit qui ne cite pas le sha ne rattrape rien (aucun lien deviné)', () => {
  const { cwd } = historiqueExpress(10, ['fix: corrige le bug de e2.txt', 'revue: S1 relue, 3 bloquant(s)']);
  const b = bilanExpress(cwd);
  return b.rattrapes === 0 ? null : `0 rattrapé attendu, reçu ${b.rattrapes}`;
});

cas('bilan-express : fenêtre = les 20 derniers express ; les anciens rattrapés sortent du bilan', () => {
  // 25 express ; le 1er (hors fenêtre) est corrigé : sur les 20 derniers, aucun rattrapé → élargir.
  const { cwd } = historiqueExpress(25, ['fix: corrige {c0}']);
  const b = bilanExpress(cwd);
  if (b.express !== 20 || b.rattrapes !== 0 || b.verdict !== 'élargir') return `20/0/élargir attendus, reçu ${b.express}/${b.rattrapes}/${b.verdict}`;
  return null;
});

cas('bilan-express : une revue .revue.md à bloquant qui cite le sha rattrape ; sans bloquant, non', () => {
  const { cwd, shas } = historiqueExpress(10);
  mkdirSync(join(cwd, 'plans', 'P1'), { recursive: true });
  writeFileSync(join(cwd, 'plans', 'P1', 'S1.revue.md'), `Bloquant : 1\n- ${shas[3]} : régression\n`);
  writeFileSync(join(cwd, 'plans', 'P1', 'S2.revue.md'), `Bloquant : 0\n- ${shas[4]} : rien\n`);
  const b = bilanExpress(cwd);
  const rattrapes = b.commits.filter((c) => c.rattrape).map((c) => c.sha);
  return rattrapes.join() === shas[3] ? null : `seul ${shas[3]} attendu rattrapé, reçu ${rattrapes}`;
});

cas('bilan-express : lecture seule — ni arbre ni historique modifiés ; sortie lisible et hors dépôt → code 2', () => {
  const { cwd } = historiqueExpress(10, ['fix: corrige {c1}']);
  const avant = gitSortie(cwd, 'rev-parse', 'HEAD') + gitSortie(cwd, 'status', '--porcelain');
  const lisible = lancer(BILAN_EXPRESS, [], cwd);
  if (lisible.code !== 0 || !lisible.sortie.includes('Verdict : ') || !lisible.sortie.includes('Rattrapés : 1')) return `sortie lisible attendue, reçu: ${lisible.sortie}`;
  if (gitSortie(cwd, 'rev-parse', 'HEAD') + gitSortie(cwd, 'status', '--porcelain') !== avant) return 'le script a modifié le dépôt';
  const hors = lancer(BILAN_EXPRESS, [], dossierJetable('workflow-bilan-hors-depot-'));
  return hors.code === 2 ? null : `code 2 attendu hors dépôt, reçu ${hors.code}`;
});

// ════════════════════════════════════════════════════════════════════════════════════════════════
// rapatrier-git.mjs — P21/S4/T11 : un `.git` déplacé revient dans son projet
// ════════════════════════════════════════════════════════════════════════════════════════════════

const RAPATRIER_GIT = join(BIN, 'rapatrier-git.mjs');

/** `<tmp>/projets/<nom>` à `.git` déplacé dans `<tmp>/gitdirs/<nom>` (ce que sont les projets réels),
 *  avec un commit et un fichier non suivi (status non vide). */
function projetGitDeplace(racine, nom) {
  const projet = join(racine, 'projets', nom);
  const gitdir = join(racine, 'gitdirs', nom);
  mkdirSync(projet, { recursive: true });
  mkdirSync(dirname(gitdir), { recursive: true });
  execFileSync('git', ['init', '-q', '--separate-git-dir', gitdir, projet], { stdio: 'pipe' });
  git(projet, 'config', 'user.email', 'test@local');
  git(projet, 'config', 'user.name', 'Test');
  writeFileSync(join(projet, 'a.txt'), 'a\n');
  git(projet, 'add', '-A');
  git(projet, 'commit', '-q', '-m', 'init');
  writeFileSync(join(projet, 'non-suivi.txt'), 'x\n');
  return { projet, gitdir, projets: join(racine, 'projets') };
}

function lstatEstDossier(p) {
  return lstatSync(p).isDirectory();
}

function empreinteDossier(d) {
  const sortie = [];
  const pile = [d];
  while (pile.length) {
    const c = pile.pop();
    for (const e of readdirSync(c, { withFileTypes: true })) {
      const p = join(c, e.name);
      if (e.isDirectory()) pile.push(p);
      else sortie.push(`${p.slice(d.length)}:${readFileSync(p).toString('base64')}`);
    }
  }
  return sortie.sort().join('|');
}

cas('rapatrier-git (a) : sans option, liste le projet et sa cible sans rien modifier', () => {
  const racine = dossierJetable('workflow-rapatrier-a-');
  const { projet, gitdir, projets } = projetGitDeplace(racine, 'x');
  const avantGit = readFileSync(join(projet, '.git'), 'utf8');
  const avantOriginal = empreinteDossier(gitdir);
  const r = lancer(RAPATRIER_GIT, ['--projets', projets], racine);
  if (r.code !== 0) return `code 0 attendu, reçu ${r.code}: ${r.sortie}`;
  if (!r.sortie.includes('Rapatriables : 1') || !/x ←/.test(r.sortie) || !/(Ko|Mo)/.test(r.sortie)) return `liste attendue, reçu: ${r.sortie}`;
  if (readFileSync(join(projet, '.git'), 'utf8') !== avantGit) return 'le fichier .git a changé';
  if (existsSync(join(projet, '.git.rapatrie')) || existsSync(join(projet, '.git.gitfile.bak'))) return 'fichiers parasites créés';
  return empreinteDossier(gitdir) === avantOriginal ? null : 'le gitdir original a été modifié';
});

cas('rapatrier-git (b) : --appliquer → .git dossier, HEAD et status identiques, fsck vert, original intact', () => {
  const racine = dossierJetable('workflow-rapatrier-b-');
  const { projet, gitdir, projets } = projetGitDeplace(racine, 'x');
  const head = gitSortie(projet, 'rev-parse', 'HEAD');
  const status = gitSortie(projet, 'status', '--porcelain');
  if (!status) return 'prémisse du test : status vide';
  const avantOriginal = empreinteDossier(gitdir);
  const r = lancer(RAPATRIER_GIT, ['--projets', projets, '--appliquer', 'x'], racine);
  if (r.code !== 0) return `code 0 attendu, reçu ${r.code}: ${r.sortie}`;
  if (!lstatEstDossier(join(projet, '.git'))) return '.git n\'est pas un dossier';
  if (gitSortie(projet, 'rev-parse', 'HEAD') !== head) return 'HEAD différent';
  const statusApres = gitSortie(projet, 'status', '--porcelain').split('\n').filter((l) => !l.endsWith('.git.gitfile.bak')).join('\n');
  if (statusApres !== status) return `status différent (seule la sauvegarde .git.gitfile.bak peut s'y ajouter): ${statusApres}`;
  if (gitSortie(projet, 'log', '--format=%s') !== 'init') return 'historique différent';
  execFileSync('git', ['fsck', '--no-progress'], { cwd: projet, stdio: 'pipe' });
  const premiere = gitSortie(projet, 'worktree', 'list', '--porcelain').split('\n')[0].replace(/^worktree /, '');
  if (premiere.replace(/\\/g, '/').toLowerCase() !== realpathSync.native(projet).replace(/\\/g, '/').toLowerCase()) return `worktree list : ${premiere}`;
  if (!readFileSync(join(projet, '.git.gitfile.bak'), 'utf8').startsWith('gitdir:')) return 'fichier .git d\'origine non gardé';
  if (existsSync(join(projet, '.git.rapatrie'))) return '.git.rapatrie laissé';
  if (empreinteDossier(gitdir) !== avantOriginal) return 'le gitdir original a été modifié';
  if (!r.sortie.replace(/\\/g, '/').toLowerCase().includes(gitdir.replace(/\\/g, '/').toLowerCase())) return `la sauvegarde n'est pas annoncée: ${r.sortie}`;
  // Un commit dans le projet rapatrié ne touche plus l'original.
  writeFileSync(join(projet, 'b.txt'), 'b\n');
  git(projet, 'add', 'b.txt');
  git(projet, 'commit', '-q', '-m', 'apres');
  return empreinteDossier(gitdir) === avantOriginal ? null : 'un commit après rapatriement a écrit dans l\'original';
});

cas('rapatrier-git (c) : contrôle en échec (objet corrompu → fsck) → état d\'avant restauré, code 1', () => {
  const racine = dossierJetable('workflow-rapatrier-c-');
  const { projet, gitdir, projets } = projetGitDeplace(racine, 'x');
  const dossierObjet = join(gitdir, 'objects', 'ab');
  mkdirSync(dossierObjet, { recursive: true });
  writeFileSync(join(dossierObjet, 'cdef0123456789012345678901234567890123'), 'pas un objet git');
  const avantGit = readFileSync(join(projet, '.git'), 'utf8');
  const avantOriginal = empreinteDossier(gitdir);
  const r = lancer(RAPATRIER_GIT, ['--projets', projets, '--appliquer', 'x'], racine);
  if (r.code !== 1) return `code 1 attendu, reçu ${r.code}: ${r.sortie}`;
  if (!/ÉCHEC/.test(r.sortie) || !/restauré/.test(r.sortie)) return `message d'échec attendu, reçu: ${r.sortie}`;
  if (lstatEstDossier(join(projet, '.git'))) return '.git est resté un dossier';
  if (readFileSync(join(projet, '.git'), 'utf8') !== avantGit) return 'fichier .git non remis';
  if (existsSync(join(projet, '.git.rapatrie')) || existsSync(join(projet, '.git.gitfile.bak'))) return 'fichiers parasites laissés';
  if (empreinteDossier(gitdir) !== avantOriginal) return 'le gitdir original a été modifié';
  return gitSortie(projet, 'rev-parse', 'HEAD') ? null : 'le projet n\'est plus lisible';
});

cas('rapatrier-git (d) : un worktree lié existe → refusé avec la raison, rien modifié', () => {
  const racine = dossierJetable('workflow-rapatrier-d-');
  const { projet, gitdir, projets } = projetGitDeplace(racine, 'x');
  git(projet, 'worktree', 'add', '-q', join(racine, 'lie'), '-b', 'lie');
  const avantGit = readFileSync(join(projet, '.git'), 'utf8');
  const avantOriginal = empreinteDossier(gitdir);
  const liste = lancer(RAPATRIER_GIT,['--projets', projets], racine);
  if (!liste.sortie.includes('Non rapatriables : 1') || !/worktree\(s\) lié\(s\)/.test(liste.sortie)) return `raison attendue dans la liste, reçu: ${liste.sortie}`;
  const r = lancer(RAPATRIER_GIT, ['--projets', projets, '--appliquer', 'x'], racine);
  if (r.code !== 1 || !/worktree\(s\) lié\(s\)/.test(r.sortie)) return `refus attendu (code 1 + raison), reçu ${r.code}: ${r.sortie}`;
  if (readFileSync(join(projet, '.git'), 'utf8') !== avantGit) return 'fichier .git modifié';
  return empreinteDossier(gitdir) === avantOriginal ? null : 'le gitdir original a été modifié';
});

cas('rapatrier-git (e) : projet déjà classique → ignoré, absent de la liste, rien modifié', () => {
  const racine = dossierJetable('workflow-rapatrier-e-');
  const { projets } = projetGitDeplace(racine, 'x');
  const classique = join(projets, 'classique');
  mkdirSync(classique);
  initDepot(classique);
  writeFileSync(join(classique, 'a.txt'), 'a\n');
  git(classique, 'add', '-A');
  git(classique, 'commit', '-q', '-m', 'init');
  const avant = empreinteDossier(join(classique, '.git'));
  const liste = lancer(RAPATRIER_GIT, ['--projets', projets], racine);
  if (liste.sortie.includes('classique')) return `projet classique listé: ${liste.sortie}`;
  const r = lancer(RAPATRIER_GIT, ['--projets', projets, '--appliquer', 'classique'], racine);
  if (r.code !== 0 || !/déjà classique/.test(r.sortie)) return `ignoré attendu (code 0), reçu ${r.code}: ${r.sortie}`;
  if (existsSync(join(classique, '.git.gitfile.bak'))) return 'projet classique touché';
  return empreinteDossier(join(classique, '.git')) === avant ? null : '.git classique modifié';
});

// ── Nettoyage et verdict ─────────────────────────────────────────────────────
for (const d of dossiersTemporaires) {
  try {
    rmSync(d, { recursive: true, force: true });
  } catch {
    /* best-effort */
  }
}

if (echecs > 0) {
  console.log(`\n${echecs} cas en échec.`);
  process.exit(1);
}
console.log('\nTous les cas sont OK.');
process.exit(0);
