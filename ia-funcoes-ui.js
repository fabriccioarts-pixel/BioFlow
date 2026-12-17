// Interruptores das funções automáticas de IA (janela "Agente de IA").
// Cada clique salva na hora (PUT /api/ia-funcoes/:id); não depende do Salvar.
// Ver ia-funcoes.js no servidor.
(function () {
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    // Mesma config tem um controle mais abaixo na janela: mantém os dois iguais,
    // senão o Salvar gravaria o valor velho por cima.
    const ESPELHO = { detector: 'opps-ativo', retomada: 'retomada-ativo' };

    function espelhar(id, ligada) {
        const el = ESPELHO[id] && document.getElementById(ESPELHO[id]);
        if (el) el.checked = !!ligada;
    }

    window.iafCarregar = async function () {
        const box = document.getElementById('iaf-lista');
        if (!box) return;
        box.innerHTML = '<p class="aix-block-help">Carregando…</p>';
        try {
            const r = await fetch('/api/ia-funcoes');
            const j = await r.json();
            if (!r.ok) throw new Error(j.error || 'Erro');
            box.innerHTML = j.funcoes.map(f => `
                <label class="aix-toggle-row iaf-item">
                    <span class="ui-switch">
                        <input type="checkbox" data-iaf="${esc(f.id)}" ${f.ligada ? 'checked' : ''} onchange="iafTrocar(this)">
                        <span class="ui-switch-track"></span>
                    </span>
                    <span>
                        <span class="aix-toggle-text">${esc(f.nome)}</span>
                        <span class="aix-toggle-sub">${esc(f.descricao)}</span>
                    </span>
                </label>`).join('');
        } catch (e) {
            box.innerHTML = '<p class="aix-block-help">Não deu para carregar as funções agora.</p>';
        }
    };

    window.iafTrocar = async function (input) {
        const id = input.dataset.iaf, ligada = input.checked;
        input.disabled = true;
        try {
            const r = await fetch(`/api/ia-funcoes/${encodeURIComponent(id)}`, {
                method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ligada }),
            });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(j.error || 'Não deu para salvar.');
            input.checked = !!j.ligada;
            espelhar(id, j.ligada);
            if (typeof showToast === 'function') showToast(j.ligada ? 'Função ligada.' : 'Função desligada.', 'success');
        } catch (e) {
            input.checked = !ligada;
            if (typeof showToast === 'function') showToast(e.message, 'danger');
        } finally {
            input.disabled = false;
        }
    };
})();

// Ajustes manuais (quantas mensagens a Nati lê, intervalos, modelo...).
// Botão próprio "Salvar ajustes" (PUT /api/ia-ajustes). Ver ia-ajustes.js.
(function () {
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    function campo(a, modelos) {
        const id = `iaj-${a.id}`;
        const entrada = a.tipo === 'modelo'
            ? `<select id="${id}" data-iaj="${esc(a.id)}" class="aix-input iaj-entrada">${(modelos || []).map(m => `<option value="${esc(m.id)}" ${m.id === a.valor ? 'selected' : ''}>${esc(m.nome)}</option>`).join('')}</select>`
            : `<span class="iaj-num"><input type="number" id="${id}" data-iaj="${esc(a.id)}" class="aix-input iaj-entrada" min="${a.min}" max="${a.max}" step="1" value="${esc(a.valor)}"><span class="iaj-unidade">${esc(a.unidade || '')}</span></span>`;
        const faixa = a.tipo === 'modelo' ? '' : ` <span class="iaj-faixa">(${a.min} a ${a.max}; padrão ${a.padrao})</span>`;
        return `<div class="iaj-item">
            <label class="aix-field-label" for="${id}">${esc(a.nome)}${faixa}</label>
            ${entrada}
            <p class="aix-block-help iaj-ajuda">${esc(a.ajuda)}</p>
        </div>`;
    }

    window.iajCarregar = async function () {
        const box = document.getElementById('iaj-lista');
        if (!box) return;
        box.innerHTML = '<p class="aix-block-help">Carregando…</p>';
        try {
            const r = await fetch('/api/ia-ajustes');
            const j = await r.json();
            if (!r.ok) throw new Error(j.error || 'Erro');
            const grupos = [];
            for (const a of j.ajustes) {
                let g = grupos.find(x => x.nome === a.grupo);
                if (!g) grupos.push(g = { nome: a.grupo, itens: [] });
                g.itens.push(a);
            }
            box.innerHTML = grupos.map(g => `<div class="iaj-grupo"><div class="iaj-grupo-nome">${esc(g.nome)}</div>${g.itens.map(a => campo(a, j.modelos)).join('')}</div>`).join('');
        } catch (e) {
            box.innerHTML = '<p class="aix-block-help">Não deu para carregar os ajustes agora.</p>';
        }
    };

    window.iajSalvar = async function (btn) {
        const ajustes = {};
        document.querySelectorAll('#iaj-lista [data-iaj]').forEach(el => { ajustes[el.dataset.iaj] = el.value; });
        btn.disabled = true;
        try {
            const r = await fetch('/api/ia-ajustes', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ajustes }) });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(j.error || 'Não deu para salvar.');
            // Mostra o valor que ficou (o servidor corrige o que passar do limite).
            for (const a of j.ajustes || []) {
                const el = document.getElementById(`iaj-${a.id}`);
                if (el) el.value = a.valor;
                // O intervalo do detector também aparece mais abaixo na janela: mantém igual.
                if (a.id === 'detector_horas' && typeof applyOppsIntervaloToChips === 'function') applyOppsIntervaloToChips(a.valor);
            }
            if (typeof showToast === 'function') showToast('Ajustes salvos.', 'success');
        } catch (e) {
            if (typeof showToast === 'function') showToast(e.message, 'danger');
        } finally {
            btn.disabled = false;
        }
    };
})();
