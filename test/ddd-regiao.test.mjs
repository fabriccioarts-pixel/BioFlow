import test from 'node:test';
import assert from 'node:assert/strict';
import { regiaoDoTelefone, regraDddParaIa } from '../ddd-regiao.js';

test('DDD com e sem o 9', () => {
    assert.deepEqual(regiaoDoTelefone('5561984211844'), { tipo: 'df', ddd: 61, regiao: 'Brasília (DF) e Entorno' });
    assert.equal(regiaoDoTelefone('556184283374').tipo, 'df');
    assert.equal(regiaoDoTelefone('557186118959').regiao, 'Salvador e região (BA)');
    assert.equal(regiaoDoTelefone('+55 (62) 99999-1234').ddd, 62);
    assert.equal(regiaoDoTelefone('351912345678').tipo, 'internacional');
    assert.equal(regiaoDoTelefone('').tipo, 'desconhecido');
    assert.equal(regiaoDoTelefone('5520999991234').tipo, 'desconhecido'); // DDD 20 não existe
});

test('regra: 61 confirma Brasília; fora cita a região', () => {
    const df = regraDddParaIa('5561984211844');
    assert.match(df, /Você é daqui de Brasília mesmo\?/);
    assert.doesNotMatch(df, /fora do DF/);
    assert.match(df, /nunca as duas perguntas juntas/);
    const ba = regraDddParaIa('557186118959');
    assert.match(ba, /DDD 71 \(Salvador e região \(BA\)\), fora do DF/);
    assert.match(ba, /Vi que seu número é de Salvador e região \(BA\)\. Você está aqui em Brasília\?/);
    assert.match(ba, /nunca segurando o valor/);
    assert.equal(regraDddParaIa('abc'), '');
});
