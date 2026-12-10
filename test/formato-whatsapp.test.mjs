import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatoWhatsapp } from '../formato-whatsapp.js';

test('negrito do Markdown vira negrito do WhatsApp', () => {
    assert.equal(
        formatoWhatsapp('Pra **axilas**, o protocolo completo de 10 sessões fica R$ 494,99'),
        'Pra *axilas*, o protocolo completo de 10 sessões fica R$ 494,99');
    assert.equal(
        formatoWhatsapp('Se for **virilha completa + perianal**, o de 10 sessões fica R$ 809,99'),
        'Se for *virilha completa + perianal*, o de 10 sessões fica R$ 809,99');
});

test('formato do WhatsApp que já está certo não muda', () => {
    const ok = 'Pra *axilas* fica R$ 494,99 ✨ _sem juros_ ~antes~';
    assert.equal(formatoWhatsapp(ok), ok);
});

test('itálico, riscado, título e ** solto', () => {
    assert.equal(formatoWhatsapp('__sem juros__ e ~~R$ 600~~'), '_sem juros_ e ~R$ 600~');
    assert.equal(formatoWhatsapp('## Valores\nPra axilas fica R$ 494,99'), 'Valores\nPra axilas fica R$ 494,99');
    assert.equal(formatoWhatsapp('Pra **axilas fica R$ 494,99'), 'Pra axilas fica R$ 494,99');
    assert.equal(formatoWhatsapp('***importante***'), '*importante*');
});

test('não quebra texto comum, vazio ou nulo', () => {
    assert.equal(formatoWhatsapp('Oii, tudo bem? Aqui é a Nati 😊'), 'Oii, tudo bem? Aqui é a Nati 😊');
    assert.equal(formatoWhatsapp(''), '');
    assert.equal(formatoWhatsapp(null), '');
    assert.equal(formatoWhatsapp('3x de R$ 165,00 * sem juros'), '3x de R$ 165,00 * sem juros');
});
