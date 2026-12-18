// NOTAS DO LEAD EM CARTÕES (18/12/2026). As notas continuam num texto só
// (leads.notas), porque o servidor também escreve lá (avisos do tipo
// "🤖 ...", "✅ Atendimento encerrado por ..."). Este módulo lê esse texto como
// uma lista de cartões e escreve de volta sem perder nada:
//   - nota da equipe: linha "🗒️ Ana · 18/12/2026 14:02 ★" e o texto embaixo;
//   - aviso do sistema: uma linha que começa com 🤖 📝 🗑️ ✅ 🚫 🎯 💰 ⚠️ 🗓️;
//   - texto antigo, sem cabeçalho: cada parágrafo vira um cartão;
//   - bloco "[Lead de Anúncio Meta]" (até a linha "Link:"): fica à parte.
// Funções puras testadas em test/notas-lead.test.mjs.
(function (raiz) {
    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    const CABECALHO = /^🗒️? (.+?) · (\d{2}\/\d{2}\/\d{4})(?: (\d{2}:\d{2}))?( ★)?\s*$/u;
    const LINHA_SISTEMA = /^\s*(🤖|📝|🗑️?|✅|🚫|🎯|💰|⚠️?|🗓️?)/u;

    function separarAnuncio(texto) {
        const t = String(texto || '').replace(/\r\n/g, '\n');
        const ini = t.indexOf('[Lead de Anúncio Meta]');
        if (ini < 0) return { anuncio: '', resto: t };
        const depois = t.slice(ini);
        const link = depois.match(/\nLink:[^\n]*/);
        let fim;
        if (link) fim = ini + link.index + link[0].length;
        else { const dupla = depois.indexOf('\n\n'); fim = dupla < 0 ? t.length : ini + dupla; }
        return { anuncio: t.slice(ini, fim).trim(), resto: (t.slice(0, ini) + '\n' + t.slice(fim)).replace(/^\s+|\s+$/g, '') };
    }

    function dataDoTexto(texto) {
        const m = String(texto).match(/(\d{2}\/\d{2}\/\d{4})(?:,? (\d{2}:\d{2}))?/);
        return m ? { data: m[1], hora: m[2] || '' } : { data: '', hora: '' };
    }

    function lerNotas(texto) {
        const { anuncio, resto } = separarAnuncio(texto);
        const notas = [];
        let atual = null;
        const fechar = () => {
            if (atual) {
                atual.texto = atual.linhas.join('\n').trim();
                delete atual.linhas;
                if (atual.texto || atual.cabecalho) notas.push(atual);
            }
            atual = null;
        };
        for (const linha of resto.split('\n')) {
            const cab = linha.match(CABECALHO);
            if (cab) {
                fechar();
                atual = { tipo: 'equipe', cabecalho: true, autor: cab[1].trim(), data: cab[2], hora: cab[3] || '', fixada: !!cab[4], linhas: [] };
                continue;
            }
            if (LINHA_SISTEMA.test(linha)) {
                fechar();
                const d = dataDoTexto(linha);
                notas.push({ tipo: 'sistema', cabecalho: false, autor: '', data: d.data, hora: d.hora, fixada: false, texto: linha.trim() });
                continue;
            }
            if (!linha.trim()) {
                if (atual && atual.cabecalho) atual.linhas.push('');
                else fechar();
                continue;
            }
            if (!atual) atual = { tipo: 'equipe', cabecalho: false, autor: '', data: '', hora: '', fixada: false, linhas: [] };
            atual.linhas.push(linha);
        }
        fechar();
        notas.forEach((n, i) => { n.idx = i; });
        return { anuncio, notas };
    }

    function escreverNotas(anuncio, notas) {
        const partes = [];
        if (anuncio) partes.push(anuncio);
        for (const n of notas || []) {
            const texto = String(n.texto || '').replace(/\r\n/g, '\n').trim();
            if (n.tipo === 'sistema') { if (texto) partes.push(texto); continue; }
            if (!n.cabecalho) { if (texto) partes.push(texto); continue; }
            const autor = String(n.autor || 'Equipe').replace(/[·\n]/g, ' ').trim() || 'Equipe';
            partes.push(`🗒️ ${autor} · ${n.data}${n.hora ? ' ' + n.hora : ''}${n.fixada ? ' ★' : ''}${texto ? '\n' + texto : ''}`);
        }
        return partes.join('\n\n');
    }

    // Agora, no fuso de Brasília: { data: "18/12/2026", hora: "14:02" }.
    function agoraBr(d) {
        const x = d || new Date();
        return {
            data: x.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' }),
            hora: x.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })
        };
    }

    // Fixadas primeiro; depois as mais novas em cima (a ordem do texto é a cronológica).
    function ordemDeExibicao(notas) {
        return [...notas].sort((a, b) => (b.fixada - a.fixada) || (b.idx - a.idx));
    }

    const CORES = 5;
    const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
    function dataCurta(data) {
        const m = String(data || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        return m ? `${Number(m[1])} ${MESES[Number(m[2]) - 1]} ${m[3]}` : '';
    }

    function cartaoHTML(n, leadId, editavel) {
        const sistema = n.tipo === 'sistema';
        const cor = sistema ? 'sistema' : String(n.idx % CORES);
        const rodape = [dataCurta(n.data), n.autor ? esc(n.autor) : ''].filter(Boolean).join(' · ');
        const acao = (fn) => `${fn}('${esc(leadId)}', ${n.idx})`;
        return `<article class="nl-card nl-cor-${cor}${n.fixada ? ' is-fixada' : ''}" data-idx="${n.idx}">
            ${editavel && !sistema ? `<button type="button" class="nl-estrela" onclick="${acao('notaLeadFixar')}" title="${n.fixada ? 'Desafixar' : 'Fixar no topo'}" aria-pressed="${n.fixada}"><i class="fa-${n.fixada ? 'solid' : 'regular'} fa-star"></i></button>` : ''}
            <p class="nl-texto">${esc(n.texto)}</p>
            <footer class="nl-rodape">
                <span class="nl-data">${rodape || (sistema ? 'Aviso do sistema' : '')}</span>
                ${editavel && !sistema ? `<button type="button" class="nl-editar" onclick="${acao('notaLeadEditar')}" title="Editar nota"><i class="fa-solid fa-pen"></i></button>` : ''}
                ${editavel && sistema ? `<button type="button" class="nl-editar nl-editar--leve" onclick="${acao('notaLeadApagar')}" title="Apagar aviso"><i class="fa-solid fa-xmark"></i></button>` : ''}
            </footer>
        </article>`;
    }

    function notasLeadHTML(lead, opcoes = {}) {
        const editavel = opcoes.editavel !== false;
        const { notas } = lerNotas(lead && lead.notas);
        const lista = ordemDeExibicao(notas);
        const novo = editavel ? `<button type="button" class="nl-card nl-novo" onclick="notaLeadNova('${esc(lead.id)}')" title="Nova nota">
                <span class="nl-novo__mais"><i class="fa-solid fa-plus"></i></span><span>Nova nota</span>
            </button>` : '';
        if (!lista.length && !editavel) return '';
        return `<div class="nl-grade${editavel ? '' : ' nl-grade--leitura'}" data-lead="${esc(lead.id)}">${novo}${lista.map(n => cartaoHTML(n, lead.id, editavel)).join('')}</div>`;
    }

    // === AÇÕES (painel do chat) ===
    // Enquanto alguém escreve uma nota, a atualização automática não redesenha o painel.
    function marcarEdicao(v) {
        try { if (typeof leadPanelNotesDirty !== 'undefined') leadPanelNotesDirty = v; } catch (e) {}
    }
    function acharLead(leadId) {
        return (typeof leads !== 'undefined' && Array.isArray(leads)) ? leads.find(l => String(l.id) === String(leadId)) : null;
    }
    function meuNome() {
        const u = (typeof loggedUser !== 'undefined' && loggedUser) || null;
        if (!u) return 'Equipe';
        const n = typeof raiz.resolveDisplayName === 'function' ? raiz.resolveDisplayName(u.username) : '';
        return u.display_name || n || u.username;
    }
    async function salvar(lead, textoNovo) {
        const antes = lead.notas;
        lead.notas = textoNovo;
        try {
            const r = await fetch(`/api/leads/${lead.id}`, {
                method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notas: textoNovo })
            });
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return true;
        } catch (e) {
            lead.notas = antes;
            if (typeof raiz.showToast === 'function') raiz.showToast('Não foi possível salvar a nota. Tente de novo.', 'danger');
            return false;
        } finally {
            redesenhar(lead);
        }
    }
    function redesenhar(lead) {
        marcarEdicao(false);
        document.querySelectorAll(`.nl-grade[data-lead="${CSS.escape(String(lead.id))}"]`).forEach(g => {
            g.outerHTML = notasLeadHTML(lead, { editavel: !g.classList.contains('nl-grade--leitura') });
        });
    }
    function abrirEditor(grade, cartao, textoInicial, aoSalvar, aoApagar) {
        marcarEdicao(true);
        const ed = document.createElement('div');
        ed.className = 'nl-card nl-editor ' + ((cartao && [...cartao.classList].find(c => c.startsWith('nl-cor-'))) || 'nl-cor-0');
        ed.innerHTML = `<textarea class="nl-editor__campo" rows="4" placeholder="Escreva a nota... (Ctrl + Enter salva)" lang="pt-BR"></textarea>
            <footer class="nl-rodape">
                ${aoApagar ? '<button type="button" class="nl-btn nl-btn--apagar" data-acao="apagar" title="Apagar nota"><i class="fa-regular fa-trash-can"></i></button>' : '<span></span>'}
                <span class="nl-editor__botoes">
                    <button type="button" class="nl-btn" data-acao="cancelar">Cancelar</button>
                    <button type="button" class="nl-btn nl-btn--salvar" data-acao="salvar">Salvar</button>
                </span>
            </footer>`;
        const campo = ed.querySelector('textarea');
        campo.value = textoInicial || '';
        const fechar = () => { marcarEdicao(false); ed.remove(); if (cartao) cartao.hidden = false; };
        const ok = () => { const t = campo.value.trim(); if (!t && !aoApagar) return fechar(); aoSalvar(t); };
        ed.addEventListener('click', (e) => {
            const a = e.target.closest('[data-acao]')?.dataset.acao;
            if (a === 'cancelar') fechar();
            else if (a === 'salvar') ok();
            else if (a === 'apagar') aoApagar();
        });
        campo.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ok(); }
            else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar(); }
        });
        if (cartao) { cartao.hidden = true; cartao.after(ed); }
        else grade.querySelector('.nl-novo').after(ed);
        campo.focus();
        campo.setSelectionRange(campo.value.length, campo.value.length);
    }
    function notaLeadNova(leadId) {
        const lead = acharLead(leadId);
        const grade = document.querySelector(`.nl-grade[data-lead="${CSS.escape(String(leadId))}"]`);
        if (!lead || !grade || grade.querySelector('.nl-editor')) return;
        abrirEditor(grade, null, '', (texto) => {
            const { anuncio, notas } = lerNotas(lead.notas);
            const agora = agoraBr();
            notas.push({ tipo: 'equipe', cabecalho: true, autor: meuNome(), data: agora.data, hora: agora.hora, fixada: false, texto });
            salvar(lead, escreverNotas(anuncio, notas));
        });
    }
    function notaLeadEditar(leadId, idx) {
        const lead = acharLead(leadId);
        const grade = document.querySelector(`.nl-grade[data-lead="${CSS.escape(String(leadId))}"]`);
        if (!lead || !grade || grade.querySelector('.nl-editor')) return;
        const cartao = grade.querySelector(`.nl-card[data-idx="${idx}"]`);
        const { notas } = lerNotas(lead.notas);
        const n = notas[idx];
        if (!n) return;
        abrirEditor(grade, cartao, n.texto, (texto) => {
            const atual = lerNotas(lead.notas);
            const alvo = atual.notas[idx];
            if (!alvo) return;
            if (!texto) atual.notas.splice(idx, 1);
            else {
                alvo.texto = texto;
                // Nota antiga sem cabeçalho ganha um ao ser editada (quem editou e quando).
                if (!alvo.cabecalho) { const a = agoraBr(); Object.assign(alvo, { cabecalho: true, autor: meuNome(), data: a.data, hora: a.hora }); }
            }
            salvar(lead, escreverNotas(atual.anuncio, atual.notas));
        }, () => notaLeadApagar(leadId, idx));
    }
    function notaLeadApagar(leadId, idx) {
        const lead = acharLead(leadId);
        if (!lead) return;
        const atual = lerNotas(lead.notas);
        if (!atual.notas[idx]) return;
        atual.notas.splice(idx, 1);
        salvar(lead, escreverNotas(atual.anuncio, atual.notas));
    }
    function notaLeadFixar(leadId, idx) {
        const lead = acharLead(leadId);
        if (!lead) return;
        const atual = lerNotas(lead.notas);
        const alvo = atual.notas[idx];
        if (!alvo || alvo.tipo === 'sistema') return;
        alvo.fixada = !alvo.fixada;
        if (!alvo.cabecalho) { const a = agoraBr(); Object.assign(alvo, { cabecalho: true, autor: alvo.autor || meuNome(), data: a.data, hora: a.hora }); }
        salvar(lead, escreverNotas(atual.anuncio, atual.notas));
    }

    Object.assign(raiz, {
        separarAnuncio, lerNotas, escreverNotas, agoraBr, ordemDeExibicao, dataCurta, notasLeadHTML,
        notaLeadNova, notaLeadEditar, notaLeadApagar, notaLeadFixar,
    });
})(typeof window !== 'undefined' ? window : globalThis);
