import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// notif-filtro.js é script comum do navegador: roda num contexto isolado.
const ctx = {};
vm.runInNewContext(fs.readFileSync(new URL('../notif-filtro.js', import.meta.url), 'utf8'), { globalThis: ctx, window: ctx });
const cat = (message, extra = {}) => ctx.categoriaNotif({ message, ...extra });

test('as 4 abas, Geral primeiro', () => {
    assert.deepEqual([...ctx.NOTIF_FILTROS.map(f => f.rotulo)], ['Geral', 'Esperando resposta', 'Pronto pra fechar', 'Próximas ações']);
});

test('lead respondeu e pedido de atendimento = esperando resposta', () => {
    assert.equal(cat('', { kind: 'reply' }), 'esperando');
    assert.equal(cat('🤝 Fluxo de atendimento: pediu humano — Ana'), 'esperando');
});

test('qualificado pela IA e oportunidade = pronto pra fechar', () => {
    assert.equal(cat('🎯 Ana — pronto pra fechar, assumir a conversa'), 'pronto');
    assert.equal(cat('🎯 Ana está qualificada — pronta pra atender'), 'pronto');
    assert.equal(cat('💰 Bia: quer fechar o pacote — mandar o Pix'), 'pronto');
});

test('tarefas da equipe = próximas ações', () => {
    assert.equal(cat('Follow-up da Nati para Rafaela esperando aprovação no chat.'), 'acao');
    assert.equal(cat('📝 LANÇAR NO AMIGO: Ana, botox dia 20.'), 'acao');
    assert.equal(cat('⚠️ Ana faltou à consulta de 18/12 às 10:00 — remarcar'), 'acao');
    assert.equal(cat('🗑️ Ana pediu a exclusão dos dados (LGPD) — concluir até 20/12'), 'acao');
    assert.equal(cat('🗓️ IA programou retorno para Ana em 20/12 10:00'), 'acao');
});

test('avisos do sistema ficam só no Geral', () => {
    assert.equal(cat('🌱 Novo lead: Ana — WhatsApp'), 'geral');
    assert.equal(cat('📅 Ana agendou 20/12 — movido para Agendado'), 'geral');
    assert.equal(cat('fabricio entrou no sistema'), 'geral');
    assert.equal(ctx.categoriaNotif(null), 'geral');
});
