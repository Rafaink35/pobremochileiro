// Bilhete de destino (E6.2.4.1, etapa 2): HMAC-SHA256, 24 h, versão, serialização canônica, adulteração, expiração e segredo ausente.
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MIN_SECRET_LENGTH, TICKET_TTL_MS, hasUsableSecret, issueTicket, normalizeClaims, verifyTicket } from '../destinationTicket.js';

// Segredo FICTÍCIO só para estes testes (nunca é um segredo de produção).
const SECRET = 'segredo-de-teste-apenas-para-unidade-0123456789';
const OTHER = 'outro-segredo-de-teste-apenas-0123456789abcdef';
const NOW = Date.UTC(2026, 10, 29, 12, 0, 0);
const CLAIMS = { id: 'relation/297473', lat: -25.5478, lon: -54.5882, countryCode: 'BR', radiusM: 17000 };
const b64 = (s) => Buffer.from(s).toString('base64url');
const decode = (t) => Buffer.from(t.split('.')[1], 'base64url').toString('utf8');
const resign = (payload, secret = SECRET) => `v1.${b64(payload)}.${createHmac('sha256', secret).update(payload).digest('base64url')}`;

describe('emissão', () => {
  it('emite v1 com payload canônico e assinatura HMAC-SHA256', () => {
    const t = issueTicket(CLAIMS, SECRET, NOW);
    expect(t.split('.')).toHaveLength(3);
    expect(t.startsWith('v1.')).toBe(true);
    expect(decode(t)).toBe(`v1|relation/297473|-25.5478|-54.5882|BR|17000|${NOW + TICKET_TTL_MS}`);
    const sig = createHmac('sha256', SECRET).update(decode(t)).digest('base64url');
    expect(t.split('.')[2]).toBe(sig);
  });
  it('validade de 24 horas', () => expect(TICKET_TTL_MS).toBe(86_400_000));
  it('o bilhete nunca contém o segredo', () => {
    const t = issueTicket(CLAIMS, SECRET, NOW);
    expect(t).not.toContain(SECRET);
    expect(decode(t)).not.toContain(SECRET);
    expect(Buffer.from(t.split('.')[1], 'base64url').toString()).not.toContain('segredo');
  });
  it('país ausente é válido e fica explícito no payload (destino sem país conhecido)', () => {
    const t = issueTicket({ ...CLAIMS, countryCode: null }, SECRET, NOW);
    expect(decode(t)).toContain('|-|');
    expect(verifyTicket(t, SECRET, { now: NOW }).claims.countryCode).toBeNull();
  });
  it('é determinístico para as mesmas afirmações e instante', () => expect(issueTicket(CLAIMS, SECRET, NOW)).toBe(issueTicket({ ...CLAIMS }, SECRET, NOW)));
  it('coordenadas são assinadas EXATAS (sem arredondar): uma diferença mínima gera outro bilhete', () => {
    expect(issueTicket({ ...CLAIMS, lat: -25.54780004 }, SECRET, NOW)).not.toBe(issueTicket(CLAIMS, SECRET, NOW));
    expect(decode(issueTicket({ ...CLAIMS, lat: -25.54780004 }, SECRET, NOW))).toContain('|-25.54780004|');
    expect(issueTicket({ ...CLAIMS, lat: '-25.5478' }, SECRET, NOW)).toBe(issueTicket(CLAIMS, SECRET, NOW)); // mesmo número, mesmo bilhete
  });
});

describe('segredo ausente ou fraco: modo seguro (nada é emitido nem aceito)', () => {
  for (const s of [undefined, null, '', 'curto', 'x'.repeat(MIN_SECRET_LENGTH - 1), 123, {}]) {
    it(`segredo ${JSON.stringify(s) ?? 'undefined'} não emite`, () => {
      expect(hasUsableSecret(s)).toBe(false);
      expect(issueTicket(CLAIMS, s, NOW)).toBeNull();
      expect(verifyTicket(issueTicket(CLAIMS, SECRET, NOW), s, { now: NOW })).toEqual({ ok: false, reason: 'no_secret' });
    });
  }
  it('segredo com 32 caracteres é suficiente', () => expect(hasUsableSecret('s'.repeat(MIN_SECRET_LENGTH))).toBe(true));
});

describe('verificação', () => {
  const t = issueTicket(CLAIMS, SECRET, NOW);
  it('aceita um bilhete válido e devolve as afirmações assinadas', () => {
    const v = verifyTicket(t, SECRET, { now: NOW + 1000 });
    expect(v).toMatchObject({ ok: true, claims: { id: 'relation/297473', lat: -25.5478, lon: -54.5882, countryCode: 'BR', radiusM: 17000 } });
  });
  it('confere id e coordenadas informados pelo cliente', () => {
    expect(verifyTicket(t, SECRET, { now: NOW, expected: { id: 'relation/297473', lat: '-25.5478', lon: '-54.5882' } }).ok).toBe(true);
    expect(verifyTicket(t, SECRET, { now: NOW, expected: { id: 'relation/1' } })).toEqual({ ok: false, reason: 'mismatch' });
    expect(verifyTicket(t, SECRET, { now: NOW, expected: { lat: '-25.6', lon: '-54.5882' } })).toEqual({ ok: false, reason: 'mismatch' });
    expect(verifyTicket(t, SECRET, { now: NOW, expected: { lat: 'x', lon: '-54.5882' } })).toEqual({ ok: false, reason: 'mismatch' });
  });
  it('expira em 24 h (vale até o instante, não depois)', () => {
    expect(verifyTicket(t, SECRET, { now: NOW + TICKET_TTL_MS - 1 }).ok).toBe(true);
    expect(verifyTicket(t, SECRET, { now: NOW + TICKET_TTL_MS })).toEqual({ ok: false, reason: 'expired' });
    expect(verifyTicket(t, SECRET, { now: NOW + TICKET_TTL_MS + 1 })).toEqual({ ok: false, reason: 'expired' });
  });
  it('rejeita bilhete com validade além de 24 h (assinado, mas fora da regra)', () => {
    const long = resign(`v1|relation/297473|-25.5478|-54.5882|BR|17000|${NOW + TICKET_TTL_MS + 60_000}`);
    expect(verifyTicket(long, SECRET, { now: NOW })).toEqual({ ok: false, reason: 'expired' });
  });
  it('assinatura de outro segredo é rejeitada', () => expect(verifyTicket(issueTicket(CLAIMS, OTHER, NOW), SECRET, { now: NOW })).toEqual({ ok: false, reason: 'signature' }));
  it('trocar o país no payload invalida a assinatura (adulteração de cc)', () => {
    const forged = `v1.${b64(decode(t).replace('|BR|', '|PY|'))}.${t.split('.')[2]}`;
    expect(verifyTicket(forged, SECRET, { now: NOW })).toEqual({ ok: false, reason: 'signature' });
  });
  it('trocar o identificador, as coordenadas ou o raio invalida a assinatura', () => {
    for (const [a, b] of [['relation/297473', 'relation/1'], ['-25.5478', '-25.5'], ['|17000|', '|25000|']]) {
      const forged = `v1.${b64(decode(t).replace(a, b))}.${t.split('.')[2]}`;
      expect(verifyTicket(forged, SECRET, { now: NOW })).toEqual({ ok: false, reason: 'signature' });
    }
  });
  it('assinatura adulterada ou truncada é rejeitada', () => {
    const [v, p, s] = t.split('.');
    expect(verifyTicket(`${v}.${p}.${s.slice(0, -2)}AA`, SECRET, { now: NOW }).ok).toBe(false);
    expect(verifyTicket(`${v}.${p}.${s.slice(0, -4)}`, SECRET, { now: NOW }).ok).toBe(false);
    expect(verifyTicket(`${v}.${p}.`, SECRET, { now: NOW }).ok).toBe(false);
  });
  it('versão desconhecida e formatos malformados são rejeitados sem lançar', () => {
    expect(verifyTicket(t.replace(/^v1/, 'v2'), SECRET, { now: NOW })).toEqual({ ok: false, reason: 'version' });
    for (const bad of [undefined, null, '', 'abc', 'v1.abc', 'v1..', 'v1.a.b.c', 5, {}, 'v1.%%%.%%%', 'x'.repeat(500)]) expect(verifyTicket(bad, SECRET, { now: NOW }).ok).toBe(false);
  });
  it('payload assinado mas com formato fora do canônico é rejeitado', () => {
    for (const p of [
      `v1|relation/297473|-25.5478|-54.5882|BR|17000`, // faltam campos
      `v1|relation/297473|-25.5478|-54.5882|BR|17000|${NOW + 1000}|extra`,
      `v1|relation/297473|-25.54780|-54.5882|BR|17000|${NOW + 1000}`, // coordenada com zero à direita: fora da forma canônica
      `v1|relation/297473|-2.55478e1|-54.5882|BR|17000|${NOW + 1000}`, // notação diferente do mesmo número
      `v1|relation/297473|+25.5478|-54.5882|BR|17000|${NOW + 1000}`,
      `v1|relation/297473|-25.5478|-54.5882|br|17000|${NOW + 1000}`, // país em minúsculas
      `v1|relation/297473|-25.5478|-54.5882|BRA|17000|${NOW + 1000}`,
      `v1|Foz do Iguaçu|-25.5478|-54.5882|BR|17000|${NOW + 1000}`, // identificador que não é OSM
      `v1|relation/297473|-25.5478|-54.5882|BR|90000|${NOW + 1000}`, // raio fora de 2–25 km
      `v1|relation/297473|-95.00000|-54.5882|BR|17000|${NOW + 1000}`, // latitude inválida
      `v1|relation/297473|-25.5478|-54.5882|BR|17000|abc`,
    ]) expect(verifyTicket(resign(p), SECRET, { now: NOW }).ok, p).toBe(false);
  });
});

describe('coordenadas: exatas, inclusive negativas próximas de zero (B1/B2)', () => {
  it('ida e volta de coordenadas minúsculas e negativas (antes: emitia e depois recusava)', () => {
    for (const [lat, lon] of [[-0.000001, -0.000001], [-0.0000049, 10], [0.000004, -0.000004], [1e-7, -1e-7], [-0, 0], [0, -0], [-25.5477934, -54.5881966]]) {
      const t = issueTicket({ ...CLAIMS, lat, lon }, SECRET, NOW);
      expect(t, `${lat},${lon}`).toBeTruthy();
      expect(verifyTicket(t, SECRET, { now: NOW, expected: { lat, lon } }).ok, `${lat},${lon}`).toBe(true);
    }
  });
  it('-0 e 0 são o mesmo valor (um único texto canônico)', () => {
    expect(decode(issueTicket({ ...CLAIMS, lat: -0, lon: 0 }, SECRET, NOW))).toContain('|0|0|');
  });
  it('as coordenadas devolvidas são exatamente as assinadas', () => {
    const t = issueTicket({ ...CLAIMS, lat: -25.5477934, lon: -54.5881966 }, SECRET, NOW);
    expect(verifyTicket(t, SECRET, { now: NOW }).claims).toMatchObject({ lat: -25.5477934, lon: -54.5881966 });
  });
  it('NÃO aceita coordenada diferente só porque a diferença some no arredondamento', () => {
    const t = issueTicket({ ...CLAIMS, lat: -25.5477934, lon: -54.5881966 }, SECRET, NOW);
    for (const d of [1e-12, 1e-9, 1e-7, 1e-6, 4e-6, 6e-6, 1e-5]) {
      expect(verifyTicket(t, SECRET, { now: NOW, expected: { lat: -25.5477934 + d, lon: -54.5881966 } }), `lat+${d}`).toEqual({ ok: false, reason: 'mismatch' });
      expect(verifyTicket(t, SECRET, { now: NOW, expected: { lat: -25.5477934, lon: -54.5881966 - d } }), `lon-${d}`).toEqual({ ok: false, reason: 'mismatch' });
    }
    expect(verifyTicket(t, SECRET, { now: NOW, expected: { lat: '-25.5477934', lon: '-54.5881966' } }).ok).toBe(true); // texto do mesmo número
  });
  it('só informar uma das duas coordenadas também é conferido', () => {
    const t = issueTicket(CLAIMS, SECRET, NOW);
    expect(verifyTicket(t, SECRET, { now: NOW, expected: { lat: CLAIMS.lat } })).toEqual({ ok: false, reason: 'mismatch' });
  });
});

describe('validação das afirmações', () => {
  it('exige identificador OSM, coordenadas válidas, país ISO-2 maiúsculo ou ausente, e raio de 2 a 25 km', () => {
    expect(normalizeClaims(CLAIMS)).toMatchObject({ id: 'relation/297473', countryCode: 'BR' });
    for (const bad of [{ id: 'x' }, { id: undefined }, { lat: 91 }, { lon: 'a' }, { countryCode: 'br' }, { countryCode: 'BRA' }, { countryCode: 'B1' }, { radiusM: 1999 }, { radiusM: 25001 }, { radiusM: 15000.5 }, { radiusM: undefined }]) {
      expect(normalizeClaims({ ...CLAIMS, ...bad }), JSON.stringify(bad)).toBeNull();
    }
    expect(normalizeClaims(undefined)).toBeNull();
  });
  it('afirmações inválidas não emitem bilhete', () => {
    expect(issueTicket({ ...CLAIMS, id: 'Foz' }, SECRET, NOW)).toBeNull();
    expect(issueTicket({ ...CLAIMS, countryCode: 'BR"];' }, SECRET, NOW)).toBeNull();
    expect(issueTicket(CLAIMS, SECRET, NaN)).toBeNull();
  });
});
