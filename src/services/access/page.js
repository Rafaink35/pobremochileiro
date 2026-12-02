// Páginas do acesso ao beta, geradas no servidor (o app NÃO é entregue a quem não entrou). Sem recursos externos.
export const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const STYLE = `
  :root{color-scheme:light}
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:grid;place-items:center;padding:16px;background:#F6F0E4;color:#0B3D2E;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
  main{width:100%;max-width:420px;background:#fff;border:2px solid #0B3D2E;border-radius:18px;padding:28px 22px;box-shadow:6px 6px 0 #F4C542}
  h1{margin:0 0 4px;font-size:1.5rem}
  p{margin:8px 0}
  .tag{display:inline-block;font-size:.8rem;font-weight:700;letter-spacing:.04em;background:#F4C542;border-radius:999px;padding:2px 10px}
  label{display:block;margin-top:18px;font-weight:700}
  input[type=password]{width:100%;margin-top:6px;padding:12px;border:2px solid #0B3D2E;border-radius:10px;font:inherit}
  button{margin-top:16px;width:100%;padding:12px;border:0;border-radius:10px;background:#0B3D2E;color:#F6F0E4;font:inherit;font-weight:700;cursor:pointer}
  a.btn{display:block;margin-top:16px;padding:12px;border-radius:10px;background:#0B3D2E;color:#F6F0E4;text-align:center;text-decoration:none;font-weight:700}
  .erro{margin-top:14px;padding:10px 12px;border-radius:10px;background:#FBE3DC;border:1px solid #E8785D}
  .nota{font-size:.85rem;opacity:.8}
`;

const shell = (title, body) => `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body><main>${body}</main></body>
</html>`;

export function loginPage({ next = '/', message = '' } = {}) {
  return shell(
    'Pobre Mochileiro — acesso ao beta',
    `<span class="tag">BETA FECHADO</span>
<h1>Pobre Mochileiro</h1>
<p>Este beta é só para convidados. Digite o código de convite que você recebeu.</p>
${message ? `<p class="erro" role="alert">${escapeHtml(message)}</p>` : ''}
<form method="post" action="/acesso/entrar" autocomplete="off">
<label for="convite">Código de convite</label>
<input id="convite" name="convite" type="password" required maxlength="80" autocomplete="off" autocapitalize="off" spellcheck="false">
<input type="hidden" name="next" value="${escapeHtml(next)}">
<button type="submit">Entrar</button>
</form>
<p class="nota">O código é pessoal. Não compartilhe: ele pode ser revogado a qualquer momento.</p>`,
  );
}

export function insidePage({ id, expiresAt }) {
  return shell(
    'Pobre Mochileiro — você já está dentro',
    `<span class="tag">BETA FECHADO</span>
<h1>Você já está dentro</h1>
<p>Convite <b>${escapeHtml(id)}</b>. A sessão vale até ${escapeHtml(new Date(expiresAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }))} (horário de Brasília).</p>
<a class="btn" href="/">Abrir o app</a>
<form method="post" action="/acesso/sair"><button type="submit">Sair</button></form>`,
  );
}

export function unavailablePage() {
  return shell('Pobre Mochileiro — beta indisponível', '<span class="tag">BETA FECHADO</span><h1>Beta indisponível</h1><p>O acesso está temporariamente fechado. Tente novamente mais tarde.</p>');
}
