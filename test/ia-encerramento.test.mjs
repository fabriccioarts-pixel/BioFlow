import test from 'node:test';
import assert from 'node:assert/strict';
import { periodoDoDia, periodoDoDiaRule, ehSoConfirmacao, deveFicarQuieta } from '../ia-encerramento.js';

const AGORA = Date.parse('2026-12-17T16:14:00Z'); // 13:14 em Brasília
const ts = (min) => new Date(AGORA - min * 60000).toISOString().slice(0, 19).replace('T', ' ');
const msg = (direction, message, min) => ({ direction, message, timestamp: ts(min) });

test('período do dia', () => {
    assert.equal(periodoDoDia(9), 'manhã');
    assert.equal(periodoDoDia(13), 'tarde');
    assert.equal(periodoDoDia(19), 'noite');
    assert.equal(periodoDoDia(2), 'noite');
    assert.match(periodoDoDiaRule(13), /boa tarde/);
    assert.match(periodoDoDiaRule(13), /Nunca deseje "boa noite", "bom descanso"/);
});

test('só confirmação: agradecimento, ok e emoji', () => {
    for (const t of ['Tá bom, obrigada', 'Tá bom, obrigada 💜', 'ok', 'Obrigada', 'valeu!!', '💜', 'Combinado, até amanhã', 'Igualmente']) {
        assert.equal(ehSoConfirmacao(t), true, t);
    }
});

test('não é só confirmação: pergunta, conteúdo, número, cumprimento, mídia', () => {
    for (const t of ['Ok, mas e o valor?', 'Tá bom, quero segunda 10h', 'Boa noite', 'Oi', 'Posso pagar no pix?', '/api/whatsapp/media/123.jpg', 'Obrigada, vou pensar e te aviso sobre a virilha']) {
        assert.equal(ehSoConfirmacao(t), false, t);
    }
});

test('o caso real: depois do "fico aguardando" ela agradece e a Nati fica quieta', () => {
    const rows = [
        msg('in', 'Posso dar a resposta até amanhã a noite ?', 8),
        msg('out', 'Claro, sem problemas! Pode sim 😊', 7),
        msg('out', 'Fico aguardando seu retorno amanhã à noite 🤎', 7),
        msg('in', 'Tá bom, obrigada', 6),
    ];
    assert.equal(deveFicarQuieta(rows, AGORA), true);
});

test('responde quando a nossa última mensagem perguntou algo', () => {
    const rows = [
        msg('out', 'Pra atendimento em Taguatinga tenho segunda às 10:30. Esse horário fica bom pra você?', 9),
        msg('in', 'ok', 8),
    ];
    assert.equal(deveFicarQuieta(rows, AGORA), false);
});

test('responde quando ela traz conteúdo, ou quando nossa mensagem é antiga', () => {
    assert.equal(deveFicarQuieta([msg('out', 'Fico aguardando 🤎', 9), msg('in', 'Tá bom, e quanto fica a axila?', 8)], AGORA), false);
    assert.equal(deveFicarQuieta([msg('out', 'Fico aguardando 🤎', 60 * 13), msg('in', 'ok', 1)], AGORA), false);
    assert.equal(deveFicarQuieta([msg('in', 'obrigada', 1)], AGORA), false);   // sem mensagem nossa antes
    assert.equal(deveFicarQuieta([], AGORA), false);
});

test('várias mensagens dela seguidas: todas precisam ser só confirmação', () => {
    const base = [msg('out', 'Deixei anotado pra te chamar amanhã!', 5)];
    assert.equal(deveFicarQuieta([...base, msg('in', 'Tá bom', 4), msg('in', '💜', 4)], AGORA), true);
    assert.equal(deveFicarQuieta([...base, msg('in', 'Tá bom', 4), msg('in', 'mas tenho uma dúvida', 4)], AGORA), false);
});
