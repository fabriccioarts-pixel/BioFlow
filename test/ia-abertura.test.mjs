// node --test test/ia-abertura.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { aberturaRule, ehPrimeiraResposta, PRECO_EM_DEGRAUS_RULE, LASER_DESCOBERTA_RULE, laserFechamentoRule } from '../ia-abertura.js';
import { promessaDoAnuncioRule } from '../ia-anuncio.js';

test('primeira resposta = nenhuma mensagem nossa no histórico', () => {
    assert.equal(ehPrimeiraResposta([{ direction: 'in' }]), true);
    assert.equal(ehPrimeiraResposta([]), true);
    assert.equal(ehPrimeiraResposta(undefined), true);
    assert.equal(ehPrimeiraResposta([{ direction: 'in' }, { direction: 'out' }]), false);
});

test('regra de abertura só na primeira resposta', () => {
    assert.equal(aberturaRule(false), '');
    const r = aberturaRule(true);
    assert.match(r, /UMA mensagem só/);
    assert.match(r, /axilas, virilha, pernas ou buço/);
    assert.match(r, /NÃO explique a tecnologia/);
});

test('regra do valor: pergunta sobre ela, unidade depois, sem "Por nada"', () => {
    assert.match(PRECO_EM_DEGRAUS_RULE, /Nunca de logística/);
    assert.match(PRECO_EM_DEGRAUS_RULE, /No máximo DUAS opções com valor/);
    assert.match(PRECO_EM_DEGRAUS_RULE, /unidade .* fica pra resposta seguinte/);
    assert.match(PRECO_EM_DEGRAUS_RULE, /não encerre com "Por nada!"/);
});

test('anúncio de laser com presente: é a 1ª sessão de axila ou buço por nossa conta (18/12/2026)', () => {
    const r = promessaDoAnuncioRule('Converse conosco', '✨ Clique no anúncio e receba um presente exclusivo para iniciar sua primeira experiência com a depilação a laser.');
    assert.match(r, /O PRESENTE DO ANÚNCIO É A CORTESIA/);
    assert.match(r, /1ª sessão de AXILA ou de BUÇO por nossa conta/);
    assert.match(r, /1 por CPF/);
    assert.match(r, /pacotes são apresentados pessoalmente/);
});

test('anúncio com promessa que não é laser não ganha a definição do presente', () => {
    const r = promessaDoAnuncioRule('Limpeza de pele', 'Ganhe um presente na sua limpeza de pele.');
    assert.doesNotMatch(r, /sessão extra/);
    assert.match(r, /Não invente o que é o presente/);
});

test('laser: conexão e descoberta antes do valor', () => {
    assert.match(LASER_DESCOBERTA_RULE, /NÃO passe valor ainda/);
    assert.match(LASER_DESCOBERTA_RULE, /primeira vez/);
    assert.match(LASER_DESCOBERTA_RULE, /o que mais te incomoda/);
    assert.match(LASER_DESCOBERTA_RULE, /mensagem pronta do anúncio .* NÃO é pedido de preço/);
    assert.match(LASER_DESCOBERTA_RULE, /mais de 2 perguntas de descoberta/);
});

test("laser: valor já sai com horário real de Taguatinga quando a agenda está ligada", () => {
    const r = laserFechamentoRule(true);
    assert.match(r, /NA MESMA RESPOSTA DO VALOR, chame consultar_horarios pra TAGUATINGA/);
    assert.match(r, /sem perguntar o período/);
    assert.match(r, /NÃO pergunte de novo unidade nem período/);
    assert.match(r, /Nunca pergunte só "manhã ou tarde\?"/);
    assert.match(r, /Sem lista de opções/);
});

test("laser sem agenda: uma pergunta que junta unidade e marcação", () => {
    const r = laserFechamentoRule(false);
    assert.doesNotMatch(r, /consultar_horarios/);
    assert.match(r, /UMA pergunta que já junta unidade e marcação/);
});

test("laser: passo 3 da descoberta leva ao fechamento, e não ao cardápio", () => {
    assert.match(LASER_DESCOBERTA_RULE, /Feche como diz DEPILAÇÃO A LASER — FECHAMENTO/);
    assert.doesNotMatch(LASER_DESCOBERTA_RULE, /mostre as opções de pacote/);
    assert.match(PRECO_EM_DEGRAUS_RULE, /Depilação a laser: siga DEPILAÇÃO A LASER — FECHAMENTO/);
});
