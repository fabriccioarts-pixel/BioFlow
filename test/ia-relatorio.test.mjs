// node --test test/ia-relatorio.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { iaRelClassificar, iaRelTexto, iaRelTs } from '../ia-relatorio.js';

const AGORA = iaRelTs('2026-12-08 15:00:00');
const m = (direction, sent_by, message, timestamp) => ({ direction, sent_by, message, timestamp });

test('equipe entrou no meio sem a IA passar: assumiu, com contexto', () => {
    const msgs = [
        m('in', null, 'Oi, quanto custa o laser?', '2026-12-08 10:00:00'),
        m('out', 'ia', 'Oi! O laser CO2 é...', '2026-12-08 10:00:20'),
        m('in', null, 'Quantas sessões precisa?', '2026-12-08 10:05:00'),
        m('out', 'ia', 'Depende da avaliação.', '2026-12-08 10:05:20'),
        m('out', 'admin', 'Geralmente são 3 sessões!', '2026-12-08 10:20:00'),
        m('out', 'admin', 'Quer agendar?', '2026-12-08 10:20:10'),
        m('out', 'geral', 'Outra atendente', '2026-12-08 10:30:00'),
    ];
    const r = iaRelClassificar(msgs, null, AGORA);
    assert.equal(r.tipo, 'assumiu');
    assert.equal(r.atendente, 'admin');
    assert.deepEqual(r.paciente.map(p => p.texto), ['Oi, quanto custa o laser?', 'Quantas sessões precisa?']);
    assert.equal(r.ia.texto, 'Depende da avaliação.');
    assert.deepEqual(r.humano.map(h => h.texto), ['Geralmente são 3 sessões!', 'Quer agendar?']);
});

test('IA qualificou antes da equipe entrar: passou', () => {
    const msgs = [
        m('in', null, 'Quero agendar', '2026-12-08 10:00:00'),
        m('out', 'ia', 'Vou passar pra equipe confirmar o horário', '2026-12-08 10:00:20'),
        m('out', 'admin', 'Oi! Tenho quinta às 14h', '2026-12-08 10:10:00'),
    ];
    assert.equal(iaRelClassificar(msgs, iaRelTs('2026-12-08 10:00:21'), AGORA).tipo, 'passou');
});

test('follow-up, programada e lembrete não contam como equipe', () => {
    const msgs = [
        m('in', null, 'Oi', '2026-12-05 10:00:00'),
        m('out', 'ia', 'Oi! Como posso ajudar?', '2026-12-05 10:00:20'),
        m('out', 'followup', 'Viu minha mensagem?', '2026-12-05 13:00:00'),
        m('out', 'lembrete', 'Lembrete', '2026-12-06 13:00:00'),
    ];
    assert.equal(iaRelClassificar(msgs, null, AGORA).tipo, 'sumiu');
});

test('paciente falou por último há mais de 30 min: sem_resposta', () => {
    const msgs = [
        m('out', 'ia', 'Prefere manhã ou tarde?', '2026-12-08 13:00:00'),
        m('in', null, 'Tarde', '2026-12-08 13:10:00'),
    ];
    const r = iaRelClassificar(msgs, iaRelTs('2026-12-08 13:00:01'), AGORA);
    assert.equal(r.tipo, 'sem_resposta');
    assert.equal(r.ia_passou, true);
});

test('conversa recente fica em andamento; sem mensagem da IA não entra', () => {
    assert.equal(iaRelClassificar([
        m('out', 'ia', 'Oi!', '2026-12-08 14:50:00'),
        m('in', null, 'Oi', '2026-12-08 14:55:00'),
    ], null, AGORA).tipo, 'andamento');
    assert.equal(iaRelClassificar([m('in', null, 'Oi', '2026-12-08 10:00:00')], null, AGORA), null);
    assert.equal(iaRelClassificar([], null, AGORA), null);
});

test('texto: mídia vira "(mídia)", espaços somem e corta em 400', () => {
    assert.equal(iaRelTexto('[FILE:image/jpeg]abc123  olha  isso'), '(mídia) olha isso');
    assert.equal(iaRelTexto('x'.repeat(500)).length, 400);
    assert.equal(iaRelTexto(null), '');
});
