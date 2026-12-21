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
        if (!d) { n.textContent = '…'; sub.textContent = 'lendo a agenda do Amigo'; return; }
        if (d.erro) { n.textContent = '–'; sub.textContent = 'agenda do Amigo fora do ar'; return; }
        n.textContent = d.semana;
        sub.textContent = d.hoje === 1 ? '1 hoje · agenda do Amigo' : `${d.hoje} hoje · agenda do Amigo`;
    }

    function card(chave, icone, titulo, numero, sub, dica) {
        const on = ativo === chave;
        return `<button type="button" class="fi-card${on ? ' is-active' : ''}" data-fi="${chave}" aria-pressed="${on}" title="${dica}"
            onclick="funilIndicadorClique('${chave}')">
            <span class="fi-top"><i class="${icone}" aria-hidden="true"></i><span class="fi-label">${titulo}</span>${on ? '<i class="fa-solid fa-xmark fi-x" aria-hidden="true"></i>' : ''}</span>
            <span class="fi-num" id="fi-${chave}">${numero}</span>
            <span class="fi-sub" id="fi-${chave}-sub">${sub}</span>
        </button>`;
    }

    // base: leads do funil atual já com os filtros de cima aplicados (sem o do indicador).
    function renderFunilIndicadores(base, { valorDe, esperaDe } = {}) {
        const el = document.getElementById('funil-indicadores');
        if (!el) return;
        const k = calcularIndicadores(base, { valorDe, esperaDe });
        const espera = k.esperaMaiorMin != null ? `o mais antigo há ${tempoMin(k.esperaMaiorMin)}` : 'ninguém esperando';
        el.innerHTML =
            card('esperando', 'fa-regular fa-comment-dots', 'Esperando resposta', k.esperando, espera,
                'Paciente mandou a última mensagem e ninguém da equipe respondeu (conversas com a Nati ficam de fora). Clique para ver só esses cards.') +
            card('parados', 'fa-regular fa-hourglass-half', 'Parados há 3+ dias', k.parados, 'em Valor apresentado e Negociando',
                'Leads que já viram valor e estão sem conversa há 3 dias ou mais. Clique para ver só esses cards.') +
            card('agendados', 'fa-regular fa-calendar-check', 'Agendados esta semana', '…', 'lendo a agenda do Amigo',
                'Consultas de segunda a domingo na agenda do Amigo, sem canceladas e remarcadas. Clique para abrir Agendamentos.') +
            card('valor', 'fa-solid fa-sack-dollar', 'Valor em negociação', moeda(k.valor), k.comValor === 1 ? '1 lead com valor' : `${k.comValor} leads com valor`,
                'Soma do orçamento ou do valor apresentado nos leads em aberto. Clique para ver só esses cards.');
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

    raiz.FUNIL_INDICADORES = { calcularIndicadores, filtroDoIndicador, semanaDe, contarAgendados, tempoMin, moeda, diasSemConversa };
    raiz.renderFunilIndicadores = renderFunilIndicadores;
    raiz.funilIndicadorClique = funilIndicadorClique;
    raiz.funilIndicadorAtivo = () => ativo;
    raiz.funilIndicadorLimpar = () => { ativo = null; };
})(typeof window !== 'undefined' ? window : globalThis);
