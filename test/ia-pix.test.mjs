import test from 'node:test';
import assert from 'node:assert/strict';
import { pacientePediuPix, valorJaInformado, valoresPermitidos, validarPixDaIa, valorDoPixNoHistorico } from '../ia-pix.js';

test('pacientePediuPix', () => {
    assert.equal(pacientePediuPix('me manda o pix'), true);
    assert.equal(pacientePediuPix('Qual a chave?'), true);
    assert.equal(pacientePediuPix('como faço pra pagar'), true);
    assert.equal(pacientePediuPix('posso pagar no cartão?'), false);
    assert.equal(pacientePediuPix('quanto vou pagar?'), false);
    assert.equal(pacientePediuPix('quero pagar agora'), true);
    assert.equal(pacientePediuPix('Como pago?'), true);
    assert.equal(pacientePediuPix('posso pagar no Pix?'), true);
    assert.equal(pacientePediuPix('quanto custa a limpeza?'), false);
    assert.equal(pacientePediuPix(['oi', 'vou pagar a vista']), true);
});

test('valorJaInformado', () => {
    assert.equal(valorJaInformado(179.9, ['💰 Investimento: R$ 179,90']), true);
    assert.equal(valorJaInformado(1000, ['O investimento é R$ 1.000,00']), true);
    assert.equal(valorJaInformado(1000, ['O investimento é R$ 1000']), true);
    assert.equal(valorJaInformado(150, ['fica por R$ 150,00 à vista']), true);
    assert.equal(valorJaInformado(150, ['em até 10x de R$ 380,00']), false);
    assert.equal(valorJaInformado(380, ['R$ 3.800,00 em até 10x de R$ 380,00']), true);
    assert.equal(valorJaInformado(80, ['R$ 3.800,00']), false);
    assert.equal(valorJaInformado(3800, ['R$ 3.800,00']), true);
});

const tabela = [
    { nome: 'Limpeza de Pele Profunda', valor: 179.9, informar: false },
    { nome: 'Preenchimento labial', valor: 1000, informar: true },
    { nome: 'Item escondido', valor: 5000, informar: false },
];
const pode = (row) => row.valor <= 999.99 || row.informar;
const permitidos = valoresPermitidos(tabela, pode, [150]);

test('validarPixDaIa: caminho feliz', () => {
    const r = validarPixDaIa({ valor: 179.9, textosPaciente: ['me manda o pix'], mensagensDaClinica: ['Investimento: R$ 179,90'], permitidos });
    assert.deepEqual(r, { ok: true, valor: 179.9 });
});

test('validarPixDaIa: travas', () => {
    assert.equal(validarPixDaIa({ valor: 179.9, textosPaciente: ['ok'], mensagensDaClinica: ['R$ 179,90'], permitidos }).ok, false);
    assert.match(validarPixDaIa({ valor: 200, textosPaciente: ['pix'], mensagensDaClinica: ['R$ 200,00'], permitidos }).motivo, /não é um valor da tabela/);
    assert.equal(validarPixDaIa({ valor: 5000, textosPaciente: ['pix'], mensagensDaClinica: ['R$ 5.000,00'], permitidos }).ok, false);
    assert.match(validarPixDaIa({ valor: 1000, textosPaciente: ['pix'], mensagensDaClinica: ['oi'], permitidos }).motivo, /ainda não foi informado/);
    const rep = validarPixDaIa({ valor: 150, textosPaciente: ['pix'], mensagensDaClinica: ['R$ 150,00'], permitidos, pixRecentes: [150] });
    assert.equal(rep.ja_enviado, true);
});

test('valorDoPixNoHistorico', () => {
    assert.equal(valorDoPixNoHistorico('💠 _Cobrança Pix_\nValor: R$ 1.000,00\nItem: X'), 1000);
    assert.equal(valorDoPixNoHistorico('oi'), null);
});

test('validarPixDaIa: sinal da consulta', () => {
    const base = { textosPaciente: ['à tarde'], mensagensDaClinica: [], permitidos, sinalValor: 50, tipo: 'sinal' };
    assert.deepEqual(validarPixDaIa({ ...base, valor: 50 }), { ok: true, valor: 50 });
    assert.match(validarPixDaIa({ ...base, valor: 300 }).motivo, /sinal deste atendimento é R\$ 50,00/);
    assert.equal(validarPixDaIa({ ...base, valor: 50, pixRecentes: [50] }).ja_enviado, true);
});
