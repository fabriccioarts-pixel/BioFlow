// Procedimento pedido sem a região ("quanto custa o botox?"): em vez de só perguntar
// a região, a IA passa as opções principais com o valor de cada uma.
// Decisão da clínica em 08/12/2026. Só lógica pura, testada em test/ia-grupos-preco.test.mjs.
//
// Os nomes são os EXATOS da tabela de preços. Se um item for renomeado lá, ele some
// da resposta até o nome ser corrigido aqui (e a IA volta a perguntar a região).

import { textoParcelamento } from './ia-parcelamento.js';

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
        if (row && podeInformar(row)) opcoes.push({ opcao: g.rotulos[i], valor: formatar(row.valor), condicao: row.condicao || null, parcelamento: textoParcelamento(row.valor, formatar) });
    });
    if (opcoes.length < 2) return null; // faltou item na tabela: deixa a busca normal decidir
    return {
        encontrado: true,
        procedimento: g.id,
        opcoes,
        instrucao: 'O paciente não disse a região. Informe AS DUAS opções, cada uma com o valor EXATO (e a condição, se houver), numa frase curta cada, e depois pergunte qual região ele quer tratar. Não invente desconto, parcelamento ou outro valor.'
    };
}

// Bioestimulador facial (decisão da clínica, 14/12/2026): o primeiro valor é sempre "a partir
// de R$ 1.200". Antes a busca caía no item do Radiesse (R$ 2.200) ou variava a cada conversa.
// Produto citado pelo nome segue a tabela; corpo não entra, porque o valor é do facial.
export const BIOESTIMULADOR_A_PARTIR_DE = 1200;
export function respostaBioestimuladorParaIa(pedido, { formatar }) {
    const p = norm(pedido);
    if (!/\bbio ?estimulador/.test(p) || /radiesse|elleva|sculptra|nctc|iprf|mescla|revive|regenerativ/.test(p)) return null;
    if (/glute|bumbum|corpo|corpora|abdom|barriga|coxa|braco|perna|culote/.test(p)) return null;
    return {
        encontrado: true,
        procedimento: 'Bioestimulador de colágeno facial',
        valor: `a partir de ${formatar(BIOESTIMULADOR_A_PARTIR_DE)}`,
        instrucao: 'Informe sempre com o "a partir de" e diga que o valor exato depende das áreas e da quantidade, que a profissional define com ele no atendimento. Não consulte nem cite o valor de um produto específico (ex.: Radiesse), a não ser que o paciente peça esse produto pelo nome. Não invente parcelamento nem desconto. Não troque por consulta de avaliação: siga pro agendamento do próprio bioestimulador.'
    };
}

// Depilação a laser (Acruss): a tabela tem um item por região ("Laser Axilas") e os
// pacotes em linhas próprias ("Laser Axilas — 5 sessões", "Laser Axilas — 10 sessões").
// Sem isto, "depilação na axila" casava com o item genérico "Depilação a Laser"
// (valor de outro tipo de cobrança) em vez da região. Aqui a IA recebe a tabela de
// regiões inteira e escolhe a linha que o paciente pediu. Pedido em 08/12/2026.
const DEPILACAO_ITEM = /^Laser (.+?)(?: — (5|10) sessões)?$/;
const DEPILACAO_FORA = new Set(['led therapy', 'led', 'contorno da barba']); // "Laser Led - Therapy" não é depilação

export function ehPedidoDeDepilacao(pedido) {
    const p = norm(pedido);
    return /\bdepila/.test(p) || /\bepila/.test(p);
}

export function respostaDepilacaoParaIa(tabela, pedido, { formatar, podeInformar }) {
    const p = norm(pedido);
    if (!ehPedidoDeDepilacao(pedido) && !/(^| )laser( |$)/.test(p)) return null;
    const porRegiao = new Map();
    for (const row of tabela || []) {
        const m = DEPILACAO_ITEM.exec(String(row.nome || '').trim());
        if (!m || !podeInformar(row)) continue;
        const regiao = m[1].trim();
        if (DEPILACAO_FORA.has(norm(regiao))) continue;
        const r = porRegiao.get(regiao) || { regiao };
        const chave = m[2] === '5' ? 'pacote_5_sessoes' : m[2] === '10' ? 'protocolo_10_sessoes' : 'sessao_avulsa';
        r[chave] = formatar(row.valor) + (row.condicao ? ` (${row.condicao})` : '');
        const parc = textoParcelamento(row.valor, formatar);
        if (parc) r[`${chave}_parcelamento`] = parc;
        porRegiao.set(regiao, r);
    }
    // Só regiões com os pacotes cadastrados: é o que diferencia a tabela de depilação.
    const regioes = [...porRegiao.values()].filter(r => r.sessao_avulsa && r.protocolo_10_sessoes);
    if (!regioes.length) return null;
    // "laser" sozinho também é ILIB, CO2, LED...: sem "depilação" no pedido, só vale se citar uma região da tabela.
    if (!ehPedidoDeDepilacao(pedido)) {
        const palavras = new Set(p.split(' '));
        const citaRegiao = regioes.some(r => norm(r.regiao).split(' ').some(t => t.length > 3 && (palavras.has(t) || palavras.has(t.replace(/s$/, '')))));
        if (!citaRegiao) return null;
    }
    return {
        encontrado: true,
        procedimento: 'Depilação a laser (Acruss)',
        regioes,
        instrucao: 'Use só a linha da região que o paciente pediu (se ele não disse a região, pergunte qual é, sem citar valores). Apresente nesta ordem: o protocolo de 10 sessões como o mais indicado (valor total, valor por sessão e o bônus de 1 sessão extra), depois o pacote de 5 sessões e, por último, a sessão avulsa. Valores EXATOS; não faça outras contas. Região fora da lista: diga que confirma com a equipe.'
    };
}
