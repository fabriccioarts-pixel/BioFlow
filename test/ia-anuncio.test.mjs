// node --test test/ia-anuncio.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { promessasDoAnuncio, promessaDoAnuncioRule } from '../ia-anuncio.js';

// Texto real do anúncio de depilação (15/12/2026).
const BODY = '📍 Taguatinga, sua primeira depilação a laser vem com presente! Cansou de passar a lâmina hoje e sentir os pelos nascendo de novo amanhã? Ou de esperar crescer para encarar a cera? Na Natuclinic de Taguatinga, você conhece o laser com uma equipe que avalia sua pele.';

test('acha a frase do presente e só ela', () => {
    const f = promessasDoAnuncio('Converse conosco', BODY);
    assert.deepEqual(f, ['Taguatinga, sua primeira depilação a laser vem com presente!']);
});

test('reconhece outros tipos de promessa', () => {
    assert.equal(promessasDoAnuncio('Limpeza de pele com 20% off').length, 1);
    assert.equal(promessasDoAnuncio('Avaliação grátis esta semana.').length, 1);
    assert.equal(promessasDoAnuncio('Ganhe uma sessão bônus no protocolo.').length, 1);
    assert.equal(promessasDoAnuncio('Condição especial para dezembro.').length, 1);
});

test('anúncio sem promessa não gera regra', () => {
    assert.equal(promessaDoAnuncioRule('Harmone Bee', 'Conheça o tratamento que redefine o contorno do corpo.'), '');
    assert.equal(promessaDoAnuncioRule('', ''), '');
});

test('regra cita a promessa e proíbe inventar o presente', () => {
    const r = promessaDoAnuncioRule('Converse conosco', BODY);
    assert.match(r, /PROMESSA DO ANÚNCIO: "Taguatinga, sua primeira depilação a laser vem com presente!"/);
    assert.match(r, /mesma resposta em que você passar o valor/);
    assert.match(r, /Não invente o que é o presente/);
});
