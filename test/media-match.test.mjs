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
