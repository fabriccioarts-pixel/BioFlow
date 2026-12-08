import test from 'node:test';
import assert from 'node:assert/strict';
import { foraDeLinha, ehPedidoDeSoro, ehPedidoDeInjetavel, objetivoDoPedido, respostaSoroterapiaParaIa } from '../ia-soroterapia.js';
import { formatarReais, podeInformarValor, valorAntesDeAgendarRule } from '../ia-valor.js';

const deps = { formatar: formatarReais, podeInformar: podeInformarValor };
const tabela = [
    { nome: 'POOL FADIGA INJETÁVEL', valor: 257, informar: true },
    { nome: 'Booster ATP injetável', valor: 197, informar: true },
    { nome: 'NadH', valor: 257, informar: true },
    { nome: 'POOL DE COMPLEXO B COMPOSTO (COM B1 ) INJETAVEL', valor: 257, informar: true },
    { nome: 'POOL DE COENZIMA Q10 INJETAVEL', valor: 197, informar: true },
    { nome: 'POOL INJETÁVEL DE VITAMINA C- 1G', valor: 197, informar: true },
    { nome: 'POOL INJETÁVEL RECUPERAÇÃO FUNCIONAL (MAGNESIO, INOSITOL, VITAMINA C,', valor: 480, informar: true },
    { nome: 'INJETÁVEIS A PARTIR 4 SESSÕES PIX', valor: 197, informar: true }
];

test('reconhece pedido de soro', () => {
    assert.ok(ehPedidoDeSoro('soroterapia energia'));
    assert.ok(ehPedidoDeSoro('Soro na veia'));
    assert.ok(ehPedidoDeSoro('soro endovenoso'));
    assert.ok(!ehPedidoDeSoro('botox testa'));
    assert.ok(!ehPedidoDeSoro('vitamina b12 injetável'));
    assert.ok(ehPedidoDeInjetavel('injetável pra energia'));
});

test('objetivo pelo que o paciente disse', () => {
    assert.equal(objetivoDoPedido('soroterapia mais energia').id, 'energia');
    assert.equal(objetivoDoPedido('soro pra imunidade').id, 'imunidade');
    assert.equal(objetivoDoPedido('soroterapia pele e cabelo').id, 'pele');
    assert.equal(objetivoDoPedido('soroterapia'), null);
});

test('com objetivo: opções com valor exato e condição de pacote', () => {
    const r = respostaSoroterapiaParaIa(tabela, 'soroterapia energia', deps);
    assert.equal(r.soroterapia, true);
    assert.equal(r.objetivo, 'energia e disposição');
    assert.deepEqual(r.opcoes.map(o => o.nome), ['POOL DE COMPLEXO B COMPOSTO (COM B1 ) INJETAVEL', 'POOL DE COENZIMA Q10 INJETAVEL']);
    assert.equal(r.opcoes[0].valor, formatarReais(257));
    assert.match(r.foco, /energia das células/);
    assert.match(r.pacote, /4 sessões/);
});

test('nome cortado pelo Amigo casa pelo começo', () => {
    const r = respostaSoroterapiaParaIa(tabela, 'soroterapia treino', deps);
    assert.equal(r.opcoes[0].valor, formatarReais(480));
});

test('sem objetivo: pede o objetivo e dá o "a partir de"', () => {
    const r = respostaSoroterapiaParaIa(tabela, 'soroterapia', deps);
    assert.equal(r.precisa_objetivo, true);
    assert.equal(r.a_partir_de, formatarReais(197));
    assert.ok(!JSON.stringify(r).includes('Booster'));
});

test('objetivo sem item na tabela não inventa valor', () => {
    const r = respostaSoroterapiaParaIa(tabela, 'soroterapia detox', deps);
    assert.equal(r.encontrado, false);
    assert.ok(!('opcoes' in r));
});

test('regra de valor não manda mais a soroterapia pra equipe', () => {
    const regra = valorAntesDeAgendarRule({ temFerramentaPreco: true });
    assert.match(regra, /Soroterapia: sempre tem valor/);
    assert.doesNotMatch(regra, /ozonioterapia, soroterapia etc/);
});

test('regra de prescrição e consulta vão junto com os valores', () => {
    for (const pedido of ['soroterapia energia', 'soroterapia']) {
        const r = respostaSoroterapiaParaIa(tabela, pedido, deps);
        assert.match(r.como_funciona.soro_na_veia, /prescrição médica/);
        assert.match(r.como_funciona.sem_prescricao, /R\$\s200,00/);
        assert.match(r.como_funciona.sem_prescricao, /NÃO é abatida/);
        assert.match(r.como_funciona.sem_prescricao, /intramusculares/);
        assert.match(r.como_funciona.sessoes, /2 a 10 sessões/);
        assert.match(r.instrucao, /prescrição/);
        assert.match(r.como_funciona.sem_prescricao, /primeiro a clínica manda a solicitação dos exames/);
        assert.match(r.como_funciona.sem_prescricao, /Planaltina.*Débora/);
    }
});

test('ativos fora de linha não são oferecidos', () => {
    assert.ok(foraDeLinha('NadH'));
    assert.ok(foraDeLinha('NadH + PQQ Injetável'));
    assert.ok(foraDeLinha('Booster ATP injetável'));
    assert.ok(foraDeLinha('POOL FADIGA INJETÁVEL'));
    assert.ok(!foraDeLinha('POOL DE COENZIMA Q10 INJETAVEL'));
    assert.ok(!foraDeLinha('Vitamina B12 Injetável'));
});

test('preço perguntado vai na mesma resposta, antes de perguntar o nome', () => {
    const regra = valorAntesDeAgendarRule({ temFerramentaPreco: true });
    assert.match(regra, /PRIMEIRA mensagem da conversa\), o valor vai NESTA MESMA resposta/);
    assert.match(regra, /nunca segure o valor pra perguntar nome/);
});
