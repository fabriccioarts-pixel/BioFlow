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
