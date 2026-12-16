// Funil automático do Kanban (pedido da clínica em 16/12/2026): as etapas seguem
// o roteiro de atendimento da Nati e o card anda sozinho conforme a conversa.
//
//   Entrada → Em conversa → Descoberta → Valor apresentado → Negociando → Agendado → Ganho
//
// "Em conversa" e "Valor apresentado" reaproveitam os ids antigos (col-contatado e
// col-orcado), pra não quebrar CAPI, Financeiro, campanhas e regras já salvas.
// Follow Up continua sendo a coluna do follow-up automático, mas o lead guarda em
// leads.parou_em a etapa onde estava quando esfriou: é isso que mostra onde trava.
//
// Módulo puro (sem banco), testado em test/ia-funil.test.mjs.

export const ETAPAS_NOVAS = [
    { id: 'col-descoberta', nome: 'Descoberta', cor: '#a78bfa', icone: 'fa-solid fa-magnifying-glass', depois_de: 'col-contatado' },
    { id: 'col-negociando', nome: 'Negociando', cor: '#f472b6', icone: 'fa-solid fa-handshake', depois_de: 'col-orcado' },
];

// Nomes novos das etapas antigas. Só troca no funil salvo se o nome ainda for o
// padrão antigo: nome que alguém personalizou fica como está.
export const RENOMEAR = {
    'col-contatado': { de: 'Contatado', para: 'Em conversa' },
    'col-orcado': { de: 'Orçado', para: 'Valor apresentado' },
};

// Etapas em que a IA atende (antes eram só Entrada e Contatado). As etapas novas
// ficam no meio da conversa da Nati, então ela continua respondendo nelas.
export const ETAPAS_DA_IA = ['col-entrada', 'col-contatado', 'col-descoberta', 'col-orcado', 'col-negociando'];

// Ordem do funil automático. O card só anda pra frente dentro dela.
export const ORDEM_AUTOMATICA = ['col-entrada', 'col-contatado', 'col-descoberta', 'col-orcado', 'col-negociando'];

// Ordem completa (usada pelo "advance_only" e pelos relatórios).
export const ORDEM_DO_FUNIL = [...ORDEM_AUTOMATICA, 'col-agendado', 'col-ganho'];

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Mensagens automáticas não contam como conversa (follow-up, programada, lembrete).
const AUTOMATICAS = new Set(['followup', 'programada', 'lembrete']);

// Uma conversa que ficou parada mais de 30 dias e voltou é um atendimento novo:
// o funil olha só o trecho depois da última pausa longa.
export const PAUSA_QUE_REINICIA_MS = 30 * 24 * 3600 * 1000;

function tempo(ts) {
    const s = String(ts || '');
    const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s.replace(' ', 'T') + 'Z');
    return Number.isFinite(t) ? t : null;
}

export function cicloAtual(msgs) {
    const lista = Array.isArray(msgs) ? msgs : [];
    let inicio = 0;
    for (let i = 1; i < lista.length; i++) {
        const a = tempo(lista[i - 1].timestamp), b = tempo(lista[i].timestamp);
        if (a != null && b != null && b - a > PAUSA_QUE_REINICIA_MS) inicio = i;
    }
    return lista.slice(inicio);
}

// Paciente contou a região, o procedimento, se é a primeira vez ou o que incomoda.
const SINAL_DESCOBERTA = new RegExp([
    'axila', 'virilha', 'perianal', '\\bbuco\\b', 'bigode', 'perna', 'linha alba', 'barriga', 'abdomen', 'abdome',
    'costas', 'braco', 'gluteo', 'bumbum', 'rosto', 'papada', 'queixo', 'pescoco', 'colo\\b', 'labio', 'olheira',
    'flacidez', 'gordura', 'gordurinha', 'celulite', 'estria', 'mancha', 'melasma', 'acne', 'espinha', 'cicatriz',
    'ruga', 'linha de expressao', 'emagrec', 'perder peso', '\\bquilos?\\b', '\\bkg\\b', 'inchaco', 'retencao',
    'encravad', 'foliculite', 'lamina', 'gilete', '\\bcera\\b', 'depil', 'harmon', 'botox', 'preenchimento',
    'bioestimulador', 'limpeza de pele', 'peeling', 'laser',
    'primeira vez', 'nunca fiz', 'ja fiz', 'fiz uma vez', 'ja tentei', 'me incomoda', 'incomoda', 'queria melhorar',
].join('|'));

// Depois do valor: objeção, condição de pagamento ou conversa de horário.
const SINAL_NEGOCIACAO = new RegExp([
    'pensar', 'caro', 'salgado', 'desconto', 'mais barat', 'em conta', 'parcel', '\\bvezes\\b', '\\d+ ?x\\b', 'cartao',
    '\\bpix\\b', 'a vista', 'condic', 'promoc', 'nao tenho', 'apertad', 'orcamento', 'fora do', 'acima do',
    'horario', '\\bdia\\b', 'sabado', 'domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'amanha', 'semana',
    'agenda', 'marcar', 'disponivel', 'vaga', '\\bconsigo\\b', 'posso ir', 'quando',
].join('|'));

const TEM_VALOR = /r\$\s*\d/i;
// Template (campanha, follow-up) é gravado como "📋 _Template: nome_ texto": preço em
// disparo pra muita gente não é valor apresentado na conversa.
const EH_TEMPLATE = /^\s*📋\s*_?template/i;

// Mensagem nossa, escrita na conversa (não automática nem template), com valor em R$.
export function mensagemDaConversa(m) {
    return m && m.direction === 'out' && !AUTOMATICAS.has(m.sent_by) && !EH_TEMPLATE.test(String(m.message || ''));
}
export function mensagemComValor(m) {
    return mensagemDaConversa(m) && TEM_VALOR.test(norm(m.message));
}

// Etapa mais avançada que a conversa já alcançou (dentro de ORDEM_AUTOMATICA).
// msgs: [{ direction: 'in'|'out', message, sent_by, timestamp }] em ordem de tempo.
export function etapaPelaConversa(msgs) {
    const ciclo = cicloAtual(msgs);
    let etapa = 'col-entrada';
    let valorEm = -1;
    const sobe = (alvo) => { if (ORDEM_AUTOMATICA.indexOf(alvo) > ORDEM_AUTOMATICA.indexOf(etapa)) etapa = alvo; };
    ciclo.forEach((m, i) => {
        const texto = norm(m.message);
        if (m.direction === 'out') {
            if (mensagemComValor(m)) { sobe('col-orcado'); valorEm = i; }
            return;
        }
        if (m.direction !== 'in') return;
        // Mensagem do paciente antes de qualquer resposta nossa (ex.: a pronta do anúncio) não conta.
        const respondeuANos = ciclo.slice(0, i).some(x => x.direction === 'out');
        if (!respondeuANos) return;
        sobe('col-contatado');
        if (valorEm >= 0 && i > valorEm && SINAL_NEGOCIACAO.test(texto)) sobe('col-negociando');
        else if (SINAL_DESCOBERTA.test(texto)) sobe('col-descoberta');
    });
    return etapa;
}

// Pra onde o card vai: só pra frente, só dentro das etapas automáticas e só se
// a etapa existe no funil do lead. null = não mexe.
export function proximaEtapa(atual, alvo, etapasDoFunil) {
    const cur = atual || 'col-entrada';
    const iCur = ORDEM_AUTOMATICA.indexOf(cur);
    const iAlvo = ORDEM_AUTOMATICA.indexOf(alvo);
    if (iCur < 0 || iAlvo < 0 || iAlvo <= iCur) return null; // Agendado, Ganho, Follow Up, etapa livre: não mexe
    if (Array.isArray(etapasDoFunil) && !etapasDoFunil.includes(alvo)) {
        // Funil sem a etapa nova: cai na maior etapa automática que ele tem, se ainda for à frente.
        for (let i = iAlvo - 1; i > iCur; i--) if (etapasDoFunil.includes(ORDEM_AUTOMATICA[i])) return ORDEM_AUTOMATICA[i];
        return null;
    }
    return alvo;
}

// Lead que esfriou e voltou a responder: volta pra etapa onde tinha parado, se
// ela era mais avançada que o destino da regra. Senão, o destino da regra.
export function destinoAoVoltar(para, parouEm, etapasDoFunil) {
    const iPara = ORDEM_AUTOMATICA.indexOf(para);
    const iParou = ORDEM_AUTOMATICA.indexOf(parouEm);
    if (iPara < 0 || iParou <= iPara) return para;
    if (Array.isArray(etapasDoFunil) && !etapasDoFunil.includes(parouEm)) return para;
    return parouEm;
}

// Encaixa as etapas novas num funil salvo: cada uma logo depois da sua etapa
// de referência (ou no fim, se a referência não estiver lá).
export function encaixarEtapasNovas(stages) {
    const out = [...stages];
    for (const nova of ETAPAS_NOVAS) {
        if (out.some(s => s.id === nova.id)) continue;
        const { depois_de, ...etapa } = nova;
        const i = out.findIndex(s => s.id === depois_de);
        if (i >= 0) out.splice(i + 1, 0, { ...etapa }); else out.push({ ...etapa });
    }
    return out;
}

export function renomearPadrao(stages) {
    return stages.map(s => (RENOMEAR[s.id] && s.nome === RENOMEAR[s.id].de) ? { ...s, nome: RENOMEAR[s.id].para } : s);
}
