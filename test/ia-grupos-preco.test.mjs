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
    assert.match(r.instrucao, /protocolo de 10 sessões como o mais indicado/);
    assert.ok(respostaDepilacaoParaIa(tabela, 'laser nos gluteos', opts));      // "laser" + região
    assert.equal(respostaDepilacaoParaIa(tabela, 'laser led', opts), null);     // laser que não é depilação
    assert.equal(respostaDepilacaoParaIa(tabela, 'botox', opts), null);
});
