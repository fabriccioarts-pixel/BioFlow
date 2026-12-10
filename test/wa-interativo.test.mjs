import test from 'node:test';
import assert from 'node:assert/strict';
import { validarEnquete, montarPedidoEnquete, textoEnqueteHistorico, validarEvento, montarPedidoEvento, textoEventoHistorico, linkGoogleAgenda } from '../wa-interativo.js';

test('enquete com até 3 opções vira botões', () => {
    const p = montarPedidoEnquete('5561999990000', { pergunta: 'Qual período?', opcoes: ['Manhã', ' Tarde ', '', 'manhã'] });
    assert.equal(p.type, 'interactive');
    assert.equal(p.interactive.type, 'button');
    assert.deepEqual(p.interactive.action.buttons.map(b => b.reply.title), ['Manhã', 'Tarde']);
});

test('enquete com 4 a 10 opções vira lista', () => {
    const p = montarPedidoEnquete('5561999990000', { pergunta: 'Qual?', opcoes: ['A', 'B', 'C', 'D'] });
    assert.equal(p.interactive.type, 'list');
    assert.equal(p.interactive.action.button, 'Ver opções');
    assert.equal(p.interactive.action.sections[0].rows.length, 4);
});

test('enquete recusa menos de 2, mais de 10 e opção longa demais', () => {
    assert.throws(() => validarEnquete({ pergunta: 'x', opcoes: ['A'] }), /pelo menos 2/);
    assert.throws(() => validarEnquete({ pergunta: 'x', opcoes: Array.from({ length: 11 }, (_, i) => 'op' + i) }), /máximo 10/);
    assert.throws(() => validarEnquete({ pergunta: 'x', opcoes: ['Uma opção bem comprida demais', 'B'] }), /20 caracteres/);
    assert.throws(() => validarEnquete({ pergunta: ' ', opcoes: ['A', 'B'] }), /pergunta/);
});

test('histórico da enquete', () => {
    assert.equal(textoEnqueteHistorico({ pergunta: 'Qual?', opcoes: ['A', 'B'] }), '📊 _Enquete_\nQual?\n• A\n• B');
});

test('evento: dia da semana, link da agenda com fuso de Brasília e duração', () => {
    const e = validarEvento({ titulo: 'Aplicação ADEK', data: '2026-12-12', hora: '23:40', duracao: 30, unidade: 'taguatinga' });
    assert.equal(e.diaSemana, 'sábado');
    const u = new URL(linkGoogleAgenda(e));
    assert.equal(u.searchParams.get('dates'), '20261212T234000/20261213T001000');
    assert.equal(u.searchParams.get('ctz'), 'America/Sao_Paulo');
    assert.match(u.searchParams.get('location'), /QNE 1/);
});

test('evento vira cartão com botão Adicionar à agenda', () => {
    const p = montarPedidoEvento('5561999990000', { titulo: 'Consulta', data: '2026-12-15', hora: '14:30', duracao: 40, unidade: 'planaltina' });
    assert.equal(p.interactive.type, 'cta_url');
    assert.equal(p.interactive.action.parameters.display_text, 'Adicionar à agenda');
    assert.match(p.interactive.body.text, /Terça, 15\/12\/2026/);
    assert.match(p.interactive.body.text, /Como chegar: https:\/\/www\.google\.com\/maps/);
    assert.ok(p.interactive.header.text.length <= 60);
});

test('evento recusa data e hora inválidas', () => {
    assert.throws(() => validarEvento({ titulo: 'X', data: '2026-02-30', hora: '10:00' }), /Data inválida/);
    assert.throws(() => validarEvento({ titulo: 'X', data: '2026-02-10', hora: '' }), /horário/);
    assert.throws(() => validarEvento({ titulo: '', data: '2026-02-10', hora: '10:00' }), /nome/);
});

test('histórico do evento', () => {
    const t = textoEventoHistorico({ titulo: 'Consulta', data: '2026-12-15', hora: '09:05', duracao: 30, unidade: 'taguatinga', observacao: 'Venha em jejum' });
    assert.match(t, /^📅 _Evento_\nTítulo: Consulta\nData: terça, 15\/12\/2026\nHorário: 09:05 \(30 min\)\nLocal: Natuclinic Taguatinga\nEndereço: QNE 1/);
    assert.match(t, /\nObs: Venha em jejum\nAgenda: https:\/\/calendar\.google\.com/);
});
