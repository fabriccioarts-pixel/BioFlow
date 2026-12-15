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

const ANGULOS = {
    retomar: `É o PRIMEIRO lembrete. Parta do ponto em que a conversa parou (o que ele procura, a dúvida que ficou no ar, o valor que você passou), mas NÃO repita a pergunta que ficou sem resposta: dê a ele um motivo pra responder agora.`,
    novidade: `É um lembrete do MEIO da sequência (ele já recebeu um lembrete e não respondeu). Não repita o lembrete anterior nem o gancho que ele já usou: traga um gancho NOVO (outro detalhe curioso ou outro resultado), ou uma condição de pagamento documentada.`,
    despedida: `É o ÚLTIMO lembrete. Seja leve e sem pressão: mostre que entende se não for o momento e deixe uma porta aberta concreta (ex.: "se fizer mais sentido no mês que vem, me fala que eu te chamo"). Nada de culpa nem de "última chance".`,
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
O paciente parou de responder. A última mensagem da conversa é NOSSA e ficou sem resposta. Sua tarefa é escrever UMA mensagem de follow-up pra ele voltar à conversa, personalizada pelo que ele contou.${primeiro ? ` O primeiro nome dele é ${primeiro}.` : ''}
Lembrete ${passoIdx + 1} de ${total}. ${ANGULOS[angulo]}
- Fale do que ELE procura e do que ELE disse (procedimento, região, dúvida, unidade). Uma mensagem que serviria pra qualquer lead está errada.
- GANCHO (obrigatório nos lembretes que não são o último): abra com UMA destas duas coisas, ligada ao que ele quer mudar:
  1) CURIOSIDADE: um detalhe interessante e pouco conhecido do procedimento que ele procura, que dê vontade de saber mais (como age no corpo, por que funciona onde outras coisas não funcionaram, o que muda já nas primeiras sessões). Ex. de tom (depilação a laser): "Sabia que o laser age na raiz do pelo? Por isso ele vem cada vez mais fino a cada sessão, até a lâmina deixar de fazer falta." Não copie esse exemplo: o detalhe tem que ser do procedimento DELE.
  2) RESULTADO: o que muda pra ele depois do tratamento, na região ou no incômodo que ele contou (a roupa que veste melhor, a região mais firme, o fim da lâmina), dito de forma concreta e visual.
  Depois do gancho, uma pergunta curta e fácil que puxe a resposta (ex.: qual região mais incomoda, se ele quer ver como funciona, se quer saber o valor). A pergunta não pode ser a mesma que ficou sem resposta.
  O gancho só pode usar o que está no contexto acima ou é conhecimento geral e seguro sobre o procedimento: nada de número, prazo ou resultado garantido que não esteja escrito no contexto.
- PROIBIDO: "ainda tem interesse?", "vi que você não respondeu", "você sumiu", "só passando pra lembrar", cobrar resposta, pedir desculpa, repetir o texto de uma mensagem nossa que já está na conversa.
- Quem conduz é você: PROIBIDO deixar a decisão solta ("quando quiser", "quando for o momento, é só me chamar", "é só me dar um oi", "fico à disposição"). Feche com uma pergunta concreta (o período pra agendar, se a dúvida foi resolvida, ou se pode chamar numa data).
- Só use preço, condição, promoção, resultado e horário que estejam escritos no contexto acima ou que já apareceram na conversa. Nunca invente nem prometa horário livre.
- Se ele disse que agora não dá, achou caro ou ia pensar, responda a ISSO com empatia (ex.: parcelamento documentado, avaliação antes de decidir), sem insistir na mesma oferta.
- Se não cabe follow-up (ele já agendou, se despediu, disse que não quer, pediu pra não receber mensagens, ou o assunto foi resolvido), responda só ${SEM_FOLLOWUP}.
- Nunca diga que é IA, robô ou sistema.

FORMATO: uma única mensagem de WhatsApp com no máximo 3 frases curtas, sem listas e sem títulos, terminando com no máximo UMA pergunta fácil de responder. Escreva só a mensagem, sem aspas e sem explicação.`;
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
    if (!s || s.length > 700) return '';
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
