// A Nati pode mandar a cobrança Pix sozinha, com travas no servidor (o modelo
// não decide sozinho o que sai):
// 1. o paciente pediu pra pagar / pediu o Pix nas últimas mensagens dele;
// 2. o valor existe na tabela de preços (liberado pra informar) ou é a consulta
//    de avaliação / o valor à vista da limpeza (R$ 150);
// 3. esse valor já foi dito ao paciente numa mensagem da clínica na conversa;
// 4. não saiu um Pix desse mesmo valor nas últimas horas.

const BRL = (v) => Number(v).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');

const semAcento = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// O paciente pediu pra pagar? (Pix, chave, "como pago", "quero pagar", "manda o pix"…)
export function pacientePediuPix(textos) {
    const t = semAcento((Array.isArray(textos) ? textos : [textos]).join(' '));
    if (/\bpix\b|\bchave\b|\btransfer(ir|encia)\b/.test(t)) return true;
    // "quero pagar", "como pago?", "como faço pra pagar": sim. Dúvida de cartão,
    // parcela ou preço ("posso pagar no cartão?", "quanto pago?"): não.
    if (!/\b(pagar|pago|pagamento)\b/.test(t)) return false;
    return !/\b(cartao|credito|debito|parcel\w*|vezes|quanto)\b/.test(t);
}

// O valor já apareceu em alguma mensagem da clínica? Aceita "R$ 1.000,00",
// "R$ 1000", "1.000" e "179,90".
export function valorJaInformado(valor, mensagensDaClinica) {
    const v = Number(valor);
    const formas = new Set([BRL(v), BRL(v).replace(/\./g, '')]);
    if (Number.isInteger(v)) {
        formas.add(String(v));
        formas.add(BRL(v).replace(/,00$/, ''));
    }
    const textos = (mensagensDaClinica || []).map(m => String(m || ''));
    return textos.some(txt => [...formas].some(f => {
        const re = new RegExp('(^|[^\\d.,])' + f.replace(/[.,]/g, (c) => '\\' + c) + '(?![\\d]|[.,]\\d)');
        return re.test(txt);
    }));
}

// Valores que podem virar Pix: os liberados da tabela + valores fixos da clínica.
export function valoresPermitidos(tabela, podeInformar, extras = []) {
    const s = new Set(extras.map(v => Math.round(Number(v) * 100)));
    for (const row of tabela || []) {
        if (row && row.valor != null && (!podeInformar || podeInformar(row))) s.add(Math.round(Number(row.valor) * 100));
    }
    return s;
}

// Decide se o Pix pode sair. Devolve { ok: true } ou { ok: false, motivo } (o motivo vai pro modelo).
export function validarPixDaIa({ valor, textosPaciente, mensagensDaClinica, permitidos, pixRecentes = [], tipo = 'pagamento', sinalValor = null }) {
    const v = Math.round(Number(valor) * 100) / 100;
    if (!Number.isFinite(v) || v <= 0) return { ok: false, motivo: 'Valor inválido. Não mande Pix; siga a conversa.' };
    const repetido = pixRecentes.some(p => Math.round(Number(p) * 100) === Math.round(v * 100));
    // Sinal da consulta de avaliação: a clínica cobra pra garantir o horário, então
    // não depende do paciente pedir. O valor é fixo (metade da consulta).
    if (tipo === 'sinal') {
        if (sinalValor == null || Math.round(v * 100) !== Math.round(Number(sinalValor) * 100)) {
            return { ok: false, motivo: `O sinal deste atendimento é R$ ${BRL(sinalValor)}. Chame de novo com esse valor.` };
        }
        if (repetido) {
            return { ok: false, ja_enviado: true, motivo: 'O Pix do sinal já foi enviado a este paciente. Não mande outro; lembre que é só tocar em "Copiar código Pix" na mensagem anterior.' };
        }
        return { ok: true, valor: v };
    }
    if (!pacientePediuPix(textosPaciente)) {
        return { ok: false, motivo: 'O paciente não pediu pra pagar nem pediu o Pix. Não ofereça Pix por conta própria; siga a ordem do atendimento.' };
    }
    if (!permitidos.has(Math.round(v * 100))) {
        return { ok: false, motivo: `R$ ${BRL(v)} não é um valor da tabela de preços. Não mande Pix; diga que vai confirmar o valor certinho e já envia o Pix (sem falar em equipe).` };
    }
    if (!valorJaInformado(v, mensagensDaClinica)) {
        return { ok: false, motivo: `O valor de R$ ${BRL(v)} ainda não foi informado ao paciente nesta conversa. Informe o valor (consulte consultar_preco) e confirme com ele antes de mandar o Pix.` };
    }
    if (repetido) {
        return { ok: false, ja_enviado: true, motivo: 'Um Pix desse valor já foi enviado a este paciente há pouco. Não mande outro; lembre que é só tocar em "Copiar código Pix" na mensagem anterior.' };
    }
    return { ok: true, valor: v };
}

// Lê o valor de uma cobrança Pix gravada no histórico ("💠 _Cobrança Pix_\nValor: R$ 179,90…").
export function valorDoPixNoHistorico(texto) {
    const m = String(texto || '').match(/^💠 _Cobrança Pix_\nValor: R\$ ([\d.]+,\d{2})/);
    return m ? Number(m[1].replace(/\./g, '').replace(',', '.')) : null;
}

export const PIX_TOOL_DECLARATION = {
    name: 'enviar_pix',
    description: 'Envia ao paciente a cobrança Pix da clínica (cartão com o valor e o botão "Copiar código Pix"). tipo "pagamento": SÓ quando o paciente pedir pra pagar ou pedir o Pix/chave, com um valor que você já informou. tipo "sinal": o sinal da consulta de avaliação, cobrado quando o paciente vai agendar um procedimento que precisa de consulta.',
    parameters: {
        type: 'OBJECT',
        properties: {
            tipo: { type: 'STRING', enum: ['pagamento', 'sinal'], description: '"pagamento" quando o paciente pediu pra pagar um valor já informado; "sinal" pro sinal da consulta de avaliação no agendamento.' },
            valor: { type: 'NUMBER', description: 'Valor em reais, exatamente o que você informou ao paciente (ex.: 179.9). No sinal da consulta de avaliação, metade do valor dela.' },
            referente: { type: 'STRING', description: 'Nome curto do que está sendo pago (ex.: "Limpeza de pele", "Sinal da consulta de avaliação").' }
        },
        required: ['tipo', 'valor', 'referente']
    }
};

export function whatsappAiPixRule({ sinalValor, pagamento, abatimento }) {
    const sinal = `R$ ${BRL(sinalValor)}`;
    return `

REGRA DO PIX (ferramenta enviar_pix):
- PAGAMENTO (tipo "pagamento"): mande SÓ quando o paciente pedir pra pagar, pedir o Pix ou a chave ("como faço pra pagar?", "me manda o pix", "quero pagar agora"). Nunca ofereça esse Pix por conta própria e nunca mande junto com a primeira informação de valor.
- O valor é EXATAMENTE o que você já informou nesta conversa (da tabela de preços). Limpeza de pele: R$ 179,90, ou R$ 150,00 só se você já ofereceu o valor à vista. Nunca some procedimentos, nunca invente valor e nunca mande Pix de parcela.
- Se o paciente quiser pagar sem saber o valor, consulte consultar_preco, informe o valor e pergunte se pode mandar o Pix.
- SINAL DA CONSULTA (tipo "sinal"): procedimento que precisa de consulta de avaliação (o valor dele não é passado por WhatsApp e você informou a consulta) tem sinal de ${sinal} pra garantir o horário (pagamento da consulta: ${pagamento}); ${abatimento}. Quando esse paciente responder o período (manhã ou tarde) ou pedir pra marcar, na MESMA resposta do handoff: explique em uma frase que, pra garantir o horário, a clínica pede o sinal de ${sinal}, que é metade da consulta (a outra metade é paga na clínica, no dia, e tudo é abatido do procedimento), chame enviar_pix com tipo "sinal" e valor ${BRL(sinalValor).replace(',', '.')}, e avise que já passa os horários assim que o comprovante chegar (sem dizer que a equipe vai confirmar). Procedimento com valor da tabela (ex.: limpeza de pele, depilação, botox) NÃO tem sinal.
- Quando a ferramenta devolver enviado: true, avise em poucas palavras que o Pix está chegando e como pagar: tocar em "Copiar código Pix" e colar no app do banco, na opção Pix Copia e Cola. Peça pra ele mandar o comprovante aqui. Não escreva o código nem a chave no texto: eles vão no cartão.
- Se a ferramenta recusar, NÃO diga que mandou: siga o que ela devolver em "motivo".
- O pagamento só é confirmado quando a equipe conferir. Nunca diga que o pagamento foi recebido.`;
}
