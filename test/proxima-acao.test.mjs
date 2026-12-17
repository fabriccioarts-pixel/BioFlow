import test from 'node:test';
import assert from 'node:assert/strict';
import { limparAcao, limparQuando, quandoParaData, validarSugestao, montarPromptSugestao } from '../proxima-acao.js';

// Quarta-feira, 16/12/2026 às 10:00 em Brasília (13:00 UTC).
const QUARTA_10H = new Date('2026-12-16T13:00:00Z');

test('limparAcao junta espaços e corta em 140', () => {
    assert.equal(limparAcao('  Enviar   orçamento\n do laser '), 'Enviar orçamento do laser');
    assert.equal(limparAcao('x'.repeat(200)).length, 140);
    assert.equal(limparAcao(null), '');
});

test('limparQuando aceita ISO e recusa lixo', () => {
    assert.equal(limparQuando('2026-12-17T10:00:00-03:00'), '2026-12-17T13:00:00.000Z');
    assert.equal(limparQuando(''), null);
    assert.equal(limparQuando('ontem'), null);
    assert.equal(limparQuando('1990-01-01T00:00:00Z'), null);
});

test('quandoParaData usa o relógio de Brasília', () => {
    assert.equal(quandoParaData('hoje_tarde', QUARTA_10H), '2026-12-16T18:00:00.000Z'); // 15h
    assert.equal(quandoParaData('amanha_manha', QUARTA_10H), '2026-12-17T13:00:00.000Z'); // qui 10h
    assert.equal(quandoParaData('agora', QUARTA_10H), '2026-12-16T13:15:00.000Z');
    assert.equal(quandoParaData('xpto', QUARTA_10H), null);
});

test('quandoParaData empurra fim de semana pra segunda 10h', () => {
    // Em 3 dias a partir de quarta = sábado -> segunda 21/12 às 10h.
    assert.equal(quandoParaData('em_3_dias', QUARTA_10H), '2026-12-21T13:00:00.000Z');
    // Sexta à noite, amanhã = sábado -> segunda.
    const sexta22h = new Date('2026-12-19T01:00:00Z');
    assert.equal(quandoParaData('amanha_manha', sexta22h), '2026-12-21T13:00:00.000Z');
});

test('hoje_tarde depois das 14h fica para daqui a 2h', () => {
    const quarta16h = new Date('2026-12-16T19:00:00Z');
    assert.equal(quandoParaData('hoje_tarde', quarta16h), '2026-12-16T21:00:00.000Z');
});

test('validarSugestao corrige "quando" desconhecido e exige ação', () => {
    const s = validarSugestao('{"acao":"Enviar valor do Laser Axilas","quando":"semana_que_vem","motivo":"Pediu preço"}', QUARTA_10H);
    assert.equal(s.acao, 'Enviar valor do Laser Axilas');
    assert.equal(s.quando, 'amanha_manha');
    assert.equal(s.em, '2026-12-17T13:00:00.000Z');
    assert.throws(() => validarSugestao({ acao: '  ' }));
});

test('prompt leva o resumo do perfil e a conversa', () => {
    const { usuario } = montarPromptSugestao({ lead: { nome: 'Ana', column_id: 'col-orcado' }, etapaNome: 'Valor apresentado', perfil: { resumo: 'Quer laser axilas', situacao: 'vai_pensar' }, conversa: 'Paciente: vou pensar', hoje: '16/12/2026' });
    assert.match(usuario, /Quer laser axilas/);
    assert.match(usuario, /Paciente: vou pensar/);
    assert.match(usuario, /Valor apresentado/);
});
