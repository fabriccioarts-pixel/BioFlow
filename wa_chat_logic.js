// === WHATSAPP CHAT LOGIC ===
let quickReplies = [];
let editingQuickReplyShortcut = null;
let activeQuickReplyIndex = 0;

// ============================================
// OCIOSIDADE — a tela do CRM fica aberta o dia todo no computador da recepção,
// e cada consulta automática gasta CPU na Vercel (o plano Hobby bloqueia por
// CPU). Sem mexer no mouse/teclado há 3 min, os polls mais frequentes
// desaceleram; qualquer interação volta ao ritmo normal na hora.
// ============================================
const CRM_OCIOSO_APOS_MS = 3 * 60 * 1000;
let _crmUltimaInteracao = Date.now();
['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart', 'focus'].forEach(ev => {
    window.addEventListener(ev, () => { _crmUltimaInteracao = Date.now(); }, { passive: true, capture: true });
});
window.crmUsuarioOcioso = () => (Date.now() - _crmUltimaInteracao) > CRM_OCIOSO_APOS_MS;

// ============================================
// TRAVA DE ATENDIMENTO (evita atropelo entre atendentes na mesma conversa)
// ============================================
const LEAD_LOCK_RENEW_INTERVAL_MS = 60 * 1000; // renova a posse a cada 60s enquanto a conversa está aberta
const LEAD_LOCK_TIMEOUT_MS = 5 * 60 * 1000; // precisa bater com LOCK_TIMEOUT_MINUTES no api-server.js

window.chatLockState = { leadId: null, locked: false, ownerId: null };
let leadLockRenewTimer = null;

function parseD1TimestampMs(rawTs) {
    if (!rawTs) return 0;
    let isoStr = String(rawTs).trim();
    if (isoStr.includes(' ') && !isoStr.includes('T')) {
        isoStr = isoStr.replace(' ', 'T') + 'Z';
    }
    const ms = new Date(isoStr).getTime();
    return isNaN(ms) ? 0 : ms;
}

function stopLeadLockRenewal() {
    if (leadLockRenewTimer) {
        clearInterval(leadLockRenewTimer);
        leadLockRenewTimer = null;
    }
}

function applyChatLockUI(locked, ownerName) {
    const banner = document.getElementById('chat-lock-banner');
    const bannerText = document.getElementById('chat-lock-banner-text');
    const input = document.getElementById('chat-input-text');
    const sendBtn = document.getElementById('btn-chat-send');
    const attachBtn = document.getElementById('btn-chat-attach');

    if (banner) banner.style.display = locked ? 'flex' : 'none';
    if (bannerText && locked) {
        bannerText.textContent = `Esta conversa está em atendimento por ${ownerName || 'outro atendente'}. Ela fica livre quando essa pessoa ficar inativa, ou assuma agora.`;
    }
    if (input) input.disabled = !!locked;
    if (sendBtn) sendBtn.disabled = !!locked;
    if (attachBtn) attachBtn.disabled = !!locked;
}

function getLockOwnerDisplayName(ownerId) {
    if (!ownerId) return 'outro atendente';
    const nome = (typeof resolveDisplayName === 'function') ? resolveDisplayName(ownerId) : ownerId;
    // Duas contas com o mesmo nome (ex.: "admin" e o e-mail, as duas "Fabricio
    // Alves"): mostra a conta, senão parece que a conversa está trancada pra si mesmo.
    const eu = (typeof loggedUser !== 'undefined' && loggedUser) ? loggedUser.username : null;
    const meuNome = eu && typeof resolveDisplayName === 'function' ? resolveDisplayName(eu) : null;
    return nome && nome === meuNome && ownerId !== eu ? `${nome} (outra conta: ${ownerId})` : nome;
}

// Botão "Assumir a conversa" do aviso de trancada.
async function forcarAssumirConversa() {
    const leadId = window.chatLockState && window.chatLockState.leadId;
    if (!leadId) return;
    try {
        const res = await fetch(`/api/leads/${leadId}/claim`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ forcar: true }) });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) { if (typeof showToast === 'function') showToast(json.error || 'Não foi possível assumir a conversa.', 'danger'); return; }
        window.chatLockState = { leadId, locked: false, ownerId: json.owner_id };
        applyChatLockUI(false);
        stopLeadLockRenewal();
        leadLockRenewTimer = setInterval(() => renewLeadConversation(leadId), LEAD_LOCK_RENEW_INTERVAL_MS);
        const lead = (typeof leads !== 'undefined' ? leads : []).find(l => l.id === leadId);
        if (lead) { lead.owner_id = json.owner_id; if (window.currentActiveChat) renderLeadInfoPanel(lead, window.currentActiveChat.phone); }
        if (typeof showToast === 'function') showToast('Você assumiu a conversa.', 'success');
    } catch (e) {
        if (typeof showToast === 'function') showToast('Erro de conexão ao assumir a conversa.', 'danger');
    }
}
if (typeof window !== 'undefined') window.forcarAssumirConversa = forcarAssumirConversa;

// Tenta assumir o atendimento de um lead. Retorna true se a conversa ficou livre para uso.
async function claimLeadConversation(leadId) {
    if (!leadId) return true;
    try {
        const res = await fetch(`/api/leads/${leadId}/claim`, { method: 'POST' });
        const json = await res.json().catch(() => ({}));

        if (res.ok && json.success) {
            window.chatLockState = { leadId, locked: false, ownerId: json.owner_id };
            applyChatLockUI(false);
            stopLeadLockRenewal();
            leadLockRenewTimer = setInterval(() => renewLeadConversation(leadId), LEAD_LOCK_RENEW_INTERVAL_MS);
            return true;
        }

        window.chatLockState = { leadId, locked: true, ownerId: json.owner_id || null };
        applyChatLockUI(true, getLockOwnerDisplayName(json.owner_id));
        stopLeadLockRenewal();
        return false;
    } catch (e) {
        console.error('Erro ao assumir a conversa:', e);
        return true; // falha de rede não deve travar o atendimento
    }
}

// Heartbeat: renova a posse enquanto o atendente segue ativo na conversa aberta.
async function renewLeadConversation(leadId) {
    try {
        const res = await fetch(`/api/leads/${leadId}/renew`, { method: 'POST' });
        const json = await res.json().catch(() => ({}));

        if (!res.ok || !json.success) {
            stopLeadLockRenewal();
            window.chatLockState = { leadId, locked: true, ownerId: json.owner_id || null };
            applyChatLockUI(true, getLockOwnerDisplayName(json.owner_id));
        }
    } catch (e) {
        console.error('Erro ao renovar a posse da conversa:', e);
    }
}

// Libera a conversa explicitamente (ex.: ao fechar a aba). Best-effort, não bloqueia a navegação.
function releaseLeadConversation(leadId) {
    if (!leadId) return;
    try {
        if (navigator.sendBeacon) {
            navigator.sendBeacon(`/api/leads/${leadId}/release`, new Blob([], { type: 'text/plain' }));
        } else {
            fetch(`/api/leads/${leadId}/release`, { method: 'POST', keepalive: true }).catch(() => {});
        }
    } catch (e) {}
}

window.addEventListener('beforeunload', () => {
    if (window.chatLockState && window.chatLockState.leadId && !window.chatLockState.locked) {
        releaseLeadConversation(window.chatLockState.leadId);
    }
    leaveChatPresence();
});

// ============================================
// PRESENÇA EM CONVERSA (avatar do atendente no card do chat)
// Só visual. Não mexe na trava de atendimento (owner_id): serve pra ver, na
// lista de conversas, quem está com aquela conversa aberta agora.
// ============================================
const CHAT_PRESENCE_PING_MS = 30 * 1000;   // renova a presença a cada 30s (o servidor expira em 60s)
let chatPresenceMap = {};                   // { leadId: [{ username, display_name, avatar_url }] }
let _chatPresenceLeadId = null;
let _chatPresencePingTimer = null;

function currentChatUsername() {
    return (typeof loggedUser !== 'undefined' && loggedUser) ? loggedUser.username : null;
}

// Entrou numa conversa (ou segue nela). Troca de conversa libera a anterior.
function enterChatPresence(leadId) {
    if (!leadId) return;
    if (_chatPresenceLeadId && _chatPresenceLeadId !== leadId) {
        leaveChatPresence(_chatPresenceLeadId);
    }
    _chatPresenceLeadId = leadId;
    fetch(`/api/leads/${leadId}/viewing`, { method: 'POST' }).catch(() => {});
    clearInterval(_chatPresencePingTimer);
    _chatPresencePingTimer = setInterval(() => {
        // Aba escondida não está "vendo" a conversa: não renova a presença.
        if (document.hidden) return;
        if (_chatPresenceLeadId) {
            fetch(`/api/leads/${_chatPresenceLeadId}/viewing`, { method: 'POST' }).catch(() => {});
        }
    }, CHAT_PRESENCE_PING_MS);
}

// Saiu da conversa (troca de conversa / fechou a aba).
function leaveChatPresence(leadId) {
    const id = leadId || _chatPresenceLeadId;
    if (!id) return;
    try {
        if (navigator.sendBeacon) {
            navigator.sendBeacon(`/api/leads/${id}/leave`, new Blob([], { type: 'text/plain' }));
        } else {
            fetch(`/api/leads/${id}/leave`, { method: 'POST', keepalive: true }).catch(() => {});
        }
    } catch (e) {}
    if (id === _chatPresenceLeadId) {
        _chatPresenceLeadId = null;
        clearInterval(_chatPresencePingTimer);
        _chatPresencePingTimer = null;
    }
}

// Busca quem está em cada conversa e re-renderiza a lista.
// Throttle: vários gatilhos (poll de 6s + evento SSE a cada ping de qualquer
// atendente) não devem virar uma enxurrada de GETs — no máximo 1 a cada 3s.
let _chatPresenceLastFetch = 0;
async function refreshChatPresence(force) {
    const now = Date.now();
    if (!force && now - _chatPresenceLastFetch < 3000) return;
    _chatPresenceLastFetch = now;
    try {
        const res = await fetch('/api/chat-presence');
        if (!res.ok) return;
        chatPresenceMap = await res.json() || {};
        if (typeof reapplyChatFilters === 'function') reapplyChatFilters();
    } catch (e) {}
}

// HTML do cluster de avatares (até 3 + "+N") pra um lead. '' se ninguém.
function chatPresenceBadgeHTML(leadId) {
    const viewers = leadId && chatPresenceMap[leadId];
    if (!viewers || viewers.length === 0) return '';
    const me = currentChatUsername();
    const shown = viewers.slice(0, 3).map((v, i) => {
        const isMe = v.username === me;
        return `<span class="chat-viewer-avatar${isMe ? ' is-me' : ''}" style="margin-left: ${i ? -8 : 0}px; z-index: ${10 - i};"
                     title="${escapeHtml(v.display_name)}${isMe ? ' (você)' : ''} está nesta conversa agora">
                    ${renderAvatarHTML(v.display_name, v.avatar_url, null, 20)}
                </span>`;
    }).join('');
    const extra = viewers.length > 3 ? `<span class="chat-viewer-more">+${viewers.length - 3}</span>` : '';
    return `<span class="chat-viewers" title="Em atendimento agora">${shown}${extra}</span>`;
}

// Parser único de timestamp de mensagem — aceita epoch (s ou ms), número em
// string, ou "YYYY-MM-DD HH:MM:SS" do D1 (sem timezone, então marca como UTC
// antes de converter pro horário local). Usado por tudo que precisa saber
// QUANDO uma mensagem chegou: hora exibida, selo de janela de 24h, divisor de dia.
function parseWaTimestamp(rawTs) {
    if (!rawTs) return null;
    let d;
    if (typeof rawTs === 'number') {
        d = rawTs < 10000000000 ? new Date(rawTs * 1000) : new Date(rawTs);
    } else if (typeof rawTs === 'string') {
        const cleanStr = rawTs.trim();
        if (/^\d+$/.test(cleanStr)) {
            const num = Number(cleanStr);
            d = num < 10000000000 ? new Date(num * 1000) : new Date(num);
        } else {
            let isoStr = cleanStr;
            if (isoStr.includes(' ') && !isoStr.includes('T')) {
                isoStr = isoStr.replace(' ', 'T') + 'Z';
            }
            d = new Date(isoStr);
        }
    } else {
        d = new Date(rawTs);
    }
    return (d && !isNaN(d.getTime())) ? d : null;
}

// Chave de dia (pra comparar "é o mesmo dia?") — string estável, independe de
// hora/minuto.
function waDayKey(rawTs) {
    const d = parseWaTimestamp(rawTs);
    return d ? d.toDateString() : null;
}

function formatChatTime(rawTs) {
    const d = parseWaTimestamp(rawTs);
    if (!d) return '';

    // Só hoje mostra hora crua — mensagem de ontem/mais antiga precisa dizer
    // QUANDO foi, senão "23:50" de ontem parece ter chegado agora mesmo.
    const now = new Date();
    if (d.toDateString() === now.toDateString()) {
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (d.toDateString() === yesterday.toDateString()) return 'Ontem';

    const diffDays = Math.floor((now - d) / 86400000);
    if (diffDays >= 0 && diffDays < 7) {
        const dia = d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
        return dia.charAt(0).toUpperCase() + dia.slice(1);
    }
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

// Selo de "quanto falta pra fechar a janela de 24h" de mensagem livre do
// WhatsApp (contada a partir da ÚLTIMA mensagem recebida do paciente — não
// da última mensagem da conversa, que pode ser nossa). Depois de fechada,
// só dá pra mandar template aprovado.
function whatsappWindowBadgeHTML(lastInboundRaw) {
    const d = parseWaTimestamp(lastInboundRaw);
    if (!d) return '';

    const msLeft = (d.getTime() + 24 * 3600000) - Date.now();
    if (msLeft <= 0) {
        return `<span class="wa-janela wa-janela--fechada" title="Janela de 24h de mensagem livre já fechou — só dá pra mandar template aprovado"><i class="fa-solid fa-lock"></i>janela fechada</span>`;
    }
    const totalMin = Math.floor(msLeft / 60000);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    const label = h > 0 ? `${h}h${String(m).padStart(2, '0')}` : `${m}min`;
    // Quanto falta pra janela fechar: folga (4h ou mais), atenção (menos de 4h), urgente (menos de 1h).
    // O rótulo diz "janela" pra não ser lido como tempo de espera do paciente.
    const nivel = h < 1 ? 'urgente' : (h < 4 ? 'atencao' : 'folga');
    return `<span class="wa-janela wa-janela--${nivel}" title="Faltam ${label} pra fechar a janela de 24h de mensagem livre"><i class="fa-regular fa-clock"></i>janela ${label}</span>`;
}

// Há quanto tempo o paciente espera resposta, na mesma escala de três níveis:
// folga (até 15min), atenção (até 1h), urgente (mais de 1h).
function esperaRespostaHTML(desdeMs) {
    const min = Math.max(0, Math.floor((Date.now() - desdeMs) / 60000));
    const label = min < 60 ? `${min}min` : (min < 1440 ? `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}` : `${Math.floor(min / 1440)}d`);
    const nivel = min > 60 ? 'urgente' : (min > 15 ? 'atencao' : 'folga');
    return `<span class="chat-badge-state chat-badge-state--waiting is-${nivel}" title="Cliente aguardando resposta humana há ${label}"><i class="fa-regular fa-clock"></i> Aguardando ${label}</span>`;
}

function formatFullChatDate(rawTs) {
    const d = parseWaTimestamp(rawTs);
    if (!d) return '';

    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const isYesterday = d.toDateString() === yesterday.toDateString();

    if (isToday) return 'Hoje';
    if (isYesterday) return 'Ontem';

    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
}

function normalizePhoneBR(phoneStr) {
    if (!phoneStr) return '';
    let digits = String(phoneStr).replace(/\D/g, '');
    // Adiciona 55 se não tiver
    if (digits.length >= 10 && !digits.startsWith('55')) {
        digits = '55' + digits;
    }
    return digits;
}

// Forma canônica: 55 + DDD(2) + 8 dígitos (remove o 9 transicional brasileiro)
function canonicalPhoneBR(phoneStr) {
    if (!phoneStr) return '';
    let digits = String(phoneStr).replace(/\D/g, '');
    if (digits.length >= 10 && !digits.startsWith('55')) {
        digits = '55' + digits;
    }
    // Se tiver 13 dígitos: 55 + DDD(2) + 9 dígitos (com 9 transicional)
    if (digits.length === 13 && digits.startsWith('55')) {
        const local = digits.slice(4); // 9 dígitos
        if (local.startsWith('9')) {
            return digits.slice(0, 4) + local.slice(1); // remove o 9
        }
    }
    return digits;
}

function getPhoneLast10(phoneStr) {
    if (!phoneStr) return '';
    const digits = String(phoneStr).replace(/\D/g, '');
    return digits.length >= 10 ? digits.slice(-10) : digits;
}

function isSamePhone(p1, p2) {
    if (!p1 || !p2) return false;
    return canonicalPhoneBR(p1) === canonicalPhoneBR(p2);
}

// ===== Fotos de perfil dos leads =====
// Buscadas pela extensão "fotos de perfil" no WhatsApp Web do comercial e
// guardadas no servidor. Aqui só o mapa telefone -> versão; a imagem vem por URL
// (cache do navegador). Sem foto, continua a bolinha com as iniciais.
let waFotosMapa = {};
async function waFotosCarregar() {
    try {
        const r = await fetch('/api/profile-photos/map');
        if (!r.ok) return;
        const j = await r.json();
        const novo = (j && j.map) || {};
        const mudou = JSON.stringify(novo) !== JSON.stringify(waFotosMapa);
        waFotosMapa = novo;
        if (mudou && typeof reapplyChatFilters === 'function' && typeof allChatsList !== 'undefined' && Array.isArray(allChatsList)) reapplyChatFilters();
    } catch (e) { /* sem fotos, segue com iniciais */ }
}
function fotoPerfilUrl(phone) {
    const p = String(phone || '').replace(/\D/g, '');
    if (!p) return null;
    let v = waFotosMapa[p];
    let chave = p;
    if (!v) {
        // Mesmo número com/sem o 9 extra.
        chave = Object.keys(waFotosMapa).find(k => typeof isSamePhone === 'function' && isSamePhone(k, p));
        v = chave && waFotosMapa[chave];
    }
    return v ? `/api/profile-photos/img/${chave}?v=${v}` : null;
}
setTimeout(waFotosCarregar, 1500);
setInterval(waFotosCarregar, 5 * 60 * 1000);

function renderAvatarHTML(name, imgUrl = null, status = 'online', size = 40) {
    const cleanName = (name || 'Contato').replace(/^Contato\s*/i, '').trim() || name || '?';
    const parts = cleanName.split(/\s+/).filter(Boolean);
    let initials = '';
    
    // Remove emojis specifically for the initials, leaving only text
    const textOnlyName = cleanName.replace(/[\u1000-\uFFFF]/g, '').trim();
    const textParts = textOnlyName.split(/\s+/).filter(Boolean);
    
    if (textParts.length >= 2) {
        initials = (Array.from(textParts[0])[0] + Array.from(textParts[1])[0]).toUpperCase();
    } else if (textParts.length === 1 && textParts[0].length >= 1) {
        const chars = Array.from(textParts[0]);
        initials = (chars[0] + (chars[1] || '')).toUpperCase();
    } else if (parts.length >= 1) {
        // Fallback se o nome for só emojis
        const chars = Array.from(parts[0]);
        initials = chars[0] || '?';
    } else {
        initials = '?';
    }

    // Tom fixo por nome — a mesma pessoa sempre tem a mesma cor, e a lista
    // deixa de ser uma parede de círculos idênticos.
    const AVATAR_TONES = ['#a3655d', '#c08552', '#8c6a5a', '#b5837a', '#7a4a3e', '#9c7b6b', '#c27b8f', '#6e5148'];
    let hash = 0;
    for (const ch of cleanName) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
    const tone = AVATAR_TONES[hash % AVATAR_TONES.length];
    const fontSize = Math.max(10, Math.round(size * 0.36));

    const contentHTML = imgUrl
        ? `<div class="avatar-image" data-slot="avatar-image"><img src="${imgUrl}" alt="${escapeHtml(cleanName)}" /></div>`
        : `<div class="avatar-fallback" data-slot="avatar-fallback" style="--av: ${tone}; font-size: ${fontSize}px;">${escapeHtml(initials)}</div>`;

    // Bolinha de presença ("online"/"offline") removida do avatar — a API do
    // WhatsApp não fornece presença real, então era só um palpite pelo horário
    // da última mensagem. O parâmetro "status" é mantido por compatibilidade,
    // mas não renderiza mais nada. O texto "Visto há..." segue onde já aparecia.
    void status;
    const statusHTML = '';

    return `
        <div class="avatar" data-slot="avatar" style="width: ${size}px; height: ${size}px;">
            ${contentHTML}
            ${statusHTML}
        </div>
    `;
}

// (Removido) getLeadOnlineStatus — a "presença" era só um palpite pelo horário
// da última mensagem (a API do WhatsApp não expõe presença real). Onde antes
// aparecia "🟢 Online agora / Visto há X min", agora ou não há nada (cabeçalho e
// ficha do lead) ou um carimbo de data simples ("Última interação").

// === WAVEFORM AUDIO VISUALIZER LOGIC ===
const WAVEFORM_PRESET_HEIGHTS = [
    35, 60, 40, 80, 100, 70, 45, 90, 65, 30, 
    85, 50, 95, 40, 75, 60, 100, 80, 45, 90, 
    65, 35, 70, 50, 85, 40, 60, 30
];

function generateWaveformBarsHTML(playerId) {
    return WAVEFORM_PRESET_HEIGHTS.map((height, idx) => {
        return `<div class="waveform-bar" id="${playerId}-bar-${idx}" style="height: ${height}%;"></div>`;
    }).join('');
}

function formatAudioTime(seconds) {
    if (!seconds || isNaN(seconds) || seconds === Infinity) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function initWaveformPlayer(playerId) {
    const playerEl = document.getElementById(playerId);
    if (!playerEl || playerEl.dataset.initialized === 'true') return;
    playerEl.dataset.initialized = 'true';

    const audio = document.getElementById(`${playerId}-audio`);
    const barsContainer = playerEl.querySelector('.waveform-bars-container');
    const timeEl = playerEl.querySelector('.waveform-time');

    if (barsContainer && !barsContainer.children.length) {
        barsContainer.innerHTML = generateWaveformBarsHTML(playerId);
    }
    // Alturas de verdade, pelo volume do áudio (chat-midia.js).
    if (typeof waOndaReal === 'function') waOndaReal(playerEl);

    if (audio) {
        audio.addEventListener('loadedmetadata', () => {
            if (timeEl) timeEl.textContent = formatAudioTime(audio.duration);
        });

        audio.addEventListener('timeupdate', () => {
            if (!audio.duration) return;
            const progress = audio.currentTime / audio.duration;
            const dot = playerEl.querySelector('.wa-audio__dot');
            if (dot) dot.style.left = (progress * 100) + '%';
            const totalBars = WAVEFORM_PRESET_HEIGHTS.length;
            const activeIndex = Math.floor(progress * totalBars);

            for (let i = 0; i < totalBars; i++) {
                const bar = document.getElementById(`${playerId}-bar-${i}`);
                if (bar) {
                    if (i <= activeIndex) {
                        bar.classList.add('active');
                    } else {
                        bar.classList.remove('active');
                    }
                }
            }

            if (timeEl) {
                timeEl.textContent = `${formatAudioTime(audio.currentTime)} / ${formatAudioTime(audio.duration)}`;
            }
        });

        audio.addEventListener('ended', () => {
            const dotFim = playerEl.querySelector('.wa-audio__dot');
            if (dotFim) dotFim.style.left = '0%';
            const btn = playerEl.querySelector('.waveform-play-btn');
            if (btn) {
                btn.classList.remove('playing');
                btn.innerHTML = '<i class="fa-solid fa-play"></i>';
            }
            const totalBars = WAVEFORM_PRESET_HEIGHTS.length;
            for (let i = 0; i < totalBars; i++) {
                const bar = document.getElementById(`${playerId}-bar-${i}`);
                if (bar) bar.classList.remove('active');
            }
            if (timeEl && audio.duration) {
                timeEl.textContent = formatAudioTime(audio.duration);
            }
        });
    }
}

function toggleWaveformPlay(playerId) {
    initWaveformPlayer(playerId);
    const audio = document.getElementById(`${playerId}-audio`);
    const playerEl = document.getElementById(playerId);
    if (!audio || !playerEl) return;

    // Pausar outros áudios que estiverem tocando
    document.querySelectorAll('audio').forEach(a => {
        if (a !== audio && !a.paused) {
            a.pause();
            const otherPlayerId = a.id.replace('-audio', '');
            const otherBtn = document.querySelector(`#${otherPlayerId} .waveform-play-btn`);
            if (otherBtn) {
                otherBtn.classList.remove('playing');
                otherBtn.innerHTML = '<i class="fa-solid fa-play"></i>';
            }
        }
    });

    const btn = playerEl.querySelector('.waveform-play-btn');
    if (audio.paused) {
        audio.play().then(() => {
            if (btn) {
                btn.classList.add('playing');
                btn.innerHTML = '<i class="fa-solid fa-pause"></i>';
            }
        }).catch(console.error);
    } else {
        audio.pause();
        if (btn) {
            btn.classList.remove('playing');
            btn.innerHTML = '<i class="fa-solid fa-play"></i>';
        }
    }
}

function seekWaveform(event, playerId) {
    initWaveformPlayer(playerId);
    const audio = document.getElementById(`${playerId}-audio`);
    const playerEl = document.getElementById(playerId);
    if (!audio || !playerEl || !audio.duration) return;

    const barsContainer = playerEl.querySelector('.waveform-bars-container');
    if (!barsContainer) return;

    const rect = barsContainer.getBoundingClientRect();
    const clickX = event.clientX - rect.left;
    const ratio = Math.max(0, Math.min(1, clickX / rect.width));

    audio.currentTime = ratio * audio.duration;

    if (audio.paused) {
        toggleWaveformPlay(playerId);
    }
}

function cycleWaveformSpeed(playerId) {
    initWaveformPlayer(playerId);
    const audio = document.getElementById(`${playerId}-audio`);
    const playerEl = document.getElementById(playerId);
    if (!audio || !playerEl) return;

    const speedBtn = playerEl.querySelector('.waveform-speed-btn');
    const speeds = [1, 1.5, 2];
    const currentSpeed = audio.playbackRate || 1;
    const nextIdx = (speeds.indexOf(currentSpeed) + 1) % speeds.length;
    const newSpeed = speeds[nextIdx];

    audio.playbackRate = newSpeed;
    if (speedBtn) speedBtn.textContent = `${newSpeed}x`;
}

function setReplyTo(msgId) {
    if (!window.activeChatMessages) return;
    const msg = window.activeChatMessages.find(m => m.id === msgId);
    if (!msg) return;
    
    window.pendingReplyTo = msg;
    
    // Mostra o preview de resposta
    let cleanText = msg.message;
    let fileName = '';
    if (msg.message.includes('[FILE:')) {
        const match = msg.message.match(/\[FILE:(.*?)\]/);
        if (match && match[1]) {
            fileName = match[1];
            cleanText = msg.message.replace(/\[FILE:.*?\]\n?/, '').replace(/\[CAPTION:.*?\]\n?/, '');
        }
    }
    
    const isImage = cleanText.includes('data:image/') || cleanText.includes('.jpg') || cleanText.includes('.jpeg') || cleanText.includes('.png') || cleanText.includes('.gif') || cleanText.includes('.webp');
    const isAudio = cleanText.includes('data:audio/') || cleanText.includes('.mp3') || cleanText.includes('.ogg') || cleanText.includes('.wav') || cleanText.includes('.m4a');
    const isVideo = cleanText.includes('data:video/') || cleanText.includes('.mp4') || cleanText.includes('.mov') || cleanText.includes('.avi') || cleanText.includes('.webm');
    const isDoc = cleanText.includes('data:application/') || cleanText.includes('.pdf') || cleanText.includes('.doc') || cleanText.includes('.docx') || cleanText.includes('.xlsx');

    let previewText = '';
    if (isImage) previewText = '📷 Foto';
    else if (isAudio) previewText = '🎵 Áudio';
    else if (isVideo) previewText = '🎥 Vídeo';
    else if (isDoc) previewText = `📄 ${fileName || 'Documento'}`;
    else previewText = cleanText;

    const sender = msg.direction === 'out' ? 'Você' : (window.currentActiveChat ? window.currentActiveChat.name : 'Cliente');

    const previewEl = document.getElementById('chat-reply-preview');
    const previewTextEl = document.getElementById('chat-reply-preview-text');
    
    if (previewEl && previewTextEl) {
        previewTextEl.textContent = `${sender}: ${previewText}`;
        previewEl.style.display = 'flex';
    }
    
    const input = document.getElementById('chat-input-text');
    if (input) {
        input.focus();
    }
}

function cancelReplyTo() {
    window.pendingReplyTo = null;
    const previewEl = document.getElementById('chat-reply-preview');
    if (previewEl) {
        previewEl.style.display = 'none';
    }
}

let activeMenuMsgId = null;
let pendingForwardMessage = null;

function toggleMsgDropdown(event, msgId) {
    event.preventDefault();
    event.stopPropagation();
    
    const menu = document.getElementById('msg-global-dropdown');
    if (!menu) return;
    
    if (menu.style.display === 'block' && activeMenuMsgId === msgId) {
        menu.style.display = 'none';
        activeMenuMsgId = null;
        return;
    }
    
    activeMenuMsgId = msgId;
    
    const msg = window.activeChatMessages.find(m => m.id === msgId);
    
    const baixarItem = document.getElementById('menu-item-baixar');
    if (baixarItem) {
        const isFile = msg && msg.message && msg.message.includes('[FILE:');
        baixarItem.style.display = isFile ? 'flex' : 'none';
    }

    const rect = event.currentTarget.getBoundingClientRect();
    
    let top = rect.bottom + window.scrollY;
    let left = rect.left + window.scrollX - 180;
    
    if (left < 10) left = 10;
    
    // Abre para cima se não couber embaixo
    if (rect.bottom + 280 > window.innerHeight) {
        top = rect.top + window.scrollY - 280;
    }
    
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;
    menu.style.position = 'absolute';
    menu.style.display = 'block';
}

// Fechar menu ao clicar fora
document.addEventListener('click', function(e) {
    const menu = document.getElementById('msg-global-dropdown');
    if (menu && menu.style.display === 'block') {
        if (!menu.contains(e.target) && !e.target.closest('.msg-dropdown-trigger')) {
            menu.style.display = 'none';
            activeMenuMsgId = null;
        }
    }
});

function triggerMsgAction(action) {
    const msgId = activeMenuMsgId;
    
    // Fecha o menu
    const menu = document.getElementById('msg-global-dropdown');
    if (menu) menu.style.display = 'none';
    activeMenuMsgId = null;

    if (!msgId || !window.activeChatMessages) return;
    const msg = window.activeChatMessages.find(m => m.id === msgId);
    if (!msg) return;

    if (action === 'dados') {
        waMostrarDadosMsg(msg);
    } else if (action === 'responder') {
        setReplyTo(msgId);
    } else if (action === 'baixar') {
        // Encontra o caminho do arquivo
        if (msg.message.includes('[FILE:')) {
            let cleanText = msg.message.replace(/\[FILE:.*?\]\n?/, '').replace(/\[CAPTION:.*?\]\n?/, '').trim();
            if (cleanText.startsWith('/api/whatsapp/media/')) {
                // Abre o link do arquivo em nova guia para download
                window.open(cleanText, '_blank');
            } else if (cleanText.startsWith('data:')) {
                // É base64, podemos baixar criando um link temporário
                const link = document.createElement('a');
                link.href = cleanText;
                link.download = msg.message.match(/\[FILE:(.*?)\]/)?.[1] || 'media';
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
            }
        }
    } else if (action === 'encaminhar') {
        openForwardModal(msg);
    } else if (action === 'favoritar') {
        alert("Mensagem adicionada aos favoritos!");
    } else if (action === 'apagar') {
        deleteChatMessageForEveryone(msgId);
    }
}

async function reactToMessage(emoji) {
    if (!activeMenuMsgId) return;
    const msgId = activeMenuMsgId;

    // Clicar de novo no mesmo emoji já reagido remove a reação (envia emoji vazio,
    // que é como a API do WhatsApp interpreta "descurtir").
    const alreadyReacted = window.currentReactionsMap?.[msgId]?.out === emoji;
    const emojiToSend = alreadyReacted ? '' : emoji;

    const menu = document.getElementById('msg-global-dropdown');
    if (menu) menu.style.display = 'none';
    activeMenuMsgId = null;

    try {
        const res = await fetch('/api/whatsapp/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                to: window.currentActiveChat.phone,
                biz: window.currentActiveChat.biz || '',
                message: emojiToSend,
                quoted_id: msgId,
                isReaction: true,
                reactionEmoji: emojiToSend
            })
        });
        const json = await res.json();
        if(!json.success) {
            showToast("Erro ao reagir: " + (json.error || "Desconhecido"), 'error');
        } else {
            openChat(window.currentActiveChat.phone, window.currentActiveChat.name, true);
        }
    } catch(e) {
        console.error("Erro ao enviar reação:", e);
    }
}

function openForwardModal(msg) {
    pendingForwardMessage = msg;
    
    const previewText = msg.message;
    let cleanText = previewText;
    let fileName = '';
    if (previewText.includes('[FILE:')) {
        const match = previewText.match(/\[FILE:(.*?)\]/);
        if (match && match[1]) {
            fileName = match[1];
            cleanText = previewText.replace(/\[FILE:.*?\]\n?/, '').replace(/\[CAPTION:.*?\]\n?/, '');
        }
    }
    
    const isImage = cleanText.includes('data:image/') || cleanText.includes('.jpg') || cleanText.includes('.jpeg') || cleanText.includes('.png') || cleanText.includes('.gif') || cleanText.includes('.webp');
    const isAudio = cleanText.includes('data:audio/') || cleanText.includes('.mp3') || cleanText.includes('.ogg') || cleanText.includes('.wav') || cleanText.includes('.m4a');
    const isVideo = cleanText.includes('data:video/') || cleanText.includes('.mp4') || cleanText.includes('.mov') || cleanText.includes('.avi') || cleanText.includes('.webm');
    const isDoc = cleanText.includes('data:application/') || cleanText.includes('.pdf') || cleanText.includes('.doc') || cleanText.includes('.docx') || cleanText.includes('.xlsx');

    let preview = '';
    if (isImage) preview = '📷 Foto';
    else if (isAudio) preview = '🎵 Áudio';
    else if (isVideo) preview = '🎥 Vídeo';
    else if (isDoc) preview = `📄 ${fileName || 'Documento'}`;
    else preview = cleanText;

    const previewTextEl = document.getElementById('forward-preview-text');
    if (previewTextEl) previewTextEl.textContent = preview ? 'Mensagem: ' + String(preview).replace(/\s+/g, ' ') : '';

    forwardSelecionados = [];
    forwardBuscaServidor = { q: '', rows: [] };
    const busca = document.getElementById('forward-busca');
    if (busca) busca.value = '';
    renderForwardLista('');

    const modal = document.getElementById('modalForwardMessage');
    if (modal) modal.style.display = 'flex';
    setTimeout(() => { if (busca) busca.focus(); }, 50);
}

// Seleção de destinatários do encaminhar: até 5, como no WhatsApp.
const FORWARD_MAX = 5;
let forwardSelecionados = [];          // [{ phone, name }]
let forwardBuscaServidor = { q: '', rows: [] };
let _forwardBuscaTimer = null;

// Conversas (sem duplicar o mesmo número com e sem o 9), com o nome do Kanban.
function forwardContatos() {
    const seen = new Map();
    const lista = (typeof allChatsList !== 'undefined' && Array.isArray(allChatsList)) ? allChatsList.slice() : [];
    (forwardBuscaServidor.rows || []).forEach(r => lista.push({ phone: r.phone, name: r.nome, message: r.message }));
    lista.forEach(chat => {
        if (!chat || !chat.phone || (typeof isGroupChat === 'function' && isGroupChat(chat))) return;
        const canon = canonicalPhoneBR(chat.phone);
        if (!canon) return;
        let name = chat.nome || chat.name || '';
        if (typeof leads !== 'undefined' && Array.isArray(leads)) {
            const lead = leads.find(l => isSamePhone(l.telefone, chat.phone));
            if (lead && lead.nome && !lead.nome.includes('Lead WhatsApp')) name = lead.nome;
        }
        const existing = seen.get(canon);
        if (!existing) seen.set(canon, { phone: chat.phone, name });
        else {
            if (chat.phone.length > existing.phone.length) existing.phone = chat.phone;
            if (!existing.name && name) existing.name = name;
        }
    });
    return [...seen.values()];
}

function forwardFoneBonito(phone) {
    const d = String(phone || '').replace(/\D/g, '');
    const m = d.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
    return m ? `+55 ${m[1]} ${m[2]}-${m[3]}` : '+' + d;
}

function renderForwardLista(query) {
    const el = document.getElementById('forward-lista');
    if (!el) return;
    const q = normalizeChatSearch(query || '').trim();
    const qDigits = q.replace(/\D/g, '');
    let contatos = forwardContatos();
    if (q) {
        contatos = contatos.filter(c => normalizeChatSearch(c.name).includes(q)
            || (qDigits.length >= 3 && String(c.phone).replace(/\D/g, '').includes(qDigits))
            || (qDigits.length >= 8 && canonicalPhoneBR(c.phone).includes(canonicalPhoneBR(qDigits))));
        // Conversa antiga (fora das 500 da lista): pergunta ao servidor.
        if (q.length >= 2 && forwardBuscaServidor.q !== q) {
            clearTimeout(_forwardBuscaTimer);
            _forwardBuscaTimer = setTimeout(async () => {
                try {
                    const res = await fetch('/api/whatsapp/busca?q=' + encodeURIComponent(q));
                    const json = await res.json();
                    const atual = normalizeChatSearch((document.getElementById('forward-busca') || {}).value || '').trim();
                    if (!res.ok || !json.success || atual !== q) return;
                    forwardBuscaServidor = { q, rows: (json.data || []).filter(r => r.busca_tipo !== 'mensagem') };
                    renderForwardLista(atual);
                } catch (e) { /* fica a busca local */ }
            }, 350);
        }
    }
    const esc = (s) => (typeof escapeHtml === 'function' ? escapeHtml(s) : String(s || '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])));
    if (!contatos.length) {
        el.innerHTML = `<div class="fwd-vazio">${q ? 'Nenhum contato encontrado' : 'Nenhuma conversa ainda'}</div>`;
    } else {
        el.innerHTML = `<div class="fwd-secao">${q ? 'Contatos' : 'Conversas recentes'}</div>` + contatos.slice(0, 200).map(c => {
            const sel = forwardSelecionados.some(s => isSamePhone(s.phone, c.phone));
            const nome = c.name || forwardFoneBonito(c.phone);
            const avatar = typeof renderAvatarHTML === 'function'
                ? renderAvatarHTML(nome, typeof fotoPerfilUrl === 'function' ? fotoPerfilUrl(c.phone) : null, null, 40) : '';
            return `<div class="fwd-item${sel ? ' sel' : ''}" role="checkbox" aria-checked="${sel}" tabindex="0" data-phone="${esc(c.phone)}" data-name="${esc(c.name || '')}"
                        onclick="toggleForwardDestino(this)" onkeydown="if(event.key===' '||event.key==='Enter'){event.preventDefault();toggleForwardDestino(this);}">
                <span style="flex-shrink:0;display:inline-flex;">${avatar}</span>
                <div class="fwd-txt"><div class="fwd-nome">${esc(nome)}</div><div class="fwd-sub">${esc(c.name ? forwardFoneBonito(c.phone) : '')}</div></div>
                <span class="fwd-check" aria-hidden="true"></span>
            </div>`;
        }).join('');
    }
    renderForwardRodape();
}

function toggleForwardDestino(itemEl) {
    const phone = itemEl.dataset.phone;
    const i = forwardSelecionados.findIndex(s => isSamePhone(s.phone, phone));
    if (i >= 0) forwardSelecionados.splice(i, 1);
    else {
        if (forwardSelecionados.length >= FORWARD_MAX) {
            if (typeof showToast === 'function') showToast(`Dá pra encaminhar para até ${FORWARD_MAX} conversas de uma vez.`, 'info');
            return;
        }
        forwardSelecionados.push({ phone, name: itemEl.dataset.name || '' });
    }
    const sel = i < 0;
    itemEl.classList.toggle('sel', sel);
    itemEl.setAttribute('aria-checked', String(sel));
    renderForwardRodape();
}

function renderForwardRodape() {
    const rod = document.getElementById('forward-rodape');
    const nomes = document.getElementById('forward-escolhidos');
    if (!rod) return;
    rod.classList.toggle('on', forwardSelecionados.length > 0);
    if (nomes) nomes.textContent = forwardSelecionados.map(s => s.name || forwardFoneBonito(s.phone)).join(', ');
}

function closeForwardModal() {
    const modal = document.getElementById('modalForwardMessage');
    if (modal) modal.style.display = 'none';
    pendingForwardMessage = null;
    forwardSelecionados = [];
}

async function submitForwardMessage() {
    if (!pendingForwardMessage || !forwardSelecionados.length) return;
    const msgText = pendingForwardMessage.message;
    const destinos = forwardSelecionados.slice();
    const botao = document.getElementById('forward-enviar');
    if (botao) botao.disabled = true;
    let ok = 0;
    const falhas = [];
    for (const d of destinos) {
        try {
            const res = await fetch('/api/whatsapp/send', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ to: d.phone, message: msgText })
            });
            const json = await res.json().catch(() => ({}));
            if (res.ok && json.success) ok++;
            else falhas.push(`${d.name || forwardFoneBonito(d.phone)}: ${json.error || 'erro'}`);
        } catch (e) {
            falhas.push(`${d.name || forwardFoneBonito(d.phone)}: ${e.message}`);
        }
    }
    if (botao) botao.disabled = false;
    closeForwardModal();
    if (typeof showToast === 'function') {
        if (ok) showToast(ok === 1 ? 'Mensagem encaminhada' : `Mensagem encaminhada para ${ok} conversas`, 'success');
        if (falhas.length) showToast('Não encaminhou para ' + falhas.join(' · '), 'error');
    }
    if (window.currentActiveChat && destinos.some(d => isSamePhone(d.phone, window.currentActiveChat.phone))) {
        openChat(window.currentActiveChat.phone, window.currentActiveChat.name, true);
    }
}

function scrollToMessage(msgId) {
    if (!msgId) return;
    const targetBubble = document.getElementById(`msg-bubble-${msgId}`);
    if (targetBubble) {
        // Rola até centralizar a mensagem na tela de forma suave
        targetBubble.scrollIntoView({ behavior: 'smooth', block: 'center' });
        
        // Efeito de piscar (destacar) a mensagem original
        const originalBg = targetBubble.style.background;
        const originalBoxShadow = targetBubble.style.boxShadow;
        const originalTransform = targetBubble.style.transform || 'none';
        
        targetBubble.style.background = 'linear-gradient(145deg, rgba(234, 179, 8, 0.55), rgba(202, 138, 4, 0.55))'; // Efeito amarelado/laranja translúcido
        targetBubble.style.boxShadow = '0 0 25px rgba(234, 179, 8, 0.8)';
        targetBubble.style.transform = 'scale(1.03)';
        
        setTimeout(() => {
            targetBubble.style.background = originalBg;
            targetBubble.style.boxShadow = originalBoxShadow;
            targetBubble.style.transform = originalTransform;
        }, 1000);
    } else {
        console.warn("Mensagem mencionada não encontrada na tela (pode ser antiga e não carregada no histórico local).");
    }
}

function renderQuotedMessage(quotedMsg, quotedDirection, quotedId) {
    if (!quotedMsg) return '';
    
    let cleanText = quotedMsg;
    let fileIcon = '';
    let fileName = '';
    let thumbnail = '';
    let typeLabel = '';

    // Extrai o nome do arquivo se for mídia
    if (quotedMsg.includes('[FILE:')) {
        const match = quotedMsg.match(/\[FILE:(.*?)\]/);
        if (match && match[1]) {
            fileName = match[1];
            cleanText = quotedMsg.replace(/\[FILE:.*?\]\n?/, '').replace(/\[CAPTION:.*?\]\n?/, '');
        }
    }

    const isImage = cleanText.includes('data:image/') || cleanText.includes('.jpg') || cleanText.includes('.jpeg') || cleanText.includes('.png') || cleanText.includes('.gif') || cleanText.includes('.webp');
    const isAudio = cleanText.includes('data:audio/') || cleanText.includes('.mp3') || cleanText.includes('.ogg') || cleanText.includes('.wav') || cleanText.includes('.m4a');
    const isVideo = cleanText.includes('data:video/') || cleanText.includes('.mp4') || cleanText.includes('.mov') || cleanText.includes('.avi') || cleanText.includes('.webm');
    const isDoc = cleanText.includes('data:application/') || cleanText.includes('.pdf') || cleanText.includes('.doc') || cleanText.includes('.docx') || cleanText.includes('.xlsx');

    if (isImage) {
        const idx = cleanText.indexOf('data:image/');
        const src = idx !== -1 ? cleanText.substring(idx) : cleanText;
        typeLabel = '📷 Foto';
        thumbnail = `<img src="${src}" style="width: 36px; height: 36px; object-fit: cover; border-radius: 4px; margin-left: 0.5rem; flex-shrink: 0;" />`;
    } else if (isAudio) {
        typeLabel = '🎵 Áudio';
    } else if (isVideo) {
        typeLabel = '🎥 Vídeo';
        const idx = cleanText.indexOf('data:video/');
        const src = idx !== -1 ? cleanText.substring(idx) : cleanText;
        thumbnail = `<video src="${src}" style="width: 36px; height: 36px; object-fit: cover; border-radius: 4px; margin-left: 0.5rem; flex-shrink: 0;" muted></video>`;
    } else if (isDoc) {
        typeLabel = `📄 ${fileName || 'Documento'}`;
    } else {
        // Mensagem de texto normal
        typeLabel = cleanText.substring(0, 50) + (cleanText.length > 50 ? '...' : '');
    }

    const sender = quotedDirection === 'out' ? 'Você' : (window.currentActiveChat ? window.currentActiveChat.name : 'Cliente');
    const accentColor = quotedDirection === 'out' ? '#eab308' : '#10b981'; // Laranja/Amarelo para você, Verde para cliente

    return `
        <div class="quoted-message-preview" 
             ${quotedId ? `onclick="scrollToMessage('${quotedId}')"` : ''}
             style="
            cursor: pointer;
            background: rgba(0, 0, 0, 0.25);
            border-left: 3px solid ${accentColor};
            border-radius: 6px;
            padding: 0.4rem 0.6rem;
            margin-bottom: 0.5rem;
            font-size: 0.8rem;
            display: flex;
            justify-content: space-between;
            align-items: center;
            opacity: 0.9;
            min-width: 120px;
            max-width: 100%;
            box-sizing: border-box;
        ">
            <div style="display: flex; flex-direction: column; min-width: 0; flex: 1;">
                <span style="font-weight: 600; color: ${accentColor}; font-size: 0.75rem; margin-bottom: 0.15rem;">${sender}</span>
                <span style="opacity: 0.85; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block; font-size: 0.78rem;">${typeLabel}</span>
            </div>
            ${thumbnail}
        </div>
    `;
}

// === BALÃO DE TEMPLATE DA META ===
// O histórico guarda o template como texto ("📋 _Template: nome_" + cabeçalho,
// corpo e rodapé). Aqui o balão é remontado como no WhatsApp oficial: cabeçalho
// em negrito, corpo, rodapé discreto e os botões embaixo, separados por linha.
// Os botões não ficam no histórico: vêm da lista de templates da Meta, buscada
// uma vez por sessão; quando ela chega, os balões já na tela são redesenhados.
let waTplCache = null;
let waTplLoading = false;

function waTplLoad() {
    if (waTplCache || waTplLoading) return;
    waTplLoading = true;
    fetch('/api/whatsapp/templates')
        .then(r => r.json())
        .then(j => {
            const map = new Map();
            (j.data || []).forEach(t => {
                if (!map.has(t.name) || t.status === 'APPROVED') map.set(t.name, t);
            });
            waTplCache = map;
        })
        .catch(() => { waTplCache = new Map(); })
        .finally(() => {
            waTplLoading = false;
            document.querySelectorAll('.wa-tpl[data-tpl-raw]').forEach(el => {
                el.outerHTML = renderTemplateBubble(el.getAttribute('data-tpl-raw'));
            });
        });
}

function waTplRegexDe(texto) {
    const partes = String(texto).split(/\{\{\s*[\w\d_]+\s*\}\}/);
    return new RegExp('^' + partes.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s\\S]+?') + '$');
}

function renderTemplateBubble(raw) {
    const m = String(raw).match(/^📋 _Template: (.+?)_\n([\s\S]*)$/) || String(raw).match(/^📋 Template enviado: \*(.+?)\*\s*$/);
    if (!m) return formatWhatsAppFormatting(raw);
    const nome = m[1];
    let resto = (m[2] || '').trim();
    if (!waTplCache) waTplLoad();
    const tpl = waTplCache && waTplCache.get(nome);
    const comps = (tpl && tpl.components) || [];
    const header = comps.find(c => c.type === 'HEADER');
    const footer = comps.find(c => c.type === 'FOOTER');
    const botoes = ((comps.find(c => c.type === 'BUTTONS') || {}).buttons) || [];

    // Rodapé: é o último bloco, sem variáveis.
    let rodape = '';
    if (footer && footer.text && resto.endsWith(footer.text)) {
        rodape = footer.text;
        resto = resto.slice(0, -footer.text.length).trim();
    }

    // Cabeçalho: primeiro bloco. Mídia fica salva como "[image]", "[video]"...
    let cabecalho = '';
    let midia = '';
    const blocos = resto.split('\n\n');
    if (blocos.length > 1) {
        const primeiro = blocos[0];
        const fmt = header ? String(header.format || 'TEXT').toUpperCase() : null;
        const midiaSalva = primeiro.match(/^\[(image|video|document|location)\]$/i);
        if (midiaSalva) {
            midia = midiaSalva[1].toLowerCase();
            resto = blocos.slice(1).join('\n\n');
        } else if (fmt === 'TEXT' && header.text && waTplRegexDe(header.text).test(primeiro)) {
            cabecalho = primeiro;
            resto = blocos.slice(1).join('\n\n');
        }
    }

    const ICONE_MIDIA = { image: 'fa-image', video: 'fa-video', document: 'fa-file-lines', location: 'fa-location-dot' };
    const ICONE_BOTAO = { QUICK_REPLY: 'fa-reply', URL: 'fa-arrow-up-right-from-square', PHONE_NUMBER: 'fa-phone', COPY_CODE: 'fa-copy', OTP: 'fa-copy', FLOW: 'fa-list-check', CATALOG: 'fa-store', MPM: 'fa-store' };
    // Como no WhatsApp: até 3 botões aparecem; com mais, 2 e "Ver todas as opções".
    const visiveis = botoes.length > 3
        ? [...botoes.slice(0, 2), { type: 'ALL', text: 'Ver todas as opções' }]
        : botoes;
    const botao = (b) => {
        const icone = b.type === 'ALL' ? 'fa-list-ul' : (ICONE_BOTAO[b.type] || 'fa-reply');
        const dica = b.type === 'URL' && b.url ? b.url
            : b.type === 'PHONE_NUMBER' && b.phone_number ? b.phone_number
            : b.type === 'ALL' ? botoes.map(x => x.text).join(' • ')
            : 'Resposta rápida';
        return `<div class="wa-tpl-btn" title="${escapeHtml(dica)}"><i class="fa-solid ${icone}"></i><span>${escapeHtml(b.text || '')}</span></div>`;
    };

    return `
        <div class="wa-tpl" data-tpl-raw="${escapeHtml(raw)}">
            <div class="wa-tpl-tag"><i class="fa-brands fa-meta"></i> Template · ${escapeHtml(nome.replace(/_/g, ' '))}</div>
            ${midia ? `<div class="wa-tpl-media"><i class="fa-solid ${ICONE_MIDIA[midia]}"></i></div>` : ''}
            ${cabecalho ? `<div class="wa-tpl-header">${formatWhatsAppFormatting(cabecalho)}</div>` : ''}
            ${resto ? `<div class="wa-tpl-body">${formatWhatsAppFormatting(resto)}</div>` : ''}
            ${rodape ? `<div class="wa-tpl-footer">${escapeHtml(rodape)}</div>` : ''}
            ${visiveis.length ? `<div class="wa-tpl-btns">${visiveis.map(botao).join('')}</div>` : ''}
        </div>
    `;
}

function renderChatMessageContent(msgText, ctx = {}) {
    if (!msgText) return '';
    if (/^📋 (_Template: |Template enviado: \*)/.test(msgText)) return renderTemplateBubble(msgText);
    if (msgText.startsWith('💠 _Cobrança Pix_')) return renderPixBubble(msgText);
    if (msgText.startsWith('📊 _Enquete_\n')) return renderEnqueteBubble(msgText);
    if (msgText.startsWith('📅 _Evento_\n')) return renderEventoBubble(msgText);
    // A API oficial do WhatsApp não entrega alguns tipos (figurinha com som, enquete,
    // visualização única, evento...): só avisa que chegou algo.
    if (msgText.startsWith('[Mensagem do tipo: unsupported]')) {
        return `<div class="wa-nao-suportada"><i class="fa-regular fa-eye-slash"></i><div><strong>Mensagem para ver no celular</strong><span>O paciente mandou algo que o WhatsApp não libera para sistemas como o CRM (figurinha com som, enquete, foto de visualização única etc.). Abra a conversa no app do WhatsApp para ver.</span></div></div>`;
    }
    // Contato encaminhado (um ou vários): cartão com Conversar / Salvar contato.
    const contatosMsg = typeof lerContatosMsg === 'function' ? lerContatosMsg(msgText) : null;
    if (contatosMsg) return renderContatosCard(contatosMsg);
    
    let customFileName = '';
    let cleanMsgText = msgText;

    if (msgText.includes('[FILE:')) {
        const match = msgText.match(/\[FILE:(.*?)\]/);
        if (match && match[1]) {
            customFileName = escapeHtml(match[1]);
            cleanMsgText = msgText.replace(/\[FILE:.*?\]\n?/, '');
        }
    }

    let captionText = '';
    if (msgText.includes('[CAPTION:')) {
        const match = msgText.match(/\[CAPTION:(.*?)\]/s);
        if (match && match[1]) {
            captionText = match[1];
            cleanMsgText = cleanMsgText.replace(/\[CAPTION:.*?\]\n?/, '');
        }
    }

    if (/^figurinha\.webp$/i.test(customFileName) && (cleanMsgText.includes('.webp') || cleanMsgText.includes('data:image/'))) {
        const i = cleanMsgText.indexOf('data:image/');
        const src = (i !== -1 ? cleanMsgText.substring(i) : cleanMsgText).trim();
        return `<img class="wa-figurinha" src="${src.replace(/"/g, '&quot;')}" alt="Figurinha" loading="lazy">`;
    }

    // Mídia gravada sem extensão conhecida (".bin": nome sem extensão, ex. foto da
    // biblioteca). Tenta como foto; se não for imagem, vira link do arquivo.
    const binMatch = cleanMsgText.match(/\/api\/whatsapp\/media\/\d+\.bin\b/);
    if (binMatch) {
        const src = binMatch[0];
        const nomeArq = customFileName || 'Arquivo';
        const formattedCaption = captionText ? formatWhatsAppFormatting(captionText) : '';
        return `
            <div class="wa-img-msg">
                <img src="${src}" alt="${nomeArq}" data-nome="${nomeArq}" loading="lazy" onclick="waAbrirVisualizador(this)" title="Clique para ampliar" onerror="waMidiaBinFallback(this)" />
                ${formattedCaption ? `<div class="wa-img-msg__legenda">${formattedCaption}</div>` : ''}
            </div>
        `;
    }

    if (cleanMsgText.includes('data:image/') || cleanMsgText.startsWith('data:image/') || cleanMsgText.includes('.jpg') || cleanMsgText.includes('.jpeg') || cleanMsgText.includes('.png') || cleanMsgText.includes('.gif') || cleanMsgText.includes('.webp')) {
        const idx = cleanMsgText.indexOf('data:image/');
        const src = idx !== -1 ? cleanMsgText.substring(idx) : cleanMsgText;
        const formattedCaption = captionText ? formatWhatsAppFormatting(captionText) : '';
        return `
            <div class="wa-img-msg">
                <img src="${src}" alt="Imagem" loading="lazy" onclick="waAbrirVisualizador(this)" title="Clique para ampliar" />
                ${formattedCaption ? `<div class="wa-img-msg__legenda">${formattedCaption}</div>` : ''}
            </div>
        `;
    }
    
    if (cleanMsgText.includes('data:audio/') || cleanMsgText.startsWith('data:audio/') || cleanMsgText.includes('.mp3') || cleanMsgText.includes('.ogg') || cleanMsgText.includes('.wav') || cleanMsgText.includes('.m4a')) {
        const idx = cleanMsgText.indexOf('data:audio/');
        const src = idx !== -1 ? cleanMsgText.substring(idx) : cleanMsgText;
        const playerId = 'wf-' + Math.random().toString(36).substring(2, 9);
        
        setTimeout(() => initWaveformPlayer(playerId), 50);

        // Cartão no estilo do WhatsApp: play, ondas com a bolinha do progresso,
        // duração embaixo e a foto de quem falou com o microfone no canto.
        const avatarAudio = (() => {
            if (typeof renderAvatarHTML !== 'function') return '';
            if (ctx.isOut) {
                const u = (typeof loggedUser !== 'undefined' && loggedUser) || null;
                const foto = u && typeof avatarMap !== 'undefined' ? avatarMap[u.username] : null;
                return renderAvatarHTML((u && (u.display_name || u.username)) || 'Clínica', foto || null, null, 46);
            }
            const tel = ctx.phone || (window.currentActiveChat && window.currentActiveChat.phone);
            const nome = ctx.nome || (window.currentActiveChat && window.currentActiveChat.name) || 'Paciente';
            return renderAvatarHTML(nome, tel && typeof fotoPerfilUrl === 'function' ? fotoPerfilUrl(tel) : null, null, 46);
        })();
        return `
            <div class="waveform-player wa-audio${ctx.isOut ? ' wa-audio--out' : ''}" id="${playerId}" data-audio-src="${src.replace(/"/g, '&quot;')}">
                <button type="button" class="waveform-play-btn" onclick="toggleWaveformPlay('${playerId}')" title="Reproduzir áudio">
                    <i class="fa-solid fa-play"></i>
                </button>
                <div class="waveform-body">
                    <div class="wa-audio__trilha">
                        <div class="waveform-bars-container" onclick="seekWaveform(event, '${playerId}')" title="Clique para avançar/voltar">
                            ${generateWaveformBarsHTML(playerId)}
                        </div>
                        <span class="wa-audio__dot"></span>
                    </div>
                    <div class="waveform-footer">
                        <span class="waveform-time">0:00</span>
                        <button type="button" class="waveform-speed-btn" onclick="cycleWaveformSpeed('${playerId}')" title="Velocidade">1x</button>
                    </div>
                </div>
                <div class="wa-audio__avatar">${avatarAudio}<i class="fa-solid fa-microphone wa-audio__mic"></i></div>
                <audio id="${playerId}-audio" src="${src}" preload="metadata" style="display: none;"></audio>
            </div>
            ${typeof transcricaoHTML === 'function' ? transcricaoHTML(ctx.msgId) : ''}
        `;
    }
    
    if (cleanMsgText.includes('data:video/') || cleanMsgText.startsWith('data:video/') || cleanMsgText.includes('.mp4') || cleanMsgText.includes('.mov') || cleanMsgText.includes('.avi') || cleanMsgText.includes('.webm')) {
        const idx = cleanMsgText.indexOf('data:video/');
        const src = idx !== -1 ? cleanMsgText.substring(idx) : cleanMsgText;
        return `
            <div style="display: flex; flex-direction: column; gap: 0.3rem;">
                ${customFileName ? `<div style="font-weight: 600; font-size: 0.8rem; opacity: 0.9;"><i class="fa-solid fa-video"></i> ${customFileName}</div>` : ''}
                <video controls style="max-width: 280px; border-radius: 8px; display: block; margin-top: 0.2rem;"><source src="${src}">Vídeo não suportado.</video>
            </div>
        `;
    }

    if (cleanMsgText.includes('data:application/') || cleanMsgText.includes('data:text/') || cleanMsgText.includes('.pdf') || cleanMsgText.includes('.doc') || cleanMsgText.includes('.docx') || cleanMsgText.includes('.xls') || cleanMsgText.includes('.xlsx') || cleanMsgText.includes('.csv') || cleanMsgText.includes('.txt')) {
        let src = cleanMsgText;
        if (cleanMsgText.includes('data:application/')) {
            const idx = cleanMsgText.indexOf('data:application/');
            src = cleanMsgText.substring(idx);
        } else if (cleanMsgText.includes('data:text/')) {
            const idx = cleanMsgText.indexOf('data:text/');
            src = cleanMsgText.substring(idx);
        }

        const isPdf = src.includes('pdf') || (customFileName && customFileName.toLowerCase().endsWith('.pdf'));
        const iconClass = isPdf ? 'fa-file-pdf' : 'fa-file-lines';
        const iconColor = isPdf ? '#ef4444' : '#3b82f6';
        const docTitle = customFileName || (isPdf ? 'Documento PDF' : 'Arquivo / Documento');
        const downloadName = customFileName || (isPdf ? 'documento.pdf' : 'arquivo');

        return `
            <div style="display: flex; flex-direction: column; gap: 0.5rem; min-width: 210px; max-width: 285px; padding: 0.3rem 0;">
                <div style="display: flex; align-items: center; gap: 0.6rem;">
                    <div style="width: 38px; height: 38px; border-radius: 8px; background: rgba(255, 255, 255, 0.12); display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
                        <i class="fa-solid ${iconClass}" style="color: ${iconColor}; font-size: 1.3rem;"></i>
                    </div>
                    <div style="overflow: hidden; flex: 1; min-width: 0;">
                        <div style="font-weight: 600; font-size: 0.85rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: inherit;" title="${docTitle.replace(/"/g, '&quot;')}">${docTitle}</div>
                        <div style="font-size: 0.72rem; opacity: 0.75;">Clique para abrir / baixar</div>
                    </div>
                </div>
                <a href="${src.replace(/"/g, '&quot;')}" download="${downloadName.replace(/"/g, '&quot;')}" target="_blank" style="display: flex; align-items: center; justify-content: center; gap: 0.4rem; background: rgba(255, 255, 255, 0.15); color: inherit; text-decoration: none; padding: 0.45rem 0.75rem; border-radius: 8px; font-size: 0.78rem; font-weight: 600; transition: 0.2s; border: 1px solid rgba(255, 255, 255, 0.2);" onmouseover="this.style.background='rgba(255,255,255,0.25)'" onmouseout="this.style.background='rgba(255,255,255,0.15)'">
                    <i class="fa-solid fa-download"></i> Baixar / Visualizar
                </a>
            </div>
        `;
    }

    return formatWhatsAppFormatting(cleanMsgText) + waPreviaDoLink(cleanMsgText);
}

// === LINKS: viram hyperlink e o primeiro ganha um cartão com a prévia do site ===
const WA_URL_RE = /\b((?:https?:\/\/|www\.)[^\s<>"']+|(?:[a-z0-9-]+\.)+(?:com|com\.br|net|org|br|io|app|me|info|site|online|link|ly|gl|co)(?![a-z0-9-])(?:\/[^\s<>"']*)?)/gi;
function waNormalizarLink(bruto) {
    let u = String(bruto || '').replace(/[.,;:!?)\]}*_~]+$/, '');
    const href = /^https?:\/\//i.test(u) ? u : 'https://' + u;
    try { const x = new URL(href); if (!/^https?:$/.test(x.protocol) || !x.hostname.includes('.')) return null; return { texto: u, href: x.href }; } catch (e) { return null; }
}
const waPrevias = new Map(); // href -> {preview} | 'carregando'
function waCartaoPrevia(href, p) {
    const e = (s) => escapeHtml(String(s || ''));
    return `<a class="wa-link-previa" href="${e(href)}" target="_blank" rel="noopener noreferrer">
        ${p.imagem ? `<img class="wa-link-previa__img" src="${e(p.imagem)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
        <span class="wa-link-previa__txt">
            <span class="wa-link-previa__titulo">${e(p.titulo || p.site)}</span>
            ${p.descricao ? `<span class="wa-link-previa__desc">${e(p.descricao)}</span>` : ''}
            <span class="wa-link-previa__site">${e(p.site)}</span>
        </span>
    </a>`;
}
function waPreviaDoLink(texto) {
    if (!texto) return '';
    WA_URL_RE.lastIndex = 0;
    let m, link = null;
    while ((m = WA_URL_RE.exec(String(texto)))) { if (m.index > 0 && String(texto)[m.index - 1] === '@') continue; link = waNormalizarLink(m[1]); if (link) break; }
    if (!link) return '';
    const cache = waPrevias.get(link.href);
    if (cache && cache !== 'carregando') return cache.preview ? waCartaoPrevia(link.href, cache.preview) : '';
    if (!cache) {
        waPrevias.set(link.href, 'carregando');
        fetch('/api/link-preview?url=' + encodeURIComponent(link.href))
            .then(r => r.ok ? r.json() : { preview: null })
            .catch(() => ({ preview: null }))
            .then(j => {
                waPrevias.set(link.href, { preview: j.preview || null });
                if (!j.preview) return;
                document.querySelectorAll('.wa-link-previa-espera').forEach(el => {
                    if (el.dataset.href === link.href) el.outerHTML = waCartaoPrevia(link.href, j.preview);
                });
            });
    }
    return `<span class="wa-link-previa-espera" data-href="${escapeHtml(link.href)}"></span>`;
}

// === HELPER DE FORMATAÇÃO DE TEXTO DO WHATSAPP (B, I, S) ===
function formatChatText(type) {
    const input = document.getElementById('chat-input-text');
    if (!input) return;

    const start = input.selectionStart || 0;
    const end = input.selectionEnd || 0;
    const val = input.value;
    const selected = val.substring(start, end);

    let symbol = '*';
    if (type === 'italic') symbol = '_';
    if (type === 'strikethrough') symbol = '~';

    let replacement = '';
    if (selected) {
        replacement = `${symbol}${selected}${symbol}`;
    } else {
        replacement = `${symbol}texto${symbol}`;
    }

    input.value = val.substring(0, start) + replacement + val.substring(end);
    input.focus();
    
    if (selected) {
        input.setSelectionRange(start, start + replacement.length);
    } else {
        input.setSelectionRange(start + symbol.length, start + symbol.length + 5);
    }
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatWhatsAppFormatting(text) {
    if (!text) return '';

    // Links saem do texto antes da formatação (o _ e o * de uma URL não podem
    // virar itálico/negrito) e voltam no fim como hyperlink.
    const links = [];
    let bruto = String(text).replace(WA_URL_RE, (achado, g, pos, tudo) => {
        if (pos > 0 && tudo[pos - 1] === '@') return achado; // e-mail
        const l = waNormalizarLink(achado);
        if (!l) return achado;
        links.push(l);
        return '\u0000L' + (links.length - 1) + '\u0000' + achado.slice(l.texto.length);
    });

    // Escapar tags HTML para segurança
    let html = bruto
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

    // Code block ```texto```
    html = html.replace(/```([^`]+)```/g, '<code style="background: rgba(0,0,0,0.3); padding: 0.2rem 0.4rem; border-radius: 4px; font-family: monospace; font-size: 0.85rem;">$1</code>');

    // Negrito *texto*
    html = html.replace(/(^|[^\w*])\*([^\s*](?:[^*]*[^\s*])?)\*([^\w*]|$)/g, '$1<strong>$2</strong>$3');

    // Itálico _texto_
    html = html.replace(/(^|[^\w_])_([^\s_](?:[^_]*[^\s_])?)_([^\w_]|$)/g, '$1<em>$2</em>$3');

    // Tachado ~texto~
    html = html.replace(/(^|[^\w~])~([^\s~](?:[^~]*[^\s~])?)~([^\w~]|$)/g, '$1<del style="opacity: 0.85;">$2</del>$3');

    // Quebras de linha
    html = html.replace(/\n/g, '<br>');

    html = html.replace(/\u0000L(\d+)\u0000/g, (m, i) => {
        const l = links[Number(i)];
        return `<a class="wa-link" href="${escapeHtml(l.href)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">${escapeHtml(l.texto)}</a>`;
    });

    return html;
}

function renderStatusIcon(status) {
    if (!status || status === 'sent') {
        return `<i class="fa-solid fa-check" style="color: var(--text-muted); font-size: 0.75rem;" title="Enviada"></i>`;
    }
    if (status === 'delivered') {
        return `<i class="fa-solid fa-check-double" style="color: var(--text-muted); font-size: 0.75rem;" title="Entregue"></i>`;
    }
    if (status === 'read') {
        return `<i class="fa-solid fa-check-double" style="color: #34d399; font-size: 0.75rem;" title="Lida (Visualizada)"></i>`;
    }
    if (status === 'failed') {
        return `<i class="fa-solid fa-circle-exclamation" style="color: var(--accent-danger); font-size: 0.75rem;" title="Falha ao enviar"></i>`;
    }
    return `<i class="fa-solid fa-check" style="color: var(--text-muted); font-size: 0.75rem;"></i>`;
}

function getMessagePreviewText(msgText) {
    if (!msgText) return '';
    let customFileName = '';
    if (msgText.includes('[FILE:')) {
        const match = msgText.match(/\[FILE:(.*?)\]/);
        if (match && match[1]) customFileName = match[1];
    }

    // Template da Meta: só o texto da mensagem, com um ícone discreto no lugar de
    // "📋 _Template: nome_" (o sublinhado era a marcação de itálico aparecendo crua).
    const tpl = String(msgText).match(/^📋 _Template: (.+?)_\n([\s\S]*)$/) || String(msgText).match(/^📋 Template enviado: \*(.+?)\*\s*$/);
    if (tpl) {
        const corpo = (tpl[2] || '').replace(/^\[(image|video|document|location)\]\s*/i, '').replace(/[*_~]/g, '').replace(/\s+/g, ' ').trim();
        const texto = corpo || ('Template ' + tpl[1].replace(/_/g, ' '));
        return `<i class="fa-regular fa-file-lines chat-preview-ico" title="Template ${escapeHtml(tpl[1].replace(/_/g, ' '))}"></i> ${escapeHtml(texto)}`;
    }
    // Reação: "Reagiu com ❤️" (quem reagiu já aparece embaixo, "Você" ou o nome).
    const reacao = String(msgText).match(/^\[Reagiu com:\s*(.*?)\]$/);
    if (reacao) {
        return reacao[1] ? `Reagiu com ${escapeHtml(reacao[1])}` : 'Tirou a reação';
    }
    if (String(msgText).startsWith('[Mensagem do tipo: unsupported]')) {
        return `<i class="fa-regular fa-eye-slash chat-preview-ico"></i> Mensagem para ver no celular`;
    }
    const enq = String(msgText).match(/^📊 _Enquete_\n(.*)/);
    if (enq) return `<i class="fa-solid fa-square-poll-horizontal chat-preview-ico"></i> ${escapeHtml(enq[1])}`;
    const evt = String(msgText).match(/^📅 _Evento_\nTítulo: (.*)/);
    if (evt) return `<i class="fa-regular fa-calendar-check chat-preview-ico"></i> Evento: ${escapeHtml(evt[1])}`;
    const pix = String(msgText).match(/^💠 _Cobrança Pix_\nValor: (R\$ [\d.,]+)(?:\nItem: (.*))?/);
    if (pix) {
        return `<i class="fa-brands fa-pix chat-preview-ico chat-preview-ico--pix"></i> Pix de ${escapeHtml(pix[1])}${pix[2] ? ' · ' + escapeHtml(pix[2]) : ''}`;
    }

    const ico = (cls, texto) => `<i class="${cls} chat-preview-ico"></i> ${escapeHtml(texto)}`;
    const legenda = (String(msgText).match(/\[CAPTION:([\s\S]*?)\]/) || [])[1];
    if (msgText.includes('data:image/')) return ico('fa-regular fa-image', (legenda && legenda.trim()) || 'Foto');
    if (msgText.includes('data:audio/')) return ico('fa-solid fa-microphone', 'Áudio');
    if (msgText.includes('data:video/')) return ico('fa-solid fa-video', (legenda && legenda.trim()) || 'Vídeo');
    // Mídia já guardada no servidor (/api/whatsapp/media/ID.ext): o tipo vem da extensão.
    const caminho = String(msgText).match(/\/api\/whatsapp\/media\/[^\s.?#]+\.([a-z0-9]+)/i);
    if (caminho || customFileName) {
        const ext = ((caminho && caminho[1]) || (customFileName.split('.').pop() || '')).toLowerCase();
        if (/^figurinha\.webp$/i.test(customFileName)) return ico('fa-regular fa-face-smile', 'Figurinha');
        if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic'].includes(ext)) return ico('fa-regular fa-image', (legenda && legenda.trim()) || 'Foto');
        if (['ogg', 'opus', 'mp3', 'm4a', 'aac', 'wav', 'amr', 'webm'].includes(ext) && !/^v[ií]deo/i.test(customFileName)) return ico('fa-solid fa-microphone', 'Áudio');
        if (['mp4', 'mov', '3gp', '3gpp', 'avi'].includes(ext)) return ico('fa-solid fa-video', (legenda && legenda.trim()) || 'Vídeo');
        if (caminho) return ico('fa-regular fa-file-lines', customFileName || 'Documento');
    }
    if (msgText.includes('data:application/') || msgText.includes('data:text/') || msgText.includes('.pdf') || msgText.includes('.doc') || msgText.includes('.xlsx')) {
        return ico('fa-regular fa-file-lines', customFileName || 'Documento');
    }
    const limpo = String(msgText)
        .replace(/\[FILE:.*?\]\n?/, '')
        .replace(/([*_~])(\S(?:[^\n]*?\S)?)\1/g, '$2')
        .replace(/\s+/g, ' ')
        .trim();
    return escapeHtml(limpo);
}

let allChatsList = [];

// ==========================================
// FILTROS DE CONVERSA (Todos / Não lidos / Favoritos / Contatos / Grupos / Rascunhos)
// ==========================================
let activeChatFilter = 'todos';
let activeChatInbox = 'humano'; // 'humano' | 'ia' | 'todas'

// ==========================================
// PREFERÊNCIAS POR CONVERSA (favorito, fixado, arquivado, não lido manual)
// Guardadas no servidor (crm_chat_settings) — funciona igual pra qualquer
// atendente/dispositivo, ao contrário do antigo favorito que ficava só no
// localStorage de cada navegador.
// ==========================================
let chatSettingsMap = {}; // canonicalPhone -> { is_favorite, is_pinned, is_archived, marked_unread }

async function loadChatSettings() {
    try {
        const res = await fetch('/api/chat-settings');
        const json = await res.json();
        const map = {};
        (json.items || []).forEach(row => { map[row.phone] = row; });
        chatSettingsMap = map;
        if (typeof allChatsList !== 'undefined' && Array.isArray(allChatsList) && allChatsList.length > 0) {
            reapplyChatFilters();
        }
    } catch (e) {
        console.error('Erro ao carregar preferências de conversas:', e);
    }
}

// ===== Conversa = telefone + número da clínica =====
// O mesmo contato falando com dois números da clínica tem duas conversas.
// biz: '' = número principal; senão, o id do outro número.
function chatKey(phone, biz) { return `${phone}|${biz || ''}`; }
function chatKeyDe(chat) { return chatKey(chat.phone, chat.biz); }
function chatKeyPartes(key) { const [phone, biz] = String(key).split('|'); return { phone, biz: biz || '' }; }
function isMesmaConversa(chat, phone, biz) { return !!chat && (chat.biz || '') === (biz || '') && isSamePhone(chat.phone, phone); }
function isConversaAberta(phone, biz) { return isMesmaConversa(window.currentActiveChat, phone, biz); }
// Conversa pedida só pelo telefone (card do lead, notificação...): a mais recente.
function waBizMaisRecente(phone) {
    let melhor = null;
    (Array.isArray(allChatsList) ? allChatsList : []).forEach(c => {
        if (isSamePhone(c.phone, phone) && (!melhor || String(c.last_interaction || '') > String(melhor.last_interaction || ''))) melhor = c;
    });
    if (melhor) return melhor.biz || '';
    return waNumeroMarcado(phone);
}
// Favorito e bloqueio são do contato; arquivar, fixar e "não lida", de cada conversa.
function chatSettingKey(phone, biz) { return canonicalPhoneBR(phone) + (biz ? '|' + biz : ''); }

function getChatSetting(phone, field, biz) {
    const row = chatSettingsMap[chatSettingKey(phone, biz)];
    return !!(row && Number(row[field]) === 1);
}

function isFavoriteChat(phone) { return getChatSetting(phone, 'is_favorite'); }
function isPinnedChat(phone, biz) { return getChatSetting(phone, 'is_pinned', biz); }
function isArchivedChat(phone, biz) { return getChatSetting(phone, 'is_archived', biz); }
function isMarkedUnreadChat(phone, biz) { return getChatSetting(phone, 'marked_unread', biz); }
function isBlockedChat(phone) { return getChatSetting(phone, 'is_blocked'); }

async function setChatSetting(phone, field, value, biz) {
    const key = chatSettingKey(phone, biz);
    if (!chatSettingsMap[key]) chatSettingsMap[key] = { phone: key, is_favorite: 0, is_pinned: 0, is_archived: 0, marked_unread: 0 };
    chatSettingsMap[key][field] = value ? 1 : 0;
    reapplyChatFilters(); // atualiza a UI já, otimista

    try {
        const res = await fetch(`/api/chat-settings/${encodeURIComponent(key)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ field, value: value ? 1 : 0 })
        });
        if (!res.ok) throw new Error('Falha ao salvar');
    } catch (e) {
        console.error('Erro ao salvar preferência de conversa:', e);
        if (typeof showToast === 'function') showToast('Não foi possível salvar essa preferência.', 'danger');
    }
}

function toggleFavoriteChat(phone) {
    setChatSetting(phone, 'is_favorite', !isFavoriteChat(phone));
}

function togglePinnedChat(phone, biz) {
    setChatSetting(phone, 'is_pinned', !isPinnedChat(phone, biz), biz);
}

function toggleArchivedChat(phone, biz) {
    setChatSetting(phone, 'is_archived', !isArchivedChat(phone, biz), biz);
}

function toggleMarkedUnreadChat(phone, biz) {
    setChatSetting(phone, 'marked_unread', !isMarkedUnreadChat(phone, biz), biz);
}

function toggleBlockedChat(phone) {
    const isBlocked = isBlockedChat(phone);
    setChatSetting(phone, 'is_blocked', !isBlocked);
    setTimeout(() => renderChatList(allChatsList), 50); // Refresh visual
}

// ==========================================
// MENU DE CONTEXTO (botão direito numa conversa)
// ==========================================
function showChatContextMenu(event, phone, displayName, biz = '') {
    event.preventDefault();
    const menu = document.getElementById('chat-context-menu');
    if (!menu) return;

    const unread = isMarkedUnreadChat(phone, biz);
    const fav = isFavoriteChat(phone);
    const pinned = isPinnedChat(phone, biz);
    const archived = isArchivedChat(phone, biz);
    const blocked = isBlockedChat(phone);

    const item = (icon, label, onclick, danger = false) => `
        <div onclick="${onclick}" style="padding: 0.6rem 1rem; cursor: pointer; display: flex; align-items: center; gap: 0.7rem; font-size: 0.85rem; color: ${danger ? 'var(--accent-danger)' : 'var(--text-main)'}; transition: 0.15s;"
            onmouseover="this.style.background='rgba(255,255,255,0.08)'" onmouseout="this.style.background='transparent'">
            <i class="${icon}" style="width: 16px; text-align: center;"></i> ${label}
        </div>`;

    menu.innerHTML = [
        item(unread ? 'fa-solid fa-envelope-open' : 'fa-solid fa-envelope', unread ? 'Marcar como lida' : 'Marcar como não lida', `hideChatContextMenu(); toggleMarkedUnreadChat('${phone}', '${biz}')`),
        item(fav ? 'fa-solid fa-star' : 'fa-regular fa-star', fav ? 'Remover dos favoritos' : 'Adicionar aos favoritos', `hideChatContextMenu(); toggleFavoriteChat('${phone}')`),
        item('fa-solid fa-thumbtack', pinned ? 'Desafixar conversa' : 'Fixar conversa', `hideChatContextMenu(); togglePinnedChat('${phone}', '${biz}')`),
        '<div style="height: 1px; background: var(--border-color); margin: 0.3rem 0;"></div>',
        item(archived ? 'fa-solid fa-box-open' : 'fa-solid fa-box-archive', archived ? 'Desarquivar conversa' : 'Arquivar conversa', `hideChatContextMenu(); toggleArchivedChat('${phone}', '${biz}')`),
        item('fa-solid fa-ban', blocked ? 'Desbloquear contato' : 'Bloquear contato', `hideChatContextMenu(); toggleBlockedChat('${phone}')`, true),
        // O nome vai entre aspas duplas dentro de onclick="...": sem escapar, as
        // aspas fechavam o atributo e o clique em "Apagar conversa" não fazia nada.
        item('fa-solid fa-trash-can', 'Apagar conversa', `hideChatContextMenu(); deleteConversation('${phone}', ${JSON.stringify(String(displayName ?? '')).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}, '${biz}')`, true)
    ].join('');

    const margin = 8;
    // Se veio do botão de seta (hover), ancora logo abaixo dele; senão usa o cursor (clique direito)
    const anchorBtn = event.currentTarget && event.currentTarget.closest
        ? event.currentTarget.closest('.chat-row-menu-btn')
        : null;
    let left, top;
    if (anchorBtn) {
        const b = anchorBtn.getBoundingClientRect();
        left = b.right;
        top = b.bottom + 4;
    } else {
        left = event.clientX;
        top = event.clientY;
    }
    menu.style.display = 'block';

    requestAnimationFrame(() => {
        const rect = menu.getBoundingClientRect();
        if (anchorBtn) left -= rect.width; // alinha a borda direita do menu com o botão
        if (left + rect.width > window.innerWidth - margin) left = window.innerWidth - rect.width - margin;
        if (top + rect.height > window.innerHeight - margin) top = window.innerHeight - rect.height - margin;
        menu.style.left = Math.max(margin, Math.round(left)) + 'px';
        menu.style.top = Math.max(margin, Math.round(top)) + 'px';
    });
}

function hideChatContextMenu() {
    const menu = document.getElementById('chat-context-menu');
    if (menu) menu.style.display = 'none';
}

document.addEventListener('click', (e) => {
    const menu = document.getElementById('chat-context-menu');
    if (menu && menu.style.display === 'block' && !menu.contains(e.target)) {
        hideChatContextMenu();
    }
});
document.addEventListener('contextmenu', (e) => {
    const menu = document.getElementById('chat-context-menu');
    if (menu && menu.style.display === 'block' && !e.target.closest('.chat-row')) {
        hideChatContextMenu();
    }
});

function getChatDraftsMap() {
    try {
        return JSON.parse(localStorage.getItem('crm_chat_drafts') || '{}');
    } catch (e) {
        return {};
    }
}

function getChatDraft(phone, biz) {
    const map = getChatDraftsMap();
    return map[chatSettingKey(phone, biz)] || '';
}

function setChatDraft(phone, text, biz) {
    const map = getChatDraftsMap();
    const key = chatSettingKey(phone, biz);
    if (text && text.trim()) {
        map[key] = text;
    } else {
        delete map[key];
    }
    localStorage.setItem('crm_chat_drafts', JSON.stringify(map));
}

function clearChatDraft(phone, biz) {
    setChatDraft(phone, '', biz);
}

function saveChatDraftFromInput() {
    if (!window.currentActiveChat || !window.currentActiveChat.phone) return;
    const input = document.getElementById('chat-input-text');
    setChatDraft(window.currentActiveChat.phone, input ? input.value : '', window.currentActiveChat.biz);
}

// A API oficial do WhatsApp Business (Cloud API) usada aqui não envia/recebe mensagens de
// grupo — só conversas individuais. Ainda assim, se algum número vier com formato de grupo
// (JID terminando em @g.us ou anormalmente longo), ele é tratado como grupo pra não sumir.
function isGroupChat(chat) {
    const raw = String(chat.phone || '');
    if (raw.includes('g.us')) return true;
    const digits = raw.replace(/\D/g, '');
    return digits.length > 15;
}

// ==========================================
// SEGMENTAÇÃO DE CAIXA DE ENTRADA (HUMANO vs IA vs TODAS)
// ==========================================
// IA ligada nesse lead, na conversa aberta?
function leadIaLigada(lead) {
    if (!lead || Number(lead.ai_enabled) === 0) return false;
    const biz = (window.currentActiveChat && window.currentActiveChat.biz) || '';
    return !biz || lead.nati_biz === biz;
}
// Espelha na memória o que o servidor grava ao ligar/desligar a IA numa conversa.
function leadIaLocal(lead, ligar, biz) {
    if (ligar) { lead.ai_enabled = 1; if (biz) lead.nati_biz = biz; }
    else if (biz) lead.nati_biz = null;
    else lead.ai_enabled = 0;
}
function isChatHandledByAI(chat) {
    if (!chat) return false;
    if (isGroupChat(chat)) return false;
    // Número onde a Nati não está liberada: é da equipe.
    const biz = chat.biz || '';
    const numeroDela = biz ? waNumerosConv.numeros[biz] : null;
    if (biz && numeroDela && !numeroDela.nati) return false;

    let lead = null;
    if (typeof leads !== 'undefined' && Array.isArray(leads)) {
        const phone = chat.phone;
        const canon = canonicalPhoneBR(phone);
        lead = leads.find(l => canonicalPhoneBR(l.telefone) === canon) || leads.find(l => isSamePhone(l.telefone, phone));
    }

    // Num número da equipe a Nati só atende quem foi liberado nele (lead novo ou "Ligar IA").
    if (biz && !(lead && lead.nati_biz === biz)) return false;

    if (lead) {
        // Se a IA qualificou o lead (lead quente), a IA encerrou o fluxo dela e passou para o humano fechar:
        if (lead.qualificado_em || (lead.tags && String(lead.tags).includes('ia-qualificado'))) {
            return false;
        }
        // Se a IA está desabilitada para o lead (humano assumiu ou desligou):
        if (Number(lead.ai_enabled) === 0) {
            return false;
        }
        // Se tem atendente já atribuído e em atendimento ativo:
        if (lead.owner_id) {
            return false;
        }
        // Se está em colunas avançadas do funil (agendado, ganho, perdido etc.):
        const col = lead.column || lead.column_id;
        if (col && !['col-entrada', 'col-contatado', 'col-descoberta', 'col-orcado', 'col-negociando'].includes(col)) {
            return false;
        }
        // Se ai_enabled é 1 (ou padrão) nas colunas de entrada/contatado e sem responsável:
        return Number(lead.ai_enabled) !== 0;
    }

    // Se não há lead cadastrado no CRM ainda:
    // Mantemos na caixa Humano por padrão para que o atendente nunca perca nenhum contato novo
    return false;
}

function setChatInbox(mode) {
    activeChatInbox = mode;
    document.querySelectorAll('.chat-inbox-tab').forEach(el => {
        el.classList.toggle('active', el.dataset.inbox === mode);
    });

    renderChatFilterChipsForInbox(mode);

    if (mode === 'ia' && (activeChatFilter === 'quente' || activeChatFilter === 'mine' || activeChatFilter === 'awaiting')) {
        activeChatFilter = 'todos';
    }

    reapplyChatFilters();
}

function renderChatFilterChipsForInbox(inbox) {
    const container = document.getElementById('chat-filter-chips');
    if (!container) return;

    if (inbox === 'humano') {
        container.innerHTML = `
            <button type="button" class="chat-filter-chip ${activeChatFilter === 'todos' ? 'active' : ''}" data-filter="todos" onclick="setChatFilter('todos')">Todos</button>
            <button type="button" class="chat-filter-chip ${activeChatFilter === 'awaiting' ? 'active' : ''}" data-filter="awaiting" onclick="setChatFilter('awaiting')"><i class="fa-solid fa-hourglass-half"></i> Aguardando resposta</button>
            <button type="button" class="chat-filter-chip ${activeChatFilter === 'quente' ? 'active' : ''}" data-filter="quente" onclick="setChatFilter('quente')"><i class="fa-solid fa-fire"></i> Qualificado pela IA</button>
            <button type="button" class="chat-filter-chip ${activeChatFilter === 'mine' ? 'active' : ''}" data-filter="mine" onclick="setChatFilter('mine')">Meus atendimentos</button>
            <button type="button" class="chat-filter-chip ${activeChatFilter === 'unread' ? 'active' : ''}" data-filter="unread" onclick="setChatFilter('unread')">Não lidos</button>
        `;
    } else if (inbox === 'ia') {
        container.innerHTML = `
            <button type="button" class="chat-filter-chip ${activeChatFilter === 'todos' ? 'active' : ''}" data-filter="todos" onclick="setChatFilter('todos')"><i class="fa-solid fa-robot"></i> Em triagem pela IA</button>
            <button type="button" class="chat-filter-chip ${activeChatFilter === 'unread' ? 'active' : ''}" data-filter="unread" onclick="setChatFilter('unread')">Novas mensagens</button>
        `;
    } else {
        container.innerHTML = `
            <button type="button" class="chat-filter-chip ${activeChatFilter === 'todos' ? 'active' : ''}" data-filter="todos" onclick="setChatFilter('todos')">Todos</button>
            <button type="button" class="chat-filter-chip ${activeChatFilter === 'mine' ? 'active' : ''}" data-filter="mine" onclick="setChatFilter('mine')">Meus atendimentos</button>
            <button type="button" class="chat-filter-chip ${activeChatFilter === 'unread' ? 'active' : ''}" data-filter="unread" onclick="setChatFilter('unread')">Não lidos</button>
            <button type="button" class="chat-filter-chip ${activeChatFilter === 'awaiting' ? 'active' : ''}" data-filter="awaiting" onclick="setChatFilter('awaiting')">Aguardando resposta</button>
            <button type="button" class="chat-filter-chip ${activeChatFilter === 'quente' ? 'active' : ''}" data-filter="quente" onclick="setChatFilter('quente')"><i class="fa-solid fa-fire"></i> Qualificado pela IA</button>
        `;
    }
}

function updateInboxTabCounts(chats) {
    if (!Array.isArray(chats)) return;
    const nonArchived = chats.filter(c => !isArchivedChat(c.phone, c.biz));

    let humanoPendingCount = 0;
    let iaActiveCount = 0;

    nonArchived.forEach(c => {
        const isIA = isChatHandledByAI(c);
        if (isIA) {
            iaActiveCount++;
        } else {
            const unread = Number(c.unread_count || 0) > 0 || isMarkedUnreadChat(c.phone, c.biz);
            const dir = c.last_direction || c.direction;
            const isWaiting = dir === 'in';
            if (unread || isWaiting) {
                humanoPendingCount++;
            }
        }
    });

    const bHumano = document.getElementById('inbox-count-humano');
    if (bHumano) {
        if (humanoPendingCount > 0) {
            bHumano.style.display = 'inline-flex';
            bHumano.textContent = humanoPendingCount > 99 ? '99+' : String(humanoPendingCount);
        } else {
            bHumano.style.display = 'none';
        }
    }

    const bIA = document.getElementById('inbox-count-ia');
    if (bIA) {
        if (iaActiveCount > 0) {
            bIA.style.display = 'inline-flex';
            bIA.textContent = iaActiveCount > 99 ? '99+' : String(iaActiveCount);
        } else {
            bIA.style.display = 'none';
        }
    }
}

function renderChatActiveHeaderAiStatus(phone) {
    const container = document.getElementById('chat-active-ai-status-container');
    if (!container) return;
    if (!phone) { container.innerHTML = ''; const b0 = document.getElementById('btn-chat-ia'); if (b0) b0.style.display = 'none'; return; }

    let lead = null;
    if (typeof leads !== 'undefined' && Array.isArray(leads)) {
        const canon = canonicalPhoneBR(phone);
        lead = leads.find(l => canonicalPhoneBR(l.telefone) === canon) || leads.find(l => isSamePhone(l.telefone, phone));
    }

    const bizAberta = isSamePhone((window.currentActiveChat || {}).phone, phone) ? window.currentActiveChat.biz || '' : waBizMaisRecente(phone);
    const targetChat = (typeof allChatsList !== 'undefined' && Array.isArray(allChatsList) && allChatsList.find(c => isMesmaConversa(c, phone, bizAberta)))
        || { phone, biz: bizAberta };

    const isIA = isChatHandledByAI(targetChat);
    const isQualified = lead && (lead.qualificado_em || (lead.tags && String(lead.tags).includes('ia-qualificado')));

    // Linha de estado embaixo do nome (como o "online" do WhatsApp) + botão da IA
    // como ícone no grupo da direita.
    const qual = isQualified
        ? `<span class="wa-hdr-qual" title="Lead qualificado pela IA — pronto para agendar ou fechar!"><i class="fa-solid fa-fire"></i> pronto p/ fechar</span>`
        : '';
    container.innerHTML = (isIA
        ? `<span class="wa-hdr-ia is-on" title="A IA do WhatsApp está respondendo este contato"><span class="wa-hdr-ia-dot"></span>IA respondendo</span>`
        : `<span class="wa-hdr-ia" title="Atendimento conduzido por atendente humano">atendimento humano</span>`) + qual;

    const btn = document.getElementById('btn-chat-ia');
    if (btn) {
        btn.style.display = '';
        btn.classList.toggle('is-ai', !!isIA);
        const rotulo = isIA ? 'Assumir atendimento (pausa a IA)' : 'Ligar IA nesta conversa';
        btn.title = rotulo;
        btn.setAttribute('aria-label', rotulo);
        btn.setAttribute('aria-pressed', isIA ? 'true' : 'false');

        btn.onclick = () => (isIA ? takeOverChatFromAi(phone) : handOverChatToAi(phone));
    }
}

async function takeOverChatFromAi(phone) {
    if (!phone) return;
    let lead = null;
    if (typeof leads !== 'undefined' && Array.isArray(leads)) {
        lead = leads.find(l => isSamePhone(l.telefone, phone));
    }
    const biz = isSamePhone((window.currentActiveChat || {}).phone, phone) ? window.currentActiveChat.biz || '' : waBizMaisRecente(phone);
    if (lead) {
        leadIaLocal(lead, false, biz);
        try {
            await fetch(`/api/leads/${lead.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ai_enabled: false, biz })
            });
        } catch (e) {
            console.error('Erro ao assumir atendimento:', e);
        }
    }
    renderChatActiveHeaderAiStatus(phone);
    reapplyChatFilters();
    if (typeof showToast === 'function') {
        showToast('Você assumiu o atendimento! A IA foi pausada para este contato.');
    }
    waEventoLocal(phone, 'assumiu');
}

async function handOverChatToAi(phone) {
    if (!phone) return;
    let lead = null;
    if (typeof leads !== 'undefined' && Array.isArray(leads)) {
        lead = leads.find(l => isSamePhone(l.telefone, phone));
    }
    // "Ligar IA" no topo faz a mesma devolução completa do menu "Transferir para
    // a IA" (tira responsável, volta a coluna pro funil da IA, limpa a
    // qualificação). Só ligar ai_enabled não bastava: com responsável ou fora de
    // Entrada/Contatado a IA continuava sem responder e o botão voltava pra "Humano".
    const biz = isSamePhone((window.currentActiveChat || {}).phone, phone) ? window.currentActiveChat.biz || '' : waBizMaisRecente(phone);
    if (lead && typeof transferLeadToAi === 'function') {
        await transferLeadToAi(lead.id, biz);
        return;
    }
    if (lead) {
        leadIaLocal(lead, true, biz);
        try {
            await fetch(`/api/leads/${lead.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ai_enabled: true, biz })
            });
        } catch (e) {
            console.error('Erro ao transferir para IA:', e);
        }
    }
    renderChatActiveHeaderAiStatus(phone);
    reapplyChatFilters();
    if (typeof showToast === 'function') {
        showToast('Atendimento transferido para a IA! O robô responderá as próximas mensagens.');
    }
    waEventoLocal(phone, 'ia');
}

function setChatFilter(mode) {
    activeChatFilter = mode;
    document.querySelectorAll('.chat-filter-menu-item').forEach(el => {
        el.classList.toggle('active', el.dataset.filter === mode);
    });
    // Chips de acesso rápido embaixo da busca (subconjunto dos filtros).
    document.querySelectorAll('.chat-filter-chip').forEach(el => {
        el.classList.toggle('active', el.dataset.filter === mode);
    });

    const toggleBtn = document.getElementById('chat-filter-toggle-btn');
    const dot = document.getElementById('chat-filter-active-dot');
    if (toggleBtn) toggleBtn.classList.toggle('chat-filter-toggle-btn-active', mode !== 'todos');
    if (dot) dot.style.display = mode !== 'todos' ? 'block' : 'none';

    const menu = document.getElementById('chat-filter-menu');
    if (menu) menu.style.display = 'none';

    reapplyChatFilters();
}


function toggleChatFilterMenu(e) {
    if (e) e.stopPropagation();
    const menu = document.getElementById('chat-filter-menu');
    const btn = document.getElementById('chat-filter-toggle-btn');
    if (!menu || !btn) return;

    if (menu.style.display === 'block') {
        menu.style.display = 'none';
        return;
    }

    // Posiciona via JS (position: fixed) pra escapar do overflow:hidden da sidebar do chat,
    // que senão corta o menu — mesmo esquema já usado no dropdown de opções da mensagem.
    const rect = btn.getBoundingClientRect();
    const menuWidth = 220;
    let left = rect.right - menuWidth;
    if (left < 8) left = 8;
    let top = rect.bottom + 6;
    if (top + 300 > window.innerHeight) top = rect.top - 6 - 300;

    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.style.display = 'block';
}

document.addEventListener('click', (e) => {
    const menu = document.getElementById('chat-filter-menu');
    const btn = document.getElementById('chat-filter-toggle-btn');
    if (menu && menu.style.display === 'block' && !menu.contains(e.target) && (!btn || !btn.contains(e.target))) {
        menu.style.display = 'none';
    }
});

let hasLoadedChatsOnce = false;

// Reaplica busca por texto + filtro de categoria ativos — usar sempre no lugar de
// renderContactsList(allChatsList) direto, senão o filtro ativo é perdido no re-render.
// Nome da conversa = nome ATUAL do lead. Antes o nome só era colado no momento
// em que a lista carregava — se a lista chegasse antes dos leads (corrida no
// login), a conversa ficava sem nome e a busca por nome não achava nada.
// Devolve true se algum nome mudou.
function injectLeadNamesIntoChats(chats) {
    if (!Array.isArray(chats) || typeof leads === 'undefined' || !Array.isArray(leads) || !leads.length) return false;
    const porTelefone = new Map();
    leads.forEach(l => { if (l.telefone && l.nome) porTelefone.set(canonicalPhoneBR(l.telefone), l.nome); });
    let mudou = false;
    chats.forEach(c => {
        const nome = porTelefone.get(canonicalPhoneBR(c.phone));
        if (nome && c.nome !== nome) { c.nome = nome; mudou = true; }
    });
    return mudou;
}

// Chamado quando os leads chegam/mudam: só redesenha a lista se algum nome mudou.
function syncChatNamesFromLeads() {
    if (!hasLoadedChatsOnce || typeof allChatsList === 'undefined') return;
    if (injectLeadNamesIntoChats(allChatsList)) reapplyChatFilters();
}

function reapplyChatFilters() {
    if (!hasLoadedChatsOnce) return;
    const searchInput = document.getElementById('chat-search-input');
    filterChatContacts(searchInput ? searchInput.value : '');
}

// "Lead quente": a IA qualificou e ninguém atendeu ainda. Quem já foi pra
// Agendado/Ganho/Follow Up não está mais esperando, mesmo com a marca antiga.
// Mesma regra pro aviso vermelho, pro filtro e pra exclusão do "Aguardando".
// Conversa arquivada também sai: arquivar é a equipe dizendo "deixei de lado".
function isLeadQuente(lead) {
    if (!lead || !lead.qualificado_em) return false;
    if (['col-agendado', 'col-ganho', 'col-perdido'].includes(lead.column || lead.column_id)) return false;
    return !(lead.telefone && isArchivedChat(lead.telefone, waBizMaisRecente(lead.telefone)));
}

// Minúsculas e sem acento: "fabricio" acha "Fabrício", "conceicao" acha "Conceição".
function normalizeChatSearch(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// Consulta /api/whatsapp/busca com atraso (só depois que a pessoa para de digitar)
// e redesenha a lista quando volta, se a busca ainda for a mesma.
let _chatBuscaTimer = null, _chatBuscaPedida = '';
function buscaChatNoServidor(q) {
    if (!q || q.length < 2) { window._chatBuscaServidor = null; _chatBuscaPedida = ''; return; }
    if (q === _chatBuscaPedida) return;
    _chatBuscaPedida = q;
    clearTimeout(_chatBuscaTimer);
    _chatBuscaTimer = setTimeout(async () => {
        try {
            const res = await fetch('/api/whatsapp/busca?q=' + encodeURIComponent(q));
            const json = await res.json();
            if (!res.ok || !json.success) return;
            const atual = normalizeChatSearch((document.getElementById('chat-search-input') || {}).value || '').trim();
            if (atual !== q) return;
            window._chatBuscaServidor = { q, rows: json.data || [] };
            filterChatContacts(atual);
        } catch (e) { /* sem rede: fica a busca local */ }
    }, 350);
}

function filterChatContacts(query) {
    const q = normalizeChatSearch(query).trim();
    if (!allChatsList) return;

    let filtered = allChatsList;

    // Separação de Caixa de Entrada (Segmented Inbox):
    // 'humano': Apenas conversas onde o humano é o responsável (exclui IA em triagem)
    // 'ia': Apenas conversas onde a IA está ativamente respondendo
    // 'todas': Mostra todas
    if (activeChatInbox === 'humano') {
        filtered = filtered.filter(chat => !isChatHandledByAI(chat));
    } else if (activeChatInbox === 'ia') {
        filtered = filtered.filter(chat => isChatHandledByAI(chat));
    }

    const baseDaCaixa = filtered; // já separado por Humano/IA, antes da busca
    if (q) {
        // Número de telefone com/sem o "9" transicional, ou com/sem DDI, nunca
        // batem num includes() de texto puro (ex.: número salvo sem o 9, tipo
        // "556196351852", não contém a busca "61996351852", com 9 — e o 9 fica
        // NO MEIO do número, então nem comparar os últimos N dígitos resolve).
        // canonicalPhoneBR já existe pra isso (remove o 9 transicional quando
        // aplicável) — usa a mesma normalização dos dois lados da comparação.
        const qDigits = q.replace(/\D/g, '');
        const qCanon = qDigits.length >= 8 ? canonicalPhoneBR(qDigits) : null;
        // Celular sem DDD digitado com o 9 ("99991-6794"): o número salvo pode estar sem ele.
        const qSem9 = (qDigits.length === 9 && qDigits[0] === '9') ? qDigits.slice(1) : null;

        filtered = filtered.filter(chat => {
            const name = normalizeChatSearch(chat.nome);
            const phone = (chat.phone || '').toLowerCase();
            const msg = normalizeChatSearch(chat.message);
            const phoneDigits = String(chat.phone || '').replace(/\D/g, '');
            const phoneMatch = phone.includes(q)
                || (qDigits.length >= 4 && phoneDigits.includes(qDigits))
                || (qCanon && canonicalPhoneBR(chat.phone).includes(qCanon))
                || (qSem9 && canonicalPhoneBR(chat.phone).includes(qSem9));

            let tagNames = '';
            if (typeof leads !== 'undefined' && Array.isArray(leads)) {
                const lead = leads.find(l => isSamePhone(l.telefone, chat.phone));
                if (lead && lead.tags) {
                    const tagIds = parseLeadTags(lead.tags);
                    const availableTags = getAvailableTags();
                    tagNames = normalizeChatSearch(tagIds.map(id => {
                        const found = availableTags.find(t => t.id === id);
                        return found ? found.label : id;
                    }).join(' '));
                }
            }

            return name.includes(q) || phoneMatch || msg.includes(q) || tagNames.includes(q);
        });

        // Busca no servidor: todas as conversas (a lista só tem as 500 mais
        // recentes), o nome do lead e o que foi falado em QUALQUER mensagem.
        // Junta o que voltou: conversa da lista ganha o trecho achado; conversa
        // fora da lista entra montada a partir do resultado.
        buscaChatNoServidor(q);
        const doServidor = (window._chatBuscaServidor && window._chatBuscaServidor.q === q) ? window._chatBuscaServidor.rows : [];
        doServidor.forEach(r => {
            const trecho = r.busca_trecho ? '🔎 ' + String(r.busca_trecho).replace(/\s+/g, ' ') : null;
            const i = filtered.findIndex(c => isMesmaConversa(c, r.phone, r.biz));
            if (i >= 0) {
                if (trecho && !normalizeChatSearch(filtered[i].message).includes(q)) filtered[i] = { ...filtered[i], message: trecho };
                return;
            }
            const naCaixa = baseDaCaixa.find(c => isMesmaConversa(c, r.phone, r.biz));
            if (naCaixa) { filtered.push(trecho ? { ...naCaixa, message: trecho } : naCaixa); return; }
            if (allChatsList.some(c => isMesmaConversa(c, r.phone, r.biz))) return; // está noutra caixa (Humano/IA)
            const lead = (typeof leads !== 'undefined' && Array.isArray(leads)) ? leads.find(l => isSamePhone(l.telefone, r.phone)) : null;
            filtered.push({
                phone: r.phone,
                biz: r.biz || '',
                nome: (lead && lead.nome) || r.nome || '',
                message: trecho || r.message || (r.last_interaction ? '' : 'Sem mensagens ainda'),
                direction: r.direction || 'in',
                last_direction: r.direction || 'in',
                status: r.status,
                last_interaction: r.last_interaction,
                unread_count: 0,
            });
        });
    }

    if (waNumeroFiltro) filtered = filtered.filter(chat => waIdDoNumeroDaConversa(chat) === waNumeroFiltro);

    if (activeChatFilter === 'archived') {
        filtered = filtered.filter(chat => isArchivedChat(chat.phone, chat.biz));
    } else {
        // Conversa arquivada some de todos os outros filtros — só aparece
        // de novo entrando explicitamente em "Arquivadas".
        filtered = filtered.filter(chat => !isArchivedChat(chat.phone, chat.biz));

        if (activeChatFilter === 'mine') {
            // Conversas cujo lead está atribuído a quem está logado agora —
            // corta o ruído de ficar caçando visualmente de quem é cada uma.
            const currentUser = (typeof loggedUser !== 'undefined' && loggedUser) ? loggedUser.username : null;
            filtered = filtered.filter(chat => {
                if (!currentUser || typeof leads === 'undefined' || !Array.isArray(leads)) return false;
                const lead = leads.find(l => isSamePhone(l.telefone, chat.phone));
                return !!lead && lead.owner_id === currentUser;
            });
        } else if (activeChatFilter === 'unread') {
            filtered = filtered.filter(chat => Number(chat.unread_count || 0) > 0 || isMarkedUnreadChat(chat.phone, chat.biz));
        } else if (activeChatFilter === 'awaiting') {
            // O lead mandou a última mensagem e ninguém (atendente ou IA) respondeu
            // ainda — é o lead que está esperando resposta nossa. Mesmo critério da
            // etiqueta ⏳ "Aguardando Resposta" que aparece no card. EXCLUI os que a
            // IA já qualificou (esses têm o filtro "Qualificado (IA)" só deles), pra
            // os dois filtros não se sobreporem.
            filtered = filtered.filter(chat => {
                if (isGroupChat(chat)) return false;
                const dir = chat.last_direction || chat.direction;
                if (dir !== 'in') return false;
                if (typeof leads !== 'undefined' && Array.isArray(leads)) {
                    const lead = leads.find(l => isSamePhone(l.telefone, chat.phone));
                    if (isLeadQuente(lead)) return false;
                }
                return true;
            });
            // Mensagem mais recente no topo, como no resto da lista e no WhatsApp.
            filtered = [...filtered].sort((a, b) => {
                const ta = parseD1TimestampMs(a.last_timestamp || a.timestamp || a.last_interaction) || 0;
                const tb = parseD1TimestampMs(b.last_timestamp || b.timestamp || b.last_interaction) || 0;
                return tb - ta;
            });
        } else if (activeChatFilter === 'quente') {
            // Leads que a IA marcou como qualificados e que ainda ninguém atendeu
            // (tag ia-qualificado + qualificado_em setado). Mesmo critério do badge
            // abaixo da busca.
            const leadsArr = (typeof leads !== 'undefined' && Array.isArray(leads)) ? leads : [];
            filtered = filtered.filter(chat => isLeadQuente(leadsArr.find(l => isSamePhone(l.telefone, chat.phone))));
            // A lista de conversas só traz as 500 mais recentes: lead qualificado
            // há semanas, sem resposta desde então, ficava fora dela — o aviso
            // contava ele e o filtro mostrava "nenhum". Monta a linha pelo lead.
            leadsArr.filter(isLeadQuente).forEach(l => {
                if (!l.telefone || allChatsList.some(c => isSamePhone(c.phone, l.telefone))) return;
                if (q && !normalizeChatSearch(l.nome).includes(q) && !String(l.telefone).includes(q.replace(/\D/g, '') || '\u0000')) return;
                filtered.push({
                    phone: l.telefone,
                    nome: l.nome,
                    message: 'Qualificado pela IA — conversa antiga, abra pra ver o histórico',
                    direction: l.last_msg_direction || 'in',
                    last_direction: l.last_msg_direction || 'in',
                    last_interaction: l.last_msg_at || l.qualificado_em,
                    unread_count: 0,
                });
            });
            // Última mensagem mais recente no topo — mesmo horário que aparece em
            // cada linha, pra lista bater com o que os olhos veem.
            filtered = [...filtered].sort((a, b) => {
                const ta = parseD1TimestampMs(a.last_timestamp || a.timestamp || a.last_interaction) || 0;
                const tb = parseD1TimestampMs(b.last_timestamp || b.timestamp || b.last_interaction) || 0;
                return tb - ta;
            });
        } else if (activeChatFilter === 'favorites') {
            filtered = filtered.filter(chat => isFavoriteChat(chat.phone));
        } else if (activeChatFilter === 'contacts') {
            filtered = filtered.filter(chat => !isGroupChat(chat));
        } else if (activeChatFilter === 'groups') {
            filtered = filtered.filter(chat => isGroupChat(chat));
        } else if (activeChatFilter === 'drafts') {
            filtered = filtered.filter(chat => !!getChatDraft(chat.phone, chat.biz));
        }
    }

    // Fixadas sempre no topo, dentro da ordenação por atividade recente que já vem da API.
    filtered = [...filtered].sort((a, b) => {
        const pinnedDiff = (isPinnedChat(b.phone, b.biz) ? 1 : 0) - (isPinnedChat(a.phone, a.biz) ? 1 : 0);
        return pinnedDiff;
    });

    window._lastFilteredChats = filtered;
    renderContactsList(filtered);
    updateInboxTabCounts(allChatsList);
}

// ==========================================
// APAGAR CONVERSA(S) DO WHATSAPP
// ==========================================
let chatSelectMode = false;
let selectedChatPhones = new Set(); // chatKey() de cada conversa marcada

function toggleChatSelectMode() {
    chatSelectMode = !chatSelectMode;
    selectedChatPhones.clear();
    ultimoChatClicado = null;

    const bar = document.getElementById('chat-selection-bar');
    if (bar) bar.style.display = chatSelectMode ? 'flex' : 'none';

    const toggleBtn = document.getElementById('chat-select-toggle-btn');
    if (toggleBtn) {
        toggleBtn.innerHTML = chatSelectMode
            ? '<i class="fa-solid fa-xmark"></i> Cancelar'
            : '<i class="fa-regular fa-square-check"></i> Selecionar';
    }

    updateChatSelectionBar();
    reapplyChatFilters();
}

let ultimoChatClicado = null;
function toggleChatSelection(phone, ev) { // phone = chatKey da conversa
    const visiveis = (window._lastFilteredChats || []).map(chatKeyDe);
    const de = ultimoChatClicado ? visiveis.indexOf(ultimoChatClicado) : -1;
    const ate = visiveis.indexOf(phone);
    if (ev && ev.shiftKey && de >= 0 && ate >= 0 && de !== ate) {
        // Shift+clique: o intervalo inteiro fica igual ao último clicado
        // (marcado, ou desmarcado se o último foi pra desmarcar).
        const marcar = selectedChatPhones.has(ultimoChatClicado);
        const [a, b] = de < ate ? [de, ate] : [ate, de];
        for (let i = a; i <= b; i++) {
            if (marcar) selectedChatPhones.add(visiveis[i]); else selectedChatPhones.delete(visiveis[i]);
        }
        try { window.getSelection().removeAllRanges(); } catch (e) {}
    } else if (selectedChatPhones.has(phone)) selectedChatPhones.delete(phone);
    else selectedChatPhones.add(phone);
    ultimoChatClicado = phone;
    updateChatSelectionBar();
    reapplyChatFilters();
}

function updateChatSelectionBar() {
    const n = selectedChatPhones.size;
    const visiveis = window._lastFilteredChats || [];
    const todas = visiveis.length > 0 && visiveis.every(c => selectedChatPhones.has(chatKeyDe(c)));

    const countEl = document.getElementById('chat-selection-count');
    if (countEl) countEl.textContent = n === 0 ? 'Selecionar todas' : `${n} selecionada${n > 1 ? 's' : ''}`;
    const check = document.querySelector('#chat-selection-bar .csb-check');
    if (check) check.dataset.state = n === 0 ? 'none' : (todas ? 'all' : 'some');
    const allBtn = document.getElementById('chat-select-all-btn');
    if (allBtn) allBtn.setAttribute('aria-pressed', String(todas));

    // Na aba "Arquivadas" a ação natural é tirar do arquivo.
    const arqLabel = document.getElementById('chat-selection-archive-label');
    if (arqLabel) arqLabel.textContent = activeChatFilter === 'archived' ? 'Desarquivar' : 'Arquivar';

    ['chat-selection-read-btn', 'chat-selection-archive-btn', 'chat-selection-ai-btn', 'chat-selection-delete-btn'].forEach(id => {
        const btn = document.getElementById(id);
        if (btn) btn.disabled = n === 0;
    });
}

// "Ligar IA" nas conversas selecionadas: devolve todas pra IA de uma vez.
async function ligarIaSelecionadas() {
    const phones = Array.from(selectedChatPhones);
    if (!phones.length) return;
    const lista = (typeof leads !== 'undefined' && Array.isArray(leads)) ? leads : [];
    const alvo = [], bizes = {};
    phones.forEach(key => {
        const { phone: p, biz } = chatKeyPartes(key);
        const canon = canonicalPhoneBR(p);
        const lead = lista.find(l => canonicalPhoneBR(l.telefone) === canon) || lista.find(l => isSamePhone(l.telefone, p));
        if (lead && !alvo.includes(lead)) { alvo.push(lead); bizes[lead.id] = biz; }
    });
    const semFicha = phones.length - alvo.length;
    if (!alvo.length) {
        showToast('Nenhuma das conversas selecionadas tem ficha no CRM — a IA só atende quem tem.', 'warning');
        return;
    }
    const n = alvo.length;
    let msg = `Ligar a IA em ${n} conversa${n > 1 ? 's' : ''}? Ela tira o atendente responsável e volta a responder.\n\nQuem está esperando resposta (mandou a última mensagem nas últimas 24h) recebe a resposta da IA aos poucos, nos próximos minutos.`;
    if (semFicha) msg += `\n\n${semFicha} conversa${semFicha > 1 ? 's' : ''} sem ficha no CRM fica${semFicha > 1 ? 'm' : ''} de fora.`;
    if (!await customConfirm(msg, 'Ligar IA')) return;

    const btn = document.getElementById('chat-selection-ai-btn');
    if (btn) btn.disabled = true;
    try {
        const res = await fetch('/api/leads/handoff-ai-lote', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ lead_ids: alvo.map(l => l.id), bizes })
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) throw new Error(json.error || 'falha');

        const travadas = new Set((json.travadas || []).map(t => t.id));
        alvo.forEach(lead => {
            if (!(json.atualizados || []).includes(lead.id)) return;
            lead.owner_id = null;
            if (!travadas.has(lead.id)) leadIaLocal(lead, true, bizes[lead.id]);
            lead.qualificado_em = null;
            if (!travadas.has(lead.id) && !['col-entrada', 'col-contatado', 'col-descoberta', 'col-orcado', 'col-negociando'].includes(lead.column_id || lead.column)) {
                lead.column_id = 'col-contatado'; lead.column = 'col-contatado';
            }
            if (typeof lead.tags === 'string') lead.tags = lead.tags.split(',').map(s => s.trim()).filter(t => t && t !== 'ia-qualificado').join(',');
        });
        toggleChatSelectMode();
        if (typeof renderBoard === 'function') renderBoard();
        if (window.currentActiveChat) {
            const ativo = lista.find(l => isSamePhone(l.telefone, window.currentActiveChat.phone));
            if (ativo && alvo.includes(ativo)) {
                if (typeof stopLeadLockRenewal === 'function') stopLeadLockRenewal();
                window.chatLockState = { leadId: ativo.id, locked: false, ownerId: null };
                applyChatLockUI(false, null);
                renderLeadInfoPanel(ativo, window.currentActiveChat.phone);
                renderChatActiveHeaderAiStatus(window.currentActiveChat.phone);
            }
        }
        let txt = `IA ligada em ${json.ligadas} conversa${json.ligadas > 1 ? 's' : ''}.`;
        if (json.vao_responder) txt += ` ${json.vao_responder} esperando resposta — a IA responde nos próximos minutos.`;
        if (travadas.size) txt += ` ${travadas.size} em Ganho/Perdido: a IA não atende lá até mover no funil.`;
        if (json.fila_parada) txt += ' A rotina de minuto está parada: a IA responde na próxima mensagem de cada um.';
        showToast(txt, travadas.size || json.fila_parada ? 'warning' : 'success');
    } catch (e) {
        if (btn) btn.disabled = false;
        showToast('Não foi possível ligar a IA nas conversas selecionadas.', 'danger');
    }
}

async function archiveSelectedConversations() {
    const phones = Array.from(selectedChatPhones);
    if (phones.length === 0) return;
    const arquivar = activeChatFilter !== 'archived';
    const keys = phones.map(k => { const c = chatKeyPartes(k); return chatSettingKey(c.phone, c.biz); });

    // Otimista: some da lista na hora; o servidor grava em seguida.
    keys.forEach(key => {
        if (!chatSettingsMap[key]) chatSettingsMap[key] = { phone: key, is_favorite: 0, is_pinned: 0, is_archived: 0, marked_unread: 0 };
        chatSettingsMap[key].is_archived = arquivar ? 1 : 0;
    });
    toggleChatSelectMode();
    if (typeof renderHotLeadsBadge === 'function') renderHotLeadsBadge();

    try {
        const res = await fetch('/api/chat-settings', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phones: keys, field: 'is_archived', value: arquivar ? 1 : 0 })
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'falha');
        if (typeof showToast === 'function') {
            showToast(`${phones.length} conversa${phones.length > 1 ? 's' : ''} ${arquivar ? 'arquivada' : 'desarquivada'}${phones.length > 1 ? 's' : ''}.`, 'success');
        }
    } catch (e) {
        // Desfaz o otimista pra tela não mentir.
        keys.forEach(key => { if (chatSettingsMap[key]) chatSettingsMap[key].is_archived = arquivar ? 0 : 1; });
        reapplyChatFilters();
        if (typeof renderHotLeadsBadge === 'function') renderHotLeadsBadge();
        if (typeof showToast === 'function') showToast('Não foi possível arquivar as conversas.', 'danger');
    }
}

// Volta a área principal de chat pro estado vazio (usado quando a conversa aberta é apagada,
// ou quando o atendente fecha a conversa manualmente com ESC). Não força a liberação da
// trava de atendimento — ela expira sozinha por inatividade, igual já acontece ao trocar de conversa.
function closeActiveChat() {
    stopLeadLockRenewal();
    applyChatLockUI(false);
    leaveChatPresence();
    chatOpenSeq++; // descarta respostas ainda em voo da conversa fechada
    window.currentActiveChat = null;
    window.activeChatMessages = null;
    window.chatOldestLoadedTs = null;
    window.chatHasMoreOlder = false;
    const empty = document.getElementById('chat-empty-state');
    const header = document.getElementById('chat-active-header');
    const messages = document.getElementById('chat-active-messages');
    const input = document.getElementById('chat-active-input');
    const leadPanel = document.getElementById('chat-lead-panel');
    if (empty) empty.style.display = 'flex';
    if (header) header.style.display = 'none';
    if (messages) messages.style.display = 'none';
    if (input) input.style.display = 'none';
    if (leadPanel) leadPanel.style.display = 'none';
    // mobile: volta pra lista de conversas
    document.getElementById('view-chat')?.classList.remove('chat-open', 'lead-open');
    if (window.chatPollingInterval) {
        clearInterval(window.chatPollingInterval);
        window.chatPollingInterval = null;
    }
    if (typeof allChatsList !== 'undefined' && Array.isArray(allChatsList) && typeof renderContactsList === 'function') {
        reapplyChatFilters();
    }
}

function limparQualificadoLocal(phones) {
    if (typeof leads === 'undefined' || !Array.isArray(leads)) return;
    leads.forEach(l => { if (l.telefone && phones.some(p => isSamePhone(p, l.telefone))) l.qualificado_em = null; });
    if (typeof renderHotLeadsBadge === 'function') renderHotLeadsBadge();
}

async function deleteConversation(phone, displayName, biz = '') {
    const num = biz && waNumerosConv.numeros[biz];
    if (!await customConfirm(`Apagar toda a conversa com ${displayName}${num ? ` no número ${num.rotulo}` : ''}? Essa ação não pode ser desfeita.`, 'Apagar Conversa')) return;
    try {
        const res = await fetch(`/api/whatsapp/chat/${encodeURIComponent(phone)}?biz=${encodeURIComponent(biz)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error((await res.json()).error || 'Erro ao apagar conversa');

        if (isConversaAberta(phone, biz)) closeActiveChat();
        limparQualificadoLocal([phone]);
        if (typeof showToast === 'function') showToast('Conversa apagada.', 'success');
        await loadChats();
    } catch (e) {
        if (typeof showToast === 'function') showToast(e.message, 'danger'); else alert(e.message);
    }
}

async function deleteSelectedConversations() {
    const phones = Array.from(selectedChatPhones);
    if (phones.length === 0) return;

    if (!await customConfirm(`Apagar ${phones.length} conversa(s) selecionada(s)? Essa ação não pode ser desfeita.`, 'Apagar Conversas')) return;

    try {
        const res = await fetch('/api/whatsapp/chats', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ conversas: phones.map(chatKeyPartes) })
        });
        if (!res.ok) throw new Error((await res.json()).error || 'Erro ao apagar conversas');

        if (window.currentActiveChat && phones.some(k => { const c = chatKeyPartes(k); return isConversaAberta(c.phone, c.biz); })) closeActiveChat();
        limparQualificadoLocal(phones.map(k => chatKeyPartes(k).phone));
        if (typeof showToast === 'function') showToast(`${phones.length} conversa(s) apagada(s).`, 'success');

        chatSelectMode = false;
        selectedChatPhones.clear();
        const bar = document.getElementById('chat-selection-bar');
        if (bar) bar.style.display = 'none';
        const toggleBtn = document.getElementById('chat-select-toggle-btn');
        if (toggleBtn) toggleBtn.innerHTML = '<i class="fa-regular fa-square-check"></i> Selecionar';

        await loadChats();
    } catch (e) {
        if (typeof showToast === 'function') showToast(e.message, 'danger'); else alert(e.message);
    }
}

function selectAllVisibleChats() {
    const visible = window._lastFilteredChats || [];
    const allSelected = visible.length > 0 && visible.every(c => selectedChatPhones.has(chatKeyDe(c)));
    if (allSelected) {
        // Já estavam todas selecionadas — clicar de novo desmarca todas (toggle).
        visible.forEach(c => selectedChatPhones.delete(chatKeyDe(c)));
    } else {
        visible.forEach(c => selectedChatPhones.add(chatKeyDe(c)));
    }
    updateChatSelectionBar();
    reapplyChatFilters();
}

async function markSelectedConversationsRead() {
    const phones = Array.from(selectedChatPhones);
    if (phones.length === 0) return;

    try {
        await Promise.all(phones.map(chatKeyPartes).map(({ phone, biz }) =>
            fetch('/api/whatsapp/mark-read', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ phone, biz })
            }).then(() => setChatSetting(phone, 'marked_unread', false, biz))
        ));

        if (typeof allChatsList !== 'undefined' && Array.isArray(allChatsList)) {
            phones.map(chatKeyPartes).forEach(({ phone, biz }) => {
                const found = allChatsList.find(c => isMesmaConversa(c, phone, biz));
                if (found) found.unread_count = 0;
            });
        }

        if (typeof showToast === 'function') showToast(`${phones.length} conversa(s) marcada(s) como lida(s).`, 'success');

        toggleChatSelectMode();
        reapplyChatFilters();
    } catch (e) {
        if (typeof showToast === 'function') showToast('Erro ao marcar como lidas.', 'danger'); else alert('Erro ao marcar como lidas.');
    }
}

// A lista desenha as conversas aos poucos: CHAT_LISTA_LOTE primeiro e mais um
// lote quando a rolagem chega perto do fim. Assim a barra de rolagem começa
// grande e vai diminuindo conforme a lista cresce (e a tela abre mais leve).
const CHAT_LISTA_LOTE = 40;
let chatListaLimite = CHAT_LISTA_LOTE;
let chatListaUltima = null;
let chatListaChaveFiltro = '';
function chatListaVigiarRolagem(container) {
    if (container.dataset.rolagemAosPoucos) return;
    container.dataset.rolagemAosPoucos = '1';
    container.addEventListener('scroll', () => {
        if (!chatListaUltima || chatListaLimite >= chatListaUltima.length) return;
        if (container.scrollTop + container.clientHeight < container.scrollHeight - 600) return;
        chatListaLimite += CHAT_LISTA_LOTE;
        renderContactsList(chatListaUltima);
    }, { passive: true });
}

function renderContactsList(chats) {
    const container = document.getElementById('chat-contacts-list');
    if (!container) return;
    chatListaVigiarRolagem(container);
    // Trocou de filtro, caixa ou busca: volta pro primeiro lote.
    const chaveFiltro = [waNumeroFiltro, typeof activeChatInbox !== 'undefined' ? activeChatInbox : '', typeof activeChatFilter !== 'undefined' ? activeChatFilter : '', (document.getElementById('chat-search-input') || {}).value || ''].join('|');
    if (chaveFiltro !== chatListaChaveFiltro) { chatListaChaveFiltro = chaveFiltro; chatListaLimite = CHAT_LISTA_LOTE; }

    if (!chats || chats.length === 0) {
        let msg = 'Nenhuma conversa encontrada.';
        if (activeChatInbox === 'humano') {
            const humanMsgs = {
                todos: 'Nenhuma conversa na fila de atendimento humano no momento.',
                awaiting: 'Nenhum cliente aguardando resposta humana. Tudo em dia! 🎉',
                quente: 'Nenhum lead qualificado pela IA esperando atendimento.',
                mine: 'Nenhum atendimento atribuído a você no momento.',
                unread: 'Nenhuma conversa não lida na fila humana.',
                favorites: 'Nenhum favorito ainda.',
                archived: 'Nenhuma conversa arquivada.'
            };
            msg = humanMsgs[activeChatFilter] || 'Nenhuma conversa na fila humana.';
        } else if (activeChatInbox === 'ia') {
            msg = 'Nenhum contato em atendimento pelo robô / IA no momento.';
        } else {
            const emptyMessages = {
                mine: 'Nenhum atendimento atribuído a você no momento.',
                unread: 'Nenhuma conversa não lida.',
                awaiting: 'Nenhuma conversa aguardando resposta do atendente.',
                quente: 'Nenhum lead quente esperando atendimento no momento.',
                favorites: 'Nenhum favorito ainda. Passe o mouse numa conversa e clique na estrela pra favoritar.',
                contacts: 'Nenhum contato encontrado.',
                groups: 'Sem conversas em grupo. A API do WhatsApp Business usada aqui não suporta grupos.',
                drafts: 'Nenhum rascunho salvo.',
                archived: 'Nenhuma conversa arquivada.'
            };
            msg = emptyMessages[activeChatFilter] || 'Nenhuma conversa encontrada.';
        }
        if (waNumeroFiltro && activeChatFilter === 'todos') msg = 'Nenhuma conversa deste número nesta aba.';
        container.innerHTML = `<div style="padding: 2.5rem 1.5rem; text-align: center; color: var(--text-muted); font-size: 0.9rem;">${msg}</div>`;
        return;
    }

    // Desduplicar: agrupar chats com o mesmo número canônico, mantendo o mais recente
    const seen = new Map();
    chats.forEach(chat => {
        const canon = canonicalPhoneBR(chat.phone);
        const key = chatKey(canon, chat.biz); // número da clínica diferente = conversa diferente
        if (!seen.has(key)) {
            seen.set(key, { ...chat, phone: canon || chat.phone });
        } else {
            // Mantém o que tiver last_interaction mais recente
            const existing = seen.get(key);
            const existingTs = existing.last_interaction || existing.timestamp || '';
            const newTs = chat.last_interaction || chat.timestamp || '';
            if (newTs > existingTs) {
                seen.set(key, { ...chat, phone: canon || chat.phone });
            } else {
                existing.unread_count = (Number(existing.unread_count) || 0) + (Number(chat.unread_count) || 0);
            }
        }
    });
    chats = Array.from(seen.values());
    chatListaUltima = chats;
    // A conversa aberta sempre entra no que é desenhado (o destaque não some).
    const idxAtiva = window.currentActiveChat ? chats.findIndex(c => c.phone === window.currentActiveChat.phone && (c.biz || '') === (window.currentActiveChat.biz || '')) : -1;
    if (idxAtiva >= chatListaLimite) chatListaLimite = Math.ceil((idxAtiva + 1) / CHAT_LISTA_LOTE) * CHAT_LISTA_LOTE;
    chats = chats.slice(0, chatListaLimite);

    let html = '';
    let lastDayKey = null;
    chats.forEach(chat => {
        // Divisor grosso quando a conversa muda de dia (a lista vem ordenada por
        // data em quase todos os filtros) — mesmo texto Hoje/Ontem/data do
        // divisor de dia dentro da conversa aberta.

        const isActive = !!(window.currentActiveChat && window.currentActiveChat.phone === chat.phone && (window.currentActiveChat.biz || '') === (chat.biz || ''));

        const timeString = formatChatTime(chat.last_interaction);
        // Colapsa qualquer espaço/quebra de linha em um só — sem isso, um nome
        // salvo com \n (ex.: "vittoria_\nvitoria") quebra o onclick="openChat('...')"
        // do card (quebra de linha dentro de string JS de aspas simples é sintaxe
        // inválida) e o clique pra abrir a conversa simplesmente não fazia nada.
        const displayName = (chat.nome || '').replace(/\s+/g, ' ').trim() || ('Contato ' + chat.phone);
        const preview = getMessagePreviewText(chat.message);
        const statusIcon = (chat.direction === 'out' && !String(chat.message || '').startsWith('[Reagiu com:')) ? renderStatusIcon(chat.status) + ' ' : '';

        // Buscar etiquetas associadas ao lead + trava de atendimento (evita atropelo entre atendentes)
        let leadTagsHTML = '';
        let lockBadgeHTML = '';
        let presenceBadgeHTML = '';
        let aiBadgeHTML = '';
        let stateBadgeHTML = '';

        const isIAHandling = isChatHandledByAI(chat);
        if (isIAHandling) {
            stateBadgeHTML = `<span class="chat-badge-state chat-badge-state--ai" title="Em atendimento automático pela IA"><i class="fa-solid fa-robot"></i> IA Ativa</span>`;
        }

        if (typeof leads !== 'undefined' && Array.isArray(leads)) {
            const phone = chat.phone;
            const lead = leads.find(l => isSamePhone(l.telefone, phone));
            if (lead) presenceBadgeHTML = chatPresenceBadgeHTML(lead.id);
            if (lead && isLeadQuente(lead)) {
                stateBadgeHTML = `<span class="chat-badge-state chat-badge-state--hot" title="Lead qualificado pela IA — pronto pra fechar"><i class="fa-solid fa-fire"></i> Qualificado IA</span>`;
            }
            const tagIds = (lead && lead.tags) ? parseLeadTags(lead.tags) : [];

            // "Aguardando Resposta" calculado na hora (não fica salvo em lugar
            // nenhum) — sempre que a última mensagem for do paciente e já
            // fizer mais de 5 minutos sem ninguém (humano ou IA) ter
            // respondido. Reaproveita a etiqueta padrão "aguardando" já
            // existente, e não duplica se ela já tiver sido aplicada manualmente.
            const lastMsgTs = parseD1TimestampMs(chat.last_timestamp || chat.timestamp || chat.last_interaction);
            const lastMsgDirection = chat.last_direction || chat.direction;
            const isAutoWaiting = lastMsgDirection === 'in' && lastMsgTs && (Date.now() - lastMsgTs) > 5 * 60 * 1000;
            const showWaitingBadge = isAutoWaiting && !isIAHandling && !(lead && isLeadQuente(lead));
            // Com o selo "Aguardando" na linha, a etiqueta de mesmo nome só repetiria a informação.
            const displayTagIds = showWaitingBadge
                ? tagIds.filter(t => t !== 'aguardando')
                : ((isAutoWaiting && !tagIds.includes('aguardando')) ? [...tagIds, 'aguardando'] : tagIds);

            if (showWaitingBadge) {
                stateBadgeHTML = esperaRespostaHTML(lastMsgTs);
            }

            const isBlockedTag = isBlockedChat(chat.phone);
            const blockedTagBadge = isBlockedTag
                ? `<span class="chat-chip chat-chip--bloqueado"><i class="fa-solid fa-ban"></i> Bloqueado (CRM)</span>`
                : '';

            // Selo de responsável FIXO — diferente do "🔒 em atendimento agora" (que
            // some depois de 5min parado), esse mostra sempre de quem é o lead, pra
            // parar de depender de olhar quem tá online naquele instante.
            const currentUser = (typeof loggedUser !== 'undefined' && loggedUser) ? loggedUser.username : null;
            let ownerBadgeHTML = '';
            if (lead && lead.owner_id) {
                const isMine = lead.owner_id === currentUser;
                const ownerName = getLockOwnerDisplayName(lead.owner_id);
                const ownerAvatarHTML = renderAvatarHTML(ownerName, (typeof avatarMap !== 'undefined' && avatarMap[lead.owner_id]) || null, null, 15);
                ownerBadgeHTML = `<span class="chat-owner${isMine ? ' is-mine' : ''}" title="Responsável: ${escapeHtml(ownerName)}">${ownerAvatarHTML}${escapeHtml(isMine ? 'Você' : ownerName)}</span>`;
            } else if (lead) {
                ownerBadgeHTML = `<span class="chat-owner is-none" title="Nenhum atendente responsável por esse lead ainda"><i class="fa-regular fa-circle-user"></i>Sem responsável</span>`;
            }

            const windowBadgeHTML = whatsappWindowBadgeHTML(chat.last_inbound_at);
            const numeroBadgeHTML = waNumeroBadgeHTML(chat);
            if (stateBadgeHTML || displayTagIds.length > 0 || isBlockedTag || ownerBadgeHTML || windowBadgeHTML || numeroBadgeHTML) {
                leadTagsHTML = `<div class="chat-row__tags">` +
                    numeroBadgeHTML +
                    stateBadgeHTML +
                    ownerBadgeHTML +
                    blockedTagBadge +
                    windowBadgeHTML +
                    displayTagIds.map(tId => getTagBadgeHTML(tId, true)).join('') +
                    `</div>`;
            }
            if (lead && lead.owner_id) {
                const isOtherOwner = lead.owner_id !== currentUser;
                const assignedAtMs = parseD1TimestampMs(lead.assigned_at);
                const isStale = !assignedAtMs || (Date.now() - assignedAtMs) > LEAD_LOCK_TIMEOUT_MS;
                if (isOtherOwner && !isStale) {
                    const ownerName = getLockOwnerDisplayName(lead.owner_id);
                    lockBadgeHTML = `<span class="chat-lock" title="Em atendimento por ${escapeHtml(ownerName)} agora"><i class="fa-solid fa-lock"></i>ativo agora</span>`;
                }
            }
        }
        if (!leadTagsHTML && stateBadgeHTML) {
            leadTagsHTML = `<div class="chat-row__tags">${stateBadgeHTML}</div>`;
        }

        const avatarHTML = renderAvatarHTML(displayName, fotoPerfilUrl(chat.phone), null, 49);

        const unreadCount = Number(chat.unread_count || 0);
        const markedUnread = isMarkedUnreadChat(chat.phone, chat.biz);
        const hasUnread = unreadCount > 0 || markedUnread;
        const unreadBadgeHTML = unreadCount > 0
            ? `<span class="chat-row__unread" title="${unreadCount} mensagem(ns) não lida(s)">${unreadCount > 999 ? '999+' : unreadCount}</span>`
            : (markedUnread ? `<span class="chat-row__unread-dot" title="Marcada como não lida"></span>` : '');

        const pinnedHTML = isPinnedChat(chat.phone, chat.biz)
            ? `<i class="fa-solid fa-thumbtack chat-row__pin" title="Conversa fixada"></i>`
            : '';

        const isSelected = chatSelectMode && selectedChatPhones.has(chatKeyDe(chat));
        const rowClickHandler = chatSelectMode
            ? `toggleChatSelection('${chatKeyDe(chat)}', event)`
            : `openChat('${chat.phone}', '${displayName.replace(/'/g, "\\'")}', false, '${chat.biz || ''}')`;
        const checkboxHTML = chatSelectMode
            ? `<i class="fa-solid ${isSelected ? 'fa-circle-check' : 'fa-circle'}" style="font-size: 1.2rem; color: ${isSelected ? 'var(--accent-primary)' : 'var(--text-muted)'}; flex-shrink: 0;"></i>`
            : '';

        const isFav = isFavoriteChat(chat.phone);
        const favStarHTML = isFav
            ? `<i class="fa-solid fa-star" title="Favorito" style="font-size: 0.68rem; color: var(--accent-warning); flex-shrink: 0;"></i>`
            : '';
            
        const isBlocked = isBlockedChat(chat.phone);
        const blockedHTML = isBlocked
            ? `<i class="fa-solid fa-ban" title="Bloqueado pelo CRM" style="font-size: 0.75rem; color: var(--accent-danger); flex-shrink: 0;"></i>`
            : '';
        // Botão único (seta pra baixo) que aparece no hover e abre o menu de opções — estilo WhatsApp
        const menuBtnHTML = !chatSelectMode
            ? `<button type="button" onclick="event.stopPropagation(); showChatContextMenu(event, '${chat.phone}', '${displayName.replace(/'/g, "\\'")}', '${chat.biz || ''}')" title="Opções da conversa" class="chat-row-menu-btn"><i class="fa-solid fa-chevron-down"></i></button>`
            : '';

        const draftText = getChatDraft(chat.phone, chat.biz);
        const previewLineHTML = draftText
            ? `<span class="chat-row__draft">Rascunho:</span><span>${escapeHtml(draftText)}</span>`
            : `${statusIcon}<span>${preview}</span>`;

        const rowClasses = ['chat-row'];
        if (isActive) rowClasses.push('is-active');
        if (isSelected) rowClasses.push('is-selected');
        if (hasUnread) rowClasses.push('has-unread');
        if (isArchivedChat(chat.phone, chat.biz)) rowClasses.push('is-archived');

        html += `
            <div class="${rowClasses.join(' ')}" title="+${chat.phone}" oncontextmenu="showChatContextMenu(event, '${chat.phone}', '${displayName.replace(/'/g, "\\'")}', '${chat.biz || ''}')" onclick="${rowClickHandler}">
                ${checkboxHTML}
                ${avatarHTML}
                <div class="chat-row__body">
                    <div class="chat-row__top">
                        <span class="chat-row__name">
                            ${favStarHTML}
                            <strong>${displayName}</strong>
                            ${aiBadgeHTML}
                            ${lockBadgeHTML}
                            ${presenceBadgeHTML}
                        </span>
                        <span class="chat-row__meta">
                            <span class="chat-row__time">${timeString}</span>
                            ${menuBtnHTML}
                        </span>
                    </div>
                    <div class="chat-row__line">
                        <div class="chat-row__preview">
                            ${previewLineHTML}
                        </div>
                        <span class="chat-row__side">${pinnedHTML}${unreadBadgeHTML}</span>
                    </div>
                    ${leadTagsHTML}
                </div>
            </div>
        `;
    });
    container.innerHTML = html;

    // Atualiza badge de mensagens nao lidas na aba Chat WhatsApp
    const totalUnread = (chats || []).reduce(function(sum, c) { return sum + Number(c.unread_count || 0); }, 0);
    const badge = document.getElementById('chat-unread-badge');
    if (badge) {
        if (totalUnread > 0) {
            badge.style.display = 'inline-block';
            badge.innerText = totalUnread > 999 ? '999+' : String(totalUnread);
        } else {
            badge.style.display = 'none';
        }
    }
}

let lastSeenMaxMsgId = null;
let hasInitializedChatCheck = false;

// Contexto único e reaproveitado: criar um AudioContext novo a cada som (como
// era antes) sempre nasce "suspended" pela política de autoplay do navegador —
// só toca de verdade depois de um gesto do usuário na página. Como o som agora
// também dispara em segundo plano (evento SSE de mensagem nova, sem clique
// nenhum no momento), criar um novo a cada vez deixava a notificação muda sem
// erro nenhum. Um único contexto, destravado no primeiro clique/toque/tecla da
// sessão, continua tocando depois mesmo quando chamado sem gesto.
let _notificationAudioCtx = null;
function getNotificationAudioContext() {
    if (_notificationAudioCtx) return _notificationAudioCtx;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return null;
    _notificationAudioCtx = new AudioContext();
    const unlock = () => { _notificationAudioCtx.resume().catch(() => {}); };
    ['click', 'keydown', 'touchstart'].forEach(evt => {
        document.addEventListener(evt, unlock, { once: true, passive: true });
    });
    return _notificationAudioCtx;
}

// Mídia ".bin" que não abriu como foto: troca pelo link do arquivo.
function waMidiaBinFallback(img) {
    const box = img && img.parentElement;
    if (!box) return;
    const a = document.createElement("a");
    a.className = "wa-bin-link";
    a.href = img.getAttribute("src");
    a.target = "_blank";
    a.rel = "noopener";
    a.innerHTML = "<i class=\"fa-solid fa-paperclip\"></i> ";
    a.appendChild(document.createTextNode(img.dataset.nome || "Arquivo"));
    box.replaceWith(a);
}

// ==========================================
// SOM DAS NOTIFICAÇÕES — cada atendente escolhe o seu (fica salvo neste computador)
// ==========================================
// Todos os toques são sintetizados (Web Audio), sem arquivo pra baixar.
const NOTIF_SONS = [
    { id: 'padrao',   nome: 'Padrão',      desc: 'Dois toques subindo' },
    { id: 'gota',     nome: 'Gota',        desc: 'Curto, como uma gota' },
    { id: 'pop',      nome: 'Pop',         desc: 'Estalo rápido e discreto' },
    { id: 'sino',     nome: 'Sino',        desc: 'Badalada que ressoa' },
    { id: 'duplo',    nome: 'Toque duplo', desc: 'Dois bipes iguais' },
    { id: 'harpa',    nome: 'Harpa',       desc: 'Três notas em sequência' },
    { id: 'suave',    nome: 'Suave',       desc: 'Grave e baixinho' },
    { id: 'alerta',   nome: 'Alerta',      desc: 'Mais forte, difícil de perder' },
    { id: 'nenhum',   nome: 'Sem som',     desc: 'Só o aviso na tela' },
];
const NOTIF_SOM_KEY = 'crm_notif_som';

function notifSomConfig() {
    try {
        const c = JSON.parse(localStorage.getItem(NOTIF_SOM_KEY) || 'null');
        if (c && NOTIF_SONS.some(s => s.id === c.id)) return { id: c.id, volume: Math.min(100, Math.max(0, Number(c.volume) || 0)) };
    } catch (e) {}
    return { id: 'padrao', volume: 70 };
}

// Um tom com ataque curto e queda exponencial. f2 = frequência final (glissando).
function notifTom(ctx, out, { f, f2 = null, t = 0, dur = 0.3, tipo = 'sine', pico = 0.2 }) {
    const t0 = ctx.currentTime + t;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = tipo;
    o.frequency.setValueAtTime(f, t0);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + dur * 0.8);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(pico, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(out);
    o.start(t0); o.stop(t0 + dur + 0.02);
}

function notifTocarSom(id, volume) {
    if (id === 'nenhum') return;
    const ctx = getNotificationAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const out = ctx.createGain();
    out.gain.value = Math.pow((volume ?? 70) / 100, 1.6) * 1.6; // curva perceptiva; 70% ≈ volume antigo
    out.connect(ctx.destination);
    const T = (o) => notifTom(ctx, out, o);
    switch (id) {
        case 'gota':
            T({ f: 1400, f2: 520, dur: 0.18, pico: 0.28 });
            break;
        case 'pop':
            T({ f: 900, f2: 300, dur: 0.07, tipo: 'triangle', pico: 0.35 });
            break;
        case 'sino':
            T({ f: 1046.5, dur: 1.4, pico: 0.16 });
            T({ f: 2093, dur: 0.9, pico: 0.06 });
            T({ f: 2637, dur: 0.6, pico: 0.035 });
            break;
        case 'duplo':
            T({ f: 1318.5, dur: 0.09, tipo: 'triangle', pico: 0.22 });
            T({ f: 1318.5, t: 0.14, dur: 0.09, tipo: 'triangle', pico: 0.22 });
            break;
        case 'harpa':
            [523.25, 659.25, 783.99].forEach((f, i) => T({ f, t: i * 0.09, dur: 0.6, tipo: 'triangle', pico: 0.17 }));
            break;
        case 'suave':
            T({ f: 392, dur: 0.7, pico: 0.22 });
            T({ f: 523.25, t: 0.16, dur: 0.8, pico: 0.16 });
            break;
        case 'alerta':
            [0, 0.16, 0.32].forEach(t => T({ f: 987.77, t, dur: 0.12, tipo: 'square', pico: 0.09 }));
            break;
        default: // padrao: os dois toques de sempre (E5 → A5)
            T({ f: 659.25, dur: 0.25, pico: 0.18 });
            T({ f: 880, t: 0.12, dur: 0.38, pico: 0.22 });
    }
}

function playNotificationSound() {
    try { const c = notifSomConfig(); notifTocarSom(c.id, c.volume); } catch (e) {}
}

let _notifSomRascunho = null;
function abrirSomNotificacoes() {
    if (typeof closeUserMenu === 'function') closeUserMenu();
    _notifSomRascunho = notifSomConfig();
    const lista = document.getElementById('nsom-lista');
    lista.innerHTML = NOTIF_SONS.map(s => `
        <label class="nsom-opcao" data-id="${s.id}">
            <input type="radio" name="nsom" value="${s.id}" ${s.id === _notifSomRascunho.id ? 'checked' : ''} onchange="nsomEscolher('${s.id}')">
            <span class="nsom-texto"><strong>${s.nome}</strong><small>${s.desc}</small></span>
            ${s.id === 'nenhum' ? '' : `<button type="button" class="nsom-ouvir" title="Ouvir ${s.nome}" aria-label="Ouvir ${s.nome}" onclick="event.preventDefault(); nsomOuvir('${s.id}')"><i class="fa-solid fa-play"></i></button>`}
        </label>`).join('');
    const vol = document.getElementById('nsom-volume');
    vol.value = _notifSomRascunho.volume;
    nsomAtualizarVolume();
    document.getElementById('modalSomNotif').classList.add('active');
}
function nsomOuvir(id) { notifTocarSom(id, _notifSomRascunho ? _notifSomRascunho.volume : 70); }
function nsomEscolher(id) { _notifSomRascunho.id = id; nsomOuvir(id); nsomAtualizarVolume(); }
function nsomAtualizarVolume() {
    const vol = document.getElementById('nsom-volume');
    _notifSomRascunho.volume = Number(vol.value);
    document.getElementById('nsom-volume-valor').textContent = vol.value + '%';
    vol.disabled = _notifSomRascunho.id === 'nenhum';
}
function nsomFechar() { document.getElementById('modalSomNotif').classList.remove('active'); }
function nsomSalvar() {
    try { localStorage.setItem(NOTIF_SOM_KEY, JSON.stringify(_notifSomRascunho)); } catch (e) {}
    nsomFechar();
    if (typeof showToast === 'function') showToast('Som das notificações salvo.', 'success');
}

function showChatNotificationDot() {
    // Legado — o badge agora é atualizado automaticamente pelo renderContactsList
    // Mantido para não quebrar chamadas existentes
}

function hideChatNotificationDot() {
    // Legado — o badge agora é atualizado automaticamente pelo renderContactsList
    // Mantido para não quebrar chamadas existentes
}

// Remendo LOCAL da lista de conversas quando chega uma mensagem por SSE — sem
// refazer a consulta cara `/api/whatsapp/chats`. Move a conversa pro topo,
// atualiza a prévia e incrementa não-lidas; se for um número novo, cria a linha.
// A reconciliação com o servidor acontece no poll de 90s (que bate no cache).
function patchChatListFromSSE({ phone, preview, ts, leadId, biz = '', dir = 'in' }) {
    if (!phone || !Array.isArray(allChatsList)) return;
    const isOpen = isConversaAberta(phone, biz);
    const entrou = dir !== 'out'; // 'out' = a equipe respondeu pelo celular
    let nome = null;
    if (leadId && typeof leads !== 'undefined' && Array.isArray(leads)) {
        const l = leads.find(x => x.id === leadId) || leads.find(x => isSamePhone(x.telefone, phone));
        if (l && l.nome) nome = l.nome;
    }
    const idx = allChatsList.findIndex(c => isMesmaConversa(c, phone, biz));
    let entry;
    if (idx >= 0) {
        entry = allChatsList.splice(idx, 1)[0];
        entry.message = preview != null ? preview : entry.message;
        entry.direction = entry.last_direction = entrou ? 'in' : 'out';
        entry.last_interaction = ts || entry.last_interaction;
        entry.last_timestamp = ts || entry.last_timestamp;
        if (entrou) entry.last_inbound_at = ts || entry.last_inbound_at;
        if (!isOpen && entrou) entry.unread_count = Number(entry.unread_count || 0) + 1;
        if (nome) entry.nome = nome;
    } else {
        entry = { phone, biz, message: preview || '', direction: entrou ? 'in' : 'out', last_direction: entrou ? 'in' : 'out',
                  last_interaction: ts || '', last_timestamp: ts || '', last_inbound_at: entrou ? ts || '' : '', status: entrou ? 'received' : 'sent',
                  unread_count: isOpen || !entrou ? 0 : 1, nome: nome || undefined };
    }
    allChatsList.unshift(entry);
    hasLoadedChatsOnce = true;
    // Sincroniza a "assinatura da última mensagem vista" pra o loadChats do poll
    // de 90s não tocar o som de novo pra esta mesma mensagem (o SSE já tocou).
    try { lastSeenMaxMsgId = (ts || '') + '_' + (preview != null ? preview : ''); hasInitializedChatCheck = true; } catch (e) {}
    if (typeof reapplyChatFilters === 'function') reapplyChatFilters();
}
if (typeof window !== 'undefined') window.patchChatListFromSSE = patchChatListFromSSE;

// A conversa aberta é lida direto do banco (a cada 6s); a lateral vem do cache
// e pode estar atrás. Se a aberta tem mensagem mais nova, corrige a linha dela.
function syncSidebarWithOpenChat(phone, lastMsg) {
    const biz = (window.currentActiveChat && window.currentActiveChat.biz) || '';
    if (!lastMsg || !Array.isArray(allChatsList) || !hasLoadedChatsOnce) return;
    const ts = String(lastMsg.timestamp || '');
    if (!ts) return;
    const idx = allChatsList.findIndex(c => isMesmaConversa(c, phone, biz));
    const atual = idx >= 0 ? allChatsList[idx] : null;
    if (atual && String(atual.last_interaction || atual.timestamp || '') >= ts) return;
    const entry = atual ? allChatsList.splice(idx, 1)[0] : { phone, biz };
    entry.message = lastMsg.message;
    entry.direction = lastMsg.direction;
    entry.last_direction = lastMsg.direction;
    entry.status = lastMsg.status;
    entry.last_interaction = ts;
    entry.last_timestamp = ts;
    if (lastMsg.direction === 'in') entry.last_inbound_at = ts;
    entry.unread_count = 0; // está aberta na tela
    allChatsList.unshift(entry);
    injectLeadNamesIntoChats([entry]);
    reapplyChatFilters();
}

// Versão da lista que este navegador já tem — o poll manda ela e o servidor
// responde "unchanged" (sem baixar a lista) quando nada mudou.
let lastChatsRev = null;

async function loadChats(silent = false) {
    waCarregarNumerosConversas();
    if (!silent)document.getElementById('chat-contacts-list').innerHTML = '<div style="padding: 2rem; text-align: center; color: var(--text-muted);"><span class="amicro-loader"><span></span><span></span><span></span></span> Carregando conversas...</div>';

    try {
        const url = (silent && hasLoadedChatsOnce && lastChatsRev) ? `/api/whatsapp/chats?rev=${encodeURIComponent(lastChatsRev)}` : '/api/whatsapp/chats';
        const res = await fetch(url);
        const json = await res.json();
        if (json.success && json.unchanged) return;

        if (json.success) {
            lastChatsRev = json.rev || null;
            const newChats = json.data || [];
            
            // Injeta o nome do lead se existir no Kanban (e de novo quando os leads
            // chegarem, se chegarem depois — ver syncChatNamesFromLeads).
            injectLeadNamesIntoChats(newChats);
            
            // Notificação Sonora e Bolinha Verde ao receber nova mensagem
            if (newChats.length > 0) {
                let currentMaxMsgId = newChats[0].last_interaction + '_' + newChats[0].message;
                
                if (!hasInitializedChatCheck) {
                    lastSeenMaxMsgId = currentMaxMsgId;
                    hasInitializedChatCheck = true;
                } else if (currentMaxMsgId && currentMaxMsgId !== lastSeenMaxMsgId) {
                    const topChat = newChats[0];
                    if (topChat && (topChat.direction === 'in' || topChat.last_direction === 'in')) {
                        playNotificationSound();
                        showChatNotificationDot();
                    }
                    lastSeenMaxMsgId = currentMaxMsgId;
                }
            }

            allChatsList = newChats;
            hasLoadedChatsOnce = true;
            // Conversa nova pode ser de outro número: atualiza as etiquetas.
            if (Object.keys(waNumerosConv.numeros).length > 1) waCarregarNumerosConversas(Date.now() - waNumerosConv.carregadoEm > 15000);
            reapplyChatFilters();
            // Os cards do Kanban mostram "esperando resposta" e a última mensagem,
            // que vêm desta lista: com o Kanban na tela, redesenha (agrupado, pra
            // vários polls seguidos não redesenharem várias vezes).
            const kb = document.getElementById('kanban-board');
            if (kb && kb.offsetParent !== null && typeof renderBoard === 'function') {
                clearTimeout(window._kanbanChatsRedraw);
                window._kanbanChatsRedraw = setTimeout(() => {
                    if (!document.body.classList.contains('kanban-dragging-body')) renderBoard();
                }, 400);
            }
            // Lista mudou = chegou/saiu mensagem: puxa as notificações agora, sem
            // esperar o poll de 60s delas (a de "lead respondeu" nasce junto).
            if (silent && typeof fetchNotifications === 'function') fetchNotifications();
        }
    } catch(e) {
        if(!silent) document.getElementById('chat-contacts-list').innerHTML = '<div style="padding: 2rem; text-align: center; color: var(--accent-danger);">Erro ao carregar conversas.</div>';
    }
}

function currentChatLead() {
    const chat = window.currentActiveChat;
    if (!chat || typeof leads === 'undefined' || !Array.isArray(leads)) return null;
    return leads.find(l => isSamePhone(l.telefone, chat.phone)) || null;
}

// Nome/cor/ícone vêm do funil do lead (app.js), igual ao board — etapa
// renomeada ou personalizada aparece certa aqui também.
function updateChatStageUI(columnId) {
    const labelEl = document.getElementById('chat-stage-label');
    const badgeEl = document.getElementById('chat-current-stage-badge');
    const lead = currentChatLead();
    const meta = getStageMeta(columnId || 'col-entrada', leadPipelineId(lead));

    if (labelEl) labelEl.innerHTML = `<i class="${meta.icone}"></i> ${escapeHtml(meta.nome)}`;
    if (badgeEl) {
        // Cor do estágio misturada com a cor do texto do tema: amarelo, verde-claro
        // etc. ficam legíveis no tema claro (escurece) e no escuro (clareia).
        badgeEl.style.color = `color-mix(in srgb, ${meta.cor} 40%, var(--text-main))`;
        badgeEl.style.background = `color-mix(in srgb, ${meta.cor} 14%, transparent)`;
        badgeEl.style.borderColor = `color-mix(in srgb, ${meta.cor} 40%, transparent)`;
    }
}

function renderStageMenuOptions() {
    const popup = document.getElementById('stage-menu-popup');
    if (!popup) return;
    const lead = currentChatLead();
    const stages = getPipeline(leadPipelineId(lead)).stages;
    popup.innerHTML = stages.map(s => `
        <div onclick="selectStageOption('${s.id}')" class="stage-menu-item" role="button" tabindex="0">
            <i class="${s.icone}" style="color: ${s.cor};"></i> ${escapeHtml(s.nome)}
        </div>`).join('');
}

function toggleStageMenu(e) {
    if (e) e.stopPropagation();
    const popup = document.getElementById('stage-menu-popup');
    if (!popup) return;
    const abrir = popup.style.display !== 'block';
    if (abrir) renderStageMenuOptions();
    popup.style.display = abrir ? 'block' : 'none';
}

function selectStageOption(columnId) {
    const popup = document.getElementById('stage-menu-popup');
    if (popup) popup.style.display = 'none';
    if (typeof changeLeadStatusFromChat === 'function') {
        changeLeadStatusFromChat(columnId);
    }
    updateChatStageUI(columnId);
}

const DEFAULT_TAGS = [
    { id: 'urgente', label: '🔥 Urgente', bg: 'rgba(239, 68, 68, 0.15)', color: '#f87171', border: '#ef4444' },
    { id: 'vip', label: '⭐ VIP', bg: 'rgba(236, 72, 153, 0.15)', color: '#f472b6', border: '#ec4899' },
    { id: 'aguardando', label: '⏳ Aguardando Resposta', bg: 'rgba(59, 130, 246, 0.15)', color: '#60a5fa', border: '#3b82f6' },
    { id: 'interessado', label: '💉 Interesse em Procedimento', bg: 'rgba(45, 212, 191, 0.15)', color: '#5eead4', border: '#2dd4bf' },
    { id: 'orcamento', label: '📄 Orçamento Enviado', bg: 'rgba(16, 185, 129, 0.15)', color: '#34d399', border: '#10b981' },
    { id: 'retorno', label: '🔄 Retorno', bg: 'rgba(249, 115, 22, 0.15)', color: '#fb923c', border: '#f97316' }
];

// As etiquetas ficam salvas no banco (não mais no localStorage) pra serem as
// mesmas pra todos os atendentes — antes, uma etiqueta criada num navegador
// simplesmente não existia pros outros, e o badge sumia silenciosamente
// (getTagBadgeHTML não encontrava o id e retornava vazio).
let cachedAvailableTags = null;

async function loadAvailableTags() {
    try {
        const res = await fetch('/api/settings/whatsapp-tags');
        const json = await res.json();
        cachedAvailableTags = (Array.isArray(json.tags) && json.tags.length > 0) ? json.tags : DEFAULT_TAGS;
    } catch (e) {
        cachedAvailableTags = DEFAULT_TAGS;
    }
    return cachedAvailableTags;
}

function getAvailableTags() {
    return cachedAvailableTags || DEFAULT_TAGS;
}

async function saveAvailableTags(tags) {
    cachedAvailableTags = tags; // otimista: UI atualiza na hora, sem esperar o servidor
    try {
        await fetch('/api/settings/whatsapp-tags', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tags })
        });
    } catch (e) {
        console.error('Erro ao salvar etiquetas no servidor:', e);
    }
}

function parseLeadTags(rawTags) {
    if (!rawTags) return [];
    if (Array.isArray(rawTags)) return rawTags;
    if (typeof rawTags === 'string') {
        return rawTags.split(',').map(t => t.trim()).filter(Boolean);
    }
    return [];
}

function getTagBadgeHTML(tagId, compact = false) {
    const tags = getAvailableTags();
    const found = tags.find(t => t.id === tagId);
    if (!found) return '';
    const fs = compact ? '0.66rem' : '0.72rem';
    const pad = compact ? '0.1rem 0.5rem 0.1rem 0.95rem' : '0.22rem 0.6rem 0.22rem 1.15rem';
    const dotLeft = compact ? '6px' : '7px';
    const notch = compact ? '11px' : '14px';
    return `<span style="position: relative; font-size: ${fs}; font-weight: 600; line-height: 1.4; padding: ${pad}; background: ${found.color}; color: #0a0a0a; clip-path: polygon(${notch} 0, calc(100% - 3px) 0, 100% 3px, 100% calc(100% - 3px), calc(100% - 3px) 100%, ${notch} 100%, 0 50%); display: inline-flex; align-items: center;">
        <span style="position: absolute; left: ${dotLeft}; top: 50%; transform: translateY(-50%); width: 4px; height: 4px; border-radius: 50%; background: rgba(0,0,0,0.55);"></span>
        ${found.label}
    </span>`;
}

function renderChatTagsUI(lead) {
    const container = document.getElementById('chat-active-tags-list');
    if (!container) return;

    const leadTags = parseLeadTags(lead ? lead.tags : '');
    if (leadTags.length === 0) {
        container.innerHTML = '';
        return;
    }

    container.innerHTML = leadTags.map(tagId => getTagBadgeHTML(tagId)).join('');
}

function formatPhoneDisplay(phone) {
    if (!phone) return '-';
    let digits = String(phone).replace(/\D/g, '');
    let ddi = '';
    if (digits.length > 11 && digits.startsWith('55')) {
        ddi = '+55 ';
        digits = digits.substring(2);
    }
    if (digits.length === 11) return `${ddi}(${digits.substring(0,2)}) ${digits.substring(2,7)}-${digits.substring(7,11)}`;
    if (digits.length === 10) return `${ddi}(${digits.substring(0,2)}) ${digits.substring(2,6)}-${digits.substring(6,10)}`;
    return ddi + digits;
}

function splitAdBlockFromNotes(notas) {
    if (!notas) return { adBlock: '', rest: '' };
    const idx = notas.indexOf('[Lead de Anúncio Meta]');
    if (idx === -1) return { adBlock: '', rest: notas };
    const afterIdx = notas.indexOf('\n\n', idx);
    if (afterIdx === -1) return { adBlock: notas.substring(idx).trim(), rest: notas.substring(0, idx).trim() };
    const adBlock = notas.substring(idx, afterIdx).trim();
    const rest = (notas.substring(0, idx) + notas.substring(afterIdx + 2)).trim();
    return { adBlock, rest };
}

async function saveLeadNotesFromChat(leadId) {
    const textarea = document.getElementById('chat-lead-notes-textarea');
    const btn = document.getElementById('chat-lead-notes-save-btn');
    if (!textarea || typeof leads === 'undefined') return;

    const lead = leads.find(l => l.id === leadId);
    if (!lead) return;

    const { adBlock } = splitAdBlockFromNotes(lead.notas);
    const newRest = textarea.value.trim();
    const notasAntes = lead.notas;
    const notasNovas = adBlock ? `${adBlock}\n\n${newRest}` : newRest;

    const oldLabel = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="amicro-loader"><span></span><span></span><span></span></span> Salvando'; }

    try {
        const res = await fetch(`/api/leads/${leadId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ notas: notasNovas })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        lead.notas = notasNovas;
        leadPanelNotesDirty = false;
        textarea.defaultValue = newRest; // vira o novo "original" pro Cancelar

        // Atualiza o resumo no card recolhido e fecha o bloco de notas
        const badge = document.getElementById('lead-notes-badge');
        if (badge) {
            const hasNotes = !!newRest;
            badge.classList.toggle('is-empty', !hasNotes);
            badge.innerHTML = `
                <i class="${hasNotes ? 'fa-regular fa-note-sticky' : 'fa-solid fa-plus'}" aria-hidden="true"></i>
                <span class="lp-note-text">${hasNotes ? escapeHtml(newRest.split('\n')[0].slice(0, 80)) + (newRest.length > 80 ? '…' : '') : 'Adicionar uma nota interna'}</span>
                ${hasNotes ? '<span class="lp-note-edit">Editar</span>' : ''}`;
        }
        toggleLeadNotesExpanded();
        if (typeof showToast === 'function') showToast('Nota salva.');
    } catch (e) {
        console.error('Erro ao salvar notas do lead', e);
        lead.notas = notasAntes;
        if (typeof showToast === 'function') showToast('Não foi possível salvar a nota. Tente de novo.', 'danger');
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = oldLabel; }
    }
}

async function toggleLeadCampaignOptOut(leadId, currentlyOptedOut) {
    const newValue = !currentlyOptedOut;
    try {
        await fetch(`/api/leads/${leadId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ campaign_opt_out: newValue })
        });
        if (typeof leads !== 'undefined') {
            const lead = leads.find(l => l.id === leadId);
            if (lead) lead.campaign_opt_out = newValue ? 1 : 0;
        }
        if (typeof showToast === 'function') {
            showToast(newValue ? 'Lead não vai mais receber campanhas.' : 'Lead voltou a receber campanhas.', 'success');
        }
        if (window.currentActiveChat && typeof leads !== 'undefined') {
            const currentLead = leads.find(l => l.id === leadId);
            renderLeadInfoPanel(currentLead, window.currentActiveChat.phone);
        }
    } catch (e) {
        console.error('Erro ao atualizar opt-out de campanha:', e);
        if (typeof showToast === 'function') showToast('Não foi possível salvar essa preferência.', 'danger'); else alert('Não foi possível salvar essa preferência.');
    }
}

function toggleLeadNotesExpanded() {
    const badge = document.getElementById('lead-notes-badge');
    const expanded = document.getElementById('lead-notes-expanded');
    if (!badge || !expanded) return;

    const isOpening = expanded.style.display !== 'block';
    expanded.style.display = isOpening ? 'block' : 'none';
    badge.style.display = isOpening ? 'none' : 'flex';

    const textarea = document.getElementById('chat-lead-notes-textarea');
    if (isOpening) {
        if (textarea) {
            autoGrowLeadNotes(textarea);
            textarea.focus();
            const len = textarea.value.length;
            textarea.setSelectionRange(len, len); // cursor no fim, pra continuar a nota
        }
    } else {
        // Fechar sem salvar (Cancelar/Esc) descarta o que foi digitado.
        if (textarea) textarea.value = textarea.defaultValue;
        leadPanelNotesDirty = false;
        badge.focus();
    }
}

// Campo de nota cresce com o texto (até o limite do CSS) em vez de rolar numa caixa pequena.
function autoGrowLeadNotes(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = `${textarea.scrollHeight + 2}px`;
}

// Ctrl/Cmd + Enter salva; Esc cancela (sem fechar a conversa, que também usa Esc).
function leadNotesKeydown(e, leadId) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        saveLeadNotesFromChat(leadId);
    } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        toggleLeadNotesExpanded();
    }
}

// Evita que o polling (a cada 5s) reescreva o painel do lead enquanto o
// atendente está digitando nas Notas Internas — sem isso, o texto digitado
// some no meio da digitação assim que uma atualização silenciosa chega.
let leadPanelNotesDirty = false;

function isLeadPanelOpen() {
    try { return localStorage.getItem('leadPanelOpen') === '1'; } catch (e) { return false; }
}

// Desktop: a ficha do lead fica oculta por padrão e só aparece quando o
// atendente pede (Ferramentas > Mostrar ficha, ou o chevron do painel).
function applyLeadPanelCollapsed() {
    const panel = document.getElementById('chat-lead-panel');
    if (!panel) return;
    const open = isLeadPanelOpen();
    panel.classList.toggle('lp-hidden', !open);
    const btn = panel.querySelector('.chat-lead-collapse');
    if (btn) btn.title = 'Fechar';
    const hdrBtn = document.getElementById('btn-chat-ficha');
    if (hdrBtn) {
        hdrBtn.classList.toggle('is-on', open);
        hdrBtn.title = open ? 'Ocultar a ficha do lead' : 'Mostrar a ficha do lead';
    }
}

function toggleLeadPanelCollapse() {
    const open = isLeadPanelOpen();
    try { localStorage.setItem('leadPanelOpen', open ? '0' : '1'); } catch (e) {}
    applyLeadPanelCollapsed();
}

function renderLeadInfoPanel(lead, phone, lastInteraction) {
    applyLeadPanelCollapsed();
    const container = document.getElementById('chat-lead-info-content');
    if (!container) return;

    const existingTextarea = document.getElementById('chat-lead-notes-textarea') || container.querySelector('.nl-editor textarea');
    const isEditingNotes = existingTextarea && (document.activeElement === existingTextarea || leadPanelNotesDirty);
    const transferPopup = document.getElementById('transfer-menu-popup');
    const isTransferMenuOpen = transferPopup && transferPopup.style.display === 'block';
    const isSameChatRerender = container.dataset.renderedPhone === String(phone);
    if ((isEditingNotes || isTransferMenuOpen) && isSameChatRerender) {
        return; // mesma conversa, com edição/menu em andamento — não sobrescreve
    }
    container.dataset.renderedPhone = String(phone);
    leadPanelNotesDirty = false;

    const aiToggle = document.getElementById('chat-ai-toggle');
    const aiToggleLabel = document.getElementById('chat-ai-toggle-label');
    if (aiToggle) {
        const aiEnabled = leadIaLigada(lead);
        aiToggle.checked = aiEnabled;
        aiToggle.disabled = !lead;
        if (aiToggleLabel) {
            aiToggleLabel.textContent = !lead
                ? 'Indisponível: conversa sem lead vinculado'
                : (aiEnabled ? 'Respondendo esta conversa' : 'Desligada nesta conversa');
        }
    }

    const phoneDisplay = formatPhoneDisplay((lead && lead.telefone) || phone);
    const identityContainer = document.getElementById('chat-lead-identity');
    if (identityContainer) {
        const leadName = (lead && lead.nome) || (window.currentActiveChat && window.currentActiveChat.name) || 'Contato';
        const identityAvatarHTML = typeof renderAvatarHTML === 'function'
            ? renderAvatarHTML(leadName, fotoPerfilUrl((lead && lead.telefone) || phone), null, 104)
            : '';
        const identityHTML = `
            ${identityAvatarHTML}
            <div class="lp-identity-text">
                <div class="lp-identity-name" title="${escapeHtml(leadName)}">${escapeHtml(leadName)}</div>
                <div class="lp-identity-phone">
                    <span>${escapeHtml(phoneDisplay)}</span>
                    <button type="button" class="lp-icon-btn" title="Copiar telefone" aria-label="Copiar telefone"
                        onclick="lppCopyText(event, '${escapeHtml(String((lead && lead.telefone) || phone || '').replace(/\D/g, ''))}')"><i class="fa-regular fa-copy"></i></button>
                </div>
            </div>
        `;
        if (identityContainer.dataset.lastRenderedHtml !== identityHTML) {
            identityContainer.dataset.lastRenderedHtml = identityHTML;
            identityContainer.innerHTML = identityHTML;
        }
    }

    // Linha "rótulo | valor" — padrão de todos os dados da ficha.
    const row = (label, valueHTML) => `
        <div class="lp-row">
            <span class="lp-row-label">${label}</span>
            <div class="lp-row-value">${valueHTML}</div>
        </div>`;

    let responsavelHTML = '';
    if (lead) {
        const hasOwner = !!lead.owner_id;
        const ownerName = hasOwner ? (typeof resolveDisplayName === 'function' ? resolveDisplayName(lead.owner_id) : lead.owner_id) : 'Sem responsável';
        const ownerAvatarUrl = (hasOwner && typeof avatarMap !== 'undefined' && avatarMap[lead.owner_id]) ? avatarMap[lead.owner_id] : null;
        const ownerAvatarHTML = hasOwner && typeof renderAvatarHTML === 'function' ? renderAvatarHTML(ownerName, ownerAvatarUrl, null, 22) : '';
        const currentUserForPanel = (typeof loggedUser !== 'undefined' && loggedUser) ? loggedUser.username : null;
        const isAdminUser = typeof loggedUser !== 'undefined' && loggedUser && (loggedUser.role === 'admin' || loggedUser.username === 'admin');
        const isMineToTransfer = hasOwner && currentUserForPanel && lead.owner_id === currentUserForPanel;
        const canTransfer = isMineToTransfer || isAdminUser;

        const transferHTML = canTransfer ? `
            <div class="lp-transfer">
                <button type="button" class="lp-link-btn" onclick="toggleTransferMenu(event, '${lead.id}')" title="Passar essa conversa pra outro atendente" aria-label="Transferir conversa">
                    <i class="fa-solid fa-right-left" aria-hidden="true"></i><span class="lp-link-text">Transferir</span>
                </button>
                <div id="transfer-menu-popup" style="display: none; position: absolute; right: 0; top: calc(100% + 6px); width: 230px; background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 10px; box-shadow: none; z-index: 1000; max-height: 260px; overflow-y: auto; padding: 0.4rem 0;">
                    <div style="padding: 0.6rem 0.9rem; color: var(--text-muted); font-size: 0.78rem;">Carregando equipe...</div>
                </div>
            </div>
        ` : '';

        responsavelHTML = row('Responsável', `
            <span class="lp-owner${hasOwner ? '' : ' is-empty'}">${ownerAvatarHTML}<span class="lp-truncate">${escapeHtml(ownerName)}</span></span>
            ${transferHTML}`);
    }
    const ownerSlot = document.getElementById('chat-lead-owner-slot');
    if (ownerSlot && ownerSlot.dataset.lastRenderedHtml !== responsavelHTML) {
        ownerSlot.dataset.lastRenderedHtml = responsavelHTML;
        ownerSlot.innerHTML = responsavelHTML;
    }

    // ---- Contato e origem ----
    let tempoRows = '';
    if (lead && lead.created_at && typeof parseSqlDate === 'function') {
        const createdDate = parseSqlDate(lead.created_at);
        let idade = '—';
        if (createdDate) {
            const diffDays = Math.ceil(Math.abs(new Date() - createdDate) / (1000 * 60 * 60 * 24));
            idade = diffDays <= 0 ? 'desde hoje' : `há ${diffDays} ${diffDays === 1 ? 'dia' : 'dias'}`;
        }

        // Preferir o histórico real da conversa (lastInteraction, vindo das mensagens já carregadas)
        // em vez da allChatsList, que é populada por polling e pode estar desatualizada/sem esse número ainda.
        let lastTs = lastInteraction ? lastInteraction.ts : null;
        if (!lastTs) {
            const targetChat = (typeof allChatsList !== 'undefined' && Array.isArray(allChatsList))
                ? allChatsList.find(c => isSamePhone(c.phone, phone))
                : null;
            lastTs = targetChat ? (targetChat.last_timestamp || targetChat.timestamp) : null;
        }
        let lastInteracaoTexto = 'Sem mensagens ainda';
        if (lastTs) {
            const diaTxt = formatFullChatDate(lastTs);  // "Hoje" / "Ontem" / "12 de agosto de 2025"
            const horaTxt = formatChatTime(lastTs);     // "14:32"
            lastInteracaoTexto = [diaTxt, horaTxt].filter(Boolean).join(' às ') || '—';
        }

        tempoRows = row('Lead', escapeHtml(idade)) + row('Última interação', `<span class="${lastTs ? '' : 'lp-muted'}">${escapeHtml(lastInteracaoTexto)}</span>`);
    }

    const origem = lead && lead.origem ? lead.origem : 'Não identificada';
    const isMetaAd = origem && (origem.includes('Meta Ads') || origem.includes('Anúncio'));
    const origemRow = row('Origem', `
        <span class="lp-origin">
            <i class="${isMetaAd ? 'fa-brands fa-facebook' : 'fa-brands fa-whatsapp'}" aria-hidden="true"></i>
            <span>${escapeHtml(origem)}</span>
        </span>`);

    // Extrai os dados do anúncio salvos nas notas do lead pelo webhook do WhatsApp,
    // e campanha › conjunto › anúncio cruzando o source_id (ad_referral) com o
    // catálogo do último sync do Meta Ads (leadAdAttribution, em app.js).
    // Contato orgânico não ganha caixa vazia — a linha "Origem" já diz isso.
    let anuncioHTML = '';
    const notas = lead && lead.notas ? lead.notas : '';
    const adMatch = notas.match(/\[Lead de Anúncio Meta\][\s\S]*?T[ií]tulo do An[uú]ncio:\s*([^\n]*)[\s\S]*?Descri[cç][ãa]o:\s*([^\n]*)[\s\S]*?Link:\s*([^\n]*)/i);
    const adAttr = typeof leadAdAttribution === 'function' ? leadAdAttribution(lead) : null;
    if (adMatch || adAttr) {
        const [, headline, descricao, link] = adMatch || [];
        const titulo = (headline && headline.trim()) || (adAttr && adAttr.headline) || 'Anúncio da Meta';
        const adStatus = s => ({ ACTIVE: 'ativa', PAUSED: 'pausada', ARCHIVED: 'arquivada', DELETED: 'excluída' }[s] || '');
        const pathRow = (label, value, extra) => value ? `
            <div class="lp-ad-path-row">
                <span class="lp-ad-path-label">${label}</span>
                <span class="lp-ad-path-value" title="${escapeHtml(value)}">${escapeHtml(value)}${extra ? ` <span class="lp-muted">· ${escapeHtml(extra)}</span>` : ''}</span>
            </div>` : '';
        let caminhoHTML = '';
        if (adAttr && adAttr.ad) {
            caminhoHTML = `
                <div class="lp-ad-path">
                    ${pathRow('Campanha', adAttr.campaign && adAttr.campaign.name, adAttr.campaign && adStatus(adAttr.campaign.status))}
                    ${pathRow('Conjunto', adAttr.adset && adAttr.adset.name)}
                    ${pathRow('Anúncio', adAttr.ad.name)}
                </div>`;
        } else if (adAttr) {
            caminhoHTML = `<div class="lp-ad-note">${adAttr.sourceType === 'post'
                ? 'Veio de um post impulsionado (sem campanha de anúncio).'
                : 'Campanha e conjunto aparecem depois do próximo sync do Meta Ads.'}</div>`;
        }
        anuncioHTML = `
            <div class="lp-ad">
                <div class="lp-ad-title"><i class="fa-brands fa-facebook" aria-hidden="true"></i><span>${escapeHtml(titulo)}</span></div>
                ${descricao ? `<div class="lp-ad-desc">${escapeHtml(descricao.trim())}</div>` : ''}
                ${caminhoHTML}
                ${link && link.trim() ? `<a class="lp-ad-link" href="${escapeHtml(link.trim())}" target="_blank" rel="noopener">Ver anúncio <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></a>` : ''}
            </div>
        `;
    }

    const ctwaClid = lead && lead.ctwa_clid ? lead.ctwa_clid : '';
    const fbClickId = lead && lead.fb_click_id ? lead.fb_click_id : '';
    const trackId = ctwaClid || fbClickId;
    const rastreamentoRow = trackId ? row(ctwaClid ? 'ID do clique' : 'FB Click ID', `
        <span class="lp-track">
            <code class="lp-truncate" title="${escapeHtml(trackId)}">${escapeHtml(trackId)}</code>
            <button type="button" class="lp-icon-btn" title="Copiar ID do clique (Meta)" aria-label="Copiar ID do clique"
                onclick="lppCopyText(event, this.previousElementSibling.textContent)"><i class="fa-regular fa-copy"></i></button>
        </span>`) : '';

    const contatoHTML = `
        <section class="lp-section" aria-labelledby="lp-sec-contato">
            <h4 class="lp-section-title" id="lp-sec-contato">Contato e origem</h4>
            <div class="lp-rows">${tempoRows}${origemRow}${rastreamentoRow}</div>
            ${anuncioHTML}
        </section>
    `;

    let valorHTML = '';
    if (lead && (lead.valor_recebido || lead.orcamento)) {
        let orc = {};
        try { orc = lead.orcamento ? (typeof lead.orcamento === 'string' ? JSON.parse(lead.orcamento) : lead.orcamento) : {}; } catch (e) {}

        const valorRecebido = lead.valor_recebido ? `R$ ${parseFloat(lead.valor_recebido).toFixed(2).replace('.', ',')}` : '';
        const valorOrcado = orc.valor ? `R$ ${parseFloat(orc.valor).toFixed(2).replace('.', ',')}` : '';

        // Só renderiza a seção se houver de fato algum valor — um orcamento "{}"
        // vazio é truthy e antes gerava um card sem nenhuma linha dentro.
        if (valorRecebido || valorOrcado) {
            valorHTML = `
                <section class="lp-section" aria-labelledby="lp-sec-valor">
                    <h4 class="lp-section-title" id="lp-sec-valor">Valores</h4>
                    <div class="lp-rows">
                        ${valorRecebido ? row('Recebido', `<span class="lp-money is-paid">${valorRecebido}</span>`) : ''}
                        ${valorOrcado ? row(`Orçado${orc.procedimento ? ` <span class="lp-muted">(${escapeHtml(orc.procedimento)})</span>` : ''}`, `<span class="lp-money">${valorOrcado}</span>`) : ''}
                    </div>
                </section>
            `;
        }
    }

    let notasHTML = '';
    if (lead) {
        // Notas em cartões coloridos (notas-lead.js): cada nota com data, autor,
        // estrela de fixar e lápis de editar; avisos do sistema em cinza.
        notasHTML = `
            <section class="lp-section" aria-labelledby="lp-sec-notas">
                <h4 class="lp-section-title" id="lp-sec-notas">Notas internas <span class="lp-note-hint"><i class="fa-solid fa-lock" aria-hidden="true"></i> Só a equipe vê</span></h4>
                ${typeof notasLeadHTML === 'function' ? notasLeadHTML(lead) : ''}
            </section>
        `;
    }

    let optOutHTML = '';
    if (lead) {
        const isOptedOut = Number(lead.campaign_opt_out) === 1;
        const state = isOptedOut ? 'off' : 'on';
        const statusText = isOptedOut ? 'Fora das campanhas' : 'Recebe campanhas';
        const actionText = isOptedOut ? 'Reativar' : 'Excluir';
        optOutHTML = `
            <section class="lp-section" aria-labelledby="lp-sec-marketing">
                <h4 class="lp-section-title" id="lp-sec-marketing">Campanhas de marketing</h4>
                <button type="button" class="lp-campaign-btn" data-state="${state}"
                    title="${isOptedOut ? 'Voltar a incluir este lead nas campanhas' : 'Remover este lead das campanhas de marketing'}"
                    onclick="toggleLeadCampaignOptOut('${lead.id}', ${isOptedOut})">
                    <span class="lp-campaign-status"><span class="lp-campaign-dot"></span> ${statusText}</span>
                    <span class="lp-campaign-action">${actionText} <i class="fa-solid fa-chevron-right"></i></span>
                </button>
            </section>
        `;
    }

    const newPanelHTML = contatoHTML + valorHTML + notasHTML + optOutHTML;

    // Só reescreve o DOM se o conteúdo realmente mudou — o polling chama isso a
    // cada poucos segundos, e reescrever sempre (mesmo com o texto idêntico)
    // fazia a tela toda "piscar" (reflow/repaint) sem necessidade nenhuma.
    if (container.dataset.lastRenderedHtml !== newPanelHTML) {
        container.dataset.lastRenderedHtml = newPanelHTML;
        container.innerHTML = newPanelHTML;
    }
}

// ============================================
// TRANSFERÊNCIA DELIBERADA DE CONVERSA (quem está com a conversa escolhe passar pra outro atendente)
// ============================================
let cachedTeamUsers = null;

async function toggleTransferMenu(e, leadId) {
    if (e) e.stopPropagation();
    const popup = document.getElementById('transfer-menu-popup');
    if (!popup) return;

    const isShowing = popup.style.display === 'block';
    popup.style.display = isShowing ? 'none' : 'block';
    if (isShowing) return;

    popup.innerHTML = `<div style="padding: 0.6rem 0.9rem; color: var(--text-muted); font-size: 0.78rem;"><span class="amicro-loader"><span></span><span></span><span></span></span> Carregando equipe...</div>`;

    try {
        if (!cachedTeamUsers) {
            const res = await fetch('/api/users');
            cachedTeamUsers = await res.json();
        }
        const currentUser = (typeof loggedUser !== 'undefined' && loggedUser) ? loggedUser.username : null;
        const others = (cachedTeamUsers || []).filter(u => u.username !== currentUser);

        // Opção fixa no topo: devolver a conversa pra IA.
        const aiOptionHTML = `
            <div onclick="transferLeadToAi('${leadId}')"
                style="padding: 0.55rem 0.9rem; cursor: pointer; display: flex; align-items: center; gap: 0.6rem; font-size: 0.85rem; color: var(--text-main); font-weight: 500; transition: 0.15s;"
                onmouseover="this.style.background='rgba(255,255,255,0.08)'"
                onmouseout="this.style.background='transparent'">
                <span style="width: 24px; height: 24px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: rgba(45,212,191,0.15); color: var(--accent-teal, #2dd4bf); flex-shrink: 0;"><i class="fa-solid fa-robot" style="font-size: 0.8rem;"></i></span>
                <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">Inteligência Artificial</span>
            </div>
            <div style="height: 1px; background: var(--border-color); margin: 0.3rem 0;"></div>
        `;

        if (others.length === 0) {
            popup.innerHTML = aiOptionHTML + `<div style="padding: 0.6rem 0.9rem; color: var(--text-muted); font-size: 0.78rem;">Não há outro atendente cadastrado.</div>`;
            return;
        }

        const nomeDe = (u) => typeof resolveDisplayName === 'function' ? resolveDisplayName(u) : u;
        const meuNome = currentUser ? nomeDe(currentUser) : null;
        const contagem = {};
        (cachedTeamUsers || []).forEach(u => { const n = nomeDe(u.username); contagem[n] = (contagem[n] || 0) + 1; });
        popup.innerHTML = aiOptionHTML + others.map(u => {
            const base = nomeDe(u.username);
            // Mesmo nome de outra conta (ou o seu): mostra qual conta é.
            const name = contagem[base] > 1 ? `${base} (${base === meuNome ? 'outra conta: ' : ''}${u.username})` : base;
            const avatarUrl = (typeof avatarMap !== 'undefined' && avatarMap[u.username]) || null;
            const avatarHTML = typeof renderAvatarHTML === 'function' ? renderAvatarHTML(name, avatarUrl, null, 24) : '';
            return `
                <div onclick="transferLeadTo('${leadId}', '${u.username}')"
                    style="padding: 0.55rem 0.9rem; cursor: pointer; display: flex; align-items: center; gap: 0.6rem; font-size: 0.85rem; color: var(--text-main); font-weight: 500; transition: 0.15s;"
                    onmouseover="this.style.background='rgba(255,255,255,0.08)'"
                    onmouseout="this.style.background='transparent'">
                    ${avatarHTML}
                    <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(name)}</span>
                </div>
            `;
        }).join('');
    } catch (err) {
        console.error('Erro ao carregar equipe para transferência:', err);
        popup.innerHTML = `<div style="padding: 0.6rem 0.9rem; color: var(--accent-danger, #f87171); font-size: 0.78rem;">Erro ao carregar a equipe.</div>`;
    }
}

async function transferLeadTo(leadId, toUsername) {
    const popup = document.getElementById('transfer-menu-popup');
    if (popup) popup.style.display = 'none';

    try {
        const res = await fetch(`/api/leads/${leadId}/transfer`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to: toUsername })
        });
        const json = await res.json().catch(() => ({}));

        if (!res.ok || !json.success) {
            alert(json.error || 'Não foi possível transferir a conversa.');
            return;
        }

        // A conversa deixou de ser nossa: para a renovação automática e passa pro estado
        // "travada por outro atendente" (o próprio atendente que acabou de receber).
        stopLeadLockRenewal();
        const ownerName = getLockOwnerDisplayName(toUsername);
        window.chatLockState = { leadId, locked: true, ownerId: toUsername };
        applyChatLockUI(true, ownerName);

        if (typeof leads !== 'undefined') {
            const lead = leads.find(l => l.id === leadId);
            if (lead) {
                lead.owner_id = toUsername;
                if (typeof renderBoard === 'function') renderBoard();
            }
        }
        if (window.currentActiveChat) {
            renderLeadInfoPanel(leads.find(l => l.id === leadId), window.currentActiveChat.phone);
        }
    } catch (err) {
        console.error('Erro ao transferir conversa:', err);
        alert('Erro de conexão ao transferir a conversa.');
    }
}

let _devolvendoParaIa = null;
async function transferLeadToAi(leadId, biz) {
    // Do menu, sem número: a conversa aberta.
    if (biz === undefined) {
        const l = (typeof leads !== 'undefined' ? leads : []).find(x => x.id === leadId);
        if (l && window.currentActiveChat && isSamePhone(l.telefone, window.currentActiveChat.phone)) biz = window.currentActiveChat.biz || '';
    }
    const popup = document.getElementById('transfer-menu-popup');
    if (popup) popup.style.display = 'none';
    // A IA lê a conversa e "digita" antes de responder: pode levar mais de um
    // minuto. Clicar de novo (ou mexer na chave da IA) no meio cancelava a resposta.
    if (_devolvendoParaIa === leadId) {
        if (typeof showToast === 'function') showToast('A IA ainda está lendo a conversa, aguarde a resposta dela.', 'info');
        return;
    }
    _devolvendoParaIa = leadId;
    if (typeof showToast === 'function') showToast('Passando a conversa pra IA… ela lê a conversa e responde em instantes.', 'info');
    try { await transferLeadToAiAgora(leadId, biz); } finally { _devolvendoParaIa = null; }
}
if (typeof window !== 'undefined') window.transferLeadToAi = transferLeadToAi;

async function transferLeadToAiAgora(leadId, biz) {

    try {
        const res = await fetch(`/api/leads/${leadId}/handoff-ai`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ biz }) });
        const json = await res.json().catch(() => ({}));

        if (!res.ok || !json.success) {
            alert(json.error || 'Não foi possível devolver a conversa para a IA.');
            return;
        }

        // A conversa deixou de ser de alguém: destrava a UI e volta pro estado livre.
        stopLeadLockRenewal();
        window.chatLockState = { leadId, locked: false, ownerId: null };
        applyChatLockUI(false, null);

        if (typeof leads !== 'undefined') {
            const lead = leads.find(l => l.id === leadId);
            if (lead) {
                // Espelha na memória o que o servidor gravou (owner, IA, coluna e
                // qualificação). A tela lê lead.column (normalizado) e qualificado_em
                // pra decidir "IA Ativa" x "Humano" — sem isso o botão do topo
                // continuava em "Humano" depois de transferir.
                lead.owner_id = null;
                if (!json.warning) leadIaLocal(lead, true, biz);
                lead.qualificado_em = null;
                if (json.column_id) { lead.column_id = json.column_id; lead.column = json.column_id; }
                if (typeof lead.tags === 'string') lead.tags = lead.tags.split(',').map(s => s.trim()).filter(t => t && t !== 'ia-qualificado').join(',');
                if (typeof renderBoard === 'function') renderBoard();
            }
        }
        if (window.currentActiveChat) {
            renderLeadInfoPanel(leads.find(l => l.id === leadId), window.currentActiveChat.phone);
            renderChatActiveHeaderAiStatus(window.currentActiveChat.phone);
            if (typeof reapplyChatFilters === 'function') reapplyChatFilters();
        }
        if (typeof showToast === 'function') {
            const okMsg = {
                respondeu: 'IA assumiu e já respondeu o lead.',
                passou_equipe: 'A IA leu a conversa e passou de volta pra equipe: é um caso que ela não fecha sozinha (ex.: horário em Planaltina).',
                nao_respondeu: 'Conversa devolvida para a IA, mas ela não respondeu agora. Ela responde na próxima mensagem do lead.',
            }[json.resultado] || 'Conversa devolvida para a IA. Ela responde na próxima mensagem do lead.';
            showToast(json.warning || okMsg, json.warning || json.resultado === 'nao_respondeu' ? 'warning' : 'success');
            if (json.resultado === 'passou_equipe') {
                const l = (typeof leads !== 'undefined' ? leads : []).find(x => x.id === leadId);
                if (l) { l.ai_enabled = 0; if (window.currentActiveChat) { renderLeadInfoPanel(l, window.currentActiveChat.phone); renderChatActiveHeaderAiStatus(window.currentActiveChat.phone); } }
            }
        } else if (json.warning) {
            alert(json.warning);
        }
    } catch (err) {
        console.error('Erro ao devolver conversa para a IA:', err);
        alert('Erro de conexão ao devolver a conversa para a IA.');
    }
}

// "Finalizar atendimento" (botão vermelho do cabeçalho do chat) — descarta o
// lead: desliga IA e follow-up, para campanhas e move pra "Follow Up/Perdido"
// com a etiqueta "descartado". NÃO bloqueia o número.
async function finalizeLeadFromChat() {
    const lead = (typeof findLeadFromActiveChat === 'function') ? findLeadFromActiveChat() : null;
    if (!lead) { if (typeof showToast === 'function') showToast('Abra uma conversa primeiro.', 'danger'); return; }

    const nomeSafe = (typeof escapeHtml === 'function') ? escapeHtml(lead.nome || 'este contato') : (lead.nome || 'este contato');
    const ok = await customConfirm(
        `Finalizar o atendimento de <b>${nomeSafe}</b>?<br><br>` +
        `O lead vai para "Follow Up/Perdido" com a etiqueta <b>descartado</b>, a IA e os follow-ups são desligados e ele para de receber campanhas. O número <b>não é bloqueado</b> — se ele mandar mensagem de novo, ela continua chegando normalmente.<br><br>` +
        `Dá pra reverter: tirar o opt-out de campanha e mover o lead de volta.`,
        'Finalizar atendimento'
    );
    if (!ok) return;

    const btn = document.getElementById('btn-chat-finalize');
    if (btn) btn.disabled = true;
    try {
        const res = await fetch(`/api/leads/${lead.id}/discard`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
            if (typeof showToast === 'function') showToast(json.error || 'Não foi possível finalizar o atendimento.', 'danger');
            return;
        }

        if (typeof leads !== 'undefined' && Array.isArray(leads)) {
            const l = leads.find(x => x.id === lead.id);
            if (l) {
                l.column = 'col-perdido';
                l.ai_enabled = 0;
                l.owner_id = null;
                l.assigned_at = null;
                l.campaign_opt_out = 1;
                const t = (l.tags || '').split(',').map(s => s.trim()).filter(Boolean);
                if (!t.includes('descartado')) { t.push('descartado'); l.tags = t.join(','); }
            }
        }
        if (typeof stopLeadLockRenewal === 'function') stopLeadLockRenewal();
        if (typeof renderBoard === 'function') renderBoard();
        if (typeof closeActiveChat === 'function') closeActiveChat();
        if (typeof loadChats === 'function') loadChats(true);
        if (typeof showToast === 'function') showToast('Atendimento finalizado. Lead descartado.', 'success');
    } catch (err) {
        console.error('Erro ao finalizar atendimento:', err);
        if (typeof showToast === 'function') showToast('Erro de conexão ao finalizar o atendimento.', 'danger');
    } finally {
        if (btn) btn.disabled = false;
    }
}
if (typeof window !== 'undefined') window.finalizeLeadFromChat = finalizeLeadFromChat;

// ============================================
// MENU "FERRAMENTAS" DO CABEÇALHO DO CHAT
// ============================================
function closeChatToolsMenu() {
    const m = document.getElementById('chat-tools-menu');
    if (m) m.style.display = 'none';
}

function toggleChatToolsMenu(e) {
    if (e) e.stopPropagation();
    const menu = document.getElementById('chat-tools-menu');
    if (!menu) return;
    if (menu.style.display === 'block') { menu.style.display = 'none'; return; }

    const lead = (typeof findLeadFromActiveChat === 'function') ? findLeadFromActiveChat() : null;
    const isAdmin = typeof loggedUser !== 'undefined' && loggedUser && (loggedUser.role === 'admin' || loggedUser.username === 'admin');
    const panelHidden = !isLeadPanelOpen();
    const aiOn = leadIaLigada(lead);

    const item = (icon, label, handler, opts = {}) => `
        <div role="button" tabindex="0" data-act="${handler}"
            style="padding: 0.55rem 0.9rem; cursor: pointer; display: flex; align-items: center; gap: 0.65rem; font-size: 0.84rem; color: ${opts.danger ? 'var(--accent-danger, #f87171)' : 'var(--text-main)'}; font-weight: 500; transition: background 0.15s;"
            onmouseover="this.style.background='rgba(255,255,255,0.07)'" onmouseout="this.style.background='transparent'">
            <i class="fa-solid ${icon}" style="width: 16px; text-align: center; color: ${opts.accent || 'var(--text-muted)'};"></i>
            <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${label}</span>
        </div>`;
    const sep = `<div style="height: 1px; background: var(--border-color); margin: 0.3rem 0;"></div>`;

    let html = '';
    if (lead) {
        html += item(aiOn ? 'fa-robot' : 'fa-robot', aiOn ? 'Desligar IA nesta conversa' : 'Ligar IA nesta conversa', aiOn ? 'ai-off' : 'ai-on', { accent: aiOn ? 'var(--accent-danger, #f87171)' : 'var(--accent-teal, #2dd4bf)' });
        html += item('fa-arrow-right-arrow-left', 'Transferir para a IA', 'to-ai', { accent: 'var(--accent-teal, #2dd4bf)' });
        html += sep;
    }
    html += item(panelHidden ? 'fa-eye' : 'fa-eye-slash', panelHidden ? 'Mostrar ficha do lead' : 'Ocultar ficha do lead', 'toggle-panel');
    if (lead) {
        html += sep;
        html += item('fa-address-book', 'Ver no Kanban', 'kanban');
        html += item('fa-calendar-plus', 'Agendar consulta', 'agendar', { accent: 'var(--accent-primary)' });
        html += item('fa-file-invoice-dollar', 'Montar orçamento', 'orcamento', { accent: 'var(--accent-primary)' });
        if (isAdmin) {
            html += sep;
            html += item('fa-stethoscope', 'Diagnóstico da IA', 'diag');
        }
    }
    if (!html) html = `<div style="padding: 0.6rem 0.9rem; color: var(--text-muted); font-size: 0.8rem;">Abra uma conversa pra ver as ferramentas.</div>`;
    menu.innerHTML = html;

    menu.querySelectorAll('[data-act]').forEach(el => {
        const run = () => {
            closeChatToolsMenu();
            const act = el.getAttribute('data-act');
            if (act === 'ai-on' && window.currentActiveChat && typeof handOverChatToAi === 'function') {
                // Mesmo caminho do botão do topo: devolve pra IA e ela já responde
                // o que o paciente deixou pendente.
                handOverChatToAi(window.currentActiveChat.phone);
            } else if (act === 'ai-on' || act === 'ai-off') {
                if (typeof toggleChatAiEnabled === 'function') toggleChatAiEnabled(act === 'ai-on');
                const t = document.getElementById('chat-ai-toggle'); if (t) t.checked = (act === 'ai-on');
                if (lead && typeof renderLeadInfoPanel === 'function' && window.currentActiveChat) renderLeadInfoPanel(lead, window.currentActiveChat.phone);
            } else if (act === 'to-ai') {
                if (lead && typeof transferLeadToAi === 'function') transferLeadToAi(lead.id);
            } else if (act === 'toggle-panel') {
                if (typeof toggleLeadPanelCollapse === 'function') toggleLeadPanelCollapse();
            } else if (act === 'kanban') {
                if (typeof manageLeadFromChat === 'function') manageLeadFromChat();
            } else if (act === 'agendar') {
                if (typeof scheduleLeadFromChat === 'function') scheduleLeadFromChat();
            } else if (act === 'orcamento') {
                if (typeof budgetLeadFromChat === 'function') budgetLeadFromChat();
            } else if (act === 'diag') {
                if (lead) window.open(`/api/ai-selftest?lead=${encodeURIComponent(lead.id)}`, '_blank');
            }
        };
        el.addEventListener('click', run);
        el.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); run(); } });
    });

    menu.style.display = 'block';
}

document.addEventListener('click', (e) => {
    const menu = document.getElementById('chat-tools-menu');
    const btn = document.getElementById('btn-chat-tools');
    if (menu && menu.style.display === 'block' && !menu.contains(e.target) && (!btn || !btn.contains(e.target))) {
        menu.style.display = 'none';
    }
});

function toggleTagsMenu(e) {
    if (e) e.stopPropagation();
    const popup = document.getElementById('tags-menu-popup');
    if (!popup) return;
    const isShowing = popup.style.display === 'block';
    popup.style.display = isShowing ? 'none' : 'block';

    if (!isShowing) {
        switchToSelectTagsView();
    }
}

function switchToManageTagsView(e) {
    if (e) e.stopPropagation();
    const vSelect = document.getElementById('tags-view-select');
    const vManage = document.getElementById('tags-view-manage');
    if (vSelect) vSelect.style.display = 'none';
    if (vManage) vManage.style.display = 'block';
    cancelEditCustomTag();
    renderManageTagsList();
}

function switchToSelectTagsView(e) {
    if (e) e.stopPropagation();
    const vSelect = document.getElementById('tags-view-select');
    const vManage = document.getElementById('tags-view-manage');
    if (vSelect) vSelect.style.display = 'block';
    if (vManage) vManage.style.display = 'none';
    cancelEditCustomTag();
    renderTagsMenuOptions();
}

function renderTagsMenuOptions() {
    const container = document.getElementById('tags-options-container');
    if (!container) return;

    let currentLeadTags = [];
    if (window.currentActiveChat && typeof leads !== 'undefined') {
        const phone = window.currentActiveChat.phone;
        const currentLead = leads.find(l => isSamePhone(l.telefone, phone));
        if (currentLead) {
            currentLeadTags = parseLeadTags(currentLead.tags);
        }
    }

    const availableTags = getAvailableTags();
    let html = '';
    availableTags.forEach(tag => {
        const isChecked = currentLeadTags.includes(tag.id);
        html += `
            <div onclick="toggleLeadTag('${tag.id}')" style="padding: 0.5rem 0.7rem; border-radius: 6px; cursor: pointer; display: flex; align-items: center; justify-content: space-between; background: ${isChecked ? tag.bg : 'rgba(255,255,255,0.03)'}; border: 1px solid ${isChecked ? tag.border : 'var(--border-color)'}; transition: 0.15s;" onmouseover="this.style.opacity='0.85'" onmouseout="this.style.opacity='1'">
                <span style="font-size: 0.82rem; font-weight: 500; color: ${tag.color};">${tag.label}</span>
                <i class="fa-solid ${isChecked ? 'fa-square-check' : 'fa-square'}" style="color: ${isChecked ? tag.color : 'var(--text-muted)'}; font-size: 0.95rem;"></i>
            </div>
        `;
    });
    container.innerHTML = html;
}

// Etiquetas que o próprio sistema depende pra funcionar — apagar quebraria um
// recurso automático em vez de só remover uma etiqueta comum: "aguardando" é
// usada pelo cálculo automático de "5 minutos sem resposta", e
// "ia-qualificado" é usada pelo agente de IA pra marcar lead qualificado.
const PROTECTED_TAG_IDS = ['aguardando', 'ia-qualificado'];
let editingTagId = null;

function renderManageTagsList() {
    const container = document.getElementById('manage-tags-list');
    if (!container) return;

    const tags = getAvailableTags();
    if (tags.length === 0) {
        container.innerHTML = '<div style="font-size: 0.85rem; color: var(--text-muted); text-align: center; padding: 1rem;">Nenhuma etiqueta cadastrada.</div>';
        return;
    }

    let html = '';
    tags.forEach(tag => {
        const isProtected = PROTECTED_TAG_IDS.includes(tag.id);
        const deleteBtnHTML = isProtected
            ? `<i class="fa-solid fa-lock" style="color: var(--text-muted); padding: 0.1rem 0.3rem; font-size: 0.8rem;" title="Etiqueta usada pelo sistema — não pode ser excluída"></i>`
            : `<button onclick="deleteCustomTag('${tag.id}')" style="background: none; border: none; color: var(--accent-danger); cursor: pointer; padding: 0.1rem 0.3rem; font-size: 0.85rem;" title="Excluir etiqueta"><i class="fa-solid fa-trash"></i></button>`;
        html += `
            <div style="display: flex; align-items: center; justify-content: space-between; padding: 0.45rem 0.6rem; background: var(--bg-main); border-radius: 6px; border: 1px solid var(--border-color);">
                <div style="display: flex; align-items: center; gap: 0.4rem;">
                    <span style="font-size: 0.75rem; font-weight: 600; padding: 0.15rem 0.4rem; border-radius: 10px; background: ${tag.bg}; color: ${tag.color}; border: 1px solid ${tag.border};">${tag.label}</span>
                </div>
                <div style="display: flex; align-items: center; gap: 0.2rem;">
                    <button onclick='startEditCustomTag(${JSON.stringify(tag.id)})' style="background: none; border: none; color: var(--text-muted); cursor: pointer; padding: 0.1rem 0.3rem; font-size: 0.85rem;" title="Editar nome/cor"><i class="fa-solid fa-pen"></i></button>
                    ${deleteBtnHTML}
                </div>
            </div>
        `;
    });
    container.innerHTML = html;
}

function hexToRgba(hex, alpha = 0.15) {
    let c = hex.replace('#', '');
    if (c.length === 3) c = c.split('').map(x => x + x).join('');
    const num = parseInt(c, 16);
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function startEditCustomTag(tagId) {
    const tag = getAvailableTags().find(t => t.id === tagId);
    if (!tag) return;
    editingTagId = tagId;
    const nameInput = document.getElementById('new-tag-name');
    const colorInput = document.getElementById('new-tag-color');
    const colorIcon = document.getElementById('tag-color-icon');
    if (nameInput) nameInput.value = tag.label;
    if (colorInput) colorInput.value = tag.color;
    if (colorIcon) colorIcon.style.color = tag.color;

    const saveBtn = document.getElementById('tag-save-btn');
    if (saveBtn) saveBtn.innerHTML = '<i class="fa-solid fa-check"></i> Salvar Alteração';
    const cancelBtn = document.getElementById('tag-edit-cancel-btn');
    if (cancelBtn) cancelBtn.style.display = 'inline-flex';
}

function cancelEditCustomTag() {
    editingTagId = null;
    const nameInput = document.getElementById('new-tag-name');
    const colorInput = document.getElementById('new-tag-color');
    const colorIcon = document.getElementById('tag-color-icon');
    if (nameInput) nameInput.value = '';
    if (colorInput) colorInput.value = '#3b82f6';
    if (colorIcon) colorIcon.style.color = '#3b82f6';

    const saveBtn = document.getElementById('tag-save-btn');
    if (saveBtn) saveBtn.innerHTML = '<i class="fa-solid fa-plus"></i> Salvar';
    const cancelBtn = document.getElementById('tag-edit-cancel-btn');
    if (cancelBtn) cancelBtn.style.display = 'none';
}

function saveCustomTag() {
    const nameInput = document.getElementById('new-tag-name');
    const colorInput = document.getElementById('new-tag-color');

    const name = nameInput ? nameInput.value.trim() : '';
    const hexColor = colorInput ? colorInput.value : '#3b82f6';

    if (!name) {
        alert('Por favor, informe o nome da etiqueta.');
        return;
    }

    const bg = hexToRgba(hexColor, 0.15);
    const border = hexColor;
    const currentTags = getAvailableTags();

    if (editingTagId) {
        // Atualiza nome/cor no lugar — mantém o mesmo id, então os leads que já
        // têm essa etiqueta atribuída continuam mostrando ela normalmente.
        const idx = currentTags.findIndex(t => t.id === editingTagId);
        if (idx !== -1) {
            currentTags[idx] = { ...currentTags[idx], label: name, bg, color: hexColor, border };
        }
        saveAvailableTags(currentTags);
        cancelEditCustomTag();
    } else {
        const newTag = { id: 'custom_' + Date.now(), label: name, bg, color: hexColor, border };
        currentTags.push(newTag);
        saveAvailableTags(currentTags);
        if (nameInput) nameInput.value = '';
    }

    renderManageTagsList();
    if (typeof renderBoard === 'function') renderBoard();
    if (window.currentActiveChat && typeof leads !== 'undefined') {
        const phone = window.currentActiveChat.phone;
        const currentLead = leads.find(l => l.telefone === phone || (l.telefone && l.telefone.includes(phone)));
        renderChatTagsUI(currentLead);
    }
}

async function deleteCustomTag(tagId) {
    if (PROTECTED_TAG_IDS.includes(tagId)) {
        await customAlert('Essa etiqueta é usada pelo sistema (resposta automática ou agente de IA) e não pode ser excluída — mas o nome e a cor podem ser editados livremente.', 'Etiqueta Protegida');
        return;
    }
    if (!await customConfirm('Deseja realmente excluir esta etiqueta?', 'Excluir Etiqueta')) return;
    let tags = getAvailableTags();
    tags = tags.filter(t => t.id !== tagId);
    saveAvailableTags(tags);
    renderManageTagsList();
    if (typeof renderBoard === 'function') renderBoard();
}

async function toggleLeadTag(tagId) {
    if (!window.currentActiveChat || typeof leads === 'undefined') return;
    const phone = window.currentActiveChat.phone;
    let currentLead = leads.find(l => isSamePhone(l.telefone, phone));

    if (!currentLead) return;

    let leadTags = parseLeadTags(currentLead.tags);
    if (leadTags.includes(tagId)) {
        leadTags = leadTags.filter(t => t !== tagId);
    } else {
        leadTags.push(tagId);
    }

    const newTagsStr = leadTags.join(',');
    currentLead.tags = newTagsStr;

    renderChatTagsUI(currentLead);
    renderTagsMenuOptions();
    if (typeof renderBoard === 'function') renderBoard();

    try {
        await fetch(`/api/leads/${currentLead.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tags: newTagsStr })
        });
    } catch(e) {
        console.error("Erro ao salvar etiquetas do lead:", e);
    }
}

// Fechar os menus popup ao clicar em qualquer lugar fora deles
document.addEventListener('click', (e) => {
    const popupStage = document.getElementById('stage-menu-popup');
    const btnStage = document.getElementById('btn-change-stage');
    if (popupStage && btnStage && !popupStage.contains(e.target) && !btnStage.contains(e.target)) {
        popupStage.style.display = 'none';
    }

    const popupTags = document.getElementById('tags-menu-popup');
    const btnTags = document.getElementById('btn-change-tags');
    if (popupTags && btnTags && !popupTags.contains(e.target) && !btnTags.contains(e.target)) {
        popupTags.style.display = 'none';
    }

    const popupAttach = document.getElementById('attach-menu-popup');
    const btnAttach = document.getElementById('btn-chat-attach');
    if (popupAttach && btnAttach && !popupAttach.contains(e.target) && !btnAttach.contains(e.target)) {
        popupAttach.style.display = 'none';
    }

    const popupTransfer = document.getElementById('transfer-menu-popup');
    if (popupTransfer && popupTransfer.style.display !== 'none' && !popupTransfer.contains(e.target) && !e.target.closest('[onclick^="toggleTransferMenu"]')) {
        popupTransfer.style.display = 'none';
    }

    const popupQr = document.getElementById('quick-replies-popup');
    const chatInput = document.getElementById('chat-input-text');
    if (popupQr && popupQr.style.display !== 'none' && !popupQr.contains(e.target) && e.target !== chatInput) {
        popupQr.style.display = 'none';
        if (typeof currentQuickReplyMatches !== 'undefined') currentQuickReplyMatches = [];
    }
});

// === AUTO EXPAND TEXTAREA & KEYDOWN HANDLER ===
function autoExpandChatInput(el) {
    if (!el) return;
    // Vazio: trava em 1 linha — o placeholder longo não deve inflar a caixa
    // (em alguns WebViews entra no scrollHeight). Só cresce quando há texto.
    if (!el.value) { el.style.height = '44px'; return; }
    el.style.height = 'auto';
    const newH = Math.min(el.scrollHeight, 140);
    el.style.height = Math.max(newH, 44) + 'px';
}

function handleChatInputKeyDown(event) {
    // Enquanto o popup de respostas rápidas estiver aberto, quem decide o que fazer com
    // Enter/Tab/Escape/setas é o handleQuickReplyKeydown (escolher o item selecionado) —
    // sem esse guard, essa função rodava primeiro e mandava o "/atalho" cru como mensagem
    // antes da resposta rápida ser expandida no campo de texto.
    const qrPopup = document.getElementById('quick-replies-popup');
    const qrPopupOpen = qrPopup && qrPopup.style.display !== 'none';
    if (qrPopupOpen && ['Enter', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        return;
    }

    if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        sendActiveChatMessage();
    }
}

// === CHAT FILE ATTACHMENTS LOGIC ===
function toggleAttachMenu(e) {
    if (e) e.stopPropagation();
    const popup = document.getElementById('attach-menu-popup');
    if (!popup) return;
    popup.style.display = (popup.style.display === 'block') ? 'none' : 'block';
}

function triggerImageUpload() {
    const popup = document.getElementById('attach-menu-popup');
    if (popup) popup.style.display = 'none';
    const fileInput = document.getElementById('attach-image-input');
    if (fileInput) fileInput.click();
}

function triggerDocUpload() {
    const popup = document.getElementById('attach-menu-popup');
    if (popup) popup.style.display = 'none';
    const fileInput = document.getElementById('attach-doc-input');
    if (fileInput) fileInput.click();
}

let pendingImageFile = null;

// ==========================================
// GRAVAÇÃO DE ÁUDIO (MENSAGEM DE VOZ)
// ==========================================
let voiceRecorder = null;
let voiceRecorderChunks = [];
let voiceRecorderStream = null;
let voiceRecordingStartedAt = null;
let voiceRecordingTimerInterval = null;
let voiceRecordingCancelled = false;

function formatRecordingTime(ms) {
    const totalSeconds = Math.floor(ms / 1000);
    const mm = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
    const ss = String(totalSeconds % 60).padStart(2, '0');
    return `${mm}:${ss}`;
}

async function toggleVoiceRecording() {
    if (voiceRecorder && voiceRecorder.state === 'recording') {
        stopVoiceRecording();
        return;
    }

    if (!window.currentActiveChat) return;
    if (window.chatLockState && window.chatLockState.locked) {
        alert('Esta conversa está em atendimento por outro atendente. Aguarde ela ficar disponível.');
        return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        alert('Seu navegador não suporta gravação de áudio.');
        return;
    }

    try {
        voiceRecorderStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
        alert('Não foi possível acessar o microfone. Verifique a permissão do navegador.');
        return;
    }

    voiceRecordingCancelled = false;
    voiceRecorderChunks = [];

    const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
    const supportedMime = mimeCandidates.find(m => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m));

    try {
        voiceRecorder = supportedMime ? new MediaRecorder(voiceRecorderStream, { mimeType: supportedMime }) : new MediaRecorder(voiceRecorderStream);
    } catch (e) {
        alert('Não foi possível iniciar a gravação neste navegador.');
        voiceRecorderStream.getTracks().forEach(t => t.stop());
        voiceRecorderStream = null;
        return;
    }

    voiceRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) voiceRecorderChunks.push(e.data);
    };

    voiceRecorder.onstop = async () => {
        if (voiceRecorderStream) {
            voiceRecorderStream.getTracks().forEach(t => t.stop());
            voiceRecorderStream = null;
        }
        clearInterval(voiceRecordingTimerInterval);
        voiceRecordingTimerInterval = null;

        if (voiceRecordingCancelled || voiceRecorderChunks.length === 0) {
            voiceRecorderChunks = [];
            return;
        }

        const mimeType = voiceRecorder.mimeType || 'audio/webm';
        const blob = new Blob(voiceRecorderChunks, { type: mimeType });
        voiceRecorderChunks = [];

        const reader = new FileReader();
        reader.onload = () => {
            sendCustomChatMessage(`[FILE:audio.${(mimeType.split('/')[1] || 'webm').split(';')[0]}]\n` + reader.result, 'audio', '', true);
        };
        reader.readAsDataURL(blob);
    };

    voiceRecorder.start();
    voiceRecordingStartedAt = Date.now();

    const micBtn = document.getElementById('btn-chat-mic');
    if (micBtn) {
        micBtn.innerHTML = '<i class="fa-solid fa-stop"></i>';
        micBtn.style.color = 'var(--accent-danger)';
    }

    const textareaWrap = document.getElementById('chat-input-text');
    const recordingBar = document.getElementById('chat-recording-bar');
    if (textareaWrap) textareaWrap.style.display = 'none';
    if (recordingBar) recordingBar.style.display = 'flex';

    const timerEl = document.getElementById('chat-recording-timer');
    voiceRecordingTimerInterval = setInterval(() => {
        if (timerEl) timerEl.textContent = formatRecordingTime(Date.now() - voiceRecordingStartedAt);
    }, 250);
}

function stopVoiceRecording() {
    if (!voiceRecorder || voiceRecorder.state !== 'recording') return;
    voiceRecorder.stop();
    resetVoiceRecordingUI();
}

function cancelVoiceRecording() {
    if (!voiceRecorder || voiceRecorder.state !== 'recording') return;
    voiceRecordingCancelled = true;
    voiceRecorder.stop();
    resetVoiceRecordingUI();
}

function resetVoiceRecordingUI() {
    const micBtn = document.getElementById('btn-chat-mic');
    if (micBtn) {
        micBtn.innerHTML = '<i class="fa-solid fa-microphone"></i>';
        micBtn.style.color = '';
    }
    const textareaWrap = document.getElementById('chat-input-text');
    const recordingBar = document.getElementById('chat-recording-bar');
    if (textareaWrap) textareaWrap.style.display = 'block';
    if (recordingBar) recordingBar.style.display = 'none';
}

// ==========================================
// BIBLIOTECA DE ÁUDIOS (mensagens de voz salvas pra reenvio rápido)
// ==========================================
let cachedVoiceLibrary = [];

async function loadVoiceLibrary() {
    const listEl = document.getElementById('vl-list');
    if (!listEl) return;
    listEl.innerHTML = `<div style="text-align:center; padding: 1.5rem 0; color: var(--text-muted); font-size: 0.85rem;"><span class="amicro-loader"><span></span><span></span><span></span></span> Carregando...</div>`;

    try {
        const res = await fetch('/api/voice-library');
        const json = await res.json();
        cachedVoiceLibrary = json.items || [];
        renderVoiceLibraryList();
    } catch (e) {
        listEl.innerHTML = `<div style="text-align:center; padding: 1.5rem 0; color: var(--accent-danger); font-size: 0.85rem;">Falha ao carregar a biblioteca.</div>`;
    }
}

function renderVoiceLibraryList() {
    const listEl = document.getElementById('vl-list');
    if (!listEl) return;

    if (cachedVoiceLibrary.length === 0) {
        listEl.innerHTML = `<div style="text-align:center; padding: 1.5rem 0; color: var(--text-muted); font-size: 0.85rem;">Nenhum áudio salvo ainda. Grave um acima.</div>`;
        return;
    }

    const inpStyle = 'background: var(--bg-card); border: 1px solid var(--border-color); color: var(--text-main); padding: 0.45rem 0.6rem; border-radius: 6px; outline: none; font-size: 0.82rem;';
    listEl.innerHTML = cachedVoiceLibrary.map(item => {
        const nomeJson = escapeHtml(JSON.stringify(item.nome));
        const cmdBadge = item.comando
            ? `<span style="font-size: 0.72rem; font-weight: 700; color: var(--accent-success); background: rgba(16,185,129,0.12); border: 1px solid rgba(16,185,129,0.3); padding: 1px 6px; border-radius: 5px; flex-shrink: 0;">/${escapeHtml(item.comando)}</span>`
            : '';
        return `
        <div style="background: var(--bg-main); border: 1px solid var(--border-color); border-radius: 10px; padding: 0.7rem 0.9rem; display: flex; flex-direction: column; gap: 0.5rem;">
            <div id="vl-view-${item.id}" style="display: flex; align-items: center; justify-content: space-between; gap: 0.6rem;">
                <div style="display: flex; align-items: center; gap: 0.5rem; min-width: 0;">
                    <span style="font-weight: 600; font-size: 0.88rem; color: var(--text-main); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(item.nome)}</span>
                    ${cmdBadge}
                </div>
                <div style="display: flex; gap: 0.4rem; flex-shrink: 0;">
                    <button type="button" onclick="sendFromLibrary('${item.id}', ${nomeJson})" title="Enviar na conversa atual" ${window.currentActiveChat ? '' : 'disabled'}
                        style="background: var(--accent-success); border: none; color: #fff; padding: 0.35rem 0.6rem; border-radius: 6px; cursor: pointer; font-size: 0.78rem; opacity: ${window.currentActiveChat ? '1' : '0.5'};">
                        <i class="fa-solid fa-paper-plane"></i>
                    </button>
                    <button type="button" onclick="toggleLibraryAudioEdit('${item.id}', true)" title="Renomear / definir comando"
                        style="background: var(--bg-card); border: 1px solid var(--border-color); color: var(--text-muted); padding: 0.35rem 0.6rem; border-radius: 6px; cursor: pointer; font-size: 0.78rem;">
                        <i class="fa-solid fa-pen"></i>
                    </button>
                    <button type="button" onclick="deleteLibraryAudio('${item.id}')" title="Excluir"
                        style="background: var(--bg-card); border: 1px solid var(--border-color); color: var(--accent-danger); padding: 0.35rem 0.6rem; border-radius: 6px; cursor: pointer; font-size: 0.78rem;">
                        <i class="fa-solid fa-trash"></i>
                    </button>
                </div>
            </div>
            <div id="vl-edit-${item.id}" style="display: none; flex-direction: column; gap: 0.4rem;">
                <input type="text" id="vl-edit-nome-${item.id}" value="${escapeHtml(item.nome)}" placeholder="Nome do áudio" style="${inpStyle}">
                <div style="display: flex; align-items: center; gap: 0.35rem;">
                    <span style="color: var(--accent-success); font-weight: 700; font-size: 0.9rem;">/</span>
                    <input type="text" id="vl-edit-cmd-${item.id}" value="${escapeHtml(item.comando || '')}" placeholder="comando (opcional, ex: bemvindo)" style="${inpStyle} flex: 1;">
                </div>
                <div style="display: flex; gap: 0.4rem; justify-content: flex-end;">
                    <button type="button" onclick="toggleLibraryAudioEdit('${item.id}', false)" class="btn-secondary" style="padding: 0.35rem 0.75rem; font-size: 0.78rem;">Cancelar</button>
                    <button type="button" onclick="updateLibraryAudio('${item.id}')" class="btn-primary" style="padding: 0.35rem 0.75rem; font-size: 0.78rem;"><i class="fa-solid fa-check"></i> Salvar</button>
                </div>
            </div>
            <audio controls preload="none" src="/api/voice-library/${encodeURIComponent(item.id)}/audio" style="width: 100%; height: 32px;"></audio>
        </div>`;
    }).join('');
}

function toggleLibraryAudioEdit(id, on) {
    const view = document.getElementById('vl-view-' + id);
    const edit = document.getElementById('vl-edit-' + id);
    if (!view || !edit) return;
    view.style.display = on ? 'none' : 'flex';
    edit.style.display = on ? 'flex' : 'none';
    if (on) { const n = document.getElementById('vl-edit-nome-' + id); if (n) { n.focus(); n.select(); } }
}

async function updateLibraryAudio(id) {
    const nome = (document.getElementById('vl-edit-nome-' + id)?.value || '').trim();
    const comando = (document.getElementById('vl-edit-cmd-' + id)?.value || '').trim();
    if (!nome) { alert('O nome não pode ficar vazio.'); return; }
    try {
        const res = await fetch('/api/voice-library/' + encodeURIComponent(id), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nome, comando })
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao salvar');
        if (typeof showToast === 'function') showToast('Áudio atualizado.', 'success');
        await loadVoiceLibrary();
    } catch (e) {
        alert(e.message);
    }
}

async function sendFromLibrary(id, nome) {
    if (!window.currentActiveChat) return;
    try {
        const res = await fetch(`/api/voice-library/${encodeURIComponent(id)}/audio`);
        if (!res.ok) throw new Error('Não foi possível carregar esse áudio.');
        const blob = await res.blob();

        const reader = new FileReader();
        reader.onload = () => {
            closeQuickRepliesModal();
            const popup = document.getElementById('quick-replies-popup');
            if (popup) popup.style.display = 'none';
            sendCustomChatMessage(`[FILE:${nome}.ogg]\n` + reader.result, nome, '', true);
        };
        reader.readAsDataURL(blob);
    } catch (e) {
        alert(e.message);
    }
}

async function deleteLibraryAudio(id) {
    if (!await customConfirm('Excluir este áudio da biblioteca?', 'Excluir Áudio')) return;
    try {
        const res = await fetch(`/api/voice-library/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error((await res.json()).error || 'Erro ao excluir');
        await loadVoiceLibrary();
    } catch (e) {
        alert(e.message);
    }
}

// --- Gravação dedicada pra salvar na biblioteca (estado separado da gravação do chat) ---
let vlRecorder = null;
let vlRecorderChunks = [];
let vlRecorderStream = null;
let vlRecordingStartedAt = null;
let vlRecordingTimerInterval = null;
let vlRecordingCancelled = false;
let vlPendingBlob = null;
let vlPendingDurationSeconds = null;

async function startLibraryRecording() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        alert('Seu navegador não suporta gravação de áudio.');
        return;
    }
    try {
        vlRecorderStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
        alert('Não foi possível acessar o microfone. Verifique a permissão do navegador.');
        return;
    }

    vlRecordingCancelled = false;
    vlRecorderChunks = [];

    const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
    const supportedMime = mimeCandidates.find(m => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m));

    try {
        vlRecorder = supportedMime ? new MediaRecorder(vlRecorderStream, { mimeType: supportedMime }) : new MediaRecorder(vlRecorderStream);
    } catch (e) {
        alert('Não foi possível iniciar a gravação neste navegador.');
        vlRecorderStream.getTracks().forEach(t => t.stop());
        vlRecorderStream = null;
        return;
    }

    vlRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) vlRecorderChunks.push(e.data);
    };

    vlRecorder.onstop = () => {
        if (vlRecorderStream) {
            vlRecorderStream.getTracks().forEach(t => t.stop());
            vlRecorderStream = null;
        }
        clearInterval(vlRecordingTimerInterval);
        vlRecordingTimerInterval = null;

        document.getElementById('vl-record-active').style.display = 'none';

        if (vlRecordingCancelled || vlRecorderChunks.length === 0) {
            vlRecorderChunks = [];
            document.getElementById('vl-idle-actions').style.display = 'flex';
            return;
        }

        const mimeType = vlRecorder.mimeType || 'audio/webm';
        vlPendingBlob = new Blob(vlRecorderChunks, { type: mimeType });
        vlPendingDurationSeconds = Math.round((Date.now() - vlRecordingStartedAt) / 1000);
        vlRecorderChunks = [];

        const namingEl = document.getElementById('vl-record-naming');
        const nameInput = document.getElementById('vl-record-name-input');
        if (nameInput) { nameInput.value = ''; nameInput.focus(); }
        if (namingEl) namingEl.style.display = 'flex';
    };

    vlRecorder.start();
    vlRecordingStartedAt = Date.now();

    document.getElementById('vl-idle-actions').style.display = 'none';
    document.getElementById('vl-record-active').style.display = 'flex';

    const timerEl = document.getElementById('vl-record-timer');
    vlRecordingTimerInterval = setInterval(() => {
        if (timerEl) timerEl.textContent = formatRecordingTime(Date.now() - vlRecordingStartedAt);
    }, 250);
}

function stopLibraryRecording() {
    if (!vlRecorder || vlRecorder.state !== 'recording') return;
    vlRecorder.stop();
}

function cancelLibraryRecording() {
    if (!vlRecorder || vlRecorder.state !== 'recording') return;
    vlRecordingCancelled = true;
    vlRecorder.stop();
}

function discardLibraryRecording() {
    vlPendingBlob = null;
    vlPendingDurationSeconds = null;
    document.getElementById('vl-record-naming').style.display = 'none';
    document.getElementById('vl-idle-actions').style.display = 'flex';
}

// Upload de arquivo do computador — reaproveita a mesma etapa de "dar um nome
// e salvar" da gravação; a conversão pro formato de voz nativa (OGG/Opus)
// acontece no servidor, igual pra qualquer áudio gravado no navegador.
function handleLibraryFileUpload(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    input.value = '';

    vlPendingBlob = file;
    vlPendingDurationSeconds = null;

    document.getElementById('vl-idle-actions').style.display = 'none';
    const namingEl = document.getElementById('vl-record-naming');
    const nameInput = document.getElementById('vl-record-name-input');
    if (nameInput) {
        nameInput.value = file.name.replace(/\.[^.]+$/, '');
        nameInput.focus();
        nameInput.select();
    }
    if (namingEl) namingEl.style.display = 'flex';
}

async function saveLibraryRecording() {
    if (!vlPendingBlob) return;
    const nameInput = document.getElementById('vl-record-name-input');
    const nome = nameInput ? nameInput.value.trim() : '';
    if (!nome) {
        alert('Digite um nome pra esse áudio.');
        return;
    }
    const comando = (document.getElementById('vl-record-cmd-input')?.value || '').trim();

    const reader = new FileReader();
    reader.onload = async () => {
        try {
            const res = await fetch('/api/voice-library', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ nome, comando, audio: reader.result, duration_seconds: vlPendingDurationSeconds })
            });
            const json = await res.json();
            if (!res.ok) throw new Error(json.error || 'Erro ao salvar áudio');

            vlPendingBlob = null;
            vlPendingDurationSeconds = null;
            if (document.getElementById('vl-record-cmd-input')) document.getElementById('vl-record-cmd-input').value = '';
            document.getElementById('vl-record-naming').style.display = 'none';
            document.getElementById('vl-idle-actions').style.display = 'flex';
            if (typeof showToast === 'function') showToast('Áudio salvo na biblioteca!', 'success');
            await loadVoiceLibrary();
        } catch (e) {
            alert(e.message);
        }
    };
    reader.readAsDataURL(vlPendingBlob);
}

function handleChatFileUpload(input, type) {
    const files = Array.from((input && input.files) || []);
    if (input) input.value = '';
    if (!files.length || !window.currentActiveChat) return;
    adicionarAnexos(files);
}

// ==========================================
// PRÉVIA DE ANEXOS ESTILO WHATSAPP
// Anexar imagem/documento ou colar (Ctrl+V) abre uma tela que cobre o chat:
// prévia grande, legenda por arquivo, miniaturas com "+" pra juntar mais e o
// botão de enviar (manda todos, um por mensagem, na ordem).
// ==========================================
const ANEXOS_MAX = 10;
let anexosPendentes = [];   // [{ id, nome, tipo: 'image'|'document', dataUrl, tamanho, legenda }]
let anexoAtual = 0;
let anexosTelefone = null;  // conversa em que a prévia foi aberta
let anexosEnviando = false;

function previaAnexosAberta() {
    const el = document.getElementById('wa-anexo-previa');
    return !!(el && el.style.display !== 'none');
}

function lerArquivoComoDataUrl(file) {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(r.error);
        r.readAsDataURL(file);
    });
}

function tamanhoLegivel(bytes) {
    if (!bytes && bytes !== 0) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1).replace('.', ',') + ' MB';
}

async function adicionarAnexos(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length || !window.currentActiveChat) return;
    if (!previaAnexosAberta()) {
        anexosPendentes = [];
        anexoAtual = 0;
        anexosTelefone = window.currentActiveChat.phone;
    }
    const livres = ANEXOS_MAX - anexosPendentes.length;
    if (livres <= 0) { showToast(`No máximo ${ANEXOS_MAX} arquivos por vez.`, 'error'); return; }
    if (files.length > livres) showToast(`Só entraram ${livres} — o limite é ${ANEXOS_MAX} arquivos por vez.`, 'error');

    const primeiroNovo = anexosPendentes.length;
    for (const file of files.slice(0, livres)) {
        try {
            const dataUrl = await lerArquivoComoDataUrl(file);
            anexosPendentes.push({
                id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
                nome: file.name || 'arquivo',
                tipo: (file.type || '').startsWith('image/') ? 'image' : 'document',
                dataUrl,
                tamanho: file.size,
                legenda: ''
            });
        } catch (e) {
            showToast(`Não consegui ler o arquivo ${file.name || ''}.`, 'error');
        }
    }
    if (anexosPendentes.length === 0) return;
    anexoAtual = Math.min(primeiroNovo, anexosPendentes.length - 1);
    const el = document.getElementById('wa-anexo-previa');
    if (el) el.style.display = 'flex';
    renderPreviaAnexos();
    const leg = document.getElementById('wap-legenda-input');
    if (leg) leg.focus();
}

function renderPreviaAnexos() {
    const atual = anexosPendentes[anexoAtual];
    if (!atual) { fecharPreviaAnexos(); return; }
    const palco = document.getElementById('wap-palco');
    const nome = document.getElementById('wap-nome');
    const leg = document.getElementById('wap-legenda-input');
    const minis = document.getElementById('wap-miniaturas');
    const enviar = document.getElementById('wap-enviar');

    if (nome) nome.textContent = atual.nome;
    if (palco) {
        palco.innerHTML = atual.tipo === 'image'
            ? `<img src="${atual.dataUrl}" alt="${escapeHtml(atual.nome)}">`
            : `<div class="wap-doc"><i class="fa-solid fa-file-lines"></i><strong>${escapeHtml(atual.nome)}</strong><span>${escapeHtml(tamanhoLegivel(atual.tamanho))}</span></div>`;
    }
    if (leg && leg.value !== atual.legenda) leg.value = atual.legenda;
    if (minis) {
        minis.innerHTML = anexosPendentes.map((a, i) => `
            <div class="wap-mini${i === anexoAtual ? ' ativo' : ''}" role="button" tabindex="0" title="${escapeHtml(a.nome)}"
                onclick="selecionarAnexo(${i})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();selecionarAnexo(${i});}">
                ${a.tipo === 'image' ? `<img src="${a.dataUrl}" alt="">` : '<i class="fa-solid fa-file-lines"></i>'}
                <button type="button" class="wap-mini-x" title="Remover" aria-label="Remover ${escapeHtml(a.nome)}"
                    onclick="event.stopPropagation(); removerAnexo(${i})"><i class="fa-solid fa-xmark"></i></button>
            </div>`).join('') +
            (anexosPendentes.length < ANEXOS_MAX
                ? `<button type="button" class="wap-mais" title="Adicionar arquivo" aria-label="Adicionar arquivo" onclick="document.getElementById('wap-mais-input').click()"><i class="fa-solid fa-plus"></i></button>`
                : '');
    }
    if (enviar) {
        const n = anexosPendentes.length;
        enviar.innerHTML = '<i class="fa-solid fa-paper-plane"></i>' + (n > 1 ? `<span class="wap-contador">${n}</span>` : '');
        enviar.disabled = anexosEnviando;
    }
}

function selecionarAnexo(i) {
    if (i < 0 || i >= anexosPendentes.length) return;
    anexoAtual = i;
    renderPreviaAnexos();
    const leg = document.getElementById('wap-legenda-input');
    if (leg) leg.focus();
}

function removerAnexo(i) {
    anexosPendentes.splice(i, 1);
    if (!anexosPendentes.length) { fecharPreviaAnexos(); return; }
    if (anexoAtual >= anexosPendentes.length) anexoAtual = anexosPendentes.length - 1;
    else if (i < anexoAtual) anexoAtual--;
    renderPreviaAnexos();
}

function legendaAnexoMudou(valor) {
    const a = anexosPendentes[anexoAtual];
    if (a) a.legenda = valor;
}

function teclaLegendaAnexo(ev) {
    if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); enviarAnexosPendentes(); }
}

function fecharPreviaAnexos() {
    const el = document.getElementById('wa-anexo-previa');
    if (el) el.style.display = 'none';
    anexosPendentes = [];
    anexoAtual = 0;
    anexosTelefone = null;
    const campo = document.getElementById('chat-input-text');
    if (campo && campo.offsetParent) campo.focus();
}

async function enviarAnexosPendentes() {
    if (anexosEnviando || !anexosPendentes.length) return;
    if (!window.currentActiveChat || window.currentActiveChat.phone !== anexosTelefone) {
        fecharPreviaAnexos();
        showToast('A conversa mudou — os anexos não foram enviados.', 'error');
        return;
    }
    const fila = anexosPendentes.slice();
    anexosEnviando = true;
    fecharPreviaAnexos();
    try {
        for (const a of fila) {
            if (!window.currentActiveChat) break;
            const texto = (a.legenda || '').trim();
            // Mesma regra de antes: imagem leva a assinatura mesmo sem legenda;
            // documento só leva legenda (com assinatura) se alguém escreveu.
            let caption = '';
            if (texto) caption = appendAttendantSignature(texto);
            else if (a.tipo === 'image') caption = getAttendantSignature();
            const payload = (caption ? `[CAPTION:${caption}]\n` : '') + `[FILE:${a.nome}]\n` + a.dataUrl;
            await sendCustomChatMessage(payload, a.nome, caption);
        }
    } finally {
        anexosEnviando = false;
    }
}

// Esc fecha a prévia (antes do Esc que fecha a conversa).
document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && previaAnexosAberta()) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        fecharPreviaAnexos();
    }
}, true);

function getAttendantStorageKey(key) {
    let u = (typeof loggedUser !== 'undefined' && loggedUser && loggedUser.username) ? loggedUser.username : null;
    if (!u) {
        try {
            const saved = JSON.parse(localStorage.getItem('crm_user'));
            if (saved) u = saved.username;
        } catch(e) {}
    }
    return u ? `${key}_${u}` : key;
}

function getAttendantSignature() {
    const isEnabled = localStorage.getItem(getAttendantStorageKey('crm_auto_signature_enabled')) !== 'false';
    if (!isEnabled) return '';

    let displayName = localStorage.getItem(getAttendantStorageKey('crm_attendant_display_name'));
    if (!displayName) {
        if (typeof loggedUser !== 'undefined' && loggedUser) {
            displayName = loggedUser.nome || loggedUser.name || loggedUser.username || 'Fabrício';
        } else {
            try {
                const saved = JSON.parse(localStorage.getItem('crm_user'));
                if (saved) displayName = saved.nome || saved.name || saved.username || 'Fabrício';
            } catch(e) {}
        }
    }
    
    if (!displayName) displayName = 'Fabrício';
    displayName = displayName.charAt(0).toUpperCase() + displayName.slice(1);

    const clinicName = localStorage.getItem(getAttendantStorageKey('crm_clinic_name')) || 'Natuclinic';

    return `_${displayName} – ${clinicName}_`;
}

// A mensagem do paciente vem primeiro, a assinatura entra depois — não antes.
function appendAttendantSignature(text) {
    const signature = getAttendantSignature();
    if (!signature) return text;
    return `${text}\n\n${signature}`;
}

let activeSettingsTab = 'crm';
let isFetchingWaProfile = false;
let hasLoadedWaProfile = false;

function switchSettingsTab(tab) {
    activeSettingsTab = tab;

    const tabs = {
        crm: { tabEl: document.getElementById('settings-tab-crm'), panelEl: document.getElementById('settings-panel-crm') },
        whatsapp: { tabEl: document.getElementById('settings-tab-whatsapp'), panelEl: document.getElementById('settings-panel-whatsapp') },
        unidades: { tabEl: document.getElementById('settings-tab-unidades'), panelEl: document.getElementById('settings-panel-unidades') },
        numeros: { tabEl: document.getElementById('settings-tab-numeros'), panelEl: document.getElementById('settings-panel-numeros') }
    };

    Object.entries(tabs).forEach(([key, { tabEl, panelEl }]) => {
        const isActive = key === tab;
        if (tabEl) {
            tabEl.classList.toggle('active', isActive);
            tabEl.style.borderBottom = isActive ? '2px solid var(--accent-success)' : '2px solid transparent';
            tabEl.style.color = isActive ? 'var(--accent-success)' : 'var(--text-muted)';
        }
        if (panelEl) panelEl.style.display = isActive ? 'flex' : 'none';
    });

    if (tab === 'whatsapp') {
        fetchWhatsAppBusinessProfile();
    } else if (tab === 'unidades') {
        loadUnidades();
    } else if (tab === 'numeros') {
        waCarregarNumeros();
    }
}

// Cartão do topo da aba "Perfil do WhatsApp": como o paciente vê a clínica.
const WA_QUALIDADE = {
    GREEN: { txt: 'Alta', cls: 'is-verde', dica: 'Número saudável: poucos bloqueios e denúncias.' },
    YELLOW: { txt: 'Média', cls: 'is-amarelo', dica: 'Atenção: aumentaram bloqueios ou denúncias. Reveja mensagens em massa e templates.' },
    RED: { txt: 'Baixa', cls: 'is-vermelho', dica: 'Risco de restrição: muitos bloqueios ou denúncias. Pare envios em massa até melhorar.' },
};
function waPerfilCartao(perfil, numero) {
    const el = document.getElementById('wa-perfil-cartao');
    if (!el) return;
    const nome = (numero && numero.verified_name) || 'Perfil comercial';
    const tel = (numero && numero.display_phone_number) || '';
    const q = numero && WA_QUALIDADE[numero.quality_rating];
    const foto = perfil && perfil.profile_picture_url;
    const fotoHTML = foto
        ? `<img class="wa-perfil__foto" src="${escapeHtml(foto)}" alt="Foto de perfil" referrerpolicy="no-referrer" onerror="this.outerHTML = '&lt;div class=&quot;wa-perfil__foto wa-perfil__foto--vazia&quot;&gt;&lt;i class=&quot;fa-solid fa-store&quot;&gt;&lt;/i&gt;&lt;/div&gt;'">`
        : '<div class="wa-perfil__foto wa-perfil__foto--vazia"><i class="fa-solid fa-store"></i></div>';
    const recado = perfil && perfil.about ? escapeHtml(perfil.about) : '<span class="wa-perfil__vazio">Sem recado</span>';
    el.innerHTML = `
        ${fotoHTML}
        <div class="wa-perfil__info">
            <div class="wa-perfil__nome">${escapeHtml(nome)}${numero && numero.name_status === 'APPROVED' ? ' <i class="fa-solid fa-circle-check wa-perfil__ok" title="Nome aprovado pela Meta"></i>' : ''}</div>
            ${tel ? `<div class="wa-perfil__tel"><i class="fa-solid fa-phone"></i> ${escapeHtml(tel)} <button type="button" class="wa-perfil__copiar" title="Copiar número" onclick="navigator.clipboard.writeText('${escapeHtml(tel)}'); if (typeof showToast === 'function') showToast('Número copiado.', 'success');"><i class="fa-regular fa-copy"></i></button></div>` : ''}
            <div class="wa-perfil__recado">${recado}</div>
        </div>
        ${q ? `<div class="wa-perfil__qualidade ${q.cls}" title="${escapeHtml(q.dica)}"><span class="wa-perfil__ponto"></span>Qualidade ${q.txt}</div>` : ''}
    `;
    el.style.display = 'flex';
}
function waPerfilContarRecado() {
    const i = document.getElementById('setting-wa-about');
    const c = document.getElementById('setting-wa-about-conta');
    if (i && c) c.textContent = `${i.value.length}/139`;
}

async function fetchWhatsAppBusinessProfile() {
    if (isFetchingWaProfile || hasLoadedWaProfile) return;
    isFetchingWaProfile = true;
    
    const loadingEl = document.getElementById('wa-profile-loading');
    const formEl = document.getElementById('wa-profile-form');
    
    if (loadingEl) {
        loadingEl.style.display = 'flex';
        loadingEl.innerHTML = `
            <span class="amicro-loader" style="font-size: 1.5rem; color: var(--accent-success);"><span></span><span></span><span></span></span>
            <span>Buscando informações comerciais na Meta API...</span>
        `;
    }
    if (formEl) formEl.style.display = 'none';
    
    try {
        const res = await fetch('/api/whatsapp/business-profile');
        const json = await res.json();
        
        if (json.success && json.data) {
            const data = json.data;
            
            const addrInput = document.getElementById('setting-wa-address');
            const descInput = document.getElementById('setting-wa-description');
            const emailInput = document.getElementById('setting-wa-email');
            const web1Input = document.getElementById('setting-wa-website-1');
            const web2Input = document.getElementById('setting-wa-website-2');
            const verticalSelect = document.getElementById('setting-wa-vertical');
            
            waPerfilCartao(data, json.numero);
            const aboutInput = document.getElementById('setting-wa-about');
            if (aboutInput) { aboutInput.value = data.about || ''; waPerfilContarRecado(); }
            if (addrInput) addrInput.value = data.address || '';
            if (descInput) descInput.value = data.description || '';
            if (emailInput) emailInput.value = data.email || '';
            if (verticalSelect) verticalSelect.value = data.vertical || 'OTHER';
            
            if (Array.isArray(data.websites)) {
                if (web1Input) web1Input.value = data.websites[0] || '';
                if (web2Input) web2Input.value = data.websites[1] || '';
            } else {
                if (web1Input) web1Input.value = '';
                if (web2Input) web2Input.value = '';
            }
            
            hasLoadedWaProfile = true;
            if (loadingEl) loadingEl.style.display = 'none';
            if (formEl) formEl.style.display = 'flex';
        } else {
            throw new Error(json.error || 'Erro ao carregar dados do perfil');
        }
    } catch(e) {
        console.error("Erro ao carregar perfil do WhatsApp:", e);
        if (loadingEl) {
            loadingEl.innerHTML = `
                <div style="color: var(--accent-danger); display: flex; flex-direction: column; gap: 0.5rem; align-items: center; justify-content: center; padding: 1rem;">
                    <i class="fa-solid fa-triangle-exclamation" style="font-size: 1.5rem; margin-bottom: 0.2rem;"></i>
                    <span>Falha ao carregar perfil: ${e.message}</span>
                    <button type="button" onclick="hasLoadedWaProfile=false; isFetchingWaProfile=false; fetchWhatsAppBusinessProfile()" style="margin-top: 0.5rem; background: var(--accent-success); border: none; color: #fff; padding: 0.4rem 0.8rem; border-radius: 6px; font-size: 0.8rem; cursor: pointer; font-weight: 600;"><i class="fa-solid fa-rotate-right"></i> Tentar Novamente</button>
                </div>
            `;
        }
    } finally {
        isFetchingWaProfile = false;
    }
}

function openSettingsModal() {
    const modal = document.getElementById('modal-settings');
    if (!modal) return;

    // Reseta abas e estados
    switchSettingsTab('crm');
    hasLoadedWaProfile = false;
    isFetchingWaProfile = false;

    let savedName = localStorage.getItem(getAttendantStorageKey('crm_attendant_display_name'));
    if (!savedName) {
        if (typeof loggedUser !== 'undefined' && loggedUser) {
            savedName = loggedUser.nome || loggedUser.name || loggedUser.username || '';
        } else {
            try {
                const saved = JSON.parse(localStorage.getItem('crm_user'));
                if (saved) savedName = saved.nome || saved.name || saved.username || '';
            } catch(e) {}
        }
    }

    const nameInput = document.getElementById('setting-attendant-name');
    const clinicInput = document.getElementById('setting-clinic-name');
    const autoSigCheck = document.getElementById('setting-auto-signature');

    if (nameInput) nameInput.value = savedName || (typeof loggedUser !== 'undefined' && loggedUser ? (loggedUser.nome || loggedUser.username) : 'Fabrício');
    if (clinicInput) clinicInput.value = localStorage.getItem(getAttendantStorageKey('crm_clinic_name')) || 'Natuclinic';
    if (autoSigCheck) autoSigCheck.checked = localStorage.getItem(getAttendantStorageKey('crm_auto_signature_enabled')) !== 'false';

    updateSignaturePreview();
    modal.style.display = 'flex';
    modal.classList.add('active');
}

function closeSettingsModal() {
    const modal = document.getElementById('modal-settings');
    if (modal) {
        modal.classList.remove('active');
        modal.style.display = 'none';
    }
}

function updateSignaturePreview() {
    const nameInput = document.getElementById('setting-attendant-name');
    const clinicInput = document.getElementById('setting-clinic-name');
    const autoSigCheck = document.getElementById('setting-auto-signature');
    const previewBox = document.getElementById('signature-preview-box');

    if (!previewBox) return;

    const greeting = "Olá! Como posso te ajudar hoje?";
    const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

    const isEnabled = autoSigCheck ? autoSigCheck.checked : true;
    if (!isEnabled) {
        previewBox.textContent = greeting;
        return;
    }

    const name = (nameInput && nameInput.value.trim()) ? nameInput.value.trim() : 'Fabrício';
    const clinic = (clinicInput && clinicInput.value.trim()) ? clinicInput.value.trim() : 'Natuclinic';

    // Prévia já renderiza o itálico como o WhatsApp faria com _texto_
    previewBox.innerHTML = `${esc(greeting)}<br><br><em style="opacity:.92;">${esc(name)} – ${esc(clinic)}</em>`;
}

async function saveCRMSettings() {
    const nameInput = document.getElementById('setting-attendant-name');
    const clinicInput = document.getElementById('setting-clinic-name');
    const autoSigCheck = document.getElementById('setting-auto-signature');

    // Se a aba carregou e editamos o perfil do WhatsApp, tenta salvar na Meta primeiro
    if (hasLoadedWaProfile) {
        const saveBtn = document.querySelector('button[onclick="saveCRMSettings()"]');
        const origText = saveBtn ? saveBtn.innerHTML : '';
        if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.innerHTML = '<span class="amicro-loader"><span></span><span></span><span></span></span> Salvando Meta API...';
        }
        
        try {
            const addr = document.getElementById('setting-wa-address')?.value.trim() || '';
            const desc = document.getElementById('setting-wa-description')?.value.trim() || '';
            const email = document.getElementById('setting-wa-email')?.value.trim() || '';
            const web1 = document.getElementById('setting-wa-website-1')?.value.trim() || '';
            const web2 = document.getElementById('setting-wa-website-2')?.value.trim() || '';
            const vertical = document.getElementById('setting-wa-vertical')?.value || 'OTHER';
            const about = document.getElementById('setting-wa-about')?.value.trim() || '';
            
            const websites = [];
            if (web1) websites.push(web1);
            if (web2) websites.push(web2);
            
            const res = await fetch('/api/whatsapp/business-profile', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    address: addr,
                    description: desc,
                    email: email,
                    vertical: vertical,
                    websites: websites,
                    about: about
                })
            });
            const json = await res.json();
            
            if (!res.ok || !json.success) {
                throw new Error(json.error || 'Erro desconhecido');
            }
            
            if (typeof showToast === 'function') {
                showToast('Perfil comercial do WhatsApp atualizado com sucesso!', 'success');
            }
        } catch(e) {
            console.error("Erro ao salvar perfil comercial do WhatsApp na Meta:", e);
            if (typeof showToast === 'function') {
                showToast('Erro ao salvar na Meta: ' + e.message, 'danger');
            } else {
                alert('Erro ao salvar na Meta: ' + e.message);
            }
            if (saveBtn) {
                saveBtn.disabled = false;
                saveBtn.innerHTML = origText;
            }
            return; // Impede fechar o modal
        }
    }

    if (nameInput) localStorage.setItem(getAttendantStorageKey('crm_attendant_display_name'), nameInput.value.trim());
    if (clinicInput) localStorage.setItem(getAttendantStorageKey('crm_clinic_name'), clinicInput.value.trim());
    if (autoSigCheck) localStorage.setItem(getAttendantStorageKey('crm_auto_signature_enabled'), autoSigCheck.checked ? 'true' : 'false');

    closeSettingsModal();
    
    // Só exibe a toast se não tiver mostrado antes pelo perfil do WhatsApp (para não duplicar)
    if (!hasLoadedWaProfile) {
        if (typeof showToast === 'function') {
            showToast('Configurações do atendente salvas com sucesso!', 'success');
        } else {
            alert('Configurações do atendente salvas com sucesso!');
        }
    }
}

// ==========================================
// CAMPANHAS (Origem de Leads / UTMs)
// ==========================================
let cachedCampaigns = [];
let cachedOrigens = [];
let editingCampaignId = null;
// Período das métricas da tela de UTMs (null = todo o período).
let utmPeriodDias = 30;

function campaignCanalLabel(canal) {
    return { fisico: 'QR e panfleto', google: 'Google Ads', instagram: 'Instagram', site: 'Site' }[canal] || canal;
}

function campaignCanalIcon(canal) {
    return {
        fisico: 'fa-solid fa-qrcode',
        google: 'fa-brands fa-google',
        instagram: 'fa-brands fa-instagram',
        site: 'fa-solid fa-globe'
    }[canal] || 'fa-solid fa-bullhorn';
}

function fmtMoney(v) {
    return 'R$ ' + (parseFloat(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
}

// O canal é só onde a campanha aparece (para agrupar e filtrar). O que decide como a
// origem é rastreada é o destino: WhatsApp (frase-gatilho) ou página (UTM).
function onCampaignCanalChange() {
    const canal = document.getElementById('new-campaign-canal')?.value;
    document.querySelectorAll('.utm-channel-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.canal === canal);
    });
    updateCampaignPreview();
}

function pickCampaignCanal(canal) {
    const select = document.getElementById('new-campaign-canal');
    if (select) select.value = canal;
    onCampaignCanalChange();
}

function pickCampaignDestino(tipo) {
    const input = document.getElementById('new-campaign-destino-tipo');
    if (input) input.value = tipo;
    document.querySelectorAll('#campaign-destino-seg button').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.destino === tipo);
    });
    const wa = document.getElementById('campaign-fields-whatsapp');
    const pg = document.getElementById('campaign-fields-pagina');
    if (wa) wa.style.display = tipo === 'whatsapp' ? 'block' : 'none';
    if (pg) pg.style.display = tipo === 'pagina' ? 'block' : 'none';
    updateCampaignPreview();
}

// Mostra a mensagem que já chega escrita no WhatsApp (o servidor usa a frase como texto do link).
function updateCampaignPreview() {
    const box = document.getElementById('campaign-trigger-preview');
    if (!box) return;
    const nome = document.getElementById('new-campaign-nome')?.value.trim();
    const trigger = document.getElementById('new-campaign-trigger')?.value.trim();
    const msg = trigger || `Olá! Vim de: ${nome || 'nome da campanha'}`;
    const canal = document.getElementById('new-campaign-canal')?.value;
    const extra = canal === 'fisico' ? ' O QR code e o link curto saem prontos na lista de campanhas.' : '';
    box.innerHTML = `<span class="utm-preview-label">Mensagem que já chega escrita</span><span class="utm-preview-msg">${escapeHtml(msg)}</span>${trigger ? '' : '<span class="utm-preview-note">Sem frase, o CRM usa esta mensagem automática.</span>'}${extra ? `<span class="utm-preview-note">${extra.trim()}</span>` : ''}`;
}

function utmPeriodText(dias) {
    return dias ? `últimos ${dias} dias` : 'todo o período';
}

function setUtmPeriod(dias) {
    utmPeriodDias = dias;
    document.querySelectorAll('#view-origem-leads .utm-period-bar .utm-seg button').forEach(btn => {
        btn.classList.toggle('active', String(btn.dataset.dias) === String(dias ?? ''));
    });
    loadCampaigns();
}

// Navegação por etapas (componente .utm-tabs / .utm-tabpanel) — escopo por container.
function switchStepTab(scopeSelector, name) {
    const scope = document.querySelector(scopeSelector);
    if (!scope) return;
    scope.querySelectorAll('.utm-tab').forEach(t => {
        t.classList.toggle('active', t.dataset.utmTab === name);
    });
    scope.querySelectorAll('.utm-tabpanel').forEach(p => {
        p.classList.toggle('active', p.dataset.utmPanel === name);
    });
}

// Tela de UTMs (Visão geral / Nova campanha / Campanhas / Integração)
function switchUtmTab(name) {
    switchStepTab('#view-origem-leads', name);
}

// Tela de Campanhas de Disparo (Templates / Novo disparo / Histórico)
function switchDispatchTab(name) {
    switchStepTab('#view-campanhas', name);
}

function toggleUtmSnippetPanel() {
    switchUtmTab('integration');
}

function copyUtmSnippet() {
    const code = document.getElementById('utm-snippet-code')?.innerText;
    if (!code) return;
    navigator.clipboard.writeText(code).then(() => {
        if (typeof showToast === 'function') showToast('Código copiado!', 'success');
    }).catch(() => {
        if (typeof showToast === 'function') showToast('Não foi possível copiar.', 'danger');
    });
}

async function loadCampaigns() {
    const listEl = document.getElementById('campaigns-list');
    if (!listEl) return;
    listEl.innerHTML = `<div style="text-align:center; padding: 1.5rem 0; color: var(--text-muted); font-size: 0.85rem;"><span class="amicro-loader"><span></span><span></span><span></span></span> Carregando campanhas...</div>`;

    const periodLabel = document.getElementById('utm-period-label');
    if (periodLabel) periodLabel.textContent = utmPeriodDias ? `Leads que entraram nos últimos ${utmPeriodDias} dias` : 'Todos os leads';

    try {
        const res = await fetch(utmPeriodDias ? `/api/campaigns?dias=${utmPeriodDias}` : '/api/campaigns');
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao carregar campanhas');

        cachedCampaigns = json.campaigns || [];
        cachedOrigens = json.origens || [];
        renderCampaignsList();
        renderUtmOverview();
        updateCampaignPreview();
    } catch (e) {
        console.error('Erro ao carregar campanhas:', e);
        listEl.innerHTML = `<div style="text-align:center; padding: 1.5rem 0; color: var(--accent-danger); font-size: 0.85rem;">Falha ao carregar campanhas: ${escapeHtml(e.message)}</div>`;
    }
}

async function loadMetaAdsReport() {
    const box = document.getElementById('meta-ads-report-list');
    if (!box) return;
    box.innerHTML = `<div style="text-align:center; padding: 1.5rem 0; color: var(--text-muted); font-size: 0.85rem;"><span class="amicro-loader"><span></span><span></span><span></span></span> Carregando...</div>`;
    try {
        const res = await fetch('/api/meta-ads/report');
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao carregar relatório.');
        const anuncios = json.anuncios || [];

        if (!anuncios.length) {
            box.innerHTML = `<div style="text-align:center; padding: 1.5rem 0; color: var(--text-muted); font-size: 0.85rem;">Nenhum lead com clique de anúncio Meta rastreado ainda.</div>`;
            return;
        }

        const capiBadge = (ok, total, label) => {
            const cor = ok >= total ? 'var(--accent-success)' : (ok > 0 ? 'var(--accent-warning)' : 'var(--text-muted)');
            return `<span style="color:${cor}; font-size:0.75rem;" title="${label}: ${ok} de ${total} eventos confirmados enviados pro Meta">${ok}/${total}</span>`;
        };

        box.innerHTML = `
            <div style="overflow-x:auto;">
            <table style="width:100%; border-collapse: collapse; font-size: 0.85rem;">
                <thead>
                    <tr style="text-align:left; color: var(--text-muted); border-bottom: 1px solid var(--border-color);">
                        <th style="padding: 0.5rem 0.6rem;">Anúncio (origem)</th>
                        <th style="padding: 0.5rem 0.6rem; text-align:center;">Leads</th>
                        <th style="padding: 0.5rem 0.6rem; text-align:center;">Agendados</th>
                        <th style="padding: 0.5rem 0.6rem; text-align:center;">Ganhos</th>
                        <th style="padding: 0.5rem 0.6rem; text-align:right;">Receita</th>
                        <th style="padding: 0.5rem 0.6rem; text-align:center;">CAPI Lead</th>
                        <th style="padding: 0.5rem 0.6rem; text-align:center;">CAPI Agend.</th>
                        <th style="padding: 0.5rem 0.6rem; text-align:center;">CAPI Ganho</th>
                    </tr>
                </thead>
                <tbody>
                    ${anuncios.map(a => `
                        <tr style="border-bottom: 1px solid var(--border-color);">
                            <td style="padding: 0.5rem 0.6rem; color: var(--text-main);">${escapeHtml(a.origem || 'Sem origem')}</td>
                            <td style="padding: 0.5rem 0.6rem; text-align:center;">${a.leads}</td>
                            <td style="padding: 0.5rem 0.6rem; text-align:center;">${a.agendados}</td>
                            <td style="padding: 0.5rem 0.6rem; text-align:center;">${a.ganhos}</td>
                            <td style="padding: 0.5rem 0.6rem; text-align:right;">${fmtMoney(a.receita || 0)}</td>
                            <td style="padding: 0.5rem 0.6rem; text-align:center;">${capiBadge(a.capi_lead_ok, a.leads, 'Lead')}</td>
                            <td style="padding: 0.5rem 0.6rem; text-align:center;">${capiBadge(a.capi_schedule_ok, a.agendados, 'Schedule')}</td>
                            <td style="padding: 0.5rem 0.6rem; text-align:center;">${capiBadge(a.capi_purchase_ok, a.ganhos, 'Purchase')}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
            </div>
        `;
    } catch (e) {
        console.error('Erro ao carregar relatório de anúncios Meta:', e);
        box.innerHTML = `<div style="text-align:center; padding: 1.5rem 0; color: var(--accent-danger); font-size: 0.85rem;">Falha ao carregar: ${escapeHtml(e.message)}</div>`;
    }
}

// Agrupa os leads do período por origem: cada campanha (pelo nome ou utm_campaign),
// todos os anúncios da Meta numa linha, o WhatsApp sem campanha e o que sobrar.
function buildUtmOriginRows() {
    const campaignByKey = new Map();
    cachedCampaigns.forEach(c => {
        [c.nome, c.utm_campaign].filter(Boolean).forEach(k => campaignByKey.set(k, c));
    });

    const rows = new Map();
    const add = (key, base, o) => {
        const r = rows.get(key) || { ...base, leads: 0, agendados: 0, ganhos: 0, receita: 0 };
        r.leads += Number(o.leads) || 0;
        r.agendados += Number(o.agendados) || 0;
        r.ganhos += Number(o.ganhos) || 0;
        r.receita += Number(o.receita) || 0;
        rows.set(key, r);
    };

    cachedOrigens.forEach(o => {
        const c = campaignByKey.get(o.origem);
        if (c) add(`c:${c.id}`, { tipo: 'campanha', nome: c.nome, canal: c.canal, arquivada: c.status === 'arquivada' }, o);
        else if (/^meta ads/i.test(o.origem)) add('meta', { tipo: 'meta', nome: 'Anúncios Meta', detalhe: 'Clique em anúncio que abre o WhatsApp' }, o);
        else if (o.origem === 'WhatsApp Orgânico') add('organico', { tipo: 'organico', nome: 'WhatsApp sem campanha', detalhe: 'Primeira mensagem sem frase-gatilho nem anúncio' }, o);
        else add(`o:${o.origem}`, { tipo: 'outra', nome: o.origem, detalhe: 'Origem gravada fora das campanhas' }, o);
    });

    // Campanhas ativas sem nenhum lead no período também aparecem (zeradas).
    cachedCampaigns.filter(c => c.status === 'ativa').forEach(c => {
        if (!rows.has(`c:${c.id}`)) rows.set(`c:${c.id}`, { tipo: 'campanha', nome: c.nome, canal: c.canal, leads: 0, agendados: 0, ganhos: 0, receita: 0 });
    });

    return [...rows.values()].sort((a, b) => b.leads - a.leads || a.nome.localeCompare(b.nome));
}

function utmPct(part, total) {
    if (!total) return '—';
    const p = (part / total) * 100;
    return `${p < 10 && p > 0 ? p.toFixed(1).replace('.', ',') : Math.round(p)}%`;
}

function utmNum(n) {
    return (Number(n) || 0).toLocaleString('pt-BR');
}

function renderUtmOverview() {
    const kpiBox = document.getElementById('utm-kpi-row');
    const tableBox = document.getElementById('utm-origin-table');
    const rows = buildUtmOriginRows();

    const total = rows.reduce((s, r) => s + r.leads, 0);
    const agendados = rows.reduce((s, r) => s + r.agendados, 0);
    const ganhos = rows.reduce((s, r) => s + r.ganhos, 0);
    const receita = rows.reduce((s, r) => s + r.receita, 0);
    const rastreados = rows.filter(r => r.tipo === 'campanha' || r.tipo === 'meta').reduce((s, r) => s + r.leads, 0);

    if (kpiBox) {
        const chips = [
            { label: 'Leads', value: utmNum(total), sub: utmPeriodText(utmPeriodDias) },
            { label: 'Com origem rastreada', value: utmPct(rastreados, total), sub: `${utmNum(rastreados)} por campanha ou anúncio` },
            { label: 'Agendados', value: utmNum(agendados), sub: 'no estágio Agendado do funil' },
            { label: 'Vendas', value: utmNum(ganhos), sub: receita > 0 ? fmtMoney(receita) : 'sem valor registrado' }
        ];
        kpiBox.innerHTML = chips.map(c => `
            <div class="utm-kpi-chip">
                <span class="utm-kpi-label">${c.label}</span>
                <span class="utm-kpi-value">${c.value}</span>
                <span class="utm-kpi-sub">${escapeHtml(c.sub)}</span>
            </div>`).join('');
    }

    if (!tableBox) return;
    if (rows.length === 0) {
        tableBox.innerHTML = `<div class="utm-empty-state"><i class="fa-solid fa-inbox"></i><strong>Nenhum lead em ${escapeHtml(utmPeriodText(utmPeriodDias))}</strong><span>Escolha um período maior acima.</span></div>`;
        return;
    }

    const maxLeads = Math.max(...rows.map(r => r.leads), 1);
    const icon = (r) => r.tipo === 'campanha' ? campaignCanalIcon(r.canal)
        : r.tipo === 'meta' ? 'fa-brands fa-meta'
        : r.tipo === 'organico' ? 'fa-brands fa-whatsapp'
        : 'fa-solid fa-tag';
    const detail = (r) => r.tipo === 'campanha'
        ? `Campanha · ${campaignCanalLabel(r.canal)}${r.arquivada ? ' · arquivada' : ''}`
        : r.detalhe;

    tableBox.innerHTML = `
        <div class="utm-table-wrap">
            <table class="utm-table">
                <thead>
                    <tr>
                        <th scope="col">Origem</th>
                        <th scope="col" class="num">Leads</th>
                        <th scope="col" class="num">Agendados</th>
                        <th scope="col" class="num">Vendas</th>
                        <th scope="col" class="num" title="Agendados e vendas sobre os leads">Avançaram</th>
                        <th scope="col" class="num">Receita</th>
                    </tr>
                </thead>
                <tbody>
                    ${rows.map(r => `
                        <tr class="utm-row-${r.tipo}">
                            <td>
                                <div class="utm-origin">
                                    <span class="utm-origin-icon"><i class="${icon(r)}"></i></span>
                                    <span class="utm-origin-text">
                                        <strong>${escapeHtml(r.nome)}</strong>
                                        <small>${escapeHtml(detail(r))}${r.tipo === 'meta' ? ` · <button type="button" class="utm-link-btn" onclick="switchUtmTab('metaads')">ver por anúncio</button>` : ''}</small>
                                    </span>
                                </div>
                                <div class="utm-bar" aria-hidden="true"><span style="width: ${Math.max((r.leads / maxLeads) * 100, r.leads ? 2 : 0)}%"></span></div>
                            </td>
                            <td class="num"><strong>${utmNum(r.leads)}</strong><small>${utmPct(r.leads, total)}</small></td>
                            <td class="num">${utmNum(r.agendados)}</td>
                            <td class="num">${utmNum(r.ganhos)}</td>
                            <td class="num">${utmPct(r.agendados + r.ganhos, r.leads)}</td>
                            <td class="num">${r.receita > 0 ? fmtMoney(r.receita) : '—'}</td>
                        </tr>`).join('')}
                </tbody>
            </table>
        </div>`;
}

function getFilteredCampaigns() {
    const search = (document.getElementById('campaign-filter-search')?.value || '').trim().toLowerCase();
    const canalFilter = document.getElementById('campaign-filter-canal')?.value || '';
    const statusFilter = document.getElementById('campaign-filter-status')?.value || '';

    return cachedCampaigns.filter(c => {
        if (search && !c.nome.toLowerCase().includes(search)) return false;
        if (canalFilter && c.canal !== canalFilter) return false;
        if (statusFilter && c.status !== statusFilter) return false;
        return true;
    });
}

function renderCampaignsList() {
    const listEl = document.getElementById('campaigns-list');
    if (!listEl) return;

    const periodEl = document.getElementById('campaigns-list-period');
    if (periodEl) periodEl.textContent = `Números de ${utmPeriodText(utmPeriodDias)} (mude o período na Visão geral)`;

    const filtered = getFilteredCampaigns();

    if (filtered.length === 0) {
        const empty = cachedCampaigns.length === 0;
        listEl.innerHTML = `<div class="utm-empty-state" style="flex: 1; justify-content: center;">
            <i class="fa-solid fa-${empty ? 'bullseye' : 'filter-circle-xmark'}"></i>
            <strong>${empty ? 'Nenhuma campanha ainda' : 'Nenhuma campanha encontrada'}</strong>
            <span style="max-width: 320px;">${empty ? 'Crie a primeira na aba "Nova campanha" para começar a ver de onde vêm os seus leads.' : 'Nenhuma campanha corresponde aos filtros selecionados.'}</span>
        </div>`;
        return;
    }

    listEl.innerHTML = filtered.map(c => {
        const isArquivada = c.status === 'arquivada';
        const isWhats = (c.destino_tipo || (c.trigger_text ? 'whatsapp' : 'pagina')) === 'whatsapp';
        const displayLink = c.short_link || c.link || '';
        let destino = '';
        if (isWhats) {
            destino = `<i class="fa-brands fa-whatsapp"></i> WhatsApp · frase <q>${escapeHtml(c.trigger_text || '')}</q>`;
        } else {
            let host = c.destino_url || '';
            try { host = new URL(c.destino_url).host; } catch (e) { /* mantém o texto */ }
            destino = `<i class="fa-solid fa-link"></i> Página · ${escapeHtml(host)}`;
        }

        const stats = [
            { label: 'Cliques', value: utmNum(c.clicks_count), title: 'Acessos pelo link curto ou QR code' },
            { label: 'Leads', value: utmNum(c.leads_count) },
            { label: 'Agendados', value: utmNum(c.agendados_count) },
            { label: 'Vendas', value: utmNum(c.convertidos_count) },
            { label: 'Receita', value: c.valor_gerado > 0 ? fmtMoney(c.valor_gerado) : '—' }
        ];
        if (c.valor_investido > 0) {
            stats.push({ label: 'Custo por lead', value: c.cpl !== null ? fmtMoney(c.cpl) : '—' });
            if (c.roi !== null) stats.push({ label: 'Retorno', value: `${c.roi.toFixed(0)}%`, tone: c.roi >= 0 ? 'good' : 'bad' });
        }

        const media = isWhats
            ? `<button type="button" class="utm-camp-qr" onclick="openImagePreviewModal('/api/campaigns/${encodeURIComponent(c.id)}/qrcode')" title="Ver QR code"><img src="/api/campaigns/${encodeURIComponent(c.id)}/qrcode" alt="QR code da campanha ${escapeHtml(c.nome)}" loading="lazy"></button>`
            : `<span class="utm-camp-icon"><i class="${campaignCanalIcon(c.canal)}"></i></span>`;

        return `
        <article class="utm-camp${isArquivada ? ' is-archived' : ''}">
            <div class="utm-camp-main">
                ${media}
                <div class="utm-camp-text">
                    <div class="utm-camp-name">
                        <strong>${escapeHtml(c.nome)}</strong>
                        <span class="utm-chip"><i class="${campaignCanalIcon(c.canal)}"></i> ${campaignCanalLabel(c.canal)}</span>
                        ${isArquivada ? '<span class="utm-chip utm-chip-muted">Arquivada</span>' : ''}
                    </div>
                    <div class="utm-camp-dest">${destino}</div>
                    <button type="button" class="utm-camp-link" onclick="copyCampaignLink('${c.id}')" title="Copiar link">
                        <span>${escapeHtml(displayLink)}</span><i class="fa-solid fa-copy"></i>
                    </button>
                </div>
                <div class="utm-camp-actions">
                    ${isWhats ? `<button type="button" onclick="downloadCampaignQR('${c.id}', ${escapeHtml(JSON.stringify(c.nome))})" title="Baixar QR code" aria-label="Baixar QR code"><i class="fa-solid fa-download"></i></button>` : ''}
                    <button type="button" onclick="startEditCampaign('${c.id}')" title="Editar" aria-label="Editar"><i class="fa-solid fa-pen"></i></button>
                    <button type="button" onclick="duplicateCampaign('${c.id}')" title="Duplicar" aria-label="Duplicar"><i class="fa-solid fa-clone"></i></button>
                    <button type="button" onclick="toggleCampaignStatus('${c.id}', '${isArquivada ? 'ativa' : 'arquivada'}')" title="${isArquivada ? 'Reativar' : 'Arquivar'}" aria-label="${isArquivada ? 'Reativar' : 'Arquivar'}"><i class="fa-solid fa-${isArquivada ? 'rotate-left' : 'box-archive'}"></i></button>
                    <button type="button" class="is-danger" onclick="deleteCampaign('${c.id}')" title="Excluir" aria-label="Excluir"><i class="fa-solid fa-trash"></i></button>
                </div>
            </div>
            <dl class="utm-camp-stats">
                ${stats.map(s => `<div${s.title ? ` title="${s.title}"` : ''}${s.tone ? ` class="is-${s.tone}"` : ''}><dt>${s.label}</dt><dd>${s.value}</dd></div>`).join('')}
            </dl>
        </article>`;
    }).join('');
}

function copyCampaignLink(id) {
    const campaign = cachedCampaigns.find(c => c.id === id);
    if (!campaign) return;
    navigator.clipboard.writeText(campaign.short_link || campaign.link).then(() => {
        if (typeof showToast === 'function') showToast('Link copiado!', 'success');
    }).catch(() => {
        if (typeof showToast === 'function') showToast('Não foi possível copiar o link.', 'danger');
    });
}

async function downloadCampaignQR(id, nome) {
    try {
        const res = await fetch(`/api/campaigns/${encodeURIComponent(id)}/qrcode`);
        if (!res.ok) throw new Error('Erro ao gerar QR code');
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `qrcode-${nome.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    } catch (e) {
        if (typeof showToast === 'function') showToast(e.message, 'danger'); else alert(e.message);
    }
}

async function toggleCampaignStatus(id, newStatus) {
    try {
        const res = await fetch(`/api/campaigns/${encodeURIComponent(id)}/status`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: newStatus })
        });
        if (!res.ok) throw new Error((await res.json()).error || 'Erro ao atualizar campanha');
        await loadCampaigns();
    } catch (e) {
        if (typeof showToast === 'function') showToast(e.message, 'danger'); else alert(e.message);
    }
}

async function deleteCampaign(id) {
    if (!await customConfirm('Excluir esta campanha? O link e o QR code deixarão de funcionar pra reconhecimento automático de origem.', 'Excluir Campanha')) return;
    try {
        const res = await fetch(`/api/campaigns/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error((await res.json()).error || 'Erro ao excluir campanha');
        if (editingCampaignId === id) cancelEditCampaign();
        await loadCampaigns();
    } catch (e) {
        if (typeof showToast === 'function') showToast(e.message, 'danger'); else alert(e.message);
    }
}

function startEditCampaign(id) {
    const c = cachedCampaigns.find(x => x.id === id);
    if (!c) return;

    editingCampaignId = id;

    document.getElementById('new-campaign-nome').value = c.nome;
    document.getElementById('new-campaign-investimento').value = c.valor_investido || '';

    // O canal pode mudar (é só onde a campanha aparece); a frase-gatilho e o link continuam.
    document.getElementById('new-campaign-canal').value = c.canal;
    onCampaignCanalChange();

    const tipo = c.destino_tipo || (c.trigger_text ? 'whatsapp' : 'pagina');
    pickCampaignDestino(tipo);
    if (tipo === 'whatsapp') {
        document.getElementById('new-campaign-trigger').value = c.trigger_text || '';
    } else {
        document.getElementById('new-campaign-destino').value = c.destino_url || '';
        document.getElementById('new-campaign-utm-source').value = c.utm_source || '';
        document.getElementById('new-campaign-utm-medium').value = c.utm_medium || '';
        document.getElementById('new-campaign-utm-campaign').value = c.utm_campaign || '';
    }
    updateCampaignPreview();

    document.getElementById('campaign-form-title').innerHTML = '<i class="fa-solid fa-pen" style="color: #38bdf8;"></i> Editar Campanha';
    const btn = document.getElementById('btn-create-campaign');
    if (btn) btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Salvar Alterações';
    const cancelBtn = document.getElementById('btn-cancel-edit-campaign');
    if (cancelBtn) cancelBtn.style.display = 'inline-flex';

    switchUtmTab('new');
}

function duplicateCampaign(id) {
    const c = cachedCampaigns.find(x => x.id === id);
    if (!c) return;

    cancelEditCampaign();

    document.getElementById('new-campaign-nome').value = `${c.nome} (cópia)`;
    document.getElementById('new-campaign-investimento').value = '';
    document.getElementById('new-campaign-canal').value = c.canal;
    onCampaignCanalChange();

    const tipo = c.destino_tipo || (c.trigger_text ? 'whatsapp' : 'pagina');
    pickCampaignDestino(tipo);
    if (tipo === 'whatsapp') {
        // A frase precisa ser única: fica em branco para a cópia ganhar a sua.
        document.getElementById('new-campaign-trigger').value = '';
    } else {
        document.getElementById('new-campaign-destino').value = c.destino_url || '';
        document.getElementById('new-campaign-utm-source').value = c.utm_source || '';
        document.getElementById('new-campaign-utm-medium').value = c.utm_medium || '';
    }
    updateCampaignPreview();

    switchUtmTab('new');
    if (typeof showToast === 'function') showToast('Campanha copiada para o formulário. Ajuste o nome e a frase e crie.', 'success');
}

function cancelEditCampaign() {
    editingCampaignId = null;
    ['new-campaign-nome', 'new-campaign-trigger', 'new-campaign-destino', 'new-campaign-utm-source', 'new-campaign-utm-medium', 'new-campaign-utm-campaign', 'new-campaign-investimento'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    document.getElementById('new-campaign-canal').value = 'site';
    onCampaignCanalChange();
    pickCampaignDestino('whatsapp');

    document.getElementById('campaign-form-title').innerHTML = '<i class="fa-solid fa-circle-plus" style="color: #38bdf8;"></i> Nova Campanha';
    const btn = document.getElementById('btn-create-campaign');
    if (btn) btn.innerHTML = '<i class="fa-solid fa-plus"></i> Criar Campanha';
    const cancelBtn = document.getElementById('btn-cancel-edit-campaign');
    if (cancelBtn) cancelBtn.style.display = 'none';
}

async function submitNewCampaign() {
    const nome = document.getElementById('new-campaign-nome')?.value.trim();
    const canal = document.getElementById('new-campaign-canal')?.value;

    if (!nome) {
        if (typeof showToast === 'function') showToast('Digite um nome pra campanha.', 'danger'); else alert('Digite um nome pra campanha.');
        return;
    }

    const destinoTipo = document.getElementById('new-campaign-destino-tipo')?.value || 'whatsapp';
    const body = { nome, canal, destino_tipo: destinoTipo, valor_investido: document.getElementById('new-campaign-investimento')?.value || 0 };

    if (destinoTipo === 'whatsapp') {
        body.trigger_text = document.getElementById('new-campaign-trigger')?.value.trim() || '';
    } else {
        const destino = document.getElementById('new-campaign-destino')?.value.trim();
        if (!destino) {
            if (typeof showToast === 'function') showToast('Informe o endereço da página.', 'danger'); else alert('Informe o endereço da página.');
            return;
        }
        body.destino_url = destino;
        body.utm_source = document.getElementById('new-campaign-utm-source')?.value.trim() || '';
        body.utm_medium = document.getElementById('new-campaign-utm-medium')?.value.trim() || '';
        body.utm_campaign = document.getElementById('new-campaign-utm-campaign')?.value.trim() || '';
    }

    const btn = document.getElementById('btn-create-campaign');
    const origText = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="amicro-loader"><span></span><span></span><span></span></span> Salvando...'; }

    try {
        const isEditing = !!editingCampaignId;
        const res = await fetch(isEditing ? `/api/campaigns/${encodeURIComponent(editingCampaignId)}` : '/api/campaigns', {
            method: isEditing ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao salvar campanha');

        if (isEditing) cancelEditCampaign();
        else ['new-campaign-nome', 'new-campaign-trigger', 'new-campaign-destino', 'new-campaign-utm-source', 'new-campaign-utm-medium', 'new-campaign-utm-campaign', 'new-campaign-investimento'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });

        if (typeof showToast === 'function') showToast(isEditing ? 'Campanha atualizada com sucesso!' : 'Campanha criada com sucesso!', 'success');
        await loadCampaigns();
        switchUtmTab('list');
    } catch (e) {
        if (btn) btn.innerHTML = origText;
        if (typeof showToast === 'function') showToast(e.message, 'danger'); else alert(e.message);
    } finally {
        if (btn) btn.disabled = false;
    }
}

function openImagePreviewModal(src) {
    const modal = document.getElementById('modal-image-preview');
    const img = document.getElementById('image-preview-thumbnail');
    const captionInput = document.getElementById('image-preview-caption');
    if (!modal || !img) return;

    img.src = src;
    if (captionInput) captionInput.value = '';
    modal.style.display = 'flex';
}

function closeImagePreviewModal() {
    const modal = document.getElementById('modal-image-preview');
    if (modal) modal.style.display = 'none';
    pendingImageFile = null;
}

async function confirmSendImageWithCaption() {
    if (!pendingImageFile) return;
    const captionInput = document.getElementById('image-preview-caption');
    let caption = captionInput ? captionInput.value.trim() : '';

    if (caption) {
        caption = appendAttendantSignature(caption);
    } else {
        caption = getAttendantSignature();
    }

    let payload = pendingImageFile.fileData;
    if (caption) {
        payload = `[CAPTION:${caption}]\n[FILE:${pendingImageFile.fileName}]\n` + pendingImageFile.fileData;
    } else if (pendingImageFile.fileName) {
        payload = `[FILE:${pendingImageFile.fileName}]\n` + pendingImageFile.fileData;
    }

    const fn = pendingImageFile.fileName;
    closeImagePreviewModal();
    await sendCustomChatMessage(payload, fn, caption);
}

async function sendCustomChatMessage(msgText, filename = '', caption = '', isVoiceRecording = false) {
    if (!msgText || !window.currentActiveChat) return;
    if (window.chatLockState && window.chatLockState.locked) {
        alert('Esta conversa está em atendimento por outro atendente. Aguarde ela ficar disponível.');
        return;
    }

    const activeLead = typeof leads !== 'undefined'
        ? leads.find(l => isSamePhone(l.telefone, window.currentActiveChat.phone))
        : null;
    if (activeLead && !(await claimLeadConversation(activeLead.id))) return;

    const popup = document.getElementById('quick-replies-popup');
    if (popup) popup.style.display = 'none';

    const msgsContainer = document.getElementById('chat-active-messages');
    const previewHtml = renderChatMessageContent(msgText);

    msgsContainer.innerHTML += `
        <div style="display: flex; flex-direction: column; align-items: flex-end; margin-bottom: 0.6rem; opacity: 0.7;">
            <div style="background: #0f766e; border: 1px solid rgba(255,255,255,0.18); box-shadow: none; color: #fff; padding: ${previewHtml.includes('class="wa-img-msg"') ? '3px' : '0.8rem 1rem'}; border-radius: 12px; max-width: 80%;">
                ${previewHtml}
            </div>
            <span style="font-size: 0.75rem; color: var(--text-muted); margin-top: 0.2rem;">Enviando...</span>
        </div>
    `;
    msgsContainer.scrollTop = msgsContainer.scrollHeight;

    if (window.currentActiveChat && window.currentActiveChat.phone && typeof leads !== 'undefined') {
        const phone = window.currentActiveChat.phone;
        let lead = leads.find(l =>
            l.telefone === phone ||
            l.telefone === '+' + phone ||
            (l.telefone && l.telefone.includes(phone)) ||
            (phone && phone.includes(l.telefone))
        );

        if (lead) {
            if (!lead.column || lead.column === 'col-entrada') {
                lead.column = 'col-contatado';
                if (typeof renderBoard === 'function') renderBoard();
                if (typeof updateChatStageUI === 'function') updateChatStageUI(lead.column);
                fetch(`/api/leads/${lead.id}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ column_id: 'col-contatado', advance_only: true })
                }).catch(console.error);
            }
        }
    }

    try {
        const quotedId = window.pendingReplyTo ? window.pendingReplyTo.id : undefined;
        cancelReplyTo();

        const res = await fetch('/api/whatsapp/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                to: window.currentActiveChat.phone,
                biz: window.currentActiveChat.biz || '',
                message: msgText,
                filename: filename,
                caption: caption,
                quoted_id: quotedId,
                isVoiceRecording: isVoiceRecording
            })
        });

        const json = await res.json();
        if (json.success) {
            openChat(window.currentActiveChat.phone, window.currentActiveChat.name, true);
        } else {
            alert("Erro ao enviar mídia: " + (json.error || "Tente novamente"));
            openChat(window.currentActiveChat.phone, window.currentActiveChat.name, true);
        }
    } catch(err) {
        alert("Erro de conexão ao enviar mídia.");
        openChat(window.currentActiveChat.phone, window.currentActiveChat.name, true);
    }
}

async function deleteChatMessageForEveryone(messageId) {
    if (!messageId) return;
    if (!await customConfirm("Deseja realmente apagar esta mensagem?", "Apagar Mensagem")) return;

    try {
        const res = await fetch('/api/whatsapp/delete-message', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ message_id: messageId })
        });

        const json = await res.json();
        if (json.success) {
            if (window.currentActiveChat) {
                openChat(window.currentActiveChat.phone, window.currentActiveChat.name, true);
            }
        } else {
            alert("Erro ao apagar mensagem: " + (json.error || "Tente novamente"));
        }
    } catch(e) {
        alert("Erro de conexão ao tentar apagar a mensagem.");
    }
}

// ESC fecha a conversa aberta na aba de Atendimento — mas não quando algum popup/modal
// flutuante estiver aberto por cima (nesse caso é ele que deve fechar primeiro).
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!window.currentActiveChat) return;

    const chatView = document.getElementById('view-chat');
    if (!chatView || chatView.style.display === 'none') return;

    // A ficha do lead abre por cima da aba (página dedicada) — o Esc é dela.
    const lpp = document.getElementById('lead-profile-panel');
    if (lpp && lpp.classList.contains('active')) return;

    const floatingOverlaySelectors = [
        '#quick-replies-popup', '#attach-menu-popup', '#tags-menu-popup',
        '#stage-menu-popup', '#transfer-menu-popup', '#modal-image-preview', '#wa-anexo-previa',
        '.modal-overlay.active'
    ];
    const hasOpenOverlay = floatingOverlaySelectors.some(sel => {
        const el = document.querySelector(sel);
        if (!el) return false;
        return el.classList.contains('active') || getComputedStyle(el).display !== 'none';
    });
    if (hasOpenOverlay) return;

    closeActiveChat();
});

// Quantas mensagens vêm de cada vez — a rota manda só as mais recentes; o
// resto do histórico é buscado sob demanda ao rolar pro topo da conversa
// (loadOlderChatMessages), em vez de carregar a conversa inteira de uma vez.
const WA_CHAT_PAGE_SIZE = 60;

// Monta o HTML de todas as bolhas a partir de window.activeChatMessages (o
// array cumulativo já carregado — página recente + qualquer página antiga
// trazida pelo scroll). Extraído de dentro de openChat pra poder ser chamado
// de novo depois de "carregar mais antigas" sem refazer o fetch da rede.
function buildChatMessagesHTML() {
    let html = '';
    let lastDateStr = '';

    // Agrega reações — a partir do array CUMULATIVO (window.activeChatMessages),
    // não só da página recém-buscada, senão uma reação a uma mensagem antiga
    // (carregada via scroll pra cima) não encontrava o alvo pra desenhar o badge.
    const reactionsMap = {};
    const nonReactionMessages = [];
    window.activeChatMessages.forEach(msg => {
        if (msg.message && msg.message.startsWith('[Reagiu com:')) {
            const match = msg.message.match(/\[Reagiu com:\s*(.*?)\]/);
            if (match && msg.quoted_id) {
                // Uma reação por lado (paciente / clínica); a mais nova vale e
                // emoji vazio é "tirou a reação".
                const lado = msg.direction === 'out' ? 'out' : 'in';
                const atual = reactionsMap[msg.quoted_id] || {};
                if (match[1]) atual[lado] = match[1]; else delete atual[lado];
                if (atual.in || atual.out) reactionsMap[msg.quoted_id] = atual;
                else delete reactionsMap[msg.quoted_id];
            }
        } else {
            nonReactionMessages.push(msg);
        }
    });
    window.currentReactionsMap = reactionsMap;

    // Como no WhatsApp: só a primeira mensagem de uma sequência do mesmo lado
    // tem o bico, e as seguintes ficam coladinhas (2px) umas nas outras.
    let ladoAnterior = null;
    // "Fulana assumiu a conversa": entra antes da primeira mensagem posterior ao evento.
    const eventosChat = typeof waEventosOrdenados === 'function' ? waEventosOrdenados() : [];
    let iEvento = 0;
    nonReactionMessages.forEach(msg => {
        while (iEvento < eventosChat.length && waTsChat(eventosChat[iEvento].criado_em) <= waTsChat(msg.timestamp)) {
            html += waEventoHTML(eventosChat[iEvento++]);
            ladoAnterior = null;
        }
        const currentDateStr = formatFullChatDate(msg.timestamp);
        const lado = msg.direction === 'out' ? 'out' : 'in';
        let primeiraDoGrupo = lado !== ladoAnterior;
        ladoAnterior = lado;

        // Exibe a data no início da conversa e na mudança de dia (sem fundo, apenas ícone e texto)
        if (currentDateStr && currentDateStr !== lastDateStr) {
            primeiraDoGrupo = true;
            lastDateStr = currentDateStr;
            html += `
                <div style="align-self: center; margin: 0.8rem 0 0.4rem 0; padding: 0.2rem 0.6rem; color: var(--text-muted); font-size: 0.78rem; font-weight: 600; user-select: none;">
                    <i class="fa-regular fa-calendar-days" style="margin-right: 5px; color: var(--text-muted);"></i> ${currentDateStr}
                </div>
            `;
        }

        const isOut = msg.direction === 'out';
        const bg = isOut
            ? 'var(--nc-bubble-out)'
            : 'var(--bg-card)';
        const color = isOut ? 'var(--nc-bubble-out-text)' : 'var(--text-main)';
        const align = isOut ? 'flex-end' : 'flex-start';
        const borderRadius = isOut ? '16px 4px 16px 16px' : '4px 16px 16px 16px';
        const border = isOut
            ? '1px solid transparent'
            : '1px solid var(--border-color)';
        const boxShadow = 'none';
        // Figurinha: sem balão, como no WhatsApp.
        const ehFigurinha = /^\[FILE:Figurinha\.webp\]/i.test(String(msg.message || '').trim());

        const timeString = formatChatTime(msg.timestamp);
        const statusIcon = isOut ? renderStatusIcon(msg.status) : '';

        let referralHTML = '';
        if (msg.referral) {
            try {
                const ref = typeof msg.referral === 'string' ? JSON.parse(msg.referral) : msg.referral;
                if (ref && (ref.headline || ref.body || ref.image_url)) {
                    referralHTML = `
                        <div style="background: rgba(16,185,129,0.08); border: 1px solid rgba(16,185,129,0.22); border-left: 4px solid var(--accent-success); padding: 0.6rem; margin-bottom: 0.6rem; border-radius: 6px; display: flex; gap: 0.6rem; max-width: 100%; align-items: flex-start; box-sizing: border-box;">
                            ${ref.image_url ? `<img src="${ref.image_url}" style="width: 55px; height: 55px; object-fit: cover; border-radius: 4px; border: 1px solid var(--border-color); flex-shrink: 0;" />` : ''}
                            <div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.15rem;">
                                <div style="font-size: 0.72rem; font-weight: 700; color: var(--accent-success); text-transform: uppercase; letter-spacing: 0.5px; display: flex; align-items: center; gap: 0.3rem;">
                                    <i class="fa-brands fa-meta"></i> Anúncio do Instagram/Facebook
                                </div>
                                ${ref.headline ? `<div style="font-size: 0.8rem; font-weight: 600; color: var(--text-main); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${ref.headline}</div>` : ''}
                                ${ref.body ? `<div style="font-size: 0.75rem; color: var(--text-muted); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; line-height: 1.3;">${ref.body}</div>` : ''}
                            </div>
                        </div>
                    `;
                }
            } catch(e) {
                console.error("Erro ao fazer parse do referral:", e);
            }
        }

        const isDeleted = msg.message === '🚫 Esta mensagem foi apagada';
        let htmlMsg = isDeleted
            ? `<span style="font-style: italic; opacity: 0.65; display: flex; align-items: center; gap: 0.4rem; color: var(--text-muted);"><i class="fa-solid fa-ban" style="font-size: 0.85rem;"></i> Esta mensagem foi apagada</span>`
            : renderChatMessageContent(msg.message, { isOut, msgId: msg.id });
        const ehImagem = !isDeleted && htmlMsg.includes('class="wa-img-msg"');

        let quotedHTML = '';
        if (msg.quoted_message) {
            quotedHTML = renderQuotedMessage(msg.quoted_message, msg.quoted_direction, msg.quoted_id);
        }

        const reacoes = reactionsMap[msg.id];
        const reactionBadge = reacoes ? (() => {
            const emojis = [reacoes.in, reacoes.out].filter(Boolean);
            const iguais = emojis.length === 2 && emojis[0] === emojis[1];
            const quem = [reacoes.in ? `Paciente: ${reacoes.in}` : '', reacoes.out ? `Clínica: ${reacoes.out}` : ''].filter(Boolean).join(' · ');
            return `
            <div class="message-reaction-badge ${isOut ? 'is-out' : 'is-in'}" title="${escapeHtml(quem)}">
                <span class="mrb-emojis">${escapeHtml(iguais ? emojis[0] : emojis.join(''))}</span>${emojis.length === 2 ? '<span class="mrb-count">2</span>' : ''}
            </div>`;
        })() : '';

        // Hora e status DENTRO do balão, no canto de baixo, como no WhatsApp. Uma
        // cópia invisível da hora vai no fim do texto e reserva o espaço: se cabe
        // na última linha, a hora fica nela; se não, o balão ganha uma linha.
        const metaConteudo = `${msg.sent_by === 'celular' ? `<i class="fa-solid fa-mobile-screen wa-meta-celular" title="Enviada pelo app do WhatsApp no celular"></i>` : ''}<span class="wa-meta-hora">${timeString}</span>${statusIcon}`;
        const imagemSemLegenda = ehImagem && !htmlMsg.includes('wa-img-msg__legenda');
        // Contato encaminhado: a hora fica dentro do cartão, acima da linha dos botões (como no WhatsApp).
        const ehContato = !isDeleted && htmlMsg.includes('<!--wa-contato-hora-->');
        if (ehContato) htmlMsg = htmlMsg.replace('<!--wa-contato-hora-->', `<span class="wa-contato__hora">${metaConteudo}</span>`);
        const metaDentro = (ehFigurinha || ehContato) ? '' : `
                    ${imagemSemLegenda ? '' : `<span class="wa-meta wa-meta-fantasma" aria-hidden="true">${metaConteudo}</span>`}
                    <span class="wa-meta${imagemSemLegenda ? ' sobre-imagem' : ''}">${metaConteudo}</span>`;
        const classeBalao = ehFigurinha ? '' : ` wa-balao ${isOut ? 'is-out' : 'is-in'}${primeiraDoGrupo ? ' com-bico' : ''}`;

        html += `
            <div class="msg-bubble-container${primeiraDoGrupo ? ' inicio-grupo' : ''}" style="display: flex; flex-direction: column; align-items: ${align}; position: relative;">
                <div id="msg-bubble-${msg.id}" class="${ehFigurinha ? 'msg-figurinha' : ''}${ehImagem ? ' msg-imagem' : ''}${reacoes ? ' tem-reacao' : ''}${classeBalao}" style="position: relative; background: ${ehFigurinha ? 'transparent' : bg}; color: ${color}; padding: ${ehFigurinha ? '0' : (ehImagem ? '3px' : '6px 7px 8px 9px')}; max-width: 75%; ${ehFigurinha ? 'border: none;' : ''} font-size: 0.9rem; transition: background 0.3s ease, box-shadow 0.3s ease, transform 0.3s ease;">
                    <!-- Botão Dropdown de Ações -->
                    ${isDeleted ? '' : `
                    <button type="button" class="msg-dropdown-trigger" onclick="toggleMsgDropdown(event, '${msg.id}')" title="Opções" aria-label="Opções da mensagem">
                        <i class="fa-solid fa-chevron-down"></i>
                    </button>
                    `}

                    ${referralHTML}
                    ${quotedHTML}
                    ${htmlMsg}${metaDentro}
                    ${reactionBadge}
                </div>
                ${ehFigurinha ? `<div class="wa-meta-figurinha">${metaConteudo}</div>` : ''}
                ${(isOut && msg.status === 'failed') ? `
                <div style="display: flex; align-items: flex-start; gap: 0.35rem; margin-top: 0.2rem; padding: 0 0.2rem; max-width: 75%;">
                    <i class="fa-solid fa-triangle-exclamation" style="color: var(--accent-danger); font-size: 0.7rem; margin-top: 0.15rem;"></i>
                    <span style="font-size: 0.72rem; color: var(--accent-danger); line-height: 1.35;">
                        Não entregue${msg.error_detail ? ': ' + escapeHtml(msg.error_detail) : ' (motivo não informado pela Meta).'}
                    </span>
                </div>` : ''}
            </div>
        `;
    });
    // Eventos depois da última mensagem (ex.: acabou de assumir).
    while (iEvento < eventosChat.length) html += waEventoHTML(eventosChat[iEvento++]);

    return html;
}

// Sobe a cada abertura de verdade de conversa (e ao fechar). Toda resposta que
// chega depois de um await confere se ainda é da mesma abertura — senão é de uma
// conversa que o atendente já trocou e é descartada. Sem isso, um poll da conversa
// A ainda em voo (rede lenta no celular) chegava depois de abrir a B e jogava as
// mensagens da A na tela da B.
let chatOpenSeq = 0;

// Chamada pelo onscroll de #chat-active-messages — quando o atendente rola
// perto do topo da conversa, busca a página anterior de mensagens.
let chatLoadingOlder = false;
function handleChatScrollForOlderMessages(el) {
    if (!el || el.scrollTop > 60) return;
    if (chatLoadingOlder || !window.chatHasMoreOlder || !window.currentActiveChat) return;
    loadOlderChatMessages();
}

async function loadOlderChatMessages() {
    if (chatLoadingOlder || !window.chatHasMoreOlder || !window.currentActiveChat) return;
    const phone = window.currentActiveChat.phone;
    const before = window.chatOldestLoadedTs;
    if (!before) return;
    const openSeq = chatOpenSeq;

    chatLoadingOlder = true;
    const msgsContainer = document.getElementById('chat-active-messages');
    const spinner = document.createElement('div');
    spinner.id = 'chat-older-spinner';
    spinner.style.cssText = 'text-align: center; padding: 0.6rem; color: var(--text-muted); font-size: 0.78rem;';
    spinner.innerHTML = '<span class="amicro-loader"><span></span><span></span><span></span></span> Carregando mensagens anteriores...';
    if (msgsContainer) msgsContainer.prepend(spinner);

    try {
        const res = await fetch(`/api/whatsapp/chat/${phone}?limit=${WA_CHAT_PAGE_SIZE}&biz=${encodeURIComponent(window.currentActiveChat.biz || '')}&before=${encodeURIComponent(before)}`);
        const json = await res.json();
        if (openSeq !== chatOpenSeq) return; // trocou de conversa enquanto carregava
        if (json.success && Array.isArray(json.data)) {
            if (json.data.length) {
                const byId = new Map(window.activeChatMessages.map(m => [m.id, m]));
                json.data.forEach(m => byId.set(m.id, m));
                window.activeChatMessages = Array.from(byId.values()).sort((a, b) => {
                    const ta = String(a.timestamp || ''), tb = String(b.timestamp || '');
                    return ta === tb ? 0 : (ta < tb ? -1 : 1);
                });
                window.chatOldestLoadedTs = json.data[0].timestamp;
            }
            if (typeof waGuardarEventos === 'function') waGuardarEventos(json.eventos, true);
            window.chatHasMoreOlder = !!json.has_more;

            if (msgsContainer) {
                // Preserva a posição de leitura: guarda a altura antes de reconstruir
                // o HTML (que agora inclui as mensagens antigas lá em cima) e soma a
                // diferença ao scrollTop, senão a tela "pula" pro topo.
                const oldScrollHeight = msgsContainer.scrollHeight;
                const oldScrollTop = msgsContainer.scrollTop;
                msgsContainer.innerHTML = buildChatMessagesHTML();
                msgsContainer.scrollTop = oldScrollTop + (msgsContainer.scrollHeight - oldScrollHeight);
            }
        }
    } catch (e) {
        console.error('Erro ao carregar mensagens antigas:', e);
    } finally {
        chatLoadingOlder = false;
        document.getElementById('chat-older-spinner')?.remove();
    }
}

async function openChat(phone, name, silent = false, biz) {
    // Aberta a partir de uma pesquisa: entra nas "Pesquisas recentes".
    if (!silent) {
        const busca = document.getElementById('chat-search-input');
        if (busca && busca.value.trim()) buscaRecentesGuardar(phone, name);
    }
    // Trocou de conversa com a prévia de anexos aberta: descarta, pra nada ir pro paciente errado.
    if (previaAnexosAberta() && anexosTelefone && (anexosTelefone !== phone || (!silent && window.currentActiveChat && biz !== undefined && (window.currentActiveChat.biz || '') !== biz))) fecharPreviaAnexos();
    // Normaliza o número: remove não-dígitos e adiciona 55 se não tiver
    let normalizedPhone = String(phone).replace(/\D/g, '');
    if (normalizedPhone.length >= 10 && !normalizedPhone.startsWith('55')) {
        normalizedPhone = '55' + normalizedPhone;
    }
    phone = normalizedPhone;
    // Sem o número da clínica: atualização fica na conversa aberta; abertura vai pra mais recente.
    if (biz === undefined || biz === null) {
        biz = silent && window.currentActiveChat ? window.currentActiveChat.biz || '' : waBizMaisRecente(phone);
    }

    // Atualização silenciosa (poll, SSE, fim de um envio) de uma conversa que já
    // não é a aberta: ignora. Antes ela redefinia currentActiveChat e "reabria" a
    // conversa anterior — ex.: enviar na A, trocar pra B antes do envio terminar.
    if (silent && !isConversaAberta(phone, biz)) return;
    if (!silent) chatOpenSeq++;
    const openSeq = chatOpenSeq;

    window.currentActiveChat = { phone, name, biz };
    // Programadas: na abertura e, durante o polling, no máximo 1x por minuto
    // (a IA pode programar um retorno com a conversa aberta).
    if (!silent || schedLastLoad.phone !== phone || Date.now() - schedLastLoad.at > 60000) loadScheduledMsgs(phone);

    if (!silent) {
        cancelReplyTo();
        window.lastRenderedMessagesSignature = null; // força reconstrução completa numa abertura de verdade
        // Abrir a conversa de verdade limpa a marcação manual de "não lida".
        if (typeof isMarkedUnreadChat === 'function' && isMarkedUnreadChat(phone, biz)) {
            setChatSetting(phone, 'marked_unread', false, biz);
        }
        // Restaura o rascunho salvo dessa conversa apenas na abertura inicial/manual
        const draftInput = document.getElementById('chat-input-text');
        if (draftInput) {
            draftInput.value = getChatDraft(phone, biz);
            if (typeof autoExpandChatInput === 'function') autoExpandChatInput(draftInput);
        }
    }
    
    document.getElementById('chat-empty-state').style.display = 'none';
    document.getElementById('chat-active-header').style.display = 'flex';
    document.getElementById('chat-active-messages').style.display = 'flex';
    document.getElementById('chat-active-input').style.display = 'flex';
    // mobile: abre a conversa em tela cheia (esconde a lista). Só na abertura de
    // verdade — o poll de 6s não pode mudar de tela (puxava o atendente de volta
    // pra conversa depois de ele voltar pra lista, e fechava a ficha do lead).
    if (!silent) {
        document.getElementById('view-chat')?.classList.add('chat-open');
        document.getElementById('view-chat')?.classList.remove('lead-open');
    }

    const leadPanelEl = document.getElementById('chat-lead-panel');
    if (leadPanelEl) leadPanelEl.style.display = 'flex';
    if (typeof applyLeadPanelCollapsed === 'function') applyLeadPanelCollapsed();

    document.getElementById('chat-active-name').textContent = name;
    const phoneNumEl = document.getElementById('chat-active-phone-number');
    if (phoneNumEl) phoneNumEl.textContent = "+" + phone;
    else document.getElementById('chat-active-phone').textContent = "+" + phone;
    waAtualizarNumeroDoChat(biz);
    renderChatActiveHeaderAiStatus(phone);

    const targetChat = (typeof allChatsList !== 'undefined' && Array.isArray(allChatsList))
        ? allChatsList.find(c => isSamePhone(c.phone, phone))
        : null;

    const avatarSlot = document.getElementById('chat-header-avatar-slot');
    if (avatarSlot) {
        avatarSlot.innerHTML = renderAvatarHTML(name, fotoPerfilUrl(phone), null, 44);
    }

    // Marcar mensagens do chat como lidas
    fetch('/api/whatsapp/mark-read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, biz })
    }).then(() => {
        if (typeof dismissReplyNotif === 'function') dismissReplyNotif(phone);
        if (typeof allChatsList !== 'undefined' && Array.isArray(allChatsList)) {
            const found = allChatsList.find(c => isMesmaConversa(c, phone, biz));
            if (found && Number(found.unread_count || 0) !== 0) {
                found.unread_count = 0;
                // Sem isso, a bolinha de não lidas só sumia da lista no próximo
                // re-render "de fora" (polling/SSE) — não imediatamente ao abrir.
                if (typeof reapplyChatFilters === 'function') reapplyChatFilters();
            }
        }
    }).catch(console.error);
    
    // Ao abrir a conversa, apenas move o lead para "Em Atendimento" quando necessário.
    // A atribuição do atendente acontece somente no envio da primeira mensagem.

    // Só limpa o banner da trava quando é uma abertura de verdade (troca de conversa) —
    // nas atualizações silenciosas (polling a cada 6s da própria conversa já aberta) isso
    // NÃO roda, porque esconder e mostrar o banner de novo a cada 6s é o que causava o
    // "piscar" incômodo. claimLeadConversation() já atualiza o banner sozinho com o
    // resultado real assim que a resposta chega, sem precisar apagar ele antes.
    if (!silent) {
        applyChatLockUI(false);
        stopLeadLockRenewal();
    }

    let activeColumn = 'col-entrada';

    if (typeof leads !== 'undefined') {
        let currentLead = leads.find(l => isSamePhone(l.telefone, phone));

        if (currentLead) {
            // Abrir a conversa não muda a etapa (funil automático, 16/12/2026): só olhar
            // não é conversar. Quem anda o card é a conversa (ver ia-funil.js no servidor).

            activeColumn = currentLead.column || 'col-contatado';
        } else if (phone && !silent) {
            // Se o lead ainda não existia no Kanban, cria direto em "Em Atendimento" sem responsável.
            // Só roda numa abertura de verdade (silent=false) — nunca no polling de fundo
            // (a cada 5s, pra atualizar a conversa já aberta), senão um lead apagado
            // enquanto a conversa continua na tela era recriado sozinho a cada poll.
            const newLead = {
                id: Date.now().toString(),
                nome: name && !name.includes('Contato') ? name : 'Lead WhatsApp',
                telefone: phone,
                origem: 'WhatsApp Orgânico',
                column: 'col-contatado',
                owner_id: null
            };
            leads.push(newLead);
            if (typeof renderBoard === 'function') renderBoard();
            activeColumn = 'col-contatado';
            if (typeof saveLeadToServer === 'function') {
                await saveLeadToServer(newLead).catch(console.error);
                if (openSeq !== chatOpenSeq) return; // trocou de conversa enquanto salvava
            }
        }
    }

    updateChatStageUI(activeColumn);
    
    if (typeof leads !== 'undefined') {
        let targetLead = leads.find(l => isSamePhone(l.telefone, phone));
        renderChatTagsUI(targetLead);
        renderLeadInfoPanel(targetLead, phone);

        // Presença: numa abertura de verdade, marca que este atendente entrou na
        // conversa (avatar no card da lista pros outros). O polling silencioso não
        // mexe nisso — o ping periódico de enterChatPresence() já mantém vivo.
        if (!silent && targetLead && typeof enterChatPresence === 'function') {
            enterChatPresence(targetLead.id);
        }
    }

    if(!silent) document.getElementById('chat-active-messages').innerHTML = '<div style="text-align: center; padding: 2rem; color: var(--text-muted);"><span class="amicro-loader"><span></span><span></span><span></span></span> Carregando mensagens...</div>';
    
    try {
        const res = await fetch(`/api/whatsapp/chat/${phone}?limit=${WA_CHAT_PAGE_SIZE}&biz=${encodeURIComponent(biz)}`);
        const json = await res.json();
        // Resposta de uma conversa que o atendente já trocou (ou fechou): descarta.
        if (openSeq !== chatOpenSeq) return;

        if (json.success && Array.isArray(json.data)) {
            // Compara com o que já está renderizado ANTES de sobrescrever o cache — se nada
            // mudou (nenhuma mensagem nova, nenhum status novo), a atualização silenciosa de
            // fundo (a cada 6s) não reconstrói o HTML das mensagens. Sem isso, todo vídeo/áudio
            // na tela reiniciava sozinho e a lista inteira piscava a cada poll, mesmo sem
            // nenhuma novidade de verdade — só por causa da checagem de status online.
            const newMessagesSignature = JSON.stringify(json.data) + JSON.stringify(json.eventos || []);
            const messagesUnchanged = silent && window.lastRenderedMessagesSignature === newMessagesSignature;

            // A rota só devolve a página mais recente (WA_CHAT_PAGE_SIZE mensagens). Numa
            // abertura de verdade, reseta pra essa página só — histórico mais antigo vem
            // sob demanda ao rolar pra cima (loadOlderChatMessages). No poll silencioso,
            // MESCLA na lista já carregada (que pode ter páginas antigas trazidas pelo
            // scroll) em vez de substituir — senão o histórico rolado desaparecia a cada
            // atualização de fundo.
            if (silent && Array.isArray(window.activeChatMessages) && window.activeChatMessages.length) {
                const byId = new Map(window.activeChatMessages.map(m => [m.id, m]));
                json.data.forEach(m => byId.set(m.id, m));
                window.activeChatMessages = Array.from(byId.values()).sort((a, b) => {
                    const ta = String(a.timestamp || ''), tb = String(b.timestamp || '');
                    return ta === tb ? 0 : (ta < tb ? -1 : 1);
                });
                if (typeof waGuardarEventos === 'function') waGuardarEventos(json.eventos, true);
            } else {
                window.activeChatMessages = json.data;
                if (typeof waGuardarEventos === 'function') waGuardarEventos(json.eventos, false);
                window.chatOldestLoadedTs = json.data.length ? json.data[0].timestamp : null;
                window.chatHasMoreOlder = !!json.has_more;
            }

            // Atualiza "Última interação" no painel do lead com a mensagem real mais recente
            // (mais confiável que a allChatsList, que só chega via polling e pode não ter esse número ainda)
            if (typeof leads !== 'undefined') {
                const targetLead = leads.find(l => isSamePhone(l.telefone, phone));
                const lastMsg = json.data.length ? json.data[json.data.length - 1] : null;
                renderLeadInfoPanel(targetLead, phone, lastMsg ? { ts: lastMsg.timestamp, dir: lastMsg.direction } : null);
            }
            syncSidebarWithOpenChat(phone, json.data.length ? json.data[json.data.length - 1] : null);

            window.chatIaEstado = json.ia_estado || null;
            if (messagesUnchanged) {
                renderIaIndicador(phone);
                if (!silent) loadChats(true);
                return;
            }

            const html = buildChatMessagesHTML();
            const msgsContainer = document.getElementById('chat-active-messages');
            const isScrolledToBottom = msgsContainer.scrollHeight - msgsContainer.clientHeight <= msgsContainer.scrollTop + 50;
            
            // SE ALGUM ÁUDIO OU VÍDEO ESTIVER REPRODUZINDO, NÃO SOBRESCREVA O HTML NO POLLING
            // SILENCIOSO — reconstruir o container reinicia a mídia do zero (efeito de "flick").
            const isAnyMediaPlaying = Array.from(document.querySelectorAll('audio, video')).some(m => !m.paused && !m.ended);
            if (silent && isAnyMediaPlaying) {
                window.lastRenderedMessagesSignature = null; // não marca como "já renderizado" — tenta de novo no próximo poll
                return;
            }

            msgsContainer.innerHTML = html;
            window.lastRenderedMessagesSignature = newMessagesSignature;
            renderIaIndicador(phone);

            if(!silent || isScrolledToBottom) {
                msgsContainer.scrollTop = msgsContainer.scrollHeight;
            }
            
            if(!silent) loadChats(true);
        }
    } catch(e) {
        if(!silent) document.getElementById('chat-active-messages').innerHTML = '<div style="text-align: center; padding: 2rem; color: var(--accent-danger);">Erro ao carregar mensagens.</div>';
    }
}

// "Nati recebeu" / "Nati está digitando…": balão animado no fim da conversa,
// do lado da clínica, enquanto a IA trata a última mensagem do paciente. O
// estado vem junto com as mensagens (ia_estado em /api/whatsapp/chat). Fica
// FORA do HTML das mensagens: aparecer/sumir não reconstrói a conversa.
// Enquanto ele está na tela, ou logo depois de uma mensagem do paciente com a
// IA ligada, a conversa é relida a cada 3s (o normal é 10s) pra ele aparecer e
// sumir junto com a resposta.
let iaIndicadorTimer = null;
function renderIaIndicador(phone) {
    const box = document.getElementById('chat-active-messages');
    if (!box) return;
    const estado = window.chatIaEstado;
    let el = document.getElementById('ia-digitando');
    if (!estado) {
        if (el) {
            el.classList.add('saindo');
            setTimeout(() => { if (el.parentNode && el.classList.contains('saindo')) el.remove(); }, 260);
        }
    } else {
        const pertoDoFim = box.scrollHeight - box.clientHeight <= box.scrollTop + 80;
        const novo = !el || el.classList.contains('saindo');
        if (!el || el.parentNode !== box) {
            if (el) el.remove();
            el = document.createElement('div');
            el.id = 'ia-digitando';
            el.setAttribute('role', 'status');
            el.setAttribute('aria-live', 'polite');
        }
        el.classList.remove('saindo');
        const rotulo = estado === 'escrevendo' ? 'Nati está digitando…' : 'Nati recebeu · já vai responder';
        if (el.dataset.estado !== estado) {
            el.dataset.estado = estado;
            el.innerHTML = `
                <div class="ia-dig-balao">
                    <span class="ia-dig-pontos" aria-hidden="true"><i></i><i></i><i></i></span>
                </div>
                <div class="ia-dig-rotulo">
                    <span class="ia-dig-check" aria-hidden="true"><i class="fa-solid fa-check"></i></span>
                    <i class="fa-solid fa-robot ia-dig-robo" aria-hidden="true"></i>
                    <span>${rotulo}</span>
                </div>`;
        }
        box.appendChild(el); // sempre o último item da conversa
        if (novo && pertoDoFim) box.scrollTop = box.scrollHeight;
    }

    // Ritmo de releitura: rápido só enquanto faz sentido.
    clearTimeout(iaIndicadorTimer);
    const msgs = window.activeChatMessages || [];
    const ult = msgs[msgs.length - 1];
    const lead = (typeof leads !== 'undefined' && Array.isArray(leads)) ? leads.find(l => isSamePhone(l.telefone, phone)) : null;
    const ultMs = ult ? Date.parse(String(ult.timestamp).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(ult.timestamp)) ? '' : 'Z')) : 0;
    const esperandoIa = ult && ult.direction === 'in' && leadIaLigada(lead) && (Date.now() - ultMs) < 2 * 60 * 1000;
    if (estado || esperandoIa) {
        iaIndicadorTimer = setTimeout(() => {
            if (window.currentActiveChat && isSamePhone(window.currentActiveChat.phone, phone) && !document.hidden) {
                openChat(window.currentActiveChat.phone, window.currentActiveChat.name, true);
            }
        }, 3000);
    }
}

window.openAgendarFromChat = function() {
    if (!window.currentActiveChat || !window.currentActiveChat.phone) {
        alert("Nenhum chat ativo no momento.");
        return;
    }
    
    if (typeof leads !== 'undefined' && Array.isArray(leads)) {
        const lead = leads.find(l => isSamePhone(l.telefone, window.currentActiveChat.phone));
        if (lead) {
            // Lead existe no Kanban, abre o modal de agendamento passando o ID dele
            if (typeof openAgendamentoModal === 'function') {
                openAgendamentoModal(lead.id);
            }
        } else {
            // Lead não existe no Kanban (apenas no WhatsApp)
            if (typeof openGridScheduleModal === 'function') {
                // Tenta abrir a modal "vazia" (sem lead preenchido)
                openGridScheduleModal('', '08:00'); 
                
                // Preenche o campo de nome e telefone na modal
                setTimeout(() => {
                    const nameInput = document.getElementById('ag-patient-name');
                    if (nameInput) nameInput.value = window.currentActiveChat.name || '';
                }, 100);
            }
        }
    }
};

// Templates aprovados da Meta, carregados ao abrir o modal de envio de template.
let stTemplates = [];

const stCountVars = (s) => (String(s || '').match(/\{\{[^}]+\}\}/g) || []).length;

function stBodyVarCount(t) {
    const body = (t.components || []).find(c => c.type === 'BODY');
    return stCountVars(body && body.text);
}

// O envio de template pelo chat só monta o componente "body" com no máximo 1
// variável. Cabeçalho de mídia, variável no cabeçalho e botão dinâmico exigem
// parâmetros próprios que não temos como preencher aqui — melhor barrar com uma
// mensagem clara do que deixar a Meta responder #132000 / #132001.
function stAnalyzeTemplate(t) {
    const comps = t.components || [];
    const body = comps.find(c => c.type === 'BODY');
    const header = comps.find(c => c.type === 'HEADER');
    const buttons = comps.find(c => c.type === 'BUTTONS');
    const bodyVars = stCountVars(body && body.text);
    let block = null;
    if (header) {
        const fmt = String(header.format || 'TEXT').toUpperCase();
        if (fmt !== 'TEXT') block = `tem cabeçalho de mídia (${fmt.toLowerCase()}), que precisaria ser enviado junto`;
        else if (stCountVars(header.text) > 0) block = 'tem variável no cabeçalho';
    }
    if (!block && buttons) {
        const dyn = (buttons.buttons || []).find(b =>
            (b.type === 'URL' && stCountVars(b.url) > 0) || b.type === 'COPY_CODE' || b.type === 'OTP');
        if (dyn) block = 'tem botão dinâmico (URL com variável ou código), que precisa de parâmetro próprio';
    }
    if (!block && bodyVars > 1) block = `tem ${bodyVars} variáveis no corpo (o envio pelo chat só suporta 0 ou 1)`;
    return { bodyVars, block };
}

// Template de retomada configurado na tela do Agente de IA — no modal, muda o
// texto de ajuda do passo 3 (em branco = a IA escreve na hora do clique).
let stRetomadaCfg = null;

const stSelectedTemplate = () => {
    const checked = document.querySelector('#stx-template-list input[name="stx-template"]:checked');
    return checked ? stTemplates.find(t => t.name === checked.value) : null;
};

// Nome que entra no {{1}} do template: o do lead no Kanban, senão o do chat.
function stLeadName() {
    const activeLead = typeof leads !== 'undefined' && window.currentActiveChat
        ? leads.find(l => isSamePhone(l.telefone, window.currentActiveChat.phone))
        : null;
    return (activeLead && activeLead.nome) || (window.currentActiveChat && window.currentActiveChat.name) || 'Cliente';
}

function stRenderBody(t) {
    const body = (t.components || []).find(c => c.type === 'BODY');
    return String((body && body.text) || '').replace(/\{\{\s*[\w\d_]+\s*\}\}/, stLeadName());
}

const stQuickReplies = (t) => {
    const buttons = (t.components || []).find(c => c.type === 'BUTTONS');
    return ((buttons && buttons.buttons) || []).filter(b => b.type === 'QUICK_REPLY').map(b => b.text);
};

async function openTemplateModal() {
    if (!window.currentActiveChat) return;
    const modal = document.getElementById('modalSendTemplate');
    if (modal) modal.classList.add('active');

    const list = document.getElementById('stx-template-list');
    const hint = document.getElementById('st-template-hint');
    const sendBtn = document.getElementById('stx-send-btn');
    const search = document.getElementById('stx-search');
    if (list) list.innerHTML = '<p class="stx-list-empty">Carregando templates…</p>';
    if (hint) { hint.textContent = ''; hint.classList.remove('is-error'); }
    if (sendBtn) sendBtn.disabled = true;
    if (search) search.value = '';
    document.getElementById('stx-search-wrap').hidden = true;
    document.getElementById('stx-count').textContent = '';
    document.getElementById('stx-placeholder').hidden = false;
    document.getElementById('stx-preview-section').hidden = true;
    document.getElementById('stx-click-section').hidden = true;
    document.getElementById('stx-click-text').value = '';
    document.getElementById('stx-ai-status').textContent = '';
    document.querySelector('#stx-ai-btn span').textContent = 'Escrever com IA';

    try {
        const [r, rc] = await Promise.all([
            fetch('/api/whatsapp/templates').then(x => x.json()),
            fetch('/api/settings/retomada').then(x => x.json()).catch(() => ({}))
        ]);
        stRetomadaCfg = rc.config || null;
        stTemplates = (r.data || []).filter(t => t.status === 'APPROVED');
        if (!list) return;
        if (!stTemplates.length) {
            list.innerHTML = '<p class="stx-list-empty">Nenhum template aprovado ainda. Crie e aprove um template no Gerenciador da Meta — ele aparece aqui depois de aprovado.</p>';
            return;
        }
        // O template de retomada configurado vem primeiro — é o mais usado aqui.
        const retomada = stRetomadaCfg && stRetomadaCfg.template_name;
        stTemplates.sort((a, b) => (b.name === retomada) - (a.name === retomada));
        const CATEGORIA = { MARKETING: 'Marketing', UTILITY: 'Utilidade', AUTHENTICATION: 'Autenticação' };
        list.innerHTML = stTemplates.map(t => {
            const { block } = stAnalyzeTemplate(t);
            const busca = `${t.name.replace(/_/g, ' ')} ${stRenderBody(t)}`.toLowerCase();
            return `
            <label class="stx-option${block ? ' is-blocked' : ''}" data-search="${escapeHtml(busca)}">
                <input type="radio" name="stx-template" value="${escapeHtml(t.name)}" ${block ? 'disabled' : ''} onchange="onTemplatePick()">
                <span class="stx-option-main">
                    <span class="stx-option-name" title="${escapeHtml(t.name.replace(/_/g, ' '))}">${escapeHtml(t.name.replace(/_/g, ' '))}</span>
                    ${block ? `<span class="stx-option-note">Não dá para enviar pelo chat: ${escapeHtml(block)}.</span>` : ''}
                </span>
                ${t.category ? `<span class="stx-chip">${escapeHtml(CATEGORIA[t.category] || t.category)}</span>` : ''}
            </label>`;
        }).join('') + '<p class="stx-list-empty" id="stx-no-match" hidden>Nenhum template com esse nome ou texto.</p>';
        document.getElementById('stx-count').textContent = `${stTemplates.length} aprovado${stTemplates.length > 1 ? 's' : ''}`;
        document.getElementById('stx-search-wrap').hidden = stTemplates.length <= 6;
    } catch (e) {
        if (list) list.innerHTML = '';
        if (hint) { hint.textContent = 'Não foi possível carregar a lista de templates da Meta. Feche e tente de novo.'; hint.classList.add('is-error'); }
    }
}

// Busca da lista: filtra pelo nome e pelo texto do template, sem perder a seleção.
function filterTemplateList() {
    const q = document.getElementById('stx-search').value.trim().toLowerCase();
    let visiveis = 0;
    document.querySelectorAll('#stx-template-list .stx-option').forEach(opt => {
        const show = !q || opt.dataset.search.includes(q);
        opt.hidden = !show;
        if (show) visiveis++;
    });
    document.getElementById('stx-no-match').hidden = visiveis > 0;
}

// Ao escolher um template: mostra a prévia como o lead vai receber e, se tiver
// botão de resposta rápida, o passo da mensagem automática pós-clique.
function onTemplatePick() {
    const t = stSelectedTemplate();
    const sendBtn = document.getElementById('stx-send-btn');
    if (sendBtn) sendBtn.disabled = !t;
    if (!t) return;
    document.getElementById('stx-placeholder').hidden = true;

    const comps = t.components || [];
    const header = comps.find(c => c.type === 'HEADER' && String(c.format || 'TEXT').toUpperCase() === 'TEXT');
    const footer = comps.find(c => c.type === 'FOOTER');
    const nl2br = (s) => escapeHtml(s).replace(/\n/g, '<br>');
    document.getElementById('stx-preview').innerHTML =
        (header && header.text ? `<strong class="stx-bubble-header">${nl2br(header.text)}</strong>` : '') +
        `<span>${nl2br(stRenderBody(t))}</span>` +
        (footer && footer.text ? `<span class="stx-bubble-footer">${nl2br(footer.text)}</span>` : '');
    const replies = stQuickReplies(t);
    document.getElementById('stx-preview-buttons').innerHTML = replies
        .map(b => `<span class="stx-bubble-btn"><i class="fa-solid fa-reply" aria-hidden="true"></i> ${escapeHtml(b)}</span>`).join('');
    document.getElementById('stx-preview-section').hidden = false;

    const clickSection = document.getElementById('stx-click-section');
    clickSection.hidden = !replies.length;
    if (!replies.length) return;
    const clickLabel = document.getElementById('stx-click-label');
    if (replies.length === 1) {
        clickLabel.innerHTML = `Quando o lead tocar em <q id="stx-click-btn">${escapeHtml(replies[0])}</q>`;
    } else {
        clickLabel.textContent = 'Quando o lead tocar em um dos botões';
    }
    const isRetomada = stRetomadaCfg && stRetomadaCfg.ativo && stRetomadaCfg.template_name === t.name;
    document.getElementById('stx-click-help').textContent = isRetomada
        ? 'Opcional. Essa mensagem sai sozinha assim que o lead tocar no botão. Se deixar em branco, a IA escreve na hora do clique com base na conversa.'
        : 'Opcional. Essa mensagem sai sozinha assim que o lead tocar no botão. Se deixar em branco, nada é enviado e a conversa fica com a equipe.';
}

// "Escrever com IA": rascunho da mensagem pós-clique a partir da conversa.
// Só preenche o campo — o atendente revisa antes de enviar.
async function generateClickReplyDraft() {
    const t = stSelectedTemplate();
    if (!t || !window.currentActiveChat) return;
    const btn = document.getElementById('stx-ai-btn');
    const status = document.getElementById('stx-ai-status');
    const textarea = document.getElementById('stx-click-text');
    btn.disabled = true;
    status.textContent = 'Lendo a conversa e escrevendo…';
    try {
        const res = await fetch('/api/whatsapp/click-reply-draft', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone: window.currentActiveChat.phone, templateText: stRenderBody(t), buttonText: stQuickReplies(t)[0] || '' })
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Falha ao gerar a mensagem.');
        textarea.value = json.text;
        btn.querySelector('span').textContent = 'Escrever de novo';
        status.textContent = 'Pronto. Revise e ajuste o que precisar.';
        textarea.focus();
    } catch (e) {
        status.textContent = e.message;
    } finally {
        btn.disabled = false;
    }
}

async function sendTemplateMessage() {
    if (!window.currentActiveChat || !window.currentActiveChat.phone) return;

    const tpl = stSelectedTemplate();
    if (!tpl) {
        alert('Escolha um template aprovado.');
        return;
    }
    const templateName = tpl.name;

    const activeLead = typeof leads !== 'undefined'
        ? leads.find(l => isSamePhone(l.telefone, window.currentActiveChat.phone))
        : null;
    if (activeLead && !(await claimLeadConversation(activeLead.id))) return;

    // O idioma TEM que ser exatamente o que a Meta registrou pro template — por
    // isso não é mais escolhido à parte (causava o erro #132001).
    const languageCode = (tpl.language || 'pt_BR').trim();

    // Barra cabeçalho de mídia / variável no cabeçalho / botão dinâmico / 2+
    // variáveis no corpo — tudo que exige parâmetro que não temos como montar aqui
    // (era isso que gerava #132000 "number of parameters does not match").
    const analysis = stAnalyzeTemplate(tpl);
    if (analysis.block) {
        alert(`Não dá pra enviar "${templateName}" pelo chat: ${analysis.block}.\n\nUse um template só de texto (corpo com no máximo uma variável), ou recrie esse sem cabeçalho de mídia / botão dinâmico.`);
        return;
    }

    // Corpo com 1 variável -> preenche com o nome do paciente (mesma convenção do disparo em massa).
    let templateParams;
    if (analysis.bodyVars === 1) {
        const body = (tpl.components || []).find(c => c.type === 'BODY');
        const m = ((body && body.text) || '').match(/\{\{\s*([\w\d_]+)\s*\}\}/);
        const varName = m ? m[1] : null;
        const named = varName && !/^\d+$/.test(varName);
        templateParams = [{ text: stLeadName(), parameter_name: named ? varName : undefined }];
    }

    // Mensagem pós-clique só vale pra template com botão de resposta rápida;
    // leva a assinatura do atendente como qualquer mensagem manual.
    const clickText = stQuickReplies(tpl).length ? document.getElementById('stx-click-text').value.trim() : '';
    const clickReplyText = clickText ? appendAttendantSignature(clickText) : undefined;

    const modal = document.getElementById('modalSendTemplate');
    const sendBtn = document.getElementById('stx-send-btn');
    if (sendBtn) sendBtn.disabled = true;

    try {
        const res = await fetch('/api/whatsapp/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                to: window.currentActiveChat.phone,
                biz: window.currentActiveChat.biz || '',
                isTemplate: true,
                templateName: templateName,
                languageCode: languageCode,
                templateParams: templateParams,
                clickReplyText: clickReplyText,
                message: 'template' // Placeholder exigido pelo backend
            })
        });
        const json = await res.json();

        if (json.success) {
            if (modal) modal.classList.remove('active');
            // Os modelos são da conta do número principal: de outro número, o envio cai na conversa do principal.
            if (json.biz !== undefined && json.biz !== (window.currentActiveChat.biz || '')) {
                showToast('O modelo saiu pelo número principal. Abri a conversa dele.', 'info');
                openChat(window.currentActiveChat.phone, window.currentActiveChat.name, false, json.biz);
            } else openChat(window.currentActiveChat.phone, window.currentActiveChat.name, true);
        } else {
            alert('Erro ao enviar template: ' + (json.error || 'Desconhecido'));
        }
    } catch (e) {
        alert('Falha na conexão ao enviar template: ' + e.message);
    } finally {
        if (sendBtn) sendBtn.disabled = false;
    }
}

// Trava anti-duplicidade do envio manual: evita mandar a mesma mensagem 2x sem
// querer (Enter batido duas vezes, clique duplo no botão, reenvio por lag).
let chatSendInFlight = false;
const lastManualSendByPhone = {}; // phone -> { text, ts }
const DUP_SEND_WINDOW_MS = 15000;
const normalizeForDup = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

async function confirmDuplicateSend(phone, rawText) {
    const prev = lastManualSendByPhone[phone];
    if (!prev || prev.text !== normalizeForDup(rawText)) return true;
    if ((Date.now() - prev.ts) >= DUP_SEND_WINDOW_MS) return true;
    const segs = Math.max(1, Math.round((Date.now() - prev.ts) / 1000));
    const pergunta = `Você enviou essa mesma mensagem há ${segs}s. Enviar de novo?`;
    return typeof customConfirm === 'function'
        ? customConfirm(pergunta, 'Mensagem repetida')
        : Promise.resolve(confirm(pergunta));
}

async function sendActiveChatMessage() {
    const input = document.getElementById('chat-input-text');
    const rawMsg = input.value.trim();
    if (!rawMsg || !window.currentActiveChat) return;
    if (chatSendInFlight) return; // já tem um envio em andamento — ignora o clique/Enter extra
    if (window.chatLockState && window.chatLockState.locked) {
        alert('Esta conversa está em atendimento por outro atendente. Aguarde ela ficar disponível.');
        return;
    }
    // Trava ANTES do await do confirm, senão um segundo Enter no meio do microtask escapa.
    chatSendInFlight = true;
    if (!(await confirmDuplicateSend(window.currentActiveChat.phone, rawMsg))) { chatSendInFlight = false; return; }

    const activeLead = typeof leads !== 'undefined'
        ? leads.find(l => isSamePhone(l.telefone, window.currentActiveChat.phone))
        : null;
    if (activeLead && !(await claimLeadConversation(activeLead.id))) { chatSendInFlight = false; return; }

    // Adiciona assinatura automática do atendente — mensagem primeiro, assinatura no final
    let msg = rawMsg;
    if (!rawMsg.startsWith('[FILE:') && !rawMsg.startsWith('[CAPTION:')) {
        msg = appendAttendantSignature(rawMsg);
    }
    
    input.value = '';
    input.style.height = '44px';
    clearChatDraft(window.currentActiveChat.phone, window.currentActiveChat.biz);
    if (typeof allChatsList !== 'undefined' && Array.isArray(allChatsList)) {
        filterChatContacts(document.getElementById('chat-search-input') ? document.getElementById('chat-search-input').value : '');
    }

    // Esconde o popup de mensagens rápidas se estiver aberto
    const popup = document.getElementById('quick-replies-popup');
    if (popup) popup.style.display = 'none';

    const msgsContainer = document.getElementById('chat-active-messages');
    const previewHtml = renderChatMessageContent(msg);

    msgsContainer.innerHTML += `
        <div style="display: flex; flex-direction: column; align-items: flex-end; margin-bottom: 0.65rem; opacity: 0.85;">
            <div style="background: var(--nc-bubble-out); border: 1px solid transparent; color: var(--nc-bubble-out-text); padding: ${previewHtml.includes('class="wa-img-msg"') ? '3px' : '0.65rem 1rem'}; border-radius: 16px 4px 16px 16px; max-width: 75%; box-shadow: none; font-size: 0.9rem; line-height: 1.5;">
                ${previewHtml}
            </div>
            <span style="font-size: 0.73rem; color: var(--text-muted); margin-top: 0.25rem;">Enviando...</span>
        </div>
    `;
    msgsContainer.scrollTop = msgsContainer.scrollHeight;
    
    // ============================================
    // REGRA DE NEGÓCIO:
    // Ao responder a mensagem do lead:
    // 1. Move a coluna para 'Em Atendimento' ('col-contatado') se estiver em 'col-entrada'
    // 2. Atribui a posse da conversa (owner_id/assigned_at) via trava de atendimento
    // ============================================
    if (window.currentActiveChat && window.currentActiveChat.phone && typeof leads !== 'undefined') {
        const phone = window.currentActiveChat.phone;
        const name = window.currentActiveChat.name;

        let lead = leads.find(l => isSamePhone(l.telefone, phone));

        if (lead) {
            leadIaLocal(lead, false, window.currentActiveChat.biz);
            renderChatActiveHeaderAiStatus(phone);
            if (!lead.column || lead.column === 'col-entrada') {
                lead.column = 'col-contatado';
                if (typeof renderBoard === 'function') renderBoard();
                const statusSelect = document.getElementById('chat-active-status-select');
                if (statusSelect) statusSelect.value = lead.column;

                fetch(`/api/leads/${lead.id}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ column_id: 'col-contatado', advance_only: true })
                }).catch(console.error);
            }
        } else {
            const newLead = {
                id: Date.now().toString(),
                nome: name && !name.includes('Contato') ? name : 'Lead WhatsApp',
                telefone: phone,
                origem: 'WhatsApp Orgânico',
                column: 'col-contatado',
                owner_id: null
            };
            leads.push(newLead);
            if (typeof renderBoard === 'function') renderBoard();
            const statusSelect = document.getElementById('chat-active-status-select');
            if (statusSelect) statusSelect.value = 'col-contatado';

            if (typeof saveLeadToServer === 'function') {
                saveLeadToServer(newLead).catch(console.error);
            }
        }
    }

    const targetPhone = window.currentActiveChat.phone;
    const targetBiz = window.currentActiveChat.biz || '';
    try {
        const quotedId = window.pendingReplyTo ? window.pendingReplyTo.id : undefined;
        cancelReplyTo();

        const doSend = (force) => fetch('/api/whatsapp/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to: targetPhone, biz: targetBiz, message: msg, isTemplate: false, quoted_id: quotedId, force })
        });

        let res = await doSend(false);
        if (res.status === 409) {
            // Backend barrou como duplicada — confirma com o atendente e reenvia.
            const j = await res.json().catch(() => ({}));
            const ok = typeof customConfirm === 'function'
                ? await customConfirm(j.error || 'Mensagem idêntica enviada há poucos segundos. Enviar mesmo assim?', 'Mensagem repetida')
                : confirm(j.error || 'Enviar a mesma mensagem de novo?');
            if (!ok) { openChat(targetPhone, window.currentActiveChat.name, true); return; }
            res = await doSend(true);
        }
        const json = await res.json();
        if(!json.success) {
            alert("Erro ao enviar: " + (json.error || "Desconhecido"));
        } else {
            lastManualSendByPhone[targetPhone] = { text: normalizeForDup(rawMsg), ts: Date.now() };
        }
        openChat(targetPhone, window.currentActiveChat.name, true);
    } catch(e) {
        alert("Erro na requisição: " + e.message);
    } finally {
        chatSendInFlight = false;
    }
}

function openNewMessageModal() {
    document.getElementById('modalNewChat').classList.add('active');
}

function startNewChat() {
    const phoneInput = document.getElementById('ln-lead-phone');
    if(phoneInput) {
        const phone = phoneInput.value.replace(/\D/g, '');
        if(phone.length >= 10) {
            document.getElementById('modalNewChat').classList.remove('active');
            let finalPhone = phone;
            if(!phone.startsWith('55')) finalPhone = '55' + phone;
            openChat(finalPhone, 'Novo Contato');
        } else {
            alert("Digite um telefone válido com DDD");
        }
    }
}

// ============================================
// LÓGICA DE RESPOSTAS RÁPIDAS (QUICK REPLIES `/`)
// ============================================

async function fetchQuickReplies() {
    try {
        const res = await fetch('/api/whatsapp/quick-replies');
        const json = await res.json();
        if (json.success) {
            quickReplies = json.data || [];
            quickRepliesLoaded = true;
        }
    } catch (e) {
        console.error("Erro ao buscar respostas rápidas:", e);
    }
}

// A lista era buscada uma vez só, ao abrir a página: se nessa hora a sessão
// ainda não estava logada (ou a chamada falhou), o "/" não mostrava nada até
// recarregar — e atalho criado por outro atendente nunca aparecia. Agora
// atualiza (textos + áudios) a cada "/" digitado no início, e na falta de
// lista carregada; quando chega, redesenha o popup se o "/" ainda estiver lá.
let quickRepliesLoaded = false;
let quickRepliesRefreshing = null;
function refreshQuickReplySources(inputEl) {
    if (quickRepliesRefreshing) return;
    quickRepliesRefreshing = Promise.all([fetchQuickReplies(), loadVoiceLibrary()])
        .finally(() => {
            // Redesenha ANTES de soltar a trava, senão o "/" sozinho no campo
            // dispararia outra atualização aqui dentro, em loop.
            if (inputEl && document.activeElement === inputEl && inputEl.value.startsWith('/')) handleQuickReplyInput(inputEl);
            quickRepliesRefreshing = null;
        });
}

function handleQuickReplyInput(e) {
    const inputEl = (e && e.target) ? e.target : (e && e.tagName ? e : document.getElementById('chat-input-text'));
    const val = inputEl ? inputEl.value : '';
    const popup = document.getElementById('quick-replies-popup');
    if (!popup) return;

    if (val && val.startsWith('/')) {
        if (val === '/' || !quickRepliesLoaded) refreshQuickReplySources(inputEl);
        const query = val.slice(1).toLowerCase();
        const textMatches = quickReplies.filter(qr =>
            (qr.shortcut && qr.shortcut.toLowerCase().includes(query)) ||
            (qr.content && qr.content.toLowerCase().includes(query)) ||
            (qr.title && qr.title.toLowerCase().includes(query))
        ).map(qr => ({ kind: 'text', ...qr }));

        // Áudios salvos também aparecem pelo mesmo atalho "/" — pelo comando (se
        // definido) ou pelo nome. Comando com match exato vem primeiro.
        const audioMatches = (cachedVoiceLibrary || []).filter(a =>
            (a.comando && a.comando.toLowerCase().startsWith(query)) ||
            (a.nome && a.nome.toLowerCase().includes(query))
        ).map(a => ({ kind: 'audio', ...a }))
         .sort((x, y) => {
            const xe = x.comando && x.comando.toLowerCase() === query ? 0 : 1;
            const ye = y.comando && y.comando.toLowerCase() === query ? 0 : 1;
            return xe - ye;
         });

        const matches = [...textMatches, ...audioMatches];

        if (matches.length > 0) {
            activeQuickReplyIndex = 0;
            renderQuickRepliesPopup(matches);
            popup.style.display = 'block';
        } else {
            popup.style.display = 'none';
            currentQuickReplyMatches = [];
        }
    } else {
        popup.style.display = 'none';
        currentQuickReplyMatches = [];
    }
}
window.handleQuickReplyInput = handleQuickReplyInput;
window.handleQuickRepliesInput = handleQuickReplyInput;

function handleQuickReplyKeydown(e) {
    const popup = document.getElementById('quick-replies-popup');
    if (!popup || popup.style.display === 'none') return;

    const items = popup.querySelectorAll('.qr-popup-item');
    if (items.length === 0) return;

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        activeQuickReplyIndex = (activeQuickReplyIndex + 1) % items.length;
        updateActiveQuickReplyItem(items);
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        activeQuickReplyIndex = (activeQuickReplyIndex - 1 + items.length) % items.length;
        updateActiveQuickReplyItem(items);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        selectQuickReplyByIndex(activeQuickReplyIndex);
    } else if (e.key === 'Escape') {
        popup.style.display = 'none';
        currentQuickReplyMatches = [];
    }
}

function updateActiveQuickReplyItem(items) {
    items.forEach((item, idx) => {
        if (idx === activeQuickReplyIndex) {
            item.style.background = 'rgba(16, 185, 129, 0.2)';
            item.style.borderLeft = '3px solid var(--accent-success)';
        } else {
            item.style.background = 'transparent';
            item.style.borderLeft = 'none';
        }
    });
}

let currentQuickReplyMatches = [];

function renderQuickRepliesPopup(matches) {
    const popup = document.getElementById('quick-replies-popup');
    if (!popup) return;

    currentQuickReplyMatches = matches;

    popup.innerHTML = matches.map((item, index) => {
        const activeStyle = index === 0 ? 'background: rgba(16, 185, 129, 0.2); border-left: 3px solid var(--accent-success);' : '';
        if (item.kind === 'audio') {
            return `
        <div class="qr-popup-item" data-index="${index}" onmousedown="event.preventDefault();" onclick="selectQuickReplyByIndex(${index})" style="padding: 0.6rem 1rem; cursor: pointer; border-bottom: 1px solid var(--border-color); ${activeStyle}">
            <div style="display: flex; align-items: center; gap: 0.5rem;">
                <i class="fa-solid fa-microphone" style="color: var(--accent-success); font-size: 0.8rem;"></i>
                ${item.comando ? `<strong style="color: var(--accent-success); font-size: 0.85rem;">/${escapeHtml(item.comando)}</strong>` : ''}
                <span style="font-size: 0.82rem; color: var(--text-main); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(item.nome)}</span>
                <span style="font-size: 0.72rem; color: var(--text-muted); margin-left: auto; flex-shrink: 0;">Áudio salvo</span>
            </div>
        </div>`;
        }
        return `
        <div class="qr-popup-item" data-index="${index}" onmousedown="event.preventDefault();" onclick="selectQuickReplyByIndex(${index})" style="padding: 0.6rem 1rem; cursor: pointer; border-bottom: 1px solid var(--border-color); ${activeStyle}">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.2rem;">
                <strong style="color: var(--accent-success); font-size: 0.85rem;">/${item.shortcut}</strong>
                <span style="font-size: 0.75rem; color: var(--text-muted);">${item.title || ''}</span>
            </div>
            <div style="font-size: 0.8rem; color: var(--text-main); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 300px;">
                ${item.content}
            </div>
        </div>`;
    }).join('');
}

function selectQuickReplyByIndex(index) {
    const item = currentQuickReplyMatches[index];
    const popup = document.getElementById('quick-replies-popup');
    if (!item) return;

    if (item.kind === 'audio') {
        if (popup) popup.style.display = 'none';
        currentQuickReplyMatches = [];
        const input = document.getElementById('chat-input-text');
        if (input) {
            input.value = '';
            if (typeof autoExpandChatInput === 'function') autoExpandChatInput(input);
            if (typeof saveChatDraftFromInput === 'function') saveChatDraftFromInput();
        }
        sendFromLibrary(item.id, item.nome);
        return;
    }

    const input = document.getElementById('chat-input-text');
    if (input) {
        input.value = item.content;
        if (typeof autoExpandChatInput === 'function') autoExpandChatInput(input);
        if (typeof saveChatDraftFromInput === 'function') saveChatDraftFromInput();
        input.focus();
        if (typeof input.setSelectionRange === 'function') {
            const len = input.value.length;
            input.setSelectionRange(len, len);
        }
    }
    if (popup) popup.style.display = 'none';
    currentQuickReplyMatches = [];
}

function openQuickRepliesModal(tab = 'textos') {
    document.getElementById('modalQuickReplies').classList.add('active');
    renderQuickRepliesManagement();
    switchQuickRepliesTab(tab);
}

function closeQuickRepliesModal() {
    document.getElementById('modalQuickReplies').classList.remove('active');
    cancelQuickReplyEdit();
    if (vlRecorder && vlRecorder.state === 'recording') {
        cancelLibraryRecording();
    }
}

function switchQuickRepliesTab(tab) {
    const tabTextos = document.getElementById('qr-tab-textos');
    const tabAudios = document.getElementById('qr-tab-audios');
    const panelTextos = document.getElementById('qr-panel-textos');
    const panelAudios = document.getElementById('qr-panel-audios');

    const isTextos = tab === 'textos';
    if (tabTextos) {
        tabTextos.classList.toggle('active', isTextos);
        tabTextos.style.borderBottom = isTextos ? '2px solid var(--accent-warning)' : '2px solid transparent';
        tabTextos.style.color = isTextos ? 'var(--accent-warning)' : 'var(--text-muted)';
    }
    if (tabAudios) {
        tabAudios.classList.toggle('active', !isTextos);
        tabAudios.style.borderBottom = !isTextos ? '2px solid var(--accent-warning)' : '2px solid transparent';
        tabAudios.style.color = !isTextos ? 'var(--accent-warning)' : 'var(--text-muted)';
    }
    if (panelTextos) panelTextos.style.display = isTextos ? 'flex' : 'none';
    if (panelAudios) panelAudios.style.display = isTextos ? 'none' : 'flex';

    if (!isTextos) loadVoiceLibrary();
}

function renderQuickRepliesManagement() {
    const listEl = document.getElementById('quick-replies-list');
    if (!listEl) return;

    if (quickReplies.length === 0) {
        listEl.innerHTML = '<div style="padding: 1.5rem; text-align: center; color: var(--text-muted);">Nenhuma resposta rápida cadastrada.</div>';
        return;
    }

    listEl.innerHTML = quickReplies.map(qr => `
        <div style="padding: 0.8rem 1rem; border-bottom: 1px solid var(--border-color); display: flex; justify-content: space-between; align-items: center;">
            <div style="flex: 1; margin-right: 1rem;">
                <div style="display: flex; gap: 0.5rem; align-items: center; margin-bottom: 0.3rem;">
                    <strong style="color: var(--accent-success); font-size: 0.9rem;">/${qr.shortcut}</strong>
                    <span style="font-weight: 600; color: var(--text-main); font-size: 0.85rem;">${qr.title || ''}</span>
                </div>
                <div style="font-size: 0.85rem; color: var(--text-muted); white-space: pre-wrap;">${qr.content}</div>
            </div>
            <div style="display: flex; gap: 0.4rem;">
                <button class="btn-secondary" onclick="editQuickReply('${qr.shortcut}')" title="Editar" style="padding: 0.4rem 0.6rem;"><i class="fa-solid fa-pen"></i></button>
                <button class="btn-cancel" onclick="deleteQuickReply('${qr.shortcut}')" title="Excluir" style="padding: 0.4rem 0.6rem;"><i class="fa-solid fa-trash"></i></button>
            </div>
        </div>
    `).join('');
}

async function saveQuickReply() {
    const shortcutInput = document.getElementById('qr-shortcut');
    const titleInput = document.getElementById('qr-title');
    const contentInput = document.getElementById('qr-content');

    const shortcut = shortcutInput.value.trim().replace(/^\//, '');
    const title = titleInput.value.trim();
    const content = contentInput.value.trim();

    if (!shortcut || !content) {
        alert("Preencha pelo menos o atalho (ex: ola) e o conteúdo da mensagem.");
        return;
    }

    try {
        const res = await fetch('/api/whatsapp/quick-replies', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ shortcut, title, text: content, original_shortcut: editingQuickReplyShortcut })
        });
        const json = await res.json();
        if (json.success) {
            await fetchQuickReplies();
            renderQuickRepliesManagement();
            shortcutInput.value = '';
            titleInput.value = '';
            contentInput.value = '';
            cancelQuickReplyEdit();
        } else {
            alert("Erro ao salvar: " + (json.error || 'Erro desconhecido'));
        }
    } catch (e) {
        alert("Erro na requisição: " + e.message);
    }
}

function editQuickReply(shortcut) {
    const qr = quickReplies.find(r => r.shortcut.toLowerCase() === shortcut.toLowerCase());
    if (!qr) return;

    editingQuickReplyShortcut = qr.shortcut;
    document.getElementById('qr-shortcut').value = qr.shortcut;
    document.getElementById('qr-title').value = qr.title || '';
    document.getElementById('qr-content').value = qr.content || '';
    document.getElementById('qr-cancel-edit-btn').style.display = 'inline-block';
}

function cancelQuickReplyEdit() {
    editingQuickReplyShortcut = null;
    document.getElementById('qr-shortcut').value = '';
    document.getElementById('qr-title').value = '';
    document.getElementById('qr-content').value = '';
    const cancelBtn = document.getElementById('qr-cancel-edit-btn');
    if (cancelBtn) cancelBtn.style.display = 'none';
}

async function deleteQuickReply(shortcut) {
    if (!await customConfirm(`Deseja realmente excluir a resposta rápida /${shortcut}?`, 'Excluir Resposta Rápida')) return;

    try {
        const res = await fetch(`/api/whatsapp/quick-replies?shortcut=${encodeURIComponent(shortcut)}`, {
            method: 'DELETE'
        });
        const json = await res.json();
        if (json.success) {
            await fetchQuickReplies();
            renderQuickRepliesManagement();
        } else {
            alert("Erro ao excluir: " + (json.error || 'Erro desconhecido'));
        }
    } catch (e) {
        alert("Erro na requisição: " + e.message);
    }
}

// ==========================================
// COPILOT DE IA — assistente interno do atendente. Só sugere: nunca envia nada
// sozinho e não mexe no agente automático do WhatsApp.
// ==========================================
async function copilotSummarize() {
    if (!window.currentActiveChat || !window.currentActiveChat.phone) {
        if (typeof showToast === 'function') showToast('Abra uma conversa primeiro.', 'danger');
        return;
    }
    const btn = document.getElementById('btn-copilot-summary');
    const modal = document.getElementById('modal-copilot-summary');
    const body = document.getElementById('copilot-summary-body');
    if (body) body.innerHTML = '<span class="amicro-loader"><span></span><span></span><span></span></span> Gerando resumo...';
    if (modal) modal.style.display = 'flex';
    if (btn) btn.disabled = true;
    try {
        const res = await fetch('/api/copilot/summarize', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone: window.currentActiveChat.phone })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Falha ao resumir.');
        if (body) body.textContent = data.summary || 'Sem resumo.';
    } catch (e) {
        if (body) body.textContent = 'Não foi possível gerar o resumo: ' + e.message;
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function copilotDraftReply() {
    if (!window.currentActiveChat || !window.currentActiveChat.phone) {
        if (typeof showToast === 'function') showToast('Abra uma conversa primeiro.', 'danger');
        return;
    }
    let instruction = '';
    if (typeof customPrompt === 'function') {
        instruction = await customPrompt('O que você quer dizer ao paciente? Deixe em branco para a IA sugerir o próximo passo da venda.', '', 'Escrever resposta com IA');
    }
    if (instruction == null) return;

    const input = document.getElementById('chat-input-text');
    const btn = document.getElementById('btn-copilot-draft');
    const prevPlaceholder = input ? input.placeholder : '';
    if (input) { input.disabled = true; input.placeholder = ''; }
    if (btn) { btn.disabled = true; btn.classList.add('is-loading'); }
    const fimAnimacao = iaGerandoMostrar(input);
    let textoGerado = '';
    try {
        const res = await fetch('/api/copilot/draft-reply', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone: window.currentActiveChat.phone, instruction: String(instruction).trim() })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Falha ao gerar.');
        if (input && data.text) {
            textoGerado = String(data.text);
        } else if (typeof showToast === 'function') {
            showToast('A IA não retornou texto.', 'danger');
        }
    } catch (e) {
        if (typeof showToast === 'function') showToast('Erro: ' + e.message, 'danger');
    } finally {
        fimAnimacao();
        if (input) { input.disabled = false; input.placeholder = prevPlaceholder; }
        if (btn) { btn.disabled = false; btn.classList.remove('is-loading'); }
    }
    if (input && textoGerado) {
        await iaDigitarNoInput(input, textoGerado);
        if (typeof saveChatDraftFromInput === 'function') saveChatDraftFromInput();
        input.focus();
    }
}

// Animação enquanto a IA escreve: brilho correndo na caixa de mensagem e o
// texto "Escrevendo resposta" com reticências. Devolve a função que desliga.
function iaGerandoMostrar(input) {
    if (!input || !input.parentElement) return () => {};
    const caixa = input.parentElement;
    const aviso = document.createElement('div');
    aviso.className = 'ia-gerando';
    aviso.setAttribute('aria-live', 'polite');
    aviso.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles ia-gerando__ico"></i>'
        + '<span class="ia-gerando__txt">Escrevendo resposta</span>'
        + '<span class="ia-gerando__pontos"><i></i><i></i><i></i></span>';
    caixa.appendChild(aviso);
    // O anel vai na barra arredondada inteira (.wa-barra); sem ela, no próprio campo.
    const barra = input.closest('.wa-barra');
    input.classList.add('ia-gerando-ativo');
    if (barra) barra.classList.add('ia-gerando-ativo');
    return () => { aviso.remove(); input.classList.remove('ia-gerando-ativo'); if (barra) barra.classList.remove('ia-gerando-ativo'); };
}

// Coloca a resposta na caixa como se estivesse sendo digitada (rápido: no
// máximo ~1,2 s, qualquer tamanho).
function iaDigitarNoInput(input, texto) {
    const fim = () => { input.value = texto; if (typeof autoExpandChatInput === 'function') autoExpandChatInput(input); };
    const letras = Array.from(texto);
    const passos = Math.min(60, letras.length);
    const porPasso = Math.ceil(letras.length / passos);
    input.classList.add('ia-digitando');
    return new Promise((resolve) => {
        let i = 0;
        const tick = () => {
            i = Math.min(letras.length, i + porPasso);
            input.value = letras.slice(0, i).join('');
            if (typeof autoExpandChatInput === 'function') autoExpandChatInput(input);
            if (i < letras.length) setTimeout(tick, 20);
            else { fim(); input.classList.remove('ia-digitando'); resolve(); }
        };
        tick();
    });
}

// ==========================================================================
// REDIMENSIONAMENTO DA SIDEBAR DO CHAT E DA FICHA DO LEAD (ARRASTAR E SOLTAR)
// ==========================================================================
// side 'left': o painel fica à esquerda do divisor (arrastar pra direita alarga);
// side 'right': o painel fica à direita do divisor (arrastar pra esquerda alarga).
function attachWidthResizer({ resizer, target, storageKey, defaultWidth, minWidth, maxWidth, side = 'left' }) {
    // Restaura largura salva anteriormente pelo usuário
    const savedWidth = localStorage.getItem(storageKey);
    if (savedWidth) {
        const parsed = parseInt(savedWidth, 10);
        if (!isNaN(parsed) && parsed >= minWidth) {
            target.style.width = `${parsed}px`;
        }
    }

    let isDragging = false;
    let startX = 0;
    let startWidth = 0;

    const startDrag = (clientX) => {
        isDragging = true;
        startX = clientX;
        startWidth = target.getBoundingClientRect().width;

        document.body.classList.add('is-chat-resizing');
        resizer.classList.add('is-resizing');
    };

    const doDrag = (clientX) => {
        if (!isDragging) return;
        const deltaX = side === 'right' ? startX - clientX : clientX - startX;
        const newWidth = Math.min(Math.max(startWidth + deltaX, minWidth), Math.max(minWidth, maxWidth()));
        target.style.width = `${newWidth}px`;
    };

    const stopDrag = () => {
        if (!isDragging) return;
        isDragging = false;
        // Mede ANTES de tirar a classe: ela desliga a transição de largura da
        // ficha do lead; medir depois pega a largura no meio da animação.
        const finalWidth = target.getBoundingClientRect().width;
        document.body.classList.remove('is-chat-resizing');
        resizer.classList.remove('is-resizing');

        localStorage.setItem(storageKey, Math.round(finalWidth));
    };

    // Eventos de Mouse
    resizer.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        startDrag(e.clientX);

        const onMouseMove = (moveEvent) => doDrag(moveEvent.clientX);
        const onMouseUp = () => {
            stopDrag();
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
        };

        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
    });

    // Eventos de Toque (Trackpad / Touchscreens)
    resizer.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) return;
        startDrag(e.touches[0].clientX);

        const onTouchMove = (moveEvent) => {
            if (moveEvent.touches.length === 1) doDrag(moveEvent.touches[0].clientX);
        };
        const onTouchEnd = () => {
            stopDrag();
            window.removeEventListener('touchmove', onTouchMove);
            window.removeEventListener('touchend', onTouchEnd);
        };

        window.addEventListener('touchmove', onTouchMove, { passive: true });
        window.addEventListener('touchend', onTouchEnd);
    });

    // Duplo clique: redefine para a largura padrão
    resizer.addEventListener('dblclick', () => {
        target.style.width = `${defaultWidth}px`;
        localStorage.setItem(storageKey, defaultWidth);
    });
}

function initChatSidebarResizer() {
    const resizer = document.getElementById('chat-sidebar-resizer');
    const sidebar = document.getElementById('chat-sidebar') || document.querySelector('.chat-sidebar');
    if (!resizer || !sidebar) return;
    attachWidthResizer({
        resizer, target: sidebar, storageKey: 'crm_chat_sidebar_width',
        defaultWidth: 400, minWidth: 280,
        maxWidth: () => Math.min(window.innerWidth * 0.65, 800)
    });
}

// Ficha do lead (painel da direita). O divisor só aparece com a ficha visível —
// ela é mostrada/ocultada por style.display (sem conversa aberta) e pela classe
// lp-hidden (botão Ficha), então acompanha as duas mudanças.
function initLeadPanelResizer() {
    const resizer = document.getElementById('chat-lead-resizer');
    const panel = document.getElementById('chat-lead-panel');
    if (!resizer || !panel) return;
    attachWidthResizer({
        resizer, target: panel, storageKey: 'crm_chat_lead_panel_width',
        defaultWidth: 320, minWidth: 280,
        maxWidth: () => Math.min(window.innerWidth * 0.45, 640),
        side: 'right'
    });
    const sync = () => { resizer.hidden = getComputedStyle(panel).display === 'none'; };
    new MutationObserver(sync).observe(panel, { attributes: true, attributeFilter: ['style', 'class'] });
    sync();
}

// Inicializa no carregamento
window.addEventListener('DOMContentLoaded', () => {
    fetchQuickReplies();
    loadVoiceLibrary();
    loadChatSettings();
    initChatSidebarResizer();
    initLeadPanelResizer();
    const chatInput = document.getElementById('chat-input-text');
    if (chatInput) {
        chatInput.addEventListener('input', handleQuickReplyInput);
        chatInput.addEventListener('keydown', handleQuickReplyKeydown);
        // Clicar fora fecha o popup; voltar pro campo com "/atalho" já digitado
        // (ou com rascunho restaurado) reabre sem precisar apagar e digitar de novo.
        chatInput.addEventListener('focus', handleQuickReplyInput);
    }
});

// Executa imediatamente caso o script seja avaliado após o carregamento do DOM
if (document.readyState !== 'loading') {
    initChatSidebarResizer();
    initLeadPanelResizer();
}


// Polling global em segundo plano (lista de conversas, presença, conversa aberta).
// A lista vem de um cache no servidor que é remendado a cada mensagem nova
// (waChatsCacheTouch) e o poll manda a versão que já tem — quando nada mudou o
// servidor lê uma linha minúscula e não devolve a lista. Na Vercel não há SSE
// (ver /api/kanban/events), então esse poll é o que traz mensagem nova. Cada
// chamada conta na cota de funções da Vercel, por isso o ritmo depende da tela:
// com o chat aberto, conversa a cada 10s, presença a cada 20s e lista a cada 30s;
// fora do chat, só a lista (pro ponto de notificação), a cada 60s.
function startGlobalChatCheck() {
    if (window.globalChatCheckInterval) return;
    let globalChatTick = 0;
    window.globalChatCheckInterval = setInterval(() => {
        globalChatTick++;
        // Ninguém mexendo na tela: só a lista, a cada 60s (traz mensagem nova e o
        // ponto de notificação); conversa aberta e presença esperam a volta.
        if (window.crmUsuarioOcioso && window.crmUsuarioOcioso()) {
            if (globalChatTick % 6 === 1 && typeof loadChats === 'function') loadChats(true);
            return;
        }
        const chatView = document.getElementById('view-chat');
        const chatVisivel = !!chatView && chatView.style.display !== 'none';
        if (chatVisivel) {
            if (globalChatTick % 2 === 1 && typeof refreshChatPresence === 'function') refreshChatPresence();
            if (window.currentActiveChat && typeof openChat === 'function') openChat(window.currentActiveChat.phone, window.currentActiveChat.name, true);
        }
        if (globalChatTick % (chatVisivel ? 3 : 6) === 1 && typeof loadChats === 'function') loadChats(true);
    }, 10000);
}
startGlobalChatCheck();

// Primeira carga da presença assim que o script sobe (sem esperar os 6s).
if (typeof refreshChatPresence === 'function') setTimeout(refreshChatPresence, 800);

// ============================================================================
// MENSAGENS PROGRAMADAS — programar pelo chat e ver/editar/cancelar as desta
// conversa, inclusive as que a IA programou ao combinar um retorno.
// ============================================================================
let schedMsgs = [];
let schedEditId = null;
let schedTemplates = null;
let schedLastLoad = { phone: null, at: 0 };
// Follow-up escrito pela Nati esperando aprovação (modo revisão do follow-up).
let fuRascunhos = [];
// Mesma quebra do servidor (followup-ia.js, baloesDoFollowup): um balão por
// bloco separado por linha em branco, no máximo 3.
function fuBaloes(texto) {
    const p = String(texto || '').split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
    return p.length <= 3 ? p : [...p.slice(0, 2), p.slice(2).join('\n\n')];
}

function schedParse(sql) { return new Date(String(sql).replace(' ', 'T') + 'Z'); }
function schedFmt(sql) {
    return schedParse(sql).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}
function schedLocalInput(d) {
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// "Enviar em" usa o mesmo calendário (AirDatepicker) do resto do CRM, com hora —
// o datetime-local nativo abria o seletor do navegador, fora da identidade visual.
// Sem a lib carregada, o campo continua nativo e o save lê o .value dele.
let schedWhenPicker = null;
let schedWhen = null; // Date escolhida no calendário
function schedSetWhen(d) {
    schedWhen = d;
    const el = document.getElementById('sched-when');
    if (!schedWhenPicker && typeof AirDatepicker !== 'undefined') {
        el.type = 'text';
        el.readOnly = true;
        schedWhenPicker = new AirDatepicker(el, {
            locale: typeof airDatepickerLocalePt !== 'undefined' ? airDatepickerLocalePt : undefined,
            dateFormat: 'dd/MM/yyyy',
            timepicker: true,
            timeFormat: 'HH:mm',
            minutesStep: 5,
            position: 'bottom left',
            onSelect({ date }) { schedWhen = date || null; }
        });
        el._adpInstance = schedWhenPicker; // closeAllAirDatepickers() também fecha este
    }
    if (schedWhenPicker) {
        schedWhenPicker.update({ minDate: new Date() });
        schedWhenPicker.selectDate(d, { silent: true });
        schedWhenPicker.setViewDate(d);
    } else {
        el.value = schedLocalInput(d);
    }
}
function schedGetWhen() {
    if (schedWhenPicker) return schedWhen;
    const v = document.getElementById('sched-when').value;
    return v ? new Date(v) : null;
}

async function loadScheduledMsgs(phone) {
    schedLastLoad = { phone, at: Date.now() };
    try {
        const [res, resFu] = await Promise.all([
            fetch('/api/scheduled-msgs?phone=' + encodeURIComponent(phone)),
            fetch('/api/followup/rascunhos?phone=' + encodeURIComponent(phone)).catch(() => null),
        ]);
        const json = await res.json();
        if (!res.ok) throw new Error(json.error);
        const jsonFu = resFu && resFu.ok ? await resFu.json().catch(() => ({})) : {};
        if (!window.currentActiveChat || window.currentActiveChat.phone !== phone) return; // já trocou de conversa
        schedMsgs = json.mensagens || [];
        fuRascunhos = jsonFu.rascunhos || [];
    } catch (e) {
        schedMsgs = [];
        fuRascunhos = [];
    }
    renderScheduledStrip();
}

function renderScheduledStrip() {
    const strip = document.getElementById('chat-scheduled-strip');
    if (!strip) return;
    if (!schedMsgs.length && !fuRascunhos.length) { strip.style.display = 'none'; strip.innerHTML = ''; return; }
    strip.style.display = 'flex';
    const rascunhosHtml = fuRascunhos.map(r =>
        '<div class="sched-item is-draft">' +
        '<i class="fa-solid fa-wand-magic-sparkles"></i>' +
        '<div class="sched-item-body">' +
        '<div class="sched-item-when">Follow-up escrito pela Nati <span>· lembrete ' + Number(r.passo) + ' de ' + Number(r.total) + ', aguardando sua aprovação</span></div>' +
        // Um balão por bloco, como vai chegar no WhatsApp (mesma quebra de baloesDoFollowup).
        '<div class="sched-item-baloes">' + fuBaloes(r.texto).map(b => '<div class="sched-item-text is-full is-balao">' + escapeHtml(b) + '</div>').join('') + '</div>' +
        (r.midia_id ? '<div class="sched-item-foto">' +
            '<img src="' + (r.midia_thumb ? 'data:image/jpeg;base64,' + r.midia_thumb : '/api/media/' + encodeURIComponent(r.midia_id) + '/raw') + '" alt="">' +
            '<span>Foto de resultado que vai junto: ' + escapeHtml(r.midia_nome || 'da biblioteca') + '</span></div>' : '') +
        '</div>' +
        '<button class="sched-item-btn is-primary" onclick="enviarRascunhoFollowup(\'' + r.id + '\', this)">Enviar</button>' +
        '<button class="sched-item-btn" onclick="editarRascunhoFollowup(\'' + r.id + '\')">Editar</button>' +
        '<button class="sched-item-btn is-danger" onclick="descartarRascunhoFollowup(\'' + r.id + '\')">Descartar</button>' +
        '</div>').join('');
    strip.innerHTML = rascunhosHtml + schedMsgs.map(m => {
        const falhou = m.status === 'falhou';
        const quem = m.origem === 'ia' ? 'combinado pela IA' : 'por ' + (m.created_by || 'equipe');
        return '<div class="sched-item' + (falhou ? ' is-failed' : '') + '">' +
            '<i class="fa-regular ' + (falhou ? 'fa-circle-xmark' : 'fa-clock') + '"></i>' +
            '<div class="sched-item-body">' +
            '<div class="sched-item-when">' + (falhou ? 'Não saiu em ' : 'Programada para ') + escapeHtml(schedFmt(m.send_at)) +
            ' <span>· ' + escapeHtml(quem) + '</span></div>' +
            '<div class="sched-item-text">' + escapeHtml(falhou ? (m.erro || '') : m.texto) + '</div>' +
            '</div>' +
            '<button class="sched-item-btn" onclick="openScheduleMsgModal(\'' + m.id + '\')">' + (falhou ? 'Refazer' : 'Editar') + '</button>' +
            '<button class="sched-item-btn is-danger" onclick="cancelScheduledMsg(\'' + m.id + '\')">Cancelar</button>' +
            '</div>';
    }).join('');
}

// Só templates que o envio interno sabe preencher: até 1 variável no corpo
// (vai o primeiro nome) e sem cabeçalho de mídia.
function schedTemplateUsavel(t) {
    if (t.status !== 'APPROVED') return false;
    const comps = t.components || [];
    const body = comps.find(c => c.type === 'BODY');
    const header = comps.find(c => c.type === 'HEADER');
    const vars = ((body && body.text) || '').match(/\{\{[^}]+\}\}/g) || [];
    return vars.length <= 1 && (!header || (String(header.format || 'TEXT').toUpperCase() === 'TEXT' && !/\{\{/.test(header.text || '')));
}

async function schedFillTemplates(selected) {
    const sel = document.getElementById('sched-template');
    if (!schedTemplates) {
        sel.innerHTML = '<option value="">Carregando templates…</option>';
        try {
            const res = await fetch('/api/whatsapp/templates');
            const json = await res.json();
            if (!res.ok) throw new Error(json.error);
            schedTemplates = (json.data || []).filter(schedTemplateUsavel);
        } catch (e) {
            sel.innerHTML = '<option value="">Não consegui carregar os templates</option>';
            return;
        }
    }
    const nomes = [...new Set(schedTemplates.map(t => t.name))];
    if (!nomes.includes(selected)) selected = '';
    sel.innerHTML = '<option value="">Nenhum (só sai se a janela de 24h estiver aberta)</option>' +
        nomes.map(n => '<option value="' + escapeHtml(n) + '"' + (n === selected ? ' selected' : '') + '>' + escapeHtml(n) + '</option>').join('');
    schedShowTemplatePreview();
}

function schedShowTemplatePreview() {
    const name = document.getElementById('sched-template').value;
    const t = (schedTemplates || []).find(x => x.name === name);
    const body = t && (t.components || []).find(c => c.type === 'BODY');
    document.getElementById('sched-template-preview').textContent = body ? body.text : '';
}

async function openScheduleMsgModal(id) {
    if (!window.currentActiveChat) return;
    schedEditId = id || null;
    const m = id ? schedMsgs.find(x => x.id === id) : null;
    const input = document.getElementById('chat-input-text');
    document.getElementById('sched-texto').value = m ? m.texto : (input ? input.value.trim() : '');
    let quando = m && m.status === 'agendada' ? schedParse(m.send_at) : null;
    if (!quando) {
        quando = new Date();
        quando.setDate(quando.getDate() + 1);
        quando.setHours(9, 30, 0, 0);
    }
    schedSetWhen(quando);
    document.getElementById('sched-cancelar').checked = m ? !!m.cancelar_se_responder : true;
    document.getElementById('sched-title').textContent = m ? 'Editar mensagem programada' : 'Programar mensagem';
    document.getElementById('sched-para').textContent = window.currentActiveChat.name || window.currentActiveChat.phone;
    document.getElementById('sched-save-btn').disabled = false;
    document.getElementById('modalScheduleMsg').classList.add('active');
    await schedFillTemplates(m ? (m.template_name || '') : 'continuidade');
}

async function saveScheduledMsg() {
    const chat = window.currentActiveChat;
    const texto = document.getElementById('sched-texto').value.trim();
    const quando = schedGetWhen();
    if (!chat || !texto || !quando) { showToast('Preencha a mensagem e a data.', 'danger'); return; }
    const btn = document.getElementById('sched-save-btn');
    btn.disabled = true;
    try {
        const res = await fetch(schedEditId ? '/api/scheduled-msgs/' + schedEditId : '/api/scheduled-msgs', {
            method: schedEditId ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                phone: chat.phone,
                biz: chat.biz || '',
                texto,
                send_at: new Date(quando).toISOString(),
                template_name: document.getElementById('sched-template').value,
                cancelar_se_responder: document.getElementById('sched-cancelar').checked
            })
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error);
        // O texto veio do campo do chat: limpa o campo (e o rascunho) pra não mandar duas vezes.
        const input = document.getElementById('chat-input-text');
        if (!schedEditId && input && input.value.trim() === texto) {
            input.value = '';
            if (typeof autoExpandChatInput === 'function') autoExpandChatInput(input);
            if (typeof saveChatDraftFromInput === 'function') saveChatDraftFromInput();
        }
        document.getElementById('modalScheduleMsg').classList.remove('active');
        showToast('Mensagem programada para ' + new Date(quando).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + '.');
        loadScheduledMsgs(chat.phone);
    } catch (e) {
        showToast(e.message || 'Erro ao programar a mensagem.', 'danger');
        btn.disabled = false;
    }
}

async function enviarRascunhoFollowup(id, btn) {
    if (btn) btn.disabled = true;
    try {
        const res = await fetch('/api/followup/rascunhos/' + id + '/enviar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || 'Não foi possível enviar.');
        if (json.aviso) showToast(json.aviso, 'danger');
        else showToast('Follow-up enviado.');
    } catch (e) {
        showToast(e.message, 'danger');
    }
    if (window.currentActiveChat) {
        loadScheduledMsgs(window.currentActiveChat.phone);
        openChat(window.currentActiveChat.phone, window.currentActiveChat.name, true);
    }
}

// Leva o texto pra caixa de mensagem: a pessoa ajusta e envia como uma mensagem normal.
async function editarRascunhoFollowup(id) {
    const r = fuRascunhos.find(x => x.id === id);
    if (!r) return;
    const input = document.getElementById('chat-input-text');
    if (input) {
        input.value = r.texto;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
    }
    fuRascunhos = fuRascunhos.filter(x => x.id !== id);
    renderScheduledStrip();
    fetch('/api/followup/rascunhos/' + id + '/descartar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ motivo: 'editado' }) }).catch(() => {});
}

async function descartarRascunhoFollowup(id) {
    try {
        const res = await fetch('/api/followup/rascunhos/' + id + '/descartar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        if (!res.ok) throw new Error();
        fuRascunhos = fuRascunhos.filter(x => x.id !== id);
        renderScheduledStrip();
        showToast('Follow-up descartado.');
    } catch (e) {
        showToast('Não foi possível descartar.', 'danger');
    }
}

async function cancelScheduledMsg(id) {
    if (!await customConfirm('Cancelar esta mensagem programada? Ela não vai mais sair.', 'Cancelar mensagem')) return;
    try {
        const res = await fetch('/api/scheduled-msgs/' + id, { method: 'DELETE' });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error);
        showToast('Mensagem programada cancelada.');
        if (window.currentActiveChat) loadScheduledMsgs(window.currentActiveChat.phone);
    } catch (e) { showToast(e.message || 'Erro ao cancelar.', 'danger'); }
}

// === COBRANÇA PIX NO CHAT ===
// Chave da clínica fica em /api/settings/pix (só o admin altera); o servidor
// gera o código copia e cola com o valor e manda como cartão de pagamento.
let pixmConfig = null;

function pixmIsAdmin() {
    return typeof loggedUser !== 'undefined' && loggedUser && (loggedUser.role === 'admin' || loggedUser.username === 'admin');
}

function pixmValor() {
    const bruto = String(document.getElementById('pixm-valor').value || '').trim().replace(/\s|R\$/g, '');
    // "1.234,56" -> 1234.56 ; "179,9" -> 179.9 ; "179.90" -> 179.9
    const norm = bruto.includes(',') ? bruto.replace(/\./g, '').replace(',', '.') : bruto;
    const v = Number(norm);
    return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
}

function pixmBRL(v) {
    return 'R$ ' + Number(v).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function pixmMsg(texto, erro) {
    const el = document.getElementById('pixm-msg');
    el.textContent = texto || '';
    el.classList.toggle('is-error', !!erro);
}

function pixmToggleConfig(abrir) {
    const box = document.getElementById('pixm-config');
    box.hidden = !abrir;
    document.getElementById('pixm-edit-btn').hidden = abrir || !pixmIsAdmin();
    document.getElementById('pixm-config-cancel').hidden = !pixmConfig;
    if (abrir) {
        document.getElementById('pixm-chave').value = (pixmConfig && pixmConfig.chave) || '';
        document.getElementById('pixm-nome').value = (pixmConfig && pixmConfig.nome) || '';
        document.getElementById('pixm-cidade').value = (pixmConfig && pixmConfig.cidade) || '';
        document.getElementById('pixm-chave').focus();
    }
    pixmPreview();
}

function pixmRenderRecebedor() {
    const txt = document.getElementById('pixm-recebedor-txt');
    const ROT = { CPF: 'CPF', CNPJ: 'CNPJ', EMAIL: 'E-mail', PHONE: 'Telefone', EVP: 'Chave aleatória' };
    if (pixmConfig) {
        txt.innerHTML = `<i class="fa-solid fa-building-columns"></i> <strong>${escapeHtml(pixmConfig.nome)}</strong> · ${escapeHtml(ROT[pixmConfig.tipo] || 'Chave')}: ${escapeHtml(pixmConfig.chave)}`;
    } else {
        txt.innerHTML = pixmIsAdmin()
            ? '<i class="fa-solid fa-circle-info"></i> Cadastre a chave Pix da clínica para começar.'
            : '<i class="fa-solid fa-circle-info"></i> A chave Pix da clínica ainda não foi cadastrada. Peça ao administrador.';
    }
    document.getElementById('pixm-edit-btn').hidden = !pixmConfig || !pixmIsAdmin();
}

async function openPixModal() {
    if (!window.currentActiveChat || !window.currentActiveChat.phone) return;
    const modal = document.getElementById('modalSendPix');
    document.getElementById('pixm-valor').value = '';
    document.getElementById('pixm-item').value = '';
    document.getElementById('pixm-config').hidden = true;
    pixmMsg('');
    modal.classList.add('active');
    try {
        const r = await fetch('/api/settings/pix').then(x => x.json());
        pixmConfig = r.config || null;
    } catch (e) { pixmConfig = null; }
    pixmRenderRecebedor();
    if (!pixmConfig && pixmIsAdmin()) pixmToggleConfig(true);
    else document.getElementById('pixm-valor').focus();
    pixmPreview();
}

function closePixModal() {
    document.getElementById('modalSendPix').classList.remove('active');
}

async function pixmSaveConfig() {
    const body = {
        chave: document.getElementById('pixm-chave').value.trim(),
        nome: document.getElementById('pixm-nome').value.trim(),
        cidade: document.getElementById('pixm-cidade').value.trim()
    };
    pixmMsg('Salvando…');
    try {
        const res = await fetch('/api/settings/pix', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error || 'Não consegui salvar.');
        pixmConfig = j.config;
        pixmRenderRecebedor();
        pixmToggleConfig(false);
        pixmMsg('Chave Pix salva.');
        document.getElementById('pixm-valor').focus();
    } catch (e) {
        pixmMsg(e.message, true);
    }
}

function pixmPreview() {
    const v = pixmValor();
    const item = document.getElementById('pixm-item').value.trim() || 'Atendimento Natuclinic';
    const pronto = !!(v && pixmConfig && document.getElementById('pixm-config').hidden);
    document.getElementById('pixm-send-btn').disabled = !pronto;
    document.getElementById('pixm-preview').innerHTML = renderPixCard({
        valor: v ? pixmBRL(v) : 'R$ 0,00',
        item,
        recebedor: pixmConfig ? pixmConfig.nome : 'Natuclinic',
        texto: `Segue o Pix de ${v ? pixmBRL(v) : 'R$ 0,00'} referente a ${item} 💚\nToque em "Copiar código Pix" e cole no app do seu banco, na opção Pix Copia e Cola.`
    });
}

async function sendPixCharge() {
    const v = pixmValor();
    if (!v || !window.currentActiveChat) return;
    const btn = document.getElementById('pixm-send-btn');
    btn.disabled = true;
    pixmMsg('Enviando…');
    try {
        const res = await fetch('/api/whatsapp/send-pix', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to: window.currentActiveChat.phone, biz: window.currentActiveChat.biz || '', valor: v, item: document.getElementById('pixm-item').value.trim() })
        });
        const j = await res.json();
        if (!res.ok || !j.success) throw new Error(j.error || 'Não consegui enviar o Pix.');
        closePixModal();
        openChat(window.currentActiveChat.phone, window.currentActiveChat.name, true);
    } catch (e) {
        const janela = /24|window|re-engagement|131047/i.test(e.message);
        pixmMsg(janela
            ? 'A conversa está fora da janela de 24h. Envie um template para o paciente responder e depois mande o Pix.'
            : 'Não foi enviado: ' + e.message, true);
        btn.disabled = false;
    }
}

// Cartão de pagamento Pix (usado na prévia e no balão do histórico).
function renderPixCard({ valor, item, recebedor, texto, codigo }) {
    const copiar = codigo
        ? `onclick="pixCopiarCodigo(this)" data-codigo="${escapeHtml(codigo)}" title="Copiar o código Pix enviado"`
        : 'title="Botão que o paciente usa para copiar o código"';
    return `
        <div class="pix-card">
            <div class="pix-card-top">
                <span class="pix-card-icon"><i class="fa-brands fa-pix"></i></span>
                <div class="pix-card-info">
                    <span class="pix-card-nome">${escapeHtml(recebedor)}</span>
                    <span class="pix-card-item">${escapeHtml(item)}</span>
                </div>
                <span class="pix-card-valor">${escapeHtml(valor)}</span>
            </div>
            ${texto ? `<div class="pix-card-texto">${formatWhatsAppFormatting(texto)}</div>` : ''}
            <div class="pix-card-btn" ${copiar}><i class="fa-regular fa-copy"></i><span>Copiar código Pix</span></div>
        </div>`;
}

function pixCopiarCodigo(el) {
    const codigo = el.getAttribute('data-codigo');
    if (!codigo) return;
    navigator.clipboard.writeText(codigo).then(() => {
        const span = el.querySelector('span');
        const antes = span.textContent;
        span.textContent = 'Código copiado!';
        setTimeout(() => { span.textContent = antes; }, 1600);
    }).catch(() => {});
}

// Balão do histórico: "💠 _Cobrança Pix_" + linhas Valor/Item/Recebedor/Chave/Código.
function renderPixBubble(raw) {
    const campo = (rot) => {
        const m = String(raw).match(new RegExp('^' + rot + '[^:]*: (.*)$', 'm'));
        return m ? m[1].trim() : '';
    };
    const valor = campo('Valor');
    const item = campo('Item');
    return renderPixCard({
        valor,
        item,
        recebedor: campo('Recebedor'),
        texto: `Segue o Pix de ${valor} referente a ${item} 💚`,
        codigo: campo('Código')
    });
}


// ============================================================================
// FIGURINHAS: painel com as recentes (recebidas e enviadas) + criar a partir de
// uma imagem (vira WebP 512x512 com fundo transparente, como o WhatsApp exige).
// ============================================================================
function fecharFigurinhas() { document.getElementById('wa-figurinhas-painel')?.remove(); document.removeEventListener('mousedown', figurinhasCliqueFora, true); }
function figurinhasCliqueFora(e) {
    const p = document.getElementById('wa-figurinhas-painel');
    if (p && !p.contains(e.target) && !e.target.closest('#btn-chat-sticker')) fecharFigurinhas();
}
async function abrirFigurinhas() {
    if (document.getElementById('wa-figurinhas-painel')) return fecharFigurinhas();
    if (!window.currentActiveChat) { if (typeof showToast === 'function') showToast('Abra uma conversa primeiro.', 'danger'); return; }
    const btn = document.getElementById('btn-chat-sticker');
    const painel = document.createElement('div');
    painel.id = 'wa-figurinhas-painel';
    painel.className = 'wa-figurinhas';
    painel.innerHTML = `
        <div class="wa-figurinhas__topo">
            <span>Figurinhas</span>
            <label class="wa-figurinhas__criar" title="Transforma uma imagem em figurinha">
                <i class="fa-solid fa-plus"></i> Criar de uma imagem
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onchange="figurinhaDeArquivo(this)">
            </label>
        </div>
        <div class="wa-figurinhas__grade" id="wa-figurinhas-grade"><div class="wa-figurinhas__vazio">Carregando…</div></div>`;
    document.body.appendChild(painel);
    const r = btn.getBoundingClientRect();
    painel.style.left = Math.max(8, Math.min(window.innerWidth - painel.offsetWidth - 8, r.right - painel.offsetWidth)) + 'px';
    painel.style.top = Math.max(8, r.top - painel.offsetHeight - 10) + 'px';
    setTimeout(() => document.addEventListener('mousedown', figurinhasCliqueFora, true), 0);
    try {
        const j = await (await fetch('/api/whatsapp/stickers')).json();
        const grade = document.getElementById('wa-figurinhas-grade');
        if (!grade) return;
        const lista = j.figurinhas || [];
        grade.innerHTML = lista.length
            ? lista.map(src => `<button class="wa-figurinhas__item" title="Enviar" onclick="enviarFigurinha('${src}')"><img src="${src}" alt="" loading="lazy" onerror="this.parentElement.remove()"></button>`).join('')
            : '<div class="wa-figurinhas__vazio">As figurinhas que chegarem nas conversas aparecem aqui. Você também pode criar uma a partir de uma imagem.</div>';
        painel.style.top = Math.max(8, r.top - painel.offsetHeight - 10) + 'px';
    } catch (e) {
        const grade = document.getElementById('wa-figurinhas-grade');
        if (grade) grade.innerHTML = '<div class="wa-figurinhas__vazio">Não deu para carregar as figurinhas.</div>';
    }
}
function enviarFigurinha(src) {
    fecharFigurinhas();
    sendCustomChatMessage('[FILE:Figurinha.webp]\n' + src, 'Figurinha.webp');
}
function figurinhaLerArquivo(file) {
    return new Promise((ok, erro) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = erro; r.readAsDataURL(file); });
}
function figurinhaCarregarImagem(src) {
    return new Promise((ok, erro) => { const img = new Image(); img.onload = () => ok(img); img.onerror = erro; img.src = src; });
}
// WhatsApp exige WebP 512x512; estática até 100 KB, animada até 500 KB.
async function figurinhaDeArquivo(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    try {
        const dataUrl = await figurinhaLerArquivo(file);
        const img = await figurinhaCarregarImagem(dataUrl);
        if (file.type === 'image/webp' && img.naturalWidth === 512 && img.naturalHeight === 512 && file.size <= 500 * 1024) {
            return enviarFigurinha(dataUrl); // já está no formato (pode ser animada)
        }
        const canvas = document.createElement('canvas');
        canvas.width = 512; canvas.height = 512;
        const ctx = canvas.getContext('2d');
        const esc = Math.min(512 / img.naturalWidth, 512 / img.naturalHeight);
        const w = Math.round(img.naturalWidth * esc), h = Math.round(img.naturalHeight * esc);
        ctx.drawImage(img, Math.round((512 - w) / 2), Math.round((512 - h) / 2), w, h);
        let saida = '';
        for (const q of [0.92, 0.8, 0.65, 0.5, 0.35, 0.2, 0.1]) {
            saida = canvas.toDataURL('image/webp', q);
            if (!saida.startsWith('data:image/webp')) throw new Error('webp');
            if ((saida.length - saida.indexOf(',') - 1) * 0.75 <= 100 * 1024) break;
        }
        if ((saida.length - saida.indexOf(',') - 1) * 0.75 > 100 * 1024) {
            if (typeof showToast === 'function') showToast('Essa imagem ficou grande demais para virar figurinha. Tente uma mais simples.', 'danger');
            return;
        }
        enviarFigurinha(saida);
    } catch (e) {
        if (typeof showToast === 'function') showToast(e && e.message === 'webp' ? 'Este navegador não consegue criar figurinhas. Use o Chrome ou o Edge.' : 'Não deu para usar essa imagem.', 'danger');
    }
}

// ============================================================================
// VÁRIOS NÚMEROS DO WHATSAPP (coexistência)
// Etiqueta do número na lista e no cabeçalho (só aparece com 2+ números) e a
// aba "Números" das configurações, com o botão que abre o cadastro da Meta.
// ============================================================================
let waNumeroFiltro = ''; // phone_number_id escolhido nos botões; vazio = todos
let waNumerosConv = { mapa: {}, numeros: {}, carregadoEm: 0, carregando: false };
async function waCarregarNumerosConversas(forcar = false) {
    if (waNumerosConv.carregando || (!forcar && Date.now() - waNumerosConv.carregadoEm < 5 * 60 * 1000)) return;
    waNumerosConv.carregando = true;
    try {
        const r = await fetch('/api/whatsapp/numeros/conversas');
        if (!r.ok) return;
        const j = await r.json();
        const foto = () => JSON.stringify([waNumerosConv.mapa, waNumerosConv.numeros]);
        const antes = foto();
        waNumerosConv.mapa = {};
        for (const [p, id] of Object.entries(j.mapa || {})) waNumerosConv.mapa[String(p).replace(/\D/g, '')] = id;
        waNumerosConv.numeros = j.numeros || {};
        waNumerosConv.carregadoEm = Date.now();
        if (foto() !== antes) {
            waRenderFiltroNumeros();
            reapplyChatFilters();
        }
        if (window.currentActiveChat && window.currentActiveChat.phone) waAtualizarNumeroDoChat(window.currentActiveChat.biz);
    } catch (e) { /* etiqueta é só informativa */ }
    finally { waNumerosConv.carregando = false; }
}
// Botões "Todos os números / Principal / 1867" (só com 2+ números conectados).
function waRenderFiltroNumeros() {
    const el = document.getElementById('chat-numero-chips');
    if (!el) return;
    const nums = Object.entries(waNumerosConv.numeros);
    if (!waNumerosConv.numeros[waNumeroFiltro]) waNumeroFiltro = '';
    el.hidden = nums.length < 2;
    if (el.hidden) { el.innerHTML = ''; return; }
    nums.sort((a, b) => (b[1].padrao ? 1 : 0) - (a[1].padrao ? 1 : 0));
    const botao = (id, texto, dica) => `<button type="button" class="chat-filter-chip ${waNumeroFiltro === id ? 'active' : ''}" aria-pressed="${waNumeroFiltro === id}" data-numero="${escapeHtml(id)}" title="${escapeHtml(dica)}" onclick="waFiltrarNumero(this.dataset.numero)">${escapeHtml(texto)}</button>`;
    el.innerHTML = botao('', 'Todos os números', 'Conversas de todos os números')
        + nums.map(([id, n]) => botao(id, n.padrao ? 'Principal' : String(n.rotulo).replace(/^…/, ''), n.display_phone || '')).join('');
}
function waFiltrarNumero(id) {
    waNumeroFiltro = id || '';
    waRenderFiltroNumeros();
    reapplyChatFilters();
}
function waIdDoNumeroDaConversa(chat) {
    if (chat.biz) return chat.biz;
    const padrao = Object.entries(waNumerosConv.numeros).find(([, v]) => v.padrao);
    return padrao ? padrao[0] : '';
}
// Número da última mensagem do contato, pra quem não está na lista ('' = principal).
function waNumeroMarcado(phone) {
    const d = String(phone || '').replace(/\D/g, '');
    if (!d) return '';
    let id = waNumerosConv.mapa[d];
    if (!id && d.startsWith('55')) {
        // com/sem o 9º dígito
        const sem9 = d.length === 13 ? d.slice(0, 4) + d.slice(5) : null;
        const com9 = d.length === 12 ? d.slice(0, 4) + '9' + d.slice(4) : null;
        id = (sem9 && waNumerosConv.mapa[sem9]) || (com9 && waNumerosConv.mapa[com9]) || null;
    }
    return id || '';
}
function waNumeroBadgeHTML(chat) {
    const n = chat.biz ? waNumerosConv.numeros[chat.biz] : null;
    if (!n) return '';
    return `<span class="chat-chip wa-numero-chip" title="Conversa no número ${escapeHtml(n.display_phone || '')}"><i class="fa-solid fa-mobile-screen"></i> ${escapeHtml(n.rotulo)}</span>`;
}
function waAtualizarNumeroDoChat(biz) {
    const el = document.getElementById('chat-active-numero');
    if (!el) return;
    const n = biz ? waNumerosConv.numeros[biz] : null;
    if (!n) { el.style.display = 'none'; el.textContent = ''; return; }
    el.style.display = '';
    el.innerHTML = `<i class="fa-solid fa-mobile-screen"></i> pelo número ${escapeHtml(n.rotulo)}`;
    el.title = n.display_phone || '';
}

// ----- Aba "Números" -----
let waNumerosCfg = null;
const WA_SYNC_TEXTO = {
    historico_pedido: 'Histórico do celular pedido — chegando aos poucos',
    historico_recebendo: 'Importando o histórico do celular',
    historico_completo: 'Histórico do celular importado',
    historico_recusado: 'O histórico não foi compartilhado no celular',
    erro_sync: 'Não deu para pedir o histórico do celular',
};
async function waCarregarNumeros() {
    const lista = document.getElementById('wa-numeros-lista');
    const area = document.getElementById('wa-numeros-conectar');
    if (!lista) return;
    try {
        const r = await fetch('/api/whatsapp/numeros?vivo=1');
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'erro');
        waNumerosCfg = j;
        lista.innerHTML = (j.numeros || []).map(waNumeroCartaoHTML).join('') || '<div class="wa-numeros__vazio">Nenhum número cadastrado.</div>';
        if (area) area.innerHTML = j.podeConectar
            ? `<button type="button" class="wa-numeros__conectar" onclick="waConectarNumero()"><i class="fa-brands fa-whatsapp"></i> Conectar número do WhatsApp</button>
               <div class="wa-numeros__ajuda">Tenha em mãos o celular com o número no app <strong>WhatsApp Business</strong> (versão 2.24.17 ou mais nova). Na janela da Meta, escolha a <strong>empresa dona do número</strong> e aceite compartilhar o histórico.</div>`
            : `<div class="wa-numeros__ajuda">Só administradores podem conectar números.</div>`;
        waCarregarNumerosConversas(true);
    } catch (e) {
        lista.innerHTML = '<div class="wa-numeros__vazio">Não deu para carregar os números.</div>';
    }
}
function waNumeroCartaoHTML(n) {
    const m = n.meta || {};
    const desconectado = n.status === 'desconectado' || (m.status && m.status !== 'CONNECTED');
    const tags = [];
    if (n.padrao) tags.push('<span class="wa-numeros__tag">Principal</span>');
    if (Number(n.coexistencia) === 1 || m.is_on_biz_app) tags.push('<span class="wa-numeros__tag wa-numeros__tag--cel">Também no celular</span>');
    tags.push(desconectado ? '<span class="wa-numeros__tag wa-numeros__tag--erro">Desconectado</span>' : '<span class="wa-numeros__tag wa-numeros__tag--ok">Conectado</span>');
    const natiAqui = Number(n.nati) === 1;
    const quemResponde = n.padrao ? 'A Nati e a equipe respondem.'
        : natiAqui ? 'A Nati responde os leads novos; quem já era atendido fica com a equipe. Se alguém da equipe responder, ela sai da conversa. Follow-up e fluxos automáticos ficam desligados aqui.'
        : 'Só a equipe responde. A Nati e as mensagens automáticas ficam desligadas aqui.';
    const podeMudarNati = !n.padrao && waNumerosCfg && waNumerosCfg.podeConectar;
    const sync = n.sync_estado && WA_SYNC_TEXTO[n.sync_estado]
        ? `<div class="wa-numeros__sync">${WA_SYNC_TEXTO[n.sync_estado]}${n.sync_estado === 'historico_recebendo' && n.historico_progresso != null ? ` (${n.historico_progresso}%)` : ''}${n.sync_erro ? `<br><small>${escapeHtml(n.sync_erro)}</small>` : ''}${n.sync_estado === 'erro_sync' && waNumerosCfg && waNumerosCfg.podeConectar ? ` <button type="button" class="wa-numeros__link" onclick="waPedirHistorico('${n.phone_number_id}')">Tentar de novo</button>` : ''}</div>`
        : '';
    const id = escapeHtml(n.phone_number_id);
    return `<div class="wa-numeros__card">
        <div class="wa-numeros__topo">
            <div>
                <div class="wa-numeros__fone">${escapeHtml(m.display_phone_number || n.display_phone || n.phone_number_id)}</div>
                <div class="wa-numeros__nome-verif">${escapeHtml(m.verified_name || n.verified_name || '')}</div>
            </div>
            <div class="wa-numeros__tags">${tags.join('')}</div>
        </div>
        <div class="wa-numeros__nome-verif">${quemResponde}${podeMudarNati ? ` <button type="button" class="wa-numeros__link" onclick="waLigarNati('${id}', ${!natiAqui})">${natiAqui ? 'Desligar a Nati aqui' : 'Ligar a Nati aqui'}</button>` : ''}</div>
        ${waNumerosCfg && waNumerosCfg.podeConectar ? `<div class="wa-numeros__apelido">
            <input type="text" id="wa-num-nome-${id}" maxlength="40" placeholder="Apelido no CRM (ex.: Recepção)" value="${escapeHtml(n.nome || '')}">
            <button type="button" onclick="waSalvarApelido('${id}')">Salvar</button>
        </div>` : (n.nome ? `<div class="wa-numeros__nome-verif">Apelido: ${escapeHtml(n.nome)}</div>` : '')}
        ${sync}
    </div>`;
}
async function waSalvarApelido(id) {
    const inp = document.getElementById('wa-num-nome-' + id);
    try {
        const r = await fetch('/api/whatsapp/numeros/' + encodeURIComponent(id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: inp ? inp.value : '' }) });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'erro');
        if (typeof showToast === 'function') showToast('Apelido salvo.', 'success');
        waCarregarNumerosConversas(true);
    } catch (e) { if (typeof showToast === 'function') showToast(e.message || 'Não deu para salvar.', 'danger'); }
}
async function waLigarNati(id, ligar) {
    const n = ((waNumerosCfg && waNumerosCfg.numeros) || []).find(x => x.phone_number_id === id) || {};
    if (ligar) {
        const semHistorico = n.sync_estado !== 'historico_completo';
        const ok = await customConfirm('A Nati vai responder quem escrever para esse número. Ela não entra em conversa que a equipe já atende pelo celular.'
            + (semHistorico ? ' Atenção: o histórico do celular ainda não chegou inteiro, então ela pode se apresentar a quem a equipe já conhece.' : ''), 'Ligar a Nati nesse número');
        if (!ok) return;
    }
    try {
        const r = await fetch('/api/whatsapp/numeros/' + encodeURIComponent(id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nati: ligar }) });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'erro');
        if (typeof showToast === 'function') showToast(ligar ? 'Nati ligada nesse número.' : 'Nati desligada nesse número.', 'success');
        waCarregarNumeros();
    } catch (e) { if (typeof showToast === 'function') showToast(e.message || 'Não deu para salvar.', 'danger'); }
}
async function waPedirHistorico(id) {
    try {
        const r = await fetch('/api/whatsapp/numeros/' + encodeURIComponent(id) + '/sincronizar', { method: 'POST' });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'erro');
        if (typeof showToast === 'function') showToast(j.estado === 'erro_sync' ? 'A Meta recusou de novo: ' + (j.erros || []).join(' | ') : 'Histórico pedido. Ele chega aos poucos.', j.estado === 'erro_sync' ? 'danger' : 'success');
        waCarregarNumeros();
    } catch (e) { if (typeof showToast === 'function') showToast(e.message, 'danger'); }
}

function waCarregarSdkFacebook(appId) {
    return new Promise((ok, erro) => {
        if (window.FB && window.FB.login) return ok(window.FB);
        window.fbAsyncInit = function () {
            window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version: 'v23.0' });
            ok(window.FB);
        };
        const s = document.createElement('script');
        s.async = true; s.defer = true; s.crossOrigin = 'anonymous';
        s.src = 'https://connect.facebook.net/pt_BR/sdk.js';
        s.onerror = () => erro(new Error('Não deu para abrir a janela da Meta. Verifique a internet ou bloqueadores de anúncio.'));
        document.body.appendChild(s);
        setTimeout(() => { if (!(window.FB && window.FB.login)) erro(new Error('A janela da Meta demorou demais para abrir.')); }, 20000);
    });
}

// Abre o Cadastro Incorporado da Meta no modo coexistência (número que fica
// no app WhatsApp Business do celular e também no CRM).
async function waConectarNumero() {
    const area = document.getElementById('wa-numeros-conectar');
    const cfg = waNumerosCfg && waNumerosCfg.cadastro;
    if (!cfg) return;
    let FBsdk;
    try { FBsdk = await waCarregarSdkFacebook(cfg.app_id); }
    catch (e) { if (typeof showToast === 'function') showToast(e.message, 'danger'); return; }

    let sessao = null;
    const ouvir = (ev) => {
        let host = '';
        try { host = new URL(ev.origin).hostname; } catch (e) { return; }
        if (!/(^|\.)facebook\.com$/.test(host)) return;
        try {
            const d = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
            if (d && d.type === 'WA_EMBEDDED_SIGNUP') sessao = d;
        } catch (e) { /* outras mensagens da janela */ }
    };
    window.addEventListener('message', ouvir);

    const terminar = async (code) => {
        // O aviso da janela (com a conta escolhida) pode chegar logo depois.
        for (let i = 0; i < 30 && !(sessao && sessao.data && sessao.data.waba_id) && !(sessao && /CANCEL|ERROR/.test(sessao.event || '')); i++) {
            await new Promise(r => setTimeout(r, 100));
        }
        window.removeEventListener('message', ouvir);
        if (sessao && sessao.event === 'CANCEL') { if (typeof showToast === 'function') showToast('Conexão cancelada na janela da Meta.', 'danger'); return; }
        if (sessao && sessao.event === 'ERROR') { if (typeof showToast === 'function') showToast('A Meta deu erro: ' + ((sessao.data && sessao.data.error_message) || 'tente de novo'), 'danger'); return; }
        if (!code) { if (typeof showToast === 'function') showToast('A janela foi fechada antes de terminar.', 'danger'); return; }
        const d = (sessao && sessao.data) || {};
        if (area) area.innerHTML = '<div class="wa-numeros__ajuda"><span class="amicro-loader"><span></span><span></span><span></span></span> Conectando o número e pedindo o histórico do celular…</div>';
        try {
            const r = await fetch('/api/whatsapp/numeros/conectar', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ code, waba_id: d.waba_id, phone_number_id: d.phone_number_id })
            });
            const j = await r.json();
            if (!r.ok) throw new Error(j.error || 'Falha ao conectar.');
            const avisos = (j.avisos || []).concat((j.sync && j.sync.erros) || []);
            if (typeof showToast === 'function') showToast(`Número ${j.numero.display_phone || ''} conectado!${avisos.length ? ' Atenção: ' + avisos.join(' | ') : ''}`, avisos.length ? 'warning' : 'success', avisos.length ? 15000 : 6000);
        } catch (e) {
            if (typeof showToast === 'function') showToast(e.message, 'danger');
        }
        waCarregarNumeros();
    };

    FBsdk.login(function (resp) {
        const code = resp && resp.authResponse && resp.authResponse.code;
        terminar(code);
    }, {
        config_id: cfg.config_id,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' }
    });
}

// Colar imagem (Ctrl+V) no chat: as imagens da área de transferência abrem a
// prévia de anexos (ou entram nela, se já estiver aberta). Vale com o foco no
// campo de mensagem, na legenda da prévia ou fora de qualquer campo de texto.
function imagensDaAreaDeTransferencia(ev) {
    const itens = (ev.clipboardData && ev.clipboardData.items) || [];
    const out = [];
    for (const item of itens) {
        if (item.kind === 'file' && item.type && item.type.startsWith('image/')) {
            const f = item.getAsFile();
            if (f) out.push(f);
        }
    }
    return out;
}

document.addEventListener('paste', function (ev) {
    if (!window.currentActiveChat) return;
    const campo = document.getElementById('chat-input-text');
    const legenda = document.getElementById('wap-legenda-input');
    if (!campo || !campo.offsetParent) return; // tela do chat fechada
    const alvo = ev.target;
    const emOutroCampo = alvo && alvo !== campo && alvo !== legenda && (alvo.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName));
    if (emOutroCampo) return;

    const imagens = imagensDaAreaDeTransferencia(ev);
    if (!imagens.length) return; // texto: colagem normal
    ev.preventDefault();

    const agora = new Date();
    const dois = (n) => String(n).padStart(2, '0');
    const base = `imagem-${agora.getFullYear()}${dois(agora.getMonth() + 1)}${dois(agora.getDate())}-${dois(agora.getHours())}${dois(agora.getMinutes())}${dois(agora.getSeconds())}`;
    const renomeadas = imagens.map((f, i) => {
        const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
        return new File([f], `${base}${imagens.length > 1 ? '-' + (i + 1) : ''}.${ext}`, { type: f.type });
    });
    adicionarAnexos(renomeadas);
});

// Barra estilo WhatsApp: microfone com o campo vazio, Enviar com texto. O valor
// do campo também é trocado por código (rascunho, resposta rápida, IA, envio),
// então o próprio setter do campo avisa a barra, além do evento de digitação.
function atualizarBotaoEnviarBarra() {
    const area = document.getElementById('chat-active-input');
    const campo = document.getElementById('chat-input-text');
    if (!area || !campo) return;
    area.classList.toggle('tem-texto', campo.value.trim().length > 0);
    const barraGravando = document.getElementById('chat-recording-bar');
    area.classList.toggle('gravando', !!(barraGravando && barraGravando.style.display === 'flex'));
}
(function ligarBarraWhatsapp() {
    const campo = document.getElementById('chat-input-text');
    if (!campo) return;
    const desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
    if (desc && desc.set) {
        Object.defineProperty(campo, 'value', {
            configurable: true,
            get() { return desc.get.call(this); },
            set(v) { desc.set.call(this, v); atualizarBotaoEnviarBarra(); }
        });
    }
    campo.addEventListener('input', atualizarBotaoEnviarBarra);
    const barraGravando = document.getElementById('chat-recording-bar');
    if (barraGravando) new MutationObserver(atualizarBotaoEnviarBarra).observe(barraGravando, { attributes: true, attributeFilter: ['style'] });
    atualizarBotaoEnviarBarra();
})();

// Lápis do topo da ficha ("Dados do contato"): edita o lead; sem lead, abre o cadastro.
function editarContatoDaFicha() {
    const lead = typeof findLeadFromActiveChat === 'function' ? findLeadFromActiveChat() : null;
    if (lead && typeof openNotesModal === 'function') openNotesModal(lead.id);
    else if (typeof manageLeadFromChat === 'function') manageLeadFromChat();
}


// ============================================================================
// ENQUETE e EVENTO (menu +). A API do WhatsApp não manda a enquete/evento nativos:
// enquete vira botões (até 3) ou lista (4 a 10); evento vira cartão com
// "Adicionar à agenda". O histórico guarda "📊 _Enquete_..." / "📅 _Evento_...".
// ============================================================================
const ENQ_MAX_OPCOES = 10;
const EVT_UNIDADES = {
    taguatinga: { nome: 'Natuclinic Taguatinga', endereco: 'QNE 1, Lote 17/20, Loja 02, Taguatinga Norte, Brasília-DF' },
    planaltina: { nome: 'Natuclinic Planaltina-DF', endereco: 'Cond. Estância 1, Módulo C/E, Lt 1, em frente à SkyFit, Planaltina-DF' }
};
const EVT_DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

function intMsg(id, texto, erro) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = texto || '';
    el.classList.toggle('is-error', !!erro);
}

function intErroEnvio(msg) {
    return /24|window|re-engagement|131047/i.test(msg)
        ? 'A conversa está fora da janela de 24h. Envie um template para o paciente responder e depois tente de novo.'
        : 'Não foi enviado: ' + msg;
}

function renderEnqueteCard({ pergunta, opcoes }) {
    const botoes = opcoes.length <= 3;
    const corpo = botoes
        ? `<div class="wa-int-btns">${opcoes.map(o => `<div class="wa-int-btn"><i class="fa-solid fa-reply"></i><span>${escapeHtml(o)}</span></div>`).join('')}</div>`
        : `<div class="wa-int-lista">${opcoes.map(o => `<span><i class="fa-regular fa-circle"></i>${escapeHtml(o)}</span>`).join('')}</div>
           <div class="wa-int-btns"><div class="wa-int-btn"><i class="fa-solid fa-list-ul"></i><span>Ver opções</span></div></div>`;
    return `
        <div class="wa-int-card">
            <div class="wa-int-tag wa-int-tag--enq"><i class="fa-solid fa-square-poll-horizontal"></i> Enquete</div>
            <div class="wa-int-texto">${formatWhatsAppFormatting(pergunta)}</div>
            ${corpo}
        </div>`;
}

function renderEnqueteBubble(raw) {
    const linhas = String(raw).split('\n').slice(1);
    const opcoes = linhas.filter(l => l.startsWith('• ')).map(l => l.slice(2));
    const pergunta = linhas.filter(l => !l.startsWith('• ')).join('\n');
    return renderEnqueteCard({ pergunta, opcoes });
}

function renderEventoCard({ titulo, data, hora, local, endereco, obs, agenda }) {
    const okAgenda = agenda && /^https:\/\/calendar\.google\.com\//.test(agenda);
    const btn = okAgenda
        ? `<a class="wa-int-btn" href="${escapeHtml(agenda)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()"><i class="fa-regular fa-calendar-plus"></i><span>Adicionar à agenda</span></a>`
        : `<div class="wa-int-btn"><i class="fa-regular fa-calendar-plus"></i><span>Adicionar à agenda</span></div>`;
    return `
        <div class="wa-int-card">
            <div class="wa-int-tag wa-int-tag--evt"><i class="fa-regular fa-calendar-check"></i> Evento</div>
            <div class="wa-int-titulo">${escapeHtml(titulo)}</div>
            <div class="wa-int-linhas">
                <span><i class="fa-regular fa-calendar"></i>${escapeHtml(data)}</span>
                <span><i class="fa-regular fa-clock"></i>${escapeHtml(hora)}</span>
                <span><i class="fa-solid fa-location-dot"></i><span>${escapeHtml(local)}${endereco ? `<small>${escapeHtml(endereco)}</small>` : ''}</span></span>
            </div>
            ${obs ? `<div class="wa-int-texto">${formatWhatsAppFormatting(obs)}</div>` : ''}
            <div class="wa-int-btns">${btn}</div>
        </div>`;
}

function renderEventoBubble(raw) {
    const campo = (rot) => {
        const m = String(raw).match(new RegExp('^' + rot + ': (.*)$', 'm'));
        return m ? m[1].trim() : '';
    };
    const data = campo('Data');
    return renderEventoCard({
        titulo: campo('Título'),
        data: data ? data[0].toUpperCase() + data.slice(1) : '',
        hora: campo('Horário'),
        local: campo('Local'),
        endereco: campo('Endereço'),
        obs: campo('Obs'),
        agenda: campo('Agenda')
    });
}

// ---- Janela da enquete ----
function enqLinhaOpcao(valor) {
    const d = document.createElement('div');
    d.className = 'enq-opcao';
    d.innerHTML = '<input type="text" maxlength="24" placeholder="Opção"><button type="button" class="enq-remover" title="Remover opção" aria-label="Remover opção"><i class="fa-solid fa-xmark"></i></button>';
    const inp = d.querySelector('input');
    inp.value = valor || '';
    inp.addEventListener('input', enqPreview);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); enqAddOpcao(); } });
    d.querySelector('button').addEventListener('click', () => {
        if (document.querySelectorAll('#enq-opcoes .enq-opcao').length > 2) d.remove();
        else inp.value = '';
        enqPreview();
    });
    return d;
}

function enqOpcoes() {
    const vistas = new Set();
    return [...document.querySelectorAll('#enq-opcoes input')]
        .map(i => i.value.replace(/\s+/g, ' ').trim())
        .filter(t => t && !vistas.has(t.toLowerCase()) && vistas.add(t.toLowerCase()));
}

function enqAddOpcao() {
    const box = document.getElementById('enq-opcoes');
    if (box.children.length >= ENQ_MAX_OPCOES) return;
    const linha = enqLinhaOpcao('');
    box.appendChild(linha);
    linha.querySelector('input').focus();
    enqPreview();
}

function openEnqueteModal() {
    if (!window.currentActiveChat || !window.currentActiveChat.phone) return;
    document.getElementById('enq-pergunta').value = '';
    const box = document.getElementById('enq-opcoes');
    box.innerHTML = '';
    box.appendChild(enqLinhaOpcao(''));
    box.appendChild(enqLinhaOpcao(''));
    intMsg('enq-msg', '');
    document.getElementById('enq-send-btn').disabled = false;
    document.getElementById('modalEnquete').classList.add('active');
    enqPreview();
    document.getElementById('enq-pergunta').focus();
}

function closeEnqueteModal() {
    document.getElementById('modalEnquete').classList.remove('active');
}

function enqPreview() {
    const n = document.querySelectorAll('#enq-opcoes .enq-opcao').length;
    const ops = enqOpcoes();
    const botoes = ops.length <= 3;
    document.querySelectorAll('#enq-opcoes input').forEach(i => { i.maxLength = botoes && n <= 3 ? 20 : 24; });
    document.getElementById('enq-contador').textContent = botoes
        ? `· ${ops.length}/${ENQ_MAX_OPCOES}, viram botões (até 20 letras)`
        : `· ${ops.length}/${ENQ_MAX_OPCOES}, viram lista (até 24 letras)`;
    document.getElementById('enq-add').hidden = n >= ENQ_MAX_OPCOES;
    const pergunta = document.getElementById('enq-pergunta').value.trim() || 'Sua pergunta aparece aqui';
    document.getElementById('enq-preview').innerHTML = renderEnqueteCard({ pergunta, opcoes: ops.length ? ops : ['Opção 1', 'Opção 2'] });
}

async function sendEnquete() {
    if (!window.currentActiveChat) return;
    const pergunta = document.getElementById('enq-pergunta').value.trim();
    const opcoes = enqOpcoes();
    if (!pergunta) { intMsg('enq-msg', 'Escreva a pergunta.', true); return; }
    if (opcoes.length < 2) { intMsg('enq-msg', 'Coloque pelo menos 2 opções.', true); return; }
    const btn = document.getElementById('enq-send-btn');
    btn.disabled = true;
    intMsg('enq-msg', 'Enviando…');
    try {
        const res = await fetch('/api/whatsapp/send-enquete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to: window.currentActiveChat.phone, biz: window.currentActiveChat.biz || '', pergunta, opcoes })
        });
        const j = await res.json();
        if (!res.ok || !j.success) throw new Error(j.error || 'Não consegui enviar a enquete.');
        closeEnqueteModal();
        if (typeof showToast === 'function') showToast('Enquete enviada.', 'success');
        openChat(window.currentActiveChat.phone, window.currentActiveChat.name, true);
    } catch (e) {
        intMsg('enq-msg', intErroEnvio(e.message), true);
        btn.disabled = false;
    }
}

// ---- Janela do evento ----
function evtHojeISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function openEventoModal() {
    if (!window.currentActiveChat || !window.currentActiveChat.phone) return;
    document.getElementById('evt-titulo').value = '';
    document.getElementById('evt-data').value = evtHojeISO();
    document.getElementById('evt-hora').value = '';
    document.getElementById('evt-duracao').value = '30';
    document.getElementById('evt-unidade').value = 'taguatinga';
    document.getElementById('evt-endereco').value = EVT_UNIDADES.taguatinga.endereco;
    document.getElementById('evt-obs').value = '';
    intMsg('evt-msg', '');
    document.getElementById('evt-send-btn').disabled = false;
    document.getElementById('modalEvento').classList.add('active');
    evtPreview();
    document.getElementById('evt-titulo').focus();
}

function closeEventoModal() {
    document.getElementById('modalEvento').classList.remove('active');
}

function evtTrocarUnidade() {
    const u = EVT_UNIDADES[document.getElementById('evt-unidade').value];
    document.getElementById('evt-endereco').value = u ? u.endereco : '';
    evtPreview();
}

function evtPreview() {
    const data = document.getElementById('evt-data').value;
    const hora = document.getElementById('evt-hora').value;
    const dur = document.getElementById('evt-duracao').value;
    const u = EVT_UNIDADES[document.getElementById('evt-unidade').value] || { nome: 'Natuclinic' };
    let dataTxt = 'Escolha a data';
    const m = data.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) {
        const dia = EVT_DIAS[new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay()];
        dataTxt = `${dia[0].toUpperCase()}${dia.slice(1)}, ${m[3]}/${m[2]}/${m[1]}`;
    }
    document.getElementById('evt-preview').innerHTML = renderEventoCard({
        titulo: document.getElementById('evt-titulo').value.trim() || 'Nome do evento',
        data: dataTxt,
        hora: hora ? `${hora} (${dur} min)` : 'Escolha o horário',
        local: u.nome,
        endereco: document.getElementById('evt-endereco').value.trim(),
        obs: document.getElementById('evt-obs').value.trim()
    });
}

async function sendEvento() {
    if (!window.currentActiveChat) return;
    const corpo = {
        to: window.currentActiveChat.phone,
                biz: window.currentActiveChat.biz || '',
        titulo: document.getElementById('evt-titulo').value.trim(),
        data: document.getElementById('evt-data').value,
        hora: document.getElementById('evt-hora').value,
        duracao: Number(document.getElementById('evt-duracao').value),
        unidade: document.getElementById('evt-unidade').value,
        endereco: document.getElementById('evt-endereco').value.trim(),
        observacao: document.getElementById('evt-obs').value.trim()
    };
    if (!corpo.titulo) { intMsg('evt-msg', 'Dê um nome ao evento.', true); return; }
    if (!corpo.data) { intMsg('evt-msg', 'Escolha a data.', true); return; }
    if (!corpo.hora) { intMsg('evt-msg', 'Escolha o horário.', true); return; }
    const btn = document.getElementById('evt-send-btn');
    btn.disabled = true;
    intMsg('evt-msg', 'Enviando…');
    try {
        const res = await fetch('/api/whatsapp/send-evento', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(corpo)
        });
        const j = await res.json();
        if (!res.ok || !j.success) throw new Error(j.error || 'Não consegui enviar o evento.');
        closeEventoModal();
        if (typeof showToast === 'function') showToast('Evento enviado.', 'success');
        openChat(window.currentActiveChat.phone, window.currentActiveChat.name, true);
    } catch (e) {
        intMsg('evt-msg', intErroEnvio(e.message), true);
        btn.disabled = false;
    }
}


// ============================================================================
// PESQUISAS RECENTES (igual ao WhatsApp): ao clicar na pesquisa vazia, aparece a
// grade com as conversas abertas por uma pesquisa, no lugar da lista. Fica só
// neste navegador (localStorage), até 8 contatos, o mais recente primeiro.
// ============================================================================
const BUSCA_RECENTES_KEY = 'crm_busca_recentes';
const BUSCA_RECENTES_MAX = 8;

function buscaRecentesLer() {
    try {
        const v = JSON.parse(localStorage.getItem(BUSCA_RECENTES_KEY) || '[]');
        return Array.isArray(v) ? v.filter(x => x && x.phone) : [];
    } catch (e) { return []; }
}

function buscaRecentesGuardar(phone, nome) {
    const p = String(phone || '').replace(/\D/g, '');
    if (!p) return;
    const lista = buscaRecentesLer().filter(x => !isSamePhone(x.phone, p));
    lista.unshift({ phone: p, nome: String(nome || '').replace(/\s+/g, ' ').trim() });
    try { localStorage.setItem(BUSCA_RECENTES_KEY, JSON.stringify(lista.slice(0, BUSCA_RECENTES_MAX))); } catch (e) {}
}

function buscaRecentesLimpar() {
    try { localStorage.removeItem(BUSCA_RECENTES_KEY); } catch (e) {}
    buscaRecentesAtualizar();
}

// Nome atual da conversa (o card pode ter sido renomeado depois da pesquisa).
function buscaRecentesNome(r) {
    const chat = (allChatsList || []).find(c => isSamePhone(c.phone, r.phone));
    const nome = chat && String(chat.nome || '').replace(/\s+/g, ' ').trim();
    return nome || r.nome || ('+' + r.phone);
}

function buscaRecentesMostrar(aberto) {
    const painel = document.getElementById('wa-busca-recentes');
    const sidebar = document.getElementById('chat-sidebar');
    if (painel) painel.hidden = !aberto;
    if (sidebar) sidebar.classList.toggle('busca-recentes-aberta', !!aberto);
}

function buscaRecentesAtualizar() {
    const input = document.getElementById('chat-search-input');
    const grade = document.getElementById('wa-busca-recentes-grade');
    if (!input || !grade) return;
    const lista = buscaRecentesLer();
    const aberto = document.activeElement === input && !input.value.trim() && lista.length > 0;
    if (aberto) {
        grade.innerHTML = lista.map((r, i) => {
            const nome = buscaRecentesNome(r);
            return `<button type="button" class="wa-recentes__item" title="${escapeHtml(nome)}" data-i="${i}"
                onmousedown="event.preventDefault()" onclick="buscaRecentesAbrir(${i})">
                ${renderAvatarHTML(nome, fotoPerfilUrl(r.phone), null, 48)}
                <span class="wa-recentes__nome">${escapeHtml(nome)}</span>
            </button>`;
        }).join('');
    }
    buscaRecentesMostrar(aberto);
}

// Pelo índice da lista: sem nome dentro do onclick (aspas no nome quebrariam o clique).
function buscaRecentesAbrir(i) {
    const r = buscaRecentesLer()[i];
    if (!r) return;
    const nome = buscaRecentesNome(r);
    buscaRecentesGuardar(r.phone, nome);
    const input = document.getElementById('chat-search-input');
    if (input) input.blur();
    buscaRecentesMostrar(false);
    openChat(r.phone, nome);
}

function buscaRecentesFechar() {
    buscaRecentesMostrar(false);
}
