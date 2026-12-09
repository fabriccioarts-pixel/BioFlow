// Pedido do paciente pra excluir os dados pessoais (LGPD). Só lógica pura (sem
// banco, sem rede), testada em test/pedido-exclusao.test.mjs.
//
// A política de privacidade do site (natuclinic.com.br/politica-de-privacidade,
// seção "Como solicitar a exclusão dos seus dados", desde 09/12/2026) orienta o
// paciente a mandar "Quero excluir meus dados" no WhatsApp e promete concluir em
// até 15 dias. Quando chega um pedido assim, a IA não responde, o CRM confirma o
// recebimento e avisa a equipe, que faz a exclusão.

function normalizar(texto) {
    return String(texto || '')
        .toLowerCase()
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

const VERBO = '(exclu|apag|delet|remov|elimin|tir|limp)\\w*';
const OBJETO = '(meus|minhas|os meus|as minhas|todos os meus|todas as minhas|o meu|meu|minha)? ?(dados|informacoes|cadastro|registros|conversas|historico)';

const PEDIDO = [
    new RegExp(`\\b${VERBO} (de )?(todos |todas )?${OBJETO}\\b`),
    /\b(exclusao|eliminacao|remocao|apagamento) (de |dos |das |do |da )?(meus |minhas )?(dados|informacoes|cadastro|registros)\b/,
    /\blgpd\b.*\b(exclu|apag|delet|remov|elimin)/,
    /\b(exclu|apag|delet|remov|elimin)\w*\b.*\blgpd\b/,
];

export function pediuExclusaoDeDados(texto) {
    const t = normalizar(texto);
    if (!t) return false;
    return PEDIDO.some(re => re.test(t));
}

export const RESPOSTA_PEDIDO_EXCLUSAO =
    'Recebemos seu pedido de exclusão de dados. Nossa equipe vai concluir em até 15 dias e te avisa por aqui quando terminar. Registros que a lei obriga a guardar, como o prontuário, são mantidos.';
