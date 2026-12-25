/* Peças usadas pelos dois apps: o da equipe (/) e o do dono (/dono/) */
const VERSAO='2.1';
const $=id=>document.getElementById(id);
const S={get(k,d){try{const v=localStorage.getItem(PREFIXO+k);return v?JSON.parse(v):d}catch(e){return d}},set(k,v){try{localStorage.setItem(PREFIXO+k,JSON.stringify(v))}catch(e){toast('Memória cheia no aparelho')}}};
const brl=v=>(Number(v)||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const num=s=>{s=String(s??'').replace(/[R$\s]/g,'');if(s.includes(','))s=s.replace(/\./g,'').replace(',','.');return Math.max(0,parseFloat(s)||0)};
const dec=v=>v?Number(v).toFixed(2).replace('.',','):'';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm=s=>String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
const foneWa=f=>{let d=String(f||'').replace(/\D/g,'');if(d.length===10||d.length===11)d='55'+d;return d};
const foneTxt=f=>{const d=String(f||'').replace(/\D/g,'').replace(/^55(?=\d{10,11}$)/,'');return/^\d{10,11}$/.test(d)?`(${d.slice(0,2)}) ${d.slice(2,-4)}-${d.slice(-4)}`:String(f||'')};
const novoId=()=>[...crypto.getRandomValues(new Uint8Array(12))].map(b=>b.toString(16).padStart(2,'0')).join('');
const quando=iso=>{const d=new Date(iso),h=new Date(),hora=d.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
  if(d.toDateString()===h.toDateString())return 'hoje, '+hora;
  h.setDate(h.getDate()-1);return d.toDateString()===h.toDateString()?'ontem, '+hora:d.toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'})+', '+hora};
function toast(t){const e=$('toast');e.textContent=t;try{e.hidePopover();}catch(x){}try{e.showPopover()}catch(x){e.style.display='block'}
  clearTimeout(e._t);e._t=setTimeout(()=>{try{e.hidePopover()}catch(x){}e.style.display=''},3200)}

const DESENHOS={
  camera:'<path d="M3 7h11a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z"/><path d="m16 11 6-3v8l-6-3"/>',
  galeria:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m3 16 5-5 5 5 3-3 5 5"/>',
  lista:'<path d="M6 2h12v20l-3-2-3 2-3-2-3 2Z"/><path d="M9.5 7.5h5M9.5 12h5"/>',
  ajustes:'<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="3"/><circle cx="8" cy="17" r="3"/>',
  numeros:'<path d="M4 20V11M10 20V4M16 20v-6M21 20H3"/>',
  etiqueta:'<path d="M12 3H4v8l9 9 8-8Z"/><path d="M8 7.5v.01"/>',
  busca:'<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  volta:'<path d="m15 5-7 7 7 7"/>',mais:'<path d="M12 5v14M5 12h14"/>',x:'<path d="M6 6l12 12M18 6 6 18"/>',
  certo:'<path d="m5 12 5 5L20 7"/>',tocar:'<path d="M7 5v14l11-7Z"/>',
  enviar:'<path d="M21 3 10 14M21 3l-7 18-4-7-7-4Z"/>',corrigir:'<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
};
const ic=n=>`<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${DESENHOS[n]}</svg>`;
const placa=(p,g)=>`<span class="placa${g?' g':''}"><i>BRASIL</i><b>${esc(String(p||'').replace(/[^A-Za-z0-9]/g,'').slice(0,7))}</b></span>`;
const SITUACAO={aguardando:'Aguardando o dono',autorizado:'Autorizado',devolvido:'Corrigir',enviado:'Com o cliente',aprovado:'Aprovado',recusado:'Recusado',rascunho:'Rascunho',local:'Só neste aparelho'};
const selo=s=>`<span class="sel s-${s}">${SITUACAO[s]||s}</span>`;

/* Janela de pergunta. Com "campo", devolve o texto digitado; sem, devolve true. Cancelar devolve null. */
function perguntar({titulo,texto='',sim='Confirmar',nao='Cancelar',campo,classe='pri'}){
  return new Promise(ok=>{
    const d=document.createElement('dialog');
    d.innerHTML=`<form class="in" method="dialog"><h3>${esc(titulo)}</h3>${texto?`<p>${esc(texto)}</p>`:''}${campo?`<label for="pgCampo">${esc(campo)}</label><textarea id="pgCampo" required maxlength="1000"></textarea>`:''}
      <div class="bts dois" style="margin-top:18px"><button class="bt" value="" formnovalidate>${esc(nao)}</button><button class="bt ${classe}" value="sim">${esc(sim)}</button></div></form>`;
    document.body.append(d);
    d.onclose=()=>{const t=campo?d.querySelector('textarea').value.trim():true;const r=d.returnValue==='sim'?t||null:null;d.remove();ok(r)};
    d.showModal();
  });
}

/* ---------- Servidor ---------- */
class ErroApi extends Error{constructor(msg,status){super(msg);this.status=status}}
async function api(caminho,{metodo='GET',corpo,bruto,codigo=CODIGO(),ms=30000}={}){
  const c=new AbortController(),t=setTimeout(()=>c.abort(),ms);
  try{
    const r=await fetch(location.origin+'/api'+caminho,{method:metodo,signal:c.signal,headers:{'X-Codigo-Oficina':codigo,'X-Aparelho':DISP,'X-Aparelho-Nome':encodeURIComponent(quem()),...(corpo?{'Content-Type':'application/json'}:{})},body:bruto||(corpo?JSON.stringify(corpo):undefined)});
    if(!r.ok){const j=await r.json().catch(()=>null);throw new ErroApi((j&&j.error&&j.error.message)||'O servidor não respondeu direito.',r.status)}
    return (r.headers.get('content-type')||'').includes('json')?await r.json():r;
  }catch(e){if(e instanceof ErroApi)throw e;throw new ErroApi('Sem internet ou conexão instável.',0)}
  finally{clearTimeout(t)}
}
/* Link de acesso: https://…/#acesso=CODIGO (depois do # o código não vai para registros de servidor) */
function acessoDoLink(){
  const m=location.hash.match(/acesso=([\w-]+)/);
  if(!m)return null;
  history.replaceState(null,'',location.pathname);return m[1].toUpperCase();
}
/* Confere de tempos em tempos se algo mudou, só com o app na tela */
function acompanhar(fn){
  let t;const roda=async()=>{clearTimeout(t);if(!document.hidden)await fn();clearTimeout(t);t=setTimeout(roda,20000)};
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)roda()});addEventListener('online',roda);roda();
}

/* ---------- Avisos no celular ---------- */
const temAvisos=()=>'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
async function avisosLigados(){if(!temAvisos()||Notification.permission!=='granted')return false;const r=await navigator.serviceWorker.getRegistration();return !!(r&&await r.pushManager.getSubscription())}
async function ligarAvisos(vapid,disp){
  if(!temAvisos())throw new Error(/iPhone|iPad/.test(navigator.userAgent)?'No iPhone, primeiro adicione o app à Tela de Início e abra por lá.':'Este navegador não aceita avisos. Use o Chrome.');
  if(await Notification.requestPermission()!=='granted')throw new Error('Os avisos estão bloqueados. Libere nas configurações do navegador.');
  const r=await navigator.serviceWorker.ready;
  const chave=Uint8Array.from(atob(vapid.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  let s=await r.pushManager.getSubscription();
  if(s&&S.get('vapid','')!==vapid){await s.unsubscribe();s=null}
  s=s||await r.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:chave});
  await api('/loja/avisos',{metodo:'POST',corpo:{endpoint:s.endpoint,disp}});S.set('vapid',vapid);
}
async function desligarAvisos(){
  const r=await navigator.serviceWorker.getRegistration(),s=r&&await r.pushManager.getSubscription();
  if(!s)return;await api('/loja/avisos',{metodo:'POST',corpo:{endpoint:s.endpoint,remover:true}}).catch(()=>{});await s.unsubscribe();
}

/* ---------- Conta e mensagem ---------- */
const subtotal=(o,tipo)=>o.itens.filter(i=>!tipo||i.tipo===tipo).reduce((s,i)=>s+i.qtd*i.valor,0);
const totalOrc=o=>Math.max(0,subtotal(o)-(o.desconto||0));
const semPreco=o=>o.itens.filter(i=>!i.valor).length;
function textoZap(o,of){
  const v=o.veic,l=[],marca={urgente:'🔴',recomendado:'🟡','pode esperar':'🟢'};
  l.push(`*${of.nome||'Oficina'}*`);
  l.push(`Orçamento${o.num?` nº ${o.num}`:''}, ${new Date(o.data||Date.now()).toLocaleDateString('pt-BR')}`);
  l.push(`Olá${v.nome?' '+v.nome.split(' ')[0]:''}! Segue o orçamento do seu *${[v.modelo,v.ano].filter(Boolean).join(' ')}*${v.placa?` (${v.placa})`:''}.`,'');
  if((o.resumo||'').trim())l.push('🔎 *O que encontramos*',o.resumo.trim(),'');
  l.push('🔧 *Itens*');
  for(const p of Object.keys(marca))for(const i of o.itens.filter(i=>i.prio===p))l.push(`${marca[p]} ${i.desc}${i.qtd!==1?` (${String(i.qtd).replace('.',',')}x)`:''}: ${brl(i.qtd*i.valor)}`);
  l.push('');
  if(o.desconto)l.push(`Subtotal: ${brl(subtotal(o))}`,`Desconto: ${brl(o.desconto)}`);
  l.push(`*Total: ${brl(totalOrc(o))}*`);
  if(o.itens.some(i=>i.prio!=='urgente'))l.push('🔴 urgente · 🟡 recomendado · 🟢 pode esperar');
  if(o.pagamento)l.push(`Pagamento: ${o.pagamento}`);
  if(o.prazo)l.push(`Prazo: ${o.prazo}`);
  l.push(`Validade: ${o.validade||7} dias`,'','Responda *SIM* para aprovar ou chame para tirar dúvidas.');
  if(of.fone||of.end)l.push([of.fone,of.end].filter(Boolean).join(' · '));
  return l.join('\n');
}
async function copiarTexto(t){try{await navigator.clipboard.writeText(t);return true}catch(e){return false}}

/* ---------- Lista ---------- */
const linhaOrc=(o,atualId)=>`<button class="lin" data-id="${esc(o.id)}" ${o.id===atualId?'aria-current="true"':''}>${placa(o.placa)}<span class="carro">${esc([o.modelo,o.ano].filter(Boolean).join(' ')||'Sem modelo')}</span><span class="val">${brl(o.total)}</span>
  <span class="quem">${esc([o.num?'nº '+o.num:'',o.cliente,o.autor?'por '+o.autor:'',quando(o.atualizado)].filter(Boolean).join(' · '))}</span>${selo(o.status)}</button>`;
const combina=(o,b)=>!b||norm([o.placa,o.modelo,o.cliente,o.autor,o.num].join(' ')).includes(b);

/* ---------- Editor do orçamento (o mesmo nos dois apps) ---------- */
const PRIOS=['urgente','recomendado','pode esperar'];
const classePrio=p=>'p-'+String(p).split(' ')[0];
const qtdTxt=q=>String(q).replace('.',',');
const cabItem=i=>`<i class="${classePrio(i.prio)}"></i><span class="d">${esc(i.desc)||'Sem descrição'}</span><span class="s">${i.valor?brl(i.qtd*i.valor):'Falta preço'}</span><span class="q">${qtdTxt(i.qtd)} × ${i.valor?brl(i.valor):'sem preço'} · ${esc(i.prio)}${i.sug&&i.valor?' · preço sugerido':''}</span>`;
class Editor{
  constructor(el,mudou){
    this.el=el;this.mudou=mudou;
    el.addEventListener('input',e=>this.digitou(e));
    el.addEventListener('click',e=>{
      const a=e.target.closest('[data-add]'),r=e.target.closest('[data-tira]');
      if(a){const nome=a.dataset.add;this.o.itens.push({tipo:nome,desc:'',qtd:1,valor:0,prio:'recomendado',motivo:''});this.itens(this.o.itens.length-1);this.avisa();el.querySelector(`[data-k="${this.o.itens.length-1}"] [data-f=desc]`)?.focus()}
      if(r){this.o.itens.splice(+r.dataset.tira,1);this.itens();this.avisa()}
    });
  }
  abrir(o){
    this.o=o;
    this.el.innerHTML=`<div class="alertas"></div>
      <label for="edResumo">O que encontramos (o cliente lê isto)</label><textarea id="edResumo" data-c="resumo">${esc(o.resumo)}</textarea>
      <div class="itens"></div>
      <div class="lado"><div><label for="edDesc">Desconto (R$)</label><input id="edDesc" data-c="desconto" inputmode="decimal" value="${dec(o.desconto)}" placeholder="0,00"></div><div><label for="edPrazo">Prazo do serviço</label><input id="edPrazo" data-c="prazo" value="${esc(o.prazo)}" placeholder="ex.: 1 dia"></div></div>
      <div class="lado"><div><label for="edPag">Pagamento</label><input id="edPag" data-c="pagamento" value="${esc(o.pagamento)}" placeholder="ex.: 3x no cartão"></div><div><label for="edVal">Validade (dias)</label><input id="edVal" data-c="validade" inputmode="numeric" value="${esc(o.validade)}"></div></div>
      <div class="somas"></div>
      ${o.transcricao?`<details class="mais"><summary>O que o mecânico falou</summary><div class="fala">${esc(o.transcricao)}</div></details>`:''}
      <details class="mais"><summary>Ver a mensagem do cliente</summary><div class="zapmsg"></div></details>`;
    this.itens();
  }
  itens(aberto=-1){
    const abertos=new Set([...this.el.querySelectorAll('.item[open]')].map(d=>this.linhas?.[d.dataset.k]));
    this.linhas=[...this.o.itens];
    const li=(i,k)=>`<details class="item ${!i.valor?'falta':i.sug?'sug':''}" data-k="${k}" ${k===aberto||!i.valor||abertos.has(i)?'open':''}><summary>${cabItem(i)}</summary><div class="corpo">
      ${i.motivo?`<div class="mut">${esc(i.motivo)}</div>`:''}${i.sug&&i.valor?`<div class="mut sugn">Preço sugerido (${esc(i.sug)}). Confira.</div>`:''}
      <label>Descrição<input data-f="desc" value="${esc(i.desc)}"></label>
      <div class="campos"><label>Qtd.<input data-f="qtd" inputmode="decimal" value="${qtdTxt(i.qtd)}"></label><label>Valor unitário<input data-f="valor" inputmode="decimal" value="${dec(i.valor)}" placeholder="0,00"></label>
      <label>Prioridade<select data-f="prio">${PRIOS.map(p=>`<option ${p===i.prio?'selected':''}>${p}</option>`).join('')}</select></label></div>
      <button class="bt peq per" data-tira="${k}" style="margin-top:10px">Remover item</button></div></details>`;
    this.el.querySelector('.itens').innerHTML=[['peca','Peças','Adicionar peça'],['servico','Mão de obra','Adicionar serviço']].map(([t,nome,add])=>
      `<div class="grupo">${nome}<span data-sub="${t}"></span></div>${this.o.itens.map((i,k)=>i.tipo===t?li(i,k):'').join('')}<button class="bt peq" data-add="${t}" style="margin-top:10px">${ic('mais')}${add}</button>`).join('');
    this.contas();
  }
  digitou(e){
    const el=e.target,cx=el.closest('.item');
    if(el.dataset.c){const c=el.dataset.c;this.o[c]=c==='desconto'?num(el.value):el.value}
    else if(cx&&el.dataset.f){
      const i=this.o.itens[cx.dataset.k],f=el.dataset.f;
      if(f==='qtd'||f==='valor'){i[f]=num(el.value);if(f==='valor'){delete i.sug;cx.querySelector('.sugn')?.remove()}}else i[f]=el.value;
      cx.classList.toggle('falta',!i.valor);cx.classList.toggle('sug',!!(i.sug&&i.valor));cx.querySelector('summary').innerHTML=cabItem(i);
    }else return;
    this.contas();this.avisa();
  }
  contas(){
    const o=this.o,sp=semPreco(o),sg=o.itens.filter(i=>i.sug&&i.valor).length;
    for(const t of['peca','servico'])this.el.querySelector(`[data-sub=${t}]`).textContent=subtotal(o,t)?brl(subtotal(o,t)):'';
    this.el.querySelector('.somas').innerHTML=(o.desconto?`<div class="soma" style="margin-top:14px"><span>Subtotal</span><span>${brl(subtotal(o))}</span></div><div class="soma"><span>Desconto</span><span>− ${brl(o.desconto)}</span></div>`:'')+`<div class="soma tot"><span>Total</span><span>${brl(totalOrc(o))}</span></div>`;
    this.el.querySelector('.alertas').innerHTML=[...(sp?[`${sp===1?'1 item está':sp+' itens estão'} sem preço.`]:[]),...(sg?[`${sg===1?'1 preço foi sugerido':sg+' preços foram sugeridos'} por itens parecidos. Confira.`]:[]),...(o.alertas||[])].map(a=>`<div class="aviso">${esc(a)}</div>`).join('');
    this.el.querySelector('.zapmsg').textContent=textoZap(o,OFICINA());
  }
  avisa(){this.mudou(this.o)}
}
const nomeEvento={criado:'fez o orçamento',alterado:'alterou o orçamento',autorizado:'autorizou',devolvido:'pediu correção',enviado:'enviou ao cliente',aprovado:'marcou como aprovado pelo cliente',recusado:'marcou como recusado pelo cliente'};
const linhaDoTempo=ev=>`<ol class="linha-tempo">${(ev||[]).map(e=>`<li><b>${esc(e.quem)}</b> ${nomeEvento[e.tipo]||esc(e.tipo)} <span class="mut">${quando(e.quando)}</span>${e.texto?`<q>${esc(e.texto)}</q>`:''}</li>`).join('')}</ol>`;
/* Só o que é do orçamento em si (sem situação, eventos etc.), para salvar e para comparar */
const conteudo=o=>({veic:o.veic,resumo:o.resumo||'',transcricao:o.transcricao||'',alertas:o.alertas||[],itens:o.itens,desconto:o.desconto||0,pagamento:o.pagamento||'',validade:String(o.validade||''),prazo:o.prazo||''});
const cabecaOrc=o=>`<div class="ficha">${placa(o.veic.placa,true)}<div><div class="nome">${esc([o.veic.modelo,o.veic.ano].filter(Boolean).join(' '))}</div><div>${esc(o.veic.nome||'Cliente sem nome')}</div><div class="mut">${esc([foneTxt(o.veic.fone),o.veic.km?(/^\d+$/.test(o.veic.km)?Number(o.veic.km).toLocaleString('pt-BR'):o.veic.km)+' km':''].filter(Boolean).join(' · '))}</div></div></div>`;

/* ---------- Vídeos guardados ---------- */
const baixados=new Map(); // "orc/n" → File
/* Baixa um vídeo do servidor mostrando a porcentagem */
async function baixarVideo(o,v,progresso=()=>{}){
  const k=o.id+'/'+v.n;
  if(baixados.has(k))return baixados.get(k);
  const r=await api(`/loja/orc/${o.id}/video/${v.n}`,{ms:300000});
  const partes=[];let n=0;const l=r.body.getReader();
  for(;;){const{done,value}=await l.read();if(done)break;partes.push(value);n+=value.length;progresso(Math.min(99,Math.round(100*n/v.bytes)))}
  if(n!==v.bytes)throw new Error('O vídeo não veio inteiro. Tente de novo.');
  const f=new File(partes,`orcamento-${o.num||'novo'}-${v.n+1}.${/webm/.test(v.mime)?'webm':'mp4'}`,{type:v.mime});
  baixados.set(k,f);return f;
}
function mostrarVids(el,o,pegar=baixarVideo){
  const vs=o.videos||[];
  el.innerHTML=vs.length?`<div class="vids">${vs.map((v,i)=>v.estado==='pronto'?`<div data-n="${i}"><button class="vid">${ic('tocar')}Ver vídeo ${i+1}<small>${(v.bytes/1048576).toFixed(1).replace('.',',')} MB</small></button></div>`:`<div class="mut">Vídeo ${i+1}: ${v.estado==='recebendo'?'ainda está chegando':'já foi apagado para liberar espaço'}</div>`).join('')}</div>`:'';
  el.onclick=async e=>{
    const b=e.target.closest('.vid');if(!b||b.disabled)return;const cx=b.parentElement,v=vs[cx.dataset.n];b.disabled=true;
    try{const f=await pegar(o,v,p=>{b.querySelector('small').textContent=p+'%'});const u=URL.createObjectURL(f);
      cx.innerHTML=`<video controls playsinline autoplay src="${u}"></video><a class="mut" download="${esc(f.name)}" href="${u}">Baixar este vídeo</a>`}
    catch(x){toast(x.message);b.disabled=false}
  };
}
/* Manda ao cliente. Devolve true se o WhatsApp foi aberto. O navegador só deixa compartilhar logo após um toque,
   por isso, quando o vídeo demora a baixar, aparece uma janela com o botão final. */
async function mandarComVideos(o,texto,pegar,progresso){
  const vs=(o.videos||[]).filter(v=>v.estado==='pronto');
  const teste=new File(['x'],'x.mp4',{type:'video/mp4'});
  if(!vs.length||!(navigator.canShare&&navigator.canShare({files:[teste]}))){
    if(vs.length&&!await perguntar({titulo:'Enviar só o texto?',texto:'Este aparelho não manda vídeo direto para o WhatsApp. Para mandar os vídeos, use o celular ou baixe cada um e anexe na conversa.',sim:'Enviar o texto',classe:'zap'}))return false;
    return mandarTexto(o,texto);
  }
  const fs=[];
  for(let i=0;i<vs.length;i++)fs.push(await pegar(o,vs[i],p=>progresso(`Baixando vídeo ${i+1} de ${vs.length}: ${p}%`)));
  progresso('');
  if(!navigator.userActivation?.isActive&&!await perguntar({titulo:'Vídeos prontos',texto:'Escolha o WhatsApp e depois o cliente. O texto também fica copiado, caso precise colar.',sim:'Abrir o WhatsApp',classe:'zap'}))return false;
  copiarTexto(texto);
  try{await navigator.share({files:fs,text:texto});return true}
  catch(e){if(e.name!=='AbortError')toast('Não deu para compartilhar os vídeos. Tente enviar só o texto.');return false}
}
function mandarTexto(o,texto){
  const u=`https://wa.me/${foneWa(o.veic.fone)}?text=${encodeURIComponent(texto)}`;
  if(!window.open(u,'_blank'))location.href=u;
  return true;
}

/* ---------- Tabela de preços: colar do Excel e importar planilha ---------- */
// aceita "desc ; valor", "desc<TAB>valor" (colado do Excel) e "desc 100,00"
function linhaCat(l){
  l=String(l||'').trim();if(!l)return null;
  let p=l.includes(';')?l.split(';'):l.includes('\t')?l.split('\t'):null;
  if(p){const cols=p.map(x=>x.trim()).filter(x=>x!=='');if(!cols.length)return null;
    const vi=[...cols.keys()].reverse().find(i=>i>0&&/^(R\$\s*)?-?[\d.]*\d(,\d+)?$/.test(cols[i].replace(/\s/g,'')));
    if(vi==null)return{desc:cols[0],valor:0};
    const desc=cols.slice(0,vi).filter(x=>!/^\d+$/.test(x)||cols.slice(0,vi).length===1).join(' ').trim()||cols[0];
    return{desc,valor:num(cols[vi])}}
  const m=l.match(/^(.*?)[\s|]+(R\$\s*)?(\d{1,3}(\.\d{3})*,\d{2}|\d+([.,]\d{1,2})?)$/);
  return m?{desc:m[1].trim(),valor:num(m[3])}:{desc:l,valor:0};
}
const ehNum=v=>{if(typeof v==='number')return true;const t=String(v??'').replace(/[R$\s]/g,'');return /^-?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/.test(t)||/^-?\d+\.\d{1,2}$/.test(t)};
const valorDe=v=>typeof v==='number'?v:(/^-?\d+\.\d{1,2}$/.test(String(v).trim())?parseFloat(v):num(v));
async function lerPlanilha(f){
  const nome=f.name.toLowerCase();
  if(/\.(xlsx|xls|ods)$/.test(nome)){
    if(!window.XLSX)await new Promise((ok,no)=>{const sc=document.createElement('script');sc.src='https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';sc.onload=ok;sc.onerror=()=>no(new Error('sem internet para abrir Excel'));document.head.appendChild(sc)});
    const wb=XLSX.read(await f.arrayBuffer(),{type:'array'});
    // a aba com mais linhas
    let melhor=[];for(const n of wb.SheetNames){const r=XLSX.utils.sheet_to_json(wb.Sheets[n],{header:1,raw:true,defval:''});if(r.length>melhor.length)melhor=r}
    return melhor;
  }
  const buf=await f.arrayBuffer();
  let txt=new TextDecoder('utf-8').decode(buf);
  if(txt.includes('�'))txt=new TextDecoder('windows-1252').decode(buf); // planilhas antigas do Windows
  const linhas=txt.split(/\r?\n/).filter(l=>l.trim());
  const amostra=linhas.slice(0,30);
  const sep=[';','\t','|',','].map(c=>({c,n:amostra.filter(l=>l.split(c).length>1).length})).sort((a,b)=>b.n-a.n)[0].c;
  return linhas.map(l=>{ // respeita aspas
    const out=[];let cur='',q=false;for(const ch of l){if(ch==='"'){q=!q;continue}if(ch===sep&&!q){out.push(cur);cur='';continue}cur+=ch}out.push(cur);return out.map(x=>x.trim())});
}
function acharColunas(rows){
  const sem=t=>String(t??'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();
  // cabeçalho: uma das 10 primeiras linhas com cara de títulos
  for(let h=0;h<Math.min(10,rows.length);h++){
    const r=rows[h].map(sem);
    const pv=r.findIndex(c=>/(preco|valor|vlr|pr\.?).*(venda|vend)|^venda$|preco venda|valor venda/.test(c));
    const pp=pv>=0?pv:r.findIndex(c=>/preco|valor|vlr|unit/.test(c)&&!/custo|compra|total|desc(onto)?$/.test(c));
    const d=r.findIndex(c=>/descri|produto|peca|servico|nome|item|historico/.test(c)&&!/cod/.test(c));
    if(pp>=0&&d>=0)return{ini:h+1,d,p:pp,cab:true};
  }
  // sem cabeçalho: preço = coluna mais numérica com centavos; descrição = coluna com textos mais longos
  const n=Math.max(...rows.slice(0,50).map(r=>r.length));let p=-1,pBest=0,d=-1,dBest=0;
  for(let c=0;c<n;c++){
    const vals=rows.slice(0,200).map(r=>r[c]).filter(v=>v!==''&&v!=null);
    const nums=vals.filter(ehNum),dec=vals.filter(v=>typeof v==='number'?v%1!==0:/[.,]\d{2}$/.test(String(v)));
    const sc=nums.length+dec.length;if(sc>pBest&&nums.length>vals.length*0.6){pBest=sc;p=c}
    const txt=vals.filter(v=>!ehNum(v));const med=txt.reduce((a,v)=>a+String(v).length,0)/(txt.length||1);
    if(txt.length>vals.length*0.6&&med>dBest){dBest=med;d=c}
  }
  return p>=0&&d>=0?{ini:0,d,p,cab:false}:null;
}
/* Lê a planilha e devolve os itens com preço */
async function itensDaPlanilha(f){
  const rows=await lerPlanilha(f),col=acharColunas(rows);
  if(!col)throw new Error('Não achei as colunas de descrição e preço. Confira se a planilha tem essas duas colunas.');
  const itens=rows.slice(col.ini).map(r=>({desc:String(r[col.d]??'').replace(/\s+/g,' ').trim(),valor:valorDe(r[col.p])})).filter(x=>x.desc&&x.valor>0&&!/^total/i.test(x.desc));
  if(!itens.length)throw new Error('A planilha não tem itens com preço.');
  return itens;
}
/* Junta itens novos na tabela: atualiza os iguais e acrescenta os outros */
function juntarTabela(atuais,itens){
  const idx=new Map(atuais.map((c,i)=>[norm(c.desc),i]));let novos=0,mudados=0;
  for(const it of itens){const k=norm(it.desc);if(idx.has(k)){const a=atuais[idx.get(k)];if(a.valor!==it.valor){a.valor=it.valor;mudados++}}else{idx.set(k,atuais.length);atuais.push({desc:it.desc,valor:it.valor});novos++}}
  return{novos,mudados};
}

/* ---------- Lista + orçamento aberto (o botão voltar do celular fecha o orçamento) ---------- */
let painelAberto=false;
function abrirPainel(){
  $('duas').classList.add('aberto');
  if(!painelAberto){painelAberto=true;history.pushState({orc:1},'')}
  scrollTo(0,0);
}
const fecharPainel=()=>{if(painelAberto)history.back()};
addEventListener('popstate',async()=>{
  if(!painelAberto)return;
  if(!await podeSair()){history.pushState({orc:1},'');return}
  painelAberto=false;$('duas').classList.remove('aberto');aoFechar();
});
const vazioOrc='<div class="folha vazio"><b>Nenhum orçamento aberto</b>Escolha um na lista.</div>';
/* Impede dois toques no mesmo botão enquanto o servidor responde */
async function ocupar(b,fn){if(b.disabled)return;b.disabled=true;try{await fn()}catch(e){toast(e.message||'Algo deu errado. Tente de novo.')}finally{b.disabled=false}}
