// PÁGINA "HOJE" — o dia em uma página. Lê /api/hoje (números ao vivo + resumo
// do dia gerado pelo Gemini a partir das 7:30) e monta a tela. O servidor é quem
// decide quando gerar; aqui só mostra, espera se estiver gerando e deixa pedir
// uma atualização manual.
(function () {
    let tentativasEspera = 0;
    let timerEspera = null;
    let ultimo = null;

    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const brl = v => (v == null || isNaN(v)) ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const num = v => (v == null || isNaN(v)) ? '—' : Number(v).toLocaleString('pt-BR');
    const $ = id => document.getElementById(id);

    function diaUTC(dia) { return new Date(`${dia}T12:00:00Z`); }

    function linhaRazao(rotulo, valor, destaque) {
        return `<div class="hoje-linha${destaque ? ' is-destaque' : ''}"><dt>${esc(rotulo)}</dt><dd>${valor}</dd></div>`;
    }

    // "Bom dia, Fabricio" pela hora de Brasília: 5h–11h59 bom dia, 12h–17h59
    // boa tarde, o resto boa noite. Nome = primeiro nome de quem está logado.
    function saudacao() {
        const h = Number(new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/Sao_Paulo' })) % 24;
        const oi = h >= 5 && h < 12 ? 'Bom dia' : h >= 12 && h < 18 ? 'Boa tarde' : 'Boa noite';
        const u = (typeof loggedUser !== 'undefined' && loggedUser) || {};
        const nome = String(u.display_name || u.username || '').trim().split(/\s+/)[0];
        return nome ? `${oi}, ${nome.charAt(0).toUpperCase() + nome.slice(1)}` : oi;
    }

    function renderCabeca(d) {
        const data = diaUTC(d.dia);
        const semana = data.toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'UTC' });
        const dataLonga = data.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
        $('hoje-dia-semana').textContent = saudacao();
        $('hoje-data').textContent = `${semana.charAt(0).toUpperCase() + semana.slice(1)}, ${dataLonga}`;

        const r = d.resumo;
        let meta = '';
        if (r && r.gerado_em) {
            const hora = new Date(r.gerado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
            meta = `Resumo das ${hora}`;
        } else if (d.antes_do_horario) {
            meta = `O resumo sai às ${d.hora_resumo}`;
        } else if (d.gerando) {
            meta = 'Gerando o resumo…';
        }
        $('hoje-meta').textContent = meta;
        $('hoje-atualizar').hidden = !!d.antes_do_horario;
    }

    // ---- Prioridades que viram ações (16/12/2026) ----
    // Cada prioridade ganha um botão que leva ao lugar certo, o nome do paciente
    // vira link pra conversa, e dá pra marcar como feita (fica salvo neste
    // navegador até o fim do dia).
    const ACOES_PRIO = [
        { re: /conversa|respond|mensage|whats/i, rotulo: 'Abrir conversas', icone: 'fa-regular fa-comment-dots', ir: () => window.switchTab && switchTab('chat') },
        { re: /follow/i, rotulo: 'Ver follow-ups', icone: 'fa-solid fa-diagram-project', ir: () => window.switchTab && switchTab('fluxos') },
        { re: /atendimento|agenda|consulta|paciente/i, rotulo: 'Ver agenda', icone: 'fa-regular fa-calendar-days', ir: () => window.switchTab && switchTab('agenda') },
        { re: /lead|or[çc]amento|kanban|funil|negocia/i, rotulo: 'Abrir CRM Vendas', icone: 'fa-solid fa-briefcase', ir: () => window.switchTab && switchTab('kanban') },
        { re: /an[úu]ncio|campanha|meta|tr[áa]fego|criativo/i, rotulo: 'Ver anúncios', icone: 'fa-solid fa-bullseye', ir: () => window.switchTab && switchTab('marketing') },
        { re: /conte[úu]do|post|carrossel|legenda|stories|reels/i, rotulo: 'Ver conteúdo', icone: 'fa-regular fa-lightbulb', ir: () => { const el = $('hoje-t-conteudo'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }
    ];
    const acaoDaPrioridade = (txt) => ACOES_PRIO.find(a => a.re.test(txt)) || null;
    const CHAVE_FEITOS = 'crm_hoje_feitos_v1';
    function feitosLer(dia) {
        try { const j = JSON.parse(localStorage.getItem(CHAVE_FEITOS) || '{}'); return j.dia === dia && Array.isArray(j.feitos) ? j.feitos : []; } catch (e) { return []; }
    }
    function feitosGravar(dia, feitos) { try { localStorage.setItem(CHAVE_FEITOS, JSON.stringify({ dia, feitos })); } catch (e) {} }

    // Troca o nome de quem está esperando resposta por um link que abre a conversa.
    function textoComNomes(txt, contatos) {
        let html = esc(txt);
        (contatos || []).filter(c => c && c.nome && c.telefone && String(c.nome).trim().length >= 3)
            .sort((a, b) => b.nome.length - a.nome.length)
            .forEach(c => {
                const nomeEsc = esc(String(c.nome).trim());
                const i = html.toLowerCase().indexOf(nomeEsc.toLowerCase());
                if (i < 0 || /data-tel="[^"]*$/.test(html.slice(0, i))) return;
                html = html.slice(0, i) + `<button type="button" class="hoje-prio-nome" data-nome="${esc(c.nome)}" data-tel="${esc(c.telefone)}">${html.slice(i, i + nomeEsc.length)}</button>` + html.slice(i + nomeEsc.length);
            });
        return html;
    }

    function renderPrioridades(d, prioridades) {
        const lista = $('hoje-prioridades');
        const feitos = feitosLer(d.dia);
        const contatos = (d.resumo && d.resumo.contatos_esperando) || [];
        lista.innerHTML = prioridades.map((p, i) => {
            const acao = acaoDaPrioridade(p);
            const feito = feitos.includes(p);
            return `<li class="hoje-prio${feito ? ' is-feito' : ''}" data-i="${i}">
                <button type="button" class="hoje-prio-check" aria-pressed="${feito}" aria-label="${feito ? 'Desmarcar' : 'Marcar como feito'}" title="${feito ? 'Desmarcar' : 'Marcar como feito'}">
                    <span class="hoje-prio-n">${i + 1}</span><i class="fa-solid fa-check"></i>
                </button>
                <span class="hoje-prio-txt">${textoComNomes(p, contatos)}</span>
                ${acao ? `<button type="button" class="hoje-prio-ir"><i class="${acao.icone}"></i><span>${esc(acao.rotulo)}</span><i class="fa-solid fa-arrow-right hoje-prio-seta"></i></button>` : ''}
            </li>`;
        }).join('');
        lista.dataset.itens = JSON.stringify(prioridades);
        renderProgresso(d, prioridades);
    }

    function renderProgresso(d, prioridades) {
        const box = $('hoje-progresso');
        if (!box) return;
        if (!prioridades.length) { box.hidden = true; return; }
        const feitos = feitosLer(d.dia).filter(f => prioridades.includes(f)).length;
        const pct = Math.round(feitos / prioridades.length * 100);
        box.hidden = false;
        box.innerHTML = `<div class="hoje-progresso-barra" role="progressbar" aria-valuemin="0" aria-valuemax="${prioridades.length}" aria-valuenow="${feitos}"><span style="width:${pct}%"></span></div>
            <span class="hoje-progresso-txt">${feitos === prioridades.length ? 'Tudo feito por hoje' : `${feitos} de ${prioridades.length} feitas`}</span>`;
    }

    document.addEventListener('click', (ev) => {
        const lista = $('hoje-prioridades');
        if (!lista || !lista.contains(ev.target) || !ultimo) return;
        const li = ev.target.closest('.hoje-prio');
        if (!li) return;
        const itens = JSON.parse(lista.dataset.itens || '[]');
        const txt = itens[Number(li.dataset.i)];
        const nome = ev.target.closest('.hoje-prio-nome');
        if (nome) {
            if (typeof selecionarPacienteTopbar === 'function') selecionarPacienteTopbar(nome.dataset.nome, nome.dataset.tel);
            return;
        }
        if (ev.target.closest('.hoje-prio-ir')) {
            const acao = acaoDaPrioridade(txt || '');
            if (acao) acao.ir();
            return;
        }
        if (ev.target.closest('.hoje-prio-check')) {
            let feitos = feitosLer(ultimo.dia);
            feitos = feitos.includes(txt) ? feitos.filter(f => f !== txt) : feitos.concat(txt);
            feitosGravar(ultimo.dia, feitos);
            renderPrioridades(ultimo, itens);
        }
    });

    // ---- Alertas enxutos: o erro técnico da Meta vira uma frase e o resto fica em "Detalhes" ----
    function alertaCurto(a) {
        const t = String(a || '');
        if (/meta/i.test(t) && /(permission|grant|ads_read|ads_management|token|OAuth|code 190|code 200)/i.test(t)) {
            return { titulo: 'Meta desconectada: a conta de anúncios perdeu a permissão de leitura, então os números de anúncio estão parados.', como: 'Como resolver: no Gerenciador de Negócios da Meta, dê de novo ao app do CRM acesso à conta de anúncios (permissão ads_read) ou gere um token novo.', meta: true };
        }
        if (/nenhum dado da meta|sem dados da meta/i.test(t)) return { titulo: 'Sem dados da Meta no banco: as métricas de anúncio não foram conferidas.', meta: true };
        if (t.length > 140) {
            const corte = t.search(/\s[(\[—-]\s?/);
            return { titulo: (corte > 30 && corte < 140 ? t.slice(0, corte) : t.slice(0, 120) + '…') };
        }
        return { titulo: t };
    }
    function renderAlertas(lista) {
        const ul = $('hoje-alertas');
        ul.innerHTML = '';
        const itens = [];
        const daMeta = [];
        (lista || []).slice(0, 4).forEach(a => {
            const c = alertaCurto(a);
            if (c.meta) daMeta.push({ c, original: a }); else itens.push({ c, originais: [a] });
        });
        if (daMeta.length) {
            const principal = daMeta.find(x => x.c.como) || daMeta[0];
            itens.unshift({ c: principal.c, originais: daMeta.map(x => x.original) });
        }
        ul.innerHTML = itens.slice(0, 3).map(({ c, originais }) => {
            const extra = originais.join('\n') !== c.titulo;
            return `<li>
                <span class="hoje-alerta-titulo">${esc(c.titulo)}</span>
                ${c.como || extra ? `<details class="hoje-alerta-mais"><summary>Detalhes</summary>
                    ${c.como ? `<p>${esc(c.como)}</p>` : ''}
                    ${extra ? originais.map(o => `<p class="hoje-alerta-tecnico">${esc(o)}</p>`).join('') : ''}
                </details>` : ''}
            </li>`;
        }).join('');
    }

    // ---- Linha do tempo da agenda de hoje (ao vivo, do Amigo) ----
    let agendaCache = null;
    let agendaLidaEm = 0;
    const horaSP = (dt) => { const [h, m] = dt.toLocaleTimeString('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).split(':').map(Number); return h * 60 + m; };
    // O Amigo manda o horário de parede com "Z" (08:00 vem como 08:00:00Z), igual a
    // Agenda Completa lê com getUTCHours. Converter pra Brasília adiantava 3 horas.
    const horaAmigo = (iso) => { const d = new Date(iso); return isNaN(d) ? null : d.getUTCHours() * 60 + d.getUTCMinutes(); };
    const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
    function situacaoAtt(att, agoraMin, ini, fim) {
        if (att.canceled || att.status === 'canceled') return 'cancelou';
        if (att.missed || att.status === 'missed') return 'faltou';
        if (att.done || att.status === 'done') return 'feito';
        if (att.arrived || att.in_attendance || att.status === 'arrived' || att.status === 'in_attendance') return 'agora';
        if (ini <= agoraMin && agoraMin < fim) return 'agora';
        if (fim <= agoraMin) return 'passou';
        return att.confirmed_at || att.status === 'confirmed' ? 'confirmado' : 'aguardando';
    }
    const ROTULO_SIT = { cancelou: 'Cancelou', faltou: 'Faltou', feito: 'Atendido', agora: 'Em atendimento', passou: 'Horário passou', confirmado: 'Confirmado', aguardando: 'Não confirmou' };

    async function carregarAgendaHoje(forcar) {
        const bloco = $('hoje-agenda-bloco');
        if (!bloco) return;
        if (!forcar && agendaCache && Date.now() - agendaLidaEm < 5 * 60000) { renderAgendaHoje(); return; }
        try {
            const unidadeId = typeof getSelectedUnidadeId === 'function' ? getSelectedUnidadeId() : '';
            const res = await fetch(`/api/agenda${unidadeId ? `?unidade_id=${encodeURIComponent(unidadeId)}` : ''}`);
            if (!res.ok) throw new Error('agenda');
            const j = await res.json();
            agendaCache = Array.isArray(j.data) ? j.data : [];
            agendaLidaEm = Date.now();
        } catch (e) {
            if (!agendaCache) { $('hoje-agenda-trilho').innerHTML = '<p class="hoje-vazio">Não consegui ler a agenda agora.</p>'; $('hoje-agenda-proximo').innerHTML = ''; $('hoje-agenda-resumo').textContent = ''; return; }
        }
        renderAgendaHoje();
    }

    function renderAgendaHoje() {
        const lista = agendaCache || [];
        const agoraMin = horaSP(new Date());
        const itens = lista.filter(a => a && a.start_date && horaAmigo(a.start_date) != null).map(a => {
            const ini = horaAmigo(a.start_date);
            let fim = a.end_date ? horaAmigo(a.end_date) : ini + 30;
            if (fim <= ini) fim = ini + 30;
            return { a, ini, fim, sit: situacaoAtt(a, agoraMin, ini, fim) };
        }).sort((x, y) => x.ini - y.ini);
        const ativos = itens.filter(x => x.sit !== 'cancelou');
        const conta = (s) => itens.filter(x => x.sit === s).length;

        const partes = [`${ativos.length} no dia`];
        if (conta('feito')) partes.push(`${conta('feito')} atendido${conta('feito') > 1 ? 's' : ''}`);
        if (conta('faltou')) partes.push(`${conta('faltou')} falt${conta('faltou') > 1 ? 'aram' : 'ou'}`);
        if (conta('cancelou')) partes.push(`${conta('cancelou')} cancel${conta('cancelou') > 1 ? 'aram' : 'ou'}`);
        $('hoje-agenda-resumo').textContent = ativos.length ? partes.join(' · ') : '';

        if (!ativos.length) {
            $('hoje-agenda-proximo').innerHTML = '';
            $('hoje-agenda-trilho').innerHTML = '<p class="hoje-vazio">Nenhum atendimento na agenda de hoje.</p>';
            return;
        }

        // Próximo atendimento (ou quem está sendo atendido agora)
        const agora = ativos.filter(x => x.sit === 'agora');
        const prox = ativos.find(x => x.ini > agoraMin && ['confirmado', 'aguardando'].includes(x.sit));
        const nomeDe = (x) => (x.a.patient && x.a.patient.name) || 'Paciente';
        const profDe = (x) => (x.a.user && x.a.user.name) ? x.a.user.name.split(' ').slice(0, 2).join(' ') : '';
        const procDe = (x) => (x.a.agenda_event && x.a.agenda_event.name) || '';
        let proxHtml = '';
        if (prox) {
            const falta = prox.ini - agoraMin;
            const em = falta < 60 ? `em ${falta} min` : `em ${Math.floor(falta / 60)}h${falta % 60 ? String(falta % 60).padStart(2, '0') : ''}`;
            proxHtml += `<div class="hoje-prox"><span class="hoje-prox-rot">Próximo · ${em}</span><strong>${esc(hhmm(prox.ini))} · ${esc(nomeDe(prox))}</strong><small>${esc([procDe(prox), profDe(prox)].filter(Boolean).join(' · '))}${prox.sit === 'aguardando' ? ' · <em>não confirmou</em>' : ''}</small></div>`;
        } else {
            proxHtml += `<div class="hoje-prox"><span class="hoje-prox-rot">Próximo</span><strong>Sem mais atendimentos hoje</strong></div>`;
        }
        if (agora.length) proxHtml += `<div class="hoje-prox hoje-prox--agora"><span class="hoje-prox-rot"><i class="hoje-pulso"></i>Agora</span><strong>${agora.length} em atendimento</strong><small>${esc(agora.slice(0, 2).map(nomeDe).join(', '))}${agora.length > 2 ? '…' : ''}</small></div>`;
        const semConfirmar = ativos.filter(x => x.sit === 'aguardando').length;
        if (semConfirmar) proxHtml += `<div class="hoje-prox"><span class="hoje-prox-rot">Ainda não confirmaram</span><strong>${semConfirmar} atendimento${semConfirmar > 1 ? 's' : ''}</strong><small>depois de agora</small></div>`;
        $('hoje-agenda-proximo').innerHTML = proxHtml;

        // Trilho: do primeiro ao último horário (arredonda pra hora cheia), com faixas
        // pra horários que se sobrepõem (vários profissionais ao mesmo tempo).
        const ini0 = Math.floor(Math.min(...itens.map(x => x.ini)) / 60) * 60;
        const fim0 = Math.ceil(Math.max(...itens.map(x => x.fim)) / 60) * 60;
        const total = Math.max(60, fim0 - ini0);
        const pos = (m) => ((m - ini0) / total * 100).toFixed(3);
        const faixas = [];
        itens.forEach(x => {
            let f = faixas.findIndex(fimFaixa => fimFaixa <= x.ini);
            if (f < 0) { f = faixas.length; faixas.push(0); }
            faixas[f] = x.fim;
            x.faixa = f;
        });
        const nFaixas = Math.max(1, faixas.length);
        const horas = [];
        for (let h = ini0; h <= fim0; h += 60) horas.push(h);
        const passo = horas.length > 10 ? 2 : 1;
        const blocos = itens.map(x => {
            const tel = x.a.patient && (x.a.patient.contact_cellphone || x.a.patient.cellphone) || '';
            const dica = `${hhmm(x.ini)}–${hhmm(x.fim)} · ${nomeDe(x)}${procDe(x) ? ' · ' + procDe(x) : ''}${profDe(x) ? ' · ' + profDe(x) : ''} · ${ROTULO_SIT[x.sit]}`;
            return `<button type="button" class="hoje-ag-item is-${x.sit}${pos(x.ini) < 25 ? ' dica-esq' : pos(x.ini) > 70 ? ' dica-dir' : ''}" style="left:${pos(x.ini)}%;width:max(6px,calc(${pos(x.fim)}% - ${pos(x.ini)}% - 2px));top:calc(${x.faixa} * var(--ag-faixa))" data-dica="${esc(dica)}" aria-label="${esc(dica)}" data-nome="${esc(nomeDe(x))}" data-tel="${esc(String(tel).replace(/\D/g, ''))}"></button>`;
        }).join('');
        const agoraDentro = agoraMin >= ini0 && agoraMin <= fim0;
        $('hoje-agenda-trilho').innerHTML = `
            <div class="hoje-ag-pista" style="--ag-n:${nFaixas}">
                ${horas.map((h, i) => `<span class="hoje-ag-hora${i % passo ? ' is-menor' : ''}" style="left:${pos(h)}%"><b>${i % passo || (agoraDentro && Math.abs(h - agoraMin) < total / 24) ? '' : String(h / 60).padStart(2, '0') + 'h'}</b></span>`).join('')}
                ${blocos}
                ${agoraDentro ? `<span class="hoje-ag-agora" style="left:${pos(agoraMin)}%"><b>${hhmm(agoraMin)}</b></span>` : ''}
            </div>
            <div class="hoje-ag-legenda">
                <span><i class="is-feito"></i>Atendido</span><span><i class="is-agora"></i>Agora</span><span><i class="is-confirmado"></i>Confirmado</span><span><i class="is-aguardando"></i>Não confirmou</span><span><i class="is-faltou"></i>Faltou</span>
            </div>`;
    }

    document.addEventListener('click', (ev) => {
        const b = ev.target.closest && ev.target.closest('.hoje-ag-item');
        if (!b) return;
        if (b.dataset.tel && typeof selecionarPacienteTopbar === 'function') selecionarPacienteTopbar(b.dataset.nome, b.dataset.tel);
        else if (window.switchTab) switchTab('agenda');
    });
    setInterval(() => {
        const v = $('view-hoje');
        if (v && v.style.display !== 'none' && agendaCache) carregarAgendaHoje(false);
    }, 60000);

    // ---- "Quanto pagaram?" (16/12/2026) ----
    // Quem foi atendido no Amigo nos últimos 7 dias sem valor no Financeiro. O valor
    // vem preenchido com o preço de tabela quando só um preço casa; salvar lança no
    // Financeiro como pago (POST /api/pagamentos, já ligado ao atendimento).
    let valoresCache = null;
    let valoresLidoEm = 0;
    let valoresTodos = false;
    const FORMAS = [['pix', 'Pix'], ['cartao_credito', 'Crédito'], ['cartao_debito', 'Débito'], ['dinheiro', 'Dinheiro'], ['transferencia', 'Transferência'], ['outro', 'Outro']];
    const brlCampo = v => v == null ? '' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const lerBRL = s => { const t = String(s || '').replace(/[^\d,.-]/g, ''); if (!t) return NaN; return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); };
    const diaCurto = d => { const [a, m, dd] = String(d).split('-').map(Number); const dt = new Date(Date.UTC(a, m - 1, dd, 12)); return dt.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' }).replace('.', ''); };

    async function carregarValoresHoje(forcar) {
        if (!$('hoje-valores-bloco')) return;
        if (!forcar && valoresCache && Date.now() - valoresLidoEm < 5 * 60000) { renderValores(); return; }
        try {
            const res = await fetch('/api/hoje/valores');
            if (!res.ok) throw new Error('valores');
            valoresCache = await res.json();
            valoresLidoEm = Date.now();
        } catch (e) { if (!valoresCache) { $('hoje-valores-bloco').hidden = true; return; } }
        renderValores();
        pintarEstimado();
    }

    function renderValores() {
        const bloco = $('hoje-valores-bloco');
        const v = valoresCache;
        if (!v) return;
        const lista = v.pendentes || [];
        bloco.hidden = !lista.length;
        $('hoje-valores-cont').textContent = v.total_pendentes ? `${num(v.total_pendentes)} sem valor` : '';
        const mostrar = valoresTodos ? lista : lista.slice(0, 4);
        $('hoje-valores-lista').innerHTML = mostrar.map(p => `
            <div class="hoje-val" data-att="${esc(p.attendance_id)}">
                <div class="hoje-val-info">
                    <strong>${esc(p.paciente || 'Paciente')}</strong>
                    <small>${esc([p.procedimento, `${diaCurto(p.dia)} ${p.hora || ''}`.trim(), (p.profissional || '').split(' ').slice(0, 2).join(' ')].filter(Boolean).join(' · '))}</small>
                </div>
                <div class="hoje-val-form">
                    <label class="hoje-val-campo"><span>R$</span><input type="text" inputmode="decimal" value="${esc(brlCampo(p.preco_tabela))}" placeholder="${p.preco_a_partir != null ? 'a partir de ' + esc(brlCampo(p.preco_a_partir)) : '0,00'}" aria-label="Valor pago por ${esc(p.paciente)}"></label>
                    <select aria-label="Forma de pagamento">${FORMAS.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select>
                    <button type="button" class="hoje-val-salvar" title="Lançar no Financeiro como pago"><i class="fa-solid fa-check"></i><span>Salvar</span></button>
                    <button type="button" class="hoje-val-ignorar" title="Não cobrar ou já lançado em outro lugar">Não cobrar</button>
                </div>
            </div>`).join('') + (lista.length > 4 ? `<button type="button" class="hoje-val-todos">${valoresTodos ? 'Mostrar menos' : `Ver todos (${num(lista.length)}${v.total_pendentes > lista.length ? ' de ' + num(v.total_pendentes) : ''})`}</button>` : '');
    }

    function pintarEstimado() {
        const dl = $('hoje-relatorio');
        const v = valoresCache;
        if (!dl || !v || !v.mes || !v.mes.atendidos) return;
        dl.querySelectorAll('.hoje-linha--estimado').forEach(el => el.remove());
        const m = v.mes;
        const div = document.createElement('div');
        div.className = 'hoje-linha hoje-linha--estimado';
        div.title = `${m.atendidos} atendidos no Amigo este mês, pelo preço de tabela do CRM${m.sem_preco ? ` (${m.sem_preco} sem preço na tabela ficaram de fora)` : ''}. Valor lançado no Financeiro: ${m.com_valor} deles.`;
        div.innerHTML = `<dt>Estimado pela tabela · ${num(m.atendidos)} atendidos</dt><dd>${esc(Number(m.estimado).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }))}</dd>`;
        const recebido = [...dl.querySelectorAll('.hoje-linha dt')].find(dt => /Recebido no mês/.test(dt.textContent));
        if (recebido) recebido.parentElement.after(div); else dl.appendChild(div);
    }

    document.addEventListener('click', async (ev) => {
        const bloco = $('hoje-valores-bloco');
        if (!bloco || !bloco.contains(ev.target)) return;
        if (ev.target.closest('.hoje-val-todos')) { valoresTodos = !valoresTodos; renderValores(); return; }
        const linha = ev.target.closest('.hoje-val');
        if (!linha) return;
        const p = (valoresCache.pendentes || []).find(x => x.attendance_id === linha.dataset.att);
        if (!p) return;
        const salvar = ev.target.closest('.hoje-val-salvar');
        const ignorar = ev.target.closest('.hoje-val-ignorar');
        if (!salvar && !ignorar) return;
        const botoes = linha.querySelectorAll('button');
        let corpo, url;
        if (salvar) {
            const valor = lerBRL(linha.querySelector('input').value);
            if (!(valor > 0)) { linha.querySelector('input').focus(); linha.classList.add('is-erro'); return; }
            url = '/api/pagamentos';
            corpo = { attendance_id: p.attendance_id, lead_id: p.lead_id, paciente: p.paciente, descricao: [p.procedimento, p.unidade].filter(Boolean).join(' · '),
                valor_centavos: Math.round(valor * 100), forma_pagamento: linha.querySelector('select').value, status: 'pago', pago_em: p.dia };
        } else {
            url = '/api/hoje/valores/ignorar';
            corpo = { attendance_id: p.attendance_id };
        }
        botoes.forEach(b => { b.disabled = true; });
        try {
            const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(j.error || 'Não deu pra salvar agora.');
            linha.classList.add('is-feito');
            linha.querySelector('.hoje-val-form').innerHTML = salvar
                ? `<span class="hoje-val-ok"><i class="fa-solid fa-check"></i> ${esc(Number(corpo.valor_centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))} lançado</span>`
                : '<span class="hoje-val-ok">Fora da lista</span>';
            valoresCache.pendentes = valoresCache.pendentes.filter(x => x.attendance_id !== p.attendance_id);
            valoresCache.total_pendentes = Math.max(0, (valoresCache.total_pendentes || 1) - 1);
            if (salvar && valoresCache.mes) valoresCache.mes.com_valor++;
            setTimeout(renderValores, 1400);
        } catch (e) {
            botoes.forEach(b => { b.disabled = false; });
            if (typeof showToast === 'function') showToast(e.message, 'info');
        }
    });
    document.addEventListener('input', (ev) => { const l = ev.target.closest && ev.target.closest('.hoje-val.is-erro'); if (l) l.classList.remove('is-erro'); });

    function renderResumo(d) {
        const r = d.resumo;
        const ia = r && r.ia;
        const box = $('hoje-resumo');
        const lista = $('hoje-prioridades');
        lista.innerHTML = '';
        if ($('hoje-progresso')) $('hoje-progresso').hidden = true;

        if (d.antes_do_horario) {
            box.innerHTML = `<p class="hoje-vazio">O resumo do dia fica pronto às ${esc(d.hora_resumo)}. Os números ao lado já estão atualizados.</p>`;
            return;
        }
        if (d.gerando || !r) {
            box.innerHTML = '<p class="hoje-vazio">Preparando o resumo do dia…</p>';
            return;
        }
        if (!ia) {
            box.innerHTML = `<p class="hoje-vazio">Não consegui gerar o resumo com o Gemini agora${r.erro_ia ? ` (${esc(r.erro_ia)})` : ''}. Tente “Atualizar resumo” em alguns minutos.</p>`;
            return;
        }
        box.innerHTML = `<p>${esc(ia.resumo)}</p>`;
        renderPrioridades(d, (Array.isArray(ia.prioridades) ? ia.prioridades : []).slice(0, 4).map(String));
    }

    function renderLeads(d) {
        const l = d.leads || {};
        const noite = d.resumo && d.resumo.dados && d.resumo.dados.leads_noite;
        let html = linhaRazao('Novos hoje', num(l.novos_hoje), true)
            + linhaRazao('Chegaram ontem', num(l.novos_ontem))
            + linhaRazao('No funil', num(l.total));
        if (noite && noite.por_origem) {
            Object.entries(noite.por_origem).sort((a, b) => b[1] - a[1]).slice(0, 3)
                .forEach(([origem, n]) => { html += linhaRazao(`Desde ontem 18h · ${origem}`, num(n)); });
        }
        $('hoje-leads').innerHTML = html;
    }

    function renderRelatorio(d) {
        const dados = d.resumo && d.resumo.dados;
        const alertas = $('hoje-alertas');
        alertas.innerHTML = '';
        if (!dados) {
            $('hoje-relatorio').innerHTML = `<p class="hoje-vazio">${d.antes_do_horario ? 'Sai junto com o resumo, às ' + esc(d.hora_resumo) + '.' : 'Aguardando o resumo do dia.'}</p>`;
            return;
        }
        let html = '';
        if (dados.agenda_hoje != null) html += linhaRazao('Atendimentos na agenda hoje', num(dados.agenda_hoje), true);
        // conversas_esperando vem como { total, de_hoje, de_dias_anteriores } (antes era número).
        const ce = dados.conversas_esperando;
        if (ce != null) {
            const tot = typeof ce === 'object' ? ce.total : ce;
            const det = typeof ce === 'object' && ce.de_dias_anteriores ? ` <small class="hoje-sub">${num(ce.de_hoje)} de hoje · ${num(ce.de_dias_anteriores)} de antes</small>` : '';
            html += linhaRazao('Conversas esperando resposta', num(tot) + det);
        }
        if (dados.followups) html += linhaRazao('Follow-ups que saem hoje', num(dados.followups.hoje));
        if (dados.anuncios) {
            html += linhaRazao('Anúncios ontem · gasto', brl(dados.anuncios.gasto_ontem));
            html += linhaRazao('Anúncios ontem · custo por lead', brl(dados.anuncios.cpl_ontem));
            html += linhaRazao('Anúncios na semana · gasto', brl(dados.anuncios.gasto_semana));
        }
        // "Receita do mês" era só venda de lead de anúncio marcada como Ganho no Kanban
        // (ficava R$ 0,00). Agora: o recebido de verdade, do Financeiro, ao vivo.
        const fin = d.financeiro;
        if (fin && fin.recebido_mes != null) html += linhaRazao('Recebido no mês (Financeiro)', brl(fin.recebido_mes));
        if (dados.receita_mes) html += linhaRazao('Vendas de anúncio no mês (Kanban)', brl(dados.receita_mes));
        if (dados.conversao_semana_pct != null) html += linhaRazao('Leads de anúncio da semana que agendaram', `${num(dados.conversao_semana_pct)}%`);
        $('hoje-relatorio').innerHTML = html || '<p class="hoje-vazio">Sem números do relatório hoje.</p>';
        renderAlertas(dados.alertas || []);
        pintarEstimado();
    }

    function renderComemorativa(d) {
        const c = d.comemorativas || { hoje: null, proximas: [] };
        const ideia = d.resumo && d.resumo.ia && d.resumo.ia.comemorativa;
        let html = '';
        if (c.hoje) {
            html += `<p class="hoje-data-nome">${esc(c.hoje)}</p>`;
        } else {
            html += '<p class="hoje-vazio">Nenhuma data comemorativa hoje.</p>';
        }
        if (ideia) html += `<p class="hoje-texto">${esc(ideia)}</p>`;
        if (c.proximas && c.proximas.length) {
            html += '<dl class="hoje-razao hoje-razao--compacta">' + c.proximas.map(p => {
                const quando = diaUTC(p.dia).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'UTC' });
                return linhaRazao(p.nome, `${quando} · em ${p.em_dias} ${p.em_dias === 1 ? 'dia' : 'dias'}`);
            }).join('') + '</dl>';
        }
        $('hoje-comemorativa').innerHTML = html;
    }

    function renderConteudo(d) {
        const c = d.resumo && d.resumo.ia && d.resumo.ia.conteudo;
        if (!c || !c.ideia) {
            $('hoje-conteudo').innerHTML = `<p class="hoje-vazio">${d.antes_do_horario ? 'A sugestão de conteúdo sai junto com o resumo.' : 'Sem sugestão de conteúdo por enquanto.'}</p>`;
            return;
        }
        $('hoje-conteudo').innerHTML = `
            <p class="hoje-conteudo-tema"><span class="hoje-formato">${esc(c.formato || 'Post')}</span>${esc(c.tema || '')}</p>
            <p class="hoje-texto">${esc(c.ideia)}</p>
            ${c.legenda ? `<blockquote class="hoje-legenda" id="hoje-legenda">${esc(c.legenda)}</blockquote>
            <button type="button" class="hoje-btn-texto" onclick="copiarLegendaHoje(this)"><i class="fa-regular fa-copy"></i> Copiar legenda</button>` : ''}`;
    }

    function render(d) {
        ultimo = d;
        renderCabeca(d);
        renderResumo(d);
        renderLeads(d);
        renderRelatorio(d);
        renderComemorativa(d);
        renderConteudo(d);
        carregarAgendaHoje(false);
        carregarValoresHoje(false);
    }

    async function carregarHoje() {
        clearTimeout(timerEspera);
        try {
            const res = await fetch('/api/hoje');
            if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Erro ao carregar o dia.');
            const d = await res.json();
            render(d);
            // Outro aparelho está gerando o resumo agora: confere de novo em alguns segundos.
            if (d.gerando && tentativasEspera < 8) {
                tentativasEspera++;
                timerEspera = setTimeout(carregarHoje, 8000);
            } else {
                tentativasEspera = 0;
            }
        } catch (e) {
            $('hoje-resumo').innerHTML = `<p class="hoje-vazio">${esc(e.message)}</p>`;
        }
    }

    async function atualizarResumoHoje() {
        const btn = $('hoje-atualizar');
        btn.disabled = true;
        $('hoje-meta').textContent = 'Gerando o resumo…';
        try {
            const res = await fetch('/api/hoje/gerar', { method: 'POST' });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) {
                if (typeof showToast === 'function') showToast(json.error || 'Não deu pra atualizar agora.', 'info');
            }
            await carregarHoje();
        } finally {
            btn.disabled = false;
        }
    }

    async function copiarLegendaHoje(btn) {
        const texto = ($('hoje-legenda') || {}).textContent || '';
        try {
            await navigator.clipboard.writeText(texto);
            const original = btn.innerHTML;
            btn.innerHTML = '<i class="fa-solid fa-check"></i> Copiada';
            setTimeout(() => { btn.innerHTML = original; }, 1600);
        } catch (e) {
            if (typeof showToast === 'function') showToast('Não consegui copiar. Selecione o texto e copie.', 'info');
        }
    }

    window.carregarHoje = carregarHoje;
    setInterval(() => {
        const el = $('hoje-dia-semana');
        if (el && ultimo && el.textContent !== saudacao()) el.textContent = saudacao();
    }, 60000);
    window.atualizarResumoHoje = atualizarResumoHoje;
    window.copiarLegendaHoje = copiarLegendaHoje;
})();
