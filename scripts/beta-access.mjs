#!/usr/bin/env node
// Gerencia os convites individuais do beta. NÃO grava nada em disco e NÃO fala com serviço nenhum: só imprime no terminal.
//   node scripts/beta-access.mjs secret                          gera o segredo de assinatura (BETA_ACCESS_SECRET)
//   node scripts/beta-access.mjs invite <id> [--expires DATA]    cadastra um convite NOVO (recusa id que já existe)
//   node scripts/beta-access.mjs renew <id> [--expires DATA | --no-expires]
//                                                                renova um convite que JÁ existe (nova credencial; a antiga e as sessões dele deixam de valer)
//   node scripts/beta-access.mjs revoke <id>                     remove um convite que existe
//   node scripts/beta-access.mjs check                           valida a configuração do ambiente (sem mostrar segredos)
// invite, renew e revoke LEEM a lista atual de BETA_ACCESS_INVITES do ambiente, a validam por inteiro, preservam os demais convites
// byte a byte e imprimem a LISTA COMPLETA NOVA: troca-se o valor da variável de uma só vez (atualização atômica do ponto de vista do servidor).
// DATA = data e hora COM fuso explícito, ex.: 2027-01-31T23:59:59-03:00 ou 2027-02-01T02:59:59Z. Data sem hora/fuso é recusada (ambígua).
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { parseAccessEnv, parseExpiry, parseInvites } from '../src/services/access/config.js';
import { createInvite, ID_RE } from '../src/services/access/invites.js';

const USAGE = `Uso:
  node scripts/beta-access.mjs secret
  node scripts/beta-access.mjs invite <id> [--expires DATA]      (id novo; lê BETA_ACCESS_INVITES do ambiente, se houver)
  node scripts/beta-access.mjs renew <id> [--expires DATA | --no-expires]   (id existente)
  node scripts/beta-access.mjs revoke <id>                       (id existente)
  node scripts/beta-access.mjs check                             (lê as variáveis BETA_* do ambiente)
  DATA = data e hora com fuso, ex.: 2027-01-31T23:59:59-03:00 ou 2027-02-01T02:59:59Z (data sem hora é recusada)`;

const fmtBrasilia = (ms) => new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', hour12: false });
const canonicalUtc = (ms) => new Date(ms).toISOString().replace(/\.000Z$/, 'Z');
const describeExpiry = (ms) => `${canonicalUtc(ms)} (UTC) = ${fmtBrasilia(ms)} em Brasília (UTC−03:00)`;

/** Argumentos estritos: um id, só as opções permitidas, cada uma com o valor que exige. Qualquer coisa fora disso é erro. */
function parseArgs(rest, { withValue = [], flags = [] }) {
  const positional = [];
  const options = {};
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (withValue.includes(arg)) {
      const value = rest[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`${arg} exige um valor`);
      if (arg in options) throw new Error(`${arg} informado mais de uma vez`);
      options[arg] = value;
      i += 1;
    } else if (flags.includes(arg)) {
      if (arg in options) throw new Error(`${arg} informado mais de uma vez`);
      options[arg] = true;
    } else if (arg.startsWith('--')) throw new Error(`opção desconhecida: ${arg}`);
    else positional.push(arg);
  }
  if (positional.length !== 1) throw new Error('informe exatamente um id de convite');
  if (!ID_RE.test(positional[0])) throw new Error('id inválido: use 2 a 24 caracteres [a-z0-9_-], começando por letra ou número');
  return { id: positional[0], options };
}

/** Lê e valida por inteiro a lista atual do ambiente. `required` = recusa lista ausente. Devolve as entradas ORIGINAIS (preservadas como vieram). */
function readCurrentList(env, { required }) {
  const raw = env.BETA_ACCESS_INVITES;
  if (raw === undefined || String(raw).trim() === '') {
    if (required) throw new Error('BETA_ACCESS_INVITES ausente no ambiente: sem a lista atual não dá para saber o que já existe');
    return { entries: [], note: 'BETA_ACCESS_INVITES não está definida: tratando como lista vazia (primeiro convite).' };
  }
  const checked = parseInvites(String(raw));
  if (checked.error) throw new Error(`a lista atual em BETA_ACCESS_INVITES é inválida (${checked.error}); corrija antes de alterar convites`);
  return { entries: JSON.parse(String(raw)), note: null };
}

function parseOperatorExpiry(text, now) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error('--expires com data sem hora é ambíguo: informe data e hora com fuso, ex.: 2027-01-31T23:59:59-03:00 (vale até esse instante) ou ...Z');
  const parsed = parseExpiry(text);
  if (!parsed) throw new Error('--expires inválido: use data e hora com fuso explícito (AAAA-MM-DDTHH:MM:SS-03:00 ou ...Z), em data real do calendário');
  if (parsed.ms <= now) throw new Error(`--expires está no passado (${describeExpiry(parsed.ms)})`);
  return parsed.ms;
}

function ensureValid(entries) {
  const result = parseInvites(JSON.stringify(entries));
  if (result.error) throw new Error(`a nova lista ficaria inválida (${result.error}); nada foi alterado`);
}

export async function run(argv, { env = process.env, out = (s) => process.stdout.write(`${s}\n`), err = (s) => process.stderr.write(`${s}\n`), random = randomBytes, now = Date.now } = {}) {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === 'secret') {
      if (rest.length) throw new Error('secret não aceita argumentos');
      out(random(48).toString('base64url'));
      return 0;
    }
    if (cmd === 'invite' || cmd === 'renew') {
      const renew = cmd === 'renew';
      const { id, options } = parseArgs(rest, { withValue: ['--expires'], flags: renew ? ['--no-expires'] : [] });
      if (options['--no-expires'] && options['--expires']) throw new Error('use --expires OU --no-expires, não os dois');
      const expiresMs = options['--expires'] ? parseOperatorExpiry(options['--expires'], now()) : null;
      const { entries, note } = readCurrentList(env, { required: renew });
      const index = entries.findIndex((item) => item?.id === id);
      if (!renew && index >= 0) throw new Error(`o convite "${id}" já existe: para trocar a credencial use "renew ${id}"; para remover use "revoke ${id}". Nada foi alterado`);
      if (renew && index < 0) throw new Error(`o convite "${id}" não existe na lista: para cadastrar use "invite ${id}". Nada foi alterado`);

      const previous = renew ? entries[index] : null;
      let expiry = expiresMs; // instante efetivo (ms) ou null
      if (renew && !options['--expires'] && !options['--no-expires'] && previous.expires) expiry = parseExpiry(previous.expires).ms; // renovar mantém a validade
      const { credential, entry } = await createInvite({ id, expires: expiry === null ? null : canonicalUtc(expiry), random });
      const next = renew ? entries.map((item, i) => (i === index ? entry : item)) : [...entries, entry];
      ensureValid(next);

      if (note) out(note);
      out(`${renew ? 'Renovando' : 'Cadastrando'} o convite "${id}".`);
      out(expiry === null ? 'Validade: sem data de expiração.' : `Validade: expira em ${describeExpiry(expiry)}.`);
      if (renew && previous.disabled) out('ATENÇÃO: o convite estava desativado e passa a ficar ATIVO com a credencial nova.');
      if (renew) out('A credencial anterior e as sessões abertas com ela deixam de valer assim que o servidor subir com a lista nova.');
      out('Credencial (entregue por canal privado; NÃO será mostrada de novo):');
      out(credential);
      out('');
      out(`Lista COMPLETA nova para BETA_ACCESS_INVITES (${next.length} convite(s): ${next.map((i) => i.id).join(', ')}). Substitua o valor da variável de uma só vez; guarda só verificadores, nunca credenciais:`);
      out(JSON.stringify(next));
      return 0;
    }
    if (cmd === 'revoke') {
      const { id } = parseArgs(rest, {});
      const { entries } = readCurrentList(env, { required: true });
      if (!entries.some((item) => item?.id === id)) throw new Error(`o convite "${id}" não existe na lista. Nada foi alterado`);
      const next = entries.filter((item) => item?.id !== id);
      ensureValid(next);
      out(`Revogando o convite "${id}": ele e as sessões dele deixam de valer assim que o servidor subir com a lista nova. Os outros ${next.length} convite(s) ficam como estão.`);
      out(`Lista COMPLETA nova para BETA_ACCESS_INVITES (${next.length} convite(s): ${next.map((i) => i.id).join(', ') || 'nenhum'}). Substitua o valor da variável de uma só vez:`);
      out(JSON.stringify(next));
      return 0;
    }
    if (cmd === 'check') {
      if (rest.length) throw new Error('check não aceita argumentos');
      const state = parseAccessEnv(env);
      if (!state.ok) {
        err(`INVÁLIDA: ${state.reason}`);
        return 1;
      }
      const all = [...state.config.invites.values()];
      const label = (i) => `${i.id}${i.disabled ? ' (desativado)' : ''}${i.expiresMs !== null ? ` (expira ${canonicalUtc(i.expiresMs)}${i.expiresMs <= now() ? ' — JÁ VENCIDO' : ''})` : ''}`;
      out(`OK: ${all.filter((i) => !i.disabled && (i.expiresMs === null || i.expiresMs > now())).length} convite(s) ativo(s) de ${all.length}; ids: ${all.map(label).join(', ') || '(nenhum)'}`);
      const { limits, trust } = state.config;
      out(`Sessão: ${state.config.ttlSec / 3600} h · cookie Secure: ${state.config.secureCookie ? 'sim' : 'NÃO (só para teste local)'}`);
      out(`Login: ${limits.originPerMinute}/min por origem (rajada ${limits.originBurst}) · ${limits.globalPerMinute}/min global (rajada ${limits.globalBurst}) · origem: ${trust ? `X-Forwarded-For confiável (${trust.hops} salto(s), ${trust.ranges} faixa(s))` : 'endereço do socket (X-Forwarded-For ignorado)'}`);
      for (const warning of state.config.warnings) out(`ATENÇÃO: ${warning}`);
      return 0;
    }
    err(USAGE);
    return 1;
  } catch (e) {
    err(`Erro: ${e.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await run(process.argv.slice(2));
}
