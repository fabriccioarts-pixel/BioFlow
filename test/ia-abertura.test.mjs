// node --test test/ia-abertura.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { aberturaRule, ehPrimeiraResposta, PRECO_EM_DEGRAUS_RULE, LASER_DESCOBERTA_RULE } from '../ia-abertura.js';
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

test('anúncio de laser com presente: 1 sessão de área pequena pra quem fecha pacote', () => {
    const r = promessaDoAnuncioRule('Converse conosco', '✨ Clique no anúncio e receba um presente exclusivo para iniciar sua primeira experiência com a depilação a laser.');
    assert.match(r, /ÁREA PEQUENA \(buço, axilas ou linha alba/);
    assert.match(r, /pacote de 5 ou de 10 sessões/);
    assert.match(r, /à parte do bônus do pacote/);
    assert.match(r, /avulsa não tem presente/);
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
