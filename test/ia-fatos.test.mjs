// node --test test/ia-fatos.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { WHATSAPP_AI_FATOS_RULE, FRASE_ESPECIALISTA_CONFIRMA } from '../ia-fatos.js';

test('a regra cobre cada fato que a Nati inventou nas simulações', () => {
    for (const trecho of ['mL', 'quanto dura o resultado', 'mesmo dia', 'revisão', 'dói', 'formação', 'controla as bactérias', 'amamentação', 'marca do produto', 'NÃO vale pra outro']) {
        assert.ok(WHATSAPP_AI_FATOS_RULE.includes(trecho), `faltou: ${trecho}`);
    }
});

test('dá a frase pronta, no máximo uma vez, só quando perguntam', () => {
    assert.ok(WHATSAPP_AI_FATOS_RULE.includes(FRASE_ESPECIALISTA_CONFIRMA));
    assert.match(WHATSAPP_AI_FATOS_RULE, /no máximo UMA vez na conversa/);
    assert.match(WHATSAPP_AI_FATOS_RULE, /Só se o paciente PERGUNTAR/);
});

test('proíbe insinuar desconto não documentado e a pergunta de nota fiscal', () => {
    assert.match(WHATSAPP_AI_FATOS_RULE, /condições especiais/);
    assert.match(WHATSAPP_AI_FATOS_RULE, /nota fiscal/);
    assert.match(WHATSAPP_AI_FATOS_RULE, /só existe onde este prompt der o valor com desconto/);
});

test('entra no prompt do WhatsApp depois das regras de venda e anti-repetição', () => {
    const src = fs.readFileSync(new URL('../api-server.js', import.meta.url), 'utf8');
    // Desde 17/12/2026 o prompt é regrasFixas + destaConversa (cache do Gemini):
    // os fatos ficam nas regras fixas, depois das regras de venda e da
    // anti-repetição fixa; a pergunta pendente (que muda por conversa) vai no fim.
    const i = src.indexOf('const regrasFixas = ');
    assert.ok(i > 0, 'montagem do prompt não encontrada');
    const montagem = src.slice(i, src.indexOf(';', i));
    const pos = (s) => montagem.indexOf(s);
    assert.ok(pos('WHATSAPP_AI_FATOS_RULE') > 0, 'a regra não entra no prompt');
    assert.ok(pos('WHATSAPP_AI_FATOS_RULE') > pos('behaviorRule'));
    assert.ok(pos('WHATSAPP_AI_FATOS_RULE') > pos('WHATSAPP_AI_NAO_REPETIR_RULE'));
    const j = src.indexOf('const destaConversa = ', i);
    assert.ok(src.slice(j, src.indexOf(';', j)).includes('perguntaPendenteRule'));
    assert.match(src, /import \{ WHATSAPP_AI_FATOS_RULE \} from '\.\/ia-fatos\.js';/);
});
