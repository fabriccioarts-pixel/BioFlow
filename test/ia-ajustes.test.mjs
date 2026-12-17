import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { IA_AJUSTES, ajustePorId, normalizar, lerAjustes, gravacoes, chavesDosAjustes, IA_AJUSTES_CHAVE } from '../ia-ajustes.js';

test('valores ficam dentro dos limites; vazio ou lixo vira o padrão', () => {
    const h = ajustePorId('nati_historico');
    assert.equal(normalizar(h, 30), 30);
    assert.equal(normalizar(h, 500), 60);
    assert.equal(normalizar(h, 1), 8);
    assert.equal(normalizar(h, ''), 20);
    assert.equal(normalizar(h, 'abc'), 20);
    assert.equal(normalizar(h, 12.6), 13);
    const m = ajustePorId('modelo_fundo');
    assert.equal(normalizar(m, 'gemini-3.6-flash'), 'gemini-3.6-flash');
    assert.equal(normalizar(m, 'gpt'), 'gemini-3.5-flash-lite');
});

test('sem nada gravado, tudo no padrão (os mesmos valores de antes do painel)', () => {
    const a = lerAjustes(new Map());
    assert.deepEqual(a, { nati_historico: 20, nati_imagens: 2, nati_audios: 1, perfil_reler_horas: 4, perfil_lote: 12, insights_horas: 6, detector_horas: 8, modelo_fundo: 'gemini-3.5-flash-lite' });
});

test('intervalos do detector e dos insights vêm da config deles', () => {
    const a = lerAjustes(new Map([['opps_config', '{"ativo":false,"intervalo_horas":12}'], [IA_AJUSTES_CHAVE, '{"nati_historico":30}']]));
    assert.equal(a.detector_horas, 12);
    assert.equal(a.nati_historico, 30);
});

test('gravar não apaga o resto das configs e separa por chave', () => {
    const atual = new Map([['opps_config', '{"ativo":false,"intervalo_horas":12,"colunas":["x"]}'], [IA_AJUSTES_CHAVE, '{"nati_imagens":1}']]);
    const g = gravacoes(atual, { detector_horas: 24, nati_historico: 999, inventado: 3 });
    const por = Object.fromEntries(g.map(x => [x.chave, JSON.parse(x.valor)]));
    assert.deepEqual(por.opps_config, { ativo: false, intervalo_horas: 24, colunas: ['x'] });
    assert.deepEqual(por[IA_AJUSTES_CHAVE], { nati_imagens: 1, nati_historico: 60 });
    assert.equal(g.length, 2);
});

test('ids únicos e chaves que o servidor já usa', () => {
    const ids = IA_AJUSTES.map(a => a.id);
    assert.equal(new Set(ids).size, ids.length);
    const src = fs.readFileSync(new URL('../api-server.js', import.meta.url), 'utf8');
    for (const k of chavesDosAjustes().filter(k => k !== IA_AJUSTES_CHAVE)) assert.ok(src.includes(`key = '${k}'`), k);
});
