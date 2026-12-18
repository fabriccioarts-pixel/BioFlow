// Histórico de agendamentos (aba "Agendamentos"). Só lógica pura:
// test/agenda-historico.test.mjs. Junta a agenda do Amigo com o que o CRM sabe de
// quem marcou: a API do Amigo não devolve a observação ("AGENDADO PELA NATI…").
import { ehBloqueio } from './agenda-bloqueio.js';
import { LABIO } from './agenda-livre.js';
import { semMarcaNati, agendamentoDoFone, OBSERVACAO_CORTESIA as CORTESIA_OBS } from './agenda-marcar.js';

const STATUS = {
    scheduled: 'Agendado', confirmed: 'Confirmado', arrived: 'Chegou', in_attendance: 'Em atendimento',
    done: 'Atendido', missed: 'Faltou', canceled: 'Cancelado', rescheduled: 'Remarcado'
};

// atendimentos: crus do Amigo (com cancelados). daNati: linhas de ia_agendamentos.
// doCrm: linhas de agendamentos_financeiro { attendance_id, agendado_por }.
export function montarHistorico({ atendimentos, daNati, doCrm, combinados }) {
    const nati = new Map((daNati || []).map(r => [String(r.attendance_id), r]));
    const crm = new Map((doCrm || []).filter(r => r.attendance_id).map(r => [String(r.attendance_id), r]));
    const vistos = new Set();
    const itens = [];
    for (const a of atendimentos || []) {
        if (!a.start_date || ehBloqueio(a) || /bloquead/i.test(a.agenda_event?.name || '')) continue;
        const id = String(a.id);
        vistos.add(id);
        const n = nati.get(id), c = crm.get(id);
        const st = a.canceled ? 'canceled' : a.status;
        itens.push({
            id, data: a.start_date.slice(0, 10), hora: a.start_date.slice(11, 16),
            paciente: semMarcaNati(a.patient?.name || n?.nome).replace(/\s*\[MKT\]/gi, '').trim(),
            telefone: String(n?.phone || a.patient?.contact_cellphone || '').replace(/\D/g, ''),
            procedimento: a.agenda_event?.name || '', profissional: a.user?.name || '',
            status: st || 'scheduled', status_nome: STATUS[st] || 'Agendado',
            por: n ? 'nati' : c ? 'crm' : 'amigo',
            por_nome: n ? 'Nati (IA)' : c ? (c.agendado_por || 'Equipe') : '',
            marcado_em: n?.created_at || null,
            // Entrou no Amigo com outro nome (lábio = Avaliação Facial): diz o que é de verdade.
            observacao: /CORTESIA/.test(n?.procedimento || '') ? CORTESIA_OBS
                : n?.procedimento === LABIO.nome && a.agenda_event?.name === LABIO.eventoNome ? n.procedimento : '',
            // Avaliação e lábio marcados pela Nati saem com a taxa por conferir (o Amigo não mostra isso).
            conferir_pix: !!n && (n.procedimento === LABIO.nome || /avalia/i.test(n.procedimento || '')) && !['canceled', 'rescheduled', 'done', 'missed'].includes(st)
        });
    }
    // Marcado pela Nati e que não está mais no Amigo: continua no histórico.
    for (const [id, n] of nati) {
        if (vistos.has(id)) continue;
        itens.push({
            id, data: n.data, hora: n.hora, paciente: n.nome || '', telefone: String(n.phone || ''), procedimento: n.procedimento || '',
            profissional: n.profissional || '', status: 'removido', status_nome: 'Fora da agenda', por: 'nati', por_nome: 'Nati (IA)', marcado_em: n.created_at || null
        });
    }
    // Combinado pela Nati e que a equipe ainda não lançou no Amigo.
    const doDiaEmDiante = (c) => (atendimentos || []).filter(a => a.start_date && a.start_date.slice(0, 10) >= String(c.created_at || c.data).slice(0, 10));
    for (const c of combinados || []) {
        if (agendamentoDoFone(doDiaEmDiante(c), c.phone)) continue;
        itens.push({
            id: `combinado-${c.id}`, data: c.data, hora: c.hora, paciente: c.nome || '', telefone: String(c.phone || ''), procedimento: c.procedimento || '',
            profissional: c.profissional || '', status: 'a_lancar', status_nome: 'Lançar no Amigo', por: 'nati', por_nome: 'Nati (IA)', marcado_em: c.created_at || null,
            observacao: [/CORTESIA/.test(c.procedimento || '') ? CORTESIA_OBS : '', c.nascimento ? `nascimento ${c.nascimento.split('-').reverse().join('/')}` : ''].filter(Boolean).join(' · ')
        });
    }
    return itens.sort((x, y) => `${y.data}${y.hora}`.localeCompare(`${x.data}${x.hora}`));
}

// "AAAA-MM-DD" válido e no máximo 120 dias (a API do Amigo fica lenta acima disso).
export function periodoValido(de, ate) {
    const ok = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !Number.isNaN(Date.parse(d));
    return ok(de) && ok(ate) && de <= ate && (Date.parse(ate) - Date.parse(de)) / 86400000 <= 120;
}
