// PRÓXIMA AÇÃO — tela (selo no card do Kanban, seção na ficha e modal).
// Regras (texto, datas no fuso de Brasília, sugestão da Nati) ficam em
// proxima-acao.js, o mesmo módulo que o servidor usa: aqui ele é importado
// dinamicamente para os atalhos de data darem o mesmo resultado dos dois lados.
(function () {
    let mod = null;
    const carregar = () => mod ? Promise.resolve(mod) : import('./proxima-acao.js?v=2').then(m => (mod = m));

    let leadAtual = null;
    let emAtual = null; // ISO UTC escolhido

    const esc = s => (typeof escapeHtml === 'function' ? escapeHtml(s) : String(s == null ? '' : s));
    const $ = id => document.getElementById(id);

    // "hoje 15:00", "amanhã 10:00", "seg 22/12 10:00"
    function quandoCurto(iso) {
        const d = new Date(iso);
        if (isNaN(d)) return '';
        const tz = 'America/Sao_Paulo';
        const dia = x => x.toLocaleDateString('en-CA', { timeZone: tz });
        const hora = d.toLocaleTimeString('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
        const hoje = new Date();
        const amanha = new Date(Date.now() + 86400000);
        if (dia(d) === dia(hoje)) return `hoje ${hora}`;
        if (dia(d) === dia(amanha)) return `amanhã ${hora}`;
        const semana = d.toLocaleDateString('pt-BR', { timeZone: tz, weekday: 'short' }).replace('.', '');
        const dm = d.toLocaleDateString('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit' });
        return `${semana} ${dm} ${hora}`;
    }

    // Situação pelo horário: atrasada (passou), hoje (vence hoje), futura ou sem data.
    function situacao(iso) {
        if (!iso) return 'sem-data';
        const d = new Date(iso);
        if (isNaN(d)) return 'sem-data';
        if (d.getTime() < Date.now()) return 'atrasada';
        const tz = 'America/Sao_Paulo';
        const dia = x => x.toLocaleDateString('en-CA', { timeZone: tz });
        return dia(d) === dia(new Date()) ? 'hoje' : 'futura';
    }

    function atrasoTexto(iso) {
        const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
        if (min < 60) return `${Math.max(1, min)}min`;
        if (min < 1440) return `${Math.floor(min / 60)}h`;
        return `${Math.floor(min / 1440)}d`;
    }

    // Selo do card. Vazio quando o lead não tem ação.
    window.proxAcaoSeloHTML = function (lead) {
        if (!lead || !lead.proxima_acao) return '';
        const sit = situacao(lead.proxima_acao_em);
        const quando = sit === 'atrasada' ? `atrasada ${atrasoTexto(lead.proxima_acao_em)}`
            : sit === 'sem-data' ? '' : quandoCurto(lead.proxima_acao_em);
        const daNati = lead.proxima_acao_por === 'ia';
        const titulo = `Próxima ação: ${lead.proxima_acao}${lead.proxima_acao_em ? ' · ' + quandoCurto(lead.proxima_acao_em) : ''}${daNati ? ' · sugerida pela Nati ao ler a conversa' : lead.proxima_acao_por ? ' · anotada por ' + lead.proxima_acao_por : ''}`;
        return `<button type="button" class="card-prox-acao is-${sit}${daNati ? ' is-nati' : ''}" title="${esc(titulo)}" onclick="event.stopPropagation(); abrirProximaAcao('${lead.id}')">
            <i class="fa-solid ${daNati ? 'fa-wand-magic-sparkles' : 'fa-arrow-right-long'}"></i>
            <span class="card-prox-acao__txt">${esc(lead.proxima_acao)}</span>
            ${quando ? `<span class="card-prox-acao__quando">${esc(quando)}</span>` : ''}
        </button>`;
    };

    // Seção "Próxima ação" na ficha do lead.
    window.proxAcaoRenderFicha = function (lead) {
        const el = $('lpp-prox-acao');
        if (!el || !lead) return;
        if (!lead.proxima_acao) {
            el.innerHTML = `<div class="lpp-prox-vazio">Nenhuma ação anotada.</div>
                <button type="button" class="lpp-prox-btn" onclick="abrirProximaAcao('${lead.id}')"><i class="fa-solid fa-plus"></i> Definir próxima ação</button>`;
            return;
        }
        const sit = situacao(lead.proxima_acao_em);
        const por = lead.proxima_acao_por === 'ia' ? '<i class="fa-solid fa-wand-magic-sparkles"></i> Nati'
            : lead.proxima_acao_por ? esc(typeof resolveDisplayName === 'function' ? resolveDisplayName(lead.proxima_acao_por) : lead.proxima_acao_por) : '';
        el.innerHTML = `<div class="lpp-tarefa is-${sit}">
                <div class="lpp-tarefa__topo">
                    <span class="lpp-tarefa__icone"><i class="fa-solid fa-list-check"></i></span>
                    <span class="lpp-tarefa__tipo">Tarefa${por ? ` · <b>${por}</b>` : ''}</span>
                    <span class="lpp-tarefa__prazo">${lead.proxima_acao_em ? (sit === 'atrasada' ? 'Atrasada · ' : 'Para ') + esc(quandoCurto(lead.proxima_acao_em)) : 'Sem data'}</span>
                </div>
                <div class="lpp-tarefa__corpo">
                    <button type="button" class="lpp-tarefa__check" title="Marcar como feita" aria-label="Marcar como feita" onclick="concluirProximaAcao('${lead.id}')"><i class="fa-solid fa-check"></i></button>
                    <div class="lpp-tarefa__txt">${esc(lead.proxima_acao)}</div>
                    <button type="button" class="lpp-prox-btn" onclick="abrirProximaAcao('${lead.id}')"><i class="fa-solid fa-pen"></i> Alterar</button>
                </div>
            </div>`;
    };

    function marcarQuando(iso, chave) {
        emAtual = iso;
        document.querySelectorAll('#pxa-quando .pxa-chip').forEach(b => b.classList.toggle('is-on', b.dataset.q === chave));
        const input = $('pxa-data');
        if (input) {
            if (iso) {
                // datetime-local usa o relógio de Brasília (YYYY-MM-DDTHH:MM).
                const l = new Date(new Date(iso).getTime() - 3 * 3600000);
                input.value = l.toISOString().slice(0, 16);
            } else input.value = '';
        }
    }

    window.abrirProximaAcao = async function (leadId) {
        const lead = (typeof leads !== 'undefined' ? leads : []).find(l => l.id === leadId);
        if (!lead) return;
        if (typeof closeCardMenu === 'function') closeCardMenu();
        const m = await carregar();
        leadAtual = lead;
        $('pxa-lead').textContent = lead.nome || '';
        $('pxa-texto').value = lead.proxima_acao || '';
        $('pxa-nati-motivo').style.display = 'none';
        $('pxa-nati-motivo').textContent = '';
        $('pxa-concluir').style.display = lead.proxima_acao ? '' : 'none';
        $('pxa-acoes').innerHTML = m.ACOES_RAPIDAS.map(a => `<button type="button" class="pxa-chip" data-a="${esc(a)}">${esc(a)}</button>`).join('');
        $('pxa-quando').innerHTML = Object.entries(m.QUANDO).map(([k, v]) => `<button type="button" class="pxa-chip" data-q="${k}">${esc(k === 'agora' ? 'Em 15 min' : v)}</button>`).join('');
        marcarQuando(lead.proxima_acao_em || null, null);
        $('modalProximaAcao').classList.add('active');
        setTimeout(() => $('pxa-texto').focus(), 50);
    };

    async function salvar(acao, em) {
        const lead = leadAtual;
        if (!lead) return;
        const antes = { a: lead.proxima_acao, e: lead.proxima_acao_em, p: lead.proxima_acao_por };
        lead.proxima_acao = acao || null;
        lead.proxima_acao_em = acao ? em : null;
        lead.proxima_acao_por = acao ? ((typeof loggedUser !== 'undefined' && loggedUser && loggedUser.username) || lead.proxima_acao_por) : null;
        if (typeof renderBoard === 'function') renderBoard();
        if (typeof _lppCurrentLeadId !== 'undefined' && _lppCurrentLeadId === lead.id) proxAcaoRenderFicha(lead);
        try {
            const res = await fetch(`/api/leads/${lead.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ proxima_acao: acao || '', proxima_acao_em: em || null, no_auto_assign: !acao })
            });
            if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Não foi possível salvar a próxima ação.');
            if (typeof showToast === 'function') showToast(acao ? 'Próxima ação salva.' : 'Ação concluída.', 'success');
        } catch (e) {
            lead.proxima_acao = antes.a; lead.proxima_acao_em = antes.e; lead.proxima_acao_por = antes.p;
            if (typeof renderBoard === 'function') renderBoard();
            if (typeof showToast === 'function') showToast(e.message, 'danger');
        }
    }

    window.salvarProximaAcao = async function () {
        const m = await carregar();
        const acao = m.limparAcao($('pxa-texto').value);
        if (!acao) { $('pxa-texto').focus(); if (typeof showToast === 'function') showToast('Escreva qual é a próxima ação.', 'danger'); return; }
        $('modalProximaAcao').classList.remove('active');
        await salvar(acao, emAtual);
    };

    window.concluirProximaAcao = async function (leadId) {
        const lead = leadId ? (typeof leads !== 'undefined' ? leads : []).find(l => l.id === leadId) : leadAtual;
        if (!lead) return;
        leadAtual = lead;
        $('modalProximaAcao').classList.remove('active');
        await salvar('', null);
    };

    window.fecharProximaAcao = function () { $('modalProximaAcao').classList.remove('active'); };

    window.sugerirProximaAcaoNati = async function () {
        const lead = leadAtual;
        if (!lead) return;
        const btn = $('pxa-nati');
        const motivo = $('pxa-nati-motivo');
        btn.disabled = true;
        btn.innerHTML = '<span class="amicro-loader"><span></span><span></span><span></span></span> A Nati está lendo a conversa...';
        try {
            const res = await fetch(`/api/leads/${lead.id}/sugerir-proxima-acao`, { method: 'POST' });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(j.error || 'A Nati não conseguiu sugerir agora.');
            if (leadAtual !== lead) return;
            $('pxa-texto').value = j.acao;
            marcarQuando(j.em, j.quando);
            motivo.textContent = j.motivo ? `Por quê: ${j.motivo}` : '';
            motivo.style.display = j.motivo ? '' : 'none';
        } catch (e) {
            motivo.textContent = e.message;
            motivo.style.display = '';
        } finally {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> Sugerir com a Nati';
        }
    };

    document.addEventListener('click', async (ev) => {
        const chip = ev.target.closest('#modalProximaAcao .pxa-chip');
        if (!chip) return;
        if (chip.dataset.a) { $('pxa-texto').value = chip.dataset.a; $('pxa-texto').focus(); return; }
        if (chip.dataset.q) { const m = await carregar(); marcarQuando(m.quandoParaData(chip.dataset.q), chip.dataset.q); }
    });

    document.addEventListener('change', (ev) => {
        if (ev.target.id !== 'pxa-data') return;
        const v = ev.target.value; // relógio de Brasília
        emAtual = v ? new Date(v + ':00-03:00').toISOString() : null;
        document.querySelectorAll('#pxa-quando .pxa-chip').forEach(b => b.classList.remove('is-on'));
    });

    document.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && ev.target.id === 'pxa-texto') { ev.preventDefault(); salvarProximaAcao(); }
    });
})();
