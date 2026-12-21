// Faixa de indicadores no topo do funil (21/12/2026): 4 números que pedem ação,
// cada um clicável para filtrar os cards. O resto (faturamento, conversão,
// ticket) fica no Dashboard. Lógica pura testada em test/funil-indicadores.test.mjs.
(function (raiz) {
    const FECHADAS = new Set(['col-ganho', 'col-perdido', 'col-arquivo']);
    // Etapas em que o lead já viu valor e ainda não marcou.
    const EM_NEGOCIACAO = new Set(['col-orcado', 'col-negociando']);
    const PARADO_DIAS = 3;

    function ts(v) {
        if (!v) return null;
        let s = String(v).replace(' ', 'T');
        if (!/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) s += 'Z';
        const d = Date.parse(s);
        return Number.isNaN(d) ? null : d;
    }
    const coluna = (l) => l.column || l.column_id || '';

    // "Esperando resposta" usa a MESMA regra do selo de cada coluna (esperaDe vem
    // do app: kanbanEsperaDoLead, que olha a conversa e pula quem a Nati atende),
    // pra o número do topo bater com a soma dos selos.
    // "Parado" = dias sem conversa, como em "Onde o funil trava": o funil
    // automático reclassifica em lote, então o tempo na etapa engana.
    function diasSemConversa(l, agora) {
        const t = ts(l.last_msg_at || l.created_at);
        return t == null ? null : Math.max(0, Math.floor((agora - t) / 86400000));
    }
    function parado(l, agora) {
        if (!EM_NEGOCIACAO.has(coluna(l))) return false;
        const d = diasSemConversa(l, agora);
        return d != null && d >= PARADO_DIAS;
    }
    // valorDe vem do app (orçamento, valor recebido ou oportunidade apresentada).
    function emNegociacao(l, valorDe) {
        return !FECHADAS.has(coluna(l)) && (Number(valorDe(l)) || 0) > 0;
    }

    function calcularIndicadores(leads, { agora = Date.now(), valorDe = () => 0, esperaDe = () => null } = {}) {
        const out = { esperando: 0, esperaMaiorMin: null, parados: 0, valor: 0, comValor: 0 };
        for (const l of leads || []) {
            const e = esperaDe(l);
            if (e) {
                out.esperando++;
                if (out.esperaMaiorMin == null || e.min > out.esperaMaiorMin) out.esperaMaiorMin = e.min;
            }
            if (parado(l, agora)) out.parados++;
            if (emNegociacao(l, valorDe)) { out.valor += Number(valorDe(l)) || 0; out.comValor++; }
        }
        return out;
    }

    function filtroDoIndicador(chave, { agora = Date.now(), valorDe = () => 0, esperaDe = () => null } = {}) {
        if (chave === 'esperando') return (l) => !!esperaDe(l);
        if (chave === 'parados') return (l) => parado(l, agora);
        if (chave === 'valor') return (l) => emNegociacao(l, valorDe);
        return null;
    }

    // Segunda a domingo da semana de `hoje` (YYYY-MM-DD, fuso local).
    function semanaDe(hoje) {
        const d = new Date(hoje + 'T12:00:00');
        const seg = new Date(d); seg.setDate(d.getDate() - ((d.getDay() + 6) % 7));
        const dom = new Date(seg); dom.setDate(seg.getDate() + 6);
        const ymd = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
        return { de: ymd(seg), ate: ymd(dom) };
    }
    // Itens de /api/agendamentos/historico: conta o que ainda vale (tira cancelado e remarcado).
    function contarAgendados(itens, hoje) {
        const validos = (itens || []).filter(i => i.status !== 'canceled' && i.status !== 'rescheduled');
        return { semana: validos.length, hoje: validos.filter(i => i.data === hoje).length };
    }

    function tempoMin(min) {
        if (min == null) return '';
        if (min < 60) return `${min} min`;
        const h = Math.floor(min / 60);
        if (h < 24) return `${h} h`;
        const d = Math.floor(h / 24);
        return d === 1 ? '1 dia' : `${d} dias`;
    }

    function moeda(v) {
        if (v >= 1e6) return 'R$ ' + (v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi';
        if (v >= 1e4) return 'R$ ' + Math.round(v / 1e3).toLocaleString('pt-BR') + ' mil';
        return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
    }

    // ---------- Tela ----------
    let ativo = null;                       // indicador que está filtrando os cards
    let agenda = { chave: '', em: 0, dados: null, carregando: false };
    const AGENDA_TTL = 5 * 60000;

    function hojeLocal() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    async function carregarAgenda() {
        const hoje = hojeLocal();
        const { de, ate } = semanaDe(hoje);
        const chave = de + hoje;
        if (agenda.carregando || (agenda.chave === chave && Date.now() - agenda.em < AGENDA_TTL)) return;
        agenda.carregando = true;
        try {
            const r = await fetch(`/api/agendamentos/historico?de=${de}&ate=${ate}`);
            const j = await r.json().catch(() => ({}));
            agenda = { chave, em: Date.now(), dados: r.ok ? contarAgendados(j.itens, hoje) : { erro: true }, carregando: false };
        } catch (e) {
            agenda = { chave, em: Date.now(), dados: { erro: true }, carregando: false };
        }
        pintarAgenda();
    }

    function pintarAgenda() {
        const n = document.getElementById('fi-agendados');
        const sub = document.getElementById('fi-agendados-sub');
        if (!n || !sub) return;
        const d = agenda.dados;
        if (!d) { n.textContent = '…'; sub.textContent = ''; return; }
        if (d.erro) { n.textContent = '–'; sub.textContent = '· agenda fora do ar'; return; }
        n.textContent = d.semana;
        sub.textContent = d.hoje ? `· ${d.hoje} hoje` : '';
    }

    // Uma frase curta por indicador: número + o que ele é, como o "98 pacientes"
    // das colunas. Detalhe (há quanto tempo, quantos leads) vai na dica.
    function card(chave, numero, rotulo, dica, extra = '') {
        const on = ativo === chave;
        return `<button type="button" class="fi-card${on ? ' is-active' : ''}" data-fi="${chave}" aria-pressed="${on}" title="${dica}"
            onclick="funilIndicadorClique('${chave}')">
            <span class="fi-num" id="fi-${chave}">${numero}</span>
            <span class="fi-label">${rotulo}</span>${chave === 'agendados' ? `<span class="fi-sub" id="fi-agendados-sub">${extra}</span>` : ''}${on ? '<i class="fa-solid fa-xmark fi-x" aria-hidden="true"></i>' : ''}
        </button>`;
    }

    // base: leads do funil atual já com os filtros de cima aplicados (sem o do indicador).
    function renderFunilIndicadores(base, { valorDe, esperaDe } = {}) {
        const el = document.getElementById('funil-indicadores');
        if (!el) return;
        const k = calcularIndicadores(base, { valorDe, esperaDe });
        const espera = k.esperaMaiorMin != null ? `o mais antigo espera há ${tempoMin(k.esperaMaiorMin)}` : 'ninguém esperando agora';
        const comValor = k.comValor === 1 ? '1 lead' : `${k.comValor} leads`;
        el.innerHTML =
            card('esperando', k.esperando, 'esperando resposta',
                `Paciente mandou a última mensagem e ninguém da equipe respondeu (conversas com a Nati ficam de fora). ${espera.charAt(0).toUpperCase() + espera.slice(1)}. Clique para ver só esses cards.`) +
            card('parados', k.parados, 'parados há 3+ dias',
                'Em Valor apresentado e Negociando, sem conversa há 3 dias ou mais. Clique para ver só esses cards.') +
            card('valor', moeda(k.valor), 'em negociação',
                `Soma do orçamento ou do valor apresentado em ${comValor} em aberto. Clique para ver só esses cards.`) +
            card('agendados', '…', 'agendados na semana',
                'Consultas de segunda a domingo na agenda do Amigo, sem canceladas e remarcadas. Clique para abrir Agendamentos.');
        pintarAgenda();
        carregarAgenda();
    }

    function funilIndicadorClique(chave) {
        if (chave === 'agendados') {
            if (typeof switchTab === 'function') switchTab('agendamentos');
            return;
        }
        ativo = ativo === chave ? null : chave;
        if (typeof renderBoard === 'function') renderBoard();
    }

    // ---------- Pílulas de seleção (Responsável, Ordenar) ----------
    // O <select> continua lá (ids e onchange de sempre); por cima vai um botão com
    // menu próprio, no estilo do CRM, em vez da lista nativa do navegador.
    const pilulas = [];
    function kfPilula(select) {
        const caixa = select && select.closest('.kf-select');
        if (!caixa || caixa.dataset.pilula) return;
        caixa.dataset.pilula = '1';
        select.classList.add('kf-nativo');
        select.tabIndex = -1;
        select.setAttribute('aria-hidden', 'true');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'kf-valor';
        btn.setAttribute('aria-haspopup', 'listbox');
        btn.setAttribute('aria-expanded', 'false');
        btn.setAttribute('aria-label', caixa.title || '');
        btn.innerHTML = '<span class="kf-valor-txt"></span><i class="fa-solid fa-chevron-down kf-caret" aria-hidden="true"></i>';
        caixa.appendChild(btn);
        const menu = document.createElement('div');
        menu.className = 'kf-menu';
        menu.setAttribute('role', 'listbox');
        menu.hidden = true;
        caixa.appendChild(menu);

        const sync = () => {
            const op = select.options[select.selectedIndex];
            btn.querySelector('.kf-valor-txt').textContent = op ? op.textContent.trim() : '';
            // Destaca quando há filtro escolhido (ordenar não é filtro).
            // (a 1ª opção é o padrão: período "geral", "Todos"...; ordenar nunca destaca)
            caixa.classList.toggle('is-active', select.selectedIndex > 0 && !['kanban-sort', 'agh-ordem'].includes(select.id));
            caixa.classList.toggle('is-disabled', select.disabled);
        };
        const fechar = () => {
            menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); caixa.classList.remove('is-open');
            document.removeEventListener('pointerdown', fora, true);
            document.removeEventListener('keydown', teclas, true);
        };
        const fora = (e) => { if (!caixa.contains(e.target)) fechar(); };
        const itens = () => [...menu.querySelectorAll('.kf-menu-item')];
        const teclas = (e) => {
            const lista = itens(), i = lista.indexOf(document.activeElement);
            if (e.key === 'Escape') { e.preventDefault(); fechar(); btn.focus(); }
            else if (e.key === 'ArrowDown') { e.preventDefault(); (lista[i + 1] || lista[0])?.focus(); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); (lista[i - 1] || lista[lista.length - 1])?.focus(); }
            else if (e.key === 'Tab') fechar();
        };
        const abrir = () => {
            menu.innerHTML = [...select.options].map((o, i) => {
                const sel = i === select.selectedIndex;
                return `<button type="button" class="kf-menu-item${sel ? ' is-sel' : ''}" role="option" aria-selected="${sel}" data-i="${i}">
                    <span>${o.textContent.trim().replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))}</span>${sel ? '<i class="fa-solid fa-check" aria-hidden="true"></i>' : ''}</button>`;
            }).join('');
            menu.hidden = false; btn.setAttribute('aria-expanded', 'true'); caixa.classList.add('is-open');
            (menu.querySelector('.is-sel') || menu.querySelector('.kf-menu-item'))?.focus();
            document.addEventListener('pointerdown', fora, true);
            document.addEventListener('keydown', teclas, true);
        };
        caixa.addEventListener('click', (e) => {
            const item = e.target.closest('.kf-menu-item');
            if (item) {
                select.selectedIndex = Number(item.dataset.i);
                fechar(); sync(); btn.focus();
                select.dispatchEvent(new Event('change', { bubbles: true }));
                return;
            }
            if (menu.contains(e.target) || select.disabled) return;
            menu.hidden ? abrir() : fechar();
        });
        select.addEventListener('change', sync);
        new MutationObserver(sync).observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
        pilulas.push(sync);
        sync();
    }
    function kfSincronizarPilulas() { pilulas.forEach(f => f()); }
    function iniciarPilulas() {
        ['filter-owner', 'kanban-sort', 'ct-audience', 'ct-f-etapa', 'ct-f-origem', 'ct-f-owner', 'ct-f-last',
            'agh-periodo', 'agh-por', 'agh-status', 'agh-ordem']
            .forEach(id => kfPilula(document.getElementById(id)));
    }
    if (typeof document !== 'undefined' && document.getElementById) {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciarPilulas);
        else iniciarPilulas();
    }
    raiz.kfSincronizarPilulas = kfSincronizarPilulas;

    raiz.FUNIL_INDICADORES = { calcularIndicadores, filtroDoIndicador, semanaDe, contarAgendados, tempoMin, moeda, diasSemConversa };
    raiz.renderFunilIndicadores = renderFunilIndicadores;
    raiz.funilIndicadorClique = funilIndicadorClique;
    raiz.funilIndicadorAtivo = () => ativo;
    raiz.funilIndicadorLimpar = () => { ativo = null; };
})(typeof window !== 'undefined' ? window : globalThis);
