import test from 'node:test';
import assert from 'node:assert/strict';
import { assuntosDoItem, buscar, ehSuplemento, lerFoto, limparFicha, prepararItem } from '../suplementos-busca.js';

const nomes = ['Acalentus + Triptofano 90 cap.', 'FLORANEW INTESTINO', 'Magnésio + Inositol', 'Vitamina B12', 'Vitamina D3 2000ui', 'Zinco 60 capsulas.', 'Forever Arctic-Sea', 'PSYLLIUM', 'VINAGRE DE MAÇÃ ORGÂNICO', 'Maca Power'];
const itens = nomes.map(nome => prepararItem({ nome, valor: 10 }));
const achar = (q, a) => buscar(itens, q, a).map(i => i.nome);

test('separa suplemento de procedimento, cosmético e injetável', () => {
    for (const n of nomes) assert.equal(ehSuplemento(n), true, n);
    for (const n of ['Botox Testa', 'Vitamina C Injetável', 'VITAMINA D3 INEJTÁVEL', 'Aloe Sunscreen', 'ALOE ACTIVADOR (Aloe Vera Destilado em gota).', 'Aloe Vera Gelly', 'Cápsula Vazia 60', 'Tirzepatida 2,5mg', 'Análise Quântica - Diagnose', 'DETOX HEPÁTICO FASE 1 E FASE 2 IM']) assert.equal(ehSuplemento(n), false, n);
    assert.equal(ehSuplemento('Botox Testa', { mostrar: 1 }), true);
    assert.equal(ehSuplemento('PSYLLIUM', { mostrar: 0 }), false);
});

test('busca por nome, sintoma, frase e com erro de digitação', () => {
    assert.deepEqual(achar('dormir'), ['Acalentus + Triptofano 90 cap.']);
    assert.equal(achar('suplemento bom para o intestino')[0], 'FLORANEW INTESTINO');
    assert.deepEqual(achar('magnezio'), ['Magnésio + Inositol']);
    assert.deepEqual(achar('psilium'), ['PSYLLIUM']);
    assert.deepEqual(achar('ômega'), ['Forever Arctic-Sea']);
    assert.equal(achar('vitamina d')[0], 'Vitamina D3 2000ui');
    assert.deepEqual(achar('geladeira'), []);
    assert.deepEqual(achar('', 'energia').sort(), ['Maca Power', 'Vitamina B12']);
});

test('a ficha entra na busca e manda nos assuntos', () => {
    const i = [prepararItem({ nome: 'Turiita', ficha: { indicacao: 'Apoio para enxaqueca', assuntos: 'dor' } })];
    assert.equal(buscar(i, 'enxaqueca').length, 1);
    assert.deepEqual(assuntosDoItem('PSYLLIUM', { assuntos: 'peso,inventado' }), ['peso']);
    const f = limparFicha({ indicacao: 'x'.repeat(5000), assuntos: ['sono', 'hack'], mostrar: 7, outro: 1 });
    assert.deepEqual([f.indicacao.length, f.assuntos, f.mostrar, 'outro' in f], [1000, 'sono', null, false]);
});

test('foto: só imagem comum e de tamanho razoável', () => {
    assert.deepEqual(lerFoto('data:image/jpeg;base64,QUJD'), { mime: 'image/jpeg', base64: 'QUJD' });
    for (const d of ['', null, 'data:image/svg+xml;base64,QUJD', 'data:text/html;base64,QUJD', 'https://x.com/a.jpg', 'data:image/png;base64,"><script>']) assert.ok(lerFoto(d).erro, String(d));
    assert.ok(lerFoto('data:image/png;base64,' + 'A'.repeat(900 * 1024)).erro);
});
