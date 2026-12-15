// node --test test/ia-retorno.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { ehReacaoPositiva, ehPropostaDeRetorno, mensagemDeConfirmacao, pedidoDeRetorno, WHATSAPP_AI_ADIAMENTO_RULE } from '../ia-retorno.js';

test('reações que valem como sim', () => {
    for (const e of ['👍', '👍🏽', '❤️', '🙏', '🥰', '🤎']) assert.equal(ehReacaoPositiva(e), true, e);
    for (const e of ['😢', '😡', '😮', '', '👎']) assert.equal(ehReacaoPositiva(e), false, e);
});

test('proposta de retorno (caso real da Alessandra) e o que não é', () => {
    assert.equal(ehPropostaDeRetorno('Super entendo, Alessandra! 🤎 Se você quiser, posso te mandar uma mensagem no início do mês que vem pra gente ver isso com calma. Pode ser?'), true);
    assert.equal(ehPropostaDeRetorno('Posso te chamar dia 10 de janeiro?'), true);
    assert.equal(ehPropostaDeRetorno('Te chamo semana que vem, tudo bem?'), true);
    assert.equal(ehPropostaDeRetorno('Você prefere o atendimento de manhã ou à tarde?'), false);
    assert.equal(ehPropostaDeRetorno('Posso te mandar o valor?'), false);
    assert.equal(ehPropostaDeRetorno('Te chamo no início do mês que vem.'), false); // sem pergunta
});

test('confirmação com o dia combinado', () => {
    assert.equal(mensagemDeConfirmacao('Alessandra Souza', '05/01, 09:30'), 'Combinado, Alessandra! 🤎 Te chamo no dia 05/01, então. Se antes disso surgir qualquer dúvida, é só me chamar por aqui.');
    assert.match(mensagemDeConfirmacao('', 'x'), /^Combinado! 🤎 Te chamo na data que combinamos/);
});

test('pedido e regra de adiamento', () => {
    const p = pedidoDeRetorno({ proposta: 'posso te mandar no início do mês que vem?', nome: 'Alessandra Souza', procedimento: 'depilação a laser' });
    assert.match(p, /JSON/);
    assert.match(p, /"procedimento"/);
    assert.match(p, /\(Alessandra\)/);
    assert.match(p, /depilação a laser/);
    assert.match(WHATSAPP_AI_ADIAMENTO_RULE, /UMA pergunta leve/);
    assert.match(WHATSAPP_AI_ADIAMENTO_RULE, /Nunca invente desconto/);
});

test('variáveis do template de retorno', async () => {
    const { varsDoTemplateRetorno } = await import('../ia-retorno.js');
    assert.deepEqual(varsDoTemplateRetorno(['1', '2'], { nome: 'Alessandra', procedimento: 'depilação a laser nas axilas' }), ['Alessandra', 'depilação a laser nas axilas']);
    assert.deepEqual(varsDoTemplateRetorno(['1', '2'], { nome: '', procedimento: '' }), ['tudo bem', 'seu atendimento']);
    assert.deepEqual(varsDoTemplateRetorno(['procedimento', 'customer_name'], { nome: 'Ana', procedimento: 'botox' }), ['botox', 'Ana']);
    assert.deepEqual(varsDoTemplateRetorno(['1', '2', '3'], { nome: 'Ana', procedimento: 'botox' }), ['Ana', 'botox', '-']);
});
