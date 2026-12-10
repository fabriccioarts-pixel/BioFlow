// Enquete e Evento do chat (menu +). A API oficial do WhatsApp não envia a enquete nem
// o evento nativos do app, então:
// - Enquete vira mensagem interativa: até 3 opções = botões; de 4 a 10 = lista.
//   O toque do paciente chega no webhook como button_reply / list_reply (texto da opção).
// - Evento vira um cartão com data, hora e endereço + botão "Adicionar à agenda"
//   (link do Google Agenda já preenchido) e o link "Como chegar" no Google Maps.
// Só lógica pura, testada em test/wa-interativo.test.mjs.

export const ENQUETE_MAX_OPCOES = 10;
export const ENQUETE_MAX_BOTOES = 3;
const LIMITE_BOTAO = 20;   // título de botão de resposta (Meta)
const LIMITE_LINHA = 24;   // título de linha da lista (Meta)
const LIMITE_CORPO = 1024; // corpo da mensagem interativa
const LIMITE_CABECALHO = 60;

export const UNIDADES_EVENTO = {
    taguatinga: { nome: 'Natuclinic Taguatinga', endereco: 'QNE 1, Lote 17/20, Loja 02, Taguatinga Norte, Brasília-DF' },
    planaltina: { nome: 'Natuclinic Planaltina-DF', endereco: 'Cond. Estância 1, Módulo C/E, Lt 1, em frente à SkyFit, Planaltina-DF' },
};

const limpa = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

// Valida e normaliza a enquete. Lança Error com mensagem pronta pra equipe.
export function validarEnquete({ pergunta, opcoes }) {
    const p = String(pergunta == null ? '' : pergunta).trim();
    if (!p) throw new Error('Escreva a pergunta da enquete.');
    if (p.length > 900) throw new Error('A pergunta passou de 900 caracteres.');
    const vistas = new Set();
    const ops = [];
    for (const o of (Array.isArray(opcoes) ? opcoes : [])) {
        const t = limpa(o);
        if (!t) continue;
        const chave = t.toLowerCase();
        if (vistas.has(chave)) continue;
        vistas.add(chave);
        ops.push(t);
    }
    if (ops.length < 2) throw new Error('Coloque pelo menos 2 opções.');
    if (ops.length > ENQUETE_MAX_OPCOES) throw new Error(`No máximo ${ENQUETE_MAX_OPCOES} opções.`);
    const limite = ops.length <= ENQUETE_MAX_BOTOES ? LIMITE_BOTAO : LIMITE_LINHA;
    const longa = ops.find(o => o.length > limite);
    if (longa) {
        throw new Error(ops.length <= ENQUETE_MAX_BOTOES
            ? `Com até 3 opções cada uma vira botão e cabe no máximo ${LIMITE_BOTAO} caracteres ("${longa}").`
            : `Cada opção da lista cabe no máximo ${LIMITE_LINHA} caracteres ("${longa}").`);
    }
    return { pergunta: p, opcoes: ops, formato: ops.length <= ENQUETE_MAX_BOTOES ? 'botoes' : 'lista' };
}

export function montarPedidoEnquete(to, enquete) {
    const { pergunta, opcoes, formato } = validarEnquete(enquete);
    const interactive = formato === 'botoes'
        ? {
            type: 'button',
            body: { text: pergunta },
            action: { buttons: opcoes.map((t, i) => ({ type: 'reply', reply: { id: `enq_${i + 1}`, title: t } })) },
        }
        : {
            type: 'list',
            body: { text: pergunta },
            action: {
                button: 'Ver opções',
                sections: [{ title: 'Opções', rows: opcoes.map((t, i) => ({ id: `enq_${i + 1}`, title: t })) }],
            },
        };
    return { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'interactive', interactive };
}

// Texto gravado no histórico (o balão do CRM desenha a partir dele; a IA lê assim).
export function textoEnqueteHistorico(enquete) {
    const { pergunta, opcoes } = validarEnquete(enquete);
    return `📊 _Enquete_\n${pergunta}\n${opcoes.map(o => `• ${o}`).join('\n')}`;
}

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const dois = (n) => String(n).padStart(2, '0');

// data "AAAA-MM-DD", hora "HH:MM". Devolve o evento validado com os textos prontos.
export function validarEvento({ titulo, data, hora, duracao, unidade, endereco, observacao }) {
    const t = limpa(titulo);
    if (!t) throw new Error('Dê um nome ao evento.');
    if (t.length > LIMITE_CABECALHO) throw new Error(`O nome do evento cabe no máximo ${LIMITE_CABECALHO} caracteres.`);
    const md = String(data || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!md) throw new Error('Escolha a data.');
    const mh = String(hora || '').match(/^(\d{2}):(\d{2})$/);
    if (!mh) throw new Error('Escolha o horário.');
    const [ano, mes, dia] = [Number(md[1]), Number(md[2]), Number(md[3])];
    const d = new Date(Date.UTC(ano, mes - 1, dia));
    if (d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) throw new Error('Data inválida.');
    const [h, mi] = [Number(mh[1]), Number(mh[2])];
    if (h > 23 || mi > 59) throw new Error('Horário inválido.');
    const dur = Math.round(Number(duracao) || 30);
    if (dur < 5 || dur > 600) throw new Error('A duração vai de 5 a 600 minutos.');
    const u = UNIDADES_EVENTO[unidade];
    const local = u ? u.nome : 'Natuclinic';
    const end = limpa(endereco) || (u ? u.endereco : '');
    const obs = String(observacao == null ? '' : observacao).trim().slice(0, 300);
    return { titulo: t, ano, mes, dia, h, mi, dur, diaSemana: DIAS[d.getUTCDay()], local, endereco: end, observacao: obs };
}

const dataBR = (e) => `${dois(e.dia)}/${dois(e.mes)}/${e.ano}`;
const horaBR = (e) => `${dois(e.h)}:${dois(e.mi)}`;

// Hora local de Brasília no formato do Google Agenda (com ctz=America/Sao_Paulo).
function carimbo(ano, mes, dia, h, mi) {
    const d = new Date(Date.UTC(ano, mes - 1, dia, h, mi));
    return `${d.getUTCFullYear()}${dois(d.getUTCMonth() + 1)}${dois(d.getUTCDate())}T${dois(d.getUTCHours())}${dois(d.getUTCMinutes())}00`;
}

export function linkGoogleAgenda(e) {
    const ini = carimbo(e.ano, e.mes, e.dia, e.h, e.mi);
    const fim = carimbo(e.ano, e.mes, e.dia, e.h, e.mi + e.dur);
    const local = [e.local, e.endereco].filter(Boolean).join(' - ');
    const q = new URLSearchParams({ action: 'TEMPLATE', text: `${e.titulo} - Natuclinic`, dates: `${ini}/${fim}`, ctz: 'America/Sao_Paulo', location: local });
    if (e.observacao) q.set('details', e.observacao);
    return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

export function linkComoChegar(e) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([e.local, e.endereco].filter(Boolean).join(', '))}`;
}

function corpoEvento(e) {
    const linhas = [
        `🗓️ ${e.diaSemana[0].toUpperCase()}${e.diaSemana.slice(1)}, ${dataBR(e)}`,
        `⏰ ${horaBR(e)} (${e.dur} min)`,
        `📍 ${e.local}${e.endereco ? `\n${e.endereco}` : ''}`,
    ];
    if (e.endereco) linhas.push(`Como chegar: ${linkComoChegar(e)}`);
    if (e.observacao) linhas.push('', e.observacao);
    return linhas.join('\n').slice(0, LIMITE_CORPO);
}

export function montarPedidoEvento(to, evento) {
    const e = validarEvento(evento);
    return {
        messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'interactive',
        interactive: {
            type: 'cta_url',
            header: { type: 'text', text: e.titulo },
            body: { text: corpoEvento(e) },
            footer: { text: 'Toque abaixo pra salvar na sua agenda' },
            action: { name: 'cta_url', parameters: { display_text: 'Adicionar à agenda', url: linkGoogleAgenda(e) } },
        },
    };
}

export function textoEventoHistorico(evento) {
    const e = validarEvento(evento);
    const l = [
        '📅 _Evento_',
        `Título: ${e.titulo}`,
        `Data: ${e.diaSemana}, ${dataBR(e)}`,
        `Horário: ${horaBR(e)} (${e.dur} min)`,
        `Local: ${e.local}`,
    ];
    if (e.endereco) l.push(`Endereço: ${e.endereco}`);
    if (e.observacao) l.push(`Obs: ${e.observacao.replace(/\n+/g, ' ')}`);
    l.push(`Agenda: ${linkGoogleAgenda(e)}`);
    return l.join('\n');
}
