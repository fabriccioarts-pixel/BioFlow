// Caso real 18/12/2026: devolver a conversa pra IA não respondia e transferir
// pra outra conta com o mesmo nome deixava a conversa trancada.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const api = fs.readFileSync(new URL('../api-server.js', import.meta.url), 'utf8');
const chat = fs.readFileSync(new URL('../wa_chat_logic.js', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('trava da mensagem é solta quando a IA não respondeu', () => {
    assert.match(api, /travou = !!\(claim && claim\.meta && claim\.meta\.changes\)/);
    assert.match(api, /if \(travou && !concluiu\) await queryD1\('DELETE FROM ai_reply_claims WHERE wamid = \?'/);
    assert.match(api, /if \(textoCompleto\) concluiu = true;/);
});

test('devolver pra IA conta o que aconteceu de verdade', () => {
    assert.match(api, /resultado = Number\(agora\?\.ai_enabled\) === 0 \? 'passou_equipe' : respondeuAgora \? 'respondeu' : 'nao_respondeu'/);
    assert.match(chat, /_devolvendoParaIa === leadId/);
    assert.match(chat, /passou_equipe: 'A IA leu a conversa e passou de volta pra equipe/);
});

test('chave "Agente de IA" usa o caminho completo', () => {
    assert.match(app, /if \(fone && checked && typeof handOverChatToAi === 'function'\) return handOverChatToAi\(fone\);/);
});

test('conversa trancada pode ser assumida e nomes repetidos mostram a conta', () => {
    assert.match(api, /req\.body && req\.body\.forcar === true/);
    assert.match(chat, /outra conta: /);
    assert.match(fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8'), /onclick="forcarAssumirConversa\(\)"/);
});
