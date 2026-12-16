import test from 'node:test';
import assert from 'node:assert/strict';
import { etapaPelaConversa, proximaEtapa, destinoAoVoltar, encaixarEtapasNovas, renomearPadrao, cicloAtual, ETAPAS_DA_IA } from '../ia-funil.js';

const t = (min) => new Date(Date.UTC(2026, 11, 16, 12, 0) + min * 60000).toISOString().replace('T', ' ').slice(0, 19);
const conversa = (...linhas) => linhas.map(([direction, message, sent_by], i) => ({ direction, message, sent_by: sent_by || (direction === 'out' ? 'ia' : null), timestamp: t(i) }));

test('só a mensagem pronta do anúncio: continua em Entrada', () => {
    assert.equal(etapaPelaConversa(conversa(['in', 'Olá! Quero saber mais sobre depilação a laser'])), 'col-entrada');
});

test('a Nati respondeu e o paciente não voltou: Entrada', () => {
    assert.equal(etapaPelaConversa(conversa(['in', 'Quero saber mais'], ['out', 'Oi! Qual região você quer tratar?'])), 'col-entrada');
});

test('o paciente respondeu à Nati sem dizer o que quer: Em conversa', () => {
    assert.equal(etapaPelaConversa(conversa(['in', 'Quero saber mais'], ['out', 'Oi! Qual região?'], ['in', 'oi, tudo bem'])), 'col-contatado');
});

test('contou a região ou que é a primeira vez: Descoberta', () => {
    assert.equal(etapaPelaConversa(conversa(['in', 'Quero saber mais'], ['out', 'Qual região?'], ['in', 'axilas e virilha'])), 'col-descoberta');
    assert.equal(etapaPelaConversa(conversa(['in', 'oi'], ['out', 'Já fez laser?'], ['in', 'Primeira vez'])), 'col-descoberta');
});

test('mandamos valor: Valor apresentado', () => {
    const c = conversa(['in', 'oi'], ['out', 'Qual região?'], ['in', 'axilas'], ['out', 'O pacote de 10 sessões fica R$ 494,99']);
    assert.equal(etapaPelaConversa(c), 'col-orcado');
});

test('valor mandado pela equipe também conta', () => {
    assert.equal(etapaPelaConversa(conversa(['in', 'oi'], ['out', 'Fica R$850 no pix', 'mika'])), 'col-orcado');
});

test('valor no follow-up automático não conta', () => {
    assert.equal(etapaPelaConversa(conversa(['in', 'oi'], ['out', 'Promo R$ 99', 'followup'])), 'col-entrada');
});

test('preço em template de campanha não conta como valor apresentado', () => {
    const c = conversa(['out', '📋 _Template: limpeza_pele_fim_de_ano_150_ Oi Liliane! Limpeza de Pele Premium por R$ 150', 'admin'], ['in', 'Ver horários']);
    assert.equal(etapaPelaConversa(c), 'col-contatado');
});

test('depois do valor, objeção ou horário: Negociando', () => {
    const base = [['in', 'oi'], ['out', 'Qual região?'], ['in', 'axilas'], ['out', 'Fica R$ 494,99 em até 3x']];
    assert.equal(etapaPelaConversa(conversa(...base, ['in', 'vou pensar'])), 'col-negociando');
    assert.equal(etapaPelaConversa(conversa(...base, ['in', 'tá caro, tem desconto?'])), 'col-negociando');
    assert.equal(etapaPelaConversa(conversa(...base, ['in', 'tem horário sábado?'])), 'col-negociando');
});

test('depois do valor, só "obrigada": fica em Valor apresentado', () => {
    assert.equal(etapaPelaConversa(conversa(['in', 'oi'], ['out', 'Qual região?'], ['in', 'axilas'], ['out', 'R$ 494,99'], ['in', 'obrigada'])), 'col-orcado');
});

test('"quando" antes do valor não é negociação', () => {
    assert.equal(etapaPelaConversa(conversa(['in', 'oi'], ['out', 'Oi!'], ['in', 'quando abre?'])), 'col-contatado');
});

test('conversa que voltou depois de 30 dias recomeça do zero', () => {
    const velha = { direction: 'out', message: 'Fica R$ 300', sent_by: 'ia', timestamp: '2026-09-01 10:00:00' };
    const c = [{ direction: 'in', message: 'oi', timestamp: '2026-09-01 09:00:00' }, velha,
        { direction: 'in', message: 'Oi, voltei', timestamp: '2026-12-16 10:00:00' }];
    assert.equal(cicloAtual(c).length, 1);
    assert.equal(etapaPelaConversa(c), 'col-entrada');
});

test('o card só anda pra frente e nunca sai de Agendado, Ganho, Follow Up ou etapa livre', () => {
    const funil = ['col-entrada', 'col-contatado', 'col-descoberta', 'col-orcado', 'col-negociando', 'col-agendado', 'col-ganho', 'col-perdido'];
    assert.equal(proximaEtapa('col-entrada', 'col-orcado', funil), 'col-orcado');
    assert.equal(proximaEtapa('col-orcado', 'col-descoberta', funil), null);
    assert.equal(proximaEtapa('col-orcado', 'col-orcado', funil), null);
    for (const fora of ['col-agendado', 'col-ganho', 'col-perdido', 'stg_abc123']) assert.equal(proximaEtapa(fora, 'col-negociando', funil), null);
    assert.equal(proximaEtapa(null, 'col-contatado', funil), 'col-contatado');
});

test('funil sem a etapa nova cai na anterior que ele tem', () => {
    const antigo = ['col-entrada', 'col-contatado', 'col-orcado', 'col-agendado'];
    assert.equal(proximaEtapa('col-entrada', 'col-descoberta', antigo), 'col-contatado');
    assert.equal(proximaEtapa('col-contatado', 'col-descoberta', antigo), null);
    assert.equal(proximaEtapa('col-contatado', 'col-negociando', antigo), 'col-orcado');
});

test('quem esfriou e voltou a responder volta pra etapa onde parou', () => {
    assert.equal(destinoAoVoltar('col-contatado', 'col-orcado'), 'col-orcado');
    assert.equal(destinoAoVoltar('col-contatado', 'col-entrada'), 'col-contatado');
    assert.equal(destinoAoVoltar('col-contatado', 'col-agendado'), 'col-contatado');
    assert.equal(destinoAoVoltar('col-contatado', null), 'col-contatado');
    assert.equal(destinoAoVoltar('col-contatado', 'col-negociando', ['col-contatado', 'col-orcado']), 'col-contatado');
});

test('etapas novas entram no lugar certo e os nomes padrão mudam', () => {
    const salvo = [{ id: 'col-entrada', nome: 'Entrada' }, { id: 'col-contatado', nome: 'Contatado' }, { id: 'col-orcado', nome: 'Orçado' },
        { id: 'col-perdido', nome: 'Follow Up' }, { id: 'col-agendado', nome: 'Agendado' }];
    const r = renomearPadrao(encaixarEtapasNovas(salvo));
    assert.deepEqual(r.map(s => s.id), ['col-entrada', 'col-contatado', 'col-descoberta', 'col-orcado', 'col-negociando', 'col-perdido', 'col-agendado']);
    assert.deepEqual(r.map(s => s.nome).slice(0, 5), ['Entrada', 'Em conversa', 'Descoberta', 'Valor apresentado', 'Negociando']);
    assert.equal(renomearPadrao([{ id: 'col-orcado', nome: 'Proposta' }])[0].nome, 'Proposta');
});

test('a IA atende em todas as etapas da conversa', () => {
    for (const id of ['col-entrada', 'col-contatado', 'col-descoberta', 'col-orcado', 'col-negociando']) assert.ok(ETAPAS_DA_IA.includes(id));
    for (const id of ['col-agendado', 'col-ganho', 'col-perdido']) assert.ok(!ETAPAS_DA_IA.includes(id));
});
