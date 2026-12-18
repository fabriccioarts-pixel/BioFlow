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
        return contatos.map((c, i) => {
            const ultimo = i === contatos.length - 1;
            const tel = telDoContato(c.telefone);
            const nomeJs = esc(JSON.stringify(c.nome));
            const avatar = typeof raiz.renderAvatarHTML === 'function' ? raiz.renderAvatarHTML(c.nome, null, null, 48) : '';
            return `<div class="wa-contato">
                <div class="wa-contato__topo">
                    <div class="wa-contato__avatar">${avatar}</div>
                    <div class="wa-contato__info">
                        <span class="wa-contato__nome">${esc(c.nome)}</span>
                        ${c.telefone ? `<span class="wa-contato__tel">${esc(c.telefone)}</span>` : ''}
                    </div>
                </div>
                ${ultimo ? '<div class="wa-contato__rodape"><!--wa-contato-hora--></div>' : ''}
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

    // === ONDA REAL DO ÁUDIO ===
    // As barras seguem o volume de verdade da gravação: trecho alto = barra alta,
    // silêncio = barra baixa. Só calcula quando o áudio aparece na tela, guarda o
    // resultado (28 números) no navegador e nunca baixa o mesmo áudio duas vezes.
    // Amostras (Float32Array ou array) -> n alturas em %, de 12 a 100.
    function alturasDoAudio(amostras, n) {
        const total = amostras ? amostras.length : 0;
        if (!total || !n) return [];
        const passo = total / n;
        const rms = [];
        for (let i = 0; i < n; i++) {
            const ini = Math.floor(i * passo), fim = Math.max(ini + 1, Math.floor((i + 1) * passo));
            // Pula amostras em trechos longos: o formato fica igual e é bem mais rápido.
            const salto = Math.max(1, Math.floor((fim - ini) / 2000));
            let soma = 0, cont = 0;
            for (let j = ini; j < fim && j < total; j += salto) { const v = amostras[j]; soma += v * v; cont++; }
            rms.push(cont ? Math.sqrt(soma / cont) : 0);
        }
        const max = Math.max(...rms);
        if (!max) return rms.map(() => 12);
        // Raiz quadrada realça as partes mais baixas da fala, como no WhatsApp.
        return rms.map(v => Math.round(12 + 88 * Math.sqrt(v / max)));
    }
    const ONDA_CACHE_KEY = 'crm_onda_audio_v1';
    const ondaMem = new Map();
    function lerCacheOnda() {
        try { return JSON.parse(localStorage.getItem(ONDA_CACHE_KEY) || '{}') || {}; } catch (e) { return {}; }
    }
    function gravarCacheOnda(chave, alturas) {
        try {
            const c = lerCacheOnda();
            delete c[chave];
            c[chave] = alturas;
            const chaves = Object.keys(c);
            for (const k of chaves.slice(0, Math.max(0, chaves.length - 400))) delete c[k];
            localStorage.setItem(ONDA_CACHE_KEY, JSON.stringify(c));
        } catch (e) {}
    }
    // Chave curta: o id da mídia da Meta, ou um resumo do data URL.
    function chaveOnda(src) {
        const m = String(src).match(/\/api\/whatsapp\/media\/(\d+)/);
        if (m) return 'm' + m[1];
        let h = 0; const t = String(src);
        for (let i = 0; i < t.length; i += Math.max(1, Math.floor(t.length / 4000))) h = (h * 31 + t.charCodeAt(i)) | 0;
        return 'd' + t.length + '_' + h;
    }
    let ctxAudio = null, filaOnda = [], rodandoOnda = 0;
    function pintarOnda(playerEl, alturas) {
        const barras = playerEl.querySelectorAll('.waveform-bar');
        if (!barras.length || barras.length !== alturas.length) return;
        barras.forEach((b, i) => { b.style.height = alturas[i] + '%'; });
        playerEl.classList.add('wa-audio--onda-real');
    }
    async function calcularOnda(playerEl) {
        const src = playerEl.dataset.audioSrc;
        const n = playerEl.querySelectorAll('.waveform-bar').length;
        if (!src || !n) return;
        const chave = chaveOnda(src) + '_' + n;
        let alturas = ondaMem.get(chave) || lerCacheOnda()[chave];
        if (!alturas) {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) return;
            const r = await fetch(src);
            if (!r.ok) return;
            const buf = await r.arrayBuffer();
            if (!ctxAudio) ctxAudio = new Ctx();
            const decod = await new Promise((ok, erro) => ctxAudio.decodeAudioData(buf, ok, erro));
            alturas = alturasDoAudio(decod.getChannelData(0), n);
            gravarCacheOnda(chave, alturas);
        }
        ondaMem.set(chave, alturas);
        pintarOnda(playerEl, alturas);
    }
    function proximaOnda() {
        while (rodandoOnda < 2 && filaOnda.length) {
            const el = filaOnda.shift();
            if (!el.isConnected) continue;
            rodandoOnda++;
            calcularOnda(el).catch((e) => console.warn('Onda do áudio:', e && e.message)).finally(() => { rodandoOnda--; proximaOnda(); });
        }
    }
    let obsOnda = null, timerReserva = null;
    const pendentesOnda = new Set();
    function entrarNaFila(el) {
        if (!pendentesOnda.has(el)) return;
        pendentesOnda.delete(el);
        if (obsOnda) obsOnda.unobserve(el);
        filaOnda.push(el);
    }
    // Reserva: alguns navegadores não avisam o observador (aba em segundo plano,
    // janela embutida). Confere a posição na tela de tempos em tempos.
    function conferirVisiveis() {
        timerReserva = null;
        const alt = window.innerHeight || 0;
        for (const el of [...pendentesOnda]) {
            if (!el.isConnected) { pendentesOnda.delete(el); continue; }
            const r = el.getBoundingClientRect();
            if (r.height && r.bottom > -200 && r.top < alt + 200) entrarNaFila(el);
        }
        proximaOnda();
        if (pendentesOnda.size) timerReserva = setTimeout(conferirVisiveis, 1500);
    }
    function waOndaReal(playerEl) {
        if (!playerEl || playerEl.dataset.onda) return;
        playerEl.dataset.onda = '1';
        // Já calculada antes: pinta na hora, sem esperar aparecer na tela.
        const n = playerEl.querySelectorAll('.waveform-bar').length;
        const chave = playerEl.dataset.audioSrc ? chaveOnda(playerEl.dataset.audioSrc) + '_' + n : '';
        const pronta = chave && (ondaMem.get(chave) || lerCacheOnda()[chave]);
        if (pronta) { ondaMem.set(chave, pronta); pintarOnda(playerEl, pronta); return; }
        pendentesOnda.add(playerEl);
        if (typeof IntersectionObserver !== 'undefined') {
            if (!obsOnda) obsOnda = new IntersectionObserver((itens) => {
                for (const it of itens) if (it.isIntersecting) entrarNaFila(it.target);
                proximaOnda();
            }, { rootMargin: '200px' });
            obsOnda.observe(playerEl);
        }
        if (!timerReserva) timerReserva = setTimeout(conferirVisiveis, 600);
    }

    // === "FULANA ASSUMIU A CONVERSA" ===
    // Eventos vêm junto com as mensagens (/api/whatsapp/chat) e entram entre as
    // bolhas na hora certa. Ficam numa lista à parte das mensagens.
    // "2026-12-18T14:02:00.000Z" e "2026-12-18 14:02:00" -> mesma régua de comparação.
    function waTsChat(ts) { return String(ts || '').replace('T', ' ').slice(0, 19); }
    let eventosChat = new Map();
    function waGuardarEventos(lista, mesclar) {
        if (!mesclar) eventosChat = new Map();
        for (const ev of (Array.isArray(lista) ? lista : [])) {
            if (!ev || ev.id == null) continue;
            eventosChat.set(String(ev.id), ev);
        }
        // Some o evento provisório (o que o próprio atendente acabou de fazer) quando o real chega.
        for (const [k, ev] of eventosChat) {
            if (!ev.local) continue;
            const real = [...eventosChat.values()].some(o => !o.local && o.tipo === ev.tipo && o.usuario === ev.usuario
                && Math.abs(new Date(waTsChat(o.criado_em).replace(' ', 'T') + 'Z') - new Date(waTsChat(ev.criado_em).replace(' ', 'T') + 'Z')) < 120000);
            if (real) eventosChat.delete(k);
        }
    }
    function waEventosOrdenados() {
        return [...eventosChat.values()].sort((a, b) => (waTsChat(a.criado_em) < waTsChat(b.criado_em) ? -1 : waTsChat(a.criado_em) > waTsChat(b.criado_em) ? 1 : 0));
    }
    const TEXTO_EVENTO = { assumiu: 'assumiu a conversa', ia: 'devolveu a conversa para a IA' };
    function nomeAtendente(usuario) {
        if (!usuario) return 'Um atendente';
        const n = typeof raiz.resolveDisplayName === 'function' ? raiz.resolveDisplayName(usuario) : usuario;
        return n || usuario;
    }
    function horaEvento(ts) {
        const d = new Date(waTsChat(ts).replace(' ', 'T') + 'Z');
        return isNaN(d) ? '' : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    }
    function waEventoHTML(ev, nome) {
        if (!ev || !TEXTO_EVENTO[ev.tipo]) return '';
        const quem = nome || nomeAtendente(ev.usuario);
        const foto = ev.usuario && typeof avatarMap !== 'undefined' && avatarMap ? avatarMap[ev.usuario] : null;
        const avatar = ev.usuario && typeof raiz.renderAvatarHTML === 'function' ? raiz.renderAvatarHTML(quem, foto || null, null, 18) : '';
        const icone = ev.tipo === 'ia' ? 'fa-robot' : 'fa-headset';
        const hora = horaEvento(ev.criado_em);
        return `<div class="wa-evento wa-evento--${ev.tipo}" role="note">
            <span class="wa-evento__pilula">
                ${avatar ? `<span class="wa-evento__avatar">${avatar}</span>` : `<i class="fa-solid ${icone}"></i>`}
                <span><strong>${esc(quem)}</strong> ${TEXTO_EVENTO[ev.tipo]}${hora ? ` <span class="wa-evento__hora">· ${hora}</span>` : ''}</span>
            </span>
        </div>`;
    }
    // Mostra na hora pra quem clicou, sem esperar a próxima atualização da conversa.
    function waEventoLocal(phone, tipo) {
        const ativo = raiz.currentActiveChat;
        if (!ativo || !phone || String(ativo.phone).replace(/\D/g, '') !== String(phone).replace(/\D/g, '')) return;
        const u = (typeof loggedUser !== 'undefined' && loggedUser) || null;
        const id = 'local-' + Date.now();
        eventosChat.set(id, { id, tipo, usuario: u ? u.username : null, criado_em: new Date().toISOString(), local: true });
        const cont = document.getElementById('chat-active-messages');
        if (cont && typeof raiz.buildChatMessagesHTML === 'function') {
            const noFim = cont.scrollHeight - cont.scrollTop - cont.clientHeight < 120;
            cont.innerHTML = raiz.buildChatMessagesHTML();
            if (noFim) cont.scrollTop = cont.scrollHeight;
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
        alturasDoAudio, waOndaReal,
        waTsChat, waGuardarEventos, waEventosOrdenados, waEventoHTML, waEventoLocal,
        waAbrirVisualizador, fecharVisualizador,
        formatarDataMsg, waMostrarDadosMsg,
    });
})(typeof window !== 'undefined' ? window : globalThis);
