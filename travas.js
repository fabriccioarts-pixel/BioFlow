// TELA "ONDE TRAVA" (16/12/2026). Lê /api/funil/travas e mostra, por etapa do
// funil, quantos leads estão parados e há quanto tempo, quem está esperando
// resposta da equipe (com atalho pra conversa) e o funil dos leads de anúncio
// por campanha. Só leitura.
(function () {
    const $ = id => document.getElementById(id);
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = v => (v == null || isNaN(v)) ? '—' : Number(v).toLocaleString('pt-BR');
    const brl = v => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
    const FAIXAS = ['até 3 dias', '3 a 7 dias', '7 a 30 dias', 'mais de 30 dias'];
    let dados = null;
    let aberta = null;
    let periodo = 60;
    let arquivo = null;      // { total, pediu_parar, sem_conversa, dias } (só admin)
    let arquivoPasso = 0;    // 0 = aviso, 1 = confirmando, 2 = movendo
    const ehAdmin = () => typeof loggedUser !== 'undefined' && loggedUser && loggedUser.role === 'admin';

    const diasTxt = d => d == null ? '—' : d === 0 ? 'hoje' : d === 1 ? '1 dia' : `${d} dias`;

    async function carregarTravas() {
        const box = $('travas-conteudo');
        if (!box) return;
        if (!dados) box.innerHTML = '<p class="trv-vazio">Montando o funil…</p>';
        try {
            const res = await fetch(`/api/funil/travas?dias=${periodo}`);
            if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Não consegui ler o funil agora.');
            dados = await res.json();
            arquivo = null;
            if (ehAdmin()) {
                const ra = await fetch('/api/funil/arquivo').catch(() => null);
                if (ra && ra.ok) arquivo = await ra.json().catch(() => null);
            }
            render();
        } catch (e) {
            box.innerHTML = `<p class="trv-vazio">${esc(e.message)}</p>`;
        }
    }

    function render() {
        const d = dados;
        const etapas = d.etapas || [];
        const hora = new Date(d.gerado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

        const topo = `
            <div class="trv-kpis">
                <div class="trv-kpi${d.esperando_total ? ' is-alerta' : ''}">
                    <span class="trv-kpi-rot">Esperando resposta da equipe</span>
                    <strong>${num(d.esperando_total)}</strong>
                    <small>${d.esperando_total ? `a mais antiga há ${diasTxt(d.esperando_mais_antiga_dias)}` : 'ninguém esperando'}</small>
                </div>
                ${etapas.filter(e => !['col-perdido', 'col-ganho', 'col-arquivo'].includes(e.id) && e.total >= 10).sort((a, b) => b.faixas[3] / b.total - a.faixas[3] / a.total).slice(0, 1).map(e => `
                <div class="trv-kpi">
                    <span class="trv-kpi-rot">Etapa mais parada</span>
                    <strong>${esc(e.nome)}</strong>
                    <small>${Math.round(e.faixas[3] / e.total * 100)}% sem conversa há mais de 30 dias (${num(e.faixas[3])} de ${num(e.total)})</small>
                </div>`).join('')}
                <div class="trv-kpi">
                    <span class="trv-kpi-rot">No Follow Up</span>
                    <strong>${num((etapas.find(e => e.id === 'col-perdido') || {}).total)}</strong>
                    <small>${num(((etapas.find(e => e.id === 'col-perdido') || {}).faixas || [])[3])} sem conversa há mais de 30 dias</small>
                </div>
            </div>`;

        const linhas = etapas.map(e => {
            const seg = e.faixas.map((n, i) => n ? `<span class="trv-seg f${i}" style="flex:${n}" title="${num(n)} · ${FAIXAS[i]} sem conversa"></span>` : '').join('');
            const abertaAqui = aberta === e.id;
            return `
            <div class="trv-etapa${abertaAqui ? ' is-aberta' : ''}" data-etapa="${esc(e.id)}">
                <button type="button" class="trv-etapa-linha" aria-expanded="${abertaAqui}">
                    <span class="trv-etapa-nome"><i style="background:${esc(e.cor || '#888')}"></i>${esc(e.nome)}</span>
                    <span class="trv-etapa-total">${num(e.total)}</span>
                    <span class="trv-etapa-barra"><span class="trv-etapa-barra-in">${seg}</span></span>
                    <span class="trv-etapa-esp">${e.esperando ? `<b>${num(e.esperando)}</b> esperando resposta` : '<span class="trv-ok">ninguém esperando</span>'}</span>
                    <span class="trv-etapa-med" title="Metade dos leads desta etapa está sem conversa há pelo menos isso">${e.mediana_dias == null ? '—' : diasTxt(e.mediana_dias)}</span>
                    <i class="fa-solid fa-chevron-down trv-etapa-seta"></i>
                </button>
                ${abertaAqui ? renderLista(e) : ''}
            </div>`;
        }).join('');

        const ads = d.anuncios || { passos: [], campanhas: [] };
        const funil = ads.campanhas.length ? ads.campanhas.map(c => `
            <div class="trv-camp">
                <div class="trv-camp-topo"><strong>${esc(c.nome)}</strong><small>${num(c.total)} leads · ${num(c.em_follow_up)} hoje no Follow Up</small></div>
                <div class="trv-passos">
                    ${c.contagem.map((n, i) => {
                        const pct = c.total ? n / c.total * 100 : 0;
                        const queda = i && c.contagem[i - 1] ? Math.round((1 - n / c.contagem[i - 1]) * 100) : null;
                        return `<div class="trv-passo">
                            <span class="trv-passo-rot">${esc(ads.passos[i])}</span>
                            <span class="trv-passo-barra"><span style="width:${pct.toFixed(2)}%"></span></span>
                            <span class="trv-passo-num">${num(n)}<small>${i ? `${Math.round(pct)}%` : ''}</small></span>
                            ${queda != null && queda >= 50 && c.contagem[i - 1] >= 5 ? `<span class="trv-passo-queda" title="Perde ${queda}% de uma etapa pra outra">−${queda}%</span>` : '<span></span>'}
                        </div>`;
                    }).join('')}
                </div>
            </div>`).join('') : '<p class="trv-vazio">Nenhum lead de anúncio no período.</p>';

        const blocoArquivo = arquivo && arquivo.total ? `
            <section class="trv-bloco trv-arquivo">
                <div class="trv-arquivo-txt">
                    <h2 class="trv-titulo"><i class="fa-solid fa-box-archive"></i> Limpar o Follow Up</h2>
                    <p>${num(arquivo.total)} leads do Follow Up estão sem conversa há mais de ${arquivo.dias} dias${arquivo.pediu_parar ? ` ou pediram pra parar (${num(arquivo.pediu_parar)})` : ''}. No Arquivo eles saem da frente, sem apagar nada. Se escreverem de novo, voltam sozinhos pro Follow Up.</p>
                </div>
                <div class="trv-arquivo-acoes">
                    ${arquivoPasso === 0 ? `<button type="button" class="trv-btn" data-acao="arquivar">Mandar ${num(arquivo.total)} pro Arquivo</button>`
                    : arquivoPasso === 1 ? `<span class="trv-arquivo-conf">Mover ${num(arquivo.total)} leads?</span><button type="button" class="trv-btn is-forte" data-acao="arquivar-sim">Sim, mover</button><button type="button" class="trv-link" data-acao="arquivar-nao">Cancelar</button>`
                    : '<span class="trv-arquivo-conf">Movendo…</span>'}
                </div>
            </section>` : '';

        $('travas-conteudo').innerHTML = `
            ${topo}
            ${blocoArquivo}
            <section class="trv-bloco">
                <div class="trv-bloco-topo">
                    <h2 class="trv-titulo">Etapas do funil</h2>
                    <div class="trv-legenda"><span>Sem conversa há:</span>${FAIXAS.map((f, i) => `<span><i class="trv-seg f${i}"></i>${f}</span>`).join('')}</div>
                </div>
                <div class="trv-cab"><span>Etapa</span><span>Leads</span><span></span><span>Esperando</span><span title="Metade dos leads está sem conversa há pelo menos isso">Parado (mediana)</span><span></span></div>
                ${linhas}
            </section>
            <section class="trv-bloco">
                <div class="trv-bloco-topo">
                    <h2 class="trv-titulo">Funil dos anúncios, por campanha</h2>
                    <div class="trv-periodo" role="group" aria-label="Período">
                        ${[30, 60, 90].map(p => `<button type="button" data-periodo="${p}" class="${p === periodo ? 'is-ativo' : ''}">${p} dias</button>`).join('')}
                    </div>
                </div>
                <p class="trv-nota">Até onde cada lead de anúncio chegou, contando a etapa atual e as que ele já passou. "Agendaram" só conta quem aparece na agenda do Amigo ligada ao CRM. Hoje só Taguatinga está ligada: quem agendou em Planaltina ainda não aparece aqui (falta cadastrar o acesso do Amigo de Planaltina em Configurações → Unidades).</p>
                ${funil}
            </section>
            <p class="trv-rodape">Atualizado às ${esc(hora)} · <button type="button" class="trv-link" data-acao="recarregar">atualizar</button></p>`;
    }

    function renderLista(e) {
        if (!e.lista.length) return '<div class="trv-lista"><p class="trv-vazio">Nenhum lead nesta etapa.</p></div>';
        return `<div class="trv-lista">
            ${e.lista.map(l => `
            <div class="trv-lead${l.esperando ? ' is-esperando' : ''}">
                <div class="trv-lead-info">
                    <strong>${esc(l.nome || 'Sem nome')}</strong>
                    <small>${l.esperando ? `<span class="trv-tag">esperando há ${diasTxt(l.esperando_ha_dias)}</span>` : ''}sem conversa há ${diasTxt(l.dias_sem_conversa)}${l.valor ? ` · ${brl(l.valor)}` : ''}</small>
                    ${l.ultima ? `<em>“${esc(l.ultima)}”</em>` : ''}
                </div>
                ${l.telefone ? `<button type="button" class="trv-abrir" data-nome="${esc(l.nome)}" data-tel="${esc(l.telefone)}"><i class="fa-regular fa-comment-dots"></i> Abrir conversa</button>` : ''}
            </div>`).join('')}
            ${e.total > e.lista.length ? `<p class="trv-mais">Mostrando os ${e.lista.length} que mais precisam de atenção, de ${num(e.total)}.</p>` : ''}
        </div>`;
    }

    document.addEventListener('click', (ev) => {
        const view = $('view-travas');
        if (!view || !view.contains(ev.target)) return;
        const abrir = ev.target.closest('.trv-abrir');
        if (abrir) { if (typeof selecionarPacienteTopbar === 'function') selecionarPacienteTopbar(abrir.dataset.nome, abrir.dataset.tel); return; }
        const linha = ev.target.closest('.trv-etapa-linha');
        if (linha) { const id = linha.parentElement.dataset.etapa; aberta = aberta === id ? null : id; render(); return; }
        const per = ev.target.closest('[data-periodo]');
        if (per) { periodo = Number(per.dataset.periodo); carregarTravas(); return; }
        if (ev.target.closest('[data-acao="recarregar"]')) carregarTravas();
        if (ev.target.closest('[data-acao="arquivar"]')) { arquivoPasso = 1; render(); return; }
        if (ev.target.closest('[data-acao="arquivar-nao"]')) { arquivoPasso = 0; render(); return; }
        if (ev.target.closest('[data-acao="arquivar-sim"]')) { arquivar(); return; }
    });

    async function arquivar() {
        arquivoPasso = 2; render();
        try {
            const res = await fetch('/api/funil/arquivo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirmar: true }) });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(j.error || 'Não deu pra arquivar agora.');
            if (typeof showToast === 'function') showToast(`${num(j.movidos)} leads foram pro Arquivo.`, 'success');
        } catch (e) {
            if (typeof showToast === 'function') showToast(e.message, 'info');
        }
        arquivoPasso = 0;
        carregarTravas();
    }

    window.carregarTravas = carregarTravas;
})();
