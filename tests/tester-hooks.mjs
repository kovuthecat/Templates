#!/usr/bin/env node
// Test des quatre hooks du plugin workflow, hors `plugin/` (jamais vendoré : les projets aval n'ont
// pas à embarquer une suite de tests pour un outillage qu'ils ne modifient pas — c'est le dépôt
// source qui doit rester sûr avant publication).
//
// POURQUOI CE FICHIER EXISTE
// Les hooks sont le seul mécanisme qui APPLIQUE réellement les règles de WORKFLOW.md (§7) : une
// régression y est silencieuse jusqu'à ce qu'un projet aval la découvre en session (v0.30.0,
// suite aux incidents headless/N1/synchro de Chords, MYO et torrent-uploader). `publier.mjs`
// refuse désormais de publier si ce test échoue.
//
// Node pur, aucune dépendance : fabrique un dépôt git jetable par cas (mkdtempSync + git init +
// un commit), envoie le payload JSON de chaque hook sur son entrée standard exactement comme le
// ferait le harnais Claude Code, puis vérifie le code de sortie et la sortie JSON produite.
//
// USAGE
//   node tests/tester-hooks.mjs
//
// Sortie : une ligne OK/FAIL par cas ; exit 1 si un cas échoue, 0 sinon.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import {
  repereSession, revuesManquantes, versionSuperieure, derniereVersionPubliee, racineDepot,
} from '../plugin/hooks/lib.mjs';

const ICI = dirname(fileURLToPath(import.meta.url));
const RACINE = dirname(ICI);
const HOOKS = join(RACINE, 'plugin', 'hooks');

const dossiersACommitter = [];
let echecs = 0;

function creerDepot({ synologyDrive = false } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'workflow-hooks-test-'));
  const racine = synologyDrive ? join(base, 'SynologyDrive-test', 'projet') : base;
  mkdirSync(racine, { recursive: true });
  dossiersACommitter.push(base);
  const git = (...args) => execFileSync('git', args, { cwd: racine, stdio: 'pipe' });
  git('init', '-q');
  git('config', 'user.email', 'test@local');
  git('config', 'user.name', 'Test');
  writeFileSync(join(racine, 'README.md'), 'test\n');
  git('add', 'README.md');
  git('commit', '-q', '-m', 'init');
  return racine;
}

// Dépôt avec un vrai remote (bare local) : nécessaire pour prouver la gate de push (C3) — sans
// remote, le contrôle passe par l'exemption et ne prouve rien (anti-raccourci de T5).
function creerDepotAvecRemote() {
  const repo = creerDepot();
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  git('branch', '-M', 'main'); // nom de branche fixe, indépendant de la config `init.defaultBranch`
  const bare = mkdtempSync(join(tmpdir(), 'workflow-hooks-bare-'));
  dossiersACommitter.push(bare);
  execFileSync('git', ['init', '-q', '--bare'], { cwd: bare, stdio: 'pipe' });
  git('remote', 'add', 'origin', bare);
  git('push', '-q', '-u', 'origin', 'main');
  return repo;
}

// Dépôt à `.git` DÉPLACÉ (gitdir séparé) : reproduit le cas de ~20 projets de l'utilisateur depuis
// le 2026-09-15 (docs/decisions/2026-09-24-revue-finale-et-regime-pro.md point 1) — `.git`, dans
// l'arbre de travail, est un FICHIER `gitdir: <chemin>`, jamais un dossier.
function creerDepotGitfile() {
  const gitdir = mkdtempSync(join(tmpdir(), 'workflow-hooks-gitdir-'));
  const arbre = mkdtempSync(join(tmpdir(), 'workflow-hooks-arbre-'));
  dossiersACommitter.push(gitdir, arbre);
  execFileSync('git', ['init', '-q', '--separate-git-dir', gitdir, arbre], { stdio: 'pipe' });
  const git = (...args) => execFileSync('git', args, { cwd: arbre, stdio: 'pipe' });
  git('config', 'user.email', 'test@local');
  git('config', 'user.name', 'Test');
  writeFileSync(join(arbre, 'README.md'), 'test\n');
  git('add', 'README.md');
  git('commit', '-q', '-m', 'init');
  return { arbre, gitdir };
}

// Worktree lié d'un dépôt à `.git` déplacé : `racineDepot` y rend `null` (racine introuvable).
function creerWorktreeSansRacine() {
  const { arbre } = creerDepotGitfile();
  const lie = join(dirname(arbre), 'workflow-hooks-lie-' + randomUUID());
  execFileSync('git', ['-C', arbre, 'worktree', 'add', lie, '-q'], { stdio: 'pipe' });
  dossiersACommitter.push(lie);
  return { arbre, lie };
}

function lancerHook(fichier, payload, env = {}) {
  return execFileSync('node', [join(HOOKS, fichier)], {
    input: JSON.stringify(payload),
    cwd: payload.cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

function cas(nom, fn) {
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

function estRefus(sortie) {
  return sortie.includes('"permissionDecision":"deny"');
}
function estBloque(sortie) {
  return sortie.includes('"decision":"block"');
}

// ── pretooluse-git.mjs ───────────────────────────────────────────────────────
{
  const repo = creerDepot();

  cas('pretooluse-git : git add -A refusé', () => {
    const s = lancerHook('pretooluse-git.mjs', { cwd: repo, tool_name: 'Bash', tool_input: { command: 'git add -A' } });
    return estRefus(s) ? null : `attendu un refus, reçu: ${s || '(vide)'}`;
  });

  cas('pretooluse-git : git commit -a refusé', () => {
    const s = lancerHook('pretooluse-git.mjs', { cwd: repo, tool_name: 'Bash', tool_input: { command: 'git commit -a -m "x"' } });
    return estRefus(s) ? null : `attendu un refus, reçu: ${s || '(vide)'}`;
  });

  // Vrais positifs : `-a` groupé, forme longue, option globale, commit enchaîné après un autre geste.
  for (const commande of [
    'git commit -am "x"',
    'git commit --all -m "x"',
    'git -C sous/dossier commit -a -m "x"',
    'git add f.txt && git commit -a -m "x"',
  ]) {
    cas(`pretooluse-git : refusé — ${commande}`, () => {
      const s = lancerHook('pretooluse-git.mjs', { cwd: repo, tool_name: 'Bash', tool_input: { command: commande } });
      return estRefus(s) ? null : `attendu un refus, reçu: ${s || '(vide)'}`;
    });
  }

  // Faux positifs de l'incident du 2026-09-29 : drapeau d'une autre commande de la même ligne,
  // `-a` à l'intérieur du message (guillemets, heredoc bash, here-string PowerShell).
  for (const commande of [
    "git commit -q -F msg.txt; git status --short | Select-String -NotMatch '^x'",
    'git commit -q -F msg.txt; Get-Content f -Raw',
    'git commit -m "docs: refus de commit -a sur un faux positif"',
    "git commit -m 'fix: option -am retirée'",
    "git commit -m \"$(cat <<'EOF'\nfix: refus de commit -a\n\nCo-Authored-By: x\nEOF\n)\"",
    "git commit -m @'\nfix: refus de commit -a\n'@",
  ]) {
    cas(`pretooluse-git : accepté — ${commande.split('\n')[0]}`, () => {
      const s = lancerHook('pretooluse-git.mjs', { cwd: repo, tool_name: 'Bash', tool_input: { command: commande } });
      return s === '' ? null : `attendu vide (accepté), reçu: ${s}`;
    });
  }

  cas('pretooluse-git : git add fichier accepté', () => {
    const s = lancerHook('pretooluse-git.mjs', { cwd: repo, tool_name: 'Bash', tool_input: { command: 'git add fichier.txt' } });
    return s === '' ? null : `attendu vide (accepté), reçu: ${s}`;
  });

  cas('pretooluse-git : git commit accepté (racine connue)', () => {
    const s = lancerHook('pretooluse-git.mjs', { cwd: repo, tool_name: 'Bash', tool_input: { command: 'git commit -m "x"' } });
    return s === '' ? null : `attendu vide (accepté), reçu: ${s}`;
  });

  // P19/S4/T6 — `git add` analysé argument par argument ; `--amend` n'exempte plus `-a`.
  // Dépôt à part : le fichier à crochets doit exister sur le disque pour prouver la règle
  // « joker qui désigne un chemin littéral existant » (sans lui, le cas passerait par un autre refus).
  {
    const depotAdd = creerDepot();
    mkdirSync(join(depotAdd, 'app', '[id]'), { recursive: true });
    writeFileSync(join(depotAdd, 'app', '[id]', 'page.tsx'), 'x\n');
    const jouer = (commande, cwd = depotAdd) =>
      lancerHook('pretooluse-git.mjs', { cwd, tool_name: 'Bash', tool_input: { command: commande } });

    for (const commande of [
      'git add src/a.ts .', 'git add -- .', 'git add ./', 'git add :/', 'git add -u', 'git add -Av',
      "git add '*.md'", 'git add *', 'git stage .', 'git commit -am msg --amend',
      'git commit --amend -a -m x',
    ]) {
      cas(`pretooluse-git : refusé — ${commande}`, () => {
        const s = jouer(commande);
        return estRefus(s) ? null : `attendu un refus, reçu: ${s || '(vide)'}`;
      });
    }
    for (const commande of [
      'git add app/[id]/page.tsx', 'git add plans/P19/', 'git add f.txt g.txt',
      'git commit --amend -m x', 'git commit -m "fix: git add . refusé"',
    ]) {
      cas(`pretooluse-git : accepté — ${commande}`, () => {
        const s = jouer(commande);
        return s === '' ? null : `attendu vide (accepté), reçu: ${s}`;
      });
    }
    // Même commande, dépôt SANS le fichier à crochets : la règle repose bien sur l'existence.
    cas("pretooluse-git : refusé — git add app/[id]/page.tsx si le fichier n'existe pas", () => {
      const s = jouer('git add app/[id]/page.tsx', repo);
      return estRefus(s) ? null : `attendu un refus, reçu: ${s || '(vide)'}`;
    });
  }

}

// ── pretooluse-git.mjs : voie express (P20/S9/T13) ───────────────────────────────────────────────
// Anti-raccourci : le diff compté est celui du commit À VENIR (index, plus les `git add` de la même
// commande), jamais l'arbre de travail non indexé. Tous les cas de seuil STAGENT réellement : un
// compteur qui lirait `git diff` (non indexé) les ferait passer ou échouer à tort.
{
  const lignes = (n, prefixe = 'ligne') => Array.from({ length: n }, (_, i) => `${prefixe} ${i}`).join('\n') + '\n';
  const poser = (repo, chemin, n) => {
    mkdirSync(dirname(join(repo, chemin)), { recursive: true });
    writeFileSync(join(repo, chemin), lignes(n));
  };
  const stager = (repo, ...chemins) => execFileSync('git', ['add', ...chemins], { cwd: repo, stdio: 'pipe' });
  const valider = (repo, message) => {
    execFileSync('git', ['commit', '-q', '-m', message], { cwd: repo, stdio: 'pipe' });
  };
  const EXPRESS = 'git commit -m "fix: petit correctif" -m "Express : cause connue, une ligne"';
  const jouer = (repo, commande) =>
    lancerHook('pretooluse-git.mjs', { cwd: repo, tool_name: 'Bash', tool_input: { command: commande } });
  const accepte = (repo, commande) => {
    const s = jouer(repo, commande);
    return s === '' ? null : `attendu vide (accepté), reçu: ${s}`;
  };
  const refuse = (repo, commande, ...motifs) => {
    const s = jouer(repo, commande);
    if (!estRefus(s)) return `attendu un refus, reçu: ${s || '(vide)'}`;
    for (const m of motifs) if (!s.includes(m)) return `refus sans « ${m} » : ${s}`;
    return null;
  };
  const planOuvert = (repo, { zone = '`src/`', statut = '[ ]', clos = false } = {}) => {
    mkdirSync(join(repo, 'plans', 'P1'), { recursive: true });
    writeFileSync(join(repo, 'plans', 'P1', 'index.md'), [
      '# Plan P1 — x', '', 'Workflow : v1', clos ? 'Clos : 2026-10-15' : '', '',
      '| Session | Tâches | Titre | Modèle | Effort | Env. | Dépend de | Zone modifiée | Statut |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      `| [S1](S1.md) | T1 | Un | Sonnet | high | — | — | ${zone} | ${statut} |`,
      '', '## Ordonnancement', '- **Vague 1** : S1.', '',
    ].join('\n'));
  };

  cas('express : petit diff indexé → accepté', () => {
    const repo = creerDepot();
    poser(repo, 'src/a.js', 10);
    stager(repo, 'src/a.js');
    return accepte(repo, EXPRESS);
  });

  cas('express : 150 lignes (la limite) → accepté', () => {
    const repo = creerDepot();
    poser(repo, 'lib/a.js', 150);
    stager(repo, 'lib/a.js');
    return accepte(repo, EXPRESS);
  });

  cas('express : 151 lignes → refusé, avec la limite et les deux issues', () => {
    const repo = creerDepot();
    poser(repo, 'lib/a.js', 151);
    stager(repo, 'lib/a.js');
    return refuse(repo, EXPRESS, '151 lignes', 'limite 150', 'réduire', 'plan');
  });

  cas('express : lignes ajoutées + supprimées comptées ensemble (100 + 100 > 150)', () => {
    const repo = creerDepot();
    poser(repo, 'lib/a.js', 100);
    stager(repo, 'lib/a.js');
    valider(repo, 'base');
    writeFileSync(join(repo, 'lib', 'a.js'), lignes(100, 'autre'));
    stager(repo, 'lib/a.js');
    return refuse(repo, EXPRESS, '200 lignes');
  });

  cas('express : 8 fichiers (la limite) → accepté', () => {
    const repo = creerDepot();
    const noms = Array.from({ length: 8 }, (_, i) => `lib/f${i}.js`);
    for (const n of noms) poser(repo, n, 2);
    stager(repo, ...noms);
    return accepte(repo, EXPRESS);
  });

  cas('express : 9 fichiers → refusé', () => {
    const repo = creerDepot();
    const noms = Array.from({ length: 9 }, (_, i) => `lib/f${i}.js`);
    for (const n of noms) poser(repo, n, 2);
    stager(repo, ...noms);
    return refuse(repo, EXPRESS, '9 fichiers', 'limite 8');
  });

  for (const chemin of ['package.json', 'package-lock.json', 'app/Cargo.toml', 'requirements-dev.txt', 'yarn.lock']) {
    cas(`express : ${chemin} (dépendances) → refusé`, () => {
      const repo = creerDepot();
      poser(repo, chemin, 2);
      stager(repo, chemin);
      return refuse(repo, EXPRESS, 'dépendances', chemin);
    });
  }

  cas('express : .claude/n0.json → refusé', () => {
    const repo = creerDepot();
    poser(repo, '.claude/n0.json', 2);
    stager(repo, '.claude/n0.json');
    return refuse(repo, EXPRESS, '.claude/n0.json');
  });

  cas("express : fichier d'une zone de plan ouvert (répertoire) → refusé", () => {
    const repo = creerDepot();
    planOuvert(repo, { zone: '`src/`' });
    poser(repo, 'src/a.js', 3);
    stager(repo, 'src/a.js');
    return refuse(repo, EXPRESS, 'zone', 'src/a.js');
  });

  cas("express : fichier d'une zone de plan ouvert (fichier exact, 2e entrée) → refusé", () => {
    const repo = creerDepot();
    planOuvert(repo, { zone: '`lib/x.js` · `lib/a.js`' });
    poser(repo, 'lib/a.js', 3);
    stager(repo, 'lib/a.js');
    return refuse(repo, EXPRESS, 'zone');
  });

  cas("express : zone d'un plan clos → accepté", () => {
    const repo = creerDepot();
    planOuvert(repo, { zone: '`src/`', clos: true });
    poser(repo, 'src/a.js', 3);
    stager(repo, 'src/a.js');
    return accepte(repo, EXPRESS);
  });

  cas("express : zone d'une session cochée [x] → accepté", () => {
    const repo = creerDepot();
    planOuvert(repo, { zone: '`src/`', statut: '[x]' });
    poser(repo, 'src/a.js', 3);
    stager(repo, 'src/a.js');
    return accepte(repo, EXPRESS);
  });

  cas("express : fichier hors de la zone du plan ouvert (préfixe voisin `src2/`) → accepté", () => {
    const repo = creerDepot();
    planOuvert(repo, { zone: '`src/`' });
    poser(repo, 'src2/a.js', 3);
    stager(repo, 'src2/a.js');
    return accepte(repo, EXPRESS);
  });

  // Anti-raccourci : l'arbre de travail non indexé ne compte pas.
  cas('express : gros fichier NON indexé, petit diff indexé → accepté (on compte l\'index)', () => {
    const repo = creerDepot();
    poser(repo, 'lib/gros.js', 500); // jamais ajouté
    poser(repo, 'lib/petit.js', 5);
    stager(repo, 'lib/petit.js');
    return accepte(repo, EXPRESS);
  });

  cas('express : gros fichier tracé modifié et non indexé, petit diff indexé → accepté', () => {
    const repo = creerDepot();
    poser(repo, 'lib/gros.js', 10);
    stager(repo, 'lib/gros.js');
    valider(repo, 'base');
    writeFileSync(join(repo, 'lib', 'gros.js'), lignes(400, 'refait'));
    poser(repo, 'lib/petit.js', 5);
    stager(repo, 'lib/petit.js');
    return accepte(repo, EXPRESS);
  });

  cas('express : `git add` puis commit dans la MÊME commande — l\'ajout à venir est compté (151 lignes) → refusé', () => {
    const repo = creerDepot();
    poser(repo, 'lib/gros.js', 151); // rien d'indexé au moment du hook
    return refuse(repo, `git add lib/gros.js && ${EXPRESS}`, '151 lignes');
  });

  cas('express : `git add` puis commit dans la même commande, petit fichier → accepté', () => {
    const repo = creerDepot();
    poser(repo, 'lib/petit.js', 4);
    poser(repo, 'lib/gros.js', 500); // jamais ajouté : hors du commit
    return accepte(repo, `git add lib/petit.js && ${EXPRESS}`);
  });

  cas('express : `git add` du manifeste dans la même commande → refusé', () => {
    const repo = creerDepot();
    poser(repo, 'package.json', 2);
    return refuse(repo, `git add package.json && ${EXPRESS}`, 'dépendances');
  });

  cas('express : `git commit <chemin>` — le contenu de ce chemin compte, pas l\'index → refusé', () => {
    const repo = creerDepot();
    poser(repo, 'lib/a.js', 10);
    stager(repo, 'lib/a.js');
    valider(repo, 'base');
    writeFileSync(join(repo, 'lib', 'a.js'), lignes(200, 'refait'));
    return refuse(repo, `${EXPRESS} lib/a.js`, '210 lignes');
  });

  cas('express : message en heredoc, 151 lignes → refusé', () => {
    const repo = creerDepot();
    poser(repo, 'lib/a.js', 151);
    stager(repo, 'lib/a.js');
    return refuse(repo, "git commit -m \"$(cat <<'EOF'\nfix: gros\n\nExpress : cause\nEOF\n)\"", '151 lignes');
  });

  cas('express : message en fichier (-F), 151 lignes → refusé', () => {
    const repo = creerDepot();
    poser(repo, 'lib/a.js', 151);
    stager(repo, 'lib/a.js');
    writeFileSync(join(repo, 'msg.txt'), 'fix: gros\n\nExpress : cause\n');
    return refuse(repo, 'git commit -q -F msg.txt', '151 lignes');
  });

  cas('express : sans la mention, un gros commit n\'est pas du ressort de ce hook → accepté', () => {
    const repo = creerDepot();
    poser(repo, 'lib/a.js', 151);
    stager(repo, 'lib/a.js');
    return accepte(repo, 'git commit -m "feat: gros"');
  });

  cas('express : « Express : » en milieu de phrase n\'est pas une mention → accepté', () => {
    const repo = creerDepot();
    poser(repo, 'lib/a.js', 151);
    stager(repo, 'lib/a.js');
    return accepte(repo, 'git commit -m "docs: la voie Express : définie ailleurs"');
  });

  cas('express : mention sans cause (`Express :` vide) → pas une mention → accepté', () => {
    const repo = creerDepot();
    poser(repo, 'lib/a.js', 151);
    stager(repo, 'lib/a.js');
    return accepte(repo, 'git commit -m "x" -m "Express :"');
  });

  cas('express : rien d\'indexé → accepté (git dira lui-même « rien à committer »)', () => {
    const repo = creerDepot();
    return accepte(repo, EXPRESS);
  });
}

// ── stop-contexte.mjs : la mention `Express :` tient lieu de fichier de suivi (P20/S9/T13) ─────
{
  // Repère HEAD de la session, comme SessionStart le pose : seuls les commits d'APRÈS comptent.
  const poserRepere = (repo, sessionId) => {
    const { dossier, chemin } = repereSession({ session_id: sessionId }, repo, 'head');
    mkdirSync(dossier, { recursive: true });
    writeFileSync(chemin, execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim());
  };
  const livrer = (repo, message) => {
    writeFileSync(join(repo, 'src.js'), 'console.log(1);\n');
    execFileSync('git', ['add', 'src.js'], { cwd: repo, stdio: 'pipe' });
    execFileSync('git', ['commit', '-q', '-m', 'fix: x', '-m', message], { cwd: repo, stdio: 'pipe' });
  };

  cas('stop (express) : commit express puis retouche du même fichier, sans fichier de suivi → passe', () => {
    const repo = creerDepot();
    const id = randomUUID();
    poserRepere(repo, id);
    livrer(repo, 'Express : cause connue');
    writeFileSync(join(repo, 'src.js'), 'console.log(2);\n');
    const s = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: id });
    return s === '' ? null : `attendu vide (passe), reçu: ${s}`;
  });

  cas('stop (express) : même montage SANS la mention → bloque (anti-raccourci)', () => {
    const repo = creerDepot();
    const id = randomUUID();
    poserRepere(repo, id);
    livrer(repo, 'Corps ordinaire');
    writeFileSync(join(repo, 'src.js'), 'console.log(2);\n');
    const s = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: id });
    return estBloque(s) ? null : `attendu un blocage, reçu: ${s || '(vide)'}`;
  });

  cas('stop (express) : un AUTRE fichier de code modifié reste à consigner → bloque', () => {
    const repo = creerDepot();
    const id = randomUUID();
    poserRepere(repo, id);
    livrer(repo, 'Express : cause connue');
    writeFileSync(join(repo, 'autre.js'), 'console.log(3);\n');
    const s = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: id });
    return estBloque(s) && s.includes('autre.js') && !s.includes('src.js') ? null : `attendu un blocage sur autre.js seul, reçu: ${s || '(vide)'}`;
  });

  cas("stop (express) : commit express d'AVANT la session (avant le repère) → ne dispense pas", () => {
    const repo = creerDepot();
    const id = randomUUID();
    livrer(repo, 'Express : cause ancienne');
    poserRepere(repo, id); // la session commence après
    writeFileSync(join(repo, 'src.js'), 'console.log(2);\n');
    const s = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: id });
    return estBloque(s) ? null : `attendu un blocage, reçu: ${s || '(vide)'}`;
  });

  cas('stop (express) : sans repère de session, le commit HEAD express suffit', () => {
    const repo = creerDepot();
    livrer(repo, 'Express : cause connue');
    writeFileSync(join(repo, 'src.js'), 'console.log(2);\n');
    const s = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: randomUUID() });
    return s === '' ? null : `attendu vide (passe), reçu: ${s}`;
  });
}

// ── pretooluse-git.mjs : racine introuvable → commit et push refusés par défaut ─────
// Garde-fou de l'incident du 2026-09-24 (worktree lié dont le `.git` a été déplacé).
{
  const { lie } = creerWorktreeSansRacine();
  const jouer = (commande) =>
    lancerHook('pretooluse-git.mjs', { cwd: lie, tool_name: 'Bash', tool_input: { command: commande } });

  cas('pretooluse-git : racine introuvable : git commit refusé', () => {
    const s = jouer('git commit -m "x"');
    return estRefus(s) ? null : `attendu un refus, reçu: ${s || '(vide)'}`;
  });

  cas('pretooluse-git : racine introuvable : git push refusé', () => {
    const s = jouer('git push');
    return estRefus(s) ? null : `attendu un refus, reçu: ${s || '(vide)'}`;
  });

  // Options globales AVANT la sous-commande (T2, P10/S1) : sans le préfixe dans la regex, ces deux
  // variantes contournaient le refus.
  cas('pretooluse-git : racine introuvable : git -C . commit refusé', () => {
    const s = jouer('git -C . commit -m "x"');
    return estRefus(s) ? null : `attendu un refus, reçu: ${s || '(vide)'}`;
  });

  cas('pretooluse-git : racine introuvable : git -c user.name=x commit refusé', () => {
    const s = jouer('git -c user.name=x commit -m "x"');
    return estRefus(s) ? null : `attendu un refus, reçu: ${s || '(vide)'}`;
  });

  cas('pretooluse-git : racine introuvable : une commande git de lecture reste acceptée', () => {
    const s = jouer('git status');
    return s === '' ? null : `attendu vide (accepté), reçu: ${s}`;
  });
}

// ── pretooluse-git.mjs : racine juste sur un dépôt à `.git` déplacé (T1, P10/S1) ─────
// Anti-raccourci : le cas (a) prouve que l'arbre principal d'un dépôt à `.git` déplacé reste
// committable ; sans lui, le refus du cas (b) pourrait venir d'un défaut général du hook.
{
  const { arbre, gitdir } = creerDepotGitfile();

  cas('pretooluse-git (gitfile) : arbre principal → commit accepté', () => {
    const s = lancerHook('pretooluse-git.mjs', { cwd: arbre, tool_name: 'Bash', tool_input: { command: 'git commit -m "x"' } });
    return s === '' ? null : `attendu vide (accepté), reçu: ${s}`;
  });

  cas('racineDepot (gitfile) : rend l\'arbre, jamais dirname(gitdir)', () => {
    const r = racineDepot(arbre);
    return r && resolve(r) === resolve(arbre) ? null : `racine attendue ${arbre}, reçu ${r}`;
  });

  const lie = join(dirname(arbre), 'workflow-hooks-lie-' + randomUUID());
  execFileSync('git', ['-C', arbre, 'worktree', 'add', lie, '-q'], { stdio: 'pipe' });
  dossiersACommitter.push(lie);

  cas('pretooluse-git (gitfile) : worktree lié → commit refusé (racine introuvable)', () => {
    const s = lancerHook('pretooluse-git.mjs', { cwd: lie, tool_name: 'Bash', tool_input: { command: 'git commit -m "x"' } });
    return estRefus(s) ? null : `attendu un refus (racine introuvable ⇒ refus par défaut), reçu: ${s || '(vide)'}`;
  });
}

// ── postmodelswitch-journal.mjs : racine juste sur un dépôt à `.git` déplacé (T1, P10/S1) ───
cas('postmodelswitch-journal (gitfile) : journal écrit sous <arbre>/.claude/, jamais à côté du gitdir', () => {
  const { arbre, gitdir } = creerDepotGitfile();
  const s = lancerHook('postmodelswitch-journal.mjs', {
    cwd: arbre,
    session_id: 'test-' + randomUUID(),
    from_model: 'claude-sonnet-5-5',
    to_model: 'claude-opus-5-5',
  });
  if (s !== '') return `attendu vide (jamais bloquant), reçu: ${s}`;
  const journal = join(arbre, '.claude', 'journal-modeles.jsonl');
  if (!existsSync(journal)) return `journal non écrit sous l'arbre (${journal})`;
  // Le gitdir déplacé n'a jamais de sous-dossier `.claude` : l'ancien bug (`dirname(--git-common-dir)`)
  // aurait écrit à côté de LUI, pas de l'arbre — ici le gitdir est un dossier jetable dédié, jamais
  // celui de l'arbre, donc jamais de `.claude` en son sein si la racine résolue est juste.
  if (existsSync(join(gitdir, '.claude'))) return 'journal écrit à côté du gitdir (dans le gitdir lui-même), pas sous l\'arbre';
  return null;
});

// ── stop-contexte.mjs ────────────────────────────────────────────────────────
// `session_id` doit être unique par cas et par exécution : le hook mémorise son marqueur anti-boucle
// dans le tmpdir du système, hors du dépôt jetable du cas — un id fixe rejoué par une exécution
// suivante du test se relirait comme « déjà signalé » et masquerait un vrai blocage.
cas('stop-contexte : code modifié sans fichier de suivi → bloque', () => {
  const repo = creerDepot();
  writeFileSync(join(repo, 'src.js'), 'console.log(1);\n');
  const s = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: randomUUID() });
  return estBloque(s) ? null : `attendu un blocage, reçu: ${s || '(vide)'}`;
});

cas('stop-contexte : code + STATUS.md modifiés → passe', () => {
  const repo = creerDepot();
  writeFileSync(join(repo, 'src.js'), 'console.log(1);\n');
  writeFileSync(join(repo, 'STATUS.md'), 'État\n- ok\n');
  const s = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: randomUUID() });
  return s === '' ? null : `attendu vide (passe), reçu: ${s}`;
});

cas('stop-contexte : racine introuvable, diff non commité ne bloque pas', () => {
  const { lie } = creerWorktreeSansRacine();
  writeFileSync(join(lie, 'src.js'), 'console.log(1);\n');
  const s = lancerHook('stop-contexte.mjs', { cwd: lie, session_id: randomUUID() });
  return s === '' ? null : `attendu vide (racine introuvable, non bloquant), reçu: ${s}`;
});

// Session planifiée : transcript dont l'`enqueue <scheduled-task …>` est en tête (forme réelle, `content`
// raccourci). Chaque cas part du montage qui bloque aujourd'hui (src.js modifié sans suivi).
const ENQUEUE = { type: 'queue-operation', operation: 'enqueue', timestamp: '2026-10-06T10:00:00.000Z',
  content: '<scheduled-task name="p94-b" file="x">lance S1</scheduled-task>' };
const ATTACHMENT = { type: 'attachment', timestamp: '2026-10-06T09:59:00.000Z', attachment: { type: 'hook_success' } };
const USER = { type: 'user', message: { role: 'user', content: 'bonjour' } };
function stopAvecTranscript(lignes) {
  const repo = creerDepot();
  writeFileSync(join(repo, 'src.js'), 'console.log(1);\n');
  let transcript = join(repo, 'absent.jsonl');
  if (lignes) {
    transcript = join(repo, 'transcript.jsonl');
    writeFileSync(transcript, lignes.map((l) => JSON.stringify(l)).join('\n') + '\n');
  }
  return lancerHook('stop-contexte.mjs', { cwd: repo, session_id: randomUUID(), transcript_path: transcript });
}
cas('stop-contexte : planifiée (enqueue en ligne 1) → rappel, jamais de blocage', () => {
  const s = stopAvecTranscript([ENQUEUE, USER]);
  return !estBloque(s) && s.includes('Session planifiée') ? null : `attendu rappel non bloquant, reçu: ${s || '(vide)'}`;
});
cas('stop-contexte : planifiée (enqueue en ligne 2, après un attachment) → rappel', () => {
  const s = stopAvecTranscript([ATTACHMENT, ENQUEUE, USER]);
  return !estBloque(s) && s.includes('Session planifiée') ? null : `attendu rappel non bloquant, reçu: ${s || '(vide)'}`;
});
cas('stop-contexte : transcript interactif (aucun enqueue) → bloque', () => {
  const s = stopAvecTranscript([USER]);
  return estBloque(s) ? null : `attendu un blocage, reçu: ${s || '(vide)'}`;
});
cas('stop-contexte : transcript_path absent → bloque', () => {
  const s = stopAvecTranscript(null);
  return estBloque(s) ? null : `attendu un blocage, reçu: ${s || '(vide)'}`;
});
cas('stop-contexte : enqueue après un premier message user → bloque', () => {
  const s = stopAvecTranscript([USER, ENQUEUE]);
  return estBloque(s) ? null : `attendu un blocage, reçu: ${s || '(vide)'}`;
});

cas('stop-contexte : STATUS.md au-delà du plafond → bloque', () => {
  const repo = creerDepot();
  const lignes = Array.from({ length: 90 }, (_, i) => `ligne ${i}`).join('\n') + '\n';
  writeFileSync(join(repo, 'STATUS.md'), lignes);
  const s = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: randomUUID() });
  return estBloque(s) ? null : `attendu un blocage (plafond), reçu: ${s || '(vide)'}`;
});

// Le motif `plans/P<n>/S<k>.echec.md` de plafonds.json ne matchait jamais rien : `depassements()`
// faisait `join(cwd, fichier)` sur le motif LITTÉRAL (`plafonds.json` `_comment_echec`, T2/P10/S1).
cas('stop-contexte : .echec.md au-delà du plafond (motif <n>/<k>) → bloque', () => {
  const repo = creerDepot();
  mkdirSync(join(repo, 'plans', 'P3'), { recursive: true });
  const lignes = Array.from({ length: 41 }, (_, i) => `ligne ${i}`).join('\n') + '\n';
  writeFileSync(join(repo, 'plans', 'P3', 'S2.echec.md'), lignes);
  const s = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: randomUUID() });
  return estBloque(s) && /S2\.echec\.md/.test(s)
    ? null : `attendu un blocage nommant S2.echec.md (plafond), reçu: ${s || '(vide)'}`;
});

// Marqueur de session non inscriptible : répertoire à la place du fichier — marche pareil sous
// Windows et Linux, contrairement à `chmod`, qui n'a pas d'effet fiable sous Windows. Le hook doit
// rendre un résultat BORNÉ face à cette panne (D6) : bloquer une fois puis rappeler sans bloquer,
// ou laisser passer avec un message — jamais une exception, jamais un blocage identique répété.
cas('stop-contexte : marqueur de session non inscriptible → résultat borné', () => {
  const repo = creerDepot();
  writeFileSync(join(repo, 'src.js'), 'console.log(1);\n');
  const sessionId = randomUUID();
  const { dossier, chemin } = repereSession({ session_id: sessionId }, repo, 'stop');
  mkdirSync(chemin, { recursive: true }); // le marqueur est un répertoire : jamais lisible ni réinscriptible en fichier
  try {
    const s1 = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: sessionId });
    const s2 = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: sessionId });
    if (!estBloque(s1)) return `premier appel attendu bloquant, reçu: ${s1 || '(vide)'}`;
    if (estBloque(s2) && s2 === s1) {
      return `second appel identique au premier : blocage répété non borné — le marqueur (répertoire) n'est jamais lu comme « déjà signalé »`;
    }
    return null;
  } finally {
    rmSync(chemin, { recursive: true, force: true });
  }
});

// ── stop-contexte.mjs : gate de push (T5, C3) ────────────────────────────────
cas('stop-contexte : commit d\'avance sur l\'amont (remote réel) → bloque', () => {
  const repo = creerDepotAvecRemote();
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  writeFileSync(join(repo, 'src.js'), 'console.log(1);\n');
  git('add', 'src.js');
  git('commit', '-q', '-m', 'feat: x');
  const s = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: randomUUID() });
  return estBloque(s) ? null : `attendu un blocage (avance), reçu: ${s || '(vide)'}`;
});

cas('stop-contexte : à jour avec un remote réel → muet (anti-raccourci)', () => {
  const repo = creerDepotAvecRemote();
  const s = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: randomUUID() });
  return s === '' ? null : `attendu vide (à jour), reçu: ${s}`;
});

cas('stop-contexte : fichier suivi modifié non commité (remote à jour) → bloque', () => {
  const repo = creerDepotAvecRemote();
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  writeFileSync(join(repo, 'STATUS.md'), 'État\n');
  git('add', 'STATUS.md');
  git('commit', '-q', '-m', 'status');
  git('push', '-q');
  writeFileSync(join(repo, 'STATUS.md'), 'État modifié, non commité\n');
  const s = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: randomUUID() });
  return estBloque(s) ? null : `attendu un blocage (fichier suivi modifié), reçu: ${s || '(vide)'}`;
});

cas('stop-contexte : sans remote → muet sur le point de push', () => {
  const repo = creerDepot(); // pas de remote : exemption C3
  const s = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: randomUUID() });
  return s === '' ? null : `attendu vide (sans remote), reçu: ${s}`;
});

cas('stop-contexte : branche sans amont, absente du remote → bloque', () => {
  const repo = creerDepotAvecRemote();
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  git('checkout', '-q', '-b', 'wip/test-branche');
  writeFileSync(join(repo, 'src.js'), 'console.log(1);\n');
  git('add', 'src.js');
  git('commit', '-q', '-m', 'feat: x');
  const s = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: randomUUID() });
  return estBloque(s) ? null : `attendu un blocage (branche non poussée), reçu: ${s || '(vide)'}`;
});

cas('stop-contexte : branche sans amont, déjà poussée sur le remote → muet', () => {
  const repo = creerDepotAvecRemote();
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  git('checkout', '-q', '-b', 'wip/test-branche');
  writeFileSync(join(repo, 'src.js'), 'console.log(1);\n');
  git('add', 'src.js');
  git('commit', '-q', '-m', 'feat: x');
  git('push', '-q', 'origin', 'wip/test-branche'); // poussée, mais sans -u : pas d'amont configuré
  const s = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: randomUUID() });
  return s === '' ? null : `attendu vide (branche déjà poussée), reçu: ${s}`;
});

// Régression trouvée en revue (plans/P6/S3.revue.md) : une branche sans amont, poussée UNE fois,
// puis retravaillée, restait muette pour toujours — seule la présence sur `origin` était vérifiée,
// jamais l'égalité avec HEAD.
cas('stop-contexte : branche sans amont, poussée puis retravaillée sans repousser → bloque', () => {
  const repo = creerDepotAvecRemote();
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  git('checkout', '-q', '-b', 'wip/test-branche');
  writeFileSync(join(repo, 'src.js'), 'console.log(1);\n');
  git('add', 'src.js');
  git('commit', '-q', '-m', 'feat: x');
  git('push', '-q', 'origin', 'wip/test-branche'); // poussée, mais sans -u : pas d'amont configuré
  writeFileSync(join(repo, 'src2.js'), 'console.log(2);\n');
  git('add', 'src2.js');
  git('commit', '-q', '-m', 'feat: y'); // jamais repoussé
  const s = lancerHook('stop-contexte.mjs', { cwd: repo, session_id: randomUUID() });
  return estBloque(s) ? null : `attendu un blocage (branche en retard sur origin), reçu: ${s || '(vide)'}`;
});

// ── revuesManquantes (lib.mjs) : revue commitée, plus de repère `Revues:` (T5) ───
cas('revuesManquantes : .revue.md ajouté puis supprimé (tri de clôture) → satisfait', () => {
  const repo = creerDepot();
  const debut = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  writeFileSync(join(repo, 'src.js'), 'console.log(1);\n');
  git('add', 'src.js');
  git('commit', '-q', '-m', 'feat: x\n\nPlan: P1/S1/T1');
  mkdirSync(join(repo, 'plans', 'P1'), { recursive: true });
  writeFileSync(join(repo, 'plans', 'P1', 'S1.revue.md'), 'Bloquant : 0\n');
  git('add', 'plans/P1/S1.revue.md');
  git('commit', '-q', '-m', 'revue: P1/S1');
  git('rm', '-q', 'plans/P1/S1.revue.md');
  git('commit', '-q', '-m', 'tri: clôture P1');
  const manquantes = revuesManquantes(repo, debut);
  return manquantes.length === 0 ? null : `attendu satisfait, reçu manquant: ${manquantes.join(', ')}`;
});

cas('revuesManquantes : jamais commitée → manquante', () => {
  const repo = creerDepot();
  const debut = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  writeFileSync(join(repo, 'src.js'), 'console.log(1);\n');
  git('add', 'src.js');
  git('commit', '-q', '-m', 'feat: x\n\nPlan: P1/S1/T1');
  const manquantes = revuesManquantes(repo, debut);
  return manquantes.includes('P1/S1') ? null : `attendu P1/S1 manquante, reçu: ${manquantes.join(', ')}`;
});

cas('revuesManquantes : commit tiré par un pull (daté avant le repère) → jamais réclamé', () => {
  const repo = creerDepot();
  const debut = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  const ancien = '2026-01-01T10:00:00';
  writeFileSync(join(repo, 'src.js'), 'console.log(1);\n');
  execFileSync('git', ['add', 'src.js'], { cwd: repo });
  execFileSync('git', ['commit', '-q', '-m', 'feat: x\n\nPlan: P1/S1/T1'], {
    cwd: repo, env: { ...process.env, GIT_AUTHOR_DATE: ancien, GIT_COMMITTER_DATE: ancien },
  });
  const tire = revuesManquantes(repo, debut, Date.now());
  if (tire.length !== 0) return `commit antérieur au repère compté : ${tire.join(', ')}`;
  const sansDebut = revuesManquantes(repo, debut);
  return sansDebut.includes('P1/S1') ? null : `sans repère horaire, attendu P1/S1 manquante, reçu: ${sansDebut.join(', ')}`;
});

cas('revuesManquantes : .echec.md dispense de revue', () => {
  const repo = creerDepot();
  const debut = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  writeFileSync(join(repo, 'src.js'), 'console.log(1);\n');
  git('add', 'src.js');
  git('commit', '-q', '-m', 'feat: x\n\nPlan: P1/S1/T1');
  mkdirSync(join(repo, 'plans', 'P1'), { recursive: true });
  writeFileSync(join(repo, 'plans', 'P1', 'S1.echec.md'), 'Nature : exécution\n');
  const manquantes = revuesManquantes(repo, debut);
  return manquantes.length === 0 ? null : `attendu dispensé, reçu manquant: ${manquantes.join(', ')}`;
});

// Une session `low` n'est jamais relue (C7) — exemptée ici même, pas seulement côté moteur
// `prochaine-action.mjs` (T2, P10/S1) : sinon `stop-contexte` réclame une revue que personne ne
// relira jamais.
cas('revuesManquantes : session low qui committe du code → jamais réclamée', () => {
  const repo = creerDepot();
  const debut = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  poserPlan(repo, ['| [S1](S1.md) | T1 | … | Haiku | low | — | — | `src/` | [ ] |']);
  git('add', '.');
  git('commit', '-q', '-m', 'plan: P1');
  writeFileSync(join(repo, 'src.js'), 'console.log(1);\n');
  git('add', 'src.js');
  git('commit', '-q', '-m', 'feat: x\n\nPlan: P1/S1/T1');
  const manquantes = revuesManquantes(repo, debut);
  return manquantes.length === 0 ? null : `attendu exemptée (effort low), reçu manquant: ${manquantes.join(', ')}`;
});

// ── sessionstart-contexte.mjs ────────────────────────────────────────────────
cas('sessionstart-contexte : sort sans erreur sur le dépôt de test', () => {
  const repo = creerDepot();
  lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  return null; // execFileSync aurait levé sur un exit non nul
});

// Branche de travail (worktree, exploration) partie de main, pendant que main avance sur origin :
// son propre amont ne dit rien, seule la comparaison à origin/main voit le retard.
function brancheDepasseeParMain() {
  const repo = creerDepotAvecRemote();
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  git('checkout', '-q', '-b', 'wip/travail');
  git('checkout', '-q', 'main');
  writeFileSync(join(repo, 'avance.md'), 'x\n');
  git('add', 'avance.md');
  git('commit', '-q', '-m', 'main avance');
  git('push', '-q', 'origin', 'main');
  git('checkout', '-q', 'wip/travail');
  return repo;
}

cas('sessionstart-contexte : branche en retard sur origin/main → ligne', () => {
  const repo = brancheDepasseeParMain();
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  return /En retard de 1 commit\(s\) sur `origin\/main`/.test(s)
    ? null : `signal de retard sur main absent, reçu: ${s || '(vide)'}`;
});

cas('sessionstart-contexte : branche à jour de origin/main → muet sur ce point', () => {
  const repo = brancheDepasseeParMain();
  execFileSync('git', ['merge', '-q', '--no-edit', 'origin/main'], { cwd: repo, stdio: 'pipe' });
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  return /sur `origin\/main`/.test(s) ? `retard signalé à tort: ${s}` : null;
});

cas('sessionstart-contexte : signale STATUS.md en retard (≥3 commits)', () => {
  const repo = creerDepot();
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  writeFileSync(join(repo, 'STATUS.md'), 'État\n');
  git('add', 'STATUS.md');
  git('commit', '-q', '-m', 'status');
  for (const f of ['a.txt', 'b.txt', 'c.txt']) {
    writeFileSync(join(repo, f), 'x\n');
    git('add', f);
    git('commit', '-q', '-m', f);
  }
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  return /STATUS\.md a \d+ commit/.test(s) ? null : `signal de retard absent, reçu: ${s || '(vide)'}`;
});

cas('sessionstart-contexte : muet sur un STATUS.md supprimé, même très en retard', () => {
  const repo = creerDepot();
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  writeFileSync(join(repo, 'STATUS.md'), 'État\n');
  git('add', 'STATUS.md');
  git('commit', '-q', '-m', 'status');
  git('rm', '-q', 'STATUS.md');
  git('commit', '-q', '-m', 'retrait de STATUS.md');
  for (const f of ['a.txt', 'b.txt', 'c.txt']) {
    writeFileSync(join(repo, f), 'x\n');
    git('add', f);
    git('commit', '-q', '-m', f);
  }
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  // `git log -- STATUS.md` retrouve encore le commit d'origine : c'est le test d'existence sur
  // disque, et lui seul, qui doit taire un retard que plus rien ne peut résorber.
  return /STATUS\.md a \d+ commit/.test(s) ? `retard signalé sur un fichier supprimé: ${s}` : null;
});

cas('sessionstart-contexte : signale .git sous dossier synchronisé sans témoin', () => {
  const repo = creerDepot({ synologyDrive: true });
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  return s.includes('dossier synchronisé') ? null : `signal absent, reçu: ${s || '(vide)'}`;
});

cas('sessionstart-contexte : silencieux sur ce point avec le témoin posé', () => {
  const repo = creerDepot({ synologyDrive: true });
  mkdirSync(join(repo, '.git', 'info'), { recursive: true });
  writeFileSync(join(repo, '.git', 'info', 'synchro-exclue'), '');
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  return s.includes('dossier synchronisé') ? `signal présent malgré le témoin: ${s}` : null;
});

// Contrôle « modèle courant contre modèle du plan » (v0.31.0). Le plan est lu dans
// `plans/P<n>/index.md`, seul porteur des statuts — d'où une table complète dans le dépôt jetable.
function poserPlan(repo, lignes) {
  mkdirSync(join(repo, 'plans', 'P1'), { recursive: true });
  writeFileSync(
    join(repo, 'plans', 'P1', 'index.md'),
    '# Plan P1 — test\n\n## Sessions\n' +
      '| Session | Tâches | Titre | Modèle | Effort | Env. | Dépend de | Zone modifiée | Statut |\n' +
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |\n' +
      lignes.join('\n') + '\n',
  );
}

cas('sessionstart-contexte : signale un modèle absent des sessions restantes', () => {
  const repo = creerDepot();
  poserPlan(repo, ['| [S1](S1.md) | T1 | … | Sonnet | medium | — | — | `src/` | [ ] |']);
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo, model: 'claude-haiku-5-5' });
  return /lancée en haiku/.test(s) ? null : `signal absent, reçu: ${s || '(vide)'}`;
});

cas('sessionstart-contexte : silencieux quand le modèle correspond au plan', () => {
  const repo = creerDepot();
  poserPlan(repo, ['| [S1](S1.md) | T1 | … | Sonnet | medium | — | — | `src/` | [ ] |']);
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo, model: 'claude-sonnet-5-5' });
  return /lancée en/.test(s) ? `signal présent à tort: ${s}` : null;
});

cas('sessionstart-contexte : vieux plan dormant de même famille ne tait pas l’écart du plan en cours', () => {
  const repo = creerDepot();
  poserPlan(repo, ['| [S1](S1.md) | T1 | … | Sonnet | medium | — | — | `src/` | [ ] |']); // P1, dormant
  mkdirSync(join(repo, 'plans', 'P7'), { recursive: true });
  writeFileSync(join(repo, 'plans', 'P7', 'index.md'), readFileSync(join(repo, 'plans', 'P1', 'index.md'), 'utf8')
    .replace('| [S1](S1.md) | T1 | … | Sonnet | medium |', '| [S3](S3.md) | T6 | … | Opus | high |'));
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo, model: 'claude-sonnet-5-5' });
  return /lancée en sonnet.*P7\/S3 Opus/.test(s) ? null : `écart P7/S3 non signalé, reçu: ${s || '(vide)'}`;
});

cas('sessionstart-contexte : plan clos ignoré pour le contrôle du modèle', () => {
  const repo = creerDepot();
  poserPlan(repo, ['| [S1](S1.md) | T1 | … | Opus | high | — | — | `src/` | [ ] |']);
  const chemin = join(repo, 'plans', 'P1', 'index.md');
  writeFileSync(chemin, readFileSync(chemin, 'utf8').replace('# Plan P1 — test\n', '# Plan P1 — test\n\nClos : 2026-10-08\n'));
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo, model: 'claude-sonnet-5-5' });
  return /lancée en/.test(s) ? `plan clos compté: ${s}` : null;
});

// Mods du projet installés `--scope local` pour CE dossier, à la version attendue (P16/S3/T5).
// `CLAUDE_CONFIG_DIR` jetable : le poste réel ne doit jamais influencer ni être touché.
function depotAvecMod(version = '1.0.0') {
  const repo = creerDepot();
  const dossier = join(repo, 'plugin', 'mods', 'monmod', '.claude-plugin');
  mkdirSync(dossier, { recursive: true });
  writeFileSync(join(dossier, 'plugin.json'), JSON.stringify({ name: 'monmod', version }));
  return repo;
}
function configAvec(entrees) {
  const config = mkdtempSync(join(tmpdir(), 'workflow-hooks-config-'));
  mkdirSync(join(config, 'plugins'), { recursive: true });
  if (entrees !== null) {
    writeFileSync(
      join(config, 'plugins', 'installed_plugins.json'),
      typeof entrees === 'string' ? entrees : JSON.stringify({ version: 2, plugins: entrees }),
    );
  }
  return config;
}
const entreeMod = (projectPath, version) => ({ 'monmod@mkt-quelconque': [{ scope: 'local', projectPath, version }] });
const hookMods = (repo, config, env = {}) =>
  lancerHook('sessionstart-contexte.mjs', { cwd: repo }, { CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_REMOTE: '', ...env });

cas('sessionstart-contexte : mod absent de installed_plugins.json → ligne', () => {
  const repo = depotAvecMod();
  const s = hookMods(repo, configAvec({}));
  return /Mods non installés ou en retard\*\* \(monmod\).*installer-mods\.mjs/.test(s) ? null : `ligne absente, reçu: ${s || '(vide)'}`;
});

cas('sessionstart-contexte : mod installé en retard de version → ligne', () => {
  const repo = depotAvecMod('1.0.1');
  const s = hookMods(repo, configAvec(entreeMod(repo, '1.0.0')));
  return s.includes('Mods non installés ou en retard') ? null : `ligne absente, reçu: ${s || '(vide)'}`;
});

cas('sessionstart-contexte : mods en place à la bonne version → silence', () => {
  const repo = depotAvecMod();
  const s = hookMods(repo, configAvec(entreeMod(repo, '1.0.0')));
  return s.includes('Mods non installés') ? `signal à tort: ${s}` : null;
});

// P19/S4/T8 — entrées `workflow@templates` en retard sur la source, doublon de casse compris.
// Dépôt source de test : `plugin/.claude-plugin/plugin.json` en 9.0.0 (le hook joué est celui de CE
// dépôt, dont la version est autre : seules les lignes « Plugin installé »/« Entrée en doublon » comptent).
function depotSourceV9() {
  const repo = creerDepot();
  mkdirSync(join(repo, 'plugin', '.claude-plugin'), { recursive: true });
  writeFileSync(join(repo, 'plugin', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'workflow', version: '9.0.0' }));
  return repo;
}
const entreesWf = (...paires) => ({ 'workflow@templates': paires.map(([projectPath, version]) => ({ scope: 'local', projectPath, version })) });
const sortieHook = (repo, config) => {
  const brut = hookMods(repo, config);
  return brut ? JSON.parse(brut) : {};
};
const contexteDe = (json) => json.hookSpecificOutput?.additionalContext ?? '';
const swapCasse = (p) => p.replace(/[a-z]/gi, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));
const SIGNAL_RETARD = /Plugin installé v|Entrée en doublon/;

cas('sessionstart-contexte : entrée workflow à jour → aucune ligne de retard', () => {
  const repo = depotSourceV9();
  const ctx = contexteDe(sortieHook(repo, configAvec(entreesWf([repo, '9.0.0']))));
  return SIGNAL_RETARD.test(ctx) ? `signal à tort: ${ctx}` : null;
});

cas('sessionstart-contexte : entrée workflow plus ancienne → ligne avec les deux versions, aussi en systemMessage', () => {
  const repo = depotSourceV9();
  const json = sortieHook(repo, configAvec(entreesWf([repo, '8.0.0'])));
  if (!/Plugin installé v8\.0\.0, source v9\.0\.0/.test(contexteDe(json))) return `ligne absente, reçu: ${contexteDe(json) || '(vide)'}`;
  return /Plugin installé v8\.0\.0, source v9\.0\.0/.test(json.systemMessage ?? '') ? null : 'absente du systemMessage';
});

if (process.platform === 'win32') {
  cas('sessionstart-contexte : deux entrées à la casse près, l’une en retard → doublon nommé, sans plugin update', () => {
    const repo = depotSourceV9();
    const autreCasse = swapCasse(repo);
    // anti-raccourci : l'une des deux entrées EST la racine du dépôt de test, l'autre n'en diffère que par la casse
    if (autreCasse === repo || autreCasse.toLowerCase() !== repo.toLowerCase()) return 'cas mal construit';
    const ctx = contexteDe(sortieHook(repo, configAvec(entreesWf([repo, '9.0.0'], [autreCasse, '8.0.0']))));
    const ligne = ctx.split(/\r?\n/).find((l) => l.includes('Entrée en doublon')) ?? '';
    if (!ligne) return `doublon absent, reçu: ${ctx}`;
    if (!ligne.includes(autreCasse) || !ligne.includes('v8.0.0')) return `chemin ou version non nommés: ${ligne}`;
    return /plugin update workflow@templates --scope local/.test(ligne) ? 'remède = plugin update' : null;
  });
} else {
  console.log('SKIP sessionstart-contexte : doublon de casse (chemin à lettre de lecteur : Windows seulement)');
  cas('sessionstart-contexte : deux chemins sans lettre de lecteur, casse différente → aucun doublon', () => {
    const repo = depotSourceV9();
    const autreCasse = swapCasse(repo);
    if (autreCasse === repo) return 'cas mal construit';
    const ctx = contexteDe(sortieHook(repo, configAvec(entreesWf([repo, '9.0.0'], [autreCasse, '8.0.0']))));
    return SIGNAL_RETARD.test(ctx) ? `signal à tort: ${ctx}` : null;
  });
}

cas('sessionstart-contexte : installed_plugins.json invalide (dépôt source) → aucune ligne, pas d’erreur', () => {
  const repo = depotSourceV9();
  const ctx = contexteDe(sortieHook(repo, configAvec('{pas du json')));
  return SIGNAL_RETARD.test(ctx) ? `signal à tort: ${ctx}` : null;
});

cas('sessionstart-contexte : mods absents mais session cloud → silence', () => {
  const repo = depotAvecMod();
  const s = hookMods(repo, configAvec({}), { CLAUDE_CODE_REMOTE: 'true' });
  return s.includes('Mods non installés') ? `signal en cloud: ${s}` : null;
});

cas('sessionstart-contexte : installed_plugins.json illisible → silence', () => {
  const repo = depotAvecMod();
  const s = hookMods(repo, configAvec('{pas du json'));
  return s.includes('Mods non installés') ? `faux positif: ${s}` : null;
});

cas('sessionstart-contexte : mod installé pour un autre projectPath → ligne', () => {
  const repo = depotAvecMod();
  const s = hookMods(repo, configAvec(entreeMod(join(repo, '..', 'autre-projet'), '1.0.0')));
  return s.includes('Mods non installés ou en retard') ? null : `ligne absente, reçu: ${s || '(vide)'}`;
});

cas('sessionstart-contexte : ignore les sessions déjà faites', () => {
  const repo = creerDepot();
  poserPlan(repo, [
    '| [S1](S1.md) | T1 | … | Haiku | low | — | — | `src/` | [x] |',
    '| [S2](S2.md) | T2 | … | Sonnet | medium | — | — | `src/` | [ ] |',
  ]);
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo, model: 'claude-haiku-5-5' });
  // Haiku ne vaut que pour S1, déjà faite : le signal doit tomber.
  return /lancée en haiku/.test(s) ? null : `signal absent alors que S1 est faite, reçu: ${s || '(vide)'}`;
});

cas('sessionstart-contexte : muet sans plan', () => {
  const repo = creerDepot();
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo, model: 'claude-haiku-5-5' });
  return /lancée en/.test(s) ? `signal présent sans plan: ${s}` : null;
});

// ── versionSuperieure (lib.mjs) : comparaison numérique, jamais lexicale (T6) ────
cas('versionSuperieure : 0.38.1 > 0.9.0 (numérique, pas lexicale)', () => {
  if (!versionSuperieure('0.38.1', '0.9.0')) return 'attendu vrai (0.38.1 > 0.9.0 numériquement)';
  if (versionSuperieure('0.9.0', '0.38.1')) return 'attendu faux (0.9.0 < 0.38.1 numériquement)';
  return null;
});

cas('versionSuperieure : versions égales → faux', () => {
  return versionSuperieure('0.38.1', '0.38.1') ? 'attendu faux (égalité)' : null;
});

// ── derniereVersionPubliee (lib.mjs) : cache 24h, sans réseau (T6) ───────────────
function poserManifeste(repo, contenu) {
  mkdirSync(join(repo, '.claude', 'workflow'), { recursive: true });
  writeFileSync(join(repo, '.claude', 'workflow', 'manifest.json'), JSON.stringify(contenu));
}

function poserCacheVersion(repo, contenu) {
  mkdirSync(join(repo, '.git'), { recursive: true });
  writeFileSync(join(repo, '.git', 'workflow-version.json'), JSON.stringify(contenu));
}

cas('derniereVersionPubliee : cache frais lu sans réseau', () => {
  const repo = creerDepot();
  // `source` volontairement inexistant : si le cache n'était pas lu, le `git ls-remote` réseau qui
  // suivrait échouerait (dépôt introuvable) et rendrait `null`, pas '9.9.9'.
  poserManifeste(repo, { version: '0.1.0', source: 'inexistant-xyz/inexistant' });
  poserCacheVersion(repo, { version: '9.9.9', lu: Date.now() });
  const v = derniereVersionPubliee(repo);
  return v === '9.9.9' ? null : `attendu '9.9.9' (cache), reçu: ${v}`;
});

// Cache C4 sous le VRAI gitdir (T2, P10/S1) : `join(racine, '.git', …)` échoue silencieusement
// quand `.git` est un FICHIER (gitdir déplacé) — ce chemin littéral n'existe pas, le cache ne
// s'écrit ni ne se relit jamais, et le hook relance `git ls-remote` à chaque SessionStart.
cas('derniereVersionPubliee (gitfile) : cache écrit sous le vrai gitdir, relu sans réseau', () => {
  const { arbre } = creerDepotGitfile();
  poserManifeste(arbre, { version: '0.1.0', source: 'inexistant-xyz/inexistant' });
  const cheminCache = execFileSync(
    'git', ['rev-parse', '--path-format=absolute', '--git-path', 'workflow-version.json'],
    { cwd: arbre, encoding: 'utf8' },
  ).trim();
  mkdirSync(dirname(cheminCache), { recursive: true });
  writeFileSync(cheminCache, JSON.stringify({ version: '9.9.9', lu: Date.now() }));
  const v = derniereVersionPubliee(arbre);
  return v === '9.9.9' ? null : `attendu '9.9.9' (cache sous le vrai gitdir), reçu: ${v}`;
});

cas('derniereVersionPubliee : sans manifeste → null, jamais de réseau', () => {
  const repo = creerDepot();
  const v = derniereVersionPubliee(repo);
  return v === null ? null : `attendu null (pas de manifeste), reçu: ${v}`;
});

// ── sessionstart-contexte.mjs : version du workflow vendoré (T6, C4) ─────────────
cas('sessionstart-contexte : version en retard (cache) → ligne', () => {
  const repo = creerDepot();
  poserManifeste(repo, { version: '0.9.0', source: 'kovuthecat/claude-workflow' });
  poserCacheVersion(repo, { version: '0.38.1', lu: Date.now() });
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  return /Workflow vendoré v0\.9\.0, source v0\.38\.1/.test(s)
    ? null : `signal de retard absent, reçu: ${s || '(vide)'}`;
});

cas('sessionstart-contexte : version à jour (cache) → muet', () => {
  const repo = creerDepot();
  poserManifeste(repo, { version: '0.38.1', source: 'kovuthecat/claude-workflow' });
  poserCacheVersion(repo, { version: '0.38.1', lu: Date.now() });
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  return /Workflow vendoré/.test(s) ? `signal présent à tort (à jour): ${s}` : null;
});

cas('sessionstart-contexte : dépôt non vendoré (pas de manifeste) → muet', () => {
  const repo = creerDepot();
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  return /Workflow vendoré/.test(s) ? `signal présent à tort (non vendoré): ${s}` : null;
});

cas('sessionstart-contexte : correctifCritiqueDepuis applicable → « avant la prochaine vague »', () => {
  const repo = creerDepot();
  poserManifeste(repo, {
    version: '0.9.0', source: 'kovuthecat/claude-workflow', correctifCritiqueDepuis: '0.20.0',
  });
  poserCacheVersion(repo, { version: '0.38.1', lu: Date.now() });
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  return /avant la prochaine vague/.test(s)
    ? null : `mention d'urgence absente, reçu: ${s || '(vide)'}`;
});

// ── sessionstart-contexte.mjs : plugin CHARGÉ contre la copie de travail, dépôt source (T3, P10/S1) ──
// Incidents du 2026-09-22/23/24 (Templates, DrumsTraining) : le plugin local installé au cache
// n'était pas rechargé après une publication, sans que rien ne le signale.
function versionPluginCharge() {
  return JSON.parse(readFileSync(join(HOOKS, '..', '.claude-plugin', 'plugin.json'), 'utf8')).version;
}

cas('sessionstart-contexte : dépôt source, plugin chargé périmé vs copie de travail → ligne', () => {
  const repo = creerDepot();
  mkdirSync(join(repo, 'plugin', '.claude-plugin'), { recursive: true });
  writeFileSync(join(repo, 'plugin', '.claude-plugin', 'plugin.json'), JSON.stringify({ version: '99.0.0' }));
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  return /Plugin chargé v[\d.]+, source v99\.0\.0/.test(s)
    ? null : `signal absent, reçu: ${s || '(vide)'}`;
});

cas('sessionstart-contexte : dépôt source, plugin chargé = copie de travail → muet', () => {
  const repo = creerDepot();
  mkdirSync(join(repo, 'plugin', '.claude-plugin'), { recursive: true });
  writeFileSync(join(repo, 'plugin', '.claude-plugin', 'plugin.json'), JSON.stringify({ version: versionPluginCharge() }));
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  return /Plugin chargé/.test(s) ? `signal présent à tort (à jour): ${s}` : null;
});

cas('sessionstart-contexte : dépôt VENDORÉ (manifest.json présent) → muet même si versions diffèrent', () => {
  const repo = creerDepot();
  mkdirSync(join(repo, 'plugin', '.claude-plugin'), { recursive: true });
  writeFileSync(join(repo, 'plugin', '.claude-plugin', 'plugin.json'), JSON.stringify({ version: '99.0.0' }));
  poserManifeste(repo, { version: '0.1.0' }); // présence seule suffit à dire « vendoré », peu importe le contenu
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  return /Plugin chargé/.test(s) ? `signal présent à tort (dépôt vendoré, pas la source): ${s}` : null;
});

cas('sessionstart-contexte : ni source ni vendoré (pas de plugin/.claude-plugin/) → muet', () => {
  const repo = creerDepot();
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  return /Plugin chargé/.test(s) ? `signal présent à tort: ${s}` : null;
});

// ── postmodelswitch-journal.mjs ──────────────────────────────────────────────
cas('postmodelswitch-journal : écrit une ligne JSONL et reste silencieux', () => {
  const repo = creerDepot();
  const s = lancerHook('postmodelswitch-journal.mjs', {
    cwd: repo,
    session_id: 'test-' + randomUUID(),
    from_model: 'claude-sonnet-5-5',
    to_model: 'claude-opus-5-5',
  });
  if (s !== '') return `attendu vide (jamais bloquant), reçu: ${s}`;
  const journal = join(repo, '.claude', 'journal-modeles.jsonl');
  if (!existsSync(journal)) return 'journal non écrit';
  const ligne = JSON.parse(readFileSync(journal, 'utf8').trim());
  if (ligne.de !== 'claude-sonnet-5-5' || ligne.vers !== 'claude-opus-5-5') {
    return `contenu inattendu: ${JSON.stringify(ligne)}`;
  }
  return null;
});

cas('postmodelswitch-journal : n’écrit rien sur un changement nul', () => {
  const repo = creerDepot();
  lancerHook('postmodelswitch-journal.mjs', {
    cwd: repo,
    from_model: 'claude-opus-5-5',
    to_model: 'claude-opus-5-5',
  });
  return existsSync(join(repo, '.claude', 'journal-modeles.jsonl'))
    ? 'journal écrit alors que le modèle n’a pas changé'
    : null;
});

cas('postmodelswitch-journal : contrat non tenu (champs absents) → rien, sans erreur', () => {
  const repo = creerDepot();
  lancerHook('postmodelswitch-journal.mjs', { cwd: repo });
  return existsSync(join(repo, '.claude', 'journal-modeles.jsonl'))
    ? 'journal écrit sans from_model/to_model'
    : null;
});

// ── posttooluse-format.mjs ───────────────────────────────────────────────────
cas('posttooluse-format : silencieux sans prettier configuré', () => {
  const repo = creerDepot();
  const fichier = join(repo, 'src.js');
  writeFileSync(fichier, 'const x=1\n');
  const s = lancerHook('posttooluse-format.mjs', { cwd: repo, tool_input: { file_path: fichier } });
  return s === '' ? null : `attendu vide (silencieux), reçu: ${s}`;
});

// ── Copie de plan (P22/S4) ───────────────────────────────────────────────────
// Un VRAI worktree frère créé par `git worktree add -b plan/P2 … origin/main`, distant = dépôt nu. Un
// dépôt ordinaire sur une branche nommée `plan/P2` ne traverserait jamais `worktreeLie`, la branche de
// code en cause : il ne prouverait rien (anti-raccourci de T6) — un seul cas en fait le témoin inverse.
function poserPlanN(repo, n, lignes) {
  mkdirSync(join(repo, 'plans', `P${n}`), { recursive: true });
  writeFileSync(
    join(repo, 'plans', `P${n}`, 'index.md'),
    `# Plan P${n} — test\n\n## Sessions\n` +
      '| Session | Tâches | Titre | Modèle | Effort | Env. | Dépend de | Zone modifiée | Statut |\n' +
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |\n' +
      lignes.join('\n') + '\n',
  );
}

// P1 (Opus) reste dans le dossier principal ; P2 (Sonnet) s'exécute dans la copie `<dépôt>-P2`.
// `amontPlan` : la copie a poussé `plan/P2` avec `-u` (sinon son amont est `origin/main`, état à la création).
function depotAvecCopieDePlan({ amontPlan = false } = {}) {
  const repo = creerDepotAvecRemote();
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe', encoding: 'utf8' });
  poserPlanN(repo, 1, ['| [S1](S1.md) | T1 | … | Opus | high | — | — | `zone-p1/` | [ ] |']);
  poserPlanN(repo, 2, ['| [S1](S1.md) | T2 | … | Sonnet | medium | — | — | `zone-p2/` | [ ] |']);
  git('add', 'plans');
  git('commit', '-q', '-m', 'plans');
  git('push', '-q', 'origin', 'main');
  const copie = join(dirname(repo), `${basename(repo)}-P2`);
  git('worktree', 'add', '-q', '-b', 'plan/P2', copie, 'origin/main');
  dossiersACommitter.push(copie);
  const gitC = (...args) => execFileSync('git', args, { cwd: copie, stdio: 'pipe', encoding: 'utf8' });
  if (amontPlan) gitC('push', '-q', '-u', 'origin', 'plan/P2');
  return { repo, copie, git, gitC };
}

const commitDeTache = (cwd, fichier, message = 'feat: tâche\n\nPlan: P2/S1/T2') => {
  mkdirSync(dirname(join(cwd, fichier)), { recursive: true });
  writeFileSync(join(cwd, fichier), `${randomUUID()}\n`);
  execFileSync('git', ['add', fichier], { cwd, stdio: 'pipe' });
  execFileSync('git', ['commit', '-q', '-m', message], { cwd, stdio: 'pipe' });
};
const stopDe = (cwd) => lancerHook('stop-contexte.mjs', { cwd, session_id: randomUUID() });
const CHEMIN_BRANCHE = /alors que l'intégration se fait sur/;

cas('copie de plan : SessionStart muet sur « branche ≠ main », dit « copie du plan P2 », fusion à la clôture', () => {
  const { copie } = depotAvecCopieDePlan({ amontPlan: true });
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: copie });
  if (CHEMIN_BRANCHE.test(s)) return `avertissement de branche présent dans la copie: ${s}`;
  return /Copie du plan P2.*plan\/P2.*clôture/.test(s) ? null : `ligne « copie du plan » absente, reçu: ${s || '(vide)'}`;
});

cas('copie de plan : témoin — dépôt ORDINAIRE sur une branche plan/P2 garde l’avertissement (pas une copie)', () => {
  const repo = creerDepotAvecRemote();
  execFileSync('git', ['checkout', '-q', '-b', 'plan/P2'], { cwd: repo, stdio: 'pipe' });
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  if (/Copie du plan/.test(s)) return `dépôt ordinaire pris pour une copie: ${s}`;
  return CHEMIN_BRANCHE.test(s) ? null : `avertissement de branche disparu hors copie: ${s || '(vide)'}`;
});

cas('copie de plan : main avance sur origin → une ligne d’information, pas d’alerte « en retard »', () => {
  const { repo, copie, git } = depotAvecCopieDePlan({ amontPlan: true });
  writeFileSync(join(repo, 'avance.md'), 'x\n');
  git('add', 'avance.md');
  git('commit', '-q', '-m', 'main avance');
  git('push', '-q', 'origin', 'main');
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: copie });
  if (/En retard de|Dépôt en retard/.test(s)) return `alerte de retard dans la copie: ${s}`;
  return /origin\/main` a avancé de 1 commit/.test(s) ? null : `information de retard absente, reçu: ${s || '(vide)'}`;
});

cas('copie de plan : amont resté origin/main (création) → pas de « retard » ni de « pull --rebase »', () => {
  const { repo, copie, git } = depotAvecCopieDePlan(); // upstream = origin/main
  writeFileSync(join(repo, 'avance.md'), 'x\n');
  git('add', 'avance.md');
  git('commit', '-q', '-m', 'main avance');
  git('push', '-q', 'origin', 'main');
  const s = lancerHook('sessionstart-contexte.mjs', { cwd: copie });
  if (/pull --rebase|Dépôt en retard|En retard de/.test(s)) return `alerte d'un dépôt ordinaire dans la copie: ${s}`;
  return /a avancé de 1 commit/.test(s) ? null : `information absente, reçu: ${s || '(vide)'}`;
});

cas('copie de plan : alerte de modèle du plan de la copie (P2 → sonnet), pas de P1 (opus)', () => {
  const { copie } = depotAvecCopieDePlan({ amontPlan: true });
  const opus = lancerHook('sessionstart-contexte.mjs', { cwd: copie, model: 'claude-opus-5-5' });
  if (!/lancée en opus, la prochaine session du plan demande sonnet\*\* \(P2\/S1/.test(opus)) return `alerte P2 absente, reçu: ${opus}`;
  const sonnet = lancerHook('sessionstart-contexte.mjs', { cwd: copie, model: 'claude-sonnet-5-5' });
  return /lancée en/.test(sonnet) ? `alerte de P1 dans la copie: ${sonnet}` : null;
});

cas('copie de plan : dossier principal → alerte de modèle du plan SANS copie (P1 → opus), jamais celui de P2', () => {
  const { repo } = depotAvecCopieDePlan({ amontPlan: true });
  const sonnet = lancerHook('sessionstart-contexte.mjs', { cwd: repo, model: 'claude-sonnet-5-5' });
  if (!/lancée en sonnet, la prochaine session du plan demande opus\*\* \(P1\/S1/.test(sonnet)) return `alerte P1 absente, reçu: ${sonnet}`;
  const opus = lancerHook('sessionstart-contexte.mjs', { cwd: repo, model: 'claude-opus-5-5' });
  return /lancée en/.test(opus) ? `alerte de P2 dans le dossier principal: ${opus}` : null;
});

cas('copie de plan : pretooluse-git accepte le commit de tâche et le push de plan/P2, refuse toujours git add -A', () => {
  const { copie } = depotAvecCopieDePlan({ amontPlan: true });
  const bash = (command) => lancerHook('pretooluse-git.mjs', { cwd: copie, tool_name: 'Bash', tool_input: { command } });
  const commit = bash('git add zone-p2/c.txt && git commit -m "feat: x\n\nPlan: P2/S1/T2"');
  if (commit !== '') return `commit de tâche refusé dans la copie: ${commit}`;
  const push = bash('git push origin plan/P2');
  if (push !== '') return `push de plan/P2 refusé: ${push}`;
  return estRefus(bash('git add -A')) ? null : 'git add -A accepté dans la copie';
});

cas('copie de plan : Stop bloque un commit non poussé en nommant plan/P2, muet une fois la branche poussée', () => {
  const { copie, gitC } = depotAvecCopieDePlan({ amontPlan: true });
  commitDeTache(copie, 'zone-p2/a.txt');
  const avant = stopDe(copie);
  if (!estBloque(avant) || !/origin\/plan\/P2/.test(avant) || !/git push origin plan\/P2/.test(avant)) {
    return `blocage nommant la branche attendu, reçu: ${avant || '(vide)'}`;
  }
  gitC('push', '-q', 'origin', 'plan/P2');
  const apres = stopDe(copie);
  return apres === '' ? null : `Stop non muet après le push: ${apres}`;
});

cas('copie de plan : amont resté origin/main — jamais le faux « remote injoignable », bloque « non poussée » puis se tait', () => {
  const { copie, gitC } = depotAvecCopieDePlan(); // branche jamais poussée, amont = origin/main
  commitDeTache(copie, 'zone-p2/a.txt');
  const avant = stopDe(copie);
  if (/injoignable/.test(avant)) return `faux message d'un remote injoignable: ${avant}`;
  if (!estBloque(avant) || !/plan\/P2/.test(avant)) return `blocage « branche plan/P2 non poussée » attendu, reçu: ${avant || '(vide)'}`;
  gitC('push', '-q', 'origin', 'plan/P2'); // sans -u : l'amont configuré reste origin/main
  const apres = stopDe(copie);
  if (/injoignable/.test(apres)) return `faux message après push: ${apres}`;
  return apres === '' ? null : `Stop non muet après push de la branche: ${apres}`;
});

cas('copie de plan : Stop — un dossier principal sale ne compte pas dans la copie (règle « code sans suivi »)', () => {
  const { repo, copie } = depotAvecCopieDePlan({ amontPlan: true });
  writeFileSync(join(repo, 'src.js'), 'x\n');
  execFileSync('git', ['add', 'src.js'], { cwd: repo, stdio: 'pipe' });
  const s = stopDe(copie);
  return s === '' ? null : `fichiers du dossier principal comptés dans la copie: ${s}`;
});

cas('copie de plan : revuesManquantes ne lit que les commits de la copie, et sa fiche d’échec y est écrite', () => {
  const { repo, copie, gitC } = depotAvecCopieDePlan({ amontPlan: true });
  const depuis = gitC('rev-parse', 'HEAD').trim();
  commitDeTache(copie, 'zone-p2/a.js');
  // Un commit de code du dossier principal (autre plan) n'est pas de la branche de la copie.
  commitDeTache(repo, 'zone-p1/b.js', 'feat: autre\n\nPlan: P1/S1/T1');
  const manquantes = revuesManquantes(copie, depuis);
  if (manquantes.join(',') !== 'P2/S1') return `attendu seulement P2/S1, reçu: ${manquantes.join(', ') || '(aucune)'}`;
  mkdirSync(join(copie, 'plans', 'P2'), { recursive: true });
  writeFileSync(join(copie, 'plans', 'P2', 'S1.echec.md'), '# échec\n');
  const apres = revuesManquantes(copie, depuis);
  return apres.length === 0 ? null : `fiche d'échec de la copie ignorée (lue dans le principal ?): ${apres.join(', ')}`;
});

cas('copie de plan : postmodelswitch-journal écrit dans la copie, pas dans le dossier principal', () => {
  const { repo, copie } = depotAvecCopieDePlan({ amontPlan: true });
  lancerHook('postmodelswitch-journal.mjs', {
    cwd: copie, session_id: 'test-' + randomUUID(), from_model: 'claude-sonnet-5-5', to_model: 'claude-opus-5-5',
  });
  if (!existsSync(join(copie, '.claude', 'journal-modeles.jsonl'))) return 'journal absent de la copie';
  return existsSync(join(repo, '.claude', 'journal-modeles.jsonl')) ? 'journal écrit dans le dossier principal' : null;
});

// ── Copie de plan : signalements et voie express côté dossier principal (P22/S4/T7) ──
cas('copie de plan : voie express refusée sur un fichier de la zone d’un plan en copie (index lu sur la branche)', () => {
  const { repo, copie, gitC } = depotAvecCopieDePlan({ amontPlan: true });
  // La session S2 et sa zone n'existent QUE sur la branche du plan : le disque du principal ne les connaît pas.
  const index = join(copie, 'plans', 'P2', 'index.md');
  writeFileSync(index, readFileSync(index, 'utf8') + '| [S2](S2.md) | T3 | … | Sonnet | medium | — | — | `zone-p2b/` | [ ] |\n');
  gitC('add', 'plans/P2/index.md');
  gitC('commit', '-q', '-m', 'plan(P2): S2');
  mkdirSync(join(repo, 'zone-p2b'), { recursive: true });
  mkdirSync(join(repo, 'ailleurs'), { recursive: true });
  writeFileSync(join(repo, 'zone-p2b', 'a.txt'), 'x\n');
  writeFileSync(join(repo, 'ailleurs', 'b.txt'), 'x\n');
  const bash = (command) => lancerHook('pretooluse-git.mjs', { cwd: repo, tool_name: 'Bash', tool_input: { command } });
  const dedans = bash('git add zone-p2b/a.txt && git commit -m "fix: x\n\nExpress : cause"');
  if (!estRefus(dedans) || !/zone d'un plan ouvert/.test(dedans)) return `refus de zone attendu, reçu: ${dedans || '(vide)'}`;
  const dehors = bash('git add ailleurs/b.txt && git commit -m "fix: y\n\nExpress : cause"');
  return dehors === '' ? null : `voie express refusée hors de toute zone: ${dehors}`;
});

cas('copie de plan : le dossier principal signale la copie vivante, puis « à retirer » une fois Clos poussé sur main', () => {
  const { repo, copie, gitC } = depotAvecCopieDePlan({ amontPlan: true });
  const vivante = lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  if (!new RegExp(`P2 s'exécute dans .*${basename(copie)}`).test(vivante)) return `signalement de la copie absent, reçu: ${vivante}`;
  if (/à retirer/.test(vivante)) return `« à retirer » signalé avant la clôture: ${vivante}`;
  // Clôture : Clos sur la branche, puis un même commit poussé vers plan/P2 ET main.
  const index = join(copie, 'plans', 'P2', 'index.md');
  writeFileSync(index, readFileSync(index, 'utf8').replace(/# Plan P2 — test\r?\n/, '$&\nClos : 2026-12-09\n'));
  gitC('add', 'plans/P2/index.md');
  gitC('commit', '-q', '-m', 'cloture(P2)');
  gitC('push', '-q', 'origin', 'plan/P2:main', 'plan/P2:plan/P2');
  const close = lancerHook('sessionstart-contexte.mjs', { cwd: repo });
  if (!/Copie de P2 à retirer.*--retirer-copies/.test(close)) return `« à retirer » absent, reçu: ${close}`;
  // Le dossier de la copie ne se signale pas à lui-même.
  const dedans = lancerHook('sessionstart-contexte.mjs', { cwd: copie });
  return /à retirer|s'exécute dans/.test(dedans) ? `signalement dans la copie elle-même: ${dedans}` : null;
});

// ── Nettoyage et verdict ─────────────────────────────────────────────────────
for (const d of dossiersACommitter) {
  try { rmSync(d, { recursive: true, force: true }); } catch { /* best-effort */ }
}

if (echecs > 0) {
  console.log(`\n${echecs} cas en échec.`);
  process.exit(1);
}
console.log('\nTous les cas sont OK.');
process.exit(0);
