import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { lerJsonDaIa, recuoAposErro } from '../ia-json.js';

test('lê array de objetos, com ou sem ```json', () => {
    assert.equal(lerJsonDaIa('[{"i":1,"oportunidade":true},{"i":2,"oportunidade":false}]', 'array').length, 2);
    assert.equal(lerJsonDaIa('```json\n[{"i":1}]\n```', 'array')[0].i, 1);
    assert.deepEqual(lerJsonDaIa('[]', 'array'), []);
});

test('lê objeto com texto em volta', () => {
    assert.equal(lerJsonDaIa('Aqui está:\n{"resumo_geral":"ok"}').resumo_geral, 'ok');
});

test('resposta vazia ou cortada é erro, não "nada encontrado"', () => {
    assert.throws(() => lerJsonDaIa('', 'array'));
    assert.throws(() => lerJsonDaIa('[{"i":1,"motivo":"cor', 'array'));
});

test('depois de um erro a próxima tentativa é em 1h, nunca no minuto seguinte', () => {
    for (const intervalo of [1, 8, 12, 48]) {
        const faltaMs = intervalo * 3600000 + recuoAposErro(intervalo);
        assert.equal(faltaMs, 3600000);
    }
});

test('rotinas do tick registram a tentativa antes de chamar a IA e leem o texto cru', () => {
    const src = fs.readFileSync(new URL('../api-server.js', import.meta.url), 'utf8');
    for (const nome of ['opportunitiesTick', 'aiInsightsTick']) {
        const ini = src.indexOf(`async function ${nome}`);
        const corpo = src.slice(ini, src.indexOf('\napp.', ini));
        const registro = corpo.indexOf('await stampLastRun(recuoAposErro(');
        const chamada = corpo.indexOf('callGeminiCopilot(');
        assert.ok(registro > 0 && registro < chamada, nome);
        assert.match(corpo, /cru: true/, nome);
    }
});
