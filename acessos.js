// ACESSOS E SEGURANÇA (18/12/2026): janela com as sessões abertas e o
// histórico de entradas (30 dias). Todo mundo vê as próprias e pode "sair de
// todos os outros aparelhos"; o admin vê a equipe toda, encerra qualquer sessão
// e vê as tentativas de senha errada. Dados de GET /api/sessoes.
// Funções puras testadas em test/acessos.test.mjs.
(function (raiz) {
    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    const SESSAO_HORAS = 12; // mesmo prazo do cookie de login

    function dataUtc(ts) {
        const s = String(ts || '').trim();
        if (!s) return null;
        const d = new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s) ? s.replace(' ', 'T') + 'Z' : s);
        return isNaN(d) ? null : d;
    }
    // Sessão aberta = não encerrada e ainda dentro das 12 h do login.
    function sessaoAberta(s, agora = Date.now()) {
        if (!s || s.encerrada_em) return false;
        const d = dataUtc(s.criada_em);
        return !!d && agora - d.getTime() < SESSAO_HORAS * 3600e3;
    }
    function tempoRelativo(ts, agora = Date.now()) {
        const d = dataUtc(ts);
        if (!d) return '';
        const min = Math.round((agora - d.getTime()) / 60000);
        if (min < 1) return 'agora';
        if (min < 60) return `há ${min} min`;
        const h = Math.round(min / 60);
        if (h < 24) return `há ${h} h`;
        const dias = Math.round(h / 24);
        return dias === 1 ? 'ontem' : `há ${dias} dias`;
    }
    function dataHora(ts) {
        const d = dataUtc(ts);
        if (!d) return '';
        return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' às ' +
            d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    }
    function separarSessoes(lista, agora = Date.now()) {
        const abertas = [], antigas = [];
        for (const s of lista || []) (sessaoAberta(s, agora) ? abertas : antigas).push(s);
        return { abertas, antigas };
    }
    function nomeDe(username) {
        const n = typeof raiz.resolveDisplayName === 'function' ? raiz.resolveDisplayName(username) : '';
        return n || username || '—';
    }
    function iconeAparelho(aparelho) {
        return /iPhone|Android|iPad/.test(String(aparelho)) ? 'fa-mobile-screen' : 'fa-display';
    }

    function linhaSessao(s, atual, admin, aberta) {
        const minha = s.id === atual;
        const fim = s.encerrada_em
            ? `Saiu ${esc(dataHora(s.encerrada_em))}${s.motivo_fim ? ` · ${esc(s.motivo_fim)}` : ''}`
            : (aberta ? `Usou ${esc(tempoRelativo(s.ultimo_uso))}` : 'Expirou (12 h)');
        const selo = minha ? '<span class="ac-selo is-esta">Este aparelho</span>'
            : aberta ? '<span class="ac-selo is-ativa">Ativa</span>' : '';
        return `<li class="ac-linha${aberta ? '' : ' is-antiga'}">
            <span class="ac-icone"><i class="fa-solid ${iconeAparelho(s.aparelho)}"></i></span>
            <div class="ac-info">
                <div class="ac-topo">${admin ? `<strong>${esc(nomeDe(s.username))}</strong>` : ''}<span>${esc(s.aparelho || 'Aparelho desconhecido')}</span>${selo}</div>
                <div class="ac-sub">Entrou ${esc(dataHora(s.criada_em))} · ${fim}${s.ip ? ` · IP ${esc(s.ip)}` : ''}</div>
            </div>
            ${aberta && !minha ? `<button type="button" class="ac-btn" data-encerrar="${esc(s.id)}">Encerrar</button>` : ''}
        </li>`;
    }
    function falhasHTML(falhas) {
        if (!falhas || !falhas.length) return '<p class="ac-vazio">Nenhuma tentativa de senha errada nos últimos 30 dias.</p>';
        return `<ul class="ac-lista">${falhas.map(f => `<li class="ac-linha is-falha">
            <span class="ac-icone"><i class="fa-solid fa-triangle-exclamation"></i></span>
            <div class="ac-info">
                <div class="ac-topo"><strong>${esc(f.username || '(sem usuário)')}</strong><span>${esc(f.aparelho || '')}</span></div>
                <div class="ac-sub">Senha errada ${esc(dataHora(f.quando))}${f.ip ? ` · IP ${esc(f.ip)}` : ''}</div>
            </div>
        </li>`).join('')}</ul>`;
    }
    function conteudoHTML(dados, aba) {
        const { abertas, antigas } = separarSessoes(dados.sessoes);
        const outrasMinhas = abertas.filter(s => s.id !== dados.atual && s.username === (abertas.find(x => x.id === dados.atual) || {}).username).length;
        const abas = dados.admin ? `<div class="ac-abas" role="tablist">
                <button type="button" role="tab" class="ac-aba${aba === 'sessoes' ? ' is-on' : ''}" data-aba="sessoes">Sessões</button>
                <button type="button" role="tab" class="ac-aba${aba === 'falhas' ? ' is-on' : ''}" data-aba="falhas">Senhas erradas <span class="ac-n">${dados.falhas.length}</span></button>
            </div>` : '';
        if (aba === 'falhas' && dados.admin) return abas + falhasHTML(dados.falhas);
        return `${abas}
            <div class="ac-bloco-topo">
                <h3>Abertas agora <span class="ac-n">${abertas.length}</span></h3>
                <button type="button" class="ac-btn ac-btn--forte" data-sair-todos ${outrasMinhas ? '' : 'disabled'} title="Encerra as suas outras sessões; este aparelho continua">Sair dos meus outros aparelhos</button>
            </div>
            <ul class="ac-lista">${abertas.map(s => linhaSessao(s, dados.atual, dados.admin, true)).join('') || '<p class="ac-vazio">Nenhuma.</p>'}</ul>
            <h3 class="ac-h3">Histórico (30 dias)</h3>
            <ul class="ac-lista">${antigas.map(s => linhaSessao(s, dados.atual, dados.admin, false)).join('') || '<p class="ac-vazio">Nada ainda.</p>'}</ul>`;
    }

    let janela = null, dadosAtuais = null, abaAtual = 'sessoes';
    function fechar() { if (janela) { janela.remove(); janela = null; } }
    async function carregar() {
        const corpo = janela && janela.querySelector('.ac-corpo');
        if (!corpo) return;
        try {
            const r = await fetch('/api/sessoes');
            const j = await r.json();
            if (!r.ok) throw new Error(j.error || 'Erro');
            dadosAtuais = j;
            corpo.innerHTML = conteudoHTML(j, abaAtual);
        } catch (e) {
            corpo.innerHTML = `<p class="ac-vazio">${esc(e.message || 'Não consegui carregar os acessos.')}</p>`;
        }
    }
    async function acao(url, botao) {
        botao.disabled = true;
        try {
            const r = await fetch(url, { method: 'POST' });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(j.error || 'Não deu certo.');
            if (typeof raiz.showToast === 'function') raiz.showToast('Sessão encerrada.');
        } catch (e) {
            if (typeof raiz.showToast === 'function') raiz.showToast(e.message, 'danger');
        }
        carregar();
    }
    function abrirAcessos() {
        if (typeof raiz.closeUserMenu === 'function') raiz.closeUserMenu();
        fechar();
        abaAtual = 'sessoes';
        janela = document.createElement('div');
        janela.className = 'ac-fundo';
        janela.setAttribute('role', 'dialog');
        janela.setAttribute('aria-modal', 'true');
        janela.setAttribute('aria-label', 'Acessos e segurança');
        janela.innerHTML = `<div class="ac-caixa">
            <div class="ac-cab">
                <span class="ac-cab__icone"><i class="fa-solid fa-shield-halved"></i></span>
                <div><h2>Acessos e segurança</h2><p>Onde a conta está aberta e quem entrou nos últimos 30 dias.</p></div>
                <button type="button" class="ac-fechar" data-fechar title="Fechar"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="ac-corpo"><p class="ac-vazio"><span class="amicro-loader"><span></span><span></span><span></span></span> Carregando...</p></div>
        </div>`;
        janela.addEventListener('click', (e) => {
            if (e.target === janela || e.target.closest('[data-fechar]')) return fechar();
            const aba = e.target.closest('[data-aba]');
            if (aba && dadosAtuais) { abaAtual = aba.dataset.aba; janela.querySelector('.ac-corpo').innerHTML = conteudoHTML(dadosAtuais, abaAtual); return; }
            const enc = e.target.closest('[data-encerrar]');
            if (enc) return acao(`/api/sessoes/${encodeURIComponent(enc.dataset.encerrar)}/encerrar`, enc);
            const todos = e.target.closest('[data-sair-todos]');
            if (todos) return acao('/api/sessoes/sair-de-todos', todos);
        });
        document.body.appendChild(janela);
        carregar();
    }
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && janela) { e.stopImmediatePropagation(); fechar(); }
    }, true);

    Object.assign(raiz, { sessaoAberta, tempoRelativo, separarSessoes, conteudoHTML, abrirAcessos });
})(typeof window !== 'undefined' ? window : globalThis);
