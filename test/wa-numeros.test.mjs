import test from 'node:test';
import assert from 'node:assert/strict';
import { alvoDaMensagemWa, corpoDaMensagemWa, linhasDoEco, linhasDoHistorico, contatosDoSync, estadoDaConta, emLotes, rotuloDoNumero, numeroSoDaEquipe, MIDIA_HISTORICO } from '../wa-numeros.js';

const meta = { phone_number_id: '999', display_phone_number: '+55 61 99999-0000' };

test('corpo: texto, imagem com legenda, figurinha, placeholder', () => {
    assert.equal(corpoDaMensagemWa({ type: 'text', text: { body: 'oi' } }), 'oi');
    assert.equal(corpoDaMensagemWa({ type: 'image', image: { id: '12', caption: 'antes' } }), '[FILE:Imagem.jpg]/api/whatsapp/media/12.jpg[CAPTION:antes]');
    assert.equal(corpoDaMensagemWa({ type: 'sticker', sticker: { id: '5' } }), '[FILE:Figurinha.webp]/api/whatsapp/media/5.webp');
    assert.equal(corpoDaMensagemWa({ type: 'image', image: {} }), MIDIA_HISTORICO);
    assert.equal(corpoDaMensagemWa({ type: 'media_placeholder' }), MIDIA_HISTORICO);
    assert.equal(corpoDaMensagemWa({ type: 'poll' }), '[Mensagem do tipo: poll]');
});

test('eco do celular vira mensagem de saída do número certo', () => {
    const l = linhasDoEco({ metadata: meta, message_echoes: [{ from: '5561999990000', to: '5561988887777', id: 'wamid.A', timestamp: '1765000000', type: 'text', text: { body: 'Oi, tudo bem?' } }] });
    assert.equal(l.length, 1);
    assert.deepEqual({ ...l[0], timestamp: undefined }, { id: 'wamid.A', phone: '5561988887777', direction: 'out', message: 'Oi, tudo bem?', status: 'sent', sent_by: 'celular', quoted_id: null, timestamp: undefined, biz_phone_id: '999' });
});

test('histórico separa quem mandou e lê o progresso', () => {
    const r = linhasDoHistorico({ metadata: meta, history: [{ metadata: { phase: 0, chunk_order: 1, progress: 40 }, threads: [{ id: '5561988887777', messages: [
        { from: '5561988887777', id: 'h1', timestamp: '1765000000', type: 'text', text: { body: 'Quanto custa?' }, history_context: { status: 'READ' } },
        { from: '5561999990000', id: 'h2', timestamp: '1765000100', type: 'text', text: { body: 'R$ 100' }, history_context: { status: 'READ' } },
    ] }] }] });
    assert.equal(r.progresso, 40);
    assert.equal(r.recusado, false);
    assert.deepEqual(r.linhas.map(x => [x.id, x.direction, x.status, x.sent_by]), [['h1', 'in', 'read', null], ['h2', 'out', 'read', 'celular']]);
});

test('histórico recusado no celular', () => {
    const r = linhasDoHistorico({ metadata: meta, history: [{ errors: [{ code: 2593109, title: 'History sharing is turned off' }] }] });
    assert.equal(r.recusado, true);
    assert.equal(r.linhas.length, 0);
});

test('contatos, conta e lotes', () => {
    assert.deepEqual(contatosDoSync({ state_sync: [
        { type: 'contact', contact: { full_name: 'Maria Souza', phone_number: '+55 61 98888-7777' }, action: 'add' },
        { type: 'contact', contact: { first_name: 'João', phone_number: '5561977776666' }, action: 'remove' },
    ] }), [{ phone: '5561988887777', nome: 'Maria Souza', removido: false }, { phone: '5561977776666', nome: 'João', removido: true }]);
    assert.equal(estadoDaConta({ event: 'PARTNER_REMOVED' }), 'desconectado');
    assert.equal(estadoDaConta({ event: 'ACCOUNT_RECONNECTED' }), 'conectado');
    assert.equal(estadoDaConta({ event: 'VERIFIED_ACCOUNT' }), null);
    assert.deepEqual(emLotes([1, 2, 3, 4, 5], 8, 20).map(l => l.length), [2, 2, 1]);
    assert.equal(rotuloDoNumero({ nome: 'Recepção' }), 'Recepção');
    assert.equal(rotuloDoNumero({ display_phone: '+55 61 8258-2150' }), '…2150');
});

test('reação aponta pra mensagem que recebeu o emoji', () => {
    assert.equal(alvoDaMensagemWa({ type: 'reaction', reaction: { message_id: 'wamid.ALVO', emoji: '❤️' } }), 'wamid.ALVO');
    assert.equal(alvoDaMensagemWa({ type: 'text', text: { body: 'oi' }, context: { id: 'wamid.CITADA' } }), 'wamid.CITADA');
    assert.equal(alvoDaMensagemWa({ type: 'text', text: { body: 'oi' } }), null);
    const l = linhasDoEco({ metadata: meta, message_echoes: [{ to: '5561988887777', id: 'wamid.R', timestamp: '1765000000', type: 'reaction', reaction: { message_id: 'wamid.ALVO', emoji: '👍' } }] });
    assert.equal(l[0].quoted_id, 'wamid.ALVO');
    assert.equal(l[0].message, '[Reagiu com: 👍]');
});

test('só o número principal tem resposta automática', () => {
    assert.equal(numeroSoDaEquipe('111', '111'), false);
    assert.equal(numeroSoDaEquipe('222', '111'), true);
    // Conversa antiga sem número gravado, ou ambiente sem número principal: como sempre foi.
    assert.equal(numeroSoDaEquipe(null, '111'), false);
    assert.equal(numeroSoDaEquipe('222', ''), false);
});
