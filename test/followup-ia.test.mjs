// node --test test/followup-ia.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    anguloDoPasso, perfilParaTexto, followupIaRule, limparTextoFollowup,
    rascunhoAindaValido, baloesDoFollowup, BALOES_MAX, SEM_FOLLOWUP, FOLLOWUP_IA_PEDIDO,
} from '../followup-ia.js';

test('ângulo de cada lembrete da cascata', () => {
    assert.equal(anguloDoPasso(0, 3), 'retomar');
    assert.equal(anguloDoPasso(1, 3), 'novidade');
    assert.equal(anguloDoPasso(2, 3), 'despedida');
    assert.equal(anguloDoPasso(0, 1), 'retomar');
    assert.equal(anguloDoPasso(1, 2), 'despedida');
    assert.equal(anguloDoPasso(5, 3), 'despedida');
});

test('perfil vira texto, com listas guardadas em JSON', () => {
    assert.equal(perfilParaTexto(null), '');
    assert.equal(perfilParaTexto({ interesse: '', duvidas: '[]' }), '');
    const t = perfilParaTexto({
        interesse: 'Depilação a laser', outros_interesses: '["Remoção de vasinhos"]',
        duvidas: '["dói?","quantas sessões"]', situacao: 'achou_caro', resumo: 'Quer axilas, tem pouco pelo.',
    });
    assert.match(t, /Procura: Depilação a laser/);
    assert.match(t, /Também comentou: Remoção de vasinhos/);
    assert.match(t, /dói\?; quantas sessões/);
    assert.match(t, /Situação: achou caro/);
    assert.match(t, /axilas/);
    assert.equal(perfilParaTexto({ duvidas: 'não é json' }), '');
});

test('regra traz passo, ângulo, nome e as proibições', () => {
    const r = followupIaRule({ passoIdx: 1, total: 3, nome: 'Socorro Moreira', perfil: { interesse: 'Depilação a laser' } });
    assert.match(r, /Lembrete 2 de 3/);
    assert.match(r, /MEIO da sequência/);
    assert.match(r, /primeiro nome dele é Socorro\./);
    assert.match(r, /ainda tem interesse\?/);
    assert.match(r, new RegExp(SEM_FOLLOWUP));
    assert.match(r, /Procura: Depilação a laser/);
    assert.doesNotMatch(followupIaRule({ passoIdx: 0, total: 3, nome: '' }), /primeiro nome/);
    assert.match(FOLLOWUP_IA_PEDIDO, /não é do paciente/);
    const fu1 = followupIaRule({ passoIdx: 0, total: 3, nome: 'Ana' });
    assert.match(fu1, /PROVA SOCIAL/);
    assert.match(fu1, /buscar_imagem_resultado/);
    assert.match(fu1, /ia PENSAR|ia pensar|PENSAR/);
    assert.match(followupIaRule({ passoIdx: 2, total: 3, nome: 'Ana' }), /ultimato/i);
});

test('limpa o texto da IA e recusa o que não serve', () => {
    assert.equal(limparTextoFollowup('  "Oi, Socorro! Ficou alguma dúvida sobre as axilas?"  '), 'Oi, Socorro! Ficou alguma dúvida sobre as axilas?');
    assert.equal(limparTextoFollowup('Mensagem: Oi!'), 'Oi!');
    assert.equal(limparTextoFollowup(SEM_FOLLOWUP), '');
    assert.equal(limparTextoFollowup('SEM_FOLLOWUP.'), '');
    assert.equal(limparTextoFollowup(''), '');
    assert.equal(limparTextoFollowup('Oi {{nome}}'), '');
    assert.equal(limparTextoFollowup('[PERFIL DO LEAD] ...'), '');
    assert.equal(limparTextoFollowup('a'.repeat(901)), '');
});

test('rascunho vale só com janela aberta e sem resposta depois dele', () => {
    const agoraMs = Date.parse('2026-12-15T15:00:00Z');
    assert.equal(rascunhoAindaValido({ criadoEm: '2026-12-15 14:00:00', ultimaEntrada: '2026-12-15 10:00:00', agoraMs }).ok, true);
    const respondeu = rascunhoAindaValido({ criadoEm: '2026-12-15 14:00:00', ultimaEntrada: '2026-12-15 14:30:00', agoraMs });
    assert.equal(respondeu.ok, false);
    assert.match(respondeu.motivo, /respondeu/);
    const fechou = rascunhoAindaValido({ criadoEm: '2026-12-15 14:00:00', ultimaEntrada: '2026-12-14 14:59:00', agoraMs });
    assert.equal(fechou.ok, false);
    assert.match(fechou.motivo, /24h/);
    assert.equal(rascunhoAindaValido({ criadoEm: '2026-12-15 14:00:00', ultimaEntrada: null, agoraMs }).ok, false);
});

test("follow-up do laser que parou na marcação é curto e oferece horário", async () => {
    const { followupIaRule } = await import("../followup-ia.js");
    const r = followupIaRule({ passoIdx: 0, total: 3, nome: "Cristiele", perfil: null });
    assert.match(r, /DEPILAÇÃO A LASER que parou na hora de marcar/);
    assert.match(r, /1 ou 2 frases, sem recontar a conversa/);
});

test('follow-up sai em balões: um por bloco, no máximo 3', () => {
    assert.deepEqual(baloesDoFollowup('Oi, Airan! Tudo bem?\n\nLembrei da sua limpeza de pele.\n\nÉ isso que você procura? 😊'),
        ['Oi, Airan! Tudo bem?', 'Lembrei da sua limpeza de pele.', 'É isso que você procura? 😊']);
    // Linha em branco com espaços e quebras simples dentro do bloco.
    assert.deepEqual(baloesDoFollowup('  Oi!\n   \nLinha 1\nLinha 2  '), ['Oi!', 'Linha 1\nLinha 2']);
    // Passou de 3: o excedente vai junto no último.
    assert.deepEqual(baloesDoFollowup('a\n\nb\n\nc\n\nd'), ['a', 'b', 'c\n\nd']);
    assert.equal(BALOES_MAX, 3);
    assert.deepEqual(baloesDoFollowup(''), []);
    assert.deepEqual(baloesDoFollowup('Só uma frase'), ['Só uma frase']);
});

test('formato pede balões curtos, com a pergunta sozinha no último', () => {
    const r = followupIaRule({ passoIdx: 0, total: 3, nome: 'Airan', perfil: null });
    assert.match(r, /2 ou 3 balões curtos/);
    assert.match(r, /O último balão é só a pergunta/);
    assert.doesNotMatch(r, /uma única mensagem de WhatsApp/);
});
