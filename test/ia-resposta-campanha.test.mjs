// node --test test/ia-resposta-campanha.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { respostaACampanha, respostaCampanhaRule, nomeDoTemplate } from '../ia-resposta-campanha.js';

const TEMPLATE = '📋 _Template: campanha_interna_c02_\nOi, Leandro, tudo bem? Aqui é o Fabrício, da Natuclinic 😊\n\nA Dra. Débora pediu que eu falasse com alguns pacientes que já cuidam da pele com a gente, e tenho uma pergunta rápida para você.\n\nPosso te perguntar? Se preferir não receber esse tipo de mensagem, é só me avisar.';

// Conversa real do Leandro (a que motivou a regra), até a resposta dele.
const leandro = [
    { direction: 'out', message: '📋 _Template: recuperacao_limpeza_de_pele_1_\nOi, Leandro Sampaio Martins! ✨ Sua pele também precisa de manutenção.' },
    { direction: 'out', message: TEMPLATE },
    { direction: 'in', message: 'qual a pergunta?' },
];

test('lê o nome do template nos dois formatos do histórico', () => {
    assert.equal(nomeDoTemplate(TEMPLATE), 'campanha_interna_c02');
    assert.equal(nomeDoTemplate('📋 Template enviado: *hello_world*'), 'hello_world');
    assert.equal(nomeDoTemplate('Oi, tudo bem?'), '');
});

test('caso real: "qual a pergunta?" depois da campanha liga a regra, com o texto da campanha', () => {
    const c = respostaACampanha(leandro);
    assert.equal(c.template, 'campanha_interna_c02');
    assert.match(c.texto, /pergunta rápida/);
    assert.doesNotMatch(c.texto, /_Template:/);
    const regra = respostaCampanhaRule(leandro);
    assert.match(regra, /RESPOSTA A UMA CAMPANHA/);
    assert.match(regra, /NÃO peça foto/);
    assert.match(regra, /UMA mensagem só/);
});

test('figurinha como resposta ainda conta como resposta à campanha', () => {
    const rows = [...leandro,
        { direction: 'out', message: 'A Dra. Débora queria saber como está a sua pele ultimamente! ✨' },
        { direction: 'in', message: '[FILE:Figurinha.webp]/api/whatsapp/media/1.webp' }];
    assert.ok(respostaACampanha(rows));
});

test('sem resposta do paciente ainda: não liga', () => {
    assert.equal(respostaCampanhaRule([{ direction: 'out', message: TEMPLATE }]), '');
});

test('conversa já andou (mais de 3 respostas): volta o fluxo normal', () => {
    const rows = [{ direction: 'out', message: TEMPLATE },
        ...['oi', 'pode', 'minha pele tá oleosa', 'quanto custa?'].map(m => ({ direction: 'in', message: m }))];
    assert.equal(respostaACampanha(rows), null);
});

test('template no meio de um atendimento (paciente já tinha falado antes): não liga', () => {
    const rows = [
        { direction: 'in', message: 'quero saber da limpeza de pele' },
        { direction: 'out', message: 'Claro! Você prefere manhã ou tarde?' },
        { direction: 'out', message: '📋 _Template: retorno_ia_\nOi! Passando pra retomar nossa conversa.' },
        { direction: 'in', message: 'oi, pode ser de manhã' },
    ];
    assert.equal(respostaACampanha(rows), null);
});

test('conversa comum sem template: não liga', () => {
    assert.equal(respostaCampanhaRule([{ direction: 'in', message: 'olá' }]), '');
});
