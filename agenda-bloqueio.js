// Bloqueio de agenda combinado com a equipe. Só lógica pura: test/agenda-bloqueio.test.mjs.
//
// Testado em 11/12/2026: o bloqueio feito com a ferramenta de bloqueio do Amigo NÃO
// aparece na API (nem em /attendances nem em /calendar, onde o horário segue "livre")
// e o Amigo ACEITA agendamento por cima dele vindo de fora (POST /attendances).
// Combinado: ausência vira um atendimento comum com "BLOQUEIO" (ou "NÃO ESTARÁ",
// "FOLGA", "AUSENTE") no nome do paciente ou do tipo de atendimento, como já faziam
// com "DANI NÃO ESTARÁ". O CRM mostra esse horário como bloqueado e não agenda em cima.

// A mesma expressão está copiada em app.js (ehBloqueioAgenda), que não é módulo.
export const BLOQUEIO_RE = /\bbloque|\bn[aã]o\s+estar|\bfolga\b|\bausente\b|\bausencia\b|\bausência\b/i;

export function ehBloqueio(att) {
    if (!att || att.canceled || att.status === 'canceled') return false;
    const texto = `${att.patient?.name || ''} ${att.agenda_event?.name || att.event?.name || ''}`;
    return BLOQUEIO_RE.test(texto);
}

// O GET /attendances do Amigo devolve a hora LOCAL marcada como "Z"
// ("2026-12-14T08:00:00.000Z" = 08:00 em Brasília), por isso lê o texto direto.
export function minutosDoDia(iso) {
    const m = /T?(\d{2}):(\d{2})/.exec(String(iso || '').slice(10));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

// Bloqueio do mesmo profissional que cruza [hora, hora + duração) no dia pedido.
// data "AAAA-MM-DD", hora "HH:MM". Devolve o atendimento de bloqueio ou null.
export function bloqueioNoHorario(atendimentos, { userId, data, hora, duracaoMin = 30 }) {
    const [h, m] = String(hora || '').split(':').map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
    const ini = h * 60 + m;
    const fim = ini + Math.max(1, Number(duracaoMin) || 30);
    for (const a of atendimentos || []) {
        if (!ehBloqueio(a)) continue;
        const dono = a.user?.id ?? a.user_id;
        if (userId != null && String(dono) !== String(userId)) continue;
        if (String(a.start_date || '').slice(0, 10) !== data) continue;
        const bIni = minutosDoDia(a.start_date);
        const bFim = minutosDoDia(a.end_date) ?? (bIni + 60);
        if (bIni == null) continue;
        if (ini < bFim && fim > bIni) return a;
    }
    return null;
}

export function horaTexto(iso) {
    const t = minutosDoDia(iso);
    return t == null ? '' : `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}
