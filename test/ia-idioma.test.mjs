import test from 'node:test';
import assert from 'node:assert/strict';
import { corrigirIngles, corrigirInglesDetalhado, IDIOMA_RULE } from '../ia-idioma.js';
import { formatoWhatsapp } from '../formato-whatsapp.js';

test('o caso real: "What acha" vira "O que acha"', () => {
    const msg = 'O protocolo de 10 sessões fica R$ 494,99 ✨ What acha de a gente focar nela primeiro pra você já se livrar da lâmina?';
    assert.equal(corrigirIngles(msg), 'O protocolo de 10 sessões fica R$ 494,99 ✨ O que acha de a gente focar nela primeiro pra você já se livrar da lâmina?');
});

test('outras perguntas e "vamos"', () => {
    assert.equal(corrigirIngles('What tal amanhã às 15h?'), 'Que tal amanhã às 15h?');
    assert.equal(corrigirIngles('How about sexta?'), 'Que tal sexta?');
    assert.equal(corrigirIngles('e what você prefere?'), 'e o que você prefere?');
    assert.equal(corrigirIngles("Let's agendar sua avaliação?"), 'Vamos agendar sua avaliação?');
});

test('interjeições e cortesias', () => {
    assert.equal(corrigirIngles('Perfect! Já anotei aqui'), 'Perfeito! Já anotei aqui');
    assert.equal(corrigirIngles('Great! Te espero lá'), 'Ótimo! Te espero lá');
    assert.equal(corrigirIngles('Thanks pela confiança 💛'), 'Obrigada pela confiança 💛');
    assert.equal(corrigirIngles('Me manda, please, uma foto'), 'Me manda, por favor, uma foto');
    assert.equal(corrigirIngles('Of course! Pode vir sim'), 'Claro! Pode vir sim');
    assert.equal(corrigirIngles('Awesome, já marquei'), 'Que ótimo, já marquei');
});

test('não mexe em nomes, links nem em palavras que só contêm o trecho', () => {
    const ok = [
        'O Harmone Bee é o nosso carro-chefe',
        'O HiPRO e o Reset ficam pra depois',
        'Veja em https://natuclinic.com.br/what-is-great',
        'Escreve pra contato@great.com.br',
        'Somewhat é só um exemplo',
        'O resultado é perfeitamente natural',
        'Oii, tudo bem? Aqui é a Nati 😊',
    ];
    for (const t of ok) assert.equal(corrigirIngles(t), t, t);
});

test('conta as trocas (pra registrar no log)', () => {
    assert.equal(corrigirInglesDetalhado('Perfect! What acha?').trocas, 2);
    assert.equal(corrigirInglesDetalhado('Tudo certo!').trocas, 0);
    assert.equal(corrigirIngles(null), '');
});

test('formatoWhatsapp já aplica a correção antes de enviar', () => {
    assert.equal(formatoWhatsapp('**Perfect!** What acha?'), '*Perfeito!* O que acha?');
});

test('a regra do prompt pede português do Brasil', () => {
    assert.match(IDIOMA_RULE, /português do Brasil/);
});
