// Procedimento pedido sem a região ("quanto custa o botox?"): em vez de só perguntar
// a região, a IA passa as opções principais com o valor de cada uma.
// Decisão da clínica em 08/12/2026. Só lógica pura, testada em test/ia-grupos-preco.test.mjs.
//
// Os nomes são os EXATOS da tabela de preços. Se um item for renomeado lá, ele some
// da resposta até o nome ser corrigido aqui (e a IA volta a perguntar a região).

export const GRUPOS_PRECO = [
    {
        id: 'botox',
        // o pedido só tem estas palavras (fora "valor", "quanto" etc.)
        palavras: ['botox', 'toxina', 'botulinica', 'botulinico'],
        itens: ['Botox Terço Superior Completo (testa, olhos, bravo)', 'BOTOX FULL FACE (FACE E PESCOÇO COMPLETO) COM RETORNO MAIS MESOTOX PAPULAS.'],
        rotulos: ['terço superior (testa, olhos e entre as sobrancelhas)', 'full face (rosto todo e pescoço, com retorno e mesotox em pápulas)']
    }
];

const SOLTAS = new Set(['valor', 'valores', 'preco', 'precos', 'custa', 'custo', 'quanto', 'quanta', 'reais', 'o', 'a', 'do', 'da', 'de', 'e', 'fica', 'sai', 'esta', 'ta']);
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Grupo cujo pedido é genérico (só o nome do procedimento, sem região), ou null.
export function grupoDoPedido(pedido) {
    const tokens = norm(pedido).split(' ').filter(t => t && !SOLTAS.has(t));
    if (!tokens.length) return null;
    return GRUPOS_PRECO.find(g => tokens.every(t => g.palavras.includes(t))) || null;
}

// formatar e podeInformar vêm de ia-valor.js. null = sem grupo (segue a busca normal).
export function respostaGrupoParaIa(tabela, pedido, { formatar, podeInformar }) {
    const g = grupoDoPedido(pedido);
    if (!g) return null;
    const opcoes = [];
    g.itens.forEach((nome, i) => {
        const row = (tabela || []).find(r => r.nome === nome);
        if (row && podeInformar(row)) opcoes.push({ opcao: g.rotulos[i], valor: formatar(row.valor), condicao: row.condicao || null });
    });
    if (opcoes.length < 2) return null; // faltou item na tabela: deixa a busca normal decidir
    return {
        encontrado: true,
        procedimento: g.id,
        opcoes,
        instrucao: 'O paciente não disse a região. Informe AS DUAS opções, cada uma com o valor EXATO (e a condição, se houver), numa frase curta cada, e depois pergunte qual região ele quer tratar. Não invente desconto, parcelamento ou outro valor.'
    };
}
