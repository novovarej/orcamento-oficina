/*
 * Orçamento Rápido — servidor (Cloudflare Worker)
 * - Serve o app (pasta public/) num link https fixo.
 * - Guarda a chave do Google Gemini (segredo GEMINI_KEY): ela nunca vai para o celular.
 * - /api/loja/* são os dados da oficina (orçamentos, vídeos, tabela), guardados em src/loja.js.
 * - O resto de /api/ é repassado ao Google, com a chave colocada aqui.
 *
 * Códigos de acesso (cabeçalho X-Codigo-Oficina):
 * - código do dono: só o SHA-256 dele fica na variável DONOS, porque o repositório é público;
 * - código da equipe: "CODIGO-DA-OFICINA-XXXX-XXXX", sorteado no servidor e trocado pelo dono quando quiser;
 * - código antigo da oficina (variável OFICINAS): só usa a IA, NÃO abre os orçamentos guardados.
 */
export { Loja } from './loja.js';

const GOOGLE = 'https://generativelanguage.googleapis.com';

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
const erro = (status, message) => json({ error: { code: status, message, status: 'ORCAMENTO_RAPIDO' } }, status);

function lista(txt) {
  try { return JSON.parse(txt || '{}'); } catch { return {}; }
}
async function sha256(t) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(b => b.toString(16).padStart(2, '0')).join('');
}
/* Celulares de funcionário que a oficina pode usar: 1 do plano de entrada + os extras contratados (variável EXTRAS) */
const limiteEquipe = (env, oficina) => 1 + Math.max(0, Math.floor(Number(lista(env.EXTRAS)[oficina]) || 0));
const AVISO_LIMITE = {
  equipe: 'O plano da oficina já está usando todos os celulares da equipe. Peça ao dono para liberar este aparelho.',
  dono: 'O app do dono está aberto em outro aparelho.',
  fora: 'O dono tirou este aparelho da lista da oficina. Peça para liberar de novo.',
};
const lojaDe = (env, oficina) => env.LOJA.get(env.LOJA.idFromName(oficina));

/* Quem está chamando: {oficina, nome, papel: 'dono' | 'equipe' | 'antigo'} ou null */
async function acesso(codigo, env) {
  if (!codigo) return null;
  const nomes = lista(env.OFICINAS);
  for (const [oficina, nome] of Object.entries(nomes)) if (oficina.toUpperCase() === codigo) return { oficina, nome, papel: 'antigo' };
  const h = await sha256(codigo);
  for (const [oficina, hash] of Object.entries(lista(env.DONOS))) if (hash === h && nomes[oficina]) return { oficina, nome: nomes[oficina], papel: 'dono' };
  for (const [oficina, nome] of Object.entries(nomes)) {
    if (codigo.startsWith(oficina.toUpperCase() + '-') && await lojaDe(env, oficina).conferirEquipe(codigo.slice(oficina.length + 1))) return { oficina, nome, papel: 'equipe' };
  }
  return null;
}

/* Só estes caminhos podem ser usados (nada além do necessário ao app) */
function permitido(metodo, caminho) {
  if (metodo === 'GET' && caminho === '/v1beta/models') return true;
  if (metodo === 'POST' && /^\/v1beta\/models\/[\w.\-]+:generateContent$/.test(caminho)) return true;
  if (metodo === 'POST' && caminho === '/upload/v1beta/files') return true;
  if (metodo === 'GET' && /^\/v1beta\/files\/[\w\-]+$/.test(caminho)) return true;
  return false;
}

function comChave(url, env) {
  const u = new URL(url);
  u.searchParams.delete('key');
  u.searchParams.set('key', env.GEMINI_KEY);
  return u.toString();
}

/* Cabeçalhos que seguem para o Google */
function cabecalhos(req) {
  const h = new Headers();
  for (const [k, v] of req.headers) {
    const kl = k.toLowerCase();
    if (kl === 'content-type' || kl === 'content-length' || kl.startsWith('x-goog-upload')) h.set(k, v);
  }
  return h;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) {
      // Arquivos do app (o Cloudflare serve public/ antes de chegar aqui); qualquer outra coisa: página inicial
      return env.ASSETS ? env.ASSETS.fetch(new Request(new URL('/', url), req)) : new Response('Orçamento Rápido', { status: 404 });
    }
    const quem = await acesso((req.headers.get('x-codigo-oficina') || '').trim().toUpperCase(), env);
    if (!quem) return erro(401, 'Código de acesso inválido. Peça um novo ao dono da oficina.');

    const caminho = url.pathname.slice(4); // tira o "/api"

    // Cada oficina usa só os aparelhos do plano dela (o código antigo não passa por aqui)
    const aparelho = (req.headers.get('x-aparelho') || '').replace(/[^\w-]/g, '').slice(0, 40);
    if (quem.papel !== 'antigo' && (aparelho || caminho !== '/ping')) {
      if (!aparelho) return erro(428, 'O app foi atualizado. Feche e abra de novo.');
      let nome = ''; try { nome = decodeURIComponent(req.headers.get('x-aparelho-nome') || ''); } catch {}
      const trocar = quem.papel === 'dono' && req.method === 'POST' && caminho === '/trocar-aparelho';
      const r = await lojaDe(env, quem.oficina).entrar(quem.papel, aparelho, nome, limiteEquipe(env, quem.oficina), trocar);
      if (r !== 'ok') return erro(402, r === 'fora' ? AVISO_LIMITE.fora : AVISO_LIMITE[quem.papel]);
      if (trocar) return json({ ok: true });
    }

    // Teste do código (tela de entrada)
    if (caminho === '/ping') return json({ ok: true, oficina: quem.nome, papel: quem.papel });

    // Dados da oficina
    if (caminho.startsWith('/loja/')) {
      if (quem.papel === 'antigo') return erro(403, 'Este código é antigo. Peça ao dono o link de acesso da equipe.');
      const r = new Request(req);
      r.headers.delete('x-codigo-oficina');
      r.headers.set('x-papel', quem.papel);
      r.headers.set('x-oficina', quem.oficina);
      return lojaDe(env, quem.oficina).fetch(r);
    }

    if (!env.GEMINI_KEY) return erro(500, 'Servidor sem a chave da IA configurada (GEMINI_KEY).');
    const base = (env.GOOGLE_API || GOOGLE).replace(/\/$/, '');

    // Envio do vídeo em partes (segunda etapa do upload): o endereço de sessão do Google vem em ?u=
    if (caminho === '/upload-sessao' && req.method === 'POST') {
      const destino = url.searchParams.get('u') || '';
      if (!destino.startsWith(base + '/upload/')) return erro(400, 'Endereço de envio inválido.');
      const r = await fetch(comChave(destino, env), { method: 'POST', headers: cabecalhos(req), body: req.body });
      return new Response(r.body, { status: r.status, headers: { 'content-type': r.headers.get('content-type') || 'application/json' } });
    }

    if (!permitido(req.method, caminho)) return erro(404, 'Caminho não permitido.');

    const destino = new URL(base + caminho);
    for (const [k, v] of url.searchParams) if (k !== 'key') destino.searchParams.set(k, v);
    const r = await fetch(comChave(destino, env), {
      method: req.method,
      headers: cabecalhos(req),
      body: req.method === 'GET' ? undefined : req.body,
    });

    const h = new Headers({ 'content-type': r.headers.get('content-type') || 'application/json' });
    // Início do upload: o Google devolve o endereço da sessão; trocamos por um endereço deste servidor
    const sessao = r.headers.get('x-goog-upload-url');
    if (sessao) h.set('x-goog-upload-url', `${url.origin}/api/upload-sessao?u=${encodeURIComponent(sessao)}`);
    return new Response(r.body, { status: r.status, headers: h });
  },
};
