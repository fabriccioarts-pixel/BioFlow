import test from 'node:test';
import assert from 'node:assert/strict';
import { cifrarToken, decifrarToken } from '../wa-token.js';

test('o acesso volta igual e não aparece no valor guardado', () => {
    const c = cifrarToken('EAA-acesso-teste', 'segredo', '333');
    assert.ok(!c.includes('EAA-acesso'));
    assert.equal(decifrarToken(c, 'segredo', '333'), 'EAA-acesso-teste');
    assert.notEqual(c, cifrarToken('EAA-acesso-teste', 'segredo', '333'));
});

test('não abre com outro segredo, em outro número ou se for alterado', () => {
    const c = cifrarToken('EAA-acesso-teste', 'segredo', '333');
    assert.throws(() => decifrarToken(c, 'outro', '333'));
    assert.throws(() => decifrarToken(c, 'segredo', '444'));
    const p = c.split('.'); p[3] = Buffer.from('trocado').toString('base64');
    assert.throws(() => decifrarToken(p.join('.'), 'segredo', '333'));
    assert.throws(() => decifrarToken('texto-qualquer', 'segredo', '333'));
    assert.throws(() => cifrarToken('x', '', '333'));
});
