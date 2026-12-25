/*
 * Dados de UMA oficina (Durable Object com SQLite): orçamentos, vídeos, tabela de preços, veículos e avisos.
 * Quem chega aqui já passou pela conferência do código em worker.js, que informa o papel em x-papel:
 *   equipe = funcionário | dono = dono da oficina
 *
 * Situação do orçamento:
 *   aguardando → autorizado → enviado → aprovado | recusado
 *        ↘ devolvido (o dono pede correção) → aguardando
 * Se a equipe mexer num orçamento já autorizado ou enviado, ele volta para "aguardando".
 */
import { DurableObject } from 'cloudflare:workers';
import { avisar, enderecoOk, novasChaves } from './push.js';

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
class Falha extends Error { constructor(status, msg) { super(msg); this.status = status; } }

const PEDACO_MAX = 1048576; // o app manda o vídeo em partes de 1 MB
const VIDEO_MAX_PARTES = 200;
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const nro = (v, max = 1e7) => { const n = Number(v); return Number.isFinite(n) ? Math.min(Math.max(n, 0), max) : 0; };
const LETRAS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem I, O, 0 e 1, que confundem
const sorteio = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => LETRAS[b % 32]).join('');

const veiculoLimpo = v => ({
  id: str(v?.id, 40), nome: str(v?.nome, 120), fone: str(v?.fone, 30), placa: str(v?.placa, 10).toUpperCase(),
  ano: str(v?.ano, 10), modelo: str(v?.modelo, 80), km: str(v?.km, 12),
});
function orcamentoLimpo(d) {
  const itens = (Array.isArray(d?.itens) ? d.itens : []).slice(0, 200).map(i => ({
    tipo: i?.tipo === 'servico' ? 'servico' : 'peca', desc: str(i?.desc, 200), qtd: nro(i?.qtd, 9999), valor: nro(i?.valor),
    prio: ['urgente', 'recomendado', 'pode esperar'].includes(i?.prio) ? i.prio : 'recomendado', motivo: str(i?.motivo, 500),
    ...(i?.sug ? { sug: str(i.sug, 200) } : {}),
  }));
  return {
    veic: veiculoLimpo(d?.veic), resumo: str(d?.resumo, 4000), transcricao: str(d?.transcricao, 40000),
    alertas: (Array.isArray(d?.alertas) ? d.alertas : []).slice(0, 30).map(a => str(a, 400)), itens,
    desconto: nro(d?.desconto), pagamento: str(d?.pagamento, 200), validade: str(d?.validade, 10), prazo: str(d?.prazo, 80),
  };
}
const totalDe = d => Math.max(0, d.itens.reduce((s, i) => s + i.qtd * i.valor, 0) - d.desconto);

export class Loja extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS conf (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS orcs (id TEXT PRIMARY KEY, num INTEGER NOT NULL, status TEXT NOT NULL, versao INTEGER NOT NULL,
        autor TEXT NOT NULL, disp TEXT NOT NULL, criado TEXT NOT NULL, atualizado TEXT NOT NULL, total REAL NOT NULL, dados TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS orcs_criado ON orcs (criado);
      CREATE INDEX IF NOT EXISTS orcs_atualizado ON orcs (atualizado);
      CREATE TABLE IF NOT EXISTS eventos (id INTEGER PRIMARY KEY AUTOINCREMENT, orc TEXT NOT NULL, quando TEXT NOT NULL, quem TEXT NOT NULL, papel TEXT NOT NULL, tipo TEXT NOT NULL, texto TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS eventos_orc ON eventos (orc);
      CREATE TABLE IF NOT EXISTS videos (orc TEXT NOT NULL, n INTEGER NOT NULL, mime TEXT NOT NULL, bytes INTEGER NOT NULL, partes INTEGER NOT NULL, criado TEXT NOT NULL, estado TEXT NOT NULL, PRIMARY KEY (orc, n));
      CREATE TABLE IF NOT EXISTS pedacos (orc TEXT NOT NULL, n INTEGER NOT NULL, p INTEGER NOT NULL, dados BLOB NOT NULL, PRIMARY KEY (orc, n, p));
      CREATE TABLE IF NOT EXISTS tabela (chave TEXT PRIMARY KEY, descricao TEXT NOT NULL, valor REAL NOT NULL);
      CREATE TABLE IF NOT EXISTS veiculos (id TEXT PRIMARY KEY, dados TEXT NOT NULL, atualizado TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS aparelhos (disp TEXT NOT NULL, papel TEXT NOT NULL, nome TEXT NOT NULL, criado TEXT NOT NULL, visto TEXT NOT NULL, estado TEXT NOT NULL, PRIMARY KEY (disp, papel));
      CREATE TABLE IF NOT EXISTS avisos (endpoint TEXT PRIMARY KEY, papel TEXT NOT NULL, disp TEXT NOT NULL);
    `);
  }

  /* ---------- apoio ---------- */
  linhas(q, ...a) { return this.sql.exec(q, ...a).toArray(); }
  um(q, ...a) { return this.linhas(q, ...a)[0]; }
  ler(k, padrao = null) { const l = this.um('SELECT v FROM conf WHERE k = ?', k); return l ? JSON.parse(l.v) : padrao; }
  gravar(k, v) { this.sql.exec('INSERT INTO conf (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', k, JSON.stringify(v)); }
  mudou(...quais) { for (const q of ['rev', ...quais]) this.gravar(q, this.ler(q, 0) + 1); }
  evento(orc, quem, papel, tipo, texto = '') {
    this.sql.exec('INSERT INTO eventos (orc, quando, quem, papel, tipo, texto) VALUES (?, ?, ?, ?, ?, ?)', orc, new Date().toISOString(), quem, papel, tipo, texto);
  }
  segredoEquipe() {
    let s = this.ler('equipe');
    if (!s) { s = `${sorteio(4)}-${sorteio(4)}`; this.gravar('equipe', s); }
    return s;
  }
  dadosOficina() {
    return { nome: '', fone: '', cnpj: '', end: '', validade: '7', pagamento: '', exigir: true, ...this.ler('oficina', {}) };
  }
  async chavesPush() {
    let c = this.ler('push');
    if (!c) {
      const novas = await novasChaves();
      c = this.ler('push'); // outro pedido pode ter criado enquanto esperava
      if (!c) { c = novas; this.gravar('push', c); }
    }
    return c;
  }

  /* Chamado pelo worker para conferir o código do funcionário */
  conferirEquipe(segredo) { return segredo === this.segredoEquipe(); }

  /*
   * Confere se o aparelho cabe no plano: 1 do dono e "limite" da equipe. Aparelho novo ocupa a vaga livre sozinho.
   * Devolve 'ok', 'cheio' ou 'fora' (o dono tirou este aparelho). "trocar": o dono passa a usar este aparelho e o outro sai.
   */
  entrar(papel, disp, nome, limite, trocar = false) {
    const agora = new Date().toISOString(), max = papel === 'dono' ? 1 : limite;
    nome = str(nome, 60);
    return this.ctx.storage.transactionSync(() => {
      if (this.ler('limite') !== limite) { this.gravar('limite', limite); this.mudou(); }
      if (trocar) {
        this.sql.exec("DELETE FROM aparelhos WHERE papel = 'dono' AND disp != ?", disp);
        this.sql.exec("DELETE FROM avisos WHERE papel = 'dono' AND disp != ?", disp);
      }
      const eu = this.um('SELECT * FROM aparelhos WHERE disp = ? AND papel = ?', disp, papel);
      if (eu?.estado === 'fora') return 'fora';
      const ativos = this.linhas("SELECT disp FROM aparelhos WHERE papel = ? AND estado = 'ativo' ORDER BY criado, rowid", papel);
      if (eu) {
        if (ativos.findIndex(a => a.disp === disp) >= max) return 'cheio'; // o plano diminuiu: ficam os mais antigos
        const outroNome = nome && nome !== eu.nome;
        if (outroNome || Date.now() - Date.parse(eu.visto) > 3600000) {
          this.sql.exec('UPDATE aparelhos SET visto = ?, nome = ? WHERE disp = ? AND papel = ?', agora, nome || eu.nome, disp, papel);
          this.mudou();
        }
        return 'ok';
      }
      if (ativos.length >= max) return 'cheio';
      this.sql.exec("INSERT INTO aparelhos (disp, papel, nome, criado, visto, estado) VALUES (?, ?, ?, ?, ?, 'ativo')", disp, papel, nome, agora, agora);
      this.mudou();
      return 'ok';
    });
  }
  mudarAparelho(b) {
    const disp = str(b.disp, 40);
    if (!this.um("SELECT 1 AS x FROM aparelhos WHERE disp = ? AND papel = 'equipe'", disp)) throw new Falha(404, 'Aparelho não encontrado.');
    if (b.liberar) {
      if (this.um("SELECT COUNT(*) AS n FROM aparelhos WHERE papel = 'equipe' AND estado = 'ativo'").n >= this.ler('limite', 1)) throw new Falha(409, 'Todos os celulares do plano estão em uso. Tire um da lista antes.');
      this.sql.exec("UPDATE aparelhos SET estado = 'ativo', criado = ? WHERE disp = ? AND papel = 'equipe'", new Date().toISOString(), disp);
    } else {
      this.sql.exec("UPDATE aparelhos SET estado = 'fora' WHERE disp = ? AND papel = 'equipe'", disp);
      this.sql.exec("DELETE FROM avisos WHERE disp = ? AND papel = 'equipe'", disp);
    }
    this.mudou();
  }

  /* ---------- rotas ---------- */
  async fetch(req) {
    const url = new URL(req.url);
    const papel = req.headers.get('x-papel') === 'dono' ? 'dono' : 'equipe';
    try {
      const r = await this.rota(req, url, papel);
      return r instanceof Response ? r : json(r ?? { ok: true });
    } catch (e) {
      const cheio = /SQLITE_FULL|disk is full/i.test(e.message || '');
      if (!(e instanceof Falha)) console.error('[loja]', e.stack || e.message);
      const status = e instanceof Falha ? e.status : cheio ? 507 : 500;
      const msg = e instanceof Falha ? e.message : cheio ? 'O espaço do servidor acabou.' : 'Erro no servidor. Tente de novo.';
      return json({ error: { code: status, message: msg, status: 'ORCAMENTO_RAPIDO' } }, status);
    }
  }

  async corpo(req) {
    const t = await req.text();
    if (t.length > 4e6) throw new Falha(413, 'Dados grandes demais.');
    try { return JSON.parse(t); } catch { throw new Falha(400, 'Dados inválidos.'); }
  }
  soDono(papel) { if (papel !== 'dono') throw new Falha(403, 'Só o dono da oficina pode fazer isso.'); }

  async rota(req, url, papel) {
    const m = req.method, p = url.pathname.replace(/^\/api\/loja/, '');
    let x;
    if (m === 'GET' && p === '/estado') return this.estado(url, papel, req.headers.get('x-oficina'));
    if (m === 'GET' && p === '/resumo') { this.soDono(papel); return this.resumo(url); }
    if (p === '/tabela') return m === 'GET' ? this.tabela() : m === 'PUT' ? this.gravarTabela(await this.corpo(req), papel) : this.nada();
    if (m === 'PUT' && p === '/oficina') return this.gravarOficina(await this.corpo(req), papel);
    if (p === '/veiculos') return m === 'GET' ? this.veiculos() : m === 'PUT' ? this.gravarVeiculos(await this.corpo(req)) : this.nada();
    if (m === 'POST' && p === '/novo-codigo') { this.soDono(papel); this.gravar('equipe', `${sorteio(4)}-${sorteio(4)}`); this.sql.exec("DELETE FROM avisos WHERE papel = 'equipe'"); this.sql.exec("DELETE FROM aparelhos WHERE papel = 'equipe'"); this.mudou(); return { equipe: this.segredoEquipe() }; }
    if (m === 'POST' && p === '/aparelho') { this.soDono(papel); return this.mudarAparelho(await this.corpo(req)); }
    if (m === 'POST' && p === '/avisos') return this.gravarAviso(await this.corpo(req), papel);
    if ((x = p.match(/^\/orc\/([\w-]{8,60})$/))) {
      if (m === 'GET') return this.orcamento(x[1]);
      if (m === 'PUT') return this.gravarOrcamento(x[1], await this.corpo(req), papel, url.origin);
      if (m === 'DELETE') { this.soDono(papel); return this.excluir(x[1]); }
    }
    if (m === 'POST' && (x = p.match(/^\/orc\/([\w-]{8,60})\/acao$/))) return this.acao(x[1], await this.corpo(req), papel, url.origin);
    if (m === 'GET' && (x = p.match(/^\/orc\/([\w-]{8,60})\/video\/(\d)$/))) return this.video(x[1], +x[2]);
    if (m === 'PUT' && (x = p.match(/^\/orc\/([\w-]{8,60})\/video\/(\d)\/(\d{1,3})$/))) return this.receberPedaco(x[1], +x[2], +x[3], req, url);
    return this.nada();
  }
  nada() { throw new Falha(404, 'Caminho não permitido.'); }

  /* ---------- lista e números ---------- */
  async estado(url, papel, oficinaCodigo) {
    const rev = this.ler('rev', 0);
    if (url.searchParams.get('rev') === String(rev)) return { igual: true, rev };
    const vapid = (await this.chavesPush()).pub;
    const videos = {};
    for (const v of this.linhas('SELECT orc, COUNT(*) AS n FROM videos GROUP BY orc')) videos[v.orc] = v.n;
    const orcs = this.linhas(`SELECT id, num, status, versao, autor, disp, criado, atualizado, total,
        json_extract(dados, '$.veic.placa') AS placa, json_extract(dados, '$.veic.modelo') AS modelo, json_extract(dados, '$.veic.ano') AS ano,
        json_extract(dados, '$.veic.nome') AS cliente
      FROM orcs ORDER BY atualizado DESC LIMIT 500`).map(o => ({ ...o, videos: videos[o.id] || 0 }));
    return {
      rev, papel, vapid, orcs, oficina: this.dadosOficina(), revTabela: this.ler('revTabela', 0), revVeiculos: this.ler('revVeiculos', 0),
      ...(papel === 'dono' ? { oficinaCodigo, equipe: this.segredoEquipe(), proximo: this.proximoNumero(), limite: this.ler('limite', 1),
        aparelhos: this.linhas("SELECT disp, nome, visto, estado FROM aparelhos WHERE papel = 'equipe' ORDER BY estado, criado, rowid") } : {}),
    };
  }
  resumo(url) {
    const ini = str(url.searchParams.get('ini'), 30), fim = str(url.searchParams.get('fim'), 30);
    return {
      status: this.linhas('SELECT status, COUNT(*) AS n, SUM(total) AS total FROM orcs WHERE criado >= ? AND criado < ? GROUP BY status', ini, fim),
      autores: this.linhas(`SELECT autor, COUNT(*) AS n, SUM(total) AS total, SUM(status = 'aprovado') AS aprovados,
          SUM(CASE WHEN status = 'aprovado' THEN total ELSE 0 END) AS valor
        FROM orcs WHERE criado >= ? AND criado < ? GROUP BY autor ORDER BY total DESC`, ini, fim),
    };
  }
  proximoNumero() { return Math.max(this.ler('proximo', 1), (this.um('SELECT MAX(num) AS n FROM orcs').n || 0) + 1); }

  /* ---------- orçamento ---------- */
  achar(id) { const o = this.um('SELECT * FROM orcs WHERE id = ?', id); if (!o) throw new Falha(404, 'Orçamento não encontrado.'); return o; }
  orcamento(id) {
    const o = this.achar(id);
    return {
      ...JSON.parse(o.dados), id, num: o.num, status: o.status, versao: o.versao, autor: o.autor, data: o.criado, atualizado: o.atualizado,
      eventos: this.linhas('SELECT quando, quem, papel, tipo, texto FROM eventos WHERE orc = ? ORDER BY id', id),
      videos: this.linhas('SELECT n, mime, bytes, partes, estado FROM videos WHERE orc = ? ORDER BY n', id),
    };
  }
  gravarOrcamento(id, b, papel, origem) {
    const d = orcamentoLimpo(b.dados), quem = str(b.quem, 60) || (papel === 'dono' ? 'Dono' : 'Equipe'), agora = new Date().toISOString();
    if (!d.veic.placa && !d.veic.modelo) throw new Falha(400, 'O orçamento está sem veículo.');
    const antes = this.um('SELECT * FROM orcs WHERE id = ?', id);
    // Quem salva por cima de uma versão que não viu apagaria o trabalho do outro
    if (antes && b.versao !== antes.versao) throw new Falha(409, 'Este orçamento foi alterado por outra pessoa. Abra de novo para ver a versão atual.');
    const semAutorizacao = papel === 'dono' || !this.dadosOficina().exigir;
    this.ctx.storage.transactionSync(() => {
      if (!antes) {
        if (this.um('SELECT COUNT(*) AS n FROM orcs').n === 0 && b.sugerido) this.gravar('proximo', Math.max(this.ler('proximo', 1), Math.floor(nro(b.sugerido, 9999999))));
        this.sql.exec('INSERT INTO orcs (id, num, status, versao, autor, disp, criado, atualizado, total, dados) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)',
          id, this.proximoNumero(), semAutorizacao ? 'autorizado' : 'aguardando', quem, str(b.disp, 40), agora, agora, totalDe(d), JSON.stringify(d));
        this.evento(id, quem, papel, 'criado');
      } else {
        const igual = antes.dados === JSON.stringify(d);
        // O dono pode ajustar sem mudar a situação; a equipe, ao ajustar, pede autorização de novo
        const status = papel === 'dono' ? antes.status : semAutorizacao ? (igual ? antes.status : 'autorizado') : igual && antes.status !== 'devolvido' ? antes.status : 'aguardando';
        if (igual && status === antes.status) return;
        this.sql.exec('UPDATE orcs SET status = ?, versao = versao + 1, atualizado = ?, total = ?, dados = ? WHERE id = ?', status, agora, totalDe(d), JSON.stringify(d), id);
        this.evento(id, quem, papel, 'alterado');
      }
      this.mudou();
    });
    const o = this.achar(id);
    if (papel === 'equipe' && o.status === 'aguardando' && antes?.status !== 'aguardando') this.avisarAparelhos('dono', null, origem);
    return this.orcamento(id);
  }
  acao(id, b, papel, origem) {
    const o = this.achar(id), quem = str(b.quem, 60) || (papel === 'dono' ? 'Dono' : 'Equipe'), texto = str(b.texto, 1000);
    const passar = (status, de) => {
      if (!de.includes(o.status)) throw new Falha(409, 'A situação deste orçamento mudou. Abra de novo para ver a atual.');
      if (b.versao !== o.versao) throw new Falha(409, 'Este orçamento foi alterado depois que você abriu. Abra de novo e confira.');
      this.ctx.storage.transactionSync(() => {
        const d = JSON.parse(o.dados);
        if (status === 'autorizado' || status === 'enviado') { this.aprender(d.itens); for (const i of d.itens) delete i.sug; }
        this.sql.exec('UPDATE orcs SET status = ?, versao = versao + 1, atualizado = ?, dados = ? WHERE id = ?', status, new Date().toISOString(), JSON.stringify(d), id);
        this.evento(id, quem, papel, status, texto);
        this.mudou();
      });
    };
    const livre = papel === 'dono' || !this.dadosOficina().exigir;
    switch (b.acao) {
      case 'autorizar': this.soDono(papel); passar('autorizado', ['aguardando', 'devolvido']); this.avisarAparelhos('equipe', o.disp, origem); break;
      case 'devolver':
        this.soDono(papel); if (!texto) throw new Falha(400, 'Escreva o que precisa ser corrigido.');
        passar('devolvido', ['aguardando', 'autorizado']); this.avisarAparelhos('equipe', o.disp, origem); break;
      case 'enviado':
        if (!livre && !['autorizado', 'enviado', 'aprovado', 'recusado'].includes(o.status)) throw new Falha(403, 'O dono ainda não autorizou este orçamento.');
        if (['enviado', 'aprovado', 'recusado'].includes(o.status)) { this.evento(id, quem, papel, 'enviado', 'Enviado de novo'); break; }
        passar('enviado', ['aguardando', 'autorizado', 'devolvido']); break;
      case 'aprovado': passar('aprovado', ['enviado', 'recusado']); break;
      case 'recusado': passar('recusado', ['enviado', 'aprovado']); break;
      default: throw new Falha(400, 'Ação desconhecida.');
    }
    return this.orcamento(id);
  }
  excluir(id) {
    this.achar(id);
    this.ctx.storage.transactionSync(() => {
      this.gravar('proximo', this.proximoNumero()); // o número excluído não é usado de novo
      for (const [t, c] of [['pedacos', 'orc'], ['videos', 'orc'], ['eventos', 'orc'], ['orcs', 'id']]) this.sql.exec(`DELETE FROM ${t} WHERE ${c} = ?`, id);
      this.mudou();
    });
  }

  /* ---------- vídeos ---------- */
  async receberPedaco(orc, n, p, req, url) {
    this.achar(orc);
    const partes = Number(url.searchParams.get('partes')), bytes = Number(url.searchParams.get('bytes'));
    const mime = /^video\/[\w.+-]+$/.test(url.searchParams.get('mime') || '') ? url.searchParams.get('mime') : 'video/mp4';
    if (!(Number.isInteger(partes) && partes >= 1 && partes <= VIDEO_MAX_PARTES && p < partes && bytes > 0 && bytes <= partes * PEDACO_MAX)) throw new Falha(400, 'Vídeo grande demais.');
    if (Number(req.headers.get('content-length')) > PEDACO_MAX) throw new Falha(413, 'Parte do vídeo grande demais.');
    const dados = await req.arrayBuffer();
    if (!dados.byteLength || dados.byteLength > PEDACO_MAX) throw new Falha(400, 'Parte do vídeo inválida.');
    this.achar(orc); // pode ter sido excluído enquanto a parte chegava
    const v = this.um('SELECT * FROM videos WHERE orc = ? AND n = ?', orc, n);
    if (v && v.estado !== 'recebendo') return { pronto: true };
    if (v && (v.partes !== partes || v.bytes !== bytes)) throw new Falha(409, 'Já existe outro vídeo neste lugar.');
    if (!v) this.abrirEspaco(bytes, orc);
    let pronto = false;
    this.ctx.storage.transactionSync(() => {
      if (!v) this.sql.exec("INSERT INTO videos (orc, n, mime, bytes, partes, criado, estado) VALUES (?, ?, ?, ?, ?, ?, 'recebendo')", orc, n, mime, bytes, partes, new Date().toISOString());
      this.sql.exec('INSERT OR REPLACE INTO pedacos (orc, n, p, dados) VALUES (?, ?, ?, ?)', orc, n, p, dados);
      const s = this.um('SELECT COUNT(*) AS c, SUM(LENGTH(dados)) AS b FROM pedacos WHERE orc = ? AND n = ?', orc, n);
      if (s.c === partes) {
        if (s.b !== bytes) { this.sql.exec('DELETE FROM pedacos WHERE orc = ? AND n = ?', orc, n); this.sql.exec('DELETE FROM videos WHERE orc = ? AND n = ?', orc, n); }
        else { pronto = true; this.sql.exec("UPDATE videos SET estado = 'pronto' WHERE orc = ? AND n = ?", orc, n); }
      }
      if (!v || pronto) this.mudou();
    });
    return { pronto };
  }
  /* O plano gratuito guarda até 1 GB por oficina: quando chega perto, saem os vídeos mais antigos (o orçamento fica) */
  abrirEspaco(novos, orcAtual) {
    const limite = (Number(this.env.LIMITE_VIDEOS_MB) || 800) * 1048576;
    let usado = this.um("SELECT COALESCE(SUM(bytes), 0) AS b FROM videos WHERE estado != 'apagado'").b;
    while (usado + novos > limite) {
      const v = this.um("SELECT orc, n, bytes FROM videos WHERE estado != 'apagado' AND orc != ? ORDER BY criado LIMIT 1", orcAtual);
      if (!v) throw new Falha(507, 'Não há espaço para este vídeo.');
      this.sql.exec('DELETE FROM pedacos WHERE orc = ? AND n = ?', v.orc, v.n);
      this.sql.exec("UPDATE videos SET estado = 'apagado' WHERE orc = ? AND n = ?", v.orc, v.n);
      usado -= v.bytes;
    }
  }
  video(orc, n) {
    const v = this.um("SELECT * FROM videos WHERE orc = ? AND n = ? AND estado = 'pronto'", orc, n);
    if (!v) throw new Falha(404, 'Este vídeo não está mais guardado.');
    let p = 0;
    const corpo = new ReadableStream({
      pull: c => {
        const l = p < v.partes && this.um('SELECT dados FROM pedacos WHERE orc = ? AND n = ? AND p = ?', orc, n, p);
        if (l) { c.enqueue(new Uint8Array(l.dados)); p++; } else if (p === v.partes) c.close(); else c.error(new Error('vídeo apagado'));
      },
    });
    return new Response(corpo, { headers: { 'content-type': v.mime, 'x-tamanho': String(v.bytes), 'cache-control': 'private, max-age=86400' } });
  }

  /* ---------- tabela, oficina, veículos ---------- */
  tabela() { return { rev: this.ler('revTabela', 0), itens: this.linhas('SELECT descricao AS desc, valor FROM tabela ORDER BY descricao COLLATE NOCASE') }; }
  aprender(itens) {
    let n = 0;
    for (const i of itens) {
      const chave = norm(i.desc);
      if (!chave || !i.valor) continue;
      const t = this.um('SELECT valor FROM tabela WHERE chave = ?', chave);
      if (t?.valor === i.valor) continue;
      this.sql.exec('INSERT INTO tabela (chave, descricao, valor) VALUES (?, ?, ?) ON CONFLICT (chave) DO UPDATE SET valor = excluded.valor', chave, i.desc, i.valor); n++;
    }
    if (n) this.mudou('revTabela');
  }
  /* O dono troca a tabela toda. A equipe só preenche quando ainda está vazia (aproveita a que já estava no celular). */
  gravarTabela(b, papel) {
    const vazia = this.um('SELECT COUNT(*) AS n FROM tabela').n === 0;
    if (papel !== 'dono' && !vazia) throw new Falha(403, 'A tabela de preços é alterada no app do dono.');
    if (!Array.isArray(b.itens) || b.itens.length > 20000) throw new Falha(400, 'Tabela inválida.');
    if (!vazia && b.rev !== this.ler('revTabela', 0)) throw new Falha(409, 'A tabela mudou enquanto você editava. Confira a versão atual.');
    const novos = new Map();
    for (const i of b.itens) { const desc = str(i?.desc, 200), k = norm(desc); if (k) novos.set(k, { desc, valor: nro(i.valor) }); }
    this.ctx.storage.transactionSync(() => {
      for (const a of this.linhas('SELECT * FROM tabela')) {
        const n = novos.get(a.chave);
        if (!n) this.sql.exec('DELETE FROM tabela WHERE chave = ?', a.chave);
        else if (n.valor === a.valor && n.desc === a.descricao) novos.delete(a.chave);
      }
      for (const [k, n] of novos) this.sql.exec('INSERT OR REPLACE INTO tabela (chave, descricao, valor) VALUES (?, ?, ?)', k, n.desc, n.valor);
      this.mudou('revTabela');
    });
    return this.tabela();
  }
  gravarOficina(b, papel) {
    const atual = this.dadosOficina();
    if (papel !== 'dono' && atual.nome) throw new Falha(403, 'Os dados da oficina são alterados no app do dono.');
    const novo = { ...atual };
    for (const [k, max] of [['nome', 80], ['fone', 30], ['cnpj', 25], ['end', 200], ['validade', 4], ['pagamento', 200]]) if (k in b) novo[k] = str(b[k], max);
    if (papel === 'dono') {
      if (typeof b.exigir === 'boolean') novo.exigir = b.exigir;
      if (b.proximo) {
        const n = Math.floor(nro(b.proximo, 9999999)), min = (this.um('SELECT MAX(num) AS n FROM orcs').n || 0) + 1;
        if (n < min) throw new Falha(400, `O próximo número precisa ser ${min} ou maior.`);
        this.gravar('proximo', n);
      }
    }
    this.gravar('oficina', novo); this.mudou();
    return { oficina: novo, proximo: this.proximoNumero() };
  }
  veiculos() { return { rev: this.ler('revVeiculos', 0), itens: this.linhas('SELECT dados FROM veiculos ORDER BY atualizado DESC LIMIT 3000').map(l => JSON.parse(l.dados)) }; }
  gravarVeiculos(b) {
    if (!Array.isArray(b.itens) || b.itens.length > 3000) throw new Falha(400, 'Lista inválida.');
    let mudou = false;
    this.ctx.storage.transactionSync(() => {
      for (const i of b.itens) {
        const v = veiculoLimpo(i);
        if (!v.id || !v.placa) continue;
        const dados = JSON.stringify(v), antes = this.um('SELECT dados FROM veiculos WHERE id = ?', v.id);
        if (antes && (b.soNovos || antes.dados === dados)) continue;
        this.sql.exec('INSERT OR REPLACE INTO veiculos (id, dados, atualizado) VALUES (?, ?, ?)', v.id, dados, new Date().toISOString()); mudou = true;
      }
      if (mudou) this.mudou('revVeiculos');
    });
    return this.veiculos();
  }

  /* ---------- avisos ---------- */
  gravarAviso(b, papel) {
    const endpoint = str(b.endpoint, 1000);
    if (b.remover) { this.sql.exec('DELETE FROM avisos WHERE endpoint = ?', endpoint); return { ok: true }; }
    if (!enderecoOk(endpoint)) throw new Falha(400, 'Este navegador não aceita avisos.');
    this.sql.exec('INSERT OR REPLACE INTO avisos (endpoint, papel, disp) VALUES (?, ?, ?)', endpoint, papel, str(b.disp, 40));
    return { ok: true };
  }
  avisarAparelhos(papel, disp, origem) {
    const alvos = disp === null ? this.linhas('SELECT endpoint FROM avisos WHERE papel = ?', papel) : this.linhas('SELECT endpoint FROM avisos WHERE papel = ? AND disp = ?', papel, disp);
    if (!alvos.length) return;
    this.ctx.waitUntil((async () => {
      const chaves = await this.chavesPush();
      await Promise.all(alvos.map(async a => {
        try { if (!(await avisar(a.endpoint, chaves, origem))) this.sql.exec('DELETE FROM avisos WHERE endpoint = ?', a.endpoint); }
        catch (e) { console.log('[aviso falhou]', e.message); }
      }));
    })());
  }
}
