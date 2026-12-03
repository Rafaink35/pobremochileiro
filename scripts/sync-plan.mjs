#!/usr/bin/env node
// Planejador do workflow `sync-national-data.yml`. Decide, SEM acessar rede, segredos ou Supabase, se a sincronização roda,
// se ela GRAVA e para quais UFs. O workflow só chama `sync.mjs` com o que sai daqui.
//
// Entradas (todas por variável de ambiente; nada é interpolado no shell):
//   EVENT_NAME             schedule | workflow_dispatch
//   INPUT_UF               UFs do OSM separadas por vírgula (vazio = região Sul)
//   INPUT_DRY_RUN          'true' (padrão) | 'false' (pede gravação)
//   SYNC_SCHEDULE_ENABLED  variável do repositório: o agendamento só roda com 'true'
//   SYNC_WRITE_ENABLED     variável do repositório: GRAVAR só é possível com 'true'
//
// Regras (fail-closed):
//   * Padrão = teste sem gravar (--dry-run).
//   * Agendamento sem SYNC_SCHEDULE_ENABLED=true: não roda.
//   * Gravação exige SYNC_WRITE_ENABLED=true E, no disparo manual, INPUT_DRY_RUN=false. No agendamento, grava só com SYNC_WRITE_ENABLED=true.
//   * Pedir gravação sem SYNC_WRITE_ENABLED=true é ERRO (não rebaixa em silêncio para teste).
//   * UF inválida ou valor estranho em qualquer entrada: erro, sem eco do valor recebido.
// Saída (stdout, formato do $GITHUB_OUTPUT): run, dry_run, uf, region. Só valores validados, nunca texto vindo da entrada.
import { pathToFileURL } from 'node:url';
import { ALL_UFS } from '../src/services/datalayer/sources/osm.js';

const EVENTS = new Set(['schedule', 'workflow_dispatch']);
const isTrue = (v) => String(v ?? '').trim() === 'true';

/** UFs válidas (maiúsculas, sem repetição, só as 27 conhecidas) ou { error }. Vazio = região Sul. */
export function parseUfs(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return { ufs: [] };
  if (text.length > 80 || !/^[A-Za-z]{2}(\s*,\s*[A-Za-z]{2})*$/.test(text)) return { error: 'INPUT_UF inválido: use siglas separadas por vírgula (ex.: SC,PR)' };
  const ufs = [...new Set(text.split(',').map((s) => s.trim().toUpperCase()))];
  if (!ufs.every((u) => ALL_UFS.includes(u))) return { error: 'INPUT_UF contém sigla de UF desconhecida' };
  return { ufs };
}

export function planSync(env = {}) {
  const event = String(env.EVENT_NAME ?? '').trim();
  const deny = (reason, extra = {}) => ({ ok: true, run: false, dryRun: true, uf: '', region: '', reason, ...extra });
  if (!EVENTS.has(event)) return { ok: false, run: false, dryRun: true, uf: '', region: '', reason: 'EVENT_NAME inválido', exitCode: 2 };

  const parsed = parseUfs(env.INPUT_UF);
  if (parsed.error) return { ok: false, run: false, dryRun: true, uf: '', region: '', reason: parsed.error, exitCode: 2 };
  const scope = parsed.ufs.length ? { uf: parsed.ufs.join(','), region: '' } : { uf: '', region: 'Sul' };

  const writeEnabled = isTrue(env.SYNC_WRITE_ENABLED);
  if (event === 'schedule') {
    if (!isTrue(env.SYNC_SCHEDULE_ENABLED)) return deny('agendamento desabilitado (SYNC_SCHEDULE_ENABLED diferente de true)');
    return { ok: true, run: true, dryRun: !writeEnabled, ...scope, reason: writeEnabled ? 'agendado, com gravação habilitada' : 'agendado, somente teste (SYNC_WRITE_ENABLED diferente de true)' };
  }

  // Disparo manual: o padrão é teste.
  const askedDry = String(env.INPUT_DRY_RUN ?? '').trim();
  if (askedDry !== '' && askedDry !== 'true' && askedDry !== 'false') return { ok: false, run: false, dryRun: true, uf: '', region: '', reason: 'INPUT_DRY_RUN inválido: use true ou false', exitCode: 2 };
  const wantsWrite = askedDry === 'false';
  if (wantsWrite && !writeEnabled) return { ok: false, run: false, dryRun: true, uf: '', region: '', reason: 'gravação pedida, mas SYNC_WRITE_ENABLED não é true: nada foi executado', exitCode: 1 };
  return { ok: true, run: true, dryRun: !wantsWrite, ...scope, reason: wantsWrite ? 'manual, com gravação' : 'manual, somente teste' };
}

export function formatOutput(plan) {
  return [`run=${plan.run}`, `dry_run=${plan.dryRun}`, `uf=${plan.uf}`, `region=${plan.region}`].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const plan = planSync(process.env);
  process.stdout.write(`${formatOutput(plan)}\n`);
  console.error(`sync-plan: ${plan.reason}${plan.run ? ` | gravação: ${plan.dryRun ? 'NÃO' : 'SIM'} | escopo: ${plan.uf || `região ${plan.region}`}` : ''}`);
  process.exit(plan.ok ? 0 : plan.exitCode ?? 2);
}
