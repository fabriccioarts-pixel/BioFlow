// Peças puras da busca de foto da IA (matchMediaForProcedure, api-server.js),
// testadas em test/media-match.test.mjs.
//
// Até 08/12/2026 a busca só olhava o nome do arquivo e a legenda. As fotos novas
// entraram em pastas ("Botox", "CO2", "Porcalain Bee®") com nomes como "113.png"
// e sem legenda, e a IA nunca as achava. Agora o caminho de pastas conta como
// parte do nome.

// Caminho de pastas de um arquivo, da mais externa à mais interna ("Faciais Botox").
// pastas: Map id -> { nome, parent_id }.
export function pastaCaminho(pastas, folderId) {
    const nomes = [];
    const vistos = new Set();
    let id = folderId;
    while (id && pastas.has(id) && !vistos.has(id)) {
        vistos.add(id);
        const p = pastas.get(id);
        nomes.unshift(p.nome || '');
        id = p.parent_id;
    }
    return nomes.join(' ');
}

// Palavras que aparecem em vários protocolos da clínica e não dizem QUAL é
// ("Harmone Bee", "Porcelain Bee", "Reset Bee"): sozinhas não bastam pra casar.
export const MEDIA_TOKENS_FRACOS = new Set(['bee', 'protocolo', 'protocolos', 'sessao', 'sessoes', 'natuclinic']);

// Nome do procedimento como o paciente fala -> como costuma estar na pasta. Troca
// (não soma): "toxina botulinica" vira só "botox", senão as 3 palavras exigiam 2 acertos.
const SINONIMOS = { toxina: "botox", botulinica: "botox", botulinico: "botox", fracionado: "co2" };
export function expandirSinonimos(tokens) {
    return [...new Set(tokens.map(t => SINONIMOS[t] || t))];
}

// Iguais, ou diferentes em uma letra só quando as duas têm 6+ letras
// ("porcelain" x "porcalain", nome digitado com erro na pasta).
export function quaseIgual(a, b) {
    if (a === b) return true;
    if (a.length < 6 || b.length < 6 || Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, dif = 0;
    while (i < a.length && j < b.length) {
        if (a[i] === b[j]) { i++; j++; continue; }
        if (++dif > 1) return false;
        if (a.length > b.length) i++;
        else if (b.length > a.length) j++;
        else { i++; j++; }
    }
    return dif + (a.length - i) + (b.length - j) <= 1;
}

// Idade da pessoa da foto, quando a clínica escreve no nome ou na legenda ("... 42 anos").
// Pedido de 08/12/2026: o resultado mostrado tem que ser de alguém parecido com o paciente
// (mesma queixa e idade próxima), pra ele se projetar num resultado real pra ele.
export function idadeDaFoto(texto) {
    const m = /(\d{2})\s*anos\b/i.exec(String(texto || ''));
    const n = m ? Number(m[1]) : NaN;
    return n >= 12 && n <= 90 ? n : null;
}

// Pontos de idade (0 a 9): mais perto da idade do paciente, mais pontos. A queixa vale
// mais (10 por palavra), então a idade só desempata entre fotos da mesma queixa.
export function pontosIdade(idadeFoto, idadePaciente) {
    const p = Number(idadePaciente);
    if (idadeFoto == null || !Number.isFinite(p) || p <= 0) return 0;
    return Math.max(0, 9 - Math.floor(Math.abs(idadeFoto - p) / 3));
}

// Região pedida x região da foto. Aconteceu em 11/12/2026: paciente pediu
// preenchimento de GLÚTEO, "gluteo" é palavra de região (não conta como nome),
// sobrou só "preenchimento" e a busca mandou uma foto de preenchimento LABIAL.
// Cada grupo é uma região; palavras genéricas (pele, rosto, corpo...) não entram.
const GRUPOS_REGIAO = [
    ['gluteo', 'gluteos', 'glutea', 'gluteas', 'bumbum'], ['boca', 'labio', 'labios', 'labial', 'buco'], ['queixo', 'mento'],
    ['olho', 'olhos', 'olheira', 'olheiras'], ['nariz'], ['testa'], ['papada'], ['bochecha', 'bochechas'],
    ['mandibula'], ['pescoco'], ['colo'], ['axila', 'axilas'], ['virilha'], ['perna', 'pernas', 'coxa', 'coxas'],
    ['barriga', 'abdomen'], ['costas'], ['braco', 'bracos'], ['mao', 'maos'], ['pe', 'pes'], ['intima']
];
const GRUPO_DA_PALAVRA = new Map(GRUPOS_REGIAO.flatMap((g, i) => g.map(p => [p, i])));
// Regiões do corpo: as fotos da clínica sem região no nome são quase todas de rosto,
// então pra essas a foto TEM que dizer a região.
const GRUPOS_CORPO = new Set(['gluteo', 'axila', 'virilha', 'perna', 'barriga', 'costas', 'braco', 'mao', 'pe', 'intima'].map(p => GRUPO_DA_PALAVRA.get(p)));

export function gruposDeRegiao(tokens) {
    return new Set([...tokens].map(t => GRUPO_DA_PALAVRA.get(t)).filter(g => g !== undefined));
}

// true = a foto é de outra região e não pode ir. pedidoTokens: região do
// procedimento + palavras da queixa; fotoTokens: nome, legenda e pastas da foto.
export function regiaoIncompativel(pedidoTokens, fotoTokens) {
    const pedido = gruposDeRegiao(pedidoTokens);
    if (!pedido.size) return false;
    const foto = gruposDeRegiao(fotoTokens);
    if ([...pedido].some(g => foto.has(g))) return false;
    if (foto.size) return true; // foto de outra região
    return [...pedido].some(g => GRUPOS_CORPO.has(g)); // pediu corpo, foto sem região
}

// Região do CORPO em comum entre pedido e foto vale como nome: "preenchimento
// glúteo" tem que achar as fotos da pasta "Harmonização glútea", que não dizem
// "preenchimento".
export function mesmaRegiaoDoCorpo(pedidoTokens, fotoTokens) {
    const foto = gruposDeRegiao(fotoTokens);
    return [...gruposDeRegiao(pedidoTokens)].some(g => GRUPOS_CORPO.has(g) && foto.has(g));
}
