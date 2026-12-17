// LIGA/DESLIGA DAS FUNÇÕES AUTOMÁTICAS DE IA (17/12/2026). Um painel só, na
// janela "Agente de IA", com um interruptor por função que gasta Gemini
// sozinha. Cada interruptor grava no MESMO lugar que a função já lia (o campo
// "ativo" da config dela), então não existe um segundo controle que
// desmente o primeiro.
// Módulo puro: test/ia-funcoes.test.mjs.

export const IA_FUNCOES = [
    { id: 'perfil', chave: 'perfil_ia_config', padrao: true,
      nome: 'Leitura do perfil dos leads',
      descricao: 'Lê as conversas e preenche interesse, dúvidas, temperatura e próxima ação do card.' },
    { id: 'retomada', chave: 'retomada_config', padrao: true,
      nome: 'Retomada de conversa',
      descricao: 'Escreve a mensagem quando o lead clica no template de retomar a conversa.' },
    { id: 'resumo_hoje', chave: 'hoje_ia_config', padrao: true,
      nome: 'Resumo do dia (página Hoje)',
      descricao: 'Texto de prioridades da manhã. Desligado, a página Hoje mostra só os números.' },
    { id: 'insights', chave: 'ai_insights_config', padrao: true,
      nome: 'Insights do Agente de IA',
      descricao: 'Relatório periódico com padrões e sugestões tirados das conversas.' },
    { id: 'detector', chave: 'opps_config', padrao: true,
      nome: 'Detector de oportunidades',
      descricao: 'Procura conversas paradas com chance de venda e marca o card com a etiqueta Oportunidade.' },
];

export function funcaoPorId(id) {
    return IA_FUNCOES.find(f => f.id === id) || null;
}

function lerJson(raw) {
    if (!raw) return {};
    try { const o = JSON.parse(raw); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (e) { return {}; }
}

// Valor guardado (JSON da config) -> ligado?
export function estaLigada(funcao, raw) {
    const o = lerJson(raw);
    return typeof o.ativo === 'boolean' ? o.ativo : !!funcao.padrao;
}

// Novo JSON com "ativo" trocado, sem perder o resto da config.
export function comAtivo(raw, ligado) {
    return JSON.stringify({ ...lerJson(raw), ativo: !!ligado });
}
