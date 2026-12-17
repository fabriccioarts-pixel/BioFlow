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
