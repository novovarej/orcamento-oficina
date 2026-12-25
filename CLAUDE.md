# Orçamento Rápido — Oficina

## Objetivo
App para oficina mecânica montar orçamentos em poucos minutos, sem um funcionário dedicado só a isso.
Produto que o Tiago (Novo Varejo) pretende vender para oficinas de Botucatu e região.

## Contexto do cliente piloto
- A oficina já usa um sistema de oficina; o gargalo é **montar o documento** do orçamento.
- O orçamento chega ao cliente pelo **WhatsApp**.
- Quem usa é o **funcionário do balcão**, no computador.

## Plano de entrada: limite de aparelhos (v2.1, 25/12/2026)
- Regra do Tiago: a versão de entrada atende 2 celulares (1 do dono, 1 de funcionário); cada celular de funcionário a mais custa R$ 99/mês. Integração com ERP é outra versão, para depois.
- Cada navegador tem um id (`orv_disp`/`ord_disp`), mandado em `X-Aparelho`. `Loja.entrar()` ocupa a vaga livre sozinho; sem vaga responde 402. Computador também conta como aparelho.
- Extras contratados: `EXTRAS` no `wrangler.jsonc` (`{"CODIGO":1}` = 2 da equipe).  A piloto está com 2 extras (3 da equipe) para o Tiago testar.
- O dono vê os aparelhos na aba Oficina e pode tirar ou liberar. Se trocar de celular, entra com o código e o anterior sai.
- O código antigo (`OFICINAS`) fica fora do limite, porque só usa a IA no aparelho. Desligar quando a equipe do piloto estiver no link novo.

## Prévia dos pull requests
- O Cloudflare roda `wrangler preview` em cada PR. Exige o bloco `previews` no `wrangler.jsonc`; sem ele a checagem falha (foi o que houve no PR 1). Os dados da prévia são separados da produção. A IA não responde na prévia, porque o segredo `GEMINI_KEY` não vai junto.

## Dois apps: equipe e dono (v2.0, 25/12/2026)
- Pedido do Tiago: visual mais bonito e completo, e um app para o dono receber os orçamentos da equipe e autorizar ou enviar ao cliente.
- **Equipe** em `/` (`index.html`, `equipe.js`, `ia.js`); **dono** em `/dono/` (`dono/index.html`, `dono/dono.js`), com ícone, manifest e service worker próprios. Comum aos dois: `comum.css` e `comum.js` (editor do orçamento, mensagem do WhatsApp, planilha, vídeos, avisos). Fontes Barlow em `fontes/`.
- **Situações**: aguardando → autorizado → enviado → aprovado/recusado; o dono pode devolver com recado. Se a equipe altera um autorizado, volta a aguardar. O servidor confere tudo (inclusive a `versao`, para o dono não autorizar algo que mudou depois que abriu). O dono pode desligar "Só sai com a minha autorização".
- **Dados no servidor**: `src/loja.js`, um Durable Object com SQLite por oficina (orçamentos, histórico, vídeos, tabela, veículos, avisos). Criado sozinho no deploy pela `migrations` do `wrangler.jsonc`. Não apagar nem renomear a migration `v1`.
- **Acesso**: o repositório é PÚBLICO. Código do dono: só o SHA-256 em `DONOS` (criar com `node scripts/novo-dono.mjs CODIGO`). Código da equipe: `CODIGO-DA-OFICINA-XXXX-XXXX`, sorteado no servidor e trocado pelo dono na aba Oficina. Código antigo (`OFICINAS`) só usa a IA, não abre dados. Nunca gravar códigos reais no repositório.
- Celular com código antigo continua funcionando só no aparelho (modo "local"). Ao abrir o link da equipe, tabela, dados da oficina e veículos sobem se o servidor ainda não tiver. Orçamentos antigos ficam só no aparelho.
- **Vídeos**: ficam no IndexedDB do celular e sobem em partes de 1 MB, continuando de onde pararam. Limite de 200 MB por vídeo. `LIMITE_VIDEOS_MB` (800) por oficina: ao encher, apaga os mais antigos. Plano gratuito do Cloudflare: 1 GB por oficina, 5 GB no total. Para mais oficinas, plano pago ou R2.
- **Avisos** (Web Push sem conteúdo, `src/push.js`): chaves VAPID criadas por oficina. Falta conferir num celular de verdade. No iPhone só funciona com o app na Tela de Início.
- Quem manda na tabela de preços é o dono; preço de orçamento autorizado ou enviado entra nela sozinho.
- Testado com `wrangler dev` + Google simulado + Playwright (fluxo completo, modo antigo, vídeo de 30 MB).

As seções abaixo contam a história das versões 0.x e 1.x; onde divergirem desta, vale esta.

## Como era na v0.2 (orçamento por vídeo, 16/11/2026)
- Decisão do Tiago: fluxo simples, **só vídeo + WhatsApp**. Cliente e veículo são cadastrados antes; o mecânico grava o vídeo falando o diagnóstico; a IA monta o orçamento.
- `public/index.html` único (HTML + CSS + JS puro), feito para o **celular**.
- IA: Google Gemini (REST `generateContent`, modelo configurável, padrão `gemini-4-hydrogen` (desde v0.9)), chamada direto do navegador com a chave da oficina (guardada em localStorage). Vídeo até 14 MB vai inline; acima disso, File API resumable.
- Resposta em JSON (schema): transcrição, resumo para o cliente, itens (peça/serviço, qtd, prioridade, motivo, `tabela_id`) e alertas. **A IA não dá preço**: os preços vêm da tabela da oficina; item sem preço fica em vermelho.
- Envio: Web Share API (vídeo + texto) para o WhatsApp; alternativa só texto via wa.me no número do cliente.
- Dados em localStorage com prefixo `orv_`: cfg, veics, cat (tabela de preços que aprende), hist (sem vídeo).
- Precisa abrir por **https** (câmera e compartilhamento não funcionam em arquivo local nem dentro de artifact).
- `public/versao-0.1-manual.html`: v0.1, orçamento digitado no computador.

## Resiliência da IA (v0.3, 17/11/2026)
- Erro 503 "high demand" do Gemini apareceu no 1º teste real (HB20). Agora: até 3 tentativas por modelo (espera 5s e 15s, com contagem na tela), depois troca para modelo de reserva (lista `models` da própria chave, só gemini flash/pro estáveis, até 4 modelos).
- Erros traduzidos para português (chave inválida, limite 429, congestionado, sem internet, tempo esgotado, resposta fora do formato).
- Vídeo enviado é reaproveitado por 40 min se o balconista tocar de novo — não reenvia 30 MB.
- Testado com respostas simuladas (Playwright): ok, 503 só no principal → reserva, tudo 503, chave inválida.

## Servidor (v0.4, 17/11/2026)
- Cloudflare Worker (`src/worker.js`, `wrangler.jsonc`) serve `public/` e repassa `/api/*` ao Gemini com a chave do segredo `GEMINI_KEY`. A chave nunca vai ao celular.
- Acesso por **código da oficina** (cabeçalho `X-Codigo-Oficina`), lista em `OFICINAS` no `wrangler.jsonc`. Só caminhos necessários são liberados (models, generateContent, upload de arquivo, status do arquivo, /api/ping).
- Upload resumable: o servidor troca o `x-goog-upload-url` do Google por `/api/upload-sessao?u=...` e repassa em streaming (testado com 69 MB).
- No app, campo "Código da oficina"; se o valor começar com `AIza`, usa o Google direto (modo teste).
- Testado com `wrangler dev` + Google simulado (`GOOGLE_API` em `.dev.vars`) + Playwright.

## Só o áudio vai para a IA (v0.5, 17/11/2026)
- Tiago: "o vídeo é só comprovação; o que importa é o áudio, onde o mecânico explica tudo".
- O app extrai o som do vídeo no celular (`decodeAudioData` + `OfflineAudioContext`) → WAV 16 kHz mono (~32 KB/s; 26 s ≈ 0,8 MB) e manda só isso, inline. O vídeo original segue para o cliente pelo WhatsApp.
- Vídeo sem som → aviso para gravar de novo. Se o aparelho não conseguir extrair o áudio, reserva: manda o vídeo (reduzido a ~1,2 Mbps se > 14 MB, ou upload).
- Botão Gravar abre câmera dentro do app (MediaRecorder, 720p ~2,5 Mbps, até 3 min); sem permissão/aparelho antigo → câmera do sistema.
- No 1º teste real pelo servidor (31 MB, 4G), o upload falhou uma vez e o app reenviou sozinho; ficou lento — motivo desta mudança.

## Modo rápido (v0.6, 17/11/2026)
- Com o áudio (0,8 MB) a demora passou a ser a resposta da IA. Agora vai `thinkingConfig` baixo (`thinkingLevel:'low'`; na 2.5 `thinkingBudget` 0/128); se o modelo recusar (400 com "think"), repete sem o ajuste.
- Contador de segundos na tela enquanto a IA responde; ao final mostra o tempo e o modelo usado (para diagnosticar lentidão).

## Escolha rápida da IA (v0.7, 17/11/2026)
- No teste real o principal (`gemini-3.8-flash`) falhou e o app esperou 5s+15s antes da reserva — lento. A chave do Tiago mostra no AI Studio o "Gemini 4 Hydrogen" (`gemini-4-hydrogen`).
- Agora: lista de modelos da chave aceita qualquer gemini de texto (não só flash/pro); se o modelo configurado não existe na chave, usa direto os disponíveis; 1ª rodada passa por todos sem esperar, 2ª rodada após 10s.
- Guarda em localStorage `orv_modeloOk` (o que funcionou, tentado primeiro) e `orv_modelosRuins` (404). Salvar ⚙️ zera os dois.

## Diagnóstico de velocidade (v0.8, 17/11/2026)
- Teste real (CR-V, 46 s de áudio = 1,4 MB): 89 s+ esperando uma única resposta (chave no nível gratuito).
- Limite de 45 s por resposta: estourou → passa para a próxima IA.
- ⚙️ "Testar IAs": manda "Responda apenas: OK" para cada modelo da chave em paralelo, mostra o tempo de cada um e grava o mais rápido em `orv_modeloOk`.
- Contador mostra o modelo em uso. Versão aparece em ⚙️. `public/_headers` com `Cache-Control: no-cache`.

## Duas etapas: transcrever + montar (v1.0, 18/11/2026)
- Medição real no PC do Tiago (18/11): `gemini-3.7-flash` travou 78 s e deu 503 (era o que o celular usava, aprendido em `orv_modeloOk`); `gemini-4-hydrogen` deu 503 com áudio mas respondeu texto em 8,7 s; `gemini-3.5-transcribe` transcreveu 40 s de áudio em 8,9 s (não aceita JSON mode).
- Agora: etapa 1 = `*-transcribe` (reserva: Hydrogen) só transcreve; etapa 2 = Hydrogen monta o JSON a partir do texto (30 s por modelo, depois reserva). Se a transcrição falhar toda, volta ao áudio direto.
- Modelo principal fixo = `MODELO_PADRAO` (o campo antigo `cfg.modelo` não manda mais). Aprendizado renomeado para `orv_modeloOk2` (descarta o 3.7 gravado). Corrigido bug: o reset do aprendizado rodava a cada abertura do app.
- Se o modelo recusar `responseSchema`/JSON mode (400), repete sem schema.

## Vários vídeos por orçamento (v1.1, 18/11/2026)
- Pedido do Tiago. Até 6 vídeos (`videos[]`); Galeria aceita vários de uma vez; lista com ▶ (ver) e ✕ (remover); botões viram "Gravar outro" / "+ Da galeria".
- Cada vídeo → áudio → transcrição em paralelo; o Hydrogen recebe "[Vídeo 1] … [Vídeo 2] …" e junta num orçamento só, sem repetir itens. Reserva: manda todos os áudios/vídeos direto numa chamada.
- Preparo/transcrição guardados por vídeo (WeakMap `preparo`, 40 min). WhatsApp: compartilha todos os vídeos + texto. Botão "🆕 Começar outro orçamento" limpa os vídeos.

## Correção da transcrição (v1.2, 18/11/2026)
- Teste real no celular: "não deu para entender a fala" com áudio nítido. Causa: `gemini-3.5-transcribe` devolve o texto em `parts[].audioTranscription.text`, não em `parts[].text` (confirmado no PC com áudio real do Wikimedia: 7,6 s para 40 s de fala; às vezes 503).
- Agora lê os dois campos; tenta a transcrição 2x antes do Hydrogen; vazio de uma IA → tenta a próxima; se tudo falhar, manda o áudio direto para a IA que monta (não trava com erro).

## Corrida entre IAs (v1.3, 18/11/2026)
- 1º teste ponta a ponta real (PC, fala do Wikimedia): transcrição 11,5 s ✓; montar levou 29 s porque hydrogen 503, argon/carbon 429, 3.8/3.7 503, até o 3.6-flash responder.
- Agora a etapa "montar" (só texto) dispara 3 IAs ao mesmo tempo (`Promise.any`) e usa a primeira; se a onda falhar, próximas 3; 2ª rodada após 8 s. A vencedora vai para `orv_modeloOk2` (primeira da próxima vez).

## No ar (18/11/2026)
- App: https://orcamento-rapido.novo-varej.workers.dev (Cloudflare Workers, deploy automático a cada push no main). Código piloto: PILOTO-GVG4W.
- Chave Gemini no **Nível 1, plano pré-pago** (R$ 170 de crédito, recarga automática desativada — Tiago quer só pré-pago). Antes disso o projeto ficava em "Pagamento obrigatório/Nível gratuito" por causa de cartão recusado na conta de faturamento.
- Teste ponta a ponta real no Nível 1 (fala de 2 min): transcrição 5 s + montar 4 s = **~11 s no total** (gemini-3.5-transcribe + gemini-4-hydrogen).

## Custo e corrida escalonada (v1.4, 18/11/2026)
- Preços (paid tier, nov/2026): gemini-3.5-transcribe ≈ US$ 0,005/min de áudio; gemini-4-hydrogen US$ 1,50/1M entrada e US$ 7,50/1M saída. Estimativa por orçamento (1 min de fala): ~US$ 0,015 (≈ R$ 0,08–0,10).
- A corrida da v1.3 disparava 3 IAs juntas (cada uma que responde é cobrada). Agora é escalonada: a 2ª só entra após 8 s sem resposta (ou se a 1ª falhar), a 3ª após 16 s. No normal, só o Hydrogen é chamado.

## Tabela de preços: importar e sugerir (v1.5–1.6, 18/11/2026)
- ⚙️ "Importar planilha de preços": .csv/.txt (detecta ; TAB | , e acentos do Windows/cp1252) e .xlsx/.xls/.ods (SheetJS carregado sob demanda do cdn.sheetjs.com). Acha as colunas pelo cabeçalho (prefere "preço/valor venda", ignora custo/compra/total) ou, sem cabeçalho, pela coluna mais numérica + coluna de texto mais longa. Mescla com a tabela (atualiza iguais, acrescenta novos) e pede para Salvar.
- O campo da tabela aceita colar do Excel (TAB) e "descrição 100,00".
- Item sem preço exato: `sugerirPreco` procura item parecido (Jaccard ≥ 0,6 nas palavras, ignora lado/marca entre parênteses, nunca mistura dianteiro×traseiro nem peça×mão de obra) na tabela e nos orçamentos anteriores (`hist`). Fica amarelo com "💡 Preço sugerido (orçamento nº X…)"; editar o valor tira a marca.

## Ícone e app instalável (v1.7, 18/11/2026)
- `public/manifest.webmanifest` (nome "Orçamento Rápido", curto "Orçamento", standalone, tema #1C2128, fundo #F26B1D), ícones `icon-192/512.png`, `icon-maskable-512.png`, `apple-touch-icon.png`, `favicon.png` (laranja, câmera escura com play, "R$" branco; gerados com PIL).
- `public/sw.js` mínimo (sem cache) só para o Chrome permitir "Instalar app"; registrado apenas em https.
- Quem já tinha salvo o atalho antes precisa apagar e adicionar de novo para pegar o ícone.

## Pendências conhecidas
- Teste com vídeo real do mecânico no celular (HB20/CR-V) na versão 1.3.

## Regras
- Interface e textos em português do Brasil; valores em R$.
- Manter simples: o usuário é balconista, não técnico.
- Testar abrindo `public/index.html` direto no navegador (modo teste com chave AIza) ou com `wrangler dev`.

## Próximas ideias
- Importar peças/preços do sistema da oficina (planilha exportada).
- Lembrete de follow-up para orçamento enviado sem resposta.
- Página para o cliente ver os vídeos e aprovar pelo link, sem depender de anexar vídeo no WhatsApp.
