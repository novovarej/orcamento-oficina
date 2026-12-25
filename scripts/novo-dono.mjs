// Cria um código de dono. Uso: node scripts/novo-dono.mjs CODIGO-DA-OFICINA
// Mostra o código (entregue ao dono, não guarde no repositório) e o SHA-256 (vai em DONOS no wrangler.jsonc).
import { createHash, randomBytes } from 'node:crypto';
const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const oficina = process.argv[2];
if (!oficina) { console.error('Informe o código da oficina. Ex.: node scripts/novo-dono.mjs PILOTO-GVG4W'); process.exit(1); }
const s = [...randomBytes(16)].map(b => L[b % 32]).join('').match(/.{4}/g).join('-');
const codigo = `DONO-${s}`;
console.log(`Código do dono: ${codigo}\nLink de acesso: https://orcamento-rapido.novo-varej.workers.dev/dono/#acesso=${codigo}\n\nEm DONOS (wrangler.jsonc): "${oficina}": "${createHash('sha256').update(codigo).digest('hex')}"`);
