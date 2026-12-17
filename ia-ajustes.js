// AJUSTES MANUAIS DA IA (17/12/2026). Os números que pesam no gasto do Gemini
// (quantas mensagens a Nati lê, de quanto em quanto tempo o perfil é relido,
// qual modelo faz as tarefas de fundo...) ficam editáveis na janela Agente de
// IA, com limites pra ninguém quebrar a Nati sem querer.
// Os que já tinham config própria (intervalo do detector e dos insights)
// gravam lá mesmo; o resto vai em crm_settings 'ia_ajustes'.
// Módulo puro: test/ia-ajustes.test.mjs.

export const IA_AJUSTES_CHAVE = 'ia_ajustes';

export const MODELOS_FUNDO = [
    { id: 'gemini-3.5-flash-lite', nome: 'Flash-Lite (mais barato)' },
    { id: 'gemini-3.6-flash', nome: 'Flash (o mesmo da Nati, mais caro)' },
];

export const IA_AJUSTES = [
    { id: 'nati_historico', grupo: 'Nati', nome: 'Mensagens da conversa que a Nati lê', unidade: 'mensagens',
      ajuda: 'Mais mensagens = ela lembra mais do começo da conversa, mas cada resposta custa mais.',
      min: 8, max: 60, padrao: 20 },
    { id: 'nati_imagens', grupo: 'Nati', nome: 'Fotos recentes que a Nati enxerga', unidade: 'fotos',
      ajuda: '0 = ela não vê as fotos do paciente. Cada foto pesa como várias mensagens.',
      min: 0, max: 4, padrao: 2 },
    { id: 'nati_audios', grupo: 'Nati', nome: 'Áudios recentes que a Nati escuta', unidade: 'áudios',
      ajuda: '0 = ela não escuta as notas de voz. Áudio é o que mais pesa.',
      min: 0, max: 2, padrao: 1 },
    { id: 'perfil_reler_horas', grupo: 'Perfil dos leads', nome: 'Reler a mesma conversa no máximo a cada', unidade: 'horas',
      ajuda: 'Lead novo é lido logo. Menos horas = card mais atualizado, mais gasto.',
      min: 1, max: 48, padrao: 4 },
    { id: 'perfil_lote', grupo: 'Perfil dos leads', nome: 'Leads lidos por rodada', unidade: 'leads',
      ajuda: 'Quantos perfis a IA lê a cada passada do sistema (alguns minutos).',
      min: 1, max: 30, padrao: 12 },
    { id: 'insights_horas', grupo: 'Rotinas', nome: 'Insights do Agente de IA a cada', unidade: 'horas',
      ajuda: 'De quanto em quanto tempo o relatório de insights é refeito.',
      min: 1, max: 48, padrao: 6, chave: 'ai_insights_config', campo: 'intervalo_horas' },
    { id: 'detector_horas', grupo: 'Rotinas', nome: 'Detector de oportunidades a cada', unidade: 'horas',
      ajuda: 'Só vale quando o detector está ligado.',
      min: 1, max: 48, padrao: 8, chave: 'opps_config', campo: 'intervalo_horas' },
    { id: 'modelo_fundo', grupo: 'Rotinas', nome: 'Modelo das tarefas de fundo', tipo: 'modelo',
      ajuda: 'Perfil, próxima ação, resumo do dia, detector, insights e checagem do follow-up. A Nati não muda.',
      opcoes: MODELOS_FUNDO.map(m => m.id), padrao: 'gemini-3.5-flash-lite' },
];

export function ajustePorId(id) {
    return IA_AJUSTES.find(a => a.id === id) || null;
}

// Valor válido do ajuste (dentro dos limites), ou o padrão.
export function normalizar(ajuste, valor) {
    if (ajuste.tipo === 'modelo') return ajuste.opcoes.includes(valor) ? valor : ajuste.padrao;
    const n = Number(valor);
    if (valor === null || valor === undefined || valor === '' || !Number.isFinite(n)) return ajuste.padrao;
    return Math.min(ajuste.max, Math.max(ajuste.min, Math.round(n)));
}

function lerJson(raw) {
    if (!raw) return {};
    try { const o = JSON.parse(raw); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (e) { return {}; }
}

// Chaves de crm_settings que precisam ser lidas.
export function chavesDosAjustes() {
    return [...new Set([IA_AJUSTES_CHAVE, ...IA_AJUSTES.filter(a => a.chave).map(a => a.chave)])];
}

// Map(chave -> valor cru) -> { id: valor }.
export function lerAjustes(porChave) {
    const get = (k) => lerJson(porChave instanceof Map ? porChave.get(k) : (porChave || {})[k]);
    const proprio = get(IA_AJUSTES_CHAVE);
    const out = {};
    for (const a of IA_AJUSTES) {
        const bruto = a.chave ? get(a.chave)[a.campo] : proprio[a.id];
        out[a.id] = normalizar(a, bruto);
    }
    return out;
}

// Map(chave -> valor cru) + mudanças { id: valor } -> [{ chave, valor }] a gravar,
// sem perder os outros campos das configs.
export function gravacoes(porChave, mudancas) {
    const get = (k) => lerJson(porChave instanceof Map ? porChave.get(k) : (porChave || {})[k]);
    const novos = new Map();
    const pegar = (k) => { if (!novos.has(k)) novos.set(k, get(k)); return novos.get(k); };
    for (const [id, valor] of Object.entries(mudancas || {})) {
        const a = ajustePorId(id);
        if (!a) continue;
        const v = normalizar(a, valor);
        if (a.chave) pegar(a.chave)[a.campo] = v;
        else pegar(IA_AJUSTES_CHAVE)[a.id] = v;
    }
    return [...novos.entries()].map(([chave, obj]) => ({ chave, valor: JSON.stringify(obj) }));
}
