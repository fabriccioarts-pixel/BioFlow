import test from 'node:test';
import assert from 'node:assert/strict';
import { pastaCaminho, quaseIgual, expandirSinonimos, MEDIA_TOKENS_FRACOS } from '../media-match.js';

test('caminho de pastas, da externa à interna, sem travar em ciclo', () => {
    const pastas = new Map([
        ['a', { nome: 'Faciais', parent_id: null }],
        ['b', { nome: 'Botox', parent_id: 'a' }],
        ['x', { nome: 'X', parent_id: 'y' }],
        ['y', { nome: 'Y', parent_id: 'x' }]
    ]);
    assert.equal(pastaCaminho(pastas, 'b'), 'Faciais Botox');
    assert.equal(pastaCaminho(pastas, null), '');
    assert.equal(pastaCaminho(pastas, 'sumiu'), '');
    assert.equal(pastaCaminho(pastas, 'x'), 'Y X');
});

test('uma letra de diferença só em palavras de 6+ letras', () => {
    assert.ok(quaseIgual('porcelain', 'porcalain'));
    assert.ok(quaseIgual('botox', 'botox'));
    assert.ok(quaseIgual('limpeza', 'limpesa'));
    assert.ok(!quaseIgual('co2', 'co3'));
    assert.ok(!quaseIgual('botox', 'botas'));
    assert.ok(!quaseIgual('hipro', 'hidro')); // 5 letras: precisa ser igual
});

test('toxina botulínica acha a pasta Botox; "bee" sozinho não basta', () => {
    assert.deepEqual(expandirSinonimos(['toxina', 'botulinica']), ['botox']);
    assert.ok(MEDIA_TOKENS_FRACOS.has('bee'));
});

test('idade da foto e pontos de idade: queixa pesa mais que idade', async () => {
    const { idadeDaFoto, pontosIdade } = await import('../media-match.js');
    assert.equal(idadeDaFoto('perfiloplastia queixo retraído 32 anos'), 32);
    assert.equal(idadeDaFoto('perfiloplastia mento'), null);
    assert.equal(idadeDaFoto('3 ml 4 anos'), null);           // número de 1 dígito não é idade de paciente
    assert.equal(pontosIdade(32, 33), 9);
    assert.equal(pontosIdade(32, 50), 3);
    assert.equal(pontosIdade(25, 70), 0);
    assert.equal(pontosIdade(null, 40), 0);
    assert.equal(pontosIdade(40, null), 0);
    assert.ok(pontosIdade(32, 33) < 10);                     // nunca vence uma palavra da queixa
});

import { regiaoIncompativel } from '../media-match.js';

test('preenchimento de glúteo não casa com foto de lábio nem com foto sem região', () => {
    assert.equal(regiaoIncompativel(['gluteo'], ['preenchimento', 'labial', 'labios']), true);
    assert.equal(regiaoIncompativel(['gluteo'], ['preenchimento', '113', 'png']), true);
    assert.equal(regiaoIncompativel(['bumbum'], ['harmonizacao', 'gluteos']), false);
});

test('região de rosto: barra outra região, aceita foto sem região', () => {
    assert.equal(regiaoIncompativel(['queixo'], ['preenchimento', 'labios']), true);
    assert.equal(regiaoIncompativel(['queixo'], ['perfiloplastia', 'mento']), false);
    assert.equal(regiaoIncompativel(['testa', 'rugas'], ['botox', '113', 'png']), false);
    assert.equal(regiaoIncompativel(['boca'], ['preenchimento', 'labial', 'labio']), false);
});

test('sem região no pedido, nada é barrado', () => {
    assert.equal(regiaoIncompativel(['rugas', 'rosto'], ['preenchimento', 'labios']), false);
});
