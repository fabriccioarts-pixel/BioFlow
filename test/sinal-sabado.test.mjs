// Escala 5x2 (18/12/2026): sábado só com sinal, mínimo de R$ 50.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sinalDoAgendamento, ehSabado, protocoloTaxaSabado, PROTOCOLO_TAXA_PADRAO, SINAL_SABADO, WHATSAPP_AI_SINAL_SABADO_RULE } from '../agenda-marcar.js';

test('sábado cobra R$ 50 de procedimento que não tinha taxa', () => {
    assert.equal(ehSabado('2027-01-23'), true);
    assert.equal(ehSabado('2027-01-25'), false);
    assert.equal(sinalDoAgendamento({ data: '2027-01-23' }), SINAL_SABADO);
    assert.equal(sinalDoAgendamento({ data: '2027-01-25' }), null);
});

test('avaliação e lábio seguem com R$ 150, mesmo no sábado', () => {
    assert.equal(sinalDoAgendamento({ data: '2027-01-23', avaliacao: true }), 150);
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
