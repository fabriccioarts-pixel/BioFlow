// Evento de compra (CAPI Purchase) a partir de um atendimento do Amigo.
// Só lógica pura: test/capi-atendimento.test.mjs.
//
// Antes (15/12/2026), a compra ia pra Meta uma vez por lead e só quando a
// leitura da agenda movia o card pra Ganho. Lead que já estava em Ganho e
// voltou pra outro procedimento não gerava compra nenhuma, e o valor vinha do
// orçamento antigo do card. Agora cada atendimento feito vira uma compra, com
// o preço do procedimento daquele atendimento e um event_id próprio.

export const CAPI_JANELA_DIAS = 7; // a Meta não aceita evento com mais de 7 dias

// at: { key, em: Date, sit, procedimento }
// preco: preço do procedimento na tabela (null = sem preço; 0 = retorno)
// valorDoCard: valor do lead no CRM (usado só se o procedimento não tem preço)
export function compraDoAtendimento({ at, preco, valorDoCard = null, agoraMs = Date.now() }) {
    if (!at || !at.key || !(at.em instanceof Date) || isNaN(at.em)) return { enviar: false, motivo: 'sem_atendimento' };
    const idade = agoraMs - at.em.getTime();
    if (idade > (CAPI_JANELA_DIAS - 1) * 86400000) return { enviar: false, motivo: 'antigo' };
    if (preco === 0) return { enviar: false, motivo: 'retorno' };
    const valor = preco > 0 ? Number(preco) : (valorDoCard > 0 ? Number(valorDoCard) : null);
    return {
        enviar: true,
        eventId: `Purchase:atend:${at.key}`,
        eventTimeSec: Math.floor(Math.min(at.em.getTime(), agoraMs) / 1000),
        value: valor
    };
}
