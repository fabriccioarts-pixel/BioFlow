// FILTRO DAS NOTIFICAÇÕES (18/12/2026). Abas no sino: Geral, Esperando resposta,
// Pronto pra fechar e Próximas ações. A categoria sai do tipo (kind) e do texto
// que o servidor grava em crm_notifications. Script comum do navegador, sem
// dependência: test/notif-filtro.test.mjs.
(function (raiz) {
    const FILTROS = [
        { id: 'geral', rotulo: 'Geral' },
        { id: 'esperando', rotulo: 'Esperando resposta' },
        { id: 'pronto', rotulo: 'Pronto pra fechar' },
        { id: 'acao', rotulo: 'Próximas ações' },
    ];

    // Ordem importa: "pronto pra fechar, assumir a conversa" é fechamento, não espera.
    function categoriaNotif(n) {
        if (!n) return 'geral';
        if (n.kind === 'reply') return 'esperando';
        const m = String(n.message || '');
        // Lead qualificado pela IA e oportunidade de venda.
        if (/^\s*🎯/u.test(m) || /pronto pra fechar|pronta pra atender|qualificad/i.test(m)) return 'pronto';
        if (/^\s*💰/u.test(m) || /\boportunidade\b/i.test(m)) return 'pronto';
        // Lead pediu gente (fluxo de atendimento / handoff).
        if (/^\s*🤝/u.test(m) || /pediu (atendimento|um humano|para falar)/i.test(m)) return 'esperando';
        // Tarefa pra equipe fazer.
        if (/^Follow-up da Nati para /i.test(m)) return 'acao';
        if (/^\s*(📝|🗑️|🗓️|⚠️)/u.test(m)) return 'acao';
        if (/remarcar|confira no Amigo|conferir o Pix|LANÇAR NO AMIGO|concluir até|não saiu/i.test(m)) return 'acao';
        return 'geral';
    }

    raiz.NOTIF_FILTROS = FILTROS;
    raiz.categoriaNotif = categoriaNotif;
})(typeof window !== 'undefined' ? window : globalThis);
