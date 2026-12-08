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
