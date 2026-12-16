import test from 'node:test';
import assert from 'node:assert/strict';
import { valoresCitados, oportunidadeDoTexto, ultimaOfertaDaConversa, situacaoDaOportunidade } from '../ia-oportunidade.js';

const TABELA = [
    { nome: 'Combo Clássico - Virilha completa + perianal + axilas (Pacote com 8 sessões dinheiro ou pix))', valor: 850 },
    { nome: 'Combo Clássico - Virilha completa + perianal + axilas (Pacote com 8 sessões parcelado em 8x)', valor: 1250 },
    { nome: 'Laser Axilas — 10 sessões', valor: 494.99 },
    { nome: 'Laser Axilas — 5 sessões', valor: 274.99 },
    { nome: 'Laser Axilas', valor: 59.99 },
];

test('lê valores com milhar, centavos e sem centavos', () => {
    assert.deepEqual(valoresCitados('R$ 850,00 ou R$1.250,00 ou R$ 99').map(v => v.cents), [85000, 125000, 9900]);
});

test('valor de parcela e por sessão não é o total', () => {
    const v = valoresCitados('R$ 494,99 em até 3x de R$ 165,00 sem juros (R$ 49,50 por sessão) ou 8x R$ 156,25');
    assert.deepEqual(v.map(x => [x.cents, x.parcela]), [[49499, false], [16500, true], [4950, true], [15625, true]]);
});

test('combo: a oportunidade é a opção recomendada no Pix', () => {
    const o = oportunidadeDoTexto('O mais recomendado é o *Combo Clássico* (8 sessões): R$ 850,00 à vista (Pix ou dinheiro) ou R$ 1.250,00 em até 8x no cartão ✨', TABELA);
    assert.equal(o.valor_cents, 85000);
    assert.equal(o.procedimento, 'Combo Clássico - Virilha completa + perianal + axilas');
    assert.deepEqual(o.opcoes.map(x => x.cents), [85000, 125000]);
});

test('pacotes: vale o recomendado (10 sessões), o de 5 fica como opção', () => {
    const o = oportunidadeDoTexto('• Protocolo de 10 sessões (recomendado): R$ 494,99 (R$ 49,50 por sessão), em até 3x de R$ 165,00\n• Pacote de 5 sessões: R$ 274,99', TABELA);
    assert.equal(o.valor_cents, 49499);
    assert.equal(o.procedimento, 'Laser Axilas — 10 sessões');
    assert.deepEqual(o.opcoes.map(x => x.nome), ['Laser Axilas — 10 sessões', 'Laser Axilas — 5 sessões']);
});

test('valor fora da tabela (desconto da equipe) ainda conta, sem nome', () => {
    const o = oportunidadeDoTexto('Consigo fazer por R$ 780 no pix pra você', TABELA);
    assert.equal(o.valor_cents, 78000);
    assert.equal(o.procedimento, '');
});

test('mesmo preço em itens diferentes: vale o que a mensagem cita', () => {
    const tab = [{ nome: 'Laser Peito e Barriga — 10 sessões', valor: 809.99 }, { nome: 'Laser Virilha Completa + Perianal — 10 sessões', valor: 809.99 },
        { nome: 'Combo Clássico - Virilha completa + perianal + axilas (Pacote com 8 sessões parcelado em 8x)', valor: 1250 },
        { nome: 'Combo Completo - Perna completa + virilha completa + perianal + axilas + buço(Pacote com 8 sessões dinheiro ou pix))', valor: 1250 }];
    assert.equal(oportunidadeDoTexto('Pra virilha completa + perianal: Protocolo de 10 sessões R$ 809,99', tab).procedimento, 'Laser Virilha Completa + Perianal — 10 sessões');
    assert.equal(oportunidadeDoTexto('Peito e barriga: 10 sessões por R$ 809,99', tab).procedimento, 'Laser Peito e Barriga — 10 sessões');
    assert.match(oportunidadeDoTexto('O Combo Completo (perna, virilha, axilas e buço) fica R$ 1.250,00 no Pix', tab).procedimento, /^Combo Completo/);
});

test('sem valor, sem oportunidade', () => {
    assert.equal(oportunidadeDoTexto('Qual região você quer tratar?', TABELA), null);
    assert.equal(oportunidadeDoTexto('em até 8x de R$ 156,25', TABELA), null);
});

const t = (min) => new Date(Date.UTC(2026, 11, 16, 12, 0) + min * 60000).toISOString().replace('T', ' ').slice(0, 19);
const conv = (...l) => l.map(([direction, message, sent_by], i) => ({ id: 'm' + i, direction, message, sent_by: sent_by || (direction === 'out' ? 'ia' : null), timestamp: t(i) }));

test('pega a última resposta com valor, juntando as mensagens seguidas', () => {
    const c = conv(['in', 'oi'], ['out', 'Fica R$ 274,99'], ['in', 'e o de 10?'],
        ['out', 'Te entendo!'], ['out', 'O de 10 sessões fica R$ 494,99'], ['out', 'E o de 5 R$ 274,99'], ['in', 'vou pensar']);
    const u = ultimaOfertaDaConversa(c);
    assert.equal(u.msg_id, 'm4');
    assert.equal(u.autor, 'ia');
    assert.equal(oportunidadeDoTexto(u.texto, TABELA).valor_cents, 49499);
});

test('valor da equipe conta; template e follow-up não', () => {
    assert.equal(ultimaOfertaDaConversa(conv(['in', 'oi'], ['out', 'Fica R$ 850', 'mika'])).autor, 'mika');
    assert.equal(ultimaOfertaDaConversa(conv(['out', '📋 _Template: promo_ Limpeza por R$ 150', 'admin'], ['in', 'quero'])), null);
    assert.equal(ultimaOfertaDaConversa(conv(['in', 'oi'], ['out', 'Promo R$ 99', 'followup'])), null);
});

test('situação vem da etapa do lead', () => {
    assert.equal(situacaoDaOportunidade('col-orcado'), 'aberta');
    assert.equal(situacaoDaOportunidade('col-negociando'), 'aberta');
    assert.equal(situacaoDaOportunidade('col-agendado'), 'ganha');
    assert.equal(situacaoDaOportunidade('col-ganho'), 'ganha');
    assert.equal(situacaoDaOportunidade('col-perdido'), 'parada');
});

test('sem a região na mensagem do valor, desempata pelo que veio antes', () => {
    const tab = [{ nome: 'Laser Peito e Barriga — 10 sessões', valor: 809.99 }, { nome: 'Laser Virilha Completa + Perianal — 10 sessões', valor: 809.99 }];
    assert.equal(oportunidadeDoTexto('O recomendado é o protocolo de 10 sessões por R$ 809,99', tab, 'quero fazer a virilha').procedimento, 'Laser Virilha Completa + Perianal — 10 sessões');
    const c = conv(['in', 'oi'], ['out', 'Qual região?'], ['in', 'virilha'], ['out', 'O recomendado é o protocolo de 10 sessões por R$ 809,99']);
    const u = ultimaOfertaDaConversa(c);
    assert.equal(oportunidadeDoTexto(u.texto, tab, u.contexto).procedimento, 'Laser Virilha Completa + Perianal — 10 sessões');
});

