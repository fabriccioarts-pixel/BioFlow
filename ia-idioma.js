// IDIOMA DA NATI (17/12/2026): o modelo às vezes solta uma palavra em inglês no
// meio da frase ("What acha de a gente focar nela primeiro?"). Duas camadas:
//   1) IDIOMA_RULE no prompt: sempre português do Brasil;
//   2) corrigirIngles() antes de enviar (via formatoWhatsapp): troca os deslizes
//      mais comuns. Só mexe em palavra inglesa SOLTA no texto em português, com
//      fronteira de palavra: nomes como "Harmone Bee", "HiPRO" e "Reset" ficam.
// Módulo puro, testado em test/ia-idioma.test.mjs.

export const IDIOMA_RULE = `

IDIOMA (obrigatório): escreva SEMPRE em português do Brasil, do começo ao fim. Nunca use palavras ou expressões em inglês (nada de "What", "How about", "Let's", "Great", "Perfect", "Thanks", "Please", "Sure"). Escreva "O que acha", "Que tal", "Vamos", "Ótimo", "Perfeito", "Obrigada", "Por favor", "Claro". Nomes próprios de procedimentos e marcas (Harmone Bee, HiPRO, Reset, Laser CO2) ficam como são.`;

// [regex, troca]. A troca começa maiúscula quando a palavra original começava.
// Lookbehind/lookahead com \p{L}: "What" dentro de outra palavra não conta.
const L = '\\p{L}';
const TROCAS = [
    // Perguntas: "What acha" -> "O que acha"; "What tal" / "How about" -> "Que tal".
    [new RegExp(`(?<!${L})what(?=\\s+tal(?!${L}))\\s+tal`, 'giu'), 'que tal'],
    [new RegExp(`(?<!${L})how\\s+about(?!${L})`, 'giu'), 'que tal'],
    [new RegExp(`(?<!${L})what(?=\\s+(?:acha|achou|voc[eê]|vc|seria|prefere|gostaria|pensa|me\\s+diz)(?!${L}))`, 'giu'), 'o que'],
    [new RegExp(`(?<!${L})let'?s(?=\\s+${L})`, 'giu'), 'vamos'],
    // Interjeições e cortesias soltas.
    [new RegExp(`(?<!${L})thank\\s+you(?!${L})`, 'giu'), 'obrigada'],
    [new RegExp(`(?<!${L})thanks(?!${L})`, 'giu'), 'obrigada'],
    [new RegExp(`(?<!${L})please(?!${L})`, 'giu'), 'por favor'],
    [new RegExp(`(?<!${L})of\\s+course(?!${L})`, 'giu'), 'claro'],
    [new RegExp(`(?<!${L})awesome(?!${L})`, 'giu'), 'que ótimo'],
    [new RegExp(`(?<!${L})perfect(?!${L})`, 'giu'), 'perfeito'],
    [new RegExp(`(?<!${L})great(?=\\s*[!.,]|\\s*$)`, 'giu'), 'ótimo'],
    [new RegExp(`(?<!${L})sure(?=\\s*[!.,])`, 'giu'), 'claro'],
];

function mesmaCaixa(original, troca) {
    return /^\p{Lu}/u.test(original) ? troca.charAt(0).toUpperCase() + troca.slice(1) : troca;
}

// Devolve { texto, trocas } (trocas = quantas palavras foram corrigidas).
export function corrigirInglesDetalhado(texto) {
    let s = String(texto == null ? '' : texto);
    let trocas = 0;
    // Link e e-mail não são frase: protege antes de trocar.
    const guardados = [];
    s = s.replace(/\bhttps?:\/\/\S+|\b\S+@\S+\.\S+/gi, m => { guardados.push(m); return `\u0000${guardados.length - 1}\u0000`; });
    for (const [re, troca] of TROCAS) {
        s = s.replace(re, m => { trocas++; return mesmaCaixa(m, troca); });
    }
    s = s.replace(/\u0000(\d+)\u0000/g, (m, i) => guardados[Number(i)]);
    return { texto: s, trocas };
}

export function corrigirIngles(texto) {
    return corrigirInglesDetalhado(texto).texto;
}
