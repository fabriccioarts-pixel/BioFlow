// node --test test/ia-retomada.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { retomadaDaConversa, marcarRetomadaNoHistorico, retomadaRule } from '../ia-retomada.js';

// Caso real (Socorro): objeção em 23/09, volta por anúncio em 15/12.
const socorro = [
    { direction: 'out', message: 'Você prefere vir aqui na unidade de Planaltina nesta quinta ou na sexta-feira?', timestamp: '2026-09-23 14:00:00' },
    { direction: 'in', message: 'Eu tenho compromisso essa semana deixa pra depois.', timestamp: '2026-09-23 15:10:00' },
    { direction: 'in', message: 'Olá! Vi o anúncio do Combo de Depilação a Laser e gostaria de saber mais!', timestamp: '2026-12-15 11:15:00' },
];

test('acha a pausa longa antes da mensagem nova', () => {
    const r = retomadaDaConversa(socorro);
    assert.equal(r.indice, 2);
    assert.equal(r.antes, '23/09');
    assert.equal(r.agora, '15/12');
    assert.ok(r.dias >= 80);
});

test('conversa corrida não conta como retomada', () => {
    assert.equal(retomadaDaConversa(socorro.slice(0, 2)), null);
    assert.equal(retomadaDaConversa([
        { direction: 'out', message: 'oi', timestamp: '2026-12-13 10:00:00' },
        { direction: 'in', message: 'oi', timestamp: '2026-12-15 10:00:00' },
    ]), null);
});

test('pausa seguida de mensagem da clínica (ex.: disparo) não conta; a resposta do paciente depois também não', () => {
    const rows = [
        { direction: 'in', message: 'deixa pra depois', timestamp: '2026-09-23 15:00:00' },
        { direction: 'out', message: 'Oi! Promoção...', timestamp: '2026-12-15 10:00:00' },
        { direction: 'in', message: 'quanto fica?', timestamp: '2026-12-15 10:05:00' },
    ];
    assert.equal(retomadaDaConversa(rows), null);
});

test('timestamp ilegível não quebra', () => {
    assert.equal(retomadaDaConversa([{ direction: 'out', timestamp: null }, { direction: 'in', timestamp: 'x' }]), null);
    assert.equal(retomadaDaConversa(null), null);
});

test('marca a pausa na mensagem nova sem criar turno', () => {
    const history = socorro.map(r => ({ role: r.direction === 'in' ? 'user' : 'model', parts: [{ text: r.message }] }));
    marcarRetomadaNoHistorico(history, retomadaDaConversa(socorro));
    assert.equal(history.length, 3);
    assert.match(history[2].parts[0].text, /15\/12.*voltou a escrever.*meses.*23\/09/);
    assert.match(history[2].parts[1].text, /Combo de Depilação/);
    assert.equal(history[1].parts.length, 1);
});

test('regra só aparece com retomada e proíbe responder à objeção antiga', () => {
    assert.equal(retomadaRule(null), '');
    const t = retomadaRule(retomadaDaConversa(socorro));
    assert.match(t, /CONVERSA RETOMADA/);
    assert.match(t, /deixa pra depois/);
    assert.match(t, /anúncio/);
});
