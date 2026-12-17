import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Economia de IA de 17/12/2026, agora com os números ajustáveis na janela
// Agente de IA (ver ia-ajustes.js). Guarda contra alguém desfazer sem querer.
const src = fs.readFileSync(new URL('../api-server.js', import.meta.url), 'utf8');

test('Nati lê o número de mensagens, fotos e áudios dos ajustes', () => {
    assert.match(src, /getWhatsappAiHistory\(phone, \(await iaAjustes\(\)\)\.nati_historico, historyMeta, 12\)/);
    assert.match(src, /idxs\.length < ajustesIa\.nati_imagens/);
    assert.match(src, /idxs\.length < ajustesIa\.nati_audios/);
});

test('tarefas de fundo usam o modelo dos ajustes; quem fala com o paciente não', () => {
    for (const o of ['proxima-acao', 'detector-oportunidades', 'insights']) {
        assert.match(src, new RegExp(`origem: '${o}', modelo: await modeloFundo\\(\\)`), o);
    }
    for (const fn of ['perfilChamarIA', 'hojeGeminiJSON', 'followupConversaEncerrada']) {
        const i = src.indexOf(`async function ${fn}(`);
        assert.ok(i > 0, fn);
        assert.ok(src.slice(i, i + 3000).includes('models/${await modeloFundo()}:generateContent'), fn);
    }
    for (const fn of ['callGeminiForWhatsappReply', 'followupTextoDaNati', 'generateRetomadaText']) {
        const i = src.indexOf(`async function ${fn}(`);
        const j = src.indexOf('\nasync function ', i + 10);
        assert.ok(!src.slice(i, j).includes('modeloFundo'), fn);
    }
});

test('perfil: horas e lote vêm dos ajustes', () => {
    const i = src.indexOf('const perfilPendente');
    assert.match(src.slice(i, i + 500), /p\.lead_id IS NULL/);
    assert.match(src.slice(i, i + 500), /datetime\('now', '-\$\{Math\.max\(1, Math\.round\(Number\(horas\) \|\| 4\)\)\} hours'\)/);
    assert.match(src, /perfilPendente\(aj\.perfil_reler_horas\)/);
    assert.match(src, /LIMIT \$\{Math\.max\(1, Math\.round\(Number\(aj\.perfil_lote\) \|\| 12\)\)\}/);
});
