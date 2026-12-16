// "Onde trava" (16/12/2026): lógica pura do funil, sem banco. O servidor junta os
// dados (leads, eventos de mudança de etapa, anúncios) e chama montarTravas.
// Testada em test/funil-travas.test.mjs.

export function parseTs(ts) {
    if (!ts) return null;
    const s = String(ts).includes('T') ? String(ts) : String(ts).replace(' ', 'T') + 'Z';
    const d = new Date(s);
    return isNaN(d) ? null : d;
}

export function diasDesde(ts, agora) {
    const d = parseTs(ts);
    return d ? Math.max(0, Math.floor((agora - d.getTime()) / 86400000)) : null;
}

// Faixas de tempo sem conversa: até 3 dias, 3–7, 7–30, mais de 30.
export function faixaDias(d) { return d < 3 ? 0 : d < 7 ? 1 : d < 30 ? 2 : 3; }

export const doAnuncio = (l) => !!l.ad_referral || /^Meta Ads/i.test(l.origem || '');

// etapas: [{id, nome, cor}] do funil principal, na ordem.
// leads: linhas da tabela leads (só do funil principal).
// mudouEm: Map lead_id -> data da última mudança de etapa.
// esperandoIds: Set de leads esperando resposta da equipe.
// eventosAds: [{lead_id, detalhe}] mudanças de etapa no período (JSON {de, para}).
// campanhaDoAd: Map source_id -> nome da campanha.
export function montarTravas({ etapas, leads, mudouEm, esperandoIds, eventosAds, campanhaDoAd, agora, desdeAds }) {
    const ordem = etapas.map(s => s.id).filter(id => id !== 'col-perdido' && id !== 'col-arquivo');
    const idx = (id) => ordem.indexOf(id);

    const porEtapa = new Map(etapas.map(s => [s.id, { id: s.id, nome: s.nome, cor: s.cor, total: 0, esperando: 0, faixas: [0, 0, 0, 0], ds: [], lista: [] }]));
    for (const l of leads) {
        const e = porEtapa.get(l.column_id);
        if (!e) continue;
        // "Parado" = dias sem conversa (última mensagem, de qualquer lado). Dias na etapa
        // vai junto na lista, mas engana: o funil automático reclassifica leads em lote.
        const dias = diasDesde(l.last_msg_at || l.created_at, agora);
        const naEtapa = diasDesde(mudouEm.get(l.id) || l.created_at, agora);
        const esp = esperandoIds.has(l.id);
        e.total++;
        if (esp) e.esperando++;
        if (dias != null) { e.ds.push(dias); e.faixas[faixaDias(dias)]++; }
        e.lista.push({
            id: l.id, nome: l.nome || '', telefone: l.telefone || '', dias_sem_conversa: dias, dias_na_etapa: naEtapa,
            esperando: esp, esperando_ha_dias: esp ? diasDesde(l.last_msg_at, agora) : null,
            ultima: esp && l.ultima ? String(l.ultima).slice(0, 140) : null,
            valor: l.oport_valor_cents ? Number(l.oport_valor_cents) / 100 : null
        });
    }
    const etapasOut = [...porEtapa.values()].map(e => {
        const ds = e.ds.sort((a, b) => a - b);
        const lista = e.lista.sort((a, b) =>
            (Number(b.esperando) - Number(a.esperando))
            || (a.esperando ? (b.esperando_ha_dias || 0) - (a.esperando_ha_dias || 0) : 0)
            || ((b.dias_sem_conversa || 0) - (a.dias_sem_conversa || 0))
        ).slice(0, 40);
        return { id: e.id, nome: e.nome, cor: e.cor, total: e.total, esperando: e.esperando, faixas: e.faixas, mediana_dias: ds.length ? ds[Math.floor(ds.length / 2)] : null, lista };
    });

    // Até que etapa cada lead chegou: a atual, a de antes do Follow Up e as dos eventos.
    const chegou = new Map();
    for (const ev of eventosAds) {
        let d = null;
        try { d = JSON.parse(ev.detalhe || '{}'); } catch (e) { continue; }
        for (const c of [d.de, d.para]) {
            const i = idx(c);
            if (i >= 0 && i > (chegou.get(ev.lead_id) ?? -1)) chegou.set(ev.lead_id, i);
        }
    }
    const passos = [
        { id: 'leads', nome: 'Chegaram' },
        { id: 'col-contatado', nome: 'Conversaram' },
        { id: 'col-orcado', nome: 'Receberam valor' },
        { id: 'col-agendado', nome: 'Agendaram' },
        { id: 'col-ganho', nome: 'Fecharam' }
    ].filter(p => p.id === 'leads' || idx(p.id) >= 0);
    const campanhas = new Map();
    for (const l of leads) {
        if (!doAnuncio(l) || String(l.created_at || '') < desdeAds) continue;
        let nome = null;
        try { const r = l.ad_referral ? JSON.parse(l.ad_referral) : null; nome = r && r.source_id ? campanhaDoAd.get(String(r.source_id)) : null; } catch (e) { /* sem referral */ }
        nome = nome || 'Anúncio sem campanha identificada';
        const i = Math.max(idx(l.column_id), idx(l.parou_em), chegou.get(l.id) ?? -1);
        const c = campanhas.get(nome) || { nome, total: 0, em_follow_up: 0, contagem: passos.map(() => 0) };
        c.total++;
        if (l.column_id === 'col-perdido' || l.column_id === 'col-arquivo') c.em_follow_up++;
        passos.forEach((p, k) => { if (p.id === 'leads' || (i >= 0 && i >= idx(p.id))) c.contagem[k]++; });
        campanhas.set(nome, c);
    }

    const esperandoTotal = etapasOut.reduce((s, e) => s + e.esperando, 0);
    const maisAntiga = etapasOut.flatMap(e => e.lista.filter(x => x.esperando)).reduce((m, x) => Math.max(m, x.esperando_ha_dias || 0), 0);
    return {
        esperando_total: esperandoTotal,
        esperando_mais_antiga_dias: esperandoTotal ? maisAntiga : null,
        etapas: etapasOut,
        anuncios: { passos: passos.map(p => p.nome), campanhas: [...campanhas.values()].sort((a, b) => b.total - a.total) }
    };
}
