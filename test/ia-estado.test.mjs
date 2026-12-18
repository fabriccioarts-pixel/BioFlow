// node --test test/ia-estado.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../api-server.js', import.meta.url), 'utf8');
const corpo = (nome) => { const i = src.indexOf(`async function ${nome}(`); return src.slice(i, src.indexOf('\n}\n', i)); };

test('a IA marca "escrevendo" só depois da trava e sempre limpa no fim', () => {
    const f = corpo('handleWhatsappAiAutoReply');
    const trava = f.indexOf('INSERT OR IGNORE INTO ai_reply_claims');
    const marca = f.indexOf("iaEstadoMarcar(phone, 'escrevendo')");
    assert.ok(trava > 0 && marca > trava, 'marca depois da trava');
    assert.match(f, /finally \{\s*await iaEstadoLimpar\(phone, estadoToken\);/);
});

test('resposta marcada pra depois aparece como "na_fila"', () => {
    assert.match(corpo('responderOuAgendarIa'), /iaEstadoMarcar\(phone, 'na_fila'\)/);
});

test('o chat devolve ia_estado só na página mais recente e com prazo', () => {
    const i = src.indexOf("app.get('/api/whatsapp/chat/:phone'");
    const rota = src.slice(i, src.indexOf('\n});', i));
    assert.match(rota, /if \(!before\)/);
    assert.match(rota, /-3 minutes/);
    assert.match(rota, /ia_estado, eventos \}\);/);
});

test('o chat desenha o balão fora do HTML das mensagens', () => {
    const js = fs.readFileSync(new URL('../wa_chat_logic.js', import.meta.url), 'utf8');
    assert.match(js, /function renderIaIndicador\(phone\)/);
    assert.match(js, /window\.chatIaEstado = json\.ia_estado \|\| null;/);
});
