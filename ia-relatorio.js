// Relatório da IA do WhatsApp — classifica como terminou cada conversa em que a
// IA respondeu, pra equipe "treinar" a IA (instruções principais e Segundo
// Cérebro) a partir de conversas reais. Só lógica pura (sem banco, sem rede),
// testada em test/ia-relatorio.test.mjs. A rota é /api/ai-agent/relatorio.
//
// Tipos:
//   assumiu       → a equipe entrou no meio sem a IA ter passado a conversa
//                   (sinal mais forte de que a IA travou, errou ou demorou)
//   sem_resposta  → o paciente falou por último e ninguém respondeu há 30 min+
//   sumiu         → a IA (ou automação) falou por último e o paciente sumiu há 24h+
//   passou        → a IA qualificou e passou pra equipe (o esperado)
//   andamento     → conversa ainda rolando; só entra na contagem

// Quem manda mensagem sozinho (não é gente da equipe).
export const IA_REL_AUTOMATICOS = new Set(['ia', 'followup', 'programada', 'lembrete']);

// Datas do D1 vêm como 'YYYY-MM-DD HH:MM:SS' em UTC.
export function iaRelTs(ts) {
    if (!ts) return 0;
    const s = String(ts).includes('T') ? String(ts) : String(ts).replace(' ', 'T') + 'Z';
    const t = new Date(s).getTime();
    return Number.isNaN(t) ? 0 : t;
}

export function iaRelTexto(msg) {
    return String(msg || '')
        .replace(/\[FILE:[^\]]*\]\S*/g, '(mídia)')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 400);
}

// msgs: mensagens da conversa em ordem de tempo ({ direction, sent_by, message, timestamp }).
// qualificadoEm: ms de quando a IA qualificou o lead (evento lead_qualificado_ia), ou null.
export function iaRelClassificar(msgs, qualificadoEm, agoraMs = Date.now()) {
    if (!Array.isArray(msgs) || !msgs.length) return null;
    const iIa = msgs.findIndex(m => m.direction === 'out' && m.sent_by === 'ia');
    if (iIa < 0) return null;
    const ehHumano = (m) => m.direction === 'out' && !IA_REL_AUTOMATICOS.has(m.sent_by);
    const iHumano = msgs.findIndex((m, i) => i > iIa && ehHumano(m));
    const item = (m) => ({ texto: iaRelTexto(m.message), quando: m.timestamp });
    const doPaciente = (fim) => msgs.slice(0, fim).filter(m => m.direction === 'in').slice(-3).map(item);
    const daIa = (fim) => {
        const m = msgs.slice(0, fim).filter(x => x.direction === 'out' && x.sent_by === 'ia').pop();
        return m ? item(m) : null;
    };

    if (iHumano >= 0) {
        const h = msgs[iHumano];
        // Margem de 1 min: o evento de qualificação é gravado logo depois da despedida da IA.
        const passou = qualificadoEm != null && qualificadoEm <= iaRelTs(h.timestamp) + 60000;
        const humano = msgs.slice(iHumano).filter(m => ehHumano(m) && m.sent_by === h.sent_by).slice(0, 2).map(item);
        return {
            tipo: passou ? 'passou' : 'assumiu', quando: h.timestamp, atendente: h.sent_by || null,
            paciente: doPaciente(iHumano), ia: daIa(iHumano), humano,
        };
    }

    const ult = msgs[msgs.length - 1];
    const idadeMin = (agoraMs - iaRelTs(ult.timestamp)) / 60000;
    if (ult.direction === 'in' && idadeMin > 30) {
        return {
            tipo: 'sem_resposta', quando: ult.timestamp, ia_passou: qualificadoEm != null,
            paciente: doPaciente(msgs.length), ia: daIa(msgs.length), humano: [],
        };
    }
    if (ult.direction === 'out' && idadeMin > 24 * 60) {
        return {
            tipo: qualificadoEm != null ? 'passou' : 'sumiu', quando: ult.timestamp,
            paciente: doPaciente(msgs.length), ia: daIa(msgs.length), humano: [],
        };
    }
    return { tipo: 'andamento', quando: ult.timestamp };
}

// Ordem de leitura: o que precisa de ação primeiro, depois o que ensina mais.
export const IA_REL_ORDEM = { sem_resposta: 0, assumiu: 1, sumiu: 2, passou: 3 };
