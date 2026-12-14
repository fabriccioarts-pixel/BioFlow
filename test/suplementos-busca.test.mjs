import test from 'node:test';
import assert from 'node:assert/strict';
import { assuntosDoItem, buscar, ehSuplemento, faixas, iconeDoItem, lerFoto, limparFicha, nomeVitrine, prepararItem, sugerir, textoDaLista, totalDaLista } from '../suplementos-busca.js';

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

test('nome curto para a vitrine', () => {
    assert.deepEqual(nomeVitrine('ARGI + (L-arginina e vitaminas) em pó.'), { titulo: 'Argi +', detalhe: 'L-arginina e vitaminas em pó', inteiro: 'Argi +' });
    assert.equal(nomeVitrine('CHOCOCALM EM PÓ COM TRIPTOFANO').titulo, 'Chococalm em Pó com Triptofano');
    assert.equal(nomeVitrine('SPIRULINA COM VITAMINA E 60 CAPS').titulo, 'Spirulina com Vitamina E 60 Caps');
    assert.equal(nomeVitrine('Vitamina B12 Gotas').titulo, 'Vitamina B12 Gotas');
    assert.equal(nomeVitrine('4Life- Transfer Factor- Adulto').titulo, '4Life- Transfer Factor- Adulto');
    assert.deepEqual([nomeVitrine('Fab Energético - Unidade').titulo, nomeVitrine('Fab Energético - Unidade').inteiro], ['Fab Energético', 'Fab Energético - Unidade']);
});

test('faixas não repetem produto e põem quem tem foto na frente', () => {
    const l = ['Propomune', 'Imunidade Plus', 'Nanopropolis Verde', 'Zinco 60 capsulas.', 'Vitamina B1', 'Vitamina B2', 'Vitamina B3'].map(nome => prepararItem({ nome }));
    const f = faixas(l, i => i.nome === 'Nanopropolis Verde'), nomesF = f.flatMap(x => x.itens.map(i => i.nome));
    assert.equal(f[0].itens[0].nome, 'Nanopropolis Verde');
    assert.equal(new Set(nomesF).size, nomesF.length);
    assert.deepEqual(f.map(x => x.id), ['imunidade', 'vitaminas']);
});

test('sugestões ao digitar', () => {
    const s = sugerir(itens, 'dorm');
    assert.deepEqual([s.assuntos.map(a => a.id), s.produtos.length], [['sono'], 1]);
    assert.deepEqual(sugerir(itens, 'd'), { assuntos: [], produtos: [] });
});

test('lista do paciente: soma e texto para o WhatsApp', () => {
    const l = [{ item: { nome: 'Propomune', valor: 60.1 }, qtd: 3 }, { item: { nome: 'PSYLLIUM', valor: 45 }, qtd: 1 }];
    assert.equal(totalDaLista(l), 225.3);
    assert.equal(textoDaLista(l), '*Suplementos*\n\n• Propomune (3 unidades): R$ 180,30\n• Psyllium: R$ 45,00\n\n*Total: R$ 225,30*');
    assert.match(textoDaLista([...l, { item: { nome: 'Kenyan', valor: null }, qtd: 1 }]), /Kenyan: valor a consultar\n\n\*Total dos itens com valor: R\$ 225,30\*/);
});

test('sugestão de assunto não confunde dor com dormir; ícone vem da forma do produto', () => {
    const l = ['Curcum Alivia', 'Sonapass 30ML'].map(nome => prepararItem({ nome }));
    assert.deepEqual(sugerir(l, 'dor').assuntos.map(a => a.id), ['dor']);
    assert.deepEqual(['Vitamina B12 Gotas', 'Maca Peruana em pó 120g', 'Zinco 60 capsulas.', 'Curcum Alivia'].map(nome => iconeDoItem(prepararItem({ nome }))), ['fa-bottle-droplet', 'fa-jar', 'fa-capsules', 'fa-hand-holding-medical']);
});

test('busca não lê o campo Cuidados: "pressão alta" não traz o que a pessoa deve evitar', () => {
    const l = [prepararItem({ nome: 'Fab Energético', ficha: { indicacao: 'Bebida energética', cuidados: 'Evitar em quem tem pressão alta' } })];
    assert.equal(buscar(l, 'pressao alta').length, 0);
    assert.equal(buscar(l, 'bebida').length, 1);
});
