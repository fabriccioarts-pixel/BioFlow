import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// chat-midia.js é script comum do navegador: roda num contexto isolado.
const ctx = { document: { addEventListener() {} } };
vm.runInNewContext(fs.readFileSync(new URL('../chat-midia.js', import.meta.url), 'utf8'), { globalThis: ctx, window: ctx, document: ctx.document });

test('lê um ou vários contatos; texto comum não é contato', () => {
    const um = ctx.lerContatosMsg('👤 [Contato: Fatima Santos Barreiras - +55 61 99999-0000]');
    assert.equal(um.length, 1);
    assert.equal(um[0].nome, 'Fatima Santos Barreiras');
    assert.equal(um[0].telefone, '+55 61 99999-0000');
    assert.equal(ctx.lerContatosMsg('👤 [Contato: Ana - 61988887777]\n👤 [Contato: Bia]').length, 2);
    assert.equal(ctx.lerContatosMsg('👤 [Contato: Ana]')[0].telefone, '');
    assert.equal(ctx.lerContatosMsg('Oi, tudo bem?'), null);
    assert.equal(ctx.lerContatosMsg('👤 [Contato: Ana]\nolha esse contato'), null);
});

test('telefone do contato vira só dígitos com 55', () => {
    assert.equal(ctx.telDoContato('+55 61 99999-0000'), '5561999990000');
    assert.equal(ctx.telDoContato('(61) 98888-7777'), '5561988887777');
    assert.equal(ctx.telDoContato(''), '');
});

test('cartão de contato tem os botões Conversar e Salvar contato', () => {
    const html = ctx.renderContatosCard([{ nome: "D'Ávila <b>", telefone: '+55 61 99999-0000' }]);
    assert.match(html, /Conversar/);
    assert.match(html, /Salvar contato/);
    assert.match(html, /waContatoConversar\('5561999990000'/);
    assert.doesNotMatch(html, /<b>/);
    // sem telefone: sem botões
    assert.doesNotMatch(ctx.renderContatosCard([{ nome: 'Ana', telefone: '' }]), /Conversar/);
});

test('data da mensagem em pt-BR', () => {
    const s = ctx.formatarDataMsg('2026-12-18 13:32:50');
    assert.match(s, /^18\/12\/2026 às \d{2}:32:50$/);
    assert.equal(ctx.formatarDataMsg(''), '');
});
