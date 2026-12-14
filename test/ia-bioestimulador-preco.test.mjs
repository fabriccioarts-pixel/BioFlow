import test from 'node:test';
import assert from 'node:assert/strict';
import { respostaBioestimuladorParaIa } from '../ia-grupos-preco.js';
const f = { formatar: (v) => `R$ ${v}` };
test('bioestimulador facial: sempre a partir de 1.200', () => {
    for (const p of ['bioestimulador', 'Bioestimulador de colágeno', 'bio estimulador facial', 'bioestimulador no rosto']) assert.equal(respostaBioestimuladorParaIa(p, f).valor, 'a partir de R$ 1200', p);
    for (const p of ['bioestimulador Radiesse', 'Bioestimulador Elleva Plus Face e Pescoço', 'bioestimulador glúteo', 'botox', 'preenchimento labial']) assert.equal(respostaBioestimuladorParaIa(p, f), null, p);
});
