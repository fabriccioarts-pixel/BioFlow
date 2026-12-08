import test from 'node:test';
import assert from 'node:assert/strict';
import { motivoIgnorarEsperando, separarEsperando } from '../conversas-esperando.js';

test('ruído sai da conta', () => {
    assert.equal(motivoIgnorarEsperando('[Reagiu com: 👍]'), 'reacao');
    assert.equal(motivoIgnorarEsperando('Obrigada'), 'agradecimento');
    assert.equal(motivoIgnorarEsperando('Muito obrigada viu 🙏'), 'agradecimento');
    assert.equal(motivoIgnorarEsperando('ok!'), 'agradecimento');
    assert.equal(motivoIgnorarEsperando('🙏🏻❤️'), 'agradecimento');
    assert.equal(motivoIgnorarEsperando('Helios servicos  agradece ao seu contato , rastreio , cotações'), 'automatica');
    assert.equal(motivoIgnorarEsperando('👋 Olá! Seja bem-vindo(a) à ✨️PSS Imóvei DF. Aqui é Patrícia'), 'automatica');
    assert.equal(motivoIgnorarEsperando('Parar de receber mensagens'), 'pediu_parar');
    assert.equal(motivoIgnorarEsperando('qualquer coisa', { optOut: true }), 'pediu_parar');
});

test('mensagem de verdade conta', () => {
    assert.equal(motivoIgnorarEsperando('Olá então eu gostaria de melhorar a flacidez de pele do meu rosto'), null);
    assert.equal(motivoIgnorarEsperando('Na semana fica complicado pra mim ir'), null);
    assert.equal(motivoIgnorarEsperando('Obrigada! E quanto fica o botox?'), null);
    assert.equal(motivoIgnorarEsperando('[Mensagem do tipo: unsupported]'), null);
    assert.equal(motivoIgnorarEsperando(null), null); // sem a mensagem: conta, por segurança
});

test('separa de hoje e de dias anteriores', () => {
    const diaDe = (ts) => ts.slice(0, 10);
    const r = separarEsperando([
        { nome: 'A', last_msg_at: '2026-12-08 10:00:00', ultima: 'quanto custa?' },
        { nome: 'B', last_msg_at: '2026-12-04 10:00:00', ultima: 'quero marcar' },
        { nome: 'C', last_msg_at: '2026-12-04 11:00:00', ultima: '[Reagiu com: ❤️]' },
        { nome: 'D', last_msg_at: '2026-12-03 11:00:00', ultima: 'oi', campaign_opt_out: 1 }
    ], '2026-12-08', diaDe);
    assert.deepEqual(r.deHoje.map(x => x.nome), ['A']);
    assert.deepEqual(r.anteriores.map(x => x.nome), ['B']);
    assert.equal(r.totalIgnoradas, 2);
    assert.deepEqual(r.ignoradas, { reacao: 1, pediu_parar: 1 });
});
