import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ctx = { document: { addEventListener() {} } };
vm.runInNewContext(fs.readFileSync(new URL('../acessos.js', import.meta.url), 'utf8'), { globalThis: ctx, window: ctx, document: ctx.document });
const agora = Date.parse('2026-12-18T15:00:00Z');

test('sessão aberta: não encerrada e com menos de 12 h', () => {
    assert.equal(ctx.sessaoAberta({ criada_em: '2026-12-18 10:00:00' }, agora), true);
    assert.equal(ctx.sessaoAberta({ criada_em: '2026-12-18 02:00:00' }, agora), false);
    assert.equal(ctx.sessaoAberta({ criada_em: '2026-12-18 10:00:00', encerrada_em: '2026-12-18 11:00:00' }, agora), false);
});

test('tempo relativo em português', () => {
    assert.equal(ctx.tempoRelativo('2026-12-18 14:59:40', agora), 'agora');
    assert.equal(ctx.tempoRelativo('2026-12-18 14:48:00', agora), 'há 12 min');
    assert.equal(ctx.tempoRelativo('2026-12-18 12:00:00', agora), 'há 3 h');
    assert.equal(ctx.tempoRelativo('2026-12-17 12:00:00', agora), 'ontem');
});

test('janela: este aparelho sem botão de encerrar, outra sessão com botão, histórico à parte', () => {
    const d = new Date(Date.now() - 3600e3).toISOString().slice(0, 19).replace('T', ' ');
    const html = ctx.conteudoHTML({ atual: 'a', admin: false, falhas: [], sessoes: [
        { id: 'a', username: 'ana', criada_em: d, ultimo_uso: d, aparelho: 'Chrome no Windows' },
        { id: 'b', username: 'ana', criada_em: d, ultimo_uso: d, aparelho: 'Safari no iPhone' },
        { id: 'c', username: 'ana', criada_em: d, encerrada_em: d, motivo_fim: 'saiu', aparelho: 'Chrome no Windows' },
    ] }, 'sessoes');
    assert.match(html, /Este aparelho/);
    assert.match(html, /data-encerrar="b"/);
    assert.doesNotMatch(html, /data-encerrar="a"/);
    assert.doesNotMatch(html, /data-encerrar="c"/);
    assert.match(html, /Sair dos meus outros aparelhos/);
    assert.match(html, /· saiu/);
});
