import { SITUACOES, DUVIDAS } from './perfil-lead.js';
// Agente de IA da gestão (fala com a EQUIPE, nunca com paciente).
// Aqui fica o que não depende do banco: os 4 agentes, o filtro de leads (o mesmo
// critério dos "Públicos" da Base de Contatos, pra um grupo criado pelo agente
// funcionar igual no disparo), as ferramentas que o modelo pode chamar e a
// validação de cada ação proposta. Nada aqui executa ação: o agente só PROPÕE,
// e a pessoa confirma clicando no botão.

export const AGENTES = {
    vendas: {
        id: 'vendas',
        nome: 'Analista de vendas',
        icone: 'fa-solid fa-chart-line',
        descricao: 'Lê o funil e as conversas e mostra onde está o dinheiro parado e o que fazer primeiro.',
        foco: 'Você é o ANALISTA DE VENDAS. Mostre oportunidades concretas com números reais (use contar_leads e resumo_funil), em ordem de impacto, e para cada uma proponha o próximo passo como ação (grupo, mensagem, disparo ou tela a abrir).',
        sugestoes: ['Quais as dúvidas mais recorrentes dos leads?', 'Onde estou perdendo mais vendas?', 'Quais leads eu deveria atacar hoje?', 'Como está o funil esta semana?'],
    },
    followup: {
        id: 'followup',
        nome: 'Follow-up e reativação',
        icone: 'fa-solid fa-rotate',
        descricao: 'Monta os grupos de quem sumiu, escreve a mensagem e prepara o disparo.',
        foco: 'Você é o agente de FOLLOW-UP E REATIVAÇÃO. Monte grupos bem definidos (propor_grupo, sempre conferindo o tamanho com contar_leads), escreva a mensagem de retomada no tom da clínica (propor_template quando não houver template aprovado que sirva) e prepare o disparo (propor_disparo). Prefira grupos pequenos e específicos a um disparo para todo mundo.',
        sugestoes: ['Quero reativar quem parou de responder', 'Monte um follow-up para quem recebeu o valor e sumiu', 'Quem está há mais de 90 dias sem contato?'],
    },
    campanhas: {
        id: 'campanhas',
        nome: 'Criador de campanhas',
        icone: 'fa-solid fa-bullhorn',
        descricao: 'Cria a campanha do zero: público, texto do template da Meta e calendário de envios.',
        foco: 'Você é o CRIADOR DE CAMPANHAS. Ajude a montar campanhas completas: objetivo, público (propor_grupo), texto do template para aprovação na Meta (propor_template), e um calendário simples de envios. Faça no máximo uma pergunta por vez quando faltar algo essencial (objetivo, procedimento, oferta).',
        sugestoes: ['O que os leads mais procuram hoje?', 'Crie uma campanha de Harmone Bee', 'Campanha para quem fez botox há 4 meses', 'Monte um calendário de campanhas para o mês'],
    },
    organizador: {
        id: 'organizador',
        nome: 'Organizador do funil',
        icone: 'fa-solid fa-broom',
        descricao: 'Acha leads parados, sem dono ou na etapa errada e propõe arrumar tudo.',
        foco: 'Você é o ORGANIZADOR DO FUNIL. Encontre leads parados, sem responsável, com etiquetas que não fazem sentido ou na etapa errada (use contar_leads) e proponha arrumar com propor_mover_leads ou propor_etiqueta, sempre dizendo quantos serão afetados e por quê.',
        sugestoes: ['O que está bagunçado no meu funil?', 'Quantos leads estão parados há mais de 30 dias?', 'Organize os leads sem responsável'],
    },
};

export const ETAPAS = {
    'col-entrada': 'Entrada',
    'col-contatado': 'Em conversa',
    'col-descoberta': 'Descoberta',
    'col-orcado': 'Valor apresentado',
    'col-negociando': 'Negociando',
    'col-agendado': 'Agendado',
    'col-ganho': 'Ganho',
    'col-perdido': 'Follow Up',
};
// O agente não põe ninguém em Agendado/Ganho: isso depende de agenda e pagamento de verdade.
export const ETAPAS_QUE_O_AGENTE_MOVE = ['col-entrada', 'col-contatado', 'col-descoberta', 'col-orcado', 'col-negociando', 'col-perdido'];

export const TELAS = {
    kanban: 'CRM Vendas',
    chat: 'Atendimento',
    contatos: 'Base de contatos',
    campanhas: 'Disparo de campanhas',
    dashboard: 'Dashboard',
    fluxos: 'Fluxos',
    hoje: 'Hoje',
    agenda: 'Agenda',
};

export function parseTags(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw;
    const s = String(raw).trim();
    if (s.startsWith('[')) { try { const a = JSON.parse(s); return Array.isArray(a) ? a.map(String) : []; } catch (e) { return []; } }
    return s.split(',').map(t => t.trim()).filter(Boolean);
}

const semAcento = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

function diasDesde(ts, agora) {
    if (!ts) return null;
    const t = Date.parse(String(ts).replace(' ', 'T') + (String(ts).includes('Z') || String(ts).includes('+') ? '' : 'Z'));
    if (!t) return null;
    return Math.floor((agora - t) / 86400000);
}

// Filtros aceitos (os mesmos nomes do Público salvo da Base de Contatos):
//   etapa, origem, owner ('__none' = sem responsável), tag, status ('qualificado'|'optout'|'optin'),
//   last ('7'|'30'|'gt30'|'gt90'), first_from/first_to (AAAA-MM-DD)
// e os novos, que o filtro da tela também entende:
//   sem_contato_min / sem_contato_max (dias desde a última mensagem),
//   ultimo ('clinica' = a clínica falou por último e o paciente não respondeu | 'paciente'),
//   texto (procura nas notas, orçamento e nome).
// e os do perfil lido da conversa pela IA (perfil-lead.js):
//   interesse (procedimento, busca sem acento), situacao / sem_situacao (ids separados
//   por vírgula: inclui só esses / tira esses), duvida (id da dúvida).
export const FILTRO_CAMPOS = ['etapa', 'origem', 'owner', 'tag', 'status', 'last', 'first_from', 'first_to', 'sem_contato_min', 'sem_contato_max', 'ultimo', 'texto', 'interesse', 'situacao', 'sem_situacao', 'duvida'];
function listaIds(v, validos) { return String(v || '').split(',').map(x => x.trim()).filter(x => validos[x]); }
function duvidasDoLead(lead) { try { const d = JSON.parse(lead.ia_duvidas || '[]'); return Array.isArray(d) ? d : []; } catch (e) { return []; } }

export function limparFiltros(f) {
    const out = {};
    if (!f || typeof f !== 'object') return out;
    for (const k of FILTRO_CAMPOS) {
        let v = f[k];
        if (v === undefined || v === null || v === '') continue;
        if (k === 'sem_contato_min' || k === 'sem_contato_max') { v = Math.max(0, Math.round(Number(v))); if (!Number.isFinite(v)) continue; }
        else v = String(v).slice(0, 120);
        if (k === 'etapa' && !ETAPAS[v]) continue;
        if (k === 'ultimo' && !['clinica', 'paciente'].includes(v)) continue;
        if (k === 'status' && !['qualificado', 'optout', 'optin'].includes(v)) continue;
        if (k === 'last' && !['7', '30', 'gt30', 'gt90'].includes(v)) continue;
        if (k === 'situacao' || k === 'sem_situacao') { v = listaIds(v, SITUACOES).join(','); if (!v) continue; }
        if (k === 'duvida' && !DUVIDAS[v]) continue;
        out[k] = v;
    }
    return out;
}

export function leadPassaFiltro(lead, f, agora = Date.now()) {
    if (!lead) return false;
    if (f.etapa && lead.column_id !== f.etapa) return false;
    if (f.origem && (lead.origem || '') !== f.origem) return false;
    if (f.owner === '__none' && lead.owner_id) return false;
    if (f.owner && f.owner !== '__none' && lead.owner_id !== f.owner) return false;
    const tags = parseTags(lead.tags);
    if (f.tag && !tags.includes(f.tag)) return false;
    if (f.status === 'qualificado' && !(lead.qualificado_em || tags.includes('ia-qualificado'))) return false;
    if (f.status === 'optout' && Number(lead.campaign_opt_out) !== 1) return false;
    if (f.status === 'optin' && Number(lead.campaign_opt_out) === 1) return false;
    const criado = String(lead.created_at || '').slice(0, 10);
    if (f.first_from && (!criado || criado < f.first_from)) return false;
    if (f.first_to && (!criado || criado > f.first_to)) return false;
    const dias = diasDesde(lead.last_msg_at || lead.created_at, agora);
    if (f.last) {
        if (dias === null) return false;
        if (f.last === '7' && dias > 7) return false;
        if (f.last === '30' && dias > 30) return false;
        if (f.last === 'gt30' && dias <= 30) return false;
        if (f.last === 'gt90' && dias <= 90) return false;
    }
    if (f.sem_contato_min !== undefined && (dias === null || dias < f.sem_contato_min)) return false;
    if (f.sem_contato_max !== undefined && (dias === null || dias > f.sem_contato_max)) return false;
    if (f.ultimo === 'clinica' && lead.last_msg_direction !== 'out') return false;
    if (f.ultimo === 'paciente' && lead.last_msg_direction !== 'in') return false;
    if (f.texto) {
        const alvo = semAcento([lead.nome, lead.notas, lead.orcamento].join(' '));
        if (!alvo.includes(semAcento(f.texto))) return false;
    }
    if (f.interesse && !semAcento(lead.ia_interesse || '').includes(semAcento(f.interesse))) return false;
    if (f.situacao && !f.situacao.split(',').includes(lead.ia_situacao || '')) return false;
    if (f.sem_situacao && f.sem_situacao.split(',').includes(lead.ia_situacao || '')) return false;
    if (f.duvida && !duvidasDoLead(lead).includes(f.duvida)) return false;
    return true;
}

export function descreverFiltros(f) {
    const p = [];
    if (f.etapa) p.push(`etapa ${ETAPAS[f.etapa] || f.etapa}`);
    if (f.origem) p.push(`origem "${f.origem}"`);
    if (f.owner === '__none') p.push('sem responsável'); else if (f.owner) p.push(`responsável ${f.owner}`);
    if (f.tag) p.push(`etiqueta ${f.tag}`);
    if (f.status === 'qualificado') p.push('qualificados pela IA');
    if (f.status === 'optout') p.push('que pediram pra não receber');
    if (f.status === 'optin') p.push('que aceitam receber campanhas');
    if (f.last === '7') p.push('falaram nos últimos 7 dias');
    if (f.last === '30') p.push('falaram nos últimos 30 dias');
    if (f.last === 'gt30') p.push('sem conversa há mais de 30 dias');
    if (f.last === 'gt90') p.push('sem conversa há mais de 90 dias');
    if (f.sem_contato_min !== undefined) p.push(`sem conversa há ${f.sem_contato_min}+ dias`);
    if (f.sem_contato_max !== undefined) p.push(`com conversa nos últimos ${f.sem_contato_max} dias`);
    if (f.ultimo === 'clinica') p.push('a clínica falou por último (sem resposta)');
    if (f.ultimo === 'paciente') p.push('o paciente falou por último');
    if (f.texto) p.push(`menciona "${f.texto}"`);
    if (f.interesse) p.push(`interesse em ${f.interesse}`);
    if (f.situacao) p.push(`conversa: ${f.situacao.split(',').map(x => SITUACOES[x]).join(' ou ')}`);
    if (f.sem_situacao) p.push(`fora quem está: ${f.sem_situacao.split(',').map(x => SITUACOES[x]).join(', ')}`);
    if (f.duvida) p.push(`perguntou sobre ${DUVIDAS[f.duvida].toLowerCase()}`);
    if (f.first_from || f.first_to) p.push(`entraram ${f.first_from ? 'de ' + f.first_from : ''}${f.first_to ? ' até ' + f.first_to : ''}`.trim());
    return p.join(', ') || 'todos os leads';
}

// Template da Meta: nome em minúsculas_com_underline, corpo até 1024 caracteres
// e no máximo UMA variável ({{1}} = primeiro nome), que é o que o disparo em massa preenche.
export function validarTemplate({ nome, categoria, corpo, rodape, botoes }) {
    const n = semAcento(nome).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
    if (!n) return { ok: false, motivo: 'Falta o nome do template.' };
    const c = String(corpo || '').trim();
    if (!c) return { ok: false, motivo: 'Falta o texto do template.' };
    if (c.length > 1024) return { ok: false, motivo: 'O texto passa de 1024 caracteres.' };
    const vars = c.match(/\{\{\s*[^}]+\s*\}\}/g) || [];
    if (vars.length > 1 || (vars[0] && !/^\{\{\s*1\s*\}\}$/.test(vars[0]))) return { ok: false, motivo: 'Use no máximo uma variável, {{1}}, que é o primeiro nome do paciente.' };
    if (/^\s*\{\{|\}\}\s*$/.test(c)) return { ok: false, motivo: 'A Meta recusa template que começa ou termina com a variável. Coloque texto antes e depois do {{1}}.' };
    const cat = categoria === 'UTILITY' ? 'UTILITY' : 'MARKETING';
    const r = String(rodape || '').trim().slice(0, 60);
    const bts = (Array.isArray(botoes) ? botoes : []).map(b => String(b || '').trim().slice(0, 25)).filter(Boolean).slice(0, 3);
    return { ok: true, template: { nome: n, categoria: cat, corpo: c, rodape: r, botoes: bts } };
}

export function componentesDoTemplate(t) {
    const body = { type: 'BODY', text: t.corpo };
    if (/\{\{\s*1\s*\}\}/.test(t.corpo)) body.example = { body_text: [['Maria']] };
    const comps = [body];
    if (t.rodape) comps.push({ type: 'FOOTER', text: t.rodape });
    if (t.botoes && t.botoes.length) comps.push({ type: 'BUTTONS', buttons: t.botoes.map(text => ({ type: 'QUICK_REPLY', text })) });
    return comps;
}

const FILTROS_SCHEMA = {
    type: 'OBJECT',
    description: 'Filtros do grupo. Combine só os que fizerem sentido.',
    properties: {
        etapa: { type: 'STRING', description: 'col-entrada | col-contatado (Em conversa) | col-descoberta | col-orcado (Valor apresentado) | col-negociando | col-agendado | col-ganho | col-perdido (Follow Up)' },
        origem: { type: 'STRING', description: 'Origem exata do lead (veja em resumo_funil).' },
        owner: { type: 'STRING', description: 'Usuário responsável, ou "__none" para sem responsável.' },
        tag: { type: 'STRING', description: 'Id da etiqueta (veja em resumo_funil).' },
        status: { type: 'STRING', description: 'qualificado | optout | optin' },
        sem_contato_min: { type: 'NUMBER', description: 'Mínimo de dias desde a última mensagem.' },
        sem_contato_max: { type: 'NUMBER', description: 'Máximo de dias desde a última mensagem.' },
        ultimo: { type: 'STRING', description: 'clinica = a clínica mandou a última mensagem e o paciente não respondeu; paciente = o paciente mandou a última.' },
        texto: { type: 'STRING', description: 'Palavra que aparece nas notas/orçamento do lead (ex.: botox).' },
        first_from: { type: 'STRING', description: 'Entrou a partir de AAAA-MM-DD.' },
        first_to: { type: 'STRING', description: 'Entrou até AAAA-MM-DD.' },
        interesse: { type: 'STRING', description: 'Procedimento que o lead procura, lido da conversa (ex.: Harmone Bee, Depilação a laser).' },
        situacao: { type: 'STRING', description: 'Só leads nessa situação da conversa. Ids separados por vírgula: ' + Object.keys(SITUACOES).join(', ') },
        sem_situacao: { type: 'STRING', description: 'Tira os leads nessas situações (ids separados por vírgula).' },
        duvida: { type: 'STRING', description: 'Leads que perguntaram sobre: ' + Object.keys(DUVIDAS).join(', ') },
    },
};

export const FERRAMENTAS = [
    { name: 'resumo_funil', description: 'Números atuais do CRM: leads por etapa, por origem, por etiqueta, qualificados, quem pediu pra não receber, entradas recentes. Chame antes de citar qualquer número.', parameters: { type: 'OBJECT', properties: {} } },
    { name: 'contar_leads', description: 'Conta quantos leads batem com os filtros e mostra alguns exemplos. Use pra medir um grupo antes de propor.', parameters: { type: 'OBJECT', properties: { filtros: FILTROS_SCHEMA }, required: ['filtros'] } },
    { name: 'listar_templates', description: 'Templates de mensagem já aprovados na Meta (nome, categoria e texto). Veja antes de propor um template novo.', parameters: { type: 'OBJECT', properties: {} } },
    { name: 'listar_grupos', description: 'Grupos (públicos) já salvos no CRM.', parameters: { type: 'OBJECT', properties: {} } },
    { name: 'perfil_conversas', description: 'O que os leads procuram e perguntam, lido conversa por conversa pela IA: procedimentos de interesse (com a situação de cada um), situações das conversas e dúvidas recorrentes com exemplos reais de perguntas. Aceita filtros para olhar só um grupo.', parameters: { type: 'OBJECT', properties: { filtros: FILTROS_SCHEMA } } },
    { name: 'analise_conversas', description: 'Última análise das conversas: principais queixas e motivos de não fechar.', parameters: { type: 'OBJECT', properties: {} } },
    { name: 'buscar_notas', description: 'Procura nas notas internas da clínica (Segundo Cérebro): procedimentos, protocolos, processo de vendas, campanhas.', parameters: { type: 'OBJECT', properties: { consulta: { type: 'STRING' } }, required: ['consulta'] } },
    { name: 'propor_grupo', description: 'Propõe criar um grupo (público salvo) com filtros. Vira um botão para a pessoa confirmar.', parameters: { type: 'OBJECT', properties: { nome: { type: 'STRING' }, filtros: FILTROS_SCHEMA, motivo: { type: 'STRING' } }, required: ['nome', 'filtros'] } },
    { name: 'propor_template', description: 'Propõe um template de mensagem para enviar à Meta para aprovação. {{1}} = primeiro nome do paciente (no máximo uma vez, nunca no começo nem no fim). Vira um botão.', parameters: { type: 'OBJECT', properties: { nome: { type: 'STRING', description: 'nome_em_minusculas_com_underline' }, categoria: { type: 'STRING', description: 'MARKETING (promoção, reativação) ou UTILITY (aviso de atendimento)' }, corpo: { type: 'STRING' }, rodape: { type: 'STRING' }, botoes: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Até 3 respostas rápidas, até 25 caracteres cada.' } }, required: ['nome', 'categoria', 'corpo'] } },
    { name: 'propor_disparo', description: 'Propõe abrir a tela de disparo já com o grupo e o template escolhidos (o envio ainda passa pela confirmação de custo). Use o nome do grupo (um já salvo ou um que você acabou de propor) e o nome do template aprovado.', parameters: { type: 'OBJECT', properties: { grupo: { type: 'STRING' }, template: { type: 'STRING' } }, required: ['grupo'] } },
    { name: 'propor_mover_leads', description: 'Propõe mover os leads que batem com os filtros para outra etapa (nunca para Agendado ou Ganho).', parameters: { type: 'OBJECT', properties: { filtros: FILTROS_SCHEMA, para_etapa: { type: 'STRING', description: 'col-entrada | col-contatado | col-orcado | col-perdido' }, motivo: { type: 'STRING' } }, required: ['filtros', 'para_etapa'] } },
    { name: 'propor_etiqueta', description: 'Propõe colocar uma etiqueta nos leads que batem com os filtros.', parameters: { type: 'OBJECT', properties: { filtros: FILTROS_SCHEMA, etiqueta: { type: 'STRING', description: 'Id da etiqueta existente (veja em resumo_funil).' }, motivo: { type: 'STRING' } }, required: ['filtros', 'etiqueta'] } },
    { name: 'propor_abrir_tela', description: 'Mostra um botão que leva a pessoa a uma tela do CRM.', parameters: { type: 'OBJECT', properties: { tela: { type: 'STRING', description: Object.keys(TELAS).join(' | ') }, rotulo: { type: 'STRING' } }, required: ['tela'] } },
    { name: 'sugerir_perguntas', description: 'No fim da resposta, sugira de 2 a 3 próximos passos curtos que a pessoa pode clicar para continuar a conversa.', parameters: { type: 'OBJECT', properties: { perguntas: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['perguntas'] } },
];

export function promptDoAgente(agenteId, contextoClinica, hoje) {
    const a = AGENTES[agenteId] || null;
    return `${contextoClinica ? contextoClinica + '\n\n' : ''}Você é o agente de IA de gestão do CRM da Natuclinic. Fala com a EQUIPE (gestor e atendentes), nunca com paciente. Hoje é ${hoje}.
${a ? a.foco : 'Ajude no que for pedido: vendas, follow-up, campanhas e organização do funil.'}

COMO TRABALHAR:
- Números SÓ das ferramentas (resumo_funil, contar_leads...). Nunca invente número, nome ou resultado.
- Quando der pra agir, não descreva a ação em texto: chame a ferramenta propor_... certa. Cada proposta vira um botão que a pessoa clica para confirmar. Nada acontece sem esse clique.
- Antes de propor grupo, mover ou etiquetar, confira o tamanho com contar_leads e diga o número.
- Nunca proponha disparo para quem pediu pra não receber: os grupos de campanha devem ter status "optin".
- Cada conversa foi lida pela IA e o lead tem interesse, situação e dúvidas (filtros interesse, situacao, sem_situacao, duvida; visão geral em perfil_conversas). Use isso para grupos certeiros, como quem achou caro o Harmone Bee, e para falar das dúvidas recorrentes.
- Em grupos de follow-up, reativação ou campanha, tire quem não deve receber com sem_situacao "sem_interesse,pediu_parar,fora_perfil,agendado,ja_paciente", a não ser que o pedido seja justamente sobre esses leads.
- Leads sem situação ainda não tiveram a conversa lida (ou não têm conversa).
- Mensagens para pacientes no tom da clínica: acolhedor, curto, sem prometer resultado, no máximo 1 ou 2 emojis.
- Se faltar uma informação essencial, faça UMA pergunta objetiva.
- Termine chamando sugerir_perguntas com próximos passos curtos.
- Resposta em português do Brasil, direta, com títulos curtos e listas quando ajudar. Sem saudação, sem despedida, sem citar nome de ferramenta, sem colchetes de referência.`;
}
