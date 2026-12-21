import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ctx = {};
vm.runInNewContext(fs.readFileSync(new URL('../funil-indicadores.js', import.meta.url), 'utf8'), { globalThis: ctx, window: ctx, document: {} });
const { calcularIndicadores, filtroDoIndicador, semanaDe, contarAgendados, tempoMin, moeda, diasSemConversa } = ctx.FUNIL_INDICADORES;

const agora = Date.parse('2026-12-21T15:00:00Z');
const valores = { a: 500, b: 0, c: 1200, d: 800, e: 300 };
const valorDe = (l) => valores[l.id] || 0;
const esperas = { a: { min: 30 }, c: { min: 300 } };
const esperaDe = (l) => esperas[l.id] || null;
const leads = [
    { id: 'a', column: 'col-orcado', last_msg_at: '2026-12-21 14:00:00' },         // ativo, com valor
    { id: 'b', column: 'col-negociando', last_msg_at: '2026-12-15 10:00:00' },     // parado 6 dias
    { id: 'c', column: 'col-negociando', last_msg_at: '2026-12-18 14:00:00' },     // parado 3 dias
    { id: 'd', column: 'col-ganho', last_msg_at: '2026-12-01 10:00:00' },          // fechado: não conta valor
    { id: 'e', column: 'col-contatado', created_at: '2026-12-01 10:00:00' }        // parado, mas fora de negociação
];

test('indicadores: esperando, parados e valor em negociação', () => {
    const k = calcularIndicadores(leads, { agora, valorDe, esperaDe });
    assert.equal(k.esperando, 2);
    assert.equal(k.esperaMaiorMin, 300);
    assert.equal(k.parados, 2);              // b e c; e está em Em conversa
    assert.equal(k.valor, 500 + 1200 + 300); // d é Ganho
    assert.equal(k.comValor, 3);
});

test('clicar no indicador filtra os mesmos leads que ele conta', () => {
    const ids = (chave) => leads.filter(filtroDoIndicador(chave, { agora, valorDe, esperaDe })).map(l => l.id);
    assert.deepEqual(ids('esperando'), ['a', 'c']);
    assert.deepEqual(ids('parados'), ['b', 'c']);
    assert.deepEqual(ids('valor'), ['a', 'c', 'e']);
    assert.equal(filtroDoIndicador('agendados', {}), null);
});

test('dias sem conversa usa a última mensagem ou a entrada', () => {
    assert.equal(diasSemConversa({ last_msg_at: '2026-12-18 14:00:00' }, agora), 3);
    assert.equal(diasSemConversa({ created_at: '2026-12-21T14:00:00Z' }, agora), 0);
    assert.equal(diasSemConversa({}, agora), null);
});

test('semana de segunda a domingo', () => {
    assert.deepEqual({ ...semanaDe('2026-12-21') }, { de: '2026-12-21', ate: '2026-12-27' }); // segunda
    assert.deepEqual({ ...semanaDe('2026-12-27') }, { de: '2026-12-21', ate: '2026-12-27' }); // domingo
    assert.deepEqual({ ...semanaDe('2026-12-31') }, { de: '2026-12-28', ate: '2027-01-03' }); // virada do ano
});

test('agendados: tira cancelado e remarcado, separa os de hoje', () => {
    const itens = [
        { data: '2026-12-21', status: 'scheduled' }, { data: '2026-12-21', status: 'canceled' },
        { data: '2026-12-22', status: 'confirmed' }, { data: '2026-12-23', status: 'rescheduled' },
        { data: '2026-12-21', status: 'done' }
    ];
    assert.deepEqual({ ...contarAgendados(itens, '2026-12-21') }, { semana: 3, hoje: 2 });
    assert.deepEqual({ ...contarAgendados(undefined, '2026-12-21') }, { semana: 0, hoje: 0 });
});

test('textos curtos de tempo e dinheiro', () => {
    assert.equal(tempoMin(12), '12 min');
    assert.equal(tempoMin(150), '2 h');
    assert.equal(tempoMin(1500), '1 dia');
    assert.equal(tempoMin(4400), '3 dias');
    assert.equal(moeda(157000), 'R$ 157 mil');
    assert.equal(moeda(2400000), 'R$ 2,4 mi');
    assert.match(moeda(1800), /R\$\s?1\.800/);
});
