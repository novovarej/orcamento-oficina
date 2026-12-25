/* App do dono: recebe os orçamentos da equipe, autoriza, pede correção ou envia ao cliente */
let acesso=S.get('acesso',{codigo:'',nome:''}),est=S.get('estado',null),atual=null,sujo=false,filtro='autorizar',aba='orcs',editor=null;
let tab=null,tabRev=0; // tabela de preços em edição
const DISP=S.get('disp','')||(()=>{const d=novoId();S.set('disp',d);return d})();
const CODIGO=()=>acesso.codigo;
const OFICINA=()=>est?est.oficina:{};
const quem=()=>acesso.nome||'Dono';

async function sincronizar(){
  if(!acesso.codigo)return;
  try{
    const r=await api('/loja/estado?rev='+(est?est.rev:''));
    if(!r.igual){est=r;S.set('estado',est);desenhar()}
    $('sinal').textContent='';
    if(atual&&!sujo){const s=est.orcs.find(o=>o.id===atual.id);if(s&&(s.versao!==atual.versao||s.videos!==atual.videos.length||atual.videos.some(v=>v.estado==='recebendo')))await abrirOrc(atual.id,true)}
  }catch(e){
    if(e.status===402)pedirEntrada(e.message+' Toque em Entrar para usar neste.');
    else if(e.status===401||e.status===403)pedirEntrada('Este código não vale mais.');
    else $('sinal').textContent=e.status===0?'Sem internet':'Servidor indisponível';
  }
}

/* ---------- Entrada ---------- */
function pedirEntrada(msg=''){$('entrada').hidden=false;$('entErro').textContent=msg;$('entCod').value=acesso.codigo;$('entNome').value=acesso.nome}
$('fEntrada').onsubmit=async e=>{
  e.preventDefault();const b=e.target.querySelector('button'),codigo=$('entCod').value.trim().toUpperCase();
  b.disabled=true;$('entErro').textContent='';
  try{
    const r=await api('/ping',{codigo}).catch(async x=>{
      if(x.status!==402)throw x;
      if(!await perguntar({titulo:'Usar o app neste aparelho?',texto:'O plano inclui um aparelho do dono. O outro vai sair do app, e nada se perde.',sim:'Usar neste'}))throw x;
      await api('/trocar-aparelho',{metodo:'POST',codigo});return{papel:'dono'};
    });
    if(r.papel!=='dono')throw new Error('Este código é da equipe. O app da equipe fica em '+location.host);
    if(codigo!==acesso.codigo)est=null;
    acesso={codigo,nome:$('entNome').value.trim()};S.set('acesso',acesso);$('entrada').hidden=true;await sincronizar();
  }catch(x){$('entErro').textContent=x.message}
  b.disabled=false;
};

/* ---------- Lista ---------- */
const FILTROS={autorizar:['Para autorizar',o=>o.status==='aguardando'],enviar:['Para enviar',o=>o.status==='autorizado'],cliente:['Com o cliente',o=>o.status==='enviado'],corrigir:['Em correção',o=>o.status==='devolvido'],fim:['Fechados',o=>['aprovado','recusado'].includes(o.status)],todos:['Todos',()=>true]};
const VAZIOS={autorizar:['Tudo em dia','Quando a equipe mandar um orçamento, ele aparece aqui.'],enviar:['Nada para enviar','Os orçamentos que você autorizar ficam aqui até irem ao cliente.'],cliente:['Ninguém respondendo','Aqui ficam os orçamentos que já foram ao cliente.'],corrigir:['Nada em correção','Aqui ficam os que você devolveu para a equipe.'],fim:['Nenhum fechado ainda','Marque nos orçamentos enviados se o cliente aprovou ou recusou.'],todos:['Nenhum orçamento ainda','Mande o link de acesso para a equipe na aba Oficina.']};
function desenharLista(){
  const t=est?est.orcs:[],b=norm($('busca').value);
  $('filtros').innerHTML=Object.entries(FILTROS).map(([k,[n,f]])=>{const q=t.filter(f).length;return`<button data-f="${k}" aria-pressed="${k===filtro}">${n}${q&&k!=='todos'?' '+q:''}</button>`}).join('');
  // buscando, procura em todos; a fila de autorizar mostra o mais antigo primeiro
  let l=t.filter(b?()=>true:FILTROS[filtro][1]).filter(o=>combina(o,b));
  if(filtro==='autorizar'&&!b)l=l.slice().reverse();
  const v=b?['Nada encontrado','Confira a placa ou o nome.']:VAZIOS[filtro];
  $('lista').innerHTML=l.length?`<div class="lista">${l.map(o=>linhaOrc(o,atual?.id)).join('')}</div>`:`<div class="folha vazio"><b>${v[0]}</b>${v[1]}</div>`;
}
$('lista').onclick=e=>{const b=e.target.closest('.lin');if(b)abrirOrc(b.dataset.id)};
$('filtros').onclick=e=>{const b=e.target.closest('button');if(b){filtro=b.dataset.f;desenharLista()}};
$('busca').oninput=desenharLista;

/* ---------- Orçamento ---------- */
async function abrirOrc(id,silencioso){
  if(!silencioso&&!await podeSair())return;
  try{
    const o=await api('/loja/orc/'+id);
    if(silencioso&&(sujo||!atual||atual.id!==id))return;
    if(silencioso&&o.versao===atual.versao){atual.videos=o.videos;return mostrarVids($('oVids'),atual)} // só chegou mais vídeo: não mexe no que está aberto
    atual=o;sujo=false;mostrarOrc();if(!silencioso)abrirPainel();desenharLista();
  }catch(e){toast(e.message)}
}
function mostrarOrc(){
  const o=atual;if(!o){$('orc').innerHTML=vazioOrc;return}
  const dev=o.status==='devolvido'&&o.eventos.filter(e=>e.tipo==='devolvido').pop();
  $('orc').innerHTML=`<button class="voltar" id="oVolta">${ic('volta')}Orçamentos</button>
    <div class="folha">${cabecaOrc(o)}<div class="meta">${selo(o.status)}<span>nº ${o.num} · por ${esc(o.autor)} · ${quando(o.data)}</span></div></div>
    ${dev?`<div class="aviso info">Você pediu: ${esc(dev.texto)}</div>`:''}
    <div class="folha" id="oVids" ${o.videos.length?'':'hidden'}></div>
    <div class="folha"><div id="oEd"></div>
      <details class="mais"><summary>Histórico</summary>${linhaDoTempo(o.eventos)}</details>
      <button class="bt per" data-a="excluir" style="margin:8px 0 4px">Excluir orçamento</button></div>
    <div class="barra" id="oBarra"></div>`;
  $('oVolta').onclick=fecharPainel;mostrarVids($('oVids'),o);
  editor=new Editor($('oEd'),()=>{if(!sujo){sujo=true;barra()}else $('oTot').textContent=brl(totalOrc(atual))});
  editor.abrir(o);barra();
}
function barra(){
  const o=atual,b=(a,t,c='',i='')=>`<button class="bt ${c}" data-a="${a}">${i?ic(i):''}${t}</button>`;
  const enviar=t=>o.videos.some(v=>v.estado==='pronto')?`${b('video',t,'zap','enviar')}`:`${b('texto',t,'zap','enviar')}`;
  const soTexto=o.videos.some(v=>v.estado==='pronto')?b('texto','Só o texto'):b('copiar','Copiar texto');
  let h;
  if(['aguardando','devolvido'].includes(o.status))h=`${b('autorizar','Autorizar','pri','certo')}<div class="dois">${enviar('Eu mesmo envio')}${o.status==='devolvido'?soTexto:b('devolver','Pedir correção','','corrigir')}</div>`;
  else if(o.status==='autorizado')h=`${enviar('Enviar ao cliente')}<div class="dois">${soTexto}${b('devolver','Pedir correção','','corrigir')}</div>`;
  else h=`<div class="dois">${b('aprovado','Cliente aprovou',o.status==='aprovado'?'esc':'','certo')}${b('recusado','Cliente recusou',o.status==='recusado'?'esc':'','x')}</div><div class="dois">${enviar('Enviar de novo').replace(' zap','')}${soTexto}</div>`;
  $('oBarra').innerHTML=`<div class="total"><span>Total</span><b id="oTot">${brl(totalOrc(o))}</b></div>${sujo?b('salvar','Salvar alterações','esc'):''}${h}`;
}
async function gravar(){if(sujo){atual=await api('/loja/orc/'+atual.id,{metodo:'PUT',corpo:{dados:conteudo(atual),versao:atual.versao,quem:quem(),disp:DISP}});sujo=false}}
async function acao(a,texto){
  try{atual=await api(`/loja/orc/${atual.id}/acao`,{metodo:'POST',corpo:{acao:a,texto,versao:atual.versao,quem:quem()}})}
  catch(e){if(e.status===409)await abrirOrc(atual.id,true);throw e} // a equipe mexeu: mostra a versão atual para conferir de novo
}
async function conferirPrecos(){const n=semPreco(atual);if(!atual.itens.length){toast('Este orçamento está sem itens');return false}return !n||await perguntar({titulo:n===1?'1 item está sem preço':n+' itens estão sem preço',texto:'Quer continuar assim mesmo?',sim:'Continuar'})}
$('orc').addEventListener('click',e=>{
  const b=e.target.closest('[data-a]');if(!b)return;const a=b.dataset.a;
  ocupar(b,async()=>{
    if(a==='copiar')return toast(await copiarTexto(textoZap(atual,OFICINA()))?'Texto copiado':'Não deu para copiar');
    if(a==='excluir'){
      if(!await perguntar({titulo:'Excluir este orçamento?',texto:'Ele some para você e para a equipe, com os vídeos. Não dá para recuperar.',sim:'Excluir'}))return;
      await api('/loja/orc/'+atual.id,{metodo:'DELETE'});sujo=false;atual=null;mostrarOrc();fecharPainel();toast('Orçamento excluído');return sincronizar();
    }
    if(a==='salvar'){await gravar();toast('Alterações salvas')}
    if(a==='devolver'){
      const t=await perguntar({titulo:'O que precisa corrigir?',campo:'Recado para '+atual.autor,sim:'Devolver'});if(!t)return;
      await gravar();await acao('devolver',t);toast('Devolvido para '+atual.autor);
    }
    if(a==='autorizar'){if(!await conferirPrecos())return;await gravar();await acao('autorizar');toast('Autorizado. '+atual.autor+' já pode enviar.')}
    if(a==='video'||a==='texto'){
      if(!await conferirPrecos())return;
      await gravar();
      const t=textoZap(atual,OFICINA()),foi=a==='video'?await mandarComVideos(atual,t,baixarVideo,p=>$('sinal').textContent=p):mandarTexto(atual,t);
      $('sinal').textContent='';if(foi)await acao('enviado');
    }
    if(a==='aprovado'||a==='recusado'){await gravar();await acao(a)}
    mostrarOrc();await sincronizar();
  });
});
async function podeSair(){
  if(!sujo||!atual)return true;
  if(!await perguntar({titulo:'Sair sem salvar?',texto:'As alterações deste orçamento serão perdidas.',sim:'Sair sem salvar',nao:'Continuar aqui'}))return false;
  sujo=false;return true;
}
function aoFechar(){atual=null;sujo=false;mostrarOrc();desenharLista()}

/* ---------- Resumo do mês ---------- */
let mes=new Date(new Date().getFullYear(),new Date().getMonth(),1);
async function desenharResumo(){
  const el=$('aba-resumo'),fim=new Date(mes.getFullYear(),mes.getMonth()+1,1),nome=mes.toLocaleDateString('pt-BR',{month:'long',year:'numeric'}),este=fim>new Date(),qual=mes;
  let r;try{r=await api(`/loja/resumo?ini=${mes.toISOString()}&fim=${fim.toISOString()}`)}catch(e){el.innerHTML=`<div class="folha vazio"><b>Resumo indisponível</b>${esc(e.message)}</div>`;return}
  if(qual!==mes)return;
  const de=(...s)=>r.status.filter(x=>s.includes(x.status)).reduce((a,x)=>({n:a.n+x.n,total:a.total+x.total}),{n:0,total:0});
  const ap=de('aprovado'),re=de('recusado'),tudo=de(...Object.keys(SITUACAO)),resp=ap.n+re.n;
  const lin=(t,x)=>`<tr><td>${t}</td><td>${x.n}</td><td>${brl(x.total)}</td></tr>`;
  el.innerHTML=`<div style="display:flex;align-items:center;gap:8px;margin-bottom:12px"><h2 style="flex:1">${esc(nome[0].toUpperCase()+nome.slice(1))}</h2><button class="bt peq" data-m="-1">Mês anterior</button>${este?'':'<button class="bt peq" data-m="1">Próximo</button>'}</div>
    ${tudo.n?`<div class="folha"><p style="margin:0;font-size:18px">Os clientes aprovaram <b>${brl(ap.total)}</b>${resp?`, ${Math.round(100*ap.n/resp)}% ${resp===1?'do único orçamento respondido':`dos ${resp} orçamentos respondidos`}`:''}.</p>
      <table style="margin-top:12px"><thead><tr><th>Situação</th><th>Qtd.</th><th>Valor</th></tr></thead><tbody>${lin('Aprovados',ap)}${lin('Recusados',re)}${lin('Com o cliente',de('enviado'))}${lin('Na oficina',de('aguardando','autorizado','devolvido'))}</tbody></table></div>
    <div class="folha"><h3>Por funcionário</h3><table><thead><tr><th>Nome</th><th>Feitos</th><th>Aprovados</th><th>Valor aprovado</th></tr></thead><tbody>${r.autores.map(a=>`<tr><td>${esc(a.autor)}</td><td>${a.n}</td><td>${a.aprovados}</td><td>${brl(a.valor)}</td></tr>`).join('')}</tbody></table></div>`:'<div class="folha vazio"><b>Sem orçamentos neste mês</b>Os números aparecem quando a equipe começar a mandar.</div>'}`;
}
$('aba-resumo').onclick=e=>{const m=e.target.dataset.m;if(m){mes=new Date(mes.getFullYear(),mes.getMonth()+Number(m),1);desenharResumo()}};

/* ---------- Tabela de preços ---------- */
let tabMudou=false;
async function abrirPrecos(){
  const el=$('aba-precos');
  if(!tabMudou){try{const t=await api('/loja/tabela');tab=t.itens;tabRev=t.rev}catch(e){el.innerHTML=`<div class="folha vazio"><b>Tabela indisponível</b>${esc(e.message)}</div>`;return}}
  el.innerHTML=`<h2>Tabela de preços</h2><p class="mut">A IA usa estes preços nos orçamentos. Preço corrigido em orçamento autorizado entra aqui sozinho.</p>
    <div class="bts dois"><button class="bt" id="pNovo">${ic('mais')}Adicionar item</button><button class="bt" id="pImp">Importar planilha</button></div><input type="file" id="pArq" accept=".csv,.txt,.tsv,.xlsx,.xls,.ods" hidden>
    <div class="busca" style="margin:12px 0">${ic('busca')}<input id="pBusca" type="search" placeholder="Buscar item" aria-label="Buscar item"></div>
    <div class="folha" id="pLista"></div><div class="barra" id="pBarra"><button class="bt pri" id="pSalvar">Salvar tabela</button></div>`;
  listarPrecos();
  $('pBusca').oninput=listarPrecos;
  $('pNovo').onclick=()=>{tab.unshift({desc:'',valor:0});$('pBusca').value='';mudouTab();listarPrecos();$('pLista').querySelector('input')?.focus()};
  $('pImp').onclick=()=>$('pArq').click();
  $('pArq').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;try{const it=await itensDaPlanilha(f),r=juntarTabela(tab,it);mudouTab();listarPrecos();toast(`${it.length} itens lidos: ${r.novos} novos, ${r.mudados} com preço novo. Confira e salve.`)}catch(x){toast(x.message)}};
  $('pSalvar').onclick=e=>ocupar(e.currentTarget,async()=>{const t=await api('/loja/tabela',{metodo:'PUT',corpo:{itens:tab.filter(i=>i.desc.trim()),rev:tabRev}});tab=t.itens;tabRev=t.rev;tabMudou=false;$('pBarra').hidden=true;listarPrecos();toast('Tabela salva')});
}
function mudouTab(){tabMudou=true;$('pBarra').hidden=false}
function listarPrecos(){
  const b=norm($('pBusca').value),l=tab.map((i,k)=>[i,k]).filter(([i])=>!b||norm(i.desc).includes(b)),MAX=150;$('pBarra').hidden=!tabMudou;
  $('pLista').innerHTML=l.length?l.slice(0,MAX).map(([i,k])=>`<div data-k="${k}" style="display:grid;grid-template-columns:1fr 104px 40px;gap:6px;margin-bottom:6px"><input data-f="desc" value="${esc(i.desc)}" aria-label="Descrição"><input data-f="valor" inputmode="decimal" value="${dec(i.valor)}" placeholder="0,00" aria-label="Preço de ${esc(i.desc)}" style="text-align:right"><button data-x class="voltar" style="padding:0;margin:0;justify-content:center;color:var(--erro)" aria-label="Remover ${esc(i.desc)}">${ic('x')}</button></div>`).join('')+(l.length>MAX?`<div class="mut">Mostrando ${MAX} de ${l.length}. Use a busca para achar os outros.</div>`:''):`<div class="vazio"><b>${tab.length?'Nenhum item com essa busca':'A tabela está vazia'}</b>${tab.length?'':'Importe sua planilha do Excel ou adicione item por item.'}</div>`;
}
$('aba-precos').addEventListener('input',e=>{const k=e.target.closest('[data-k]')?.dataset.k;if(k==null)return;tab[k][e.target.dataset.f]=e.target.dataset.f==='valor'?num(e.target.value):e.target.value;mudouTab()});
$('aba-precos').addEventListener('click',e=>{const x=e.target.closest('[data-x]');if(x){tab.splice(+x.closest('[data-k]').dataset.k,1);mudouTab();listarPrecos()}});

/* ---------- Oficina ---------- */
function celulares(){
  const l=est.aparelhos||[],ativos=l.filter(a=>a.estado==='ativo').length;
  const lin=a=>`<tr><td><b>${esc(a.nome||'Sem nome')}</b><div class="mut">${a.estado==='ativo'?'usou '+quando(a.visto):'fora do app'}</div></td><td><button class="bt peq ${a.estado==='ativo'?'per':''}" data-disp="${esc(a.disp)}" data-liberar="${a.estado==='ativo'?'':1}" style="margin-left:auto">${a.estado==='ativo'?'Tirar':'Liberar'}</button></td></tr>`;
  return `<h3 style="margin-top:20px">Celulares da equipe: ${ativos} de ${est.limite}</h3>${l.length?`<table>${l.map(lin).join('')}</table>`:'<p class="mut" style="margin:4px 0 0">O primeiro funcionário que abrir o link ocupa a vaga.</p>'}
    ${ativos>=est.limite?'<p class="mut" style="margin:8px 0 0">Todas as vagas estão em uso. Cada celular a mais custa R$ 99 por mês.</p>':''}`;
}
const linkEquipe=()=>`${location.origin}/#acesso=${est.oficinaCodigo}-${est.equipe}`;
async function desenharOficina(){
  const el=$('aba-oficina');if(!est){el.innerHTML='<div class="folha vazio"><b>Sem conexão</b>Abra de novo quando a internet voltar.</div>';return}
  const o=est.oficina,lig=await avisosLigados(),c=(k,t,x='')=>`<label for="f_${k}">${t}</label><input id="f_${k}" data-o="${k}" value="${esc(o[k])}" ${x}>`;
  el.innerHTML=`<div class="folha"><h2>Equipe</h2><p class="mut" style="margin:0">Mande este link para o funcionário. Quem abrir já entra no app da equipe e manda os orçamentos para você. Cada aparelho ocupa uma vaga.</p>
      <div class="bts dois"><button class="bt pri" id="eMandar">Mandar link</button><button class="bt" id="eCopiar">Copiar link</button></div>
      ${celulares()}
      <label class="chave"><span>Só sai com a minha autorização<small>Desligado, a equipe pode enviar ao cliente direto</small></span><input type="checkbox" id="eExigir" ${o.exigir?'checked':''}></label>
      <button class="bt per" id="eTrocar" style="margin-top:16px">Trocar o link da equipe</button><p class="mut">Use quando alguém sair da oficina. O link atual para de funcionar em todos os aparelhos.</p></div>
    <div class="folha"><h2>Avisos</h2><label class="chave" style="margin-top:0"><span>Avisar neste aparelho<small>Quando chegar orçamento para autorizar</small></span><input type="checkbox" id="eAvisos" ${lig?'checked':''}></label></div>
    <form class="folha" id="eDados"><h2>Dados no orçamento</h2>${c('nome','Nome da oficina')}<div class="lado"><div>${c('fone','Telefone','inputmode="tel"')}</div><div>${c('cnpj','CNPJ')}</div></div>${c('end','Endereço')}${c('pagamento','Formas de pagamento','placeholder="ex.: Pix ou 3x no cartão"')}
      <div class="lado"><div>${c('validade','Validade (dias)','inputmode="numeric"')}</div><div><label for="f_proximo">Próximo número</label><input id="f_proximo" inputmode="numeric" value="${est.proximo}"></div></div>
      <button class="bt pri" style="margin-top:16px">Salvar dados</button></form>
    <div class="folha"><h2>Seu acesso</h2><div class="mut">Você entra como ${esc(quem())}. Versão ${VERSAO}</div><button class="bt" id="eSair" style="margin-top:10px">Sair deste aparelho</button></div>`;
  el.querySelectorAll('[data-disp]').forEach(b=>b.onclick=()=>ocupar(b,async()=>{
    const liberar=!!b.dataset.liberar;
    if(!liberar&&!await perguntar({titulo:'Tirar este celular?',texto:'Ele para de funcionar com a oficina e a vaga fica livre para outro.',sim:'Tirar'}))return;
    await api('/loja/aparelho',{metodo:'POST',corpo:{disp:b.dataset.disp,liberar}});await sincronizar();desenharOficina();
  }));
  $('eCopiar').onclick=async()=>toast(await copiarTexto(linkEquipe())?'Link copiado':'Não deu para copiar');
  $('eMandar').onclick=()=>{const t=`Acesso ao app de orçamentos da oficina:\n${linkEquipe()}`;navigator.share?navigator.share({text:t}).catch(()=>{}):window.open('https://wa.me/?text='+encodeURIComponent(t),'_blank')};
  $('eExigir').onchange=async e=>{const x=e.target;x.disabled=true;try{await api('/loja/oficina',{metodo:'PUT',corpo:{exigir:x.checked}});await sincronizar()}catch(y){x.checked=!x.checked;toast(y.message)}x.disabled=false};
  $('eTrocar').onclick=e=>ocupar(e.currentTarget,async()=>{if(!await perguntar({titulo:'Trocar o link da equipe?',texto:'Todos os funcionários vão precisar abrir o link novo para continuar.',sim:'Trocar'}))return;await api('/loja/novo-codigo',{metodo:'POST'});await sincronizar();desenharOficina();toast('Link trocado. Mande o novo para a equipe.')});
  $('eAvisos').onchange=async e=>{const x=e.target;x.disabled=true;try{if(x.checked){await ligarAvisos(est.vapid,DISP);toast('Avisos ligados')}else await desligarAvisos()}catch(y){x.checked=false;toast(y.message)}x.disabled=false;convite()};
  $('eDados').onsubmit=e=>{e.preventDefault();ocupar(e.target.querySelector('button'),async()=>{const n=parseInt($('f_proximo').value)||0;await api('/loja/oficina',{metodo:'PUT',corpo:{...Object.fromEntries([...el.querySelectorAll('[data-o]')].map(i=>[i.dataset.o,i.value.trim()])),...(n!==est.proximo?{proximo:n}:{})}});await sincronizar();toast('Dados salvos')})};
  $('eSair').onclick=async()=>{if(!await perguntar({titulo:'Sair deste aparelho?',texto:'Para entrar de novo você vai precisar do código do dono.',sim:'Sair'}))return;await desligarAvisos().catch(()=>{});for(const k of['acesso','estado'])localStorage.removeItem(PREFIXO+k);location.reload()};
}

/* ---------- Telas ---------- */
/* Primeiros passos que faltam: aparecem no topo da lista até serem feitos */
async function convite(){
  if(!est)return;
  const falta=[];
  if(!est.oficina.nome)falta.push('Preencha o nome da oficina, que sai no orçamento.');
  if(!est.orcs.length)falta.push('Mande o link de acesso para a equipe.');
  if(temAvisos()&&Notification.permission!=='denied'&&!await avisosLigados())falta.push('Ligue os avisos para saber quando chega um orçamento.');
  $('convite').innerHTML=falta.length?`<div class="aviso info"><b>Para começar</b><ul style="margin:4px 0 10px;padding-left:20px">${falta.map(f=>`<li>${f}</li>`).join('')}</ul><button class="bt peq" id="cIr">Abrir aba Oficina</button></div>`:'';
  if(falta.length)$('cIr').onclick=()=>irPara('oficina');
}
function desenharNav(){
  const n=est?est.orcs.filter(o=>o.status==='aguardando').length:0;
  $('nav').innerHTML=[['orcs','lista','Orçamentos'],['resumo','numeros','Resumo'],['precos','etiqueta','Preços'],['oficina','ajustes','Oficina']].map(([k,i,t])=>`<button data-aba="${k}" ${k===aba?'aria-current="page"':''}>${ic(i)}${t}${k==='orcs'&&n?`<span class="conta">${n}</span>`:''}</button>`).join('');
  document.title=(n?`(${n}) `:'')+'Orçamento Rápido: dono';
  try{n?navigator.setAppBadge?.(n):navigator.clearAppBadge?.()}catch(e){}
}
function irPara(a){
  if(a==='orcs'&&aba==='orcs'&&painelAberto)return fecharPainel();
  aba=a;$('duas').hidden=a!=='orcs';for(const k of['resumo','precos','oficina'])$('aba-'+k).hidden=a!==k;
  if(a==='resumo')desenharResumo();if(a==='precos')abrirPrecos();if(a==='oficina')desenharOficina();
  desenharNav();scrollTo(0,0);
}
$('nav').onclick=e=>{const b=e.target.closest('button');if(b)irPara(b.dataset.aba)};
function desenhar(){$('topoNome').textContent=est.oficina.nome||'Orçamento Rápido';desenharNav();desenharLista();convite()}

$('busca').parentElement.insertAdjacentHTML('afterbegin',ic('busca'));
mostrarOrc();desenharLista();desenharNav();if(est)desenhar();
{const c=acessoDoLink();if(c&&c!==acesso.codigo){acesso={codigo:'',nome:acesso.nome};pedirEntrada();$('entCod').value=c;$('entCodCx').hidden=true}else if(!acesso.codigo)pedirEntrada()}
acompanhar(sincronizar);
addEventListener('beforeunload',e=>{if(sujo||tabMudou)e.preventDefault()});
if('serviceWorker' in navigator)navigator.serviceWorker.register('/dono/sw.js',{scope:'/dono/'}).catch(()=>{});
