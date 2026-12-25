/*
 * Avisos no celular (Web Push), sem conteúdo dentro do aviso: o texto fica no service worker de cada app.
 * Assim nenhum dado de cliente passa pelos servidores do Google/Apple, e não é preciso criptografar nada.
 * O par de chaves VAPID é criado uma vez por oficina e guardado junto dos dados dela.
 */
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const txt = s => new TextEncoder().encode(s);
const ALG = { name: 'ECDSA', namedCurve: 'P-256' };

export async function novasChaves() {
  const par = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  return { pub: b64u(await crypto.subtle.exportKey('raw', par.publicKey)), priv: await crypto.subtle.exportKey('jwk', par.privateKey) };
}

/* Só serviços de aviso conhecidos (evita usar o servidor para chamar endereços quaisquer) */
export function enderecoOk(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port &&
      /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/.test(u.hostname);
  } catch { return false; }
}

export async function cabecalhosPush(endpoint, chaves, origem) {
  const chave = await crypto.subtle.importKey('jwk', chaves.priv, ALG, false, ['sign']);
  const corpo = b64u(txt(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))) + '.' +
    b64u(txt(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: origem })));
  const ass = b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, chave, txt(corpo)));
  return { authorization: `vapid t=${corpo}.${ass}, k=${chaves.pub}`, ttl: '86400', urgency: 'high' };
}

/* Devolve false quando o aparelho não existe mais (desinstalou ou bloqueou) */
export async function avisar(endpoint, chaves, origem) {
  const r = await fetch(endpoint, { method: 'POST', headers: await cabecalhosPush(endpoint, chaves, origem) });
  if (!r.ok) console.log('[aviso]', r.status, new URL(endpoint).hostname);
  return !(r.status === 404 || r.status === 410);
}
