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

test('onda do áudio segue o volume: silêncio baixo, fala alta', () => {
    const amostras = new Float32Array(4000);
    for (let i = 2000; i < 3000; i++) amostras[i] = Math.sin(i) * 0.8;   // só o 3º quarto tem som
    const h = [...ctx.alturasDoAudio(amostras, 4)];
    assert.equal(h.length, 4);
    assert.equal(h[0], 12);
    assert.equal(h[2], 100);
    assert.ok(h.every(v => v >= 12 && v <= 100));
    assert.deepEqual([...ctx.alturasDoAudio(new Float32Array(100), 3)], [12, 12, 12]);
    assert.deepEqual([...ctx.alturasDoAudio([], 5)], []);
});

test('evento "assumiu a conversa": nome, hora e ordem', () => {
    const html = ctx.waEventoHTML({ id: 1, tipo: 'assumiu', usuario: 'ana', criado_em: '2026-12-18 17:02:00' }, 'Ana <Paula>');
    assert.match(html, /Ana &lt;Paula&gt;<\/strong> assumiu a conversa/);
    assert.match(html, /· \d{2}:02/);
    assert.match(ctx.waEventoHTML({ id: 2, tipo: 'ia', usuario: 'ana', criado_em: '2026-12-18 17:05:00' }, 'Ana'), /devolveu a conversa para a IA/);
    assert.equal(ctx.waEventoHTML({ id: 3, tipo: 'outro' }), '');
    assert.equal(ctx.waTsChat('2026-12-18T17:02:00.000Z'), ctx.waTsChat('2026-12-18 17:02:00'));
    ctx.waGuardarEventos([{ id: 9, tipo: 'ia', criado_em: '2026-12-18 18:00:00' }, { id: 8, tipo: 'assumiu', criado_em: '2026-12-18 17:00:00' }], false);
    assert.deepEqual([...ctx.waEventosOrdenados()].map(e => e.id), [8, 9]);
    ctx.waGuardarEventos([], false);
    assert.equal(ctx.waEventosOrdenados().length, 0);
});
