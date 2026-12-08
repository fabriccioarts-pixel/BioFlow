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
        itens: ['POOL FADIGA INJETÁVEL', 'Booster ATP injetável', 'NadH', 'POOL DE COMPLEXO B COMPOSTO (COM B1 ) INJETAVEL']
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

// formatar e podeInformar vêm de ia-valor.js (mesma regra de teto da tabela).
export function respostaSoroterapiaParaIa(tabela, pedido, { formatar, podeInformar }) {
    const objetivo = objetivoDoPedido(pedido);
    const opcoesDe = (o) => o.itens
        .map(n => acharNaTabela(tabela, n))
        .filter(r => r && podeInformar(r))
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
            instrucao: 'O valor do soro depende do objetivo. Se o paciente ainda não disse o que busca, pergunte (energia, imunidade, pele e cabelo, detox, emagrecimento ou recuperação) e consulte de novo com "soroterapia <objetivo>". Se ele quiser um número já, diga que as aplicações começam em "a_partir_de". Nunca diga que a equipe passa o valor depois.'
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
        opcoes,
        pacote,
        instrucao: 'Indique ao paciente 1 ou 2 destas opções para o objetivo dele, cada uma com o valor EXATO (por aplicação), em linguagem simples (ex.: "pra energia, o mais indicado costuma ser o Pool Fadiga: R$ 257 a aplicação"), sem inventar a composição de cada um. Se houver "pacote", cite a condição. Diga que a equipe confirma na avaliação qual combinação é melhor pro caso dele. Não invente desconto, parcelamento nem outro valor.'
    };
}
