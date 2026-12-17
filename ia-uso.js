// CONSUMO DO GEMINI POR TIPO DE CHAMADA (17/12/2026). O Google mostra o total
// do projeto, mas não de onde vem (Nati, perfil, follow-up, resumo...). Cada
// chamada soma na tabela ia_uso (um registro por dia de Brasília e origem) o
// que a própria resposta do Gemini informa em usageMetadata.
// Módulo puro: test/ia-uso.test.mjs.

const num = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0);

// { entrada, cache, saida, pensando } de uma resposta (ou do último evento do
// streaming). entrada inclui os tokens do cache, como o Google conta.
export function lerUso(resposta) {
    const u = resposta && resposta.usageMetadata;
    if (!u) return null;
    return {
        entrada: num(u.promptTokenCount) + num(u.toolUsePromptTokenCount),
        cache: num(u.cachedContentTokenCount),
        saida: num(u.candidatesTokenCount),
        pensando: num(u.thoughtsTokenCount),
    };
}

// Dia em Brasília (UTC-3, sem horário de verão) no formato AAAA-MM-DD.
export function diaBrasilia(ms = Date.now()) {
    return new Date(ms - 3 * 3600000).toISOString().slice(0, 10);
}

export const ORIGEM_MAX = 40;
export function limparOrigem(o) {
    const s = String(o || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, ORIGEM_MAX);
    return s || 'outro';
}

export const SQL_CRIAR_IA_USO = `CREATE TABLE IF NOT EXISTS ia_uso (
    dia TEXT NOT NULL, origem TEXT NOT NULL,
    chamadas INTEGER DEFAULT 0, entrada INTEGER DEFAULT 0, cache INTEGER DEFAULT 0,
    saida INTEGER DEFAULT 0, pensando INTEGER DEFAULT 0,
    PRIMARY KEY (dia, origem)
)`;

export const SQL_SOMAR_IA_USO = `INSERT INTO ia_uso (dia, origem, chamadas, entrada, cache, saida, pensando)
    VALUES (?, ?, 1, ?, ?, ?, ?)
    ON CONFLICT(dia, origem) DO UPDATE SET
        chamadas = chamadas + 1, entrada = entrada + excluded.entrada, cache = cache + excluded.cache,
        saida = saida + excluded.saida, pensando = pensando + excluded.pensando`;

// Parâmetros do SQL_SOMAR_IA_USO, ou null quando a resposta não trouxe uso.
export function paramsDoUso(origem, resposta, agoraMs = Date.now()) {
    const u = lerUso(resposta);
    if (!u) return null;
    return [diaBrasilia(agoraMs), limparOrigem(origem), u.entrada, u.cache, u.saida, u.pensando];
}

// Linhas da tabela -> resumo por origem (mais cara primeiro) e total, com a
// parte da entrada que veio do cache (o Google cobra menos por ela).
export function resumirUso(linhas) {
    const por = new Map();
    const total = { origem: 'total', chamadas: 0, entrada: 0, cache: 0, saida: 0, pensando: 0 };
    for (const l of Array.isArray(linhas) ? linhas : []) {
        const o = limparOrigem(l.origem);
        const a = por.get(o) || { origem: o, chamadas: 0, entrada: 0, cache: 0, saida: 0, pensando: 0 };
        for (const k of ['chamadas', 'entrada', 'cache', 'saida', 'pensando']) { a[k] += num(l[k]); total[k] += num(l[k]); }
        por.set(o, a);
    }
    const comTaxas = (a) => ({
        ...a,
        entrada_por_chamada: a.chamadas ? Math.round(a.entrada / a.chamadas) : 0,
        pct_cache: a.entrada ? Math.round((a.cache / a.entrada) * 100) : 0,
        pct_da_entrada: total.entrada ? Math.round((a.entrada / total.entrada) * 100) : 0,
    });
    return {
        origens: [...por.values()].sort((a, b) => b.entrada - a.entrada).map(comTaxas),
        total: comTaxas(total),
    };
}
