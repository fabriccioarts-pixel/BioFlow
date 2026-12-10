// Página "Procedimentos", seção "Valor dos procedimentos da agenda": liga cada nome
// da agenda do Amigo a um valor. O lead agendado direto no Amigo já chega no Kanban
// com esse valor (servidor: preencherValorDaAgenda) e ele entra na Previsão de
// Faturamento e no Ticket Médio do painel. Dados: crm_settings.precos_agenda
// (GET/PUT /api/precos/agenda). Sugestão vem da tabela de preços acima.
(function () {
    'use strict';

    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const chave = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
    const brl = (v) => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const ehAdmin = () => typeof loggedUser !== 'undefined' && !!loggedUser && (loggedUser.role === 'admin' || loggedUser.username === 'admin');
    const aviso = (msg, tipo = 'success') => { if (typeof showToast === 'function') showToast(msg, tipo, tipo === 'success' ? 3500 : 6000); };
    // Palavras que não ajudam a achar o par na tabela.
    const VAZIAS = new Set(['de', 'da', 'do', 'das', 'dos', 'com', 'sem', 'e', 'a', 'o', 'em', 'para', 'injetavel', 'injetaveis', 'aplicacao', 'sessao', 'avulsa', 'im', 'ev']);
    const tokens = (s) => chave(s).split(' ').filter((t) => t.length >= 2 && !VAZIAS.has(t));

    let linhas = [];      // { nome, valor, salvo, valorSalvo, sugestao }
    let tabela = [];      // tabela de preços (nome, valor)
    let filtro = 'semvalor';
    let carregado = false, carregando = false, salvando = false, erro = '';

    // Melhor par na tabela de preços: igual ao nome > mais palavras em comum.
    function sugerir(nome) {
        const k = chave(nome);
        const exato = tabela.find((p) => chave(p.nome) === k && p.valor !== null);
        if (exato) return { nome: exato.nome, valor: exato.valor, exato: true, outros: 0 };
        const tk = tokens(nome);
        if (!tk.length) return null;
        const cands = [];
        for (const p of tabela) {
            if (p.valor === null) continue;
            const tp = new Set(tokens(p.nome));
            const comum = tk.filter((t) => tp.has(t)).length;
            if (!comum) continue;
            const nota = comum / tk.length;
            if (nota >= 0.6) cands.push({ p, nota, tam: tp.size });
        }
        if (!cands.length) return null;
        cands.sort((a, b) => b.nota - a.nota || a.tam - b.tam);
        const melhor = cands[0];
        const outros = cands.filter((c) => c !== melhor && c.nota === melhor.nota && c.p.valor !== melhor.p.valor).length;
        return { nome: melhor.p.nome, valor: melhor.p.valor, exato: false, outros };
    }

    const estado = (l) => (l.valor === null ? '' : String(l.valor));
    const alteracoes = () => linhas.filter((l) => !l.salvo ? l.valor !== null : estado(l) !== (l.valorSalvo === null ? '' : String(l.valorSalvo))).length;

    function visiveis() {
        const termo = chave(($('pag-busca') || {}).value);
        return linhas.filter((l) => {
            if (termo && !chave(l.nome).includes(termo)) return false;
            if (filtro === 'semvalor') return l.valor === null;
            return true;
        });
    }

    function linhaHtml(l, i, admin) {
        const s = l.sugestao;
        let sug = '<span class="pag-sem">Sem par na tabela</span>';
        if (/\bretorno\b/.test(chave(l.nome))) sug = '<span class="pag-sem">Retorno: acompanhamento, R$ 0</span>';
        else if (s) {
            const usar = admin && Number(l.valor) !== Number(s.valor) ? ` <button type="button" class="prc-link" data-acao="usar" data-i="${i}">Usar</button>` : '';
            sug = `<span title="${esc(s.nome)}">${s.exato ? '' : '≈ '}${esc(s.nome)} · <b>${brl(s.valor)}</b></span>${s.outros ? ` <span class="pag-sem">(+${s.outros} com outro valor)</span>` : ''}${usar}`;
        }
        return `<tr data-i="${i}">
            <td>${esc(l.nome)}${l.salvo ? '' : ' <span class="pag-novo">novo</span>'}</td>
            <td><span class="prc-money"><span aria-hidden="true">R$</span><input class="prc-in prc-valor" data-campo="valor" type="number" min="0" max="1000000" step="0.01" inputmode="decimal" placeholder="—" value="${l.valor === null ? '' : l.valor}" aria-label="Valor de ${esc(l.nome)}"${admin ? '' : ' disabled'}></span></td>
            <td class="pag-sug">${sug}</td>
        </tr>`;
    }

    function render() {
        const corpo = $('pag-body');
        if (!corpo) return;
        const admin = ehAdmin();
        const total = linhas.length, sem = linhas.filter((l) => l.valor === null).length;
        const set = (id, t) => { const el = $(id); if (el) el.textContent = t; };
        set('pag-n-todos', total); set('pag-n-semvalor', sem);
        document.querySelectorAll('#pag-chips .prc-chip').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filtro === filtro)));
        if (carregando && !total) corpo.innerHTML = '<tr><td colspan="3" class="prc-vazio"><span class="amicro-loader"><span></span><span></span><span></span></span> Lendo a agenda do Amigo…</td></tr>';
        else if (erro) corpo.innerHTML = `<tr><td colspan="3" class="prc-vazio">Não consegui carregar (${esc(erro)}). <button type="button" class="prc-link" data-acao="recarregar">Tentar de novo</button></td></tr>`;
        else {
            const vis = visiveis();
            corpo.innerHTML = vis.length ? vis.map((l) => linhaHtml(l, linhas.indexOf(l), admin)).join('')
                : `<tr><td colspan="3" class="prc-vazio">${filtro === 'semvalor' && total ? 'Todos os procedimentos da agenda têm valor. 🎉' : 'Nenhum procedimento encontrado.'}</td></tr>`;
        }
        const n = alteracoes();
        const salvar = $('pag-salvar');
        if (salvar) salvar.disabled = !n || salvando;
        const info = $('pag-dirty');
        if (info) { info.hidden = !n; info.textContent = n ? `${n} ${n === 1 ? 'alteração não salva' : 'alterações não salvas'}` : ''; }
    }

    async function carregar(forcar) {
        if (carregando || (carregado && !forcar)) { render(); return; }
        carregando = true; erro = ''; render();
        try {
            const [rp, ra] = await Promise.all([fetch('/api/precos'), fetch('/api/precos/agenda')]);
            const jp = await rp.json().catch(() => ({}));
            const ja = await ra.json().catch(() => ({}));
            if (!ra.ok) throw new Error(ja.error || 'Erro ' + ra.status);
            tabela = (jp.precos || []).map((p) => ({ nome: p.nome, valor: p.valor === null || p.valor === undefined ? null : Number(p.valor) }));
            linhas = (ja.itens || []).map((it) => {
                const valorSalvo = it.valor === null || it.valor === undefined ? null : Number(it.valor);
                const l = { nome: it.nome, salvo: !!it.salvo, valorSalvo, valor: valorSalvo, sugestao: sugerir(it.nome) };
                // Procedimento ainda não salvo: já vem preenchido quando o par é certo
                // (mesmo nome na tabela) ou é retorno (R$ 0). O resto fica pra conferir.
                if (!l.salvo) {
                    if (/\bretorno\b/.test(chave(l.nome))) l.valor = 0;
                    else if (l.sugestao && l.sugestao.exato) l.valor = l.sugestao.valor;
                }
                return l;
            });
            if (ja.amigo_ok === false && ehAdmin()) aviso('Não consegui ler a agenda do Amigo agora; mostrando só o que já está salvo.', 'warning');
            carregado = true;
        } catch (e) { erro = e.message; }
        finally { carregando = false; render(); }
    }

    async function salvar() {
        if (salvando || !alteracoes()) return;
        salvando = true; render();
        try {
            // Salva tudo que tem valor e o que já estava salvo (pra poder apagar um valor).
            const itens = linhas.filter((l) => l.valor !== null || l.salvo).map((l) => ({ nome: l.nome, valor: l.valor }));
            const res = await fetch('/api/precos/agenda', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ itens }) });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json.error || 'Erro ao salvar');
            const salvos = new Map((json.itens || []).map((p) => [chave(p.nome), p.valor]));
            linhas.forEach((l) => { if (salvos.has(chave(l.nome))) { l.salvo = true; l.valorSalvo = salvos.get(chave(l.nome)); l.valor = l.valorSalvo; } });
            aviso('Valores da agenda salvos. Os próximos agendamentos do Amigo já entram com valor.');
        } catch (e) { aviso('Não consegui salvar: ' + e.message, 'error'); }
        finally { salvando = false; render(); }
    }

    let iniciado = false;
    function iniciar() {
        if (iniciado || !$('pag-body')) return;
        iniciado = true;
        $('pag-body').addEventListener('input', (ev) => {
            const tr = ev.target.closest('tr[data-i]');
            if (!tr || ev.target.dataset.campo !== 'valor') return;
            const l = linhas[Number(tr.dataset.i)];
            const t = String(ev.target.value).trim(); const n = Number(t.replace(',', '.'));
            l.valor = t === '' || !Number.isFinite(n) || n < 0 ? null : n;
            const n2 = alteracoes();
            const salvar2 = $('pag-salvar'); if (salvar2) salvar2.disabled = !n2 || salvando;
            const info = $('pag-dirty'); if (info) { info.hidden = !n2; info.textContent = n2 ? `${n2} ${n2 === 1 ? 'alteração não salva' : 'alterações não salvas'}` : ''; }
            const sem = linhas.filter((x) => x.valor === null).length; const el = $('pag-n-semvalor'); if (el) el.textContent = sem;
        });
        $('pag-body').addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-acao]');
            if (!b) return;
            if (b.dataset.acao === 'recarregar') return carregar(true);
            if (b.dataset.acao === 'usar') { const l = linhas[Number(b.dataset.i)]; if (l && l.sugestao) { l.valor = l.sugestao.valor; render(); } }
        });
        let atraso = null;
        $('pag-busca').addEventListener('input', () => { clearTimeout(atraso); atraso = setTimeout(render, 120); });
        $('pag-chips').addEventListener('click', (ev) => { const b = ev.target.closest('.prc-chip'); if (b) { filtro = b.dataset.filtro; render(); } });
        $('pag-salvar').addEventListener('click', salvar);
        window.addEventListener('beforeunload', (ev) => { if (alteracoes()) { ev.preventDefault(); ev.returnValue = ''; } });
    }

    const anterior = window.loadProcedimentos;
    window.loadProcedimentos = function (forcar) {
        iniciar();
        carregar(!!forcar);
        return typeof anterior === 'function' ? anterior(forcar) : undefined;
    };
})();
