// MÍDIA DO CHAT (18/12/2026): cartão de contato encaminhado, transcrição de
// áudio sob demanda, visualizador de fotos e a janela "Dados da mensagem".
// Script comum do navegador. As funções puras (lerContatosMsg, telDoContato,
// formatarDataMsg) são testadas em test/chat-midia.test.mjs.
(function (raiz) {
    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    // === CONTATO ENCAMINHADO ===
    // O servidor grava uma linha "👤 [Contato: Nome - +55 61 9...]" por contato.
    const LINHA_CONTATO = /^👤 \[Contato: (.+?)(?: - ([^\]]*))?\]$/u;
    function lerContatosMsg(texto) {
        const linhas = String(texto || '').trim().split('\n').map(l => l.trim()).filter(Boolean);
        if (!linhas.length) return null;
        const out = [];
        for (const l of linhas) {
            const m = l.match(LINHA_CONTATO);
            if (!m) return null;
            out.push({ nome: m[1].trim() || 'Contato', telefone: (m[2] || '').trim() });
        }
        return out;
    }
    // Só dígitos, com 55 na frente quando vier número brasileiro sem o país.
    function telDoContato(tel) {
        let d = String(tel || '').replace(/\D/g, '');
        if (!d) return '';
        if ((d.length === 10 || d.length === 11) && !d.startsWith('55')) d = '55' + d;
        return d;
    }
    function renderContatosCard(contatos) {
        return contatos.map(c => {
            const tel = telDoContato(c.telefone);
            const nomeJs = esc(JSON.stringify(c.nome));
            const avatar = typeof raiz.renderAvatarHTML === 'function' ? raiz.renderAvatarHTML(c.nome, null, null, 42) : '';
            return `<div class="wa-contato">
                <div class="wa-contato__topo">
                    <div class="wa-contato__avatar">${avatar}</div>
                    <div class="wa-contato__info">
                        <span class="wa-contato__nome">${esc(c.nome)}</span>
                        ${c.telefone ? `<span class="wa-contato__tel">${esc(c.telefone)}</span>` : ''}
                    </div>
                </div>
                ${tel ? `<div class="wa-contato__acoes">
                    <button type="button" onclick="waContatoConversar('${tel}', ${nomeJs})"><i class="fa-regular fa-comment"></i> Conversar</button>
                    <button type="button" onclick="waContatoSalvar('${tel}', ${nomeJs})"><i class="fa-solid fa-user-plus"></i> Salvar contato</button>
                </div>` : ''}
            </div>`;
        }).join('');
    }
    function waContatoConversar(tel, nome) {
        if (typeof raiz.openChat === 'function') raiz.openChat(tel, nome || 'Novo Contato');
    }
    function waContatoSalvar(tel, nome) {
        if (typeof raiz.openNewLeadModal !== 'function') return;
        raiz.openNewLeadModal('col-entrada');
        const n = document.getElementById('nl-nome'), t = document.getElementById('nl-telefone');
        if (n) n.value = nome || '';
        if (t) t.value = tel;
    }

    // === TRANSCRIÇÃO DE ÁUDIO ===
    const transcricoes = new Map();   // msgId -> texto
    const pedirCache = new Set();     // ids esperando a leitura do que já foi transcrito
    let timerCache = null;
    function transcricaoHTML(msgId) {
        if (!msgId) return '';
        const id = esc(msgId);
        const texto = transcricoes.get(msgId);
        if (texto) return `<div class="wa-transcricao" data-msg-id="${id}"><div class="wa-transcricao__texto">${esc(texto)}</div></div>`;
        agendarLeituraTranscricoes(msgId);
        return `<div class="wa-transcricao" data-msg-id="${id}"><button type="button" class="wa-transcrever-btn" onclick="waTranscrever(this)"><i class="fa-solid fa-closed-captioning"></i> Transcrever</button></div>`;
    }
    function pintarTranscricao(msgId, texto) {
        document.querySelectorAll('.wa-transcricao').forEach(el => {
            if (el.dataset.msgId === msgId) el.innerHTML = `<div class="wa-transcricao__texto">${esc(texto)}</div>`;
        });
    }
    // Áudios já transcritos antes aparecem com o texto, sem ninguém clicar de novo.
    function agendarLeituraTranscricoes(msgId) {
        pedirCache.add(msgId);
        clearTimeout(timerCache);
        timerCache = setTimeout(async () => {
            const ids = [...pedirCache]; pedirCache.clear();
            if (!ids.length) return;
            try {
                const r = await fetch('/api/whatsapp/transcricoes?ids=' + encodeURIComponent(ids.join(',')));
                const j = await r.json();
                for (const [id, texto] of Object.entries((j && j.transcricoes) || {})) {
                    transcricoes.set(id, texto);
                    pintarTranscricao(id, texto);
                }
            } catch (e) {}
        }, 150);
    }
    async function waTranscrever(btn) {
        const box = btn && btn.closest('.wa-transcricao');
        const msgId = box && box.dataset.msgId;
        if (!msgId) return;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Transcrevendo...';
        try {
            const r = await fetch('/api/whatsapp/transcrever', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: msgId })
            });
            const j = await r.json().catch(() => ({}));
            if (!r.ok || !j.texto) throw new Error(j.error || 'Não consegui transcrever.');
            transcricoes.set(msgId, j.texto);
            pintarTranscricao(msgId, j.texto);
        } catch (e) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-closed-captioning"></i> Transcrever';
            if (typeof raiz.showToast === 'function') raiz.showToast(e.message, 'error');
            else box.insertAdjacentHTML('beforeend', `<span class="wa-transcricao__erro">${esc(e.message)}</span>`);
        }
    }

    // === VISUALIZADOR DE FOTOS ===
    let vis = null, visLista = [], visIdx = 0, visZoom = false;
    function montarVisualizador() {
        if (vis) return vis;
        vis = document.createElement('div');
        vis.className = 'wa-visualizador';
        vis.setAttribute('role', 'dialog');
        vis.setAttribute('aria-modal', 'true');
        vis.setAttribute('aria-label', 'Visualizador de fotos');
        vis.innerHTML = `
            <div class="wa-visualizador__barra">
                <span class="wa-visualizador__contador"></span>
                <div class="wa-visualizador__botoes">
                    <a class="wa-visualizador__btn" data-acao="baixar" title="Baixar" target="_blank" rel="noopener"><i class="fa-solid fa-download"></i></a>
                    <button type="button" class="wa-visualizador__btn" data-acao="fechar" title="Fechar (Esc)"><i class="fa-solid fa-xmark"></i></button>
                </div>
            </div>
            <button type="button" class="wa-visualizador__nav wa-visualizador__nav--ant" data-acao="ant" title="Anterior"><i class="fa-solid fa-chevron-left"></i></button>
            <div class="wa-visualizador__palco"><img alt="Foto da conversa"></div>
            <button type="button" class="wa-visualizador__nav wa-visualizador__nav--prox" data-acao="prox" title="Próxima"><i class="fa-solid fa-chevron-right"></i></button>
            <div class="wa-visualizador__legenda"></div>`;
        vis.addEventListener('click', (e) => {
            const acao = e.target.closest('[data-acao]')?.dataset.acao;
            if (acao === 'fechar') return fecharVisualizador();
            if (acao === 'ant') return mostrar(visIdx - 1);
            if (acao === 'prox') return mostrar(visIdx + 1);
            if (acao === 'baixar') return;
            if (e.target.tagName === 'IMG') { visZoom = !visZoom; vis.classList.toggle('is-zoom', visZoom); return; }
            if (e.target === vis || e.target.classList.contains('wa-visualizador__palco')) fecharVisualizador();
        });
        document.addEventListener('keydown', (e) => {
            if (!vis || !vis.classList.contains('is-open')) return;
            if (e.key === 'Escape') { e.stopImmediatePropagation(); fecharVisualizador(); }
            else if (e.key === 'ArrowLeft') mostrar(visIdx - 1);
            else if (e.key === 'ArrowRight') mostrar(visIdx + 1);
        }, true);
        document.body.appendChild(vis);
        return vis;
    }
    function mostrar(i) {
        if (!visLista.length) return;
        visIdx = (i + visLista.length) % visLista.length;
        const item = visLista[visIdx];
        visZoom = false;
        vis.classList.remove('is-zoom');
        vis.querySelector('.wa-visualizador__palco img').src = item.src;
        const baixar = vis.querySelector('[data-acao="baixar"]');
        baixar.href = item.src;
        baixar.setAttribute('download', 'foto');
        vis.querySelector('.wa-visualizador__contador').textContent = visLista.length > 1 ? `${visIdx + 1} de ${visLista.length}` : '';
        vis.querySelector('.wa-visualizador__legenda').textContent = item.legenda || '';
        vis.classList.toggle('is-unica', visLista.length < 2);
    }
    // Abre na foto clicada; as setas andam pelas outras fotos da mesma conversa.
    function waAbrirVisualizador(img) {
        if (!img || !img.src) return;
        montarVisualizador();
        const area = img.closest('#chat-active-messages') || document;
        const fotos = [...area.querySelectorAll('.wa-img-msg img')].filter(x => x.src && x.naturalWidth !== 0);
        if (!fotos.includes(img)) fotos.push(img);
        visLista = fotos.map(x => ({ src: x.src, legenda: x.closest('.wa-img-msg')?.querySelector('.wa-img-msg__legenda')?.textContent || '' }));
        vis.classList.add('is-open');
        document.body.classList.add('wa-visualizador-aberto');
        mostrar(fotos.indexOf(img));
    }
    function fecharVisualizador() {
        if (!vis) return;
        vis.classList.remove('is-open', 'is-zoom');
        document.body.classList.remove('wa-visualizador-aberto');
    }

    // === DADOS DA MENSAGEM ===
    // "2026-12-18 01:32:50" (UTC do banco) -> "18/12/2026 às 01:32" no fuso do navegador.
    function formatarDataMsg(ts) {
        const s = String(ts || '').trim();
        if (!s) return '';
        const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s) ? s.replace(' ', 'T') + (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? '' : 'Z') : s;
        const d = new Date(iso);
        if (isNaN(d)) return s;
        return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' às ' +
            d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }
    const STATUS = {
        read: { rotulo: 'Lida', icone: 'fa-check-double', cls: 'lida' },
        delivered: { rotulo: 'Entregue', icone: 'fa-check-double', cls: '' },
        sent: { rotulo: 'Enviada', icone: 'fa-check', cls: '' },
        failed: { rotulo: 'Falhou', icone: 'fa-circle-exclamation', cls: 'falhou' },
        received: { rotulo: 'Recebida', icone: 'fa-arrow-down', cls: '' },
    };
    function waMostrarDadosMsg(msg) {
        if (!msg) return;
        fecharDadosMsg();
        const entrada = msg.direction === 'in';
        const st = STATUS[msg.status] || (entrada ? STATUS.received : STATUS.sent);
        const el = document.createElement('div');
        el.className = 'wa-dados-msg';
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-modal', 'true');
        el.innerHTML = `
            <div class="wa-dados-msg__caixa">
                <div class="wa-dados-msg__topo">
                    <span class="wa-dados-msg__icone"><i class="fa-solid fa-circle-info"></i></span>
                    <span class="wa-dados-msg__titulo">Dados da mensagem</span>
                    <button type="button" class="wa-dados-msg__fechar" data-fechar title="Fechar"><i class="fa-solid fa-xmark"></i></button>
                </div>
                <dl class="wa-dados-msg__lista">
                    <div><dt>Direção</dt><dd>${entrada ? '<i class="fa-solid fa-arrow-down"></i> Recebida do paciente' : '<i class="fa-solid fa-arrow-up"></i> Enviada pela clínica'}</dd></div>
                    <div><dt>Data</dt><dd>${esc(formatarDataMsg(msg.timestamp) || '—')}</dd></div>
                    <div><dt>Status</dt><dd><span class="wa-dados-msg__status ${st.cls ? 'is-' + st.cls : ''}"><i class="fa-solid ${st.icone}"></i> ${st.rotulo}</span></dd></div>
                    <div class="wa-dados-msg__id"><dt>ID da mensagem</dt><dd><code>${esc(msg.id)}</code><button type="button" class="wa-dados-msg__copiar" data-copiar title="Copiar ID"><i class="fa-regular fa-copy"></i></button></dd></div>
                </dl>
                <div class="wa-dados-msg__rodape"><button type="button" class="wa-dados-msg__ok" data-fechar>Fechar</button></div>
            </div>`;
        el.addEventListener('click', async (e) => {
            if (e.target === el || e.target.closest('[data-fechar]')) return fecharDadosMsg();
            const cp = e.target.closest('[data-copiar]');
            if (cp) {
                try { await navigator.clipboard.writeText(String(msg.id)); cp.innerHTML = '<i class="fa-solid fa-check"></i>'; }
                catch (err) { cp.innerHTML = '<i class="fa-solid fa-xmark"></i>'; }
                setTimeout(() => { cp.innerHTML = '<i class="fa-regular fa-copy"></i>'; }, 1400);
            }
        });
        document.body.appendChild(el);
        el.querySelector('.wa-dados-msg__ok').focus();
    }
    function fecharDadosMsg() { document.querySelectorAll('.wa-dados-msg').forEach(x => x.remove()); }
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && document.querySelector('.wa-dados-msg')) { e.stopImmediatePropagation(); fecharDadosMsg(); }
    }, true);

    Object.assign(raiz, {
        lerContatosMsg, telDoContato, renderContatosCard, waContatoConversar, waContatoSalvar,
        transcricaoHTML, waTranscrever,
        waAbrirVisualizador, fecharVisualizador,
        formatarDataMsg, waMostrarDadosMsg,
    });
})(typeof window !== 'undefined' ? window : globalThis);
