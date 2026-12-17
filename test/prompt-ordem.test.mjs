import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// O prompt da Nati começa pelo que é igual em toda conversa (o Gemini cobra
// menos pelo começo que se repete). Guarda contra alguém pôr de volta a hora,
// o anúncio ou o histórico no começo.
const src = fs.readFileSync(new URL('../api-server.js', import.meta.url), 'utf8');

test('o prompt da Nati é regras fixas + o que muda nesta conversa', () => {
    assert.match(src, /const systemPrompt = regrasFixas \+ destaConversa;/);
});

test('nada que muda por conversa ou por minuto entra nas regras fixas', () => {
    const ini = src.indexOf('const regrasFixas = ');
    const fim = src.indexOf('const destaConversa = ', ini);
    assert.ok(ini > 0 && fim > ini);
    const fixas = src.slice(ini, fim);
    for (const variavel of ['nowContext', 'adContext', 'brainRule', 'regraDddParaIa', 'perguntaPendenteRule', 'retomadaRule', 'aberturaRule', 'jaAgendado']) {
        assert.ok(!fixas.includes(variavel), `${variavel} está nas regras fixas`);
    }
});
