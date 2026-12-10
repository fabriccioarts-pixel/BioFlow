import test from 'node:test';
import assert from 'node:assert/strict';
import { decidirEsperaIa, horaBrasilia, ehNoite, horarioDaResposta, RITMO_IA_PADRAO } from '../ia-ritmo.js';

// 13h UTC = 10h em Brasília; 03h UTC = 0h; 01h UTC = 22h.
const dia = new Date('2026-12-10T13:00:00Z');
const meiaNoite = new Date('2026-12-10T03:00:00Z');
const dezNoite = new Date('2026-12-11T01:00:00Z');
const seteManha = new Date('2026-12-10T10:00:00Z');

test('hora de Brasília e noite', () => {
    assert.equal(horaBrasilia(dia), 10);
    assert.equal(horaBrasilia(meiaNoite), 0);
    assert.equal(ehNoite(dia), false);
    assert.equal(ehNoite(meiaNoite), true);
    assert.equal(ehNoite(dezNoite), true);
    assert.equal(ehNoite(seteManha), false); // 7h já é dia
});

test('de dia: no meio da conversa responde na hora', () => {
    assert.equal(decidirEsperaIa({ agora: dia, conversaEmAndamento: true, rand: () => 0 }), 0);
});

test('de dia: 1 em 4 primeiras respostas demora de 1 a 4 min', () => {
    assert.equal(decidirEsperaIa({ agora: dia, rand: () => 0.9 }), 0);
    const seq = [0.1, 0]; // sorteia "demora", depois o mínimo
    assert.equal(decidirEsperaIa({ agora: dia, rand: () => seq.shift() }), 60);
    const seq2 = [0.1, 1];
    assert.equal(decidirEsperaIa({ agora: dia, rand: () => seq2.shift() }), 240);
});

test('de noite: sempre espera, mais quando a conversa está começando', () => {
    assert.equal(decidirEsperaIa({ agora: meiaNoite, rand: () => 0 }), 180);
    assert.equal(decidirEsperaIa({ agora: meiaNoite, rand: () => 1 }), 600);
    assert.equal(decidirEsperaIa({ agora: meiaNoite, conversaEmAndamento: true, rand: () => 0 }), 60);
    assert.equal(decidirEsperaIa({ agora: meiaNoite, conversaEmAndamento: true, rand: () => 1 }), 180);
});

test('desligado: responde sempre na hora', () => {
    assert.equal(decidirEsperaIa({ agora: meiaNoite, cfg: { ...RITMO_IA_PADRAO, ativo: false } }), 0);
});

test('mensagens seguidas não empurram a resposta pra frente', () => {
    const agora = 1_000_000;
    assert.equal(horarioDaResposta(agora, 120), agora + 120_000);
    assert.equal(horarioDaResposta(agora, 300, agora + 60_000), agora + 60_000);   // mantém a já marcada
    assert.equal(horarioDaResposta(agora, 30, agora + 60_000), agora + 30_000);    // a nova é mais cedo
    assert.equal(horarioDaResposta(agora, 120, agora - 5_000), agora + 120_000);   // marcada já passou
});
