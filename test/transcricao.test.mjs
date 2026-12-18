import test from 'node:test';
import assert from 'node:assert/strict';
import { origemDoAudio, textoDaResposta, linhasDeContatos, PROMPT_TRANSCRICAO } from '../transcricao.js';

test('áudio recebido vem da Meta; áudio enviado vem do data URL', () => {
    assert.deepEqual(origemDoAudio('[FILE:Áudio.ogg]/api/whatsapp/media/1629435798888875.ogg'), { tipo: 'meta', mediaId: '1629435798888875' });
    const d = origemDoAudio('[FILE:audio.webm]\ndata:audio/webm;codecs=opus;base64,AAAB');
    assert.equal(d.tipo, 'data'); assert.equal(d.mimeType, 'audio/webm'); assert.equal(d.data, 'AAAB');
    assert.equal(origemDoAudio('[FILE:Imagem.jpg]/api/whatsapp/media/123456.jpg'), null);
    assert.equal(origemDoAudio(''), null);
});

test('texto da resposta do Gemini, sem aspas em volta', () => {
    assert.equal(textoDaResposta({ candidates: [{ content: { parts: [{ text: '"Oi, quero saber o valor"' }] } }] }), 'Oi, quero saber o valor');
    assert.equal(textoDaResposta({}), '');
});

test('prompt pede só o texto falado, em português', () => {
    assert.match(PROMPT_TRANSCRICAO, /português do Brasil/);
    assert.match(PROMPT_TRANSCRICAO, /\[sem fala\]/);
});

test('contatos encaminhados: uma linha por contato', () => {
    const linhas = linhasDeContatos([
        { name: { formatted_name: 'Fatima Santos Barreiras' }, phones: [{ phone: '+55 61 99999-0000' }] },
        { name: { first_name: 'Ana', last_name: 'Lima' }, phones: [{ wa_id: '5561988887777' }] },
        { name: { formatted_name: 'Sem [número]' } },
    ]);
    assert.equal(linhas, '👤 [Contato: Fatima Santos Barreiras - +55 61 99999-0000]\n👤 [Contato: Ana Lima - 5561988887777]\n👤 [Contato: Sem  número]');
    assert.equal(linhasDeContatos(undefined), '👤 [Contato: Contato]');
});
