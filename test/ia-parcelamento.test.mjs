import test from 'node:test';
import assert from 'node:assert/strict';
import { parcelasMaximas, textoParcelamento, WHATSAPP_AI_PARCELAMENTO_RULE } from '../ia-parcelamento.js';

const brl = (v) => 'R$ ' + v.toFixed(2).replace('.', ',');

test('faixas da folha de regras de vendas', () => {
    assert.equal(parcelasMaximas(59.99), 1);     // abaixo de R$ 300: à vista
    assert.equal(parcelasMaximas(299.99), 1);
    assert.equal(parcelasMaximas(300), 2);
    assert.equal(parcelasMaximas(399.99), 2);
    assert.equal(parcelasMaximas(400), 3);
    assert.equal(parcelasMaximas(494.99), 3);
    assert.equal(parcelasMaximas(549.99), 4);
    assert.equal(parcelasMaximas(600), 5);
    assert.equal(parcelasMaximas(719.99), 6);
    assert.equal(parcelasMaximas(809.99), 7);
    assert.equal(parcelasMaximas(980), 8);       // botox terço superior: 8x, como já estava
    assert.equal(parcelasMaximas(999.99), 8);
    assert.equal(parcelasMaximas(1000), 10);
    assert.equal(parcelasMaximas(1597), 10);
    assert.equal(parcelasMaximas(null), 1);
});

test('texto pronto com o valor da parcela', () => {
    assert.equal(textoParcelamento(494.99, brl), 'em até 3x de R$ 165,00 sem juros no cartão');
    assert.equal(textoParcelamento(1597, brl), 'em até 10x de R$ 159,70 sem juros no cartão');
    assert.equal(textoParcelamento(89.99, brl), null);
});

test('regra: sem desconto no cartão e sem percentuais internos', () => {
    assert.match(WHATSAPP_AI_PARCELAMENTO_RULE, /Cartão \(débito ou crédito\) não tem desconto/);
    assert.match(WHATSAPP_AI_PARCELAMENTO_RULE, /não negocie e não cite percentual/);
    assert.match(WHATSAPP_AI_PARCELAMENTO_RULE, /Nunca fale de taxa da maquininha/);
});
