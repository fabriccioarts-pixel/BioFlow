// node --test test/disparo-lista.test.mjs  (nomes e telefones fictícios)
import test from 'node:test';
import assert from 'node:assert/strict';
import '../disparo-lista.js';
const { celularBR, lerListaDisparo, decodificarCsv } = globalThis.DisparoLista;

test('celular: aceita formatos comuns e recusa fixo, curto e estrangeiro', () => {
    for (const t of ['(61) 90000-0001', '5561900000001', '+55 61 90000-0001', '061900000001']) assert.equal(celularBR(t), '5561900000001', t);
    assert.equal(celularBR('6180000001'), '5561980000001');
    assert.equal(celularBR('(55) 90000-0001'), '5555900000001'); // DDD 55
    for (const t of ['', '(61) 3000-0001', '90000-0001', '123']) assert.equal(celularBR(t), '', t);
});

test('lê nome;telefone, tira repetidos e inválidos', () => {
    const r = lerListaDisparo('\uFEFFnome;telefone\r\nAna;5561900000001\r\nBia;(61) 90000-0002\r\nAna;61900000001\r\nSem;123\r\n;61900000003\r\n');
    assert.deepEqual(r.contatos.map(c => [c.nome, c.telefone]), [['Ana', '5561900000001'], ['Bia', '5561900000002']]);
    assert.equal(r.repetidos, 1);
    assert.equal(r.invalidos, 2);
});

test('prefere "Primeiro nome", aceita vírgula, aspas e arquivo sem cabeçalho', () => {
    assert.equal(lerListaDisparo('Nome completo,Primeiro nome,Celular\n"Silva, Ana",Ana,61900000001').contatos[0].nome, 'Ana');
    assert.equal(lerListaDisparo('"Silva, Ana",61900000001').contatos[0].nome, 'Silva, Ana');
    assert.equal(lerListaDisparo('61900000001;Ana').contatos[0].nome, 'Ana');
});

test('nome não carrega HTML para a tela', () => {
    assert.doesNotMatch(lerListaDisparo('nome;telefone\n<img src=x>Ana;61900000001').contatos[0].nome, /[<>]/);
});

test('erros legíveis', () => {
    assert.throws(() => lerListaDisparo(''), /vazio/);
    assert.throws(() => lerListaDisparo('nome;cidade\nAna;Brasília'), /telefone/);
    assert.throws(() => lerListaDisparo('nome;telefone\nAna;123'), /telefone|válido/);
    assert.throws(() => decodificarCsv(new Uint8Array([0x50, 0x4B, 3, 4]).buffer), /Excel/);
});

test('acentos em UTF-8 e no padrão antigo do Excel', () => {
    assert.equal(decodificarCsv(new TextEncoder().encode('José').buffer), 'José');
    assert.equal(decodificarCsv(new Uint8Array([0x4A, 0x6F, 0x73, 0xE9]).buffer), 'José');
});
