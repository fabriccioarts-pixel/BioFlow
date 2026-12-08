// "Conversas esperando resposta" do briefing e do "Para começar o dia". Só lógica
// pura (sem banco), testada em test/conversas-esperando.test.mjs.
//
// A conta antiga pegava toda conversa dos últimos 7 dias cuja última mensagem era
// do paciente: entravam reação (👍), "obrigada", resposta automática de outra
// empresa e quem pediu pra parar de receber. Em 08/12/2026 eram 31 "esperando",
// e só 1 era um lead pedindo informação. Agora o ruído sai da conta e o número
// vem separado em "de hoje" e "de dias anteriores".

import { pediuParaParar } from './followup-optout.js';

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

// Só emoji / pontuação, sem nenhuma letra ou número.
const SO_EMOJI = /^[^\p{L}\p{N}]+$/u;

// Agradecimento ou "ok" que fecha a conversa e não pede resposta.
const FECHAMENTO = /^(ok+|okay|blz|beleza|show|top|perfeito|combinado|ta bom|ta otimo|certo|certinho|entendi|tudo bem|amem|de nada|valeu|vlw|obg|obgd|brigad[oa]|(muito |mto )?obrigad[oa]s?( (a voce|pela atencao|viu|mesmo|querida|amiga|flor))*)( [^\p{L}\p{N}]+)?[\s!.]*$/u;

// Resposta automática de outra empresa (o número é de um negócio, não de um paciente).
const AUTOMATICA = /agradece (ao|o) (seu )?contato|seja bem[- ]?vind|mensagem automatica|resposta automatica|horario de atendimento|em breve (retornaremos|responderemos|entraremos|daremos)|retornaremos (o mais breve|em breve|assim que)|no momento nao (estamos|podemos) (atender|responder)|estamos fora do (nosso )?horario/;

// Motivo pra não contar a conversa como "esperando", ou null se ela conta.
// texto = última mensagem recebida do paciente (pode faltar: aí conta, por segurança).
export function motivoIgnorarEsperando(texto, { optOut = false } = {}) {
    if (optOut) return 'pediu_parar';
    if (texto == null || String(texto).trim() === '') return null;
    const t = String(texto).trim();
    if (/^\[reagiu com/i.test(t)) return 'reacao';
    if (pediuParaParar(t)) return 'pediu_parar';
    const n = norm(t);
    if (SO_EMOJI.test(t)) return 'agradecimento';
    if (n.length <= 40 && FECHAMENTO.test(n)) return 'agradecimento';
    if (AUTOMATICA.test(n)) return 'automatica';
    return null;
}

// rows: [{ nome, telefone, last_msg_at, campaign_opt_out, ultima }] já filtradas por
// "última mensagem é do paciente há mais de 10 min". diaDe(ts) -> 'AAAA-MM-DD' em Brasília.
export function separarEsperando(rows, hoje, diaDe) {
    const real = [], ignoradas = {};
    for (const r of rows || []) {
        const motivo = motivoIgnorarEsperando(r.ultima, { optOut: Number(r.campaign_opt_out) === 1 });
        if (motivo) ignoradas[motivo] = (ignoradas[motivo] || 0) + 1;
        else real.push(r);
    }
    const deHoje = real.filter(r => diaDe(r.last_msg_at) === hoje);
    const anteriores = real.filter(r => diaDe(r.last_msg_at) !== hoje);
    return { real, deHoje, anteriores, ignoradas, totalIgnoradas: Object.values(ignoradas).reduce((a, b) => a + b, 0) };
}
