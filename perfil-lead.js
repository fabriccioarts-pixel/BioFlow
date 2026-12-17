// ============================================================================
// PERFIL DO LEAD PELA CONVERSA: a IA lê a conversa inteira do lead (com quem
// falou cada mensagem, o card do Kanban e o anúncio de origem) e guarda:
// procedimento de interesse, dúvidas, perguntas que ele fez, situação da
// conversa e um resumo. Módulo puro (sem banco): o servidor e os scripts usam.
// Na mesma leitura (sem chamada extra) sugere a próxima ação da equipe, que vira
// o selo do card quando nenhuma pessoa anotou outra (ver proxima-acao.js).
// ============================================================================

import { QUANDO as PROX_QUANDO, limparAcao as proxLimparAcao } from './proxima-acao.js';

export const INTERESSES = [
    'Harmone Bee (harmonização corporal)',
    'Harmonização facial e preenchimento',
    'Preenchimento de glúteos',
    'Bioestimulador',
    'Reset (rejuvenescimento facial)',
    'Laser CO2',
    'Estética facial / limpeza de pele',
    'Depilação a laser',
    'Remoção de vasinhos',
    'Ozonioterapia',
    'Soroterapia',
    'Emagrecimento',
    'Nutrição ortomolecular (Dr. Julimar)',
    'Nutrição esportiva (Dra. Erica)',
    'Saúde íntima da mulher',
    'Perfiloplastia',
    'HiPRO',
    'SPA',
    'Consulta de avaliação estética',
];

export const SITUACOES = {
    quer_agendar: 'Quer agendar',
    agendado: 'Já agendou',
    ja_paciente: 'Já é paciente',
    negociando: 'Tirando dúvidas',
    vai_pensar: 'Vai pensar',
    achou_caro: 'Achou caro',
    sumiu: 'Parou de responder',
    sem_interesse: 'Sem interesse',
    pediu_parar: 'Pediu para não receber',
    fora_perfil: 'Fora do perfil',
    nunca_respondeu: 'Nunca respondeu',
};

export const DUVIDAS = {
    preco: 'Preço',
    pagamento: 'Forma de pagamento',
    local: 'Endereço / unidade',
    horarios: 'Horários e agenda',
    como_funciona: 'Como funciona',
    resultado: 'Resultado',
    dor: 'Dor / desconforto',
    recuperacao: 'Recuperação e cuidados',
    sessoes: 'Nº de sessões / duração',
    seguranca: 'Segurança e contraindicação',
    profissional: 'Quem faz',
    consulta: 'Consulta de avaliação',
    outra: 'Outra',
};

const QUEM = { ia: 'Clínica (Nati, IA)', followup: 'Clínica (follow-up automático)', programada: 'Clínica (mensagem programada)' };

function dataCurta(ts) {
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(ts || ''));
    return m ? `${m[3]}/${m[2]}/${m[1].slice(2)} ${m[4]}:${m[5]}` : '';
}

export function limparTextoMensagem(txt) {
    return String(txt || '')
        .replace(/\[FILE:([^\]]*)\]\S*/g, (m, nome) => `[enviou arquivo: ${nome}]`)
        .replace(/📋\s*_Template:\s*([A-Za-z0-9_]+?)_(?=\s|$)/g, '[template $1]')
        .replace(/\n?_[^_\n]{2,40} – Natuclinic_\s*$/u, '')
        .trim();
}

// Conversa em texto, do jeito que a IA lê. Mantém o começo (origem/primeiro
// interesse) e o fim (situação atual); o meio é cortado se passar do limite.
export function montarConversa(mensagens, limite = 14000) {
    const linhas = (mensagens || []).map(m => {
        const quem = m.direction === 'in' ? 'Paciente' : (QUEM[m.sent_by] || `Clínica (atendente${m.sent_by ? ' ' + m.sent_by : ''})`);
        let t = limparTextoMensagem(m.message);
        if (!t) return null;
        if (t.length > 700) t = t.slice(0, 700) + '…';
        return `[${dataCurta(m.timestamp)}] ${quem}: ${t}`;
    }).filter(Boolean);
    let total = linhas.reduce((s, l) => s + l.length + 1, 0);
    if (total <= limite) return linhas.join('\n');
    const inicio = linhas.slice(0, 6);
    const fim = [];
    let usado = inicio.reduce((s, l) => s + l.length + 1, 0) + 60;
    for (let i = linhas.length - 1; i >= 6; i--) {
        if (usado + linhas[i].length + 1 > limite) break;
        fim.unshift(linhas[i]); usado += linhas[i].length + 1;
    }
    return [...inicio, `… (${linhas.length - inicio.length - fim.length} mensagens do meio omitidas) …`, ...fim].join('\n');
}

export function montarPrompt({ lead, etapaNome, anuncio, mensagens, hoje }) {
    const card = [
        `Nome: ${lead.nome || '-'}`,
        `Etapa no funil: ${etapaNome || lead.column_id || '-'}`,
        lead.origem ? `Origem: ${lead.origem}` : '',
        anuncio ? `Anúncio de onde veio: ${anuncio}` : '',
        lead.tags ? `Etiquetas: ${lead.tags}` : '',
        lead.orcamento ? `Orçamento no card: ${lead.orcamento}` : '',
        lead.notas ? `Notas da equipe: ${String(lead.notas).slice(0, 800)}` : '',
    ].filter(Boolean).join('\n');
    const sistema = `Você analisa conversas de WhatsApp da Natuclinic, clínica de estética e nutrição em Brasília-DF, para organizar o CRM.
Leia a conversa INTEIRA com atenção antes de decidir: entenda o contexto, quem disse o quê e em que ordem, e como a conversa terminou. Não classifique por palavra solta.

Regras:
- "interesse": o procedimento que o PACIENTE procura. Use exatamente um nome desta lista quando couber: ${INTERESSES.join('; ')}. Se for outro, escreva o nome curto. Se o paciente não demonstrou interesse em nada específico, deixe vazio. Interesse vindo só do anúncio ou só de uma oferta da clínica, sem o paciente confirmar, não conta como interesse dele, a menos que ele tenha seguido a conversa sobre aquilo.
- "outros_interesses": outros procedimentos que ele também perguntou.
- "duvidas": categorias do que o PACIENTE perguntou ou levantou como preocupação (não o que a clínica explicou sem ele pedir).
- "perguntas": até 3 dúvidas reais dele, reescritas curtas na voz do paciente (ex.: "Dói?", "Precisa ficar sem maquiagem?"), cada uma com a categoria em "duvida". Sem nomes nem dados pessoais.
- "situacao": como a conversa está AGORA, olhando o final dela e a data de hoje (${hoje}):
  quer_agendar = pediu horário ou disse que quer marcar e ainda não marcou;
  agendado = a consulta/procedimento ficou marcado;
  ja_paciente = já fez procedimento ou é paciente da clínica;
  negociando = está conversando e tirando dúvidas, ainda sem decisão;
  vai_pensar = disse que vai pensar, ver depois, falar com alguém, esperar salário etc.;
  achou_caro = o preço foi a objeção (disse que é caro, que não tem como pagar agora);
  sumiu = parou de responder depois de receber informação ou valor (e não recusou);
  sem_interesse = disse que não quer, desistiu, já fez em outro lugar;
  pediu_parar = pediu para não receber mais mensagens;
  fora_perfil = engano, mora longe e não pode vir, menor de idade, procura emprego, fornecedor, outro assunto;
  nunca_respondeu = só a clínica mandou mensagem, o paciente nunca escreveu nada de conteúdo.
  Respostas automáticas do follow-up sem resposta do paciente não mudam a situação: olhe a última fala real do paciente.
- "resumo": 1 frase objetiva em português com o que ele quer e onde parou, útil para a equipe retomar. Sem dados pessoais além do primeiro nome.
- "proxima_acao": a próxima ação da EQUIPE com este lead para levar ao agendamento: curta, concreta, no imperativo, até 70 caracteres, citando o procedimento quando souber (ex.: "Enviar valor do Laser Axilas e opções de pagamento", "Confirmar presença na véspera", "Retomar com mensagem leve sobre o Harmone Bee"). Deixe vazio se não há nada a fazer: sem_interesse, pediu_parar, fora_perfil, ou já é paciente sem pendência.
- "proxima_quando": quando fazer, uma destas chaves: ${Object.keys(PROX_QUANDO).join(', ')}. "agora" só se o paciente está esperando resposta ou pediu algo. Vai pensar ou sumiu depois do valor: em_3_dias. Agendado: confirmar na véspera (amanha_manha se for amanhã, senão o mais perto da véspera).`;
    const usuario = `Hoje: ${hoje}\n\nCARD DO LEAD\n${card}\n\nCONVERSA (mais antiga primeiro)\n${montarConversa(mensagens)}`;
    return { sistema, usuario };
}

export const ESQUEMA_RESPOSTA = {
    type: 'OBJECT',
    properties: {
        interesse: { type: 'STRING' },
        outros_interesses: { type: 'ARRAY', items: { type: 'STRING' } },
        duvidas: { type: 'ARRAY', items: { type: 'STRING', enum: Object.keys(DUVIDAS) } },
        perguntas: { type: 'ARRAY', items: { type: 'OBJECT', properties: { texto: { type: 'STRING' }, duvida: { type: 'STRING', enum: Object.keys(DUVIDAS) } }, required: ['texto', 'duvida'] } },
        situacao: { type: 'STRING', enum: Object.keys(SITUACOES) },
        resumo: { type: 'STRING' },
        proxima_acao: { type: 'STRING' },
        proxima_quando: { type: 'STRING', enum: Object.keys(PROX_QUANDO) },
    },
    required: ['interesse', 'duvidas', 'perguntas', 'situacao', 'resumo', 'proxima_acao', 'proxima_quando'],
};

// Nome do interesse vindo da IA -> nome da lista (sem diferenciar acento/caixa).
function normalizarNome(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim(); }
export function interesseCanonico(nome) {
    const n = normalizarNome(nome);
    if (!n) return '';
    const exato = INTERESSES.find(i => normalizarNome(i) === n);
    if (exato) return exato;
    const parcial = INTERESSES.find(i => normalizarNome(i).startsWith(n) || n.startsWith(normalizarNome(i).split(' (')[0]));
    return parcial || String(nome).trim().slice(0, 60);
}

export function validarPerfil(bruto) {
    const o = typeof bruto === 'string' ? JSON.parse(bruto) : (bruto || {});
    const lista = (v, max, tam) => (Array.isArray(v) ? v : []).map(x => String(x || '').trim()).filter(Boolean).slice(0, max).map(x => x.slice(0, tam));
    const situacao = SITUACOES[o.situacao] ? o.situacao : 'negociando';
    const interesse = interesseCanonico(o.interesse);
    return {
        interesse,
        outros_interesses: [...new Set(lista(o.outros_interesses, 4, 60).map(interesseCanonico))].filter(x => x && x !== interesse),
        duvidas: [...new Set(lista(o.duvidas, 8, 20).filter(d => DUVIDAS[d]))],
        perguntas: (Array.isArray(o.perguntas) ? o.perguntas : []).map(q => typeof q === 'string' ? { texto: q, duvida: 'outra' } : { texto: String((q && q.texto) || '').trim().slice(0, 120), duvida: DUVIDAS[q && q.duvida] ? q.duvida : 'outra' }).filter(q => q.texto).slice(0, 3),
        situacao,
        resumo: String(o.resumo || '').trim().slice(0, 300),
        proxima_acao: SITUACOES_SEM_ACAO.includes(situacao) ? '' : proxLimparAcao(o.proxima_acao),
        proxima_quando: PROX_QUANDO[o.proxima_quando] ? o.proxima_quando : 'amanha_manha',
    };
}

// Conversa encerrada: a Nati não deixa ação automática (e apaga a que tinha deixado).
export const SITUACOES_SEM_ACAO = ['sem_interesse', 'pediu_parar', 'fora_perfil'];

// Conversa sem nenhuma fala do paciente: não precisa gastar IA.
export function perfilSemResposta(mensagens) {
    const temPaciente = (mensagens || []).some(m => m.direction === 'in' && limparTextoMensagem(m.message));
    if (temPaciente) return null;
    return { interesse: '', outros_interesses: [], duvidas: [], perguntas: [], situacao: 'nunca_respondeu', resumo: 'O paciente ainda não respondeu às mensagens da clínica.' };
}

// Visão geral de vários perfis: o que procuram, como estão as conversas e as
// dúvidas que mais se repetem (com exemplos reais de perguntas).
export function resumirPerfis(perfis) {
    const ler = (v) => { if (Array.isArray(v)) return v; try { const x = JSON.parse(v || '[]'); return Array.isArray(x) ? x : []; } catch (e) { return []; } };
    const porSituacao = {}, interesses = new Map(), duvidas = new Map();
    let lidos = 0;
    for (const p of perfis || []) {
        if (!p || !p.situacao) continue;
        lidos++;
        porSituacao[p.situacao] = (porSituacao[p.situacao] || 0) + 1;
        if (p.interesse) {
            const i = interesses.get(p.interesse) || { interesse: p.interesse, total: 0, situacoes: {} };
            i.total++; i.situacoes[SITUACOES[p.situacao]] = (i.situacoes[SITUACOES[p.situacao]] || 0) + 1;
            interesses.set(p.interesse, i);
        }
        const perguntas = ler(p.perguntas);
        for (const d of ler(p.duvidas)) {
            if (!DUVIDAS[d]) continue;
            const x = duvidas.get(d) || { duvida: DUVIDAS[d], id: d, total: 0, exemplos: [] };
            x.total++;
            for (const q of perguntas) { const txt = typeof q === 'string' ? q : q && q.texto; if (q && q.duvida === d && txt && x.exemplos.length < 8 && !x.exemplos.includes(txt)) x.exemplos.push(txt); }
            duvidas.set(d, x);
        }
    }
    return {
        conversas_lidas: lidos,
        situacoes: Object.fromEntries(Object.entries(porSituacao).sort((a, b) => b[1] - a[1]).map(([k, n]) => [SITUACOES[k] + ` (${k})`, n])),
        interesses: [...interesses.values()].sort((a, b) => b.total - a.total).slice(0, 15),
        duvidas_recorrentes: [...duvidas.values()].sort((a, b) => b.total - a.total),
    };
}
