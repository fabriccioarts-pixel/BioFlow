// Soroterapia na ferramenta consultar_preco da IA do WhatsApp. Só lógica pura
// (sem banco, sem rede), testada em test/ia-soroterapia.test.mjs.
//
// Decisão da clínica (08/12/2026): "ninguém vai numa clínica sem saber o valor".
// "Soroterapia" não é um item da tabela, é um guarda-chuva dos injetáveis. Então,
// quando o paciente pergunta de soro, a IA recebe as opções indicadas pro
// objetivo dele (energia, imunidade, pele/cabelo...) com o valor de cada uma,
// tirado da própria tabela de preços. O protocolo final a equipe confirma.
//
// Os nomes abaixo são os nomes EXATOS da tabela (vindos do Amigo). Se a clínica
// renomear um item lá, ele some da lista até o nome ser corrigido aqui.

export const SORO_OBJETIVOS = [
    {
        id: 'energia',
        rotulo: 'energia e disposição',
        palavras: ['energia', 'cansaco', 'cansada', 'cansado', 'fadiga', 'disposicao', 'pique', 'exausta', 'exausto', 'foco', 'animo'],
        // Pool Fadiga, Booster ATP e NadH saíram de linha (Débora, 08/12/2026). Os de agora são os
        // que o site lista para energia e que têm preço na tabela. [CONFIRMAR com a Débora]
        descricao: 'o foco é aumentar a energia das células, trazendo mais bem-estar',
        itens: ['POOL DE COMPLEXO B COMPOSTO (COM B1 ) INJETAVEL', 'POOL DE COENZIMA Q10 INJETAVEL', 'Vitamina B12 Injetável']
    },
    {
        id: 'imunidade',
        rotulo: 'imunidade',
        palavras: ['imunidade', 'imune', 'gripe', 'resfriado', 'doente', 'defesa', 'defesas'],
        itens: ['POOL INJETÁVEL DE VITAMINA C- 1G', 'D3 100.000UI INJETÁVEL']
    },
    {
        id: 'pele',
        rotulo: 'pele, cabelo e unhas',
        palavras: ['pele', 'cabelo', 'cabelos', 'queda', 'unha', 'unhas', 'colageno', 'rugas', 'manchas', 'beleza'],
        itens: ['GLUTATIONA INJETÁVEL', 'Biotina Injetável', 'Silício Injetável']
    },
    {
        id: 'detox',
        rotulo: 'detox',
        palavras: ['detox', 'desintoxicar', 'desintoxicacao', 'figado', 'hepatico', 'inchaco', 'inchada', 'inchado'],
        itens: ['DETOX HEPÁTICO FASE 1 E FASE 2 ENDOVENOSO- 2 INJETAVEIS', 'GLUTATIONA INJETÁVEL']
    },
    {
        id: 'emagrecimento',
        rotulo: 'emagrecimento',
        palavras: ['emagrecer', 'emagrecimento', 'peso', 'gordura', 'metabolismo', 'compulsao', 'doce', 'doces'],
        itens: ['Perda de Peso II - Injetável', 'PICOLINATO DE CROMO INJETÁVEL']
    },
    {
        id: 'recuperacao',
        rotulo: 'recuperação e treino',
        palavras: ['treino', 'academia', 'recuperacao', 'musculo', 'muscular', 'atleta', 'performance', 'dor', 'dores'],
        itens: ['POOL INJETÁVEL RECUPERAÇÃO FUNCIONAL', 'Pool de Aminoácidos']
    }
];

// Ativos que a clínica não trabalha mais (Débora, 08/12/2026): nem a lista de soros nem a
// consulta de preço por nome os oferecem.
export const SORO_FORA_DE_LINHA = ['POOL FADIGA INJETÁVEL', 'Booster ATP injetável', 'NadH', 'NadH + PQQ'];
export function foraDeLinha(nome) {
    const n = norm(nome);
    return SORO_FORA_DE_LINHA.some(f => n === norm(f) || n.startsWith(norm(f) + ' ')) || /nadh|booster atp|pool fadiga/.test(n);
}

// Item da tabela que dá o preço por sessão em pacote (se existir).
export const SORO_PACOTE = 'INJETÁVEIS A PARTIR 4 SESSÕES PIX';

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// O paciente (ou o modelo) está falando de soroterapia?
export function ehPedidoDeSoro(pedido) {
    return /\b(soro|soros|soroterapia|endovenos[oa]|infusao|na veia)\b/.test(norm(pedido));
}

// Pedido genérico de injetável ("injetável pra energia"): vale como soro quando a
// busca normal não achou um item só.
export function ehPedidoDeInjetavel(pedido) {
    return /\binjeta(vel|veis)\b/.test(norm(pedido));
}

export function objetivoDoPedido(pedido) {
    const palavras = new Set(norm(pedido).split(' '));
    return SORO_OBJETIVOS.find(o => o.palavras.some(p => palavras.has(p))) || null;
}

// Acha o item da tabela pelo nome exato (ou pelo começo do nome, pros nomes que o
// Amigo corta no meio, como o da recuperação funcional).
function acharNaTabela(tabela, nome) {
    const alvo = norm(nome);
    return tabela.find(r => norm(r.nome) === alvo) || tabela.find(r => norm(r.nome).startsWith(alvo)) || null;
}

// Como a clínica trabalha com injetáveis (resposta da clínica em 08/12/2026).
export const SORO_CONSULTA_VALOR = 200;
export const SORO_SESSOES = 'de 2 a 10 sessões, conforme a necessidade avaliada';

function comoFunciona(formatar) {
    return {
        soro_na_veia: 'O soro na veia (endovenoso) só é aplicado com prescrição médica do ativo, que o paciente já precisa ter.',
        sem_prescricao: `Quem não tem prescrição: primeiro a clínica manda a solicitação dos exames; com os resultados em mãos, o paciente faz a consulta (${formatar(SORO_CONSULTA_VALOR)}) com a nossa médica ou com a biomédica Débora (em Planaltina, a consulta de reposição de injetáveis é com a Débora); aí a clínica prescreve os injetáveis intramusculares (IM). A consulta NÃO é abatida do valor dos injetáveis.`,
        sessoes: `Depois da avaliação, a clínica indica protocolos ${SORO_SESSOES}.`,
        valores: 'Os valores das opções são por aplicação.'
    };
}

const REGRA_PRESCRICAO = 'Antes de convidar pra agendar, pergunte se ele já tem prescrição médica do soro e explique "como_funciona": com prescrição, aplica na veia; sem prescrição, a clínica pede os exames ANTES, o paciente vem pra consulta já com os resultados (valor em "sem_prescricao", não abatida) e a clínica prescreve injetáveis intramusculares. Diga que o protocolo costuma ser de 2 a 10 sessões, definido na avaliação. Nunca diga que a consulta é abatida, nunca invente o valor dos exames e nunca prometa soro na veia sem prescrição. A consulta é com a nossa médica ou com a biomédica Débora (não cite nome da médica). Os exames são solicitados ANTES da consulta (não na consulta). Ainda NÃO está confirmado onde o paciente faz a coleta: se perguntarem, diga que a equipe orienta junto com a solicitação.';

// formatar e podeInformar vêm de ia-valor.js (mesma regra de teto da tabela).
export function respostaSoroterapiaParaIa(tabela, pedido, { formatar, podeInformar }) {
    const como_funciona = comoFunciona(formatar);
    const objetivo = objetivoDoPedido(pedido);
    const opcoesDe = (o) => o.itens
        .map(n => acharNaTabela(tabela, n))
        .filter(r => r && podeInformar(r) && !foraDeLinha(r.nome))
        .map(r => ({ nome: r.nome, valor: formatar(r.valor), _v: r.valor }));

    const pacoteRow = acharNaTabela(tabela, SORO_PACOTE);
    const pacote = pacoteRow && podeInformar(pacoteRow)
        ? `A partir de 4 sessões, pagando no Pix, cada aplicação sai por ${formatar(pacoteRow.valor)}.`
        : null;

    if (!objetivo) {
        const todos = SORO_OBJETIVOS.flatMap(opcoesDe);
        const menor = todos.length ? Math.min(...todos.map(o => o._v)) : null;
        return {
            encontrado: true,
            soroterapia: true,
            precisa_objetivo: true,
            objetivos: SORO_OBJETIVOS.map(o => o.rotulo),
            a_partir_de: menor !== null ? formatar(menor) : null,
            pacote,
            como_funciona,
            instrucao: 'O valor do soro depende do objetivo. Se o paciente ainda não disse o que busca, pergunte (energia, imunidade, pele e cabelo, detox, emagrecimento ou recuperação) e consulte de novo com "soroterapia <objetivo>". Se ele quiser um número já, diga que as aplicações começam em "a_partir_de". Nunca diga que a equipe passa o valor depois. ' + REGRA_PRESCRICAO
        };
    }

    const opcoes = opcoesDe(objetivo).map(({ nome, valor }) => ({ nome, valor }));
    if (!opcoes.length) {
        return {
            encontrado: false,
            soroterapia: true,
            aviso: 'Não há valor cadastrado para os soros desse objetivo. NÃO invente valor: diga que vai confirmar o valor com a equipe e siga pro agendamento.'
        };
    }
    return {
        encontrado: true,
        soroterapia: true,
        objetivo: objetivo.rotulo,
        ...(objetivo.descricao ? { foco: objetivo.descricao } : {}),
        opcoes,
        pacote,
        como_funciona,
        instrucao: 'Indique ao paciente 1 ou 2 destas opções para o objetivo dele, cada uma com o valor EXATO (por aplicação), em linguagem simples (ex.: "pra energia, o mais indicado costuma ser o Pool Fadiga: R$ 257 a aplicação"), sem inventar a composição de cada um. Se houver "pacote", cite a condição. Diga que a combinação certa é definida na avaliação. Não invente desconto, parcelamento nem outro valor. ' + REGRA_PRESCRICAO
    };
}
