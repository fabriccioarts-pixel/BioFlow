// ============================================================================
// PRÓXIMA AÇÃO DO LEAD (pedido da clínica em 17/12/2026): o que a equipe tem que
// fazer com cada lead e quando. É opcional: a Nati atende a entrada, então um
// campo obrigatório só faria a equipe preencher qualquer coisa. A Nati SUGERE a
// ação lendo a conversa (só quando alguém clica, sem custo automático) e o
// atendente confirma. Módulo puro (sem banco), testado em test/proxima-acao.test.mjs.
// ============================================================================

export const ACOES_RAPIDAS = [
    'Enviar orçamento',
    'Retornar pelo WhatsApp',
    'Ligar para o paciente',
    'Enviar fotos de resultados',
    'Contornar objeção de preço',
    'Confirmar agendamento',
    'Fazer follow-up',
];

// Quando: chaves que a IA escolhe e que viram data/hora no fuso de Brasília.
export const QUANDO = {
    agora: 'Agora',
    hoje_tarde: 'Hoje à tarde',
    amanha_manha: 'Amanhã de manhã',
    amanha_tarde: 'Amanhã à tarde',
    em_3_dias: 'Em 3 dias',
    proxima_semana: 'Na próxima semana',
};

const TEXTO_MAX = 140;

// Texto da ação limpo (uma linha, até 140 caracteres). Vazio = sem ação.
export function limparAcao(txt) {
    return String(txt || '').replace(/\s+/g, ' ').trim().slice(0, TEXTO_MAX);
}

// Data/hora da ação: aceita ISO (com ou sem fuso) e devolve ISO em UTC, ou null.
export function limparQuando(valor) {
    if (valor == null || valor === '') return null;
    const d = new Date(valor);
    if (isNaN(d)) return null;
    const ano = d.getUTCFullYear();
    if (ano < 2024 || ano > 2100) return null;
    return d.toISOString();
}

// Hora de Brasília (UTC-3, sem horário de verão desde 2019) -> instante UTC.
function brasilia(ano, mes, dia, hora, minuto = 0) {
    return new Date(Date.UTC(ano, mes, dia, hora + 3, minuto));
}

// Chave de QUANDO -> ISO em UTC, a partir de "agora". Horário comercial: 9h às 19h.
// Fim de semana cai na segunda (a clínica não faz contato comercial no domingo;
// sábado também empurra, pra ninguém deixar ação vencendo no fim de semana).
export function quandoParaData(chave, agora = new Date()) {
    const local = new Date(agora.getTime() - 3 * 3600000); // relógio de Brasília em campos UTC
    const a = local.getUTCFullYear(), m = local.getUTCMonth(), d = local.getUTCDate(), h = local.getUTCHours();
    let alvo;
    switch (chave) {
        case 'agora': alvo = new Date(agora.getTime() + 15 * 60000); break;
        case 'hoje_tarde': alvo = h < 14 ? brasilia(a, m, d, 15) : new Date(agora.getTime() + 2 * 3600000); break;
        case 'amanha_manha': alvo = brasilia(a, m, d + 1, 10); break;
        case 'amanha_tarde': alvo = brasilia(a, m, d + 1, 15); break;
        case 'em_3_dias': alvo = brasilia(a, m, d + 3, 10); break;
        case 'proxima_semana': alvo = brasilia(a, m, d + 7, 10); break;
        default: return null;
    }
    // Sábado/domingo (no relógio de Brasília) -> segunda às 10h.
    const diaSemana = new Date(alvo.getTime() - 3 * 3600000).getUTCDay();
    if (diaSemana === 6 || diaSemana === 0) {
        const l = new Date(alvo.getTime() - 3 * 3600000);
        alvo = brasilia(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate() + (diaSemana === 6 ? 2 : 1), 10);
    }
    return alvo.toISOString();
}

// Quem anotou a ação quando foi a leitura automática da conversa.
export const AUTOR_NATI = 'ia';

// Ação automática a partir do perfil lido pela Nati (perfil-lead.js).
// Devolve { acao, em } para gravar, ou { acao: '' } para apagar a ação
// automática anterior. Quem chama só grava se o lead não tem ação de uma pessoa.
export function acaoAutomatica(perfil, lead, agora = new Date()) {
    const tags = String((lead && lead.tags) || '');
    const encerrado = lead && (lead.column_id === 'col-ganho' || /(^|,)\s*descartado\s*(,|$)/.test(tags));
    const acao = encerrado ? '' : limparAcao(perfil && perfil.proxima_acao);
    if (!acao) return { acao: '', em: null };
    return { acao, em: quandoParaData((perfil && perfil.proxima_quando) || 'amanha_manha', agora) || quandoParaData('amanha_manha', agora) };
}

export function montarPromptSugestao({ lead, etapaNome, perfil, conversa, hoje }) {
    const card = [
        `Nome: ${lead.nome || '-'}`,
        `Etapa no funil: ${etapaNome || lead.column_id || '-'}`,
        lead.origem ? `Origem: ${lead.origem}` : '',
        lead.orcamento ? `Orçamento no card: ${String(lead.orcamento).slice(0, 400)}` : '',
        lead.notas ? `Notas da equipe: ${String(lead.notas).slice(0, 500)}` : '',
        perfil && perfil.resumo ? `Resumo da conversa (IA): ${perfil.resumo}` : '',
        perfil && perfil.situacao ? `Situação (IA): ${perfil.situacao}` : '',
        lead.proxima_acao ? `Próxima ação anotada antes: ${lead.proxima_acao}` : '',
    ].filter(Boolean).join('\n');
    const sistema = `Você é um assistente interno do CRM da Natuclinic, clínica de estética em Brasília-DF. NÃO fala com o paciente: sugere ao atendente humano a PRÓXIMA AÇÃO comercial com este lead, para levar ao agendamento.

Responda só com JSON: {"acao": "...", "quando": "...", "motivo": "..."}
- "acao": uma ação curta e concreta, no imperativo, até 70 caracteres, citando o procedimento quando souber (ex.: "Enviar valor do Laser Axilas e opções de pagamento", "Confirmar horário de sexta às 15h", "Retomar com mensagem leve sobre o Harmone Bee").
- "quando": uma destas chaves: ${Object.keys(QUANDO).join(', ')}. "agora" só se o paciente está esperando resposta ou pediu algo. Quem disse que vai pensar ou sumiu depois do valor: em_3_dias. Agendado: confirmar na véspera.
- "motivo": 1 frase curta explicando por quê, com base na conversa.
Não invente fatos que não estão na conversa. Sem dados pessoais além do primeiro nome.`;
    const usuario = `Hoje: ${hoje}\n\nCARD DO LEAD\n${card}\n\nÚLTIMAS MENSAGENS (mais antiga primeiro)\n${conversa || '(sem conversa no WhatsApp)'}`;
    return { sistema, usuario };
}

export function validarSugestao(bruto, agora = new Date()) {
    const o = typeof bruto === 'string' ? JSON.parse(bruto) : (bruto || {});
    const acao = limparAcao(o.acao);
    if (!acao) throw new Error('a IA não sugeriu nenhuma ação');
    const quando = QUANDO[o.quando] ? o.quando : 'amanha_manha';
    return {
        acao,
        quando,
        quando_label: QUANDO[quando],
        em: quandoParaData(quando, agora),
        motivo: String(o.motivo || '').replace(/\s+/g, ' ').trim().slice(0, 200),
    };
}
