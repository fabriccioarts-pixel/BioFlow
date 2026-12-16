// Oportunidade de ganho (pedido da clínica em 16/12/2026): quando a Nati ou a
// equipe passa valor na conversa, o CRM anota o que foi oferecido e quanto vale.
//
// Fica separada do orçamento de propósito: o orçamento do card vira "a receber"
// no Financeiro, e valor apresentado não é venda. O valor da oportunidade é o da
// opção recomendada no Pix: o primeiro valor cheio da resposta (a Nati sempre
// cita primeiro o recomendado e, no combo, o à vista antes do parcelado).
//
// Módulo puro (sem banco), testado em test/ia-oportunidade.test.mjs.

import { cicloAtual, mensagemDaConversa, mensagemComValor } from './ia-funil.js';

const VALOR_RE = /R\$\s*(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)/gi;

function centavos(txt) {
    const [inteiro, dec = ''] = String(txt).replace(/\./g, '').split(',');
    return Number(inteiro) * 100 + Number((dec + '00').slice(0, 2));
}

// Valores em R$ citados no texto. "parcela": é o valor de cada parcela ou de cada
// sessão (ex.: "8x de R$ 156,25", "R$ 81,00 por sessão"), não o total oferecido.
export function valoresCitados(texto) {
    const t = String(texto || '');
    const out = [];
    for (const m of t.matchAll(VALOR_RE)) {
        const antes = t.slice(Math.max(0, m.index - 24), m.index).toLowerCase();
        const depois = t.slice(m.index + m[0].length, m.index + m[0].length + 24).toLowerCase();
        const parcela = /\d+\s*x\s*(de\s*)?$/.test(antes) || /(parcelas?|vezes|mensais|mensalidades?)\s*(de\s*)?$/.test(antes)
            || /^\s*(por|\/|a|cada)\s*(sess|m[eê]s|parcela|aplica)/.test(depois) || /^\s*(cada|mensais|por m[eê]s)/.test(depois);
        out.push({ cents: centavos(m[1]), parcela });
    }
    return out;
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const nomeCurto = (nome) => String(nome || '').replace(/\s*\((?:pacote|sess)[^)]*\)+\s*$/i, '').replace(/\s+/g, ' ').trim();

// O que foi oferecido num conjunto de mensagens (a resposta inteira).
// tabela: [{ nome, valor }] da tabela de preços, pra dar nome ao valor.
// contexto: o que veio antes na conversa (a região que a paciente pediu), pra desempatar.
export function oportunidadeDoTexto(texto, tabela, contexto = '') {
    const cheios = valoresCitados(texto).filter(v => !v.parcela && v.cents > 0);
    if (!cheios.length) return null;
    const linhas = (tabela || []).filter(r => r && r.valor != null);
    // Vários itens com o mesmo preço (ex.: R$ 809,99 é virilha + perianal e também
    // peito e barriga): fica o que tem mais palavras do nome citadas na mensagem.
    const textoNorm = norm(texto);
    const ctxNorm = norm(contexto);
    const pontos = (nome) => norm(nomeCurto(nome)).replace(/\b(laser|combo|sessoes|sessao|pacote|com|completa|completo)\b/g, ' ')
        .split(/[^a-z0-9]+/).filter(w => w.length > 3)
        .reduce((p, w) => p + (textoNorm.includes(w) ? 2 : ctxNorm.includes(w) ? 1 : 0), 0);
    const nomeDe = (cents) => {
        const achadas = linhas.filter(r => Math.round(Number(r.valor) * 100) === cents);
        if (!achadas.length) return '';
        let melhor = achadas[0], max = -1;
        for (const r of achadas) { const p = pontos(r.nome); if (p > max) { max = p; melhor = r; } }
        return nomeCurto(melhor.nome);
    };
    const opcoes = [];
    for (const v of cheios) {
        if (opcoes.some(o => o.cents === v.cents)) continue;
        opcoes.push({ cents: v.cents, nome: nomeDe(v.cents) });
        if (opcoes.length >= 6) break;
    }
    // Recomendada: a primeira que bate com a tabela; sem nenhuma, a primeira citada.
    const rec = opcoes.find(o => o.nome) || opcoes[0];
    return { valor_cents: rec.cents, procedimento: rec.nome, opcoes };
}

// A última resposta nossa com valor no atendimento atual: as mensagens seguidas
// que mandamos (sem o paciente no meio), a partir da primeira que tem R$.
export function ultimaOfertaDaConversa(msgs) {
    const ciclo = cicloAtual(msgs);
    let ultima = null;
    for (let i = 0; i < ciclo.length; i++) {
        if (!mensagemComValor(ciclo[i])) continue;
        const turno = [ciclo[i]];
        let j = i + 1;
        while (j < ciclo.length && ciclo[j].direction === 'out') {
            if (mensagemDaConversa(ciclo[j])) turno.push(ciclo[j]);
            j++;
        }
        const contexto = ciclo.slice(Math.max(0, i - 12), i).map(m => m.message || '').join('\n');
        ultima = { msg_id: ciclo[i].id || String(ciclo[i].timestamp), timestamp: ciclo[i].timestamp, autor: ciclo[i].sent_by || null, texto: turno.map(m => m.message || '').join('\n'), contexto };
        i = j - 1;
    }
    return ultima;
}

// Situação da oportunidade pela etapa atual do lead.
export function situacaoDaOportunidade(coluna) {
    if (coluna === 'col-agendado' || coluna === 'col-ganho') return 'ganha';
    if (coluna === 'col-perdido') return 'parada';
    return 'aberta';
}
