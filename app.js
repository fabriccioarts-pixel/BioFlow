// === THEME MANAGER ===
function initTheme() {
    const savedTheme = localStorage.getItem('crm_theme') || 'dark';
    if (savedTheme === 'light') {
        document.body.setAttribute('data-theme', 'light');
        const icon = document.querySelector('#theme-toggle i');
        if (icon) { icon.classList.remove('fa-moon'); icon.classList.add('fa-sun'); }
    }
}
initTheme();

// === LOADER PADRÃO — "morphing infinity" ===
// Todo lugar do app usa <span class="amicro-loader">…</span>. Em vez de editar
// dezenas de call sites, este shim troca o conteúdo pelo SVG do infinito
// (e cobre loaders inseridos dinamicamente via MutationObserver).
(function () {
    var MI_PATH = 'M20,30 C20,7 43,7 50,30 C57,53 80,53 80,30 C80,7 57,7 50,30 C43,53 20,53 20,30 Z';
    var MI_SVG =
        '<svg class="mi-svg" viewBox="0 0 100 60" fill="none" aria-hidden="true">' +
        '<path class="mi-track" d="' + MI_PATH + '"/>' +
        '<path class="mi-head" pathLength="100" d="' + MI_PATH + '"/></svg>';

    function upgrade(el) {
        if (!el || el.dataset.mi) return;
        el.dataset.mi = '1';
        el.innerHTML = MI_SVG;
        // Garante o pathLength mesmo se o parser de innerHTML não preservar o atributo.
        var head = el.querySelector('.mi-head');
        if (head) head.setAttribute('pathLength', '100');
    }
    function scan(node) {
        if (node.nodeType !== 1) return;
        if (node.classList && node.classList.contains('amicro-loader')) upgrade(node);
        if (node.querySelectorAll) node.querySelectorAll('.amicro-loader').forEach(upgrade);
    }

    scan(document.documentElement);
    document.addEventListener('DOMContentLoaded', function () { scan(document.documentElement); });
    new MutationObserver(function (muts) {
        for (var i = 0; i < muts.length; i++) {
            var added = muts[i].addedNodes;
            for (var j = 0; j < added.length; j++) scan(added[j]);
        }
    }).observe(document.documentElement, { childList: true, subtree: true });
})();

// === SESSÃO EXPIRADA — interceptação global de 401 ===
// O cookie de sessão (JWT) vale 12h, mas o "estou logado" do front vem do
// localStorage, que não expira. Quando o cookie some, todo /api passa a
// responder 401 e os loaders engoliam o erro em silêncio — a interface ficava
// "logada" e sem dados, e só deslogar/logar resolvia. Aqui a gente detecta
// qualquer 401 vindo de uma rota /api e reabre a tela de login.
(function () {
    const _origFetch = window.fetch.bind(window);

    function reqUrl(input) {
        try {
            const raw = typeof input === 'string' ? input : (input && input.url) || '';
            if (!raw) return null;
            return new URL(raw, window.location.origin);
        } catch (e) { return null; }
    }
    function isApiUrl(input) {
        const u = reqUrl(input);
        return !!u && u.origin === window.location.origin && u.pathname.startsWith('/api/');
    }
    function isAuthEndpoint(input) {
        const u = reqUrl(input);
        // change-password responde 401 quando a senha ATUAL digitada está errada — não é sessão vencida.
        return !!u && /^\/api\/(login|logout|change-password)\b/.test(u.pathname);
    }

    window.handleSessionExpired = function () {
        if (window.__authExpiredShown) return;
        window.__authExpiredShown = true;

        // Para todo polling de fundo pra não martelar o servidor com 401 em loop.
        ['kanbanSyncInterval', 'heartbeatInterval', 'dashPollingInterval',
         'chatPollingInterval', 'globalChatCheckInterval', 'notifPollInterval', 'waWindowBadgeInterval'
        ].forEach(k => { if (window[k]) { clearInterval(window[k]); window[k] = null; } });
        if (window._kanbanSSE) { try { window._kanbanSSE.close(); } catch (e) {} window._kanbanSSE = null; }

        localStorage.removeItem('crm_user');
        try { loggedUser = null; } catch (e) {}

        const overlay = document.getElementById('login-overlay');
        if (!overlay) {
            // Páginas auxiliares (agenda.html etc.) não têm o overlay: volta pro index.
            const p = window.location.pathname;
            if (!p.endsWith('index.html') && p !== '/' && p !== '') window.location.href = 'index.html';
            return;
        }
        overlay.classList.add('active');
        const fields = document.getElementById('login-fields');
        const force = document.getElementById('force-change-fields');
        if (fields) fields.style.display = 'flex';
        if (force) force.style.display = 'none';
        const badge = document.getElementById('login-error-badge');
        const badgeText = document.getElementById('login-error-text');
        if (badge && badgeText) {
            badgeText.textContent = 'Sua sessão expirou. Entre novamente.';
            badge.style.display = 'flex';
        }
    };

    window.fetch = async function (input, init) {
        const res = await _origFetch(input, init);
        if (res.status === 401 && isApiUrl(input) && !isAuthEndpoint(input)) {
            window.handleSessionExpired();
        } else if (res.status === 403 && isApiUrl(input) && !isAuthEndpoint(input)) {
            // Senha do primeiro acesso ainda não trocada: o servidor só libera a troca.
            res.clone().json().then(j => { if (j && j.code === 'TROCAR_SENHA') window.handleSessionExpired(); }).catch(() => {});
        }
        return res;
    };
})();

// === DADOS DO KANBAN (LOCAL) ===
let leads = [];
let loggedUser = JSON.parse(localStorage.getItem('crm_user'));
// Declarados logo no topo (usados em renderBoard/resolveDisplayName, chamados
// bem antes de onde esse bloco costumava ficar) pra nunca cair em Temporal
// Dead Zone se algo disparar um render mais cedo do que o esperado.
let displayNamesMap = {};
let avatarMap = {};

// Escapa texto antes de inserir em innerHTML — usado em qualquer campo que pode
// vir de fora (nome/origem de lead criado via webhook do WhatsApp, nome de paciente etc.)
function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function parseSqlDate(dateStr) {
    if (!dateStr) return null;
    let isoStr = dateStr.replace(' ', 'T');
    // Sem marcador de fuso? Trata como UTC. (O guard antigo checava !includes('-'),
    // mas os hifens da própria data faziam ele nunca adicionar o Z.)
    if (!/[zZ]$|[+-]\d{2}:?\d{2}$/.test(isoStr)) {
        isoStr += 'Z';
    }
    const d = new Date(isoStr);
    if (!isNaN(d.getTime())) return d;
    const parts = dateStr.split(/[- :]/);
    if (parts.length >= 3) {
        const year = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10) - 1;
        const day = parseInt(parts[2], 10);
        const hour = parts[3] ? parseInt(parts[3], 10) : 0;
        const minute = parts[4] ? parseInt(parts[4], 10) : 0;
        const second = parts[5] ? parseInt(parts[5], 10) : 0;
        return new Date(Date.UTC(year, month, day, hour, minute, second));
    }
    return null;
}

// Listas de Opções do Amigo App
let apiOptions = { places: [], doctors: [], events: [] };

// ── Agenda: profissionais (colunas) ─────────────────────────────────
// A API só devolve como coluna quem tem agendamento no dia (ou o que veio em
// /doctors, que às vezes vem incompleto). Guardamos a união de todo profissional
// já visto — em qualquer dia ou nas opções — pra que as colunas fiquem estáveis
// e o filtro liste todo mundo, mesmo sem agendamento no dia aberto.
// "Horário" é o rótulo da coluna de horas — nunca um profissional. Já entrou
// como coluna-fantasma no localStorage por um bug antigo; filtramos aqui e
// reescrevemos a lista, pra se auto-corrigir.
function isAgendaPhantomDoctor(name) {
    return /^\s*hor[áa]rio\s*$/i.test(String(name || ''));
}
let agendaKnownDoctors = new Map();
try {
    let _dirty = false;
    JSON.parse(localStorage.getItem('agendaKnownDoctors') || '[]')
        .forEach(d => {
            if (!d || d.id == null) return;
            if (isAgendaPhantomDoctor(d.name)) { _dirty = true; return; }
            agendaKnownDoctors.set(String(d.id), { id: d.id, name: d.name || 'Sem nome' });
        });
    if (_dirty) localStorage.setItem('agendaKnownDoctors', JSON.stringify([...agendaKnownDoctors.values()]));
} catch (e) {}

// IDs de profissionais ocultados no filtro da agenda.
let agendaHiddenProfs = new Set();
try {
    JSON.parse(localStorage.getItem('agendaHiddenProfs') || '[]').forEach(id => agendaHiddenProfs.add(String(id)));
} catch (e) {}

let _agendaOptionsKicked = false;

function agendaRememberDoctors(list) {
    let changed = false;
    (list || []).forEach(d => {
        if (!d || d.id == null || d.id === 0) return;
        if (isAgendaPhantomDoctor(d.name)) return;
        const key = String(d.id);
        const prev = agendaKnownDoctors.get(key);
        if (!prev || (d.name && d.name !== prev.name)) {
            agendaKnownDoctors.set(key, { id: d.id, name: d.name || (prev && prev.name) || 'Sem nome' });
            changed = true;
        }
    });
    if (changed) {
        try { localStorage.setItem('agendaKnownDoctors', JSON.stringify([...agendaKnownDoctors.values()])); } catch (e) {}
    }
}

function agendaPersistHidden() {
    try { localStorage.setItem('agendaHiddenProfs', JSON.stringify([...agendaHiddenProfs])); } catch (e) {}
}

function toggleAgendaProf(id, show) {
    const key = String(id);
    if (show) agendaHiddenProfs.delete(key);
    else agendaHiddenProfs.add(key);
    agendaPersistHidden();
    renderAgendaGrid();
}

function agendaProfSetAll(show) {
    if (show) {
        agendaHiddenProfs.clear();
    } else {
        agendaHiddenProfs = new Set([...agendaKnownDoctors.keys()]);
    }
    agendaPersistHidden();
    renderAgendaGrid();
}

// Cria (uma vez) o botão + painel do filtro de profissionais na barra da agenda.
function ensureAgendaProfFilterUI() {
    if (document.getElementById('agenda-prof-filter')) return;
    const bar = document.querySelector('#view-agenda .agenda-actions') || document.querySelector('#view-agenda .agenda-filters');
    if (!bar) return;

    const wrap = document.createElement('div');
    wrap.id = 'agenda-prof-filter';
    wrap.className = 'agenda-prof-filter';
    wrap.innerHTML = `
        <button type="button" class="btn-secondary agenda-prof-btn" onclick="toggleAgendaProfPanel(event)">
            <i class="fa-solid fa-user-doctor"></i>
            <span>Profissionais</span>
            <span class="agenda-prof-count" id="agenda-prof-count"></span>
            <i class="fa-solid fa-chevron-down" style="font-size: 0.7rem;"></i>
        </button>
        <div class="agenda-prof-panel" id="agenda-prof-panel" style="display: none;">
            <div class="agenda-prof-panel-actions">
                <button type="button" onclick="agendaProfSetAll(true)">Marcar todos</button>
                <button type="button" onclick="agendaProfSetAll(false)">Limpar</button>
            </div>
            <div class="agenda-prof-list" id="agenda-prof-list"></div>
        </div>`;
    bar.appendChild(wrap);

    document.addEventListener('click', (e) => {
        if (!wrap.contains(e.target)) {
            const p = document.getElementById('agenda-prof-panel');
            if (p) p.style.display = 'none';
        }
    });
}

function toggleAgendaProfPanel(ev) {
    if (ev) ev.stopPropagation();
    const p = document.getElementById('agenda-prof-panel');
    if (p) p.style.display = p.style.display === 'none' ? 'block' : 'none';
}

// Popula a lista de checkboxes do filtro a partir de agendaKnownDoctors.
function renderAgendaProfFilter(allDoctors) {
    ensureAgendaProfFilterUI();
    const list = document.getElementById('agenda-prof-list');
    const countEl = document.getElementById('agenda-prof-count');
    if (!list) return;

    const ordered = [...allDoctors].sort((a, b) => a.name.localeCompare(b.name));
    list.innerHTML = ordered.map(d => {
        const key = String(d.id);
        const checked = !agendaHiddenProfs.has(key) ? 'checked' : '';
        return `<label class="agenda-prof-item">
            <input type="checkbox" ${checked} onchange="toggleAgendaProf('${key.replace(/'/g, "\\'")}', this.checked)">
            <span>${escapeHtml(d.name)}</span>
        </label>`;
    }).join('') || '<div class="agenda-prof-empty">Nenhum profissional carregado ainda.</div>';

    const total = ordered.length;
    const visiveis = ordered.filter(d => !agendaHiddenProfs.has(String(d.id))).length;
    if (countEl) {
        if (total && visiveis < total) {
            countEl.textContent = `${visiveis}/${total}`;
            countEl.style.display = '';
        } else {
            countEl.textContent = '';
            countEl.style.display = 'none';
        }
    }
}

function initApp() {
    initTheme();
    if (loggedUser) {
        const overlay = document.getElementById('login-overlay');
            if(overlay) overlay.classList.remove('active');
        
        // Etiquetas precisam estar carregadas antes do primeiro renderBoard() pra não
        // desenhar os cards sem badge na primeira renderização.
        if (typeof loadAvailableTags === 'function') {
            loadAvailableTags().then(() => fetchLeadsFromServer());
        } else {
            fetchPipelines();
            fetchLeadsFromServer(); // Busca na nuvem e renderiza todos os leads compartilhados
        }
        fetchApiOptions();
        startNotificationPolling();
        loadAudiences();
        loadAdCatalog();

        // SSE para sincronização instantânea; polling só como rede de segurança
        // (SSE cobre o tempo real, então esse intervalo pode ser bem largo — é
        // só pra cobrir alguma desconexão de SSE não percebida).
        initKanbanSSE();
        if (!window.kanbanSyncInterval) {
            window.kanbanSyncInterval = setInterval(() => {
                if (loggedUser && !(window.crmUsuarioOcioso && window.crmUsuarioOcioso())) fetchLeadsFromServer(true);
            }, 90000);
        }
        // Só re-renderiza a lista de conversas em memória (sem bater no servidor)
        // pra o selo "faltam Xh pra fechar a janela de 24h" ir contando sozinho.
        if (!window.waWindowBadgeInterval) {
            window.waWindowBadgeInterval = setInterval(() => {
                if (loggedUser && typeof reapplyChatFilters === 'function' && document.getElementById('chat-contacts-list')) reapplyChatFilters();
            }, 60000);
        }

        if (loggedUser.role === 'admin' || loggedUser.username === 'admin') {
            const btnGestao = document.getElementById('flyout-gestao-acessos');
            if (btnGestao) {
                btnGestao.style.display = 'flex';
            }
            const btnPersonalizacao = document.getElementById('flyout-personalizacao');
            if (btnPersonalizacao) btnPersonalizacao.style.display = 'flex';
            const btnAiAgent = document.getElementById('sb-tool-ai-agent');
            if (btnAiAgent) {
                btnAiAgent.style.display = 'flex';
            }
        }

        updateHeaderProfileUI();
        loadDisplayNamesMap();
        loadUnidades();
        startHeartbeat();

        // Continuação da busca global de paciente: se veio de outra página (ex: Histórico)
        // pedindo pra abrir uma conversa específica, abre assim que o chat estiver disponível.
        const deepLinkParams = new URLSearchParams(window.location.search);
        const openChatPhone = deepLinkParams.get('open_chat');
        if (openChatPhone && typeof openChat === 'function') {
            const openChatName = deepLinkParams.get('open_name') || '';
            switchTab('chat');
            openChat(openChatPhone, openChatName);
            const cleanUrl = window.location.pathname;
            window.history.replaceState({}, document.title, cleanUrl);
        }
        // Veio de outra página (ex.: Financeiro) clicando num item do menu.
        const gotoTab = deepLinkParams.get('goto');
        if (gotoTab && !openChatPhone && typeof switchTab === 'function') {
            switchTab(gotoTab);
            window.history.replaceState({}, document.title, window.location.pathname);
        } else if (!openChatPhone && typeof switchTab === 'function') {
            // Toda abertura do app começa pela página do dia.
            switchTab('hoje');
        }
    } else {
        const overlay = document.getElementById('login-overlay');
        if (overlay) {
            overlay.classList.add('active');
        } else {
            const currentPath = window.location.pathname;
            if (!currentPath.includes('index.html') && currentPath !== '/' && currentPath !== '') {
                window.location.href = 'index.html';
            }
        }
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
} else {
    initApp();
}

// PWA: registra o Service Worker (instalabilidade + fallback offline do app
// shell). Falha em silêncio se o navegador não suportar — não é crítico.
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js')
            .then((reg) => { window._swRegistration = reg; })
            .catch((e) => console.warn('SW não registrado:', e));
    });
    // Clique numa notificação nativa com o CRM já aberto: o sw.js manda o
    // telefone do lead e a conversa abre aqui.
    navigator.serviceWorker.addEventListener('message', (e) => {
        if (e.data && e.data.type === 'open-chat' && e.data.phone) notifOpenChat(e.data.phone);
    });
}

// === WEB PUSH: notificação nativa do Windows/Android para leads quentes e
// avisos gerais do CRM (mesma tabela crm_notifications que já alimenta o
// sininho — isso só "espelha" pro sistema operacional). ===
function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = atob(base64);
    return Uint8Array.from([...rawData].map((c) => c.charCodeAt(0)));
}

async function enableWebPush() {
    try {
        if (!('serviceWorker' in navigator) || !('PushManager' in window)) return false;
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') return false;

        const reg = window._swRegistration || await navigator.serviceWorker.ready;
        const keyRes = await fetch('/api/push/vapid-public-key');
        const { publicKey } = await keyRes.json();
        if (!publicKey) { console.warn('Push: VAPID_PUBLIC_KEY não configurada no servidor.'); return false; }

        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
            sub = await reg.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(publicKey)
            });
        }
        const subRes = await fetch('/api/push/subscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ subscription: sub })
        });
        // Antes não conferia: o aparelho "ativava" mesmo com o servidor recusando a inscrição.
        if (!subRes.ok) { console.warn('Push: servidor recusou a inscrição', subRes.status); return false; }
        localStorage.setItem('crm_push_enabled', '1');
        return true;
    } catch (e) {
        console.warn('Não foi possível ativar notificações:', e);
        return false;
    }
}

// Oferece 1x por navegador (não fica insistindo a cada login). Se a pessoa já
// tinha aceitado antes (permission === 'granted'), reinscreve em silêncio —
// cobre o caso de trocar de PC/navegador ou limpar o Service Worker.
async function maybeOfferWebPush() {
    if (!('Notification' in window) || !('serviceWorker' in navigator)) return;
    if (Notification.permission === 'granted') { enableWebPush(); return; }
    if (Notification.permission === 'denied') return;
    if (localStorage.getItem('crm_push_prompt_dismissed') === '1') return;

    const ok = await customConfirm(
        'Quer receber um aviso do Windows/navegador sempre que um lead <b>mandar mensagem</b>, ficar quente ou tiver uma notificação importante — mesmo com o CRM em segundo plano?',
        'Ativar notificações'
    );
    localStorage.setItem('crm_push_prompt_dismissed', '1');
    if (ok) enableWebPush();
}

// Botão "Avisos neste aparelho" no painel de notificações — o convite acima
// só aparece 1x, então quem fechou ou trocou de aparelho ativa por aqui.
async function openPushDeviceSettings() {
    const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const instalado = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
        await customAlert(isIOS && !instalado
            ? 'No iPhone, os avisos só funcionam com o CRM instalado: toque em <b>Compartilhar</b> → <b>Adicionar à Tela de Início</b>, abra o CRM pelo ícone e ative por aqui.'
            : 'Este navegador não suporta avisos. Use o Chrome ou o Edge.', 'Avisos neste aparelho');
        return;
    }
    if (Notification.permission === 'denied') {
        await customAlert('Os avisos estão bloqueados para este site. Clique no cadeado ao lado do endereço, em <b>Notificações</b> escolha <b>Permitir</b> e recarregue a página.', 'Avisos neste aparelho');
        return;
    }
    const ok = await enableWebPush();
    if (!ok) {
        let semChave = false;
        try { semChave = !(await (await fetch('/api/push/vapid-public-key')).json()).publicKey; } catch (e) {}
        await customAlert(semChave
            ? 'O servidor está sem as chaves de aviso (<b>VAPID_PUBLIC_KEY</b> e <b>VAPID_PRIVATE_KEY</b> na Vercel). Sem elas nenhum aparelho recebe aviso.'
            : (Notification.permission !== 'granted'
                ? 'Para ativar, permita as notificações quando o navegador perguntar.'
                : 'Não foi possível registrar este aparelho agora. Tente de novo em instantes.'), 'Avisos neste aparelho');
        return;
    }

    // Manda um aviso de teste na hora e mostra o resultado real.
    let teste = null;
    try { teste = await (await fetch('/api/push/test', { method: 'POST' })).json(); } catch (e) {}
    const motivo = teste && teste.motivo;
    await customAlert(teste && teste.ok
        ? 'Pronto! Enviamos um <b>aviso de teste</b> agora. Se ele não aparecer em alguns segundos, confira:<br>• Windows: <b>Configurações → Sistema → Notificações</b>, com o Chrome/Edge permitido e o <b>Não incomodar</b> desligado.<br>• O navegador precisa estar aberto (pode ficar minimizado).<br><br>Daqui pra frente avisa quando um lead mandar mensagem. Leads com responsável avisam só o responsável; conversas que a IA está atendendo não avisam.'
        : motivo === 'sem_vapid'
            ? 'O servidor está sem as chaves de aviso (<b>VAPID_PUBLIC_KEY</b> e <b>VAPID_PRIVATE_KEY</b> na Vercel). Sem elas nenhum aparelho recebe aviso.'
            : `O aparelho foi registrado, mas o teste não saiu${teste && teste.falhas && teste.falhas.length ? ` (${escapeHtml(teste.falhas[0])})` : ''}. Tente desativar e ativar as notificações do site de novo.`,
        'Avisos neste aparelho');
}

// Chuva de confete comemorando um agendamento novo. Canvas próprio, sem
// biblioteca externa, some sozinho ao fim da animação.
function celebrateAgendamento() {
    try {

        const canvas = document.createElement('canvas');
        canvas.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100vh;pointer-events:none;z-index:99999999;';
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
        document.body.appendChild(canvas);
        const ctx = canvas.getContext('2d');

        const colors = ['#10b981', '#34d399', '#2dd4bf', '#fbbf24', '#60a5fa', '#f87171'];
        const gravity = 0.22;
        const dragFactor = 0.0025;
        const particleCount = 160;
        const particles = [];

        for (let i = 0; i < particleCount; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = 6 + Math.random() * 10;
            particles.push({
                x: canvas.width / 2 + (Math.random() - 0.5) * 140,
                y: canvas.height * 0.35,
                vx: Math.cos(angle) * speed * (0.4 + Math.random() * 0.6),
                vy: Math.sin(angle) * speed - 6,
                size: 5 + Math.random() * 5,
                color: colors[Math.floor(Math.random() * colors.length)],
                rotation: Math.random() * 360,
                spin: (Math.random() - 0.5) * 16,
                shape: Math.random() < 0.5 ? 'rect' : 'circle',
                opacity: 1
            });
        }

        const start = performance.now();
        const duration = 2600;
        const fadeStart = duration * 0.6;

        function frame(now) {
            const elapsed = now - start;
            ctx.clearRect(0, 0, canvas.width, canvas.height);

            particles.forEach(p => {
                p.vy += gravity;
                p.vx *= (1 - dragFactor);
                p.x += p.vx;
                p.y += p.vy;
                p.rotation += p.spin;
                if (elapsed > fadeStart) {
                    p.opacity = Math.max(0, 1 - (elapsed - fadeStart) / (duration - fadeStart));
                }

                ctx.save();
                ctx.translate(p.x, p.y);
                ctx.rotate(p.rotation * Math.PI / 180);
                ctx.globalAlpha = p.opacity;
                ctx.fillStyle = p.color;
                if (p.shape === 'rect') {
                    ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.6);
                } else {
                    ctx.beginPath();
                    ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
                    ctx.fill();
                }
                ctx.restore();
            });

            if (elapsed < duration) {
                requestAnimationFrame(frame);
            } else {
                canvas.remove();
            }
        }
        requestAnimationFrame(frame);
    } catch (e) {
        console.error('Erro ao exibir confete:', e);
    }
}

function toggleTheme() {
    const currentTheme = document.body.getAttribute('data-theme');
    const newTheme = currentTheme === 'light' ? 'dark' : 'light';
    
    document.body.setAttribute('data-theme', newTheme);
    localStorage.setItem('crm_theme', newTheme);
    
    const icon = document.querySelector('#theme-toggle i');
    if (icon) {
        if (newTheme === 'light') {
            icon.classList.remove('fa-moon');
            icon.classList.add('fa-sun');
        } else {
            icon.classList.remove('fa-sun');
            icon.classList.add('fa-moon');
        }
    }

    // Os gráficos do dashboard leem as cores do tema no momento em que são
    // criados — sem isso, ficam com a paleta do tema anterior até um reload.
    if (document.getElementById('view-dashboard')?.style.display !== 'none' && typeof renderDashboard === 'function') {
        renderDashboard();
    }
}
// === KANBAN SSE — sincronização em tempo real ===
function initKanbanSSE() {
    if (window._kanbanSSE) return;
    const es = new EventSource('/api/kanban/events');
    window._kanbanSSE = es;
    let conectou = false;
    es.onopen = () => { conectou = true; };

    es.onmessage = (e) => {
        try {
            const { action, leadId, phone, preview, msg_ts, biz, dir } = JSON.parse(e.data);
            if (loggedUser && ['created', 'updated', 'deleted'].includes(action)) {
                fetchLeadsFromServer(true);
            }
            // Alguém criou/editou/excluiu um funil — recarrega etapas pra todo mundo.
            if (loggedUser && action === 'pipelines') {
                fetchPipelines();
            }
            // Alguém entrou/saiu de uma conversa — atualiza os avatares nos cards do chat na hora.
            if (action === 'presence' && typeof refreshChatPresence === 'function') {
                refreshChatPresence();
            }
            // Mensagem nova no WhatsApp — chega na hora por SSE (sobrevive à aba em
            // segundo plano, ao contrário do polling, que fica pausado nesse caso).
            if (action === 'wa_message') {
                const jaAberta = window.currentActiveChat && typeof isSamePhone === 'function'
                    && phone && isConversaAberta(phone, biz);
                // Remenda a lista LOCALMENTE (topo, prévia, não-lidas) — sem refazer a
                // consulta cara. A reconciliação com o servidor vem no poll de 90s.
                if (typeof patchChatListFromSSE === 'function') {
                    try { patchChatListFromSSE({ phone, preview, ts: msg_ts, leadId, biz, dir }); } catch (_) {}
                }
                if (!jaAberta && dir !== 'out' && typeof playNotificationSound === 'function') {
                    try { playNotificationSound(); } catch (_) {}
                }
                // Se a conversa está aberta na tela, atualiza ela também (barato: filtra por telefone).
                if (jaAberta && typeof openChat === 'function') {
                    openChat(window.currentActiveChat.phone, window.currentActiveChat.name, true);
                }
            }
        } catch (_) {}
    };

    // Caiu depois de conectar: reconecta rápido. Nem chegou a abrir (na Vercel o
    // servidor responde 204 de propósito): tenta de novo só daqui a 5 min, pra não
    // virar uma chamada à API a cada 10s por aba.
    es.onerror = () => {
        es.close();
        window._kanbanSSE = null;
        setTimeout(initKanbanSSE, conectou ? 10000 : 5 * 60 * 1000);
    };
}

// === CONEXÃO COM O BANCO DE DADOS ===
// ETag da última lista recebida. Na sincronização de fundo (silent) o servidor
// responde 304 quando nada mudou — evita baixar ~4 MB a cada 90s por aba.
let leadsEtag = null;

async function fetchLeadsFromServer(silent = false) {
    try {
        // Kanban 100% compartilhado e sincronizado entre todos os atendentes
        const res = await fetch('/api/leads', {
            cache: 'no-store',
            headers: silent && leadsEtag ? { 'If-None-Match': leadsEtag } : {}
        });
        if (res.status === 304) return;
        const rows = await res.json();
        leadsEtag = res.headers.get('ETag');
        const newLeads = (rows || []).map(r => {
            const column = r.column_id || 'col-entrada';
            // Mantém a coluna local se esse lead tem um PUT de mudança de coluna ainda em
            // andamento — essa resposta do GET pode ter sido disparada antes do drag-and-drop
            // e chegar depois, com dado desatualizado.
            const pending = pendingColumnUpdates[r.id];
            return { ...r, column: pending !== undefined ? pending : column };
        });

        if (silent && JSON.stringify(leads) === JSON.stringify(newLeads)) {
            return;
        }

        leads = newLeads;
        renderBoard();
        if (typeof renderHotLeadsBadge === 'function') renderHotLeadsBadge();
        if (typeof syncChatNamesFromLeads === 'function') syncChatNamesFromLeads();
    } catch (e) {
        if (!silent) {
            console.error('Erro ao buscar leads:', e);
            renderBoard();
        }
    }
}

async function saveLeadToServer(lead) {
    try {
        // Renomear column para column_id e incluir owner_id
        const payload = { ...lead, column_id: lead.column, owner_id: loggedUser ? loggedUser.username : null };
        const res = await fetch('/api/leads', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (json.error) console.error(json.error);

        // O servidor recusa duplicar lead pro mesmo telefone e devolve o id do lead já
        // existente — adota esse id localmente pra não ficar com um card "órfão" (PUTs
        // indo pra um id que não existe de fato no banco).
        if (json.duplicate && json.id && json.id !== lead.id) {
            lead.id = json.id;
            if (typeof renderBoard === 'function') renderBoard();
        }
    } catch (e) {
        console.error('Erro ao salvar lead no servidor', e);
    }
}

// Colunas com PUT em andamento — o polling do Kanban (a cada 5s) busca o board
// inteiro do servidor e substitui o array "leads" local. Sem essa proteção, uma
// requisição de polling que já estava em voo antes do drag-and-drop podia responder
// logo depois com a coluna antiga e "devolver" o card pro lugar de onde ele saiu.
const pendingColumnUpdates = {};

async function updateLeadColumnOnServer(id, column) {
    pendingColumnUpdates[id] = column;
    try {
        const res = await fetch(`/api/leads/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ column_id: column })
        });
        const json = await res.json();
        if (json.error) console.error(json.error);
    } catch (e) {
        console.error('Erro ao mover lead no servidor', e);
    } finally {
        // Só libera se ninguém arrastou o mesmo card de novo enquanto esse PUT rodava.
        if (pendingColumnUpdates[id] === column) delete pendingColumnUpdates[id];
    }
}

async function fetchApiOptions() {
    try {
        const unidadeId = typeof getSelectedUnidadeId === 'function' ? getSelectedUnidadeId() : '';
        const response = await fetch(`/api/options${unidadeId ? `?unidade_id=${encodeURIComponent(unidadeId)}` : ''}`);
        if(response.ok) {
            apiOptions = await response.json();
            populateSelects();
            if (typeof renderAgendaGrid === 'function') {
                renderAgendaGrid();
            }
        }
    } catch(e) {
        console.error("Erro ao buscar opções da API", e);
    }
}

function populateSelects() {
    const placeSelect = document.getElementById('ag-place');
    const userSelect = document.getElementById('ag-user');
    
    if(!placeSelect) return;
    
    placeSelect.innerHTML = '<option value="">Selecione...</option>' + 
        apiOptions.places.map(p => `<option value="${p.id}">${p.name}</option>`).join('');
        
    userSelect.innerHTML = '<option value="">Selecione...</option>' + 
        apiOptions.doctors.map(d => `<option value="${d.id}">${d.name}</option>`).join('');
        
    // Configurando Dropdown Pesquisável para Procedimentos
    const eventSearch = document.getElementById('ag-event-search');
    const eventDropdown = document.getElementById('ag-event-dropdown');
    const eventHidden = document.getElementById('ag-event');
    
    if (eventSearch && eventDropdown) {
        eventDropdown.innerHTML = apiOptions.events.map(e => 
            `<div class="ag-dropdown-item" data-id="${e.id}" data-name="${e.name}">${e.name}</div>`
        ).join('');
        
        eventSearch.addEventListener('focus', () => {
            eventDropdown.style.display = 'block';
            eventSearch.select();
        });
        
        eventSearch.addEventListener('input', (e) => {
            const term = e.target.value.toLowerCase();
            eventDropdown.style.display = 'block';
            eventDropdown.querySelectorAll('.ag-dropdown-item').forEach(item => {
                const name = item.dataset.name.toLowerCase();
                item.style.display = name.includes(term) ? 'block' : 'none';
            });
        });
        
        document.addEventListener('click', (e) => {
            if (!eventSearch.contains(e.target) && !eventDropdown.contains(e.target)) {
                eventDropdown.style.display = 'none';
            }
        });
        
        eventDropdown.addEventListener('click', (e) => {
            if (e.target.classList.contains('ag-dropdown-item')) {
                eventHidden.value = e.target.dataset.id;
                eventSearch.value = e.target.dataset.name;
                eventDropdown.style.display = 'none';
            }
        });
    }

    // Configurando Dropdown Pesquisável para Procedimento de Interesse (Orçamento) —
    // mesmo padrão visual/comportamento do dropdown de procedimento da Agenda, em vez do
    // <datalist> nativo (que o navegador desenha sozinho, sem herdar o estilo do sistema).
    const orcSearch = document.getElementById('orc-procedimento');
    const orcDropdown = document.getElementById('orc-procedimento-dropdown');

    if (orcSearch && orcDropdown) {
        orcDropdown.innerHTML = apiOptions.events.map(e =>
            `<div class="ag-dropdown-item" data-name="${e.name}">${e.name}</div>`
        ).join('');

        orcSearch.addEventListener('focus', () => {
            orcDropdown.style.display = 'block';
        });

        orcSearch.addEventListener('input', (e) => {
            const term = e.target.value.toLowerCase();
            orcDropdown.style.display = 'block';
            orcDropdown.querySelectorAll('.ag-dropdown-item').forEach(item => {
                const name = item.dataset.name.toLowerCase();
                item.style.display = name.includes(term) ? 'block' : 'none';
            });
        });

        document.addEventListener('click', (e) => {
            if (!orcSearch.contains(e.target) && !orcDropdown.contains(e.target)) {
                orcDropdown.style.display = 'none';
            }
        });

        orcDropdown.addEventListener('click', (e) => {
            if (e.target.classList.contains('ag-dropdown-item')) {
                orcSearch.value = e.target.dataset.name;
                orcDropdown.style.display = 'none';
            }
        });
    }
}

// === RENDERIZAÇÃO DO KANBAN ===
// === PERÍODO DO KANBAN (um calendário só + "Este mês") ===
function kfYmd(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function kfBr(ymd) { const [a, m, d] = String(ymd).split('-'); return `${d}/${m}/${a}`; }

function kfDefinirPeriodo(ini, fim) {
    const a = document.getElementById('filter-date-start');
    const b = document.getElementById('filter-date-end');
    if (a) a.value = ini || '';
    if (b) b.value = fim || '';
    if (!ini && !fim && window._kfPeriodoDp) window._kfPeriodoDp.clear({ silent: true });
    renderBoard();
}

function kfEsteMes() {
    const h = new Date();
    kfDefinirPeriodo(kfYmd(new Date(h.getFullYear(), h.getMonth(), 1)), kfYmd(new Date(h.getFullYear(), h.getMonth() + 1, 0)));
}

function kfAbrirPeriodo(inputEl) {
    if (window._kfPeriodoDp) { kfSincronizarCalendario(); window._kfPeriodoDp.show(); return; }
    if (typeof AirDatepicker === 'undefined') return;
    window._kfPeriodoDp = new AirDatepicker(inputEl, {
        locale: typeof airDatepickerLocalePt !== 'undefined' ? airDatepickerLocalePt : undefined,
        dateFormat: 'dd/MM/yyyy',
        range: true,
        multipleDatesSeparator: ' – ',
        autoClose: true,
        onSelect({ date }) {
            if (Array.isArray(date) && date.length === 2) {
                const x = date[0] <= date[1] ? date[0] : date[1];
                const y = date[0] <= date[1] ? date[1] : date[0];
                kfDefinirPeriodo(kfYmd(x), kfYmd(y));
            }
        }
    });
    kfSincronizarCalendario();
    window._kfPeriodoDp.show();
}

// O calendário abre no período que está valendo (ex.: depois do "Este mês").
function kfSincronizarCalendario() {
    const dp = window._kfPeriodoDp;
    if (!dp) return;
    const ini = document.getElementById('filter-date-start')?.value;
    const fim = document.getElementById('filter-date-end')?.value;
    dp.clear({ silent: true });
    if (ini && fim) {
        dp.selectDate([new Date(ini + 'T12:00:00'), new Date(fim + 'T12:00:00')], { silent: true });
        dp.setViewDate(new Date(ini + 'T12:00:00'));
    } else {
        dp.setViewDate(new Date());
    }
}

// Mostra o período escolhido no campo e acende "Este mês" quando é o mês atual.
function kfMostrarPeriodo() {
    const ini = document.getElementById('filter-date-start')?.value || '';
    const fim = document.getElementById('filter-date-end')?.value || '';
    const campo = document.getElementById('kf-periodo');
    if (campo) campo.value = ini && fim ? `${kfBr(ini)} – ${kfBr(fim)}` : ini ? `desde ${kfBr(ini)}` : fim ? `até ${kfBr(fim)}` : '';
    // A pílula acompanha o texto: "Tudo" fica curto, o intervalo de datas cabe inteiro.
    if (campo) campo.style.width = `${Math.max(4, (campo.value || '').length) + 1}ch`;
    document.getElementById('kf-periodo-wrap')?.classList.toggle('is-active', !!(ini || fim));
    const limpar = document.getElementById('kf-periodo-limpar');
    if (limpar) limpar.hidden = !(ini || fim);
    const h = new Date();
    const esteMes = ini === kfYmd(new Date(h.getFullYear(), h.getMonth(), 1)) && fim === kfYmd(new Date(h.getFullYear(), h.getMonth() + 1, 0));
    document.getElementById('kf-este-mes')?.classList.toggle('is-active', esteMes);
}

function clearKanbanFilters() {
    const ids = ['filter-search', 'filter-owner', 'filter-origem', 'filter-temp', 'filter-date-start', 'filter-date-end'];
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    const chk = document.getElementById('filter-has-schedule');
    if (chk) chk.checked = false;
    if (window._kfPeriodoDp) window._kfPeriodoDp.clear({ silent: true });
    if (typeof funilIndicadorLimpar === 'function') funilIndicadorLimpar();
    renderBoard();
}

// Filtros compactos: origem, temperatura e "só agendados" ficam no popover
// "Filtros"; o botão mostra quantos deles estão ligados.
function kfContarFiltros() {
    const n = ['filter-origem', 'filter-temp'].filter(id => document.getElementById(id)?.value).length
        + (document.getElementById('filter-has-schedule')?.checked ? 1 : 0);
    const badge = document.getElementById('kf-mais-count');
    if (badge) { badge.textContent = n; badge.hidden = !n; }
    document.getElementById('kf-mais-btn')?.classList.toggle('is-active', n > 0);
    if (typeof kfSincronizarPilulas === 'function') kfSincronizarPilulas();
}

function kfToggleMais(ev, popId = 'kf-mais-pop', btnId = 'kf-mais-btn') {
    ev?.stopPropagation();
    const pop = document.getElementById(popId);
    const btn = document.getElementById(btnId);
    if (!pop || !btn) return;
    const abrir = pop.hidden;
    pop.hidden = !abrir;
    btn.setAttribute('aria-expanded', String(abrir));
    if (abrir) {
        const fechar = (e) => {
            if (pop.contains(e.target) || btn.contains(e.target)) return;
            pop.hidden = true; btn.setAttribute('aria-expanded', 'false');
            document.removeEventListener('pointerdown', fechar, true);
        };
        document.addEventListener('pointerdown', fechar, true);
    }
}

// === PÚBLICOS SALVOS (recortes de leads por filtro, reaproveitados na campanha) ===
let cachedAudiences = [];

async function loadAudiences() {
    try {
        const res = await fetch('/api/audiences');
        const json = await res.json();
        cachedAudiences = json.data || [];
    } catch (e) {
        console.error('Erro ao carregar públicos salvos:', e);
    }
    populateKanbanAudienceSelect();
    populateCampaignAudienceOptions();
    populateContatosAudienceSelect();
}

function populateKanbanAudienceSelect() {
    const sel = document.getElementById('kanban-audience-select');
    if (!sel) return;
    const current = sel.value;
    sel.innerHTML = '<option value="">🎯 Públicos Salvos</option>' +
        cachedAudiences.map(a => `<option value="${a.id}">${escapeHtml(a.name)}</option>`).join('');
    if (cachedAudiences.some(a => a.id === current)) sel.value = current;
}

function populateCampaignAudienceOptions() {
    const optgroup = document.getElementById('campaign-audience-optgroup');
    if (!optgroup) return;
    const targetSelect = document.getElementById('campaign-target');
    const current = targetSelect ? targetSelect.value : '';

    if (cachedAudiences.length === 0) {
        optgroup.style.display = 'none';
        optgroup.innerHTML = '';
        return;
    }
    optgroup.style.display = '';
    optgroup.innerHTML = cachedAudiences.map(a => `<option value="audience:${a.id}">${escapeHtml(a.name)}</option>`).join('');
    if (targetSelect && current) targetSelect.value = current;
}

async function saveCurrentFiltersAsAudience() {
    const name = prompt('Nome do público (ex: "Entrada Ago/2026", "Leads da Carol - período"):');
    if (!name || !name.trim()) return;

    const payload = {
        name: name.trim(),
        owner_id: document.getElementById('filter-owner')?.value || '',
        origem: document.getElementById('filter-origem')?.value || '',
        date_start: document.getElementById('filter-date-start')?.value || '',
        date_end: document.getElementById('filter-date-end')?.value || '',
        has_schedule: document.getElementById('filter-has-schedule')?.checked ? 1 : 0
    };

    if (!payload.owner_id && !payload.origem && !payload.date_start && !payload.date_end && !payload.has_schedule) {
        if (!confirm('Nenhum filtro está ativo agora — esse público vai representar TODOS os leads. Continuar?')) return;
    }

    try {
        const res = await fetch('/api/audiences', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao salvar público');
        if (typeof showToast === 'function') showToast(`Público "${payload.name}" salvo!`, 'success');
        await loadAudiences();
    } catch (e) {
        alert(e.message);
    }
}

function applyAudienceToKanbanFilters(audienceId) {
    if (!audienceId) return;
    const audience = cachedAudiences.find(a => a.id === audienceId);
    if (!audience) return;

    const ownerEl = document.getElementById('filter-owner');
    const origemEl = document.getElementById('filter-origem');
    const dateStartEl = document.getElementById('filter-date-start');
    const dateEndEl = document.getElementById('filter-date-end');
    const scheduleEl = document.getElementById('filter-has-schedule');

    if (ownerEl) ownerEl.value = audience.owner_id || '';
    if (origemEl) origemEl.value = audience.origem || '';
    if (dateStartEl) dateStartEl.value = audience.date_start || '';
    if (dateEndEl) dateEndEl.value = audience.date_end || '';
    if (scheduleEl) scheduleEl.checked = Number(audience.has_schedule) === 1;

    renderBoard();

    const extra = parseAudienceFilters(audience);
    const soNaBase = extra && ['etapa', 'tag', 'campaign', 'last', 'status'].some(k => extra[k]);
    if (soNaBase && typeof showToast === 'function') {
        showToast('Este público tem filtros que o Kanban não mostra (etapa, campanha, etiqueta…). Na Base de Contatos e no disparo ele vale completo.', 'warning', 6000);
    }
}

async function deleteSelectedAudience() {
    const sel = document.getElementById('kanban-audience-select');
    const audienceId = sel ? sel.value : '';
    if (!audienceId) {
        alert('Selecione um público na lista pra apagar.');
        return;
    }
    const audience = cachedAudiences.find(a => a.id === audienceId);
    if (!await customConfirm(`Apagar o público "${audience ? audience.name : ''}"? Isso não afeta os leads, só o filtro salvo.`, 'Apagar Público')) return;

    try {
        const res = await fetch(`/api/audiences/${audienceId}`, { method: 'DELETE' });
        if (!res.ok) throw new Error((await res.json()).error || 'Erro ao apagar público');
        if (typeof showToast === 'function') showToast('Público apagado.', 'success');
        await loadAudiences();
    } catch (e) {
        alert(e.message);
    }
}

// Filtros extras salvos no público pela Base de Contatos (coluna "filters").
function parseAudienceFilters(audience) {
    if (!audience || !audience.filters) return null;
    try {
        const f = typeof audience.filters === 'string' ? JSON.parse(audience.filters) : audience.filters;
        return f && typeof f === 'object' && Object.keys(f).length ? f : null;
    } catch (e) { return null; }
}

// Data UTC do banco ("2026-10-26 12:25:00", sem fuso) -> "YYYY-MM-DD" no fuso local.
function toLocalYmd(raw) {
    if (!raw) return '';
    let s = String(raw).trim().replace(' ', 'T');
    if (!/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) s += 'Z';
    const d = new Date(s);
    if (isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Segmentação da Base de Contatos e dos públicos salvos com ela. Recebe uma
// "linha" { lead, first, last } — na Base vem das mensagens (1º/último contato);
// no público aplicado a leads vem de created_at / last_msg_at.
function segmentRowFromLead(lead) {
    return { lead, first: lead.created_at, last: lead.last_msg_at || lead.created_at };
}
function rowMatchesSegment(row, f) {
    if (!f) return true;
    const lead = row.lead;
    if (f.status === 'sem_lead') return !lead;
    if (!lead && (f.etapa || f.origem || f.owner || f.tag || f.campaign || f.status || f.agendado || f.ultimo || f.texto || f.interesse || f.situacao || f.sem_situacao || f.duvida)) return false;
    if (f.etapa && (lead.column || lead.column_id) !== f.etapa) return false;
    if (f.origem && (lead.origem || '') !== f.origem) return false;
    if (f.owner === '__none' && lead.owner_id) return false;
    if (f.owner && f.owner !== '__none' && lead.owner_id !== f.owner) return false;
    if (f.tag && !parseLeadTags(lead.tags).includes(f.tag)) return false;
    if (f.campaign && !leadMatchesAdSegment(lead, { campaign: f.campaign, adset: f.adset || '', ad: '' })) return false;
    if (f.agendado && (lead.column || lead.column_id) !== 'col-agendado' && !lead.agendamento) return false;
    if (f.status === 'qualificado' && !(lead.qualificado_em || parseLeadTags(lead.tags).includes('ia-qualificado'))) return false;
    if (f.status === 'optout' && Number(lead.campaign_opt_out) !== 1) return false;
    if (f.status === 'optin' && Number(lead.campaign_opt_out) === 1) return false;
    if (f.first_from || f.first_to) {
        const d = toLocalYmd(row.first);
        if (!d || (f.first_from && d < f.first_from) || (f.first_to && d > f.first_to)) return false;
    }
    if (f.last) {
        const d = toLocalYmd(row.last);
        if (!d) return false;
        const dias = Math.floor((Date.now() - new Date(d + 'T12:00:00').getTime()) / 86400000);
        if (f.last === '7' && dias > 7) return false;
        if (f.last === '30' && dias > 30) return false;
        if (f.last === 'gt30' && dias <= 30) return false;
        if (f.last === 'gt90' && dias <= 90) return false;
    }
    // Filtros dos grupos criados pelo Agente de IA (agente-gestor.js usa o mesmo critério).
    if (f.sem_contato_min !== undefined || f.sem_contato_max !== undefined) {
        const t = row.last ? Date.parse(String(row.last).replace(' ', 'T') + (/[Z+]/.test(String(row.last)) ? '' : 'Z')) : NaN;
        if (!t) return false;
        const dias = Math.floor((Date.now() - t) / 86400000);
        if (f.sem_contato_min !== undefined && dias < Number(f.sem_contato_min)) return false;
        if (f.sem_contato_max !== undefined && dias > Number(f.sem_contato_max)) return false;
    }
    if (f.ultimo === 'clinica' && lead.last_msg_direction !== 'out') return false;
    if (f.ultimo === 'paciente' && lead.last_msg_direction !== 'in') return false;
    if (f.texto) {
        const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        if (!norm([lead.nome, lead.notas, lead.orcamento].join(' ')).includes(norm(f.texto))) return false;
    }
    // Perfil lido da conversa pela IA (perfil-lead.js), mesmo critério do agente.
    if (f.interesse) {
        const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        if (!norm(lead.ia_interesse).includes(norm(f.interesse))) return false;
    }
    if (f.situacao && !String(f.situacao).split(',').includes(lead.ia_situacao || '')) return false;
    if (f.sem_situacao && String(f.sem_situacao).split(',').includes(lead.ia_situacao || '')) return false;
    if (f.duvida) {
        let d = [];
        try { d = JSON.parse(lead.ia_duvidas || '[]'); } catch (e) { d = []; }
        if (!Array.isArray(d) || !d.includes(f.duvida)) return false;
    }
    return true;
}

// Mesma lógica de filtro do renderBoard() do Kanban, reaplicada em cima de um
// Público salvo — usada pelo disparo de campanha (getEligibleCampaignLeads).
// Público salvo pela Base de Contatos traz filtros extras (etapa, campanha...).
function filterLeadsByAudience(audience) {
    const extra = parseAudienceFilters(audience);
    return leads.filter(lead => {
        if (extra && !rowMatchesSegment(segmentRowFromLead(lead), extra)) return false;
        if (audience.owner_id && lead.owner_id !== audience.owner_id) return false;
        if (audience.origem && lead.origem !== audience.origem) return false;
        if (Number(audience.has_schedule) === 1 && lead.column !== 'col-agendado' && !lead.agendamento) return false;
        if (audience.date_start || audience.date_end) {
            const rawDate = lead.created_at || '';
            const leadDate = rawDate.includes('T') ? rawDate.split('T')[0] : rawDate.split(' ')[0];
            if (!leadDate) return false;
            if (audience.date_start && leadDate < audience.date_start) return false;
            if (audience.date_end && leadDate > audience.date_end) return false;
        }
        return true;
    });
}

// === ORIGEM DO ANÚNCIO (campanha › conjunto › anúncio) ===
// O webhook grava em leads.ad_referral o source_id do anúncio de Click-to-WhatsApp;
// o sync do Meta Ads traz o catálogo (ad_ads/ad_campaigns). Aqui junta os dois.
let adCatalog = { campaigns: new Map(), adsets: new Map(), ads: new Map(), loaded: false };

async function loadAdCatalog() {
    try {
        const res = await fetch('/api/marketing/ad-catalog');
        if (!res.ok) return;
        const json = await res.json();
        adCatalog = {
            campaigns: new Map((json.campaigns || []).map(c => [String(c.id), c])),
            adsets: new Map((json.adsets || []).map(s => [String(s.id), s])),
            ads: new Map((json.ads || []).map(a => [String(a.id), a])),
            loaded: true
        };
        _adAttrCache = new WeakMap();
    } catch (e) {
        console.error('Erro ao carregar catálogo de anúncios:', e);
    }
    populateCampaignAdSegmentOptions();
    if (contatosLoaded) { populateContatosFilters(); renderContatos(); }
    if (typeof renderBoard === 'function' && leads.length) renderBoard();
}

// { campaign, adset, ad, headline, sourceId, sourceType } — ou null se o lead não
// veio de anúncio com referral. Anúncio fora do catálogo (sync ainda não rodou,
// post impulsionado) ainda devolve headline/sourceId pra mostrar o que tiver.
// Cache por objeto de lead (WeakMap pra não ir junto no PUT do lead).
let _adAttrCache = new WeakMap();
function leadAdAttribution(lead) {
    if (!lead || !lead.ad_referral) return null;
    const hit = _adAttrCache.get(lead);
    if (hit && hit.src === lead.ad_referral) return hit.attr;
    let ref = null;
    try { ref = typeof lead.ad_referral === 'string' ? JSON.parse(lead.ad_referral) : lead.ad_referral; } catch (e) {}
    let out = null;
    if (ref && (ref.source_id || ref.headline)) {
        const ad = ref.source_id ? adCatalog.ads.get(String(ref.source_id)) || null : null;
        const campaign = ad && ad.campaign_id ? adCatalog.campaigns.get(String(ad.campaign_id)) || null : null;
        const adset = ad && ad.adset_id ? adCatalog.adsets.get(String(ad.adset_id)) || null : null;
        out = { ad, campaign, adset, headline: ref.headline || '', sourceId: ref.source_id ? String(ref.source_id) : '', sourceType: ref.source_type || '' };
    }
    // Só memoriza depois que o catálogo chegou — antes disso campanha ainda é null.
    if (adCatalog.loaded) _adAttrCache.set(lead, { src: lead.ad_referral, attr: out });
    return out;
}

function adAttributionPath(attr) {
    if (!attr) return '';
    return [attr.campaign && attr.campaign.name, attr.adset && attr.adset.name, (attr.ad && attr.ad.name) || attr.headline]
        .filter(Boolean).join(' › ');
}

// Segmento por anúncio do disparo: lê os 3 selects da tela de campanha.
function readCampaignAdSegment() {
    const val = id => { const el = document.getElementById(id); return el ? el.value : ''; };
    return { campaign: val('campaign-ad-campaign'), adset: val('campaign-ad-adset'), ad: val('campaign-ad-ad') };
}

function leadMatchesAdSegment(lead, seg) {
    if (!seg || !seg.campaign) return true;
    const attr = leadAdAttribution(lead);
    if (seg.campaign === '__any_ad') {
        const o = (lead.origem || '').toLowerCase();
        return !!attr || o.startsWith('meta ads');
    }
    if (!attr || !attr.ad) return false;
    if (String(attr.ad.campaign_id) !== seg.campaign) return false;
    if (seg.adset && String(attr.ad.adset_id) !== seg.adset) return false;
    if (seg.ad && String(attr.ad.id) !== seg.ad) return false;
    return true;
}

function adSegmentLabel(seg) {
    if (!seg || !seg.campaign) return '';
    if (seg.campaign === '__any_ad') return 'Qualquer anúncio Meta';
    const parts = [adCatalog.campaigns.get(seg.campaign)?.name || seg.campaign];
    if (seg.adset) parts.push(adCatalog.adsets.get(seg.adset)?.name || seg.adset);
    if (seg.ad) parts.push(adCatalog.ads.get(seg.ad)?.name || seg.ad);
    return parts.join(' › ');
}

// Monta os selects campanha → conjunto → anúncio com a contagem de leads de
// cada um. Só lista o que tem pelo menos 1 lead atribuído (o resto não serve
// de público), da campanha com mais leads pra menos.
function populateCampaignAdSegmentOptions() {
    const campSel = document.getElementById('campaign-ad-campaign');
    const setSel = document.getElementById('campaign-ad-adset');
    const adSel = document.getElementById('campaign-ad-ad');
    if (!campSel || !setSel || !adSel) return;
    const cur = readCampaignAdSegment();

    const counts = { campaign: new Map(), adset: new Map(), ad: new Map() };
    let anyAd = 0;
    for (const l of leads) {
        const attr = leadAdAttribution(l);
        if (attr || (l.origem || '').toLowerCase().startsWith('meta ads')) anyAd++;
        if (!attr || !attr.ad) continue;
        const bump = (m, k) => { if (k) m.set(String(k), (m.get(String(k)) || 0) + 1); };
        bump(counts.campaign, attr.ad.campaign_id);
        bump(counts.adset, attr.ad.adset_id);
        bump(counts.ad, attr.ad.id);
    }
    const byCount = m => [...m.entries()].sort((a, b) => b[1] - a[1]);
    const opt = (value, label, n) => `<option value="${escapeHtml(value)}">${escapeHtml(label)} (${n})</option>`;

    campSel.innerHTML = '<option value="">Qualquer origem (não filtrar)</option>'
        + (anyAd ? opt('__any_ad', 'Qualquer anúncio Meta', anyAd) : '')
        + byCount(counts.campaign).map(([id, n]) => opt(id, adCatalog.campaigns.get(id)?.name || `Campanha ${id}`, n)).join('');
    if ([...campSel.options].some(o => o.value === cur.campaign)) campSel.value = cur.campaign;

    const camp = campSel.value;
    const realCamp = camp && camp !== '__any_ad';
    const adsets = byCount(counts.adset).filter(([id]) => realCamp && String(adCatalog.adsets.get(id)?.campaign_id) === camp);
    setSel.innerHTML = '<option value="">Todos os conjuntos</option>'
        + adsets.map(([id, n]) => opt(id, adCatalog.adsets.get(id)?.name || `Conjunto ${id}`, n)).join('');
    setSel.disabled = !realCamp;
    if ([...setSel.options].some(o => o.value === cur.adset)) setSel.value = cur.adset;

    const adset = setSel.value;
    const ads = byCount(counts.ad).filter(([id]) => {
        const a = adCatalog.ads.get(id);
        return realCamp && a && String(a.campaign_id) === camp && (!adset || String(a.adset_id) === adset);
    });
    adSel.innerHTML = '<option value="">Todos os anúncios</option>'
        + ads.map(([id, n]) => opt(id, adCatalog.ads.get(id)?.name || `Anúncio ${id}`, n)).join('');
    adSel.disabled = !realCamp;
    if ([...adSel.options].some(o => o.value === cur.ad)) adSel.value = cur.ad;

    const hint = document.getElementById('campaign-ad-hint');
    if (hint) {
        hint.textContent = !adCatalog.loaded || !adCatalog.campaigns.size
            ? 'Campanhas aparecem aqui depois que o sync do Meta Ads rodar (ROI de Anúncios).'
            : 'Combina com o público acima — ex.: "Orçado" + campanha de Laser = só quem veio desse anúncio e está em Orçado.';
    }
}

function onCampaignAdSegmentChange(level) {
    // Trocar a campanha zera conjunto/anúncio; trocar o conjunto zera o anúncio.
    if (level === 'campaign') {
        const s = document.getElementById('campaign-ad-adset'); if (s) s.value = '';
    }
    if (level === 'campaign' || level === 'adset') {
        const a = document.getElementById('campaign-ad-ad'); if (a) a.value = '';
    }
    populateCampaignAdSegmentOptions();
    updateCampaignLeadCount();
}

// Badge no menu lateral ("CRM Vendas") com a quantidade de leads novos aguardando
// na coluna Entrada — mesmo visual do badge de mensagens não lidas do chat.
function updateKanbanEntradaBadge() {
    const badge = document.getElementById('kanban-entrada-badge');
    if (!badge) return;
    const count = (typeof leads !== 'undefined' && Array.isArray(leads))
        ? leads.filter(l => !l.column || l.column === 'col-entrada').length
        : 0;
    if (count > 0) {
        badge.style.display = 'inline-block';
        badge.innerText = count > 999 ? '999+' : String(count);
    } else {
        badge.style.display = 'none';
    }
}

// Valor "efetivo" de um lead: o recebido, ou a soma dos procedimentos orçados.
function leadEffectiveValue(l) {
if (l.valor_recebido) return parseFloat(l.valor_recebido) || 0;
return valorOrcamento(l.orcamento);
}

// Ordena os leads que vão pro board conforme o seletor "Ordenar cards".
// Datas do D1 vêm como texto ISO no mesmo formato pra todas as linhas, então
// comparar string já dá ordem cronológica.
function sortLeadsForBoard(list, key) {
const byCreatedAsc = (a, b) => (a.created_at || '').localeCompare(b.created_at || '');
const cmp = {
    created_asc:   byCreatedAsc,
    created_desc:  (a, b) => (b.created_at || '').localeCompare(a.created_at || ''),
    value_desc:    (a, b) => leadEffectiveValue(b) - leadEffectiveValue(a) || byCreatedAsc(a, b),
    name_asc:      (a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR', { sensitivity: 'base' }),
    activity_desc: (a, b) => (b.assigned_at || b.created_at || '').localeCompare(a.assigned_at || a.created_at || ''),
    // Mais quentes primeiro: quente > morno > frio > sem chance > sem temperatura;
    // empate pela conversa mais recente.
    temp_desc:     (a, b) => leadTempOrdem(b) - leadTempOrdem(a)
                    || String(b.last_msg_at || '').localeCompare(String(a.last_msg_at || ''))
                    || byCreatedAsc(a, b),
    attention:     (a, b) => leadAttentionTier(b) - leadAttentionTier(a)
                    || (leadAttentionSince(a) || '9').localeCompare(leadAttentionSince(b) || '9')
                    || byCreatedAsc(a, b),
};
return list.slice().sort(cmp[key] || byCreatedAsc);
}

function leadTempOrdem(l) {
    const t = typeof leadTemperatura === 'function' ? leadTemperatura(l) : null;
    return t ? t.ordem : -1;
}

// "Precisa de atenção": quem a IA marcou como quente vem primeiro, depois quem
// mandou a última mensagem e está esperando resposta, depois quem a gente
// respondeu e ficou quieto; dentro de cada grupo, quem está esperando há mais tempo.
function leadAttentionTier(l) {
    if (l.qualificado_em) return 3;
    if (l.last_msg_direction === 'in') return 2;
    if (l.last_msg_direction === 'out') return 1;
    return 0;
}
function leadAttentionSince(l) {
    return leadAttentionTier(l) === 3 ? l.qualificado_em : (l.last_msg_at || l.created_at || '');
}

function switchKanbanOwnerTab(tabType) {
    const tabAll = document.getElementById('ktab-all');
    const tabMe = document.getElementById('ktab-me');
    const filterOwner = document.getElementById('filter-owner');
    
    if (tabAll) tabAll.classList.remove('active');
    if (tabMe) tabMe.classList.remove('active');
    
    if (tabType === 'me') {
        if (tabMe) tabMe.classList.add('active');
        if (filterOwner && loggedUser && loggedUser.username) {
            filterOwner.value = loggedUser.username;
        }
    } else {
        if (tabAll) tabAll.classList.add('active');
        if (filterOwner) {
            filterOwner.value = '';
        }
    }
    
    localStorage.setItem('kanban_active_tab', tabType);
    renderBoard();
}

// Para evitar conflito caso a aba "Meus Leads" seja clicada antes das options renderizarem.
let _kanbanTabInitialized = false;

// === FUNIS (vários Kanbans, cada um com suas etapas) ===
// Espelha api-server.js: as 6 etapas do sistema usam o mesmo column_id em todo
// funil (é isso que mantém CAPI/Financeiro/IA/follow-up funcionando); etapas
// livres têm id stg_... e existem só no funil onde foram criadas.
const DEFAULT_PIPELINE_ID = 'principal';
const PIPELINE_SYSTEM_IDS = ['col-entrada', 'col-contatado', 'col-descoberta', 'col-orcado', 'col-negociando', 'col-agendado', 'col-ganho', 'col-perdido', 'col-arquivo'];
const DEFAULT_PIPELINE_STAGES = [
    { id: 'col-entrada',   nome: 'Entrada',   cor: '#8c7b74', icone: 'fa-solid fa-inbox' },
    { id: 'col-contatado', nome: 'Em conversa', cor: '#fbbf24', icone: 'fa-brands fa-whatsapp' },
    { id: 'col-descoberta', nome: 'Descoberta', cor: '#a78bfa', icone: 'fa-solid fa-magnifying-glass' },
    { id: 'col-orcado',    nome: 'Valor apresentado', cor: '#a3655d', icone: 'fa-solid fa-file-invoice-dollar' },
    { id: 'col-negociando', nome: 'Negociando', cor: '#f472b6', icone: 'fa-solid fa-handshake' },
    { id: 'col-agendado',  nome: 'Agendado',  cor: '#2dd4bf', icone: 'fa-solid fa-calendar-check' },
    { id: 'col-ganho',     nome: 'Ganho',     cor: '#10b981', icone: 'fa-solid fa-trophy' },
    { id: 'col-perdido',   nome: 'Follow Up', cor: '#fb923c', icone: 'fa-solid fa-arrow-rotate-left' },
    { id: 'col-arquivo',   nome: 'Arquivo',   cor: '#71717a', icone: 'fa-solid fa-box-archive' },
];
let pipelines = [{ id: DEFAULT_PIPELINE_ID, nome: 'Principal', stages: DEFAULT_PIPELINE_STAGES }];
let currentPipelineId = (() => {
    try { return localStorage.getItem('kanban_pipeline') || DEFAULT_PIPELINE_ID; } catch (_) { return DEFAULT_PIPELINE_ID; }
})();

function getPipeline(id) {
    return pipelines.find(p => p.id === id) || pipelines.find(p => p.id === DEFAULT_PIPELINE_ID) || pipelines[0];
}
function getCurrentPipeline() { return getPipeline(currentPipelineId); }

// Funil em que o lead aparece. pipeline_id apontando pra um funil que este
// navegador ainda não conhece (recém-criado por outra pessoa) cai no principal
// até o SSE trazer a lista nova — melhor que o card sumir.
function leadPipelineId(lead) {
    const id = (lead && lead.pipeline_id) || DEFAULT_PIPELINE_ID;
    return pipelines.some(p => p.id === id) ? id : DEFAULT_PIPELINE_ID;
}

function getStageMeta(columnId, pipelineId) {
    const p = getPipeline(pipelineId || DEFAULT_PIPELINE_ID);
    let s = p && p.stages.find(x => x.id === columnId);
    if (!s) for (const pp of pipelines) { s = pp.stages.find(x => x.id === columnId); if (s) break; }
    if (!s) s = DEFAULT_PIPELINE_STAGES.find(x => x.id === columnId);
    return s || { id: columnId, nome: columnId || '—', cor: '#64748b', icone: 'fa-solid fa-circle' };
}

// Próxima etapa na ordem do funil do lead (Follow Up fica de fora, igual antes).
function nextStageFor(lead) {
    const order = getPipeline(leadPipelineId(lead)).stages.map(s => s.id).filter(id => id !== 'col-perdido' && id !== 'col-arquivo');
    const i = order.indexOf(lead.column);
    return i >= 0 && i < order.length - 1 ? order[i + 1] : null;
}

async function fetchPipelines() {
    try {
        const res = await fetch('/api/pipelines');
        if (res.ok) {
            const rows = await res.json();
            if (Array.isArray(rows) && rows.length) pipelines = rows;
        }
    } catch (e) {
        console.error('Erro ao carregar funis:', e);
    }
    if (!pipelines.some(p => p.id === currentPipelineId)) currentPipelineId = DEFAULT_PIPELINE_ID;
    renderPipelineSelect();
    renderBoard();
}

function renderPipelineSelect() {
    const p = getCurrentPipeline();
    const cur = document.getElementById('kpl-current');
    if (cur) cur.textContent = p.nome;
    const list = document.getElementById('kpl-list');
    if (list) {
        list.innerHTML = pipelines.map(pp => `
            <button type="button" class="kpl-item${pp.id === p.id ? ' is-active' : ''}" role="menuitemradio"
                aria-checked="${pp.id === p.id}" onclick="closeKplMenu(); switchKanbanPipeline('${pp.id}');">
                <i class="fa-solid fa-check kpl-check" aria-hidden="true"></i>
                <span>${escapeHtml(pp.nome)}</span>
            </button>`).join('');
    }
    populateCampaignStageOptions();
}

function toggleKplMenu(e) {
    if (e) e.stopPropagation();
    const menu = document.getElementById('kpl-menu');
    if (!menu) return;
    if (menu.hidden) {
        renderPipelineSelect();
        menu.hidden = false;
        document.getElementById('kpl-trigger')?.setAttribute('aria-expanded', 'true');
        menu.querySelector('.kpl-item.is-active, .kpl-item')?.focus();
    } else {
        closeKplMenu();
    }
}

function closeKplMenu() {
    const menu = document.getElementById('kpl-menu');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    document.getElementById('kpl-trigger')?.setAttribute('aria-expanded', 'false');
}

document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('#kpl')) closeKplMenu();
});
document.addEventListener('keydown', (e) => {
    const menu = document.getElementById('kpl-menu');
    if (!menu || menu.hidden) return;
    if (e.key === 'Escape') {
        closeKplMenu();
        document.getElementById('kpl-trigger')?.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const items = [...menu.querySelectorAll('.kpl-item')];
        const i = items.indexOf(document.activeElement);
        const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
        items[next]?.focus();
    }
});

// Público do disparo: com um funil só, as etapas dele (valor = id da etapa, igual
// antes); com vários, um grupo por funil (valor = "stage:<funil>:<etapa>").
function populateCampaignStageOptions() {
    const sel = document.getElementById('campaign-target');
    if (!sel) return;
    const current = sel.value;
    sel.querySelectorAll('[data-stage-opt], option[value^="col-"]').forEach(el => el.remove());
    const frag = document.createDocumentFragment();
    if (pipelines.length <= 1) {
        getPipeline(DEFAULT_PIPELINE_ID).stages.forEach(s => {
            const o = new Option(s.nome, s.id);
            o.dataset.stageOpt = '1';
            frag.appendChild(o);
        });
    } else {
        pipelines.forEach(p => {
            const g = document.createElement('optgroup');
            g.label = `Funil: ${p.nome}`;
            g.dataset.stageOpt = '1';
            p.stages.forEach(s => g.appendChild(new Option(s.nome, `stage:${p.id}:${s.id}`)));
            frag.appendChild(g);
        });
    }
    sel.insertBefore(frag, sel.querySelector('option[value="all"]') || sel.firstChild);

    let target = current;
    if (pipelines.length > 1 && /^(col-|stg_)/.test(current)) target = `stage:${DEFAULT_PIPELINE_ID}:${current}`;
    if (pipelines.length <= 1 && current.startsWith('stage:')) target = current.split(':')[2];
    if ([...sel.options].some(o => o.value === target)) sel.value = target;
}

function switchKanbanPipeline(id) {
    currentPipelineId = pipelines.some(p => p.id === id) ? id : DEFAULT_PIPELINE_ID;
    try { localStorage.setItem('kanban_pipeline', currentPipelineId); } catch (_) {}
    renderPipelineSelect();
    renderBoard();
}

// Monta as colunas do funil atual. Só reconstrói quando o funil/etapas mudam —
// o renderBoard roda a cada SSE e refazer o DOM das colunas toda vez faria o
// scroll horizontal do board pular.
let _kanbanColumnsSig = '';
// === Urgência no Kanban ===
// Paciente esperando = a última mensagem da conversa é dele e nem a equipe nem
// a IA responderam. Níveis: folga (até 15min), atenção (até 1h), urgente (até
// 48h, pulsa) e parado (mais que isso: vermelho, sem pulsar, que já esfriou).
function kanbanEsperaDoLead(chat) {
    if (!chat) return null;
    const dir = chat.last_direction || chat.direction;
    if (dir !== 'in') return null;
    if (typeof isChatHandledByAI === 'function' && isChatHandledByAI(chat)) return null;
    const ts = typeof parseD1TimestampMs === 'function'
        ? parseD1TimestampMs(chat.last_timestamp || chat.timestamp || chat.last_interaction)
        : null;
    if (!ts) return null;
    const min = Math.max(0, Math.floor((Date.now() - ts) / 60000));
    const label = min < 60 ? `${min}min`
        : (min < 1440 ? `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}` : `${Math.floor(min / 1440)}d`);
    const nivel = min <= 15 ? 'folga' : (min <= 60 ? 'atencao' : (min <= 2880 ? 'urgente' : 'parado'));
    return { min, label, nivel };
}

// Última mensagem da conversa numa linha, em cinza: lembra o contexto sem
// precisar abrir o lead. Seta = mensagem enviada pela clínica.
function kanbanUltimaMensagemHTML(chat) {
    if (!chat || !chat.message) return '';
    const texto = typeof getMessagePreviewText === 'function' ? getMessagePreviewText(chat.message) : String(chat.message);
    const limpo = String(texto || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    if (!limpo) return '';
    const dir = chat.last_direction || chat.direction;
    const seta = dir === 'out' ? '<i class="fa-solid fa-reply" title="Enviada pela clínica"></i> ' : '';
    return `<div class="card-ultima-msg" title="${escapeHtml(limpo)}">${seta}${escapeHtml(limpo)}</div>`;
}

// Quantos leads de cada etapa estão esperando resposta (conta todos, inclusive
// os escondidos atrás do "Mostrar mais"). Mapa pelos 8 últimos dígitos do
// telefone pra não varrer a lista de conversas uma vez por lead.
function kanbanContarEsperando(leadsDoFunil) {
    const porFone = new Map();
    (typeof allChatsList !== 'undefined' ? allChatsList : []).forEach(c => {
        const k = String(c.phone || '').replace(/\D/g, '').slice(-8);
        if (k && !porFone.has(k)) porFone.set(k, c); // a mais recente (o contato pode ter conversa em dois números)
    });
    const contagem = {};
    leadsDoFunil.forEach(l => {
        const k = String(l.telefone || '').replace(/\D/g, '').slice(-8);
        if (!k || !kanbanEsperaDoLead(porFone.get(k))) return;
        contagem[l.column] = (contagem[l.column] || 0) + 1;
    });
    return contagem;
}

function renderKanbanColumns() {
    const board = document.getElementById('kanban-board');
    if (!board) return;
    const p = getCurrentPipeline();
    const sig = p.id + '|' + JSON.stringify(p.stages);
    if (sig === _kanbanColumnsSig && board.children.length) return;
    _kanbanColumnsSig = sig;
    board.innerHTML = p.stages.map(s => {
        const suffix = s.id.replace(/^col-/, '');
        const isSystem = PIPELINE_SYSTEM_IDS.includes(s.id);
        return `<div class="column ${isSystem ? s.id : 'col-custom'}" style="--stage-color: ${s.cor};">
            <div class="column-header">
                <div style="display: flex; justify-content: space-between; align-items: center; width: 100%;">
                    <div class="column-title"><i class="${s.icone}" style="color: ${s.cor};"></i> ${escapeHtml(s.nome)}</div>
                </div>
                <div class="column-stats" id="stats-${suffix}">
                    <span class="column-stats-patients" id="count-${suffix}">0 pacientes</span>
                    <span class="column-stats-value" id="value-${suffix}">R$ 0,00</span>
                    <span class="column-stats-waiting" id="waiting-${suffix}" style="display: none;"></span>
                </div>
            </div>
            <div class="card-list" id="${s.id}"></div>
            <button class="column-add-card-btn" onclick="openNewLeadModal('${s.id}')" title="Adicionar lead nesta etapa"><i class="fa-solid fa-plus"></i></button>
        </div>`;
    }).join('');
}

function renderCardCtxPipelines(leadId) {
    const lead = leads.find(l => l.id === leadId);
    const main = document.getElementById('card-ctx-main');
    const box = document.getElementById('card-ctx-tags');
    if (!lead || !box) return;
    const atual = leadPipelineId(lead);
    box.innerHTML = `
        <div class="card-ctx-tags-head">
            <button type="button" onclick="backToCardCtxMain()" title="Voltar"><i class="fa-solid fa-chevron-left"></i></button>
            <span><i class="fa-solid fa-diagram-next"></i> Mover para funil</span>
        </div>
        ${pipelines.map(p => `<button type="button" class="card-ctx-tag" aria-checked="${p.id === atual}" ${p.id === atual ? 'disabled' : ''}
                onclick="moveLeadToPipeline('${leadId}','${p.id}')">
                <i class="fa-solid fa-check card-ctx-tag-check"></i>
                <span>${escapeHtml(p.nome)}</span>
            </button>`).join('')}
        <div class="card-ctx-sep"></div>
        <button type="button" class="card-ctx-item" onclick="closeCardMenu(); createPipelinePrompt();">
            <i class="fa-solid fa-plus" style="color: var(--text-muted);"></i> Novo funil
        </button>
    `;
    if (main) main.style.display = 'none';
    box.style.display = 'block';
    const menu = document.getElementById('card-global-dropdown');
    const r = menu.getBoundingClientRect();
    if (r.bottom > window.innerHeight - 8) menu.style.top = Math.max(8, window.innerHeight - r.height - 8) + 'px';
}

async function moveLeadToPipeline(leadId, pipelineId) {
    closeCardMenu();
    const lead = leads.find(l => l.id === leadId);
    if (!lead) return;
    lead.pipeline_id = pipelineId === DEFAULT_PIPELINE_ID ? null : pipelineId;
    if (String(lead.column || '').startsWith('stg_')) lead.column = 'col-entrada';
    renderBoard();
    try {
        const res = await fetch(`/api/leads/${leadId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pipeline_id: pipelineId, no_auto_assign: true })
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Não foi possível mover o lead.');
        showToast(`Lead movido para o funil "${getPipeline(pipelineId).nome}".`, 'success');
    } catch (e) {
        showToast(e.message, 'danger');
        fetchLeadsFromServer(true);
    }
}

async function createPipelinePrompt() {
    try {
        const res = await fetch('/api/pipelines', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nome: 'Novo funil' })
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Não foi possível criar o funil.');
        if (!pipelines.some(p => p.id === json.id)) pipelines.push(json);
        switchKanbanPipeline(json.id);
        openPipelineEditor();
        const nameEl = document.getElementById('ple-name');
        if (nameEl) { nameEl.focus(); nameEl.select(); }
    } catch (e) {
        showToast(e.message, 'danger');
    }
}

// --- Editor de funil (#modalPipeline) ---
const PLE_ICONS = [
    ['fa-solid fa-circle', 'Ponto'], ['fa-solid fa-inbox', 'Caixa de entrada'], ['fa-brands fa-whatsapp', 'WhatsApp'],
    ['fa-solid fa-comments', 'Conversa'], ['fa-solid fa-phone', 'Telefone'], ['fa-solid fa-file-invoice-dollar', 'Orçamento'],
    ['fa-solid fa-calendar-check', 'Agenda'], ['fa-solid fa-user-doctor', 'Avaliação'], ['fa-solid fa-syringe', 'Procedimento'],
    ['fa-solid fa-spa', 'Estética'], ['fa-solid fa-clipboard-check', 'Checklist'], ['fa-solid fa-hourglass-half', 'Aguardando'],
    ['fa-solid fa-handshake', 'Negociação'], ['fa-solid fa-money-bill-wave', 'Pagamento'], ['fa-solid fa-trophy', 'Ganho'],
    ['fa-solid fa-star', 'Destaque'], ['fa-solid fa-fire', 'Quente'], ['fa-solid fa-flag', 'Marco'],
    ['fa-solid fa-arrow-rotate-left', 'Retorno'], ['fa-solid fa-hand-holding-heart', 'Pós-venda'],
];
const PLE_SYSTEM_HINT = {
    'col-entrada': 'Leads novos do WhatsApp entram aqui e a IA atende',
    'col-contatado': 'Automático: o paciente respondeu ou a equipe entrou na conversa; a IA atende',
    'col-descoberta': 'Automático: o paciente contou a região, o procedimento ou o que incomoda; a IA atende',
    'col-orcado': 'Automático: mandamos o valor (ou criamos um orçamento); a IA atende',
    'col-negociando': 'Automático: depois do valor, falou de preço, pagamento ou horário; a IA atende',
    'col-agendado': 'Abre o agendamento e avisa o Meta (Schedule)',
    'col-ganho': 'Entra no Financeiro e avisa o Meta (Purchase)',
    'col-perdido': 'Destino de leads inativados e do follow-up automático',
    'col-arquivo': 'Follow Up parado há mais de 60 dias ou que pediu pra parar; volta pro Follow Up se escrever de novo',
};
let _pleDraft = null;

// === AUTOMAÇÕES DO KANBAN (regras "SE ... ENTÃO mover pra etapa") ===
// Quem roda é o servidor (kanbanRulesTick no flow-tick); aqui só edita a config.
const KRL_CONDICOES = {
    sem_resposta:   { label: 'não respondeu nossa última mensagem há', tempo: true },
    lead_respondeu: { label: 'respondeu (mandou mensagem)', tempo: false },
    sem_interacao:  { label: 'está sem nenhuma mensagem há', tempo: true },
    tem_tag:        { label: 'tem a etiqueta', tempo: false, tag: true },
};
// Agendado e Ganho dependem de evento real (consulta, pagamento) — o servidor recusa.
const KRL_DESTINO_BLOQUEADO = ['col-agendado', 'col-ganho'];
const KRL_SUGESTOES = [
    { nome: 'Sem resposta há 3 dias → Follow Up', de_etapa: 'col-contatado', condicao: 'sem_resposta', horas: 72, para_etapa: 'col-perdido' },
    { nome: 'Respondeu no Follow Up → Contatado', de_etapa: 'col-perdido', condicao: 'lead_respondeu', horas: 24, para_etapa: 'col-contatado' },
    { nome: 'Parado na Entrada há 7 dias → Follow Up', de_etapa: 'col-entrada', condicao: 'sem_interacao', horas: 168, para_etapa: 'col-perdido' },
];
let _krlDraft = null;

function krlIsAdmin() {
    return typeof loggedUser !== 'undefined' && loggedUser && (loggedUser.role === 'admin' || loggedUser.username === 'admin');
}

async function openKanbanRules() {
    if (!krlIsAdmin()) {
        await customAlert('Só administradores podem configurar as automações do Kanban.', 'Automações do Kanban');
        return;
    }
    const modal = document.getElementById('modalKanbanRules');
    if (!modal) return;
    document.getElementById('krl-rules').innerHTML = '<div class="krl-empty">Carregando...</div>';
    document.getElementById('krl-preview').innerHTML = '';
    modal.classList.add('active');
    try {
        const json = await fetch('/api/kanban-rules').then(r => r.json());
        const cfg = json.config || {};
        _krlDraft = { ativo: !!cfg.ativo, intervalo_min: cfg.intervalo_min || 10, regras: (cfg.regras || []).map(r => ({ ...r })) };
        krlRenderLog(json.log || []);
    } catch (e) {
        _krlDraft = { ativo: false, intervalo_min: 10, regras: [] };
        krlRenderLog([]);
    }
    document.getElementById('krl-ativo').checked = _krlDraft.ativo;
    document.getElementById('krl-intervalo').value = _krlDraft.intervalo_min;
    krlRender();
}

function krlStageOptions(pipelineId, selected, { qualquer = false, destino = false } = {}) {
    const p = getPipeline(pipelineId);
    const opts = (p ? p.stages : [])
        .filter(s => !(destino && KRL_DESTINO_BLOQUEADO.includes(s.id)))
        .filter(s => !(!destino && s.id === 'col-ganho'))
        .map(s => `<option value="${escapeHtml(s.id)}" ${s.id === selected ? 'selected' : ''}>${escapeHtml(s.nome)}</option>`).join('');
    return (qualquer ? `<option value="" ${!selected ? 'selected' : ''}>qualquer etapa</option>` : '') + opts;
}

function krlRender() {
    const box = document.getElementById('krl-rules');
    if (!box || !_krlDraft) return;
    if (!_krlDraft.regras.length) {
        box.innerHTML = '<div class="krl-empty">Nenhuma regra ainda. Crie uma do zero ou comece por uma sugestão abaixo.</div>';
        return;
    }
    const tags = (window.availableTags || []);
    box.innerHTML = _krlDraft.regras.map((r, i) => {
        const cond = KRL_CONDICOES[r.condicao] || KRL_CONDICOES.sem_resposta;
        const emDias = r.horas % 24 === 0;
        const tempoVal = emDias ? r.horas / 24 : r.horas;
        const pipelineSel = pipelines.length > 1
            ? `<span>no funil</span><select onchange="krlSet(${i}, 'pipeline_id', this.value)" aria-label="Funil">${pipelines.map(p => `<option value="${escapeHtml(p.id)}" ${p.id === r.pipeline_id ? 'selected' : ''}>${escapeHtml(p.nome)}</option>`).join('')}</select>`
            : '';
        return `<div class="krl-rule ${r.ativo ? '' : 'krl-rule--off'}">
            <div class="krl-rule-head">
                <label class="ui-switch" title="${r.ativo ? 'Regra ligada' : 'Regra desligada'}">
                    <input type="checkbox" ${r.ativo ? 'checked' : ''} onchange="krlSet(${i}, 'ativo', this.checked)" aria-label="Ligar regra">
                    <span class="ui-switch-track"></span>
                </label>
                <input type="text" class="krl-rule-name" value="${escapeHtml(r.nome || '')}" maxlength="80" placeholder="Nome da regra" oninput="krlSet(${i}, 'nome', this.value, true)" aria-label="Nome da regra">
                <button type="button" class="krl-rule-del" onclick="krlRemove(${i})" title="Excluir regra" aria-label="Excluir regra"><i class="fa-solid fa-trash"></i></button>
            </div>
            <div class="krl-rule-body">
                ${pipelineSel}
                <span>SE o lead está em</span>
                <select onchange="krlSet(${i}, 'de_etapa', this.value)" aria-label="Etapa de origem">${krlStageOptions(r.pipeline_id, r.de_etapa, { qualquer: true })}</select>
                <span>e</span>
                <select onchange="krlSet(${i}, 'condicao', this.value)" aria-label="Condição">${Object.entries(KRL_CONDICOES).map(([k, c]) => `<option value="${k}" ${k === r.condicao ? 'selected' : ''}>${c.label}</option>`).join('')}</select>
                ${cond.tempo ? `<input type="number" min="1" max="${emDias ? 180 : 4320}" value="${tempoVal}" class="krl-num" onchange="krlSetTempo(${i}, this.value, this.nextElementSibling.value)" aria-label="Tempo">
                    <select onchange="krlSetTempo(${i}, this.previousElementSibling.value, this.value)" aria-label="Unidade"><option value="h" ${emDias ? '' : 'selected'}>horas</option><option value="d" ${emDias ? 'selected' : ''}>dias</option></select>` : ''}
                ${cond.tag ? `<select onchange="krlSet(${i}, 'tag', this.value)" aria-label="Etiqueta"><option value="">escolha...</option>${tags.map(t => `<option value="${escapeHtml(String(t.id))}" ${String(t.id) === r.tag ? 'selected' : ''}>${escapeHtml(t.name || t.id)}</option>`).join('')}</select>` : ''}
                <span class="krl-then">ENTÃO mover para</span>
                <select onchange="krlSet(${i}, 'para_etapa', this.value)" aria-label="Etapa de destino">${krlStageOptions(r.pipeline_id, r.para_etapa, { destino: true })}</select>
            </div>
            ${r.condicao === 'lead_respondeu' ? '<div class="krl-rule-note">Vale só pra respostas que chegarem depois que a regra foi criada.</div>' : ''}
        </div>`;
    }).join('');
}

function krlSet(i, campo, valor, semRender) {
    const r = _krlDraft && _krlDraft.regras[i];
    if (!r) return;
    r[campo] = valor;
    if (campo === 'pipeline_id') {
        // Etapas livres são de um funil só — troca de funil volta pros padrões.
        r.de_etapa = '';
        r.para_etapa = 'col-perdido';
    }
    if (!semRender) krlRender();
}

function krlSetTempo(i, n, unidade) {
    const v = Math.max(1, parseInt(n, 10) || 1);
    krlSet(i, 'horas', unidade === 'd' ? v * 24 : v);
}

function krlAdd(sugestaoIdx) {
    if (!_krlDraft) return;
    const base = KRL_SUGESTOES[sugestaoIdx] || { nome: '', de_etapa: '', condicao: 'sem_resposta', horas: 48, para_etapa: 'col-perdido' };
    _krlDraft.regras.push({ ...base, ativo: true, pipeline_id: currentPipelineId || DEFAULT_PIPELINE_ID, tag: '' });
    krlRender();
}

function krlRemove(i) {
    if (!_krlDraft) return;
    _krlDraft.regras.splice(i, 1);
    krlRender();
}

function krlCollect() {
    return {
        ativo: document.getElementById('krl-ativo').checked,
        intervalo_min: parseInt(document.getElementById('krl-intervalo').value, 10) || 10,
        regras: _krlDraft.regras
    };
}

function krlValidate(cfg) {
    for (const r of cfg.regras) {
        if (r.de_etapa && r.de_etapa === r.para_etapa) return `A regra "${r.nome || 'sem nome'}" move pra mesma etapa de onde o lead já está.`;
        if (r.condicao === 'tem_tag' && !r.tag) return `Escolha a etiqueta da regra "${r.nome || 'sem nome'}".`;
    }
    return '';
}

async function krlSave() {
    if (!_krlDraft) return;
    const cfg = krlCollect();
    const erro = krlValidate(cfg);
    if (erro) { await customAlert(erro, 'Automações do Kanban'); return; }
    const btn = document.getElementById('krl-save-btn');
    if (btn) btn.disabled = true;
    try {
        const res = await fetch('/api/kanban-rules', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg) });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao salvar.');
        _krlDraft = { ...json.config, regras: json.config.regras.map(r => ({ ...r })) };
        krlRender();
        if (typeof showToast === 'function') showToast('Automações do Kanban salvas.', 'success');
        else await customAlert('Automações do Kanban salvas.', 'Salvo');
    } catch (e) {
        await customAlert(e.message || 'Erro ao salvar.', 'Automações do Kanban');
    } finally {
        if (btn) btn.disabled = false;
    }
}

// Prévia usa a config SALVA no servidor — salvar antes de testar uma mudança.
async function krlPreview() {
    const box = document.getElementById('krl-preview');
    if (!box) return;
    box.innerHTML = '<div class="krl-empty">Calculando...</div>';
    try {
        const json = await fetch('/api/kanban-rules/run?simular=1', { method: 'POST' }).then(r => r.json());
        if (json.skipped) { box.innerHTML = `<div class="krl-empty">Nada pra testar: ${escapeHtml(json.skipped)}. Salve as regras primeiro.</div>`; return; }
        const previa = json.previa || [];
        if (!previa.length) { box.innerHTML = '<div class="krl-empty">Nenhum lead seria movido agora.</div>'; return; }
        const label = id => (kanbanStageInfo(id) || { label: id }).label;
        box.innerHTML = `<div class="krl-preview-title">${previa.length} lead${previa.length === 1 ? '' : 's'} seria${previa.length === 1 ? '' : 'm'} movido${previa.length === 1 ? '' : 's'} na próxima rodada${previa.length >= 50 ? ' (limite de 50 por rodada)' : ''}:</div>`
            + previa.map(p => `<div class="krl-log-row"><span class="krl-log-nome">${escapeHtml(p.nome || 'Lead')}</span><span>${escapeHtml(label(p.de))} → ${escapeHtml(label(p.para))}</span><span class="krl-log-regra">${escapeHtml(p.regra)}</span></div>`).join('');
    } catch (e) {
        box.innerHTML = '<div class="krl-empty">Erro ao testar as regras.</div>';
    }
}

function krlRenderLog(log) {
    const box = document.getElementById('krl-log');
    if (!box) return;
    if (!log.length) { box.innerHTML = '<div class="krl-empty">Nenhum lead movido por automação ainda.</div>'; return; }
    const nomes = new Map(((_krlDraft && _krlDraft.regras) || []).map(r => [r.id, r.nome]));
    const label = id => (kanbanStageInfo(id) || { label: id || '—' }).label;
    box.innerHTML = log.map(l => `<div class="krl-log-row">
        <span class="krl-log-nome">${escapeHtml(l.nome || 'Lead removido')}</span>
        <span>${escapeHtml(label(l.de))} → ${escapeHtml(label(l.para))}</span>
        <span class="krl-log-regra">${escapeHtml(nomes.get(l.rule_id) || 'regra excluída')} · ${escapeHtml(typeof lppFormatDateTime === 'function' ? lppFormatDateTime(l.created_at) : (l.created_at || ''))}</span>
    </div>`).join('');
}

function openPipelineEditor() {
    const p = getCurrentPipeline();
    _pleDraft = { id: p.id, nome: p.nome, stages: p.stages.map(s => ({ ...s })) };
    document.getElementById('ple-name').value = p.nome;
    const del = document.getElementById('ple-delete-btn');
    if (del) del.style.visibility = p.id === DEFAULT_PIPELINE_ID ? 'hidden' : 'visible';
    pleRender();
    document.getElementById('modalPipeline').classList.add('active');
}

function pleRender() {
    const box = document.getElementById('ple-stages');
    if (!box || !_pleDraft) return;
    const last = _pleDraft.stages.length - 1;
    box.innerHTML = _pleDraft.stages.map((s, i) => {
        const sys = PIPELINE_SYSTEM_IDS.includes(s.id);
        const known = PLE_ICONS.some(([c]) => c === s.icone);
        const iconOptions = (known ? '' : `<option value="${s.icone}" selected>Atual</option>`)
            + PLE_ICONS.map(([c, label]) => `<option value="${c}" ${c === s.icone ? 'selected' : ''}>${label}</option>`).join('');
        return `<div class="ple-row">
            <div class="ple-move">
                <button type="button" onclick="pleMove(${i}, -1)" ${i === 0 ? 'disabled' : ''} title="Subir" aria-label="Subir etapa"><i class="fa-solid fa-chevron-up"></i></button>
                <button type="button" onclick="pleMove(${i}, 1)" ${i === last ? 'disabled' : ''} title="Descer" aria-label="Descer etapa"><i class="fa-solid fa-chevron-down"></i></button>
            </div>
            <label class="ple-color" title="Cor da etapa" style="--c: ${s.cor};">
                <i class="${s.icone}"></i>
                <input type="color" value="${s.cor}" oninput="pleSet(${i}, 'cor', this.value, this)" aria-label="Cor da etapa">
            </label>
            <input type="text" class="ple-name" value="${escapeHtml(s.nome)}" maxlength="40" oninput="pleSet(${i}, 'nome', this.value)" aria-label="Nome da etapa">
            <select class="ple-icon" onchange="pleSet(${i}, 'icone', this.value, this)" aria-label="Ícone da etapa">${iconOptions}</select>
            ${sys
                ? `<span class="ple-lock" title="${PLE_SYSTEM_HINT[s.id] || 'Etapa com automação'}"><i class="fa-solid fa-bolt"></i></span>`
                : `<button type="button" class="ple-remove" onclick="pleRemove(${i})" title="Remover etapa" aria-label="Remover etapa"><i class="fa-solid fa-trash"></i></button>`}
        </div>`;
    }).join('');
}

function pleSet(i, field, value, el) {
    if (!_pleDraft || !_pleDraft.stages[i]) return;
    _pleDraft.stages[i][field] = value;
    // Atualiza só a prévia da linha — re-renderizar tudo tiraria o foco do campo.
    const row = el && el.closest('.ple-row');
    if (!row) return;
    if (field === 'cor') row.querySelector('.ple-color').style.setProperty('--c', value);
    if (field === 'icone') row.querySelector('.ple-color i').className = value;
}

function pleMove(i, dir) {
    const j = i + dir;
    const st = _pleDraft && _pleDraft.stages;
    if (!st || j < 0 || j >= st.length) return;
    [st[i], st[j]] = [st[j], st[i]];
    pleRender();
}

function pleAddStage() {
    if (!_pleDraft) return;
    const rand = Array.from(crypto.getRandomValues(new Uint8Array(6))).map(b => b.toString(16).padStart(2, '0')).join('');
    const novo = { id: 'stg_' + rand, nome: 'Nova etapa', cor: '#8b5cf6', icone: 'fa-solid fa-circle' };
    // Entra antes do Follow Up se ele for a última coluna (posição mais comum).
    const st = _pleDraft.stages;
    let pos = st.length;
    while (pos > 0 && ['col-perdido', 'col-arquivo'].includes(st[pos - 1].id)) pos--;
    st.splice(pos, 0, novo);
    pleRender();
    const inputs = document.querySelectorAll('#ple-stages .ple-name');
    const input = inputs[pos];
    if (input) { input.focus(); input.select(); }
}

async function pleRemove(i) {
    const s = _pleDraft && _pleDraft.stages[i];
    if (!s || PIPELINE_SYSTEM_IDS.includes(s.id)) return;
    const n = leads.filter(l => l.column === s.id).length;
    if (n > 0 && !await customConfirm(`${n} lead(s) estão em "${s.nome}". Ao salvar, eles voltam para a Entrada. Remover a etapa?`, 'Remover etapa')) return;
    _pleDraft.stages.splice(i, 1);
    pleRender();
}

async function pleSave() {
    if (!_pleDraft) return;
    const nome = document.getElementById('ple-name').value.trim();
    if (!nome) { showToast('Dê um nome pro funil.', 'danger'); return; }
    if (_pleDraft.stages.some(s => !String(s.nome || '').trim())) { showToast('Toda etapa precisa de um nome.', 'danger'); return; }
    const btn = document.getElementById('ple-save-btn');
    if (btn) btn.disabled = true;
    try {
        const res = await fetch(`/api/pipelines/${encodeURIComponent(_pleDraft.id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nome, stages: _pleDraft.stages })
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Não foi possível salvar o funil.');
        const idx = pipelines.findIndex(p => p.id === json.id);
        if (idx >= 0) pipelines[idx] = { ...pipelines[idx], ...json }; else pipelines.push(json);
        // Leads de etapas removidas: o servidor já mandou pra Entrada; espelha local.
        const ids = new Set(json.stages.map(s => s.id));
        leads.forEach(l => { if (String(l.column || '').startsWith('stg_') && leadPipelineId(l) === json.id && !ids.has(l.column)) l.column = 'col-entrada'; });
        closeModals();
        renderPipelineSelect();
        renderBoard();
        showToast('Funil salvo.', 'success');
    } catch (e) {
        showToast(e.message, 'danger');
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function pleDeletePipeline() {
    if (!_pleDraft || _pleDraft.id === DEFAULT_PIPELINE_ID) return;
    const n = leads.filter(l => leadPipelineId(l) === _pleDraft.id).length;
    const msg = n > 0
        ? `Excluir o funil "${_pleDraft.nome}"? Os ${n} lead(s) dele vão para o funil Principal (quem estiver numa etapa personalizada volta para a Entrada).`
        : `Excluir o funil "${_pleDraft.nome}"?`;
    if (!await customConfirm(msg, 'Excluir funil')) return;
    try {
        const res = await fetch(`/api/pipelines/${encodeURIComponent(_pleDraft.id)}`, { method: 'DELETE' });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || 'Não foi possível excluir o funil.');
        pipelines = pipelines.filter(p => p.id !== _pleDraft.id);
        closeModals();
        switchKanbanPipeline(DEFAULT_PIPELINE_ID);
        fetchLeadsFromServer(true);
        showToast('Funil excluído.', 'success');
    } catch (e) {
        showToast(e.message, 'danger');
    }
}

// Desenhar os 2 mil+ cards de uma vez deixava o CRM lento (~50 mil elementos na
// página, redesenhados inteiros a cada atualização). Cada coluna mostra só os
// primeiros KANBAN_CARDS_POR_VEZ e "Mostrar mais" abre o próximo lote. Contador e
// soma da coluna continuam contando todos; busca e filtros agem antes do corte.
const KANBAN_CARDS_POR_VEZ = 50;
const kanbanLimitePorColuna = {};
// Card que acabou de ser arrastado ou aberto por "Ver no Kanban" aparece mesmo
// além do limite — senão ele "sumia" ao cair no fim de uma coluna cheia.
const kanbanSempreVisiveis = new Set();

function kanbanMostrarMais(colId) {
    kanbanLimitePorColuna[colId] = (kanbanLimitePorColuna[colId] || KANBAN_CARDS_POR_VEZ) + KANBAN_CARDS_POR_VEZ;
    const col = document.getElementById(colId);
    const rolagem = col ? col.scrollTop : 0;
    renderBoard();
    const depois = document.getElementById(colId);
    if (depois) depois.scrollTop = rolagem;
}

// Selo do Follow Up: em que etapa o lead estava quando esfriou e há quanto tempo.
function parouEmSeloHTML(lead) {
    if (lead.column !== 'col-perdido' || !lead.parou_em || lead.parou_em === 'col-perdido') return '';
    const etapa = (getPipeline(leadPipelineId(lead)).stages || []).find(s => s.id === lead.parou_em)
        || DEFAULT_PIPELINE_STAGES.find(s => s.id === lead.parou_em);
    const nome = etapa ? etapa.nome : 'outra etapa';
    let ha = '';
    const quando = lead.parou_em_at ? (parseSqlDate(String(lead.parou_em_at)) || new Date(lead.parou_em_at)) : null;
    if (quando && !isNaN(quando)) {
        const dias = Math.floor((Date.now() - quando.getTime()) / 86400000);
        ha = dias <= 0 ? ' · hoje' : dias === 1 ? ' · há 1 dia' : ` · há ${dias} dias`;
    }
    return `<div class="tag tag-parou-em" title="Etapa em que o lead estava quando foi pro Follow Up"><i class="fa-solid fa-pause"></i> Parou em ${escapeHtml(nome)}${ha}</div>`;
}

// Oportunidade de ganho: o último valor apresentado na conversa (Nati ou equipe).
// Some quando o card já tem orçamento ou valor recebido, que são o valor de verdade.
function oportunidadeValor(lead) {
    if (!lead || !(Number(lead.oport_valor_cents) > 0)) return 0;
    if (lead.valor_recebido || valorOrcamento(lead.orcamento) > 0) return 0;
    return Number(lead.oport_valor_cents) / 100;
}
function oportunidadeSeloHTML(lead) {
    const v = oportunidadeValor(lead);
    if (!v || lead.column === 'col-ganho') return '';
    const valor = v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const quem = lead.oport_autor === 'ia' ? 'pela Nati' : lead.oport_autor ? 'por ' + resolveDisplayName(lead.oport_autor) : '';
    const quando = lead.oport_at ? (parseSqlDate(String(lead.oport_at)) || new Date(lead.oport_at)) : null;
    const dia = quando && !isNaN(quando) ? ' em ' + quando.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '';
    const titulo = `Oportunidade: valor apresentado${quem ? ' ' + quem : ''}${dia}${lead.oport_procedimento ? ' · ' + lead.oport_procedimento : ''}`;
    return `<div class="tag tag-oportunidade" title="${escapeHtml(titulo)}"><i class="fa-solid fa-lightbulb"></i> ${escapeHtml(valor)}${lead.oport_procedimento ? ' · ' + escapeHtml(lead.oport_procedimento) : ''}</div>`;
}

function renderBoard() {
updateKanbanEntradaBadge();
renderKanbanColumns();
document.querySelectorAll('#kanban-board .card-list').forEach(col => col.innerHTML = '');

// Popular filtro de responsáveis com TODOS os atendentes cadastrados (não só
// quem já tem lead atribuído — senão quem ainda não recebeu nenhum lead some do filtro).
const ownerSelect = document.getElementById('filter-owner');
if (ownerSelect) {
const currentOwnerVal = ownerSelect.value;
let owners = (typeof displayNamesMap !== 'undefined' && Object.keys(displayNamesMap).length > 0)
    ? Object.keys(displayNamesMap)
    : Array.from(new Set(leads.filter(l => l.owner_id).map(l => l.owner_id)));

owners = owners.sort((a, b) => resolveDisplayName(a).localeCompare(resolveDisplayName(b)));

let optionsHTML = '<option value="">Todos</option>';
owners.forEach(owner => {
optionsHTML += `<option value="${escapeHtml(owner)}">${escapeHtml(resolveDisplayName(owner))}</option>`;
});

if (ownerSelect.innerHTML !== optionsHTML) {
ownerSelect.innerHTML = optionsHTML;
ownerSelect.value = currentOwnerVal; // Restore selection if it existed
}
}

// Popular filtro de Origem dinamicamente a partir dos leads reais — antes era uma
// lista fixa no HTML, então uma origem nova (ex: um canal de anúncio diferente)
// ficava invisível no filtro mesmo estando nos leads. A comparação em renderBoard
// é por prefixo (startsWith), então agrupamos "Meta Ads: Campanha X" sob a família
// "Meta Ads" — senão o dropdown vira uma lista enorme de nomes de campanha.
const origemSelect = document.getElementById('filter-origem');
if (origemSelect) {
const currentOrigemVal = origemSelect.value;
const origemFamilies = Array.from(new Set(
    leads.filter(l => l.origem).map(l => {
        const o = l.origem.trim();
        const idx = o.indexOf(':');
        return idx > -1 ? o.slice(0, idx).trim() : o;
    })
)).sort((a, b) => a.localeCompare(b));

let origemOptionsHTML = '<option value="">Todas as origens</option>';
origemFamilies.forEach(origem => {
origemOptionsHTML += `<option value="${escapeHtml(origem)}">${escapeHtml(origem)}</option>`;
});

if (origemSelect.innerHTML !== origemOptionsHTML) {
origemSelect.innerHTML = origemOptionsHTML;
origemSelect.value = currentOrigemVal;
}
}

// As abas "Todos os Leads / Meus Leads" saíram (21/12/2026): o funil abre sempre
// geral; ver só os seus é pela pílula Responsável. Limpa a aba "Meus" guardada
// de antes, senão quem a usava abriria filtrado sem ver o porquê.
if (!_kanbanTabInitialized) {
    _kanbanTabInitialized = true;
    localStorage.removeItem('kanban_active_tab');
}

// Aplicar Filtros (Fase 1.2)
const searchVal = (document.getElementById('filter-search')?.value || '').toLowerCase();
const ownerVal = document.getElementById('filter-owner')?.value || '';
const origemVal = document.getElementById('filter-origem')?.value || '';
const tempVal = document.getElementById('filter-temp')?.value || '';
kfMostrarPeriodo();
const dateStart = document.getElementById('filter-date-start')?.value || '';
const dateEnd = document.getElementById('filter-date-end')?.value || '';
const hasSchedule = document.getElementById('filter-has-schedule')?.checked || false;

const activePipelineId = getCurrentPipeline().id;
const filteredLeads = leads.filter(lead => {
if (leadPipelineId(lead) !== activePipelineId) return false;
// Busca textual
if (searchVal) {
const nome = (lead.nome || '').toLowerCase();
const tel = (lead.telefone || '').toLowerCase();
if (!nome.includes(searchVal) && !tel.includes(searchVal)) return false;
}
// Responsável
if (ownerVal && lead.owner_id !== ownerVal) return false;
// Temperatura (temperatura.js)
if (tempVal) {
    const tt = typeof leadTemperatura === 'function' ? leadTemperatura(lead) : null;
    if (!tt || tt.nivel !== tempVal) return false;
}
// Origem — prefixo, não igualdade: lead de anúncio vem como "Meta Ads: <título do anúncio>",
// então "Meta Ads" tem que casar com isso também. As demais origens são exatas e o startsWith cobre.
if (origemVal) {
    const o = (lead.origem || '').toLowerCase();
    if (!o.startsWith(origemVal.toLowerCase())) return false;
}
// Apenas Agendados (checa se está na coluna Agendado ou tem agendamento)
if (hasSchedule && lead.column !== 'col-agendado' && !lead.agendamento) return false;
// Filtro de data (data de criação do lead)
if (dateStart || dateEnd) {
const rawDate = (lead.created_at || '');
const leadDate = rawDate.includes('T') ? rawDate.split('T')[0] : rawDate.split(' ')[0];
if (leadDate) {
if (dateStart && leadDate < dateStart) return false;
if (dateEnd && leadDate > dateEnd) return false;
}
}
return true;
});

// Ordenação dos cards (seletor "Ordenar cards" — persistido em localStorage).
const sortKey = localStorage.getItem('kanban-sort') || 'created_desc';
const sortSel = document.getElementById('kanban-sort');
if (sortSel && sortSel.value !== sortKey) sortSel.value = sortKey;
// Faixa de indicadores no topo (funil-indicadores.js): conta sobre os leads já
// filtrados lá em cima; clicar num indicador filtra os cards por ele.
const fiOpcoes = {
    valorDe: (l) => leadEffectiveValue(l) || oportunidadeValor(l),
    esperaDe: (() => {
        const porFone = new Map();
        (typeof allChatsList !== 'undefined' ? allChatsList : []).forEach(c => {
            const k = String(c.phone || '').replace(/\D/g, '').slice(-8);
            if (k && !porFone.has(k)) porFone.set(k, c); // a mais recente (o contato pode ter conversa em dois números)
        });
        return (l) => {
            const k = String(l.telefone || '').replace(/\D/g, '').slice(-8);
            return k ? kanbanEsperaDoLead(porFone.get(k)) : null;
        };
    })()
};
if (typeof renderFunilIndicadores === 'function') renderFunilIndicadores(filteredLeads, fiOpcoes);
const fiAtivo = typeof funilIndicadorAtivo === 'function' ? funilIndicadorAtivo() : null;
const fiFiltro = fiAtivo && window.FUNIL_INDICADORES ? FUNIL_INDICADORES.filtroDoIndicador(fiAtivo, fiOpcoes) : null;
const sortedLeads = sortLeadsForBoard(fiFiltro ? filteredLeads.filter(fiFiltro) : filteredLeads, sortKey);
kfContarFiltros();
const cardsNaColuna = {};
const ocultosNaColuna = {};

sortedLeads.forEach(lead => {
// Coluna que não existe neste funil (ex.: id antigo) cai na Entrada em vez de sumir.
const col = document.querySelector(`#kanban-board .card-list[id="${CSS.escape(lead.column || '')}"]`)
    || document.getElementById('col-entrada');
if (col) {
if (!kanbanSempreVisiveis.has(lead.id)) {
    const jaTem = cardsNaColuna[col.id] || 0;
    if (jaTem >= (kanbanLimitePorColuna[col.id] || KANBAN_CARDS_POR_VEZ)) {
        ocultosNaColuna[col.id] = (ocultosNaColuna[col.id] || 0) + 1;
        return;
    }
    cardsNaColuna[col.id] = jaTem + 1;
}
const card = document.createElement('div');
// Dentro de "Follow Up" (col-perdido), diferencia visualmente quem foi
// descartado de vez (tag "descartado") de quem ainda está na cadência
// automática ativa — sem isso os dois pareciam exatamente iguais no board.
const leadTagList = (typeof parseLeadTags === 'function') ? parseLeadTags(lead.tags) : [];
const isDiscarded = lead.column === 'col-perdido' && leadTagList.includes('descartado');
card.className = 'card' + (isDiscarded ? ' card--discarded' : '');
card.draggable = false;
card.id = `card-${lead.id}`;
card.addEventListener('pointerdown', (e) => startKanbanCardDrag(e, lead.id, card));
card.addEventListener('contextmenu', (e) => openCardContextMenu(e, lead.id));

// 1. Procedimento de Interesse (Extração com fallback inteligente)
let procedimentoName = '';
const orcItems = parseOrcamentoArray(lead.orcamento);
if (orcItems.length > 0) {
procedimentoName = orcItems[orcItems.length - 1].procedimento || '';
if (orcItems.length > 1) procedimentoName += ` (+${orcItems.length - 1})`;
}
if (!procedimentoName && lead.notas) {
const keywords = ["Botox", "Preenchimento", "Harmonização", "Bioestimulador", "Limpeza de pele", "Laser", "Depilação", "Corporal"];
const found = keywords.find(kw => lead.notas.toLowerCase().includes(kw.toLowerCase()));
if (found) {
procedimentoName = found;
}
}
if (!procedimentoName) {
procedimentoName = 'Procedimento a definir';
}
const temProcedimento = procedimentoName !== 'Procedimento a definir';
procedimentoName = escapeHtml(procedimentoName);

// 2. Tempo de Inatividade / Idade do Lead
let daysSince = 'Recente';
if (lead.created_at) {
const createdDate = parseSqlDate(lead.created_at);
// Math.floor (não ceil): um lead de hoje tem que dar "Hoje", não "1d atrás".
// Sem Math.abs: se o horário vier levemente no futuro (clock skew), continua "Hoje".
const diffDays = Math.floor((new Date() - createdDate) / 86400000);
daysSince = diffDays <= 0 ? 'Hoje' : `${diffDays}d atrás`;
}

// 3. Indicadores de Metadados
let metadataIconsHTML = '';
if (lead.notas) {
metadataIconsHTML += `<i class="fa-regular fa-note-sticky" style="color: var(--accent-warning); margin-right: 4px;" title="Possui observações salvas"></i> `;
}
if (orcItems.length > 0) {
metadataIconsHTML += `<i class="fa-solid fa-file-invoice-dollar" style="color: var(--accent-primary); margin-right: 4px;" title="Orçamento Gerado"></i> `;
}
if (lead.agendamento) {
metadataIconsHTML += `<i class="fa-regular fa-calendar-check" style="color: #2dd4bf; margin-right: 4px;" title="Agendamento Marcado: ${lead.agendamento.data} às ${lead.agendamento.hora}"></i> `;
}
        let unreadBadge = '';
        let leadChat = null;
        if (typeof allChatsList !== 'undefined' && lead.telefone) {
            const chat = allChatsList.find(c => {
                if (typeof isSamePhone === 'function') {
                    return isSamePhone(c.phone, lead.telefone);
                }
                return c.phone === lead.telefone;
            });
            leadChat = chat || null;
            const count = chat ? Number(chat.unread_count || 0) : 0;
            if (count > 0) {
                unreadBadge = `<span class="kc-unread" onclick="openChatForLead('${lead.telefone}', '${lead.id}')" title="${count} mensagem(ns) não lida(s) — abrir conversa"><i class="fa-brands fa-whatsapp"></i> ${count > 999 ? '999+' : count}</span>`;
            }
        }
        

        // Urgência e última mensagem: o card diz quem espera resposta e há quanto
        // tempo, em vez de só a idade do lead (que era "Hoje" em quase todos).
        const espera = kanbanEsperaDoLead(leadChat);
        if (espera) card.classList.add('card--espera-' + espera.nivel);
        const ultimaMsgHTML = kanbanUltimaMensagemHTML(leadChat);

        let tagsBadges = '';
if (lead.tags && typeof parseLeadTags === 'function') {
const leadTags = parseLeadTags(lead.tags);
tagsBadges = leadTags.map(tagId => getTagBadgeHTML(tagId)).join(' ');
}

const avatarHTML = typeof renderAvatarHTML === 'function' 
? renderAvatarHTML(lead.nome, null, 'online', 34) 
: '';

const isMetaAd = lead.origem && (lead.origem.includes('Meta Ads') || lead.origem.includes('Anúncio'));
// Com o anúncio identificado no catálogo, o badge mostra a campanha (o caminho
// completo campanha › conjunto › anúncio fica no tooltip e na ficha do lead).
const adAttr = leadAdAttribution(lead);
// A origem virou um ícone só (o texto completo fica no tooltip): o chip
// "Meta Ads: Converse conosco" se repetia em quase todo card e ocupava uma linha.
const origemTitulo = adAttr && adAttr.campaign
? `Origem: ${adAttributionPath(adAttr)}`
: `Origem: ${lead.origem || 'não informada'}`;
const origemIcone = (adAttr && adAttr.campaign) || isMetaAd
? '<i class="fa-brands fa-meta"></i>'
: /whats/i.test(lead.origem || '')
? '<i class="fa-brands fa-whatsapp"></i>'
: /insta|bio/i.test(lead.origem || '')
? '<i class="fa-brands fa-instagram"></i>'
: /google/i.test(lead.origem || '')
? '<i class="fa-brands fa-google"></i>'
: /indica/i.test(lead.origem || '')
? '<i class="fa-solid fa-user-group"></i>'
: '<i class="fa-solid fa-bullhorn"></i>';
const origemBadgeHTML = `<span class="card-origem-icon" title="${escapeHtml(origemTitulo)}">${origemIcone}</span>`;

let valorBadgeHTML = '';
if (lead.valor_recebido) {
valorBadgeHTML = `<div class="tag" style="background: rgba(16, 185, 129, 0.12); color: #34d399; font-weight: 600; margin-top: 0;"><i class="fa-solid fa-dollar-sign"></i> R$ ${parseFloat(lead.valor_recebido).toFixed(2).replace('.', ',')}</div>`;
}

const agendaBadgeHTML = agendaSeloHTML(lead);
const parouBadgeHTML = parouEmSeloHTML(lead);
const oportBadgeHTML = oportunidadeSeloHTML(lead);

let ownerTag = '';
if (lead.owner_id) {
const ownerAvatarHTML = typeof renderAvatarHTML === 'function'
? renderAvatarHTML(resolveDisplayName(lead.owner_id), avatarMap[lead.owner_id] || null, null, 18)
: '';
ownerTag = `<span class="kc-dono" title="Responsável: ${escapeHtml(resolveDisplayName(lead.owner_id))}">${ownerAvatarHTML}</span>`;
}

// Card (17/12/2026): nome e não lidas no topo, última mensagem em balão,
// próxima ação, selos e um rodapé com origem, responsável, ícones e tempo.
const chipsHTML = [oportBadgeHTML, parouBadgeHTML, agendaBadgeHTML, valorBadgeHTML, tagsBadges].filter(x => x && x.trim()).join('');
const tempoHTML = espera
? `<span class="card-espera is-${espera.nivel}" title="Paciente esperando resposta há ${espera.label}"><i class="fa-regular fa-hourglass-half"></i> Esperando ${espera.label}</span>`
: `<span class="kc-tempo" title="Tempo desde a entrada"><i class="fa-regular fa-clock"></i> ${daysSince}</span>`;
// Temperatura (temperatura.js): ícone antes do nome, motivo no tooltip.
const temp = typeof leadTemperatura === 'function' ? leadTemperatura(lead) : null;
const TEMP_ICONE = { quente: 'fa-solid fa-fire', morno: 'fa-solid fa-temperature-half', frio: 'fa-regular fa-snowflake', sem: 'fa-solid fa-ban' };
const tempHTML = temp ? `<span class="kc-temp is-${temp.nivel}" title="${escapeHtml(temp.rotulo + ': ' + temp.motivo)}"><i class="${TEMP_ICONE[temp.nivel]}"></i></span>` : '';
card.innerHTML = `
<button class="card-options-btn" onclick="toggleCardDropdown(event, '${lead.id}')" title="Opções"><i class="fa-solid fa-ellipsis-vertical"></i></button>

<div class="kc-head">
${avatarHTML}
<div class="kc-id">
<div class="kc-nome-linha">${tempHTML}<div class="card-title" title="${escapeHtml(lead.nome)}">${escapeHtml(lead.nome)}</div>${unreadBadge}</div>
<div class="kc-proc${temProcedimento ? '' : ' is-vazio'}">${temProcedimento ? '<i class="fa-solid fa-spa"></i> ' : ''}${procedimentoName}</div>
</div>
</div>

${ultimaMsgHTML}
${typeof proxAcaoSeloHTML === 'function' ? proxAcaoSeloHTML(lead) : ''}
${chipsHTML ? `<div class="kc-chips">${chipsHTML}</div>` : ''}

<div class="kc-rodape">
${origemBadgeHTML}
${ownerTag}
${metadataIconsHTML.trim() ? `<span class="kc-meta">${metadataIconsHTML}</span>` : ''}
${tempoHTML}
</div>
`;
col.appendChild(card);
}
});

Object.entries(ocultosNaColuna).forEach(([colId, n]) => {
    const col = document.getElementById(colId);
    if (!col) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kanban-mais';
    btn.textContent = `Mostrar mais ${Math.min(n, KANBAN_CARDS_POR_VEZ)} · faltam ${n}`;
    btn.addEventListener('click', () => kanbanMostrarMais(colId));
    col.appendChild(btn);
});

// Coluna sem nenhum lead: mostra um aviso em vez de ficar em branco.
document.querySelectorAll('#kanban-board .card-list').forEach(col => {
    if (col.children.length === 0) {
        col.innerHTML = `<div class="kanban-column-empty">
            <span>Nenhum lead aqui ainda</span>
        </div>`;
    }
});

// Contadores e soma de oportunidades por etapa: os mesmos leads que os filtros
// deixam na tela (funil, período, responsável, origem, busca), contando também
// os cards ainda não carregados no "ver mais" da coluna.
const pipelineLeads = filteredLeads;
const esperandoPorEtapa = kanbanContarEsperando(pipelineLeads);
getCurrentPipeline().stages.forEach(stage => {
const suffix = stage.id.replace(/^col-/, '');
const columnLeads = pipelineLeads.filter(l => l.column === stage.id);
const count = columnLeads.length;

const waitEl = document.getElementById('waiting-' + suffix);
if (waitEl) {
const n = esperandoPorEtapa[stage.id] || 0;
waitEl.innerHTML = `<i class="fa-regular fa-hourglass-half"></i> ${n} esperando resposta`;
waitEl.style.display = n > 0 ? 'inline-flex' : 'none';
}

const countEl = document.getElementById('count-' + suffix);
if (countEl) {
countEl.innerText = count === 1 ? '1 paciente' : `${count} pacientes`;
}

let totalVal = 0;
columnLeads.forEach(l => {
let val = 0;
if (l.valor_recebido) {
val = parseFloat(l.valor_recebido) || 0;
} else {
val = valorOrcamento(l.orcamento);
}
// Sem orçamento: conta o valor apresentado na conversa (fora de Ganho).
if (!val && stage.id !== 'col-ganho') val = oportunidadeValor(l);
totalVal += val;
});

const valEl = document.getElementById('value-' + suffix);
if (valEl) {
if (totalVal > 0) {
valEl.innerText = totalVal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + ' em oportunidades';
valEl.style.display = 'inline';
} else {
valEl.style.display = 'none';
}
}
});
}

// === DRAG AND DROP LOGIC ===
let draggedCardId = null;
let sourceColumnId = null;

// Arrastar os cards do Kanban via Pointer Events em vez do drag-and-drop
// nativo do HTML5 — o preview nativo (e o evento "drag" que atualizaria um
// fantasma customizado) é inconsistente demais entre navegadores (fica
// minúsculo, apagado, ou simplesmente não dispara). Pointer events são o
// mesmo mecanismo já usado (e comprovadamente confiável) no drag do dashboard.
let kanbanPointerDrag = null;
let kanbanDragGhost = null;
let kanbanDragLayer = null;
let kanbanHoveredColumn = null;
const KANBAN_DRAG_THRESHOLD = 6; // px — abaixo disso ainda conta como clique (ex: no "..." do card)

function startKanbanCardDrag(event, id, card) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.target.closest('.card-options-btn') || event.target.closest('.card-prox-acao')) return;
    const rect = card.getBoundingClientRect();
    kanbanPointerDrag = {
        id,
        card,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
        rect,
        moving: false
    };
}

function updateKanbanCardDrag(event) {
    if (!kanbanPointerDrag) return;
    const state = kanbanPointerDrag;

    if (!state.moving) {
        if (Math.abs(event.clientX - state.startX) < KANBAN_DRAG_THRESHOLD &&
            Math.abs(event.clientY - state.startY) < KANBAN_DRAG_THRESHOLD) return;

        // Só a partir daqui é um arraste de verdade (passou do limiar) — um
        // clique simples (ex: no botão "...") nunca chega a criar o fantasma.
        state.moving = true;
        draggedCardId = state.id;
        sourceColumnId = leads.find(l => l.id === state.id).column;
        state.card.classList.add('dragging');
        document.body.classList.add('kanban-dragging-body');
        state.card.setPointerCapture?.(state.pointerId);

        // Camada que contém o fantasma: fixed + inset:0 + overflow:hidden, então
        // por mais que o card seja arrastado pra fora da tela ele nunca aumenta a
        // largura do documento (era isso que "compactava" o site na horizontal).
        kanbanDragLayer = document.createElement('div');
        kanbanDragLayer.className = 'kanban-drag-layer';
        document.body.appendChild(kanbanDragLayer);

        kanbanDragGhost = state.card.cloneNode(true);
        kanbanDragGhost.removeAttribute('id');
        // O clone herda a classe "dragging" do original, e
        // ".card.dragging { visibility: hidden }" deixaria o fantasma invisível.
        kanbanDragGhost.classList.remove('dragging');
        kanbanDragGhost.classList.add('kanban-drag-ghost');
        kanbanDragGhost.style.width = `${state.rect.width}px`;
        kanbanDragLayer.appendChild(kanbanDragGhost);
    }

    if (!kanbanDragGhost) return;
    const x = event.clientX - state.offsetX;
    const y = event.clientY - state.offsetY;
    kanbanDragGhost.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(2deg) scale(1.04)`;

    // Destaca a coluna que está por baixo do cursor agora.
    const stack = document.elementsFromPoint(event.clientX, event.clientY);
    const under = stack.find(el => el !== kanbanDragGhost && !kanbanDragGhost.contains(el));
    const targetColumn = under ? under.closest('.card-list') : null;
    if (kanbanHoveredColumn && kanbanHoveredColumn !== targetColumn) {
        kanbanHoveredColumn.classList.remove('kanban-drop-hover');
    }
    if (targetColumn) targetColumn.classList.add('kanban-drop-hover');
    kanbanHoveredColumn = targetColumn;
}

function finishKanbanCardDrag(event) {
    if (!kanbanPointerDrag) return;
    const state = kanbanPointerDrag;
    if (state.moving) {
        state.card.classList.remove('dragging');
        document.body.classList.remove('kanban-dragging-body');
        if (kanbanDragGhost) { kanbanDragGhost.remove(); kanbanDragGhost = null; }
        if (kanbanDragLayer) { kanbanDragLayer.remove(); kanbanDragLayer = null; }
        if (kanbanHoveredColumn) {
            const targetColumnId = kanbanHoveredColumn.id;
            kanbanHoveredColumn.classList.remove('kanban-drop-hover');
            kanbanHoveredColumn = null;
            drop(event, targetColumnId);
        }
    } else {
        // Was a click (not a drag) — open lead profile
        if (!event.target.closest('.card-options-btn') && !event.target.closest('.card-dropdown')) {
            openLeadProfile(state.id);
        }
    }
    kanbanPointerDrag = null;
}

document.addEventListener('pointermove', updateKanbanCardDrag);
document.addEventListener('pointerup', finishKanbanCardDrag);
document.addEventListener('pointercancel', finishKanbanCardDrag);

// Mantido só porque as colunas ainda têm ondragover="allowDrop(event)" no HTML
// (inofensivo, nunca dispara pros nossos cards já que não são mais
// draggable=true — só existe pra não estourar erro se algo externo arrastado
// passar por cima do board).
function allowDrop(ev) {
    ev.preventDefault();
}

function drop(ev, targetColumnId) {
ev.preventDefault();
if (!draggedCardId || targetColumnId === sourceColumnId) return;

const leadIndex = leads.findIndex(l => l.id === draggedCardId);

// Atualiza estado e banco de dados imediatamente para garantir que o estágio foi alterado
leads[leadIndex].column = targetColumnId;
kanbanSempreVisiveis.add(draggedCardId);
renderBoard();
updateLeadColumnOnServer(draggedCardId, targetColumnId);

// renderBoard() reconstrói o card do zero na nova coluna — adiciona uma
// animação de "encaixe" nele pra dar a sensação de movimento suave em vez de
// simplesmente aparecer pronto na nova posição.
const droppedCard = document.getElementById(`card-${draggedCardId}`);
if (droppedCard) {
    droppedCard.classList.add('card-landing');
    droppedCard.addEventListener('animationend', () => droppedCard.classList.remove('card-landing'), { once: true });
}

// Se moveu para agendado, comemora e só então abre o modal de integração.
// O modal cobre quase toda a tela com um overlay escuro assim que abre — disparar
// os dois no mesmo instante fazia o confete "sumir" atrás do formulário mal
// dava tempo de aparecer. Um pequeno atraso deixa a comemoração visível primeiro.
if (targetColumnId === 'col-agendado') {
celebrateAgendamento();
setTimeout(() => openAgendamentoModal(draggedCardId), 400);
}
// Se moveu para orçado, abre o modal de orçamento (Fase 2.1)
else if (targetColumnId === 'col-orcado') {
if (typeof openOrcamentoModal === 'function') {
openOrcamentoModal(draggedCardId);
}
}
// Se moveu para ganho, abre o modal de edição para registrar o Valor Recebido (Fase 1.5)
else if (targetColumnId === 'col-ganho') {
openNotesModal(draggedCardId);
}
}

// === AUTOCOMPLETE DE PACIENTES EXISTENTES NO AGENDAMENTO ===
let _buscaTimer = null; // Debounce para não chamar a API a cada letra
window.selectedPatientId = null; // Guardar ID do paciente se for existente

function buscarPacienteExistente(termo) {
const dropdown = document.getElementById('ag-patient-dropdown');
if (!dropdown) return;

window.selectedPatientId = null; // Reseta sempre que digitar algo

if (!termo || termo.length < 2) {
dropdown.style.display = 'none';
return;
}

// Mostra estado de carregando
dropdown.innerHTML = `<div style="padding:0.8rem 1rem; color:var(--text-muted); font-size:0.85rem;"><span class="amicro-loader"><span></span><span></span><span></span></span> Buscando pacientes...</div>`;
dropdown.style.display = 'block';

// Debounce: aguarda 500ms após o usuário parar de digitar para chamar a API
clearTimeout(_buscaTimer);
_buscaTimer = setTimeout(async () => {
try {
const _buscaUnidadeId = typeof getSelectedUnidadeId === 'function' ? getSelectedUnidadeId() : '';
const res = await fetch('/api/buscar-paciente?nome=' + encodeURIComponent(termo) + (_buscaUnidadeId ? '&unidade_id=' + encodeURIComponent(_buscaUnidadeId) : ''));
const data = await res.json();
const pacientes = data.pacientes || [];

// Também busca nos leads locais do CRM (instantâneo)
const termoLower = termo.toLowerCase();
const termoDigits = termo.replace(/\D/g, '');
const doLeads = (leads || [])
.filter(l => (l.nome && l.nome.toLowerCase().includes(termoLower)) || (termoDigits.length >= 3 && (l.telefone || '').replace(/\D/g, '').includes(termoDigits)))
.map(l => ({ nome: l.nome, telefone: l.telefone || '', fonte: 'CRM' }));

// Junta resultados (Amigo App + CRM local), sem duplicatas
const vistos = new Set(doLeads.map(l => l.nome.toLowerCase()));
const doAmigo = pacientes
.filter(p => !vistos.has(p.nome.toLowerCase()))
.map(p => ({ id: p.id, nome: p.nome, telefone: p.telefone || '', email: p.email || '', born: p.born || '', fonte: 'Amigo App' }));

const todos = [...doLeads, ...doAmigo];

const novoRow = `<div class="agx-pac-item agx-pac-new" onclick="document.getElementById('ag-patient-dropdown').style.display='none'; window.selectedPatientId=null;">
<i class="fa-solid fa-plus" style="font-size:0.72rem;"></i> Cadastrar novo paciente${termo ? ': “' + termo.replace(/</g, '&lt;').trim() + '”' : ''}</div>`;

if (todos.length === 0) {
dropdown.innerHTML = `<div style="padding:0.8rem 1rem; color:var(--text-muted); font-size:0.85rem;"><i class="fa-solid fa-user-slash"></i> Nenhum paciente encontrado.</div>` + novoRow;
return;
}

const fmtBorn = (b) => {
if (!b) return '';
const s = String(b).split('T')[0];
const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
return m ? ` · <i class="fa-regular fa-cake-candles" style="font-size:0.7rem;"></i> ${m[3]}/${m[2]}/${m[1]}` : '';
};

dropdown.innerHTML = todos.map(r => `
<div class="agx-pac-item" onclick="selecionarPaciente('${r.nome.replace(/'/g, "\\'")}', '${(r.telefone || '').replace(/'/g, "\\'")}', '${r.id || ''}', '${(r.email || '').replace(/'/g, "\\'")}', '${(r.born || '').replace(/'/g, "\\'")}')"
style="padding: 0.6rem 0.7rem; cursor: pointer; border-radius: 7px; transition: background 0.15s;"
onmouseover="this.style.background='var(--bg-hover)'" onmouseout="this.style.background='transparent'">
<div style="font-weight: 600; color: var(--text-main); font-size:0.85rem;">${r.nome}</div>
<div style="font-size: 0.78rem; color: var(--text-muted); margin-top:1px;">
<i class="fa-solid fa-phone" style="font-size:0.7rem;"></i> ${r.telefone || 'Sem telefone'}${fmtBorn(r.born)}
&nbsp;<span style="background: ${r.fonte === 'CRM' ? 'color-mix(in srgb, var(--accent-primary) 18%, transparent)' : 'rgba(251,146,60,0.2)'}; color: ${r.fonte === 'CRM' ? 'var(--accent-primary)' : '#fb923c'}; font-size:0.68rem; padding: 1px 6px; border-radius: 4px;">${r.fonte}</span>
</div>
</div>
`).join('') + novoRow;

} catch(e) {
dropdown.innerHTML = `<div style="padding:0.8rem 1rem; color:var(--accent-danger); font-size:0.85rem;"><i class="fa-solid fa-triangle-exclamation"></i> Erro ao buscar. Tente novamente.</div>`;
}
}, 500);
}

function selecionarPaciente(nome, telefone, id = '', email = '', born = '') {
const nameInput = document.getElementById('ag-patient-name');
const phoneInput = document.getElementById('ag-patient-phone');
const emailInput = document.getElementById('ag-patient-email');
const bornInput = document.getElementById('ag-patient-born');
const dropdown = document.getElementById('ag-patient-dropdown');

if (nameInput) nameInput.value = nome;
if (phoneInput) phoneInput.value = telefone;
if (emailInput && email) emailInput.value = email;
if (bornInput && born) {
// Formata data caso precise (geralmente YYYY-MM-DD para input date)
try {
bornInput.value = born.split('T')[0];
} catch(e) {
bornInput.value = born;
}
}

if (dropdown) dropdown.style.display = 'none';

window.selectedPatientId = id || null;
}

// Fecha o dropdown ao clicar fora
document.addEventListener('click', (e) => {
const dd = document.getElementById('ag-patient-dropdown');
const input = document.getElementById('ag-patient-name');
if (dd && input && !dd.contains(e.target) && e.target !== input) {
dd.style.display = 'none';
}
});



function openLeadChat(phone, name) {
    if (!phone) {
        if (typeof customAlert === 'function') {
            customAlert("Este lead não possui um número de WhatsApp cadastrado.");
        } else {
            alert("Este lead não possui um número de WhatsApp cadastrado.");
        }
        return;
    }
    const cleanPhone = phone.replace(/\D/g, '');
    switchTab('chat');
    openChat(cleanPhone, name || ('Contato ' + cleanPhone));
}

// === BUSCA GLOBAL DE PACIENTE (barra superior, presente em todas as páginas) ===
// Formas de um telefone pra comparar com o que foi digitado: só dígitos, com e
// sem o 55, e com e sem o 9º dígito (a Meta grava 556193119105; a equipe digita
// 61 99311-9105). Assim acha pelo número inteiro em qualquer formato ou pelo final.
function telefoneFormasBusca(tel) {
    const d = String(tel || '').replace(/\D/g, '');
    if (!d) return [];
    const formas = new Set([d]);
    const semPais = d.startsWith('55') && d.length >= 12 ? d.slice(2) : d;
    formas.add(semPais);
    if (semPais.length === 10) formas.add(semPais.slice(0, 2) + '9' + semPais.slice(2));      // sem 9 -> com 9
    if (semPais.length === 11 && semPais[2] === '9') formas.add(semPais.slice(0, 2) + semPais.slice(3)); // com 9 -> sem 9
    return [...formas];
}
function telefoneBateBusca(tel, digitos) {
    if (!digitos) return false;
    const alvo = digitos.startsWith('55') && digitos.length >= 12 ? digitos.slice(2) : digitos;
    const alvos = new Set([digitos, alvo]);
    if (alvo.length === 11 && alvo[2] === '9') alvos.add(alvo.slice(0, 2) + alvo.slice(3));
    if (alvo.length === 10) alvos.add(alvo.slice(0, 2) + '9' + alvo.slice(2));
    if (alvo.length === 9 && alvo[0] === '9') alvos.add(alvo.slice(1));
    const formas = telefoneFormasBusca(tel);
    for (const a of alvos) if (formas.some(f => f.includes(a))) return true;
    return false;
}

// --- Ferramentas do sistema na mesma busca (16/12/2026) ---
// Cada tela/ação do CRM com nome, ícone, uma linha de descrição e apelidos que a
// equipe costuma usar. "acao" roda no index.html; no Financeiro (historico.html),
// o que não existe lá navega pro index.
const FERRAMENTAS_BUSCA = [
    { nome: 'Hoje', icone: 'fa-regular fa-sun', desc: 'Resumo do dia', chaves: 'inicio resumo dia briefing', acao: "switchTab('hoje')" },
    { nome: 'Atendimento', icone: 'fa-regular fa-comment-dots', desc: 'Conversas do WhatsApp', chaves: 'chat whatsapp conversas mensagens inbox', acao: "switchTab('chat')" },
    { nome: 'CRM Vendas', icone: 'fa-solid fa-briefcase', desc: 'Kanban do funil de vendas', chaves: 'kanban funil pipeline leads etapas vendas', acao: "switchTab('kanban')" },
    { nome: 'Agenda Completa', icone: 'fa-regular fa-calendar-days', desc: 'Agenda dos profissionais', chaves: 'agenda calendario horarios consultas', acao: "switchTab('agenda')" },
    { nome: 'Agendamentos', icone: 'fa-regular fa-calendar-check', desc: 'Histórico de agendamentos e quem marcou', chaves: 'agendados marcacoes historico', acao: "switchTab('agendamentos')" },
    { nome: 'Contatos', icone: 'fa-solid fa-address-book', desc: 'Base de contatos do WhatsApp', chaves: 'contatos base pacientes lista publicos', acao: "switchTab('contatos')" },
    { nome: 'Dashboard', icone: 'fa-solid fa-chart-line', desc: 'Números e gráficos', chaves: 'dashboard graficos metricas relatorio indicadores', acao: "switchTab('dashboard')" },
    { nome: 'Onde trava', icone: 'fa-solid fa-filter-circle-xmark', desc: 'Etapas paradas e quem espera resposta', chaves: 'onde trava gargalo parados funil esperando resposta conversao anuncios', acao: "switchTab('travas')" },
    { nome: 'Fluxos', icone: 'fa-solid fa-diagram-project', desc: 'Automações e follow-up', chaves: 'fluxos automacao follow-up followup lembretes', acao: "switchTab('fluxos')" },
    { nome: 'Mídias', icone: 'fa-solid fa-photo-film', desc: 'Fotos e vídeos para enviar aos leads', chaves: 'midias fotos videos imagens biblioteca antes depois', acao: "switchTab('midias')" },
    { nome: 'Procedimentos', icone: 'fa-solid fa-tags', desc: 'Procedimentos e valores que a IA informa', chaves: 'procedimentos precos valores tabela de precos', acao: "switchTab('procedimentos')" },
    { nome: 'Suplementos', icone: 'fa-solid fa-capsules', desc: 'Para que serve, composição e valor', chaves: 'suplementos capsulas formulas', acao: "switchTab('suplementos')" },
    { nome: 'Segundo Cérebro', icone: 'fa-solid fa-brain', desc: 'Notas da clínica que a IA consulta', chaves: 'segundo cerebro notas conhecimento', acao: "switchTab('cerebro')" },
    { nome: 'Disparo de Mensagens', icone: 'fa-solid fa-paper-plane', desc: 'Campanhas de WhatsApp em massa', chaves: 'campanhas disparo templates envio em massa', acao: "switchTab('campanhas')" },
    { nome: 'UTMs', icone: 'fa-solid fa-bullseye', desc: 'Origem dos leads por campanha e canal', chaves: 'utm origem rastreio links', acao: "switchTab('origem-leads')" },
    { nome: 'ROI de Anúncios', icone: 'fa-brands fa-facebook', desc: 'Gasto do Meta Ads x consultas', chaves: 'roi anuncios meta ads facebook instagram gasto cpl', acao: "switchTab('marketing')" },
    { nome: 'Pós-Venda', icone: 'fa-solid fa-star', desc: 'Quem fechou e aguarda acompanhamento', chaves: 'pos venda posvenda relacionamento', acao: "switchTab('posvenda')" },
    { nome: 'Faltantes', icone: 'fa-solid fa-user-xmark', desc: 'Pacientes que faltaram', chaves: 'faltas faltou faltantes no-show', acao: "switchTab('faltantes')" },
    { nome: 'Sumidos', icone: 'fa-solid fa-user-clock', desc: 'Leads sem resposta há um tempo', chaves: 'sumidos inativos reativar', acao: "switchTab('sumidos')" },
    { nome: 'Aniversariantes', icone: 'fa-solid fa-cake-candles', desc: 'Aniversários no período', chaves: 'aniversario aniversariantes', acao: "switchTab('aniversariantes')" },
    { nome: 'Por Procedimento', icone: 'fa-solid fa-syringe', desc: 'Quem fez um procedimento específico', chaves: 'por procedimento pacientes que fizeram', acao: "switchTab('procedimento')" },
    { nome: 'Agente de IA', icone: 'fa-solid fa-wand-magic-sparkles', desc: 'Analista, follow-up, campanhas e funil', chaves: 'agente ia assistente analista gestor', acao: "switchTab('agente')" },
    { nome: 'Financeiro', icone: 'fa-solid fa-sack-dollar', desc: 'Recebimentos e contas a receber', chaves: 'financeiro pagamentos recebimentos caixa historico', acao: "switchTab('historico')" },
    { nome: 'Baixar Planilha', icone: 'fa-solid fa-file-csv', desc: 'Planilha financeira em CSV', chaves: 'planilha csv exportar excel baixar', acao: 'exportarCSVFinanceiro()' },
    { nome: 'Equipe', icone: 'fa-solid fa-circle-nodes', desc: 'Quem está online', chaves: 'equipe usuarios online atendentes', acao: 'openEquipeModal()', soIndex: true },
    { nome: 'Configurações', icone: 'fa-solid fa-gear', desc: 'Configurações do CRM', chaves: 'configuracoes ajustes preferencias senha perfil', acao: 'openSettingsModal()', soIndex: true },
    { nome: 'Configurar a Nati', icone: 'fa-solid fa-robot', desc: 'Agente de IA do WhatsApp', chaves: 'nati ia whatsapp robo prompt contexto agente do whatsapp', acao: 'openWhatsappAiSettingsModal()', soIndex: true, soAdmin: true },
];
const TOPBAR_ESCOPOS = { tudo: 'Tudo', pacientes: 'Pacientes', ferramentas: 'Ferramentas' };
function topbarSemAcento(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
function topbarEscopo() { const e = localStorage.getItem('crm_busca_escopo'); return TOPBAR_ESCOPOS[e] ? e : 'tudo'; }
function topbarEhAdmin() { return typeof loggedUser !== 'undefined' && loggedUser && (loggedUser.role === 'admin' || loggedUser.username === 'admin'); }
function buscarFerramentasTopbar(term) {
    const t = topbarSemAcento(term).trim();
    if (!t) return [];
    return FERRAMENTAS_BUSCA
        .filter(f => !f.soAdmin || topbarEhAdmin())
        .map(f => {
            const nome = topbarSemAcento(f.nome);
            const nota = nome.startsWith(t) ? 3 : nome.includes(t) ? 2 : (' ' + topbarSemAcento(f.chaves + ' ' + f.desc).replace(/[^a-z0-9]+/g, ' ')).includes(' ' + t) ? 1 : 0;
            return { f, nota };
        })
        .filter(x => x.nota > 0)
        .sort((a, b) => b.nota - a.nota)
        .map(x => x.f);
}
function abrirFerramentaTopbar(i) {
    const f = FERRAMENTAS_BUSCA[i];
    const dropdown = document.getElementById('topbar-patient-dropdown');
    const input = document.getElementById('topbar-patient-search');
    if (dropdown) dropdown.style.display = 'none';
    if (input) { input.value = ''; input.blur(); }
    if (!f) return;
    if (f.soIndex && window.location.pathname.includes('historico.html')) { window.location.href = 'index.html'; return; }
    try { new Function(f.acao)(); } catch (e) { console.error('ferramenta', f.nome, e); }
}
function topbarMontarEscopo() {
    const input = document.getElementById('topbar-patient-search');
    if (!input || document.getElementById('topbar-escopo-btn')) return;
    const caixa = input.parentElement;
    caixa.classList.add('tb-busca');
    const btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'topbar-escopo-btn'; btn.className = 'tb-escopo';
    btn.setAttribute('aria-haspopup', 'listbox'); btn.setAttribute('aria-expanded', 'false');
    const menu = document.createElement('div');
    menu.id = 'topbar-escopo-menu'; menu.className = 'tb-escopo-menu'; menu.setAttribute('role', 'listbox'); menu.hidden = true;
    const pintar = () => {
        const e = topbarEscopo();
        btn.innerHTML = `${TOPBAR_ESCOPOS[e]} <i class="fa-solid fa-chevron-down"></i>`;
        menu.innerHTML = Object.entries(TOPBAR_ESCOPOS).map(([k, v]) =>
            `<button type="button" role="option" class="tb-escopo-item${k === e ? ' is-ativo' : ''}" data-escopo="${k}" aria-selected="${k === e}">${v}</button>`).join('');
        input.placeholder = (e === 'ferramentas' ? 'Buscar tela ou ferramenta' : e === 'pacientes' ? 'Buscar paciente pelo nome ou número' : 'Buscar paciente ou ferramenta') + '  (Ctrl+K)';
        input.title = 'Atalho: Ctrl+K ou /';
    };
    btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        menu.hidden = !menu.hidden;
        btn.setAttribute('aria-expanded', String(!menu.hidden));
        btn.classList.toggle('is-aberto', !menu.hidden);
    });
    menu.addEventListener('click', (ev) => {
        const it = ev.target.closest('[data-escopo]');
        if (!it) return;
        ev.stopPropagation();
        localStorage.setItem('crm_busca_escopo', it.dataset.escopo);
        menu.hidden = true; btn.classList.remove('is-aberto'); btn.setAttribute('aria-expanded', 'false');
        pintar();
        input.focus();
        if (input.value.trim()) buscarPacienteTopbar(input.value);
    });
    document.addEventListener('click', (ev) => {
        if (!menu.hidden && !menu.contains(ev.target) && ev.target !== btn) { menu.hidden = true; btn.classList.remove('is-aberto'); btn.setAttribute('aria-expanded', 'false'); }
    });
    // Enter abre o primeiro resultado; seta pra baixo/cima anda pela lista.
    input.addEventListener('keydown', (ev) => {
        const dd = document.getElementById('topbar-patient-dropdown');
        const itens = dd ? [...dd.querySelectorAll('[data-tb-item]')] : [];
        if (!itens.length || dd.style.display === 'none') return;
        let i = itens.findIndex(el => el.classList.contains('is-foco'));
        if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
            ev.preventDefault();
            itens.forEach(el => el.classList.remove('is-foco'));
            i = ev.key === 'ArrowDown' ? (i + 1) % itens.length : (i <= 0 ? itens.length - 1 : i - 1);
            itens[i].classList.add('is-foco'); itens[i].scrollIntoView({ block: 'nearest' });
        } else if (ev.key === 'Enter') {
            ev.preventDefault();
            (itens[i >= 0 ? i : 0]).click();
        } else if (ev.key === 'Escape') {
            dd.style.display = 'none';
        }
    });
    pintar();
    caixa.appendChild(btn);
    caixa.appendChild(menu);
}
// Atalho: Ctrl+K (ou Cmd+K) de qualquer lugar; "/" quando não está digitando em outro campo.
document.addEventListener('keydown', (ev) => {
    const input = document.getElementById('topbar-patient-search');
    if (!input || input.offsetParent === null) return;
    const alvo = ev.target;
    const digitando = alvo && (alvo.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName));
    const ctrlK = (ev.ctrlKey || ev.metaKey) && !ev.altKey && (ev.key === 'k' || ev.key === 'K');
    if (ctrlK || (ev.key === '/' && !digitando && !ev.ctrlKey && !ev.metaKey && !ev.altKey)) {
        ev.preventDefault();
        input.focus();
        input.select();
        if (input.value.trim()) buscarPacienteTopbar(input.value);
    }
});
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', topbarMontarEscopo);
else topbarMontarEscopo();

function buscarPacienteTopbar(term) {
    const dropdown = document.getElementById('topbar-patient-dropdown');
    if (!dropdown) return;
    const termLower = term.toLowerCase().trim();

    if (!termLower) {
        dropdown.style.display = 'none';
        return;
    }
    const escopo = topbarEscopo();
    const ferramentas = escopo === 'pacientes' ? [] : buscarFerramentasTopbar(termLower);

    const nomesVistos = new Set();
    const resultados = [];
    // Digitou número (4 dígitos ou mais e nenhuma letra): busca pelo telefone.
    const digitos = termLower.replace(/\D/g, '');
    const porNumero = digitos.length >= 4 && !/[a-zà-ú]/i.test(termLower);
    const bate = (nomeCru, tel) => porNumero
        ? telefoneBateBusca(tel, digitos)
        : String(nomeCru || '').trim().toLowerCase().includes(termLower);
    const telVistos = new Set();
    const chave = (nome, tel) => porNumero ? (telefoneFormasBusca(tel).pop() || nome) : nome;

    (leads || []).forEach(lead => {
        if (!lead.nome && !porNumero) return;
        const nome = String(lead.nome || '').trim().toLowerCase();
        if (!bate(lead.nome, lead.telefone)) return;
        const k = chave(nome, lead.telefone);
        if (nomesVistos.has(k)) return;
        nomesVistos.add(k);
        resultados.push({ name: lead.nome || ('Contato ' + (lead.telefone || '')), phone: lead.telefone || '' });
    });

    // Conversas do WhatsApp já carregadas (pega contato que ainda não virou lead).
    if (porNumero && typeof allChatsList !== 'undefined') {
        (allChatsList || []).forEach(c => {
            if (!c || !c.phone || !telefoneBateBusca(c.phone, digitos)) return;
            const k = chave('', c.phone);
            if (nomesVistos.has(k)) return;
            nomesVistos.add(k);
            resultados.push({ name: c.name || ('Contato ' + c.phone), phone: c.phone });
        });
    }

    // Na tela de Histórico, também busca nos agendamentos já carregados na página
    // (cobre pacientes que ainda não têm lead no Kanban).
    (window.historicoData || []).forEach(row => {
        if (!row.nome_paciente) return;
        const nome = row.nome_paciente.trim().toLowerCase();
        if (!bate(row.nome_paciente, row.telefone_paciente)) return;
        const k = chave(nome, row.telefone_paciente);
        if (nomesVistos.has(k)) return;
        nomesVistos.add(k);
        resultados.push({ name: row.nome_paciente, phone: row.telefone_paciente || '' });
    });

    if (escopo === 'ferramentas') resultados.length = 0;
    const htmlFerr = ferramentas.slice(0, escopo === 'tudo' ? 5 : 12).map(f => `
            <div class="tb-ferr" data-tb-item onclick="abrirFerramentaTopbar(${FERRAMENTAS_BUSCA.indexOf(f)})">
                <span class="tb-ferr__ico"><i class="${f.icone}"></i></span>
                <span class="tb-ferr__txt"><strong>${escapeHtml(f.nome)}</strong><small>${escapeHtml(f.desc)}</small></span>
                <i class="fa-solid fa-arrow-right tb-ferr__ir"></i>
            </div>`).join('');
    const secao = (t) => escopo === 'tudo' ? `<div class="tb-secao">${t}</div>` : '';
    if (resultados.length === 0 && !htmlFerr) {
        const vazio = escopo === 'ferramentas' ? 'Nenhuma ferramenta com esse nome.' : porNumero ? 'Nenhum paciente com esse número.' : escopo === 'tudo' ? 'Nada encontrado.' : 'Nenhum paciente encontrado.';
        dropdown.innerHTML = `<div style="padding: 0.8rem 1rem; color: var(--text-muted); font-size: 0.85rem; text-align: center;">${vazio}</div>`;
    } else {
        dropdown.innerHTML = (htmlFerr ? secao('Ferramentas') + htmlFerr : '') + (resultados.length ? secao('Pacientes') : '') + resultados.slice(0, 20).map(r => {
            const phoneDisplay = r.phone
                ? (typeof formatPhoneDisplay === 'function' ? formatPhoneDisplay(r.phone) : r.phone)
                : '-';
            const safeName = escapeHtml(r.name).replace(/'/g, "\\'");
            const safePhone = (r.phone || '').replace(/'/g, "\\'");
            return `
            <div data-tb-item class="tb-pac" style="display: flex; align-items: center; justify-content: space-between; padding: 0.7rem 1rem; cursor: pointer; border-bottom: 1px solid var(--border-color);"
                onmouseover="this.style.background='rgba(255,255,255,0.05)'" onmouseout="this.style.background=''"
                onclick="selecionarPacienteTopbar('${safeName}', '${safePhone}')">
                <span style="font-weight: 500; color: var(--text-main); font-size: 0.85rem;">${escapeHtml(r.name)}</span>
                <span style="font-size: 0.75rem; background: rgba(255,255,255,0.1); padding: 0.2rem 0.4rem; border-radius: 4px; color: var(--text-muted);">${escapeHtml(phoneDisplay)}</span>
            </div>
            `;
        }).join('');
    }
    dropdown.style.display = 'block';
}

function selecionarPacienteTopbar(name, phone) {
    const dropdown = document.getElementById('topbar-patient-dropdown');
    const input = document.getElementById('topbar-patient-search');
    if (dropdown) dropdown.style.display = 'none';
    if (input) input.value = '';

    if (!phone) {
        if (typeof customAlert === 'function') customAlert("Este paciente não possui telefone cadastrado.");
        else alert("Este paciente não possui telefone cadastrado.");
        return;
    }

    if (typeof openChat === 'function') {
        // Já estamos na página com o chat (index.html): abre direto.
        openLeadChat(phone, name);
    } else {
        // Outras páginas (ex: Histórico) não carregam o chat: navega pro index.html
        // já indicando qual conversa abrir assim que a página carregar.
        window.location.href = `index.html?open_chat=${encodeURIComponent(phone)}&open_name=${encodeURIComponent(name)}`;
    }
}

document.addEventListener('click', (e) => {
    const dropdown = document.getElementById('topbar-patient-dropdown');
    const input = document.getElementById('topbar-patient-search');
    if (dropdown && input && !input.contains(e.target) && !dropdown.contains(e.target)) {
        dropdown.style.display = 'none';
    }
});

async function changeLeadStatusFromChat(newColumn) {
    if (!window.currentActiveChat || !window.currentActiveChat.phone) return;
    const phone = window.currentActiveChat.phone;
    const name = window.currentActiveChat.name;

    let lead = leads.find(l => 
        l.telefone === phone || 
        l.telefone === '+' + phone || 
        (l.telefone && l.telefone.includes(phone)) ||
        (phone && phone.includes(l.telefone))
    );

    // Mesmos modais que abrem ao arrastar o card pra essas colunas no Kanban — sem
    // isso, mudar o estágio pra Orçado/Agendado/Ganho por aqui nunca pedia o valor
    // do negócio, ficando fora de sincronia com o comportamento do board.
    function openStageModal(leadId) {
        if (newColumn === 'col-agendado') {
            celebrateAgendamento();
            setTimeout(() => openAgendamentoModal(leadId), 400);
        } else if (newColumn === 'col-orcado' && typeof openOrcamentoModal === 'function') {
            setTimeout(() => openOrcamentoModal(leadId), 400);
        } else if (newColumn === 'col-ganho') {
            setTimeout(() => openNotesModal(leadId), 400);
        }
    }

    if (lead) {
        const wasAlreadyInColumn = lead.column === newColumn;
        if (newColumn === 'col-perdido' && lead.column !== 'col-perdido') { lead.parou_em = lead.column; lead.parou_em_at = new Date().toISOString(); }
        lead.column = newColumn;
        renderBoard();
        await updateLeadColumnOnServer(lead.id, newColumn);
        if (!wasAlreadyInColumn) openStageModal(lead.id);
    } else {
        const currentUser = (typeof loggedUser !== 'undefined' && loggedUser) ? loggedUser.username : null;
        const newLead = {
            id: Date.now().toString(),
            nome: name && !name.includes('Contato') ? name : 'Lead WhatsApp',
            telefone: phone,
            origem: 'WhatsApp Orgânico',
            column: newColumn,
            owner_id: currentUser
        };
        leads.push(newLead);
        renderBoard();
        await saveLeadToServer(newLead);
        openStageModal(newLead.id);
    }
}

function findLeadFromActiveChat() {
    if (!window.currentActiveChat || !window.currentActiveChat.phone) return null;
    const phone = window.currentActiveChat.phone;
    // isSamePhone normaliza a variação do 9º dígito transicional dos dois lados
    // antes de comparar — a comparação por substring antiga falhava sempre que
    // o telefone salvo no lead e o da conversa ativa vinham em formatos diferentes.
    return leads.find(l => isSamePhone(l.telefone, phone)) || null;
}

async function toggleChatAiEnabled(checked) {
    const lead = findLeadFromActiveChat();
    if (!lead) return;
    // Mesmo caminho do botão do topo e do "Transferir para a IA": ligar devolve a
    // conversa de verdade (tira o responsável, ajusta a etapa e a IA já responde
    // o que ficou pendente); desligar é "assumir". Antes a chave só mudava
    // ai_enabled, e ligar ainda fazia de você o responsável da conversa.
    const fone = window.currentActiveChat && window.currentActiveChat.phone;
    if (fone && checked && typeof handOverChatToAi === 'function') return handOverChatToAi(fone);
    if (fone && !checked && typeof takeOverChatFromAi === 'function') return takeOverChatFromAi(fone);
    lead.ai_enabled = checked ? 1 : 0;
    try {
        await fetch(`/api/leads/${lead.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ai_enabled: checked })
        });
    } catch (e) {
        console.error('Erro ao ligar/desligar a IA para o lead:', e);
    }
    // Atualiza o seletor "Humano / IA" do topo da conversa na hora.
    if (window.currentActiveChat && typeof renderChatActiveHeaderAiStatus === 'function') {
        renderChatActiveHeaderAiStatus(window.currentActiveChat.phone);
        if (typeof reapplyChatFilters === 'function') reapplyChatFilters();
    }
}

function manageLeadFromChat() {
    if (!window.currentActiveChat || !window.currentActiveChat.phone) return;

    const phone = window.currentActiveChat.phone;
    const name = window.currentActiveChat.name;
    const lead = findLeadFromActiveChat();

    if (lead) {
        viewLeadInKanban(lead.id);
    } else {
        document.getElementById('nl-nome').value = name && !name.includes('Contato') ? name : '';
        document.getElementById('nl-telefone').value = phone;
        openNewLeadModal();
    }
}

// Navega pro Kanban e destaca visualmente o card do lead — antes esse botão
// ("Ver no Kanban") abria por engano o modal de informações do lead em vez de
// realmente levar pro board.
function viewLeadInKanban(leadId) {
    if (!kanbanSempreVisiveis.has(leadId)) {
        kanbanSempreVisiveis.add(leadId);
        renderBoard();
    }
    switchTab('kanban');
    setTimeout(() => {
        const card = document.getElementById(`card-${leadId}`);
        if (!card) return;
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.classList.add('card-highlight-pulse');
        setTimeout(() => card.classList.remove('card-highlight-pulse'), 2200);
    }, 150);
}

function scheduleLeadFromChat() {
    const lead = findLeadFromActiveChat();
    if (lead) openAgendamentoModal(lead.id);
}

function budgetLeadFromChat() {
    const lead = findLeadFromActiveChat();
    if (lead) openOrcamentoModal(lead.id);
}

// === MODAIS ===
function openNewLeadModal(columnId = 'col-entrada') {
    window.currentNewLeadColumn = columnId;
    document.getElementById('modalNewLead').classList.add('active');
}

function closeModals() {
    document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('active'));
    document.getElementById('nl-nome').value = '';
    document.getElementById('nl-telefone').value = '';
    const emailEl = document.getElementById('nl-email');
    if (emailEl) emailEl.value = '';
    const fbcEl = document.getElementById('nl-fb-click-id');
    if (fbcEl) fbcEl.value = '';
    
    document.getElementById('integrationLoader').classList.remove('active');
    document.getElementById('integrationActions').style.display = 'flex';
}

// Esc fecha qualquer modal aberto (.modal-overlay) — menos o overlay de login.
// Registrado cedo, então roda antes dos outros handlers de Esc (ficha do lead,
// chat); stopImmediatePropagation evita que eles disparem no mesmo Esc.
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!document.querySelector('.modal-overlay.active:not(#login-overlay)')) return;
    e.stopImmediatePropagation();
    closeModals();
});

async function saveNewLead() {
    const nome = document.getElementById('nl-nome').value;
    const telefone = document.getElementById('nl-telefone').value;
    const origem = document.getElementById('lead-origem').value;
    const born = document.getElementById('lead-born').value;
    const emailEl = document.getElementById('nl-email');
    const fbcEl = document.getElementById('nl-fb-click-id');
    const email = emailEl ? emailEl.value : '';
    const fb_click_id = fbcEl ? fbcEl.value : '';
    
    if(!telefone) {
        await customAlert("O número de WhatsApp é obrigatório para cadastrar o paciente!");
        return;
    }

    const newLead = {
        id: Date.now().toString(),
        nome: nome || 'Lead sem nome',
        telefone,
        origem,
        born,
        email,
        fb_click_id,
        column: window.currentNewLeadColumn || 'col-entrada',
        pipeline_id: currentPipelineId === DEFAULT_PIPELINE_ID ? null : currentPipelineId
    };

    leads.push(newLead);
    closeModals();
    renderBoard();
    saveLeadToServer(newLead);
}

function openNotesModal(id) {
    const lead = leads.find(l => l.id === id);
    if (!lead) return;
    document.getElementById('ln-lead-id').value = id;
    document.getElementById('ln-lead-name').value = lead.nome || '';
    document.getElementById('ln-lead-phone').value = lead.telefone || '';
    document.getElementById('ln-lead-born').value = lead.born || '';
    document.getElementById('ln-lead-email').value = lead.email || '';
    document.getElementById('ln-lead-fb-click').value = lead.fb_click_id || '';
    document.getElementById('ln-lead-origem').value = lead.origem || 'Meta Ads';
    document.getElementById('ln-notas').value = lead.notas || '';
    renderResumoOrcamentoLead(lead);
    document.getElementById('modalLeadNotes').classList.add('active');
}

// Nº de parcelas lido do texto livre do orçamento (espelha _parcelasOrc do servidor).
function parcelasDoOrcamento(itens) {
    let n = 1;
    for (const it of itens || []) {
        const txt = [it && it.condicoes, it && it.formaPagamento, it && it.valor]
            .filter(Boolean).join(' ').toLowerCase();
        const m = txt.match(/(\d{1,2})\s*(?:x\b|vezes|parcelas?|parc\b)/);
        if (m) n = Math.max(n, parseInt(m[1], 10) || 1);
    }
    return Math.max(1, Math.min(48, n));
}

// Resumo read-only do orçamento na ficha do lead. O valor em si é editado no
// modal de orçamento (openOrcamentoModal), não aqui.
function renderResumoOrcamentoLead(lead) {
    const itens = parseOrcamentoArray(lead.orcamento);
    const totalOrc = itens.reduce((s, it) => s + (parseFloat(it.valor) || 0), 0);
    const recebido = parseFloat(lead.valor_recebido) || 0;
    const n = parcelasDoOrcamento(itens);
    // Quem montou: created_by do item mais recente que tiver; senão o dono do lead.
    const criador = itens.map(it => it && it.created_by).filter(Boolean).pop() || lead.owner_id || '';
    const elTotal = document.getElementById('ln-orc-total');
    const elParc = document.getElementById('ln-orc-parc');
    const elReceb = document.getElementById('ln-orc-recebido');
    const elCriador = document.getElementById('ln-orc-criador');
    if (elTotal) elTotal.textContent = totalOrc > 0
        ? 'R$ ' + formatCurrencyBRLValue(totalOrc)
        : (itens.length ? 'R$ 0,00' : 'Sem orçamento');
    if (elParc) elParc.textContent = (totalOrc > 0 && n > 1) ? ` em ${n}x` : '';
    if (elReceb) elReceb.textContent = 'R$ ' + formatCurrencyBRLValue(recebido);
    if (elCriador) {
        const mostrar = itens.length && criador;
        elCriador.hidden = !mostrar;
        if (mostrar) elCriador.querySelector('strong').textContent =
            (typeof resolveDisplayName === 'function' ? resolveDisplayName(criador) : criador);
    }
}

// Botão "Editar orçamento" da ficha: grava as edições pendentes do lead
// (nome/notas/etc) e abre o modal de orçamento estruturado.
async function editarOrcamentoDoLead() {
    const id = document.getElementById('ln-lead-id').value;
    await saveLeadNotes();
    if (typeof openOrcamentoModal === 'function') openOrcamentoModal(id);
}

async function saveLeadNotes() {
    const id = document.getElementById('ln-lead-id').value;
    const nome = document.getElementById('ln-lead-name').value;
    const telefone = document.getElementById('ln-lead-phone').value;
    const born = document.getElementById('ln-lead-born').value;
    const email = document.getElementById('ln-lead-email').value;
    const fb_click_id = document.getElementById('ln-lead-fb-click').value;
    const origem = document.getElementById('ln-lead-origem').value;
    const notas = document.getElementById('ln-notas').value;

    const lead = leads.find(l => l.id === id);
    if (lead) {
        lead.nome = nome || 'Desconhecido';
        lead.telefone = telefone;
        lead.born = born;
        lead.email = email;
        lead.fb_click_id = fb_click_id;
        lead.origem = origem;
        lead.notas = notas;
        renderBoard(); // atualiza a cor do icone de notas e os dados no card

        try {
            await fetch(`/api/leads/${id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ nome: lead.nome, telefone, born, email, notas })
            });
        } catch (e) {
            console.error('Erro ao salvar edições', e);
        }
    }

    document.getElementById('modalLeadNotes').classList.remove('active');

    // Se a ficha do lead está aberta, re-renderiza pra refletir a edição na hora.
    const lpp = document.getElementById('lead-profile-panel');
    if (lpp && lpp.classList.contains('active') && typeof openLeadProfile === 'function') {
        openLeadProfile(id);
    }
}

// Máscara de moeda BRL (1.234,56) digitada da direita pra esquerda, como app de banco:
// cada tecla empurra um dígito novo pros centavos e reformata o campo inteiro.
function maskCurrencyInput(el) {
    let digits = el.value.replace(/\D/g, '');
    if (!digits) { el.value = ''; return; }
    digits = digits.replace(/^0+(?=\d)/, '');
    while (digits.length < 3) digits = '0' + digits;
    const cents = digits.slice(-2);
    const intPart = digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    el.value = intPart + ',' + cents;
}

// Converte um valor numérico "cru" (ex: "1000.00", vindo do banco) pro formato
// mascarado exibido no input (ex: "1.000,00").
function formatCurrencyBRLValue(rawValue) {
    const num = parseFloat(String(rawValue).replace(',', '.'));
    if (isNaN(num)) return '';
    return num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Converte o valor mascarado do input (ex: "1.000,00") de volta pra número puro
// (ex: "1000.00") — formato que todo o resto do sistema espera em orc.valor.
function parseCurrencyBRLInput(masked) {
    if (!masked) return '';
    const num = parseFloat(String(masked).replace(/\./g, '').replace(',', '.'));
    return isNaN(num) ? '' : num.toFixed(2);
}

// Soma do orçamento já com o desconto de cada item (desconto é em %), igual ao
// total do orçamento impresso. Antes somava o valor cheio: R$ 100 com 50% saía R$ 100.
function valorOrcamento(raw) {
    return parseOrcamentoArray(raw).reduce((sum, item) => {
        const valor = parseFloat(String(item.valor == null ? '' : item.valor).replace(',', '.')) || 0;
        const desc = Math.min(Math.max(parseFloat(item.desconto) || 0, 0), 100);
        return sum + valor * (1 - desc / 100);
    }, 0);
}

// Selo da agenda do Amigo no card (servidor: apptSituacaoSync grava em
// leads.agenda_status/agenda_em/agenda_proc a cada leitura da agenda).
// Some depois de 30 dias da consulta, pra não ficar selo velho no card.
const AGENDA_SELO = {
    agendado:   { txt: 'Agendado',   icone: 'fa-regular fa-calendar',     cor: 'var(--text-muted)', fundo: 'rgba(255,255,255,0.05)' },
    confirmado: { txt: 'Confirmado', icone: 'fa-solid fa-check',          cor: '#2dd4bf', fundo: 'rgba(45,212,191,0.12)' },
    na_clinica: { txt: 'Na clínica', icone: 'fa-solid fa-user-clock',     cor: '#60a5fa', fundo: 'rgba(96,165,250,0.12)' },
    atendido:   { txt: 'Veio',       icone: 'fa-solid fa-check-double',   cor: '#34d399', fundo: 'rgba(16,185,129,0.12)' },
    faltou:     { txt: 'Faltou',     icone: 'fa-solid fa-user-xmark',     cor: '#f97316', fundo: 'rgba(249,115,22,0.12)' },
    cancelou:   { txt: 'Cancelou',   icone: 'fa-solid fa-ban',            cor: '#ef4444', fundo: 'rgba(239,68,68,0.12)' }
};
// Cor do procedimento na agenda: sempre a mesma pro mesmo nome (variáveis --agenda-c1
// a c7 do style.css). Usada na Agenda Completa e na aba Agendamentos.
function corDoProcedimento(nome) {
    let hash = 0;
    const t = String(nome || '');
    for (let i = 0; i < t.length; i++) hash = t.charCodeAt(i) + ((hash << 5) - hash);
    return 'c' + (Math.abs(hash) % 7 + 1);
}
function agendaSeloHTML(lead) {
    const meta = lead && AGENDA_SELO[lead.agenda_status];
    if (!meta || !lead.agenda_em) return '';
    const em = parseSqlDate(String(lead.agenda_em));
    if (!em || isNaN(em) || Date.now() - em.getTime() > 30 * 86400000) return '';
    const dia = em.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
    const hora = em.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const titulo = `${meta.txt} na agenda do Amigo: ${dia} às ${hora}${lead.agenda_proc ? ' · ' + lead.agenda_proc : ''}`;
    return `<div class="tag" title="${escapeHtml(titulo)}" style="background: ${meta.fundo}; color: ${meta.cor}; border: none; font-weight: 600; margin-top: 0;"><i class="${meta.icone}"></i> ${meta.txt} ${dia} ${hora}</div>`;
}

function parseOrcamentoArray(raw) {
    if (!raw) return [];
    let parsed;
    try { parsed = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return []; }
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
        return [{ id: 'legacy', ...parsed }];
    }
    return [];
}

function renderOrcamentoItemsList(id) {
    const lead = leads.find(l => l.id === id);
    const items = lead ? parseOrcamentoArray(lead.orcamento) : [];
    const isAdmin = typeof loggedUser !== 'undefined' && loggedUser && (loggedUser.role === 'admin' || loggedUser.username === 'admin');
    const container = document.getElementById('orc-items-list');

    if (items.length === 0) {
        container.innerHTML = `<div class="orcx-empty"><i class="fa-regular fa-folder-open"></i><span>Nenhum procedimento orçado ainda.<br>Adicione o primeiro no formulário abaixo.</span></div>`;
        return;
    }

    container.innerHTML = items.map(item => {
        const valorFmt = item.valor ? formatCurrencyBRLValue(item.valor) : '0,00';
        const descontoTxt = item.desconto ? ` &middot; <span class="orcx-disc">${item.desconto}% desconto</span>` : '';
        const formaTxt = item.formaPagamento ? ` &middot; ${escapeHtml(item.formaPagamento)}` : '';
        // created_at vem em UTC; lppFormatDateTime converte pra America/Sao_Paulo.
        const whenTxt = item.created_at ? (lppFormatDateTime(item.created_at) || '') : '';
        const creatorHTML = item.created_by ? `
            <div style="display: flex; align-items: center; gap: 0.35rem; font-size: 0.75rem; color: var(--text-muted); opacity: 0.9; margin-top: 0.35rem;">
                ${typeof renderAvatarHTML === 'function' ? renderAvatarHTML(resolveDisplayName(item.created_by), avatarMap[item.created_by] || null, null, 16) : ''}
                <span>${escapeHtml(resolveDisplayName(item.created_by))}${whenTxt ? ` em ${whenTxt}` : ''}</span>
            </div>
        ` : (whenTxt ? `<div style="font-size: 0.75rem; color: var(--text-muted); opacity: 0.75; margin-top: 0.25rem;">${whenTxt}</div>` : '');
        const actions = (isAdmin && item.id !== 'legacy') ? `
            <button title="Editar" onclick="editOrcamentoItem('${item.id}')"><i class="fa-solid fa-pen"></i></button>
            <button class="orcx-del" title="Excluir" onclick="deleteOrcamentoItem('${item.id}')"><i class="fa-solid fa-trash"></i></button>
        ` : '';
        return `
            <div class="orcx-item">
                <div>
                    <div class="orcx-item-name">${item.procedimento || '(sem nome)'}</div>
                    <div class="orcx-item-meta">R$ ${valorFmt}${descontoTxt}${formaTxt}</div>
                    ${item.condicoes ? `<div class="orcx-item-cond">${item.condicoes}</div>` : ''}
                    ${creatorHTML}
                </div>
                <div class="orcx-item-actions">${actions}</div>
            </div>
        `;
    }).join('');
}

// Prévia do valor com desconto no modal de Orçamento (apenas visual).
function orcUpdatePreview() {
    const box = document.getElementById('orc-preview');
    const out = document.getElementById('orc-preview-value');
    if (!box || !out) return;
    const valorEl = document.getElementById('orc-valor');
    const descEl = document.getElementById('orc-desconto');
    const valor = parseFloat(parseCurrencyBRLInput(valorEl ? valorEl.value : '')) || 0;
    const desc = Math.min(Math.max(parseFloat(descEl ? descEl.value : '') || 0, 0), 100);
    if (valor <= 0) { box.hidden = true; return; }
    const final = valor * (1 - desc / 100);
    out.textContent = 'R$ ' + final.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    box.hidden = false;
}

function openOrcamentoModal(id) {
    const lead = leads.find(l => l.id === id);
    if (!lead) return;
    document.getElementById('orc-lead-id').value = id;
    cancelEditOrcamentoItem();
    renderOrcamentoItemsList(id);
    orcPreencherPaciente(lead);
    orcUpdatePreview();
    // Carrega as empresas e pré-seleciona a do lead (ou a padrão) no seletor.
    fetchEmpresas().then(() => orcPopularEmpresaSelect(lead.empresa_id)).catch(() => {});
    document.getElementById('modalOrcamento').classList.add('active');
}

// Preenche os campos "Dados do paciente" do modal de Orçamento a partir do lead.
function orcPreencherPaciente(lead) {
    const set = (elId, v) => { const el = document.getElementById(elId); if (el) el.value = v || ''; };
    set('orc-pac-nome', lead.nome);
    set('orc-pac-cpf', lead.cpf);
    set('orc-pac-telefone', lead.telefone);
    set('orc-pac-endereco', lead.endereco);
    const busca = document.getElementById('orc-pac-busca');
    if (busca) busca.value = '';
    const dd = document.getElementById('orc-pac-dropdown');
    if (dd) { dd.style.display = 'none'; dd.innerHTML = ''; }
    clearTimeout(_orcPacienteTimer);
    _orcPacienteDirty = false;
    orcSetSaveState('');
}

// ── Máscaras CPF / CNPJ ────────────────────────────────────────────────
function orcMaskCpf(el) {
    let d = el.value.replace(/\D/g, '').slice(0, 11);
    if (d.length > 9) el.value = `${d.slice(0,3)}.${d.slice(3,6)}.${d.slice(6,9)}-${d.slice(9)}`;
    else if (d.length > 6) el.value = `${d.slice(0,3)}.${d.slice(3,6)}.${d.slice(6)}`;
    else if (d.length > 3) el.value = `${d.slice(0,3)}.${d.slice(3)}`;
    else el.value = d;
}

function orcMaskCnpj(el) {
    let d = el.value.replace(/\D/g, '').slice(0, 14);
    let out = d;
    if (d.length > 12) out = `${d.slice(0,2)}.${d.slice(2,5)}.${d.slice(5,8)}/${d.slice(8,12)}-${d.slice(12)}`;
    else if (d.length > 8) out = `${d.slice(0,2)}.${d.slice(2,5)}.${d.slice(5,8)}/${d.slice(8)}`;
    else if (d.length > 5) out = `${d.slice(0,2)}.${d.slice(2,5)}.${d.slice(5)}`;
    else if (d.length > 2) out = `${d.slice(0,2)}.${d.slice(2)}`;
    el.value = out;
}

// ── Busca de paciente (leads, incluindo contatos vindos do WhatsApp) ───
function orcBuscarPaciente(term) {
    const dd = document.getElementById('orc-pac-dropdown');
    if (!dd) return;
    const t = (term || '').trim().toLowerCase();
    const tDigits = t.replace(/\D/g, '');
    if (t.length < 2) { dd.style.display = 'none'; dd.innerHTML = ''; return; }

    const matches = (Array.isArray(leads) ? leads : []).filter(l => {
        const nome = (l.nome || '').toLowerCase();
        const tel = (l.telefone || '').replace(/\D/g, '');
        return nome.includes(t) || (tDigits.length >= 3 && tel.includes(tDigits));
    }).slice(0, 8);

    if (matches.length === 0) {
        dd.innerHTML = `<div class="ag-dropdown-item" style="opacity:.6;cursor:default;">Nenhum paciente encontrado</div>`;
        dd.style.display = 'block';
        return;
    }

    dd.innerHTML = matches.map(l => `
        <div class="ag-dropdown-item" onclick="orcSelecionarPaciente('${l.id}')">
            <strong>${escapeHtml(l.nome || 'Sem nome')}</strong>
            <span style="opacity:.7;"> · ${escapeHtml(l.telefone || 'sem telefone')}</span>
        </div>
    `).join('');
    dd.style.display = 'block';
}

function orcSelecionarPaciente(leadId) {
    const lead = (Array.isArray(leads) ? leads : []).find(l => l.id === leadId);
    if (!lead) return;
    document.getElementById('orc-lead-id').value = lead.id;
    orcPreencherPaciente(lead);
    renderOrcamentoItemsList(lead.id);
    cancelEditOrcamentoItem();
}

// Salva alterações nos dados do paciente (debounce) no lead correspondente.
let _orcPacienteTimer = null;
let _orcPacienteDirty = false;
function orcPacienteDirty() {
    _orcPacienteDirty = true;
    orcSetSaveState('editando');
    clearTimeout(_orcPacienteTimer);
    _orcPacienteTimer = setTimeout(() => orcSalvarPaciente(true), 800);
}

// Indicador visual "editando / salvando / salvo" ao lado do título da seção.
function orcSetSaveState(state) {
    const el = document.getElementById('orc-pac-status');
    if (!el) return;
    if (state === 'editando') { el.textContent = 'alterações não salvas'; el.dataset.s = 'dirty'; }
    else if (state === 'salvando') { el.textContent = 'salvando…'; el.dataset.s = 'saving'; }
    else if (state === 'salvo') { el.textContent = 'salvo ✓'; el.dataset.s = 'saved'; }
    else { el.textContent = ''; el.dataset.s = ''; }
}

async function orcSalvarPaciente(silent) {
    clearTimeout(_orcPacienteTimer);
    const id = document.getElementById('orc-lead-id').value;
    if (!id) return;
    const lead = (Array.isArray(leads) ? leads : []).find(l => l.id === id);
    if (!lead) return;
    if (!_orcPacienteDirty) return;

    const nome = document.getElementById('orc-pac-nome').value.trim();
    const telefone = document.getElementById('orc-pac-telefone').value.trim();
    const cpf = document.getElementById('orc-pac-cpf').value.trim();
    const endereco = document.getElementById('orc-pac-endereco').value.trim();

    lead.nome = nome || lead.nome;
    lead.telefone = telefone;
    lead.cpf = cpf;
    lead.endereco = endereco;
    if (typeof renderBoard === 'function') renderBoard();

    orcSetSaveState('salvando');
    try {
        const res = await fetch(`/api/leads/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nome: lead.nome, telefone, cpf, endereco })
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        _orcPacienteDirty = false;
        orcSetSaveState('salvo');
        if (!silent) showToast('Dados do paciente salvos.', 'success');
    } catch (e) {
        console.error('Erro ao salvar dados do paciente', e);
        orcSetSaveState('editando');
        if (!silent) showToast('Não foi possível salvar os dados do paciente.', 'danger');
    }
}

// Fecha o modal de orçamento garantindo que edições pendentes do paciente sejam gravadas.
async function orcFecharModal() {
    if (_orcPacienteDirty) await orcSalvarPaciente(false);
    closeModals();
}

// ── Empresas / emitentes do orçamento ────────────────────────────────
// Cadastro com várias empresas; cada lead pode apontar pra uma (lead.empresa_id).
// Na impressão resolve: empresa do lead -> padrão -> primeira ativa.
let orcEmpresasCache = [];

async function fetchEmpresas(force) {
    if (orcEmpresasCache.length && !force) return orcEmpresasCache;
    try {
        const res = await fetch('/api/empresas');
        const json = await res.json();
        orcEmpresasCache = Array.isArray(json.empresas) ? json.empresas : [];
    } catch (e) {
        console.error('Erro ao carregar empresas', e);
    }
    return orcEmpresasCache;
}

function orcEmpresaById(id) {
    return orcEmpresasCache.find(e => e.id === id) || null;
}

function orcEmpresaPadrao() {
    return orcEmpresasCache.find(e => e.ativo && e.is_default)
        || orcEmpresasCache.find(e => e.ativo)
        || orcEmpresasCache[0]
        || null;
}

// Preenche o <select id="orc-empresa"> do modal de orçamento e pré-seleciona
// a empresa do lead (ou a padrão).
function orcPopularEmpresaSelect(empresaIdDoLead) {
    const sel = document.getElementById('orc-empresa');
    if (!sel) return;
    const ativas = orcEmpresasCache.filter(e => e.ativo);
    if (ativas.length === 0) {
        sel.innerHTML = '<option value="">Nenhuma empresa cadastrada</option>';
        sel.value = '';
        return;
    }
    const escolhida = (empresaIdDoLead && orcEmpresaById(empresaIdDoLead) && orcEmpresaById(empresaIdDoLead).ativo)
        ? empresaIdDoLead
        : (orcEmpresaPadrao() ? orcEmpresaPadrao().id : '');
    sel.innerHTML = ativas.map(e =>
        `<option value="${e.id}">${escapeHtml(e.nome_fantasia || e.razao_social)}${e.is_default ? ' (padrão)' : ''}</option>`
    ).join('');
    sel.value = escolhida;
}

// Grava no lead qual empresa emitir o orçamento.
async function orcSetEmpresaLead(empresaId) {
    const id = document.getElementById('orc-lead-id').value;
    if (!id) return;
    const lead = (Array.isArray(leads) ? leads : []).find(l => l.id === id);
    if (lead) lead.empresa_id = empresaId || null;
    try {
        await fetch(`/api/leads/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ empresa_id: empresaId || null })
        });
    } catch (e) {
        console.error('Erro ao vincular empresa ao lead', e);
    }
}

// Logo da empresa em memória (data URI) enquanto o modal está aberto.
// null = ainda não mexeram; '' = removeram de propósito.
let empLogoData = null;

function orcRenderEmpLogoPreview(dataUri) {
    const box = document.getElementById('emp-logo-preview');
    const rm = document.getElementById('emp-logo-remove');
    if (!box) return;
    if (dataUri) {
        box.innerHTML = `<img src="${dataUri}" alt="Logo">`;
        if (rm) rm.style.display = '';
    } else {
        box.innerHTML = '<i class="fa-regular fa-image"></i>';
        if (rm) rm.style.display = 'none';
    }
}

function orcEmpresaLogoPick(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
        showToast('Imagem muito grande (máx. 4 MB).', 'danger');
        input.value = '';
        return;
    }
    const reader = new FileReader();
    reader.onload = () => {
        // SVG é texto leve — guarda como veio. Raster passa por downscale.
        if (file.type === 'image/svg+xml') {
            empLogoData = reader.result;
            orcRenderEmpLogoPreview(empLogoData);
            input.value = '';
            return;
        }
        const img = new Image();
        img.onload = () => {
            const MAX = 480;
            let { width, height } = img;
            if (width > MAX || height > MAX) {
                const r = Math.min(MAX / width, MAX / height);
                width = Math.round(width * r);
                height = Math.round(height * r);
            }
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, width, height);
            // PNG preserva transparência; se ficar pesado, cai pra JPEG.
            let out = canvas.toDataURL('image/png');
            if (out.length > 300000) out = canvas.toDataURL('image/jpeg', 0.85);
            empLogoData = out;
            orcRenderEmpLogoPreview(empLogoData);
            input.value = '';
        };
        img.onerror = () => { showToast('Não foi possível ler a imagem.', 'danger'); input.value = ''; };
        img.src = reader.result;
    };
    reader.onerror = () => { showToast('Não foi possível ler o arquivo.', 'danger'); input.value = ''; };
    reader.readAsDataURL(file);
}

function orcEmpresaLogoRemove() {
    empLogoData = '';
    orcRenderEmpLogoPreview('');
}

// ── Gerenciador de empresas (lista + editor) ─────────────────────────
function empMostrarVista(qual) {
    const isEditor = qual === 'editor';
    document.getElementById('emp-list-view').style.display = isEditor ? 'none' : '';
    document.getElementById('emp-editor-view').style.display = isEditor ? '' : 'none';
    document.getElementById('emp-list-actions').style.display = isEditor ? 'none' : '';
    document.getElementById('emp-editor-actions').style.display = isEditor ? '' : 'none';
}

function closeEmpresasManager() {
    document.getElementById('modalOrcamentoEmpresa').classList.remove('active');
}

async function openEmpresasManager() {
    document.getElementById('modalOrcamentoEmpresa').classList.add('active');
    empMostrarVista('lista');
    document.getElementById('emp-list').innerHTML =
        '<div class="emp-empty"><span class="amicro-loader"><span></span><span></span><span></span></span> Carregando…</div>';
    await fetchEmpresas(true);
    empRenderLista();
}

function empRenderLista() {
    const box = document.getElementById('emp-list');
    if (!box) return;
    if (orcEmpresasCache.length === 0) {
        box.innerHTML = '<div class="emp-empty">Nenhuma empresa cadastrada ainda.</div>';
        return;
    }
    box.innerHTML = orcEmpresasCache.map(e => `
        <div class="emp-card">
            <div class="emp-card-logo">
                ${e.logo ? `<img src="${e.logo}" alt="">` : '<i class="fa-solid fa-building"></i>'}
            </div>
            <div class="emp-card-info">
                <div class="emp-card-name">${escapeHtml(e.nome_fantasia || e.razao_social)}${e.is_default ? '<span class="emp-badge">Padrão</span>' : ''}${!e.ativo ? '<span class="emp-badge" style="color:#e5a24d;">Inativa</span>' : ''}</div>
                <div class="emp-card-sub">${escapeHtml(e.cnpj || 'sem CNPJ')}</div>
            </div>
            <div class="emp-card-actions">
                <button title="Editar" onclick="empEditar('${e.id}')"><i class="fa-solid fa-pen"></i></button>
                ${e.is_default ? '' : `<button title="Tornar padrão" onclick="empTornarPadrao('${e.id}')"><i class="fa-solid fa-star"></i></button>`}
                <button class="danger" title="Excluir" onclick="empExcluir('${e.id}')"><i class="fa-solid fa-trash"></i></button>
            </div>
        </div>
    `).join('');
}

function empLimparEditor() {
    empLogoData = null;
    ['emp-editing-id', 'emp-razao', 'emp-fantasia', 'emp-cnpj', 'emp-ie', 'emp-im',
     'emp-endereco', 'emp-telefone', 'emp-email', 'emp-site', 'emp-resp', 'emp-pagamento']
        .forEach(elId => { const el = document.getElementById(elId); if (el) el.value = ''; });
    document.getElementById('emp-default').checked = false;
    orcRenderEmpLogoPreview('');
}

function empNovo() {
    empLimparEditor();
    document.getElementById('emp-default').checked = orcEmpresasCache.length === 0;
    empMostrarVista('editor');
}

function empEditar(id) {
    const e = orcEmpresaById(id);
    if (!e) return;
    empLimparEditor();
    const set = (elId, v) => { const el = document.getElementById(elId); if (el) el.value = v || ''; };
    set('emp-editing-id', e.id);
    set('emp-razao', e.razao_social);
    set('emp-fantasia', e.nome_fantasia);
    set('emp-cnpj', e.cnpj);
    set('emp-ie', e.inscricao_estadual);
    set('emp-im', e.inscricao_municipal);
    set('emp-endereco', e.endereco);
    set('emp-telefone', e.telefone);
    set('emp-email', e.email);
    set('emp-site', e.site);
    set('emp-resp', e.responsavel_tecnico);
    set('emp-pagamento', e.dados_pagamento);
    document.getElementById('emp-default').checked = !!e.is_default;
    orcRenderEmpLogoPreview(e.logo || '');
    empMostrarVista('editor');
}

function empVoltarLista() {
    empMostrarVista('lista');
}

async function empSalvar() {
    const val = elId => (document.getElementById(elId).value || '').trim();
    const id = val('emp-editing-id');
    if (!val('emp-razao')) {
        showToast('Informe a razão social.', 'danger');
        return;
    }
    const payload = {
        razao_social: val('emp-razao'),
        nome_fantasia: val('emp-fantasia'),
        cnpj: val('emp-cnpj'),
        inscricao_estadual: val('emp-ie'),
        inscricao_municipal: val('emp-im'),
        endereco: val('emp-endereco'),
        telefone: val('emp-telefone'),
        email: val('emp-email'),
        site: val('emp-site'),
        responsavel_tecnico: val('emp-resp'),
        dados_pagamento: val('emp-pagamento'),
        is_default: document.getElementById('emp-default').checked
    };
    // Só manda `logo` se mexeram: data URI novo, ou '' pra apagar.
    if (empLogoData !== null) payload.logo = empLogoData;

    try {
        const res = await fetch(id ? `/api/empresas/${id}` : '/api/empresas', {
            method: id ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
            showToast(json.error || 'Não foi possível salvar.', 'danger');
            return;
        }
        // Se marcou como padrão ao editar, o POST já cuida; no PUT precisa do PATCH.
        if (id && payload.is_default && !(orcEmpresaById(id) || {}).is_default) {
            await fetch(`/api/empresas/${id}/default`, { method: 'PATCH' });
        }
        await fetchEmpresas(true);
        empRenderLista();
        empVoltarLista();
        showToast('Empresa salva.', 'success');
        // Reflete no seletor do orçamento, se estiver aberto (não existe fora do
        // modal de orçamento — ex.: quando gerenciado pela aba Financeiro).
        const leadIdEl = document.getElementById('orc-lead-id');
        if (leadIdEl) {
            const lead = (Array.isArray(leads) ? leads : []).find(l => l.id === leadIdEl.value);
            orcPopularEmpresaSelect(lead ? lead.empresa_id : null);
        }
    } catch (e) {
        console.error('Erro ao salvar empresa', e);
        showToast('Erro ao salvar empresa.', 'danger');
    }
}

async function empTornarPadrao(id) {
    try {
        const res = await fetch(`/api/empresas/${id}/default`, { method: 'PATCH' });
        if (!res.ok) {
            const j = await res.json().catch(() => ({}));
            showToast(j.error || 'Não foi possível definir a padrão.', 'danger');
            return;
        }
        await fetchEmpresas(true);
        empRenderLista();
        const leadId = document.getElementById('orc-lead-id').value;
        const lead = (Array.isArray(leads) ? leads : []).find(l => l.id === leadId);
        orcPopularEmpresaSelect(lead ? lead.empresa_id : null);
    } catch (e) {
        console.error('Erro ao definir empresa padrão', e);
    }
}

async function empExcluir(id) {
    const e = orcEmpresaById(id);
    if (!e) return;
    if (typeof customConfirm === 'function') {
        if (!(await customConfirm(`Excluir a empresa "${e.nome_fantasia || e.razao_social}"? Orçamentos que a usavam passam a usar a empresa padrão.`, 'Excluir empresa'))) return;
    } else if (!confirm('Excluir esta empresa?')) {
        return;
    }
    try {
        const res = await fetch(`/api/empresas/${id}`, { method: 'DELETE' });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) {
            showToast(j.error || 'Não foi possível excluir.', 'danger');
            return;
        }
        await fetchEmpresas(true);
        empRenderLista();
        showToast('Empresa excluída.', 'success');
        const leadId = document.getElementById('orc-lead-id').value;
        const lead = (Array.isArray(leads) ? leads : []).find(l => l.id === leadId);
        orcPopularEmpresaSelect(lead ? lead.empresa_id : null);
    } catch (e2) {
        console.error('Erro ao excluir empresa', e2);
        showToast('Erro ao excluir empresa.', 'danger');
    }
}

// Consulta o CNPJ digitado e pré-preenche o formulário.
async function empBuscarCnpj() {
    const btn = document.getElementById('emp-cnpj-lookup');
    const digits = (document.getElementById('emp-cnpj').value || '').replace(/\D/g, '');
    if (digits.length !== 14) {
        showToast('Digite os 14 dígitos do CNPJ.', 'danger');
        return;
    }
    const htmlOrig = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="amicro-loader"><span></span><span></span><span></span></span>'; }
    try {
        const res = await fetch(`/api/empresas/lookup-cnpj/${digits}`);
        const j = await res.json().catch(() => ({}));
        if (!res.ok) {
            showToast(j.error || 'Não foi possível consultar o CNPJ.', 'danger');
            return;
        }
        const d = j.empresa || {};
        const setIfEmpty = (elId, v) => {
            const el = document.getElementById(elId);
            if (el && v && !el.value.trim()) el.value = v;
        };
        if (d.razao_social) document.getElementById('emp-razao').value = d.razao_social;
        setIfEmpty('emp-fantasia', d.nome_fantasia);
        setIfEmpty('emp-endereco', d.endereco);
        setIfEmpty('emp-telefone', d.telefone);
        setIfEmpty('emp-email', d.email);
        showToast('Dados do CNPJ carregados. Confira antes de salvar.', 'success');
    } catch (e) {
        console.error('Erro no lookup de CNPJ', e);
        showToast('Consulta de CNPJ indisponível agora.', 'danger');
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = htmlOrig; }
    }
}

// ── Impressão do orçamento ───────────────────────────────────────────
async function imprimirOrcamento() {
    const id = document.getElementById('orc-lead-id').value;
    const lead = (Array.isArray(leads) ? leads : []).find(l => l.id === id);
    const itens = lead ? parseOrcamentoArray(lead.orcamento) : [];

    if (itens.length === 0) {
        showToast('Adicione ao menos um procedimento antes de imprimir.', 'danger');
        return;
    }

    // Empresa emitente: a escolhida no seletor -> a do lead -> a padrão.
    if (orcEmpresasCache.length === 0) { try { await fetchEmpresas(true); } catch (e) {} }
    const empSelId = (document.getElementById('orc-empresa') || {}).value || (lead && lead.empresa_id) || '';
    let emp = orcEmpresaById(empSelId) || orcEmpresaPadrao() || {};

    const pac = {
        nome: document.getElementById('orc-pac-nome').value.trim(),
        cpf: document.getElementById('orc-pac-cpf').value.trim(),
        telefone: document.getElementById('orc-pac-telefone').value.trim(),
        endereco: document.getElementById('orc-pac-endereco').value.trim()
    };

    const brl = n => 'R$ ' + (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    let total = 0;
    const linhas = itens.map(it => {
        const valor = parseFloat(String(it.valor).replace(',', '.')) || 0;
        const desc = Math.min(Math.max(parseFloat(it.desconto) || 0, 0), 100);
        const final = valor * (1 - desc / 100);
        total += final;
        return `<tr>
            <td>${escapeHtml(it.procedimento || '—')}</td>
            <td class="num">${brl(valor)}</td>
            <td class="num">${desc ? desc + '%' : '—'}</td>
            <td class="num">${brl(final)}</td>
            <td>${escapeHtml(it.formaPagamento || '—')}</td>
        </tr>${it.condicoes ? `<tr class="cond"><td colspan="5">${escapeHtml(it.condicoes)}</td></tr>` : ''}`;
    }).join('');

    const hoje = new Date();
    const dataEmissao = hoje.toLocaleDateString('pt-BR');
    const validade = new Date(hoje.getTime() + 15 * 86400000).toLocaleDateString('pt-BR');

    const row = (label, val) => val ? `<div><span class="lbl">${label}</span> ${escapeHtml(val)}</div>` : '';

    const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
<title>Orçamento${pac.nome ? ' - ' + escapeHtml(pac.nome) : ''}</title>
<style>
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; color: #1a1a1a; margin: 0; padding: 40px; font-size: 13px; line-height: 1.5; }
    h1 { font-size: 20px; margin: 0 0 4px; }
    .muted { color: #666; }
    .doc-head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #333; padding-bottom: 16px; margin-bottom: 20px; gap: 24px; }
    .doc-head .company { max-width: 60%; display: flex; gap: 14px; align-items: flex-start; }
    .doc-head .company .logo { max-height: 64px; max-width: 180px; object-fit: contain; flex-shrink: 0; }
    .doc-head .company .name { font-size: 16px; font-weight: 700; }
    .doc-title { text-align: right; }
    .doc-title .big { font-size: 22px; font-weight: 700; letter-spacing: 1px; }
    .block { margin-bottom: 20px; }
    .block h2 { font-size: 12px; text-transform: uppercase; letter-spacing: 1px; color: #555; border-bottom: 1px solid #ddd; padding-bottom: 4px; margin: 0 0 8px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 24px; }
    .lbl { color: #888; display: inline-block; min-width: 70px; }
    table { width: 100%; border-collapse: collapse; margin-top: 4px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #e2e2e2; }
    th { background: #f4f4f4; font-size: 11px; text-transform: uppercase; letter-spacing: .5px; }
    td.num, th.num { text-align: right; white-space: nowrap; }
    tr.cond td { font-size: 11px; color: #666; padding-top: 2px; border-bottom: 1px solid #e2e2e2; }
    .total { text-align: right; font-size: 16px; font-weight: 700; margin-top: 12px; }
    .foot { margin-top: 32px; font-size: 11px; color: #666; border-top: 1px solid #ddd; padding-top: 12px; }
    .sign { margin-top: 56px; display: flex; justify-content: space-between; gap: 40px; }
    .sign div { flex: 1; border-top: 1px solid #333; padding-top: 6px; text-align: center; font-size: 11px; }
    @media print { body { padding: 0; } .noprint { display: none; } }
    .noprint { position: fixed; top: 12px; right: 12px; }
    .noprint button { padding: 8px 16px; font-size: 13px; cursor: pointer; }
</style></head><body>
<div class="noprint"><button onclick="window.print()">Imprimir</button></div>

<div class="doc-head">
    <div class="company">
        ${emp.logo ? `<img class="logo" src="${emp.logo}" alt="">` : ''}
        <div>
            <div class="name">${escapeHtml(emp.nome_fantasia || emp.razao_social || 'Sua Empresa')}</div>
            ${emp.nome_fantasia && emp.razao_social && emp.nome_fantasia !== emp.razao_social ? `<div class="muted">${escapeHtml(emp.razao_social)}</div>` : ''}
            ${emp.cnpj ? `<div class="muted">CNPJ: ${escapeHtml(emp.cnpj)}</div>` : ''}
            ${(emp.inscricao_estadual || emp.inscricao_municipal) ? `<div class="muted">${[emp.inscricao_estadual ? 'IE: ' + escapeHtml(emp.inscricao_estadual) : '', emp.inscricao_municipal ? 'IM: ' + escapeHtml(emp.inscricao_municipal) : ''].filter(Boolean).join(' · ')}</div>` : ''}
            ${emp.endereco ? `<div class="muted">${escapeHtml(emp.endereco)}</div>` : ''}
            ${emp.telefone ? `<div class="muted">Tel: ${escapeHtml(emp.telefone)}</div>` : ''}
            ${emp.email ? `<div class="muted">${escapeHtml(emp.email)}</div>` : ''}
            ${emp.site ? `<div class="muted">${escapeHtml(emp.site)}</div>` : ''}
        </div>
    </div>
    <div class="doc-title">
        <div class="big">ORÇAMENTO</div>
        <div class="muted">Emissão: ${dataEmissao}</div>
        <div class="muted">Válido até: ${validade}</div>
    </div>
</div>

<div class="block">
    <h2>Dados do paciente</h2>
    <div class="grid">
        ${row('Nome', pac.nome) || '<div class="muted">Paciente não informado</div>'}
        ${row('CPF', pac.cpf)}
        ${row('Telefone', pac.telefone)}
        ${row('Endereço', pac.endereco)}
    </div>
</div>

<div class="block">
    <h2>Itens do orçamento</h2>
    <table>
        <thead><tr>
            <th>Produto / Serviço</th>
            <th class="num">Valor</th>
            <th class="num">Desconto</th>
            <th class="num">Valor final</th>
            <th>Forma de pagamento</th>
        </tr></thead>
        <tbody>${linhas}</tbody>
    </table>
    <div class="total">Total: ${brl(total)}</div>
</div>

${emp.dados_pagamento ? `<div class="block">
    <h2>Dados para pagamento</h2>
    <div class="muted" style="white-space: pre-line;">${escapeHtml(emp.dados_pagamento)}</div>
</div>` : ''}

<div class="sign">
    <div>${escapeHtml(emp.responsavel_tecnico || 'Assinatura da empresa')}</div>
    <div>Assinatura do paciente</div>
</div>

<div class="foot">
    Este orçamento tem caráter informativo e validade de 15 dias a partir da data de emissão.
    Valores e condições sujeitos a alteração após esse período.${emp.responsavel_tecnico ? `<br>Responsável técnico: ${escapeHtml(emp.responsavel_tecnico)}` : ''}
</div>

<script>window.onload = function () { setTimeout(function () { window.print(); }, 300); };<\/script>
</body></html>`;

    const w = window.open('', '_blank');
    if (!w) { showToast('Permita pop-ups para imprimir o orçamento.', 'danger'); return; }
    w.document.open();
    w.document.write(html);
    w.document.close();
}

function cancelEditOrcamentoItem() {
    document.getElementById('orc-editing-id').value = '';
    document.getElementById('orc-procedimento').value = '';
    document.getElementById('orc-valor').value = '';
    document.getElementById('orc-desconto').value = '';
    document.getElementById('orc-forma-pagamento').value = '';
    document.getElementById('orc-condicoes').value = '';
    document.getElementById('orc-form-title').innerHTML = '<i class="fa-solid fa-plus"></i> Adicionar Procedimento';
    document.getElementById('orc-save-btn').innerHTML = '<i class="fa-solid fa-plus"></i> Adicionar Procedimento';
    document.getElementById('orc-save-btn').setAttribute('onclick', 'addOrcamentoItem()');
    document.getElementById('orc-cancel-edit-btn').style.display = 'none';
    orcUpdatePreview();
}

function editOrcamentoItem(orcId) {
    const id = document.getElementById('orc-lead-id').value;
    const lead = leads.find(l => l.id === id);
    if (!lead) return;
    const item = parseOrcamentoArray(lead.orcamento).find(i => i.id === orcId);
    if (!item) return;

    document.getElementById('orc-editing-id').value = orcId;
    document.getElementById('orc-procedimento').value = item.procedimento || '';
    document.getElementById('orc-valor').value = item.valor ? formatCurrencyBRLValue(item.valor) : '';
    document.getElementById('orc-desconto').value = item.desconto || '';
    document.getElementById('orc-forma-pagamento').value = item.formaPagamento || '';
    document.getElementById('orc-condicoes').value = item.condicoes || '';
    document.getElementById('orc-form-title').innerHTML = '<i class="fa-solid fa-pen"></i> Editar Procedimento';
    document.getElementById('orc-save-btn').innerHTML = '<i class="fa-solid fa-save"></i> Salvar Alterações';
    document.getElementById('orc-save-btn').setAttribute('onclick', 'updateOrcamentoItem()');
    document.getElementById('orc-cancel-edit-btn').style.display = 'inline-block';
    orcUpdatePreview();
    const formEl = document.querySelector('#modalOrcamento .orcx-form');
    if (formEl) formEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

async function addOrcamentoItem() {
    const id = document.getElementById('orc-lead-id').value;
    const procedimento = document.getElementById('orc-procedimento').value;
    // O campo mostra "1.000,00" (máscara BRL), mas é armazenado como número puro
    // ("1000.00") pra continuar compatível com todo lugar que faz parseFloat(orc.valor).
    const valor = parseCurrencyBRLInput(document.getElementById('orc-valor').value);
    const desconto = document.getElementById('orc-desconto').value;
    const formaPagamento = document.getElementById('orc-forma-pagamento').value;
    const condicoes = document.getElementById('orc-condicoes').value;
    if (!procedimento) return;

    const lead = leads.find(l => l.id === id);
    if (!lead) return;

    try {
        const res = await fetch(`/api/leads/${id}/orcamentos`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ procedimento, valor, desconto, formaPagamento, condicoes })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao adicionar orçamento');

        lead.orcamento = JSON.stringify(data.items);
        if (!String(lead.column || '').startsWith('stg_') && lead.column !== 'col-negociando') lead.column = 'col-orcado';
        renderBoard();
        cancelEditOrcamentoItem();
        renderOrcamentoItemsList(id);
        lppRefreshOrcamentos(id);
    } catch (e) {
        console.error('Erro ao salvar orcamento', e);
        alert(e.message || 'Erro ao adicionar orçamento');
    }
}

async function updateOrcamentoItem() {
    const id = document.getElementById('orc-lead-id').value;
    const orcId = document.getElementById('orc-editing-id').value;
    if (!orcId) return addOrcamentoItem();

    const procedimento = document.getElementById('orc-procedimento').value;
    const valor = parseCurrencyBRLInput(document.getElementById('orc-valor').value);
    const desconto = document.getElementById('orc-desconto').value;
    const formaPagamento = document.getElementById('orc-forma-pagamento').value;
    const condicoes = document.getElementById('orc-condicoes').value;

    const lead = leads.find(l => l.id === id);
    if (!lead) return;

    try {
        const res = await fetch(`/api/leads/${id}/orcamentos/${orcId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ procedimento, valor, desconto, formaPagamento, condicoes })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao editar orçamento');

        lead.orcamento = JSON.stringify(data.items);
        renderBoard();
        cancelEditOrcamentoItem();
        renderOrcamentoItemsList(id);
        lppRefreshOrcamentos(id);
    } catch (e) {
        console.error('Erro ao editar orcamento', e);
        alert(e.message || 'Erro ao editar orçamento');
    }
}

async function deleteOrcamentoItem(orcId) {
    const id = document.getElementById('orc-lead-id').value;
    if (!await customConfirm('Deseja realmente excluir este procedimento orçado?', 'Excluir Orçamento')) return;

    const lead = leads.find(l => l.id === id);
    if (!lead) return;

    try {
        const res = await fetch(`/api/leads/${id}/orcamentos/${orcId}`, { method: 'DELETE' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao excluir orçamento');

        lead.orcamento = JSON.stringify(data.items);
        renderBoard();
        cancelEditOrcamentoItem();
        renderOrcamentoItemsList(id);
        lppRefreshOrcamentos(id);
    } catch (e) {
        console.error('Erro ao excluir orcamento', e);
        alert(e.message || 'Erro ao excluir orçamento');
    }
}

async function deleteLead(id) {
    if(await customConfirm("Tem certeza que deseja deletar este paciente?")) {
        try {
            const res = await fetch(`/api/leads/${id}`, { method: 'DELETE' });
            const json = await res.json();
            if (json.success) {
                leads = leads.filter(l => l.id !== id);
                renderBoard();
            } else {
                await customAlert("Erro ao deletar: " + (json.error || "Desconhecido"));
            }
        } catch (e) {
            console.error("Erro ao deletar lead", e);
            await customAlert("Erro ao deletar o lead.");
        }
    }
}

// === SUGESTÕES INTELIGENTES DE AGENDAMENTO ===
function renderDayChips() {
    const container = document.getElementById('sugestoes-dias');
    if (!container) return;
    container.innerHTML = '';
    
    const today = new Date();
    for (let i = 0; i < 5; i++) {
        const d = new Date(today);
        d.setDate(today.getDate() + i);
        // Pula domingos (opcional, mas comum em clínicas)
        if (d.getDay() === 0) {
            today.setDate(today.getDate() + 1);
            d.setDate(d.getDate() + 1);
        }
        
        const dateStr = d.toISOString().split('T')[0];
        let label = d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
        if (i === 0) label = "Hoje";
        if (i === 1) label = "Amanhã";
        
        const chip = document.createElement('div');
        chip.className = 'suggestion-chip';
        if (i === 0) chip.classList.add('active');
        chip.innerText = label;
        chip.onclick = () => {
            document.getElementById('ag-data').value = dateStr;
            document.querySelectorAll('#sugestoes-dias .suggestion-chip').forEach(c => c.classList.remove('active'));
            chip.classList.add('active');
            loadTimeSuggestions();
        };
        container.appendChild(chip);
    }
    
    // Tenta carregar horários para o dia atual automaticamente se houver profissional
    loadTimeSuggestions();
}

async function loadTimeSuggestions() {
    const doctorId = document.getElementById('ag-user').value;
    const dateStr = document.getElementById('ag-data').value;
    const container = document.getElementById('sugestoes-horas');
    const loader = document.getElementById('sugestao-loader');
    
    if (!doctorId || !dateStr || !container) {
        if(container) container.style.display = 'none';
        return;
    }
    
    container.style.display = 'flex';
    container.innerHTML = '';
    loader.style.display = 'block';
    
    try {
        const res = await fetch(`/api/availability?user_id=${doctorId}&date=${dateStr}`);
        const data = await res.json();
        
        loader.style.display = 'none';
        
        if (data.slots && data.slots.length > 0) {
            data.slots.forEach(time => {
                const chip = document.createElement('div');
                chip.className = 'suggestion-chip';
                chip.innerText = time;
                chip.onclick = () => {
                    document.getElementById('ag-hora').value = time;
                    document.querySelectorAll('#sugestoes-horas .suggestion-chip').forEach(c => c.classList.remove('active'));
                    chip.classList.add('active');
                };
                container.appendChild(chip);
            });
        } else {
            container.innerHTML = '<span style="font-size: 0.8rem; color: var(--accent-danger);">Nenhum horário livre</span>';
        }
    } catch (e) {
        loader.style.display = 'none';
        container.innerHTML = '<span style="font-size: 0.8rem; color: var(--text-muted);">Erro ao carregar</span>';
    }
}

// Escutar mudanças nos selects nativos
document.addEventListener('DOMContentLoaded', () => {
    const agUser = document.getElementById('ag-user');
    const agData = document.getElementById('ag-data');
    if(agUser) agUser.addEventListener('change', loadTimeSuggestions);
    if(agData) agData.addEventListener('change', loadTimeSuggestions);
});

// === INTEGRAÇÃO COM A VERCEL (QUE FALA COM AMIGO APP) ===
function resetAgendamentoForm() {
    window.selectedPatientId = null;
    // Sem isso, depois da primeira edição de um atendimento existente na sessão,
    // todo agendamento novo seguinte era tratado como edição (isNewAppointment
    // ficava sempre false) e o confete de comemoração parava de disparar.
    window.currentEditingAttendanceId = null;
    window.currentEditingAttendance = null;
    const idsToClear = [
        'ag-lead-id', 'ag-place', 'ag-user', 'ag-event', 'ag-event-search',
        'ag-patient-name', 'ag-patient-phone', 'ag-patient-email', 'ag-patient-born', 'ag-patient-cpf'
    ];
    const st = document.getElementById('ag-extrair-status');
    if (st) st.textContent = '';
    idsToClear.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    const confirmBtn = document.querySelector('#integrationActions .btn-save');
    if (confirmBtn) confirmBtn.innerText = "Enviar para o Amigo App →";
}

function formatarCpf(v) {
    const c = String(v || '').replace(/\D/g, '');
    return c.length === 11 ? c.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : c;
}

// A IA lê a conversa do paciente e preenche nome completo, nascimento, CPF,
// e-mail e telefone. Automática (manual=false) só completa campo vazio — e troca
// o nome quando a conversa traz um nome mais completo que o do WhatsApp. O botão
// (manual=true) sobrescreve com o que a IA achar. A atendente sempre confere.
async function extrairDadosDaConversa(manual) {
    const st = document.getElementById('ag-extrair-status');
    const btn = document.getElementById('ag-extrair-btn');
    const campo = id => document.getElementById(id);
    const phone = (campo('ag-patient-phone').value || '').replace(/\D/g, '');
    if (!phone) { if (manual) st.textContent = 'Preencha o telefone para eu procurar a conversa.'; return; }
    const leadAberto = campo('ag-lead-id').value;
    st.textContent = 'Lendo a conversa…';
    if (btn) btn.disabled = true;
    try {
        const res = await fetch('/api/agendamento/extrair-dados', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone })
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error);
        if (campo('ag-lead-id').value !== leadAberto) return; // fechou/trocou de paciente no meio
        const d = json.dados || {};
        const preenchidos = [];
        const pode = el => manual || !el.value.trim();
        if (d.nome) {
            const el = campo('ag-patient-name');
            const maisCompleto = d.nome.split(' ').length > el.value.trim().split(/\s+/).filter(Boolean).length;
            if (manual || !el.value.trim() || maisCompleto) {
                el.value = d.nome;
                preenchidos.push('nome');
                // 'change' atualiza o resumo do modal sem abrir a busca de pacientes (que é no 'input').
                el.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }
        if (d.born && pode(campo('ag-patient-born'))) { campo('ag-patient-born').value = d.born; preenchidos.push('nascimento'); }
        if (d.cpf && pode(campo('ag-patient-cpf'))) { campo('ag-patient-cpf').value = formatarCpf(d.cpf); preenchidos.push('CPF'); }
        if (d.email && pode(campo('ag-patient-email'))) { campo('ag-patient-email').value = d.email; preenchidos.push('e-mail'); }
        st.textContent = preenchidos.length
            ? 'Preenchido pela conversa: ' + preenchidos.join(', ') + '. Confira antes de enviar.'
            : (json.achou ? 'Os dados da conversa já estão no formulário.' : 'Não achei os dados do paciente na conversa.');
    } catch (e) {
        st.textContent = e.message || 'Não consegui ler a conversa agora.';
    } finally {
        if (btn) btn.disabled = false;
    }
}

function openAgendamentoModal(cardId) {
    const lead = leads.find(l => l.id === cardId);
    if (!lead) return;
    
    resetAgendamentoForm();
    
    draggedLead = lead; // Configura o lead ativo do Kanban
    
    document.getElementById('ag-lead-id').value = cardId;
    document.getElementById('ag-data').value = new Date().toISOString().split('T')[0]; // Hoje

    // Os dados do paciente aparecem também vindo do Kanban. Antes ficavam escondidos
    // e o Amigo recebia o nome do WhatsApp (quase sempre só o primeiro nome) e
    // nascimento fixo em 01/01/1990 — a idade saía errada.
    document.getElementById('directScheduleFields').style.display = 'block';
    document.getElementById('ag-patient-name').value = (lead.nome && lead.nome !== 'Lead WhatsApp') ? lead.nome : '';
    document.getElementById('ag-patient-phone').value = lead.telefone || '';
    document.getElementById('ag-patient-email').value = lead.email || '';
    document.getElementById('ag-patient-born').value = lead.born ? String(lead.born).split('T')[0] : '';
    document.getElementById('ag-patient-cpf').value = lead.cpf ? formatarCpf(lead.cpf) : '';
    extrairDadosDaConversa(false);
    
    renderDayChips(); // Iniciar sugestões
    
    document.getElementById('modalAgendamento').classList.add('active');
}

function openGridScheduleModal(doctorId, time) {
    resetAgendamentoForm();
    draggedLead = null; // Não há lead ativo, agendamento direto
    
    // Mostra os campos de nome/telefone
    document.getElementById('directScheduleFields').style.display = 'block';
    
    // Preenche a data, hora e profissional
    document.getElementById('ag-data').value = currentAgendaDate;
    document.getElementById('ag-hora').value = time;
    
    const docSelect = document.getElementById('ag-user');
    if (docSelect) docSelect.value = doctorId;
    
    renderDayChips(); // Iniciar sugestões
    
    document.getElementById('modalAgendamento').classList.add('active');
}

function closeAgendamentoModal() {
    document.getElementById('modalAgendamento').classList.remove('active');
}

function cancelAgendamento() {
    closeAgendamentoModal();
}

window.currentEditingAttendanceId = null;
window.currentEditingAttendance = null;

function openPatientDetailsModal(attId, event) {
    if (event) event.stopPropagation(); // Previne o clique na grid-cell por baixo
    
    if (!window.currentAgendaAttendances) return;
    
    const att = window.currentAgendaAttendances.find(a => String(a.id) === String(attId));
    if (!att) return;
    
    window.currentEditingAttendance = att;
    window.currentEditingAttendanceId = att.id;
    
    document.getElementById('pd-name').innerText = (att.patient && att.patient.name) ? att.patient.name : 'Desconhecido';
    
    let phone = '-';
    let waLink = '#';
    if (att.patient && att.patient.contact_cellphone) {
        phone = att.patient.contact_cellphone;
        // Clean non-digits
        const rawPhone = phone.replace(/\D/g, '');
        waLink = `https://wa.me/55${rawPhone}`;
        
        // Tenta formatar telefone BR se tiver 11 digitos
        if (phone.length === 11) {
            phone = `(${phone.substring(0,2)}) ${phone.substring(2,7)}-${phone.substring(7,11)}`;
        }
    }
    
    const phoneEl = document.getElementById('pd-phone');
    phoneEl.innerText = phone;
    if (phone !== '-') {
        phoneEl.href = waLink;
        phoneEl.target = "_blank";
        phoneEl.style.color = "var(--accent-success)";
        phoneEl.style.textDecoration = "none";
        phoneEl.innerHTML = `<i class="fa-brands fa-whatsapp"></i> ${phone}`;
    } else {
        phoneEl.removeAttribute('href');
        phoneEl.style.color = "inherit";
        phoneEl.innerHTML = phone;
    }
    
    document.getElementById('pd-service').innerText = (att.agenda_event && att.agenda_event.name) ? att.agenda_event.name : '-';
    document.getElementById('pd-doctor').innerText = (att.user && att.user.name) ? att.user.name : '-';
    document.getElementById('pd-obs').innerText = att.observation || 'Sem observações/origem';
    
    document.getElementById('modalPatientDetails').classList.add('active');
}

function closePatientDetailsModal() {
    document.getElementById('modalPatientDetails').classList.remove('active');
}

function openEditAgendamentoModal() {
    // Guardamos antes: resetAgendamentoForm() abaixo zera estes globais, e o
    // fluxo de edição precisa deles (senão att fica null e o PUT vira POST/duplicata).
    const att = window.currentEditingAttendance;
    const attId = window.currentEditingAttendanceId;
    if (!att) return;

    if (typeof loggedUser === 'undefined' || !loggedUser || loggedUser.role !== 'admin') {
        customAlert("Apenas administradores podem editar o histórico de agendamento.");
        return;
    }

    closePatientDetailsModal();
    resetAgendamentoForm();

    // Restaura o alvo da edição que o reset acabou de limpar.
    window.currentEditingAttendance = att;
    window.currentEditingAttendanceId = attId;

    draggedLead = null;
    document.getElementById('ag-lead-id').value = '';
    document.getElementById('directScheduleFields').style.display = 'block';
    
    if(att.start_date) {
        try {
            const parts = att.start_date.split('T');
            if (parts.length === 2) {
                document.getElementById('ag-data').value = parts[0];
                document.getElementById('ag-hora').value = parts[1].substring(0,5);
            }
        } catch(e) {}
    }
    
    document.getElementById('ag-patient-name').value = (att.patient && att.patient.name) ? att.patient.name.replace(' [MKT]','').replace(/\s*\(Nati\)/i, '') : '';
    document.getElementById('ag-patient-phone').value = (att.patient && att.patient.contact_cellphone) ? att.patient.contact_cellphone : '';
    
    const docSelect = document.getElementById('ag-user');
    if (docSelect && att.user) docSelect.value = att.user.id;
    
    const eventHidden = document.getElementById('ag-event');
    if (eventHidden && att.agenda_event) eventHidden.value = att.agenda_event.id;
    
    const eventSearch = document.getElementById('ag-event-search');
    if (eventSearch && att.agenda_event) eventSearch.value = att.agenda_event.name;
    
    const placeSelect = document.getElementById('ag-place');
    if (placeSelect && att.place) placeSelect.value = att.place.id;
    
    const confirmBtn = document.querySelector('#integrationActions .btn-save');
    if (confirmBtn) confirmBtn.innerText = "Atualizar no Amigo App →";
    
    document.getElementById('modalAgendamento').classList.add('active');
}

async function confirmAgendamento() {
    // Guardado antes do fetch: window.currentEditingAttendanceId é zerado no sucesso,
    // então precisamos saber agora se isso é um agendamento novo (celebra) ou edição (não celebra).
    const isNewAppointment = !window.currentEditingAttendanceId;

    const dataAg = document.getElementById('ag-data').value;
    const horaAg = document.getElementById('ag-hora').value;
    const placeId = document.getElementById('ag-place').value;
    const doctorId = document.getElementById('ag-user').value;
    const procedureId = document.getElementById('ag-event').value;
    
    if(!dataAg || !horaAg || !placeId || !doctorId || !procedureId) {
        await customAlert("Preencha todos os campos do agendamento!");
        return;
    }
    
    let leadName = "";
    let leadPhone = "";
    let leadEmail = "";
    let patientBorn = "1990-01-01"; // Default exigido
    
    let fbClickId = '';
    
    // Kanban ou grade da agenda: os dados vêm sempre do formulário.
    leadName = document.getElementById('ag-patient-name').value.trim().replace(/\s+/g, ' ');
    leadPhone = document.getElementById('ag-patient-phone').value;
    leadEmail = (document.getElementById('ag-patient-email') || {}).value || '';
    const bornVal = (document.getElementById('ag-patient-born') || {}).value || '';
    const cpfVal = ((document.getElementById('ag-patient-cpf') || {}).value || '').replace(/\D/g, '');
    if (draggedLead) fbClickId = draggedLead.fb_click_id || '';
    if (!leadName) {
        await customAlert("Preencha o nome do paciente!");
        return;
    }
    // Paciente novo no Amigo: o nascimento vai para o cadastro e define a idade.
    // Paciente já existente (escolhido na busca) ou edição mantém o que o Amigo tem.
    const pacienteNovo = !window.selectedPatientId && !window.currentEditingAttendanceId;
    if (pacienteNovo && !bornVal) {
        await customAlert("Preencha a data de nascimento do paciente.");
        return;
    }
    if (bornVal) patientBorn = bornVal;
    if (pacienteNovo && !leadName.includes(' ')
        && !await customConfirm('Só o primeiro nome foi preenchido. Enviar para o Amigo assim mesmo?', 'Nome incompleto')) {
        return;
    }
    
    const selPlace = document.getElementById('ag-place');
    const placeName = selPlace.options[selPlace.selectedIndex]?.text || '';
    
    const procedureName = document.getElementById('ag-event-search').value || '';
    const valor1 = document.getElementById('ag-valor1').value || '0.00';
    const valor2 = document.getElementById('ag-valor2').value || '0.00';
    const statusPag = document.getElementById('ag-status-pag').value;
    const origemVal = document.getElementById('ag-origem').value;
    const agendadoPor = (typeof loggedUser !== 'undefined' && loggedUser && loggedUser.username) ? loggedUser.username : 'Desconhecido';

    const payload = {
        lead_id: document.getElementById('ag-lead-id')?.value || (draggedLead ? draggedLead.id : null),
        appointment_date: dataAg,
        appointment_time: horaAg,
        place_id: placeId,
        place_name: placeName,
        user_id: doctorId,
        event_id: procedureId,
        procedure_name: procedureName,
        patient_name: leadName,
        patient_phone: leadPhone,
        patient_email: leadEmail,
        patient_born: patientBorn,
        patient_cpf: cpfVal,
        fb_click_id: fbClickId,
        valor_primario: valor1,
        valor_secundario: valor2,
        status_pagamento: statusPag,
        origem: origemVal,
        agendado_por: agendadoPor,
        attendance_id: window.currentEditingAttendanceId,
        patient_id: window.selectedPatientId,
        unidade_id: typeof getSelectedUnidadeId === 'function' ? getSelectedUnidadeId() : undefined
    };
    
    const loader = document.getElementById('integrationLoader');
    loader.classList.add('active');
    
    try {
        const response = await fetch('/api/agendar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        
        const result = await response.json();
        
        if (!response.ok) {
            throw new Error(result.error || "Erro desconhecido na API do Amigo App");
        }
        
        if (isNewAppointment) celebrateAgendamento();
        await customAlert("Agendamento criado com sucesso no Amigo App!");

        if (draggedLead) {
            const mudou = {};
            if (leadName && leadName !== draggedLead.nome) mudou.nome = leadName;
            if (bornVal && bornVal !== String(draggedLead.born || '').split('T')[0]) mudou.born = bornVal;
            if (leadEmail && leadEmail !== (draggedLead.email || '')) mudou.email = leadEmail;
            if (cpfVal.length === 11 && cpfVal !== String(draggedLead.cpf || '').replace(/\D/g, '')) mudou.cpf = cpfVal;
            if (Object.keys(mudou).length) {
                Object.assign(draggedLead, mudou);
                fetch(`/api/leads/${draggedLead.id}`, {
                    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mudou)
                }).catch(e => console.error('Erro ao guardar os dados do paciente no lead:', e));
            }
            draggedLead.column = 'col-agendado';
            renderBoard();
            updateLeadColumnOnServer(draggedLead.id, 'col-agendado');
        } else {
            // Se foi direto da agenda, atualizar a grade
            renderAgendaGrid();
        }
        closePatientDetailsModal();
        closeAgendamentoModal();
        
        // Reseta o botão de confirmação e id
        const confirmBtn = document.querySelector('#integrationActions .btn-save');
        if (confirmBtn) confirmBtn.innerText = "Enviar para o Amigo App →";
        window.currentEditingAttendanceId = null;
        window.currentEditingAttendance = null;
        
        // Atualiza dashboard em segundo plano após o agendamento
        fetchLeadsFromServer(true).then(() => renderDashboard());
    } catch (error) {
        console.error("Erro ao agendar/atualizar:", error);
        await customAlert(error.message);
    } finally {
        loader.classList.remove('active');
    }
}

function exportarCSVFinanceiro() {
    // Acompanha o toggle da tela: por padrão só os agendamentos deste sistema.
    const incluirAmigo = document.getElementById('filtro-incluir-amigo')?.checked;
    window.location.href = '/api/export-csv' + (incluirAmigo ? '?only_local=0' : '');
}

// === NAVEGAÇÃO DE ABAS ===
// Flyouts horizontais da sidebar (Relacionamento, Campanhas) — reparentados
// pro body porque a sidebar tem overflow-y:auto, que corta (clipa) qualquer
// filho que ultrapasse sua borda direita (mesmo problema já resolvido no sino
// de notificações). Genérico o bastante pra qualquer novo flyout de menu.
let sidebarFlyoutCloseTimers = {};

function openSidebarFlyout(flyoutId, triggerId) {
    cancelCloseSidebarFlyout(flyoutId);
    const flyout = document.getElementById(flyoutId);
    const trigger = document.getElementById(triggerId);
    if (!flyout || !trigger) return;

    if (flyout.parentElement !== document.body) {
        document.body.appendChild(flyout);
    }

    const rect = trigger.getBoundingClientRect();
    const gap = 10;
    const sidebar = trigger.closest('header');
    // Mantém a sidebar aberta enquanto o flyout estiver visível — evita o
    // "buraco" entre a barra recolhida e o flyout ao mover o mouse.
    if (sidebar) sidebar.classList.add('sb-flyout-open');
    // Ancora SEMPRE na borda da sidebar já expandida (232px = CSS
    // header.sb-collapsed:hover { width: 232px }). Não medir getBoundingClientRect
    // da sidebar aqui: a largura está em transição e mediria um valor menor,
    // jogando o flyout por cima do menu.
    flyout.style.display = 'flex';
    flyout.style.flexDirection = 'column';
    // Acima da sidebar (que fica em z-index 10000 quando expandida no hover).
    flyout.style.zIndex = '10001';

    const isMobile = window.matchMedia('(max-width: 768px)').matches;
    if (isMobile && sidebar) {
        // No celular a sidebar é um drawer estreito — o flyout horizontal saía
        // da tela. Vira um painel dentro do drawer, logo abaixo do item.
        const sb = sidebar.getBoundingClientRect();
        flyout.style.left = Math.round(sb.left + 12) + 'px';
        flyout.style.width = Math.round(sb.width - 24) + 'px';
        flyout.style.top = Math.round(rect.bottom + 4) + 'px';
        flyout.style.maxHeight = Math.max(160, window.innerHeight - rect.bottom - 24) + 'px';
        flyout.style.overflowY = 'auto';
    } else {
        flyout.style.width = '';
        flyout.style.maxHeight = '';
        flyout.style.overflowY = '';
        const EXPANDED_SIDEBAR_W = 232;
        const sidebarLeft = sidebar ? sidebar.getBoundingClientRect().left : 0;
        const measuredRight = sidebar ? sidebar.getBoundingClientRect().right : rect.right;
        // usa o maior entre a largura-alvo e a medida atual — nunca sob a barra
        const anchorRight = Math.max(sidebarLeft + EXPANDED_SIDEBAR_W, measuredRight);
        flyout.style.left = Math.round(anchorRight + gap) + 'px';
        flyout.style.top = Math.round(rect.top) + 'px';
    }

    // Reinicia a animação de abertura toda vez (remove + força reflow + adiciona de novo).
    flyout.classList.remove('sb-flyout-visible');
    void flyout.offsetWidth;
    flyout.classList.add('sb-flyout-visible');

    if (!isMobile) requestAnimationFrame(() => {
        const overflowBottom = flyout.getBoundingClientRect().bottom - window.innerHeight;
        if (overflowBottom > 0) {
            flyout.style.top = Math.max(8, rect.top - overflowBottom - 8) + 'px';
        }
    });
}

function scheduleCloseSidebarFlyout(flyoutId) {
    cancelCloseSidebarFlyout(flyoutId);
    sidebarFlyoutCloseTimers[flyoutId] = setTimeout(() => {
        const flyout = document.getElementById(flyoutId);
        if (flyout) flyout.style.display = 'none';
        releaseSidebarFlyoutPin();
    }, 250);
}

// Só solta a sidebar quando NENHUM flyout de submenu está visível.
function releaseSidebarFlyoutPin() {
    // Vale pra qualquer submenu do menu (Agenda, Campanhas, Relacionamento, Mais...):
    // a lista fixa esquecia o da Agenda e recolhia a barra com ele aberto.
    const anyOpen = [...document.querySelectorAll('.sb-flyout')].some(f =>
        f.style.display && f.style.display !== 'none');
    if (!anyOpen) {
        const header = document.querySelector('header');
        if (header) header.classList.remove('sb-flyout-open');
    }
}

function cancelCloseSidebarFlyout(flyoutId) {
    if (sidebarFlyoutCloseTimers[flyoutId]) {
        clearTimeout(sidebarFlyoutCloseTimers[flyoutId]);
        sidebarFlyoutCloseTimers[flyoutId] = null;
    }
}

// Wrappers (mantêm os nomes já usados nos onmouseenter/onmouseleave existentes)
function openRelacionamentoFlyout() { openSidebarFlyout('relacionamento-flyout', 'tab-relacionamento-main'); }
function scheduleCloseRelacionamentoFlyout() { scheduleCloseSidebarFlyout('relacionamento-flyout'); }
function cancelCloseRelacionamentoFlyout() { cancelCloseSidebarFlyout('relacionamento-flyout'); }

function openCampanhasFlyout() { openSidebarFlyout('campanhas-flyout', 'tab-campanhas-main'); }
function scheduleCloseCampanhasFlyout() { scheduleCloseSidebarFlyout('campanhas-flyout'); }
function cancelCloseCampanhasFlyout() { cancelCloseSidebarFlyout('campanhas-flyout'); }

// "Mais": o que não é do dia a dia (menu enxuto, 16/12/2026).
function openMaisFlyout() { openSidebarFlyout('mais-flyout', 'tab-mais-main'); }

// "Agenda": passar o mouse mostra Agenda e Agendamentos (21/12/2026, como no Amigo).
function openAgendaFlyout() { openSidebarFlyout('agenda-flyout', 'tab-agenda'); }
function scheduleCloseAgendaFlyout() { scheduleCloseSidebarFlyout('agenda-flyout'); }
function cancelCloseAgendaFlyout() { cancelCloseSidebarFlyout('agenda-flyout'); }
function scheduleCloseMaisFlyout() { scheduleCloseSidebarFlyout('mais-flyout'); }
function cancelCloseMaisFlyout() { cancelCloseSidebarFlyout('mais-flyout'); }
const ABAS_DO_MAIS = ['fluxos', 'midias', 'procedimentos', 'suplementos', 'cerebro', 'dashboard', 'historico', 'travas'];

function switchTab(tabId) {
    if (window.closeAllAirDatepickers) window.closeAllAirDatepickers();
    const relFlyout = document.getElementById('relacionamento-flyout');
    if (relFlyout) relFlyout.style.display = 'none';
    const campFlyout = document.getElementById('campanhas-flyout');
    if (campFlyout) campFlyout.style.display = 'none';
    const maisFlyout = document.getElementById('mais-flyout');
    if (maisFlyout) maisFlyout.style.display = 'none';
    const agendaFlyout = document.getElementById('agenda-flyout');
    if (agendaFlyout) agendaFlyout.style.display = 'none';
    const sbHeader = document.querySelector('header');
    if (sbHeader) sbHeader.classList.remove('sb-flyout-open');

    const tabTitles = {
        hoje: 'Hoje',
        kanban: 'CRM Vendas',
        agenda: 'Agenda Completa',
        agendamentos: 'Agendamentos',
        chat: 'Atendimento',
        dashboard: 'Dashboard',
        campanhas: 'Campanhas',
        'origem-leads': 'UTMs',
        marketing: 'ROI de Anúncios',
        posvenda: 'Pós-Venda',
        faltantes: 'Faltantes',
        sumidos: 'Sumidos',
        aniversariantes: 'Aniversariantes',
        procedimento: 'Por Procedimento',
        contatos: 'Contatos',
        fluxos: 'Fluxos',
        midias: 'Mídias',
        procedimentos: 'Procedimentos',
        suplementos: 'Suplementos',
        cerebro: 'Segundo Cérebro',
        agente: 'Agente de IA',
        travas: 'Onde trava',
        historico: 'Financeiro',
    };
    if (tabTitles[tabId]) document.title = 'Natuclinic CRM · ' + tabTitles[tabId];

    if (tabId === 'historico') {
        if (!window.location.pathname.includes('historico.html')) {
            window.location.href = 'historico.html';
        }
        return;
    }
    
    if (window.location.pathname.includes('historico.html')) {
        window.location.href = 'index.html?goto=' + encodeURIComponent(tabId);
        return;
    }

    // Trocar de aba pelo menu fecha a ficha do lead — senão a página dedicada
    // (position:fixed, z-index alto) fica cobrindo a view nova.
    if (typeof closeLeadProfile === 'function') closeLeadProfile();

    document.querySelectorAll('.tab-btn, .sb-flyout-item').forEach(btn => btn.classList.remove('active'));
    
    // Ativa o botão da aba atual
    const btn = document.querySelector(`[onclick="switchTab('${tabId}')"]`);
    if(btn) btn.classList.add('active');
    
    // Se for uma sub-aba de relacionamento, manter o dropdown 'pai' ativo também
    if (['posvenda', 'faltantes', 'sumidos', 'aniversariantes', 'procedimento'].includes(tabId)) {
        const mainRelBtn = document.getElementById('tab-relacionamento-main');
        if (mainRelBtn) mainRelBtn.classList.add('active');
    }
    // Idem pro dropdown "Campanhas" (Disparo de Mensagens / UTMs / ROI de Anúncios)
    if (['campanhas', 'origem-leads', 'marketing'].includes(tabId)) {
        const mainCampBtn = document.getElementById('tab-campanhas-main');
        if (mainCampBtn) mainCampBtn.classList.add('active');
    }
    if (ABAS_DO_MAIS.includes(tabId)) document.getElementById('tab-mais-main')?.classList.add('active');
    // Agenda e Agendamentos acendem o item "Agenda" do menu e o subitem certo.
    if (tabId === 'agenda' || tabId === 'agendamentos') {
        document.getElementById('tab-agenda')?.classList.add('active');
        document.getElementById(tabId === 'agenda' ? 'tab-agenda-sub' : 'tab-agendamentos')?.classList.add('active');
    }
    
    const hojeView = document.getElementById('view-hoje');
    if (hojeView) hojeView.style.display = 'none';
    const travasView = document.getElementById('view-travas');
    if (travasView) travasView.style.display = 'none';
    document.getElementById('view-kanban').style.display = 'none';
    document.getElementById('view-agenda').style.display = 'none';
    const chatView = document.getElementById('view-chat');
    if(chatView) chatView.style.display = 'none';
    const dashView = document.getElementById('view-dashboard');
    if(dashView) dashView.style.display = 'none';
    const campView = document.getElementById('view-campanhas');
    if(campView) campView.style.display = 'none';
    const origemView = document.getElementById('view-origem-leads');
    if(origemView) origemView.style.display = 'none';
    const marketingView = document.getElementById('view-marketing');
    if(marketingView) marketingView.style.display = 'none';
    const agendamentosView = document.getElementById('view-agendamentos');
    if (agendamentosView) agendamentosView.style.display = 'none';
    const contatosView = document.getElementById('view-contatos');
    if(contatosView) contatosView.style.display = 'none';
    const fluxosView = document.getElementById('view-fluxos');
    if(fluxosView) fluxosView.style.display = 'none';
    const midiasView = document.getElementById('view-midias');
    if(midiasView) midiasView.style.display = 'none';
    const cerebroView = document.getElementById('view-cerebro');
    if(cerebroView) cerebroView.style.display = 'none';
    const agenteView = document.getElementById('view-agente');
    if (agenteView) agenteView.style.display = 'none';
    document.getElementById('ai-agent-toggle-btn')?.classList.toggle('active', tabId === 'agente');
    const procedimentosView = document.getElementById('view-procedimentos');
    if(procedimentosView) procedimentosView.style.display = 'none';
    const suplementosView = document.getElementById('view-suplementos');
    if (suplementosView) suplementosView.style.display = 'none';

    // Para polling do chat ao sair da aba
    if (tabId !== 'chat' && window.chatPollingInterval) {
        clearInterval(window.chatPollingInterval);
        window.chatPollingInterval = null;
    }
    
    // Para polling do dashboard ao sair da aba
    if (tabId !== 'dashboard' && window.dashPollingInterval) {
        clearInterval(window.dashPollingInterval);
        window.dashPollingInterval = null;
    }
    
    ['posvenda', 'faltantes', 'sumidos', 'aniversariantes', 'procedimento'].forEach(t => {
        const el = document.getElementById(`view-${t}`);
        if(el) el.style.display = 'none';
    });
    
    if (tabId === 'agente') {
        if (agenteView) agenteView.style.display = 'flex';
        if (typeof abrirAgente === 'function') abrirAgente();
    } else if (tabId === 'hoje') {
        if (hojeView) hojeView.style.display = 'flex';
        if (typeof carregarHoje === 'function') carregarHoje();
    } else if (tabId === 'travas') {
        if (travasView) travasView.style.display = 'flex';
        if (typeof carregarTravas === 'function') carregarTravas();
    } else if(tabId === 'kanban') {
        document.getElementById('view-kanban').style.display = 'flex';
    } else if (tabId === 'dashboard') {
        const view = document.getElementById('view-dashboard');
        if (view) view.style.display = 'flex';
        if (!window.dashServerDefaultLoaded) {
            window.dashServerDefaultLoaded = true;
            // Precisa terminar ANTES de montar o layout na primeira vez — senão
            // quem nunca personalizou o próprio dashboard veria o arranjo de
            // fábrica piscar antes do padrão do servidor chegar.
            loadServerDashboardDefault().then(initializeDashboardCustomizer);
        } else {
            initializeDashboardCustomizer();
        }
        if (!window.dashGoalLoaded) {
            window.dashGoalLoaded = true;
            loadDashboardGoal().then(renderDashboard);
        }
        loadDashboardResponseMetrics().then(renderDashboard);
        loadDashboardRecompra();
        renderDashboard(); // Render charts and metrics
        // Inicia auto-refresh a cada 60s enquanto o dashboard estiver aberto
        // (era 10s, depois 30s — puxava a lista de leads + métricas de resposta,
        // ambas scans; dashboard é visão gerencial, não precisa de 30s de frescor).
        if (!window.dashPollingInterval) {
            window.dashPollingInterval = setInterval(async () => {
                if (document.getElementById('view-dashboard')?.style.display !== 'none') {
                    await fetchLeadsFromServer(true);
                    await loadDashboardResponseMetrics();
                    // Refresh silencioso: sem re-animar os 3 gráficos a cada 60s.
                    window._dashSilentRender = true;
                    try { renderDashboard(); } finally { window._dashSilentRender = false; }
                }
            }, 60000);
        }
    } else if (tabId === 'campanhas') {
        const view = document.getElementById('view-campanhas');
        if (view) view.style.display = 'flex';
        if (typeof switchDispatchTab === 'function') switchDispatchTab('new');
        loadWhatsappTemplates();
        // Recarrega o catálogo de anúncios junto: o sync do Meta pode ter trazido campanha nova.
        Promise.all([loadAudiences(), loadAdCatalog()]).then(updateCampaignLeadCount);
        loadDispatchHistory();
        const pricingBtn = document.getElementById('btn-whatsapp-pricing');
        const isAdmin = typeof loggedUser !== 'undefined' && loggedUser && (loggedUser.role === 'admin' || loggedUser.username === 'admin');
        if (pricingBtn) pricingBtn.style.display = isAdmin ? 'inline-flex' : 'none';
    } else if (tabId === 'origem-leads') {
        const view = document.getElementById('view-origem-leads');
        if (view) view.style.display = 'flex';
        if (typeof switchUtmTab === 'function') switchUtmTab('overview');
        if (typeof loadCampaigns === 'function') loadCampaigns();
        if (typeof loadMetaAdsReport === 'function') loadMetaAdsReport();
    } else if (tabId === 'marketing') {
        const view = document.getElementById('view-marketing');
        if (view) view.style.display = 'flex';
        if (typeof loadMarketingView === 'function') loadMarketingView();
    } else if (tabId === 'agenda') {
        document.getElementById('view-agenda').style.display = 'flex';
        renderAgendaGrid();
    } else if (tabId === 'agendamentos') {
        if (agendamentosView) agendamentosView.style.display = 'flex';
        if (typeof carregarAgendamentos === 'function') carregarAgendamentos();
    } else if (tabId === 'contatos') {
        const view = document.getElementById('view-contatos');
        if (view) {
            view.style.display = 'flex';
            loadContatos();
        }
    } else if (tabId === 'chat') {
        if (typeof hideChatNotificationDot === 'function') hideChatNotificationDot();
        const view = document.getElementById('view-chat');
        if (view) {
            view.style.display = 'flex';
            loadChats();
            if (typeof refreshChatPresence === 'function') refreshChatPresence();
            // O refresh da conversa aberta e da lista fica só no startGlobalChatCheck
            // (wa_chat_logic.js). Aqui havia um segundo loop de 6s repetindo o mesmo
            // openChat — dobrava as chamadas à API com o chat aberto.
        }
    } else if (tabId === 'fluxos') {
        const view = document.getElementById('view-fluxos');
        if (view) {
            view.style.display = 'flex';
            if (typeof loadFlows === 'function') loadFlows();
        }
    } else if (tabId === 'midias') {
        const view = document.getElementById('view-midias');
        if (view) {
            view.style.display = 'flex';
            if (typeof loadMidias === 'function') loadMidias(null);
        }
    } else if (tabId === 'procedimentos') {
        const view = document.getElementById('view-procedimentos');
        if (view) {
            view.style.display = 'flex';
            if (typeof loadProcedimentos === 'function') loadProcedimentos();
        }
    } else if (tabId === 'suplementos') {
        if (suplementosView) suplementosView.style.display = 'flex';
        if (typeof window.abrirSuplementos === 'function') window.abrirSuplementos();
    } else if (tabId === 'cerebro') {
        const view = document.getElementById('view-cerebro');
        if (view) {
            view.style.display = 'flex';
            brnSetMode(brnModo);
        }
    } else if (['posvenda', 'faltantes', 'sumidos', 'aniversariantes', 'procedimento'].includes(tabId)) {
        const view = document.getElementById(`view-${tabId}`);
        if (view) {
            view.style.display = 'flex';
            // A barra de disparo em massa dessas telas precisa da lista de templates
            // aprovados — sem isso, quem nunca abriu a aba Campanhas via checkbox
            // "vazio" mesmo tendo templates disponíveis.
            if (typeof loadWhatsappTemplates === 'function' && cachedWhatsappTemplates.length === 0) {
                loadWhatsappTemplates();
            }
            if (tabId === 'aniversariantes') {
                fetchAniversariantesHoje();
                fetchAniversariantesMes();
                fetchRelacionamento(); // também traz por_procedimento pro filtro cruzado por telefone
            } else {
                fetchRelacionamento();
            }
        }
    }

    const incomingView = document.getElementById(`view-${tabId}`);
    if (incomingView) {
        incomingView.classList.remove('is-entering');
        void incomingView.offsetWidth;
        incomingView.classList.add('is-entering');
        incomingView.addEventListener('animationend', () => incomingView.classList.remove('is-entering'), { once: true });
    }
}

// === BASE DE CONTATOS (todo mundo que já falou com a clínica no WhatsApp) ===
// A fonte é /api/contacts (agregado da tabela wa_messages). O nome, a origem e a
// etapa no funil vêm do array "leads" já carregado — todo contato de WhatsApp
// vira um lead automaticamente no webhook, então o cruzamento por telefone cobre
// praticamente 100% dos casos.
let contatosData = [];
let contatosLoaded = false;

async function loadContatos(force = false) {
    const tbody = document.getElementById('list-contatos');
    if (!tbody) return;
    if (contatosLoaded && !force) { renderContatos(); return; }

    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:2rem; color:var(--text-muted);"><span class="amicro-loader"><span></span><span></span><span></span></span> Carregando contatos...</td></tr>`;

    try {
        if (!Array.isArray(leads) || leads.length === 0) {
            await fetchLeadsFromServer(true);
        }
        const res = await fetch('/api/contacts');
        const json = await res.json();
        const rows = json.success ? (json.data || []) : [];

        const mergedRows = [];
        for (const row of rows) {
            if (!row.phone) continue;
            const existing = mergedRows.find(r => typeof isSamePhone === 'function' && isSamePhone(r.phone, row.phone));
            if (existing) {
                existing.total_messages += Number(row.total_messages || 0);
                existing.inbound_count += Number(row.inbound_count || 0);
                if (row.first_contact && (!existing.first_contact || row.first_contact < existing.first_contact)) {
                    existing.first_contact = row.first_contact;
                }
                if (row.last_contact && (!existing.last_contact || row.last_contact > existing.last_contact)) {
                    existing.last_contact = row.last_contact;
                }
                if (String(row.phone).length > String(existing.phone).length) {
                    existing.phone = row.phone;
                }
            } else {
                mergedRows.push({
                    phone: row.phone,
                    first_contact: row.first_contact,
                    last_contact: row.last_contact,
                    total_messages: Number(row.total_messages || 0),
                    inbound_count: Number(row.inbound_count || 0)
                });
            }
        }

        contatosData = mergedRows.map(row => {
            const lead = (Array.isArray(leads) ? leads : []).find(l => typeof isSamePhone === 'function' && isSamePhone(l.telefone, row.phone));
            return {
                lead: lead || null,
                phone: row.phone,
                nome: (lead && lead.nome) ? lead.nome : 'Lead WhatsApp',
                origem: (lead && lead.origem) ? lead.origem : '',
                column: lead ? (lead.column || lead.column_id) : null,
                pipeline_id: lead ? leadPipelineId(lead) : null,
                email: (lead && lead.email) ? lead.email : '',
                leadId: lead ? lead.id : null,
                first_contact: row.first_contact,
                last_contact: row.last_contact,
                total_messages: Number(row.total_messages || 0),
                inbound_count: Number(row.inbound_count || 0),
            };
        });
        contatosLoaded = true;
        populateContatosFilters();
        renderContatos();
    } catch (e) {
        console.error('Erro ao carregar contatos:', e);
        tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:2rem; color:var(--accent-danger);">Falha ao carregar a base de contatos.</td></tr>`;
    }
}

function fmtContatoDate(raw) {
    if (!raw) return '—';
    // O backend grava em UTC sem marcador de fuso (ISO da Meta / CURRENT_TIMESTAMP).
    // Marca como UTC pra o toLocale* converter pro horário local do navegador.
    let s = String(raw).trim().replace(' ', 'T');
    if (!/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) s += 'Z';
    const d = new Date(s);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

// --- Filtros da Base de Contatos (segmentação -> pesquisa e públicos salvos) ---
const CT_FILTER_IDS = {
    etapa: 'ct-f-etapa', origem: 'ct-f-origem', campaign: 'ct-f-campaign', adset: 'ct-f-adset',
    owner: 'ct-f-owner', tag: 'ct-f-tag', status: 'ct-f-status', last: 'ct-f-last',
    first_from: 'ct-f-first-from', first_to: 'ct-f-first-to'
};

function readContatosFilters() {
    const f = {};
    for (const [k, id] of Object.entries(CT_FILTER_IDS)) {
        const v = document.getElementById(id)?.value || '';
        if (v) f[k] = v;
    }
    return f;
}

function setSelectKeeping(sel, html, value) {
    sel.innerHTML = html;
    sel.value = [...sel.options].some(o => o.value === value) ? value : '';
}

// Opções montadas a partir da própria base (com contagem), pra só oferecer o
// que existe — etapa, origem, campanha/conjunto, responsável e etiqueta.
function populateContatosFilters() {
    const cur = readContatosFilters();
    const count = (fn) => {
        const m = new Map();
        for (const r of contatosData) { for (const k of [].concat(fn(r) || [])) if (k) m.set(k, (m.get(k) || 0) + 1); }
        return [...m.entries()].sort((a, b) => b[1] - a[1]);
    };
    const opt = (v, label, n) => `<option value="${escapeHtml(v)}">${escapeHtml(label)} (${n})</option>`;
    const el = id => document.getElementById(id);

    if (el('ct-f-etapa')) setSelectKeeping(el('ct-f-etapa'), '<option value="">Todas as etapas</option>'
        + count(r => r.column).map(([id, n]) => opt(id, kanbanStageInfo(id)?.label || id, n)).join(''), cur.etapa);
    if (el('ct-f-origem')) setSelectKeeping(el('ct-f-origem'), '<option value="">Todas as origens</option>'
        + count(r => r.origem).map(([o, n]) => opt(o, o, n)).join(''), cur.origem);
    if (el('ct-f-owner')) setSelectKeeping(el('ct-f-owner'), '<option value="">Todos os responsáveis</option>'
        + opt('__none', 'Sem responsável', contatosData.filter(r => r.lead && !r.lead.owner_id).length)
        + count(r => r.lead && r.lead.owner_id).map(([o, n]) => opt(o, resolveDisplayName(o), n)).join(''), cur.owner);
    const tagLabel = id => (typeof getAvailableTags === 'function' ? getAvailableTags().find(t => t.id === id)?.label : '') || id;
    if (el('ct-f-tag')) setSelectKeeping(el('ct-f-tag'), '<option value="">Todas as etiquetas</option>'
        + count(r => r.lead ? parseLeadTags(r.lead.tags) : []).map(([t, n]) => opt(t, tagLabel(t), n)).join(''), cur.tag);

    const attrOf = r => r.lead ? leadAdAttribution(r.lead) : null;
    const anyAd = contatosData.filter(r => r.lead && leadMatchesAdSegment(r.lead, { campaign: '__any_ad' })).length;
    if (el('ct-f-campaign')) setSelectKeeping(el('ct-f-campaign'), '<option value="">Todas as campanhas</option>'
        + (anyAd ? opt('__any_ad', 'Qualquer anúncio Meta', anyAd) : '')
        + count(r => attrOf(r)?.ad?.campaign_id && String(attrOf(r).ad.campaign_id))
            .map(([id, n]) => opt(id, adCatalog.campaigns.get(id)?.name || `Campanha ${id}`, n)).join(''), cur.campaign);
    populateContatosAdsetFilter(cur.adset);
}

function populateContatosAdsetFilter(keep) {
    const camp = document.getElementById('ct-f-campaign')?.value || '';
    const sel = document.getElementById('ct-f-adset');
    if (!sel) return;
    const realCamp = camp && camp !== '__any_ad';
    const m = new Map();
    if (realCamp) for (const r of contatosData) {
        const a = r.lead ? leadAdAttribution(r.lead)?.ad : null;
        if (a && String(a.campaign_id) === camp && a.adset_id) m.set(String(a.adset_id), (m.get(String(a.adset_id)) || 0) + 1);
    }
    setSelectKeeping(sel, '<option value="">Todos os conjuntos</option>' + [...m.entries()].sort((a, b) => b[1] - a[1])
        .map(([id, n]) => `<option value="${escapeHtml(id)}">${escapeHtml(adCatalog.adsets.get(id)?.name || `Conjunto ${id}`)} (${n})</option>`).join(''), keep || '');
    sel.disabled = !realCamp;
}

function onContatosCampaignChange() {
    populateContatosAdsetFilter('');
    filterContatos();
}

function clearContatosFilters() {
    for (const id of Object.values(CT_FILTER_IDS)) {
        const e = document.getElementById(id);
        if (!e) continue;
        e.value = '';
        // Datas usam o AirDatepicker (initAirDatepicker): limpa a seleção dele também.
        if (e._adpInstance && typeof e._adpInstance.clear === 'function') e._adpInstance.clear({ silent: true });
    }
    const aud = document.getElementById('ct-audience'); if (aud) aud.value = '';
    populateContatosAdsetFilter('');
    filterContatos();
}

// Destaca os filtros em uso e mostra "Limpar filtros" só quando há algum.
function syncContatosFilterUI(f) {
    for (const [k, id] of Object.entries(CT_FILTER_IDS)) {
        const e = document.getElementById(id);
        if (e && e.tagName === 'SELECT') e.classList.toggle('is-active', !!f[k]);
    }
    document.querySelector('#view-contatos .ct-date')?.classList.toggle('is-active', !!(f.first_from || f.first_to));
    // Campanha, conjunto, etiqueta e status ficam no popover "Filtros": o botão conta quantos estão ligados.
    const nMais = ['campaign', 'adset', 'tag', 'status'].filter(k => f[k]).length;
    const badge = document.getElementById('ct-mais-count');
    if (badge) { badge.textContent = nMais; badge.hidden = !nMais; }
    document.getElementById('ct-mais-btn')?.classList.toggle('is-active', nMais > 0);
    if (typeof kfSincronizarPilulas === 'function') kfSincronizarPilulas();
    const clear = document.getElementById('ct-clear');
    if (clear) clear.hidden = !Object.keys(f).length;
}

function getFilteredContatos() {
    const q = (document.getElementById('contatos-search')?.value || '').trim().toLowerCase();
    const f = readContatosFilters();
    syncContatosFilterUI(f);
    return contatosData.filter(r => {
        if (q && !((r.nome || '').toLowerCase().includes(q) ||
            String(r.phone || '').toLowerCase().includes(q) ||
            formatPhone(r.phone).toLowerCase().includes(q))) return false;
        return rowMatchesSegment({ lead: r.lead, first: r.first_contact, last: r.last_contact }, f);
    });
}

// Público salvo: os filtros completos vão em "filters"; responsável, origem e
// período também nos campos antigos, pro Kanban conseguir aplicar parte dele.
async function saveContatosAsAudience() {
    const f = readContatosFilters();
    const rows = getFilteredContatos();
    const comLead = rows.filter(r => r.lead).length;
    if (!Object.keys(f).length && !(await customConfirm('Nenhum filtro está ativo — esse público vai representar TODOS os leads. Continuar?', 'Salvar público'))) return;
    const name = await customPrompt(`Nome do público (${comLead} lead${comLead === 1 ? '' : 's'} com os filtros atuais):`, '', 'Salvar como público');
    if (!name || !name.trim()) return;
    const payload = {
        name: name.trim(),
        owner_id: f.owner && f.owner !== '__none' ? f.owner : '',
        origem: f.origem || '',
        date_start: '', date_end: '', has_schedule: 0,
        filters: f
    };
    try {
        const res = await fetch('/api/audiences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao salvar público');
        await loadAudiences();
        populateContatosAudienceSelect(json.id);
        if (typeof showToast === 'function') showToast(`Público "${payload.name}" salvo — já aparece no disparo de campanha.`, 'success');
    } catch (e) {
        await customAlert('Não foi possível salvar o público: ' + e.message, 'Salvar público');
    }
}

function populateContatosAudienceSelect(selectId) {
    const sel = document.getElementById('ct-audience');
    if (!sel) return;
    setSelectKeeping(sel, '<option value="">Públicos salvos</option>'
        + cachedAudiences.map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)}</option>`).join(''), selectId || sel.value);
}

// Aplica um público salvo nos filtros da Base (os antigos, sem "filters", usam
// os campos de responsável/origem/período).
function applyAudienceToContatos(audienceId) {
    const audience = cachedAudiences.find(a => a.id === audienceId);
    if (!audience) return;
    const f = parseAudienceFilters(audience) || {
        owner: audience.owner_id || '', origem: audience.origem || '',
        first_from: audience.date_start || '', first_to: audience.date_end || ''
    };
    for (const [k, id] of Object.entries(CT_FILTER_IDS)) {
        const e = document.getElementById(id);
        if (e && k !== 'adset') e.value = f[k] || '';
    }
    populateContatosAdsetFilter(f.adset || '');
    filterContatos();
}

// Mesma ideia do Kanban: a tabela tinha uma linha por contato (2 mil+, ~40 mil
// elementos que ficavam na página mesmo depois de sair da aba). Mostra em lotes;
// o total e os filtros continuam valendo para todos.
const CONTATOS_POR_VEZ = 100;
let contatosLimite = CONTATOS_POR_VEZ;

function contatosMostrarMais() {
    contatosLimite += CONTATOS_POR_VEZ;
    renderContatos();
}

function renderContatos() {
    const tbody = document.getElementById('list-contatos');
    const countEl = document.getElementById('count-contatos');
    if (!tbody) return;

    const rows = getFilteredContatos();
    if (countEl) countEl.textContent = rows.length;

    if (rows.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:2rem; color:var(--text-muted);">Nenhum contato encontrado.</td></tr>`;
        return;
    }

    const faltam = rows.length - contatosLimite;
    tbody.innerHTML = rows.slice(0, contatosLimite).map(r => {
        const col = kanbanStageInfo(r.column, r.pipeline_id);
        const etapa = col
            ? `<span style="display:inline-flex; align-items:center; gap:0.35rem; font-size:0.8rem; color:${col.color};"><i class="${col.icon}" style="font-size:0.7rem;"></i> ${escapeHtml(col.label)}</span>`
            : `<span style="color:var(--text-muted);">—</span>`;
        const nomeRaw = (r.nome || 'Lead WhatsApp').trim();
        const nomeSafe = escapeHtml(nomeRaw);
        const letter = nomeRaw.match(/[A-Za-zÀ-ÿ]/);
        const avatar = letter
            ? `<div class="ct-avatar">${escapeHtml(letter[0].toUpperCase())}</div>`
            : `<div class="ct-avatar"><i class="fa-solid fa-user"></i></div>`;
        const inbound = Number(r.inbound_count) || 0;
        const phoneJs = String(r.phone || '').replace(/'/g, "\\'");
        const nomeJs = nomeSafe.replace(/'/g, "\\'");
        const leadIdJs = r.leadId ? String(r.leadId).replace(/'/g, "\\'") : '';
        const rowClickable = !!r.leadId;
        return `
        <tr ${rowClickable ? `onclick="openLeadProfile('${leadIdJs}')" style="cursor:pointer;" title="Ver ficha completa do paciente"` : ''}>
            <td style="font-weight:500;">
                <div style="display:flex; align-items:center; gap:0.7rem; min-width:0;">
                    ${avatar}
                    <span class="ct-name" title="${nomeSafe}">${nomeSafe}</span>
                </div>
            </td>
            <td>${formatPhone(r.phone)}</td>
            <td style="color:var(--text-muted);" title="${escapeHtml(r.origem || '')}">${escapeHtml(r.origem || '—')}</td>
            <td>${etapa}</td>
            <td>${fmtContatoDate(r.first_contact)}</td>
            <td>${fmtContatoDate(r.last_contact)}</td>
            <td style="text-align:right;">${r.total_messages} <span style="color:var(--text-muted);">· ${inbound} ${inbound === 1 ? 'recebida' : 'recebidas'}</span></td>
            <td style="text-align:right;">
                <button class="ct-open" onclick="event.stopPropagation(); abrirConversaContato('${phoneJs}', '${nomeJs}')" title="Abrir conversa no chat">
                    <i class="fa-brands fa-whatsapp"></i> Abrir
                </button>
            </td>
        </tr>`;
    }).join('') + (faltam > 0
        ? `<tr><td colspan="8" style="padding:0.75rem;"><button type="button" class="kanban-mais" onclick="contatosMostrarMais()">Mostrar mais ${Math.min(faltam, CONTATOS_POR_VEZ)} · faltam ${faltam}</button></td></tr>`
        : '');
}

function filterContatos() {
    contatosLimite = CONTATOS_POR_VEZ;
    renderContatos();
}

function abrirConversaContato(phone, name) {
    switchTab('chat');
    setTimeout(() => {
        if (typeof openChat === 'function') openChat(phone, name);
    }, 150);
}

function exportContatosCSV() {
    const rows = getFilteredContatos();
    if (!rows.length) {
        alert('Nenhum contato para exportar.');
        return;
    }
    const header = ['Nome', 'Telefone', 'Origem', 'Etapa', 'Primeiro contato', 'Ultimo contato', 'Total mensagens', 'Recebidas'];
    const esc = v => {
        const s = String(v ?? '').replace(/"/g, '""');
        return /[",\n;]/.test(s) ? `"${s}"` : s;
    };
    const lines = [header.join(',')];
    rows.forEach(r => {
        const col = kanbanStageInfo(r.column, r.pipeline_id);
        lines.push([
            r.nome || '', r.phone || '', r.origem || '', col ? col.label : '',
            fmtContatoDate(r.first_contact), fmtContatoDate(r.last_contact),
            r.total_messages, r.inbound_count
        ].map(esc).join(','));
    });
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `contatos-whatsapp-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

// === RELACIONAMENTO (CRM ATIVO) ===
let relacionamentoFetched = false;

async function fetchRelacionamento() {
    if (relacionamentoFetched) return; // Só busca a primeira vez
    
    try {
        const res = await fetch('/api/relacionamento');
        if (!res.ok) throw new Error("Erro ao buscar dados de relacionamento");
        const data = await res.json();

        window._relacionamentoData = data;
        // Guarda a lista CRUA de cada aba — o filtro de procedimento reaplica em
        // cima dela, em vez de perder os itens fora do procedimento escolhido.
        window._relRawLists = { posvenda: data.pos_venda || [], faltantes: data.faltantes || [], sumidos: data.sumidos || [] };

        const lista = data.procedimentos_lista || [];
        const porProcedimento = data.por_procedimento || {};
        const opcoes = lista.map(nome => `<option value="${escapeHtml(nome)}">${escapeHtml(nome)} (${(porProcedimento[nome] || []).length})</option>`).join('');
        ['posvenda-procedimento-filter', 'faltantes-procedimento-filter', 'sumidos-procedimento-filter',
         'aniversariantes-hoje-procedimento-filter', 'aniversariantes-mes-procedimento-filter'].forEach(id => {
            const sel = document.getElementById(id);
            if (!sel) return;
            const atual = sel.value;
            sel.innerHTML = '<option value="">Todos os procedimentos</option>' + opcoes;
            if (lista.includes(atual)) sel.value = atual;
        });

        applyRelProcedureFilter('posvenda');
        applyRelProcedureFilter('faltantes');
        applyRelProcedureFilter('sumidos');
        renderProcedimentoDropdown(lista, porProcedimento);
        // Os dois blocos de aniversariantes já carregados usam por_procedimento
        // pra cruzar por telefone — reaplica agora que a lista chegou.
        if (typeof aniversariantesHojeData !== 'undefined' && aniversariantesHojeData.length) renderAniversariantesHoje();
        if (typeof aniversariantesMesData !== 'undefined' && aniversariantesMesData.length) renderAniversariantesMes();

        relacionamentoFetched = true;
    } catch (e) {
        console.error(e);
        const errHtml = `<div style="color: var(--accent-danger); text-align: center; padding: 2rem;">Falha ao carregar dados.</div>`;
        document.getElementById('list-posvenda').innerHTML = errHtml;
        document.getElementById('list-faltantes').innerHTML = errHtml;
        document.getElementById('list-sumidos').innerHTML = errHtml;
        const listProc = document.getElementById('list-procedimento');
        if (listProc) listProc.innerHTML = `<tr><td colspan="5">${errHtml}</td></tr>`;
    }
}

const REL_PROC_FILTER_RENDERERS = { posvenda: renderPosVendaCard, faltantes: renderFaltantesCard, sumidos: renderSumidosCard };

// Reaplica o filtro de procedimento (dropdown "Filtrar por procedimento") em
// cima da lista CRUA da aba — cada item já carrega o próprio procedimento
// (last_attendance.agenda_event.name), então filtrar é só comparar direto.
function applyRelProcedureFilter(tipo) {
    const sel = document.getElementById(`${tipo}-procedimento-filter`);
    const nome = sel ? sel.value : '';
    const raw = (window._relRawLists && window._relRawLists[tipo]) || [];
    const filtrada = nome ? raw.filter(item => (item.last_attendance?.agenda_event?.name) === nome) : raw;
    renderRelacionamentoList(tipo, filtrada, REL_PROC_FILTER_RENDERERS[tipo]);
}

// Popula o <select> de procedimentos (com contagem de pacientes por opção) e
// mantém a seleção atual se ela ainda existir na lista nova.
function renderProcedimentoDropdown(lista, porProcedimento) {
    const sel = document.getElementById('procedimento-select');
    if (!sel) return;
    const atual = sel.value;
    sel.innerHTML = '<option value="">Selecione um procedimento…</option>' +
        lista.map(nome => `<option value="${escapeHtml(nome)}">${escapeHtml(nome)} (${(porProcedimento[nome] || []).length})</option>`).join('');
    if (lista.includes(atual)) sel.value = atual;
    renderProcedimentoLista();
}

function renderProcedimentoLista() {
    const sel = document.getElementById('procedimento-select');
    const nome = sel ? sel.value : '';
    const data = window._relacionamentoData || {};
    const lista = nome ? ((data.por_procedimento || {})[nome] || []) : [];
    renderRelacionamentoList('procedimento', lista, renderProcedimentoCard);
}

function renderProcedimentoCard(item) {
    const p = item.patient;
    const dateStr = item.last_attendance ? new Date(item.last_attendance.start_date).toLocaleDateString('pt-BR') : '-';
    const service = escapeHtml(item.last_attendance?.agenda_event?.name || '-');

    return `
        <tr>
            <td style="text-align: center;" class="rel-select-col"><input type="checkbox" class="rel-select" data-tipo="procedimento" data-id="${escapeHtml(String(p.id))}" data-nome="${escapeHtml(p.name)}" data-telefone="${escapeHtml(p.phone || '')}" onchange="updateRelBulkBar('procedimento')"></td>
            <td style="font-weight: 500;">
                <div style="display: flex; align-items: center; gap: 0.75rem;">
                    <div style="width: 32px; height: 32px; border-radius: 50%; background: color-mix(in srgb, var(--accent-primary) 10%, transparent); display: flex; align-items: center; justify-content: center; color: var(--accent-primary);">
                        <i class="fa-solid fa-user"></i>
                    </div>
                    ${escapeHtml(p.name)}
                </div>
            </td>
            <td>${formatPhone(p.phone)}</td>
            <td>${dateStr} <br><small style="color: var(--text-muted);">${service}</small></td>
            <td style="text-align: center;">
                ${item.contacted ?
                    `<button disabled class="btn-secondary" style="width: 100%; justify-content: center; background: rgba(255, 255, 255, 0.05); color: var(--text-muted); cursor: not-allowed; border: none; padding: 0.5rem;">
                        <i class="fa-solid fa-check"></i> Já Contactado
                    </button>` :
                    `<a href="${getWhatsAppLink(p.phone, p.name, 'procedimento')}" onclick="registerMessageSent('${p.id}', 'procedimento', this)" target="_blank" class="btn-secondary" style="width: 100%; justify-content: center; background: rgba(16, 185, 129, 0.15); color: var(--accent-success); border-color: rgba(16, 185, 129, 0.3); text-decoration: none; padding: 0.5rem;">
                        <i class="fa-brands fa-whatsapp"></i> Falar com Paciente
                    </a>`
                }
            </td>
        </tr>
    `;
}

function renderRelacionamentoList(idSuffix, list, cardRenderer) {
    const countEl = document.getElementById(`count-${idSuffix}`);
    if (countEl) countEl.innerText = list.length;

    const container = document.getElementById(`list-${idSuffix}`);
    resetRelBulkBar(idSuffix);

    if (list.length === 0) {
        container.innerHTML = `<div style="color: var(--text-muted); text-align: center; grid-column: 1 / -1; margin-top: 2rem;">Nenhum paciente encontrado.</div>`;
        return;
    }

    container.innerHTML = list.map(item => cardRenderer(item)).join('');
}

// === SELEÇÃO EM MASSA + DISPARO DE CAMPANHA PARA AS LISTAS DE RELACIONAMENTO ===
// tipo (id usado no DOM/checkboxes) -> tipo aceito por /api/mensagens (paciente_id/tipo).
// "posvenda" (sem underscore, por causa do id-suffix já usado no HTML) vira "pos_venda"
// (com underscore, o valor histórico gravado no banco); aniversariantes-hoje/mes viram
// o mesmo "aniversariante" já usado por getWhatsAppLink.
const REL_TIPO_TO_BACKEND = {
    posvenda: 'pos_venda',
    faltantes: 'faltantes',
    sumidos: 'sumidos',
    'aniversariantes-hoje': 'aniversariante',
    'aniversariantes-mes': 'aniversariante',
    procedimento: 'procedimento'
};

function resetRelBulkBar(tipo) {
    const bar = document.getElementById(`rel-bulk-bar-${tipo}`);
    if (!bar) return;
    bar.style.display = 'none';
    bar.innerHTML = '';
    delete bar.dataset.built;
}

function getRelSelectedRecipients(tipo) {
    const boxes = document.querySelectorAll(`.rel-select[data-tipo="${tipo}"]:checked`);
    return Array.from(boxes).map(cb => ({
        id: cb.dataset.id,
        nome: cb.dataset.nome,
        telefone: cb.dataset.telefone
    }));
}

function toggleRelSelectAll(tipo, checked) {
    document.querySelectorAll(`.rel-select[data-tipo="${tipo}"]`).forEach(cb => { cb.checked = checked; });
    updateRelBulkBar(tipo);
}

// As caixinhas de seleção ficam escondidas por padrão (coluna .rel-select-col
// com display:none) — só aparecem depois que o atendente clica em "Selecionar
// para Disparo", pra não poluir a lista quando o objetivo é só ver quem está
// naquela lista, não necessariamente disparar mensagem.
function toggleRelSelectMode(tipo, btn) {
    const table = document.getElementById(`rel-table-${tipo}`);
    if (!table) return;
    const active = table.classList.toggle('rel-selecting');

    if (!active) {
        document.querySelectorAll(`.rel-select[data-tipo="${tipo}"]`).forEach(cb => { cb.checked = false; });
        const headerCheckbox = table.querySelector('thead input[type="checkbox"]');
        if (headerCheckbox) headerCheckbox.checked = false;
        updateRelBulkBar(tipo);
    }

    btn.classList.toggle('active', active);
    btn.innerHTML = active
        ? '<i class="fa-solid fa-xmark"></i> Cancelar Seleção'
        : '<i class="fa-regular fa-square-check"></i> Selecionar para Disparo';
}

function updateRelBulkBar(tipo) {
    const bar = document.getElementById(`rel-bulk-bar-${tipo}`);
    if (!bar) return;
    const count = document.querySelectorAll(`.rel-select[data-tipo="${tipo}"]:checked`).length;

    if (count === 0) {
        resetRelBulkBar(tipo);
        return;
    }

    bar.style.display = 'flex';
    // Só (re)monta o select/botões na primeira vez que a barra aparece — senão o
    // template escolhido pelo atendente seria perdido a cada novo checkbox clicado.
    if (!bar.dataset.built) {
        const approved = (cachedWhatsappTemplates || []).filter(t => t.status === 'APPROVED');
        const options = approved.length
            ? approved.map(t => `<option value="${escapeHtml(t.name)}|${escapeHtml(t.language)}">${escapeHtml(t.name)} (${escapeHtml(t.language)})</option>`).join('')
            : '<option value="">Nenhum template aprovado ainda</option>';
        bar.innerHTML = `
            <span class="rel-bulk-count" style="font-weight: 600; white-space: nowrap;"></span>
            <select class="form-control" id="rel-bulk-template-${tipo}" style="flex: 1; min-width: 220px;" ${approved.length ? '' : 'disabled'}>${options}</select>
            <button type="button" class="btn-primary" id="rel-bulk-send-${tipo}" onclick="startRelacionamentoCampaign('${tipo}')" ${approved.length ? '' : 'disabled'} style="white-space: nowrap;">
                <i class="fa-brands fa-whatsapp"></i> Disparar Campanha
            </button>
            <button type="button" class="btn-secondary" onclick="markRelSelectedAsContacted('${tipo}')" style="white-space: nowrap;">
                <i class="fa-solid fa-check"></i> Marcar como Contactado
            </button>
        `;
        bar.dataset.built = '1';
    }
    const countEl = bar.querySelector('.rel-bulk-count');
    if (countEl) countEl.innerText = `${count} selecionado(s)`;
}

function reloadRelSource(tipo) {
    if (tipo === 'posvenda' || tipo === 'faltantes' || tipo === 'sumidos' || tipo === 'procedimento') {
        relacionamentoFetched = false;
        fetchRelacionamento();
    } else if (tipo === 'aniversariantes-hoje') {
        aniversariantesHojeFetched = false;
        fetchAniversariantesHoje();
    } else if (tipo === 'aniversariantes-mes') {
        aniversariantesMesFetched = false;
        fetchAniversariantesMes();
    }
}

// Limite de conversas iniciadas por dia da Meta pra contas Tier 1 (novas/não
// verificadas) — ultrapassar arrisca mensagens rejeitadas ou queda na nota de
// qualidade do número. Mesmo valor usado no disparo em massa da aba de campanhas.
const RELACIONAMENTO_DISPATCH_LIMIT = 250;

async function startRelacionamentoCampaign(tipo) {
    const recipients = getRelSelectedRecipients(tipo);
    if (recipients.length === 0) return;

    if (recipients.length > RELACIONAMENTO_DISPATCH_LIMIT) {
        await customAlert(
            `Você selecionou ${recipients.length} pacientes, mas o limite por disparo é ${RELACIONAMENTO_DISPATCH_LIMIT} (limite diário da Meta pra contas Tier 1). Desmarque alguns e repita o disparo depois pro restante.`,
            'Limite de Disparo'
        );
        return;
    }

    const selectEl = document.getElementById(`rel-bulk-template-${tipo}`);
    const selectedValue = selectEl ? selectEl.value : '';
    if (!selectedValue) {
        alert('Selecione um template aprovado!');
        return;
    }
    const [templateName, languageCode] = selectedValue.split('|');

    const selectedTemplate = cachedWhatsappTemplates.find(t => t.name === templateName && t.language === languageCode);
    const templateCategory = (selectedTemplate && selectedTemplate.category) || 'UTILITY';
    const bodyComponent = selectedTemplate ? (selectedTemplate.components || []).find(c => c.type === 'BODY') : null;
    const bodyVarMatches = bodyComponent && bodyComponent.text ? (bodyComponent.text.match(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g) || []) : [];
    const bodyVarCount = bodyVarMatches.length;
    const bodyVarName = bodyVarMatches[0] ? bodyVarMatches[0].replace(/[{}\s]/g, '') : null;
    const isNamedParam = bodyVarName && !/^\d+$/.test(bodyVarName);
    if (bodyVarCount > 1) {
        alert(`O template "${templateName}" tem ${bodyVarCount} variáveis no corpo. Disparo em massa hoje só suporta templates sem variável ou com uma única variável (preenchida com o nome do paciente).`);
        return;
    }

    const pricingRates = await getWhatsappPricingRates();
    const costPerMessage = pricingRates[templateCategory] ?? pricingRates.UTILITY;

    const confirmed = await showDispatchConfirmModal({
        templateName,
        category: templateCategory,
        recipientCount: recipients.length,
        costPerMessage
    });
    if (!confirmed) return;

    const backendTipo = REL_TIPO_TO_BACKEND[tipo];

    // Troca a barra de seleção por uma mini área de progresso — o motor de disparo
    // (dispatchTemplateCampaign) espera esses elementos pra atualizar status/log/barra.
    const bar = document.getElementById(`rel-bulk-bar-${tipo}`);
    bar.style.display = 'block';
    bar.innerHTML = `
        <div style="width: 100%;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.4rem; gap: 0.5rem;">
                <strong id="rel-bulk-status-${tipo}">Em progresso...</strong>
                <span id="rel-bulk-progress-text-${tipo}" style="font-size: 0.8rem; color: var(--text-muted);">0 / ${recipients.length} processados</span>
            </div>
            <div style="height: 6px; background: rgba(255,255,255,0.08); border-radius: 99px; overflow: hidden; margin-bottom: 0.5rem;">
                <div id="rel-bulk-progress-bar-${tipo}" style="height: 100%; width: 100%; transform: scaleX(0); transform-origin: left center; background: var(--accent-primary); transition: transform .2s;"></div>
            </div>
            <div id="rel-bulk-log-${tipo}" style="max-height: 140px; overflow-y: auto; font-size: 0.78rem; font-family: monospace; background: rgba(0,0,0,0.2); border-radius: 6px; padding: 0.5rem;"></div>
        </div>
    `;

    // dispatchTemplateCampaign mexe em btn.disabled/innerHTML — aqui não tem um botão
    // "oficial" pra desabilitar durante o envio, então passamos um <button> descartável.
    const dummyBtn = document.createElement('button');

    await dispatchTemplateCampaign(recipients, {
        templateName, languageCode, templateCategory, costPerMessage,
        bodyVarCount, isNamedParam, bodyVarName,
        targetLabel: `relacionamento:${tipo}`,
        els: {
            btn: dummyBtn,
            logBox: document.getElementById(`rel-bulk-log-${tipo}`),
            statusText: document.getElementById(`rel-bulk-status-${tipo}`),
            progressText: document.getElementById(`rel-bulk-progress-text-${tipo}`),
            progressBar: document.getElementById(`rel-bulk-progress-bar-${tipo}`)
        },
        onResult: (lead, success) => {
            // Só marca como contactado em sucesso real confirmado pela Meta — diferente
            // do botão manual antigo, que marcava só no clique, antes até de enviar.
            if (success) registerMessageSent(lead.id, backendTipo, null);
        }
    });

    setTimeout(() => reloadRelSource(tipo), 1500);
}

async function markRelSelectedAsContacted(tipo) {
    const recipients = getRelSelectedRecipients(tipo);
    if (recipients.length === 0) return;
    if (!(await customConfirm(`Marcar ${recipients.length} paciente(s) como já contactado(s), sem enviar mensagem? Use isso pra quem você já abordou por outro canal (ligação, presencial, etc).`, 'Marcar como Contactado'))) return;

    const backendTipo = REL_TIPO_TO_BACKEND[tipo];
    await Promise.all(recipients.map(r =>
        fetch('/api/mensagens', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ paciente_id: r.id, tipo: backendTipo })
        }).catch(e => console.error('Erro ao marcar como contactado:', e))
    ));

    reloadRelSource(tipo);
}

function getWhatsAppLink(phone, name, type) {
    if (!phone) return '#';
    const raw = phone.replace(/\D/g, '');
    
    let text = "";
    if (name && type) {
        const firstName = name.split(" ")[0];
        if (type === 'pos_venda') {
            text = `Olá ${firstName}, tudo bem? Aqui é da Natuclinic! Vimos que você esteve conosco recentemente...`;
        } else if (type === 'faltantes') {
            text = `Olá ${firstName}! Sentimos sua falta na sua última consulta agendada na Natuclinic...`;
        } else if (type === 'sumidos') {
            text = `Olá ${firstName}, tudo bem? Faz um tempinho que não te vemos aqui na Natuclinic...`;
        } else if (type === 'aniversariante') {
            text = `Parabéns ${firstName}! 🎉 Que seu dia seja cheio de alegrias e muita saúde! Um grande abraço de toda a equipe Natuclinic!`;
        } else if (type === 'procedimento') {
            text = `Olá ${firstName}, tudo bem? Aqui é da Natuclinic!`;
        }
    }
    
    const url = `https://wa.me/55${raw}`;
    return text ? `${url}?text=${encodeURIComponent(text)}` : url;
}

function formatPhone(phone) {
    if (!phone) return '-';
    if (phone.length === 11) {
        return `(${phone.substring(0,2)}) ${phone.substring(2,7)}-${phone.substring(7,11)}`;
    }
    return phone;
}

function renderPosVendaCard(item) {
    const p = item.patient;
    const dateStr = item.last_attendance ? new Date(item.last_attendance.start_date).toLocaleDateString('pt-BR') : '-';
    const service = escapeHtml(item.last_attendance?.agenda_event?.name || '-');

    return `
        <tr>
            <td style="text-align: center;" class="rel-select-col"><input type="checkbox" class="rel-select" data-tipo="posvenda" data-id="${escapeHtml(String(p.id))}" data-nome="${escapeHtml(p.name)}" data-telefone="${escapeHtml(p.phone || '')}" onchange="updateRelBulkBar('posvenda')"></td>
            <td style="font-weight: 500;">
                <div style="display: flex; align-items: center; gap: 0.75rem;">
                    <div style="width: 32px; height: 32px; border-radius: 50%; background: color-mix(in srgb, var(--accent-primary) 10%, transparent); display: flex; align-items: center; justify-content: center; color: var(--accent-primary);">
                        <i class="fa-solid fa-user"></i>
                    </div>
                    ${escapeHtml(p.name)}
                </div>
            </td>
            <td>${formatPhone(p.phone)}</td>
            <td>${dateStr} <br><small style="color: var(--text-muted);">${service}</small></td>
            <td style="text-align: center;">
                ${item.contacted ? 
                    `<button disabled class="btn-secondary" style="width: 100%; justify-content: center; background: rgba(255, 255, 255, 0.05); color: var(--text-muted); cursor: not-allowed; border: none; padding: 0.5rem;">
                        <i class="fa-solid fa-check"></i> Já Contactado
                    </button>` : 
                    `<a href="${getWhatsAppLink(p.phone, p.name, 'pos_venda')}" onclick="registerMessageSent('${p.id}', 'pos_venda', this)" target="_blank" class="btn-secondary" style="width: 100%; justify-content: center; background: rgba(16, 185, 129, 0.15); color: var(--accent-success); border-color: rgba(16, 185, 129, 0.3); text-decoration: none; padding: 0.5rem;">
                        <i class="fa-brands fa-whatsapp"></i> Fazer Pós Venda
                    </a>`
                }
            </td>
        </tr>
    `;
}

function renderFaltantesCard(item) {
    const p = item.patient;
    const dateStr = item.last_attendance ? new Date(item.last_attendance.start_date).toLocaleDateString('pt-BR') : '-';
    const service = escapeHtml(item.last_attendance?.agenda_event?.name || '-');

    return `
        <tr>
            <td style="text-align: center;" class="rel-select-col"><input type="checkbox" class="rel-select" data-tipo="faltantes" data-id="${escapeHtml(String(p.id))}" data-nome="${escapeHtml(p.name)}" data-telefone="${escapeHtml(p.phone || '')}" onchange="updateRelBulkBar('faltantes')"></td>
            <td style="font-weight: 500;">
                <div style="display: flex; align-items: center; gap: 0.75rem;">
                    <div style="width: 32px; height: 32px; border-radius: 50%; background: color-mix(in srgb, var(--accent-primary) 10%, transparent); display: flex; align-items: center; justify-content: center; color: var(--accent-primary);">
                        <i class="fa-solid fa-user"></i>
                    </div>
                    ${escapeHtml(p.name)}
                </div>
            </td>
            <td>${formatPhone(p.phone)}</td>
            <td><span style="color: var(--accent-danger);"><i class="fa-solid fa-user-xmark"></i> Faltou: ${dateStr}</span> <br><small style="color: var(--text-muted);">${service}</small></td>
            <td style="text-align: center;">
                ${item.contacted ? 
                    `<button disabled class="btn-secondary" style="width: 100%; justify-content: center; background: rgba(255, 255, 255, 0.05); color: var(--text-muted); cursor: not-allowed; border: none; padding: 0.5rem;">
                        <i class="fa-solid fa-check"></i> Já Contactado
                    </button>` : 
                    `<a href="${getWhatsAppLink(p.phone, p.name, 'faltantes')}" onclick="registerMessageSent('${p.id}', 'faltantes', this)" target="_blank" class="btn-secondary" style="width: 100%; justify-content: center; background: rgba(16, 185, 129, 0.15); color: var(--accent-success); border-color: rgba(16, 185, 129, 0.3); text-decoration: none; padding: 0.5rem;">
                        <i class="fa-brands fa-whatsapp"></i> Reagendar Consulta
                    </a>`
                }
            </td>
        </tr>
    `;
}

function renderSumidosCard(item) {
    const p = item.patient;
    const dateStr = item.last_attendance ? new Date(item.last_attendance.start_date).toLocaleDateString('pt-BR') : '-';

    return `
        <tr>
            <td style="text-align: center;" class="rel-select-col"><input type="checkbox" class="rel-select" data-tipo="sumidos" data-id="${escapeHtml(String(p.id))}" data-nome="${escapeHtml(p.name)}" data-telefone="${escapeHtml(p.phone || '')}" onchange="updateRelBulkBar('sumidos')"></td>
            <td style="font-weight: 500;">
                <div style="display: flex; align-items: center; gap: 0.75rem;">
                    <div style="width: 32px; height: 32px; border-radius: 50%; background: color-mix(in srgb, var(--accent-primary) 10%, transparent); display: flex; align-items: center; justify-content: center; color: var(--accent-primary);">
                        <i class="fa-solid fa-user"></i>
                    </div>
                    ${escapeHtml(p.name)}
                </div>
            </td>
            <td>${formatPhone(p.phone)}</td>
            <td><span style="color: var(--accent-warning);"><i class="fa-solid fa-clock-rotate-left"></i> Sumido há ${item.days_absent || '-'} dias</span> <br><small style="color: var(--text-muted);">Último: ${dateStr}</small></td>
            <td style="text-align: center;">
                ${item.contacted ? 
                    `<button disabled class="btn-secondary" style="width: 100%; justify-content: center; background: rgba(255, 255, 255, 0.05); color: var(--text-muted); cursor: not-allowed; border: none; padding: 0.5rem;">
                        <i class="fa-solid fa-check"></i> Já Contactado
                    </button>` : 
                    `<a href="${getWhatsAppLink(p.phone, p.name, 'sumidos')}" onclick="registerMessageSent('${p.id}', 'sumidos', this)" target="_blank" class="btn-secondary" style="width: 100%; justify-content: center; background: rgba(16, 185, 129, 0.15); color: var(--accent-success); border-color: rgba(16, 185, 129, 0.3); text-decoration: none; padding: 0.5rem;">
                        <i class="fa-brands fa-whatsapp"></i> Tentar Resgate
                    </a>`
                }
            </td>
        </tr>
    `;
}

// === ENVIO DE MENSAGENS (CLOUDFLARE D1) ===
function registerMessageSent(pacienteId, tipo, el) {
    // Muda a UI imediatamente para não enviar duas vezes enquanto a api pensa
    if(el) {
        el.outerHTML = `<button disabled class="btn-secondary" style="width: 100%; justify-content: center; background: rgba(16, 185, 129, 0.15); color: var(--accent-success); border: 1px solid rgba(16, 185, 129, 0.3); opacity: 0.6; cursor: not-allowed; padding: 0.5rem; text-decoration: none;">
                    <i class="fa-solid fa-check"></i> Enviado
                </button>`;
    }
    
    fetch('/api/mensagens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paciente_id: pacienteId, tipo: tipo })
    }).catch(e => console.error("Erro ao registrar envio:", e));
}

// === AGENDA (GRID VIEW) ===
let currentAgendaDateObj = new Date();
let currentAgendaDate = currentAgendaDateObj.toISOString().split('T')[0]; // Hoje

function formatTime(dateObj) {
    const hh = String(dateObj.getHours()).padStart(2, '0');
    const mm = String(dateObj.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
}

// === GESTÃO DE ACESSOS (ADMIN) ===
async function openUsuariosModal() {
    if (loggedUser.role !== 'admin') return;
    document.getElementById('modalUsuarios').classList.add('active');
    await loadUsers();
}

// Guarda o último resultado de /api/users pra preencher o modal de edição sem novo request.
let _accessUsersCache = [];

async function loadUsers() {
    const tbody = document.getElementById('usuarios-tbody');
    tbody.innerHTML = '<tr><td colspan="4" style="text-align: center; padding: 1rem;"><span class="amicro-loader"><span></span><span></span><span></span></span> Carregando...</td></tr>';

    try {
        const res = await fetch('/api/users');
        const users = await res.json();
        if (!res.ok) throw new Error(users.error || 'Erro ao carregar usuários');
        _accessUsersCache = Array.isArray(users) ? users : [];

        tbody.innerHTML = '';
        _accessUsersCache.forEach(u => {
            const isAdmin = u.role === 'admin';
            const isRoot = u.username === 'admin';
            const displayName = (u.display_name && u.display_name.trim()) ? u.display_name : '';
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td style="font-weight: 600;">${escapeHtml(u.username)}</td>
                <td>${displayName ? escapeHtml(displayName) : '<span class="access-muted">—</span>'}</td>
                <td><span class="access-role-badge ${isAdmin ? 'is-admin' : 'is-user'}">${isAdmin ? 'admin' : 'user'}</span></td>
                <td>
                    <div class="access-row-actions">
                        <button class="access-icon-btn" title="Editar acesso" onclick="openEditUser('${encodeURIComponent(u.username)}')">
                            <i class="fa-solid fa-pen"></i>
                        </button>
                        ${isRoot ? '' : `<button class="access-icon-btn is-danger" title="Excluir acesso" onclick="deleteUser('${encodeURIComponent(u.username)}')">
                            <i class="fa-solid fa-trash"></i>
                        </button>`}
                    </div>
                </td>
            `;
            tbody.appendChild(tr);
        });
    } catch (e) {
        tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--accent-danger, #ef4444); padding: 1rem;">${escapeHtml(e.message)}</td></tr>`;
    }
}

async function createUser() {
    const username = document.getElementById('nu-user').value.trim();
    const password = document.getElementById('nu-pass').value.trim();
    const role = document.getElementById('nu-role').value;

    if (!username || !password) return await customAlert('Preencha usuário e senha!');
    if (password.length < 6) return await customAlert('A senha precisa ter pelo menos 6 caracteres.');

    try {
        const res = await fetch('/api/users', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password, role })
        });

        const data = await res.json();
        if (data.error) throw new Error(data.error);

        document.getElementById('nu-user').value = '';
        document.getElementById('nu-pass').value = '';
        document.getElementById('nu-role').value = 'user';
        if (typeof showToast === 'function') showToast(`Acesso "${username}" criado.`);
        loadUsers();
    } catch (e) {
        await customAlert(e.message);
    }
}

function openEditUser(usernameEnc) {
    const username = decodeURIComponent(usernameEnc);
    const u = _accessUsersCache.find(x => x.username === username);
    if (!u) return;

    document.getElementById('eu-username').value = username;
    document.getElementById('eu-username-view').value = username;
    document.getElementById('eu-title-name').textContent = (u.display_name && u.display_name.trim()) ? u.display_name : username;
    document.getElementById('eu-display-name').value = (u.display_name && u.display_name.trim()) ? u.display_name : '';
    document.getElementById('eu-password').value = '';
    document.getElementById('eu-role').value = u.role === 'admin' ? 'admin' : 'user';

    // O admin principal não pode perder o cargo de administrador.
    document.getElementById('eu-role').disabled = (username === 'admin');

    document.getElementById('modalEditUser').classList.add('active');
}

async function saveEditUser() {
    const username = document.getElementById('eu-username').value;
    const display_name = document.getElementById('eu-display-name').value.trim();
    const password = document.getElementById('eu-password').value.trim();
    const role = document.getElementById('eu-role').value;

    if (password && password.length < 6) {
        return await customAlert('A nova senha precisa ter pelo menos 6 caracteres.');
    }

    const payload = { display_name, role };
    if (password) payload.password = password;

    try {
        const res = await fetch(`/api/users/${encodeURIComponent(username)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (data.error) throw new Error(data.error);

        document.getElementById('modalEditUser').classList.remove('active');
        if (typeof showToast === 'function') {
            showToast(password ? `Acesso "${username}" atualizado — nova senha definida.` : `Acesso "${username}" atualizado.`);
        }
        loadUsers();
        if (typeof loadDisplayNamesMap === 'function') loadDisplayNamesMap();
    } catch (e) {
        await customAlert(e.message);
    }
}

async function deleteUser(usernameEnc) {
    const username = decodeURIComponent(usernameEnc);
    if (!await customConfirm(`Tem certeza que deseja excluir o acesso de ${username}?`)) return;
    try {
        const res = await fetch(`/api/users/${encodeURIComponent(username)}`, { method: 'DELETE' });
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        if (typeof showToast === 'function') showToast(`Acesso "${username}" removido.`);
        loadUsers();
    } catch (e) {
        await customAlert(e.message);
    }
}

function updateAgendaDateDisplay() {
    const weekdays = ['Domingo', 'Segunda-Feira', 'Terça-Feira', 'Quarta-Feira', 'Quinta-Feira', 'Sexta-Feira', 'Sábado'];
    const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    
    const w = weekdays[currentAgendaDateObj.getDay()];
    const d = currentAgendaDateObj.getDate().toString().padStart(2, '0');
    const m = months[currentAgendaDateObj.getMonth()];
    const y = currentAgendaDateObj.getFullYear();
    
    const text = `${w}, ${d} ${m} ${y}`;
    const displayEl = document.getElementById('agenda-date-display');
    if(displayEl) displayEl.innerText = text;
}

function pesquisarPacienteDropdown(term) {
    const dropdown = document.getElementById('agenda-search-dropdown');
    const termLower = term.toLowerCase().trim();
    
    // Limpa destaque antigo
    document.querySelectorAll('.agenda-block').forEach(block => {
        block.style.opacity = '1';
        block.style.boxShadow = '';
        block.style.zIndex = '1';
    });

    if (termLower === "") {
        dropdown.style.display = 'none';
        return;
    }
    
    if (!window.currentAgendaAttendances || window.currentAgendaAttendances.length === 0) {
        dropdown.innerHTML = `<div style="padding: 0.8rem; color: var(--text-muted); font-size: 0.9rem; text-align: center;">Nenhum agendamento carregado.</div>`;
        dropdown.style.display = 'block';
        return;
    }

    // 1. Filtra agendamentos atuais pelo nome do paciente
    let resultados = (window.currentAgendaAttendances || []).filter(att => {
        if (!att.patient || !att.patient.name) return false;
        return att.patient.name.toLowerCase().includes(termLower);
    });

    // 2. Filtra também nos pacientes do Kanban (Leads)
    const leadsFiltrados = (leads || []).filter(lead => {
        if (!lead.nome) return false;
        return lead.nome.toLowerCase().includes(termLower);
    });

    // Remove duplicatas usando o nome como chave para unificar agenda e leads
    const unicos = [];
    const mapNomes = new Set();
    
    // Processa Agenda
    for (const res of resultados) {
        const nome = res.patient.name.trim().toLowerCase();
        if (!mapNomes.has(nome)) {
            mapNomes.add(nome);
            unicos.push({
                id: res.id,
                name: res.patient.name.replace(/\s*\(Nati\)/i, ''),
                phone: res.patient.phone || res.patient.cellphone || '',
                source: 'agenda'
            });
        }
    }
    
    // Processa Leads (Kanban)
    for (const lead of leadsFiltrados) {
        const nome = lead.nome.trim().toLowerCase();
        if (!mapNomes.has(nome)) {
            mapNomes.add(nome);
            unicos.push({
                id: lead.id,
                name: lead.nome,
                phone: lead.telefone || '',
                source: 'kanban'
            });
        }
    }

    if (unicos.length === 0) {
        dropdown.innerHTML = `<div style="padding: 0.8rem; color: var(--text-muted); font-size: 0.9rem; text-align: center;">Nenhum paciente encontrado.</div>`;
    } else {
        dropdown.innerHTML = unicos.map(item => {
            const badge = item.source === 'kanban' 
                ? '<span style="font-size: 0.7rem; background: var(--accent-warning); color: #000; padding: 0.1rem 0.3rem; border-radius: 4px; margin-left: 5px;">CRM</span>'
                : '<span style="font-size: 0.7rem; background: var(--accent-success); color: #fff; padding: 0.1rem 0.3rem; border-radius: 4px; margin-left: 5px;">Agenda</span>';
                
            return `
            <div class="ag-dropdown-item" style="display: flex; align-items: center; justify-content: space-between; padding: 0.8rem 1rem;" onclick="selecionarPacienteBusca('${item.id}', '${item.name}', '${item.source}')">
                <div>
                    <span style="font-weight: 500; color: var(--text-main);">${item.name}</span>
                    ${badge}
                </div>
                <span style="font-size: 0.75rem; background: rgba(255,255,255,0.1); padding: 0.2rem 0.4rem; border-radius: 4px; color: var(--text-muted);">${item.phone || '-'}</span>
            </div>
            `;
        }).join('');
    }
    dropdown.style.display = 'block';
}

function selecionarPacienteBusca(attId, patientName) {
    const input = document.getElementById('agenda-search-input');
    const dropdown = document.getElementById('agenda-search-dropdown');
    input.value = patientName;
    dropdown.style.display = 'none';
    
    // Agora destaca no calendário todos os agendamentos desse paciente
    const termLower = patientName.toLowerCase().trim();
    document.querySelectorAll('.agenda-block').forEach(block => {
        const text = block.innerText.toLowerCase();
        if (text.includes(termLower)) {
            block.style.boxShadow = '0 0 0 3px rgba(16, 185, 129, 0.8)'; // verde destaque
            block.style.zIndex = '10';
            block.style.opacity = '1';
        } else {
            block.style.opacity = '0.2';
            block.style.boxShadow = '';
            block.style.zIndex = '1';
        }
    });
}

// Fechar dropdown da agenda ao clicar fora
document.addEventListener('click', (e) => {
    const drop = document.getElementById('agenda-search-dropdown');
    const input = document.getElementById('agenda-search-input');
    if (drop && input && !input.contains(e.target) && !drop.contains(e.target)) {
        drop.style.display = 'none';
    }
});

function resetAgendaDate() {
    currentAgendaDateObj = new Date();
    // Ajuste fuso horário
    const offset = currentAgendaDateObj.getTimezoneOffset() * 60000;
    const localISOTime = (new Date(currentAgendaDateObj - offset)).toISOString().slice(0, -1);
    currentAgendaDate = localISOTime.split('T')[0];
    
    updateAgendaDateDisplay();
    renderAgendaGrid();
}

function changeAgendaDate(days) {
    currentAgendaDateObj.setDate(currentAgendaDateObj.getDate() + days);
    // Para evitar problemas de fuso, criamos a string YYYY-MM-DD ajustada pelo fuso local
    const offset = currentAgendaDateObj.getTimezoneOffset() * 60000;
    const localISOTime = (new Date(currentAgendaDateObj - offset)).toISOString().slice(0, -1);
    currentAgendaDate = localISOTime.split('T')[0];
    
    updateAgendaDateDisplay();
    renderAgendaGrid();
}

function jumpToDate(dateString) {
    if (!dateString) return;
    const [year, month, day] = dateString.split('-');
    // Month in Date is 0-indexed
    currentAgendaDateObj = new Date(year, month - 1, day);
    
    const offset = currentAgendaDateObj.getTimezoneOffset() * 60000;
    const localISOTime = (new Date(currentAgendaDateObj - offset)).toISOString().slice(0, -1);
    currentAgendaDate = localISOTime.split('T')[0];
    
    updateAgendaDateDisplay();
    renderAgendaGrid();
}

// Ausência combinada com a equipe: atendimento com "BLOQUEIO", "NÃO ESTARÁ", "FOLGA"
// ou "AUSENTE" no nome do paciente ou do tipo. O bloqueio do próprio Amigo não chega
// pela API. Mesma expressão de agenda-bloqueio.js (o servidor recusa agendar por cima).
function ehBloqueioAgenda(att) {
    if (!att || att.canceled || att.status === 'canceled') return false;
    const texto = `${att.patient?.name || ''} ${att.agenda_event?.name || att.event?.name || ''}`;
    return /\bbloque|\bn[aã]o\s+estar|\bfolga\b|\bausente\b|\bausencia\b|\bausência\b/i.test(texto);
}

async function renderAgendaGrid() {
    const gridLayout = document.getElementById('agenda-grid-layout');
    const gridBody = document.getElementById('agenda-grid-body');
    // Chamada sempre por fetchApiOptions() no boot, em toda página — mas o grid
    // da agenda só existe no index.html (ex.: historico.html não tem).
    if (!gridLayout || !gridBody) return;
    const loader = document.querySelector('.agenda-loader');

    if (loader) loader.style.display = 'flex';
    gridBody.innerHTML = '';
    
    // Remover cabeçalhos antigos (se houver), mantendo apenas o grid-body
    Array.from(gridLayout.children).forEach(child => {
        if (child.id !== 'agenda-grid-body') child.remove();
    });
    
    try {
        const unidadeId = typeof getSelectedUnidadeId === 'function' ? getSelectedUnidadeId() : '';
        const response = await fetch(`/api/agenda?start_date=${currentAgendaDate}${unidadeId ? `&unidade_id=${encodeURIComponent(unidadeId)}` : ''}`);
        const result = await response.json();

        if (!response.ok) throw new Error(result.error || "Erro ao buscar API");
        
        const attendances = result.data || [];
        window.currentAgendaAttendances = attendances; // Store globally for the modal
        
        // 1. Processar Profissionais (Colunas)
        let doctorsMap = new Map();
        if (apiOptions.doctors && apiOptions.doctors.length > 0) {
            apiOptions.doctors.forEach(doc => doctorsMap.set(doc.id, { id: doc.id, name: doc.name }));
        }
        // A rota /api/agenda agora devolve a lista de profissionais junto — garante
        // todas as colunas já na 1ª renderização, sem depender do /api/options.
        (result.doctors || []).forEach(doc => {
            if (doc && doc.id != null) doctorsMap.set(doc.id, { id: doc.id, name: doc.name || 'Sem nome' });
        });

        // Adicionar qualquer profissional que esteja nos agendamentos mas não veio na lista de doctors
        attendances.forEach(att => {
            if (att.user && att.user.id && !doctorsMap.has(att.user.id)) {
                doctorsMap.set(att.user.id, { id: att.user.id, name: att.user.name });
            }
        });

        // Acumula todo profissional visto (neste dia + opções) na união persistente,
        // pra que as colunas não sumam nos dias em que a pessoa não tem agendamento.
        agendaRememberDoctors(Array.from(doctorsMap.values()));

        // Se as opções ainda não trouxeram a lista de profissionais, dispara a busca
        // uma vez — ela re-renderiza a grade quando terminar.
        if ((!apiOptions.doctors || apiOptions.doctors.length === 0) && !_agendaOptionsKicked && typeof fetchApiOptions === 'function') {
            _agendaOptionsKicked = true;
            fetchApiOptions();
        }

        const allDoctors = Array.from(agendaKnownDoctors.values())
            .filter(d => !isAgendaPhantomDoctor(d.name))
            .sort((a, b) => a.name.localeCompare(b.name));

        // Colunas = união conhecida menos quem está oculto no filtro.
        let doctors = allDoctors.filter(d => !agendaHiddenProfs.has(String(d.id)));

        let agendaEmptyMsg = '';
        if (allDoctors.length === 0) {
            doctors = [{ id: 0, name: 'Carregando profissionais…' }];
        } else if (doctors.length === 0) {
            doctors = [{ id: 0, name: 'Nenhum profissional selecionado' }];
            agendaEmptyMsg = 'Todos os profissionais estão ocultos. Use o filtro "Profissionais" para exibir.';
        }

        // Atualiza o filtro (checkboxes) com a lista completa conhecida.
        renderAgendaProfFilter(allDoctors);

        // 2. Ajustar CSS Grid Dinâmico
        gridLayout.style.setProperty('--col-count', doctors.length);
        
        // 3. Renderizar Cabeçalhos das Colunas — limpa qualquer header que tenha
        //    sobrado (inclusive de uma renderização concorrente) e insere tudo de
        //    uma vez, logo antes do grid-body. Sem isso, duas chamadas simultâneas
        //    de renderAgendaGrid() empilhavam um "Horário" a mais.
        gridLayout.querySelectorAll('.grid-col-header').forEach(h => h.remove());
        const headersHtml = `<div class="grid-col-header time-col-header">Horário</div>` +
            doctors.map(doc => `<div class="grid-col-header">${escapeHtml(doc.name)}</div>`).join('');
        gridBody.insertAdjacentHTML('beforebegin', headersHtml);
        
        // 4. Gerar Grade Base (08:00 até 18:00, a cada 20 min)
        const times = [];
        for(let h=8; h<=18; h++) {
            for(let m=0; m<60; m+=20) {
                if (h === 18 && m > 0) continue;
                times.push(`${h.toString().padStart(2,'0')}:${m.toString().padStart(2,'0')}`);
            }
        }
        
        times.forEach((time, index) => {
            const row = index + 2;
            gridBody.insertAdjacentHTML('beforeend', `<div class="time-slot" style="grid-column: 1; grid-row: ${row};">${time}</div>`);

            for(let c=2; c<=doctors.length+1; c++) {
                const docId = doctors[c-2].id;
                gridBody.insertAdjacentHTML('beforeend', `<div class="grid-cell clickable-cell" onclick="openGridScheduleModal('${docId}', '${time}')" style="grid-column: ${c}; grid-row: ${row};"></div>`);
            }
        });

        if (agendaEmptyMsg) {
            gridBody.insertAdjacentHTML('beforeend',
                `<div class="agenda-empty-overlay" style="grid-column: 2 / -1; grid-row: 2 / 12;">${escapeHtml(agendaEmptyMsg)}</div>`);
        }
        
        // 5. Agrupar Agendamentos por Doutor para tratar colisões (overlap)
        const attendancesByDoc = {};
        doctors.forEach(d => attendancesByDoc[d.id] = []);
        
        attendances.forEach(att => {
            if (!att.start_date) return;
            if (att.user && att.user.id && attendancesByDoc[att.user.id] !== undefined) {
                attendancesByDoc[att.user.id].push(att);
            }
        });
        
        // Processar os blocos de cada doutor
        for (const docId of Object.keys(attendancesByDoc)) {
            const docAtts = attendancesByDoc[docId];
            
            // Ordenar por hora de início. Se houver empate, o de MAIOR duração vem primeiro.
            docAtts.sort((a, b) => {
                const startDiff = new Date(a.start_date) - new Date(b.start_date);
                if (startDiff !== 0) return startDiff;
                
                const endA = a.end_date ? new Date(a.end_date).getTime() : new Date(a.start_date).getTime() + 60*60*1000;
                const endB = b.end_date ? new Date(b.end_date).getTime() : new Date(b.start_date).getTime() + 60*60*1000;
                const durA = endA - new Date(a.start_date).getTime();
                const durB = endB - new Date(b.start_date).getTime();
                
                return durB - durA; // Duração decrescente
            });
            
            // Identificar grupos de colisões
            let currentGroup = [];
            let maxEndInGroup = 0;
            const groups = [];
            
            docAtts.forEach(att => {
                const start = new Date(att.start_date).getTime();
                const end = att.end_date ? new Date(att.end_date).getTime() : start + 60*60*1000;
                
                if (currentGroup.length === 0) {
                    currentGroup.push(att);
                    maxEndInGroup = end;
                } else {
                    // Se o inicio deste evento for menor que o maior fim do grupo, colide!
                    if (start < maxEndInGroup) {
                        currentGroup.push(att);
                        if (end > maxEndInGroup) maxEndInGroup = end;
                    } else {
                        groups.push(currentGroup);
                        currentGroup = [att];
                        maxEndInGroup = end;
                    }
                }
            });
            if (currentGroup.length > 0) groups.push(currentGroup);
            
            // Renderizar cada grupo calculando o width e margin-left
            groups.forEach(group => {
                const totalSimultaneous = group.length;
                
                group.forEach((att, index) => {
                    const startDate = new Date(att.start_date);
                    const endDate = att.end_date ? new Date(att.end_date) : new Date(startDate.getTime() + 60*60*1000);
                    
                    const startHour = startDate.getUTCHours();
                    const startMin = startDate.getUTCMinutes();
                    const endHour = endDate.getUTCHours();
                    const endMin = endDate.getUTCMinutes();
                    
                    let rowStart = Math.floor((startHour - 8) * 3 + (startMin / 20) + 2);
                    let rowEnd = Math.floor((endHour - 8) * 3 + (endMin / 20) + 2);
                    
                    if (rowStart < 2) rowStart = 2;
                    if (rowEnd <= rowStart) rowEnd = rowStart + 1;
                    
                    const col = doctors.findIndex(d => String(d.id) === String(docId)) + 2;
                    
                    const title = att.agenda_event ? att.agenda_event.name : 'Procedimento';
                    const subtitle = att.patient ? att.patient.name : 'Sem nome';
                    const startTimeStr = `${startHour.toString().padStart(2,'0')}:${startMin.toString().padStart(2,'0')}`;
                    const endTimeStr = `${endHour.toString().padStart(2,'0')}:${endMin.toString().padStart(2,'0')}`;
                    const timeText = `${startTimeStr} - ${endTimeStr}`;
                    
                    const ehBloq = ehBloqueioAgenda(att);
                    const colorVar = ehBloq ? 'block' : corDoProcedimento(title);

                    let statusIcon = '<i class="fa-regular fa-clock" title="Agendado"></i>';
                    let extraStyles = `background: var(--agenda-${colorVar}-bg); border: 1px solid var(--agenda-${colorVar}-border-strong); border-left: 4px solid var(--agenda-${colorVar}-border-strong); color: var(--agenda-${colorVar}-text);`;
                    
                    if (att.canceled || att.status === 'canceled') {
                        statusIcon = '<i class="fa-solid fa-ban" style="color: #ef4444;" title="Cancelado"></i>';
                        extraStyles += ' opacity: 0.5; text-decoration: line-through; border: 1px solid #ef4444;';
                    } else if (att.missed) {
                        statusIcon = '<i class="fa-solid fa-user-xmark" style="color: #f97316;" title="Faltou"></i>';
                        extraStyles += ' opacity: 0.6;';
                    } else if (att.done || att.status === 'done') {
                        statusIcon = '<i class="fa-solid fa-check-double" style="color: #10b981;" title="Finalizado"></i>';
                    } else if (att.arrived || att.in_attendance || att.status === 'arrived' || att.status === 'in_attendance') {
                        statusIcon = '<i class="fa-solid fa-user-clock" style="color: #3b82f6;" title="Na Clínica"></i>';
                    } else if (att.confirmed_at || att.status === 'confirmed') {
                        statusIcon = '<i class="fa-solid fa-check" style="color: #10b981;" title="Confirmado"></i>';
                    }
                    // Situação escrita no canto do horário (o ícone sozinho era pequeno
                    // demais pra recepção bater o olho): mesmas cores do selo do Kanban.
                    let sitTxt = '', sitCor = 'var(--text-muted)', sitFundo = 'rgba(127,127,127,0.18)';
                    const jaPassou = new Date(att.end_date || att.start_date) < new Date();
                    if (att.canceled || att.status === 'canceled') { sitTxt = 'Cancelou'; sitCor = '#ef4444'; sitFundo = 'rgba(239,68,68,0.15)'; }
                    else if (att.missed || att.status === 'missed') { sitTxt = 'Faltou'; sitCor = '#f97316'; sitFundo = 'rgba(249,115,22,0.15)'; }
                    else if (att.done || att.status === 'done') { sitTxt = 'Veio'; sitCor = '#10b981'; sitFundo = 'rgba(16,185,129,0.15)'; }
                    else if (att.arrived || att.in_attendance || att.status === 'arrived' || att.status === 'in_attendance') { sitTxt = 'Na clínica'; sitCor = '#3b82f6'; sitFundo = 'rgba(59,130,246,0.15)'; }
                    else if (att.confirmed_at || att.status === 'confirmed') { sitTxt = jaPassou ? 'Sem baixa' : 'Confirmado'; if (!jaPassou) { sitCor = '#0d9488'; sitFundo = 'rgba(45,212,191,0.18)'; } }
                    else { sitTxt = jaPassou ? 'Sem baixa' : 'A confirmar'; }
                    const sitHTML = `<span class="agenda-sit" style="position: absolute; top: 3px; right: 4px; font-size: 0.62rem; font-weight: 700; line-height: 1; padding: 3px 6px; border-radius: 999px; color: ${sitCor}; background: ${sitFundo}; white-space: nowrap; pointer-events: none;">${sitTxt}</span>`;
                    
                    // Lógica de colisão estilo Amigo App (Zigue-Zague)
                    let leftPct = 2;
                    let widthPct = 96;
                    
                    if (totalSimultaneous > 1) {
                        const isEven = index % 2 === 0;
                        leftPct = isEven ? 2 : 20; // Alterna margem
                        widthPct = 78; // Reduz a largura para caber no zigue-zague
                    }
                    
                    const zIndex = 10 + index;
                    
                    const inlineStyle = `grid-column: ${col}; grid-row: ${rowStart} / ${rowEnd}; width: calc(${widthPct}% - 4px); margin-left: ${leftPct}%; z-index: ${zIndex}; box-shadow: none; ${extraStyles}`;
                    
                    // Bloqueio: cinza hachurado, cadeado e "Bloqueado" (como no Amigo), sem selo de situação.
                    const html = ehBloq ? `
                        <div class="agenda-block agenda-bloqueio" style="${inlineStyle} position: relative;" data-tooltip="Bloqueado · ${subtitle}" onclick="openPatientDetailsModal('${att.id}', event)">
                            <span class="agenda-bloqueio-tempo"><i class="fa-solid fa-lock"></i> ${timeText}</span>
                            <strong>Bloqueado</strong>
                            <span class="agenda-bloqueio-motivo">${subtitle}</span>
                        </div>
                    ` : `
                        <div class="agenda-block" style="${inlineStyle} position: relative;" data-tooltip="${title} - ${subtitle} · ${sitTxt}" onclick="openPatientDetailsModal('${att.id}', event)">
                            ${sitHTML}
                            <strong>${statusIcon} ${timeText} | ${title}</strong>
                            ${subtitle}
                        </div>
                    `;
                    gridBody.insertAdjacentHTML('beforeend', html);
                });
            });
        }
        
        // Reaplicar filtro caso haja texto na busca
        const searchInput = document.getElementById('agenda-search-input');
        if (searchInput && searchInput.value) {
            filterAgenda(searchInput.value);
        }

        // 6. Linha do Tempo Atual (se for o dia de hoje)
        const todayForLine = new Date();
        if (currentAgendaDateObj.toDateString() === todayForLine.toDateString()) {
            const h = todayForLine.getHours();
            const m = todayForLine.getMinutes();
            if (h >= 8 && h < 18) {
                const totalMinutes = (h - 8) * 60 + m;
                const rowStart = Math.floor((h - 8) * 3 + (m / 20) + 2);
                const remainderMin = totalMinutes % 20;
                const topPct = (remainderMin / 20) * 100;
                
                const lineHtml = `
                    <div id="timeline-indicator" style="grid-row: ${rowStart}; grid-column: 1 / -1; position: relative; pointer-events: none; z-index: 50;">
                        <div style="position: absolute; top: ${topPct}%; left: 0; right: 0; border-top: 1.5px solid #ef4444; box-shadow: none;"></div>
                        <div style="position: absolute; top: ${topPct}%; left: 0; transform: translateY(-50%); width: 0; height: 0; border-top: 5px solid transparent; border-bottom: 5px solid transparent; border-left: 6px solid #ef4444;"></div>
                    </div>
                `;
                gridBody.insertAdjacentHTML('beforeend', lineHtml);
            }
        }
        
    } catch (e) {
        console.error("Erro na Grade:", e);
        await customAlert("Erro ao buscar a agenda: " + e.message);
    } finally {
        if (loader) loader.style.display = 'none';
    }
}

// === AUTO REFRESH DA AGENDA ===
setInterval(() => {
    // Só atualiza se a aba da agenda estiver visível
    const agendaView = document.getElementById('view-agenda');
    if (agendaView && agendaView.style.display !== 'none') {
        renderAgendaGrid();
    }
}, 60000); // A cada 60 segundos

// Init
renderBoard();

// ============================================
// LÓGICA DE ANIVERSARIANTES (DUPLA: API + CSV)
// ============================================
let aniversariantesHojeData = [];
let aniversariantesMesData = [];
let aniversariantesHojeFetched = false;
let aniversariantesMesFetched = false;

async function fetchAniversariantesHoje() {
    if (aniversariantesHojeFetched) return;
    try {
        const res = await fetch('/api/aniversariantes');
        if (!res.ok) throw new Error("Erro API Oficial");
        const data = await res.json();
        
        aniversariantesHojeData = data.aniversariantes || [];
        renderAniversariantesHoje();
        aniversariantesHojeFetched = true;
    } catch (e) {
        console.error(e);
        document.getElementById('list-aniversariantes-hoje').innerHTML = `<tr><td colspan="4" style="text-align: center; padding: 2rem; color: var(--accent-danger);">Não foi possível carregar os dados da API oficial.</td></tr>`;
    }
}

async function fetchAniversariantesMes() {
    if (aniversariantesMesFetched) return;
    try {
        const res = await fetch('/api/aniversariantes/month');
        if (!res.ok) throw new Error("Erro CSV Local");
        const data = await res.json();
        
        aniversariantesMesData = data.aniversariantes || [];
        renderAniversariantesMes();
        aniversariantesMesFetched = true;
    } catch (e) {
        console.error(e);
        document.getElementById('list-aniversariantes-mes').innerHTML = `<tr><td colspan="4" style="text-align: center; padding: 2rem; color: var(--accent-danger);">Não foi possível carregar a planilha local.</td></tr>`;
    }
}

// Aniversariantes não têm procedimento no próprio registro (vêm da API de
// aniversário, não de atendimentos) — pra filtrar por procedimento, cruza por
// telefone (forma canônica, sem/com o 9) contra quem fez aquele procedimento
// em por_procedimento (carregado por fetchRelacionamento).
function procedimentoPhoneSet(nome) {
    if (!nome) return null;
    const data = window._relacionamentoData || {};
    const itens = (data.por_procedimento || {})[nome] || [];
    return new Set(itens.map(it => canonicalPhoneBR(it.patient.phone || '')).filter(Boolean));
}

function renderAniversariantesHoje() {
    const list = document.getElementById('list-aniversariantes-hoje');
    if (!list) return;
    resetRelBulkBar('aniversariantes-hoje');

    const filtroSel = document.getElementById('aniversariantes-hoje-procedimento-filter');
    const phoneSet = procedimentoPhoneSet(filtroSel ? filtroSel.value : '');
    const dadosHoje = phoneSet ? aniversariantesHojeData.filter(p => phoneSet.has(canonicalPhoneBR(p.phone || ''))) : aniversariantesHojeData;

    if (dadosHoje.length === 0) {
        list.innerHTML = '<tr><td colspan="5" style="text-align: center; padding: 2rem; color: var(--text-muted);">Nenhum aniversariante encontrado hoje pela API.</td></tr>';
        document.getElementById('count-aniversariantes-hoje').innerText = '0';
        return;
    }

    document.getElementById('count-aniversariantes-hoje').innerText = dadosHoje.length;

    list.innerHTML = dadosHoje.map(p => {
        return `
            <tr style="background: rgba(245, 158, 11, 0.1); border-left: 3px solid var(--accent-warning);">
                <td style="text-align: center;" class="rel-select-col"><input type="checkbox" class="rel-select" data-tipo="aniversariantes-hoje" data-id="${escapeHtml(p.phone || '')}" data-nome="${escapeHtml(p.name)}" data-telefone="${escapeHtml(p.phone || '')}" onchange="updateRelBulkBar('aniversariantes-hoje')"></td>
                <td style="font-weight: 500;">
                    <div style="display: flex; align-items: center; gap: 0.75rem;">
                        <div style="width: 32px; height: 32px; border-radius: 50%; background: rgba(245, 158, 11, 0.1); display: flex; align-items: center; justify-content: center; color: var(--accent-warning);">
                            <i class="fa-solid fa-gift"></i>
                        </div>
                        ${p.name}
                    </div>
                </td>
                <td>${formatPhone(p.phone)}</td>
                <td><span style="font-weight: 500;">${p.age} anos</span></td>
                <td style="text-align: center;">
                    ${p.contacted ?
                        `<button disabled class="btn-secondary" style="width: 100%; justify-content: center; background: rgba(255, 255, 255, 0.05); color: var(--text-muted); cursor: not-allowed; border: none; padding: 0.5rem;">
                            <i class="fa-solid fa-check"></i> Já Contactado
                        </button>` :
                        `<a href="${getWhatsAppLink(p.phone, p.name, 'aniversariante')}" onclick="registerMessageSent('${escapeHtml(p.phone || '')}', 'aniversariante', this)" target="_blank" class="btn-secondary" style="width: 100%; justify-content: center; background: rgba(16, 185, 129, 0.15); color: var(--accent-success); border-color: rgba(16, 185, 129, 0.3); text-decoration: none; padding: 0.5rem;">
                            <i class="fa-brands fa-whatsapp"></i> Parabéns
                        </a>`
                    }
                </td>
            </tr>
        `;
    }).join('');
}

function renderAniversariantesMes() {
    const list = document.getElementById('list-aniversariantes-mes');
    if (!list) return;
    resetRelBulkBar('aniversariantes-mes');

    const filtroSel = document.getElementById('aniversariantes-mes-procedimento-filter');
    const phoneSet = procedimentoPhoneSet(filtroSel ? filtroSel.value : '');
    const dadosMes = phoneSet ? aniversariantesMesData.filter(p => phoneSet.has(canonicalPhoneBR(p.phone || ''))) : aniversariantesMesData;

    if (dadosMes.length === 0) {
        list.innerHTML = '<tr><td colspan="5" style="text-align: center; padding: 2rem; color: var(--text-muted);">Planilha vazia ou não importada.</td></tr>';
        document.getElementById('count-aniversariantes-mes').innerText = '0';
        return;
    }

    document.getElementById('count-aniversariantes-mes').innerText = dadosMes.length;

    list.innerHTML = dadosMes.map(p => {
        const isTodayStyle = p.isToday ? 'background: rgba(16, 185, 129, 0.1); border-left: 3px solid var(--accent-success);' : '';
        const todayBadge = p.isToday ? '<span style="background: var(--accent-success); color: white; padding: 0.1rem 0.4rem; border-radius: 4px; font-size: 0.7rem; margin-left: 0.5rem; font-weight: bold;">HOJE</span>' : '';

        return `
            <tr style="${isTodayStyle}">
                <td style="text-align: center;" class="rel-select-col"><input type="checkbox" class="rel-select" data-tipo="aniversariantes-mes" data-id="${escapeHtml(p.phone || '')}" data-nome="${escapeHtml(p.name)}" data-telefone="${escapeHtml(p.phone || '')}" onchange="updateRelBulkBar('aniversariantes-mes')"></td>
                <td style="font-weight: 500;">
                    <div style="display: flex; align-items: center; gap: 0.75rem;">
                        <div style="width: 32px; height: 32px; border-radius: 50%; background: rgba(245, 158, 11, 0.1); display: flex; align-items: center; justify-content: center; color: var(--accent-warning);">
                            <i class="fa-solid fa-gift"></i>
                        </div>
                        ${p.name}
                    </div>
                </td>
                <td>${formatPhone(p.phone)}</td>
                <td>${p.birthDate} ${todayBadge}</td>
                <td style="text-align: center;">
                    ${p.contacted ?
                        `<button disabled class="btn-secondary" style="width: 100%; justify-content: center; background: rgba(255, 255, 255, 0.05); color: var(--text-muted); cursor: not-allowed; border: none; padding: 0.5rem;">
                            <i class="fa-solid fa-check"></i> Já Contactado
                        </button>` :
                        `<a href="${getWhatsAppLink(p.phone, p.name, 'aniversariante')}" onclick="registerMessageSent('${escapeHtml(p.phone || '')}', 'aniversariante', this)" target="_blank" class="btn-secondary" style="width: 100%; justify-content: center; background: rgba(16, 185, 129, 0.15); color: var(--accent-success); border-color: rgba(16, 185, 129, 0.3); text-decoration: none; padding: 0.5rem;">
                            <i class="fa-brands fa-whatsapp"></i> Parabéns
                        </a>`
                    }
                </td>
            </tr>
        `;
    }).join('');
}

async function uploadNovaPlanilha(event) {
    const file = event.target.files[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('csvFile', file);

    const btnLabel = event.target.previousElementSibling;
    const oldText = btnLabel.innerHTML;
    btnLabel.innerHTML = '<span class="amicro-loader"><span></span><span></span><span></span></span> Salvando...';

    try {
        const res = await fetch('/api/aniversariantes/upload', {
            method: 'POST',
            body: formData
        });
        
        const data = await res.json();
        if (res.ok) {
            await customAlert("Planilha atualizada com sucesso!");
            aniversariantesMesFetched = false;
            fetchAniversariantesMes();
        } else {
            await customAlert("Erro ao salvar: " + (data.error || 'Desconhecido'));
        }
    } catch (e) {
        console.error(e);
        await customAlert("Erro na comunicação com o servidor.");
    } finally {
        btnLabel.innerHTML = oldText;
        event.target.value = '';
    }
}
// === LOGIN E NOTIFICAÇÕES ===
let pendingLoginPassword = null; // guardado só em memória, o tempo de completar a troca obrigatória de senha

function finishLogin(user) {
    loggedUser = user;
    localStorage.setItem('crm_user', JSON.stringify(loggedUser));
    window.__authExpiredShown = false; // sessão nova: volta a armar o detector de 401
    document.getElementById('login-overlay').classList.remove('active');

    const flyoutGestao = document.getElementById('flyout-gestao-acessos');
    if (flyoutGestao) {
        flyoutGestao.style.display = (loggedUser.role === 'admin' || loggedUser.username === 'admin') ? 'flex' : 'none';
    }
    const btnAiAgent = document.getElementById('sb-tool-ai-agent');
    if (btnAiAgent) {
        btnAiAgent.style.display = (loggedUser.role === 'admin' || loggedUser.username === 'admin') ? 'flex' : 'none';
    }

    fetchPipelines();
    fetchLeadsFromServer();
    fetchApiOptions();
    startNotificationPolling();
    updateHeaderProfileUI();
    loadDisplayNamesMap();
    loadAvatarMap();
    loadUnidades();
    startHeartbeat();
    startHotLeadsBadgeClock();
    // Pequeno delay: não competir com o resto da tela carregando logo após o login.
    setTimeout(() => { if (typeof maybeOfferWebPush === 'function') maybeOfferWebPush(); }, 4000);
}

// === BADGE DE LEADS QUENTES (qualificados pela IA, esperando atendimento) ===
// Não busca nada no servidor: só relê o array "leads" (já mantido atualizado pelo
// polling/SSE do Kanban) e recalcula. Roda num relógio próprio porque a urgência
// (15min = vira "atrasado") muda com o tempo mesmo sem nenhum dado novo chegar.
const HOT_LEAD_SLA_MS = 15 * 60 * 1000;

function renderHotLeadsBadge() {
    const el = document.getElementById('hot-leads-badge');
    const textEl = document.getElementById('hot-leads-badge-text');
    if (!el || !textEl || typeof leads === 'undefined' || !Array.isArray(leads)) return;

    // Faixa desligada (18/12/2026, a pedido): os leads quentes agora aparecem na
    // aba "Pronto pra fechar" das notificações, sem a faixa fixa no topo.
    el.style.display = 'none';
    return;

    const quentes = leads.filter(isLeadQuente);
    if (quentes.length === 0) {
        el.style.display = 'none';
        return;
    }

    const now = Date.now();
    const parseTs = (typeof parseD1TimestampMs === 'function') ? parseD1TimestampMs : (s) => new Date((s || '').replace(' ', 'T') + 'Z').getTime();

    // Separa leads quentes recentes (< 7 dias) de leads antigos esquecidos
    const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
    const quentesRecentes = quentes.filter(l => {
        const t = parseTs(l.qualificado_em) || now;
        return (now - t) < SEVEN_DAYS_MS;
    });

    const listaRef = quentesRecentes.length > 0 ? quentesRecentes : quentes;
    let piorEsperaMs = 0;
    listaRef.forEach(l => {
        const t = parseTs(l.qualificado_em) || now;
        piorEsperaMs = Math.max(piorEsperaMs, now - t);
    });

    const atrasado = piorEsperaMs >= HOT_LEAD_SLA_MS;

    el.style.display = 'flex';
    // Faixa tingida (não chapada): o vermelho cheio competia com a cor da marca
    // e gritava mais que a própria lista. Só o ícone pulsa quando há atraso.
    const tone = atrasado ? 'var(--accent-danger)' : 'var(--accent-warning)';
    el.style.background = `color-mix(in srgb, ${tone} 12%, var(--bg-card))`;
    el.style.border = 'none';
    el.style.borderTop = el.style.borderBottom = `1px solid color-mix(in srgb, ${tone} 28%, transparent)`;
    el.style.boxShadow = `inset 3px 0 0 ${tone}`;
    el.style.color = tone;
    el.style.animation = 'none';
    const icon = el.querySelector('i');
    if (icon) icon.style.animation = atrasado ? 'hotLeadPulse 1.5s ease-in-out infinite' : 'none';

    // Espera do mais antigo em linguagem honesta: "há 35 dias" em vez de
    // "há mais de 15min" quando a fila tem lead esquecido há semanas.
    const espera = (ms) => {
        const min = Math.floor(ms / 60000);
        if (min < 60) return `${min}min`;
        const h = Math.floor(min / 60);
        if (h < 24) return `${h}h`;
        const d = Math.floor(h / 24);
        return `${d} dia${d > 1 ? 's' : ''}`;
    };

    if (quentesRecentes.length > 0) {
        const antigosDiff = quentes.length - quentesRecentes.length;
        if (quentesRecentes.length === 1 && quentesRecentes[0].nome) {
            const nome = quentesRecentes[0].nome.replace(' [MKT]', '');
            textEl.textContent = atrasado
                ? `${nome} está quente há ${espera(piorEsperaMs)} sem atendimento!`
                : `${nome} está pronto(a) pra ser atendido(a)`;
        } else {
            textEl.textContent = atrasado
                ? `${quentesRecentes.length} leads quentes recentes esperando — mais recente há ${espera(piorEsperaMs)}${antigosDiff > 0 ? ` (+${antigosDiff} no histórico)` : ''}`
                : `${quentesRecentes.length} leads quentes esperando atendimento${antigosDiff > 0 ? ` (+${antigosDiff} no histórico)` : ''}`;
        }
    } else {
        textEl.textContent = `${quentes.length} leads qualificados no histórico — clique para revisar`;
    }
}

function startHotLeadsBadgeClock() {
    renderHotLeadsBadge();
    if (window._hotLeadsClock) clearInterval(window._hotLeadsClock);
    // Só recalcula a urgência com base no relógio — não bate no servidor.
    window._hotLeadsClock = setInterval(renderHotLeadsBadge, 20000);
}

// ============================================================================
// AGENTE DE IA (painel da topbar) — pergunta livre sobre a carteira de leads.
// Economia de tokens: o funil (contagem por coluna) é calculado aqui, 100% em
// memória, a partir do array "leads" que o Kanban já mantém sincronizado —
// nunca gera uma leitura nova no D1 só pra abrir o painel. O texto qualitativo
// (queixas/motivos de perda) vem de um digest cacheado no servidor, recalculado
// no máximo a cada poucas horas — o painel só consome o que já está pronto.
// ============================================================================
let aiAgentHistory = []; // {role: 'user'|'assistant', text} — só a sessão atual, nunca persistido
let aiAgentOpen = false;

function computeAiAgentFunnel() {
    if (typeof leads === 'undefined' || !Array.isArray(leads)) return {};
    const counts = {};
    leads.forEach(l => {
        const col = l.column_id || l.column || 'col-entrada';
        const label = kanbanStageInfo(col, l.pipeline_id).label;
        counts[label] = (counts[label] || 0) + 1;
    });
    const quentes = leads.filter(isLeadQuente).length;
    if (quentes > 0) counts['Quentes (IA) esperando atendimento'] = quentes;
    return counts;
}

function toggleAiAgentPanel() {
    if (aiAgentOpen) closeAiAgentPanel(); else openAiAgentPanel();
}

function openAiAgentPanel() {
    const panel = document.getElementById('ai-agent-panel');
    const overlay = document.getElementById('ai-agent-overlay');
    if (!panel || !overlay) return;
    overlay.style.display = 'block';
    panel.classList.add('open');
    aiAgentOpen = true;
    loadAiAgentDigestFreshness();
    const input = document.getElementById('ai-agent-input');
    if (input) setTimeout(() => input.focus(), 250);
}

function closeAiAgentPanel() {
    const panel = document.getElementById('ai-agent-panel');
    const overlay = document.getElementById('ai-agent-overlay');
    if (!panel || !overlay) return;
    panel.classList.remove('open');
    overlay.style.display = 'none';
    aiAgentOpen = false;
}

async function loadAiAgentDigestFreshness() {
    const el = document.getElementById('ai-agent-digest-freshness');
    if (!el) return;
    try {
        const res = await fetch('/api/ai-agent/digest');
        const json = await res.json();
        if (!json.last_run) { el.textContent = 'Análise: ainda não gerada'; return; }
        const ms = (typeof parseD1TimestampMs === 'function') ? parseD1TimestampMs(json.last_run) : new Date(json.last_run).getTime();
        const minAgo = Math.max(0, Math.round((Date.now() - ms) / 60000));
        const texto = minAgo < 60 ? `há ${minAgo}min` : `há ${Math.round(minAgo / 60)}h`;
        el.textContent = `Análise: ${texto}`;
    } catch (e) {
        el.textContent = 'Análise: indisponível';
    }
}

async function refreshAiAgentDigest() {
    const btn = document.getElementById('ai-agent-refresh-btn');
    if (btn) btn.disabled = true;
    try {
        const res = await fetch('/api/ai-agent/refresh', { method: 'POST' });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
            if (typeof showToast === 'function') showToast(json.error || 'Não foi possível atualizar agora.', 'danger');
            return;
        }
        if (typeof showToast === 'function') showToast('Análise atualizada.', 'success');
        loadAiAgentDigestFreshness();
    } catch (e) {
        if (typeof showToast === 'function') showToast('Erro de conexão ao atualizar a análise.', 'danger');
    } finally {
        if (btn) btn.disabled = false;
    }
}

function askAiAgentChip(pergunta) {
    const input = document.getElementById('ai-agent-input');
    if (input) input.value = pergunta;
    sendAiAgentMessage();
}

// O Gemini responde em markdown leve (**negrito**, listas com "* item") mas a
// bolha só mostrava texto cru — o paciente via os asteriscos literais em vez
// de negrito/lista. Escapa primeiro (o texto pode ter < > & de verdade, ex.:
// "HbA1c < 7") e só depois converte a pontuação de markdown pra HTML — nunca
// o contrário, senão um "<" do próprio texto vira início de tag.
function renderAiMarkdownLite(text) {
    const escaped = escapeHtml(text || '');
    const withInline = escaped.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

    const linhas = withInline.split('\n');
    let html = '';
    let emLista = false;
    for (const linha of linhas) {
        const item = /^\s*[*-]\s+(.+)/.exec(linha);
        if (item) {
            if (!emLista) { html += '<ul>'; emLista = true; }
            html += `<li>${item[1]}</li>`;
        } else {
            if (emLista) { html += '</ul>'; emLista = false; }
            html += (linha.trim() ? linha : '<br>') + '\n';
        }
    }
    if (emLista) html += '</ul>';
    return html;
}

function renderAiAgentMessage(role, text) {
    const container = document.getElementById('ai-agent-messages');
    if (!container) return null;
    const emptyState = document.getElementById('ai-agent-empty-state');
    if (emptyState) emptyState.style.display = 'none';

    const div = document.createElement('div');
    div.className = `ai-agent-msg ai-agent-msg--${role}`;
    if (role === 'assistant') {
        div.innerHTML = renderAiMarkdownLite(text);
    } else {
        div.textContent = text;
    }
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
    return div;
}

function renderAiAgentLoading() {
    const container = document.getElementById('ai-agent-messages');
    if (!container) return null;
    const div = document.createElement('div');
    div.className = 'ai-agent-msg--loading';
    div.id = 'ai-agent-loading-bubble';
    div.innerHTML = '<span></span><span></span><span></span>';
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
    return div;
}

async function sendAiAgentMessage() {
    const input = document.getElementById('ai-agent-input');
    const sendBtn = document.getElementById('ai-agent-send-btn');
    if (!input) return;
    const pergunta = input.value.trim();
    if (!pergunta) return;

    input.value = '';
    if (sendBtn) sendBtn.disabled = true;
    renderAiAgentMessage('user', pergunta);
    aiAgentHistory.push({ role: 'user', text: pergunta });
    const loadingBubble = renderAiAgentLoading();

    try {
        const res = await fetch('/api/ai-agent/ask', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                pergunta,
                historico: aiAgentHistory.slice(0, -1), // sem a pergunta atual, que já vai separada
                funil: computeAiAgentFunnel()
            })
        });
        const json = await res.json().catch(() => ({}));
        if (loadingBubble) loadingBubble.remove();
        if (!res.ok) {
            renderAiAgentMessage('assistant', json.error || 'Não consegui responder agora. Tente de novo em instantes.');
            return;
        }
        renderAiAgentMessage('assistant', json.resposta || 'Não consegui gerar uma resposta.');
        aiAgentHistory.push({ role: 'assistant', text: json.resposta || '' });
        // Mantém só as últimas 6 trocas — sessão de chat curta, custo de token previsível.
        if (aiAgentHistory.length > 12) aiAgentHistory = aiAgentHistory.slice(-12);
    } catch (e) {
        if (loadingBubble) loadingBubble.remove();
        renderAiAgentMessage('assistant', 'Erro de conexão. Tente de novo.');
    } finally {
        if (sendBtn) sendBtn.disabled = false;
    }
}

// === MEU PERFIL ===
let pendingAvatarDataUrl = null;

function updateHeaderProfileUI() {
    const nameEl = document.getElementById('header-display-name');
    const topbarNameEl = document.getElementById('topbar-display-name');
    const imgEl = document.getElementById('header-avatar-img');
    const fallbackEl = document.getElementById('header-avatar-fallback');
    if (!nameEl || !loggedUser) return;

    const displayName = loggedUser.display_name || loggedUser.username;
    nameEl.textContent = displayName;
    if (topbarNameEl) topbarNameEl.textContent = displayName;

    if (loggedUser.avatar_url) {
        imgEl.src = loggedUser.avatar_url;
        imgEl.style.display = 'block';
        fallbackEl.style.display = 'none';
    } else {
        imgEl.style.display = 'none';
        fallbackEl.style.display = 'inline';
    }
}

// === PRESENÇA ONLINE DA EQUIPE ===
function startHeartbeat() {
    if (window.heartbeatInterval) return;
    fetch('/api/heartbeat', { method: 'POST' }).catch(() => {});
    window.heartbeatInterval = setInterval(() => {
        // Ocioso (ninguém mexendo há 3 min): para de marcar "online" e poupa a chamada.
        if (window.crmUsuarioOcioso && window.crmUsuarioOcioso()) return;
        if (loggedUser) fetch('/api/heartbeat', { method: 'POST' }).catch(() => {});
    }, 30000);
}

function formatLastSeen(lastSeenAt) {
    if (!lastSeenAt) return 'nunca visto';
    const d = parseSqlDate(lastSeenAt);
    if (!d) return 'nunca visto';
    const diffMs = Date.now() - d.getTime();
    const diffMin = Math.floor(diffMs / 60000);
    if (diffMin < 1) return 'agora mesmo';
    if (diffMin < 60) return `há ${diffMin} min`;
    const diffH = Math.floor(diffMin / 60);
    if (diffH < 24) return `há ${diffH}h`;
    const diffD = Math.floor(diffH / 24);
    return `há ${diffD}d`;
}

async function openEquipeModal() {
    const modal = document.getElementById('modalEquipe');
    if (modal) modal.classList.add('active');
    const listEl = document.getElementById('equipe-list');
    if (!listEl) return;
    listEl.innerHTML = '<div style="text-align:center; padding:1.5rem; color: var(--text-muted);"><span class="amicro-loader"><span></span><span></span><span></span></span> Carregando...</div>';

    try {
        const res = await fetch('/api/users/presence');
        const data = await res.json();
        if (!res.ok || !Array.isArray(data)) throw new Error(data.error || 'Erro ao carregar equipe.');

        data.sort((a, b) => (b.online - a.online) || a.display_name.localeCompare(b.display_name));

        listEl.innerHTML = data.map(u => {
            const dotColor = u.online ? 'var(--accent-success)' : 'var(--sb-danger)';
            const statusText = u.online ? 'Online' : formatLastSeen(u.last_seen_at);
            const avatarHTML = u.avatar_url
                ? `<img src="${u.avatar_url}" alt="" style="width: 34px; height: 34px; border-radius: 50%; object-fit: cover;">`
                : `<div style="width: 34px; height: 34px; border-radius: 50%; background: var(--header-btn-bg); display: flex; align-items: center; justify-content: center;"><i class="fa-solid fa-user" style="color: var(--text-muted); font-size: 0.9rem;"></i></div>`;

            return `<div style="display: flex; align-items: center; gap: 0.75rem; padding: 0.6rem 0.5rem;">
                <div style="position: relative; flex-shrink: 0;">
                    ${avatarHTML}
                    <span style="position: absolute; bottom: -1px; right: -1px; width: 10px; height: 10px; border-radius: 50%; background: ${dotColor}; border: 2px solid var(--bg-card);"></span>
                </div>
                <div style="flex: 1; min-width: 0;">
                    <div style="font-weight: 600; color: var(--text-main); font-size: 0.88rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(u.display_name)}</div>
                    <div style="font-size: 0.75rem; color: ${u.online ? 'var(--accent-success)' : 'var(--text-muted)'};">${statusText}</div>
                </div>
            </div>`;
        }).join('') || '<div style="text-align:center; padding:1.5rem; color: var(--text-muted);">Nenhum usuário encontrado.</div>';
    } catch (e) {
        listEl.innerHTML = '<div style="text-align:center; padding:1.5rem; color: var(--accent-danger);">Falha ao carregar a equipe.</div>';
    }
}

function toggleUserMenu(event) {
    if (event) event.stopPropagation();
    const menu = document.getElementById('user-flyout-menu');
    if (menu) menu.classList.toggle('open');
}

function closeUserMenu() {
    const menu = document.getElementById('user-flyout-menu');
    if (menu) menu.classList.remove('open');
}

document.addEventListener('click', (e) => {
    const menu = document.getElementById('user-flyout-menu');
    if (menu && menu.classList.contains('open') && !menu.contains(e.target) && !e.target.closest('.user-badge')) {
        menu.classList.remove('open');
    }
});

async function loadDisplayNamesMap() {
    try {
        const res = await fetch('/api/users/display-names');
        if (res.ok) {
            displayNamesMap = await res.json();
            renderBoard();
        }
    } catch (e) {}
}

async function loadAvatarMap() {
    try {
        const res = await fetch('/api/users/presence');
        const data = await res.json();
        if (res.ok && Array.isArray(data)) {
            avatarMap = {};
            data.forEach(u => { avatarMap[u.username] = u.avatar_url || null; });
            renderBoard();
        }
    } catch (e) {}
}

function resolveDisplayName(username) {
    if (!username) return '';
    return (displayNamesMap && displayNamesMap[username]) || username;
}

function openMeuPerfilModal() {
    if (!loggedUser) return;
    pendingAvatarDataUrl = null;
    cancelAvatarCrop(); // garante que o editor de posicionamento não fica aberto de uma vez anterior

    document.getElementById('perfil-username-label').textContent = '@' + loggedUser.username;
    document.getElementById('perfil-display-name').value = loggedUser.display_name || '';
    document.getElementById('perfil-senha-atual').value = '';
    document.getElementById('perfil-senha-nova').value = '';
    const errEl = document.getElementById('perfil-senha-error');
    if (errEl) errEl.style.display = 'none';

    const imgEl = document.getElementById('perfil-avatar-preview');
    const fallbackEl = document.getElementById('perfil-avatar-fallback');
    if (loggedUser.avatar_url) {
        imgEl.src = loggedUser.avatar_url;
        imgEl.style.display = 'block';
        fallbackEl.style.display = 'none';
    } else {
        imgEl.style.display = 'none';
        fallbackEl.style.display = 'inline';
    }

    document.getElementById('modalMeuPerfil').classList.add('active');
}

function handlePerfilAvatarChange(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
        const img = new Image();
        img.onload = () => openAvatarCropEditor(img);
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
    event.target.value = ''; // permite escolher o mesmo arquivo de novo depois, se quiser reposicionar do zero
}

// ============================================
// EDITOR DE POSICIONAMENTO DA FOTO DE PERFIL
// (arrastar pra mover + slider pra zoom, antes de salvar)
// ============================================
const CROP_VIEWPORT_SIZE = 220;
const AVATAR_OUTPUT_SIZE = 256;
let avatarCropState = null;

function openAvatarCropEditor(img) {
    // minScale garante que a imagem sempre cobre o viewport inteiro (sem sobrar fundo preto)
    const minScale = Math.max(CROP_VIEWPORT_SIZE / img.width, CROP_VIEWPORT_SIZE / img.height);
    avatarCropState = { img, minScale, scale: minScale, offsetX: 0, offsetY: 0 };

    const imgEl = document.getElementById('perfil-crop-image');
    imgEl.src = img.src;

    const zoomSlider = document.getElementById('perfil-crop-zoom');
    if (zoomSlider) zoomSlider.value = 100;

    document.getElementById('perfil-avatar-display').style.display = 'none';
    document.getElementById('perfil-avatar-cropper').style.display = 'flex';

    applyAvatarCropTransform();
    wireAvatarCropDragHandlers();
}

function applyAvatarCropTransform() {
    if (!avatarCropState) return;
    const { img, scale, offsetX, offsetY } = avatarCropState;
    const w = img.width * scale;
    const h = img.height * scale;
    const imgEl = document.getElementById('perfil-crop-image');
    imgEl.style.width = w + 'px';
    imgEl.style.height = h + 'px';
    imgEl.style.left = ((CROP_VIEWPORT_SIZE - w) / 2 + offsetX) + 'px';
    imgEl.style.top = ((CROP_VIEWPORT_SIZE - h) / 2 + offsetY) + 'px';
}

// Não deixa arrastar a imagem pra além da borda do círculo (sempre cobrindo o viewport)
function clampAvatarCropOffset() {
    const { img, scale } = avatarCropState;
    const w = img.width * scale;
    const h = img.height * scale;
    const maxOffsetX = Math.max(0, (w - CROP_VIEWPORT_SIZE) / 2);
    const maxOffsetY = Math.max(0, (h - CROP_VIEWPORT_SIZE) / 2);
    avatarCropState.offsetX = Math.min(maxOffsetX, Math.max(-maxOffsetX, avatarCropState.offsetX));
    avatarCropState.offsetY = Math.min(maxOffsetY, Math.max(-maxOffsetY, avatarCropState.offsetY));
}

function onCropZoomChange(sliderValue) {
    if (!avatarCropState) return;
    const factor = sliderValue / 100; // slider 100–300 -> 1x a 3x sobre o zoom mínimo
    avatarCropState.scale = avatarCropState.minScale * factor;
    clampAvatarCropOffset();
    applyAvatarCropTransform();
}

function wireAvatarCropDragHandlers() {
    const viewport = document.getElementById('perfil-crop-viewport');
    if (!viewport || viewport._cropHandlersWired) return;
    viewport._cropHandlersWired = true;

    let dragging = false;
    let startX = 0, startY = 0, startOffsetX = 0, startOffsetY = 0;

    const getPoint = (e) => (e.touches ? e.touches[0] : e);

    const onPointerDown = (e) => {
        if (!avatarCropState) return;
        dragging = true;
        viewport.style.cursor = 'grabbing';
        const p = getPoint(e);
        startX = p.clientX;
        startY = p.clientY;
        startOffsetX = avatarCropState.offsetX;
        startOffsetY = avatarCropState.offsetY;
        e.preventDefault();
    };
    const onPointerMove = (e) => {
        if (!dragging || !avatarCropState) return;
        const p = getPoint(e);
        avatarCropState.offsetX = startOffsetX + (p.clientX - startX);
        avatarCropState.offsetY = startOffsetY + (p.clientY - startY);
        clampAvatarCropOffset();
        applyAvatarCropTransform();
        e.preventDefault();
    };
    const onPointerUp = () => {
        dragging = false;
        viewport.style.cursor = 'grab';
    };

    viewport.addEventListener('mousedown', onPointerDown);
    window.addEventListener('mousemove', onPointerMove);
    window.addEventListener('mouseup', onPointerUp);
    viewport.addEventListener('touchstart', onPointerDown, { passive: false });
    window.addEventListener('touchmove', onPointerMove, { passive: false });
    window.addEventListener('touchend', onPointerUp);
}

function cancelAvatarCrop() {
    avatarCropState = null;
    const cropperEl = document.getElementById('perfil-avatar-cropper');
    const displayEl = document.getElementById('perfil-avatar-display');
    if (cropperEl) cropperEl.style.display = 'none';
    if (displayEl) displayEl.style.display = 'flex';
    const fileInput = document.getElementById('perfil-avatar-input');
    if (fileInput) fileInput.value = '';
}

function confirmAvatarCrop() {
    if (!avatarCropState) return;
    const { img, scale, offsetX, offsetY } = avatarCropState;

    // Reproduz exatamente o enquadramento visto no editor, só que na resolução final de saída
    const canvas = document.createElement('canvas');
    canvas.width = AVATAR_OUTPUT_SIZE;
    canvas.height = AVATAR_OUTPUT_SIZE;
    const ctx = canvas.getContext('2d');

    const outputRatio = AVATAR_OUTPUT_SIZE / CROP_VIEWPORT_SIZE;
    const w = img.width * scale * outputRatio;
    const h = img.height * scale * outputRatio;
    const left = ((CROP_VIEWPORT_SIZE - img.width * scale) / 2 + offsetX) * outputRatio;
    const top = ((CROP_VIEWPORT_SIZE - img.height * scale) / 2 + offsetY) * outputRatio;

    ctx.drawImage(img, left, top, w, h);
    pendingAvatarDataUrl = canvas.toDataURL('image/jpeg', 0.85);

    const imgEl = document.getElementById('perfil-avatar-preview');
    const fallbackEl = document.getElementById('perfil-avatar-fallback');
    imgEl.src = pendingAvatarDataUrl;
    imgEl.style.display = 'block';
    fallbackEl.style.display = 'none';

    avatarCropState = null;
    document.getElementById('perfil-avatar-cropper').style.display = 'none';
    document.getElementById('perfil-avatar-display').style.display = 'flex';
}

async function savePerfil() {
    const displayName = (document.getElementById('perfil-display-name').value || '').trim();
    const payload = { display_name: displayName };
    if (pendingAvatarDataUrl) payload.avatar_url = pendingAvatarDataUrl;

    try {
        const res = await fetch('/api/me', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
            customAlert(data.error || 'Erro ao salvar perfil.');
            return;
        }

        loggedUser.display_name = displayName;
        if (pendingAvatarDataUrl) loggedUser.avatar_url = pendingAvatarDataUrl;
        localStorage.setItem('crm_user', JSON.stringify(loggedUser));
        updateHeaderProfileUI();
        loadDisplayNamesMap();
        renderBoard();
        closeModals();
    } catch (e) {
        customAlert('Falha de conexão ao salvar perfil.');
    }
}

async function changeMyPasswordFromProfile() {
    const errEl = document.getElementById('perfil-senha-error');
    const currentPassword = document.getElementById('perfil-senha-atual').value || '';
    const newPassword = (document.getElementById('perfil-senha-nova').value || '').trim();

    if (errEl) errEl.style.display = 'none';

    if (newPassword.length < 6) {
        if (errEl) { errEl.textContent = 'A nova senha precisa ter pelo menos 6 caracteres.'; errEl.style.display = 'block'; }
        return;
    }

    try {
        const res = await fetch('/api/change-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ currentPassword, newPassword })
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
            if (errEl) { errEl.textContent = data.error || 'Erro ao trocar a senha.'; errEl.style.display = 'block'; }
            return;
        }
        document.getElementById('perfil-senha-atual').value = '';
        document.getElementById('perfil-senha-nova').value = '';
        customAlert('Senha alterada com sucesso!');
    } catch (e) {
        if (errEl) { errEl.textContent = 'Falha de conexão.'; errEl.style.display = 'block'; }
    }
}

async function performLogin() {
    const u = (document.getElementById('login-username').value || '').trim().toLowerCase();
    const p = (document.getElementById('login-password').value || '').trim();
    const badge = document.getElementById('login-error-badge');
    const badgeText = document.getElementById('login-error-text');
    const submitBtn = document.getElementById('login-submit');

    if (badge) badge.style.display = 'none';
    submitBtn?.classList.add('is-loading');

    try {
        const res = await fetch('/api/login', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({username: u, password: p})
        });

        let data = {};
        try { data = await res.json(); } catch(e) {}

        if (res.ok && data.success) {
            if (data.mustChangePassword) {
                pendingLoginPassword = p;
                document.getElementById('login-fields').style.display = 'none';
                document.getElementById('force-change-fields').style.display = 'flex';
                return;
            }
            finishLogin(data.user);
        } else {
            if (badge) {
                badge.style.display = 'flex';
                badgeText.innerText = data.error || 'Erro interno de servidor. Tente novamente.';
            }
        }
    } catch(e) {
        if (badge) {
            badge.style.display = 'flex';
            badgeText.innerText = 'Falha de conexão com o servidor.';
        }
    } finally {
        submitBtn?.classList.remove('is-loading');
    }
}

async function submitForceChangePassword() {
    const badge = document.getElementById('login-error-badge');
    const badgeText = document.getElementById('login-error-text');
    const submitBtn = document.getElementById('force-change-submit');
    if (badge) badge.style.display = 'none';

    const newPassword = (document.getElementById('force-new-password').value || '').trim();
    const confirmPassword = (document.getElementById('force-confirm-password').value || '').trim();

    if (newPassword.length < 6) {
        if (badge) { badge.style.display = 'flex'; badgeText.innerText = 'A nova senha precisa ter pelo menos 6 caracteres.'; }
        return;
    }
    if (newPassword !== confirmPassword) {
        if (badge) { badge.style.display = 'flex'; badgeText.innerText = 'As senhas não coincidem.'; }
        return;
    }

    submitBtn?.classList.add('is-loading');
    try {
        const res = await fetch('/api/change-password', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({ currentPassword: pendingLoginPassword, newPassword })
        });
        let data = {};
        try { data = await res.json(); } catch(e) {}

        if (res.ok && data.success) {
            pendingLoginPassword = null;
            document.getElementById('force-change-fields').style.display = 'none';
            document.getElementById('login-fields').style.display = 'flex';
            // Faz login de novo já com a senha nova para abrir a sessão normalmente
            document.getElementById('login-password').value = newPassword;
            await performLogin();
        } else {
            if (badge) { badge.style.display = 'flex'; badgeText.innerText = data.error || 'Erro ao trocar a senha.'; }
        }
    } catch(e) {
        if (badge) { badge.style.display = 'flex'; badgeText.innerText = 'Falha de conexão com o servidor.'; }
    } finally {
        submitBtn?.classList.remove('is-loading');
    }
}

let seenNotifications = new Map(); // id -> versão (created_at|count)
let unreadNotifications = 0;
let isFirstLoad = true;

function startNotificationPolling() {
    // Busca inicial rápida, depois a cada 60s. Antes era 10s: sozinho respondia
    // por ~47% da cota diária de rows_read do D1 (avisos de login/lembrete não
    // precisam de latência baixa).
    if (isFirstLoad) {
        fetchNotifications(true);
    } else {
        fetchNotifications(false);
    }

    if (window.notifPollInterval) clearInterval(window.notifPollInterval);
    window.notifPollInterval = setInterval(() => {
        fetchNotifications(false);
    }, 60000);
}

async function logout() {
    localStorage.removeItem('crm_user');
    try {
        await fetch('/api/logout', { method: 'POST' });
    } catch (e) {}
    location.reload();
}

// Notificação "lead respondeu": uma por lead, atualizada a cada mensagem nova.
function buildReplyNotifItem(n, timeStr) {
    let x = {};
    try { x = JSON.parse(n.extra || '{}') || {}; } catch (e) {}
    const nome = x.nome || 'Lead';
    const count = Number(n.count) || 1;
    const avatar = typeof renderAvatarHTML === 'function'
        ? renderAvatarHTML(nome, null, null, 32)
        : `<span class="notif-icon notif-icon--lead"><i class="fa-solid fa-comment"></i></span>`;
    const dono = x.responsavel
        ? `<span class="notif-reply-owner"><i class="fa-solid fa-user"></i> ${escapeHtml(x.responsavel)}</span>`
        : `<span class="notif-reply-owner notif-reply-owner--none"><i class="fa-solid fa-user-slash"></i> Sem responsável</span>`;

    const item = document.createElement('div');
    item.className = 'notif-item notif-item--reply notif-item--click';
    item.setAttribute('role', 'button');
    item.tabIndex = 0;
    item.dataset.phone = n.action_phone || '';
    item.innerHTML = `
        <div class="notif-reply-avatar">${avatar}</div>
        <div class="notif-body">
            <div class="notif-reply-head">
                <span class="notif-reply-name">${escapeHtml(nome)}</span>
                ${count > 1 ? `<span class="notif-reply-count" title="${count} mensagens novas">${count > 99 ? '99+' : count}</span>` : ''}
                <span class="notif-time">${timeStr}</span>
            </div>
            <p class="notif-text notif-reply-preview">${escapeHtml(x.preview || '')}</p>
            ${dono}
        </div>`;
    const go = () => { item.remove(); notifAplicarFiltro(); notifOpenChat(n.action_phone); };
    item.addEventListener('click', go);
    item.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    return item;
}

// Abriu a conversa por outro caminho (lista do chat, Kanban...): o servidor já
// apaga a notificação no mark-read; aqui só tira da tela sem esperar o poll.
function dismissReplyNotif(phone) {
    if (!phone || typeof isSamePhone !== 'function') return;
    document.querySelectorAll('#notifications-list .notif-item--reply').forEach(el => {
        if (el.dataset.phone && isSamePhone(el.dataset.phone, phone)) el.remove();
    });
    notifAplicarFiltro();
}

async function fetchNotifications() {
    try {
        const res = await fetch('/api/notifications');
        const data = await res.json();
        const listContainer = document.getElementById('notifications-list');

        // Os mais novos vêm primeiro (DESC no backend), vamos reverter pra mostrar em ordem pro user
        data.reverse().forEach(n => {
            // Versão: a notificação agrupada de resposta mantém o id e muda
            // horário/contador — versão nova = redesenha e sobe pro topo.
            const versao = `${n.created_at}|${n.count || 1}`;
            if (seenNotifications.get(n.id) !== versao) {
                seenNotifications.set(n.id, versao);
                if (listContainer) {
                    const antigo = listContainer.querySelector(`[data-notif-id="${CSS.escape(String(n.id))}"]`);
                    if (antigo) antigo.remove();
                }

                // Remove o placeholder se existir
                if (listContainer && listContainer.innerHTML.includes('Nenhuma notificação')) {
                    listContainer.innerHTML = '';
                }

                // Adiciona na lista do menu
                if (listContainer && n.kind === 'reply') {
                    let timeStr = '';
                    const ms = (typeof parseD1TimestampMs === 'function') ? parseD1TimestampMs(n.created_at) : NaN;
                    if (ms) timeStr = new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
                    const item = buildReplyNotifItem(n, timeStr);
                    item.dataset.notifId = String(n.id);
                    item.dataset.cat = notifCategoria(n);
                    listContainer.prepend(item);
                } else if (listContainer) {
                    // created_at vem em UTC do D1 (CURRENT_TIMESTAMP) — precisa converter
                    // pro fuso do navegador, não só recortar a string (senão fica 3h adiantado).
                    let timeStr = '';
                    if (n.created_at) {
                        const ms = (typeof parseD1TimestampMs === 'function') ? parseD1TimestampMs(n.created_at) : NaN;
                        timeStr = ms ? new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
                    }
                    
                    // Tipo da notificação (só pra cor/ícone) — inferido da mensagem.
                    let ntype = 'success';
                    if (/^\s*💰/.test(n.message) || /\boportunidade\b/i.test(n.message)) ntype = 'opp';
                    else if (/novo lead/i.test(n.message)) ntype = 'lead';
                    else if (/qualificad|\bIA\b/i.test(n.message)) ntype = 'ai';
                    else if (/entrou no sistema|saiu do sistema|entrou na conversa/i.test(n.message)) ntype = 'user';

                    // O ícone tipado já comunica o status — tira emoji/traço do começo da frase.
                    let cleanMsg = n.message;
                    try { cleanMsg = n.message.replace(/^[^\p{L}\p{N}("']+/u, '').trim() || n.message; } catch (e) {}

                    const typeIcon = ntype === 'opp' ? 'fa-sack-dollar'
                        : ntype === 'ai' ? 'fa-robot'
                        : ntype === 'lead' ? 'fa-user-plus'
                        : ntype === 'user' ? 'fa-right-to-bracket'
                        : 'fa-check';

                    const iconHTML = n.avatar_url
                        ? `<img class="notif-avatar" src="${n.avatar_url}" alt="">`
                        : `<span class="notif-icon notif-icon--${ntype}"><i class="fa-solid ${typeIcon}"></i></span>`;

                    const item = document.createElement('div');
                    item.className = 'notif-item';
                    const isHandoff = !!n.action_phone;
                    if (isHandoff) {
                        item.classList.add('notif-item--priority', 'notif-item--click');
                        item.setAttribute('role', 'button');
                        item.tabIndex = 0;
                        const go = () => { notifMarcarAberta(item, n.id); notifOpenChat(n.action_phone); };
                        item.addEventListener('click', go);
                        item.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
                    }
                    item.innerHTML = `${iconHTML}<div class="notif-body"><span class="notif-time">${timeStr}</span><p class="notif-text">${escapeHtml(cleanMsg)}</p>${isHandoff ? '<span class="notif-cta">Abrir conversa →</span>' : ''}</div>`;
                    item.dataset.notifId = String(n.id);
                    item.dataset.cat = notifCategoria(n);
                    if (isHandoff && /^Follow-up da Nati para /.test(cleanMsg)) item.classList.add('notif-item--rascunho');
                    const abertaEm = isHandoff && notifAbertasLer()[String(n.id)];
                    if (abertaEm) notifPintarAberta(item, abertaEm);
                    listContainer.prepend(item);

                    if (!isFirstLoad && isHandoff) playQualifiedChime();
                }

                if (!isFirstLoad) {
                    unreadNotifications++;
                    const badge = document.getElementById('nav-notification-badge');
                    if (badge) {
                        badge.innerText = unreadNotifications > 999 ? '999+' : unreadNotifications;
                        badge.style.display = 'flex';
                        badge.classList.remove('badge-popping');
                        void badge.offsetWidth;
                        badge.classList.add('badge-popping');
                        badge.addEventListener('animationend', () => badge.classList.remove('badge-popping'), { once: true });
                    }
                }
            }
        });
        // Notificação de resposta que sumiu do servidor (alguém abriu a conversa):
        // tira da lista aqui também.
        if (listContainer) {
            const vivas = new Set(data.map(n => String(n.id)));
            listContainer.querySelectorAll('.notif-item--reply, .notif-item--rascunho').forEach(el => {
                if (!vivas.has(el.dataset.notifId)) {
                    seenNotifications.delete(el.dataset.notifId);
                    el.remove();
                }
            });
        }
        isFirstLoad = false;
        notifAplicarFiltro();
    } catch(e) {}
}

// === FILTRO DAS NOTIFICAÇÕES (abas do sino) ===
// A categoria vem de notif-filtro.js; aqui só esconde/mostra e conta.
// A aba escolhida fica guardada neste navegador.
const NOTIF_FILTRO_KEY = 'crm_notif_filtro_v1';
function notifCategoria(n) {
    return (typeof window.categoriaNotif === 'function') ? window.categoriaNotif(n) : 'geral';
}
function notifFiltroAtual() {
    try { return localStorage.getItem(NOTIF_FILTRO_KEY) || 'geral'; } catch (e) { return 'geral'; }
}
function notifFiltrar(cat) {
    try { localStorage.setItem(NOTIF_FILTRO_KEY, cat); } catch (e) {}
    notifAplicarFiltro();
}
function notifAplicarFiltro() {
    const lista = document.getElementById('notifications-list');
    if (!lista) return;
    const atual = notifFiltroAtual();
    const itens = lista.querySelectorAll('.notif-item');
    const contagem = { geral: itens.length, esperando: 0, pronto: 0, acao: 0 };
    let visiveis = 0;
    itens.forEach(el => {
        const cat = el.dataset.cat || 'geral';
        if (cat in contagem && cat !== 'geral') contagem[cat]++;
        const mostra = atual === 'geral' || cat === atual;
        el.classList.toggle('notif-item--oculta', !mostra);
        if (mostra) visiveis++;
    });
    document.querySelectorAll('#notif-filtros .notif-filtro').forEach(b => {
        const ativo = b.dataset.cat === atual;
        b.classList.toggle('is-active', ativo);
        b.setAttribute('aria-selected', ativo ? 'true' : 'false');
        const c = b.querySelector('.notif-filtro-n');
        const n = contagem[b.dataset.cat] || 0;
        if (c) { c.textContent = n > 99 ? '99+' : String(n); c.style.display = n ? '' : 'none'; }
    });
    let vazio = document.getElementById('notif-filtro-vazio');
    if (!vazio) {
        vazio = document.createElement('div');
        vazio.id = 'notif-filtro-vazio';
        vazio.className = 'notif-empty';
        vazio.textContent = 'Nada nesta aba por enquanto.';
        lista.after(vazio);
    }
    vazio.style.display = (itens.length && !visiveis) ? '' : 'none';
}

// Clique numa notificação de handoff → abre a conversa daquele lead.
// Notificação que a pessoa já clicou: fica apagada com "Aberta às HH:MM".
// Guardado neste navegador (cada atendente vê o que ela mesma abriu).
const NOTIF_ABERTAS_KEY = 'crm_notif_abertas_v1';
function notifAbertasLer() {
    try {
        const o = JSON.parse(localStorage.getItem(NOTIF_ABERTAS_KEY) || '{}');
        return (o && typeof o === 'object') ? o : {};
    } catch (e) { return {}; }
}
function notifMarcarAberta(item, id) {
    const agora = Date.now();
    const o = notifAbertasLer();
    o[String(id)] = agora;
    const limite = agora - 30 * 864e5;
    for (const k of Object.keys(o)) if (!(o[k] > limite)) delete o[k];
    try { localStorage.setItem(NOTIF_ABERTAS_KEY, JSON.stringify(o)); } catch (e) {}
    notifPintarAberta(item, agora);
}
function notifPintarAberta(item, ms) {
    if (!item) return;
    item.classList.add('notif-item--aberta');
    const cta = item.querySelector('.notif-cta');
    if (cta) {
        const h = new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        const hoje = new Date(ms).toDateString() === new Date().toDateString();
        cta.innerHTML = `<i class="fa-solid fa-check-double"></i> Aberta ${hoje ? 'às ' + h : 'em ' + new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}`;
    }
}

function notifOpenChat(phone) {
    if (!phone) return;
    try {
        const menu = document.getElementById('notifications-dropdown');
        if (menu) menu.style.display = 'none';
        if (typeof switchTab === 'function') switchTab('chat');
        let name = 'Lead';
        try {
            const c = (typeof allChatsList !== 'undefined' && Array.isArray(allChatsList))
                ? allChatsList.find(x => typeof isSamePhone === 'function' && isSamePhone(x.phone, phone))
                : null;
            if (c && c.nome) name = c.nome;
        } catch (e) {}
        if (typeof openChat === 'function') openChat(phone, name);
    } catch (e) { console.error('notifOpenChat', e); }
}

// Toque distinto quando um lead é qualificado pela IA (só nesse tipo).
function playQualifiedChime() {
    try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        const ctx = new AC();
        const now = ctx.currentTime;
        [880, 1174.66].forEach((f, i) => {
            const o = ctx.createOscillator(), g = ctx.createGain();
            o.type = 'sine'; o.frequency.value = f;
            const t0 = now + i * 0.15;
            g.gain.setValueAtTime(0.0001, t0);
            g.gain.exponentialRampToValueAtTime(0.14, t0 + 0.02);
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.34);
            o.connect(g); g.connect(ctx.destination);
            o.start(t0); o.stop(t0 + 0.36);
        });
        setTimeout(() => { try { ctx.close(); } catch (e) {} }, 900);
    } catch (e) {}
}

function toggleNotificationsMenu(event) {
    const menu = document.getElementById('notifications-dropdown');
    if (!menu) return;

    const opening = menu.style.display === 'none' || !menu.style.display;
    if (opening) {
        // Vira filho direto do <body> na primeira vez que abre — assim nunca mais
        // fica preso/coberto por causa de overflow ou z-index de algum ancestral
        // (já rodamos nisso mais de uma vez com o menu dentro da sidebar/topbar).
        if (menu.parentElement !== document.body) {
            document.body.appendChild(menu);
        }

        const btn = event && event.currentTarget ? event.currentTarget.closest('button, .dropdown') : document.querySelector('.sb-icon-btn[title="Notificações"]');
        const anchorEl = btn || document.querySelector('.sb-icon-btn[title="Notificações"]');
        const anchor = anchorEl ? anchorEl.getBoundingClientRect() : { left: 20, right: 60, bottom: 60 };

        // Cresce pra direita a partir do sino (não pra esquerda — senão, com o sino
        // perto da sidebar, o painel de 320px voltava a cobrir a própria sidebar).
        // Com limites pra nunca estourar nenhuma borda da tela.
        const panelWidth = 340;
        const margin = 12;
        let left = anchor.left;
        if (left + panelWidth > window.innerWidth - margin) {
            left = window.innerWidth - panelWidth - margin;
        }
        if (left < margin) left = margin;

        menu.style.position = 'fixed';
        menu.style.left = Math.round(left) + 'px';
        menu.style.right = 'auto';
        menu.style.top = Math.round(anchor.bottom + 10) + 'px';
        menu.style.bottom = 'auto';
        menu.style.transform = 'none';
        menu.style.zIndex = '99999';
        menu.style.display = 'block';
    } else {
        menu.style.display = 'none';
    }
}

// Fecha o painel de notificações ao clicar fora dele (ou apertar Esc).
document.addEventListener('click', (e) => {
    const menu = document.getElementById('notifications-dropdown');
    if (!menu || menu.style.display === 'none' || !menu.style.display) return;
    if (menu.contains(e.target)) return;
    // O próprio sino já abre/fecha pelo toggle — não interferir.
    if (e.target.closest('.sb-icon-btn[title="Notificações"]')) return;
    menu.style.display = 'none';
});

document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const menu = document.getElementById('notifications-dropdown');
    if (menu && menu.style.display && menu.style.display !== 'none') {
        menu.style.display = 'none';
    }
});

function clearNotificationsBadge() {
    unreadNotifications = 0;
    const badge = document.getElementById('nav-notification-badge');
    if (badge) {
        badge.innerText = '0';
        badge.style.display = 'none';
    }
}

async function clearAllNotifications() {
    try {
        await fetch('/api/clear-notif', { method: 'POST' });
        const listContainer = document.getElementById('notifications-list');
        if (listContainer) {
            listContainer.innerHTML = '<div class="notif-empty">Nenhuma notificação ainda.</div>';
        }
        seenNotifications.clear();
        clearNotificationsBadge();
        notifAplicarFiltro();
    } catch(e) {}
}

// ============================================
// MODAIS CUSTOMIZADOS (ALERTS E CONFIRMS)
// ============================================

window.customAlert = function(message, title = 'Aviso') {
    return new Promise(resolve => {
        const overlay = document.createElement('div');
        overlay.className = 'custom-modal-overlay';
        overlay.innerHTML = `
            <div class="custom-modal-box">
                <div class="custom-modal-title"><i class="fa-solid fa-circle-exclamation" style="color: var(--accent-warning);"></i> ${title}</div>
                <div class="custom-modal-message">${message}</div>
                <div class="custom-modal-actions">
                    <button class="btn-primary" id="cm-ok-btn">OK</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
        document.getElementById('cm-ok-btn').addEventListener('click', () => {
            overlay.remove();
            resolve();
        });
    });
};

window.customConfirm = function(message, title = 'Confirmação') {
    return new Promise(resolve => {
        const overlay = document.createElement('div');
        overlay.className = 'custom-modal-overlay';
        overlay.innerHTML = `
            <div class="custom-modal-box">
                <div class="custom-modal-title"><i class="fa-solid fa-circle-question" style="color: var(--accent-info);"></i> ${title}</div>
                <div class="custom-modal-message">${message}</div>
                <div class="custom-modal-actions">
                    <button class="btn-secondary" id="cm-cancel-btn">Cancelar</button>
                    <button class="btn-primary" id="cm-confirm-btn" style="background: var(--accent-danger); border-color: var(--accent-danger);">Confirmar</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
        document.getElementById('cm-confirm-btn').addEventListener('click', () => {
            overlay.remove();
            resolve(true);
        });
        document.getElementById('cm-cancel-btn').addEventListener('click', () => {
            overlay.remove();
            resolve(false);
        });
    });
};

// Substitui o window.prompt() nativo (que não tem a identidade do site).
// Resolve com a string digitada, ou null se o usuário cancelar.
window.customPrompt = function(message, defaultValue = '', title = 'Digite') {
    return new Promise(resolve => {
        const overlay = document.createElement('div');
        overlay.className = 'custom-modal-overlay';
        overlay.innerHTML = `
            <div class="custom-modal-box">
                <div class="custom-modal-title"><i class="fa-solid fa-pen" style="color: var(--accent-primary);"></i> ${escapeHtml(title)}</div>
                <div class="custom-modal-message">${escapeHtml(message)}</div>
                <input type="text" class="custom-modal-input" id="cm-prompt-input">
                <div class="custom-modal-actions">
                    <button class="btn-secondary" id="cm-prompt-cancel">Cancelar</button>
                    <button class="btn-primary" id="cm-prompt-ok">OK</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
        const input = document.getElementById('cm-prompt-input');
        input.value = defaultValue == null ? '' : String(defaultValue);
        const done = (val) => { overlay.remove(); document.removeEventListener('keydown', onKey, true); resolve(val); };
        const onKey = (e) => {
            if (e.key === 'Enter') { e.preventDefault(); done(input.value); }
            else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); }
        };
        document.addEventListener('keydown', onKey, true);
        document.getElementById('cm-prompt-ok').addEventListener('click', () => done(input.value));
        document.getElementById('cm-prompt-cancel').addEventListener('click', () => done(null));
        setTimeout(() => { input.focus(); input.select(); }, 30);
    });
};

const airDatepickerLocalePt = {
    days: ['Domingo','Segunda-feira','Terça-feira','Quarta-feira','Quinta-feira','Sexta-feira','Sábado'],
    daysShort: ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'],
    daysMin: ['Do','Se','Te','Qu','Qu','Se','Sa'],
    months: ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'],
    monthsShort: ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'],
    today: 'Hoje', clear: 'Limpar', dateFormat: 'dd/MM/yyyy', timeFormat: 'HH:mm', firstDay: 0
};

const initAirDatepicker = () => {
    if (typeof AirDatepicker === "undefined") return;
    document.querySelectorAll('input[type=date]').forEach(input => {
        if (input._adpInstance) return;
        input._adpInstance = new AirDatepicker(input, {
            locale: airDatepickerLocalePt,
            dateFormat: 'yyyy-MM-dd',
            autoClose: true,
            onSelect({ formattedDate, datepicker }) {
                const onChangeAttr = datepicker.$el.getAttribute('onchange');
                if (onChangeAttr) {
                    const executableStr = onChangeAttr.replace(/this\.value/g, "'" + formattedDate + "'");
                    try { eval(executableStr); } catch(e) { console.error('AirDatepicker onchange error:', e); }
                } else {
                    datepicker.$el.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }
        });
        // Prevent browser's native date picker from opening alongside Air Datepicker
        input.type = 'text';
        input.readOnly = true;
    });
};
window._initAirDatepicker = initAirDatepicker;
if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initAirDatepicker);
} else {
    initAirDatepicker();
}

// Fecha qualquer Air Datepicker aberto (usado ao clicar fora e ao trocar de aba)
window.closeAllAirDatepickers = () => {
    document.querySelectorAll('input').forEach(inp => {
        if (inp._adpInstance && inp._adpInstance.visible) inp._adpInstance.hide();
    });
};

// Clicar fora do calendário (ou do botão que o abre) fecha o datepicker.
// O Air Datepicker não fecha sozinho quando é aberto via .show() programático.
document.addEventListener('mousedown', (e) => {
    if (e.target.closest('.air-datepicker')) return;
    if (e.target.closest('[data-adp-trigger]')) return;
    window.closeAllAirDatepickers();
}, true);

// === DASHBOARD PRESET / DATE-RANGE HELPERS ===
let dashCustomRange = null; // { start: Date, end: Date } or null
let dashActivePeriod = 'mes'; // 'mes' | 'trimestre' | 'ano' | 'tudo' | 'custom'
let dashFpInstance = null;

function setDashPreset(btn, preset) {
    dashCustomRange = null;
    dashActivePeriod = preset;

    // Reset custom input
    const input = document.getElementById('dash-daterange');
    const clearBtn = document.getElementById('dash-daterange-clear');
    if (input) { input.value = ''; input.placeholder = 'Período personalizado'; }
    if (clearBtn) clearBtn.style.display = 'none';
    if (dashFpInstance) dashFpInstance.clear();

    // Highlight active preset
    document.querySelectorAll('.dash-preset-btn').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');

    renderDashboard();
}

function openDashDatepicker(inputEl) {
    if (dashFpInstance) { dashFpInstance.show(); return; }
    dashFpInstance = new AirDatepicker(inputEl, {
        locale: airDatepickerLocalePt,
        dateFormat: 'dd/MM/yyyy',
        range: true,
        multipleDatesSeparator: ' – ',
        onSelect({ date }) {
            if (Array.isArray(date) && date.length === 2) {
                dashCustomRange = { start: date[0], end: date[1] };
                dashActivePeriod = 'custom';
                document.querySelectorAll('.dash-preset-btn').forEach(b => b.classList.remove('active'));
                const clearBtn = document.getElementById('dash-daterange-clear');
                if (clearBtn) clearBtn.style.display = '';
                renderDashboard();
            }
        }
    });
    dashFpInstance.show();
}

function clearDashCustomRange() {
    dashCustomRange = null;
    dashActivePeriod = 'mes';
    if (dashFpInstance) dashFpInstance.clear();
    const input = document.getElementById('dash-daterange');
    const clearBtn = document.getElementById('dash-daterange-clear');
    if (input) { input.value = ''; input.placeholder = 'Período personalizado'; }
    if (clearBtn) clearBtn.style.display = 'none';

    // Re-activate Mês button
    const mesBtn = document.querySelector('.dash-preset-btn[data-preset="mes"]');
    if (mesBtn) {
        document.querySelectorAll('.dash-preset-btn').forEach(b => b.classList.remove('active'));
        mesBtn.classList.add('active');
    }
    renderDashboard();
}

// === DASHBOARD RESPONSE METRICS ===
let dashboardResponseMetrics = {};

async function loadDashboardResponseMetrics() {
    try {
        const res = await fetch('/api/whatsapp/response-metrics');
        const json = await res.json();
        dashboardResponseMetrics = json.success && json.data ? json.data : {};
    } catch (e) {
        dashboardResponseMetrics = {};
    }
}

// === RECOMPRA (agenda do Amigo) ===
// Atendimentos realizados nos últimos 12 meses, por paciente (ver /api/dashboard/recompra).
// A primeira carga demora (o servidor lê 12 meses do Amigo), então não segura o
// painel: carrega em segundo plano e redesenha quando chega.
let dashboardRecompra = null;
let dashboardRecompraCarregando = false;
function loadDashboardRecompra() {
    if (dashboardRecompraCarregando) return;
    dashboardRecompraCarregando = true;
    fetch('/api/dashboard/recompra')
        .then(r => r.ok ? r.json() : null)
        .then(json => {
            if (!json || !json.success || !json.data) return;
            const d = json.data;
            // Índice por telefone canônico: o mesmo celular pode ter 2 cadastros no Amigo.
            const porTel = new Map();
            (d.pacientes || []).forEach(p => {
                const k = p.t && typeof canonicalPhoneBR === 'function' ? canonicalPhoneBR(p.t) : '';
                if (!k) return;
                if (!porTel.has(k)) porTel.set(k, []);
                porTel.get(k).push(...p.v);
            });
            const naoCompra = new Set((d.procs || []).map((n, i) => /retorno/i.test(n) ? i : -1).filter(i => i >= 0));
            dashboardRecompra = { ...d, porTel, naoCompra };
            if (document.getElementById('view-dashboard')?.style.display !== 'none') {
                window._dashSilentRender = true;
                try { renderDashboard(); } finally { window._dashSilentRender = false; }
            }
        })
        .catch(() => {})
        .finally(() => { dashboardRecompraCarregando = false; });
}

// Resumo de visitas a partir de uma data. v = [["AAAA-MM-DD", idxProcedimento], ...].
// visitas: dias diferentes atendidos. recomprou: num dia POSTERIOR ao primeiro,
// fez um procedimento que não fez no primeiro dia (dois procedimentos no mesmo
// dia não é recompra; voltar pra sessão do mesmo protocolo também não; e
// "Retorno ..." é acompanhamento, não compra). naoCompra = índices dos retornos.
function recompraResumo(v, desdeYmd, naoCompra) {
    const porDia = new Map();
    for (const [dia, proc] of v) {
        if (desdeYmd && dia < desdeYmd) continue;
        if (!porDia.has(dia)) porDia.set(dia, new Set());
        porDia.get(dia).add(proc);
    }
    const dias = [...porDia.keys()].sort();
    let recomprou = false;
    if (dias.length >= 2) {
        const primeiros = porDia.get(dias[0]);
        recomprou = dias.slice(1).some(d => [...porDia.get(d)].some(p => !primeiros.has(p) && !(naoCompra && naoCompra.has(p))));
    }
    return { visitas: dias.length, recomprou };
}

function formatResponseTime(minutes) {
    if (!Number.isFinite(minutes)) return '--';
    if (minutes < 60) return `${Math.max(1, Math.round(minutes))} min`;
    const hours = minutes / 60;
    if (hours < 24) return `${hours.toFixed(1).replace('.', ',')} h`;
    return `${(hours / 24).toFixed(1).replace('.', ',')} d`;
}

const DASH_LAYOUT_STORAGE_KEY = 'crm-dashboard-layout-v3';
// Layout "padrão" definido pelo usuário — quando existe, "Restaurar" volta pra
// ele em vez do arranjo original de fábrica (dataset.originalIndex).
const DASH_LAYOUT_DEFAULT_KEY = 'crm-dashboard-layout-default-v3';
let dashboardCustomizerActive = false;
let dashboardResizing = null;
const DASHBOARD_GRID_ROW_HEIGHT = 80;
// Trilha bem fina de propósito: cada card ocupa um número inteiro de trilhas
// (arredondado pra cima), então a trilha maior = mais folga sobrando entre o
// fim do card e a próxima linha. Com 8px essa folga ficava visível (vertical
// maior que o gap horizontal); com 2px a folga máxima é imperceptível.
const DASHBOARD_LAYOUT_ROW_HEIGHT = 2;

function getDashboardGrid() {
    return document.querySelector('.dash-layout-canvas');
}

function getDashboardCards() {
    const grid = getDashboardGrid();
    return grid ? Array.from(grid.querySelectorAll('.dash-kpi-card, .dash-layout-card')) : [];
}

function getDashboardCardKey(card) {
    if (card.dataset.dashKey) return card.dataset.dashKey;
    const value = card.querySelector('[id^="dash-"]');
    return value ? value.id : null;
}

function getDefaultDashboardSpan(index, card) {
    const key = card ? getDashboardCardKey(card) : null;
    if (key === 'goal' || key === 'leads-chart' || key === 'ranking') return key === 'goal' ? 4 : 3;
    if (key === 'funnel-chart' || key === 'origin-chart') return 1;
    return [4, 5, 10].includes(index) ? 2 : 1;
}

function updateDashboardCardScale(card) {
    const span = Number(card.dataset.layoutSpan) || 1;
    const height = Number(card.dataset.layoutHeight) || card.getBoundingClientRect().height || DASHBOARD_GRID_ROW_HEIGHT;
    const heightUnits = Math.max(1, height / DASHBOARD_GRID_ROW_HEIGHT);
    const scale = Math.max(0.8, Math.min(1.8, (span + heightUnits) / 2));
    card.style.setProperty('--dash-number-scale', scale.toFixed(2));
    card.classList.toggle('dash-card-compact', heightUnits <= 1);
    card.classList.toggle('dash-card-square', span === 1 && heightUnits <= 1);
}

function readDashboardLayout(storageKey = DASH_LAYOUT_STORAGE_KEY) {
    try {
        const layout = JSON.parse(localStorage.getItem(storageKey));
        return layout && Array.isArray(layout.cards) ? layout : null;
    } catch (e) {
        return null;
    }
}

function captureCurrentDashboardLayout() {
    return {
        cards: getDashboardCards().map((card, index) => ({
            key: getDashboardCardKey(card),
            span: Number(card.dataset.layoutSpan) || getDefaultDashboardSpan(index, card),
            height: Number(card.dataset.layoutHeight) || null,
            hidden: card.dataset.hidden === 'true'
        })).filter(card => card.key)
    };
}

function saveDashboardLayout() {
    localStorage.setItem(DASH_LAYOUT_STORAGE_KEY, JSON.stringify(captureCurrentDashboardLayout()));
}

// Layout padrão do dashboard, compartilhado no servidor (crm_settings) — antes
// "Definir como Padrão" só gravava no localStorage de quem clicava, então cada
// atendente via um padrão diferente (ou nenhum). Guardado em cache aqui pra
// applyDashboardLayout()/resetDashboardLayout() não precisarem esperar rede
// toda vez que o dashboard é aberto.
let cachedServerDashboardDefault = null;

async function loadServerDashboardDefault() {
    try {
        const res = await fetch('/api/settings/dashboard-layout');
        const json = await res.json();
        cachedServerDashboardDefault = (json.layout && Array.isArray(json.layout.cards)) ? json.layout : null;
    } catch (e) {
        console.error('Erro ao buscar layout padrão do dashboard:', e);
        cachedServerDashboardDefault = null;
    }
}

// Grava o arranjo atual como o novo padrão pra TODO MUNDO (servidor) — "Restaurar"
// passa a voltar pra este estado em vez do arranjo original de fábrica, pra
// qualquer atendente que ainda não tenha personalizado o próprio dashboard.
async function setDashboardLayoutAsDefault() {
    const layout = captureCurrentDashboardLayout();
    localStorage.setItem(DASH_LAYOUT_DEFAULT_KEY, JSON.stringify(layout)); // cache local imediato
    try {
        const res = await fetch('/api/settings/dashboard-layout', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ layout })
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao salvar no servidor');
        cachedServerDashboardDefault = layout;
        await customAlert('Layout definido como padrão para todos os atendentes!', 'Padrão Salvo');
    } catch (e) {
        console.error('Erro ao salvar layout padrão no servidor:', e);
        await customAlert('O layout ficou salvo só neste navegador — não foi possível sincronizar com o servidor: ' + e.message, 'Aviso');
    }
}

function autoPackDashboardCards() {
    const cards = getDashboardCards();
    cards.forEach((card, index) => {
        const span = Math.max(1, Math.min(6, Number(card.dataset.layoutSpan) || getDefaultDashboardSpan(index, card)));
        card.dataset.layoutSpan = span;
        card.style.gridColumn = `span ${span}`;
        card.style.removeProperty('width');
        card.style.order = index + 1;
    });
    packDashboardMasonry();
    saveDashboardLayout();
}

// "Masonry" via grid-row: cada card ocupa exatamente quantas trilhas de
// DASHBOARD_LAYOUT_ROW_HEIGHT (8px) precisa pra sua altura real. Sem isso, uma
// linha do grid inteira fica com a altura do card MAIS alto dela (ex: o
// gráfico de pizza), e os cards baixos ao lado deixam um vão vazio embaixo —
// eles não esticam pra preencher porque o CSS Grid não sabe que aquele
// espaço "pertence" à próxima linha.
function packDashboardMasonry() {
    const grid = getDashboardGrid();
    if (!grid) return;
    // O row-gap do grid entra UMA VEZ entre cada trilha ocupada — pra um card que
    // atravessa N trilhas de 8px, a altura reservada é N*8 + (N-1)*gap, não N*8.
    // Ignorar o gap nessa conta inflava o span (ex: card de 260px virava ~33
    // trilhas em vez de ~15), reservando um espaço muito maior que o card real
    // e deixando um vão vazio enorme até a próxima linha.
    const rowGap = parseFloat(getComputedStyle(grid).rowGap) || 0;
    const trackHeight = DASHBOARD_LAYOUT_ROW_HEIGHT;
    const spanFor = (height) => Math.max(1, Math.ceil((height + rowGap) / (trackHeight + rowGap)));

    const cards = getDashboardCards().filter(card => card.style.display !== 'none');

    // Cards de KPI que ninguém redimensionou manualmente devem todos ficar com a
    // MESMA altura de trilha — senão uma diferença de 1-2px entre números/textos
    // (ex: "0" vs "2") já é o bastante pra dois cards "iguais" caírem em linhas
    // diferentes, quebrando o alinhamento (desnível visual). Cards de
    // gráfico/lista (.dash-layout-card) continuam com altura própria, já que
    // aqueles são propositalmente diferentes uns dos outros.
    const autoKpiCards = cards.filter(card =>
        card.classList.contains('dash-kpi-card') && !(Number(card.dataset.layoutHeight) > 0)
    );
    let sharedKpiSpan = 1;
    autoKpiCards.forEach(card => {
        sharedKpiSpan = Math.max(sharedKpiSpan, spanFor(card.getBoundingClientRect().height));
    });

    cards.forEach(card => {
        const height = card.getBoundingClientRect().height;
        if (!height) return;
        const span = autoKpiCards.includes(card) ? sharedKpiSpan : spanFor(height);
        card.style.gridRow = `span ${span}`;
    });
}

// layoutData opcional: quando passado, aplica esse arranjo específico (usado
// pelo "Cancelar" pra voltar ao estado de antes de abrir o modo de edição) em
// vez de ler do localStorage.
function applyDashboardLayout(layoutData) {
    const grid = getDashboardGrid();
    if (!grid) return;

    // Se essa é a primeira visita nesse navegador (sem layout individual salvo
    // ainda), cai pro padrão definido pelo admin no servidor — compartilhado por
    // todo mundo — em vez do arranjo de fábrica. O DASH_LAYOUT_DEFAULT_KEY local
    // só entra como último fallback, se o servidor não respondeu.
    const saved = layoutData || readDashboardLayout() || cachedServerDashboardDefault || readDashboardLayout(DASH_LAYOUT_DEFAULT_KEY);
    const cards = getDashboardCards();
    if (saved) {
        const cardMap = new Map(cards.map(card => [getDashboardCardKey(card), card]));
        saved.cards.forEach(item => {
            const card = cardMap.get(item.key);
            if (card) {
                card.dataset.layoutSpan = Math.max(1, Math.min(6, Number(item.span) || 1));
                if (Number(item.height) > 0) card.dataset.layoutHeight = Number(item.height);
                delete card.dataset.layoutWidth;
                card.dataset.hidden = item.hidden ? 'true' : 'false';
                grid.appendChild(card);
            }
        });
    }

    getDashboardCards().forEach((card, index) => {
        const span = Number(card.dataset.layoutSpan) || getDefaultDashboardSpan(index, card);
        card.dataset.layoutSpan = span;
        card.style.gridColumn = `span ${span}`;
        card.style.order = index + 1;
        if (Number(card.dataset.layoutHeight) > 0) {
            card.style.minHeight = '0';
            card.style.height = `${card.dataset.layoutHeight}px`;
        }
        card.style.removeProperty('width');
        // Card oculto some de verdade fora do modo de edição — no modo de edição,
        // renderDashboardCardTools/toggleDashboardCustomizer o mantêm visível (esmaecido)
        // pra dar pra reativar.
        card.classList.toggle('dash-card-hidden', card.dataset.hidden === 'true');
        if (card.dataset.hidden === 'true' && !dashboardCustomizerActive) {
            card.style.display = 'none';
        }
        updateDashboardCardScale(card);
    });
    packDashboardMasonry();
}

function renderDashboardCardTools() {
    getDashboardCards().forEach(card => {
        // Recria do zero em vez de "inserir só se não existir" — depois de um
        // arraste, o card às vezes ficava com os controles presentes no DOM mas
        // sem aparecer (algum resíduo de estilo do position:fixed durante o
        // drag). Remover e recriar elimina qualquer estado inconsistente.
        card.querySelectorAll(':scope > .dash-card-tools, :scope > .dash-card-resize-handle').forEach(el => el.remove());
        const isHidden = card.dataset.hidden === 'true';
        card.insertAdjacentHTML('afterbegin', `
            <div class="dash-card-tools" role="group" aria-label="Controles do card">
                <span class="dash-card-drag" title="Arraste para reordenar" aria-hidden="true"><i class="fa-solid fa-grip-vertical"></i></span>
                <button type="button" class="dash-card-move dash-card-move-up" onclick="moveDashboardCard(this, -1)" title="Mover card para trás" aria-label="Mover card para trás"><i class="fa-solid fa-arrow-left"></i></button>
                <button type="button" class="dash-card-move dash-card-move-down" onclick="moveDashboardCard(this, 1)" title="Mover card para frente" aria-label="Mover card para frente"><i class="fa-solid fa-arrow-right"></i></button>
                <button type="button" class="dash-card-move dash-card-narrower" onclick="resizeDashboardCard(this, -1)" title="Estreitar card" aria-label="Estreitar card"><i class="fa-solid fa-compress"></i></button>
                <button type="button" class="dash-card-move dash-card-wider" onclick="resizeDashboardCard(this, 1)" title="Alargar card" aria-label="Alargar card"><i class="fa-solid fa-expand"></i></button>
                <button type="button" class="dash-card-visibility" onclick="toggleDashboardCardVisibility(this)" title="${isHidden ? 'Card oculto — clique para mostrar' : 'Ocultar este card'}"><i class="fa-solid ${isHidden ? 'fa-eye-slash' : 'fa-eye'}"></i></button>
            </div>
            <span class="dash-card-resize-handle dash-card-resize-right" data-dash-resize-edge="right" title="Arraste para redimensionar na horizontal"></span>
            <span class="dash-card-resize-handle dash-card-resize-bottom" data-dash-resize-edge="bottom" title="Arraste para redimensionar na vertical"></span>
            <span class="dash-card-resize-handle dash-card-resize-corner" data-dash-resize-edge="corner" title="Arraste para redimensionar"></span>
        `);
    });
}

// Reordenar via Pointer Events (mousedown+move+up), igual ao redimensionamento logo
// abaixo — o drag-and-drop nativo do HTML5 (dragstart/dragover/drop) parava de
// disparar de forma inconsistente entre navegadores/cliques, então trocamos pelo
// mesmo mecanismo que já funciona de forma confiável pro resize.
let dashboardPointerDrag = null;

// Versão simples de propósito: o card NÃO sai do fluxo do grid nem segue o
// cursor "voando" (position:fixed) — ele só ganha destaque visual (sombra/
// opacidade) e troca de lugar quando o cursor passa por cima de outro card.
// A versão "voando" causava um bug onde os controles (arrastar/esconder) do
// próprio card ficavam invisíveis durante e depois do arraste; essa versão
// mais simples não mexe em position/left/top/width/z-index do card, então não
// tem como esse estado ficar "preso".
function startDashboardPointerDrag(event, handle) {
    if (!dashboardCustomizerActive) return;
    const card = handle.closest('.dash-kpi-card, .dash-layout-card');
    if (!card) return;
    event.preventDefault();
    dashboardPointerDrag = { card };
    handle.setPointerCapture?.(event.pointerId);
    card.classList.add('dash-card-dragging');
}

function updateDashboardPointerDrag(event) {
    if (!dashboardPointerDrag) return;
    const { card } = dashboardPointerDrag;
    const under = document.elementFromPoint(event.clientX, event.clientY);
    const targetCard = under ? under.closest('.dash-kpi-card, .dash-layout-card') : null;

    // Marca visualmente o card que vai ser trocado de lugar — mesmo sem o card
    // "voar" atrás do cursor, dá pra ver exatamente onde ele vai cair antes de
    // soltar o botão.
    if (dashboardPointerDrag.dropTarget && dashboardPointerDrag.dropTarget !== targetCard) {
        dashboardPointerDrag.dropTarget.classList.remove('dash-card-drop-target');
    }
    if (targetCard && targetCard !== card) {
        targetCard.classList.add('dash-card-drop-target');
        dashboardPointerDrag.dropTarget = targetCard;
    } else {
        dashboardPointerDrag.dropTarget = null;
    }

    if (!targetCard || targetCard === card) return;
    const cards = getDashboardCards();
    const draggedIndex = cards.indexOf(card);
    const targetIndex = cards.indexOf(targetCard);
    if (draggedIndex === -1 || targetIndex === -1) return;
    if (draggedIndex < targetIndex) targetCard.after(card);
    else targetCard.before(card);
}

function finishDashboardPointerDrag() {
    if (!dashboardPointerDrag) return;
    const { card, dropTarget } = dashboardPointerDrag;
    card.classList.remove('dash-card-dragging');
    if (dropTarget) dropTarget.classList.remove('dash-card-drop-target');
    dashboardPointerDrag = null;
    getDashboardCards().forEach((item, index) => {
        item.style.order = index + 1;
    });
    autoPackDashboardCards();
    // Rede de segurança: garante que o card solto (e todos os outros) continuam
    // com o grip/olho — renderDashboardCardTools só insere o que estiver faltando.
    if (dashboardCustomizerActive) renderDashboardCardTools();
}

// Reorder por teclado — mesmo efeito do arraste, sem depender de ponteiro.
function moveDashboardCard(button, dir) {
    const card = button.closest('.dash-kpi-card, .dash-layout-card');
    if (!card) return;
    const cards = getDashboardCards();
    const i = cards.indexOf(card);
    const j = i + dir;
    if (i === -1 || j < 0 || j >= cards.length) return;
    if (dir < 0) cards[j].before(card); else cards[j].after(card);
    getDashboardCards().forEach((item, idx) => { item.style.order = idx + 1; });
    if (typeof autoPackDashboardCards === 'function') autoPackDashboardCards();
    packDashboardMasonry();
    renderDashboardCardTools();
    saveDashboardLayout();
    const again = card.querySelector(dir < 0 ? '.dash-card-move-up' : '.dash-card-move-down');
    if (again) again.focus();
}

// Alargar / estreitar por teclado — mesma lógica do resize por arraste.
function resizeDashboardCard(button, dir) {
    const card = button.closest('.dash-kpi-card, .dash-layout-card');
    const grid = getDashboardGrid();
    if (!card || !grid) return;
    const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length || 4;
    const cur = Math.max(1, Math.min(columns, Number(card.dataset.layoutSpan) || 1));
    const next = Math.max(1, Math.min(columns, cur + dir));
    if (next === cur) return;
    card.dataset.layoutSpan = next;
    card.style.gridColumn = `span ${next}`;
    card.style.removeProperty('width');
    if (typeof updateDashboardCardScale === 'function') updateDashboardCardScale(card);
    packDashboardMasonry();
    saveDashboardLayout();
    const again = card.querySelector(dir < 0 ? '.dash-card-narrower' : '.dash-card-wider');
    if (again) again.focus();
}

function toggleDashboardCardVisibility(button) {
    const card = button.closest('.dash-kpi-card, .dash-layout-card');
    if (!card) return;
    const nowHidden = card.dataset.hidden !== 'true';
    card.dataset.hidden = nowHidden ? 'true' : 'false';
    card.classList.toggle('dash-card-hidden', nowHidden);
    button.innerHTML = `<i class="fa-solid ${nowHidden ? 'fa-eye-slash' : 'fa-eye'}"></i>`;
    button.title = nowHidden ? 'Card oculto — clique para mostrar' : 'Ocultar este card';
    packDashboardMasonry();
    saveDashboardLayout();
}

function startDashboardResize(event, handle) {
    if (!dashboardCustomizerActive) return;
    const card = handle.closest('.dash-kpi-card, .dash-layout-card');
    const grid = getDashboardGrid();
    if (!card || !grid) return;
    event.preventDefault();
    event.stopPropagation();
    dashboardResizing = {
        card,
        grid,
        startX: event.clientX,
        startY: event.clientY,
        startSpan: Number(card.dataset.layoutSpan) || 1,
        startHeight: card.getBoundingClientRect().height,
        edge: handle.dataset.dashResizeEdge
    };
    handle.setPointerCapture?.(event.pointerId);
    document.body.classList.add('dash-is-resizing');
}

function updateDashboardResize(event) {
    if (!dashboardResizing) return;
    const { card, grid, startX, startY, startSpan, startHeight, edge } = dashboardResizing;
    const gridStyle = getComputedStyle(grid);
    const columns = gridStyle.gridTemplateColumns.split(' ').length || 4;
    const gap = parseFloat(gridStyle.columnGap) || 0;
    const gridWidth = grid.getBoundingClientRect().width;
    const columnWidth = (gridWidth - (gap * (columns - 1))) / columns;
    const spanWidth = columnWidth + gap;
    if (edge === 'right' || edge === 'corner') {
        const nextSpan = Math.max(1, Math.min(columns, Math.round(startSpan + (event.clientX - startX) / spanWidth)));
        card.dataset.layoutSpan = nextSpan;
        card.style.gridColumn = `span ${nextSpan}`;
        card.style.removeProperty('width');
        updateDashboardCardScale(card);
    }
    if (edge === 'bottom' || edge === 'corner') {
        const nextHeight = Math.max(DASHBOARD_GRID_ROW_HEIGHT, Math.round((startHeight + event.clientY - startY) / DASHBOARD_GRID_ROW_HEIGHT) * DASHBOARD_GRID_ROW_HEIGHT);
        card.dataset.layoutHeight = nextHeight;
        card.style.minHeight = '0';
        card.style.height = `${nextHeight}px`;
        updateDashboardCardScale(card);
    }
    packDashboardMasonry();
}

function finishDashboardResize() {
    if (!dashboardResizing) return;
    autoPackDashboardCards();
    dashboardResizing = null;
    document.body.classList.remove('dash-is-resizing');
    if (dashboardCustomizerActive) renderDashboardCardTools();
}

// Guarda como o layout estava antes de entrar no modo de edição — "Cancelar"
// (ou ESC) volta pra esse ponto, descartando qualquer arraste/redimensionamento
// feito durante essa sessão de edição.
let dashboardEditSessionSnapshot = null;

function toggleDashboardCustomizer() {
    const grid = getDashboardGrid();
    const button = document.getElementById('dash-customize-btn');
    if (!grid) return;

    dashboardCustomizerActive = !dashboardCustomizerActive;
    if (dashboardCustomizerActive) {
        dashboardEditSessionSnapshot = captureCurrentDashboardLayout();
    }
    renderDashboardCardTools();
    grid.classList.toggle('dash-layout-editing', dashboardCustomizerActive);
    // Cards ocultos ficam visíveis (esmaecidos) enquanto o modo de edição está
    // ativo, pra dar pra reativá-los — e voltam a sumir de verdade ao sair.
    getDashboardCards().forEach(card => {
        if (card.dataset.hidden === 'true') {
            card.style.display = dashboardCustomizerActive ? '' : 'none';
        }
    });
    if (button) {
        button.classList.toggle('active', dashboardCustomizerActive);
        button.innerHTML = dashboardCustomizerActive
            ? '<i class="fa-solid fa-check"></i> Concluir'
            : '<i class="fa-solid fa-sliders"></i> Personalizar';
    }
    if (dashboardCustomizerActive) {
        grid.classList.add('dash-layout-has-tools');
        if (!document.getElementById('dash-layout-cancel-btn')) {
            button.insertAdjacentHTML('afterend', '<button id="dash-layout-cancel-btn" class="btn-secondary" onclick="cancelDashboardCustomizer()" title="Sair sem salvar as mudanças desta sessão (Esc)"><i class="fa-solid fa-xmark"></i> Cancelar</button>');
        }
        const cancelBtn = document.getElementById('dash-layout-cancel-btn');
        if (!document.getElementById('dash-layout-reset-btn')) {
            cancelBtn.insertAdjacentHTML('afterend', '<button id="dash-layout-reset-btn" class="btn-secondary" onclick="resetDashboardLayout()" title="Restaurar layout padrão"><i class="fa-solid fa-rotate-left"></i> Restaurar</button>');
        }
        // Só admin pode definir o padrão global — o backend já recusa (403) quem
        // não for, mas escondendo o botão evita o clique inútil pra quem não pode.
        const isAdminUser = typeof loggedUser !== 'undefined' && loggedUser && (loggedUser.role === 'admin' || loggedUser.username === 'admin');
        if (isAdminUser && !document.getElementById('dash-layout-set-default-btn')) {
            const resetBtn = document.getElementById('dash-layout-reset-btn');
            resetBtn.insertAdjacentHTML('afterend', '<button id="dash-layout-set-default-btn" class="btn-secondary" onclick="setDashboardLayoutAsDefault()" title="Salvar o layout atual como padrão para todos os atendentes"><i class="fa-solid fa-floppy-disk"></i> Definir como Padrão</button>');
        }
    } else {
        grid.classList.remove('dash-layout-has-tools');
        const cancelButton = document.getElementById('dash-layout-cancel-btn');
        if (cancelButton) cancelButton.remove();
        const resetButton = document.getElementById('dash-layout-reset-btn');
        if (resetButton) resetButton.remove();
        const setDefaultButton = document.getElementById('dash-layout-set-default-btn');
        if (setDefaultButton) setDefaultButton.remove();
    }
}

// "Cancelar" (botão ou tecla Esc): descarta qualquer mudança feita durante
// essa sessão de edição, voltando pro layout de quando "Personalizar" foi aberto.
function cancelDashboardCustomizer() {
    if (dashboardEditSessionSnapshot) {
        localStorage.setItem(DASH_LAYOUT_STORAGE_KEY, JSON.stringify(dashboardEditSessionSnapshot));
        applyDashboardLayout(dashboardEditSessionSnapshot);
    }
    if (dashboardCustomizerActive) toggleDashboardCustomizer();
}

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && dashboardCustomizerActive) cancelDashboardCustomizer();
});

function resetDashboardLayout() {
    localStorage.removeItem(DASH_LAYOUT_STORAGE_KEY);
    const grid = getDashboardGrid();
    if (!grid) return;

    // Se o admin definiu um layout padrão pra todo mundo (servidor), "Restaurar"
    // volta pra ele em vez do arranjo original de fábrica.
    const customDefault = cachedServerDashboardDefault || readDashboardLayout(DASH_LAYOUT_DEFAULT_KEY);
    const cards = getDashboardCards();

    if (customDefault) {
        const cardMap = new Map(cards.map(card => [getDashboardCardKey(card), card]));
        customDefault.cards.forEach(item => {
            const card = cardMap.get(item.key);
            if (!card) return;
            grid.appendChild(card);
            card.dataset.layoutSpan = Math.max(1, Math.min(6, Number(item.span) || 1));
            if (Number(item.height) > 0) {
                card.dataset.layoutHeight = Number(item.height);
            } else {
                delete card.dataset.layoutHeight;
            }
            card.dataset.hidden = item.hidden ? 'true' : 'false';
        });
    } else {
        cards.sort((a, b) => Number(a.dataset.originalIndex) - Number(b.dataset.originalIndex));
        cards.forEach((card, index) => {
            grid.appendChild(card);
            card.dataset.layoutSpan = getDefaultDashboardSpan(index, card);
            delete card.dataset.layoutHeight;
            card.dataset.hidden = 'false';
        });
    }

    getDashboardCards().forEach((card, index) => {
        card.style.gridColumn = `span ${card.dataset.layoutSpan}`;
        delete card.dataset.layoutWidth;
        card.classList.toggle('dash-card-hidden', card.dataset.hidden === 'true');
        card.style.removeProperty('min-height');
        if (Number(card.dataset.layoutHeight) > 0) {
            card.style.height = `${card.dataset.layoutHeight}px`;
        } else {
            card.style.removeProperty('height');
        }
        card.style.removeProperty('width');
        card.style.removeProperty('display');
        card.style.order = index + 1;
        updateDashboardCardScale(card);
        const visBtn = card.querySelector('.dash-card-visibility');
        if (visBtn) {
            const isHidden = card.dataset.hidden === 'true';
            visBtn.innerHTML = `<i class="fa-solid ${isHidden ? 'fa-eye-slash' : 'fa-eye'}"></i>`;
            visBtn.title = isHidden ? 'Card oculto — clique para mostrar' : 'Ocultar este card';
        }
    });
    renderDashboard();
}

document.addEventListener('pointerdown', event => {
    const resizeHandle = event.target.closest('[data-dash-resize-edge]');
    if (resizeHandle) { startDashboardResize(event, resizeHandle); return; }
    const dragHandle = event.target.closest('.dash-card-drag');
    if (dragHandle) startDashboardPointerDrag(event, dragHandle);
});

document.addEventListener('pointermove', event => {
    updateDashboardResize(event);
    updateDashboardPointerDrag(event);
});
document.addEventListener('pointerup', () => {
    finishDashboardResize();
    finishDashboardPointerDrag();
});
// Rede de segurança: se o navegador cancelar o gesto no meio do caminho (perda
// de foco da janela, menu de contexto etc.), sem isso o card ficava travado em
// position:fixed pra sempre, com os próprios botões inacessíveis.
document.addEventListener('pointercancel', () => {
    finishDashboardResize();
    finishDashboardPointerDrag();
});

let dashMasonryResizeTimeout = null;
window.addEventListener('resize', () => {
    clearTimeout(dashMasonryResizeTimeout);
    dashMasonryResizeTimeout = setTimeout(packDashboardMasonry, 150);
});

function initializeDashboardCustomizer() {
    const cards = getDashboardCards();
    cards.forEach((card, index) => {
        if (!card.dataset.originalIndex) card.dataset.originalIndex = index;
    });
    applyDashboardLayout();
    renderDashboardCardTools();
}

// === DASHBOARD LOGIC ===
// Família da origem pro dashboard: "Meta Ads: Anúncio X" → "Meta Ads"; anúncio
// antigo salvo como "Anúncio ..." também é Meta Ads; vazio → "Não informado".
function dashOrigemFamilia(origem) {
    const o = String(origem || '').trim();
    if (!o) return 'Não informado';
    if (/^meta ads\b/i.test(o) || /an[uú]ncio/i.test(o)) return 'Meta Ads';
    const idx = o.indexOf(':');
    return idx > -1 ? o.slice(0, idx).trim() : o;
}

// Lead que nasceu respondendo a um disparo nosso (origem "Disparo: <template>").
function dashEhDisparo(lead) {
    return dashOrigemFamilia(lead && lead.origem) === 'Disparo';
}

function renderDashboard() {
    if (!Array.isArray(leads)) return;
    const now = new Date();
    const period = dashActivePeriod;

    function isInPeriod(dateStr) {
        if (!dateStr) return false;
        // Datas do D1 vêm em UTC sem fuso ("2026-12-01 01:30:00"); new Date() lia
        // como hora local e jogava lead da virada do mês pro mês errado.
        const d = parseSqlDate(String(dateStr)) || new Date(dateStr);
        if (period === 'custom' && dashCustomRange) {
            const start = new Date(dashCustomRange.start); start.setHours(0,0,0,0);
            const end = new Date(dashCustomRange.end); end.setHours(23,59,59,999);
            return d >= start && d <= end;
        }
        if (period === 'mes') return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
        if (period === 'trimestre') {
            const q = Math.floor(now.getMonth() / 3);
            return Math.floor(d.getMonth() / 3) === q && d.getFullYear() === now.getFullYear();
        }
        if (period === 'ano') return d.getFullYear() === now.getFullYear();
        return true;
    }

    let subtitleText;
    if (period === 'custom' && dashCustomRange) {
        const fmt = d => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
        subtitleText = `Período: ${fmt(dashCustomRange.start)} — ${fmt(dashCustomRange.end)}`;
    } else {
        const subtitles = { mes: 'Dados do mês atual', trimestre: 'Dados do trimestre atual', ano: 'Dados do ano atual', tudo: 'Todos os dados históricos' };
        subtitleText = subtitles[period] || '';
    }
    const subtitleEl = document.getElementById('dash-subtitle');
    if (subtitleEl) subtitleEl.innerText = subtitleText;

    let receitaPrevista = 0, receitaRealizada = 0, agendamentosComValor = 0;
    let leadsAtivos = 0, agendadosTotal = 0, ganhosTotal = 0, perdidosTotal = 0;
    let leadsContatados = 0; // Leads que entraram no período selecionado (sem disparos)
    let leadsDisparo = 0, agendDisparo = 0; // disparos do período, mostrados à parte
    let ganhosComValor = 0; // Ticket Médio = só venda fechada (Ganho)
    let semResponsavel = 0, aguardandoResposta = 0;
    let leadsProcura = 0, convertidosProcura = 0; // sem os leads de disparo
    let responseMinutesTotal = 0, responseCount = 0;
    let perdasTotal = 0;
    const rankingMap = {};
    const origemMap = {};
    // LTV: agrupa por paciente (telefone canônico dedup entre cards diferentes).
    // Sempre histórico — "valor no tempo de vida" não faz sentido por período.
    const ltvMap = {};

    leads.forEach(lead => {
        let val = parseFloat(lead.valor_recebido) || 0;
        if (!val) {
            val = valorOrcamento(lead.orcamento);
        }
        const inPeriod = isInPeriod(lead.created_at);
        const leadPhone = String(lead.telefone || '').replace(/\D/g, '');
        const responseMetric = Object.entries(dashboardResponseMetrics).find(([phone]) => String(phone).replace(/\D/g, '') === leadPhone)?.[1];
        // Receita é filtrada pela data em que o valor foi definido (orçado/agendado/ganho),
        // não pela data de criação do lead — um lead antigo cujo orçamento só foi fechado
        // agora precisa contar no período atual, não sumir por ter entrado no CRM há meses.
        const revenueInPeriod = isInPeriod(lead.data_valor || lead.created_at);

        // Origem: só leads do período (antes contava a base inteira, então o
        // gráfico não mudava com o filtro) e agrupada pela família — "Meta Ads:
        // <anúncio>" vira "Meta Ads", igual ao filtro de origem do Kanban.
        if (inPeriod) {
            const orig = dashOrigemFamilia(lead.origem);
            const chave = orig.toLowerCase();
            if (!origemMap[chave]) origemMap[chave] = { label: orig, n: 0 };
            origemMap[chave].n++;
        }

        // Conta leads que entraram no período selecionado. Disparo não entra no
        // número principal (igual funil, conversão e Novos Leads): vai à parte.
        const ehDisparo = dashEhDisparo(lead);
        if (inPeriod && !ehDisparo) leadsContatados++;
        if (inPeriod && ehDisparo) {
            leadsDisparo++;
            if (lead.column === 'col-agendado' || lead.column === 'col-ganho') agendDisparo++;
        }
        // Taxa de conversão só com quem procurou a clínica: lead de disparo não
        // procurou sozinho e diluía (ou inflava) a taxa.
        if (inPeriod && !dashEhDisparo(lead)) {
            leadsProcura++;
            if (lead.column === 'col-agendado' || lead.column === 'col-ganho') convertidosProcura++;
        }
        // Aguardando resposta AGORA, mesmo critério do filtro do chat: a última
        // mensagem (sem contar reações) é do paciente, há mais de 5 min, e o lead
        // não está com a IA qualificado. Não depende do período: é o estado de hoje.
        // Antes só contava quem nunca tinha sido respondido, então quase sempre dava 0.
        if (responseMetric && responseMetric.lastDirection === 'in' && responseMetric.lastAt) {
            const ult = (typeof parseSqlDate === 'function' && parseSqlDate(String(responseMetric.lastAt))) || new Date(responseMetric.lastAt);
            const quente = typeof isLeadQuente === 'function' && isLeadQuente(lead);
            if (ult && (Date.now() - ult.getTime()) > 5 * 60 * 1000 && !quente) aguardandoResposta++;
        }
        if (inPeriod && !lead.owner_id) semResponsavel++;
        if (inPeriod && responseMetric) {
            if (responseMetric.firstInbound && responseMetric.firstResponse) {
                const firstInbound = new Date(responseMetric.firstInbound).getTime();
                const firstResponse = new Date(responseMetric.firstResponse).getTime();
                if (firstResponse >= firstInbound) {
                    responseMinutesTotal += (firstResponse - firstInbound) / 60000;
                    responseCount++;
                }
            }
        }

        if (lead.column === 'col-ganho') {
            if (inPeriod && !ehDisparo) ganhosTotal++;
            if (revenueInPeriod) { receitaRealizada += val; if (val > 0) { agendamentosComValor++; ganhosComValor++; } }
            // LTV histórico: acumula receita realizada por paciente.
            if (val > 0) {
                const pkey = (typeof canonicalPhoneBR === 'function' && canonicalPhoneBR(lead.telefone)) || ('lead:' + lead.id);
                if (!ltvMap[pkey]) ltvMap[pkey] = { revenue: 0, deals: 0 };
                ltvMap[pkey].revenue += val;
                ltvMap[pkey].deals += 1;
            }
        } else if (lead.column === 'col-agendado') {
            if (inPeriod && !ehDisparo) agendadosTotal++;
            if (revenueInPeriod) { receitaPrevista += val; if (val > 0) agendamentosComValor++; }
        } else if (lead.column === 'col-perdido') {
            if (inPeriod) perdidosTotal++;
            if (revenueInPeriod) perdasTotal += val;
        } else {
            if (inPeriod) leadsAtivos++;
        }

        const agendouOuGanhou = lead.column === 'col-agendado' || lead.column === 'col-ganho';
        if (inPeriod || (agendouOuGanhou && revenueInPeriod)) {
            const owner = lead.owner_id || 'Sem Dono';
            if (!rankingMap[owner]) rankingMap[owner] = { name: owner, leads: 0, agendamentos: 0, receita: 0, previsto: 0 };
            if (inPeriod) {
                rankingMap[owner].leads++;
                if (agendouOuGanhou) rankingMap[owner].agendamentos++;
            }
            // Receita pela data do valor, igual aos cards de receita: lead antigo
            // fechado agora conta no período (antes só contava se também tivesse
            // entrado no período, e o ranking não fechava com a Receita Prevista/Realizada).
            // Receita = só o que fechou (Ganho), igual ao Faturamento Realizado;
            // o que está em Agendado aparece à parte como previsto.
            if (revenueInPeriod && lead.column === 'col-ganho') rankingMap[owner].receita += val;
            if (revenueInPeriod && lead.column === 'col-agendado') rankingMap[owner].previsto += val;
        }
    });

    // Ticket Médio "por venda": só o que fechou (Ganho com valor). Antes somava a
    // previsão dos agendados, que ainda não compraram.
    const ticketMedio = ganhosComValor > 0 ? (receitaRealizada / ganhosComValor) : 0;

    // LTV (histórico, não filtrado por período)
    const ltvPatients = Object.keys(ltvMap).length;
    const ltvValues = Object.values(ltvMap);
    const ltvTotalRevenue = ltvValues.reduce((s, p) => s + p.revenue, 0);
    const ltvDeals = ltvValues.reduce((s, p) => s + p.deals, 0);
    const ltvMedio = ltvPatients > 0 ? ltvTotalRevenue / ltvPatients : 0;
    const comprasPorPaciente = ltvPatients > 0 ? ltvDeals / ltvPatients : 0;
    const taxaConversao = leadsProcura > 0 ? Math.round((convertidosProcura / leadsProcura) * 100) : 0;
    const tempoMedioResposta = responseCount > 0 ? responseMinutesTotal / responseCount : NaN;

    const el = id => document.getElementById(id);
    if (el('dash-receita-prevista')) el('dash-receita-prevista').innerText = 'R$ ' + receitaPrevista.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (el('dash-receita-realizada')) el('dash-receita-realizada').innerText = 'R$ ' + receitaRealizada.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (el('dash-ticket-medio')) el('dash-ticket-medio').innerText = 'R$ ' + ticketMedio.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (el('dash-ltv-medio')) el('dash-ltv-medio').innerText = 'R$ ' + ltvMedio.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (el('dash-ltv-pacientes')) el('dash-ltv-pacientes').innerText = ltvPatients + (ltvPatients === 1 ? ' paciente' : ' pacientes');
    if (el('dash-compras-paciente')) el('dash-compras-paciente').innerText = comprasPorPaciente.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '×';
    if (el('dash-leads-ativos')) el('dash-leads-ativos').innerText = leadsAtivos;
    if (el('dash-taxa-resposta')) el('dash-taxa-resposta').innerText = taxaConversao + '%';
    if (el('dash-agendamentos-total')) el('dash-agendamentos-total').innerText = agendadosTotal + ganhosTotal;
    if (el('dash-leads-hoje')) el('dash-leads-hoje').innerText = leadsContatados;
    if (el('dash-leads-hoje-det')) el('dash-leads-hoje-det').innerText = leadsDisparo ? `+ ${leadsDisparo.toLocaleString('pt-BR')} de disparo` : '';
    if (el('dash-agendamentos-det')) el('dash-agendamentos-det').innerText = agendDisparo ? `+ ${agendDisparo.toLocaleString('pt-BR')} de disparo` : '';
    if (el('dash-perdas-total')) el('dash-perdas-total').innerText = 'R$ ' + perdasTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (el('dash-sem-responsavel')) el('dash-sem-responsavel').innerText = semResponsavel;
    // Comparecimento (agenda do Amigo, por data da consulta, no período):
    // vieram / (vieram + faltaram). Cancelado não entra na taxa.
    if (el('dash-comparecimento')) {
        const comp = dashboardRecompra && dashboardRecompra.comparecimento;
        if (comp) {
            let veio = 0, faltou = 0, cancelou = 0, semBaixa = 0;
            Object.entries(comp).forEach(([dia, c]) => {
                if (!isInPeriod(dia + ' 12:00:00')) return;
                veio += c[0]; faltou += c[1]; cancelou += c[2]; semBaixa += c[3];
            });
            const base = veio + faltou;
            el('dash-comparecimento').innerText = base ? Math.round(veio / base * 100) + '%' : '--';
            const det = el('dash-comparecimento-det');
            if (det) det.innerText = `${veio.toLocaleString('pt-BR')} vieram · ${faltou.toLocaleString('pt-BR')} faltaram · ${cancelou.toLocaleString('pt-BR')} cancelaram${semBaixa ? ' · ' + semBaixa.toLocaleString('pt-BR') + ' sem baixa' : ''}`;
        }
    }
    if (el('dash-aguardando-resposta')) el('dash-aguardando-resposta').innerText = aguardandoResposta;
    if (el('dash-tempo-resposta')) el('dash-tempo-resposta').innerText = formatResponseTime(tempoMedioResposta);

    // Ranking - premium cards
    // "Sem Dono" não é atendente: fica fora do ranking (o card "Sem Responsável"
    // já mostra quantos leads estão sem dono). Ordem: receita, depois agendamentos,
    // depois conversão. Antes era só receita, e com tudo em R$ 0 a ordem saía aleatória.
    const convDe = r => r.leads > 0 ? r.agendamentos / r.leads : 0;
    const rankingArray = Object.values(rankingMap)
        .filter(r => r.name !== 'Sem Dono')
        .sort((a, b) => (b.receita - a.receita) || (b.previsto - a.previsto) || (b.agendamentos - a.agendamentos) || (convDe(b) - convDe(a)) || (b.leads - a.leads));
    const rankingBody = el('dash-ranking-body');
    if (rankingBody) {
        const medals = ['🥇', '🥈', '🥉'];
        const maxLeads = Math.max(...rankingArray.map(r => r.leads), 1);
        rankingBody.innerHTML = rankingArray.length === 0
            ? '<div style="color: var(--text-muted); font-size: 0.85rem; text-align: center; padding: 1rem;">Nenhum atendente ainda.</div>'
            : rankingArray.map((r, idx) => {
                const conv = r.leads > 0 ? Math.round((r.agendamentos / r.leads) * 100) : 0;
                const barPct = Math.round((r.leads / maxLeads) * 100);
                const medal = medals[idx] || (idx + 1) + 'º';
                
                const displayName = typeof resolveDisplayName === 'function' ? resolveDisplayName(r.name) : r.name;
                const avatarUrl = (typeof avatarMap !== 'undefined' && avatarMap[r.name]) ? avatarMap[r.name] : null;
                
                let avatarHtml = '';
                if (typeof renderAvatarHTML === 'function') {
                    avatarHtml = renderAvatarHTML(displayName, avatarUrl, null, 32);
                } else {
                    const charArray = Array.from(displayName.trim());
                    let initial1 = charArray[0] || '';
                    let initial2 = charArray[1] || '';
                    if (initial1.match(/[\uD800-\uDFFF]/)) { initial1 = 'U'; initial2 = 'S'; }
                    const initials = (initial1 + initial2).toUpperCase();
                    avatarHtml = `<div style="width: 32px; height: 32px; border-radius: 50%; background: var(--bg-main); color: var(--text-main); display: flex; align-items: center; justify-content: center; font-size: 0.8rem; font-weight: 700; flex-shrink: 0; border: 1px solid var(--border-color);">${initials}</div>`;
                }

                return `<div style="display: flex; flex-direction: column; gap: 0.5rem; padding: 0.8rem; background: var(--header-btn-bg); border-radius: 12px; border: 1px solid var(--header-btn-border);">
                    <div style="display: flex; align-items: center; gap: 0.55rem; min-width: 0;">
                        <span style="font-size: 1.05rem; width: 1.4rem; text-align: center; flex-shrink: 0;">${medal}</span>
                        <span style="flex-shrink: 0; display: inline-flex;">${avatarHtml}</span>
                        <span style="font-weight: 700; color: var(--text-main); font-size: 0.9rem; flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${displayName}">${displayName}</span>
                    </div>

                    <div style="display: flex; align-items: baseline; justify-content: space-between; gap: 0.5rem;">
                        <span style="font-size: 0.72rem; color: var(--text-muted);">${r.leads} leads &middot; ${conv}% conv.</span>
                        <span style="font-weight: 700; color: #10b981; font-size: 0.85rem; white-space: nowrap;" title="Faturamento realizado (Ganho) no período">R$ ${r.receita.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>

                    <div style="display: flex; align-items: center; gap: 0.5rem;">
                        <div style="flex: 1; height: 5px; background: var(--border-color); border-radius: 99px; overflow: hidden;">
                            <div style="height: 100%; width: ${barPct}%; background: var(--accent-primary); border-radius: 99px;"></div>
                        </div>
                        <span style="font-size: 0.7rem; color: var(--text-muted); white-space: nowrap; flex-shrink: 0;">${r.agendamentos} agend.${r.previsto > 0 ? ' · + R$ ' + r.previsto.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' previsto' : ''}</span>
                    </div>
                </div>`;
            }).join('');
    }

    // Meta de receita acompanha o faturamento realizado (Ganho), não a previsão de
    // agendados — meta é sobre dinheiro que já entrou, não sobre o que ainda pode cair.
    renderDashboardGoal(receitaRealizada);
    renderCharts(origemMap, isInPeriod);
}

// === META DE RECEITA (DASHBOARD) ===
let cachedDashGoal = null;

async function loadDashboardGoal() {
    try {
        const res = await fetch('/api/settings/dashboard-goal');
        const json = await res.json();
        cachedDashGoal = json.valor || null;
    } catch (e) {
        cachedDashGoal = null;
    }
}

function renderDashboardGoal(receitaTotal) {
    const card = document.getElementById('dash-goal-card');
    if (!card) return;
    card.style.display = 'block';

    const isAdmin = typeof loggedUser !== 'undefined' && loggedUser && (loggedUser.role === 'admin' || loggedUser.username === 'admin');
    const editBtn = document.getElementById('dash-goal-edit-btn');
    if (editBtn) editBtn.style.display = isAdmin ? 'inline-flex' : 'none';

    const subtitleEl = document.getElementById('dash-goal-subtitle');
    const emptyEl = document.getElementById('dash-goal-empty');
    const progressWrap = document.getElementById('dash-goal-progress-wrap');

    if (!cachedDashGoal || cachedDashGoal <= 0) {
        if (subtitleEl) subtitleEl.textContent = 'Acompanhe a receita do período em relação a uma meta.';
        if (emptyEl) emptyEl.style.display = 'block';
        if (progressWrap) progressWrap.style.display = 'none';
        return;
    }

    if (subtitleEl) subtitleEl.textContent = 'Receita do período selecionado em relação à meta definida.';
    if (emptyEl) emptyEl.style.display = 'none';
    if (progressWrap) progressWrap.style.display = 'block';

    const pct = Math.min(100, Math.max(0, (receitaTotal / cachedDashGoal) * 100));
    const bar = document.getElementById('dash-goal-bar');
    if (bar) {
        bar.style.transform = 'scaleX(' + (pct / 100).toFixed(4) + ')';
        // Gradiente azul -> verde conforme a receita se aproxima da meta
        const start = [59, 130, 246]; // azul
        const end = [16, 185, 129]; // verde
        const t = pct / 100;
        const rgb = start.map((c, i) => Math.round(c + (end[i] - c) * t));
        bar.style.background = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
    }

    const currentEl = document.getElementById('dash-goal-current');
    const pctEl = document.getElementById('dash-goal-pct');
    const targetEl = document.getElementById('dash-goal-target');
    if (currentEl) currentEl.textContent = 'R$ ' + receitaTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (pctEl) pctEl.textContent = Math.round(pct) + '%';
    if (targetEl) targetEl.textContent = 'Meta: R$ ' + cachedDashGoal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function openDashGoalEditor() {
    const editor = document.getElementById('dash-goal-editor');
    const input = document.getElementById('dash-goal-input');
    if (input) input.value = cachedDashGoal || '';
    if (editor) editor.style.display = 'flex';
    // O card "Meta de Receita" faz parte do masonry do dashboard (grid-row: span N,
    // calculado pela altura real do card). Abrir o editor aumenta a altura, mas o
    // span já calculado não muda sozinho — sem repack, o conteúdo extra transborda
    // pra fora da célula e fica coberto pelo próximo card (que pinta por cima por
    // vir depois no DOM). dash-card-elevated garante que fique por cima enquanto
    // o repack (que precisa do próximo frame pra ler a altura já expandida) roda.
    const card = editor ? editor.closest('.dash-kpi-card, .dash-layout-card') : null;
    if (card) card.classList.add('dash-card-elevated');
    // Chamada síncrona, sem requestAnimationFrame: packDashboardMasonry() lê
    // getBoundingClientRect(), que força um reflow imediato — com RAF, o card ficava
    // um frame inteiro com a caixa (fundo) na altura antiga enquanto o conteúdo do
    // editor já tinha transbordado pra fora dela, sem nenhum fundo atrás.
    if (typeof packDashboardMasonry === 'function') packDashboardMasonry();
}

function cancelDashGoalEdit() {
    const editor = document.getElementById('dash-goal-editor');
    if (editor) editor.style.display = 'none';
    const card = editor ? editor.closest('.dash-kpi-card, .dash-layout-card') : null;
    if (card) card.classList.remove('dash-card-elevated');
    if (typeof packDashboardMasonry === 'function') packDashboardMasonry();
}

async function saveDashGoal() {
    const input = document.getElementById('dash-goal-input');
    const valor = parseFloat(input ? input.value : NaN);
    if (isNaN(valor) || valor < 0) {
        alert('Digite um valor de meta válido.');
        return;
    }
    try {
        const res = await fetch('/api/settings/dashboard-goal', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ valor })
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao salvar meta');
        cachedDashGoal = valor;
        cancelDashGoalEdit();
        renderDashboard();
        if (typeof showToast === 'function') showToast('Meta atualizada!', 'success');
    } catch (e) {
        alert(e.message);
    }
}

// === UNIDADES (multi-clínica) ===
let cachedUnidades = [];

async function loadUnidades() {
    const listEl = document.getElementById('unidades-list');
    if (listEl) listEl.innerHTML = `<div style="text-align:center; padding: 1rem 0; color: var(--text-muted); font-size: 0.85rem;"><span class="amicro-loader"><span></span><span></span><span></span></span> Carregando...</div>`;

    try {
        const res = await fetch('/api/unidades');
        const json = await res.json();
        cachedUnidades = json.items || [];
        renderUnidadesList();
        renderUnidadeSelector();
    } catch (e) {
        if (listEl) listEl.innerHTML = `<div style="text-align:center; padding: 1rem 0; color: var(--accent-danger); font-size: 0.85rem;">Falha ao carregar unidades.</div>`;
    }
}

function renderUnidadesList() {
    const listEl = document.getElementById('unidades-list');
    if (!listEl) return;

    const isAdmin = typeof loggedUser !== 'undefined' && loggedUser && (loggedUser.role === 'admin' || loggedUser.username === 'admin');

    if (cachedUnidades.length === 0) {
        listEl.innerHTML = `<div style="text-align:center; padding: 1rem 0; color: var(--text-muted); font-size: 0.85rem;">Nenhuma unidade cadastrada.</div>`;
        return;
    }

    listEl.innerHTML = cachedUnidades.map(u => `
        <div style="background: var(--bg-main); border: 1px solid var(--border-color); border-radius: 8px; padding: 0.7rem 0.9rem; display: flex; align-items: center; justify-content: space-between; gap: 0.6rem;">
            <div style="display: flex; align-items: center; gap: 0.6rem;">
                <i class="fa-solid fa-hospital" style="color: ${u.ativo ? 'var(--accent-success)' : 'var(--text-muted)'};"></i>
                <strong style="color: var(--text-main); font-size: 0.88rem;">${escapeHtml(u.nome)}</strong>
                ${!u.ativo ? '<span style="font-size: 0.7rem; color: var(--text-muted); background: rgba(255,255,255,0.06); padding: 0.1rem 0.5rem; border-radius: 20px;">Inativa</span>' : ''}
            </div>
            ${isAdmin ? `
            <div style="display: flex; gap: 0.4rem;">
                <button type="button" onclick="promptUnidadeToken('${u.id}', '${u.nome.replace(/'/g, "\\'")}')" title="Definir/trocar token do Amigo" style="background: none; border: none; color: var(--text-muted); cursor: pointer; padding: 0.3rem;"><i class="fa-solid fa-key"></i></button>
                <button type="button" onclick="toggleUnidadeAtivo('${u.id}', ${u.ativo ? 'false' : 'true'})" title="${u.ativo ? 'Desativar' : 'Reativar'}" style="background: none; border: none; color: var(--text-muted); cursor: pointer; padding: 0.3rem;"><i class="fa-solid fa-${u.ativo ? 'ban' : 'rotate-left'}"></i></button>
                ${cachedUnidades.length > 1 ? `<button type="button" onclick="deleteUnidadeItem('${u.id}')" title="Excluir" style="background: none; border: none; color: var(--accent-danger); cursor: pointer; padding: 0.3rem;"><i class="fa-solid fa-trash"></i></button>` : ''}
            </div>` : ''}
        </div>
    `).join('');
}

async function createUnidade() {
    const nomeInput = document.getElementById('unidade-nome-input');
    const tokenInput = document.getElementById('unidade-token-input');
    const nome = nomeInput ? nomeInput.value.trim() : '';
    const amigo_api_token = tokenInput ? tokenInput.value.trim() : '';

    if (!nome) {
        alert('Digite o nome da unidade.');
        return;
    }

    try {
        const res = await fetch('/api/unidades', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nome, amigo_api_token })
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao criar unidade');

        nomeInput.value = '';
        tokenInput.value = '';
        if (typeof showToast === 'function') showToast('Unidade criada!', 'success');
        await loadUnidades();
    } catch (e) {
        alert(e.message);
    }
}

async function promptUnidadeToken(id, nome) {
    const token = prompt(`Cole o token da API do Amigo pra "${nome}":`);
    if (token === null) return; // cancelou
    try {
        const res = await fetch(`/api/unidades/${encodeURIComponent(id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ amigo_api_token: token })
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao salvar token');
        if (typeof showToast === 'function') showToast('Token atualizado.', 'success');
        await loadUnidades();
    } catch (e) {
        alert(e.message);
    }
}

async function toggleUnidadeAtivo(id, novoAtivo) {
    try {
        const res = await fetch(`/api/unidades/${encodeURIComponent(id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ativo: novoAtivo })
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao atualizar unidade');
        await loadUnidades();
    } catch (e) {
        alert(e.message);
    }
}

async function deleteUnidadeItem(id) {
    if (!await customConfirm('Excluir esta unidade? A agenda ligada a ela deixa de aparecer no seletor.', 'Excluir Unidade')) return;
    try {
        const res = await fetch(`/api/unidades/${encodeURIComponent(id)}`, { method: 'DELETE' });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao excluir unidade');
        if (typeof showToast === 'function') showToast('Unidade excluída.', 'success');
        await loadUnidades();
    } catch (e) {
        alert(e.message);
    }
}

// Seletor de unidade na Agenda — só aparece quando existe mais de uma unidade
// cadastrada, pra não poluir a tela hoje (com só a Taguatinga configurada).
function getSelectedUnidadeId() {
    return localStorage.getItem('crm_unidade_ativa') || (cachedUnidades[0] ? cachedUnidades[0].id : '');
}

function setSelectedUnidadeId(id) {
    localStorage.setItem('crm_unidade_ativa', id);
}

function renderUnidadeSelector() {
    const wrap = document.getElementById('agenda-unidade-selector-wrap');
    const select = document.getElementById('agenda-unidade-select');
    if (!wrap || !select) return;

    if (cachedUnidades.length <= 1) {
        wrap.style.display = 'none';
        return;
    }

    wrap.style.display = 'flex';
    const current = getSelectedUnidadeId();
    select.innerHTML = cachedUnidades.filter(u => u.ativo).map(u => `<option value="${u.id}" ${u.id === current ? 'selected' : ''}>${escapeHtml(u.nome)}</option>`).join('');
}

function onAgendaUnidadeChange() {
    const select = document.getElementById('agenda-unidade-select');
    if (!select) return;
    setSelectedUnidadeId(select.value);
    if (typeof fetchApiOptions === 'function') fetchApiOptions();
    if (typeof renderAgendaGrid === 'function') renderAgendaGrid();
}

let leadsChartInst = null;
let funnelChartInst = null;
let origemChartInst = null;

function renderCharts(origemMap = {}, isInPeriod = () => true) {
    if (!window.Chart) return;

    const isDark = document.body.getAttribute('data-theme') !== 'light';
    const gridColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
    const textColor = isDark ? '#a1a1aa' : '#71717a';
    const cssVar = (name, fallback) => {
        const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
        return v || fallback;
    };
    const accent = cssVar('--accent-primary', '#a3655d');
    // Preenchimento em degradê da própria cor de destaque, pra seguir o tema.
    const accentRgb = /^#[0-9a-f]{6}$/i.test(accent)
        ? [1, 3, 5].map(i => parseInt(accent.slice(i, i + 2), 16)).join(',')
        : '163,101,93';
    const accentFill = isDark
        ? [`rgba(${accentRgb},0.38)`, `rgba(${accentRgb},0.08)`, `rgba(${accentRgb},0)`]
        : [`rgba(${accentRgb},0.22)`, `rgba(${accentRgb},0.05)`, `rgba(${accentRgb},0)`];
    // Alternativa textual dos gráficos <canvas> — leitor de tela não lê pixels.
    const setChartAria = (id, label) => {
        const c = document.getElementById(id);
        if (c) { c.setAttribute('role', 'img'); c.setAttribute('aria-label', label); }
    };

    // Leads Line Chart — respeita o período selecionado
    const days = [], counts = [];
    for (let i = 13; i >= 0; i--) {
        const d = new Date(); d.setDate(d.getDate() - i);
        days.push(d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }));
        counts.push(0);
    }
    leads.forEach(l => {
        if (l.created_at && isInPeriod(l.created_at) && !dashEhDisparo(l)) {
            const d = parseSqlDate ? parseSqlDate(l.created_at) : new Date(l.created_at);
            const str = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
            const idx = days.indexOf(str);
            if (idx !== -1) counts[idx]++;
        }
    });

    const ctxLeads = document.getElementById('leadsChart');
    if (ctxLeads) {
        if (leadsChartInst) leadsChartInst.destroy();
        const totalNovos = counts.reduce((a, b) => a + b, 0);
        setChartAria('leadsChart', `Gráfico de linha: novos leads por dia nos últimos 14 dias. Total ${totalNovos}.`);
        const leadsGrad = ctxLeads.getContext('2d').createLinearGradient(0, 0, 0, ctxLeads.offsetHeight || 220);
        leadsGrad.addColorStop(0,   accentFill[0]);
        leadsGrad.addColorStop(0.65,accentFill[1]);
        leadsGrad.addColorStop(1,   accentFill[2]);
        leadsChartInst = new Chart(ctxLeads, {
            type: 'line',
            data: {
                labels: days,
                datasets: [{
                    label: 'Novos Leads',
                    data: counts,
                    borderColor: accent,
                    tension: 0.4,
                    fill: true,
                    backgroundColor: leadsGrad,
                    pointBackgroundColor: accent,
                    pointBorderColor: cssVar('--bg-card', '#ffffff'),
                    pointBorderWidth: 2,
                    pointRadius: 0,
                    pointHoverRadius: 6,
                    borderWidth: 2
                }]
            },
            options: {
                responsive: true, maintainAspectRatio: false,
                animation: window._dashSilentRender ? false : undefined,
                interaction: {
                    mode: 'index',
                    intersect: false,
                },
                plugins: { 
                    legend: { display: false }, 
                    tooltip: { 
                        backgroundColor: 'rgba(9, 9, 11, 0.95)',
                        titleColor: '#a1a1aa',
                        bodyColor: '#fafafa',
                        borderColor: 'rgba(39, 39, 42, 1)',
                        borderWidth: 1,
                        padding: 12,
                        cornerRadius: 8,
                        displayColors: true,
                        boxPadding: 6,
                        usePointStyle: true,
                        titleFont: { size: 12, weight: 'normal', family: 'Inter, sans-serif' },
                        bodyFont: { size: 14, weight: 'bold', family: 'Inter, sans-serif' }
                    } 
                },
                scales: {
                    x: {
                        grid: { display: false, drawBorder: false },
                        ticks: {
                            color: textColor,
                            font: { size: 11 },
                            maxTicksLimit: 5, // Sparse x-axis labels
                            maxRotation: 0
                        },
                        border: { display: false }
                    },
                    y: {
                        grid: {
                            color: gridColor, // subtle, theme-aware
                            drawBorder: false,
                            borderDash: [5, 5] // Dashed lines
                        },
                        ticks: { display: false }, // Hide Y-axis numbers completely
                        beginAtZero: true,
                        border: { display: false }
                    }
                }
            }
        });
    }

    // Funnel Bar Chart — filtra pelo período selecionado e usa lead.column (normalizado)
    // Funil acumulado: cada etapa conta quem chegou NELA OU ALÉM.
    // - Lead de disparo fica fora (não procurou a clínica), igual à Taxa de Conversão.
    // - Perdido: a coluna não diz até onde ele chegou, mas a conversa diz: se a
    //   clínica mandou mensagem, ele foi contatado. Antes todo Perdido contava só
    //   na Entrada (1.613 dos 1.696 perdidos de 2026 tinham conversa com a clínica).
    // - Atendido no Amigo depois de entrar no CRM conta como Ganho (e etapas
    //   anteriores): quem foi atendido comprou, mesmo com o card fora de Ganho.
    // - O mesmo celular em 2 cards conta 1 vez.
    // Recompra: dos leads do período, quantos foram atendidos no Amigo depois de
    // entrar no CRM, quantos voltaram outro dia e quantos fizeram outro
    // procedimento. Liga lead e paciente pelo celular.
    const FUNIL_ORDEM = { 'col-entrada': 0, 'col-contatado': 1, 'col-descoberta': 1, 'col-orcado': 2, 'col-negociando': 2, 'col-agendado': 3, 'col-ganho': 4 };
    const funil = [0, 0, 0, 0, 0];
    let recAtendido = 0, recVoltou = 0, recRecomprou = 0;
    const rec = dashboardRecompra;
    const clinicaFalou = new Set();
    Object.entries(dashboardResponseMetrics || {}).forEach(([tel, m]) => {
        if (m && (m.hasOut || m.firstResponse || m.lastDirection === 'out')) clinicaFalou.add(canonicalPhoneBR(tel));
    });
    const vistos = new Set();
    leads.forEach(l => {
        if (!isInPeriod(l.created_at) || dashEhDisparo(l)) return;
        const tel = typeof canonicalPhoneBR === 'function' ? canonicalPhoneBR(l.telefone) : '';
        if (tel) { if (vistos.has(tel)) return; vistos.add(tel); }
        let etapa = FUNIL_ORDEM[l.column] ?? 0;
        if (l.column === 'col-perdido' && tel && clinicaFalou.has(tel)) etapa = 1;
        // Esfriou: conta até a etapa onde parou.
        if (l.column === 'col-perdido' && FUNIL_ORDEM[l.parou_em] != null) etapa = Math.max(etapa, FUNIL_ORDEM[l.parou_em]);
        if (rec && rec.porTel && tel && rec.porTel.has(tel)) {
            const criado = (parseSqlDate(String(l.created_at)) || new Date(l.created_at));
            const desde = isNaN(criado) ? '' : new Date(criado.getTime() - 86400000).toISOString().slice(0, 10);
            const r = recompraResumo(rec.porTel.get(tel), desde, rec.naoCompra);
            if (r.visitas >= 1) { recAtendido++; etapa = 4; }
            if (r.visitas >= 2) recVoltou++;
            if (r.recomprou) recRecomprou++;
        }
        for (let i = 0; i <= etapa; i++) funil[i]++;
    });
    const [colEnt, colCont, colOrc, colAgen, colGanho] = funil;

    // Linha da base inteira do Amigo (12 meses), independe do período e do CRM.
    const baseEl = document.getElementById('dash-recompra-base');
    if (baseEl) {
        if (rec && Array.isArray(rec.pacientes) && rec.pacientes.length) {
            let at = 0, volt = 0, recp = 0;
            rec.pacientes.forEach(p => { const r = recompraResumo(p.v, '', rec.naoCompra); if (r.visitas) at++; if (r.visitas >= 2) volt++; if (r.recomprou) recp++; });
            const pct = n => at ? Math.round(n / at * 100) + '%' : '0%';
            baseEl.textContent = `Base no Amigo (12 meses${rec.unidades && rec.unidades.length ? ', ' + rec.unidades.join(', ') : ''}): ${at.toLocaleString('pt-BR')} pacientes atendidos · ${pct(volt)} voltaram · ${pct(recp)} fizeram outro procedimento`;
            baseEl.style.display = '';
        } else {
            baseEl.style.display = 'none';
        }
    }

    const funnelContainer = document.getElementById('funnelChart');
    if (funnelContainer) {
        if (funnelChartInst) { funnelChartInst.destroy(); funnelChartInst = null; }
        
        funnelContainer.innerHTML = '';
        funnelContainer.style.position = 'relative';
        funnelContainer.style.display = 'flex';
        funnelContainer.style.flexDirection = 'row';

        const data = [
            { label: 'Entrada', value: colEnt },
            { label: 'Em conversa', value: colCont },
            { label: 'Valor apresentado', value: colOrc },
            { label: 'Agendado', value: colAgen },
            { label: 'Ganho', value: colGanho },
            // Só aparecem depois que a agenda do Amigo carregou (senão sairiam 0).
            ...(rec ? [
                { label: 'Atendido', value: recAtendido },
                { label: 'Voltou', value: recVoltou },
                { label: 'Recomprou', value: recRecomprou }
            ] : [])
        ];

        funnelContainer.setAttribute('role', 'img');
        funnelContainer.setAttribute('aria-label',
            'Funil de vendas: ' + data.map(d => `${d.label} ${d.value}`).join(', ') + '.');

        const n = data.length;
        const formatValue = (val) => val >= 1000 ? (val/1000).toFixed(1).replace('.0','') + 'k' : val.toString();
        const maxVal = Math.max(...data.map(d => d.value), 1);

        // Celular: a forma orgânica com rótulos posicionados por % se sobrepõe.
        // Abaixo de ~400px mostra barras. (O limite era 560px e o cartão do funil
        // no computador tem ~520px, então o desenho do funil nunca aparecia.)
        const narrow = funnelContainer.clientWidth > 0 && funnelContainer.clientWidth < (data.length > 5 ? 480 : 400);
        if (narrow) {
            funnelContainer.style.flexDirection = 'column';
            funnelContainer.style.justifyContent = 'center';
            funnelContainer.style.gap = '0.5rem';
            funnelContainer.innerHTML = data.map(d => {
                const pct = Math.round((d.value / maxVal) * 100);
                return `<div style="display:flex;align-items:center;gap:0.75rem;">
                    <span style="flex:0 0 78px;font-size:0.78rem;color:var(--text-muted);white-space:nowrap;">${d.label}</span>
                    <div style="flex:1;height:20px;background:var(--bg-hover);border-radius:6px;overflow:hidden;">
                        <div style="width:${Math.max(pct,2)}%;height:100%;background:linear-gradient(90deg,#e3b3ab,#a3655d);"></div>
                    </div>
                    <span style="flex:0 0 auto;min-width:3ch;text-align:right;font-size:0.85rem;font-weight:700;color:var(--text-main);">${formatValue(d.value)}</span>
                </div>`;
            }).join('');
        } else {
        funnelContainer.style.flexDirection = 'row';

        let svgHtml = `<svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" style="position: absolute; top: 0; left: 0; z-index: 1;">
            <defs>
                <linearGradient id="funnelGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%"   stop-color="#e3b3ab"/>
                    <stop offset="100%" stop-color="#a3655d"/>
                </linearGradient>
            </defs>`;
        
        const w = 100 / n;
        
        // Define multipliers and opacities for the 3 layers
        const layers = [
            { mult: 1.0, op: 0.15 },
            { mult: 0.65, op: 0.35 },
            { mult: 0.3, op: 0.8 }
        ];
        
        // Calculate heights at boundaries (x = 0, w, 2w... 5w)
        const H = [];
        for (let i = 0; i < n; i++) {
            // max height is 60 (to leave room for labels at top and bottom)
            H.push( Math.max((data[i].value / maxVal) * 60, 4) );
        }
        // Flat segment at the end
        H.push(H[n-1]);
        
        layers.forEach((layer, lIdx) => {
            let d = `M 0 ${50 - (H[0] * layer.mult)/2} `;
            
            // Top curve
            for(let i=0; i<n; i++) {
                const x_start = i * w;
                const x_end = (i+1) * w;
                const y_start = 50 - (H[i] * layer.mult)/2;
                const y_end = 50 - (H[i+1] * layer.mult)/2;
                d += `C ${(x_start + x_end)/2} ${y_start}, ${(x_start + x_end)/2} ${y_end}, ${x_end} ${y_end} `;
            }
            
            // Line down at the right edge
            d += `L 100 ${50 + (H[n] * layer.mult)/2} `;
            
            // Bottom curve (backwards)
            for(let i=n-1; i>=0; i--) {
                const x_start = i * w;
                const x_end = (i+1) * w;
                const y_start = 50 + (H[i] * layer.mult)/2;
                const y_end = 50 + (H[i+1] * layer.mult)/2;
                d += `C ${(x_start + x_end)/2} ${y_end}, ${(x_start + x_end)/2} ${y_start}, ${x_start} ${y_start} `;
            }
            
            d += `Z`;
            
            svgHtml += `<path d="${d}" fill="url(#funnelGrad)" opacity="${layer.op}" style="animation: funnel-fade-in 0.6s ease forwards; animation-delay: ${lIdx * 0.15}s; opacity: 0;" />`;
        });
        
        // Dividers
        for(let i=1; i<n; i++) {
            const x = i * w;
            svgHtml += `<line x1="${x}" y1="0" x2="${x}" y2="100" stroke="var(--dash-funnel-sep)" stroke-width="0.5" />`;
        }
        
        svgHtml += `</svg>`;
        
        let labelsHtml = `<div style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; z-index: 2; pointer-events: none;">`;
        
        for (let i = 0; i < n; i++) {
            const x_c = (i + 0.5) * w;
            // % sobre a etapa anterior (quanto passou de uma pra outra). Antes era
            // sobre a Entrada, e as etapas finais ficavam todas em 0–3%.
            const baseEtapa = i === 0 ? data[0].value : data[i - 1].value;
            const perc = (i === 0 ? 100 : (baseEtapa > 0 ? Math.round((data[i].value / baseEtapa) * 100) : 0)) + '%';
            const dispVal = formatValue(data[i].value);
            const delay = i * 0.1;
            
            labelsHtml += `
                <!-- Top Value Label -->
                <div style="position: absolute; top: 5%; left: ${x_c}%; transform: translateX(-50%); font-weight: 700; font-size: 0.95rem; color: var(--text-main); animation: funnel-fade-in-up 0.4s ease forwards; animation-delay: ${delay}s; opacity: 0;">
                    ${dispVal}
                </div>
                
                <!-- Center Badge (Pill) -->
                <div style="position: absolute; top: 50%; left: ${x_c}%; transform: translate(-50%, -50%); background: var(--text-main); color: var(--bg-card); font-size: 0.75rem; font-weight: 800; padding: 0.2rem 0.65rem; border-radius: 999px; animation: funnel-zoom-in 0.4s ease forwards; animation-delay: ${delay + 0.2}s; opacity: 0;">
                    ${perc}
                </div>
                
                <!-- Bottom Stage Label -->
                <div style="position: absolute; bottom: 5%; ${i === n - 1 ? 'right: 0; text-align: right;' : (i === 0 ? 'left: 0;' : 'left: ' + x_c + '%; transform: translateX(-50%);')} font-size: 0.8rem; font-weight: 500; color: var(--text-muted); animation: funnel-fade-in-up 0.4s ease forwards; animation-delay: ${delay + 0.1}s; opacity: 0; white-space: nowrap;">
                    ${data[i].label}
                </div>
            `;
        }
        
        labelsHtml += `</div>`;
        funnelContainer.innerHTML = svgHtml + labelsHtml;
        }
    }

    // Origem Doughnut Chart
    // Maior primeiro; passou de 7 fatias, o resto vira "Outros" (só há 7 cores).
    let origemLista = Object.values(origemMap).sort((a, b) => b.n - a.n);
    if (origemLista.length > 7) {
        const resto = origemLista.slice(6).reduce((s, o) => s + o.n, 0);
        origemLista = [...origemLista.slice(0, 6), { label: 'Outros', n: resto }];
    }
    const origemLabels = origemLista.map(o => o.label);
    const origemValues = origemLista.map(o => o.n);
    const origemColors = ['#a3655d', '#e3a857', '#5fb88a', '#8fb0c8', '#6b3b32', '#d9a07a', '#b49fd6'];

    const ctxOrigem = document.getElementById('origemChart');
    if (ctxOrigem) {
        if (origemChartInst) origemChartInst.destroy();
        if (origemLabels.length === 0) {
            ctxOrigem.style.display = 'none';
        } else {
            ctxOrigem.style.display = '';

            const origemTotal = origemValues.reduce((a, b) => a + b, 0);
            const origemResumo = origemLabels
                .map((l, i) => `${l} ${origemTotal ? Math.round(origemValues[i] / origemTotal * 100) : 0}%`)
                .join(', ');
            setChartAria('origemChart', `Gráfico de rosca: origem dos leads. ${origemResumo}.`);

            origemChartInst = new Chart(ctxOrigem, {
                type: 'doughnut',
                data: {
                    labels: origemLabels,
                    datasets: [{
                        data: origemValues,
                        backgroundColor: origemColors.slice(0, origemLabels.length),
                        borderWidth: 0,
                        borderColor: 'transparent',
                        borderRadius: 8,
                        spacing: 2,
                        hoverOffset: 6
                    }]
                },
                options: {
                    responsive: true, maintainAspectRatio: false,
                    animation: window._dashSilentRender ? false : undefined,
                    cutout: '72%',
                    plugins: { legend: { display: false }, tooltip: { mode: 'index' } }
                }
            });
        }
    }

    // Origem Legend
    const legendEl = document.getElementById('dash-origem-legend');
    if (legendEl) {
        const total = origemValues.reduce((a, b) => a + b, 0);
        legendEl.innerHTML = origemLabels.map((l, i) => {
            const pct = total > 0 ? Math.round((origemValues[i] / total) * 100) : 0;
            return `<div style="display:flex;align-items:center;justify-content:space-between;font-size:0.78rem;">
                <div style="display:flex;align-items:center;gap:0.4rem;">
                    <div style="width:10px;height:10px;border-radius:3px;background:${origemColors[i] || '#888'};flex-shrink:0;"></div>
                    <span style="color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:110px;" title="${escapeHtml(l)}">${escapeHtml(l)}</span>
                </div>
                <span style="font-weight:600;color:var(--text-main);">${pct}%</span>
            </div>`;
        }).join('');
    }

    // Reempacota depois que os gráficos (Chart.js) terminam de desenhar — o
    // tamanho real do canvas só é conhecido depois desse ponto.
    if (typeof packDashboardMasonry === 'function') {
        packDashboardMasonry();
        setTimeout(packDashboardMasonry, 50);
    }
}

// === CAMPANHAS DE DISPARO ===
// Aplica, em ordem, os 3 filtros de proteção da campanha: opt-out do lead,
// exigência de conversa real por WhatsApp (opt-in confirmado), e — se pedido —
// não repetir o mesmo template pra quem já recebeu ele antes.
async function getEligibleCampaignLeads(targetCol, templateName, skipRepeated, adSegment) {
    let candidateLeads;
    const ehLista = targetCol === 'lista';
    if (ehLista) {
        // Quem está na lista pode não ter ficha nem conversa no CRM; o que vale é o
        // aceite confirmado na tela. Opt-out da ficha continua bloqueando — por isso
        // a lista só anda com as fichas carregadas.
        if (campaignLista && !leads.length) throw new Error('Fichas do CRM ainda não carregadas; não dá pra conferir quem pediu pra não receber.');
        const bloqueados = new Set(leads.filter(l => Number(l.campaign_opt_out) === 1).map(l => canonicalPhoneBR(l.telefone)));
        candidateLeads = (campaignLista ? campaignLista.contatos : [])
            .map(c => ({ ...c, campaign_opt_out: bloqueados.has(canonicalPhoneBR(c.telefone)) ? 1 : 0 }));
        adSegment = null;
    } else if (targetCol === 'all') {
        candidateLeads = leads.filter(l => l.telefone && l.telefone.trim() !== '');
    } else if (targetCol.startsWith('audience:')) {
        const audienceId = targetCol.slice('audience:'.length);
        const audience = cachedAudiences.find(a => a.id === audienceId);
        candidateLeads = audience
            ? filterLeadsByAudience(audience).filter(l => l.telefone && l.telefone.trim() !== '')
            : [];
    } else if (targetCol.startsWith('stage:')) {
        // "stage:<funil>:<etapa>" — com vários funis, "Contatado" sozinho misturaria todos.
        const [, pid, colId] = targetCol.split(':');
        candidateLeads = leads.filter(l => leadPipelineId(l) === pid && l.column === colId && l.telefone && l.telefone.trim() !== '');
    } else {
        candidateLeads = leads.filter(l => l.column === targetCol && l.telefone && l.telefone.trim() !== '');
    }
    // Segmento por anúncio (campanha › conjunto › anúncio) em cima do público escolhido.
    if (adSegment && adSegment.campaign) candidateLeads = candidateLeads.filter(l => leadMatchesAdSegment(l, adSegment));

    const optedOutCount = candidateLeads.filter(l => Number(l.campaign_opt_out) === 1).length;
    let result = candidateLeads.filter(l => Number(l.campaign_opt_out) !== 1);

    let noHistoryCount = 0;
    if (!ehLista) {
        // Todos os números que já têm conversa. A lista de conversas do chat
        // (/api/whatsapp/chats) só traz as 500 mais recentes: quem estava parado
        // há semanas ficava de fora e público de "sem contato há 30+ dias" zerava.
        const chatsRes = await fetch('/api/whatsapp/telefones-com-conversa');
        const chatsJson = await chatsRes.json();
        if (!chatsRes.ok) throw new Error(chatsJson.error || 'Não deu pra conferir quem já conversou no WhatsApp.');
        const contactedPhones = new Set((chatsJson.phones || []).map(p => canonicalPhoneBR(p)));
        const beforeHistory = result.length;
        result = result.filter(l => contactedPhones.has(canonicalPhoneBR(l.telefone)));
        noHistoryCount = beforeHistory - result.length;
    }

    let repeatedCount = 0;
    if (skipRepeated && templateName) {
        const sendsRes = await fetch(`/api/whatsapp/template-sends/${encodeURIComponent(templateName)}`);
        const sendsJson = await sendsRes.json();
        if (ehLista && !sendsRes.ok) throw new Error('Não deu pra conferir quem já recebeu este template.');
        const alreadySent = new Set((sendsJson.phones || []).map(p => canonicalPhoneBR(p)));
        const beforeRepeat = result.length;
        result = result.filter(l => !alreadySent.has(canonicalPhoneBR(l.telefone)));
        repeatedCount = beforeRepeat - result.length;
    }

    return { eligible: result, optedOutCount, noHistoryCount, repeatedCount };
}

// Lista importada de um CSV (disparo-lista.js). Fica só na memória desta aba.
let campaignLista = null; // { arquivo, contatos, invalidos, repetidos }

function onCampaignTargetChange() {
    const ehLista = document.getElementById('campaign-target')?.value === 'lista';
    const box = document.getElementById('campaign-lista-box');
    const adBox = document.getElementById('campaign-ad-box');
    if (box) box.hidden = !ehLista;
    if (adBox) adBox.hidden = ehLista; // quem vem de arquivo não tem anúncio de origem
    updateCampaignLeadCount();
}

async function onCampaignListaFile(input) {
    const hint = document.getElementById('campaign-lista-hint');
    const consent = document.getElementById('campaign-lista-consent');
    const file = input.files && input.files[0];
    campaignLista = null;
    if (consent) consent.checked = false; // o aceite vale pra um arquivo só
    let msg = 'CSV com as colunas "nome" e "telefone". O nome entra na variável do template.', erro = false;
    if (file) {
        try {
            const r = DisparoLista.lerListaDisparo(DisparoLista.decodificarCsv(await file.arrayBuffer()));
            campaignLista = { arquivo: file.name, ...r };
            msg = `${r.contatos.length} contato(s) na lista.`;
            if (r.repetidos) msg += ` ${r.repetidos} repetido(s) ignorado(s).`;
            if (r.invalidos) msg += ` ${r.invalidos} linha(s) sem nome ou sem celular válido ignorada(s).`;
        } catch (e) { msg = e.message; erro = true; }
    }
    if (hint) { hint.textContent = msg; hint.classList.toggle('is-error', erro); }
    updateCampaignLeadCount();
}

async function updateCampaignLeadCount() {
    const slider = document.getElementById('campaign-lead-limit');
    const display = document.getElementById('campaign-lead-limit-display');
    const hint = document.getElementById('campaign-lead-limit-hint');
    const targetSelect = document.getElementById('campaign-target');
    const templateSelect = document.getElementById('campaign-template-select');
    const skipRepeatedEl = document.getElementById('campaign-skip-repeated');
    if (!slider || !targetSelect) return;

    const targetCol = targetSelect.value;
    const templateName = templateSelect && templateSelect.value ? templateSelect.value.split('|')[0] : '';
    const skipRepeated = skipRepeatedEl ? skipRepeatedEl.checked : true;

    let eligibleCount = 0;
    if (hint) hint.textContent = 'Calculando leads elegíveis...';

    try {
        const { eligible } = await getEligibleCampaignLeads(targetCol, templateName, skipRepeated, readCampaignAdSegment());
        eligibleCount = eligible.length;
    } catch (e) {
        console.error('Erro ao calcular leads elegíveis para campanha:', e);
    }

    // Trava em 250 — limite de conversas iniciadas por dia da Meta pra contas
    // no Tier 1 (novas/não verificadas). Passar disso arrisca mensagens
    // rejeitadas ou queda na nota de qualidade do número.
    const CAMPAIGN_DISPATCH_LIMIT = 250;
    const cappedEligible = Math.min(eligibleCount, CAMPAIGN_DISPATCH_LIMIT);
    const max = Math.max(cappedEligible, 1);
    slider.max = String(max);
    slider.value = String(max);
    slider.disabled = eligibleCount === 0;
    campaignEligibleCount = eligibleCount;
    if (display) {
        display.max = String(max);
        display.value = String(cappedEligible);
        display.disabled = eligibleCount === 0;
    }
    updateDispatchSummary();
    if (hint) {
        if (targetCol === 'lista' && !campaignLista) {
            hint.textContent = 'Escolha o arquivo da lista.';
        } else if (targetCol === 'lista' && eligibleCount === 0) {
            hint.textContent = 'Ninguém da lista pode receber: já receberam esse template ou pediram pra não receber campanhas.';
        } else if (eligibleCount === 0) {
            hint.textContent = 'Nenhum lead elegível nesse público (sem opt-in confirmado, todos já receberam esse template, ou pediram pra não receber campanhas).';
        } else if (eligibleCount > CAMPAIGN_DISPATCH_LIMIT) {
            hint.textContent = `${eligibleCount} leads elegíveis, mas o disparo é limitado a ${CAMPAIGN_DISPATCH_LIMIT} por vez (limite diário da Meta pra contas Tier 1). Repita o disparo depois pra alcançar o restante.`;
        } else {
            hint.textContent = `Arraste pra limitar quantos dos ${eligibleCount} leads elegíveis recebem esse disparo.`;
        }
    }
}

// Controle deslizante e campo numérico da quantidade andam juntos (o número
// permite digitar o valor exato, inclusive pelo teclado).
let campaignEligibleCount = 0;
function syncCampaignLimit(raw) {
    const slider = document.getElementById('campaign-lead-limit');
    const num = document.getElementById('campaign-lead-limit-display');
    if (!slider) return;
    const max = Number(slider.max) || 1;
    let v = parseInt(raw, 10);
    if (isNaN(v)) return; // campo vazio enquanto digita: espera
    v = Math.min(Math.max(v, 1), max);
    slider.value = String(v);
    if (num && String(num.value) !== String(v)) num.value = String(v);
    updateDispatchSummary();
}

// Resumo do disparo (coluna da direita): prévia da mensagem, destinatários,
// custo estimado (destinatários × tarifa da categoria) e categoria do template.
async function updateDispatchSummary() {
    const sel = document.getElementById('campaign-template-select');
    const bubble = document.getElementById('dsp-preview-bubble');
    const btns = document.getElementById('dsp-preview-buttons');
    if (!sel || !bubble) return;
    const [name, lang] = (sel.value || '').split('|');
    const tpl = (cachedWhatsappTemplates || []).find(t => t.name === name && t.language === lang);
    const comps = tpl ? (tpl.components || []) : [];
    const body = comps.find(c => c.type === 'BODY');
    const header = comps.find(c => c.type === 'HEADER' && String(c.format || 'TEXT').toUpperCase() === 'TEXT');
    const replies = ((comps.find(c => c.type === 'BUTTONS') || {}).buttons || []).map(b => b.text).filter(Boolean);
    const nl2br = s => escapeHtml(s).replace(/\n/g, '<br>');
    const fill = s => String(s || '').replace(/\{\{\s*[\w\d_]+\s*\}\}/g, '<span class="dsp-var">Maria</span>');
    bubble.innerHTML = tpl
        ? (header && header.text ? `<strong>${fill(nl2br(header.text))}</strong>` : '') + fill(nl2br(body ? body.text : ''))
        : 'Escolha um template para ver a mensagem.';
    bubble.classList.toggle('is-empty', !tpl);
    if (btns) btns.innerHTML = replies.map(r => `<span class="dsp-bubble-btn"><i class="fa-solid fa-reply" aria-hidden="true"></i> ${escapeHtml(r)}</span>`).join('');

    const slider = document.getElementById('campaign-lead-limit');
    const qtd = campaignEligibleCount > 0 && slider ? Number(slider.value) || 0 : 0;
    const CATEGORIA = { MARKETING: 'Marketing', UTILITY: 'Utilidade', AUTHENTICATION: 'Autenticação' };
    const cat = (tpl && tpl.category) || '';
    const rates = await getWhatsappPricingRates();
    const rate = rates[cat] ?? rates.UTILITY;
    const brl = v => 'R$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const set = (id, html) => { const e = document.getElementById(id); if (e) e.innerHTML = html; };
    set('dsp-metric-leads', qtd ? `${qtd}<small> de ${campaignEligibleCount} elegíveis</small>` : '0');
    set('dsp-metric-cost', tpl ? `${brl(qtd * rate)}<small>${brl(rate)} por mensagem</small>` : '—');
    set('dsp-metric-category', cat ? escapeHtml(CATEGORIA[cat] || cat) : '—');

    const label = document.getElementById('dsp-start-label');
    const btn = document.getElementById('btn-start-campaign');
    if (label) label.textContent = qtd ? `Disparar para ${qtd} lead${qtd === 1 ? '' : 's'}` : 'Iniciar disparo';
    const faltaAceite = document.getElementById('campaign-target')?.value === 'lista' && !document.getElementById('campaign-lista-consent')?.checked;
    if (btn && !btn.querySelector('.amicro-loader')) btn.disabled = !tpl || !qtd || faltaAceite;
}

// === CUSTO DO DISPARO (tarifa por mensagem, por categoria de template) ===
let cachedWhatsappPricingRates = null;

async function getWhatsappPricingRates() {
    if (cachedWhatsappPricingRates) return cachedWhatsappPricingRates;
    try {
        const res = await fetch('/api/settings/whatsapp-pricing');
        const json = await res.json();
        cachedWhatsappPricingRates = json.rates || { MARKETING: 0.3125, UTILITY: 0.0340, AUTHENTICATION: 0.0340 };
    } catch (e) {
        cachedWhatsappPricingRates = { MARKETING: 0.3125, UTILITY: 0.0340, AUTHENTICATION: 0.0340 };
    }
    return cachedWhatsappPricingRates;
}

// Tela de confirmação antes de qualquer disparo em massa — mostra o custo
// estimado (destinatários × tarifa da categoria do template) em vez do
// confirm() nativo do navegador, que não passava informação nenhuma pro
// atendente antes de sair enviando mensagem pra centenas de pacientes.
const DISPATCH_CATEGORY_LABELS = { MARKETING: 'Marketing', UTILITY: 'Utilidade', AUTHENTICATION: 'Autenticação' };

function showDispatchConfirmModal({ templateName, category, recipientCount, costPerMessage }) {
    return new Promise(resolve => {
        const modal = document.getElementById('modalDispatchConfirm');
        const confirmBtn = document.getElementById('dispatch-confirm-btn');
        const cancelBtn = document.getElementById('dispatch-cancel-btn');
        const warningEl = document.getElementById('dispatch-confirm-warning');
        if (!modal || !confirmBtn || !cancelBtn) { resolve(true); return; } // rede de segurança se o modal não existir

        const total = recipientCount * costPerMessage;
        const fmtBRL = (v) => 'R$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

        document.getElementById('dispatch-confirm-template').textContent = templateName;
        document.getElementById('dispatch-confirm-category').textContent = DISPATCH_CATEGORY_LABELS[category] || category;
        document.getElementById('dispatch-confirm-count').textContent = `${recipientCount} paciente${recipientCount === 1 ? '' : 's'}`;
        document.getElementById('dispatch-confirm-rate').textContent = fmtBRL(costPerMessage);
        document.getElementById('dispatch-confirm-total').textContent = fmtBRL(total);
        warningEl.style.display = recipientCount > 200 ? 'block' : 'none';

        const cleanup = (result) => {
            modal.classList.remove('active');
            confirmBtn.removeEventListener('click', onConfirm);
            cancelBtn.removeEventListener('click', onCancel);
            resolve(result);
        };
        const onConfirm = () => cleanup(true);
        const onCancel = () => cleanup(false);

        confirmBtn.addEventListener('click', onConfirm);
        cancelBtn.addEventListener('click', onCancel);
        modal.classList.add('active');
    });
}

// Sincroniza os chips de "tempo de resposta" com o valor guardado no input hidden.
function setAiDelay(btn) {
    const value = btn ? btn.getAttribute('data-delay') : '0';
    const hidden = document.getElementById('whatsapp-ai-delay');
    if (hidden) hidden.value = value;
    document.querySelectorAll('#whatsapp-ai-delay-chips .aix-chip').forEach(c => c.classList.remove('active'));
    if (btn) btn.classList.add('active');
}

function applyAiDelayToChips(seconds) {
    const s = String(parseInt(seconds, 10) || 0);
    const hidden = document.getElementById('whatsapp-ai-delay');
    if (hidden) hidden.value = s;
    const chips = document.querySelectorAll('#whatsapp-ai-delay-chips .aix-chip');
    let matched = false;
    chips.forEach(c => {
        const on = c.getAttribute('data-delay') === s;
        c.classList.toggle('active', on);
        if (on) matched = true;
    });
    if (!matched && chips[0]) chips[0].classList.add('active');
}

const AI_MODE_DESCRIPTIONS = {
    qualificacao: 'Entende a necessidade do lead e passa rápido para um atendente — não fala de preço.',
    vendas: 'Apresenta o procedimento, trata objeções e conduz o lead até aceitar agendar uma avaliação. Passa para o atendente na hora de fechar. Continua sem inventar preço.'
};

// Sincroniza os chips de "modo do agente" com o input hidden + atualiza a descrição.
function setAiMode(btn) {
    const value = btn ? btn.getAttribute('data-mode') : 'qualificacao';
    const hidden = document.getElementById('whatsapp-ai-mode');
    if (hidden) hidden.value = value;
    document.querySelectorAll('#whatsapp-ai-mode-chips .aix-chip').forEach(c => c.classList.remove('active'));
    if (btn) btn.classList.add('active');
    const desc = document.getElementById('whatsapp-ai-mode-desc');
    if (desc) desc.textContent = AI_MODE_DESCRIPTIONS[value] || '';
}

function applyAiModeToChips(mode) {
    const m = mode === 'vendas' ? 'vendas' : 'qualificacao';
    const hidden = document.getElementById('whatsapp-ai-mode');
    if (hidden) hidden.value = m;
    const chips = document.querySelectorAll('#whatsapp-ai-mode-chips .aix-chip');
    chips.forEach(c => c.classList.toggle('active', c.getAttribute('data-mode') === m));
    const desc = document.getElementById('whatsapp-ai-mode-desc');
    if (desc) desc.textContent = AI_MODE_DESCRIPTIONS[m] || '';
}

// Chips de "intervalo" do detector de oportunidades (mesmo padrão de setAiDelay).
function setOppsIntervalo(btn) {
    const value = btn ? btn.getAttribute('data-h') : '8';
    const hidden = document.getElementById('opps-intervalo');
    if (hidden) hidden.value = value;
    document.querySelectorAll('#opps-intervalo-chips .aix-chip').forEach(c => c.classList.remove('active'));
    if (btn) btn.classList.add('active');
}
function applyOppsIntervaloToChips(horas) {
    const h = String(parseInt(horas, 10) || 8);
    const hidden = document.getElementById('opps-intervalo');
    if (hidden) hidden.value = h;
    const chips = document.querySelectorAll('#opps-intervalo-chips .aix-chip');
    let matched = false;
    chips.forEach(c => { const on = c.getAttribute('data-h') === h; c.classList.toggle('active', on); if (on) matched = true; });
    if (!matched && chips[1]) chips[1].classList.add('active'); // cai no "8h"
}
function renderOppsStatus(lastRun) {
    const el = document.getElementById('opps-status');
    if (!el) return;
    if (!lastRun) { el.textContent = 'Ainda não rodou.'; return; }
    const d = parseSqlDate(lastRun);
    el.textContent = d ? ('Última varredura: ' + d.toLocaleString('pt-BR')) : ('Última varredura: ' + lastRun);
}
async function runOppsNow(btn) {
    if (btn) { btn.disabled = true; btn.style.opacity = '0.6'; }
    try {
        const res = await fetch('/api/opps/run', { method: 'POST' });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error || 'Falhou');
        const r = j.result || {};
        await customAlert(
            `Varredura concluída.\nCandidatos: ${r.candidatos ?? 0} · Com intenção: ${r.com_intencao ?? 0} · Analisados pela IA: ${r.analisados ?? 0} · Oportunidades sinalizadas: ${r.sinalizados ?? 0}`,
            'Detector de oportunidades'
        );
        try { const c = await (await fetch('/api/opps/config')).json(); renderOppsStatus(c.last_run); } catch (e) {}
    } catch (e) {
        await customAlert('Erro: ' + e.message, 'Detector de oportunidades');
    } finally {
        if (btn) { btn.disabled = false; btn.style.opacity = ''; }
    }
}

// Horário de atendimento: uma linha por dia (segunda primeiro), índice 0=domingo
// como no backend. Desligar o dia esconde os horários e mostra "Fechado".
const AIX_DIAS_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
function renderHorarioAtendimento(horario) {
    const wrap = document.getElementById('aix-hours');
    if (!wrap) return;
    wrap.innerHTML = [1, 2, 3, 4, 5, 6, 0].map(d => {
        const h = horario[d] || { aberto: false, abre: '08:00', fecha: '18:00' };
        return `
        <div class="aix-hours-row" data-dia="${d}">
            <label class="ui-switch" title="Aberto neste dia">
                <input type="checkbox" class="aix-hours-aberto" ${h.aberto ? 'checked' : ''} onchange="toggleHorarioDia(this)">
                <span class="ui-switch-track"></span>
            </label>
            <span class="aix-hours-day">${AIX_DIAS_SEMANA[d]}</span>
            <span class="aix-hours-times" ${h.aberto ? '' : 'hidden'}>
                <input type="time" class="aix-input aix-hours-abre" value="${h.abre}"> às
                <input type="time" class="aix-input aix-hours-fecha" value="${h.fecha}">
            </span>
            <span class="aix-hours-closed" ${h.aberto ? 'hidden' : ''}>Fechado</span>
        </div>`;
    }).join('');
}
function toggleHorarioDia(input) {
    const row = input.closest('.aix-hours-row');
    row.querySelector('.aix-hours-times').hidden = !input.checked;
    row.querySelector('.aix-hours-closed').hidden = input.checked;
}
function readHorarioAtendimento() {
    const horario = new Array(7);
    document.querySelectorAll('#aix-hours .aix-hours-row').forEach(row => {
        horario[Number(row.dataset.dia)] = {
            aberto: row.querySelector('.aix-hours-aberto').checked,
            abre: row.querySelector('.aix-hours-abre').value,
            fecha: row.querySelector('.aix-hours-fecha').value
        };
    });
    return horario;
}

// Select do template de retomada: lista os templates da Meta com o status ao
// lado, e mantém o salvo na lista mesmo se a Meta não devolver (ex.: excluído).
async function renderRetomadaTemplateSelect(selected, selectId = 'retomada-template') {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    sel.innerHTML = `<option value="${escapeHtml(selected || '')}">${escapeHtml(selected || 'Carregando templates…')}</option>`;
    try {
        const res = await fetch('/api/whatsapp/templates');
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao carregar templates');
        const STATUS = { APPROVED: 'aprovado', PENDING: 'em análise', REJECTED: 'rejeitado', PAUSED: 'pausado', DISABLED: 'desativado' };
        const nomes = [...new Set((json.data || []).map(t => t.name))];
        const statusDe = Object.fromEntries((json.data || []).map(t => [t.name, t.status]));
        if (selected && !nomes.includes(selected)) nomes.unshift(selected);
        sel.innerHTML = nomes.map(n => {
            const st = statusDe[n] ? ` (${STATUS[statusDe[n]] || statusDe[n].toLowerCase()})` : ' (não encontrado na Meta)';
            return `<option value="${escapeHtml(n)}" ${n === selected ? 'selected' : ''}>${escapeHtml(n)}${st}</option>`;
        }).join('');
    } catch (e) {
        console.error('Erro ao carregar templates da retomada:', e);
    }
}

// ============================================================================
// RELATÓRIO DA IA — conversas reais em que a IA respondeu, separadas pelo
// desfecho (rota /api/ai-agent/relatorio, lógica em ia-relatorio.js).
// ============================================================================
const IAREL_TIPOS = {
    sem_resposta: { label: 'Sem resposta', resumo: 'Paciente ficou sem resposta' },
    assumiu: { label: 'Equipe assumiu', resumo: 'Equipe entrou no meio' },
    sumiu: { label: 'Paciente sumiu', resumo: 'Paciente parou de responder' },
    passou: { label: 'IA passou', resumo: 'IA passou para a equipe' },
};
let iarelDados = null;
let iarelFiltro = null;

function openIaRelatorio() {
    closeModals();
    document.getElementById('modalIaRelatorio').classList.add('active');
    loadIaRelatorio(7);
}

async function loadIaRelatorio(dias) {
    document.querySelectorAll('#iarel-dias-chips .aix-chip')
        .forEach(c => c.classList.toggle('active', Number(c.dataset.dias) === Number(dias)));
    const resumoEl = document.getElementById('iarel-resumo');
    const casosEl = document.getElementById('iarel-casos');
    resumoEl.innerHTML = '';
    casosEl.innerHTML = '<div class="iarel-vazio"><span class="amicro-loader"></span> Montando o relatório...</div>';
    iarelFiltro = null;
    try {
        const res = await fetch('/api/ai-agent/relatorio?dias=' + encodeURIComponent(dias));
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro');
        iarelDados = json;
        renderIaRelatorio();
    } catch (e) {
        casosEl.innerHTML = `<div class="iarel-vazio">Não foi possível montar o relatório. ${escapeHtml(e.message || '')}</div>`;
    }
}

function iarelFiltrar(tipo) {
    iarelFiltro = iarelFiltro === tipo ? null : tipo;
    renderIaRelatorio();
}

function iarelQuando(ts) {
    const d = parseSqlDate(ts);
    if (!d) return '';
    return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function renderIaRelatorio() {
    const { resumo, casos } = iarelDados || { resumo: {}, casos: [] };
    const resumoEl = document.getElementById('iarel-resumo');
    resumoEl.innerHTML = Object.entries(IAREL_TIPOS).map(([tipo, t]) => `
        <button type="button" class="iarel-stat${iarelFiltro === tipo ? ' active' : ''}" data-tipo="${tipo}" onclick="iarelFiltrar('${tipo}')">
            <span class="iarel-stat-num">${Number(resumo[tipo] || 0)}</span>
            <span class="iarel-stat-label">${t.resumo}</span>
        </button>`).join('');
    const meta = `<div class="iarel-meta">${Number(resumo.conversas || 0)} conversas com a IA nos últimos ${Number(resumo.dias || 0)} dias · ${Number(resumo.respostas_ia || 0)} respostas da IA${resumo.andamento ? ` · ${Number(resumo.andamento)} em andamento` : ''}</div>`;

    const lista = (casos || []).filter(c => !iarelFiltro || c.tipo === iarelFiltro);
    const casosEl = document.getElementById('iarel-casos');
    if (!lista.length) {
        casosEl.innerHTML = meta + '<div class="iarel-vazio">Nenhum caso neste período.</div>';
        return;
    }
    const linha = (rotulo, itens) => itens && itens.length
        ? `<div class="iarel-linha"><b>${rotulo}</b><span>${itens.map(i => escapeHtml(i.texto)).join('<br>')}</span></div>` : '';
    casosEl.innerHTML = meta + lista.map((c, idx) => {
        const t = IAREL_TIPOS[c.tipo] || { label: c.tipo };
        const nome = c.nome || c.phone;
        const extra = c.tipo === 'sem_resposta' && c.ia_passou ? ' · IA já tinha passado' : '';
        return `
        <div class="iarel-caso">
            <div class="iarel-caso-top">
                <span class="iarel-caso-nome">${escapeHtml(nome)}</span>
                <span class="iarel-tag" data-tipo="${c.tipo}">${t.label}${extra}</span>
                <span class="iarel-caso-quando">${iarelQuando(c.quando)}</span>
            </div>
            ${linha('Paciente', c.paciente)}
            ${linha('IA', c.ia ? [c.ia] : [])}
            ${linha(c.atendente ? 'Equipe (' + escapeHtml(c.atendente) + ')' : 'Equipe', c.humano)}
            <div class="iarel-caso-acoes"><button type="button" onclick="iarelAbrir(${idx})"><i class="fa-brands fa-whatsapp"></i> Abrir conversa</button></div>
        </div>`;
    }).join('');
    casosEl._lista = lista;
}

function iarelAbrir(idx) {
    const c = (document.getElementById('iarel-casos')._lista || [])[idx];
    if (!c) return;
    closeModals();
    notifOpenChat(c.phone);
}

async function openWhatsappAiSettingsModal() {
    try {
        const [toggleRes, contextRes, oppsRes, horarioRes, retomadaRes] = await Promise.all([
            fetch('/api/settings/whatsapp-ai'),
            fetch('/api/settings/whatsapp-ai-context'),
            fetch('/api/opps/config'),
            fetch('/api/settings/horario-atendimento'),
            fetch('/api/settings/retomada')
        ]);
        const toggleJson = await toggleRes.json();
        const contextJson = await contextRes.json();
        document.getElementById('whatsapp-ai-global-toggle').checked = !!toggleJson.enabled;
        document.getElementById('whatsapp-ai-context-textarea').value = contextJson.context || '';
        applyAiDelayToChips(toggleJson.delaySeconds);
        applyAiModeToChips(toggleJson.mode);
        const humanEl = document.getElementById('whatsapp-ai-human');
        const typingEl = document.getElementById('whatsapp-ai-typing');
        const visionEl = document.getElementById('whatsapp-ai-vision');
        const audioEl = document.getElementById('whatsapp-ai-audio');
        const mediaEl = document.getElementById('whatsapp-ai-media');
        if (humanEl) humanEl.checked = toggleJson.human !== false;   // liga por padrão
        if (typingEl) typingEl.checked = toggleJson.typing !== false;
        if (visionEl) visionEl.checked = toggleJson.vision !== false;
        if (audioEl) audioEl.checked = toggleJson.audio !== false;
        if (mediaEl) mediaEl.checked = !!toggleJson.media;            // desliga por padrão
        const agendaEl = document.getElementById('whatsapp-ai-agenda');
        if (agendaEl) agendaEl.checked = !!toggleJson.agenda;         // desliga por padrão
        const agendarEl = document.getElementById('whatsapp-ai-agendar');
        if (agendarEl) agendarEl.checked = !!toggleJson.agendar;      // desliga por padrão
        renderRetomadaTemplateSelect(toggleJson.retornoTemplate || '', 'whatsapp-ai-retorno-template');

        try {
            const oppsJson = await oppsRes.json();
            const oc = oppsJson.config || {};
            const at = document.getElementById('opps-ativo');
            if (at) at.checked = oc.ativo !== false;
            applyOppsIntervaloToChips(oc.intervalo_horas);
            const pw = document.getElementById('opps-palavras');
            if (pw) pw.value = oc.palavras_chave || '';
            renderOppsStatus(oppsJson.last_run);
        } catch (e) { console.error('Erro ao buscar config de oportunidades:', e); }

        try {
            renderHorarioAtendimento((await horarioRes.json()).horario || []);
            const rc = (await retomadaRes.json()).config || {};
            document.getElementById('retomada-ativo').checked = rc.ativo !== false;
            document.getElementById('retomada-instrucoes').value = rc.instrucoes || '';
            renderRetomadaTemplateSelect(rc.template_name || '');
        } catch (e) { console.error('Erro ao buscar horário/retomada:', e); }
    } catch (e) {
        console.error('Erro ao buscar configuração da IA:', e);
    }
    document.getElementById('modalWhatsappAiSettings').classList.add('active');
    if (typeof iafCarregar === 'function') iafCarregar();
    if (typeof iajCarregar === 'function') iajCarregar();
}

async function saveWhatsappAiSettings() {
    const enabled = document.getElementById('whatsapp-ai-global-toggle').checked;
    const context = document.getElementById('whatsapp-ai-context-textarea').value;
    const delaySeconds = parseInt((document.getElementById('whatsapp-ai-delay') || {}).value, 10) || 0;
    const mode = (document.getElementById('whatsapp-ai-mode') || {}).value || 'qualificacao';
    const human = !!(document.getElementById('whatsapp-ai-human') || {}).checked;
    const typing = !!(document.getElementById('whatsapp-ai-typing') || {}).checked;
    const vision = !!(document.getElementById('whatsapp-ai-vision') || {}).checked;
    const audio = !!(document.getElementById('whatsapp-ai-audio') || {}).checked;
    const media = !!(document.getElementById('whatsapp-ai-media') || {}).checked;
    const agenda = !!(document.getElementById('whatsapp-ai-agenda') || {}).checked;
    const agendar = !!(document.getElementById('whatsapp-ai-agendar') || {}).checked;
    const retornoTemplate = (document.getElementById('whatsapp-ai-retorno-template') || {}).value || '';
    const oppsAtivo = !!(document.getElementById('opps-ativo') || {}).checked;
    const oppsIntervalo = parseInt((document.getElementById('opps-intervalo') || {}).value, 10) || 8;
    const oppsPalavras = (document.getElementById('opps-palavras') || {}).value || '';
    const horario = readHorarioAtendimento();
    const retomada = {
        ativo: !!(document.getElementById('retomada-ativo') || {}).checked,
        template_name: (document.getElementById('retomada-template') || {}).value || '',
        instrucoes: (document.getElementById('retomada-instrucoes') || {}).value || ''
    };
    try {
        const [toggleRes, contextRes, oppsRes, horarioRes, retomadaRes] = await Promise.all([
            fetch('/api/settings/whatsapp-ai', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ enabled, delaySeconds, mode, human, typing, vision, audio, media, agenda, agendar, retornoTemplate })
            }),
            fetch('/api/settings/whatsapp-ai-context', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ context })
            }),
            fetch('/api/opps/config', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ativo: oppsAtivo, intervalo_horas: oppsIntervalo, palavras_chave: oppsPalavras })
            }),
            fetch('/api/settings/horario-atendimento', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ horario })
            }),
            fetch('/api/settings/retomada', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(retomada)
            })
        ]);
        const toggleJson = await toggleRes.json();
        const contextJson = await contextRes.json();
        if (!toggleRes.ok) throw new Error(toggleJson.error || 'Erro ao salvar interruptor da IA');
        if (!contextRes.ok) throw new Error(contextJson.error || 'Erro ao salvar contexto da IA');
        if (!oppsRes.ok) { const oj = await oppsRes.json().catch(() => ({})); throw new Error(oj.error || 'Erro ao salvar detector de oportunidades'); }
        if (!horarioRes.ok) { const hj = await horarioRes.json().catch(() => ({})); throw new Error(hj.error || 'Erro ao salvar horário de atendimento'); }
        if (!retomadaRes.ok) { const rj = await retomadaRes.json().catch(() => ({})); throw new Error(rj.error || 'Erro ao salvar retomada'); }
        closeModals();
        await customAlert('Configuração do agente de IA atualizada!', 'Salvo com Sucesso');
    } catch (e) {
        await customAlert('Erro ao salvar: ' + e.message, 'Erro');
    }
}

async function openWhatsappPricingEditor() {
    const rates = await getWhatsappPricingRates();
    document.getElementById('pricing-marketing').value = rates.MARKETING;
    document.getElementById('pricing-utility').value = rates.UTILITY;
    document.getElementById('pricing-authentication').value = rates.AUTHENTICATION;
    document.getElementById('modalWhatsappPricing').classList.add('active');
}

async function saveWhatsappPricingEditor() {
    const marketing = document.getElementById('pricing-marketing').value;
    const utility = document.getElementById('pricing-utility').value;
    const authentication = document.getElementById('pricing-authentication').value;

    try {
        const res = await fetch('/api/settings/whatsapp-pricing', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ MARKETING: marketing, UTILITY: utility, AUTHENTICATION: authentication })
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao salvar tarifas');
        cachedWhatsappPricingRates = json.rates;
        closeModals();
        await customAlert('Tarifas atualizadas!', 'Tarifas Salvas');
    } catch (e) {
        await customAlert('Erro ao salvar tarifas: ' + e.message, 'Erro');
    }
}

// target_column do histórico ("col-orcado", "stage:<funil>:<etapa>", "audience:<id>",
// "relacionamento:<tipo>", com " · anúncio: ..." no fim quando segmentado) -> texto legível.
function dispatchTargetLabel(raw) {
    if (!raw) return '—';
    const [base, ...resto] = String(raw).split(' · anúncio: ');
    let label = base;
    if (base === 'all') label = 'Todos os leads';
    else if (base.startsWith('lista:')) label = `Lista: ${base.slice(6)}`;
    else if (base.startsWith('audience:')) label = (cachedAudiences.find(a => a.id === base.slice(9)) || {}).name || 'Público salvo';
    else if (base.startsWith('relacionamento:')) label = `Relacionamento (${base.slice(15)})`;
    else if (base.startsWith('stage:')) { const [, pid, sid] = base.split(':'); label = (kanbanStageInfo(sid, pid) || {}).label || sid; }
    else if (/^(col-|stg_)/.test(base)) label = (kanbanStageInfo(base) || {}).label || base;
    return resto.length ? `${label} · ${resto.join(' · anúncio: ')}` : label;
}

async function loadDispatchHistory() {
    const box = document.getElementById('dispatch-history-list');
    if (!box) return;
    try {
        const res = await fetch('/api/whatsapp/dispatches');
        const json = await res.json();
        const dispatches = json.dispatches || [];
        if (dispatches.length === 0) {
            box.innerHTML = `<div class="utm-empty-state" style="padding: 1rem;"><span>Nenhum disparo registrado ainda.</span></div>`;
            return;
        }
        box.innerHTML = `
            <table style="width: 100%; border-collapse: collapse; font-size: 0.82rem;">
                <thead>
                    <tr style="text-align: left; color: var(--text-muted); border-bottom: 1px solid var(--border-color);">
                        <th style="padding: 0.5rem;">Data</th>
                        <th style="padding: 0.5rem;">Template</th>
                        <th style="padding: 0.5rem;">Categoria</th>
                        <th style="padding: 0.5rem;">Público</th>
                        <th style="padding: 0.5rem; text-align: right;">Enviados</th>
                        <th style="padding: 0.5rem; text-align: right;">Custo</th>
                    </tr>
                </thead>
                <tbody>
                    ${dispatches.map(d => `
                        <tr style="border-bottom: 1px solid var(--border-color);">
                            <td style="padding: 0.5rem; color: var(--text-muted);">${new Date(d.created_at).toLocaleString('pt-BR')}</td>
                            <td style="padding: 0.5rem; color: var(--text-main);">${escapeHtml(d.template_name || '')}</td>
                            <td style="padding: 0.5rem; color: var(--text-muted);">${escapeHtml(d.category || '')}</td>
                            <td style="padding: 0.5rem; color: var(--text-muted);">${escapeHtml(dispatchTargetLabel(d.target_column))}</td>
                            <td style="padding: 0.5rem; text-align: right; color: var(--text-main);">${d.success_count}/${d.total_leads}</td>
                            <td style="padding: 0.5rem; text-align: right; color: var(--accent-success); font-weight: 600;">R$ ${Number(d.cost_total || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `;
    } catch (e) {
        box.innerHTML = `<div class="utm-empty-state" style="padding: 1rem;"><span>Erro ao carregar histórico de disparos.</span></div>`;
    }
}

async function startCampaign() {
    const selectEl = document.getElementById('campaign-template-select');
    const selectedValue = selectEl ? selectEl.value : '';
    if (!selectedValue) {
        alert("Selecione um template aprovado!");
        return;
    }
    // O idioma vem junto no value (formato "nome|idioma") — não é mais escolhido
    // à parte, pra não repetir o erro de mandar um idioma que o template não tem.
    const [templateName, languageCode] = selectedValue.split('|');

    // Se o corpo do template tem variável — numérica tipo "Olá {{1}}" ou nomeada tipo
    // "Oi {{customer_name}}" (formato mais novo da Meta) — a API exige um parâmetro
    // pra cada uma, sem isso o envio falha com o erro #132000 "Number of parameters
    // does not match". Hoje só suportamos o caso mais comum (uma variável = nome do
    // lead); templates com mais de uma são bloqueados aqui pra não mandar disparo
    // pela metade pra centenas de leads.
    const selectedTemplate = cachedWhatsappTemplates.find(t => t.name === templateName && t.language === languageCode);
    // Categoria vem pronta da Meta (MARKETING/UTILITY/AUTHENTICATION) — desde jan/2026
    // ela cobra por mensagem enviada, tarifa fixa por categoria, então já dá pra saber
    // o custo antes mesmo de enviar. UTILITY como fallback (tarifa mais baixa) se a
    // categoria não vier por algum motivo.
    const templateCategory = (selectedTemplate && selectedTemplate.category) || 'UTILITY';
    const pricingRates = await getWhatsappPricingRates();
    const costPerMessage = pricingRates[templateCategory] ?? pricingRates.UTILITY;
    const bodyComponent = selectedTemplate ? (selectedTemplate.components || []).find(c => c.type === 'BODY') : null;
    const bodyVarMatches = bodyComponent && bodyComponent.text ? (bodyComponent.text.match(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g) || []) : [];
    const bodyVarCount = bodyVarMatches.length;
    // Nome do parâmetro se for variável nomeada (ex: "customer_name"); undefined se
    // for posicional (ex: "1") — a Meta exige "parameter_name" só no formato nomeado.
    const bodyVarName = bodyVarMatches[0] ? bodyVarMatches[0].replace(/[{}\s]/g, '') : null;
    const isNamedParam = bodyVarName && !/^\d+$/.test(bodyVarName);
    if (bodyVarCount > 1) {
        alert(`O template "${templateName}" tem ${bodyVarCount} variáveis no corpo. Disparo em massa hoje só suporta templates sem variável ou com uma única variável (preenchida com o nome do lead).`);
        return;
    }

    const targetCol = document.getElementById('campaign-target').value;
    const btn = document.getElementById('btn-start-campaign');
    const logBox = document.getElementById('campaign-log');
    const statusText = document.getElementById('campaign-status');
    const progressText = document.getElementById('campaign-progress-text');
    const progressBar = document.getElementById('campaign-progress-bar');
    const ehLista = targetCol === 'lista';
    if (ehLista && !document.getElementById('campaign-lista-consent')?.checked) {
        await customAlert('Confirme que as pessoas da lista aceitaram receber mensagens da clínica.', 'Falta confirmar');
        return;
    }
    const adSegment = ehLista ? null : readCampaignAdSegment();
    const adSegLabel = ehLista ? '' : adSegmentLabel(adSegment);

    // Com segmento de anúncio, "Todos os Leads" vira "todos dessa campanha" — não é o disparo geral.
    if (targetCol === 'all' && !adSegment.campaign) {
        if (!confirm("Tem certeza que deseja disparar para TODOS os leads cadastrados? Isso pode gerar custos na API da Meta.")) {
            return;
        }
    }

    // ===== PROTEÇÕES ANTI-BLOQUEIO DA CONTA META =====
    // 1) Opt-out do lead. 2) Exige conversa real por WhatsApp (opt-in confirmado).
    // 3) Não repete o mesmo template pra quem já recebeu, se a caixinha estiver marcada.
    const skipRepeatedEl = document.getElementById('campaign-skip-repeated');
    const skipRepeated = skipRepeatedEl ? skipRepeatedEl.checked : true;

    let optedOutCount = 0, noHistoryCount = 0, repeatedCount = 0, targetLeads = [];
    try {
        const result = await getEligibleCampaignLeads(targetCol, templateName, skipRepeated, adSegment);
        targetLeads = result.eligible;
        optedOutCount = result.optedOutCount;
        noHistoryCount = result.noHistoryCount;
        repeatedCount = result.repeatedCount;
    } catch (e) {
        console.error('Não foi possível checar elegibilidade dos leads antes da campanha:', e);
        await customAlert('Não foi possível verificar quais leads são elegíveis pra essa campanha. Por segurança, o disparo foi cancelado — tente novamente.', 'Disparo cancelado');
        return;
    }

    if (targetLeads.length === 0) {
        await customAlert("Nenhum lead elegível: todos já receberam esse template, nunca conversaram por WhatsApp, ou pediram pra não receber campanhas.", 'Nenhum lead elegível');
        return;
    }

    // 4) Respeita o limite escolhido no slider "Quantidade de Leads" — corta a lista
    // pros N primeiros elegíveis, pra permitir disparos em lotes controlados.
    const limitSlider = document.getElementById('campaign-lead-limit');
    const leadLimit = limitSlider ? parseInt(limitSlider.value, 10) : targetLeads.length;
    const cutByLimit = leadLimit > 0 && leadLimit < targetLeads.length;
    if (cutByLimit) {
        targetLeads = targetLeads.slice(0, leadLimit);
    }

    let confirmMsg = `Você está prestes a disparar o template "${templateName}" para ${targetLeads.length} leads.`;
    if (ehLista) confirmMsg += `\nLista importada: ${escapeHtml(campaignLista.arquivo)}.`;
    if (adSegLabel) confirmMsg += `\nSó leads que vieram de: ${adSegLabel}.`;
    if (optedOutCount > 0) confirmMsg += `\n${optedOutCount} lead(s) pulado(s) por terem pedido pra não receber campanhas.`;
    if (noHistoryCount > 0) confirmMsg += `\n${noHistoryCount} lead(s) pulado(s) por nunca terem mandado mensagem no WhatsApp (sem opt-in confirmado).`;
    if (repeatedCount > 0) confirmMsg += `\n${repeatedCount} lead(s) pulado(s) por já terem recebido esse template antes.`;
    if (cutByLimit) confirmMsg += `\nLimitado a ${leadLimit} leads pelo slider de quantidade.`;
    if (targetLeads.length > 200) {
        confirmMsg += `\n\n⚠️ Esse volume é grande. Contas novas/não verificadas na Meta têm limite de 250 mensagens/dia — disparar tudo de uma vez pode estourar seu limite ou derrubar sua nota de qualidade. Considere dividir em lotes menores ao longo do dia.`;
    }
    confirmMsg += '\nContinuar?';

    if (!await customConfirm(confirmMsg, 'Disparar Campanha')) {
        return;
    }

    const costText = document.getElementById('campaign-cost-text');
    await dispatchTemplateCampaign(targetLeads, {
        templateName, languageCode, templateCategory, costPerMessage,
        bodyVarCount, isNamedParam, bodyVarName,
        targetLabel: ehLista ? `lista:${campaignLista.arquivo}`.slice(0, 250) : adSegLabel ? `${targetCol} · anúncio: ${adSegLabel}`.slice(0, 250) : targetCol,
        els: { btn, logBox, statusText, progressText, progressBar, costText }
    });
}

// Motor genérico de disparo de template em massa, extraído de startCampaign() pra
// poder ser reaproveitado por qualquer tela que precise mandar o mesmo template pra
// uma lista de destinatários (ex: campanhas de reativação de Faltantes/Sumidos/
// Pós-venda/Aniversariantes, que não vêm do Kanban de leads).
// recipients: [{ id, nome, telefone }]. els: { btn, logBox, statusText, progressText,
// progressBar, costText? }. onResult(recipient, success) é chamado após cada envio,
// opcional — usado por quem chama pra registrar "contactado" só em sucesso real.
async function dispatchTemplateCampaign(recipients, opts) {
    const {
        templateName, languageCode, templateCategory, costPerMessage,
        bodyVarCount, isNamedParam, bodyVarName, targetLabel, els, onResult
    } = opts;
    const { btn, logBox, statusText, progressText, progressBar, costText } = els;

    const originalBtnHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="amicro-loader"><span></span><span></span><span></span></span> Disparando...';
    logBox.innerHTML = `<div>Iniciando campanha para ${recipients.length} leads...</div>`;
    statusText.innerText = "Em progresso...";
    statusText.style.color = "var(--accent-info)";
    progressBar.style.transform = 'scaleX(0)';

    let successCount = 0;
    let failCount = 0;
    let costTotal = 0;
    if (costText) costText.innerText = 'Custo até agora: R$ 0,00';

    for (let i = 0; i < recipients.length; i++) {
        const lead = recipients[i];
        let phone = String(lead.telefone || '').replace(/\D/g, '');
        if (!phone.startsWith('55') && phone.length <= 11) {
            phone = '55' + phone;
        }

        let success = false;
        try {
            const res = await fetch('/api/whatsapp/send', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    to: phone,
                    isTemplate: true,
                    templateName: templateName,
                    languageCode: languageCode,
                    templateParams: bodyVarCount === 1
                        ? [{ text: lead.nome || 'Cliente', parameter_name: isNamedParam ? bodyVarName : undefined }]
                        : undefined,
                    message: "template" // Placeholder required by backend
                })
            });

            const data = await res.json();
            if (data.success) {
                success = true;
                successCount++;
                costTotal += costPerMessage;
                if (costText) costText.innerText = 'Custo até agora: R$ ' + costTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                logBox.innerHTML += `<div style="color: var(--accent-success);">[OK] ${lead.nome} (${phone})</div>`;
            } else {
                failCount++;
                logBox.innerHTML += `<div style="color: var(--accent-danger);">[FALHA] ${lead.nome} (${phone}): ${data.error || 'Erro'}</div>`;
            }
        } catch (e) {
            failCount++;
            logBox.innerHTML += `<div style="color: var(--accent-danger);">[FALHA] ${lead.nome} (${phone}): ${e.message}</div>`;
        }

        if (typeof onResult === 'function') {
            try { onResult(lead, success); } catch (e) { console.error('Erro no callback pós-envio:', e); }
        }

        const pct = Math.round(((i + 1) / recipients.length) * 100);
        progressBar.style.transform = `scaleX(${(pct / 100).toFixed(3)})`;
        progressText.innerText = `${i + 1} / ${recipients.length} processados`;
        logBox.scrollTop = logBox.scrollHeight;

        // Rate limit: ~1-1.6s entre mensagens, com variação, pra não ter um padrão
        // perfeitamente robótico de envio (um dos sinais que a Meta usa pra detectar spam).
        const jitterDelay = 1000 + Math.floor(Math.random() * 600);
        await new Promise(r => setTimeout(r, jitterDelay));
    }

    btn.disabled = false;
    btn.innerHTML = originalBtnHtml;
    statusText.innerText = `Concluído: ${successCount} Sucessos, ${failCount} Falhas.`;
    statusText.style.color = failCount === 0 ? "var(--accent-success)" : "var(--accent-warning)";
    logBox.innerHTML += `<div><strong>Campanha finalizada!</strong></div>`;
    logBox.scrollTop = logBox.scrollHeight;

    try {
        await fetch('/api/whatsapp/dispatches', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                template_name: templateName,
                category: templateCategory,
                target_column: targetLabel,
                total_leads: recipients.length,
                success_count: successCount,
                fail_count: failCount,
                cost_total: costTotal
            })
        });
        if (typeof loadDispatchHistory === 'function') loadDispatchHistory();
    } catch (e) {
        console.error('Erro ao salvar disparo no histórico:', e);
    }

    return { successCount, failCount, costTotal };
}

// === TEMPLATES DE MENSAGEM (Meta) ===
let cachedWhatsappTemplates = [];

const TEMPLATE_STATUS_INFO = {
    APPROVED: { label: 'Aprovado', color: 'var(--accent-success)' },
    PENDING: { label: 'Pendente', color: 'var(--accent-warning)' },
    REJECTED: { label: 'Rejeitado', color: 'var(--accent-danger)' },
    PAUSED: { label: 'Pausado', color: 'var(--accent-warning)' },
    DISABLED: { label: 'Desativado', color: 'var(--text-muted)' }
};

async function loadWhatsappTemplates() {
    const listEl = document.getElementById('templates-list');
    const selectEl = document.getElementById('campaign-template-select');
    if (listEl) listEl.innerHTML = `<div class="utm-empty-state" style="flex: 1; justify-content: center;"><span class="amicro-loader" style="font-size: 1.6rem;"><span></span><span></span><span></span></span><span>Carregando templates...</span></div>`;

    try {
        const res = await fetch('/api/whatsapp/templates');
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao carregar templates');

        cachedWhatsappTemplates = json.data || [];
        renderWhatsappTemplatesList();
        renderCampaignTemplateSelect();
    } catch (e) {
        const isWabaMissing = /META_WABA_ID/i.test(e.message || '');
        if (listEl) listEl.innerHTML = `
            <div class="utm-empty-state" style="flex: 1; justify-content: center;">
                <i class="fa-solid fa-triangle-exclamation" style="font-size: 1.8rem; color: var(--accent-danger);"></i>
                <strong style="color: var(--text-main); font-size: 0.92rem;">Não foi possível carregar os templates</strong>
                <span style="max-width: 360px;">${escapeHtml(e.message)}</span>
                ${isWabaMissing ? `<span style="max-width: 360px; font-size: 0.76rem;">Precisa cadastrar o <code style="background: rgba(255,255,255,0.06); padding: 0.1rem 0.4rem; border-radius: 4px;">META_WABA_ID</code> (ID da conta comercial do WhatsApp) no <code style="background: rgba(255,255,255,0.06); padding: 0.1rem 0.4rem; border-radius: 4px;">.env</code> do servidor.</span>` : ''}
            </div>`;
        if (selectEl) selectEl.innerHTML = '<option value="">Falha ao carregar templates</option>';
    }
}

function renderWhatsappTemplatesList() {
    const listEl = document.getElementById('templates-list');
    if (!listEl) return;

    // Só exibe os templates ativos (aprovados pela Meta) — criação/edição agora é
    // feita direto no Gerenciador de Templates do Facebook, não mais por aqui.
    const activeTemplates = cachedWhatsappTemplates.filter(t => t.status === 'APPROVED');

    if (activeTemplates.length === 0) {
        listEl.innerHTML = `
            <div class="utm-empty-state" style="flex: 1; justify-content: center;">
                <i class="fa-regular fa-file-lines" style="font-size: 1.8rem;"></i>
                <strong style="color: var(--text-main); font-size: 0.92rem;">Nenhum template ativo ainda</strong>
                <span style="max-width: 320px;">Crie e aprove um template no Gerenciador da Meta clicando em "Criar no Facebook" acima — ele aparece aqui assim que for aprovado.</span>
            </div>`;
        return;
    }

    listEl.innerHTML = activeTemplates.map(t => {
        const info = TEMPLATE_STATUS_INFO[t.status] || { label: t.status, color: 'var(--text-muted)' };
        const bodyComp = (t.components || []).find(c => c.type === 'BODY');
        return `
        <div style="background: var(--bg-main); border: 1px solid var(--border-color); border-radius: 8px; padding: 0.7rem 0.9rem; display: flex; align-items: center; gap: 0.8rem;">
            <div style="flex: 1; min-width: 0;">
                <div style="display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                    <strong style="color: var(--text-main); font-size: 0.88rem;">${escapeHtml(t.name)}</strong>
                    <span style="font-size: 0.68rem; font-weight: 700; color: ${info.color}; background: rgba(255,255,255,0.06); padding: 0.1rem 0.5rem; border-radius: 20px;">${info.label}</span>
                    <span style="font-size: 0.7rem; color: var(--text-muted);">${escapeHtml(t.category || '')} · ${escapeHtml(t.language || '')}</span>
                </div>
                ${bodyComp ? `<div style="font-size: 0.78rem; color: var(--text-muted); margin-top: 0.25rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(bodyComp.text || '')}</div>` : ''}
            </div>
            <button type="button" onclick="deleteWhatsappTemplate('${t.name.replace(/'/g, "\\'")}')" title="Excluir template" style="background: none; border: none; color: var(--accent-danger); cursor: pointer; padding: 0.35rem; flex-shrink: 0;"><i class="fa-solid fa-trash"></i></button>
        </div>`;
    }).join('');
}

function renderCampaignTemplateSelect() {
    const selectEl = document.getElementById('campaign-template-select');
    if (!selectEl) return;

    const approved = cachedWhatsappTemplates.filter(t => t.status === 'APPROVED');
    if (approved.length === 0) {
        selectEl.innerHTML = '<option value="">Nenhum template aprovado ainda</option>';
        return;
    }
    const CATEGORIA = { MARKETING: 'Marketing', UTILITY: 'Utilidade', AUTHENTICATION: 'Autenticação' };
    const current = selectEl.value;
    selectEl.innerHTML = approved.map(t => `<option value="${escapeHtml(t.name)}|${escapeHtml(t.language)}">${escapeHtml(t.name.replace(/_/g, ' '))} · ${escapeHtml(CATEGORIA[t.category] || t.category || '')} (${escapeHtml(t.language)})</option>`).join('');
    if ([...selectEl.options].some(o => o.value === current)) selectEl.value = current;
    if (typeof updateDispatchSummary === 'function') updateDispatchSummary();
}

async function deleteWhatsappTemplate(name) {
    if (!await customConfirm(`Excluir o template "${name}" da Meta? Essa ação não pode ser desfeita.`, 'Excluir Template')) return;
    try {
        const res = await fetch(`/api/whatsapp/templates/${encodeURIComponent(name)}`, { method: 'DELETE' });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao excluir template');
        if (typeof showToast === 'function') showToast('Template excluído.', 'success');
        await loadWhatsappTemplates();
    } catch (e) {
        alert(e.message);
    }
}


// === CONTROLE DE MENU DE OPÇÕES DO CARD (⋮ e botão direito) ===
let activeCardMenuId = null;

function closeCardMenu() {
    const menu = document.getElementById('card-global-dropdown');
    if (menu) menu.style.display = 'none';
    activeCardMenuId = null;
}

// Núcleo: mostra o menu numa coordenada da viewport (menu é position:fixed).
function showCardMenu(leadId, x, y) {
    const menu = document.getElementById('card-global-dropdown');
    if (!menu) return;
    activeCardMenuId = leadId;

    const lead = leads.find(l => l.id === leadId);

    // volta pra visão principal (some o submenu de etiquetas)
    const main = document.getElementById('card-ctx-main');
    const tags = document.getElementById('card-ctx-tags');
    if (main) main.style.display = 'flex';
    if (tags) { tags.style.display = 'none'; tags.innerHTML = ''; }

    // item Orçamento só quando faz sentido
    const orcItem = document.getElementById('card-menu-item-orc');
    if (orcItem) {
        const show = lead && (lead.column === 'col-orcado' || parseOrcamentoArray(lead.orcamento).length > 0);
        orcItem.style.display = show ? 'flex' : 'none';
    }
    // rótulo do "avançar" com o nome da próxima etapa
    const avLabel = document.getElementById('card-ctx-avancar-label');
    if (avLabel && lead) {
        const next = nextStageFor(lead);
        avLabel.textContent = next ? `Mover p/ ${getStageMeta(next, leadPipelineId(lead)).nome}` : 'Já na última etapa';
        avLabel.parentElement.disabled = !next;
    }

    menu.style.display = 'block';
    // mede depois de exibir pra saber o tamanho real e não estourar a tela
    const r = menu.getBoundingClientRect();
    let left = x, top = y;
    if (left + r.width > window.innerWidth - 8) left = window.innerWidth - r.width - 8;
    if (top + r.height > window.innerHeight - 8) top = window.innerHeight - r.height - 8;
    menu.style.left = Math.max(8, left) + 'px';
    menu.style.top = Math.max(8, top) + 'px';
}

window.toggleCardDropdown = function(event, leadId) {
    event.preventDefault();
    event.stopPropagation();
    const menu = document.getElementById('card-global-dropdown');
    if (!menu) return;
    if (menu.style.display === 'block' && activeCardMenuId === leadId) { closeCardMenu(); return; }
    const rect = event.currentTarget.getBoundingClientRect();
    showCardMenu(leadId, rect.left - 170, rect.bottom + 4);
};

// Botão direito em cima do card abre o mesmo menu, no cursor.
window.openCardContextMenu = function(event, leadId) {
    event.preventDefault();
    event.stopPropagation();
    showCardMenu(leadId, event.clientX, event.clientY);
};

// Fecha ao clicar/right-click fora
['click', 'contextmenu'].forEach(evt => document.addEventListener(evt, function(e) {
    const menu = document.getElementById('card-global-dropdown');
    if (!menu || menu.style.display !== 'block') return;
    if (menu.contains(e.target)) return;
    if (e.target.closest && e.target.closest('.card-options-btn')) return;
    if (evt === 'contextmenu' && e.target.closest && e.target.closest('.card')) return; // deixa o card reabrir
    closeCardMenu();
}));

window.triggerCardAction = async function(action) {
    const leadId = activeCardMenuId;
    if (!leadId) return;
    const lead = leads.find(l => l.id === leadId);
    if (!lead) return;

    // Etiquetas e Funil abrem um submenu — não fecham o menu.
    if (action === 'etiquetas') { renderCardCtxTags(leadId); return; }
    if (action === 'funil') { renderCardCtxPipelines(leadId); return; }

    closeCardMenu();

    if (action === 'chat') {
        openLeadChat(lead.telefone, lead.nome);
    } else if (action === 'ficha') {
        openNotesModal(leadId);
    } else if (action === 'orcamento') {
        openOrcamentoModal(leadId);
    } else if (action === 'proxima') {
        if (typeof abrirProximaAcao === 'function') abrirProximaAcao(leadId);
    } else if (action === 'avancar') {
        advanceLeadStage(leadId);
    } else if (action === 'inativar') {
        if (await customConfirm(`Inativar "${lead.nome || 'este lead'}"? Ele vai para Follow Up e o agente de IA para de responder essa conversa.`, 'Inativar lead')) {
            inativarLead(leadId);
        }
    } else if (action === 'excluir') {
        deleteLead(leadId);
    }
};

// Move o lead pra próxima etapa do funil, com os mesmos modais do drag-and-drop.
async function advanceLeadStage(leadId) {
    const lead = leads.find(l => l.id === leadId);
    if (!lead) return;
    const target = nextStageFor(lead);
    if (!target) {
        showToast('Este lead já está na última etapa.', 'success');
        return;
    }
    lead.column = target;
    renderBoard();
    await updateLeadColumnOnServer(leadId, target);
    if (target === 'col-agendado') { celebrateAgendamento(); setTimeout(() => openAgendamentoModal(leadId), 400); }
    else if (target === 'col-orcado' && typeof openOrcamentoModal === 'function') { openOrcamentoModal(leadId); }
    else if (target === 'col-ganho') { openNotesModal(leadId); }
}

async function inativarLead(leadId) {
    const lead = leads.find(l => l.id === leadId);
    if (!lead) return;
    if (lead.column !== 'col-perdido') { lead.parou_em = lead.column; lead.parou_em_at = new Date().toISOString(); }
    lead.column = 'col-perdido';
    lead.ai_enabled = 0;
    renderBoard();
    try {
        await fetch(`/api/leads/${leadId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ column_id: 'col-perdido', ai_enabled: 0 })
        });
        showToast('Lead movido para Follow Up e IA desligada.', 'success');
    } catch (e) {
        showToast('Falha ao inativar o lead.', 'danger');
    }
}

window.backToCardCtxMain = function() {
    const main = document.getElementById('card-ctx-main');
    const box = document.getElementById('card-ctx-tags');
    if (box) { box.style.display = 'none'; box.innerHTML = ''; }
    if (main) main.style.display = 'flex';
};

// Submenu de etiquetas dentro do menu de contexto.
function renderCardCtxTags(leadId) {
    const lead = leads.find(l => l.id === leadId);
    const main = document.getElementById('card-ctx-main');
    const box = document.getElementById('card-ctx-tags');
    if (!lead || !box) return;
    const all = (typeof getAvailableTags === 'function') ? getAvailableTags() : (window.availableTags || []);
    const current = new Set((lead.tags || '').split(',').map(t => t.trim()).filter(Boolean));

    box.innerHTML = `
        <div class="card-ctx-tags-head">
            <button type="button" onclick="backToCardCtxMain()" title="Voltar"><i class="fa-solid fa-chevron-left"></i></button>
            <span><i class="fa-solid fa-tags"></i> Etiquetas</span>
        </div>
        ${all.map(t => {
            const on = current.has(t.id);
            return `<button type="button" class="card-ctx-tag" aria-checked="${on}" onclick="toggleCardCtxTag('${leadId}','${t.id}', this)">
                <i class="fa-solid fa-check card-ctx-tag-check"></i>
                <span class="card-ctx-tag-badge" style="background:${t.bg || 'transparent'};color:${t.color || 'inherit'};border-color:${t.border || t.color || 'var(--border-color)'};">${escapeHtml(t.label || t.id)}</span>
            </button>`;
        }).join('') || '<div style="padding:0.6rem;color:var(--text-muted);font-size:0.8rem;">Nenhuma etiqueta cadastrada.</div>'}
        <div class="card-ctx-sep"></div>
        <button type="button" class="card-ctx-item" onclick="openTagsEditor()">
            <i class="fa-solid fa-gear" style="color: var(--text-muted);"></i> Editar etiquetas
        </button>
    `;
    if (main) main.style.display = 'none';
    box.style.display = 'block';
    // reposiciona caso o submenu tenha outro tamanho
    const menu = document.getElementById('card-global-dropdown');
    const r = menu.getBoundingClientRect();
    if (r.bottom > window.innerHeight - 8) menu.style.top = Math.max(8, window.innerHeight - r.height - 8) + 'px';
}

// === EDITOR DE ETIQUETAS (modal #modalTags) — reaproveita a persistência do chat ===
let _tgeEditingId = null;

window.openTagsEditor = function() {
    closeCardMenu();
    tgeCancelEdit();
    tgeRenderList();
    const m = document.getElementById('modalTags');
    if (m) m.classList.add('active');
};

function tgeRenderList() {
    const box = document.getElementById('tge-list');
    if (!box) return;
    const tags = (typeof getAvailableTags === 'function') ? getAvailableTags() : [];
    const protectedIds = (typeof PROTECTED_TAG_IDS !== 'undefined') ? PROTECTED_TAG_IDS : [];
    box.innerHTML = tags.length ? tags.map(t => {
        const prot = protectedIds.includes(t.id);
        return `<div style="display:flex; align-items:center; justify-content:space-between; padding:0.45rem 0.6rem; background:var(--bg-main); border:1px solid var(--border-color); border-radius:7px;">
            <span class="card-ctx-tag-badge" style="background:${t.bg};color:${t.color};border-color:${t.border || t.color};">${escapeHtml(t.label || t.id)}</span>
            <span style="display:flex; gap:0.1rem;">
                <button onclick="tgeStartEdit('${t.id}')" title="Editar nome/cor" style="background:none;border:0;color:var(--text-muted);cursor:pointer;padding:0.2rem 0.4rem;font-size:0.85rem;"><i class="fa-solid fa-pen"></i></button>
                ${prot
                    ? `<i class="fa-solid fa-lock" title="Etiqueta usada pelo sistema — não pode ser excluída" style="color:var(--text-muted);padding:0.2rem 0.4rem;font-size:0.8rem;"></i>`
                    : `<button onclick="tgeDelete('${t.id}')" title="Excluir" style="background:none;border:0;color:var(--accent-danger);cursor:pointer;padding:0.2rem 0.4rem;font-size:0.85rem;"><i class="fa-solid fa-trash"></i></button>`}
            </span>
        </div>`;
    }).join('') : '<div style="text-align:center; color:var(--text-muted); font-size:0.83rem; padding:1rem;">Nenhuma etiqueta ainda.</div>';
}

window.tgeStartEdit = function(id) {
    const t = (getAvailableTags() || []).find(x => x.id === id);
    if (!t) return;
    _tgeEditingId = id;
    const n = document.getElementById('tge-name'); if (n) n.value = t.label || '';
    const c = document.getElementById('tge-color'); if (c) c.value = t.color || '#3b82f6';
    const ci = document.getElementById('tge-color-icon'); if (ci) ci.style.color = t.color || '#3b82f6';
    const s = document.getElementById('tge-save-btn'); if (s) s.innerHTML = '<i class="fa-solid fa-check"></i> Salvar';
    const x = document.getElementById('tge-cancel-btn'); if (x) x.style.display = 'inline-flex';
};

window.tgeCancelEdit = function() {
    _tgeEditingId = null;
    const n = document.getElementById('tge-name'); if (n) n.value = '';
    const c = document.getElementById('tge-color'); if (c) c.value = '#3b82f6';
    const ci = document.getElementById('tge-color-icon'); if (ci) ci.style.color = '#3b82f6';
    const s = document.getElementById('tge-save-btn'); if (s) s.innerHTML = '<i class="fa-solid fa-plus"></i> Adicionar';
    const x = document.getElementById('tge-cancel-btn'); if (x) x.style.display = 'none';
};

function tgeAfterChange() {
    tgeRenderList();
    if (typeof renderBoard === 'function') renderBoard();
    const sub = document.getElementById('card-ctx-tags');
    if (activeCardMenuId && sub && sub.style.display === 'block') renderCardCtxTags(activeCardMenuId);
}

window.tgeSave = async function() {
    const name = (document.getElementById('tge-name')?.value || '').trim();
    if (!name) { showToast('Informe o nome da etiqueta.', 'danger'); return; }
    const hex = document.getElementById('tge-color')?.value || '#3b82f6';
    const bg = (typeof hexToRgba === 'function') ? hexToRgba(hex, 0.15) : hex + '26';
    const tags = (getAvailableTags() || []).slice();
    if (_tgeEditingId) {
        const i = tags.findIndex(t => t.id === _tgeEditingId);
        if (i >= 0) tags[i] = { ...tags[i], label: name, bg, color: hex, border: hex };
    } else {
        tags.push({ id: 'custom_' + Date.now(), label: name, bg, color: hex, border: hex });
    }
    await saveAvailableTags(tags);
    tgeCancelEdit();
    tgeAfterChange();
};

window.tgeDelete = async function(id) {
    const protectedIds = (typeof PROTECTED_TAG_IDS !== 'undefined') ? PROTECTED_TAG_IDS : [];
    if (protectedIds.includes(id)) {
        showToast('Essa etiqueta é usada pelo sistema e não pode ser excluída.', 'danger');
        return;
    }
    if (!await customConfirm('Excluir esta etiqueta? Ela some dos cards que a usam.', 'Excluir etiqueta')) return;
    await saveAvailableTags((getAvailableTags() || []).filter(t => t.id !== id));
    tgeAfterChange();
};

window.toggleCardCtxTag = async function(leadId, tagId, btn) {
    const lead = leads.find(l => l.id === leadId);
    if (!lead) return;
    const arr = (lead.tags || '').split(',').map(t => t.trim()).filter(Boolean);
    const idx = arr.indexOf(tagId);
    if (idx >= 0) arr.splice(idx, 1); else arr.push(tagId);
    lead.tags = arr.join(',');
    if (btn) btn.setAttribute('aria-checked', idx >= 0 ? 'false' : 'true');
    renderBoard();
    try {
        await fetch(`/api/leads/${leadId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tags: lead.tags })
        });
    } catch (e) {
        showToast('Falha ao salvar a etiqueta.', 'danger');
    }
};

function showToast(message, type = 'success', duration = 3500) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast toast--${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('toast--visible'));

    const dismiss = () => {
        toast.classList.remove('toast--visible');
        toast.addEventListener('transitionend', () => toast.remove(), { once: true });
        setTimeout(() => toast.remove(), 400);
    };
    const timer = setTimeout(dismiss, duration);
    toast.addEventListener('click', () => { clearTimeout(timer); dismiss(); });
}

// Pause all polling when the tab is backgrounded; resume when foregrounded.
// Sem isso, abas em segundo plano continuavam batendo no D1 a cada poucos
// segundos — cota de rows_read queimada por aba esquecida aberta.
document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        ['kanbanSyncInterval', 'dashPollingInterval', 'chatPollingInterval',
         'globalChatCheckInterval', 'heartbeatInterval', 'notifPollInterval', 'waWindowBadgeInterval'].forEach(key => {
            clearInterval(window[key]);
            window[key] = null;
        });
    } else {
        if (loggedUser && !window.kanbanSyncInterval) {
            window.kanbanSyncInterval = setInterval(() => {
                if (loggedUser && !(window.crmUsuarioOcioso && window.crmUsuarioOcioso())) fetchLeadsFromServer(true);
            }, 90000);
        }
        // Voltou pra aba: busca a lista na hora (pode ter chegado mensagem com ela
        // escondida) e retoma o ciclo normal.
        if (!window.globalChatCheckInterval && typeof startGlobalChatCheck === 'function') {
            if (typeof loadChats === 'function') loadChats(true);
            startGlobalChatCheck();
        }
        if (loggedUser && !window.notifPollInterval && typeof startNotificationPolling === 'function') {
            startNotificationPolling();
        }
        if (loggedUser && !window.waWindowBadgeInterval) {
            window.waWindowBadgeInterval = setInterval(() => {
                if (loggedUser && typeof reapplyChatFilters === 'function' && document.getElementById('chat-contacts-list')) reapplyChatFilters();
            }, 60000);
        }
        startHeartbeat();
    }
});

// === LEAD PROFILE PANEL ===
// Nome/cor/ícone de uma etapa no formato que relatórios, ficha e histórico usam.
// Vem do funil (que é renomeável e pode ter etapas próprias), não de um mapa fixo.
function kanbanStageInfo(colId, pipelineId) {
    if (!colId) return null;
    const s = getStageMeta(colId, pipelineId);
    return { label: s.nome, color: s.cor, icon: s.icone };
}

let _lppCurrentLeadId = null;

function lppOpenChat() {
    const lead = leads.find(l => l.id === _lppCurrentLeadId);
    if (!lead) return;
    closeLeadProfile();
    openLeadChat(lead.telefone, lead.nome);
}

// Abre o modal de edição do lead (nome, telefone, e-mail, origem, notas, valor…) a partir da ficha.
function lppEditLead() {
    if (!_lppCurrentLeadId) return;
    if (typeof openNotesModal === 'function') openNotesModal(_lppCurrentLeadId);
}

// Para o follow-up automático em andamento a partir da ficha do lead.
async function lppStopFollowup(leadId) {
    try {
        const r = await fetch(`/api/leads/${leadId}/followup/stop`, { method: 'POST' });
        if (!r.ok) { showToast('Não foi possível parar o follow-up.', 'danger'); return; }
        showToast('Follow-up interrompido.', 'success');
        const row = document.getElementById('lpp-followup-row');
        if (row) row.style.display = 'none';
    } catch (e) { showToast('Erro ao parar o follow-up.', 'danger'); }
}

// Alterna entre a prévia resumida e o texto completo das notas.
function lppToggleNotas() {
    const box = document.getElementById('lpp-notas');
    const toggle = document.getElementById('lpp-notas-toggle');
    if (!box) return;
    const clamped = box.classList.toggle('is-clamped');
    if (toggle) toggle.textContent = clamped ? 'Ver mais' : 'Ver menos';
}

function lppCopyPhone(event, phone) {
    event.stopPropagation();
    navigator.clipboard.writeText(phone).then(() => {
        const btn = event.currentTarget;
        btn.innerHTML = '<i class="fa-solid fa-check"></i>';
        btn.classList.add('lpp-copy-phone--copied');
        setTimeout(() => {
            btn.innerHTML = '<i class="fa-regular fa-copy"></i>';
            btn.classList.remove('lpp-copy-phone--copied');
        }, 1800);
    });
}

function lppCopyText(event, text) {
    event.stopPropagation();
    if (!navigator.clipboard) return;
    // Pega o botão já: depois do await o evento terminou e currentTarget vira null.
    const btn = event.currentTarget;
    navigator.clipboard.writeText(String(text || '')).then(() => {
        if (!btn) return;
        const prev = btn.innerHTML;
        btn.innerHTML = '<i class="fa-solid fa-check"></i>';
        setTimeout(() => { btn.innerHTML = prev; }, 1400);
    }).catch(() => {});
}

function lppInitials(name) {
    if (!name) return '?';
    const parts = name.trim().split(/\s+/);
    return (parts[0][0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
}

function lppFormatDate(str) {
    if (!str) return null;
    // '2026-12-10 10:00:00' (do banco) e '2026-12-10' viram data; antes o primeiro dava inválido.
    const s = String(str);
    const d = new Date(s.includes('T') ? s : s.slice(0, 10) + 'T12:00:00');
    if (isNaN(d)) return null;
    return d.toLocaleDateString('pt-BR');
}

function lppFormatDateTime(str) {
    if (!str) return null;
    // created_at vem em UTC sem 'Z' — adicionamos 'Z' para o browser interpretar corretamente
    const normalized = str.includes('T') ? str : str.replace(' ', 'T') + 'Z';
    const d = new Date(normalized);
    if (isNaN(d)) return null;
    return d.toLocaleString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
    });
}

// Horário do banco (D1) vem em UTC sem fuso ("2026-10-14 19:52:00"). Ler isso
// como hora local jogava o momento 3h pro futuro e dava "há -1 dias".
function lppRelativeTime(str) {
    if (!str) return null;
    const s = String(str).trim();
    let d;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) d = new Date(s + 'T12:00:00');
    else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(s)) d = new Date(s.replace(' ', 'T') + 'Z');
    else d = new Date(s);
    if (isNaN(d)) return null;
    // Por dia de calendário, não por blocos de 24h: ontem às 23h é "ontem".
    const dia = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((dia(new Date()) - dia(d)) / 86400000);
    if (days === 0) return 'hoje';
    if (days === 1) return 'ontem';
    if (days === -1) return 'amanhã';
    return days > 0 ? `há ${days} dias` : `em ${-days} dias`;
}

function lppBirthdayInfo(bornStr) {
    if (!bornStr) return null;
    const born = new Date(bornStr.includes('T') ? bornStr : bornStr + 'T12:00:00');
    if (isNaN(born)) return null;
    const today = new Date();
    const age = today.getFullYear() - born.getFullYear();
    const nextBday = new Date(today.getFullYear(), born.getMonth(), born.getDate());
    if (nextBday < today) nextBday.setFullYear(today.getFullYear() + 1);
    const daysUntil = Math.round((nextBday - today) / 86400000);
    return {
        date: lppFormatDate(bornStr),
        age: age - (nextBday.getFullYear() > today.getFullYear() ? 1 : 0),
        daysUntil
    };
}

function lppFormatMoney(val) {
    if (!val && val !== 0) return null;
    return Number(val).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function lppParseOrcamento(raw) {
    if (!raw) return [];
    try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (Array.isArray(parsed)) return parsed;
        if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) return [{ id: 'legacy', ...parsed }];
    } catch (_) {}
    return [];
}

// Renderiza a lista de procedimentos orçados no painel da ficha do lead.
// Reutilizada ao abrir a ficha e após adicionar/editar/excluir um item.
function lppRefreshOrcamentos(leadId) {
    const orcEl = document.getElementById('lpp-orcamentos');
    if (!orcEl) return;
    const lead = leads.find(l => l.id === leadId);
    const orcamentos = lead ? lppParseOrcamento(lead.orcamento) : [];
    const orcQtd = document.getElementById('lpp-orc-qtd');
    if (orcQtd) orcQtd.textContent = orcamentos.length || '';
    if (!orcamentos.length) {
        orcEl.innerHTML = '<span class="lpp-empty">Nenhum orçamento registrado.</span>';
        return;
    }
    const total = orcamentos.reduce((s, o) => s + (parseFloat(o.valor) || 0), 0);
    orcEl.innerHTML = orcamentos.map(o => {
        const quando = o.created_at ? (lppFormatDateTime(o.created_at) || '') : '';
        const autor = o.created_by ? resolveDisplayName(o.created_by) : '';
        const avatar = (autor && typeof renderAvatarHTML === 'function')
            ? renderAvatarHTML(autor, (typeof avatarMap !== 'undefined' && avatarMap[o.created_by]) || null, null, 14)
            : '';
        const metaLinha = autor
            ? `${avatar}<span>${escapeHtml(autor)}${quando ? ` · ${quando}` : ''}</span>`
            : (quando ? `<span>${quando}</span>` : '');
        return `
        <div class="lpp-orc-item">
            <div style="display:flex;flex-direction:column;gap:0.2rem;">
                <span class="lpp-orc-proc">${o.procedimento || '—'}</span>
                ${metaLinha ? `<span style="display:flex;align-items:center;gap:0.3rem;font-size:0.72rem;color:var(--text-muted);">${metaLinha}</span>` : ''}
            </div>
            <span class="lpp-orc-valor">${lppFormatMoney(o.valor)}</span>
        </div>`;
    }).join('') + (orcamentos.length > 1 ? `<div class="lpp-orc-total"><span>Total</span><span>${lppFormatMoney(total)}</span></div>` : '');
}

// Botão "Adicionar procedimento" da ficha: abre o editor de orçamento completo
// (autocomplete de procedimento, empresa, desconto, impressão). As mutações lá
// chamam lppRefreshOrcamentos, então a lista da ficha atualiza sozinha.
function lppNovoOrcamento() {
    if (!_lppCurrentLeadId || typeof openOrcamentoModal !== 'function') return;
    openOrcamentoModal(_lppCurrentLeadId);
}

// Card "Pela conversa": o que a IA entendeu lendo a conversa do lead.
const LPP_DUVIDAS = { preco: 'Preço', pagamento: 'Pagamento', local: 'Endereço', horarios: 'Horários', como_funciona: 'Como funciona', resultado: 'Resultado', dor: 'Dor', recuperacao: 'Recuperação', sessoes: 'Sessões', seguranca: 'Segurança', profissional: 'Quem faz', consulta: 'Avaliação', outra: 'Outra' };
const LPP_SITUACAO_COR = { quer_agendar: 'var(--accent-success)', agendado: 'var(--accent-success)', ja_paciente: 'var(--accent-success)', negociando: 'var(--accent-primary)', vai_pensar: 'var(--accent-warning, #d39b2a)', achou_caro: 'var(--accent-warning, #d39b2a)', sumiu: 'var(--text-muted)', nunca_respondeu: 'var(--text-muted)', sem_interesse: 'var(--accent-danger)', pediu_parar: 'var(--accent-danger)', fora_perfil: 'var(--accent-danger)' };
// Card "Valores apresentados": o que a Nati ou a equipe ofereceu na conversa.
const LPP_OPORT_SITUACAO = {
    aberta: ['Em aberto', 'var(--accent-primary)'],
    ganha: ['Ganha', 'var(--accent-success)'],
    parada: ['Parada no Follow Up', 'var(--accent-warning, #d39b2a)'],
};
let _lppOportunidades = [];
async function lppCarregarOportunidades(leadId) {
    const box = document.getElementById('lpp-oportunidade');
    if (!box) return;
    const secaoOport = document.getElementById('lpp-oport-section');
    if (secaoOport) secaoOport.hidden = true;
    box.innerHTML = '';
    try {
        const r = await fetch(`/api/leads/${encodeURIComponent(leadId)}/oportunidades`);
        const { oportunidades = [] } = await r.json();
        if (_lppCurrentLeadId !== leadId) return;
        _lppOportunidades = oportunidades;
        const secao = document.getElementById('lpp-oport-section');
        if (secao) secao.hidden = !oportunidades.length;
        if (!oportunidades.length) { box.innerHTML = ''; return; }
        const lead = leads.find(l => l.id === leadId) || {};
        const col = lead.column;
        const sit = col === 'col-agendado' || col === 'col-ganho' ? 'ganha' : col === 'col-perdido' || col === 'col-arquivo' ? 'parada' : 'aberta';
        const [sitNome, sitCor] = LPP_OPORT_SITUACAO[sit];
        const money = c => (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        const quem = a => a === 'ia' ? 'Nati' : a ? resolveDisplayName(a) : 'Equipe';
        const quando = ts => { const d = parseSqlDate(String(ts || '')); return d && !isNaN(d) ? d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : ''; };
        box.innerHTML = oportunidades.map((o, i) => `
            <div class="lpp-oport${i ? ' lpp-oport--antiga' : ''}">
                <div class="lpp-oport__topo">
                    <span class="lpp-oport__valor">${money(o.valor_cents)}</span>
                    ${i === 0 ? `<span class="lpp-ia-situacao" style="color:${sitCor};border-color:color-mix(in srgb, ${sitCor} 35%, transparent);background:color-mix(in srgb, ${sitCor} 10%, transparent)">${sitNome}</span>` : ''}
                </div>
                ${o.procedimento ? `<div class="lpp-oport__proc">${escapeHtml(o.procedimento)}</div>` : ''}
                ${(o.opcoes || []).length > 1 ? `<div class="lpp-ia-outros">Opções: ${o.opcoes.map(x => money(x.cents) + (x.nome && x.nome !== o.procedimento ? ' (' + escapeHtml(x.nome) + ')' : '')).join(' · ')}</div>` : ''}
                <div class="lpp-oport__meta">${escapeHtml(quem(o.autor))} · ${quando(o.apresentado_em)}</div>
                ${i === 0 && sit !== 'ganha' ? `<button class="lpp-ia-reler" onclick="lppOportunidadeParaOrcamento(0)"><i class="fa-solid fa-file-invoice-dollar"></i> Virar orçamento</button>` : ''}
            </div>`).join('');
    } catch (e) {
        box.innerHTML = '<div class="lpp-ia-vazio">Não deu para carregar agora.</div>';
    }
}

// Leva a oportunidade pro orçamento (que aí entra no Financeiro): abre o editor já preenchido.
function lppOportunidadeParaOrcamento(i) {
    const o = _lppOportunidades[i];
    if (!o || !_lppCurrentLeadId || typeof openOrcamentoModal !== 'function') return;
    openOrcamentoModal(_lppCurrentLeadId);
    const proc = document.getElementById('orc-procedimento');
    const valor = document.getElementById('orc-valor');
    if (proc) proc.value = o.procedimento || '';
    if (valor) { valor.value = String(o.valor_cents); maskCurrencyInput(valor); }
    if (typeof orcUpdatePreview === 'function') orcUpdatePreview();
}

async function lppCarregarPerfilConversa(leadId, reler = false) {
    const box = document.getElementById('lpp-perfil-ia');
    if (!box) return;
    box.innerHTML = `<div class="lpp-ia-vazio">${reler ? 'Lendo a conversa…' : 'Carregando…'}</div>`;
    try {
        if (reler) {
            const rr = await fetch(`/api/perfil-leads/lead/${encodeURIComponent(leadId)}/reler`, { method: 'POST' });
            if (!rr.ok) throw new Error((await rr.json().catch(() => ({}))).error || 'Falhou');
        }
        const r = await fetch(`/api/perfil-leads/lead/${encodeURIComponent(leadId)}`);
        const { perfil: p } = await r.json();
        if (_lppCurrentLeadId !== leadId) return;
        const relerSlot = document.getElementById('lpp-perfil-reler');
        if (relerSlot) relerSlot.innerHTML = `<button type="button" class="lpp-reler-mini" title="Ler a conversa de novo" aria-label="Ler a conversa de novo" onclick="lppCarregarPerfilConversa('${String(leadId).replace(/'/g, "\\'")}', true)"><i class="fa-solid fa-rotate"></i></button>`;
        if (!p) { box.innerHTML = `<div class="lpp-ia-vazio">A IA ainda não leu a conversa desse lead.</div>`; return; }
        const cor = LPP_SITUACAO_COR[p.situacao] || 'var(--text-muted)';
        box.innerHTML = `
            <div class="lpp-ia-linha">
                <span class="lpp-ia-situacao" style="color:${cor};border-color:color-mix(in srgb, ${cor} 35%, transparent);background:color-mix(in srgb, ${cor} 10%, transparent)">${escapeHtml(p.situacao_nome)}</span>
                ${p.interesse ? `<span class="lpp-ia-interesse"><i class="fa-solid fa-heart"></i> ${escapeHtml(p.interesse)}</span>` : ''}
            </div>
            ${(p.outros_interesses || []).length ? `<div class="lpp-ia-outros">Também perguntou: ${p.outros_interesses.map(escapeHtml).join(', ')}</div>` : ''}
            ${p.resumo ? `<p class="lpp-ia-resumo">${escapeHtml(p.resumo)}</p>` : ''}
            ${(p.perguntas || []).length ? `<div class="lpp-duvidas">${p.perguntas.map(q => `<span class="lpp-duvida" title="${escapeHtml(LPP_DUVIDAS[q.duvida] || 'Dúvida')}"><i class="fa-regular fa-circle-question"></i> ${escapeHtml(q.texto || q)}</span>`).join('')}</div>` : ''}`;
    } catch (e) {
        box.innerHTML = `<div class="lpp-ia-vazio">Não deu para carregar agora.</div>`;
    }
}

async function openLeadProfile(leadId) {
    const lead = leads.find(l => l.id === leadId);
    if (!lead) return;

    _lppCurrentLeadId = leadId;

    const panel = document.getElementById('lead-profile-panel');
    const overlay = document.getElementById('lead-profile-overlay');
    if (!panel) return;

    const chatBtn = document.getElementById('lpp-btn-chat');
    if (chatBtn) chatBtn.style.display = lead.telefone ? '' : 'none';
    const copiarBtn = document.getElementById('lpp-btn-copiar');
    if (copiarBtn) copiarBtn.style.display = lead.telefone ? '' : 'none';

    // Avatar
    const avatarEl = document.getElementById('lpp-avatar');
    avatarEl.innerHTML = typeof renderAvatarHTML === 'function'
        ? renderAvatarHTML(lead.nome, null, null, 84)
        : escapeHtml(lppInitials(lead.nome));

    // Nome e contato
    document.getElementById('lpp-name').textContent = lead.nome || '—';
    const contactEl = document.getElementById('lpp-contact');
    // Telefone e e-mail como os primeiros itens da lista de dados (coluna da esquerda).
    contactEl.innerHTML = [
        lead.telefone ? `<div class="lpp-dado"><span class="lpp-dado__rotulo">Telefone</span><span class="lpp-dado__valor">${escapeHtml(lead.telefone)}</span></div>` : '',
        lead.email    ? `<div class="lpp-dado"><span class="lpp-dado__rotulo">E-mail</span><span class="lpp-dado__valor"><a href="mailto:${escapeHtml(lead.email)}">${escapeHtml(lead.email)}</a></span></div>` : '',
    ].filter(Boolean).join('');

    // Tags
    const tagsEl = document.getElementById('lpp-tags');
    const tagIds = lead.tags ? lead.tags.split(',').map(t => t.trim()).filter(Boolean) : [];
    if (tagIds.length && window.availableTags) {
        tagsEl.innerHTML = tagIds.map(tid => {
            const t = window.availableTags.find(at => at.id == tid || at.name === tid);
            const color = t?.color || '#38bdf8';
            return `<span class="lpp-tag" style="color:${color}; border-color:${color}; background:${color}18">${t?.name || tid}</span>`;
        }).join('');
    } else {
        tagsEl.innerHTML = '';
    }

    // Coluna/etapa
    const colInfo = kanbanStageInfo(lead.column || 'col-entrada', leadPipelineId(lead));
    const pipelineNome = pipelines.length > 1 ? `<span style="opacity:0.7;">${escapeHtml(getPipeline(leadPipelineId(lead)).nome)} ·</span> ` : '';
    const badge = document.getElementById('lpp-column-badge');
    badge.innerHTML =
        `<i class="${colInfo.icon}" style="color:${colInfo.color}"></i>
         <span style="color:${colInfo.color}">${pipelineNome}${escapeHtml(colInfo.label)}</span>`;
    badge.style.background = `color-mix(in srgb, ${colInfo.color} 10%, transparent)`;
    badge.style.border = `1px solid color-mix(in srgb, ${colInfo.color} 25%, transparent)`;
    badge.style.color = colInfo.color;

    if (typeof proxAcaoRenderFicha === 'function') proxAcaoRenderFicha(lead);

    lppCarregarPerfilConversa(leadId);
    lppCarregarOportunidades(leadId);

    // Origem
    const origemEl = document.getElementById('lpp-origem');
    const isMeta = lead.origem && (lead.origem.toLowerCase().includes('meta') || lead.origem.toLowerCase().includes('facebook') || lead.origem.toLowerCase().includes('instagram'));
    const ctwaId = lead.ctwa_clid && String(lead.ctwa_clid).trim();
    const hasFbId = lead.fb_click_id && lead.fb_click_id.trim();
    const clickId = ctwaId || (hasFbId ? lead.fb_click_id : '');
    const clickLabel = ctwaId ? 'ID do Clique Meta (WhatsApp Ads)' : 'ID do Anúncio';
    const adAttr = leadAdAttribution(lead);
    const adRow = (icon, label, value, sub) => value ? `
            <div class="lpp-ad-attr-row">
                <i class="${icon}" aria-hidden="true"></i>
                <div style="min-width:0;">
                    <div class="lpp-ad-attr-label">${label}</div>
                    <div class="lpp-ad-attr-value" title="${escapeHtml(value)}">${escapeHtml(value)}</div>
                    ${sub ? `<div class="lpp-ad-attr-sub">${escapeHtml(sub)}</div>` : ''}
                </div>
            </div>` : '';
    const adStatus = s => ({ ACTIVE: 'Ativo', PAUSED: 'Pausado', ARCHIVED: 'Arquivado', DELETED: 'Excluído' }[s] || '');
    const adAttrHtml = adAttr ? `
        <div class="lpp-ad-attr">
            ${adAttr.ad && adAttr.ad.thumbnail_url ? `<img class="lpp-ad-attr-thumb" src="${escapeHtml(adAttr.ad.thumbnail_url)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
            <div class="lpp-ad-attr-rows">
                ${adRow('fa-solid fa-bullhorn', 'Campanha', adAttr.campaign && adAttr.campaign.name, adAttr.campaign && adStatus(adAttr.campaign.status))}
                ${adRow('fa-solid fa-users-viewfinder', 'Conjunto (segmentação)', adAttr.adset && adAttr.adset.name)}
                ${adRow('fa-regular fa-image', 'Anúncio', (adAttr.ad && adAttr.ad.name) || adAttr.headline, adAttr.ad && adAttr.headline && adAttr.headline !== adAttr.ad.name ? `Título: ${adAttr.headline}` : '')}
                ${!adAttr.ad ? `<div class="lpp-ad-attr-sub">${adAttr.sourceType === 'post' ? 'Veio de um post impulsionado.' : 'Anúncio ainda não sincronizado do Meta Ads — campanha e conjunto aparecem depois do próximo sync.'}</div>` : ''}
            </div>
        </div>` : '';
    const origemSecao = document.getElementById('lpp-origem-section');
    if (origemSecao) origemSecao.hidden = !(adAttrHtml || clickId);
    origemEl.innerHTML = `
        ${adAttrHtml}
        ${clickId ? `<div style="margin-top:0.6rem;">
            <div style="font-size:0.72rem;color:var(--text-muted);margin-bottom:0.3rem;">${clickLabel}</div>
            <div class="lpp-ad-id-row">
                <code class="lpp-ad-id" title="${escapeHtml(String(clickId))}">${escapeHtml(String(clickId))}</code>
                <button type="button" class="lpp-ad-id-copy" title="Copiar" onclick="lppCopyText(event, this.previousElementSibling.textContent)"><i class="fa-regular fa-copy"></i></button>
            </div>
        </div>` : ''}
    `;

    // Informações
    const infoEl = document.getElementById('lpp-info');
    const bday = lppBirthdayInfo(lead.born);
    const relTime = lppRelativeTime(lead.assigned_at || lead.created_at);
    const createdDate = lppFormatDate(lead.created_at);
    const owner = lead.owner_id;

    // Faixa de resumo: um item por informação, rótulo no tooltip.
    // Lista de dados: rótulo pequeno em cima, valor embaixo (como ficha de CRM).
    const item = (icon, titulo, valor, extra = '') => `<div class="lpp-dado"${extra}><span class="lpp-dado__rotulo">${escapeHtml(titulo)}</span><span class="lpp-dado__valor">${valor}</span></div>`;
    const origemTxt = lead.origem || 'Orgânico';
    const bdayTxt = bday ? `${bday.age} anos · ${bday.daysUntil === 0 ? '<b class="lpp-resumo-destaque">aniversário hoje</b>' : bday.daysUntil <= 30 ? `<b class="lpp-resumo-destaque">aniversário em ${bday.daysUntil} dia${bday.daysUntil !== 1 ? 's' : ''}</b>` : `aniversário em ${bday.daysUntil} dias`}` : '';
    infoEl.innerHTML = [
        item('', 'Origem', `<span class="lpp-origem-marca">${lppIconeOrigem(origemTxt)}<span class="lpp-resumo-valor lpp-resumo-origem">${escapeHtml(origemTxt)}</span></span>`),
        owner ? item('fa-solid fa-user-tie', 'Responsável', `<span class="lpp-resumo-valor">${escapeHtml(resolveDisplayName ? resolveDisplayName(owner) : owner)}</span>`) : '',
        relTime ? item('fa-solid fa-clock', 'Último contato', `<span class="lpp-resumo-valor">${relTime}</span>`) : '',
        item('fa-solid fa-headset', 'Último a responder', `<span class="lpp-resumo-valor" id="lpp-last-agent-value">—</span>`, ' id="lpp-last-agent-row"'),
        item('fa-solid fa-clock-rotate-left', 'Follow-up', `<span class="lpp-resumo-valor" id="lpp-followup-value">—</span>`, ' id="lpp-followup-row" style="display:none;"'),
        lead.valor_recebido ? item('fa-solid fa-money-bill-wave', 'Valor recebido', `<span class="lpp-resumo-valor" style="color:var(--accent-success);">${lppFormatMoney(lead.valor_recebido)}</span>`) : '',
        bday ? item('fa-solid fa-cake-candles', 'Nascimento', `${escapeHtml(bday.date)} · ${bdayTxt}`) : '',
        createdDate ? item('fa-solid fa-calendar-plus', 'Criado em', `<span class="lpp-resumo-valor">${createdDate}</span>`) : '',
    ].filter(Boolean).join('');

    // Follow-up automático em andamento pra esse lead (async).
    (async () => {
        const row = document.getElementById('lpp-followup-row');
        const val = document.getElementById('lpp-followup-value');
        if (!row || !val) return;
        try {
            const r = await fetch(`/api/leads/${leadId}/followup`).then(x => x.json());
            const run = r && r.run;
            if (run && (run.status === 'agendado' || run.status === 'enviando')) {
                const prox = run.next_send_at ? (lppRelativeTime(String(run.next_send_at).replace(' ', 'T')) || '') : '';
                val.innerHTML = `<span style="color:var(--accent-warning,#f59e0b);font-weight:600;">Lembrete ${(+run.step_idx || 0) + 1}</span>`
                    + (prox ? `<span style="color:var(--text-muted);font-weight:400;"> · próximo ${escapeHtml(prox)}</span>` : '')
                    + ` <button onclick="lppStopFollowup('${leadId}')" style="margin-left:0.4rem;font-size:0.7rem;padding:1px 7px;border-radius:5px;border:1px solid var(--border-color);background:transparent;color:var(--text-muted);cursor:pointer;">Parar</button>`;
                row.style.display = '';
            }
        } catch (_) { /* silencioso */ }
    })();

    // Último atendente humano que respondeu pelo WhatsApp (async).
    (async () => {
        const valEl = document.getElementById('lpp-last-agent-value');
        if (!valEl) return;
        try {
            const r = await fetch(`/api/leads/${leadId}/ultimo-atendente`).then(x => x.json());
            if (r && r.atendente) {
                const raw = r.quando ? String(r.quando).replace(' ', 'T') : '';
                const rel = raw ? (lppRelativeTime(raw) || lppFormatDate(raw)) : '';
                const quando = rel ? ` · ${rel}` : '';
                valEl.innerHTML = `${escapeHtml(r.atendente)}<span style="color:var(--text-muted);font-weight:400;">${quando}</span>`;
            } else if (r && r.via_ia) {
                valEl.innerHTML = `<span style="color:var(--text-muted);">Agente de IA</span>`;
            } else {
                const row = document.getElementById('lpp-last-agent-row');
                if (row) row.style.display = 'none';
            }
        } catch (_) {
            const row = document.getElementById('lpp-last-agent-row');
            if (row) row.style.display = 'none';
        }
    })();

    // Notas — em card, com prévia resumida e "Ver mais" quando o texto é longo.
    const notasSection = document.getElementById('lpp-notas-section');
    const notasEl = document.getElementById('lpp-notas');
    const notasToggle = document.getElementById('lpp-notas-toggle');
    const notasCartoes = typeof notasLeadHTML === 'function' ? notasLeadHTML(lead, { editavel: false }) : '';
    if (notasCartoes) {
        // Mesmos cartões coloridos do painel do chat, só para leitura.
        notasEl.innerHTML = notasCartoes;
        notasEl.classList.remove('is-clamped');
        notasSection.style.display = '';
    } else if (lead.notas && lead.notas.trim()) {
        notasEl.textContent = lead.notas.trim();
        notasEl.classList.remove('is-clamped');
        notasSection.style.display = '';
        requestAnimationFrame(() => {
            const overflowing = notasEl.scrollHeight > 150;
            if (overflowing) notasEl.classList.add('is-clamped');
            if (notasToggle) {
                notasToggle.hidden = !overflowing;
                notasToggle.textContent = 'Ver mais';
            }
        });
    } else {
        notasEl.innerHTML = '<div class="lpp-vazio">Nenhuma nota ainda. As notas da equipe e do chat aparecem aqui.</div>';
        if (notasToggle) notasToggle.hidden = true;
        notasSection.style.display = '';
    }

    // Abas: abre em "Notas" (ou em "Pela conversa" quando não há nota).
    lppSwitchTab(lead.notas && lead.notas.trim() ? 'notas' : 'conversa');

    // Orçamentos
    lppRefreshOrcamentos(leadId);

    // Histórico de agendamentos (async)
    const histEl = document.getElementById('lpp-historico');
    histEl.innerHTML = `<span class="amicro-loader"><span></span><span></span><span></span></span>`;
    const histQtd = document.getElementById('lpp-hist-qtd');
    if (histQtd) histQtd.textContent = '';

    try {
        const agendamentos = await fetch(`/api/leads/${leadId}/agendamentos`).then(r => r.json());
        if (agendamentos && agendamentos.length) {
            if (histQtd) histQtd.textContent = agendamentos.length;
            histEl.innerHTML = agendamentos.map(a => {
                const valor = a.valor_primario || a.valor_secundario;
                const data = a.data_agendamento ? new Date(a.data_agendamento).toLocaleDateString('pt-BR') : '—';
                return `
                <div class="lpp-hist-item">
                    <div class="lpp-hist-icon"><i class="fa-solid fa-check"></i></div>
                    <div class="lpp-hist-info">
                        <div class="lpp-hist-proc">${a.procedimento || '—'}</div>
                        <div class="lpp-hist-meta">${data}${a.status_pagamento ? ' · ' + a.status_pagamento : ''}${a.unidade ? ' · ' + a.unidade : ''}</div>
                    </div>
                    ${valor ? `<div class="lpp-hist-valor">${valor}</div>` : ''}
                </div>`;
            }).join('');
        } else {
            histEl.innerHTML = '<span class="lpp-empty">Nenhum agendamento registrado.</span>';
        }
    } catch (_) {
        histEl.innerHTML = '<span class="lpp-empty">Erro ao carregar histórico.</span>';
    }

    // Atividade (linha do tempo estruturada + comentários — separada das Notas)
    const comentInput = document.getElementById('lpp-coment-input');
    if (comentInput) comentInput.value = '';
    await lppCarregarAtividade(leadId);

    // Abre como página dedicada (ocupa a tela toda).
    if (overlay) overlay.style.display = 'none';
    panel.classList.add('active');
    const body = panel.querySelector('.lpp-body');
    if (body) body.scrollTop = 0;
}

function closeLeadProfile() {
    const panel = document.getElementById('lead-profile-panel');
    const overlay = document.getElementById('lead-profile-overlay');
    if (panel) panel.classList.remove('active');
    if (overlay) overlay.style.display = 'none';
}

// Esc fecha a ficha do lead — a menos que haja um modal aberto por cima
// (nesse caso o modal fecha primeiro).
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const panel = document.getElementById('lead-profile-panel');
    if (!panel || !panel.classList.contains('active')) return;
    if (document.querySelector('.modal-overlay.active, .custom-modal-overlay')) return;
    closeLeadProfile();
});

// Traduz um evento de crm_lead_events (tipo/actor/detalhe/created_at) num item
// legível da timeline da aba "Atividade" da ficha do lead.
const LPP_EVENT_META = {
    atendimento_iniciado:   { icon: 'fa-play',                  texto: 'iniciou o atendimento' },
    atendimento_finalizado: { icon: 'fa-check',                 texto: 'finalizou o atendimento' },
    orcamento_aberto:       { icon: 'fa-file-invoice-dollar',   texto: 'abriu orçamento' },
    mudanca_coluna:         { icon: 'fa-arrow-right-arrow-left', texto: 'moveu de etapa' },
    recontato:              { icon: 'fa-rotate-left',            texto: 'recontatou o lead' },
    follow_up_automatico:   { icon: 'fa-robot',                  texto: 'follow-up automático enviado' },
    follow_up_cancelado:    { icon: 'fa-hand',                   texto: 'follow-up cancelado: conversa já resolvida' },
    follow_up_rascunho:     { icon: 'fa-wand-magic-sparkles',    texto: 'follow-up escrito pela Nati, aguardando aprovação' },
    lead_qualificado_ia:    { icon: 'fa-sparkles',               texto: 'a IA qualificou o lead' },
    lead_descartado:        { icon: 'fa-ban',                    texto: 'descartou o lead' },
    devolvido_para_ia:      { icon: 'fa-robot',                  texto: 'devolveu a conversa pra IA' },
    retomada_ia:            { icon: 'fa-rotate-right',           texto: 'retomou a conversa após a janela de 24h' },
    clique_template:        { icon: 'fa-reply',                  texto: 'mensagem automática enviada após o clique no template' },
    comentario:             { icon: 'fa-comment',                texto: 'comentou' },
};

function lppEventActorLabel(actor) {
    if (!actor) return 'Sistema';
    if (actor === 'ia' || actor === 'sistema') return actor === 'ia' ? 'IA' : 'Sistema';
    return (typeof resolveDisplayName === 'function') ? resolveDisplayName(actor) : actor;
}

function lppEventDetailLabel(tipo, detalhe) {
    if (!detalhe) return '';
    if (tipo === 'mudanca_coluna') {
        try {
            const { de, para, regra } = JSON.parse(detalhe);
            const label = (colId) => (kanbanStageInfo(colId) || { label: '—' }).label;
            return `${label(de)} → ${label(para)}${regra ? ` · automação "${regra}"` : ''}`;
        } catch (e) { return ''; }
    }
    return detalhe;
}

function lppRenderAtividadeItem(ev) {
    const meta = LPP_EVENT_META[ev.tipo] || { icon: 'fa-circle-dot', texto: ev.tipo };
    const quando = ev.created_at ? lppFormatDateTime(ev.created_at) : '';
    const quem = escapeHtml(lppEventActorLabel(ev.actor));

    if (ev.tipo === 'comentario') {
        const podeExcluir = ev.id && typeof loggedUser !== 'undefined' && loggedUser &&
            (loggedUser.role === 'admin' || loggedUser.username === ev.actor);
        const btnDel = podeExcluir
            ? `<button type="button" title="Remover comentário" onclick="lppExcluirComentario('${ev.id}')"
                 style="background:none;border:0;color:var(--text-muted);cursor:pointer;font-size:0.95rem;line-height:1;padding:0 0.2rem;">&times;</button>`
            : '';
        return `
        <div class="lpp-hist-item">
            <div class="lpp-hist-icon"><i class="fa-solid fa-comment"></i></div>
            <div class="lpp-hist-info">
                <div class="lpp-hist-proc" style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
                    <span><b>${quem}</b> comentou</span>${btnDel}
                </div>
                <div class="lpp-hist-meta">${quando}</div>
                <div style="margin-top:0.35rem;white-space:pre-wrap;color:var(--text-main);font-size:0.86rem;">${escapeHtml(ev.detalhe || '')}</div>
            </div>
        </div>`;
    }

    const detalhe = escapeHtml(lppEventDetailLabel(ev.tipo, ev.detalhe));
    return `
    <div class="lpp-hist-item">
        <div class="lpp-hist-icon"><i class="fa-solid ${meta.icon}"></i></div>
        <div class="lpp-hist-info">
            <div class="lpp-hist-proc"><b>${quem}</b> ${meta.texto}</div>
            <div class="lpp-hist-meta">${quando}${detalhe ? ' · ' + detalhe : ''}</div>
        </div>
    </div>`;
}

// Recarrega a lista da aba Atividade (eventos + comentários).
async function lppCarregarAtividade(leadId) {
    const ativEl = document.getElementById('lpp-atividade');
    if (!ativEl) return;
    ativEl.innerHTML = `<span class="amicro-loader"><span></span><span></span><span></span></span>`;
    try {
        const json = await fetch(`/api/leads/${leadId}/events`).then(r => r.json());
        const events = json.events || [];
        ativEl.innerHTML = events.length
            ? events.map(lppRenderAtividadeItem).join('')
            : '<span class="lpp-empty">Sem atividade registrada ainda.</span>';
    } catch (_) {
        ativEl.innerHTML = '<span class="lpp-empty">Erro ao carregar atividade.</span>';
    }
}

async function lppEnviarComentario() {
    const input = document.getElementById('lpp-coment-input');
    const btn = document.querySelector('#lpp-ativ-section .lpp-coment-box .btn-save');
    const texto = (input && input.value || '').trim();
    if (!texto || !_lppCurrentLeadId) return;
    if (btn) btn.disabled = true;
    try {
        const r = await fetch(`/api/leads/${_lppCurrentLeadId}/events`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ texto })
        });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Erro ao comentar');
        input.value = '';
        await lppCarregarAtividade(_lppCurrentLeadId);
    } catch (e) {
        showToast(e.message, 'danger');
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function lppExcluirComentario(eventId) {
    if (!_lppCurrentLeadId || !eventId) return;
    if (!await customConfirm('Remover este comentário?', 'Remover')) return;
    try {
        const r = await fetch(`/api/leads/${_lppCurrentLeadId}/events/${eventId}`, { method: 'DELETE' });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Erro ao remover');
        await lppCarregarAtividade(_lppCurrentLeadId);
    } catch (e) {
        showToast(e.message, 'danger');
    }
}

// Alterna entre as abas "Orçamentos", "Histórico de agendamentos" e "Atividade" na ficha do lead.
// Botão "Copiar nº" da coluna da esquerda: copia o telefone do lead aberto.
function lppCopiarTelefoneAtual(ev) {
    const lead = (typeof leads !== 'undefined' ? leads : []).find(l => l.id === _lppCurrentLeadId);
    if (lead && lead.telefone) lppCopyPhone(ev, lead.telefone);
}

// Ícone da origem do lead com a cor da marca (Meta, Instagram, Google...).
function lppIconeOrigem(origem) {
    const o = String(origem || '').toLowerCase();
    const marcas = [
        [/instagram|\big\b/, 'fa-brands fa-instagram', 'is-instagram'],
        [/facebook|\bfb\b/, 'fa-brands fa-facebook', 'is-facebook'],
        [/meta/, 'fa-brands fa-meta', 'is-meta'],
        [/google|adwords/, 'fa-brands fa-google', 'is-google'],
        [/tiktok/, 'fa-brands fa-tiktok', 'is-tiktok'],
        [/whats/, 'fa-brands fa-whatsapp', 'is-whatsapp'],
        [/youtube/, 'fa-brands fa-youtube', 'is-youtube'],
        [/indica/, 'fa-solid fa-user-group', 'is-indicacao'],
        [/site|landing|p[áa]gina/, 'fa-solid fa-globe', 'is-site'],
    ];
    const m = marcas.find(([re]) => re.test(o));
    const [icone, classe] = m ? [m[1], m[2]] : ['fa-solid fa-seedling', 'is-organico'];
    return `<span class="lpp-origem-icone ${classe}" aria-hidden="true"><i class="${icone}"></i></span>`;
}

function lppSwitchTab(name) {
    const nomes = ['notas', 'conversa', 'ativ'];
    const tabs = Object.fromEntries(nomes.map(n => [n, 'lpp-tab-' + n]));
    const panels = Object.fromEntries(nomes.map(n => [n, 'lpp-panel-' + n]));
    Object.keys(tabs).forEach(key => {
        const tabEl = document.getElementById(tabs[key]);
        const panelEl = document.getElementById(panels[key]);
        const active = key === name;
        if (tabEl) {
            tabEl.classList.toggle('is-active', active);
            tabEl.setAttribute('aria-selected', active ? 'true' : 'false');
        }
        if (panelEl) panelEl.hidden = !active;
    });
}

// === SIDEBAR: rail fixo que expande ao passar o mouse ===
// A barra fica sempre recolhida (só ícones) e abre no :hover via CSS.
document.addEventListener('DOMContentLoaded', () => {
    const header = document.querySelector('header');
    if (header && header.querySelector('.sb-nav')) {
        header.classList.add('sb-collapsed');
    }
});

// Mantido como no-op para não quebrar chamadas antigas.
function toggleSidebar() {}

/* ============================================================================
   INTEGRAÇÃO DE AGENDAMENTO — redesign premium (fonte única).
   Reescreve só a APRESENTAÇÃO do modal #modalAgendamento em todas as páginas.
   Todos os ids, o fluxo e a lógica de envio (confirmAgendamento / /api/agendar)
   são preservados. Valores continuam sendo enviados normalizados ("380.00");
   a máscara "R$ 0,00" é apenas visual.
   ========================================================================== */
(function () {
    if (window.__agxAgendamentoWired) return;
    window.__agxAgendamentoWired = true;

    var pad2 = function (n) { return String(n).padStart(2, '0'); };

    function fmtDateBR(v) {
        if (!v) return '';
        var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v).split('T')[0]);
        return m ? (m[3] + '/' + m[2] + '/' + m[1]) : v;
    }
    function brl(n) {
        return Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }
    function toNumber(s) {
        var n = parseFloat(String(s == null ? '' : s).replace(/\s/g, '').replace(',', '.'));
        return isFinite(n) ? n : 0;
    }

    /* -------- template do modal (mantém todos os ids originais) -------- */
    function template(snap) {
        return [
'<form id="form-agendar" class="agx-form" novalidate>',
'  <input type="hidden" id="ag-lead-id">',
'  <div class="agx-head">',
'    <div class="agx-head-main">',
'      <span class="agx-head-icon"><i class="fa-regular fa-calendar-check"></i></span>',
'      <div><h2>Novo agendamento</h2></div>',
'    </div>',
'  </div>',
'  <div class="agx-body">',

'    <div class="agx-col agx-col--left">',

'    <section class="agx-section">',
'      <div class="agx-section-head"><i class="fa-regular fa-user"></i><div>',
'        <h3>Dados do paciente</h3><p>Busque um paciente já cadastrado ou registre um novo.</p></div></div>',
'      <div class="agx-kanban-note" id="agx-kanban-note" style="display:none;">',
'        <i class="fa-solid fa-circle-info"></i>',
'        <span>Este agendamento usa o paciente do card do funil. Os dados de contato são enviados automaticamente ao Amigo App.</span>',
'      </div>',
'      <div id="directScheduleFields">',
'        <div class="agx-field full agx-hasicon" style="position:relative;">',
'          <label for="ag-patient-name">Buscar paciente</label>',
'          <i class="fa-solid fa-magnifying-glass"></i>',
'          <input type="text" id="ag-patient-name" placeholder="Buscar por nome ou telefone..." autocomplete="off" oninput="buscarPacienteExistente(this.value)">',
'          <div id="ag-patient-dropdown" style="display:none;"></div>',
'          <div class="agx-err">Informe o nome do paciente.</div>',
'        </div>',
'        <div class="agx-row" style="margin-top:.85rem;">',
'          <div class="agx-field"><label for="ag-patient-phone">Telefone (WhatsApp)</label>',
'            <input type="text" id="ag-patient-phone" placeholder="(61) 99999-9999"></div>',
'          <div class="agx-field"><label for="ag-patient-born">Data de nascimento</label>',
'            <input type="date" id="ag-patient-born"></div>',
'        </div>',
'        <div class="agx-row" style="margin-top:.85rem;">',
'          <div class="agx-field"><label for="ag-patient-cpf">CPF</label>',
'            <input type="text" id="ag-patient-cpf" placeholder="000.000.000-00" inputmode="numeric"></div>',
'          <div class="agx-field"><label for="ag-patient-email">E-mail</label>',
'            <input type="email" id="ag-patient-email" placeholder="email@exemplo.com"></div>',
'        </div>',
'        <div class="ag-extrair" style="margin-top:.85rem;">',
'          <button type="button" class="btn-secondary" id="ag-extrair-btn" onclick="extrairDadosDaConversa(true)"><i class="fa-solid fa-wand-magic-sparkles"></i> Puxar da conversa</button>',
'          <span id="ag-extrair-status"></span>',
'        </div>',
'      </div>',
'    </section>',

'    <section class="agx-section">',
'      <div class="agx-section-head"><i class="fa-solid fa-receipt"></i><div>',
'        <h3>Informações comerciais</h3><p>Valores e classificação usados na planilha de gestão.</p></div></div>',
'      <div class="agx-row">',
'        <div class="agx-field"><label for="ag-valor1-mask">Valor principal</label>',
'          <input type="text" id="ag-valor1-mask" inputmode="numeric" placeholder="R$ 0,00" data-target="ag-valor1">',
'          <input type="hidden" id="ag-valor1"></div>',
'        <div class="agx-field"><label for="ag-valor2-mask">Valor adicional</label>',
'          <input type="text" id="ag-valor2-mask" inputmode="numeric" placeholder="R$ 0,00" data-target="ag-valor2">',
'          <input type="hidden" id="ag-valor2"></div>',
'      </div>',
'      <div class="agx-row" style="margin-top:.85rem;">',
'        <div class="agx-field agx-sel"><label for="ag-status-pag">Status</label>',
'          <select id="ag-status-pag" required>' + snap.status + '</select></div>',
'        <div class="agx-field agx-sel"><label for="ag-origem">Origem</label>',
'          <select id="ag-origem" required>' + snap.origem + '</select></div>',
'      </div>',
'    </section>',

'    </div>',

'    <div class="agx-col agx-col--right">',

'    <section class="agx-section">',
'      <div class="agx-section-head"><i class="fa-regular fa-calendar"></i><div>',
'        <h3>Dados do agendamento</h3><p>Clínica, profissional, procedimento e o melhor horário.</p></div></div>',
'      <div class="agx-row">',
'        <div class="agx-field agx-sel"><label for="ag-place">Clínica</label>',
'          <select id="ag-place" required>' + snap.place + '</select>',
'          <div class="agx-err">Selecione a clínica.</div></div>',
'        <div class="agx-field agx-sel"><label for="ag-user">Profissional</label>',
'          <select id="ag-user" required>' + snap.user + '</select>',
'          <div class="agx-err">Selecione o profissional.</div></div>',
'      </div>',
'      <div class="agx-field full agx-hasicon" style="position:relative; margin-top:.85rem;">',
'        <label for="ag-event-search">Procedimento ou serviço</label>',
'        <i class="fa-solid fa-magnifying-glass"></i>',
'        <input type="text" id="ag-event-search" placeholder="Buscar procedimento..." autocomplete="off">',
'        <input type="hidden" id="ag-event" required>',
'        <div id="ag-event-dropdown" style="display:none;">' + snap.event + '</div>',
'        <div class="agx-proc-hint" id="agx-proc-hint"><i class="fa-solid fa-tag"></i> Valor sugerido: <b>—</b></div>',
'        <div class="agx-err">Escolha o procedimento.</div>',
'      </div>',
'      <div class="agx-field full" style="margin-top:.85rem;">',
'        <label>Data e horário</label>',
'        <div class="agx-datetime">',
'          <div class="agx-field"><label for="ag-data">Data</label><input type="date" id="ag-data" required></div>',
'          <div class="agx-field"><label for="ag-hora">Horário</label><input type="time" id="ag-hora" required></div>',
'        </div>',
'        <div class="agx-err">Informe data e horário.</div>',
'      </div>',
'      <div class="agx-sched">',
'        <div class="agx-sched-row">',
'          <h4><i class="fa-solid fa-wand-magic-sparkles" style="color:var(--accent-primary);margin-right:.35rem;"></i>Sugestões de agenda</h4>',
'          <div id="sugestao-loader" style="display:none;"><span class="amicro-loader"><span></span><span></span><span></span></span></div>',
'        </div>',
'        <div id="sugestoes-dias"></div>',
'        <div class="agx-slots-label">Horários disponíveis</div>',
'        <div id="sugestoes-horas" style="display:none;"></div>',
'      </div>',
'    </section>',

'    <div class="agx-resumo">',
'      <h3><i class="fa-regular fa-rectangle-list"></i> Resumo do agendamento</h3>',
'      <dl>',
'        <dt>Paciente</dt><dd id="ag-res-paciente" class="is-empty">—</dd>',
'        <dt>Procedimento</dt><dd id="ag-res-procedimento" class="is-empty">—</dd>',
'        <dt>Profissional</dt><dd id="ag-res-profissional" class="is-empty">—</dd>',
'        <dt>Clínica</dt><dd id="ag-res-clinica" class="is-empty">—</dd>',
'        <dt>Data</dt><dd id="ag-res-data" class="is-empty">—</dd>',
'        <dt>Horário</dt><dd id="ag-res-horario" class="is-empty">—</dd>',
'        <dt>Valor</dt><dd id="ag-res-valor" class="is-empty agx-valor">—</dd>',
'      </dl>',
'    </div>',

'    </div>',
'  </div>',
'</form>',
'<div class="modal-actions agx-footer" id="integrationActions">',
'  <div class="integration-loader" id="integrationLoader"><span class="amicro-loader"><span></span><span></span><span></span></span> Enviando para o Amigo App…</div>',
'  <button type="button" class="btn-cancel" onclick="cancelAgendamento()">Cancelar</button>',
'  <button type="button" class="btn-save" onclick="confirmAgendamento()">Enviar para o Amigo App →</button>',
'</div>'
        ].join('\n');
    }

    function snapshot() {
        var g = function (id, fb) {
            var el = document.getElementById(id);
            return el && el.innerHTML.trim() ? el.innerHTML : fb;
        };
        return {
            place: g('ag-place', '<option value="">Selecione...</option>'),
            user: g('ag-user', '<option value="">Selecione...</option>'),
            event: g('ag-event-dropdown', ''),
            status: g('ag-status-pag', '<option value="Pendente">Pendente</option><option value="Pago">Pago</option><option value="50%">50%</option>'),
            origem: g('ag-origem', '<option value="Orgânico">Orgânico</option><option value="Tráfego">Tráfego</option><option value="Indicação">Indicação</option>')
        };
    }

    /* -------- resumo ao vivo -------- */
    function setRes(id, val) {
        var el = document.getElementById(id);
        if (!el) return;
        var v = (val || '').toString().trim();
        if (v) {
            if (el.textContent !== v) {
                el.textContent = v;
                el.classList.add('agx-flash');
                setTimeout(function () { el.classList.remove('agx-flash'); }, 260);
            }
            el.classList.remove('is-empty');
        } else {
            el.textContent = '—';
            el.classList.add('is-empty');
        }
    }
    function updateResumo() {
        var selTxt = function (id) {
            var s = document.getElementById(id);
            return s && s.selectedIndex > 0 ? s.options[s.selectedIndex].text : '';
        };
        var nome = (document.getElementById('ag-patient-name') || {}).value || '';
        if (!nome && window.draggedLead) nome = window.draggedLead.nome || '';
        setRes('ag-res-paciente', nome);
        setRes('ag-res-procedimento', (document.getElementById('ag-event-search') || {}).value || '');
        setRes('ag-res-profissional', selTxt('ag-user'));
        setRes('ag-res-clinica', selTxt('ag-place'));
        setRes('ag-res-data', fmtDateBR((document.getElementById('ag-data') || {}).value || ''));
        setRes('ag-res-horario', (document.getElementById('ag-hora') || {}).value || '');
        var v1 = toNumber((document.getElementById('ag-valor1') || {}).value);
        var v2 = toNumber((document.getElementById('ag-valor2') || {}).value);
        var valor = '';
        if (v1 > 0) valor = brl(v1);
        if (v2 > 0) valor = (valor ? valor + '   +   ' : '') + brl(v2);
        setRes('ag-res-valor', valor);
    }

    /* -------- máscara monetária (apenas visual) -------- */
    function maskCurrency(e) {
        var el = e.target;
        var hid = document.getElementById(el.dataset.target);
        var digits = el.value.replace(/\D/g, '');
        if (!digits) { el.value = ''; if (hid) hid.value = ''; updateResumo(); return; }
        var val = parseInt(digits, 10) / 100;
        el.value = brl(val);
        if (hid) hid.value = val.toFixed(2);
        updateResumo();
    }
    function syncCurrencyDisplay() {
        [['ag-valor1-mask', 'ag-valor1'], ['ag-valor2-mask', 'ag-valor2']].forEach(function (p) {
            var m = document.getElementById(p[0]), h = document.getElementById(p[1]);
            if (!m || !h) return;
            var v = toNumber(h.value);
            m.value = v > 0 ? brl(v) : '';
        });
    }

    /* -------- valor sugerido do procedimento (só se a API fornecer) -------- */
    function updateProcHint() {
        var hint = document.getElementById('agx-proc-hint');
        if (!hint) return;
        var id = (document.getElementById('ag-event') || {}).value;
        var price = null;
        if (id && window.apiOptions && Array.isArray(apiOptions.events)) {
            var ev = apiOptions.events.find(function (x) { return String(x.id) === String(id); });
            if (ev) price = ev.price != null ? ev.price
                : ev.valor != null ? ev.valor
                : ev.value != null ? ev.value
                : ev.default_value != null ? ev.default_value : null;
        }
        if (price != null && toNumber(price) > 0) {
            hint.querySelector('b').textContent = brl(toNumber(price));
            hint.classList.add('show');
        } else {
            hint.classList.remove('show');
        }
    }

    /* -------- validação inline (sem popup) -------- */
    function fieldOf(id) {
        var el = document.getElementById(id);
        return el ? el.closest('.agx-field') : null;
    }
    function mark(fEl, bad) {
        if (fEl) fEl.classList.toggle('is-invalid', !!bad);
    }
    function validate() {
        var ok = true, first = null;
        var checks = [
            ['ag-place', 'ag-place'],
            ['ag-user', 'ag-user'],
            ['ag-event', 'ag-event-search'],
            ['ag-data', 'ag-data'],
            ['ag-hora', 'ag-hora']
        ];
        checks.forEach(function (c) {
            var ctl = document.getElementById(c[0]);
            var fEl = fieldOf(c[1]);
            var bad = !ctl || !ctl.value;
            mark(fEl, bad);
            if (bad) { ok = false; first = first || fEl; }
        });
        var dsf = document.getElementById('directScheduleFields');
        if (dsf && dsf.style.display !== 'none') {
            var n = document.getElementById('ag-patient-name');
            var bad = !n || !n.value.trim();
            var fEl = fieldOf('ag-patient-name');
            mark(fEl, bad);
            if (bad) { ok = false; first = first || fEl; }
        }
        if (first) {
            var inp = first.querySelector('input, select');
            if (inp) { try { inp.focus({ preventScroll: true }); } catch (e) { inp.focus(); } }
            first.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
        return ok;
    }

    /* -------- abertura do modal -------- */
    function onOpen() {
        syncCurrencyDisplay();
        document.querySelectorAll('#modalAgendamento .agx-field.is-invalid')
            .forEach(function (f) { f.classList.remove('is-invalid'); });
        var btn = document.querySelector('#integrationActions .btn-save');
        if (btn) { btn.disabled = false; btn.classList.remove('agx-ok'); }
        var dsf = document.getElementById('directScheduleFields');
        var note = document.getElementById('agx-kanban-note');
        if (note) note.style.display = (dsf && dsf.style.display === 'none') ? 'flex' : 'none';
        updateProcHint();
        updateResumo();
    }

    /* -------- fiação de listeners -------- */
    function wire() {
        var form = document.getElementById('form-agendar');
        if (!form) return;

        ['ag-valor1-mask', 'ag-valor2-mask'].forEach(function (id) {
            var el = document.getElementById(id);
            if (el) el.addEventListener('input', maskCurrency);
        });

        ['ag-patient-name', 'ag-event-search', 'ag-user', 'ag-place', 'ag-data', 'ag-hora'].forEach(function (id) {
            var el = document.getElementById(id);
            if (!el) return;
            el.addEventListener('input', updateResumo);
            el.addEventListener('change', updateResumo);
        });

        var agUser = document.getElementById('ag-user');
        var agData = document.getElementById('ag-data');
        if (agUser) agUser.addEventListener('change', function () { if (typeof window.loadTimeSuggestions === 'function') window.loadTimeSuggestions(); });
        if (agData) agData.addEventListener('change', function () { if (typeof window.loadTimeSuggestions === 'function') window.loadTimeSuggestions(); });

        var evDrop = document.getElementById('ag-event-dropdown');
        if (evDrop) evDrop.addEventListener('click', function () {
            setTimeout(function () { updateProcHint(); updateResumo(); }, 0);
        });

        ['sugestoes-dias', 'sugestoes-horas'].forEach(function (id) {
            var el = document.getElementById(id);
            if (el) el.addEventListener('click', function () { setTimeout(updateResumo, 0); });
        });

        // limpa o estado de erro do campo assim que o usuário mexe nele
        form.addEventListener('input', function (e) {
            var f = e.target.closest && e.target.closest('.agx-field.is-invalid');
            if (f) f.classList.remove('is-invalid');
        });
        form.addEventListener('change', function (e) {
            var f = e.target.closest && e.target.closest('.agx-field.is-invalid');
            if (f) f.classList.remove('is-invalid');
        });
    }

    /* -------- monta o modal uma vez -------- */
    function build() {
        var overlay = document.getElementById('modalAgendamento');
        if (!overlay || overlay.dataset.agxBuilt) return;
        var modal = overlay.querySelector('.modal');
        if (!modal) return;

        var snap = snapshot();
        modal.classList.add('agx-modal');
        modal.innerHTML = template(snap);
        overlay.dataset.agxBuilt = '1';

        // Se as opções da API ainda não foram carregadas, popula quando chegarem.
        if (typeof populateSelects === 'function' &&
            window.apiOptions && apiOptions.places && apiOptions.places.length &&
            document.getElementById('ag-place') &&
            document.getElementById('ag-place').options.length <= 1) {
            try { populateSelects(); } catch (e) { /* noop */ }
        }

        // Recria o datepicker estilizado nos novos inputs de data.
        if (typeof window._initAirDatepicker === 'function') {
            try { window._initAirDatepicker(); } catch (e) { /* noop */ }
        }

        wire();

        var lastActive = overlay.classList.contains('active');
        new MutationObserver(function () {
            var active = overlay.classList.contains('active');
            if (active && !lastActive) setTimeout(onOpen, 0);
            lastActive = active;
        }).observe(overlay, { attributes: true, attributeFilter: ['class'] });

        if (lastActive) setTimeout(onOpen, 0);
    }

    /* -------- wrapper: estado de "Enviando…" + validação inline -------- */
    function wrapConfirm() {
        if (typeof window.confirmAgendamento !== 'function' || window.confirmAgendamento.__agxWrapped) return;
        var original = window.confirmAgendamento;
        var wrapped = async function () {
            if (!validate()) return;
            var overlay = document.getElementById('modalAgendamento');
            var btn = document.querySelector('#integrationActions .btn-save');
            var prev = btn ? btn.innerHTML : '';
            if (btn) {
                btn.disabled = true;
                btn.classList.remove('agx-ok');
                btn.innerHTML = '<span class="amicro-loader"><span></span><span></span><span></span></span> Enviando...';
            }
            try {
                return await original.apply(this, arguments);
            } finally {
                if (btn) {
                    var stillOpen = overlay && overlay.classList.contains('active');
                    if (stillOpen) {
                        btn.disabled = false;
                        btn.innerHTML = prev;
                    } else {
                        btn.classList.add('agx-ok');
                        btn.disabled = true;
                        btn.innerHTML = '<i class="fa-solid fa-check"></i> Agendamento enviado';
                        setTimeout(function () {
                            btn.classList.remove('agx-ok');
                            btn.disabled = false;
                            btn.innerHTML = prev || 'Enviar para o Amigo App →';
                        }, 1900);
                    }
                }
            }
        };
        wrapped.__agxWrapped = true;
        window.confirmAgendamento = wrapped;
    }

    /* -------- wrapper: grade de horários com estado "indisponível" -------- */
    function wrapLoadTimes() {
        if (typeof window.loadTimeSuggestions !== 'function' || window.loadTimeSuggestions.__agxWrapped) return;
        var original = window.loadTimeSuggestions;
        var wrapped = async function () {
            var r = await original.apply(this, arguments);
            try {
                var c = document.getElementById('sugestoes-horas');
                if (c && c.style.display !== 'none') {
                    var live = [].slice.call(c.querySelectorAll('.suggestion-chip:not(.agx-slot-off)'));
                    var have = {};
                    live.forEach(function (x) { have[x.textContent.trim()] = 1; });
                    if (live.length) {
                        for (var h = 8; h <= 19; h++) {
                            ['00', '30'].forEach(function (mm) {
                                var t = pad2(h) + ':' + mm;
                                if (!have[t]) {
                                    var el = document.createElement('div');
                                    el.className = 'suggestion-chip agx-slot-off';
                                    el.textContent = t;
                                    el.title = 'Indisponível';
                                    c.appendChild(el);
                                }
                            });
                        }
                        [].slice.call(c.querySelectorAll('.suggestion-chip'))
                            .sort(function (a, b) { return a.textContent.trim().localeCompare(b.textContent.trim()); })
                            .forEach(function (n) { c.appendChild(n); });
                    }
                }
            } catch (e) { /* noop */ }
            updateResumo();
            return r;
        };
        wrapped.__agxWrapped = true;
        window.loadTimeSuggestions = wrapped;
    }

    function boot() {
        build();
        wrapConfirm();
        wrapLoadTimes();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();

// ============================================================================
// BIBLIOTECA DE MÍDIA — gerenciador de arquivos p/ enviar mídia aos leads
// Armazenamento: base64 no D1 (mesmo padrão da crm_voice_library).
// ============================================================================
let midxFolder = null;                 // pasta atual (null = raiz)
let midxData = { folders: [], items: [], breadcrumb: [] };
let midxSendCtx = null;                 // { id, nome, tipo, legenda }
let midxSendLead = null;                // { id, nome, telefone }
let midxLibFolder = null;
let midxLibData = { folders: [], items: [], breadcrumb: [] };

async function loadMidias(folder) {
    if (folder !== undefined) midxFolder = folder;
    const grid = document.getElementById('midx-grid');
    if (grid) grid.innerHTML = '<div class="midx-empty"><span class="amicro-loader"><span></span><span></span><span></span></span></div>';
    try {
        const res = await fetch('/api/media' + (midxFolder ? ('?folder=' + encodeURIComponent(midxFolder)) : ''));
        midxData = await res.json();
    } catch (e) { midxData = { folders: [], items: [], breadcrumb: [] }; }
    renderMidias();
}

function midxCrumbHtml(data) {
    const parts = ['<a href="#" onclick="loadMidias(null); return false;">Mídias</a>'];
    (data.breadcrumb || []).forEach(function (b) { parts.push('<span>/</span><b>' + escapeHtml(b.nome) + '</b>'); });
    return parts.join(' ');
}

function renderMidias() {
    const crumb = document.getElementById('midx-crumb');
    if (crumb) crumb.innerHTML = midxCrumbHtml(midxData);
    const grid = document.getElementById('midx-grid');
    if (!grid) return;
    const q = (document.getElementById('midx-search') && document.getElementById('midx-search').value || '').trim().toLowerCase();
    const folders = (midxData.folders || []).filter(function (f) { return !q || (f.nome || '').toLowerCase().includes(q); });
    const items = (midxData.items || []).filter(function (i) { return !q || (i.nome || '').toLowerCase().includes(q); });

    if (!folders.length && !items.length) {
        grid.innerHTML = '<div class="midx-empty"><i class="fa-solid fa-folder-open"></i><span>' +
            (q ? 'Nada encontrado.' : 'Pasta vazia. Arraste um arquivo aqui, ou use "Enviar arquivo".') + '</span></div>';
        return;
    }

    const folderHtml = folders.map(function (f) {
        const nmeta = JSON.stringify(String(f.nome)).replace(/"/g, '&quot;');
        return '<div class="midx-tile midx-tile--folder" ondblclick="loadMidias(\'' + f.id + '\')"' +
            ' oncontextmenu="midxOnFolderCtx(event, \'' + f.id + '\', ' + nmeta + ')"' +
            ' ondragover="event.preventDefault(); this.classList.add(\'is-dragover\');"' +
            ' ondragleave="this.classList.remove(\'is-dragover\');"' +
            ' ondrop="this.classList.remove(\'is-dragover\'); midxMoveDropped(event, \'' + f.id + '\')">' +
            '<div class="midx-tile-actions">' +
            '<button title="Ações" aria-label="Ações da pasta" onclick="event.stopPropagation(); midxOnFolderCtx(event, \'' + f.id + '\', ' + nmeta + ')"><i class="fa-solid fa-ellipsis-vertical"></i></button>' +
            '</div>' +
            '<i class="fa-solid fa-folder midx-tile-ic"></i>' +
            '<span class="midx-tile-name">' + escapeHtml(f.nome) + '</span>' +
            '</div>';
    }).join('');

    const itemHtml = items.map(function (i) {
        const thumb = i.tipo === 'image'
            ? '<img class="midx-tile-thumb" loading="lazy" src="' + (i.thumb_base64 ? ('data:image/jpeg;base64,' + i.thumb_base64) : ('/api/media/' + i.id + '/raw')) + '" alt="">'
            : '<i class="fa-solid ' + (i.tipo === 'video' ? 'fa-film' : i.tipo === 'audio' ? 'fa-music' : 'fa-file-lines') + ' midx-tile-ic"></i>';
        return '<div class="midx-tile" draggable="true"' +
            ' ondragstart="event.dataTransfer.setData(\'text/midx\',\'' + i.id + '\')"' +
            ' oncontextmenu="midxOnItemCtx(event, \'' + i.id + '\')"' +
            ' ondblclick="midxPreview(\'' + i.id + '\')">' +
            '<div class="midx-tile-actions">' +
            '<button title="Ações" aria-label="Ações do arquivo" onclick="event.stopPropagation(); midxOnItemCtx(event, \'' + i.id + '\')"><i class="fa-solid fa-ellipsis-vertical"></i></button>' +
            '</div>' +
            thumb +
            '<span class="midx-tile-name">' + escapeHtml(i.nome) + '</span>' +
            '<button class="midx-tile-send" onclick="event.stopPropagation(); midxOpenSend(\'' + i.id + '\')"><i class="fa-brands fa-whatsapp"></i> Enviar</button>' +
            '</div>';
    }).join('');

    grid.innerHTML = folderHtml + itemHtml;
}

async function midxNewFolder() {
    const nome = await customPrompt('Nome da pasta:', '', 'Nova pasta');
    if (!nome || !nome.trim()) return;
    try {
        await fetch('/api/media/folders', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nome: nome.trim(), parent_id: midxFolder }) });
        loadMidias();
    } catch (e) { showToast('Erro ao criar a pasta.', 'danger'); }
}

async function midxRename(kind, id, currentName) {
    const nome = await customPrompt('Novo nome:', currentName || '', 'Renomear');
    if (nome == null || !nome.trim()) return;
    const url = kind === 'folder' ? ('/api/media/folders/' + id) : ('/api/media/' + id);
    try {
        await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: nome.trim() }) });
        loadMidias();
    } catch (e) { showToast('Erro ao renomear.', 'danger'); }
}

async function midxDelete(kind, id) {
    const msg = kind === 'folder'
        ? 'Excluir a pasta? Os arquivos de dentro voltam para a raiz.'
        : 'Excluir este arquivo da biblioteca?';
    if (!await customConfirm(msg, 'Excluir')) return;
    const url = kind === 'folder' ? ('/api/media/folders/' + id) : ('/api/media/' + id);
    try { await fetch(url, { method: 'DELETE' }); loadMidias(); }
    catch (e) { showToast('Erro ao excluir.', 'danger'); }
}

// ---- menu de contexto (botão direito) — reaproveita as classes .card-ctx (tokens de tema) ----
function midxCtxEl() {
    let el = document.getElementById('midx-ctx-menu');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'midx-ctx-menu';
    el.className = 'card-ctx';
    el.style.display = 'none';
    document.body.appendChild(el);
    document.addEventListener('click', midxCloseCtx);
    document.addEventListener('contextmenu', function (e) {
        if (!e.target.closest('#midx-grid') && !e.target.closest('#midx-ctx-menu')) midxCloseCtx();
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') midxCloseCtx(); });
    window.addEventListener('resize', midxCloseCtx);
    window.addEventListener('scroll', midxCloseCtx, true);
    return el;
}
function midxCloseCtx() {
    const el = document.getElementById('midx-ctx-menu');
    if (el) el.style.display = 'none';
}
function midxShowCtx(items, x, y) {
    const el = midxCtxEl();
    const main = document.createElement('div');
    main.className = 'card-ctx-main';
    items.forEach(function (it) {
        if (it.sep) {
            const s = document.createElement('div');
            s.className = 'card-ctx-sep';
            main.appendChild(s);
            return;
        }
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'card-ctx-item' + (it.danger ? ' card-ctx-item--danger' : '');
        if (it.disabled) b.disabled = true;
        b.innerHTML = '<i class="' + it.icon + '"></i> <span>' + escapeHtml(it.label) + '</span>';
        b.addEventListener('click', function (ev) {
            ev.stopPropagation();
            midxCloseCtx();
            if (typeof it.fn === 'function') it.fn();
        });
        main.appendChild(b);
    });
    el.innerHTML = '';
    el.appendChild(main);
    el.style.display = 'block';
    const r = el.getBoundingClientRect();
    let left = x, top = y;
    if (left + r.width > window.innerWidth - 8) left = window.innerWidth - r.width - 8;
    if (top + r.height > window.innerHeight - 8) top = window.innerHeight - r.height - 8;
    el.style.left = Math.max(8, left) + 'px';
    el.style.top = Math.max(8, top) + 'px';
}
function midxOnFolderCtx(event, id, name) {
    event.preventDefault();
    event.stopPropagation();
    midxShowCtx([
        { icon: 'fa-solid fa-folder-open', label: 'Abrir', fn: function () { loadMidias(id); } },
        { icon: 'fa-solid fa-pen', label: 'Renomear', fn: function () { midxRename('folder', id, name); } },
        { sep: true },
        { icon: 'fa-solid fa-trash', label: 'Excluir pasta', danger: true, fn: function () { midxDelete('folder', id); } }
    ], event.clientX, event.clientY);
}
function midxOnItemCtx(event, id) {
    event.preventDefault();
    event.stopPropagation();
    const it = (midxData.items || []).find(function (x) { return x.id === id; });
    const name = it ? it.nome : '';
    midxShowCtx([
        { icon: 'fa-brands fa-whatsapp', label: 'Enviar para lead', fn: function () { midxOpenSend(id); } },
        { icon: 'fa-solid fa-eye', label: 'Pré-visualizar', fn: function () { midxPreview(id); } },
        { icon: 'fa-solid fa-pen', label: 'Renomear', fn: function () { midxRename('item', id, name); } },
        { sep: true },
        { icon: 'fa-solid fa-trash', label: 'Excluir', danger: true, fn: function () { midxDelete('item', id); } }
    ], event.clientX, event.clientY);
}
function midxOnGridCtx(event) {
    if (event.target.closest('.midx-tile')) return; // tile tem o seu próprio menu
    event.preventDefault();
    midxShowCtx([
        { icon: 'fa-solid fa-folder-plus', label: 'Nova pasta', fn: midxNewFolder },
        { icon: 'fa-solid fa-arrow-up-from-bracket', label: 'Enviar arquivo', fn: function () {
            const i = document.getElementById('midx-file-input');
            if (i) i.click();
        } },
        { sep: true },
        { icon: 'fa-solid fa-rotate', label: 'Atualizar', fn: function () { loadMidias(); } }
    ], event.clientX, event.clientY);
}

// ---- upload ----
function midxReadAsDataURL(file) {
    return new Promise(function (resolve, reject) {
        const r = new FileReader();
        r.onload = function () { resolve(r.result); };
        r.onerror = reject;
        r.readAsDataURL(file);
    });
}
function midxCompressImage(file, maxDim, quality) {
    return new Promise(function (resolve, reject) {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = function () {
            let w = img.naturalWidth, h = img.naturalHeight;
            if (Math.max(w, h) > maxDim) { const s = maxDim / Math.max(w, h); w = Math.round(w * s); h = Math.round(h * s); }
            const c = document.createElement('canvas');
            c.width = w; c.height = h;
            c.getContext('2d').drawImage(img, 0, 0, w, h);
            URL.revokeObjectURL(url);
            resolve(c.toDataURL('image/jpeg', quality));
        };
        img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('img')); };
        img.src = url;
    });
}
async function midxUploadFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    let ok = 0;
    for (const file of files) {
        try {
            const isImg = file.type.startsWith('image/');
            const data = isImg ? await midxCompressImage(file, 1600, 0.82) : await midxReadAsDataURL(file);
            const thumb = isImg ? (await midxCompressImage(file, 240, 0.7)).split(',')[1] : null;
            const res = await fetch('/api/media', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ nome: file.name, data: data, thumb: thumb, folder_id: midxFolder })
            });
            const j = await res.json().catch(function () { return {}; });
            if (res.ok) ok++; else showToast(j.error || ('Falha em ' + file.name), 'danger');
        } catch (e) { showToast('Erro ao processar ' + file.name, 'danger'); }
    }
    if (ok) showToast(ok === 1 ? 'Arquivo adicionado.' : (ok + ' arquivos adicionados.'), 'success');
    loadMidias();
}
function midxDrop(e) {
    e.preventDefault();
    const grid = document.getElementById('midx-grid');
    if (grid) grid.classList.remove('is-drop');
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) midxUploadFiles(e.dataTransfer.files);
}
async function midxMoveDropped(e, folderId) {
    e.preventDefault();
    const id = e.dataTransfer && e.dataTransfer.getData('text/midx');
    if (!id) return;
    try {
        await fetch('/api/media/' + id, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ folder_id: folderId }) });
        loadMidias();
    } catch (err) { showToast('Erro ao mover.', 'danger'); }
}

// ---- preview ----
function midxPreview(id) {
    const it = (midxData.items || []).find(function (x) { return x.id === id; });
    if (!it) return;
    midxSendCtx = { id: it.id, nome: it.nome, tipo: it.tipo, legenda: it.legenda_padrao || '' };
    const url = '/api/media/' + id + '/raw';
    const body = document.getElementById('midx-preview-body');
    body.innerHTML =
        it.tipo === 'image' ? '<img src="' + url + '" style="max-width:100%; max-height:56vh; border-radius:8px;">' :
        it.tipo === 'video' ? '<video src="' + url + '" controls style="max-width:100%; max-height:56vh; border-radius:8px;"></video>' :
        it.tipo === 'audio' ? '<audio src="' + url + '" controls style="width:100%;"></audio>' :
        '<iframe src="' + url + '" style="width:100%; height:56vh; border:0; border-radius:8px; background:#fff;"></iframe>';
    document.getElementById('midx-preview-name').textContent = it.nome;
    document.getElementById('midx-preview-meta').textContent =
        (it.tipo || 'arquivo') + ' · ' + Math.max(1, Math.round((it.tamanho_bytes || 0) / 1024)) + ' KB';
    document.getElementById('midx-preview-legenda').value = it.legenda_padrao || '';
    document.getElementById('modalMidxPreview').classList.add('active');
}
async function midxSaveLegenda() {
    if (!midxSendCtx) return;
    const legenda = document.getElementById('midx-preview-legenda').value;
    try {
        await fetch('/api/media/' + midxSendCtx.id, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ legenda_padrao: legenda }) });
        midxSendCtx.legenda = legenda;
        const it = (midxData.items || []).find(function (x) { return x.id === midxSendCtx.id; });
        if (it) it.legenda_padrao = legenda;
        showToast('Legenda salva.', 'success');
    } catch (e) { showToast('Erro ao salvar a legenda.', 'danger'); }
}

// ---- enviar para lead ----
function midxOpenSend(id) {
    const it = (midxData.items || []).find(function (x) { return x.id === id; });
    if (!it) return;
    midxSendCtx = { id: it.id, nome: it.nome, tipo: it.tipo, legenda: it.legenda_padrao || '' };
    midxOpenSendModal();
}
function midxOpenSendFromPreview() {
    if (!midxSendCtx) return;
    document.getElementById('modalMidxPreview').classList.remove('active');
    midxOpenSendModal();
}
function midxOpenSendModal() {
    midxSendLead = null;
    document.getElementById('midx-send-file').textContent = midxSendCtx.nome;
    document.getElementById('midx-send-search').value = '';
    document.getElementById('midx-send-caption').value = midxSendCtx.legenda || '';
    document.getElementById('midx-send-leads').style.display = 'none';
    document.getElementById('midx-send-leads').innerHTML = '';
    document.getElementById('midx-send-chosen').style.display = 'none';
    document.getElementById('modalMidxSend').classList.add('active');
    if (!Array.isArray(leads) || !leads.length) { fetchLeadsFromServer(true); }
}
function midxRenderLeadPicker(q) {
    const box = document.getElementById('midx-send-leads');
    q = (q || '').trim().toLowerCase();
    if (!q) { box.style.display = 'none'; box.innerHTML = ''; return; }
    const digits = q.replace(/\D/g, '');
    const hits = (Array.isArray(leads) ? leads : []).filter(function (l) {
        return (l.nome || '').toLowerCase().includes(q) ||
            (digits.length >= 3 && String(l.telefone || '').replace(/\D/g, '').includes(digits));
    }).slice(0, 30);
    box.style.display = hits.length ? 'block' : 'none';
    box.innerHTML = hits.map(function (l) {
        const nm = JSON.stringify(String(l.nome || 'Lead')).replace(/"/g, '&quot;');
        return '<div class="midx-lead-row" onclick="midxPickLead(\'' + l.id + '\', ' + nm + ')">' +
            escapeHtml(l.nome || 'Lead') + ' <small>' + escapeHtml(l.telefone || '') + '</small></div>';
    }).join('') || '';
}
function midxPickLead(id, nome) {
    const l = (Array.isArray(leads) ? leads : []).find(function (x) { return x.id === id; });
    if (!l) return;
    midxSendLead = { id: l.id, nome: l.nome || nome, telefone: l.telefone };
    document.getElementById('midx-send-leads').style.display = 'none';
    document.getElementById('midx-send-search').value = '';
    const chosen = document.getElementById('midx-send-chosen');
    chosen.style.display = 'flex';
    chosen.innerHTML = '<i class="fa-solid fa-user" style="color:var(--accent-primary);"></i> ' +
        '<b>' + escapeHtml(midxSendLead.nome) + '</b> <span style="color:var(--text-muted);">' + escapeHtml(midxSendLead.telefone || '') + '</span>';
}
async function midxDoSend() {
    if (!midxSendCtx) return;
    if (!midxSendLead || !midxSendLead.telefone) { showToast('Escolha o paciente.', 'danger'); return; }
    const btn = document.getElementById('midx-send-btn');
    const caption = document.getElementById('midx-send-caption').value.trim();
    const msg = '[MEDIALIB:' + midxSendCtx.id + ']' + (caption ? ('[CAPTION:' + caption + ']') : '');
    if (btn) { btn.disabled = true; btn.classList.add('is-loading'); }
    try {
        const res = await fetch('/api/whatsapp/send', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to: midxSendLead.telefone, message: msg }) });
        const j = await res.json().catch(function () { return {}; });
        if (!res.ok || j.success === false) throw new Error(j.error || 'Falha no envio');
        closeModals();
        showToast('Mídia enviada para ' + midxSendLead.nome + '.', 'success');
        if (window.currentActiveChat && window.currentActiveChat.phone === midxSendLead.telefone && typeof openChat === 'function') {
            openChat(midxSendLead.telefone, midxSendLead.nome, true);
        }
    } catch (e) {
        showToast(e.message || 'Erro ao enviar.', 'danger');
    } finally {
        if (btn) { btn.disabled = false; btn.classList.remove('is-loading'); }
    }
}

// ---- seletor a partir do chat ----
async function openMidxPicker() {
    if (!window.currentActiveChat || !window.currentActiveChat.phone) { showToast('Abra uma conversa primeiro.', 'danger'); return; }
    document.getElementById('modalMidxLib').classList.add('active');
    midxLibNav(null);
}
async function midxLibNav(folder) {
    midxLibFolder = folder;
    const grid = document.getElementById('midx-lib-grid');
    if (grid) grid.innerHTML = '<div class="midx-empty"><span class="amicro-loader"><span></span><span></span><span></span></span></div>';
    try {
        const res = await fetch('/api/media' + (folder ? ('?folder=' + encodeURIComponent(folder)) : ''));
        midxLibData = await res.json();
    } catch (e) { midxLibData = { folders: [], items: [], breadcrumb: [] }; }
    const crumb = document.getElementById('midx-lib-crumb');
    if (crumb) crumb.innerHTML = midxCrumbHtml(midxLibData) + ' — clique num arquivo para enviar nesta conversa.';
    if (!grid) return;
    const fh = (midxLibData.folders || []).map(function (f) {
        return '<div class="midx-tile midx-tile--folder" onclick="midxLibNav(\'' + f.id + '\')">' +
            '<i class="fa-solid fa-folder midx-tile-ic"></i><span class="midx-tile-name">' + escapeHtml(f.nome) + '</span></div>';
    }).join('');
    const ih = (midxLibData.items || []).map(function (i) {
        const thumb = i.tipo === 'image'
            ? '<img class="midx-tile-thumb" loading="lazy" src="' + (i.thumb_base64 ? ('data:image/jpeg;base64,' + i.thumb_base64) : ('/api/media/' + i.id + '/raw')) + '" alt="">'
            : '<i class="fa-solid ' + (i.tipo === 'video' ? 'fa-film' : i.tipo === 'audio' ? 'fa-music' : 'fa-file-lines') + ' midx-tile-ic"></i>';
        const leg = JSON.stringify(String(i.legenda_padrao || '')).replace(/"/g, '&quot;');
        return '<div class="midx-tile" onclick="midxLibPick(\'' + i.id + '\', ' + leg + ')">' +
            thumb + '<span class="midx-tile-name">' + escapeHtml(i.nome) + '</span></div>';
    }).join('');
    grid.innerHTML = (fh + ih) || '<div class="midx-empty"><i class="fa-solid fa-folder-open"></i><span>Vazio.</span></div>';
}
async function midxLibPick(id, legendaPadrao) {
    const caption = await customPrompt('Legenda (opcional):', legendaPadrao || '', 'Enviar mídia');
    if (caption === null) return;
    const to = window.currentActiveChat && window.currentActiveChat.phone;
    if (!to) return;
    const biz = window.currentActiveChat.biz || '';
    const msg = '[MEDIALIB:' + id + ']' + (caption.trim() ? ('[CAPTION:' + caption.trim() + ']') : '');
    closeModals();
    try {
        const res = await fetch('/api/whatsapp/send', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to: to, biz: biz, message: msg }) });
        const j = await res.json().catch(function () { return {}; });
        if (!res.ok || j.success === false) throw new Error(j.error || 'Falha no envio');
        if (typeof openChat === 'function') openChat(to, window.currentActiveChat.name, true);
    } catch (e) { showToast(e.message || 'Erro ao enviar.', 'danger'); }
}

// ========================================================================
// ROI de Anúncios — consome /api/marketing/status | /roi | /sync
// ========================================================================
function mktBRL(n) { return n == null ? '—' : 'R$ ' + (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function mktInt(n) { return (Number(n) || 0).toLocaleString('pt-BR'); }
function mktPct(v) { return v == null ? '—' : (v * 100).toFixed(v * 100 < 10 ? 1 : 0) + '%'; }
function mktDateStr(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function mktBrDate(iso) { const p = String(iso).split('-'); return p[2] + '/' + p[1] + '/' + p[0]; }
function mktRoasHtml(v, hasRevenue) {
    if (v == null || !hasRevenue) return '<span style="color:var(--text-muted);">—</span>';
    const color = Number(v) >= 1 ? 'var(--accent-success)' : 'var(--accent-danger)';
    return '<span style="font-weight:700; color:' + color + ';">' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '×</span>';
}

// Período: presets (7 / 30 / 90 dias) ou intervalo custom via AirDatepicker,
// no mesmo padrão do Dashboard. Fonte da verdade: window._mktRange.
function mktDefaultRange() {
    return {
        since: mktDateStr(new Date(Date.now() - 30 * 86400 * 1000)),
        until: mktDateStr(new Date()),
        preset: 30
    };
}

function mktSetRange(days) {
    window._mktRange = {
        since: mktDateStr(new Date(Date.now() - days * 86400 * 1000)),
        until: mktDateStr(new Date()),
        preset: days
    };
    if (window._mktAirDp) window._mktAirDp.clear();
    loadMarketingView();
}

function mktOpenRangePicker(inputEl) {
    if (window._mktAirDp) { window._mktAirDp.show(); return; }
    if (typeof AirDatepicker === 'undefined') return;
    window._mktAirDp = new AirDatepicker(inputEl, {
        locale: typeof airDatepickerLocalePt !== 'undefined' ? airDatepickerLocalePt : undefined,
        dateFormat: 'dd/MM/yyyy',
        range: true,
        multipleDatesSeparator: ' – ',
        maxDate: new Date(),
        onSelect({ date }) {
            if (Array.isArray(date) && date.length === 2) {
                const a = date[0] <= date[1] ? date[0] : date[1];
                const b = date[0] <= date[1] ? date[1] : date[0];
                window._mktRange = { since: mktDateStr(a), until: mktDateStr(b), preset: null };
                loadMarketingView();
            }
        }
    });
    window._mktAirDp.show();
}

function mktClearRange() {
    if (window._mktAirDp) window._mktAirDp.clear();
    mktSetRange(30);
}

function mktRenderRangeControls() {
    const r = window._mktRange || mktDefaultRange();
    document.querySelectorAll('#view-marketing .mkt-segment [data-mkt-range]').forEach(b => {
        b.classList.toggle('is-active', Number(b.dataset.mktRange) === r.preset);
    });
    const custom = r.preset == null;
    const field = document.getElementById('mkt-daterange');
    const wrap = document.getElementById('mkt-daterange-wrap');
    const clr = document.getElementById('mkt-dr-clear');
    if (field) field.value = custom ? mktBrDate(r.since) + ' – ' + mktBrDate(r.until) : '';
    if (wrap) wrap.classList.toggle('is-active', custom);
    if (clr) clr.hidden = !custom;
}

// key | label | kind (money|int|pct|roas|text) | eff (efficiency group) | hint (th title)
const MKT_COLS = [
    { key: 'name', label: 'Campanha', kind: 'text' },
    { key: 'gasto', label: 'Gasto', kind: 'money' },
    { key: 'msg_started', label: 'Conversas', kind: 'int', hint: 'Conversas de WhatsApp iniciadas pelo anúncio (número do Meta). Diferença pra Leads = perda de atribuição no CRM.' },
    { key: 'leads', label: 'Leads', kind: 'int' },
    { key: 'qualificados', label: 'Qualif.', kind: 'int' },
    { key: 'consultas', label: 'Consultas', kind: 'int' },
    { key: 'conv', label: 'Conv.', kind: 'pct' },
    { key: 'ganhos', label: 'Ganhos', kind: 'int' },
    { key: 'receita', label: 'Receita', kind: 'money' },
    { key: 'custo_por_lead', label: 'Custo/lead', kind: 'money', eff: true },
    { key: 'custo_por_consulta', label: 'Custo/consulta', kind: 'money', eff: true },
    { key: 'roas', label: 'ROAS', kind: 'roas', eff: true }
];
window._mktSort = window._mktSort || { key: 'gasto', dir: -1 };

function mktSortBy(key) {
    const s = window._mktSort;
    if (s.key === key) s.dir = -s.dir;
    else { s.key = key; s.dir = key === 'name' ? 1 : -1; }
    if (window._mktRoi) renderMarketingRoi(window._mktRoi);
}

async function loadMarketingView() {
    if (!window._mktRange) window._mktRange = mktDefaultRange();
    const { since, until } = window._mktRange;
    mktRenderRangeControls();

    const isAdmin = typeof loggedUser !== 'undefined' && loggedUser && (loggedUser.role === 'admin' || loggedUser.username === 'admin');
    const syncBtn = document.getElementById('mkt-sync-btn');
    if (syncBtn) syncBtn.style.display = isAdmin ? 'inline-flex' : 'none';

    const statusEl = document.getElementById('mkt-status');
    try {
        const s = await fetch('/api/marketing/status').then(r => r.json());
        if (!s.configurado) {
            mktShowEmpty('Integração não configurada. Defina <code>META_ADS_ACCOUNT_ID</code> e um token com <code>ads_read</code> no <code>.env</code> do servidor.');
            if (statusEl) statusEl.innerHTML = '';
            return;
        }
        if (statusEl) {
            const last = s.ultimo_sync && s.ultimo_sync.at ? new Date(s.ultimo_sync.at) : null;
            statusEl.innerHTML = '<i class="fa-solid fa-circle" style="font-size:0.5rem; color:' + (last ? 'var(--accent-success)' : 'var(--text-muted)') + ';"></i>'
                + ' Conta <b>' + escapeHtml(s.conta || '') + '</b> · último sync '
                + (last ? '<b>' + last.toLocaleString('pt-BR') + '</b>' : '<i>ainda não rodou — clique em Sincronizar</i>')
                + (s.ultimo_sync && s.ultimo_sync.insight_rows != null ? ' · ' + s.ultimo_sync.insight_rows + ' linhas de insight' : '');
        }
    } catch (e) { /* status é best-effort */ }

    const tbody = document.getElementById('mkt-tbody');
    const empty = document.getElementById('mkt-empty');
    const wrap = document.getElementById('mkt-table-wrap');
    if (wrap) wrap.style.display = '';
    if (empty) empty.style.display = 'none';
    if (tbody) tbody.innerHTML = '<tr><td colspan="' + MKT_COLS.length + '" style="padding:1.75rem; text-align:center; color:var(--text-muted);"><i class="fa-solid fa-spinner fa-spin"></i> Carregando…</td></tr>';
    try {
        const qs = new URLSearchParams({ since: since, until: until });
        const data = await fetch('/api/marketing/roi?' + qs.toString()).then(r => r.json());
        if (data.error) throw new Error(data.error);
        window._mktRoi = data;
        renderMarketingRoi(data);
    } catch (e) {
        window._mktRoi = null;
        if (tbody) tbody.innerHTML = '<tr><td colspan="' + MKT_COLS.length + '" style="padding:1.75rem; text-align:center; color:var(--accent-danger);">' + escapeHtml(e.message || 'Erro') + '</td></tr>';
    }
}

function mktShowEmpty(html) {
    const summary = document.getElementById('mkt-summary');
    const wrap = document.getElementById('mkt-table-wrap');
    const legend = document.getElementById('mkt-legend');
    const empty = document.getElementById('mkt-empty');
    if (summary) { summary.style.display = 'none'; summary.innerHTML = ''; }
    if (wrap) wrap.style.display = 'none';
    if (legend) legend.style.display = 'none';
    if (empty) { empty.style.display = 'block'; empty.innerHTML = '<i class="fa-solid fa-circle-info"></i> ' + html; }
}

function renderMarketingRoi(data) {
    const t = data.totais || {};
    const hasRevenue = (Number(t.receita) || 0) > 0;
    const convTotal = t.leads ? (t.consultas || 0) / t.leads : null;

    // Resumo — tira única, com "custo por consulta" como número de decisão
    const summary = document.getElementById('mkt-summary');
    const fig = (label, val, primary) =>
        '<div class="mkt-fig' + (primary ? ' is-primary' : '') + '">'
        + '<span class="mkt-fig-l">' + label + '</span>'
        + '<span class="mkt-fig-v">' + val + '</span></div>';
    if (summary) {
        summary.style.display = 'flex';
        summary.innerHTML =
            fig('Custo por consulta', mktBRL(t.custo_por_consulta), true)
            + fig('Investido', mktBRL(t.gasto))
            + fig('Leads', mktInt(t.leads))
            + fig('Consultas', mktInt(t.consultas) + '  ·  ' + mktPct(convTotal))
            + fig('Receita', mktBRL(t.receita))
            + fig('ROAS', hasRevenue ? mktRoasHtml(t.roas, true) : '<span style="color:var(--text-muted);">—</span>');
    }

    const wrap = document.getElementById('mkt-table-wrap');
    const empty = document.getElementById('mkt-empty');
    const legend = document.getElementById('mkt-legend');
    const theadRow = document.getElementById('mkt-thead-row');
    const tbody = document.getElementById('mkt-tbody');
    const tfoot = document.getElementById('mkt-tfoot');

    let rows = (data.campanhas || []).map(c => Object.assign({}, c, {
        conv: c.leads ? (c.consultas || 0) / c.leads : null
    }));
    if (!rows.length) {
        if (summary) summary.style.display = 'none';
        if (wrap) wrap.style.display = 'none';
        if (legend) legend.style.display = 'none';
        if (empty) {
            empty.style.display = 'block';
            empty.innerHTML = '<i class="fa-solid fa-circle-info"></i> Nenhum gasto ou lead de anúncio no período. Se a conta acabou de ser ligada, clique em <b>Sincronizar</b>.';
        }
        return;
    }
    if (wrap) wrap.style.display = '';
    if (empty) empty.style.display = 'none';

    // flags: menor custo/consulta (entre quem tem consulta) e gasto sem lead
    let bestKey = null, bestVal = Infinity;
    rows.forEach(c => {
        if ((c.consultas || 0) > 0 && c.custo_por_consulta != null && c.custo_por_consulta < bestVal) {
            bestVal = c.custo_por_consulta; bestKey = c;
        }
    });

    // ordena (nulls sempre por último)
    const s = window._mktSort;
    rows.sort((a, b) => {
        let av = a[s.key], bv = b[s.key];
        if (s.key === 'name') return String(av || '').localeCompare(String(bv || '')) * s.dir;
        av = (av == null ? null : Number(av)); bv = (bv == null ? null : Number(bv));
        if (av == null && bv == null) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        return (av - bv) * s.dir;
    });

    const maxGasto = Math.max.apply(null, rows.map(c => Number(c.gasto) || 0).concat([1]));

    const firstEffKey = (MKT_COLS.find(c => c.eff) || {}).key;

    // cabeçalho com ordenação
    if (theadRow) theadRow.innerHTML = MKT_COLS.map(col => {
        const sorted = s.key === col.key;
        const caret = sorted ? (s.dir < 0 ? 'fa-caret-down' : 'fa-caret-up') : 'fa-sort';
        const cls = [sorted ? 'is-sorted' : '', col.key === firstEffKey ? 'col-eff-start' : ''].filter(Boolean).join(' ');
        const title = col.hint ? ' title="' + col.hint.replace(/"/g, '&quot;') + '"' : '';
        return '<th' + (cls ? ' class="' + cls + '"' : '') + title + ' onclick="mktSortBy(\'' + col.key + '\')">'
            + col.label + '<i class="fa-solid ' + caret + ' mkt-caret"></i></th>';
    }).join('');

    // linhas
    if (tbody) tbody.innerHTML = rows.map(c => {
        const dim = (Number(c.gasto) || 0) === 0 && (Number(c.leads) || 0) === 0;
        const wasteFlag = (Number(c.gasto) || 0) > 0 && (Number(c.leads) || 0) === 0;
        const bestFlag = c === bestKey;
        const dot = bestFlag ? 'var(--accent-success)' : wasteFlag ? 'var(--accent-danger)' : 'transparent';
        const gastoPct = Math.round((Number(c.gasto) || 0) / maxGasto * 100);
        const bar = (Number(c.gasto) || 0) > 0 ? '<div class="mkt-bar" style="width:' + Math.max(gastoPct, 3) + '%;"></div>' : '';
        const td = (v, cls) => '<td' + (cls ? ' class="' + cls + '"' : '') + '>' + v + '</td>';
        return '<tr' + (dim ? ' class="is-dim"' : '') + '>'
            + '<td><span class="mkt-dot" style="background:' + dot + ';"></span>' + escapeHtml(c.name || '—') + '</td>'
            + '<td>' + mktBRL(c.gasto) + bar + '</td>'
            + td(mktInt(c.msg_started))
            + td(mktInt(c.leads))
            + td(mktInt(c.qualificados))
            + td(mktInt(c.consultas))
            + td(mktPct(c.conv))
            + td(mktInt(c.ganhos))
            + td(mktBRL(c.receita))
            + td(c.custo_por_lead != null ? mktBRL(c.custo_por_lead) : '—', 'col-eff-start')
            + td(c.custo_por_consulta != null ? mktBRL(c.custo_por_consulta) : '—')
            + td(mktRoasHtml(c.roas, hasRevenue))
            + '</tr>';
    }).join('');

    // totais
    if (tfoot) tfoot.innerHTML = '<tr>'
        + '<td>Total</td>'
        + '<td>' + mktBRL(t.gasto) + '</td>'
        + '<td>' + mktInt(t.msg_started) + '</td>'
        + '<td>' + mktInt(t.leads) + '</td>'
        + '<td>' + mktInt(t.qualificados) + '</td>'
        + '<td>' + mktInt(t.consultas) + '</td>'
        + '<td>' + mktPct(convTotal) + '</td>'
        + '<td>' + mktInt(t.ganhos) + '</td>'
        + '<td>' + mktBRL(t.receita) + '</td>'
        + '<td class="col-eff-start">' + mktBRL(t.custo_por_lead) + '</td>'
        + '<td>' + mktBRL(t.custo_por_consulta) + '</td>'
        + '<td>' + mktRoasHtml(t.roas, hasRevenue) + '</td>'
        + '</tr>';

    // legenda
    if (legend) {
        legend.style.display = 'flex';
        const rev = document.getElementById('mkt-legend-rev');
        if (rev) rev.innerHTML = hasRevenue ? '' : '<i class="fa-solid fa-circle-info"></i> Receita e ROAS ficam zerados até os leads em “Ganho” terem valor preenchido.';
    }
}

async function marketingSyncNow() {
    const btn = document.getElementById('mkt-sync-btn');
    if (btn) { btn.disabled = true; btn._label = btn.innerHTML; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Sincronizando…'; }
    try {
        const r = await fetch('/api/marketing/sync?days=30', { method: 'POST' }).then(r => r.json());
        if (r.error) throw new Error(r.error);
        if (r.skipped) showToast('Sync pulado: ' + (r.reason || 'sem config'), 'danger');
        else showToast('Sync ok: ' + (r.campaigns || 0) + ' campanhas, ' + (r.insight_rows || 0) + ' linhas', 'success');
        await loadMarketingView();
    } catch (e) {
        showToast(e.message || 'Erro no sync', 'danger');
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = btn._label || '<i class="fa-solid fa-cloud-arrow-down"></i> Sincronizar'; }
    }
}

// ============================================================================
// SEGUNDO CÉREBRO — notas da clínica (crm_brain_notes). Todo mundo lê; só admin
// cria/edita, porque as notas R_ mudam o que a IA do WhatsApp fala com paciente.
// ============================================================================
let brnNotas = [];
let brnSelId = null;
let brnEditando = false;
let brnModo = 'painel';
let brnPainelSujo = true; // recarrega o painel quando as notas mudam pela aba Notas

// Painel = o app que vivia na pasta segundo-cerebro-natuclinic (cerebro.html), lendo
// as notas do banco. Notas = gerenciador simples (lista, editor, importar, testar).
function brnSetMode(modo) {
    brnModo = modo;
    document.querySelectorAll('.brn-mode').forEach(b => {
        const on = b.dataset.mode === modo;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-selected', on);
    });
    const painel = document.getElementById('brn-painel');
    document.getElementById('brn-notas').style.display = modo === 'notas' ? 'flex' : 'none';
    painel.style.display = modo === 'painel' ? 'block' : 'none';
    if (modo === 'painel' && brnPainelSujo) {
        brnPainelSujo = false;
        if (painel.getAttribute('src')) painel.contentWindow.location.reload();
        else painel.src = 'cerebro.html';
    }
    if (modo === 'notas') loadBrain();
}

const BRN_GRUPOS = [
    { p: 'R', titulo: 'Recursos', uso: 'IA do WhatsApp, Copiloto e Ask AI' },
    { p: 'A', titulo: 'Áreas', uso: 'Copiloto e Ask AI' },
    { p: 'P', titulo: 'Projetos', uso: 'Só Ask AI' },
    { p: 'X', titulo: 'Arquivo', uso: 'Só Ask AI' },
    { p: '', titulo: 'Outras', uso: 'Só Ask AI' },
];

function brnPrefixo(nome) {
    const m = /^([PARX])_/i.exec(String(nome || ''));
    return m ? m[1].toUpperCase() : '';
}

async function loadBrain() {
    const acts = document.getElementById('brn-admin-actions');
    if (acts) acts.style.display = krlIsAdmin() ? 'flex' : 'none';
    try {
        const res = await fetch('/api/brain');
        const json = await res.json();
        if (!res.ok) throw new Error(json.error);
        brnNotas = json.notas || [];
    } catch (e) {
        showToast(e.message || 'Erro ao carregar o Segundo Cérebro.', 'danger');
        brnNotas = [];
    }
    if (brnSelId && !brnNotas.some(n => n.id === brnSelId)) brnSelId = null;
    brnRenderList();
    brnRenderMain();
}

function brnRenderList() {
    const list = document.getElementById('brn-list');
    if (!list) return;
    const q = (document.getElementById('brn-search')?.value || '').trim().toLowerCase();
    const filtradas = q
        ? brnNotas.filter(n => n.nome.toLowerCase().includes(q) || String(n.conteudo || '').toLowerCase().includes(q))
        : brnNotas;
    if (!filtradas.length) {
        list.innerHTML = '<p class="brn-list-empty">' + (q ? 'Nenhuma nota com esse termo.' : 'Nenhuma nota ainda.') + '</p>';
        return;
    }
    list.innerHTML = BRN_GRUPOS.map(g => {
        const notas = filtradas.filter(n => brnPrefixo(n.nome) === g.p);
        if (!notas.length) return '';
        return '<div class="brn-group">' +
            '<div class="brn-group-title">' + g.titulo + '<span>' + escapeHtml(g.uso) + '</span></div>' +
            notas.map(n => '<button class="brn-item' + (n.id === brnSelId ? ' is-active' : '') + '" onclick="brnSelect(\'' + n.id + '\')">' +
                '<i class="fa-regular fa-file-lines"></i><span>' + escapeHtml(n.nome) + '</span></button>').join('') +
            '</div>';
    }).join('');
}

async function brnSelect(id) {
    if (brnEditando && !await customConfirm('Descartar as alterações desta nota?', 'Descartar')) return;
    brnSelId = id;
    brnEditando = false;
    brnRenderList();
    brnRenderMain();
}

function brnRenderMain() {
    const main = document.getElementById('brn-main');
    if (!main) return;
    const n = brnNotas.find(x => x.id === brnSelId);
    if (!n && !brnEditando) {
        main.innerHTML = '<div class="brn-empty"><i class="fa-solid fa-brain"></i><p>' +
            (brnNotas.length ? 'Escolha uma nota na lista.' : 'Nenhuma nota ainda. Importe os .md do segundo cérebro ou crie uma nota.') +
            '</p></div>';
        return;
    }
    if (brnEditando) {
        main.innerHTML =
            '<div class="brn-note-head">' +
            '<input id="brn-edit-nome" class="brn-input brn-input--title" placeholder="R_nome-da-nota" value="' + escapeHtml(n ? n.nome : '') + '">' +
            '<div class="brn-note-actions">' +
            '<button class="btn-cancel" onclick="brnCancelEdit()">Cancelar</button>' +
            '<button class="btn-save" id="brn-save-btn" onclick="brnSave()"><i class="fa-solid fa-floppy-disk"></i> Salvar</button>' +
            '</div></div>' +
            '<p class="brn-hint">O prefixo do nome decide quem usa a nota: R_ chega à IA do WhatsApp, A_ ao Copiloto, P_ e X_ só ao Ask AI. Linhas com [CONFIRMAR] nunca chegam ao paciente.</p>' +
            '<textarea id="brn-edit-conteudo" class="brn-input brn-editor" spellcheck="true">' + escapeHtml(n ? n.conteudo : '') + '</textarea>';
        return;
    }
    const grupo = BRN_GRUPOS.find(g => g.p === brnPrefixo(n.nome));
    const quem = n.updated_by ? ' por ' + escapeHtml(n.updated_by) : '';
    main.innerHTML =
        '<div class="brn-note-head">' +
        '<div><h3 class="brn-note-title">' + escapeHtml(n.nome) + '</h3>' +
        '<div class="brn-note-meta"><span class="brn-chip brn-chip--' + (grupo.p || 'O') + '">' + escapeHtml(grupo.uso) + '</span>' +
        '<span>Atualizada em ' + escapeHtml(brnData(n.updated_at)) + quem + '</span></div></div>' +
        (krlIsAdmin()
            ? '<div class="brn-note-actions">' +
              '<button class="btn-secondary" onclick="brnDelete()"><i class="fa-regular fa-trash-can"></i> Excluir</button>' +
              '<button class="btn-save" onclick="brnEdit()"><i class="fa-solid fa-pen"></i> Editar</button></div>'
            : '') +
        '</div>' +
        '<article class="brn-md">' + brnMarkdown(n.conteudo) + '</article>';
}

function brnData(sql) {
    const d = typeof parseSqlDate === 'function' ? parseSqlDate(sql) : null;
    return d ? d.toLocaleDateString('pt-BR') : '';
}

function brnEdit() { brnEditando = true; brnRenderMain(); }

async function brnNew() {
    if (brnEditando && !await customConfirm('Descartar as alterações desta nota?', 'Descartar')) return;
    brnSelId = null;
    brnEditando = true;
    brnRenderList();
    brnRenderMain();
    document.getElementById('brn-edit-nome')?.focus();
}

function brnCancelEdit() { brnEditando = false; brnRenderMain(); }

async function brnSave() {
    const nome = document.getElementById('brn-edit-nome').value.trim();
    const conteudo = document.getElementById('brn-edit-conteudo').value;
    if (!nome) { showToast('Dê um nome para a nota.', 'danger'); return; }
    const btn = document.getElementById('brn-save-btn');
    if (btn) btn.disabled = true;
    try {
        const res = await fetch(brnSelId ? '/api/brain/' + brnSelId : '/api/brain', {
            method: brnSelId ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nome, conteudo })
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error);
        if (json.id) brnSelId = json.id;
        brnEditando = false;
        brnPainelSujo = true;
        showToast('Nota salva.');
        await loadBrain();
    } catch (e) {
        showToast(e.message || 'Erro ao salvar a nota.', 'danger');
        if (btn) btn.disabled = false;
    }
}

async function brnDelete() {
    const n = brnNotas.find(x => x.id === brnSelId);
    if (!n || !await customConfirm('Excluir a nota "' + n.nome + '"? A IA deixa de usar o que está nela.', 'Excluir nota')) return;
    try {
        const res = await fetch('/api/brain/' + n.id, { method: 'DELETE' });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error);
        brnSelId = null;
        brnPainelSujo = true;
        showToast('Nota excluída.');
        loadBrain();
    } catch (e) { showToast(e.message || 'Erro ao excluir a nota.', 'danger'); }
}

async function brnImportFiles(files) {
    const lista = Array.from(files || []).filter(f => /\.(md|txt|markdown)$/i.test(f.name));
    if (!lista.length) { showToast('Escolha arquivos .md ou .txt.', 'danger'); return; }
    try {
        const notas = await Promise.all(lista.map(async f => ({ nome: f.name, conteudo: await f.text() })));
        const res = await fetch('/api/brain/import', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notas })
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error);
        brnPainelSujo = true;
        showToast(json.criadas + ' nota(s) nova(s), ' + json.atualizadas + ' atualizada(s).');
        loadBrain();
    } catch (e) { showToast(e.message || 'Erro ao importar.', 'danger'); }
}

function brnOpenTest() {
    document.getElementById('brn-test-result').innerHTML = '';
    document.getElementById('modalBrnTest').classList.add('active');
    document.getElementById('brn-test-texto').focus();
}

async function brnRunTest() {
    const texto = document.getElementById('brn-test-texto').value.trim();
    const uso = document.getElementById('brn-test-uso').value;
    const out = document.getElementById('brn-test-result');
    if (!texto) return;
    const btn = document.getElementById('brn-test-btn');
    btn.disabled = true;
    try {
        const res = await fetch('/api/brain/preview', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texto, uso })
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error);
        out.innerHTML = json.contexto
            ? '<pre>' + escapeHtml(json.contexto) + '</pre>'
            : '<p class="brn-list-empty">Nenhum trecho das notas tem a ver com essa mensagem. A IA responde só com as instruções de sempre.</p>';
    } catch (e) {
        out.innerHTML = '<p class="brn-list-empty">' + escapeHtml(e.message || 'Erro ao testar.') + '</p>';
    } finally { btn.disabled = false; }
}

// Markdown das notas (vieram do Notion/Claude): títulos, listas, tabelas,
// citações, código, negrito/itálico e links. Escapa ANTES de converter, igual
// ao renderAiMarkdownLite — senão um "<" do texto vira tag.
function brnInline(s) {
    return s
        .replace(/\\([\\`*_{}\[\]()#+\-.!|>~])/g, (m, c) => '&#' + c.charCodeAt(0) + ';')
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[^*\w])\*(?!\s)(.+?)\*(?!\w)/g, '$1<em>$2</em>')
        .replace(/(^|[^\w&#])_(?!\s)(.+?)_(?!\w)/g, '$1<em>$2</em>')
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
}

function brnMarkdown(md) {
    const linhas = escapeHtml(md || '').replace(/\r/g, '').split('\n');
    const ehTabela = l => /^\s*\|.*\|\s*$/.test(l);
    const ehLista = l => /^\s*(?:[-*+]|\d+\.)\s+/.test(l);
    const celulas = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => brnInline(c.trim()));
    let html = '';
    let i = 0;
    while (i < linhas.length) {
        const l = linhas[i];
        if (/^```/.test(l)) {
            const bloco = [];
            for (i++; i < linhas.length && !/^```/.test(linhas[i]); i++) bloco.push(linhas[i]);
            html += '<pre><code>' + bloco.join('\n') + '</code></pre>';
            i++;
            continue;
        }
        const h = /^(#{1,6})\s+(.+)/.exec(l);
        if (h) {
            const n = Math.min(h[1].length + 1, 6);
            html += '<h' + n + '>' + brnInline(h[2]) + '</h' + n + '>';
            i++;
            continue;
        }
        if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { html += '<hr>'; i++; continue; }
        if (ehTabela(l) && /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(linhas[i + 1] || '')) {
            html += '<div class="brn-table"><table><thead><tr>' + celulas(l).map(c => '<th>' + c + '</th>').join('') + '</tr></thead><tbody>';
            for (i += 2; i < linhas.length && ehTabela(linhas[i]); i++) {
                html += '<tr>' + celulas(linhas[i]).map(c => '<td>' + c + '</td>').join('') + '</tr>';
            }
            html += '</tbody></table></div>';
            continue;
        }
        if (/^&gt;\s?/.test(l)) {
            const bloco = [];
            for (; i < linhas.length && /^&gt;\s?/.test(linhas[i]); i++) bloco.push(brnInline(linhas[i].replace(/^&gt;\s?/, '')));
            html += '<blockquote>' + bloco.join('<br>') + '</blockquote>';
            continue;
        }
        if (ehLista(l)) {
            const ordenada = /^\s*\d+\./.test(l);
            html += ordenada ? '<ol>' : '<ul>';
            for (; i < linhas.length && ehLista(linhas[i]) && /^\s*\d+\./.test(linhas[i]) === ordenada; i++) {
                html += '<li>' + brnInline(linhas[i].replace(/^\s*(?:[-*+]|\d+\.)\s+/, '')) + '</li>';
            }
            html += ordenada ? '</ol>' : '</ul>';
            continue;
        }
        if (!l.trim()) { i++; continue; }
        const par = [];
        do { par.push(brnInline(linhas[i])); i++; }
        while (i < linhas.length && linhas[i].trim() && !/^(#{1,6}\s|```|&gt;)/.test(linhas[i]) && !ehLista(linhas[i]) && !ehTabela(linhas[i]));
        html += '<p>' + par.join('<br>') + '</p>';
    }
    return html;
}

// Janelas (.modal-overlay) ficam direto no <body>. Dentro do conteúdo principal,
// qualquer estilo que crie um "bloco de contenção" no caminho (filtro, transform,
// extensões do navegador que aplicam filtro, como modo escuro) prende o
// position:fixed na área do conteúdo: a janela abria espremida no topo e a
// barra lateral ficava por cima do fundo escurecido.
(function moverJanelasParaBody() {
    const mover = () => document.querySelectorAll('.modal-overlay').forEach((m) => {
        if (m.parentElement !== document.body) document.body.appendChild(m);
    });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mover);
    else mover();
    // Janelas criadas depois (ex.: abertas por código) também vão pro body ao aparecer.
    document.addEventListener('transitionrun', (ev) => {
        const t = ev.target;
        if (t && t.classList && t.classList.contains('modal-overlay') && t.parentElement !== document.body) document.body.appendChild(t);
    }, true);
})();
