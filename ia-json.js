// ============================================================================
// LEITURA DE JSON DA IA + ESPERA DEPOIS DE ERRO (módulo puro, sem banco)
// Usado pelas rotinas que o /api/flow-tick chama a cada minuto. O detector de
// oportunidades ficou de 26/11 a 14/12/2026 chamando o Gemini 1x por minuto:
// a resposta em JSON era desfigurada antes da leitura ("[object Object]"), dava
// erro, e a rotina não registrava a tentativa (~R$ 30 por dia).
// ============================================================================

// Lê o array/objeto JSON do texto cru da IA (aceita ```json e texto em volta).
// Lança erro se não houver JSON válido: resposta cortada não é "nada encontrado".
export function lerJsonDaIa(raw, tipo = 'objeto') {
    const s = String(raw || '');
    const m = s.match(tipo === 'array' ? /\[[\s\S]*\]/ : /\{[\s\S]*\}/);
    if (!m) throw new Error('a IA não devolveu JSON');
    return JSON.parse(m[0]);
}

// Deslocamento (ms, <= 0) para gravar o last_run de uma tentativa, de modo que a
// próxima só aconteça daqui a `esperaHoras` (nunca mais que o intervalo normal).
export function recuoAposErro(intervaloHoras, esperaHoras = 1) {
    const intervalo = Math.max(0, Number(intervaloHoras) || 0);
    return -Math.max(0, intervalo - esperaHoras) * 3600000;
}
