import test from 'node:test';
import assert from 'node:assert/strict';
import { idDaFigurinha, pareceFigurinha, listaDoPainel, FIGURINHA_MAX_BYTES } from '../figurinhas.js';

test('acha o ID da Meta no caminho da figurinha', () => {
    assert.equal(idDaFigurinha('/api/whatsapp/media/1234567890.webp'), '1234567890');
    assert.equal(idDaFigurinha('[FILE:Figurinha.webp]/api/whatsapp/media/987654321.webp'), '987654321');
    assert.equal(idDaFigurinha('1234567890.webp'), '1234567890');
    assert.equal(idDaFigurinha('/api/whatsapp/media/1234567890.jpg'), null);
    assert.equal(idDaFigurinha(''), null);
});

test('só guarda webp de tamanho de figurinha', () => {
    assert.ok(pareceFigurinha('image/webp', 30000));
    assert.ok(!pareceFigurinha('image/jpeg', 30000));
    assert.ok(!pareceFigurinha('image/webp', FIGURINHA_MAX_BYTES + 1));
    assert.ok(!pareceFigurinha('image/webp', 0));
});

test('painel: guardadas primeiro, sem repetir a mesma imagem nem o mesmo ID', () => {
    const guardadas = [
        { media_id: '111111', hash: 'a' },
        { media_id: '222222', hash: 'a' }, // mesma imagem reenviada com outro ID
        { media_id: '333333', hash: 'b' },
    ];
    const msgs = ['/api/whatsapp/media/333333.webp', '/api/whatsapp/media/444444.webp', '/api/whatsapp/media/444444.webp'];
    assert.deepEqual(listaDoPainel(guardadas, msgs), [
        '/api/whatsapp/media/111111.webp',
        '/api/whatsapp/media/333333.webp',
        '/api/whatsapp/media/444444.webp',
    ]);
    assert.equal(listaDoPainel([], ['/api/whatsapp/media/555555.webp', '/api/whatsapp/media/666666.webp'], 1).length, 1);
});

test('figurinha no histórico da Nati é reação, não foto', async () => {
    const { ehFigurinhaMsg, FIGURINHA_ROTULO_IA } = await import('../figurinhas.js');
    assert.ok(ehFigurinhaMsg('[FILE:Figurinha.webp]/api/whatsapp/media/123456.webp'));
    assert.ok(!ehFigurinhaMsg('[FILE:foto.jpg]/api/whatsapp/media/123456.jpg'));
    assert.match(FIGURINHA_ROTULO_IA, /figurinha/);
    assert.match(FIGURINHA_ROTULO_IA, /Não é foto/);
    const src = (await import('node:fs')).readFileSync(new URL('../api-server.js', import.meta.url), 'utf8');
    assert.match(src, /ehFigurinhaMsg\(raw\)/);
});
