// Aba "Agendamentos": histórico da agenda do Amigo com quem marcou (Nati, equipe
// pelo CRM ou direto no Amigo). Dados: GET /api/agendamentos/historico.
(function () {
    let itens = [], pedido = 0;
    const el = (id) => document.getElementById(id);
    const semAcento = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const dia = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const br = (d) => `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
    const PERIODOS = { geral: [-30, 30], proximos: [0, 30], passados: [-30, 0], passados90: [-90, 0] };
    const MAX_LINHAS = 300;

    function marcadoEm(ts) {
        if (!ts) return '';
        const d = new Date(String(ts).replace(' ', 'T') + 'Z');
        return isNaN(d) ? '' : d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    }

    function linhaUnica(texto) {
        el('list-agendamentos').innerHTML = `<tr><td colspan="6" class="agh-vazio">${escapeHtml(texto)}</td></tr>`;
    }

    window.carregarAgendamentos = async function () {
        const meu = ++pedido;
        const [a, b] = PERIODOS[el('agh-periodo').value] || PERIODOS.geral;
        linhaUnica('Carregando agendamentos…');
        el('agh-resumo').textContent = '';
        try {
            const r = await fetch(`/api/agendamentos/historico?de=${dia(a)}&ate=${dia(b)}`);
            const j = await r.json();
            if (meu !== pedido) return;
            if (!r.ok) throw new Error(j.error || 'Erro ao buscar os agendamentos.');
            itens = j.itens || [];
            renderAgendamentos();
        } catch (e) {
            if (meu !== pedido) return;
            itens = [];
            linhaUnica(`${e.message} Tente de novo em alguns segundos.`);
        }
    };

    window.renderAgendamentos = function () {
        const por = el('agh-por').value, status = el('agh-status').value;
        const busca = semAcento(el('agh-busca').value.trim()), digitos = busca.replace(/\D/g, '');
        const lista = itens.filter(i => (!por || i.por === por) && (!status || i.status === status)
            && (!busca || semAcento(`${i.paciente} ${i.procedimento} ${i.observacao || ''} ${i.profissional}`).includes(busca) || (digitos.length >= 4 && i.telefone.includes(digitos))));
        // O número do agendamento no Amigo cresce a cada marcação (a API não devolve a data
        // em que foi marcado), então o maior número é o marcado por último.
        const porDia = (x, y) => `${x.data}${x.hora}`.localeCompare(`${y.data}${y.hora}`);
        const ordem = el('agh-ordem').value;
        lista.sort(ordem === 'dia_desc' ? (x, y) => porDia(y, x) : ordem === 'dia_asc' ? porDia : (x, y) => (y.status === 'a_lancar') - (x.status === 'a_lancar') || Number(y.id) - Number(x.id) || porDia(y, x));
        const daNati = itens.filter(i => i.por === 'nati' && i.status !== 'a_lancar').length, aLancar = itens.filter(i => i.status === 'a_lancar').length;
        el('agh-resumo').textContent = `${lista.length} ${lista.length === 1 ? 'agendamento' : 'agendamentos'} na lista. No período, a Nati marcou ${daNati}.${aLancar ? ` Falta lançar no Amigo: ${aLancar}.` : ''}`;
        if (!lista.length) {
            linhaUnica(por === 'nati' && !daNati ? 'A Nati ainda não marcou nenhum horário neste período.' : 'Nenhum agendamento com esses filtros.');
            return;
        }
        const quem = (i) => i.por === 'nati'
            ? `<span class="agh-tag agh-nati"><i class="fa-solid fa-robot" aria-hidden="true"></i> Nati (IA)</span>${marcadoEm(i.marcado_em) ? `<small>${i.status === 'a_lancar' ? 'combinou' : 'marcou'} em ${marcadoEm(i.marcado_em)}</small>` : ''}${i.conferir_pix ? '<small><strong>Taxa de reserva: conferir o Pix</strong></small>' : ''}`
            : i.por === 'crm' ? `<span class="agh-tag">${escapeHtml(i.por_nome)}</span><small>pelo CRM</small>` : '<span class="agh-fraco">Direto no Amigo</span>';
        el('list-agendamentos').innerHTML = lista.slice(0, MAX_LINHAS).map(i => { const c = `var(--agenda-${corDoProcedimento(i.procedimento || 'Procedimento')}`; return `<tr class="agh-card${i.status === 'canceled' || i.status === 'removido' ? ' agh-fora' : ''}" style="--c-bg: ${c}-bg); --c-bd: ${c}-border-strong); --c-tx: ${c}-text)">
            <td><strong>${br(i.data)}</strong><small>${escapeHtml(i.hora)}</small></td>
            <td>${escapeHtml(i.paciente || 'Sem nome')}${i.telefone ? `<small>${escapeHtml(i.telefone)}</small>` : ''}</td>
            <td>${escapeHtml(i.procedimento)}${i.observacao ? `<small><strong>Obs.: ${escapeHtml(i.observacao)}</strong></small>` : ''}<small>${escapeHtml(i.profissional)}</small></td>
            <td><span class="agh-status agh-st-${escapeHtml(i.status)}">${escapeHtml(i.status_nome)}</span></td>
            <td>${quem(i)}</td>
            <td>${i.telefone ? `<button type="button" class="agh-conversa" data-fone="${escapeHtml(i.telefone)}" data-nome="${escapeHtml(i.paciente)}">Abrir conversa</button>` : ''}</td>
        </tr>`; }).join('') + (lista.length > MAX_LINHAS ? `<tr><td colspan="6" class="agh-vazio">Mostrando os ${MAX_LINHAS} primeiros. Use os filtros pra achar os outros.</td></tr>` : '');
    };

    document.addEventListener('click', (ev) => {
        const b = ev.target.closest('.agh-conversa');
        if (!b) return;
        const fone = b.dataset.fone.length <= 11 ? '55' + b.dataset.fone : b.dataset.fone;
        if (typeof abrirConversaContato === 'function') abrirConversaContato(fone, b.dataset.nome);
    });
})();
