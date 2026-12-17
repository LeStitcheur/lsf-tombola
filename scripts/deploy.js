// npm run deploy -- "message" : tests, commit, push, puis suivi de la mise en ligne par Vercel.
import { spawnSync } from 'node:child_process';

const BRANCH = 'main';
const START_LIMIT = 60_000; // délai pour que Vercel prenne le relais
const BUILD_LIMIT = 300_000;

function run(command, args, { show = false } = {}) {
  const { status, stdout } = spawnSync(command, args, { encoding: 'utf8', stdio: show ? 'inherit' : 'pipe' });
  return { ok: status === 0, out: (stdout ?? '').trim() };
}
function stop(message) {
  console.error(`\n✖ ${message}`);
  process.exit(1);
}
const must = (message, command, args) => run(command, args, { show: true }).ok || stop(message);
const step = (message) => console.log(`\n→ ${message}`);

if (run('git', ['branch', '--show-current']).out !== BRANCH) stop(`Placez-vous sur la branche ${BRANCH} pour déployer.`);

step('Tests');
must('Les tests échouent : rien n’a été envoyé.', process.execPath, ['--test', '--test-reporter=dot', 'tests/api.test.js']);

if (run('git', ['status', '--porcelain']).out) {
  step('Enregistrement des modifications');
  const message = process.argv.slice(2).join(' ') || `Mise à jour du ${new Date().toLocaleString('fr-FR')}`;
  must('Impossible de préparer les fichiers.', 'git', ['add', '--all']);
  must('Le commit a échoué.', 'git', ['commit', '--message', message]);
}

step('Envoi sur GitHub');
must('Le push a échoué. Si GitHub a des commits plus récents, lancez « git pull --rebase ».', 'git', ['push', 'origin', BRANCH]);

// Vercel publie l'avancement sur le commit GitHub : on le lit avec l'outil gh.
const commit = run('git', ['rev-parse', 'HEAD']).out;
const readStatus = () => {
  const { ok, out } = run('gh', ['api', `repos/{owner}/{repo}/commits/${commit}/status`]);
  return ok ? JSON.parse(out).statuses.find((s) => /vercel/i.test(s.context)) ?? null : undefined;
};

step('Mise en ligne par Vercel');
const started = Date.now();
for (;;) {
  const status = readStatus();
  const elapsed = Date.now() - started;
  if (status === undefined) {
    console.log('Code envoyé. Suivi indisponible (outil gh absent ou déconnecté) : voyez https://vercel.com/dashboard');
    break;
  }
  if (status?.state === 'success') {
    console.log(`✔ Site en ligne. Détails : ${status.target_url}`);
    break;
  }
  if (status && status.state !== 'pending') stop(`Vercel a refusé la mise en ligne : ${status.target_url}`);
  if (!status && elapsed > START_LIMIT) stop('Code envoyé, mais Vercel ne réagit pas. Le dépôt est-il relié au projet Vercel ?');
  if (elapsed > BUILD_LIMIT) stop(`Vercel n’a pas terminé après 5 minutes : ${status.target_url}`);
  await new Promise((done) => setTimeout(done, 4000));
}
