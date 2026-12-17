// TEMPERATURA DO LEAD (17/12/2026): quente, morno, frio ou sem chance, tirada do
// que o CRM já sabe, sem chamar a IA de novo:
//   - a situação da conversa lida pela Nati (lead.ia_situacao, de perfil-lead.js);
//   - "Qualificado (IA)" (qualificado_em ou etiqueta ia-qualificado);
//   - quando foi a última mensagem e de quem (last_msg_at / last_msg_direction).
// Não é porcentagem de propósito: sem histórico, um "73%" seria número inventado.
// Script comum (o Kanban chama window.leadTemperatura ao desenhar o card).
(function (raiz) {
    const DIA = 86400000;
    const SEM_CHANCE = ['sem_interesse', 'pediu_parar', 'fora_perfil'];
    const FRIOS = ['sumiu', 'nunca_respondeu'];
    const MORNOS = ['negociando', 'vai_pensar', 'achou_caro'];

    const NIVEIS = {
        quente: { rotulo: 'Quente', ordem: 3 },
        morno: { rotulo: 'Morno', ordem: 2 },
        frio: { rotulo: 'Frio', ordem: 1 },
        sem: { rotulo: 'Sem chance', ordem: 0 },
    };

    // "2026-12-17 13:05:00" (UTC, como o banco grava) ou ISO -> ms.
    function ms(ts) {
        if (!ts) return 0;
        let s = String(ts).trim();
        if (s.includes(' ') && !s.includes('T')) s = s.replace(' ', 'T') + 'Z';
        const v = new Date(s).getTime();
        return isNaN(v) ? 0 : v;
    }

    function tags(lead) {
        return String(lead.tags || '').split(',').map(t => t.trim()).filter(Boolean);
    }

    // { nivel, rotulo, motivo } ou null quando não faz sentido medir (já agendou,
    // ganhou, foi descartado ou já é paciente).
    function leadTemperatura(lead, agora = Date.now()) {
        if (!lead) return null;
        const col = lead.column || lead.column_id || '';
        const tg = tags(lead);
        const sit = lead.ia_situacao || '';
        if (col === 'col-ganho' || col === 'col-agendado' || tg.includes('descartado')) return null;
        if (sit === 'agendado' || sit === 'ja_paciente') return null;

        const ultima = ms(lead.last_msg_at);
        const dias = ultima ? (agora - ultima) / DIA : Infinity;
        const dele = lead.last_msg_direction === 'in';
        const r = (nivel, motivo) => ({ nivel, rotulo: NIVEIS[nivel].rotulo, ordem: NIVEIS[nivel].ordem, motivo });

        if (SEM_CHANCE.includes(sit)) return r('sem', 'A conversa indica que não vai fechar (sem interesse, pediu para parar ou fora do perfil).');
        if (lead.qualificado_em || tg.includes('ia-qualificado')) return r('quente', 'A Nati marcou como pronto para fechar.');
        if (sit === 'quer_agendar' && dias <= 7) return r('quente', 'Quer agendar e falou nos últimos dias.');
        if (dele && dias <= 1 && !FRIOS.includes(sit)) return r('quente', 'Escreveu nas últimas 24h e espera resposta.');
        if (FRIOS.includes(sit)) return r('frio', sit === 'sumiu' ? 'Parou de responder depois da informação.' : 'Nunca respondeu.');
        if (dias > 7) return r('frio', ultima ? `Sem conversa há ${Math.floor(dias)} dias.` : 'Sem conversa no WhatsApp.');
        if (sit === 'quer_agendar') return r('quente', 'Quer agendar.');
        if (MORNOS.includes(sit)) {
            const txt = { negociando: 'Está tirando dúvidas.', vai_pensar: 'Disse que vai pensar.', achou_caro: 'Achou caro.' }[sit];
            return r('morno', `${txt} Conversa nos últimos 7 dias.`);
        }
        return r('morno', 'Conversa nos últimos 7 dias.');
    }

    raiz.leadTemperatura = leadTemperatura;
    raiz.LEAD_TEMPERATURAS = NIVEIS;
})(typeof window !== 'undefined' ? window : globalThis);
