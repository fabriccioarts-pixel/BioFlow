// Pedido do paciente pra parar de receber mensagens automáticas. Só lógica pura
// (sem banco, sem rede), testada em test/followup-optout.test.mjs.
//
// Decisão da clínica (08/12/2026): o template de follow-up tem o botão
// "Parar de receber mensagens". Quem tocar nele (ou escrever o equivalente)
// sai do follow-up automático e dos disparos de campanha (leads.campaign_opt_out
// = 1, o mesmo campo que o follow-up e os disparos já respeitam), e nem a IA nem
// a resposta pronta do botão respondem essa mensagem. A equipe continua podendo
// falar com ele pelo chat; tirar o opt-out é no cadastro do lead.

function normalizar(texto) {
    return String(texto || '')
        .toLowerCase()
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

// Mensagem inteira que já é o pedido (botão ou resposta curta).
const PEDIDO_EXATO = new Set([
    'parar de receber mensagens', 'parar de receber', 'parar', 'pare', 'stop', 'sair',
    'descadastrar', 'cancelar inscricao', 'nao quero mais receber', 'nao quero receber',
]);

// Frases que pedem pra parar mesmo no meio de um texto maior.
const PEDIDO_NO_TEXTO = [
    /\bparar de receber\b/,
    /\bnao quero (mais )?receber\b/,
    /\bpar(e|em|ar) de (me )?(mandar|enviar)\b/,
    /\bnao (me )?(mand|envi)(e|em|a|ar) mais\b/,
    /\bdescadastr/,
    /\b(remov|tir)(e|er|a|ar|em) (meu numero|o meu numero|da lista|meu contato)\b/,
];

export function pediuParaParar(texto) {
    const t = normalizar(texto);
    if (!t) return false;
    if (PEDIDO_EXATO.has(t)) return true;
    return PEDIDO_NO_TEXTO.some(re => re.test(t));
}
