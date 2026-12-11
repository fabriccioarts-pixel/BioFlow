// node --test test/ia-retoma-ao-ligar.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../api-server.js', import.meta.url), 'utf8');

test('a trava da mensagem só é gravada depois de checar se a IA está ligada', () => {
    const i = src.indexOf('async function handleWhatsappAiAutoReply(');
    assert.ok(i > 0);
    const corpo = src.slice(i, src.indexOf('callGeminiForWhatsappReply(phone)', i));
    const trava = corpo.indexOf("INSERT OR IGNORE INTO ai_reply_claims");
    assert.ok(trava > 0, 'trava não encontrada');
    assert.ok(corpo.indexOf('Number(lead.ai_enabled) !== 1') < trava, 'IA desligada tem que sair antes da trava');
    assert.ok(corpo.indexOf("whatsapp_ai_enabled") < trava, 'IA desligada geral tem que sair antes da trava');
    assert.ok(corpo.indexOf("['col-entrada', 'col-contatado'].includes(lead.column_id)") < trava, 'coluna fora da IA tem que sair antes da trava');
});

test('"Ligar IA" do menu usa a mesma devolução do botão do topo', () => {
    const js = fs.readFileSync(new URL('../wa_chat_logic.js', import.meta.url), 'utf8');
    assert.match(js, /act === 'ai-on' && window\.currentActiveChat && typeof handOverChatToAi === 'function'/);
});
