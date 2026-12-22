import test from 'node:test';
import assert from 'node:assert/strict';
import { criarChamadaNati, corpoParaReserva, conferirReserva, valoresEmReais, deveUsarReserva, MODELO_NATI, MODELO_NATI_RESERVA, ASSINATURA_NEUTRA, PAUSA_PRINCIPAL_MS } from '../ia-reserva.js';

const BODY = { systemInstruction: { parts: [{ text: 'regras' }] }, contents: [{ role: 'user', parts: [{ text: 'oi' }] }] };
const resp = (status, j) => new Response(JSON.stringify(j), { status });
const cena = (principal, reserva = () => resp(200, { quem: 'reserva' })) => {
    const usados = [], corpos = [], estado = { pausadoAte: 0 };
    let hora = 1000;
    const fetchFn = async (url, o) => {
        const m = url.match(/models\/([^:]+):/)[1];
        usados.push(m); corpos.push(JSON.parse(o.body));
        return m === MODELO_NATI ? principal(o) : reserva(o);
    };
    const nova = (extra = {}) => criarChamadaNati({ apiKey: 'k', fetchFn, estado, agora: () => hora, aviso: () => {}, ...extra });
    return { usados, corpos, nova, passar: ms => { hora += ms; } };
};

test('principal funcionando: nem toca no reserva e o pedido vai intacto', async () => {
    const c = cena(() => resp(200, { quem: 'principal' }));
    const r = await c.nova()(BODY);
    assert.equal(r.json.quem, 'principal'); assert.equal(r.reserva, false);
    assert.deepEqual(c.usados, [MODELO_NATI]); assert.deepEqual(c.corpos[0], BODY);
});
test('503, queda de rede e demora vão pro reserva', async () => {
    const casos = [() => resp(503, { error: { message: 'high demand' } }), () => { throw new TypeError('fetch failed'); },
        o => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(o.signal.reason)))];
    for (const f of casos) {
        const c = cena(f), manter = setTimeout(() => {}, 2000);
        const r = await c.nova({ limitePrincipal: 20 })(BODY); clearTimeout(manter);
        assert.equal(r.reserva, true); assert.deepEqual(c.usados, [MODELO_NATI, MODELO_NATI_RESERVA]);
    }
});
test('pedido inválido ou chave recusada não troca de modelo', async () => {
    for (const s of [400, 401, 403]) {
        assert.equal(deveUsarReserva(s), false);
        const c = cena(() => resp(s, { error: { message: 'x' } }));
        await assert.rejects(c.nova()(BODY)); assert.deepEqual(c.usados, [MODELO_NATI]);
    }
});
test('os dois falhando: devolve o erro', async () => {
    const c = cena(() => resp(503, {}), () => resp(503, { error: { message: 'também não' } }));
    await assert.rejects(c.nova()(BODY), /também não/);
});
test('depois da falha pula o principal por 2 min e então volta', async () => {
    let ruim = true;
    const c = cena(() => ruim ? resp(503, {}) : resp(200, { quem: 'principal' }));
    await c.nova()(BODY); await c.nova()(BODY);
    assert.deepEqual(c.usados, [MODELO_NATI, MODELO_NATI_RESERVA, MODELO_NATI_RESERVA]);
    ruim = false; c.passar(PAUSA_PRINCIPAL_MS);
    assert.equal((await c.nova()(BODY)).reserva, false);
});
test('a mesma resposta termina no modelo em que caiu', async () => {
    const c = cena(() => resp(503, {})); const chamar = c.nova();
    await chamar(BODY); c.passar(PAUSA_PRINCIPAL_MS * 2); await chamar(BODY);
    assert.deepEqual(c.usados, [MODELO_NATI, MODELO_NATI_RESERVA, MODELO_NATI_RESERVA]);
});
test('troca no meio das ferramentas: assinatura neutra, sem mexer no original', () => {
    const b = { ...BODY, contents: [{ role: 'model', parts: [{ text: 'a', thoughtSignature: 's1' }, { functionCall: { name: 'x' }, thoughtSignature: 's2' }] }] };
    const r = corpoParaReserva(b);
    assert.deepEqual(r.contents[0].parts, [{ text: 'a' }, { functionCall: { name: 'x' }, thoughtSignature: ASSINATURA_NEUTRA }]);
    assert.equal(b.contents[0].parts[1].thoughtSignature, 's2'); assert.equal(b.systemInstruction.parts.length, 1);
    assert.match(r.systemInstruction.parts[1].text, /agendar_retorno/);
});

const u = (text) => ({ role: 'user', parts: [{ text }] });
const ferr = (name, response) => ({ role: 'user', parts: [{ functionResponse: { name, response } }] });
test('lê valores em reais em vários formatos', () => {
    assert.deepEqual(valoresEmReais('R$ 1.250,00, R$ 2.500. R$179,90 e R$ 150 (R$ 2 mil)'), [1250, 2500, 179.9, 150, 2000]);
});
test('preço inventado é grave; da tabela, da conversa e da avaliação passam', () => {
    const conv = [u('quanto é o hipro?'), ferr('consultar_preco', { encontrado: false, ambiguo: true })];
    assert.equal(conferirReserva('O HiPRO fica R$ 2.500, em até 10x', conv).grave, true);
    assert.equal(conferirReserva('A partir de R$ 1.500', conv).grave, true);
    assert.equal(conferirReserva('A avaliação é R$ 100,00, com sinal de R$ 50,00', conv).avisos.length, 0);
    assert.equal(conferirReserva('Fica R$ 1.000,00 ou 10x de R$ 100,00', [ferr('consultar_preco', { valor: 'R$ 1.000,00', parcelamento: 'em até 10x de R$ 100,00' })]).grave, false);
    assert.equal(conferirReserva('São R$ 179,90', [{ role: 'model', parts: [{ text: 'Investimento: R$ 179,90' }] }]).grave, false);
});
test('promessa de retorno só depois de programar', () => {
    const t = 'Na segunda eu te dou um toque!';
    assert.equal(conferirReserva(t, [u('oi')]).avisos.length, 1);
    assert.equal(conferirReserva(t, [ferr('agendar_retorno', { agendado: false })]).avisos.length, 1);
    assert.equal(conferirReserva(t, [ferr('agendar_retorno', { agendado: true })]).avisos.length, 0);
});
test('dizer que não ouve só é problema quando há áudio anexado', () => {
    const t = 'Como não consigo ouvir o áudio por aqui, manda em texto?';
    assert.equal(conferirReserva(t, [u('[mídia enviada]')]).avisos.length, 0);
    const r = conferirReserva(t, [{ role: 'user', parts: [{ inlineData: { mimeType: 'audio/ogg', data: 'x' } }] }]);
    assert.equal(r.avisos.length, 1); assert.equal(r.grave, false);
});
