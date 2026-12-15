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

// O que é o presente do anúncio de depilação a laser (definido pela clínica em
// 15/12/2026): 1 sessão de uma área pequena, pra quem fecha pacote.
export const PRESENTE_LASER = `O QUE É O PRESENTE (definido pela clínica): 1 sessão grátis de depilação a laser numa ÁREA PEQUENA (buço, axilas ou linha alba, à escolha da paciente) pra quem fecha um pacote de 5 ou de 10 sessões ou um combo de regiões. Ele é à parte do bônus do pacote (a sessão extra da própria região contratada continua valendo). A sessão avulsa não tem presente. Não ofereça outra área como presente. Ex.: "e de presente você ganha 1 sessão numa área pequena, como buço ou axilas 🎁".`;

const ehLaser = (t) => /depila|laser/i.test(t) && /presente|brinde|b[oô]nus/i.test(t);

// Bloco extra do [ORIGEM DO LEAD]. '' quando o anúncio não promete nada.
export function promessaDoAnuncioRule(headline, body) {
    const frases = promessasDoAnuncio(headline, body);
    if (!frases.length) return '';
    const laser = ehLaser(`${headline} ${body}`);
    return `
PROMESSA DO ANÚNCIO: ${frases.map(f => `"${f.slice(0, 220)}"`).join(' / ')}
- Foi isso que fez o paciente clicar. Cite essa promessa, com as palavras do anúncio, na mesma resposta em que você passar o valor ou convidar pro agendamento (uma frase curta, ex.: "e a sua primeira sessão vem com o presente do anúncio ✨"). Não precisa repetir depois, a não ser que ele pergunte.
${laser ? '- ' + PRESENTE_LASER + '\n' : ''}- Não invente o que é o presente/brinde${laser ? ' além do que está escrito acima' : ''}, o tamanho do desconto ou regras que o anúncio e o contexto não dizem. Se ele perguntar e isso não estiver escrito, diga que vai confirmar certinho e já te fala, sem dizer que vai passar pra equipe.`;
}
