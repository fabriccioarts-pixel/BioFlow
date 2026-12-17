import test from 'node:test';
import assert from 'node:assert/strict';
import { limparAcao, limparQuando, quandoParaData, validarSugestao, montarPromptSugestao, acaoAutomatica } from '../proxima-acao.js';
import { validarPerfil, ESQUEMA_RESPOSTA } from '../perfil-lead.js';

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

test('acaoAutomatica vira data no fuso de Brasilia', () => {
    const r = acaoAutomatica({ proxima_acao: ' Enviar valor do  laser ', proxima_quando: 'amanha_manha' }, { column_id: 'col-orcado' }, QUARTA_10H);
    assert.deepEqual(r, { acao: 'Enviar valor do laser', em: '2026-12-17T13:00:00.000Z' });
});

test('acaoAutomatica nao deixa acao em lead ganho ou descartado', () => {
    const p = { proxima_acao: 'Retomar', proxima_quando: 'em_3_dias' };
    assert.equal(acaoAutomatica(p, { column_id: 'col-ganho' }, QUARTA_10H).acao, '');
    assert.equal(acaoAutomatica(p, { column_id: 'col-perdido', tags: 'vip,descartado' }, QUARTA_10H).acao, '');
    assert.equal(acaoAutomatica({ proxima_acao: '' }, { column_id: 'col-entrada' }, QUARTA_10H).acao, '');
});

test('validarPerfil traz a proxima acao e zera em conversa encerrada', () => {
    const base = { interesse: 'Depilação a laser', duvidas: [], perguntas: [], resumo: 'x' };
    const a = validarPerfil({ ...base, situacao: 'achou_caro', proxima_acao: 'Contornar objeção de preço', proxima_quando: 'em_3_dias' });
    assert.equal(a.proxima_acao, 'Contornar objeção de preço');
    assert.equal(a.proxima_quando, 'em_3_dias');
    const b = validarPerfil({ ...base, situacao: 'pediu_parar', proxima_acao: 'Retomar', proxima_quando: 'xpto' });
    assert.equal(b.proxima_acao, '');
    assert.equal(b.proxima_quando, 'amanha_manha');
    assert.ok(ESQUEMA_RESPOSTA.required.includes('proxima_acao'));
});
