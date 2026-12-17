import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Economia de IA de 17/12/2026: guarda contra alguém desfazer sem querer.
const src = fs.readFileSync(new URL('../api-server.js', import.meta.url), 'utf8');

test('Nati recebe 20 mensagens da conversa', () => {
    assert.match(src, /const NATI_HISTORICO_MSGS = 20;/);
    assert.match(src, /getWhatsappAiHistory\(phone, NATI_HISTORICO_MSGS, historyMeta, 12\)/);
});

test('tarefas de fundo usam o Flash-Lite; quem fala com o paciente não', () => {
    assert.match(src, /const MODELO_FUNDO = 'gemini-3\.5-flash-lite';/);
    for (const o of ['proxima-acao', 'detector-oportunidades', 'insights']) {
        assert.match(src, new RegExp(`origem: '${o}', modelo: MODELO_FUNDO`), o);
    }
    for (const fn of ['perfilChamarIA', 'hojeGeminiJSON', 'followupConversaEncerrada']) {
        const i = src.indexOf(`async function ${fn}(`);
        assert.ok(i > 0, fn);
        assert.ok(src.slice(i, i + 3000).includes('models/${MODELO_FUNDO}:generateContent'), fn);
    }
    for (const fn of ['callGeminiForWhatsappReply', 'followupTextoDaNati', 'generateRetomadaText']) {
        const i = src.indexOf(`async function ${fn}(`);
        const j = src.indexOf('\nasync function ', i + 10);
        assert.ok(!src.slice(i, j).includes('MODELO_FUNDO'), fn);
    }
});

test('perfil relê a mesma conversa no máximo a cada 4 h', () => {
    assert.match(src, /const PERFIL_RELER_HORAS = 4;/);
    const i = src.indexOf('const PERFIL_PENDENTE');
    assert.match(src.slice(i, i + 400), /p\.lead_id IS NULL/);
    assert.match(src.slice(i, i + 400), /p\.updated_at <= datetime\('now', '-\$\{PERFIL_RELER_HORAS\} hours'\)/);
});
