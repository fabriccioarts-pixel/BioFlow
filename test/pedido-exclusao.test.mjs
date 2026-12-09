// node --test test/pedido-exclusao.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { pediuExclusaoDeDados } from '../pedido-exclusao.js';

test('frase da política e variações pedem exclusão', () => {
    for (const t of [
        'Quero excluir meus dados',
        'quero excluir meus dados.',
        'Por favor, apaguem todos os meus dados',
        'Gostaria de solicitar a exclusão dos meus dados',
        'pode deletar meu cadastro?',
        'Quero que removam minhas informações do sistema',
        'apaguem minhas conversas',
        'Pela LGPD quero que excluam tudo sobre mim',
        'Solicito a eliminação dos meus dados pessoais',
    ]) assert.equal(pediuExclusaoDeDados(t), true, t);
});

test('conversa normal não dispara', () => {
    for (const t of [
        'Quanto custa o botox?',
        'Quero agendar uma avaliação',
        'Apaguei sem querer a mensagem de vocês',
        'Pode tirar uma dúvida?',
        'Quero remover a gordura da barriga',
        'Vocês fazem limpeza de pele?',
        'Mandei meus dados pro pagamento',
        'Parar',
        '',
    ]) assert.equal(pediuExclusaoDeDados(t), false, t);
});
