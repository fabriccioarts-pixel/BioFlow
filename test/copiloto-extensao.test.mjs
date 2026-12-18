// Nati copiloto (extensão do WhatsApp Web): a conversa vem da extensão, não do banco.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const api = fs.readFileSync(new URL('../api-server.js', import.meta.url), 'utf8');

test('draft-reply aceita a conversa enviada pela extensão', () => {
    assert.match(api, /Array\.isArray\(req\.body\.mensagens\) \? copilotTranscriptExterno\(req\.body\.mensagens\) : null/);
    assert.match(api, /if \(!phone && externas === null\) return res\.status\(400\)/);
});

test('conversa externa é cortada e passa pelo filtro de dados', () => {
    assert.match(api, /mensagens\.slice\(-16\)/);
    assert.match(api, /copilotRedact\(m\.texto\.slice\(0, 600\)\)/);
});
