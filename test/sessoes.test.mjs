import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resumoAparelho, sessaoValida, precisaGravarUso, ipDaRequisicao, ROTAS_DURANTE_TROCA } from '../sessoes.js';

test('aparelho em português a partir do navegador', () => {
    assert.equal(resumoAparelho('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'), 'Chrome no Windows');
    assert.equal(resumoAparelho('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'), 'Safari no iPhone');
    assert.equal(resumoAparelho('Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36 EdgA/1 Edg/131'), 'Edge no Android');
    assert.equal(resumoAparelho(''), 'Aparelho desconhecido');
});

test('sessão encerrada, sem usuário ou inexistente não vale', () => {
    assert.equal(sessaoValida(null), null);
    assert.equal(sessaoValida({ id: 's', username: 'ana', encerrada_em: '2026-12-18 10:00:00' }), null);
    const s = sessaoValida({ id: 's', username: 'ana', role: 'admin', must_change_password: 1 });
    assert.equal(s.role, 'admin');
    assert.equal(s.trocarSenha, true);
    assert.equal(sessaoValida({ id: 's', username: 'bia' }).role, 'user');
});

test('último uso só é regravado a cada 5 minutos', () => {
    const agora = Date.parse('2026-12-18T12:00:00Z');
    assert.equal(precisaGravarUso('2026-12-18 11:58:00', agora), false);
    assert.equal(precisaGravarUso('2026-12-18 11:54:00', agora), true);
    assert.equal(precisaGravarUso(null, agora), true);
});

test('IP vem do primeiro x-forwarded-for', () => {
    assert.equal(ipDaRequisicao({ headers: { 'x-forwarded-for': '200.1.2.3, 10.0.0.1' } }), '200.1.2.3');
    assert.equal(ipDaRequisicao({ headers: {}, socket: { remoteAddress: '::1' } }), '::1');
});

test('durante a troca obrigatória só a troca e o sair passam', () => {
    assert.deepEqual([...ROTAS_DURANTE_TROCA].sort(), ['/change-password', '/logout']);
});

test('servidor: sessão no login, conferida a cada pedido e encerrada ao sair/trocar senha/excluir', () => {
    const src = fs.readFileSync(new URL('../api-server.js', import.meta.url), 'utf8');
    assert.match(src, /jwt\.sign\(\{ \.\.\.user, sid \}/);
    assert.match(src, /if \(!dados \|\| !dados\.sid\) return res\.status\(401\)/);
    assert.match(src, /code: 'TROCAR_SENHA'/);
    assert.match(src, /encerrarSessoes\(\{ sid: req\.user\.sid, motivo: 'saiu' \}\)/);
    assert.match(src, /encerrarSessoes\(\{ username, exceto: req\.user\.sid, motivo: 'senha trocada' \}\)/);
    assert.match(src, /usuário excluído por/);
    // pagamento: Efí sem confirmação não dá baixa; Asaas exige a chave
    assert.match(src, /return \{ chargeId: String\(ev\.txid\), status: 'pendente', pagoEm: null \}/);
    assert.match(src, /if \(!tok \|\| req\.get\('asaas-access-token'\) !== tok\)/);
});

test('cabeçalhos de segurança em todo o site, com microfone liberado pro áudio', () => {
    const v = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
    const h = Object.fromEntries(v.headers[0].headers.map(x => [x.key, x.value]));
    assert.equal(v.headers[0].source, '/(.*)');
    assert.equal(h['X-Frame-Options'], 'SAMEORIGIN');
    assert.equal(h['X-Content-Type-Options'], 'nosniff');
    assert.match(h['Permissions-Policy'], /microphone=\(self\)/);
});
