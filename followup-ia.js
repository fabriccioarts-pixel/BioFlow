// ============================================================================
// FOLLOW-UP ESCRITO PELA NATI. Em vez do texto fixo do lembrete ("Oi {{nome}},
// ainda tem interesse?"), a IA lê a conversa e o perfil do lead e escreve uma
// mensagem só pra ele. No modo "revisão" ela vira rascunho no chat e a equipe
// aprova com um clique; no "automático" sai direto. Fora da janela de 24h nada
// muda: vai o template do lembrete (texto livre não passa na API da Meta).
//
// Só lógica pura (sem banco, sem rede): test/followup-ia.test.mjs.
// ============================================================================

// A IA responde isso quando follow-up não cabe (conversa encerrada, pediu pra
// parar, sem interesse): nada sai e nenhum rascunho é criado.
export const SEM_FOLLOWUP = 'SEM_FOLLOWUP';

export const FOLLOWUP_IA_MODOS = ['revisao', 'automatico'];

// Rascunho só pode ser aprovado enquanto a janela de 24h está aberta.
const JANELA_MS = 24 * 3600 * 1000;

// Ângulo de cada lembrete da cascata: o 1º retoma o que ficou parado, o último
// fecha com uma saída leve e os do meio trazem algo novo.
export function anguloDoPasso(passoIdx, total) {
    const t = Math.max(1, parseInt(total, 10) || 1);
    const i = Math.max(0, parseInt(passoIdx, 10) || 0);
    if (i === 0) return 'retomar';
    if (i >= t - 1) return 'despedida';
    return 'novidade';
}

// Roteiro de cada lembrete (método "Estrutura de follow-up que gera resultado",
// docs da clínica de 15/12/2026): 1º prova social, meio conexão, último ultimato.
const ANGULOS = {
    retomar: `É o PRIMEIRO lembrete (prova social). Antes de escrever, veja ONDE ele parou e escolha UM dos roteiros:

A) Parou cedo, antes do valor (o caso mais comum): PROVA SOCIAL. Se a ferramenta buscar_imagem_resultado estiver disponível, use-a com o procedimento que ele procura (e a região/queixa em "detalhes"); a foto vai junto, logo depois da mensagem. Estrutura:
   1. Cumprimente pelo nome e reconheça com leveza que vocês estavam conversando e não deram continuidade ("eu sei que é corrido"), e que você voltou porque sabe do interesse dele e não desistiu dele. Use o tempo certo: se foi hoje, "mais cedo"; se foi ontem, "ontem".
   2. "Como você está procurando [procedimento/queixa dele], lembrei de você e vim te mostrar um caso lindo de [procedimento] que a gente fez aqui na clínica" e diga, em poucas palavras, por que ele lembra o caso dele. Não diga "essa semana", "hoje" nem "agora" sobre o caso: você não sabe quando a foto foi feita. Se a ferramenta não achou foto, NÃO fale de foto nem de "casos": troque por um resultado concreto que o procedimento entrega na queixa dele, só com o que está no contexto.
   3. Feche com UMA pergunta de validação sobre o resultado: "Me conta, é isso que você procura? 😊".
   Nesse roteiro NÃO chame pra avaliação, NÃO fale de preço e NÃO pergunte unidade ou horário: o objetivo é só saber o que ele achou do resultado.
B) Sumiu logo depois que você passou o VALOR: pergunte com naturalidade se ele já tinha um orçamento em mente ou se foi diferente do que ele planejava, e diga que quer entender pra tentar ajudar. Sem foto, sem desconto.
C) Sumiu depois que você falou do SINAL/taxa de reserva: pergunte se algo na taxa deixou ele desconfortável e diga que, se ainda fizer sentido e ele estiver comprometido em vir, você vê com a equipe o que dá pra fazer. Não prometa desconto nem condição que não esteja no contexto.
E) Disse que ia PENSAR (ou consultar alguém) e sumiu: lembre que ele ia pensar sobre [procedimento], pergunte se conseguiu refletir e se ficou alguma dúvida que você possa esclarecer; uma conversa rápida às vezes ajuda a decidir.
D) Já estava fechando (escolhendo dia, horário ou unidade): resuma o que vocês avançaram (a queixa que ele contou, o que você mostrou, o que ele gostou), diga que chegaram ao final e não deram continuidade, e pergunte o motivo exato pra você entender se consegue ajudar; se houve taxa ou sinal, pergunte se foi esse o motivo.`,
    novidade: `É um lembrete do MEIO da sequência (conexão). Ele já recebeu um lembrete e não respondeu. Não traga resultado de novo. Crie conexão e mostre cuidado com o caso DELE: diga que você tentou falar com ele algumas vezes, que ficou com o caso dele na cabeça e pergunte se ficou alguma dúvida sobre [procedimento] que você possa tirar agora, até por áudio. Não diga que a doutora gravou vídeo ou mandou recado (isso não aconteceu). Feche perguntando se ficou alguma dúvida que você possa esclarecer: "Me conta se posso te ajudar em algo?".`,
    despedida: `É o ÚLTIMO lembrete (ultimato elegante). Objetivo: uma resposta clara, sim ou não. Estrutura: diga que tentou falar com ele algumas vezes, sem sucesso; que não quer incomodar, mas precisa entender se ainda faz sentido, porque ele procurou a clínica e o nome dele continua aparecendo pra você; que se não fizer mais sentido, ou se ele já escolheu outra clínica, é só avisar que você para de mandar mensagem. Termine com a pergunta direta: "Faz sentido ainda conversarmos sobre [procedimento]? Sim ou não?". Direto e educado: sem emoji, sem tom fofo, sem culpa e sem "última chance".`,
};

// Lista guardada como JSON no banco -> array de strings.
function lista(v) {
    if (Array.isArray(v)) return v.map(String).filter(Boolean);
    try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a.map(String).filter(Boolean) : []; }
    catch (e) { return []; }
}

const SITUACAO_TEXTO = {
    quer_agendar: 'quer agendar', agendado: 'já agendou', ja_paciente: 'já é paciente',
    negociando: 'estava tirando dúvidas', vai_pensar: 'disse que ia pensar', achou_caro: 'achou caro',
    sumiu: 'parou de responder', sem_interesse: 'disse que não tem interesse',
    pediu_parar: 'pediu para não receber mensagens', fora_perfil: 'está fora do perfil',
};

// Perfil do lead (linha de lead_perfil_ia) em texto pro prompt. '' sem perfil.
export function perfilParaTexto(p) {
    if (!p) return '';
    const linhas = [];
    if (p.interesse) linhas.push(`- Procura: ${p.interesse}`);
    const outros = lista(p.outros_interesses);
    if (outros.length) linhas.push(`- Também comentou: ${outros.join(', ')}`);
    const duvidas = lista(p.duvidas);
    if (duvidas.length) linhas.push(`- Dúvidas/objeções: ${duvidas.join('; ')}`);
    if (p.situacao) linhas.push(`- Situação: ${SITUACAO_TEXTO[p.situacao] || p.situacao}`);
    if (p.resumo) linhas.push(`- Resumo: ${String(p.resumo).slice(0, 600)}`);
    return linhas.length ? `\n\n[PERFIL DO LEAD, lido da conversa]\n${linhas.join('\n')}` : '';
}

export function followupIaRule({ passoIdx, total, nome, perfil }) {
    const angulo = anguloDoPasso(passoIdx, total);
    const primeiro = String(nome || '').trim().split(/\s+/)[0] || '';
    return `${perfilParaTexto(perfil)}

REGRA DE MODO: FOLLOW-UP (vale mais que qualquer instrução acima sobre como responder):
O objetivo do follow-up NÃO é vender: é conseguir uma resposta e trazer a pessoa de volta pra conversa. Depois que ela responder, a conversa normal continua.
O paciente parou de responder. A última mensagem da conversa é NOSSA e ficou sem resposta. Sua tarefa é escrever UMA mensagem de follow-up pra ele voltar à conversa, personalizada pelo que ele contou.${primeiro ? ` O primeiro nome dele é ${primeiro}.` : ''}
Lembrete ${passoIdx + 1} de ${total}. ${ANGULOS[angulo]}
- Fale do que ELE procura e do que ELE disse (procedimento, região, dúvida, unidade). Uma mensagem que serviria pra qualquer lead está errada.
- PROIBIDO: "ainda tem interesse?", "ainda tem interesse em agendar a sua avaliação?", "ainda podemos dar sequência?", "consegue responder?", "você sumiu", "só passando pra lembrar", e repetir a pergunta ou o texto de uma mensagem nossa que já está na conversa. Essa pergunta ele já ignorou: o lembrete tem que trazer um estímulo novo.
- Quem conduz é você: PROIBIDO deixar a decisão solta ("quando quiser", "quando for o momento, é só me chamar", "é só me dar um oi", "fico à disposição"). Feche com a pergunta do roteiro.
- Só use preço, condição, promoção, resultado e horário que estejam escritos no contexto acima ou que já apareceram na conversa. Nunca invente nem prometa horário livre.
- Se ele disse que agora não dá, achou caro ou ia pensar, responda a ISSO com empatia (ex.: parcelamento documentado, avaliação antes de decidir), sem insistir na mesma oferta.
- Se não cabe follow-up (ele já agendou, se despediu, disse que não quer, pediu pra não receber mensagens, ou o assunto foi resolvido), responda só ${SEM_FOLLOWUP}.
- Nunca diga que é IA, robô ou sistema.
- DEPILAÇÃO A LASER que parou na hora de marcar (o valor já foi passado e a última pergunta nossa era de unidade, dia, turno ou horário): vale mais que o FORMATO abaixo. Uma mensagem de 1 ou 2 frases, sem recontar a conversa, que oferece já ver um horário pra primeira sessão na unidade que ela escolheu. Ex.: "Oii, Cristiele! Quer que eu já veja um horário essa semana pra sua primeira sessão em Taguatinga? 😊"

FORMATO: 2 ou 3 balões curtos de WhatsApp, separados por uma linha em branco (cada bloco sai como uma mensagem separada). Cada balão tem 1 ou 2 frases curtas, como quem digita no celular: nada de parágrafo longo. O último balão é só a pergunta. Tom de conversa de uma atendente, sem listas e sem títulos. Escreva só os balões, sem aspas, sem explicação e sem dizer qual roteiro usou.`;
}

// Texto do follow-up -> balões, um por bloco separado por linha em branco
// (mesmo jeito das respostas da Nati no chat). No máximo BALOES_MAX: o que
// passar disso vai junto no último.
export const BALOES_MAX = 3;
export function baloesDoFollowup(texto) {
    const partes = String(texto || '').split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
    if (partes.length <= BALOES_MAX) return partes;
    return [...partes.slice(0, BALOES_MAX - 1), partes.slice(BALOES_MAX - 1).join('\n\n')];
}

// Turno final que pede o texto (a conversa termina numa mensagem nossa).
export const FOLLOWUP_IA_PEDIDO = '[Instrução interna, não é do paciente: escreva agora a mensagem de follow-up seguindo a REGRA DE MODO: FOLLOW-UP.]';

// Limpa o que a IA devolveu. '' = não usar (vazio, SEM_FOLLOWUP, sobra de
// instrução ou longo demais pra um follow-up).
export function limparTextoFollowup(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';
    if (s.replace(/[^A-Z_]/g, '').includes(SEM_FOLLOWUP)) return '';
    s = s.replace(/^(mensagem|follow-?up|texto)\s*:\s*/i, '').trim();
    if (/^["“'].*["”']$/s.test(s)) s = s.slice(1, -1).trim();
    if (!s || s.length > 900) return '';
    if (/\{\{|\[(instru|perfil|regra)/i.test(s)) return '';
    return s;
}

// 'YYYY-MM-DD HH:MM:SS' (UTC, como o banco grava) -> ms. NaN se não der.
function tsParaMs(ts) {
    if (!ts) return NaN;
    return Date.parse(String(ts).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(ts)) ? '' : 'Z'));
}

// Rascunho ainda pode sair? Não se o paciente respondeu depois dele (a conversa
// mudou) ou se a janela de 24h fechou (texto livre não passa na Meta).
export function rascunhoAindaValido({ criadoEm, ultimaEntrada, agoraMs = Date.now() }) {
    const criado = tsParaMs(criadoEm);
    const entrada = tsParaMs(ultimaEntrada);
    if (Number.isFinite(entrada) && Number.isFinite(criado) && entrada > criado) {
        return { ok: false, motivo: 'O paciente respondeu depois que a Nati escreveu este follow-up.' };
    }
    if (!Number.isFinite(entrada) || agoraMs - entrada >= JANELA_MS) {
        return { ok: false, motivo: 'A janela de 24h do WhatsApp fechou: texto livre não sai mais. Use um template.' };
    }
    return { ok: true, motivo: '' };
}
