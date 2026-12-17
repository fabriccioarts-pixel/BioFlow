import test from 'node:test';
import assert from 'node:assert/strict';
import { lerUso, diaBrasilia, limparOrigem, paramsDoUso, resumirUso } from '../ia-uso.js';

test('lê o usageMetadata do Gemini', () => {
    const r = { usageMetadata: { promptTokenCount: 15000, cachedContentTokenCount: 12000, candidatesTokenCount: 300, thoughtsTokenCount: 800, totalTokenCount: 16100 } };
    assert.deepEqual(lerUso(r), { entrada: 15000, cache: 12000, saida: 300, pensando: 800 });
    assert.deepEqual(lerUso({ usageMetadata: { promptTokenCount: 10 } }), { entrada: 10, cache: 0, saida: 0, pensando: 0 });
    assert.equal(lerUso({}), null);
    assert.equal(lerUso(null), null);
});

test('dia de Brasília vira à meia-noite de lá, não UTC', () => {
    assert.equal(diaBrasilia(Date.parse('2026-12-18T02:30:00Z')), '2026-12-17'); // 23:30 em Brasília
    assert.equal(diaBrasilia(Date.parse('2026-12-18T03:00:00Z')), '2026-12-18');
});

test('origem limpa e curta', () => {
    assert.equal(limparOrigem('Nati'), 'nati');
    assert.equal(limparOrigem('follow up/checagem'), 'follow-up-checagem');
    assert.equal(limparOrigem(''), 'outro');
});

test('parâmetros do SQL', () => {
    const p = paramsDoUso('perfil', { usageMetadata: { promptTokenCount: 5000, candidatesTokenCount: 200 } }, Date.parse('2026-12-17T15:00:00Z'));
    assert.deepEqual(p, ['2026-12-17', 'perfil', 5000, 0, 200, 0]);
    assert.equal(paramsDoUso('perfil', {}), null);
});

test('resumo por origem, com parte do cache e fatia da entrada', () => {
    const r = resumirUso([
        { origem: 'nati', chamadas: 10, entrada: 160000, cache: 120000, saida: 3000, pensando: 5000 },
        { origem: 'nati', chamadas: 10, entrada: 160000, cache: 0, saida: 3000, pensando: 5000 },
        { origem: 'perfil', chamadas: 40, entrada: 80000, cache: 0, saida: 8000, pensando: 0 },
    ]);
    assert.equal(r.origens[0].origem, 'nati');
    assert.equal(r.origens[0].chamadas, 20);
    assert.equal(r.origens[0].entrada_por_chamada, 16000);
    assert.equal(r.origens[0].pct_cache, 38);
    assert.equal(r.origens[0].pct_da_entrada, 80);
    assert.equal(r.total.entrada, 400000);
    assert.equal(r.origens[1].pct_da_entrada, 20);
});
