import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ctx = {};
vm.runInNewContext(fs.readFileSync(new URL('../notas-lead.js', import.meta.url), 'utf8'), { globalThis: ctx, window: ctx });

const ANUNCIO = '[Lead de Anúncio Meta]\nTítulo do Anúncio: Converse conosco\nDescrição: Linha 1\n\nLinha 2 com parágrafo\nLink: https://x.com';

test('bloco do anúncio fica à parte, mesmo com parágrafos dentro', () => {
    const { anuncio, notas } = ctx.lerNotas(ANUNCIO + '\n\nPrefere manhã');
    assert.match(anuncio, /^\[Lead de Anúncio Meta\][\s\S]*Link: https:\/\/x\.com$/);
    assert.equal(notas.length, 1);
    assert.equal(notas[0].texto, 'Prefere manhã');
});

test('texto antigo: cada parágrafo e cada aviso do sistema vira um cartão', () => {
    const t = 'Prefere manhã\nrecebe dia 5\n\nTem medo de dor\n🤖 IA de vendas: pronto pra fechar em 17/12/2026, 10:20:00 — assumir conversa.\n✅ Atendimento encerrado por ana em 18/12/2026, 09:00:00 — devolvido pra fila e pra IA.';
    const { notas } = ctx.lerNotas(t);
    assert.deepEqual([...notas.map(n => n.tipo)], ['equipe', 'equipe', 'sistema', 'sistema']);
    assert.equal(notas[0].texto, 'Prefere manhã\nrecebe dia 5');
    assert.equal(notas[2].data, '17/12/2026');
    assert.equal(notas[2].hora, '10:20');
});

test('nota da equipe com cabeçalho: autor, data, estrela e parágrafos', () => {
    const t = '🗒️ Ana Paula · 18/12/2026 14:02 ★\nLigar à tarde\n\nconfirmar CPF\n\n🗒️ Bia · 18/12/2026 15:10\nMandou foto';
    const { notas } = ctx.lerNotas(t);
    assert.equal(notas.length, 2);
    assert.equal(notas[0].autor, 'Ana Paula');
    assert.equal(notas[0].fixada, true);
    assert.equal(notas[0].texto, 'Ligar à tarde\n\nconfirmar CPF');
    assert.equal(notas[1].fixada, false);
});

test('ler e escrever de volta não perde nada', () => {
    const t = ANUNCIO + '\n\nPrefere manhã\n\n🤖 aviso em 17/12/2026, 10:20:00\n\n🗒️ Ana · 18/12/2026 14:02 ★\nLigar à tarde';
    const lido = ctx.lerNotas(t);
    const escrito = ctx.escreverNotas(lido.anuncio, lido.notas);
    assert.equal(escrito, t);
    const relido = ctx.lerNotas(escrito);
    assert.deepEqual(JSON.parse(JSON.stringify(relido)), JSON.parse(JSON.stringify(lido)));
});

test('aviso do sistema acrescentado depois de uma nota vira cartão próprio', () => {
    const t = '🗒️ Ana · 18/12/2026 14:02\nLigar à tarde\n🚫 Atendimento finalizado por bia em 18/12/2026, 16:00:00 — lead descartado.';
    const { notas } = ctx.lerNotas(t);
    assert.deepEqual([...notas.map(n => n.tipo)], ['equipe', 'sistema']);
    assert.equal(notas[0].texto, 'Ligar à tarde');
});

test('fixadas primeiro, depois as mais novas', () => {
    const notas = [{ idx: 0, fixada: false }, { idx: 1, fixada: true }, { idx: 2, fixada: false }];
    assert.deepEqual([...ctx.ordemDeExibicao(notas)].map(n => n.idx), [1, 2, 0]);
});

test('cartões: texto escapado, data curta e botão de nova nota', () => {
    const html = ctx.notasLeadHTML({ id: 'L1', notas: '🗒️ Ana · 18/12/2026 14:02\n<b>oi</b>' });
    assert.match(html, /nl-novo/);
    assert.match(html, /&lt;b&gt;oi&lt;\/b&gt;/);
    assert.match(html, /18 dez 2026 · Ana/);
    assert.match(html, /notaLeadEditar\('L1', 0\)/);
    assert.equal(ctx.notasLeadHTML({ id: 'L2', notas: '' }, { editavel: false }), '');
});
