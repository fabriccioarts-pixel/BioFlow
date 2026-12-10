// Lead da etapa "Follow Up" (col-perdido) que responde a um disparo de template
// (campanha, grupo do Agente de IA, retomada) volta pra Entrada com a IA ligada:
// a Nati atende a conversa do começo ao fim sem ninguém precisar tirar o card
// do Follow Up na mão. Só olha a ÚLTIMA mensagem que a clínica mandou: se foi
// um template recente, a resposta é a esse disparo.

export const REATIVACAO_DIAS = 14;

// Os dois formatos que renderTemplateForHistory grava no histórico.
export function ehMensagemDeTemplate(msg) {
    const s = String(msg || '');
    return /_Template: [^_\n]+_/.test(s) || /Template enviado: \*[^*\n]+\*/.test(s);
}

function tsMs(ts) {
    if (!ts) return NaN;
    let s = String(ts).trim().replace(' ', 'T');
    if (!/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) s += 'Z';
    return Date.parse(s);
}

// lead: { column_id, campaign_opt_out }; ultimaSaida: { message, timestamp } da
// última mensagem enviada pela clínica antes dessa resposta (ou null).
export function deveReativarPorTemplate({ lead, ultimaSaida, agoraMs = Date.now(), dias = REATIVACAO_DIAS }) {
    if (!lead || lead.column_id !== 'col-perdido') return false;
    if (Number(lead.campaign_opt_out) === 1) return false;
    if (!ultimaSaida || !ehMensagemDeTemplate(ultimaSaida.message)) return false;
    const t = tsMs(ultimaSaida.timestamp);
    if (!t) return false;
    return agoraMs - t <= dias * 86400000;
}
