import test from 'node:test';
import assert from 'node:assert/strict';
import { crc16, normalizarChavePix, gerarPixCopiaECola, cpfValido, montarPedidoPixWhatsapp } from '../pix.js';

// Lê o código EMV em { id: valor } pra conferir campo a campo.
function lerEmv(s) {
    const out = {};
    let i = 0;
    while (i < s.length) {
        const id = s.slice(i, i + 2);
        const tam = Number(s.slice(i + 2, i + 4));
        out[id] = s.slice(i + 4, i + 4 + tam);
        i += 4 + tam;
    }
    return out;
}

test('crc16: valor de referência do CRC-16/CCITT-FALSE', () => {
    assert.equal(crc16('123456789'), '29B1');
});

test('crc16: exemplo do manual do BR Code', () => {
    const semCrc = '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***6304';
    assert.equal(crc16(semCrc), '1D3D');
});

test('normalizarChavePix: identifica cada tipo', () => {
    assert.deepEqual(normalizarChavePix('12.345.678/0001-95'), { tipo: 'CNPJ', chave: '12345678000195' });
    assert.deepEqual(normalizarChavePix('529.982.247-25'), { tipo: 'CPF', chave: '52998224725' });
    assert.deepEqual(normalizarChavePix('52998224725'), { tipo: 'CPF', chave: '52998224725' });
    assert.deepEqual(normalizarChavePix('61999998888'), { tipo: 'PHONE', chave: '+5561999998888' });
    assert.deepEqual(normalizarChavePix('+55 (61) 99999-8888'), { tipo: 'PHONE', chave: '+5561999998888' });
    assert.deepEqual(normalizarChavePix('Financeiro@Clinica.com.br'), { tipo: 'EMAIL', chave: 'financeiro@clinica.com.br' });
    assert.deepEqual(normalizarChavePix('123E4567-E12B-12D1-A456-426655440000'), { tipo: 'EVP', chave: '123e4567-e12b-12d1-a456-426655440000' });
    assert.equal(normalizarChavePix('abc'), null);
    assert.equal(normalizarChavePix(''), null);
});

test('cpfValido', () => {
    assert.equal(cpfValido('52998224725'), true);
    assert.equal(cpfValido('11111111111'), false);
    assert.equal(cpfValido('52998224724'), false);
});

test('gerarPixCopiaECola: campos e CRC corretos', () => {
    const { codigo, txid, tipo } = gerarPixCopiaECola({
        chave: '12.345.678/0001-95', nome: 'Natuclinic Estética Avançada Ltda', cidade: 'Brasília',
        valor: 179.9, descricao: 'Limpeza de pele', txid: 'nc-123'
    });
    assert.equal(tipo, 'CNPJ');
    assert.equal(txid, 'NC123');
    const f = lerEmv(codigo);
    assert.equal(f['00'], '01');
    assert.equal(f['53'], '986');
    assert.equal(f['54'], '179.90');
    assert.equal(f['58'], 'BR');
    assert.equal(f['59'], 'Natuclinic Estetica Avanc'); // sem acento, até 25
    assert.equal(f['60'], 'Brasilia');
    const conta = lerEmv(f['26']);
    assert.equal(conta['00'], 'br.gov.bcb.pix');
    assert.equal(conta['01'], '12345678000195');
    assert.equal(conta['02'], 'Limpeza de pele');
    assert.equal(lerEmv(f['62'])['05'], 'NC123');
    assert.equal(codigo.slice(-4), crc16(codigo.slice(0, -4)));
});

test('gerarPixCopiaECola: erros claros', () => {
    assert.throws(() => gerarPixCopiaECola({ chave: 'x', nome: 'A', cidade: 'B', valor: 10 }), /Chave Pix inválida/);
    assert.throws(() => gerarPixCopiaECola({ chave: '52998224725', nome: '', cidade: 'B', valor: 10 }), /nome/);
    assert.throws(() => gerarPixCopiaECola({ chave: '52998224725', nome: 'A', cidade: 'B', valor: 0 }), /Valor/);
});

test('montarPedidoPixWhatsapp: valores em centavos', () => {
    const p = montarPedidoPixWhatsapp({ to: '5561', codigo: 'X', chave: 'k', tipo: 'CPF', nomeRecebedor: 'N', valor: 179.9, itemNome: 'Limpeza', texto: 't', txid: 'T1' });
    const par = p.interactive.action.parameters;
    assert.equal(par.total_amount.value, 17990);
    assert.equal(par.order.items[0].amount.value, 17990);
    assert.equal(par.payment_settings[0].pix_dynamic_code.code, 'X');
});
