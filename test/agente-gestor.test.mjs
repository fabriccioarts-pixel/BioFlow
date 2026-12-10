import test from 'node:test';
import assert from 'node:assert/strict';
import { limparFiltros, leadPassaFiltro, descreverFiltros, validarTemplate, componentesDoTemplate, parseTags } from '../agente-gestor.js';

const agora = Date.parse('2026-12-09T12:00:00Z');
const lead = (o) => ({ id: '1', nome: 'Maria', column_id: 'col-contatado', origem: 'Site', owner_id: null, tags: 'sem-resposta', created_at: '2026-10-01 10:00:00', last_msg_at: '2026-11-01 10:00:00', last_msg_direction: 'out', campaign_opt_out: 0, notas: 'quer botox', orcamento: '', ...o });

test('limparFiltros descarta o que não existe', () => {
    assert.deepEqual(limparFiltros({ etapa: 'col-xyz', ultimo: 'talvez', sem_contato_min: '30', lixo: 1, tag: 'a' }), { sem_contato_min: 30, tag: 'a' });
    assert.deepEqual(limparFiltros(null), {});
});

test('leadPassaFiltro', () => {
    const f = limparFiltros({ etapa: 'col-contatado', sem_contato_min: 30, ultimo: 'clinica', texto: 'BÓTOX', status: 'optin' });
    assert.equal(leadPassaFiltro(lead(), f, agora), true);
    assert.equal(leadPassaFiltro(lead({ last_msg_direction: 'in' }), f, agora), false);
    assert.equal(leadPassaFiltro(lead({ last_msg_at: '2026-12-01 10:00:00' }), f, agora), false);
    assert.equal(leadPassaFiltro(lead({ campaign_opt_out: 1 }), f, agora), false);
    assert.equal(leadPassaFiltro(lead({ notas: '' }), f, agora), false);
    assert.equal(leadPassaFiltro(lead({ owner_id: 'carol' }), { owner: '__none' }, agora), false);
    assert.equal(leadPassaFiltro(lead(), { tag: 'sem-resposta' }, agora), true);
    assert.equal(leadPassaFiltro(lead(), { last: 'gt30' }, agora), true);
    assert.equal(leadPassaFiltro(lead(), { last: '7' }, agora), false);
});

test('parseTags aceita vírgula e JSON', () => {
    assert.deepEqual(parseTags('a, b'), ['a', 'b']);
    assert.deepEqual(parseTags('["x"]'), ['x']);
    assert.deepEqual(parseTags(''), []);
});

test('descreverFiltros', () => {
    assert.equal(descreverFiltros({}), 'todos os leads');
    assert.match(descreverFiltros({ etapa: 'col-perdido', ultimo: 'clinica' }), /Follow Up.*sem resposta/);
});

test('validarTemplate', () => {
    const ok = validarTemplate({ nome: 'Reativação Botox!', categoria: 'MARKETING', corpo: 'Oi {{1}}, tudo bem? Temos horário essa semana.', botoes: ['Quero agendar', 'Agora não'] });
    assert.equal(ok.ok, true);
    assert.equal(ok.template.nome, 'reativacao_botox');
    assert.equal(validarTemplate({ nome: 'x', corpo: 'Oi {{1}} e {{2}} tudo bem' }).ok, false);
    assert.equal(validarTemplate({ nome: 'x', corpo: '{{1}}, tudo bem?' }).ok, false);
    assert.equal(validarTemplate({ nome: '', corpo: 'oi' }).ok, false);
    const comps = componentesDoTemplate(ok.template);
    assert.equal(comps[0].example.body_text[0][0], 'Maria');
    assert.equal(comps[1].type, 'BUTTONS');
    assert.equal(comps[1].buttons.length, 2);
});
