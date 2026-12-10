import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deveReativarPorTemplate, ehMensagemDeTemplate } from '../reativacao-template.js';

const agora = Date.parse('2026-12-10T12:40:00Z');
const tpl = { message: '📋 _Template: novos_valores_laser_30dias_\nOii! Passando pra avisar...', timestamp: '2026-12-10 12:28:47' };
const followUp = { column_id: 'col-perdido', campaign_opt_out: 0 };

test('reconhece os dois formatos de template no histórico', () => {
    assert.equal(ehMensagemDeTemplate(tpl.message), true);
    assert.equal(ehMensagemDeTemplate('Template enviado: *retomar_conversa*'), true);
    assert.equal(ehMensagemDeTemplate('Oi, tudo bem? Aqui é a Nati'), false);
    assert.equal(ehMensagemDeTemplate(''), false);
});

test('lead do Follow Up respondendo a template recente volta pra Entrada', () => {
    assert.equal(deveReativarPorTemplate({ lead: followUp, ultimaSaida: tpl, agoraMs: agora }), true);
});

test('não mexe em quem está em outra etapa', () => {
    for (const col of ['col-entrada', 'col-contatado', 'col-orcado', 'col-agendado', 'col-ganho']) {
        assert.equal(deveReativarPorTemplate({ lead: { column_id: col, campaign_opt_out: 0 }, ultimaSaida: tpl, agoraMs: agora }), false, col);
    }
});

test('não reativa quem pediu pra não receber', () => {
    assert.equal(deveReativarPorTemplate({ lead: { column_id: 'col-perdido', campaign_opt_out: 1 }, ultimaSaida: tpl, agoraMs: agora }), false);
});

test('só vale se a última mensagem da clínica foi o template', () => {
    assert.equal(deveReativarPorTemplate({ lead: followUp, ultimaSaida: { message: 'Claroo!', timestamp: '2026-12-10 12:35:17' }, agoraMs: agora }), false);
    assert.equal(deveReativarPorTemplate({ lead: followUp, ultimaSaida: null, agoraMs: agora }), false);
});

test('template antigo (mais de 14 dias) não conta como resposta ao disparo', () => {
    assert.equal(deveReativarPorTemplate({ lead: followUp, ultimaSaida: { ...tpl, timestamp: '2026-11-20 10:00:00' }, agoraMs: agora }), false);
    assert.equal(deveReativarPorTemplate({ lead: followUp, ultimaSaida: { ...tpl, timestamp: '2026-11-27 10:00:00' }, agoraMs: agora }), true);
});
