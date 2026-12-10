// Ritmo da Nati: quanto tempo esperar ANTES de começar a responder.
//
// Respondendo sempre em ~30 s, a qualquer hora, ela parecia robô: atendente de
// verdade às vezes responde na hora e às vezes some uns minutos (estava com
// outro paciente), e de madrugada não responde em meio minuto. Aqui só se
// decide a espera "grande"; a pausa de leitura e o "digitando…" continuam em
// sendWhatsappAiReplyHuman. 0 = responde agora, como antes.

export const RITMO_IA_PADRAO = {
    ativo: true,
    noite_inicio: 22,             // 22h às 7h (Brasília) conta como noite
    noite_fim: 7,
    noite_novo: [180, 600],       // noite, conversa começando: 3 a 10 min
    noite_andamento: [60, 180],   // noite, conversa já rolando: 1 a 3 min
    dia_chance_demora: 0.25,      // de dia, 1 em cada 4 primeiras respostas demora
    dia_demora: [60, 240],        // ... de 1 a 4 min
    andamento_min: 10,            // a clínica respondeu há menos que isso = conversa rolando
};

// Hora em Brasília (UTC-3, sem horário de verão desde 2019).
export function horaBrasilia(data = new Date()) {
    return (data.getUTCHours() + 21) % 24;
}

export function ehNoite(data, cfg = RITMO_IA_PADRAO) {
    const h = horaBrasilia(data);
    return cfg.noite_inicio > cfg.noite_fim
        ? (h >= cfg.noite_inicio || h < cfg.noite_fim)
        : (h >= cfg.noite_inicio && h < cfg.noite_fim);
}

// conversaEmAndamento: a clínica (IA ou equipe) mandou algo há menos de
// cfg.andamento_min minutos — no meio do papo a resposta vem rápida.
// Devolve a espera em segundos (inteiro, 0 = agora).
export function decidirEsperaIa({ agora = new Date(), conversaEmAndamento = false, rand = Math.random, cfg = RITMO_IA_PADRAO } = {}) {
    if (!cfg || !cfg.ativo) return 0;
    const entre = ([a, b]) => Math.round(a + rand() * (b - a));
    if (ehNoite(agora, cfg)) return entre(conversaEmAndamento ? cfg.noite_andamento : cfg.noite_novo);
    if (conversaEmAndamento) return 0;
    return rand() < cfg.dia_chance_demora ? entre(cfg.dia_demora) : 0;
}

// Várias mensagens seguidas do paciente: a resposta sai no horário já marcado
// pra primeira (não empurra pra frente a cada mensagem nova).
export function horarioDaResposta(agoraMs, esperaSeg, pendenteMs = null) {
    const novo = agoraMs + esperaSeg * 1000;
    if (pendenteMs && pendenteMs > agoraMs) return Math.min(pendenteMs, novo);
    return novo;
}
