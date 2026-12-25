/* App da equipe: escolher o carro, gravar, conferir e mandar para o dono autorizar.
   modo "nuvem": código da equipe, tudo vai para o servidor da oficina.
   modo "local": código antigo ou chave AIza (teste); funciona só neste aparelho, como nas versões 1.x. */
let cfg=S.get('cfg',{nome:'',fone:'',cnpj:'',end:'',num:1,key:''});
let veics=S.get('veics',[]);
let cat=S.get('cat',[]); // [{desc,valor}]
let hist=S.get('hist',[]).map(h=>({...h,id:h.id||'antigo-'+h.num,status:h.status||'local'})); // rascunhos e orçamentos só deste aparelho
let est=S.get('estado',null); // última resposta do servidor
let modo=S.get('modo','local');
let videos=[],veicId=S.get('veicId',''),atual=null,sujo=false,rascunhoId=novoId(),filtro='todos',aba='novo';
const DISP=S.get('disp','')||(()=>{const d=novoId();S.set('disp',d);return d})();
const CODIGO=()=>cfg.key;
const nuvem=()=>modo==='nuvem'&&!!est;
const OFICINA=()=>nuvem()?est.oficina:cfg;
const quem=()=>cfg.func||'Equipe';

/* ---------- Vídeos guardados no aparelho até chegarem ao servidor ---------- */
const locais=new Map(); // id do orçamento → [{id,n,blob,mime,bytes,feitas,enviado,quando}]
const banco=new Promise(ok=>{try{const r=indexedDB.open('orv',1);r.onupgradeneeded=()=>r.result.createObjectStore('videos');r.onsuccess=()=>ok(r.result);r.onerror=()=>ok(null)}catch(e){ok(null)}});
async function idb(modoTx,fn){const b=await banco;if(!b)return null;return new Promise(ok=>{try{const t=b.transaction('videos',modoTx),r=fn(t.objectStore('videos'));t.oncomplete=()=>ok(r&&r.result);t.onerror=t.onabort=()=>ok(null)}catch(e){ok(null)}})}
const gravarLocal=v=>idb('readwrite',s=>s.put(v,v.id+'/'+v.n));
async function apagarLocais(id){const vs=locais.get(id)||[];locais.delete(id);for(const v of vs)await idb('readwrite',s=>s.delete(v.id+'/'+v.n))}
async function guardarVideos(id){
  await apagarLocais(id);
  const vs=videos.map((f,n)=>({id,n,blob:f,mime:mimeBase(f.type||'video/mp4'),bytes:f.size,feitas:0,enviado:false,quando:Date.now()}));
  locais.set(id,vs);for(const v of vs)await gravarLocal(v);
}
const videosDe=o=>{const l=locais.get(o.id);return l?l.map(v=>({n:v.n,mime:v.mime,bytes:v.bytes,estado:'pronto'})):o.videos||[]};
async function pegarArquivo(o,v,prog){
  const l=(locais.get(o.id)||[]).find(x=>x.n===v.n);
  return l?new File([l.blob],`orcamento-${o.num||'novo'}-${v.n+1}.${extDe(l.mime)}`,{type:l.mime}):baixarVideo(o,v,prog);
}
let subindo=false;
async function subirVideos(){
  if(subindo||!nuvem())return;subindo=true;
  try{
    for(const [id,vs] of locais){
      if(!est.orcs.some(o=>o.id===id))continue; // rascunho: só sobe depois de mandar para o dono
      for(const v of vs){
        if(v.enviado)continue;
        const T=1048576,partes=Math.ceil(v.bytes/T);
        try{
          while(v.feitas<partes){
            $('sinal').textContent=`Enviando vídeo ${Math.round(100*v.feitas/partes)}%`;
            const r=await api(`/loja/orc/${id}/video/${v.n}/${v.feitas}?partes=${partes}&bytes=${v.bytes}&mime=${encodeURIComponent(v.mime)}`,{metodo:'PUT',bruto:v.blob.slice(v.feitas*T,(v.feitas+1)*T),ms:120000});
            v.feitas++;
            if(r.pronto)v.feitas=partes;else if(v.feitas===partes){v.feitas=0;await gravarLocal(v);throw new ErroApi('O vídeo não chegou inteiro. Vou tentar de novo.',0)}
            if(v.feitas%5===0)await gravarLocal(v);
          }
          v.enviado=true;await gravarLocal(v);
        }catch(e){
          if(e.status===404||e.status===400||e.status===413||e.status===507){v.enviado=true;await gravarLocal(v);toast('O vídeo não foi para o dono: '+e.message)}
          else throw e;
        }
      }
    }
    $('sinal').textContent='';
  }catch(e){$('sinal').textContent=e.status===0?'Vídeo aguardando internet':''}
  finally{subindo=false}
}

/* ---------- Servidor ---------- */
async function sincronizar(){
  if(!cfg.key||direto()||location.protocol==='file:')return definirModo('local');
  try{
    const r=await api('/loja/estado?rev='+(est?est.rev:''));
    if(!r.igual){est=r;S.set('estado',est)}
    if(modo!=='nuvem'){definirModo('nuvem');}
    if(!S.get('semeado',false))await semear();
    if(!analisando&&S.get('revTabela',-1)!==est.revTabela){const t=await api('/loja/tabela');if(!analisando){cat=t.itens;S.set('cat',cat);S.set('revTabela',t.rev)}}
    if(S.get('revVeiculos',-1)!==est.revVeiculos){const v=await api('/loja/veiculos');veics=v.itens;S.set('veics',veics);S.set('revVeiculos',v.rev);mostrarVeic()}
    if(!r.igual)desenhar();
    if(atual&&atual.versao&&!sujo){const s=est.orcs.find(o=>o.id===atual.id);if(s&&s.versao!==atual.versao)await abrirOrc(atual.id,true)}
    if(!$('sinal').textContent.startsWith('Enviando'))$('sinal').textContent='';
    subirVideos();
  }catch(e){
    if(e.status===403){definirModo('local');desenhar()}
    else if(e.status===402)pedirEntrada(e.message);
    else if(e.status===401)pedirEntrada('Este código não vale mais. Peça um link novo ao dono da oficina.');
    else if(nuvem())$('sinal').textContent=e.status===0?'Sem internet':'Servidor indisponível';
  }
}
/* 1ª vez com o código da equipe: aproveita o que já estava no aparelho (só preenche o que o servidor não tem) */
async function semear(){
  if(cat.length&&est.revTabela===0)await api('/loja/tabela',{metodo:'PUT',corpo:{itens:cat}}).catch(e=>{if(e.status!==403)throw e});
  if(cfg.nome&&!est.oficina.nome)await api('/loja/oficina',{metodo:'PUT',corpo:{nome:cfg.nome,fone:cfg.fone,cnpj:cfg.cnpj,end:cfg.end}}).catch(e=>{if(e.status!==403)throw e});
  if(veics.length)await api('/loja/veiculos',{metodo:'PUT',corpo:{itens:veics.slice(-3000),soNovos:true}});
  S.set('semeado',true);S.set('revTabela',-1);S.set('revVeiculos',-1);
  est=await api('/loja/estado');S.set('estado',est);desenhar();
}
function definirModo(m){if(modo===m)return;modo=m;S.set('modo',m);desenhar()}

/* ---------- Entrada ---------- */
let codigoLink=null;
function pedirEntrada(msg){
  $('entrada').hidden=false;$('entErro').textContent=msg||'';$('entNome').value=cfg.func||'';
  $('entCodCx').hidden=!!codigoLink;$('entCod').required=!codigoLink;
  if(codigoLink)$('entTxt').textContent='Só falta o seu nome. Ele aparece para o dono em cada orçamento que você fizer.';
}
$('fEntrada').onsubmit=async e=>{
  e.preventDefault();
  const cod=codigoLink||$('entCod').value.trim().toUpperCase(),b=e.submitter||e.target.querySelector('button');
  b.disabled=true;$('entErro').textContent='';
  try{
    if(!/^AIZA/.test(cod)){
      cfg.func=$('entNome').value.trim(); // o nome vai junto, para o dono reconhecer o aparelho
      const r=await api('/ping',{codigo:cod});
      if(r.papel==='dono')throw new Error('Este é o código do dono. Ele é usado no app do dono, em '+location.host+'/dono/');
      if(r.papel==='equipe'&&cfg.key!==cod){est=null;S.set('estado',null);S.set('semeado',false);S.set('revTabela',-1);S.set('revVeiculos',-1)}
    }
    cfg.key=/^AIZA/.test(cod)?$('entCod').value.trim():cod;cfg.func=$('entNome').value.trim();S.set('cfg',cfg);codigoLink=null;
    $('entrada').hidden=true;await sincronizar();desenhar();
  }catch(x){$('entErro').textContent=x.message;if(codigoLink&&x.status===401){codigoLink=null;pedirEntrada('Este link não vale mais. Peça um novo ao dono da oficina.')}}
  finally{b.disabled=false}
};

/* ---------- Carro ---------- */
const veicAtual=()=>veics.find(v=>v.id===veicId);
function mostrarVeic(){
  const v=veicAtual();
  $('veicInfo').innerHTML=v?cabecaOrc({veic:v}):'';
  $('veicBts').innerHTML=v?'<button class="bt" data-v="troca">Trocar carro</button><button class="bt" data-v="edita">Editar dados</button>':'<button class="bt pri" data-v="troca" style="grid-column:1/3">Escolher ou cadastrar carro</button>';
  podeAnalisar();
}
function escolherVeic(id){veicId=id;S.set('veicId',id);mostrarVeic()}
$('veicBts').onclick=e=>{const a=e.target.closest('button')?.dataset.v;if(a==='edita')abrirVeic(veicAtual());if(a==='troca'){if(!veics.length)return abrirVeic(null);$('pickBusca').value='';listarVeics();$('dPick').showModal()}};
function listarVeics(){
  const b=norm($('pickBusca').value),l=(nuvem()?veics:veics.slice().reverse()).filter(v=>!b||norm([v.placa,v.modelo,v.nome].join(' ')).includes(b)||norm(v.placa).replace(/ /g,'').includes(b.replace(/ /g,''))).slice(0,50);
  $('pickLista').innerHTML=l.map(v=>`<button class="lin" data-id="${esc(v.id)}">${placa(v.placa)}<span class="carro">${esc(v.modelo+' '+v.ano)}</span><span></span><span class="quem">${esc(v.nome||'Cliente sem nome')}</span></button>`).join('')||'<div class="vazio">Nenhum carro com essa busca.</div>';
}
$('pickBusca').oninput=listarVeics;$('bPickX').onclick=()=>$('dPick').close();
$('pickLista').onclick=e=>{const b=e.target.closest('.lin');if(b){escolherVeic(b.dataset.id);$('dPick').close()}};
$('bNovoVeic').innerHTML=ic('mais')+'Cadastrar carro novo';
$('bNovoVeic').onclick=()=>{$('dPick').close();abrirVeic(null,$('pickBusca').value)};
let editVeicId=null;
function abrirVeic(v,busca=''){
  editVeicId=v?v.id:null;$('dVeicTit').textContent=v?'Editar carro':'Cadastrar carro';
  for(const k of['nome','fone','placa','ano','modelo','km'])$('v'+k[0].toUpperCase()+k.slice(1)).value=v?v[k]||'':'';
  if(!v&&/^[a-z]{3}-?\d/i.test(busca.trim()))$('vPlaca').value=busca.trim();
  $('dVeic').showModal();
}
$('bVeicCanc').onclick=()=>$('dVeic').close();
$('fVeic').onsubmit=async e=>{
  e.preventDefault();const g=k=>$('v'+k).value.trim();
  const v={id:editVeicId||novoId(),nome:g('Nome'),fone:g('Fone'),placa:g('Placa').toUpperCase(),ano:g('Ano'),modelo:g('Modelo'),km:g('Km')};
  const i=veics.findIndex(x=>x.id===v.id);if(i>=0)veics[i]=v;else nuvem()?veics.unshift(v):veics.push(v);
  S.set('veics',veics);$('dVeic').close();escolherVeic(v.id);
  if(nuvem()){try{await api('/loja/veiculos',{metodo:'PUT',corpo:{itens:[v]}})}catch(x){S.set('semeado',false)}} // sem internet: manda na próxima conferência
};

/* ---------- Vídeos do orçamento novo ---------- */
function mostrarVideos(sel){
  const p=$('prev'),tem=videos.length>0;
  p.hidden=!tem;if(p.src){URL.revokeObjectURL(p.src);p.removeAttribute('src')}
  $('bGravar').innerHTML=ic('camera')+(tem?'Gravar outro':'Gravar');$('bGaleria').innerHTML=ic('galeria')+'Galeria';
  $('bLimpar').hidden=!tem;
  const i=sel??videos.length-1;
  if(tem)p.src=URL.createObjectURL(videos[i]);
  $('vidInfo').innerHTML=videos.map((f,k)=>`<div class="vlin${k===i?' on':''}"><button class="vid" data-i="${k}">${ic('tocar')}Vídeo ${k+1}<small>${(f.size/1048576).toFixed(1).replace('.',',')} MB</small></button><button class="vdel" data-i="${k}" aria-label="Remover vídeo ${k+1}">${ic('x')}</button></div>`).join('');
}
function pegarVideo(f){
  if(!f)return;
  if(videos.length>=6)return toast('Máximo de 6 vídeos por orçamento');
  videos.push(f);mostrarVideos();$('prog').innerHTML='';podeAnalisar();
}
function limparNovo(){videos=[];rascunhoId=novoId();$('prog').innerHTML='';mostrarVideos();escolherVeic('')}
function podeAnalisar(){$('bAnalisar').disabled=analisando||!(videos.length&&veicAtual())}
$('vidInfo').onclick=e=>{const b=e.target.closest('button');if(!b)return;const i=+b.dataset.i;if(b.classList.contains('vdel')){videos.splice(i,1);mostrarVideos();podeAnalisar()}else mostrarVideos(i)};
$('bGravar').onclick=abrirCamera;$('camX').onclick=fecharCamera;$('camRec').onclick=alternarGravacao;$('bGaleria').onclick=()=>$('fGaleria').click();
$('fGravar').onchange=e=>{pegarVideo(e.target.files[0]);e.target.value=''};$('fGaleria').onchange=e=>{[...e.target.files].forEach(pegarVideo);e.target.value=''};
$('bAnalisar').onclick=analisar;$('bLimpar').onclick=limparNovo;

/* ---------- Orçamento ---------- */
async function montar(res,v){
  const of=OFICINA();
  if(nuvem()&&est.orcs.some(o=>o.id===rascunhoId))rascunhoId=novoId(); // o anterior já foi para o dono
  atual={id:rascunhoId,status:nuvem()?'rascunho':'local',num:nuvem()?null:cfg.num,data:new Date().toISOString(),autor:quem(),veic:{...v},resumo:res.resumo_cliente||'',transcricao:res.transcricao||'',alertas:res.alertas||[],
    itens:(res.itens||[]).map(i=>{const p=precoDe(i.descricao,i.tabela_id);return{tipo:i.tipo==='servico'?'servico':'peca',desc:p.desc,qtd:i.quantidade||1,valor:p.valor,prio:i.prioridade,motivo:i.motivo,...(p.sug?{sug:p.sug}:{})}}),
    desconto:0,pagamento:of.pagamento||'',validade:of.validade||'7',prazo:''};
  guardarHist();mostrarOrc();irPara('orcs');abrirPainel();
  await guardarVideos(atual.id);
  if(atual)mostrarOrc();
}
/* Rascunho ou orçamento só deste aparelho */
function guardarHist(){
  const h=JSON.parse(JSON.stringify(atual));delete h.videos;h.atualizado=new Date().toISOString();
  const i=hist.findIndex(x=>x.id===h.id);
  if(i>=0)hist[i]=h;else{hist.push(h);if(!nuvem()){cfg.num=Number(cfg.num)+1;S.set('cfg',cfg)}}
  hist=hist.slice(-300);S.set('hist',hist);
}
function tirarHist(id){hist=hist.filter(h=>h.id!==id);S.set('hist',hist)}
function aprenderLocal(){for(const i of atual.itens)if(i.valor&&i.desc){const c=cat.find(c=>norm(c.desc)===norm(i.desc));if(c)c.valor=i.valor;else cat.push({desc:i.desc,valor:i.valor})}S.set('cat',cat)}

let editor=null;
async function abrirOrc(id,silencioso){
  if(!silencioso&&!await podeSair())return;
  try{
    const h=hist.find(x=>x.id===id);
    const o=est&&nuvem()&&est.orcs.some(x=>x.id===id)?await api('/loja/orc/'+id):h?JSON.parse(JSON.stringify(h)):null;
    if(!o)throw new Error('Orçamento não encontrado.');
    if(silencioso&&(sujo||!atual||atual.id!==id))return;
    atual=o;sujo=false;mostrarOrc();if(!silencioso)abrirPainel();desenharLista();
  }catch(e){toast(e.message)}
}
const semServidor=()=>!atual.versao;
function mostrarOrc(){
  const o=atual;if(!o){$('orc').innerHTML=vazioOrc;return}
  const dev=o.status==='devolvido'&&(o.eventos||[]).filter(e=>e.tipo==='devolvido').pop();
  $('orc').innerHTML=`<button class="voltar" id="oVolta">${ic('volta')}Orçamentos</button>
    ${dev?`<div class="aviso erro"><b>${esc(dev.quem)} pediu correção:</b> ${esc(dev.texto)}</div>`:''}
    <div class="folha">${cabecaOrc(o)}<div class="meta">${selo(o.status)}<span>${o.num?'nº '+o.num+' · ':''}${quando(o.data)}</span></div></div>
    <div class="folha" id="oVids"></div>
    <div class="folha"><div id="oEd"></div>
      ${o.eventos?`<details class="mais"><summary>Histórico</summary>${linhaDoTempo(o.eventos)}</details>`:''}
      ${semServidor()?'<button class="bt per" data-a="apagar" style="margin:8px 0 4px">Apagar este orçamento</button>':''}
    </div>
    <div class="barra" id="oBarra"></div>`;
  $('oVolta').onclick=fecharPainel;
  const vs=videosDe(o);$('oVids').hidden=!vs.length;mostrarVids($('oVids'),{...o,videos:vs},pegarArquivo);
  editor=new Editor($('oEd'),()=>{if(semServidor()){guardarHist()}else if(!sujo)sujo=true;barra()});
  editor.abrir(o);barra();
}
function barra(){
  const o=atual,b=(a,t,c='',i='')=>`<button class="bt ${c}" data-a="${a}">${i?ic(i):''}${t}</button>`;
  const zap=`${b('video','Enviar vídeos e orçamento','zap','enviar')}<div class="dois">${b('texto','Só o texto')}${b('copiar','Copiar texto')}</div>`;
  const dir=!nuvem()||!est.oficina.exigir;
  let h='';
  if(o.status==='local')h=zap;
  else if(dir&&['rascunho','aguardando','devolvido'].includes(o.status))h=zap;
  else if(o.status==='rascunho')h=b('mandar','Enviar para o dono autorizar','pri','enviar');
  else if(o.status==='devolvido')h=b('mandar','Mandar corrigido para o dono','pri','enviar');
  else if(sujo)h=b('mandar',dir?'Salvar alterações':o.status==='aguardando'?'Salvar alterações':'Salvar e pedir autorização de novo','pri');
  else if(o.status==='aguardando')h='<div class="mut" style="text-align:center">O dono já recebeu. Quando autorizar, o botão de enviar ao cliente aparece aqui.</div>';
  else if(o.status==='autorizado')h=zap;
  else h=`<div class="dois">${b('aprovado','Cliente aprovou',o.status==='aprovado'?'esc':'','certo')}${b('recusado','Cliente recusou',o.status==='recusado'?'esc':'','x')}</div>${b('video','Enviar de novo','','enviar')}`;
  $('oBarra').innerHTML=`<div class="total"><span>Total</span><b>${brl(totalOrc(o))}</b></div>${h}`;
}
async function gravarNuvem(){
  const novo=semServidor();
  const r=await api('/loja/orc/'+atual.id,{metodo:'PUT',corpo:{dados:conteudo(atual),versao:atual.versao,quem:quem(),disp:DISP,sugerido:cfg.num}});
  if(novo)tirarHist(atual.id);
  atual=r;sujo=false;
}
async function acao(a){
  try{atual=await api(`/loja/orc/${atual.id}/acao`,{metodo:'POST',corpo:{acao:a,versao:atual.versao,quem:quem()}});sujo=false}
  catch(e){if(e.status===409)await abrirOrc(atual.id,true);throw e} // mudou no servidor: mostra a versão atual
}
async function conferirPrecos(){const n=semPreco(atual);if(!atual.itens.length){toast('Adicione pelo menos um item');return false}return !n||await perguntar({titulo:n===1?'1 item está sem preço':n+' itens estão sem preço',texto:'Quer enviar assim mesmo?',sim:'Enviar assim'})}
$('orc').addEventListener('click',e=>{
  const b=e.target.closest('[data-a]');if(!b)return;const a=b.dataset.a;
  ocupar(b,async()=>{
    if(a==='copiar')return toast(await copiarTexto(textoZap(atual,OFICINA()))?'Texto copiado':'Não deu para copiar');
    if(a==='apagar'){if(await perguntar({titulo:'Apagar este orçamento?',texto:'Ele só existe neste aparelho e não dá para recuperar.',sim:'Apagar'})){await apagarLocais(atual.id);tirarHist(atual.id);atual=null;sujo=false;mostrarOrc();fecharPainel();desenharLista()}return}
    if(a==='mandar'){
      if(!await conferirPrecos())return;
      const novo=semServidor();await gravarNuvem();
      toast(atual.status==='aguardando'?'Enviado para o dono':'Alterações salvas');
      if(novo&&atual.id===rascunhoId)limparNovo();
    }
    if(a==='video'||a==='texto'){
      if(!await conferirPrecos())return;
      if(nuvem()&&atual.status!=='local'){if(semServidor()||sujo||atual.status==='devolvido'||atual.status==='aguardando'){const novo=semServidor();await gravarNuvem();if(novo&&atual.id===rascunhoId)limparNovo()}}
      else{sujo=false;aprenderLocal();guardarHist()}
      const o={...atual,videos:videosDe(atual)},t=textoZap(o,OFICINA());
      const foi=a==='video'?await mandarComVideos(o,t,pegarArquivo,p=>$('sinal').textContent=p):mandarTexto(o,t);
      $('sinal').textContent='';
      if(foi&&atual.versao)await acao('enviado');
    }
    if(a==='aprovado'||a==='recusado')await acao(a);
    mostrarOrc();if(nuvem())sincronizar();else desenharLista();
  });
});
async function podeSair(){
  if(!sujo||!atual||!atual.versao)return true;
  if(!await perguntar({titulo:'Sair sem salvar?',texto:'As alterações deste orçamento serão perdidas.',sim:'Sair sem salvar',nao:'Continuar aqui'}))return false;
  sujo=false;return true;
}
function aoFechar(){atual=null;sujo=false;mostrarOrc();desenharLista()}

/* ---------- Lista ---------- */
const FILTROS={todos:['Todos',()=>true],corrigir:['Para corrigir',o=>['devolvido','rascunho'].includes(o.status)],espera:['Com o dono',o=>o.status==='aguardando'],liberado:['Para enviar',o=>o.status==='autorizado'],cliente:['Com o cliente',o=>o.status==='enviado'],fim:['Fechados',o=>['aprovado','recusado'].includes(o.status)]};
function todos(){
  const s=nuvem()?est.orcs:[],ids=new Set(s.map(o=>o.id));
  return[...hist.filter(h=>!ids.has(h.id)).map(h=>({id:h.id,num:h.num,status:h.status,autor:h.autor,atualizado:h.atualizado||h.data,total:totalOrc(h),placa:h.veic.placa,modelo:h.veic.modelo,ano:h.veic.ano,cliente:h.veic.nome})),...s].sort((a,b)=>b.atualizado<a.atualizado?-1:1);
}
function desenharLista(){
  const t=todos(),b=norm($('busca').value);
  $('filtros').hidden=!nuvem();
  $('filtros').innerHTML=Object.entries(FILTROS).map(([k,[n,f]])=>{const q=t.filter(f).length;return`<button data-f="${k}" aria-pressed="${k===filtro}">${n}${k!=='todos'&&q?' '+q:''}</button>`}).join('');
  const l=t.filter(nuvem()?FILTROS[filtro][1]:()=>true).filter(o=>combina(o,b));
  $('lista').innerHTML=l.length?`<div class="lista">${l.map(o=>linhaOrc(o,atual?.id)).join('')}</div>`:`<div class="folha vazio"><b>${t.length?'Nada aqui':'Nenhum orçamento ainda'}</b>${t.length?'Nenhum orçamento com esse filtro.':'Toque em Novo e grave o primeiro vídeo.'}</div>`;
}
$('lista').onclick=e=>{const b=e.target.closest('.lin');if(b)abrirOrc(b.dataset.id)};
$('filtros').onclick=e=>{const b=e.target.closest('button');if(b){filtro=b.dataset.f;desenharLista()}};
$('busca').oninput=desenharLista;

/* ---------- Ajustes ---------- */
async function desenharAjustes(){
  const el=$('aba-ajustes'),lig=nuvem()&&await avisosLigados();
  el.innerHTML=`<div class="folha"><h2>Você</h2><label for="aNome">Seu nome</label><input id="aNome" value="${esc(cfg.func||'')}" maxlength="40">
      ${nuvem()?`<label class="chave"><span>Avisar neste aparelho<small>Quando o dono autorizar ou pedir correção</small></span><input type="checkbox" id="aAvisos" ${lig?'checked':''}></label>`:''}</div>
    <div class="folha"><h2>Oficina</h2>${nuvem()?`<p style="margin:0"><b>${esc(est.oficina.nome||'Nome ainda não preenchido')}</b><br>${esc([est.oficina.fone,est.oficina.end].filter(Boolean).join(' · '))}</p><p class="mut">Os dados da oficina e a tabela de preços (${cat.length} itens) são alterados no app do dono.</p>`:
      `<label for="cNome">Nome da oficina</label><input id="cNome" value="${esc(cfg.nome)}"><div class="lado"><div><label for="cFone">Telefone</label><input id="cFone" inputmode="tel" value="${esc(cfg.fone)}"></div><div><label for="cNum">Próximo nº</label><input id="cNum" inputmode="numeric" value="${esc(cfg.num)}"></div></div>
      <label for="cEnd">Endereço</label><input id="cEnd" value="${esc(cfg.end)}">
      <label for="cCat">Tabela de preços (descrição ; valor)</label><textarea id="cCat" style="min-height:160px">${esc(cat.map(c=>`${c.desc} ; ${dec(c.valor)}`).join('\n'))}</textarea>
      <div class="bts dois"><button class="bt" id="bImportar">Importar planilha</button><button class="bt pri" id="bCfgOk">Salvar</button></div><input type="file" id="fTabela" accept=".csv,.txt,.tsv,.xlsx,.xls,.ods" hidden><div id="impInfo" class="mut" style="margin-top:8px"></div>`}</div>
    <div class="folha"><h2>Acesso</h2><div class="mut">${nuvem()?'Ligado ao app do dono.':'Funcionando só neste aparelho.'} Versão ${VERSAO}</div>
      <button class="bt" id="bTrocaCod" style="margin-top:10px">Trocar código de acesso</button>
      <button class="bt" id="bTestarIA" style="margin-top:8px">Testar velocidade da IA</button><div id="testeIA" class="mut" style="white-space:pre-line;margin-top:6px"></div></div>`;
  $('aNome').onchange=e=>{cfg.func=e.target.value.trim();S.set('cfg',cfg);topo();toast('Nome salvo');sincronizar()};
  $('bTrocaCod').onclick=()=>pedirEntrada();
  $('bTestarIA').onclick=()=>{reservaCache=null;S.set('modeloOk2','');testarIAs()};
  if($('aAvisos'))$('aAvisos').onchange=async e=>{const c=e.target;c.disabled=true;try{if(c.checked){await ligarAvisos(est.vapid,DISP);toast('Avisos ligados')}else await desligarAvisos()}catch(x){c.checked=false;toast(x.message)}c.disabled=false};
  if($('bCfgOk')){
    $('bCfgOk').onclick=()=>{Object.assign(cfg,{nome:$('cNome').value.trim(),fone:$('cFone').value.trim(),end:$('cEnd').value.trim(),num:parseInt($('cNum').value)||1});cat=$('cCat').value.split('\n').map(linhaCat).filter(Boolean);S.set('cfg',cfg);S.set('cat',cat);topo();toast('Salvo')};
    $('bImportar').onclick=()=>$('fTabela').click();
    $('fTabela').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;$('impInfo').textContent='Lendo a planilha…';
      try{const it=await itensDaPlanilha(f),t=$('cCat').value.split('\n').map(linhaCat).filter(Boolean),r=juntarTabela(t,it);$('cCat').value=t.map(c=>`${c.desc} ; ${dec(c.valor)}`).join('\n');$('impInfo').textContent=`${it.length} itens lidos (${r.novos} novos, ${r.mudados} com preço novo). Confira e toque em Salvar.`}
      catch(x){$('impInfo').textContent=x.message}};
  }
}

/* ---------- Telas ---------- */
function topo(){$('topoNome').textContent=OFICINA().nome||'Orçamento Rápido';$('topoSub').textContent=cfg.func||''}
function desenharNav(){
  const n=nuvem()?est.orcs.filter(o=>['autorizado','devolvido'].includes(o.status)&&o.disp===DISP).length:0;
  $('nav').innerHTML=[['novo','camera','Novo'],['orcs','lista','Orçamentos'],['ajustes','ajustes','Ajustes']].map(([k,i,t])=>`<button data-aba="${k}" ${k===aba?'aria-current="page"':''}>${ic(i)}${t}${k==='orcs'&&n?`<span class="conta">${n}</span>`:''}</button>`).join('');
}
function irPara(a){
  if(a==='orcs'&&aba==='orcs'&&painelAberto)return fecharPainel();
  aba=a;$('aba-novo').hidden=a!=='novo';$('duas').hidden=a!=='orcs';$('aba-ajustes').hidden=a!=='ajustes';
  if(a==='ajustes')desenharAjustes();if(a==='orcs'){desenharLista();if(!atual)mostrarOrc()}
  desenharNav();scrollTo(0,0);
}
$('nav').onclick=e=>{const b=e.target.closest('button');if(b)irPara(b.dataset.aba)};
$('correcoes').onclick=e=>{const b=e.target.closest('button');if(b){irPara('orcs');abrirOrc(b.dataset.id)}};
function desenhar(){
  topo();desenharNav();desenharLista();if(!$('veicInfo').innerHTML||!veicAtual())mostrarVeic();
  $('avisoLocal').hidden=nuvem()||direto()||!cfg.key;
  $('avisoLocal').textContent='Agora existe o app do dono. Peça a ele o link de acesso da equipe para seus orçamentos chegarem lá.';
  $('correcoes').innerHTML=nuvem()?est.orcs.filter(o=>o.disp===DISP&&o.status==='devolvido').slice(0,3).map(o=>`<button class="aviso erro bt" data-id="${esc(o.id)}" style="border:0">O dono pediu correção no ${esc(o.modelo)} (${esc(o.placa)}). Ver</button>`).join(''):'';
}

for(const el of document.querySelectorAll('.busca'))el.insertAdjacentHTML('afterbegin',ic('busca'));
(async()=>{
  mostrarVideos();irPara(/aba=orcs/.test(location.search)?'orcs':'novo');desenhar();
  const velhos=await idb('readonly',s=>s.getAll())||[],dia=86400000;
  for(const v of velhos){
    if(Date.now()-v.quando>(v.enviado?4:20)*dia){idb('readwrite',s=>s.delete(v.id+'/'+v.n));continue}
    if(!locais.has(v.id))locais.set(v.id,[]);locais.get(v.id).push(v);
  }
  codigoLink=acessoDoLink();
  if(codigoLink&&codigoLink===cfg.key&&cfg.func)codigoLink=null;
  if(codigoLink||!cfg.key||!cfg.func)pedirEntradaInicial();
  acompanhar(sincronizar);
})();
function pedirEntradaInicial(){pedirEntrada();if(!codigoLink&&cfg.key){$('entCod').value=cfg.key;$('entTxt').textContent='Novidade: agora cada orçamento leva o nome de quem fez. Confira o código e escreva o seu nome.'}}
if('serviceWorker' in navigator&&(location.protocol==='https:'||location.hostname==='localhost'))navigator.serviceWorker.register('/sw.js').catch(()=>{});
