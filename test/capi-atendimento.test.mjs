// node --test test/capi-atendimento.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { compraDoAtendimento } from '../capi-atendimento.js';

const AGORA = Date.parse('2026-12-15T15:00:00Z');
const at = (horasAtras, extra = {}) => ({ key: '1:999', sit: 'atendido', procedimento: 'Consulta Ortomolecular', em: new Date(AGORA - horasAtras * 3600000), ...extra });

test('atendimento recente vira compra com o preço do procedimento e id próprio', () => {
    const r = compraDoAtendimento({ at: at(3), preco: 400, valorDoCard: 179.9, agoraMs: AGORA });
    assert.equal(r.enviar, true);
    assert.equal(r.value, 400);
    assert.equal(r.eventId, 'Purchase:atend:1:999');
    assert.equal(r.eventTimeSec, Math.floor((AGORA - 3 * 3600000) / 1000));
});

test('sem preço na tabela usa o valor do card; sem nenhum, vai sem valor', () => {
    assert.equal(compraDoAtendimento({ at: at(1), preco: null, valorDoCard: 850, agoraMs: AGORA }).value, 850);
    const r = compraDoAtendimento({ at: at(1), preco: null, agoraMs: AGORA });
    assert.equal(r.enviar, true);
    assert.equal(r.value, null);
});

test('retorno (preço 0) não é compra', () => {
    assert.deepEqual(compraDoAtendimento({ at: at(1), preco: 0, agoraMs: AGORA }), { enviar: false, motivo: 'retorno' });
});

test('atendimento com mais de 6 dias fica de fora (a Meta recusa)', () => {
    assert.equal(compraDoAtendimento({ at: at(7 * 24), preco: 400, agoraMs: AGORA }).motivo, 'antigo');
    assert.equal(compraDoAtendimento({ at: at(5 * 24), preco: 400, agoraMs: AGORA }).enviar, true);
});

test('atendimento no futuro (chegou na clínica antes do horário) usa agora', () => {
    const r = compraDoAtendimento({ at: at(-1, { sit: 'na_clinica' }), preco: 400, agoraMs: AGORA });
    assert.equal(r.eventTimeSec, Math.floor(AGORA / 1000));
});
