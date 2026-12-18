// Promessa do anúncio. Só lógica pura: test/ia-anuncio.test.mjs.
//
// Caso real (15/12/2026): o anúncio de depilação a laser dizia "sua primeira
// depilação a laser vem com presente!". A paciente clicou, recebeu os valores e
// o convite pro horário, e a Nati nunca citou o presente, que era o gancho do
// anúncio. O texto do anúncio já ia no prompt ([ORIGEM DO LEAD]), mas nada
// mandava usar a promessa dele.

// Palavras de promessa comercial num anúncio.
const PROMESSA_RE = /\b(presente|presentes|brinde|brindes|b[oô]nus|gr[aá]tis|gratuit[ao]s?|cortesia|desconto|descontos|promo[cç][aã]o|promocional|oferta|condi[cç][aã]o especial|ganh[ae]|ganhar[aá]?|sai por|de gra[cç]a|off)\b|\d+\s?%/i;

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// Frases do anúncio que trazem a promessa (no máximo 2), pra citar no prompt.
export function promessasDoAnuncio(...textos) {
    const frases = textos
        .flatMap(t => String(t || '').split(/(?<=[.!?])\s+|\n+/))
        .map(norm)
        .map(f => f.replace(/^[^\p{L}\p{N}]+/u, '').trim())
        .filter(f => f && PROMESSA_RE.test(f));
    return [...new Set(frases)].slice(0, 2);
}

// Oferta da depilação a laser aprovada pela Dra. em 18/12/2026 (no lugar do
// "presente ao fechar pacote" de 15/12, que ninguém aceitou: 144 conversas e
// nenhum agendamento): a 1ª sessão de axila OU buço por nossa conta, pra quem
// nunca fez laser na clínica, 1 por CPF. O pacote é apresentado pessoalmente,
// na sessão. Vale pra qualquer conversa de laser, com ou sem anúncio.
export const CORTESIA_LASER = `CORTESIA DA 1ª SESSÃO (oferta da clínica, aprovada pela Dra.): quem NUNCA fez depilação a laser na Natuclinic ganha a 1ª sessão de AXILA ou de BUÇO por nossa conta, em Taguatinga. É UMA área só, à escolha dela, e 1 por CPF. Linha alba e outras regiões NÃO entram na cortesia. Os pacotes são apresentados pessoalmente, na sessão: não empurre pacote na conversa (só passe se ela perguntar). Se ela disser que já fez laser com a gente, não há cortesia: siga com os valores normais. Ex.: "E a sua primeira sessão de axila ou buço é por nossa conta 🎁"`;
// Nome antigo, mantido pra quem ainda importa.
export const PRESENTE_LASER = CORTESIA_LASER;

const ehLaser = (t) => /depila|laser/i.test(t) && /presente|brinde|b[oô]nus/i.test(t);

// Bloco extra do [ORIGEM DO LEAD]. '' quando o anúncio não promete nada.
export function promessaDoAnuncioRule(headline, body) {
    const frases = promessasDoAnuncio(headline, body);
    if (!frases.length) return '';
    const laser = ehLaser(`${headline} ${body}`);
    return `
PROMESSA DO ANÚNCIO: ${frases.map(f => `"${f.slice(0, 220)}"`).join(' / ')}
- Foi isso que fez o paciente clicar. Cite essa promessa, com as palavras do anúncio, na mesma resposta em que você passar o valor ou convidar pro agendamento (uma frase curta, ex.: "e a sua primeira sessão vem com o presente do anúncio ✨"). Não precisa repetir depois, a não ser que ele pergunte.
${laser ? '- O PRESENTE DO ANÚNCIO É A CORTESIA: ' + CORTESIA_LASER + '\n' : ''}- Não invente o que é o presente/brinde${laser ? ' além do que está escrito acima' : ''}, o tamanho do desconto ou regras que o anúncio e o contexto não dizem. Se ele perguntar e isso não estiver escrito, diga que vai confirmar certinho e já te fala, sem dizer que vai passar pra equipe.`;
}
