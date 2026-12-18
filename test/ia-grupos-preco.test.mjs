import test from 'node:test';
import assert from 'node:assert/strict';
import { grupoDoPedido, respostaGrupoParaIa } from '../ia-grupos-preco.js';
import { formatarReais, podeInformarValor } from '../ia-valor.js';

const deps = { formatar: formatarReais, podeInformar: podeInformarValor };
const tabela = [
    { nome: 'Botox Terço Superior Completo (testa, olhos, bravo)', valor: 980, condicao: 'em até 8x sem juros no cartão', informar: true },
    { nome: 'BOTOX FULL FACE (FACE E PESCOÇO COMPLETO) COM RETORNO MAIS MESOTOX PAPULAS.', valor: 1597, condicao: '', informar: true }
];

test('só pedido genérico vira grupo', () => {
    assert.equal(grupoDoPedido('botox').id, 'botox');
    assert.equal(grupoDoPedido('valor do botox').id, 'botox');
    assert.equal(grupoDoPedido('toxina botulínica').id, 'botox');
    assert.equal(grupoDoPedido('botox testa'), null);
    assert.equal(grupoDoPedido('botox full face'), null);
    assert.equal(grupoDoPedido('limpeza de pele'), null);
});

test('devolve as duas opções com valor e condição', () => {
    const r = respostaGrupoParaIa(tabela, 'botox', deps);
    assert.deepEqual(r.opcoes.map(o => o.valor), [formatarReais(980), formatarReais(1597)]);
    assert.equal(r.opcoes[0].condicao, 'em até 8x sem juros no cartão');
    assert.match(r.instrucao, /AS DUAS opções/);
});

test('se faltar um item na tabela, não responde pelo grupo', () => {
    assert.equal(respostaGrupoParaIa(tabela.slice(0, 1), 'botox', deps), null);
});

test('depilação: devolve as regiões com os pacotes, e não o item genérico', async () => {
    const { respostaDepilacaoParaIa } = await import('../ia-grupos-preco.js');
    const tabela = [
        { nome: 'Depilação a Laser', valor: 367, condicao: '', informar: true },
        { nome: 'Laser Led - Therapy', valor: 200, condicao: '', informar: true },
        { nome: 'Laser Glúteos', valor: 89.99, condicao: 'por sessão', informar: true },
        { nome: 'Laser Glúteos — 5 sessões', valor: 399.99, condicao: 'pacote', informar: true },
        { nome: 'Laser Glúteos — 10 sessões', valor: 719.99, condicao: 'protocolo completo', informar: true },
    ];
    const opts = { formatar: (v) => 'R$ ' + v.toFixed(2).replace('.', ','), podeInformar: () => true };
    const r = respostaDepilacaoParaIa(tabela, 'depilação a laser glúteos', opts);
    assert.equal(r.regioes.length, 1);
    assert.equal(r.regioes[0].regiao, 'Glúteos');
    assert.match(r.regioes[0].protocolo_10_sessoes, /719,99/);
    assert.match(r.instrucao, /NA FRENTE, A CORTESIA/);
    assert.match(r.instrucao, /valor da sessão avulsa e, na mesma mensagem, o convite pra começar pela sessão grátis de axila ou buço/);
    assert.match(r.instrucao, /Pacote de 5 ou 10 sessões e combos: só se ela perguntar/);
    assert.match(r.cortesia, /axila ou buço/);
    assert.ok(respostaDepilacaoParaIa(tabela, 'laser nos gluteos', opts));      // "laser" + região
    assert.equal(respostaDepilacaoParaIa(tabela, 'laser led', opts), null);     // laser que não é depilação
    assert.equal(respostaDepilacaoParaIa(tabela, 'botox', opts), null);
});

// Combos reais da tabela (15/12/2026) + regiões avulsas.
const TABELA_COMBOS = [
    { nome: 'Combo Clássico - Virilha completa + perianal + axilas (Pacote com 8 sessões dinheiro ou pix))', valor: 850, condicao: '8 sessões', informar: true },
    { nome: 'Combo Clássico - Virilha completa + perianal + axilas (Pacote com 8 sessões parcelado em 8x)', valor: 1250, condicao: '8 sessões', informar: true },
    { nome: 'Combo Completo - Perna completa + virilha completa + perianal + axilas + buço(Pacote com 8 sessões dinheiro ou pix))', valor: 1250, condicao: '8 sessões', informar: true },
    { nome: 'Combo Completo - Perna completa + virilha completa + perianal + axilas + buço(Pacote com 8 sessões parcelado em 8x)', valor: 1750, condicao: '8 sessões', informar: true },
    { nome: 'Combo Queridinho - Virilha completa + perianal + axilas + buço (Pacote com 8 sessões dinheiro ou pix))', valor: 950, condicao: '8 sessões', informar: true },
    { nome: 'Combo Queridinho - Virilha completa + perianal + axilas + buço (Pacote com 8 sessões parcelado em 8x)', valor: 1450, condicao: '8 sessões', informar: true },
    { nome: 'Combo Único - Virilha completa + Perianal (Pacote com 8 sessões dinheiro ou pix))', valor: 750, condicao: '8 sessões', informar: true },
    { nome: 'Combo Único - Virilha completa + Perianal (Pacote com 8 sessões parcelado em 8x)', valor: 1050, condicao: '8 sessões', informar: true },
    { nome: 'Laser Axilas', valor: 59.99, condicao: 'por sessão', informar: true },
    { nome: 'Laser Axilas — 5 sessões', valor: 274.99, condicao: '', informar: true },
    { nome: 'Laser Axilas — 10 sessões', valor: 494.99, condicao: '', informar: true },
    { nome: 'Laser Virilha Simples', valor: 69.99, condicao: 'por sessão', informar: true },
    { nome: 'Laser Virilha Simples — 5 sessões', valor: 324.99, condicao: '', informar: true },
    { nome: 'Laser Virilha Simples — 10 sessões', valor: 584.99, condicao: '', informar: true },
];
const OPTS_COMBO = { formatar: v => 'R$ ' + v.toFixed(2).replace('.', ','), podeInformar: r => r.informar };

test('depilação: virilha e axila indica o Combo Clássico (o mais barato que cobre as duas)', async () => {
    const { respostaDepilacaoParaIa } = await import('../ia-grupos-preco.js');
    const r = respostaDepilacaoParaIa(TABELA_COMBOS, 'depilação a laser virilha e axila', OPTS_COMBO);
    assert.equal(r.combo_indicado.combo, 'Combo Clássico');
    assert.equal(r.combo_indicado.a_vista, 'R$ 850,00 no Pix ou dinheiro');
    assert.equal(r.combo_indicado.parcelado, 'R$ 1250,00 em até 8x no cartão');
    assert.equal(r.combo_indicado.sessoes, 8);
    assert.match(r.combo_indicado.inclui, /Virilha completa \+ perianal \+ axilas/);
    assert.equal(r.combos.length, 4);
    assert.deepEqual(r.combos.map(c => c.combo), ['Combo Único', 'Combo Clássico', 'Combo Queridinho', 'Combo Completo']);
    assert.match(r.instrucao, /DUAS OU MAIS REGIÕES/);
});

test('depilação: com buço indica o Queridinho; com perna, o Completo; uma região não indica combo', async () => {
    const { respostaDepilacaoParaIa } = await import('../ia-grupos-preco.js');
    assert.equal(respostaDepilacaoParaIa(TABELA_COMBOS, 'depilação axilas e buço', OPTS_COMBO).combo_indicado.combo, 'Combo Queridinho');
    assert.equal(respostaDepilacaoParaIa(TABELA_COMBOS, 'depilação pernas e axilas', OPTS_COMBO).combo_indicado.combo, 'Combo Completo');
    assert.equal(respostaDepilacaoParaIa(TABELA_COMBOS, 'depilação virilha e perianal', OPTS_COMBO).combo_indicado.combo, 'Combo Único');
    const uma = respostaDepilacaoParaIa(TABELA_COMBOS, 'depilação a laser axilas', OPTS_COMBO);
    assert.equal(uma.combo_indicado, undefined);
    assert.ok(uma.combos.length);
});

test('regiões citadas no pedido', async () => {
    const { regioesCitadas } = await import('../ia-grupos-preco.js');
    assert.deepEqual(regioesCitadas('Virilha\nAxila'), ['axilas', 'virilha']);
    assert.deepEqual(regioesCitadas('buço e perna'), ['buco', 'perna']);
    assert.deepEqual(regioesCitadas('quanto custa'), []);
});
