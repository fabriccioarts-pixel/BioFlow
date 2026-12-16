// ============================================================================
// AGENTE DE IA (tela cheia). Conversas salvas no servidor e compartilhadas com a
// equipe; 4 agentes em cards na tela inicial; as respostas trazem botões de ação
// (criar grupo, enviar template pra Meta, abrir disparo, mover/etiquetar leads)
// que só rodam quando alguém clica. O que roda é decidido no servidor, a partir
// do que ficou gravado na proposta: aqui só se escolhe QUAL botão.
// ============================================================================
const agt = {
    agentes: [],
    conversas: [],
    atual: null,        // { conversa, mensagens, acoes }
    agenteNovo: '',     // agente escolhido no card, antes da 1ª mensagem
    enviando: false,
    carregado: false,
};

const AGT_PASSOS = ['Lendo o funil', 'Contando os leads', 'Conferindo os templates', 'Montando as propostas', 'Escrevendo a resposta'];

function agtEsc(s) { return typeof escapeHtml === 'function' ? escapeHtml(s) : String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

async function agtJson(url, opts = {}) {
    const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Falha na comunicação.');
    return j;
}

async function abrirAgente() {
    if (!agt.carregado) {
        agt.carregado = true;
        try { agt.agentes = (await agtJson('/api/agente/agentes')).agentes || []; } catch (e) { agt.agentes = []; }
    }
    await agtCarregarConversas();
    if (!agt.atual) agtMostrarInicio();
    setTimeout(() => document.getElementById('agt-input')?.focus(), 50);
}

async function agtCarregarConversas() {
    try { agt.conversas = (await agtJson('/api/agente/conversas')).conversas || []; } catch (e) { agt.conversas = []; }
    agtRenderLista();
}

function agtAgente(id) { return agt.agentes.find(a => a.id === id) || null; }

function agtDiaRotulo(ts) {
    const d = new Date(String(ts || '').replace(' ', 'T') + 'Z');
    if (isNaN(d)) return 'Anteriores';
    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    const dia = new Date(d); dia.setHours(0, 0, 0, 0);
    const diff = Math.round((hoje - dia) / 86400000);
    if (diff <= 0) return 'Hoje';
    if (diff === 1) return 'Ontem';
    if (diff < 7) return 'Últimos 7 dias';
    if (diff < 30) return 'Últimos 30 dias';
    return 'Anteriores';
}

function agtRenderLista() {
    const el = document.getElementById('agt-lista');
    if (!el) return;
    if (!agt.conversas.length) { el.innerHTML = '<div class="agt-lista__vazia">As conversas com o agente ficam aqui, para toda a equipe.</div>'; return; }
    let html = '', grupo = '';
    for (const c of agt.conversas) {
        const g = agtDiaRotulo(c.updated_at);
        if (g !== grupo) { html += `<div class="agt-lista__grupo">${g}</div>`; grupo = g; }
        const a = agtAgente(c.agente);
        const ativo = agt.atual && agt.atual.conversa.id === c.id;
        html += `<div class="agt-item${ativo ? ' is-ativo' : ''}" onclick="agtAbrirConversa('${c.id}')" title="${agtEsc(c.titulo)}">
            <i class="${a ? a.icone : 'fa-regular fa-message'} agt-item__ico"></i>
            <div class="agt-item__txt"><span class="agt-item__titulo">${agtEsc(c.titulo || 'Conversa')}</span><span class="agt-item__quem">${agtEsc(c.criado_por || '')}</span></div>
            <button class="agt-item__menu" title="Renomear" onclick="event.stopPropagation(); agtRenomear('${c.id}')"><i class="fa-solid fa-pen"></i></button>
            <button class="agt-item__menu" title="Apagar" onclick="event.stopPropagation(); agtApagar('${c.id}')"><i class="fa-regular fa-trash-can"></i></button>
        </div>`;
    }
    el.innerHTML = html;
}

function agtMostrarInicio() {
    agt.atual = null;
    agt.agenteNovo = '';
    agtRenderLista();
    const main = document.getElementById('agt-conteudo');
    if (!main) return;
    const nome = (typeof loggedUser !== 'undefined' && loggedUser && (loggedUser.display_name || loggedUser.username)) || '';
    // Tela inicial no estilo dos assistentes de IA: saudação e caixa de texto no
    // meio da tela, os agentes como atalhos logo abaixo da caixa.
    document.getElementById('agt-pagina')?.classList.add('is-inicio');
    main.innerHTML = `
        <div class="agt-inicio">
            <h2 class="agt-inicio__titulo">${nome ? `<span class="agt-inicio__ola">Olá, ${agtEsc(String(nome).split(' ')[0])}.</span> ` : ''}Por onde começamos?</h2>
        </div>`;
    const atalhos = document.getElementById('agt-atalhos');
    if (atalhos) atalhos.innerHTML = `
        <div class="agt-atalhos__lista">
            ${agt.agentes.map(a => `
                <button class="agt-atalho" data-agente="${a.id}" onclick="agtEscolherAgente('${a.id}')" title="${agtEsc(a.descricao)}">
                    <i class="${a.icone}"></i> ${agtEsc(a.nome)}
                </button>`).join('')}
        </div>
        <p class="agt-atalhos__desc" id="agt-atalho-desc"></p>
        <div id="agt-sugestoes-inicio" class="agt-chips"></div>`;
    agtAtualizarCabecalho();
}

function agtEscolherAgente(id) {
    agt.agenteNovo = agt.agenteNovo === id ? '' : id;
    document.querySelectorAll('.agt-atalho').forEach(c => c.classList.toggle('is-ativo', c.dataset.agente === agt.agenteNovo));
    const a = agtAgente(agt.agenteNovo);
    const desc = document.getElementById('agt-atalho-desc');
    if (desc) desc.textContent = a ? a.descricao : '';
    const box = document.getElementById('agt-sugestoes-inicio');
    if (box) box.innerHTML = a ? a.sugestoes.map(s => `<button class="agt-chip" onclick="agtEnviar(${agtEsc(JSON.stringify(s))})">${agtEsc(s)}</button>`).join('') : '';
    agtAtualizarCabecalho();
    document.getElementById('agt-input')?.focus();
}

function agtAtualizarCabecalho() {
    const el = document.getElementById('agt-cabecalho');
    if (!el) return;
    const id = agt.atual ? agt.atual.conversa.agente : agt.agenteNovo;
    const a = agtAgente(id);
    el.innerHTML = a ? `<i class="${a.icone}"></i> ${agtEsc(a.nome)}` : '<i class="fa-solid fa-wand-magic-sparkles"></i> Agente de IA';
    const input = document.getElementById('agt-input');
    if (input) input.placeholder = a ? `Fale com o ${a.nome.toLowerCase()}...` : 'Pergunte ou peça algo ao agente...';
}

async function agtAbrirConversa(id) {
    try {
        agt.atual = await agtJson('/api/agente/conversas/' + encodeURIComponent(id));
        agtRenderConversa();
        agtRenderLista();
        document.getElementById('agt-pagina')?.classList.remove('lista-aberta');
    } catch (e) { if (typeof showToast === 'function') showToast(e.message, 'danger'); }
}

// Markdown simples: títulos, negrito, itálico, listas, separador e parágrafos.
function agtMarkdown(texto) {
    const linhas = agtEsc(texto || '').split('\n');
    let html = '', lista = null;
    const inline = (s) => s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[\s(])\*(?!\s)(.+?)\*(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>').replace(/`([^`]+)`/g, '<code>$1</code>');
    const fechar = () => { if (lista) { html += `</${lista}>`; lista = null; } };
    for (const l of linhas) {
        let m;
        if ((m = /^\s*#{1,4}\s+(.+)/.exec(l))) { fechar(); html += `<h4>${inline(m[1])}</h4>`; continue; }
        if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) { fechar(); html += '<hr>'; continue; }
        if ((m = /^\s*[*-]\s+(.+)/.exec(l))) { if (lista !== 'ul') { fechar(); html += '<ul>'; lista = 'ul'; } html += `<li>${inline(m[1])}</li>`; continue; }
        if ((m = /^\s*\d+[.)]\s+(.+)/.exec(l))) { if (lista !== 'ol') { fechar(); html += '<ol>'; lista = 'ol'; } html += `<li>${inline(m[1])}</li>`; continue; }
        fechar();
        if (l.trim()) html += `<p>${inline(l)}</p>`;
    }
    fechar();
    return html;
}

const AGT_ACAO_ICONE = { criar_grupo: 'fa-solid fa-users', criar_template: 'fa-regular fa-file-lines', abrir_disparo: 'fa-solid fa-paper-plane', mover_leads: 'fa-solid fa-arrow-right-arrow-left', etiquetar: 'fa-solid fa-tag', abrir_tela: 'fa-solid fa-arrow-up-right-from-square' };
const AGT_ACAO_BOTAO = { criar_grupo: 'Criar grupo', criar_template: 'Enviar para aprovação', abrir_disparo: 'Abrir disparo', mover_leads: 'Mover leads', etiquetar: 'Etiquetar', abrir_tela: 'Abrir' };

function agtRenderAcao(a) {
    const feito = a.status === 'feito';
    const erro = a.status === 'erro';
    const res = a.resultado ? (() => { try { return JSON.parse(a.resultado); } catch (e) { return {}; } })() : {};
    const repetivel = a.tipo === 'abrir_tela' || a.tipo === 'abrir_disparo';
    let extra = '';
    if (a.tipo === 'criar_template') {
        const p = a.params || {};
        extra = `<div class="agt-tpl">
            <div class="agt-tpl__balao">${agtEsc(p.corpo).replace(/\{\{\s*1\s*\}\}/g, '<span class="agt-tpl__var">Maria</span>').replace(/\n/g, '<br>')}${p.rodape ? `<div class="agt-tpl__rodape">${agtEsc(p.rodape)}</div>` : ''}</div>
            ${(p.botoes || []).map(b => `<div class="agt-tpl__botao"><i class="fa-solid fa-reply"></i> ${agtEsc(b)}</div>`).join('')}
        </div>`;
    }
    const motivo = a.params && a.params.motivo ? `<div class="agt-acao__motivo">${agtEsc(a.params.motivo)}</div>` : '';
    const status = feito
        ? `<span class="agt-acao__status is-ok"><i class="fa-solid fa-check"></i> ${agtEsc(res.texto || 'Feito')}${a.executado_por ? ` · ${agtEsc(a.executado_por)}` : ''}</span>`
        : erro ? `<span class="agt-acao__status is-erro"><i class="fa-solid fa-triangle-exclamation"></i> ${agtEsc(res.texto || 'Não deu certo')}</span>` : '';
    if (a.tipo === 'criar_template' && !feito && agtEditando === a.id) return agtRenderEdicaoTemplate(a);
    const editar = a.tipo === 'criar_template' && !feito ? `<button class="agt-acao__btn agt-acao__btn--sec" onclick="agtEditarTemplate('${a.id}')"><i class="fa-solid fa-pen"></i> Editar</button>` : '';
    const botao = (!feito || repetivel)
        ? `<button class="agt-acao__btn" id="agt-btn-${a.id}" onclick="agtExecutar('${a.id}')"><i class="${AGT_ACAO_ICONE[a.tipo] || 'fa-solid fa-bolt'}"></i> ${erro ? 'Tentar de novo' : (AGT_ACAO_BOTAO[a.tipo] || 'Confirmar')}</button>` : '';
    return `<div class="agt-acao${feito ? ' is-feito' : ''}">
        <div class="agt-acao__topo"><i class="${AGT_ACAO_ICONE[a.tipo] || 'fa-solid fa-bolt'} agt-acao__ico"></i><span class="agt-acao__resumo">${agtEsc(a.resumo)}</span></div>
        ${motivo}${extra}
        <div class="agt-acao__rodape">${status}${editar}${botao}</div>
    </div>`;
}

// Edição do template dentro do cartão (nome, categoria, texto, rodapé e botões).
let agtEditando = null;
function agtEditarTemplate(id) { agtEditando = id; agtRenderConversa(); document.getElementById('agt-ed-corpo')?.focus(); }
function agtCancelarEdicao() { agtEditando = null; agtRenderConversa(); }
function agtRenderEdicaoTemplate(a) {
    const p = a.params || {};
    const bts = [0, 1, 2].map(i => `<input class="agt-ed__in" id="agt-ed-bt${i}" maxlength="25" placeholder="Botão ${i + 1} (opcional)" value="${agtEsc((p.botoes || [])[i] || '')}">`).join('');
    return `<div class="agt-acao agt-ed">
        <div class="agt-acao__topo"><i class="fa-solid fa-pen agt-acao__ico"></i><span class="agt-acao__resumo">Editando o template</span></div>
        <label class="agt-ed__rot">Nome<input class="agt-ed__in" id="agt-ed-nome" maxlength="60" value="${agtEsc(p.nome || '')}"></label>
        <label class="agt-ed__rot">Categoria<select class="agt-ed__in" id="agt-ed-cat"><option value="MARKETING"${p.categoria !== 'UTILITY' ? ' selected' : ''}>Marketing (promoção, reativação)</option><option value="UTILITY"${p.categoria === 'UTILITY' ? ' selected' : ''}>Utilidade (aviso de atendimento)</option></select></label>
        <label class="agt-ed__rot">Texto <span class="agt-ed__dica">use {{1}} onde entra o primeiro nome, no máximo uma vez</span><textarea class="agt-ed__in" id="agt-ed-corpo" rows="4" maxlength="1024">${agtEsc(p.corpo || '')}</textarea></label>
        <label class="agt-ed__rot">Rodapé<input class="agt-ed__in" id="agt-ed-rodape" maxlength="60" placeholder="opcional" value="${agtEsc(p.rodape || '')}"></label>
        <div class="agt-ed__rot">Botões de resposta<div class="agt-ed__bts">${bts}</div></div>
        <div class="agt-ed__erro" id="agt-ed-erro"></div>
        <div class="agt-acao__rodape"><button class="agt-acao__btn agt-acao__btn--sec" onclick="agtCancelarEdicao()">Cancelar</button><button class="agt-acao__btn" id="agt-ed-salvar" onclick="agtSalvarTemplate('${a.id}')"><i class="fa-solid fa-check"></i> Salvar</button></div>
    </div>`;
}
async function agtSalvarTemplate(id) {
    const v = (x) => (document.getElementById(x)?.value || '').trim();
    const corpo = {
        nome: v('agt-ed-nome'), categoria: v('agt-ed-cat'), corpo: v('agt-ed-corpo'), rodape: v('agt-ed-rodape'),
        botoes: [0, 1, 2].map(i => v('agt-ed-bt' + i)).filter(Boolean),
    };
    const btn = document.getElementById('agt-ed-salvar');
    if (btn) btn.disabled = true;
    try {
        const r = await agtJson('/api/agente/acoes/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify(corpo) });
        const a = agt.atual.acoes.find(x => x.id === id);
        if (a) { a.params = r.params; a.resumo = r.resumo; a.status = 'pendente'; a.resultado = null; }
        agtEditando = null;
        agtRenderConversa();
    } catch (e) {
        const el = document.getElementById('agt-ed-erro');
        if (el) el.textContent = e.message;
        if (btn) btn.disabled = false;
    }
}

function agtRenderConversa() {
    const main = document.getElementById('agt-conteudo');
    if (!main || !agt.atual) return;
    const { mensagens, acoes } = agt.atual;
    document.getElementById('agt-pagina')?.classList.remove('is-inicio');
    const atalhos = document.getElementById('agt-atalhos');
    if (atalhos) atalhos.innerHTML = '';
    const eu = typeof loggedUser !== 'undefined' && loggedUser ? loggedUser.username : '';
    let html = '<div class="agt-msgs">';
    mensagens.forEach((m, i) => {
        if (m.role === 'user') {
            html += `<div class="agt-msg agt-msg--eu">${m.autor && m.autor !== eu ? `<span class="agt-msg__autor">${agtEsc(m.autor)}</span>` : ''}<div class="agt-msg__balao">${agtEsc(m.texto).replace(/\n/g, '<br>')}</div></div>`;
        } else {
            const minhas = (m.extras.acoes || []).map(id => acoes.find(a => a.id === id)).filter(Boolean);
            const ultima = i === mensagens.length - 1;
            html += `<div class="agt-msg agt-msg--agente">
                <div class="agt-msg__avatar"><i class="fa-solid fa-wand-magic-sparkles"></i></div>
                <div class="agt-msg__corpo">
                    <div class="agt-md">${agtMarkdown(m.texto)}</div>
                    ${minhas.length ? `<div class="agt-acoes">${minhas.map(agtRenderAcao).join('')}</div>` : ''}
                    ${ultima && (m.extras.sugestoes || []).length ? `<div class="agt-chips">${m.extras.sugestoes.map(s => `<button class="agt-chip" onclick="agtEnviar(${agtEsc(JSON.stringify(s))})">${agtEsc(s)}</button>`).join('')}</div>` : ''}
                </div>
            </div>`;
        }
    });
    html += '<div id="agt-pensando"></div></div>';
    main.innerHTML = html;
    agtAtualizarCabecalho();
    agtRolarFim();
}

function agtRolarFim() {
    const main = document.getElementById('agt-conteudo');
    if (main) main.scrollTop = main.scrollHeight;
}

let agtPassoTimer = null;
function agtMostrarPensando() {
    const box = document.getElementById('agt-pensando');
    if (!box) return;
    let i = 0;
    box.innerHTML = `<div class="agt-msg agt-msg--agente"><div class="agt-msg__avatar is-pensando"><i class="fa-solid fa-wand-magic-sparkles"></i></div>
        <div class="agt-pensando"><span class="agt-pensando__txt" id="agt-passo">${AGT_PASSOS[0]}</span><span class="agt-pensando__pontos"><i></i><i></i><i></i></span></div></div>`;
    clearInterval(agtPassoTimer);
    agtPassoTimer = setInterval(() => {
        i = Math.min(i + 1, AGT_PASSOS.length - 1);
        const el = document.getElementById('agt-passo');
        if (el) el.textContent = AGT_PASSOS[i];
    }, 6000);
    agtRolarFim();
}

async function agtEnviar(textoForcado) {
    if (agt.enviando) return;
    const input = document.getElementById('agt-input');
    const texto = String(textoForcado || (input ? input.value : '')).trim();
    if (!texto) return;
    agt.enviando = true;
    if (input) { input.value = ''; agtAutoAltura(input); }
    document.getElementById('agt-enviar')?.setAttribute('disabled', '');

    // Mostra a mensagem na hora, antes da resposta chegar.
    if (!agt.atual) {
        agt.atual = { conversa: { id: null, agente: agt.agenteNovo, titulo: texto }, mensagens: [], acoes: [] };
    }
    agt.atual.mensagens.push({ role: 'user', texto, extras: {}, autor: typeof loggedUser !== 'undefined' && loggedUser ? loggedUser.username : '' });
    agtRenderConversa();
    agtMostrarPensando();

    try {
        const novo = !agt.atual.conversa.id;
        const r = novo
            ? await agtJson('/api/agente/conversas', { method: 'POST', body: JSON.stringify({ texto, agente: agt.atual.conversa.agente || '' }) })
            : await agtJson(`/api/agente/conversas/${encodeURIComponent(agt.atual.conversa.id)}/mensagens`, { method: 'POST', body: JSON.stringify({ texto }) });
        agt.atual = r;
        agtRenderConversa();
        agtCarregarConversas();
    } catch (e) {
        const box = document.getElementById('agt-pensando');
        if (box) box.innerHTML = `<div class="agt-erro"><i class="fa-solid fa-triangle-exclamation"></i> ${agtEsc(e.message)}</div>`;
        if (input && !input.value) input.value = texto;
        agt.atual.mensagens.pop();
    } finally {
        clearInterval(agtPassoTimer);
        agt.enviando = false;
        document.getElementById('agt-enviar')?.removeAttribute('disabled');
    }
}

function agtTeclado(ev) {
    if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); agtEnviar(); }
}
function agtAutoAltura(el) {
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 200) + 'px';
}

const AGT_CONFIRMA = {
    mover_leads: 'Mover esses leads de etapa?',
    etiquetar: 'Colocar essa etiqueta nesses leads?',
    criar_template: 'Enviar esse template para a Meta aprovar? Depois de aprovado, ele aparece na tela de disparo.',
};

async function agtExecutar(id) {
    const a = agt.atual && agt.atual.acoes.find(x => x.id === id);
    if (!a) return;
    if (AGT_CONFIRMA[a.tipo] && typeof customConfirm === 'function') {
        if (!await customConfirm(`${a.resumo}\n\n${AGT_CONFIRMA[a.tipo]}`, 'Confirmar ação')) return;
    }
    const btn = document.getElementById('agt-btn-' + id);
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="amicro-loader"><span></span><span></span><span></span></span>'; }
    try {
        const r = await agtJson(`/api/agente/acoes/${encodeURIComponent(id)}/executar`, { method: 'POST' });
        const res = r.resultado || {};
        a.status = 'feito';
        a.resultado = JSON.stringify(res);
        a.executado_por = typeof loggedUser !== 'undefined' && loggedUser ? loggedUser.username : '';
        if (a.tipo === 'abrir_disparo' && a.params.grupo_acao_id) {
            const g = agt.atual.acoes.find(x => x.id === a.params.grupo_acao_id);
            if (g && g.status !== 'feito') { g.status = 'feito'; g.resultado = JSON.stringify({ texto: 'Grupo criado.' }); }
        }
        agtRenderConversa();
        if (res.texto && typeof showToast === 'function') showToast(res.texto, 'success');
        if (res.abrir) agtAbrirTela(res.abrir);
        if ((a.tipo === 'mover_leads' || a.tipo === 'etiquetar') && typeof fetchLeadsFromServer === 'function') fetchLeadsFromServer(true);
    } catch (e) {
        a.status = 'erro';
        a.resultado = JSON.stringify({ texto: e.message });
        agtRenderConversa();
    }
}

// Leva pra outra tela; no disparo, já deixa o grupo e o template escolhidos.
async function agtAbrirTela(abrir) {
    if (typeof switchTab !== 'function') return;
    switchTab(abrir.tela);
    if (abrir.tela !== 'campanhas') return;
    try { if (typeof loadAudiences === 'function') await loadAudiences(); } catch (e) { /* segue */ }
    const escolher = () => {
        const alvo = document.getElementById('campaign-target');
        const tpl = document.getElementById('campaign-template-select');
        const temGrupo = alvo && [...alvo.options].some(o => o.value === String(abrir.grupo_id));
        const temTpl = !abrir.template || (tpl && [...tpl.options].some(o => o.value === abrir.template));
        if (!temGrupo || !temTpl) return false;
        alvo.value = String(abrir.grupo_id);
        if (typeof onCampaignTargetChange === 'function') onCampaignTargetChange();
        if (abrir.template) tpl.value = abrir.template;
        if (typeof updateCampaignLeadCount === 'function') updateCampaignLeadCount();
        return true;
    };
    for (let i = 0; i < 25 && !escolher(); i++) await new Promise(r => setTimeout(r, 300));
}

async function agtRenomear(id) {
    const c = agt.conversas.find(x => x.id === id);
    const novo = typeof customPrompt === 'function' ? await customPrompt('Novo nome da conversa:', c ? c.titulo : '', 'Renomear conversa') : null;
    if (!novo || !novo.trim()) return;
    try {
        await agtJson('/api/agente/conversas/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ titulo: novo.trim() }) });
        if (agt.atual && agt.atual.conversa.id === id) agt.atual.conversa.titulo = novo.trim();
        agtCarregarConversas();
    } catch (e) { if (typeof showToast === 'function') showToast(e.message, 'danger'); }
}

async function agtApagar(id) {
    if (typeof customConfirm === 'function' && !await customConfirm('Apagar essa conversa para toda a equipe? As ações que já foram feitas continuam feitas.', 'Apagar conversa')) return;
    try {
        await agtJson('/api/agente/conversas/' + encodeURIComponent(id), { method: 'DELETE' });
        if (agt.atual && agt.atual.conversa.id === id) agtMostrarInicio();
        agtCarregarConversas();
    } catch (e) { if (typeof showToast === 'function') showToast(e.message, 'danger'); }
}

function agtNovaConversa() {
    agtMostrarInicio();
    document.getElementById('agt-pagina')?.classList.remove('lista-aberta');
    document.getElementById('agt-input')?.focus();
}
