// Escala 5x2 (18/12/2026): sábado só com sinal, mínimo de R$ 50.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sinalDoAgendamento, ehSabado, protocoloTaxaSabado, protocoloDaTaxa, protocoloTaxaLabio, PROTOCOLO_TAXA_PADRAO, SINAL_SABADO, WHATSAPP_AI_SINAL_SABADO_RULE } from '../agenda-marcar.js';

test('sábado cobra R$ 50 de procedimento que não tinha taxa', () => {
    assert.equal(ehSabado('2027-01-23'), true);
    assert.equal(ehSabado('2027-01-25'), false);
    assert.equal(sinalDoAgendamento({ data: '2027-01-23' }), SINAL_SABADO);
    assert.equal(sinalDoAgendamento({ data: '2027-01-25' }), null);
});

test('no sábado a avaliação segue com metade da consulta e o lábio com R$ 150', () => {
    assert.equal(sinalDoAgendamento({ data: '2027-01-23', avaliacao: true }), 50);
    assert.equal(sinalDoAgendamento({ data: '2027-01-25', labio: true }), 150);
});

test('cortesia do laser não tem sinal no sábado', () => {
    assert.equal(sinalDoAgendamento({ data: '2027-01-23', cortesia: true }), null);
});

test('protocolo do sábado fala do sinal de R$ 50 abatido do procedimento', () => {
    const t = protocoloTaxaSabado(PROTOCOLO_TAXA_PADRAO);
    assert.match(t, /\*Valor:\* R\$ 50,00/);
    assert.match(t, /R\$ 50,00 são 100% abatidos do valor do procedimento/);
    assert.doesNotMatch(t, /R\$ 150,00/);
    assert.match(WHATSAPP_AI_SINAL_SABADO_RULE, /R\$ 50,00/);
});

test('consulta e sábado têm o mesmo sinal de R$ 50, mas cada um manda a sua explicação', () => {
    const base = PROTOCOLO_TAXA_PADRAO;
    assert.equal(protocoloDaTaxa(base, { avaliacao: true, sinal: 50 }), base);
    assert.equal(protocoloDaTaxa(base, {}), base);
    assert.equal(protocoloDaTaxa(base, { sinal: 50 }), protocoloTaxaSabado(base));
    assert.equal(protocoloDaTaxa(base, { labio: true, sinal: 150 }), protocoloTaxaLabio(base));
});
