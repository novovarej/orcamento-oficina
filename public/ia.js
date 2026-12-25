/* App da equipe: gravação do vídeo e IA (Google Gemini).
   Usa variáveis de equipe.js: cfg, cat, hist, videos, S, veicAtual, montar, podeAnalisar, pegarVideo. */
const MODELO_PADRAO='gemini-4-hydrogen'; // o mais rápido na chave do Tiago (teste 18/11: 4,3 s)

/* ---------- Vídeo ---------- */
/* Vídeo leve: a IA não precisa de alta qualidade. ~1,2 Mbps → 30 s ≈ 4,5 MB (sobe rápido e vai direto, sem upload separado) */
const BITRATE_V=1200000,BITRATE_CAM=2500000,BITRATE_A=96000,MAX_SEG=180;
function tipoGravacao(){
  if(!window.MediaRecorder)return null;
  for(const t of['video/mp4;codecs=avc1.42E01E,mp4a.40.2','video/mp4','video/webm;codecs=vp8,opus','video/webm'])
    if(MediaRecorder.isTypeSupported(t))return t;
  return '';
}
const mimeBase=t=>(t||'video/webm').split(';')[0];
const extDe=t=>mimeBase(t).includes('mp4')?'mp4':'webm';

let camStream=null,camRec=null,camPartes=[],camIni=0,camTimer=null;
async function abrirCamera(){
  const tipo=tipoGravacao();
  if(tipo===null||!navigator.mediaDevices?.getUserMedia)return $('fGravar').click(); // aparelho antigo: câmera do sistema
  try{
    camStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720},frameRate:{ideal:24,max:30}},audio:{echoCancellation:true,noiseSuppression:true}});
  }catch(e){toast('Sem permissão da câmera/microfone — usando a câmera do celular');return $('fGravar').click()}
  $('camV').srcObject=camStream;$('cam').hidden=false;$('camRec').classList.remove('on');$('camT').textContent='0:00';$('camT').classList.remove('on');
}
function fecharCamera(){
  clearInterval(camTimer);
  if(camRec&&camRec.state!=='inactive'){camRec.onstop=null;camRec.stop()}
  camRec=null;camStream?.getTracks().forEach(t=>t.stop());camStream=null;$('camV').srcObject=null;$('cam').hidden=true;
}
function alternarGravacao(){
  if(camRec&&camRec.state==='recording'){camRec.stop();return}
  const tipo=tipoGravacao();camPartes=[];
  try{camRec=new MediaRecorder(camStream,{...(tipo?{mimeType:tipo}:{}),videoBitsPerSecond:BITRATE_CAM,audioBitsPerSecond:BITRATE_A})}
  catch(e){camRec=new MediaRecorder(camStream)}
  camRec.ondataavailable=e=>e.data.size&&camPartes.push(e.data);
  camRec.onstop=()=>{
    const t=mimeBase(camRec.mimeType||tipo);
    const f=new File(camPartes,`orcamento-${Date.now()}.${extDe(t)}`,{type:t});
    fecharCamera();
    if(f.size<1000)return toast('Vídeo vazio, grave de novo');
    pegarVideo(f);
  };
  camRec.start(1000);camIni=Date.now();$('camRec').classList.add('on');$('camT').classList.add('on');
  camTimer=setInterval(()=>{const s=Math.floor((Date.now()-camIni)/1000);$('camT').textContent=Math.floor(s/60)+':'+String(s%60).padStart(2,'0');if(s>=MAX_SEG)camRec.stop()},250);
}

/* Vídeo grande da galeria: regrava em qualidade leve antes de enviar (leva o tempo do vídeo, mas sobe muito menos) */
async function reduzirVideo(f,ctxAudio,aoProgresso){
  const tipo=tipoGravacao();
  const v=document.createElement('video');v.playsInline=true;v.preload='auto';v.src=URL.createObjectURL(f);
  await new Promise((ok,no)=>{v.onloadedmetadata=ok;v.onerror=()=>no(new Error('não abriu'))});
  if(!v.captureStream&&!v.mozCaptureStream)throw new Error('sem captureStream');
  const dest=ctxAudio.createMediaStreamDestination();
  ctxAudio.createMediaElementSource(v).connect(dest); // som vai só para a gravação, não para o alto-falante
  const vs=(v.captureStream||v.mozCaptureStream).call(v);
  const stream=new MediaStream([...vs.getVideoTracks(),...dest.stream.getAudioTracks()]);
  const partes=[];
  const rec=new MediaRecorder(stream,{...(tipo?{mimeType:tipo}:{}),videoBitsPerSecond:BITRATE_V,audioBitsPerSecond:BITRATE_A});
  rec.ondataavailable=e=>e.data.size&&partes.push(e.data);
  const fim=new Promise(ok=>rec.onstop=ok);
  v.ontimeupdate=()=>aoProgresso(Math.min(99,Math.round(100*v.currentTime/(v.duration||1))));
  rec.start(1000);await v.play();
  await new Promise(ok=>v.onended=ok);
  rec.stop();await fim;URL.revokeObjectURL(v.src);
  const t=mimeBase(rec.mimeType||tipo);
  const novo=new File(partes,`orcamento-${Date.now()}.${extDe(t)}`,{type:t});
  if(novo.size<1000||novo.size>=f.size)throw new Error('não reduziu');
  return novo;
}

/* ---------- IA (Google Gemini) ---------- */
const GOOGLE='https://generativelanguage.googleapis.com';
/* Dois modos: "código da oficina" (a IA passa pelo nosso servidor, a chave não fica no celular)
   ou chave direta do Google (começa com AIza — só para testes). */
const direto=()=>/^AIza/.test(cfg.key||'');
function urlIA(caminho){
  if(direto())return GOOGLE+caminho+(caminho.includes('?')?'&':'?')+'key='+encodeURIComponent(cfg.key);
  return location.origin+'/api'+caminho;
}
const hdr=(h={})=>direto()?h:{...h,'X-Codigo-Oficina':cfg.key,'X-Aparelho':DISP};
const etapas=[];
function etapa(t,cls='on'){etapas.forEach(e=>e.cls==='on'&&(e.cls='ok'));etapas.push({t,cls});$('prog').innerHTML=etapas.map(e=>`<div class="${e.cls}">${e.cls==='ok'?'✓':e.cls==='err'?'✗':'…'} ${esc(e.t)}</div>`).join('')}
function etapaTxt(t){const e=etapas[etapas.length-1];if(!e)return etapa(t);e.t=t;$('prog').innerHTML=etapas.map(x=>`<div class="${x.cls}">${x.cls==='ok'?'✓':x.cls==='err'?'✗':'…'} ${esc(x.t)}</div>`).join('')}
const b64=blob=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]);r.onerror=no;r.readAsDataURL(blob)});
const espera=ms=>new Promise(r=>setTimeout(r,ms));

/* Erro "amigável": guarda se vale a pena tentar de novo e o código HTTP */
class ErroIA extends Error{constructor(msg,{repetir=false,trocar=false,status=0}={}){super(msg);this.repetir=repetir;this.trocar=trocar;this.status=status}}

/* Traduz a resposta de erro do Google para português */
function erroGoogle(status,j){
  const m=(j&&j.error&&j.error.message)||'';const st=(j&&j.error&&j.error.status)||'';
  if(st==='ORCAMENTO_RAPIDO')return new ErroIA(m||'Erro no servidor do Orçamento Rápido.');
  if(status===400&&/API key|API_KEY/i.test(m))return new ErroIA('A chave da IA não é válida. Confira em Ajustes.');
  if(status===403)return new ErroIA('A chave da IA não tem permissão. Confira em Ajustes.');
  if(status===404)return new ErroIA('Modelo de IA não encontrado.',{trocar:true,status});
  if(status===429)return new ErroIA('A IA atingiu o limite de uso por minuto.',{repetir:true,trocar:true,status});
  if(status===503||st==='UNAVAILABLE')return new ErroIA('A IA do Google está congestionada.',{repetir:true,trocar:true,status});
  if(status>=500)return new ErroIA('Falha temporária no servidor da IA.',{repetir:true,trocar:true,status});
  if(status===413)return new ErroIA('Vídeo grande demais. Grave um vídeo mais curto (até 1 minuto).');
  return new ErroIA('Erro da IA ('+status+'): '+m);
}

/* fetch com tempo limite e erro de rede amigável */
async function buscar(url,opt={},ms=180000){
  const c=new AbortController();const t=setTimeout(()=>c.abort(),ms);
  try{return await fetch(url,{...opt,signal:c.signal})}
  catch(e){throw new ErroIA(e.name==='AbortError'?'A IA demorou demais para responder.':'Sem internet ou conexão instável.',{repetir:true})}
  finally{clearTimeout(t)}
}

async function enviarArquivo(blob,mime){
  const ini=await buscar(urlIA('/upload/v1beta/files'),{method:'POST',headers:hdr({'X-Goog-Upload-Protocol':'resumable','X-Goog-Upload-Command':'start','X-Goog-Upload-Header-Content-Length':String(blob.size),'X-Goog-Upload-Header-Content-Type':mime,'Content-Type':'application/json'}),body:JSON.stringify({file:{display_name:'orcamento-video'}})},60000);
  if(!ini.ok)throw erroGoogle(ini.status,await ini.json().catch(()=>null));
  const url=ini.headers.get('x-goog-upload-url');
  if(!url)throw new ErroIA('Não deu para enviar o vídeo por este navegador. Use o Chrome atualizado.');
  const up=await buscar(url,{method:'POST',headers:hdr({'X-Goog-Upload-Offset':'0','X-Goog-Upload-Command':'upload, finalize'}),body:blob},600000);
  if(!up.ok)throw erroGoogle(up.status,await up.json().catch(()=>null));
  let f=(await up.json()).file;
  for(let i=0;i<90&&f.state!=='ACTIVE';i++){
    if(f.state==='FAILED')throw new ErroIA('A IA não conseguiu ler este vídeo. Grave de novo.');
    await espera(2000);
    const r=await buscar(urlIA('/v1beta/'+f.name),{headers:hdr()},30000);
    if(r.ok)f=await r.json();
  }
  if(f.state!=='ACTIVE')throw new ErroIA('O vídeo demorou demais para ser processado. Tente de novo.',{repetir:true});
  return {file_data:{mime_type:mime,file_uri:f.uri}};
}

/* Lista de modelos: o escolhido primeiro, depois outros "flash" disponíveis na chave (reserva) */
let reservaCache=null;
async function modelosParaTentar(){
  const principal=MODELO_PADRAO;
  if(!reservaCache){
    reservaCache=[];
    try{
      const r=await buscar(urlIA('/v1beta/models?pageSize=200'),{headers:hdr()},15000);
      if(r.ok){
        const j=await r.json();
        const ok=(j.models||[]).filter(m=>(m.supportedGenerationMethods||[]).includes('generateContent'))
          .map(m=>m.name.replace(/^models\//,''))
          .filter(n=>/gemini/i.test(n)&&!/(image|tts|live|embed|thinking-exp|robotics|computer|native|aqa|vision)/i.test(n));
        // estáveis antes de preview/exp; flash antes de pro (mais rápido e barato); versões mais novas primeiro
        const peso=n=>(/preview|exp/i.test(n)?10:0)+(/pro/i.test(n)?5:0)+(/lite/i.test(n)?2:0);
        const ver=n=>parseFloat((n.match(/gemini-(\d+(\.\d+)?)/)||[])[1]||0);
        reservaCache=ok.sort((a,b)=>peso(a)-peso(b)||ver(b)-ver(a));
      }
    }catch(e){}
  }
  // se o modelo configurado não existe nesta chave, usa direto os disponíveis (sem perder tempo com erro)
  if(reservaCache.length&&!reservaCache.includes(principal))return reservaCache.slice(0,6);
  return [principal,...reservaCache.filter(n=>n!==principal)].slice(0,6);
}

/* Uma chamada ao modelo */
/* Modo rápido: a tarefa é simples (transcrever e listar itens), não precisa da IA "pensar" muito */
const semModoRapido=new Set(); // modelos que não aceitam o ajuste
function modoRapido(modelo){
  if(semModoRapido.has(modelo))return {};
  if(/gemini-2\.5/i.test(modelo))return {thinkingConfig:{thinkingBudget:/pro/i.test(modelo)?128:0}};
  if(/gemini-(1|2\.0)/i.test(modelo))return {};
  return {thinkingConfig:{thinkingLevel:'low'}};
}
async function gerar(modelo,parte,v,tmo=45000,semSchema=false,mudo=false){
  const partes=Array.isArray(parte)?parte:[parte];
  const soAudio=partes.every(p=>p.text||(p.inline_data&&/^audio/.test(p.inline_data.mime_type)));
  const ini=Date.now();
  const tic=mudo?null:setInterval(()=>etapaTxt(`A IA está ouvindo o mecânico… ${Math.round((Date.now()-ini)/1000)}s (${modelo})`),1000);
  let r,j;
  try{
    r=await buscar(urlIA(`/v1beta/models/${encodeURIComponent(modelo)}:generateContent`),{method:'POST',headers:hdr({'Content-Type':'application/json'}),
      body:JSON.stringify({contents:[{parts:[...partes,{text:prompt(v,soAudio)+(partes.length>1&&!partes[0].text?`\n\nSão ${partes.length} gravações do mesmo carro: junte tudo num orçamento só, sem repetir itens.`:'')}]}],generationConfig:{responseMimeType:'application/json',...(semSchema?{}:{responseSchema:esquema}),temperature:0.2,...modoRapido(modelo)}})},tmo); // travou? passa para outra IA
    j=await r.json().catch(()=>null);
  }finally{if(tic)clearInterval(tic)}
  console.log('[IA]',modelo,r.status,((Date.now()-ini)/1000).toFixed(1)+'s');
  if(!r.ok&&r.status===400&&!semModoRapido.has(modelo)&&/think/i.test((j&&j.error&&j.error.message)||'')){semModoRapido.add(modelo);return gerar(modelo,parte,v,tmo,semSchema,mudo)}
  if(!r.ok&&r.status===400&&!semSchema&&/schema|JSON mode/i.test((j&&j.error&&j.error.message)||''))return gerar(modelo,parte,v,tmo,true,mudo);
  if(!r.ok)throw erroGoogle(r.status,j);
  const c=j&&j.candidates&&j.candidates[0];
  if(!c){const b=j&&j.promptFeedback&&j.promptFeedback.blockReason;throw new ErroIA(b?'A IA recusou este vídeo. Grave de novo, mostrando só o carro.':'A IA não respondeu nada.',{repetir:!b})}
  const txt=(c.content&&c.content.parts||[]).map(p=>p.text||'').join('');
  try{
    const res=JSON.parse(txt);
    if(!Array.isArray(res.itens))throw 0;
    res._modelo=modelo;res._seg=Math.round((Date.now()-ini)/1000);
    return res;
  }catch(e){throw new ErroIA('A IA respondeu fora do formato.',{repetir:true})}
}

/* Tenta várias vezes, com espera crescente, e troca de modelo se o principal estiver congestionado */
/* Etapa 1: transcrever a fala com a IA própria para isso (gemini-*-transcribe); reserva: Hydrogen. */
async function transcrever(parte,mostrar=true){
  await modelosParaTentar();
  const tr=[...(reservaCache||[]).filter(m=>/transcri/i.test(m)),'gemini-3.5-transcribe'].filter((m,i,a)=>a.indexOf(m)===i);
  const lista=[...tr,...tr,MODELO_PADRAO]; // tenta a de transcrição 2x (às vezes dá 503 na 1ª), depois o Hydrogen
  let ultimo,vazios=0;
  for(const modelo of lista){
    const ini=Date.now();
    const tic=mostrar?setInterval(()=>etapaTxt(`Transcrevendo a fala… ${Math.round((Date.now()-ini)/1000)}s`),1000):null;
    try{
      const r=await buscar(urlIA(`/v1beta/models/${encodeURIComponent(modelo)}:generateContent`),{method:'POST',headers:hdr({'Content-Type':'application/json'}),
        body:JSON.stringify({contents:[{parts:[parte,{text:'Transcreva fielmente, em português do Brasil, tudo o que é falado neste áudio de um mecânico de automóveis. Responda somente com a transcrição.'}]}],generationConfig:{temperature:0,...(/transcri/i.test(modelo)?{}:modoRapido(modelo))}})},40000);
      const j=await r.json().catch(()=>null);
      if(!r.ok)throw erroGoogle(r.status,j);
      // a IA de transcrição devolve em parts[].audioTranscription.text (não em parts[].text)
      const txt=((j.candidates&&j.candidates[0]&&j.candidates[0].content&&j.candidates[0].content.parts)||[]).map(p=>p.text||(p.audioTranscription&&p.audioTranscription.text)||'').join(' ').trim();
      console.log('[transcrição]',modelo,((Date.now()-ini)/1000).toFixed(1)+'s',txt.length,'caracteres');
      if(txt.length<3){vazios++;throw new ErroIA('Transcrição vazia ('+modelo+')',{repetir:true})} // vazio: tenta a próxima IA
      return {texto:txt,modelo,seg:Math.round((Date.now()-ini)/1000)};
    }catch(e){ultimo=e}
    finally{if(tic)clearInterval(tic)}
  }
  // todas devolveram vazio: aí sim provavelmente não há fala; senão, deixa o app tentar o áudio direto
  if(vazios===lista.length)throw new ErroIA('Não deu para entender a fala do mecânico. Grave de novo, falando perto do celular.');
  throw ultimo||new ErroIA('Não deu para transcrever a fala.',{repetir:true});
}

/* Estratégia rápida: 1ª rodada passa por todas as IAs disponíveis SEM esperar (a que funcionou da última vez vem primeiro);
   só se todas falharem, 2ª rodada com uma pausa. Modelo inexistente (404) é esquecido. */
async function gerarComInsistencia(parte,v){
  const tmo=(Array.isArray(parte)?parte[0]:parte).text?30000:45000;
  let modelos=(await modelosParaTentar()).filter(m=>!/transcri/i.test(m));
  const ok=S.get('modeloOk2','');
  if(ok&&modelos.includes(ok))modelos=[ok,...modelos.filter(m=>m!==ok)];
  else if(ok&&!modelos.includes(ok))modelos=[ok,...modelos];
  const ruins=new Set(S.get('modelosRuins',[]));
  modelos=modelos.filter(m=>!ruins.has(m));
  if(!modelos.length)modelos=[MODELO_PADRAO];
  let ultimo;
  // Texto (orçamento a partir da transcrição): corrida — 3 IAs ao mesmo tempo, vale a primeira que responder.
  if(!Array.isArray(parte)&&parte.text){
    const ini=Date.now();
    const tic=setInterval(()=>etapaTxt(`Montando o orçamento… ${Math.round((Date.now()-ini)/1000)}s`),1000);
    try{
      for(let rodada=0;rodada<2;rodada++){
        if(rodada){for(let x=8;x>0;x--){etapaTxt(`IA congestionada. Tentando de novo em ${x}s…`);await espera(1000)}}
        for(let k=0;k<modelos.length;k+=3){
          const onda=modelos.slice(k,k+3);
          const esperando=[];const proxima=()=>{const f=esperando.shift();if(f)f()};
          try{
            // escalonado: a 2ª IA só entra se a 1ª não responder em 8 s, a 3ª em 16 s (cada IA que responde é cobrada)
            let pronto=false,falhas=0;
            const res=await Promise.any(onda.map((m,i)=>new Promise((ok,no)=>{
              let t=null;
              const vai=()=>{if(pronto)return no(new ErroIA('dispensada',{repetir:true}));gerar(m,parte,v,tmo,false,true).then(r=>{pronto=true;ok(r)},e=>{falhas++;no(e);if(proxima)proxima()})};
              if(i===0)vai();else{t=setTimeout(vai,8000*i);esperando.push(()=>{clearTimeout(t);vai()})}
            })));
            S.set('modeloOk2',res._modelo);res._seg=Math.round((Date.now()-ini)/1000);return res;
          }catch(agg){
            const erros=(agg&&agg.errors)||[agg];ultimo=erros[0];
            const fatal=erros.find(e=>!(e instanceof ErroIA)||(!e.repetir&&!e.trocar));
            if(fatal&&erros.every(e=>e===fatal||!(e instanceof ErroIA)||(!e.repetir&&!e.trocar)))throw fatal;
          }
        }
      }
    }finally{clearInterval(tic)}
    throw new ErroIA((ultimo&&ultimo.message||'A IA não respondeu.')+' Tentamos todas as IAs disponíveis. Espere uns minutos e toque em "Montar orçamento com IA" de novo — o vídeo não se perde.');
  }
  for(let rodada=0;rodada<2;rodada++){
    if(rodada){for(let x=10;x>0;x--){etapaTxt(`IA congestionada. Tentando de novo em ${x}s…`);await espera(1000)}}
    for(let mi=0;mi<modelos.length;mi++){
      const modelo=modelos[mi];
      if(rodada&&ruins.has(modelo))continue;
      if(mi||rodada)etapaTxt(`Trocando para outra IA (${mi+1}/${modelos.length})…`);
      try{const res=await gerar(modelo,parte,v,tmo);S.set('modeloOk2',modelo);return res}
      catch(e){
        ultimo=e;
        if(!(e instanceof ErroIA)||(!e.repetir&&!e.trocar))throw e;
        if(e.status===404){ruins.add(modelo);S.set('modelosRuins',[...ruins]);if(S.get('modeloOk2','')===modelo)S.set('modeloOk2','')}
      }
    }
  }
  throw new ErroIA((ultimo&&ultimo.message||'A IA não respondeu.')+' Tentamos todas as IAs disponíveis. Espere uns minutos e toque em "Montar orçamento com IA" de novo — o vídeo não se perde.');
}

function prompt(v,soAudio){
  const tabela=cat.length?cat.map((c,i)=>`${i}: ${c.desc}`).join('\n'):'(vazia)';
  return `Você é o orçamentista de uma oficina mecânica no Brasil.
${soAudio?'Abaixo está a FALA do mecânico (áudio ou transcrição) dizendo o que encontrou no veículo e o que precisa ser feito. A fala é a fonte principal; a transcrição pode ter pequenos erros de palavras técnicas — interprete pelo contexto de oficina.':'O vídeo foi gravado pelo mecânico mostrando o veículo e FALANDO o que encontrou e o que precisa ser feito.'}

Veículo: ${v.modelo} ${v.ano} — placa ${v.placa}${v.km?` — ${v.km} km`:''}.

Tabela de preços da oficina (número: descrição):
${tabela}

Tarefas:
1. Transcreva fielmente, em português, tudo o que o mecânico fala.
2. Liste os itens do orçamento: peças e serviços (mão de obra) necessários. Separe peça e mão de obra em itens diferentes. Use quantidade correta (ex.: amortecedores costumam ser trocados em par).
3. Para cada item, se houver um item equivalente na tabela, informe o número em "tabela_id"; se não houver, use -1. Use a descrição da tabela quando houver correspondência.
4. Prioridade: "urgente" (segurança ou pode piorar logo), "recomendado" ou "pode esperar".
5. "motivo": frase curta com o que foi falado${soAudio?"":" ou visto. Se algo só aparece na imagem e o mecânico não falou, escreva \"visto no vídeo, confirmar\""}.
6. "resumo_cliente": 2 a 4 frases simples, para o dono do carro entender o que foi encontrado, sem termos técnicos difíceis.
7. "alertas": dúvidas que o balconista precisa confirmar antes de enviar (ex.: lado do carro, marca da peça, item não claro no áudio). Lista vazia se não houver.
Não invente defeitos. Não informe preços.`;
}
const esquema={type:'OBJECT',properties:{
  transcricao:{type:'STRING'},resumo_cliente:{type:'STRING'},
  itens:{type:'ARRAY',items:{type:'OBJECT',properties:{tipo:{type:'STRING',enum:['peca','servico']},descricao:{type:'STRING'},quantidade:{type:'NUMBER'},prioridade:{type:'STRING',enum:['urgente','recomendado','pode esperar']},motivo:{type:'STRING'},tabela_id:{type:'INTEGER'}},required:['tipo','descricao','quantidade','prioridade','motivo','tabela_id']}},
  alertas:{type:'ARRAY',items:{type:'STRING'}}},
  required:['transcricao','resumo_cliente','itens','alertas']};

/* Só o ÁUDIO vai para a IA (é a fala do mecânico que importa; o vídeo é a comprovação para o cliente).
   Tira o som do vídeo no próprio celular e gera WAV 16 kHz mono: ~32 KB por segundo (26 s ≈ 0,8 MB). */
async function extrairAudio(f){
  const AC=window.OfflineAudioContext||window.webkitOfflineAudioContext;
  if(!AC)throw new Error('sem OfflineAudioContext');
  const buf=await f.arrayBuffer();
  const ctx=new AC(1,1,16000);
  const ab=await new Promise((ok,no)=>{const pr=ctx.decodeAudioData(buf,ok,no);if(pr&&pr.then)pr.then(ok,no)});
  // mistura os canais em mono e reamostra para 16 kHz
  const n=Math.ceil(ab.duration*16000);
  const off=new AC(1,n,16000);const src=off.createBufferSource();src.buffer=ab;src.connect(off.destination);src.start();
  const mono=(await off.startRendering()).getChannelData(0);
  let pico=0;for(let i=0;i<mono.length;i+=8)pico=Math.max(pico,Math.abs(mono[i]));
  if(pico<0.01)throw new ErroIA('O vídeo está sem som. Grave de novo falando o que precisa ser feito.');
  const dv=new DataView(new ArrayBuffer(44+mono.length*2));
  const w=(o,t)=>{for(let i=0;i<t.length;i++)dv.setUint8(o+i,t.charCodeAt(i))};
  w(0,'RIFF');dv.setUint32(4,36+mono.length*2,true);w(8,'WAVE');w(12,'fmt ');dv.setUint32(16,16,true);dv.setUint16(20,1,true);dv.setUint16(22,1,true);
  dv.setUint32(24,16000,true);dv.setUint32(28,32000,true);dv.setUint16(32,2,true);dv.setUint16(34,16,true);w(36,'data');dv.setUint32(40,mono.length*2,true);
  for(let i=0;i<mono.length;i++){const x=Math.max(-1,Math.min(1,mono[i]));dv.setInt16(44+i*2,x<0?x*0x8000:x*0x7fff,true)}
  return new Blob([dv],{type:'audio/wav'});
}

/* Vários vídeos no mesmo orçamento: cada um vira áudio, cada fala é transcrita (em paralelo) e o orçamento sai de todas juntas.
   O que já foi preparado/transcrito fica guardado por vídeo (tocar de novo não refaz). */
const preparo=new WeakMap();
async function prepararParte(vid,n,tot,ctxAudio){
  const c=preparo.get(vid);
  if(c&&Date.now()-c.quando<40*60000)return c;
  const pre=tot>1?`Vídeo ${n}: `:'';
  let parte;
  try{
    const audio=await extrairAudio(vid);
    parte={inline_data:{mime_type:'audio/wav',data:await b64(audio)}};
  }catch(e){
    if(e instanceof ErroIA)throw new ErroIA(pre+e.message);
    // reserva: manda o próprio vídeo (reduzido se for grande)
    if(ctxAudio&&vid.size>14*1048576){try{await ctxAudio.resume();vid=await reduzirVideo(vid,ctxAudio,pc=>etapaTxt(`${pre}deixando o vídeo mais leve (${pc}%)`))}catch(e2){}}
    const mime=vid.type||'video/mp4';
    if(vid.size<=14*1048576)parte={inline_data:{mime_type:mime,data:await b64(vid)}};
    else{
      etapaTxt(`${pre}enviando o vídeo (${(vid.size/1048576).toFixed(0)} MB)`);
      for(let t=0;;t++){try{parte=await enviarArquivo(vid,mime);break}catch(e3){if(t>=2||!e3.repetir)throw e3;etapaTxt('Conexão falhou, enviando de novo…');await espera(4000)}}
    }
  }
  const r={parte,quando:Date.now()};preparo.set(videos[n-1],r);return r;
}

async function analisar(){
  if(!cfg.key){return pedirEntrada()}
  const v=veicAtual();if(!v||!videos.length)return;
  if(!navigator.onLine){toast('Sem internet no aparelho');return}
  etapas.length=0;analisando=true;$('bAnalisar').disabled=true;
  const tot=videos.length;
  // reserva (caso o celular não consiga tirar o áudio): precisa ser criado já no toque do botão
  let ctxAudio=null;
  if(videos.some(x=>x.size>14*1048576&&!preparo.get(x))&&tipoGravacao()!==null){try{ctxAudio=new (window.AudioContext||window.webkitAudioContext)();ctxAudio.suspend()}catch(e){}}
  try{
    etapa(tot>1?`Separando a fala dos ${tot} vídeos`:'Separando a fala do mecânico');
    const preps=[];
    for(let i=0;i<tot;i++)preps.push(await prepararParte(videos[i],i+1,tot,ctxAudio));
    const mbV=videos.reduce((s,x)=>s+x.size,0)/1048576;
    const mbA=preps.reduce((s,p)=>s+(p.parte.inline_data?p.parte.inline_data.data.length*0.75:0),0)/1048576;
    etapaTxt(`Fala separada (${mbA.toFixed(1)} MB em vez de ${mbV.toFixed(0)} MB)`);

    etapa(tot>1?`Transcrevendo as ${tot} falas…`:'Transcrevendo a fala…');
    const ini=Date.now();
    const ticTot=tot>1?setInterval(()=>etapaTxt(`Transcrevendo as ${tot} falas… ${Math.round((Date.now()-ini)/1000)}s`),1000):null;
    let falhou=false;
    try{
      await Promise.all(preps.map(async(p,i)=>{
        if(p.tr)return;
        const ehAudio=p.parte.inline_data&&/^audio/.test(p.parte.inline_data.mime_type);
        if(!ehAudio){falhou=true;return}
        try{p.tr=await transcrever(p.parte,tot===1)}
        catch(e){console.log('[transcrição falhou]',e.message);falhou=true} // reserva: áudio direto para a IA que monta
      }));
    }finally{if(ticTot)clearInterval(ticTot)}

    let res;
    const seg=Math.round((Date.now()-ini)/1000);
    if(!falhou){
      etapaTxt(tot>1?`${tot} falas transcritas em ${seg}s`:`Fala transcrita em ${seg}s`);
      etapa('Montando o orçamento');
      const texto=tot>1?preps.map((p,i)=>`[Vídeo ${i+1}]\n${p.tr.texto}`).join('\n\n'):preps[0].tr.texto;
      res=await gerarComInsistencia({text:`Fala do mecânico (transcrição do áudio${tot>1?` de ${tot} vídeos do mesmo carro; junte tudo num orçamento só, sem repetir itens`:''}):\n"""\n${texto}\n"""`},v);
      res.transcricao=texto;res._seg+=seg;
    }else{
      etapaTxt('A IA está ouvindo o mecânico'); // reserva: manda os áudios/vídeos direto
      res=await gerarComInsistencia(preps.map(p=>p.parte),v);
    }
    etapa(`Orçamento montado em ${res._seg}s (${res._modelo})`);etapa('Confira os itens e os preços abaixo','ok');
    montar(res,v);
  }catch(e){etapa(e instanceof ErroIA?e.message:'Algo deu errado: '+(e.message||e)+'. Toque em "Montar orçamento com IA" de novo.','err')}
  finally{analisando=false;podeAnalisar();if(ctxAudio)try{ctxAudio.close()}catch(e){}}
}

/* ---------- Preços ---------- */
let analisando=false; // enquanto a IA trabalha a tabela não pode mudar: a resposta vem com o número da linha
function precoDe(desc,id){
  if(id>=0&&cat[id])return{desc:cat[id].desc,valor:cat[id].valor};
  const n=norm(desc),c=cat.find(c=>norm(c.desc)===n);
  if(c)return{desc:c.desc,valor:c.valor};
  return sugerirPreco(desc)||{desc,valor:0};
}
/* Item sem preço na tabela: procura um parecido na tabela e nos orçamentos anteriores e SUGERE o preço (marcado para conferir) */
const PARADAS=new Set('de da do das dos e a o em para com troca trocar substituir servico peca mao obra kit jogo par lado esquerdo esquerda direito direita ld le original'.split(' '));
const toks=s=>new Set(norm(String(s).replace(/\([^)]*\)/g,' ')).split(' ').filter(w=>w.length>1&&!PARADAS.has(w)));
const eixo=s=>/diant/i.test(s)?'d':/tras/i.test(s)?'t':'';
function parecido(a,b){if(eixo(a)&&eixo(b)&&eixo(a)!==eixo(b))return 0;const A=toks(a),B=toks(b);if(!A.size||!B.size)return 0;let i=0;for(const w of A)if(B.has(w))i++;return i/(A.size+B.size-i)}
function sugerirPreco(desc){
  const ehMO=/m[aã]o de obra|servi[cç]o|troca|instala|regulag|alinhamento|balanceamento|limpeza/i.test(desc);
  const mesmoTipo=d=>/m[aã]o de obra|servi[cç]o|troca|instala|regulag|alinhamento|balanceamento|limpeza/i.test(d)===ehMO;
  let melhor=null;
  for(const c of cat){if(!c.valor||!mesmoTipo(c.desc))continue;const sc=parecido(desc,c.desc);if(sc>=0.6&&(!melhor||sc>melhor.sc))melhor={sc,valor:c.valor,de:`tabela: ${c.desc}`}}
  for(let h=hist.length-1;h>=0;h--)for(const it of hist[h].itens||[]){
    if(!it.valor||!mesmoTipo(it.desc))continue;const sc=parecido(desc,it.desc);
    if(sc>=0.6&&(!melhor||sc>melhor.sc+0.05))melhor={sc,valor:it.valor,de:`orçamento${hist[h].num?' nº '+hist[h].num:' anterior'}: ${it.desc}`};
  }
  return melhor?{desc,valor:melhor.valor,sug:melhor.de}:null;
}
/* Mede a velocidade de cada IA da chave e passa a usar a mais rápida */
async function testarIAs(){
  const out=$('testeIA');
  if(!cfg.key){out.textContent='Salve o código da oficina primeiro.';return}
  out.textContent='Testando… (até 30 s)';$('bTestarIA').disabled=true;
  reservaCache=null;S.set('modelosRuins',[]);
  try{
    const lista=[...new Set([...(await modelosParaTentar()),...(reservaCache||[])])].slice(0,8);
    const res=await Promise.all(lista.map(async m=>{
      const t=Date.now();
      try{
        const r=await buscar(urlIA(`/v1beta/models/${encodeURIComponent(m)}:generateContent`),{method:'POST',headers:hdr({'Content-Type':'application/json'}),
          body:JSON.stringify({contents:[{parts:[{text:'Responda apenas: OK'}]}],generationConfig:{temperature:0,...modoRapido(m)}})},30000);
        const j=await r.json().catch(()=>null);
        if(!r.ok)return{m,ok:false,msg:erroGoogle(r.status,j).message};
        return{m,ok:true,s:(Date.now()-t)/1000};
      }catch(e){return{m,ok:false,msg:e.message}}
    }));
    res.sort((a,b)=>(b.ok-a.ok)||((a.s||0)-(b.s||0)));
    out.textContent=res.map(x=>x.ok?`✓ ${x.m}: ${x.s.toFixed(1)} s`:`✗ ${x.m}: ${x.msg}`).join('\n')||'Nenhuma IA encontrada.';
    const melhor=res.find(x=>x.ok);
    if(melhor){S.set('modeloOk2',melhor.m);out.textContent+=`\n\nVai usar primeiro: ${melhor.m}`}
  }catch(e){out.textContent='Não deu para testar: '+e.message}
  finally{$('bTestarIA').disabled=false}
}
