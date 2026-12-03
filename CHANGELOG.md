# Changelog - CRM Natuclinic

## 2026-12-03 — Disparo para uma lista importada

### Adicionado
* **Na tela de Disparo, o público agora pode ser uma lista em CSV** (colunas "nome" e "telefone"), mesmo para quem ainda não tem ficha nem conversa no CRM. Antes o disparo só alcançava quem já tinha conversado pelo WhatsApp do CRM.
  * Quem pediu para não receber campanhas continua de fora, assim como quem já recebeu o mesmo template. Telefones repetidos ou inválidos são ignorados e contados na tela.
  * O botão só libera depois de confirmar que as pessoas aceitaram receber mensagens da clínica (exigência da Meta). O aceite precisa ser refeito a cada arquivo.
  * A lista não é gravada no banco e não cria fichas.

## 2026-11-11 — A IA acha o preço pelo nome que o paciente fala

### Corrigido
* **A IA respondia "não tenho esse valor" para procedimentos que estavam ativos na tabela.** No primeiro teste em produção, "Quanto tá o 4 life infantil" e "E do cart 2?" não acharam nada, apesar de "4Life Transfer Factor - Infantil" e "Cart 2 Gold" estarem ativos. Eram dois defeitos da busca por nome:
  * O paciente escreve "4 life" e o cadastro tem "4Life" (junto). Agora as duas formas casam.
  * Os nomes do Amigo são longos ("Cart 2 Gold- (Colágeno tipo 2, Magnésio, Vitamina c...) 590mg."), e a busca exigia que metade do nome aparecesse no pedido. Agora conta quanto do **pedido** aparece no nome: "cart 2" acha o item.
* Palavras como "valor" e "quanto custa" no pedido deixam de atrapalhar a busca.
* Letras soltas passam a distinguir itens: "vitamina a" não pode mais cair em "Vitamina E" (preço errado), e o nome exato vence o parecido ("lavieen" não vira "Lavieen Retorno").
* Quando o pedido serve para vários itens ("botox", "hipro", "4 life"), a IA continua perguntando qual é, em vez de escolher um e informar o valor errado.
* Conferido contra a tabela real de produção: os 435 itens são achados pelo próprio nome (435 de 435), e nenhum pedido curto (as duas primeiras palavras do nome) fica sem resposta: 277 acham o item certo e 147 viram pergunta de "qual deles?".

## 2026-11-11 — Página "Procedimentos" no menu

### Adicionado
* **Página própria "Procedimentos" no menu lateral**, com a lista dos procedimentos da clínica e o valor de cada um. Ela substitui o bloco "Tabela de preços" que ficava dentro da configuração do Agente de IA.
  * **Ativo** é o procedimento cujo valor a IA pode informar quando o paciente pergunta quanto custa. Os inativos continuam com "o valor é definido na avaliação". Só dá para ativar procedimento com valor.
  * **Seleção em lote:** checkbox em cada linha, "Selecionar todos" (da lista filtrada) e Shift + clique para marcar um intervalo.
  * **Ativar e desativar em massa:** os botões valem para os selecionados; sem seleção, valem para todos os procedimentos da lista filtrada (o texto do botão diz quantos, por exemplo "Ativar 13 filtrados"). Ao ativar, os sem valor ficam inativos e o aviso diz quantos foram.
  * **Busca** por nome e filtros **Todos / Ativos / Inativos / Sem valor**, cada um com a contagem.
  * **As mudanças só valem ao clicar em "Salvar alterações".** A tela mostra quantas alterações estão pendentes, tem "Descartar" e avisa ao recarregar a página com alteração não salva. Se o salvamento falhar (por exemplo, nome repetido), o que foi digitado continua na tela.
  * Quem não é administrador só consulta: a tela esconde seleção, edição, importar e salvar.

### Alterado
* No modal do Agente de IA, o bloco "Tabela de preços" virou um atalho "Abrir Procedimentos". Os dados e as rotas (`/api/precos`) são os mesmos, então nada do que já foi gravado se perde.

## 2026-11-11 — Tabela de preços para a IA responder "quanto custa"

### Adicionado
* **Tabela de preços na tela do Agente de IA.** A API do Amigo não envia valores (ela devolve só o nome dos procedimentos, sem nenhum campo de preço), então os valores ficam no CRM. O botão "Importar do Amigo" traz os nomes dos procedimentos e o valor é digitado uma vez, com uma condição opcional (por exemplo "por sessão") e o interruptor **Liberar**. A tabela tem busca, adicionar e remover linha, e fica salva em `crm_settings.precos_ia`.
* **A IA passa a consultar o preço de verdade.** Nova ferramenta `consultar_preco`: quando o paciente pergunta quanto custa um procedimento, a IA consulta a tabela e informa o valor e a condição exatamente como estão cadastrados.
  * Procedimento com **Liberar** desligado, sem valor ou fora da tabela: a IA não cita valor e segue a regra de antes (no modo Vendas, o valor é definido na avaliação; no modo Qualificação, passa a conversa).
  * Procedimentos parecidos ("preenchimento", que existe como labial e malar): a IA pergunta qual é antes de falar de valor. A busca ignora acento e caixa, e palavras como "pele" não bastam sozinhas (limpeza de pele não vira peeling de pele).
  * O valor de um procedimento não liberado nunca é enviado ao Gemini: a ferramenta só devolve o que está liberado.
  * A ferramenta e a regra só entram no prompt quando há ao menos um valor liberado. Sem tabela, a IA se comporta como antes.
* A tabela aceita até 1.000 procedimentos. O catálogo da Natuclinic no Amigo tem 436 itens (serviços, produtos e protocolos), bem mais que os 145 da agenda.
* `scripts/seed-precos-ia.mjs` carrega a tabela de um arquivo JSON (por exemplo, o extraído da tela "Consultar valor dos procedimentos" do Amigo). Por padrão só confere o arquivo; para gravar no D1 exige `--aplicar`, e recusa sobrescrever uma tabela já salva sem `--sobrescrever`. Os valores vêm com **Liberar** desligado.
* Rotas novas: `GET /api/precos` (qualquer usuário logado), `PUT /api/precos` e `GET /api/precos/amigo` (só admin; o segundo consulta o Amigo de todas as unidades ativas). A leitura da tabela pela IA tem cache de 1 minuto por instância.

### Observação
* O bloco "PREÇOS AUTORIZADOS" do Contexto da IA continua valendo para os procedimentos que não estão na tabela. Para os que estão, a tabela manda.

## 2026-11-09 — Mensagens enviadas presas em um tique só

### Corrigido
* **Mensagens que o paciente já tinha lido apareciam com um tique só ("enviada").** Isso acontecia com cerca de 1 a 3% das mensagens, mais quando o paciente estava com a conversa aberta. A Meta manda os avisos "enviada", "entregue" e "lida" em webhooks separados e sem ordem garantida, e o webhook gravava o último que chegava. Um "enviada" atrasado rebaixava uma mensagem lida. Já um "entregue" que chegava antes de a mensagem ser gravada no banco não achava a linha e se perdia.
* Agora `waApplyStatus()` só deixa o status avançar (enviada → entregue → falhou → lida). O aviso que chega antes da mensagem existir fica guardado na tabela nova `wa_status_pending`, e `waApplyPendingStatus()` o aplica logo depois do INSERT em todos os caminhos de envio (atendente, IA, mídia, template e áudio). Pendentes com mais de 2 dias são apagados.
* As mensagens que já estavam presas continuam com um tique, porque o aviso delas já se perdeu.

## 2026-10-30 — Busca de formulários desligada por padrão e campanhas fora do CRM

### Alterado
* **A busca de formulários do Meta Lead Ads passa a ser opcional.** Ela só roda com `META_LEADS_TOKEN` ou `META_PAGE_ID` configurado. A clínica capta por landing page e grupo VIP, não por formulário instantâneo. Ligada sem uso, só fazia chamadas à toa na Meta e mantinha um alerta falso no briefing. O alerta de erro dela também só aparece enquanto ela está ligada.
* **Campanhas que mandam para outro número ou para landing page de propósito** não geram mais o alerta "resultados na Meta que não chegam ao CRM". A lista fica em `crm_settings.gestor_campanhas_fora_crm` (trechos do nome, por exemplo `["dra-debora", "esquenta black"]`). Elas continuam nos números de gasto e CPL do briefing.

## 2026-10-30 — Formulários do Meta Lead Ads no Kanban e destino dos anúncios

### Adicionado
* **Formulários instantâneos da Meta viram lead no Kanban.** Antes, quem preenchia o formulário de um anúncio ficava só na Central de Leads da Meta. Agora o `/api/flow-tick` busca os envios a cada `META_LEADS_SYNC_MIN` (padrão 5 min), sem webhook para configurar, e cria o lead em "Novos". A origem é `Meta Ads (formulário): <nome do formulário>`. O e-mail e as perguntas personalizadas vão para as notas, e o `created_at` é a hora real do envio.
  * Se o telefone já existe no CRM, o formulário completa o lead existente em vez de duplicar.
  * O anúncio de origem fica em `ad_referral.source_id`, então o briefing e o ROI por campanha já atribuem esses leads.
  * Cada envio é importado uma vez só (`meta_leadgen`). Cada lead novo gera notificação e push ("ainda não mandou mensagem, chamar pelo WhatsApp").
  * Backfill manual (admin): `POST /api/meta-leads/sync?dias=30` (até 90 dias), sem push por lead.
  * Token: `META_LEADS_TOKEN` ou, se não houver, o `META_ADS_TOKEN`. Ele precisa ter `leads_retrieval`, `pages_show_list`, `pages_read_engagement` e `pages_manage_ads`, com a Página atribuída ao usuário do sistema. `META_PAGE_ID` é opcional: sem ele, usa as páginas do `/me/accounts`. O token da página é obtido sozinho.
  * Se o sync falha, aparece um alerta no briefing.
* **O sync do Meta Ads grava para onde cada conjunto de anúncios manda o clique** (`ad_ads.adset_destino`: WhatsApp, Direct do Instagram, Messenger, formulário...). O alerta do briefing "resultados na Meta que não chegam ao CRM" passa a dizer o destino. O lote do INSERT de anúncios caiu para 11 linhas para caber no limite de 100 parâmetros do D1.

## 2026-10-29 — Briefing do Gestor e checklist de tráfego automática

### Adicionado
* **Briefing do Gestor** (`GET /api/gestor/briefing`). Reúne o que a checklist diária do gestor de tráfego manda conferir: leads da noite por origem, agenda do Amigo, follow-ups, conversas esperando resposta, orçamentos em aberto, gasto/CPL/CPC/CPM/CTR/frequência/alcance/impressões contra a média dos 7 dias anteriores, semana e mês, ROAS, campanhas (CPL pelo maior número entre leads no CRM e resultados na Meta), melhor criativo e criativos com fadiga. Gera alertas (campanha ativa sem entrega, campanha com resultados na Meta que não chegam ao CRM, CPL ou gasto fora da curva, ritmo do orçamento, sync da Meta falhando ou parado) e uma lista de prioridades com sugestões de escalar, reduzir ou pausar. Não altera nada nas campanhas.
  * De manhã olha o dia de ontem (fechado). No fim do dia, olha o dia de hoje e a agenda de amanhã. `?momento=manha|tarde` força o momento e `?formato=texto` devolve só o texto.
  * Se os dados da Meta não chegam até o dia de referência, os números de anúncio saem do briefing e os itens de tráfego ficam desmarcados, em vez de mostrar R$ 0,00.
  * Autenticação: sessão do CRM ou `GESTOR_BRIEFING_KEY` (`Authorization: Bearer` ou `?key=`).
* **Push às 8h e às 18h** (de segunda a sábado) pelo `/api/flow-tick`, para os usuários em `GESTOR_BRIEFING_USUARIOS`. Uma trava por data em `crm_settings` impede envio em dobro com ticks simultâneos. Se nenhum desses usuários tem aparelho inscrito, não manda (o `sendPushToAll` mandaria para todo mundo). O último briefing fica em `crm_settings.gestor_briefing_ultimo`.
* **`scripts/checklist-gestor.gs`**: Apps Script para a planilha da checklist. Às 8h e às 18h, ou pelo menu "Checklist automática", busca o briefing, marca TRUE na coluna do dia só nos itens que os dados confirmaram (com o número na nota da célula), grava as abas "Indicadores" e "Briefing" e manda o texto por e-mail. Nunca desmarca nada. O menu também tem "Começar semana nova".
* Variáveis novas: `GESTOR_BRIEFING_KEY`, `GESTOR_BRIEFING_USUARIOS`, `GESTOR_BRIEFING_HORA_MANHA` (padrão 8), `GESTOR_BRIEFING_HORA_TARDE` (padrão 18), `GESTOR_ORCAMENTO_MENSAL` (opcional, para o ritmo do orçamento) e `GESTOR_SITE_URLS` (opcional, URLs separadas por vírgula, para checar status, título e meta description de manhã).

## 2026-10-22 — Origem do anúncio no lead, disparo por campanha e automações do Kanban

### Adicionado
* **Origem do anúncio no lead.** O card do Kanban mostra a campanha do anúncio de onde o lead veio (o caminho completo fica no tooltip). A ficha do lead mostra campanha, conjunto (segmentação) e anúncio, com miniatura e título. O vínculo usa o `source_id` que o webhook já gravava em `leads.ad_referral`, cruzado com o catálogo do sync do Meta Ads. Novo endpoint `GET /api/marketing/ad-catalog`.
* **Sync do Meta Ads traz o conjunto de anúncios.** Colunas novas `ad_ads.adset_id` / `adset_name`, criadas sozinhas em `ensureAdTables()`. Anúncios antigos ganham o conjunto no próximo sync.
* **Disparo segmentado por anúncio.** Na tela de Campanhas de Disparo, o novo campo "Origem do Anúncio" (campanha › conjunto › anúncio, com a contagem de leads de cada um) se combina com o público (etapa, público salvo ou todos). As proteções de opt-out, opt-in e não repetir template continuam valendo. O histórico de disparos ganhou a coluna "Público".
* **Automações do Kanban** (menu do funil › Automações do Kanban, só admin). São regras "SE o lead está em X e [não respondeu há N / respondeu / está sem mensagem há N / tem etiqueta] ENTÃO mover para Y". Rodam no `/api/flow-tick` com cadência própria (padrão 10 min, no máximo 50 movimentos por rodada). Usam o mesmo UPDATE de etapa do arrastar, com espelho no Financeiro e registro "moveu de etapa · automação" no histórico do lead.
  * Uma regra move o mesmo lead uma vez só por âncora (`crm_kanban_rule_runs`), então arrastar o card de volta não vira briga com a regra.
  * "Respondeu" só conta mensagem posterior à entrada do lead na etapa atual, para duas regras não ficarem jogando o lead de um lado para o outro.
  * Agendado e Ganho nunca são destino (dependem de consulta/pagamento e disparam CAPI), e lead em Ganho nunca é movido.
  * Botão "Testar regras salvas" mostra quem seria movido sem mover ninguém.
* **Ordenação "🔥 Precisa de atenção"** nos cards. A ordem é: lead quente da IA, depois quem está esperando nossa resposta, depois quem não respondeu a gente. Dentro de cada grupo, quem espera há mais tempo vem primeiro.

## 2026-09-16 — Follow-up automático travado nos mesmos leads antigos

### Corrigido
* **Follow-up parava de abrir novos lembretes.** A consulta que busca candidatos
  em `followupTick()` ([api-server.js:9434](api-server.js#L9434)) não tinha
  `ORDER BY`. Sem ordenação, o D1 devolvia sempre a mesma fatia de até 200 leads
  batendo no filtro (tipicamente os mais antigos) — e se esses já tinham um
  follow-up rodado pra mesma última mensagem (`mesma_ancora`), a fila inteira
  ficava presa neles: leads novos que realmente precisavam de um lembrete nunca
  chegavam a ser avaliados. Diagnosticado pelo debug do `/api/flow-tick`
  (`janela: 200, mesma_ancora: 196, opened: 0`) com o cron confirmadamente vivo
  (`prev_run_ago_sec` baixo). Corrigido com `ORDER BY last_msg_at DESC` — usa o
  índice já existente `idx_leads_lastmsg(last_msg_direction, last_msg_at)`, sem
  custo extra de D1 — e prioriza quem ficou quieto mais recentemente.

## 2026-09-16 — "Cobrar Pix" corrigido: agora envia de verdade

### Corrigido
* **Botão "Cobrar Pix" não enviava nada.** Dois problemas: (1) mesmo com só 1 unidade cadastrada, ele sempre abria um submenu exigindo um clique a mais na unidade; (2) mesmo depois de escolher, só preenchia o campo de mensagem — ainda faltava clicar em "Enviar" manualmente.
* Agora: com **1 unidade** configurada, "Cobrar Pix" manda direto num clique só. Com **2+**, abre o submenu, mas escolher a unidade já envia na hora — reaproveita `sendActiveChatMessage` (assinatura do atendente, trava anti-duplicidade, tudo igual a um envio manual normal).

## 2026-09-16 — Botão "Cobrar Pix" no chat, com chave por unidade

### Adicionado
* **Chave Pix por unidade** — nova coluna `pix_key` em `crm_unidades`. Tela de Unidades ganhou um botão (ícone de QR code) pra definir/trocar a chave de cada unidade (CNPJ, e-mail, telefone ou chave aleatória), do lado do botão que já existia pro token do Amigo.
* **"Cobrar Pix" no menu de anexo do chat** — só aparece se pelo menos uma unidade tiver chave cadastrada. Com 1 unidade, ou com 2+ (abre submenu pra escolher qual), insere no campo de mensagem: `Chave Pix pra pagamento (<unidade>): <chave>` — não manda sozinho, o atendente revisa e confirma o envio, igual uma resposta rápida.
* Decisão de design: não tenta adivinhar automaticamente a unidade do lead (não existe esse dado confiável hoje) — o atendente escolhe, pra nunca mandar a chave errada.

## 2026-09-16 — IA (Modo Vendas): não empurra agendamento mais tão cedo

### Alterado
* **Regra de ritmo adicionada ao Modo Vendas** ([api-server.js:1305](api-server.js#L1305)): a IA não convida mais pra agendar nas 2 primeiras respostas da conversa — esse tempo passa a ser só descoberta de verdade. O convite de agendamento só pode aparecer a partir da 3ª resposta (e ainda assim só depois de já ter entendido a necessidade e apresentado o procedimento), a menos que o próprio paciente peça pra agendar antes disso.
* Motivo: relatório da IA de insights apontou "abordagens comerciais precipitadas" como causa de bloqueio/descadastro de leads. A regra antiga mandava terminar toda resposta com CTA de agendamento sem nenhuma trava de estágio mínimo — na prática podia empurrar agendamento já na 1ª mensagem.

## 2026-09-16 — Remove o papel de parede do chat

### Removido
* `whatsapp-bg.png` e o CSS do `.chat-main::before` que aplicava o padrão de fundo — voltou ao fundo sólido de antes. `style.css?v=9`.

## 2026-09-16 — Papel de parede do chat: corrige rolando junto com as mensagens

### Corrigido
* O `::before` do papel de parede estava dentro de `#chat-active-messages` (o elemento com `overflow-y:auto`) — um pseudo-elemento posicionado dentro do próprio container que rola, rola junto com o conteúdo, mesmo sendo `position:absolute`. Movido pro `.chat-main` (o painel que envolve header + mensagens + rodapé e não rola); `#chat-active-messages` virou transparente pra deixar o padrão aparecer por trás, parado, igual o WhatsApp de verdade. `style.css?v=8` pra invalidar cache.

## 2026-09-14 — Papel de parede no fundo do chat (estilo WhatsApp)

### Adicionado
* `whatsapp-bg.png` na raiz do projeto — o padrão de doodles usado no fundo das conversas.
* CSS em `style.css`: aplicado como `::before` isolado atrás das mensagens (não filtra o texto/balões). No tema claro usa o tom bege clássico; no escuro, o padrão é invertido e com opacidade reduzida pra não brigar com o resto da UI. `index.html`: `style.css?v=7` pra invalidar cache.

## 2026-09-14 — ROI de Anúncios: corrige "Invalid appsecret_proof" que zerava o gasto

### Corrigido
* **Sync de Marketing (Meta Ads) sempre falhava com `Invalid appsecret_proof provided in the API argument (code 100)`**, deixando gasto/receita/ROAS em R$0,00 na tela de ROI de Anúncios (os números de leads/qualificados continuavam certos porque vêm do banco local, não da Meta). Causa: o token configurado pra essa integração não pertence ao mesmo app do `META_APP_SECRET` disponível — a prova de assinatura nunca batia.
* `metaGraphGetAll()` parou de calcular/enviar `appsecret_proof` nessa chamada (é só leitura de gasto/campanha, sem nada sensível — a Meta não exige a prova aqui). Resolve sem precisar achar a credencial certa; `/api/marketing/status` reflete isso (`appsecret_proof: false`).

## 2026-09-14 — Webhook: reentrega da Meta não quebra mais com erro de duplicidade

### Corrigido
* **`Erro ao processar webhook no DB: UNIQUE constraint failed: wa_messages.id`** — acontecia quando o webhook demorava demais pra responder (ex.: a IA levando vários segundos simulando "digitando…" antes de mandar a resposta) e a Meta reentregava a mesma mensagem. A segunda tentativa tentava inserir o mesmo `id` de novo e caía num erro genérico, sem reprocessar nada de útil.
* Agora o `INSERT` em `wa_messages` é isolado: se falhar por `UNIQUE constraint`, o webhook reconhece que aquela mensagem já foi tratada, loga como informativo (não mais como erro) e responde `200` pra Meta na hora — sem tentar de novo lead/IA/fluxo.
* Achado analisando um export real de logs do Vercel: uma chamada ao webhook levou 25s, e 23s depois veio a reentrega da Meta batendo no `UNIQUE constraint`. Ficou registrado que essa demora vem da simulação de "ritmo humano" da IA somada ao tempo de geração do Gemini, tudo dentro da mesma requisição (limitação da Vercel serverless) — candidato a próxima otimização, ainda não mexido.

### Adicionado (diagnóstico temporário)
* Log `[slow] MÉTODO /rota — Xms` pra qualquer requisição acima de 800ms, e `[ffmpeg] convertendo/concluído` com tamanho e duração da conversão de áudio — pra investigar consumo de CPU do Vercel sem depender da Observability paga. Remover depois de mapear os maiores consumidores.

## 2026-09-14 — Chat: lista de conversas não trava mais no "Carregando..." ao abrir depois de um tempo parado

### Corrigido
* **Lista de conversas demorava muito pra carregar** quando ninguém abria o chat há alguns minutos (típico "ao iniciar o sistema" de manhã). O cache (`wa_chats_cache`, TTL 5 min) só era reconstruído sob demanda, na hora que alguém pedia — essa pessoa pagava a consulta cara (`GROUP BY` + subquery em toda a `wa_messages`) na cara, travando a tela em "Carregando conversas...".
* **`waChatsCacheTick()`** — o cache agora é renovado **proativamente** dentro do `/api/flow-tick` (roda a cada ~1min pelo pinger externo), com folga de metade do TTL. Na prática, ninguém mais deveria pagar a reconstrução ao abrir o chat — ela já foi feita em segundo plano antes de alguém precisar.
* A rota `GET /api/whatsapp/chats` continua com a reconstrução sob demanda como rede de segurança (cache ausente/muito velho, ex.: pinger externo caiu).

## 2026-09-07 — Loader: sem trilho cinza, só o traço animado

### Alterado
* `.amicro-loader` (o loader "infinito" usado em todo lugar — "Carregando
  conversas…", tabelas, botões, etc.): removido o trilho de fundo esmaecido
  (`.mi-track`, era `opacity: 0.16`) e o segmento animado passou de `currentColor`
  (cinza) pra `var(--text-main)` — branco no tema escuro, escuro no claro. Uma
  regra só, cobre todos os pontos de carregamento.

## 2026-09-07 — Chat: placeholder do input simplificado

### Alterado
* Placeholder da caixa de mensagem: "Mensagem, ou / para respostas rápidas" →
  "Mensagem".

## 2026-09-07 — Chat: removido "Encerrar atendimento" do menu Ferramentas

### Removido
* Item **"Encerrar atendimento"** do menu Ferramentas do chat (e a função
  `endLeadService`, agora sem uso). O botão vermelho **"Finalizar atendimento"**
  do cabeçalho continua. A rota `POST /api/leads/:id/end-service` foi mantida.

## 2026-09-07 — Chat: bolinha de não lidas reaparecia após abrir a conversa

### Corrigido
* **`unread_count` voltava a >0 num reload depois de abrir a conversa.**
  `mark-read` gravava `status='read'` em `wa_messages`, mas a lista de conversas
  é servida de um cache (`crm_settings.wa_chats_cache`, TTL 5 min) que não era
  remendado — então até o cache expirar, `GET /api/whatsapp/chats` devolvia a
  contagem antiga e a bolinha reaparecia. Agora `mark-read` também zera o
  `unread_count` (e ajusta o `status` da última mensagem) das linhas do telefone
  no blob do cache, sem forçar a reconstrução da consulta cara.

## 2026-09-07 — Ficha do lead: comentários na Atividade + criar orçamento no painel

### Adicionado
* **Botão "Novo orçamento" na aba Orçamentos da ficha do lead.** Abre o editor de
  orçamento completo (`openOrcamentoModal`) já apontado pro lead. A lista da ficha
  (`lppRefreshOrcamentos`) atualiza sozinha após adicionar/editar/excluir item —
  sem precisar reabrir a ficha.
* **Comentários na aba "Atividade" da ficha do lead.** Campo de texto + botão
  "Comentar" acima da timeline. Vira um evento `tipo='comentario'` em
  `crm_lead_events` (mesmo lugar dos eventos do sistema), com autor e data,
  renderizado como bloco de texto na linha do tempo.
  * `POST /api/leads/:id/events` (cria, máx. 2000 chars), `DELETE
    /api/leads/:id/events/:eventId` (só comentário, só autor ou admin).
  * `GET /api/leads/:id/events` agora devolve o `id` de cada evento.

## 2026-09-07 — Ficha do lead: campo de valor vira resumo do orçamento

### Alterado
* **"Editar Lead" não tem mais o campo digitável "Valor de orçamento (R$)".**
  No lugar, um resumo read-only: **`R$ X em Nx` · `Recebido: R$ Y`** (puxado do
  orçamento estruturado + `valor_recebido`) e um botão **"Editar orçamento"** que
  salva as edições pendentes da ficha e abre o editor de procedimentos
  (`openOrcamentoModal`). O `nº de parcelas` sai do mesmo parser de texto livre
  do servidor (`10x`, `em 12 vezes`, ...). Mostra também **"Criado por"** — o
  `created_by` do item mais recente do orçamento (fallback: dono do lead),
  resolvido pra nome de exibição. (O editor de procedimentos já mostrava o autor
  por item.)
* **Ficha completa do lead (lead-profile-panel), aba Orçamentos:** cada item
  agora mostra **avatar + nome do autor · data** (mesmo estilo do editor de
  procedimentos), em vez de só a data. Sem `created_by` no item, cai pra só a data.

### Corrigido
* **Hora do orçamento 3h adiantada no editor de procedimentos.** `whenTxt`
  fatiava o `created_at` (UTC) cru; agora passa por `lppFormatDateTime`, que
  converte pra `America/Sao_Paulo`. Ex.: "2026-09-07 19:41" → "07/09/2026, 16:41".
* `saveLeadNotes` parou de enviar `valor_recebido` no `PUT /api/leads/:id` — a
  ficha deixou de ser um segundo caminho de entrada de valor. `valor_recebido`
  agora só muda pelo fluxo estruturado (marcar parcela paga, mudança de coluna,
  webhook do PSP).

## 2026-09-07 — Espelho Kanban→Financeiro: parcelamento + vencimento

### Adicionado
* **Orçamento parcelado vira carnê no Financeiro.** `syncLeadPagamento` lê o nº
  de parcelas do texto livre do orçamento (`condições` / `forma` / `valor`:
  "10x", "em 12 vezes", "6 parcelas"; sem indicação = 1x, teto 48) e espelha o
  card como **N linhas** em `crm_pagamentos` (`origem_sync='kanban'`, parcela
  1..N), divididas em centavos sem perder resto.
* **Vencimento no espelho.** Base = data do orçamento (`data_valor`, fallback
  hoje); parcela *i* vence `data_valor + i meses`. Com isso o orçamento pendente
  passa a contar no aging de "Contas a receber" e no badge de vencidas — antes
  entrava sem data e nunca vencia.
* **Status por parcela.** `valor_recebido` marca como pagas as primeiras
  parcelas que ele cobre (na ordem). Card em **Ganho** sem `valor_recebido`:
  1x = pago (como antes); parcelado = todas **pendentes** (carnê ativo, não
  quita sozinho). Sair de Ganho reverte pra pendente.
* **Forma de pagamento** inferida do orçamento (pix / boleto / cartão / débito /
  transferência / dinheiro), best-effort.
* **"Registrado por" no Financeiro.** O espelho grava em `criado_por` o
  `created_by` do item mais recente do orçamento (quem montou), com fallback pro
  atendente dono do lead — antes ia o literal `'kanban'`. Nova coluna
  "Registrado por" nas abas **Recebimentos** e **Contas a receber** (linha-pai e
  parcelas). Linha antiga ainda marcada `'kanban'` aparece como "—" até o
  próximo sync.
* Índice `idx_pag_kanban_unico` passou de `(lead_id)` para `(lead_id, parcela)`;
  dedup de corrida agora é por `(lead, parcela)`.

### Atenção
* Um orçamento em **col-orcado** (ainda não fechado) já gerava recebível
  pendente; agora gera **N parcelas datadas** e, com o tempo, elas **vencem** no
  aging. Se não quiser isso, tire `col-orcado` de `COLUNAS_COM_VALOR`.

## 2026-09-07 — Financeiro: agrupamento de parcelas + esqueleto de cobrança PSP

### Adicionado
* **Recebimentos agrupa parcelamentos.** Plano de N parcelas vira uma linha-pai
  recolhível (paciente · descrição · "X/N pagas" · total · próx. vencimento ·
  quanto falta receber) que expande nas parcelas. Recebimento avulso e estorno
  seguem soltos.
* **Contas a receber também agrupa.** Mesma linha-pai recolhível na aba de aging
  (próx. vencimento · pior atraso em vermelho · "X/N em aberto" · total pendente ·
  carnê). Parcela avulsa fica solta.
* **Badge de parcelas vencidas.** Pílula vermelha com a contagem na aba "Contas a
  receber", carregada ao abrir o Financeiro — dá pra ver que tem coisa vencida
  sem entrar na aba. `GET /api/financeiro/vencido` (agregado `COUNT`/`SUM`) +
  índice `idx_pag_status_venc` pra ler só as linhas vencidas, sem varrer a
  tabela. Atualiza ao baixar/excluir parcela e no botão "Atualizar".
* **Cobrança Pix / boleto por parcela — pronto pra ligar a Efí ou Asaas.**
  * `.env`: bloco `PSP_*` (provider, env, webhook token) + credenciais de cada
    PSP, tudo vazio. Com `PSP_PROVIDER` em branco, os endpoints respondem 501 e
    nada mais muda.
  * `crm_pagamentos`: colunas `psp_*` (charge_id, metodo, qrcode, imagem, url,
    linha digitável, status, raw).
  * Adaptador único (`pspCreateCharge` / `pspParseWebhook`) com implementação
    real pra **Asaas** (só precisa da API key) e **Efí Pix** (precisa do
    certificado mTLS + `npm i undici`; boleto pela Efí fica pra depois).
  * `POST /api/pagamentos/:id/cobranca` (gera), `GET` (reabre o QR),
    `POST /api/webhooks/psp` (rota pública — marca a parcela paga quando o
    dinheiro entra e reflete no card do Kanban).
  * Front: botão "gerar cobrança" nas parcelas pendentes + modal com QR,
    copia-e-cola e link da fatura.
* **"Completar dados de cobrança" sob demanda.** Em vez de inchar o formulário
  do lead, quando falta CPF/endereço na hora de gerar a cobrança:
  * `leads`: colunas de endereço estruturado (`cep, logradouro, numero,
    complemento, bairro, cidade, uf`) — o boleto do PSP exige endereço; o Pix
    só o CPF. `endereco` (texto livre) segue populado como string de exibição.
  * `POST /api/leads/:id/dados-cobranca` valida o CPF (dígito verificador),
    formata o CEP e recompõe o `endereco` de exibição.
  * `POST /api/pagamentos/:id/cobranca` responde `422 DADOS_INCOMPLETOS` com a
    lista do que falta (`cpf` sempre; `cep/numero/logradouro/cidade/uf` só no
    boleto) antes de bater no PSP.
  * Front: o modal de cobrança troca pro formulário só com os campos que
    faltam — máscara de CPF, validação no cliente, CEP faz lookup no ViaCEP e
    preenche o resto. Salva no lead e volta a gerar a cobrança automaticamente.
  * Dados repassados ao PSP: Asaas recebe `postalCode/address/addressNumber/
    complement/province` no customer; Efí Pix só usa CPF + nome (o `/v2/cob`
    não aceita endereço no devedor).
* **Ações da linha num menu só.** Os botões soltos (cobrança / confirmar pago /
  estornar / excluir) viraram um **⋮** que abre um menu: "Gerar Pix / boleto",
  "Pagamento confirmado", "Estornar", "Excluir" — conforme o status e o papel.
* **Carnê do plano** — botão na linha-pai do parcelamento abre
  `GET /api/pagamentos/carne?ids=...`.
  * **Capa**: beneficiário + pagador (nome/CPF/endereço), resumo do plano
    (`Nx de R$ Y · forma`, 1º vencimento), **tabela** `Parcela | Vencimento |
    Valor | Situação` e **resumo** `Total · Pago · Saldo devedor`.
  * **Ficha por parcela** no layout de boleto: cabeçalho com logo + Vencimento e
    Valor (em vermelho), blocos **Beneficiário / Pagador** com barra de seção,
    **Detalhamento**, **Forma de pagamento** (valor final destacado),
    **Informações adicionais**, linha de corte "✂ pague aqui", e então o QR do
    Pix ou a linha digitável + link do boleto oficial.
  * Nº do documento por parcela (`REF-PP/NN`), datas de emissão e do documento,
    local de pagamento por método.
  * Botão **"⎙ esta folha"** por página (capa incluída); "Imprimir tudo" no topo.
  * Empresa vem de `crm_empresas` (`resolveEmpresaParaLead`). Sem dependência
    nova. A **ficha de compensação bancária + código de barras + nosso número**
    continuam vindo do PDF que a Efí/Asaas emite (link "Abrir boleto oficial").

## 2026-09-07 — Sincronia Kanban → Financeiro: confiável e reversível (Fase 1)

### Corrigido
* **O espelho `crm_pagamentos` só "subia" — nunca voltava.** Card saía de Ganho
  (ou perdia o `valor_recebido`) e a linha ficava `pago` pra sempre, com
  `pago_em` gravado, entrando no fluxo de caixa. Agora `syncLeadPagamento` faz a
  transição reversa `pago → pendente` (só nas linhas geridas pelo Kanban).
* **Sync não disparava em toda ação do card.** Só rodava ao *entrar* numa coluna
  de valor. Sair de Ganho/Agendado, **descartar** (`discard`) ou **encerrar
  atendimento** (`end-service`) deixavam pagamento fantasma. Agora dispara em
  qualquer mudança de coluna + nesses dois endpoints.
* **`pago_em` era a data do orçamento, não do recebimento** — receita caía no mês
  errado. Nova coluna `leads.data_pagamento`, carimbada na transição que torna o
  card pago; o espelho usa ela.
* **Corrida podia criar linha-espelho duplicada** (soma dobrava). Dedup-on-read
  + índice único parcial best-effort + mesclagem das duplicatas legadas no boot.

### Adicionado
* `crm_pagamentos.origem_sync` (`kanban` | `kanban-detached` | `manual`) —
  discrimina quem gerencia a linha. Só `kanban` é revertida pelo sync.
* `crm_sync_log` (ring ~800) + `logSyncPag` — trilha de "por que esse número
  mudou". Guard: valor > R$ 1M num lead aborta o sync e registra.
* Fila de retry (`_dirtyLeadPag` + worker de 25s, só `!VERCEL`).
* Descrição do espelho junta procedimentos (`"Botox + Preenchimento (+1)"`).

### Fora desta fase (de propósito)
* Back-sync Financeiro → Kanban; mover card por pagamento (trava do AGENTS.md);
  unificar métrica de receita (muda histórico — precisa de preview); backfill
  dos ganhos legados; regra "estorno manual zera o card".

## 2026-09-07 — Menu mobile: submenu "Campanhas"/"Relacionamento" não sai da tela

### Corrigido
* Os flyouts horizontais da sidebar ("Campanhas ›", "Relacionamento ›")
  abriam à direita do drawer e ficavam cortados fora da tela no celular. Em
  `≤768px` agora abrem como um painel **dentro do drawer**, logo abaixo do
  item, com largura = drawer − margem e scroll próprio se não couber.
  `openSidebarFlyout` ganhou o ramo mobile; o desktop segue igual.

## 2026-09-07 — Financeiro: sidebar sincronizada com o app

### Corrigido
* A `historico.html` tinha uma **cópia velha da sidebar**: faltava Fluxos e
  Mídias, "Campanhas" era um botão solto (sem o submenu Disparo / UTMs / ROI de
  Anúncios), "Relacionamento" usava a estrutura antiga de dropdown, e não tinha
  "Agente de IA". Agora o `<header>` é idêntico ao do `index.html`.
* Clicar num item do menu na tela Financeiro passava pra `index.html` e caía na
  view padrão — agora leva `?goto=<tab>` e abre a tela certa (`initApp` lê o
  parâmetro, no mesmo esquema do `?open_chat`).
* **Logo menor** na `historico.html` (`.sb-logo-full` 26px → 42px, igual ao
  principal) e o **botão "Agente de IA"** aparecia como um círculo preto liso —
  faltava o módulo `liquid-gradient.js` que anima o avatar `.lqa`. Adicionado.

## 2026-09-07 — Financeiro: estado vazio limpo

### Corrigido
* A aba "Agendamentos" mostrava, abaixo do "Nenhum agendamento encontrado",
  **15 linhas fantasma** (`--/--/----`, `R$ 0.00`, badge `-`) — parecia erro de
  carregamento. Agora é só a mensagem centralizada, com ícone e a dica "ajuste
  o período ou os filtros".

## 2026-09-07 — Kanban no celular: filtros colapsáveis

### Alterado
* Os ~7 filtros do Kanban empilhados ocupavam quase meia tela no celular antes
  de aparecer qualquer lead. Em `≤768px` a barra vira **busca + botão
  "Filtros"** — o resto (responsável, origem, ordenação, datas, "Apenas
  Agendados", "Limpar") só aparece ao tocar em Filtros, cada um em largura
  total. Puro CSS + um `classList.toggle('kf-open')` no botão.

## 2026-09-07 — Conversa em tela cheia no celular

### Alterado
* Com uma conversa aberta no celular, a **topbar global** (hambúrguer / tema /
  sino / conta) fica escondida — ela ficava empilhada, redundante, sobre o
  header do chat, comendo ~52px. O ← do header volta pra lista, onde a topbar
  reaparece (padrão de app de mensagem). Feito com
  `#main-content:has(#view-chat.chat-open) .topbar-user`.

## 2026-09-07 — Atendimento no celular: header e balões mais enxutos

### Alterado
* `@media (max-width: 480px)` no chat: header do chat com menos padding/gap,
  avatar do contato escondido (redundante logo depois da lista), nome/telefone
  menores, botões de ação (`.copilot-btn`) mais estreitos.
* Balões de mensagem passam de 75% → 86% da largura no celular (o padrão
  desperdiçava a tela); `#chat-active-messages` e composer com padding menor.
* "Fabricio Alves" no topo esconde o nome (só avatar) a partir de 500px em vez
  de 430px — deixa de disputar espaço com os ícones.
* **Composer**: a caixa de texto vazia parava de crescer 4 linhas com o
  placeholder longo — `autoExpandChatInput` agora trava em 44px quando não há
  texto. Coluna do textarea ganhou `min-width: 0` (encolhe direito no flex),
  placeholder encurtado, e no celular os ícones caem pra 34px com gaps menores
  pra sobrar largura pro campo.

## 2026-09-07 — Biblioteca de Mídia: sem vão à direita e no rodapé

### Alterado
* `.midx-wrap` agora é **centralizada** (`margin-inline: auto`) — o `max-width`
  de 1200px deixava um vão só do lado direito em telas largas.
* A grade de arquivos cresce pra preencher a altura da view (`flex: 1` +
  `overflow-y: auto`), então o espaço vazio fica **dentro** da caixa
  delimitada ("espaço pra mais arquivos") em vez de um vão preto embaixo.

## 2026-09-07 — Biblioteca de Mídia: menos vazio (Impeccable)

### Alterado
* `.midx-wrap` limitado a 1200px — as pastas param de ficar perdidas num
  painel de ~1900px.
* A grade de arquivos virou uma **área delimitada** (borda + fundo +
  `min-height: 340px`, `align-content: start`) — lê como "aqui ficam os
  arquivos / solte aqui" em vez de cards flutuando no vazio. A borda também
  acende no dragover.
* Tiles um pouco maiores (min 150px → 164px); pastas com mais respiro e nome
  em peso 600. O grid do modal de envio ignora a borda/min-height.

## 2026-09-07 — Follow-up automático: editor mais legível (Impeccable)

### Alterado
* **Layout de 2 colunas a partir de 1200px:** "Lembretes (em cascata)" ocupa a
  coluna principal e os blocos "Onde aplicar" / "Horário permitido" / "Ao
  esgotar" ficam ao lado, aproveitando o espaço que antes ficava vazio à
  direita. Abaixo disso, empilha em coluna única.
* "Ativo" virou o `.ui-switch` do sistema (mesmo toggle do Agente de IA).
* Campos `time` em "Horário permitido" lado a lado, sem espaço morto.
* Campos do editor (`#fx-editor`) param de esticar pra largura toda do painel —
  coluna de até 780px. `input[type=number]` (minutos) e `input[type=time]`
  ganharam largura máxima em vez de ocupar a linha inteira.
* Card de lembrete: o texto "4 h após a última mensagem" saiu do estilo
  minúsculo/apagado (`.fx-mini`) pra legível (`.fx-node-when`) — é a info
  principal do card. Conector vertical entre lembretes reforça a cascata.
* Corpo do card com mais respiro entre campos; anel de foco visível; `aria-label`
  no botão de remover lembrete.

## 2026-09-07 — Dashboard: itens P2 restantes do audit (mobile, teclado, toque)

### Corrigido
* **Funil reflui no mobile:** abaixo de 560px de largura do container, a forma
  orgânica com rótulos posicionados por % (que se sobrepunham) dá lugar a
  barras horizontais empilhadas — uma por etapa, largura proporcional.
* **"Personalizar" agora é operável por teclado:** cada card ganhou botões
  mover ◀/▶ e estreitar/alargar nas ferramentas (`moveDashboardCard` /
  `resizeDashboardCard`), reaproveitando a mesma lógica do arraste + resize por
  ponteiro. O grip de arraste virou `aria-hidden`.
* **Alvos de toque** dos presets de período, do seletor de datas e de
  "Personalizar" subiram pra `min-height: 40px`; botões das ferramentas do card
  22px → 26px, toolbar com `flex-wrap`.

## 2026-09-07 — Dashboard: correções do audit Impeccable (a11y, tema, perf)

### Corrigido
* **Gráficos `<canvas>` + funil SVG** agora expõem `role="img"` + `aria-label`
  com o resumo dos dados — antes eram invisíveis pra leitor de tela (WCAG 1.1.1).
* **Chart.js lia cor fixa de tema escuro:** `leadsChart` usava `#38bdf8`,
  `rgba(255,255,255,0.5)` (ticks) e `rgba(255,255,255,0.05)` (grade) direto —
  no tema claro os eixos sumiam. Agora lê `--accent-primary` e as cores de
  texto/grade já calculadas por tema. `toggleTheme` re-renderiza o dashboard se
  estiver aberto (Chart.js fixa as cores na criação).
* **Botão de período ativo** era texto branco sobre `--accent-primary` (2.1:1,
  falha AA). Virou fundo `--bg-hover` + sublinhado `--accent-primary`, igual ao
  segmented control do ROI.
* **Hierarquia de heading:** "Meta de Receita" era `<h3>` logo após o `<h1>` —
  virou `<h2>`. Emoji do título com `aria-hidden`.
* **Poll de 60s** deixou de re-animar os 3 gráficos a cada ciclo
  (`window._dashSilentRender` → `animation: false` no Chart.js).
* Pílula de % do funil (`#fff`/`#000` fixos) e ícone da meta (`#60a5fa`) →
  tokens. `chart.js` do CDN pinado em `@4` (era `latest`).

## 2026-09-07 — Ficha do lead: aproveita a largura, menos scroll (Impeccable)

### Alterado
* **`#lead-profile-panel`** deixou de ser uma coluna estreita (820px) centrada
  numa tela larga com metros de vazio dos lados:
  * conteúdo até 1060px; **Origem + Informações lado a lado** (grid 2 col a
    partir de 880px), separador único sob o par em vez de um por card.
  * `padding` das seções 1.75rem → 1.25rem e do header 3rem → 2rem — cabe tudo
    com bem menos rolagem.
* **"ID do Clique Meta"** (ctwa_clid, ~100 chars) parava de quebrar em 2 linhas
  num bloco monospace: agora trunca com reticências (`title` mostra inteiro) +
  botão de copiar (`lppCopyText`).

## 2026-09-07 — Base de Contatos: densidade e larguras (Impeccable, modo Operate)

### Alterado
* **Tabela da Base de Contatos** (`#view-contatos`, scoped — não mexe no
  `.crm-table` compartilhado das outras telas de relacionamento):
  * `table-layout: fixed` + `<colgroup>` com larguras fixas nas colunas de dados
    — acaba com a coluna "Contato" ocupando ~metade da tela e o resto espremido.
  * Linhas mais densas (padding 1rem → 0.6rem) e cabeçalho 0.72rem maiúsculo;
    cabem mais contatos na tela.
  * Nome com avatar de **inicial** (letra) em vez de ícone genérico; trunca com
    reticências (title no hover mostra o nome inteiro). Origem também trunca.
  * "Msgs" alinhado à direita e em linha (`3 · 1 recebida`, singular correto).
  * Ação "Abrir conversa" (pílula verde 100% da largura em toda linha) virou um
    botão discreto "Abrir" com contorno, verde só no hover.
  * `font-variant-numeric: tabular-nums`, hover de linha via `--bg-hover`, anel
    de foco `--accent-primary`.

## 2026-09-07 — Meta Marketing API: gasto de anúncio + ROI por campanha (Fase 1)

### Adicionado
* **Integração com a Meta Marketing API** (complementa a CAPI, que já mandava
  conversão *pro* Meta — agora a gente puxa *do* Meta quanto cada campanha
  gastou). Single-tenant: conta e token vêm do `.env`.
  * **`syncMetaMarketing({ days })`**: puxa campanhas, anúncios (com criativo,
    que passa a alimentar o contexto de anúncio da IA) e insights diários por
    anúncio (`spend`, `impressions`, `clicks`, `reach`, conversas iniciadas,
    leads de formulário). Grava em 3 tabelas novas no D1: `ad_campaigns`,
    `ad_ads`, `ad_insights_daily` (PK `(date, ad_id)`, upsert via
    `INSERT OR REPLACE`, inserts em lote pra poupar cota do D1).
  * **`marketingSyncTick()`**: roda dentro do `/api/flow-tick` com cadência
    própria — só busca de verdade a cada `MARKETING_SYNC_HORAS` (default 6).
  * **`GET /api/marketing/status`** — o que está configurado e quando rodou o
    último sync.
  * **`POST /api/marketing/sync?days=N`** (admin) — dispara o sync na hora;
    `?days=30` pra backfill.
  * **`GET /api/marketing/roi?since=&until=`** — cruza gasto por campanha com os
    leads atribuídos (`ad_referral.source_id` → `ad_ads.campaign_id`, gravado
    pelo webhook de Click-to-WhatsApp) e o estágio do Kanban: devolve leads,
    qualificados, consultas (`col-agendado`/`col-ganho`), ganhos, receita e os
    derivados custo por lead / por qualificado / por consulta / por ganho e
    ROAS. Lead de anúncio sem `source_id` casável cai no balde "não atribuído a
    campanha". Janela default: últimos 30 dias.
* **`.env`**: `META_ADS_ACCOUNT_ID` (obrigatório), `META_ADS_TOKEN` (opcional —
  cai pra `META_API_MARKETING` e depois `META_ACCESS_TOKEN`),
  `MARKETING_SYNC_HORAS`.
* `appsecret_proof` (HMAC do token com `META_APP_SECRET`) é anexado às chamadas
  do Graph quando o segredo está no ambiente.
* **Tela "ROI de Anúncios"** no menu Campanhas (`switchTab('marketing')` →
  `#view-marketing`): tabela por campanha com custo por lead / qualificado /
  consulta e ROAS (verde ≥ 1×, vermelho < 1×). Botão "Sincronizar" (só admin)
  chama `POST /api/marketing/sync?days=30`. Estados de "não configurado" e "sem
  dados no período" tratados. Funções em `app.js`: `loadMarketingView` /
  `renderMarketingRoi` / `marketingSyncNow`.
* **Coluna "Conversas"** na tabela de ROI: conversas de WhatsApp iniciadas pelo
  anúncio (`msg_started`, número do Meta), entre Gasto e Leads. A diferença pra
  Leads mostra perda de atribuição no CRM. `totais.msg_started` agregado no
  `/api/marketing/roi`; `<th>` da tabela aceita `hint` → `title`.
* **`getAdContextForPhone`** passou a usar o criativo completo do anúncio
  (`ad_ads.creative_body`, sincronizado pela Marketing API) quando o
  `referral.source_id` casa — cai pro trecho do webhook se o sync nunca rodou.
* **Controles de período reformulados:** presets viraram um segmented control
  (ativo com fundo `--bg-hover` + sublinhado `--accent-primary`, sem branco
  sobre azul); as duas `input[type=date]` viraram um campo único que abre o
  AirDatepicker em modo range (`dd/MM/yyyy`), no mesmo padrão do Dashboard, com
  botão ✕ pra voltar ao preset. Estado em `window._mktRange` (`{since, until,
  preset}`). Toolbar agrupada: período · datas · ações.
* **Passe de acabamento (Impeccable, modo Operate):** a faixa de 6 KPI-cards
  virou um resumo em linha única com "custo por consulta" como número de
  decisão (hierarquia, não 6 caixas iguais). Presets de período 30d / 90d / 1
  ano espelhando o Dashboard. Ordenação por clique em qualquer coluna (seta só
  na coluna ativa / no hover). Numerais tabulares na tabela e no resumo. Foco
  visível com anel `--accent-primary`. Cores semânticas via tokens
  (`--accent-success` / `--accent-danger`), hover de linha via `--bg-hover`,
  sem `color-mix`. Divisória de 1px separando o grupo "eficiência". Barra de
  participação no gasto reduzida a 2px e só quando há gasto.

## 2026-09-05 — Botão "Finalizar atendimento" no chat

### Adicionado
* **Botão vermelho "Finalizar atendimento"** no cabeçalho do chat, ao lado de
  "Ferramentas". Para leads que não são oportunidade real (número errado, de
  outro estado, spam). Numa ação só, via `POST /api/leads/:id/discard`:
  * desliga a IA desse lead e desatribui o atendente;
  * `campaign_opt_out = 1` — para de entrar em campanha;
  * para os follow-ups em andamento (por `lead_id` e por telefone) e encerra
    fluxos ativos;
  * **bloqueia o número** (todas as variantes) em `crm_chat_settings` — o
    webhook passa a ignorar mensagens novas dele, então não cria lead de novo
    nem a IA responde;
  * move pra "Follow Up/Perdido" com a etiqueta `descartado` e carimba a nota.
  Reversível: desbloquear o número, tirar o opt-out e mover o lead de volta.
* Confirmação antes de executar (`customConfirm`).

### Alterado
* **`followupTick` Estágio A** deixou de abrir follow-up para leads com
  `campaign_opt_out = 1` (antes abria a execução e só o Estágio B a matava no
  tick seguinte).

## 2026-09-05 — Corta o rows_read do D1 (lista de conversas era ~65% da cota)

### Alterado
* **Diagnóstico:** o painel do D1 mostrou que **uma consulta** — a lista de
  conversas (`GET /api/whatsapp/chats`: `GROUP BY` na `wa_messages` inteira +
  3 subconsultas por conversa, sem filtro) — respondia por **~2,8M das ~4,3M
  linhas lidas por dia** (~65%), porque o polling de cada aba a chamava ~1x/min.
* **Snapshot cacheado no próprio D1** (`crm_settings.wa_chats_cache`, JSON com
  `built_at` + `rows`, TTL de 5 min). Vale entre as instâncias serverless da
  Vercel. `built_at` velho → reconstrói 1x e regrava. Consulta ganhou
  `LIMIT 500` (blob de ~34 KB hoje, teto do D1 é 1 MB). A consulta cara passa a
  rodar **~1x a cada 5 min** em vez de ~1x/min.
* **Mensagem nova não refaz a consulta.** O evento SSE `wa_message` agora
  carrega telefone + prévia + hora; o front **remenda a lista localmente**
  (`patchChatListFromSSE`: move pro topo, atualiza prévia, incrementa não-lidas,
  cria a linha se for número novo) e toca o som. A reconciliação com o servidor
  fica pro poll de rede de segurança.
* **Polling da lista: ~36s/18s → ~90s** (`app.js` e `wa_chat_logic.js`). Agora
  que o SSE entrega o tempo real, o poll é só backup — e quase toda chamada
  cai no cache (lê ~1 linha).
* **Índice** `idx_followup_lead` em `crm_followup_runs(lead_id, status)` — a
  consulta por `lead_id` lia ~42 linhas pra devolver 1.

Estimativa: aquela consulta cai de ~2,8M linhas/dia para ~500 mil.

## 2026-09-05 — Detector de oportunidades no WhatsApp (IA, custo mínimo)

### Adicionado
* **Ferramenta que varre as conversas algumas vezes por dia e sinaliza leads
  "quentes" que estão esperando retorno e demonstraram intenção de compra**
  (perguntou preço, quis agendar, pediu horário). É passiva — nunca manda
  mensagem; cria uma **notificação clicável** no sino ("Abrir conversa →") e
  põe a etiqueta **💰 Oportunidade** no lead (filtrável no Kanban).
* **Funil de 3 camadas pra o custo de `rows_read` do D1 ficar desprezível**
  (medido: ~100–300 linhas lidas por rodada, contra a cota de 5M/dia):
  1. Peneira SQL barata em `leads` (`last_msg_direction='in'` + janela de data
     + colunas ativas) — 1 consulta, ~60 linhas. Índice novo
     `idx_leads_lastmsg`.
  2. Palavra-chave (regex configurável) na última fala do lead — em memória,
     sem IA. Só quem passa vai adiante.
  3. **Uma** chamada `gemini-3.6-flash` (reaproveita `callGeminiCopilot`) com o
     lote inteiro, pedindo JSON `{oportunidade, motivo, proximo_passo}` por
     conversa. ~2–3 chamadas/dia.
* **Cadência própria por dentro:** roda a varredura cara no máximo 1x a cada
  `intervalo_horas` (padrão 8, config) e só em horário comercial — então é
  chamada de dentro do `/api/flow-tick` (que já roda periódico) sem custo
  extra. Dedupe por id de notificação determinístico
  (`opp-<leadId>-<last_msg_at>`): não re-sinaliza a mesma mensagem; se o lead
  mandar algo novo, volta a ser elegível.
* **Endpoints:** `GET/PUT /api/opps/config` (admin), `POST /api/opps/run`
  (admin, "rodar agora" com cooldown de 1h).
* **UI:** seção "Detector de oportunidades" no modal "Agente de IA" — liga/
  desliga, intervalo, lista de palavras-chave e botão "Rodar agora" com o
  resumo da última varredura.

## 2026-09-05 — followupTick Estágio B: blindado contra reenvio e enxurrada

### Alterado
* **O run avança de etapa ANTES do envio** (era depois). Se a função serverless
  fosse morta por timeout entre o envio e o `UPDATE`, o run continuava
  `agendado` com a mesma etapa e vencido — e o próximo tick **reenviava** a
  mesma mensagem. Agora, se algo morrer entre o `UPDATE` e o envio, a etapa é
  **pulada** (nunca reenviada). O código já engolia erro de envio e avançava
  do mesmo jeito, então isso só deixa o comportamento consistente também no
  caso de timeout — um follow-up perdido é bem melhor que um duplicado.
* **Orçamento de tempo no Estágio B:** se o lote demorar mais de ~35s, para com
  folga antes do timeout da Vercel. O que sobrar fica `agendado`/vencido e é
  processado no próximo tick, sem perder nem duplicar.
* **Folga de 150 ms entre envios**, pra não empilhar o lote inteiro no mesmo
  instante (não é limite da Meta — é só cadência).
* O teto de `max_por_tick` (config = 25) já limitava o lote por tick; nada disso
  muda com o cron passando a rodar a cada 30 min — só faz uma fila acumulada
  (ex.: a das ~17h que ficou parado) escoar mais devagar, 25 por tick.

## 2026-09-05 — followupTick fazia ~800 consultas D1 por tick (Estágio A em lote)

### Alterado
* **`followupTick` (Estágio A — abrir follow-ups novos) passou a consultar em
  lote.** Antes, pra cada lead candidato (até 200 por tick) fazia ~4 consultas
  separadas ao D1 — "já tem run?", "mesma âncora?", "fluxo esperando?", "última
  mensagem recebida?" — mesmo quando o lead já ia ser descartado. Como o cron
  (`/api/flow-tick`) roda a cada poucos minutos, isso sozinho era um dreno
  grande de `rows_read` do D1 (a mesma cota que a gente já mexeu no polling do
  chat). Agora: os filtros que não dependem de banco rodam em memória primeiro,
  e as 3 consultas restantes são feitas UMA vez por bloco de 15 leads
  (`... WHERE lead_id IN (...)` / `phone IN (...)`), não por lead. Mesmo
  comportamento e mesmas contagens de debug, com ~1 consulta pra cada 40 de
  antes. Estágio B (processar os agendados que já venceram) não mudou — ele já
  é limitado por `max_por_tick` e só roda quando há algo realmente vencido.

### Corrigido
* **`playNotificationSound()` criava um `AudioContext` novo a cada mensagem
  nova.** Todo `AudioContext` nasce "suspended" pela política de autoplay do
  navegador e só toca de verdade depois de um gesto do usuário (clique,
  tecla, toque) na página — antes disso funcionava porque quase sempre havia
  algum gesto por perto. Agora que mensagem nova chega também via SSE em
  segundo plano (sem clique nenhum no momento), o som ficava mudo,
  silenciosamente, só com o aviso "AudioContext foi impedido de iniciar
  automaticamente" no console. Corrigido reaproveitando um único
  `AudioContext` (em vez de criar um novo a cada som), destravado com
  `.resume()` no primeiro clique/tecla/toque da sessão — depois disso
  continua tocando mesmo quando chamado sem gesto nenhum.

## 2026-09-05 — IA parava depois do 1º balão de respostas partidas em vários pedaços

### Corrigido
* **A IA mandava só o primeiro balão de uma resposta com vários balões, e
  parava.** Bug introduzido pela própria checagem anti-duplicidade desta
  sessão: `hasOutboundSince` (usada por `sendWhatsappAiReplyHuman` antes de
  cada balão, pra abortar se "alguém já respondeu depois do gatilho") não
  distinguia a mensagem de outra pessoa da mensagem que a PRÓPRIA IA
  acabou de mandar um instante antes (o balão 1 da mesma resposta). Assim
  que o balão 1 saía, o balão 2 via aquele envio como "já responderam" e
  desistia — a conversa parava sempre no primeiro pedaço. Corrigido
  filtrando `sent_by != 'ia'` nessa checagem: continua pegando um atendente
  humano (ou um fluxo) assumindo a conversa no meio do envio, só para de se
  confundir com os próprios balões.

## 2026-09-05 — Mensagem nova do WhatsApp avisa na hora (SSE), mesmo com a aba em segundo plano

### Adicionado
* **Chat deixa de depender só de polling pra saber que chegou mensagem nova.**
  O código pausa de propósito TODO o polling (lista de chats, dashboard,
  notificações) quando a aba fica em segundo plano — dá pra economizar cota
  do D1, mas isso fazia a chegada de mensagem parecer travada até o atendente
  voltar pra aba ou clicar no card da conversa. A conexão SSE do Kanban
  (`/api/kanban/events`) não está nessa lista de pausa e continua viva com a
  aba oculta. Agora o webhook do WhatsApp manda um evento `wa_message` nela
  assim que salva a mensagem recebida (antes mesmo do agente de IA rodar, que
  pode levar vários segundos) — o front atualiza a lista de conversas (badge,
  som, ordem) e, se for a conversa que já está aberta, atualiza ela também,
  na hora, em qualquer aba conectada.

## 2026-09-05 — Agente de IA: coalesce respostas duplicadas + "Hoje" no Kanban

### Corrigido
* **IA mandando duas respostas completas pro mesmo lead** (ex.: duas saudações
  "Oi, sou a Nati..." seguidas, quase iguais): quando o lead manda uma rajada
  de mensagens, a Meta dispara um webhook por mensagem e cada um chamava
  `handleWhatsappAiAutoReply` em paralelo, sem nenhuma checagem entre eles —
  cada invocação gerava e enviava a própria resposta. Agora a função recebe a
  mensagem-gatilho (`incomingWamid` + timestamp) e, em três pontos (antes de
  chamar o Gemini, logo depois, e dentro de `sendWhatsappAiReplyHuman` antes de
  cada balão), confere se ainda é a última mensagem do lead e se ninguém já
  respondeu depois dela — se não for, desiste e deixa a invocação da mensagem
  mais nova responder com a conversa inteira no contexto. Não foi somado
  nenhum atraso novo: as checagens reaproveitam a latência que já existia
  (chamada ao Gemini + pausas de ritmo humano) pra não arriscar estourar o
  timeout do webhook da Meta.
* **Card do Kanban mostrando "1d atrás" pra lead criado hoje:** o cálculo de
  `daysSince` usava `Math.ceil` + `Math.abs`, então qualquer diferença maior
  que zero (mesmo segundos) virava 1 dia inteiro. Agora é `Math.floor` e
  mostra "Hoje" quando dá zero ou negativo. (A causa de fuso horário nesse
  mesmo cálculo já tinha sido corrigida antes, em `fb2bf1e`.)

## 2026-09-04 — Reduz polling pra economizar cota de leitura do D1

### Alterado
* **Cloudflare D1 estava a 76% da cota diária grátis de rows_read.** Sem mudar nenhuma lógica, só espaçou os intervalos de atualização automática (a atualização em tempo real via SSE e o refresh da conversa aberta continuam rápidos):
  * `kanbanSyncInterval` (fallback do SSE do Kanban): 30s → 90s.
  * `globalChatCheckInterval` (lista de conversas em segundo plano): 20s → 45s.
  * `chatPollingInterval` — cadência do `loadChats` (a consulta cara, `GROUP BY` + subquery por conversa): ~18s → ~36s. A conversa aberta continua atualizando a cada 6s (barata, filtra por telefone).
  * `dashPollingInterval` (auto-refresh do dashboard): 30s → 60s.

## 2026-09-03 — Anti-duplicidade no envio, filtro "Aguardando resposta" e ordenação padrão

### Adicionado
* **Trava anti-duplicidade no envio manual:** não deixa mandar a mesma mensagem de texto 2x sem querer (Enter batido duas vezes, clique duplo, reenvio por lag).
  * Front (`wa_chat_logic.js`): `chatSendInFlight` bloqueia envio concorrente; se a mesma mensagem foi enviada pro mesmo número há menos de 15s, pede confirmação antes de repetir.
  * Back (`api-server.js`): `/api/whatsapp/send` responde `409` se já existe uma mensagem `out` idêntica pro mesmo número nos últimos 15s; o front oferece reenviar com `force: true`.

### Alterado
* **Filtro "Aguardando resposta" (chat):** estava invertido — mostrava as conversas em que *nós* mandamos a última mensagem. Agora mostra as conversas em que **o lead** mandou a última e ninguém (atendente ou IA) respondeu, igual à etiqueta ⏳ do card.
* **Filtro "Qualificados aguardando" removido:** virou redundante — era só o "Aguardando resposta" restrito aos leads com a tag `ia-qualificado`. A tag e o mecanismo de handoff da IA continuam iguais.
* **Modal "Enviar Template" agora lista os templates aprovados:** era um campo de texto onde a pessoa tinha que digitar o nome exato do template. Vira um `<select>` carregado ao vivo de `/api/whatsapp/templates` (só os `APPROVED`), com prévia do corpo. O idioma vai **exatamente o que a Meta registrou** pro template (o `<select>` de idioma causava `#132001`). Templates com cabeçalho de mídia, variável no cabeçalho, botão dinâmico ou 2+ variáveis no corpo aparecem como "(⚠ não suportado)" e são barrados com mensagem clara antes de gerar `#132000`. Corpo com 1 variável é preenchido com o nome do paciente.
* **Balão de template no chat mostra a mensagem real:** antes aparecia só "📋 Template enviado: *nome*". Agora grava o texto do template (cabeçalho de texto + corpo com variáveis preenchidas + rodapé), então dá pra ler o que foi enviado. Cabeçalho de mídia aparece como `[image]`/`[video]`/`[document]`.

### Corrigido
* **Lista de conversas com `direction`/`message`/`status` errados:** `/api/whatsapp/chats` dependia do "bare column + MAX()" do SQLite, que o D1 não garante — a `direction` podia vir de qualquer mensagem da conversa, não da última. Isso jogava conversas com a última mensagem nossa dentro do filtro "Aguardando resposta". Agora usa subquery explícita pela última mensagem (timestamp, e rowid no empate).
* **Ordenação padrão do Kanban:** de "Mais antigos primeiro" para **"Mais recentes primeiro"** (`created_desc`). Quem já escolheu uma ordenação mantém a dela.
* **Filtro de origem do Kanban ("Meta Ads"):** era comparação exata, mas lead de anúncio é salvo como `"Meta Ads: <título do anúncio>"` — então o filtro não retornava nada. Agora casa por prefixo.

## 2026-09-03 — Retry do 9º dígito no envio de WhatsApp (erro 131026)

### Corrigido
* **Mensagens "Message undeliverable" (131026) para números do Brasil:** o `wa_id` que a Meta manda no webhook nem sempre é a forma que a Cloud API aceita para **envio** (inconsistência histórica do nono dígito). Agora, ao receber `131026`, o servidor repete o envio **uma vez alternando o 9º dígito** (com ⇄ sem). Se a forma alternativa funcionar, o histórico do chat (`wa_messages.phone`) e o telefone do lead são migrados para ela — os próximos envios vão direto.
* **`api-server.js`:** novas funções `toggleBR9()`, `postMetaMessage()` (POST + retry) e `migrateChatPhone()`. Aplicadas em `/api/whatsapp/send` e nos envios internos (`sendWhatsappTextInternal`, `sendWhatsappTemplateInternal`, `sendWhatsappAudioInternal`). Passou a usar `contacts[0].wa_id` da resposta como forma canônica do número.
* **Lead com número inválido:** se o `131026` persiste nas duas formas do 9º dígito, o lead ganha a etiqueta `numero-invalido` para alguém buscar o número correto.

## 2026-09-03 — Follow-up automático fora da janela de 24h (via template)

### Alterado
* **Follow-up automático (Fase 2):** quando um lembrete cai fora da janela de 24h do WhatsApp, em vez de ser pulado, agora envia um **template aprovado da Meta** configurado no próprio passo. Dentro das 24h continua indo o texto livre.
* **`api-server.js`:** novas funções internas `getWhatsappTemplateMeta()` (busca + cache de 5 min do idioma/variáveis do template na Graph API) e `sendWhatsappTemplateInternal()` (envio de template pelo caminho interno, registra em `wa_messages` / `wa_template_sends` e atualiza `leads.last_msg_at`). `followupTick()` passa a chamá-la no lugar de descartar o passo. Suporta templates com 0 ou 1 variável de corpo (preenchida com o nome do paciente).
* **`flows.js`:** o editor de follow-up carrega os templates aprovados e mostra um seletor "Fora da janela de 24h, enviar template" em cada lembrete. Avisa quando o template salvo não está mais entre os aprovados ou tem 2+ variáveis.

## 2026-08-22 — Correções e Melhorias no Fluxo de Mídia e Respostas do WhatsApp

### Alterado
* **Envio de Mídia no WhatsApp:** Reescreveu o endpoint `/api/whatsapp/send` para suportar nativamente o upload e envio de imagens, áudio, vídeo e documentos para a API do WhatsApp (Meta Developers), interceptando os payloads Base64 vindos do frontend e convertendo-os em uploads reais.
* **Recebimento de Mídias:** Adicionou tratamento no webhook (`POST /api/whatsapp/webhook`) para decodificar e processar novos tipos de mídias recebidas (`image`, `audio`, `voice`, `video`, `document`) e salvar referências seguras para lazy-loading.
* **Proxy de Mídias:** Criou rota segura `/api/whatsapp/media/:mediaFile` para realizar o download e streaming sob demanda das mídias direto dos servidores da Meta para o navegador, sem persistir arquivos binários no banco D1 local, contornando o limite de query de 1MB do banco Cloudflare D1.
* **Suporte de Tipos Adicionais:** Adicionou tratamento para mensagens do tipo `sticker`, `reaction`, `location` e `contacts` no webhook para evitar logs de tipo `unsupported`.
* **Exibição de Respostas (Quotes):** Implementou exibição gráfica de respostas a mensagens (mencionar mensagens) no CRM similar ao layout do WhatsApp (borda colorida indicando o remetente, visualização inline e miniatura em miniatividade para imagens/vídeos).
* **Interatividade de Respostas:** Adicionou a funcionalidade de clique nas mensagens respondidas, rolando a tela suavemente (`scrollIntoView`) e destacando (efeito flash luminoso e pulso de escala) a mensagem original.
* **Funcionalidade de Responder Mensagens:** Adicionado suporte para enviar respostas a mensagens específicas diretamente do CRM (ao clicar no botão de responder em qualquer balão de mensagem, exibe um painel de visualização acima do campo de entrada e anexa o `quoted_id` na requisição de envio, persistindo a resposta com quote em tempo real).
* **Dropdown de Ações da Mensagem (Hover):** Implementou um menu global flutuante acionado ao passar o mouse sobre os balões de mensagem e clicar no chevron dropdown. O menu agrupa uma barra de reações rápidas (emojis) e opções verticais para "Responder", "Encaminhar", "Apagar" e "Baixar Mídia".
* **Agregação e Visualização de Reações:** Adicionado sistema de agrupamento no carregamento de conversas para exibir emojis de reação em formato de badge flutuante no canto inferior de cada balão de mensagem.
* **Lógica de Encaminhamento:** Desenvolvido modal de encaminhamento rápido de mensagens e mídias para qualquer lead existente sem necessidade de re-upload de arquivos no backend.
* **Exclusão de Mensagens:** Alterada a lógica do endpoint `/api/whatsapp/delete-message` e do frontend para não remover permanentemente a mensagem do banco, mas sim atualizá-la e exibi-la como "🚫 Esta mensagem foi apagada" em itálico e com opacidade reduzida, ocultando também o menu de ações adicionais sobre ela (semelhante ao WhatsApp).
* **Modais de Confirmação Customizados:** Substituídos todos os alertas de confirmação nativos do navegador (`window.confirm`) nas interações do chat por chamadas assíncronas ao `customConfirm`, exibindo caixas de diálogo estilizadas de acordo com o tema escuro do CRM da clínica.
* **Melhoria Visual do Pipeline (Tema Escuro):** Adaptação completa da UI escura do Kanban para o contexto sofisticado de uma clínica de estética. Implementou nova paleta de cores premium (fundo `#0F1115`, cards `#171A20`, hover destacados `#1C2027`, bordas `#292E36`), indicadores sutis de borda superior baseados na etapa, estados vazios descritivos com ícones e estatísticas de faturamento/pacientes por coluna.
* **Edição Rápida de Orçamento:** Adicionado botão de ação rápida de Orçamento (`.orc-btn`) representado por um ícone de documento e cifrão nos cards de pacientes que já estão na etapa "Orçado" ou possuem um orçamento ativo. O botão abre diretamente o modal com os dados preenchidos para edição imediata.
* **Agrupamento de Ações do Card (Três Pontos):** Consolidou as ações individuais flutuantes do card (WhatsApp, Ficha/Notas, Orçamento e Excluir) em um único botão de reticências verticais (`fa-ellipsis-vertical`) no canto superior direito do card. Ao clicar, exibe um menu de contexto flutuante moderno de acordo com o design premium do app, resolvendo o acúmulo de ícones na tela do Kanban.
* **Correção no Autocomplete de Orçamentos:** Corrigido o mapeamento do datalist de procedimentos do orçamento (`orc-procedimentos-amigo`), que estava incorretamente exibindo o rótulo "Amigo App" em vez do nome do procedimento real.
* **Melhorias no Fluxo de Login:**
  * **Tratamento de Espaços e Sensibilidade de Caixa:** O login no backend e frontend foi atualizado para remover automaticamente espaços em branco extras (através de `.trim()`) e ignorar letras maiúsculas/minúsculas no nome do usuário (através de `.toLowerCase()`), resolvendo falhas comuns de digitação/copiar-colar.
  * **Login com Tecla Enter:** Adicionado evento `onkeyup` nos inputs de Usuário e Senha para que pressionar a tecla `Enter` execute a autenticação imediatamente, sem obrigar o clique manual no botão "Entrar".
  * **Resolução de Erro de Sintaxe:** Corrigido um fechamento de chaves desalinhado no loop de disparos de campanhas em `app.js` que gerava um erro de compilação silencioso no navegador (`performLogin is not defined`).
* **Tamanho de Payload do Servidor:** Aumentou o limite de parse de corpo de requisições JSON e URL-encoded do Express para `50mb` em `api-server.js` para possibilitar o recebimento de arquivos de mídia Base64 maiores enviados pelo frontend.
* **Melhorias no Histórico de Agendamentos (Histórico Web):**
  * **Correção de Filtro de Data:** Resolvido bug em `historico.html` que impedia o filtro de data de funcionar devido a timestamps contendo horas no banco de dados. Agora a comparação extrai e valida apenas a data (`YYYY-MM-DD`).
  * **Formatação de Data e Hora:** Ajustada a exibição das datas na tabela do histórico financeiro para o formato brasileiro legível (`DD/MM/YYYY às HH:MM`).
  * **Status de Pagamento Interativo:** Substituída a tag estática por um `<select>` que possibilita a alteração imediata do status de pagamento diretamente de cada linha.
  * **Novo Endpoint PATCH:** Criada a rota `/api/historico-financeiro/:id/status` no backend em `api-server.js` para persistir as atualizações de status.
  * **Sincronização em Cascata (lead_id):** Adicionada a coluna `lead_id` à tabela `agendamentos_financeiro` do banco de dados D1. Alterações efetuadas no nome ou orçamento de um lead no Kanban agora são propagadas automaticamente para seus agendamentos correspondentes no histórico.
  * **Limpeza de Rotas Duplicadas:** Removida a declaração duplicada/morta da rota POST `/api/agendar` em `api-server.js`.

### Arquivos modificados
* [`api-server.js`](file:///c:/Users/USER-PC/Desktop/Sistema_Clinica_CRM/api-server.js)
* [`wa_chat_logic.js`](file:///c:/Users/USER-PC/Desktop/Sistema_Clinica_CRM/wa_chat_logic.js)
* [`historico.html`](file:///c:/Users/USER-PC/Desktop/Sistema_Clinica_CRM/historico.html)
* [`app.js`](file:///c:/Users/USER-PC/Desktop/Sistema_Clinica_CRM/app.js)
* [`index.html`](file:///c:/Users/USER-PC/Desktop/Sistema_Clinica_CRM/index.html)
* [`style.css`](file:///c:/Users/USER-PC/Desktop/Sistema_Clinica_CRM/style.css)

### Impacto
* Estabilização completa das mídias enviadas e recebidas pelo chat do WhatsApp no CRM.
* Interface mais interativa e alinhada à experiência real de troca de mensagens do WhatsApp Web.
* Prevenção de travamento no banco de dados Cloudflare D1 ao gerenciar arquivos grandes.

### Testes
* Executado script de teste automatizado simulando o upload de imagem de 1 pixel e envio do webhook.
* Validado ping do servidor local de desenvolvimento na porta 3000.
* Confirmado que o fluxo de mensagens de texto regulares e deletar mensagens permanece intacto.

### Observações
* O cliente deve executar um Hard Refresh (Ctrl + F5) no navegador após as modificações para limpar o cache do arquivo estático de scripts do chat (`wa_chat_logic.js`).
