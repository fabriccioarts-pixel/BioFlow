// node --test test/followup-optout.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { pediuParaParar } from '../followup-optout.js';

test('botão do template e respostas curtas param', () => {
    for (const t of ['Parar de receber mensagens', 'PARAR', 'pare', 'Stop', 'Sair', 'Descadastrar', 'Não quero mais receber!']) {
        assert.equal(pediuParaParar(t), true, t);
    }
});

test('pedido no meio do texto também para', () => {
    for (const t of [
        'Oi, quero parar de receber essas mensagens',
        'por favor parem de me mandar mensagem',
        'não me mandem mais nada',
        'pode remover meu número?',
        'me descadastra da lista',
        'Não quero receber mais',
    ]) assert.equal(pediuParaParar(t), true, t);
});

test('conversa normal não dispara', () => {
    for (const t of [
        'Quanto custa?',
        'Posso parar de tomar o remédio antes?',
        'Quero sair mais bonita do casamento',
        'Não consegui parar no estacionamento',
        'Quero agendar',
        '',
        null,
    ]) assert.equal(pediuParaParar(t), false, String(t));
});
