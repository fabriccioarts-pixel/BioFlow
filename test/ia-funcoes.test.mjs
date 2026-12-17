import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { IA_FUNCOES, funcaoPorId, estaLigada, comAtivo } from '../ia-funcoes.js';

test('lê o "ativo" da config da função, com padrão quando não tem', () => {
    const det = funcaoPorId('detector');
    assert.equal(estaLigada(det, null), true);
    assert.equal(estaLigada(det, '{"intervalo_horas":8}'), true);
    assert.equal(estaLigada(det, '{"ativo":false,"intervalo_horas":8}'), false);
    assert.equal(estaLigada(det, 'lixo'), true);
});

test('trocar o interruptor não apaga o resto da config', () => {
    const novo = JSON.parse(comAtivo('{"ativo":true,"intervalo_horas":8,"colunas":["a"]}', false));
    assert.deepEqual(novo, { ativo: false, intervalo_horas: 8, colunas: ['a'] });
    assert.deepEqual(JSON.parse(comAtivo(null, true)), { ativo: true });
});

test('ids únicos e funções conhecidas', () => {
    const ids = IA_FUNCOES.map(f => f.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(funcaoPorId('nada'), null);
});

test('cada chave é a mesma que a função já lê no servidor, e o resumo do dia respeita o interruptor', () => {
    const src = fs.readFileSync(new URL('../api-server.js', import.meta.url), 'utf8');
    for (const f of IA_FUNCOES) assert.ok(src.includes(`key = '${f.chave}'`), f.chave);
    assert.match(src, /if \(!\(await hojeIaLigada\(\)\)\) erroIa = 'desligado'/);
});
