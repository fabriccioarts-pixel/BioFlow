// Aba "Suplementos": vitrine com busca em cima da tabela de preços. A lógica da busca está em
// suplementos-busca.js. A ficha (para que serve, composição...) é preenchida pelo administrador.
import { ASSUNTOS, assuntoPrincipal, buscar, faixas, iconeDoItem, nomeVitrine, norm, prepararItem, sugerir, termosDaBusca, textoDaLista, totalDaLista } from './suplementos-busca.js?v=3';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const reais = (v) => (typeof v === 'number' ? v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '');
const rotulo = (id) => ASSUNTOS.find(a => a.id === id)?.rotulo || '';
const ehAdmin = () => typeof loggedUser !== 'undefined' && !!loggedUser && (loggedUser.role === 'admin' || loggedUser.username === 'admin');
const aviso = (msg, tipo = 'success') => { if (typeof showToast === 'function') showToast(msg, tipo, tipo === 'success' ? 3000 : 6000); };
const FICHA = [['indicacao', 'Para que serve'], ['composicao', 'Composição'], ['uso', 'Como usar'], ['cuidados', 'Cuidados']];

// conferindo: '' | 'fotos' | 'fichas'
let fotos = {}, sugestoes = {}, fotoAberta = '', conferindo = '';
// aberto: produto no painel. painelLista: o painel mostra a lista do paciente. ordem: nomes que as setas percorrem.
let painelLista = false, ordem = [], dica = [], dicaSel = -1;
// assunto 'todos' mostra a tabela inteira.
let itens = [], assunto = '', aberto = '', editando = '', carregado = false, erro = '', iniciado = false;

// Destaca as palavras buscadas sem mexer nos acentos do texto original.
function destacar(texto, termos) {
    return String(texto || '').split(/([^\p{L}\p{N}]+)/u).map((p, i) => {
        const n = i % 2 ? '' : norm(p);
        return n && termos.some(t => n === t || (t.length >= 3 && n.startsWith(t))) ? `<mark>${esc(p)}</mark>` : esc(p);
    }).join('');
}

const fotoDe = (i) => fotos[norm(i.nome)];
const urlFoto = (f) => `/api/suplementos/foto/${encodeURIComponent(f.chave)}?v=${encodeURIComponent(f.versao)}`;
const dominio = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };

function blocoFoto(i) {
    const f = fotoDe(i);
    const sugerida = f && f.status === 'sugerida';
    return `${f && conferindo ? `<img class="sup-foto" src="${urlFoto(f)}" alt="Foto de ${esc(i.nome)}" width="180" height="180">` : ''}
        ${sugerida ? `<div class="sup-conferir"><p>Foto sugerida${dominio(f.fonte) ? `, do site ${esc(dominio(f.fonte))}` : ''}. É este o produto que a clínica vende? A equipe só vê depois que você aprovar.</p>
            <div class="sup-acoes"><button type="button" class="sup-salvar" data-acao="aprovar-foto">Aprovar foto</button><button type="button" data-acao="tirar-foto">Não é este</button></div></div>` : ''}
        ${fotoAberta === i.nome ? `<div class="sup-enviar"><p>Copie uma imagem e cole aqui com Ctrl+V, ou escolha um arquivo.</p>
            <div class="sup-acoes"><label class="sup-arquivo">Escolher arquivo<input type="file" accept="image/*"></label>
            ${f && !sugerida ? '<button type="button" data-acao="tirar-foto">Tirar a foto atual</button>' : ''}<button type="button" data-acao="fechar-foto">Cancelar</button></div></div>` : ''}`;
}

const sugestaoDe = (i) => sugestoes[norm(i.nome)];
const listaFicha = (f) => `<dl>${FICHA.filter(([c]) => f[c]).map(([c, r]) => `<dt>${r}</dt><dd>${esc(f[c])}</dd>`).join('')}</dl>`;

function blocoSugestao(i) {
    const s = sugestaoDe(i);
    if (!s) return '';
    return `<div class="sup-sugestao"><p class="sup-nota">Ficha sugerida${dominio(s.fonte) ? ` com informações do site ${esc(dominio(s.fonte))}` : ''}. Confira com o Dr. Julimar e com o rótulo. A equipe só vê depois que você aprovar.</p>
        ${listaFicha(s)}
        <div class="sup-acoes"><button type="button" class="sup-salvar" data-acao="aprovar-ficha">Aprovar ficha</button><button type="button" data-acao="editar">Corrigir antes</button>
        <button type="button" data-acao="descartar-ficha">Descartar</button>${/^https:/.test(s.fonte || '') ? `<a href="${esc(s.fonte)}" target="_blank" rel="noopener noreferrer">Ver no site</a>` : ''}</div></div>`;
}

function corpo(i) {
    const f = i.ficha || {}, linhas = FICHA.filter(([c]) => f[c]);
    if (editando === i.nome) return formulario(i, f);
    return `<div class="sup-corpo">
        ${blocoFoto(i)}
        ${blocoSugestao(i)}${linhas.length ? listaFicha(f)
        : sugestaoDe(i) ? ''
        : `<p class="sup-nota">A ficha deste produto ainda não foi preenchida.${i.assuntos.length && !f.assuntos ? ' Os assuntos acima foram sugeridos só pelo nome dele.' : ''}${ehAdmin() ? '' : ' Peça a um administrador.'}</p>`}
        <div class="sup-acoes">
            ${ehAdmin() && !sugestaoDe(i) ? `<button type="button" data-acao="editar">${linhas.length ? 'Editar ficha' : 'Preencher ficha'}</button>` : ''}
            ${ehAdmin() && fotoAberta !== i.nome ? `<button type="button" data-acao="abrir-foto">${fotoDe(i) ? 'Trocar foto' : 'Adicionar foto'}</button>` : ''}
            <button type="button" data-acao="copiar">Copiar nome e valor</button>
            <a href="https://www.google.com/search?q=${encodeURIComponent(`${i.nome} suplemento`)}" target="_blank" rel="noopener noreferrer">Pesquisar na internet</a>
        </div></div>`;
}

function formulario(i, f) {
    const s = sugestaoDe(i);
    if (s) f = { ...f, ...Object.fromEntries(['indicacao', 'composicao', 'uso', 'cuidados', 'palavras'].map(c => [c, s[c] || f[c]])) };
    const marcados = s?.assuntos ? s.assuntos.split(',') : i.assuntos;
    const area = (c, r, dica = '') => `<label>${r}${dica ? ` <small>${dica}</small>` : ''}<textarea name="${c}" rows="2">${esc(f[c])}</textarea></label>`;
    return `<form class="sup-corpo sup-form">
        ${area('indicacao', 'Para que serve')}${area('composicao', 'Composição')}${area('uso', 'Como usar')}${area('cuidados', 'Cuidados', '(quem não deve usar)')}
        <label>Outras palavras de busca <small>(apelidos, sintomas)</small><input type="text" name="palavras" maxlength="300" value="${esc(f.palavras)}"></label>
        <fieldset><legend>Assuntos</legend>${ASSUNTOS.map(a => `<label><input type="checkbox" name="assuntos" value="${a.id}"${marcados.includes(a.id) ? ' checked' : ''}> ${esc(a.rotulo)}</label>`).join('')}</fieldset>
        <div class="sup-acoes"><button type="submit" class="sup-salvar">Salvar ficha</button><button type="button" data-acao="cancelar">Cancelar</button>
        <button type="button" data-acao="tirar">Não é suplemento: tirar da lista</button></div></form>`;
}

// Foto, ou ícone do assunto quando ainda não há foto.
function palco(i, preguicosa = true) {
    const f = fotoDe(i), a = assuntoPrincipal(i);
    return `<span class="sup-palco${f ? '' : ' sup-sem-foto'}" data-tom="${a}">${f ? `<img src="${urlFoto(f)}" alt=""${preguicosa ? ' loading="lazy"' : ''} decoding="async">` : `<i class="fa-solid ${iconeDoItem(i)}" aria-hidden="true"></i>`}</span>`;
}

// Quando a busca bateu no texto da ficha, mostra o pedaço que bateu.
function trechoAchado(i, termos) {
    if (!termos.length || termos.every(t => i._p.some(p => p.startsWith(t)))) return '';
    for (const c of ['indicacao', 'composicao', 'cuidados', 'uso']) {
        const palavras = (i.ficha?.[c] || '').split(' ');
        const k = palavras.findIndex(p => norm(p).split(' ').some(n => termos.some(t => t.length >= 3 && n.startsWith(t))));
        if (k >= 0) return `${k > 3 ? '…' : ''}${palavras.slice(Math.max(0, k - 3), k + 8).join(' ')}${k + 8 < palavras.length ? '…' : ''}`;
    }
    return '';
}

function htmlCartao(i, termos) {
    const n = nomeVitrine(i.nome), qtd = cesta[i.nome] || 0;
    const sub = trechoAchado(i, termos) || n.detalhe || [i.marca, ...i.assuntos.map(rotulo)].filter(Boolean).join(' · ');
    return `<button type="button" class="sup-cartao" data-acao="abrir" title="${esc(i.nome)}"${aberto === i.nome ? ' aria-current="true"' : ''}>
            ${palco(i)}<span class="sup-nome">${destacar(n.titulo, termos)}</span>
            <span class="sup-sub">${destacar(sub, termos)}</span><span class="sup-valor">${reais(i.valor) || 'Valor a consultar'}</span></button>
        <button type="button" class="sup-mais${qtd ? ' sup-tem' : ''}" data-acao="somar" aria-label="Colocar ${esc(n.titulo)} na lista do paciente${qtd ? `, já tem ${qtd}` : ''}">${qtd || '<i class="fa-solid fa-plus" aria-hidden="true"></i>'}</button>`;
}

// Reaproveita o cartão que não mudou, para a foto não piscar a cada letra digitada.
const cartoes = new Map();
function cartao(i, termos) {
    const html = htmlCartao(i, termos), c = cartoes.get(i.nome);
    if (c && c.html === html) return c.el;
    const el = c?.el || document.createElement('article');
    el.className = 'sup-card'; el.dataset.nome = i.nome; el.innerHTML = html;
    cartoes.set(i.nome, { html, el });
    return el;
}
const cartaoNaTela = (nome) => { const el = cartoes.get(nome)?.el; return el?.isConnected ? el : null; };

const CURVA = { duration: 180, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
const semMovimento = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// Quem continua na tela desliza para o lugar novo; quem chega aparece.
function animar(mudar) {
    if (semMovimento()) return mudar();
    const naTela = (r) => r.width && r.bottom > 0 && r.top < innerHeight, antes = new Map(), fazer = [];
    for (const c of document.querySelectorAll('.sup-card')) { const r = c.getBoundingClientRect(); if (naTela(r)) antes.set(c.dataset.nome, r); }
    mudar();
    for (const c of document.querySelectorAll('.sup-card')) {
        const r = c.getBoundingClientRect(), a = antes.get(c.dataset.nome);
        if (!naTela(r)) continue;
        if (!a) fazer.push([c, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }]]);
        else if (Math.abs(a.left - r.left) > 1 || Math.abs(a.top - r.top) > 1) fazer.push([c, [{ transform: `translate(${a.left - r.left}px, ${a.top - r.top}px)` }, { transform: 'none' }]]);
    }
    for (const [c, quadros] of fazer) c.animate(quadros, CURVA);
}

const pendentes = (lista, qual) => lista.filter(i => (qual === 'fotos' ? fotoDe(i)?.status === 'sugerida' : sugestaoDe(i)));

function desenhar() {
    animar(() => { $('sup').classList.toggle('sup-com-painel', !!aberto || painelLista); desenharTela(); });
    desenharPainel();
    desenharCesta();
}

function desenharTela() {
    const q = $('sup-q').value.trim(), termos = termosDaBusca(q), ativo = !!(q || assunto || conferindo), alvo = $('sup-lista'), chips = $('sup-assuntos');
    const lista = itens.filter(i => i.suplemento), rolagem = chips.scrollLeft;
    $('sup').classList.toggle('sup-buscando', ativo);
    $('sup').classList.toggle('sup-conferindo', !!conferindo);
    $('sup-limpar').hidden = !q;
    const chip = (id, icone, nome, n) => (n ? `<button type="button" data-assunto="${id}" aria-pressed="${assunto === id}"><i class="fa-solid ${icone}" aria-hidden="true"></i>${esc(nome)}<span>${n}</span></button>` : '');
    chips.innerHTML = ASSUNTOS.map(a => chip(a.id, a.icone, a.rotulo, lista.filter(i => i.assuntos.includes(a.id)).length)).join('') + chip('todos', 'fa-table-cells', 'Todos', lista.length);
    chips.scrollLeft = rolagem;
    if (erro) { $('sup-resumo').textContent = erro; alvo.innerHTML = '<div class="sup-acoes sup-centro"><button type="button" data-acao="recarregar">Tentar de novo</button></div>'; return; }
    if (!carregado) { $('sup-resumo').textContent = 'Carregando os suplementos…'; return; }
    if (conferindo) return desenharConferencia(alvo, pendentes(lista, conferindo));
    if (!ativo) return desenharVitrine(alvo, lista);
    const r = buscar(lista, q, assunto === 'todos' ? '' : assunto), em = assunto && assunto !== 'todos' ? ` em ${rotulo(assunto)}` : '';
    const fora = q && !assunto && ehAdmin() ? buscar(itens.filter(i => !i.suplemento), q).slice(0, 8) : [];
    $('sup-resumo').textContent = r.length ? `${r.length} ${r.length === 1 ? 'produto' : 'produtos'}${em}`
        : `Nada encontrado${q ? ` para "${q}"` : ''}${em}. Tente o ingrediente ou o que a pessoa sente, como "sono" ou "intestino".`;
    const grade = document.createElement('div');
    grade.className = 'sup-grade';
    grade.append(...r.map(i => cartao(i, termos)));
    alvo.replaceChildren(grade);
    if (fora.length) alvo.insertAdjacentHTML('beforeend', `<section class="sup-fora"><h3>Outros itens da tabela de procedimentos</h3>
        <ul>${fora.map(i => `<li data-nome="${esc(i.nome)}"><span>${esc(i.nome)}</span><span class="sup-acoes"><button type="button" data-acao="incluir">É suplemento</button></span></li>`).join('')}</ul></section>`);
}

function desenharConferencia(alvo, r) {
    $('sup-resumo').textContent = r.length ? `${r.length} ${r.length === 1 ? conferindo.slice(0, -1) : conferindo} para conferir` : `Todas as ${conferindo} foram conferidas.`;
    alvo.innerHTML = r.map(i => `<article class="sup-item ${conferindo === 'fotos' ? 'sup-revisar' : ''}" data-nome="${esc(i.nome)}"><h3>${esc(i.nome)}</h3>${conferindo === 'fotos' ? blocoFoto(i) : editando === i.nome ? formulario(i, i.ficha || {}) : blocoSugestao(i)}</article>`).join('')
        + '<div class="sup-acoes sup-voltar"><button type="button" data-acao="voltar">Voltar para a vitrine</button></div>';
}

function desenharVitrine(alvo, lista) {
    $('sup-resumo').textContent = '';
    const botao = (qual, um, varios) => { const n = ehAdmin() ? pendentes(lista, qual).length : 0; return n ? `<button type="button" data-acao="conferir-${qual}">Conferir ${n} ${n === 1 ? um : varios}</button>` : ''; };
    const avisos = document.createElement('div');
    avisos.className = 'sup-acoes sup-centro';
    avisos.innerHTML = botao('fotos', 'foto sugerida', 'fotos sugeridas') + botao('fichas', 'ficha sugerida', 'fichas sugeridas');
    const rolagens = new Map([...alvo.querySelectorAll('.sup-fila')].map(f => [f.dataset.faixa, f.scrollLeft]));
    const secoes = faixas(lista, fotoDe).map(f => {
        const s = document.createElement('section');
        s.className = 'sup-faixa';
        s.innerHTML = `<div class="sup-faixa-topo"><h3>${esc(f.rotulo)}</h3><button type="button" data-assunto="${f.id}" aria-label="Ver ${f.total} de ${esc(f.rotulo)}">Ver todos (${f.total})</button></div><div class="sup-fila" data-faixa="${f.id}"></div>`;
        s.lastChild.append(...f.itens.map(i => cartao(i, [])));
        return s;
    });
    alvo.replaceChildren(...(avisos.innerHTML ? [avisos] : []), ...secoes);
    for (const f of alvo.querySelectorAll('.sup-fila')) f.scrollLeft = rolagens.get(f.dataset.faixa) || 0;
}

// ---------- painel lateral (produto ou lista do paciente)
const FECHAR = '<button type="button" class="sup-fechar" data-acao="fechar" aria-label="Fechar"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>';
const quantidade = (i, qtd) => `<span class="sup-passos"><button type="button" data-acao="tirar-um" aria-label="Tirar um ${esc(nomeVitrine(i.nome).titulo)}"><i class="fa-solid fa-minus" aria-hidden="true"></i></button><b>${qtd}</b><button type="button" data-acao="somar" aria-label="Mais um ${esc(nomeVitrine(i.nome).titulo)}"><i class="fa-solid fa-plus" aria-hidden="true"></i></button></span>`;

function desenharPainel() {
    const p = $('sup-painel'), i = !painelLista && aberto ? itens.find(x => x.nome === aberto) : null, visivel = !!(i || painelLista);
    // Não redesenha por cima da ficha que está sendo digitada.
    if (i && editando === i.nome && p.dataset.nome === i.nome && p.querySelector('.sup-form')) return;
    const abrindo = visivel && p.hidden, rolagem = p.dataset.nome === (i ? i.nome : '') ? p.scrollTop : 0;
    p.hidden = !visivel; $('sup-veu').hidden = !visivel;
    if (!visivel) { p.innerHTML = ''; delete p.dataset.nome; return; }
    p.style.setProperty('--sup-topo', `${topoDaTela()}px`);
    p.setAttribute('aria-label', i ? nomeVitrine(i.nome).titulo : 'Lista do paciente');
    p.dataset.nome = i ? i.nome : '';
    p.innerHTML = i ? painelProduto(i) : painelCesta();
    p.scrollTop = rolagem;
    if (abrindo && !semMovimento()) p.animate([{ transform: innerWidth < 1100 ? 'translateY(24px)' : 'translateX(24px)', opacity: 0 }, { transform: 'none', opacity: 1 }], CURVA);
}

function painelProduto(i) {
    const n = nomeVitrine(i.nome), k = ordem.indexOf(i.nome), qtd = cesta[i.nome] || 0;
    return `<div class="sup-barra"><button type="button" data-acao="anterior" aria-label="Produto anterior"${k > 0 ? '' : ' disabled'}><i class="fa-solid fa-chevron-left" aria-hidden="true"></i></button>
        <button type="button" data-acao="seguinte" aria-label="Próximo produto"${k >= 0 && k < ordem.length - 1 ? '' : ' disabled'}><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>
        <span>${k >= 0 && ordem.length > 1 ? `${k + 1} de ${ordem.length}` : ''}</span>${FECHAR}</div>
        ${palco(i, false)}
        <h3>${esc(n.titulo)}</h3>${n.detalhe ? `<p class="sup-nota">${esc(n.detalhe)}</p>` : ''}
        <div class="sup-compra"><strong>${reais(i.valor) || 'Valor a consultar'}</strong>${qtd ? quantidade(i, qtd) : '<button type="button" class="sup-salvar" data-acao="somar">Colocar na lista</button>'}</div>
        ${i.assuntos.length || i.marca ? `<p class="sup-etiquetas">${i.marca ? `<span>${esc(i.marca)}</span>` : ''}${i.assuntos.map(a => `<button type="button" data-assunto="${a}">${esc(rotulo(a))}</button>`).join('')}</p>` : ''}
        ${corpo(i)}`;
}

function painelCesta() {
    const l = linhasDaCesta();
    return `<div class="sup-barra"><h3>Lista do paciente</h3>${FECHAR}</div>${l.length ? `<ul class="sup-itens">${l.map(({ item, qtd }) => `<li data-nome="${esc(item.nome)}">${palco(item)}<span><button type="button" class="sup-link" data-acao="abrir">${esc(nomeVitrine(item.nome).titulo)}</button><small>${typeof item.valor === 'number' ? reais(item.valor * qtd) : 'Valor a consultar'}</small></span>${quantidade(item, qtd)}</li>`).join('')}</ul>
        <p class="sup-total"><span>Total</span><strong>${reais(totalDaLista(l))}</strong></p>
        <div class="sup-acoes"><button type="button" class="sup-salvar" data-acao="copiar-lista">Copiar para o WhatsApp</button><button type="button" data-acao="esvaziar">Esvaziar a lista</button></div>`
        : '<p class="sup-nota">A lista está vazia. Use o + dos produtos para ir juntando.</p>'}`;
}

// O painel é fixo na janela e começa embaixo da barra do topo do CRM (a aba rola por dentro).
const topoDaTela = () => Math.max(0, $('view-suplementos').getBoundingClientRect().top);

function abrirProduto(nome, origem) {
    if (editando && editando !== nome) { aviso('Salve ou cancele a ficha aberta antes.', 'error'); return; }
    const de = origem?.querySelector('.sup-palco')?.getBoundingClientRect();
    if (origem) ordem = [...(origem.closest('.sup-grade, .sup-fila')?.querySelectorAll('.sup-card') || [])].map(c => c.dataset.nome);
    aberto = nome; painelLista = false; editando = ''; fotoAberta = '';
    desenhar();
    const p = $('sup-painel'), alvo = p.querySelector('.sup-palco');
    if (de && de.width && alvo && !semMovimento()) { // a foto do cartão cresce até o painel
        const a = alvo.getBoundingClientRect();
        alvo.style.transformOrigin = '0 0';
        alvo.animate([{ transform: `translate(${de.left - a.left}px, ${de.top - a.top}px) scale(${de.width / a.width})` }, { transform: 'none' }], CURVA);
    }
    p.focus({ preventScroll: true });
}
function fecharPainel() {
    const nome = aberto;
    aberto = ''; painelLista = false; editando = ''; fotoAberta = '';
    desenhar();
    (cartaoNaTela(nome)?.querySelector('.sup-cartao') || $('sup-q')).focus({ preventScroll: true });
}
function vizinho(passo) {
    const k = ordem.indexOf(aberto), nome = ordem[k + passo];
    if (k < 0 || !nome || painelLista || editando) return;
    abrirProduto(nome);
    cartaoNaTela(nome)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: semMovimento() ? 'auto' : 'smooth' });
}

// ---------- lista do paciente: fica só nesta aba do navegador, sem nome de paciente
let cesta = {};
try { cesta = JSON.parse(sessionStorage.getItem('sup_lista')) || {}; } catch (e) { /* começa vazia */ }
const linhasDaCesta = () => Object.entries(cesta).map(([nome, qtd]) => ({ item: itens.find(i => i.nome === nome), qtd })).filter(l => l.item);
function guardarCesta() {
    try { sessionStorage.setItem('sup_lista', JSON.stringify(cesta)); } catch (e) { /* segue só na memória */ }
    desenhar();
}
function mudarCesta(nome, passo) {
    const n = Math.min(99, (cesta[nome] || 0) + passo);
    if (n > 0) cesta[nome] = n; else delete cesta[nome];
    guardarCesta();
}
function desenharCesta() {
    const l = linhasDaCesta(), n = l.reduce((s, x) => s + x.qtd, 0), b = $('sup-cesta');
    b.hidden = !n || painelLista;
    if (n) b.innerHTML = `<i class="fa-solid fa-basket-shopping" aria-hidden="true"></i> Lista do paciente: ${n} ${n === 1 ? 'item' : 'itens'} <strong>${reais(totalDaLista(l))}</strong>`;
}

// ---------- sugestões enquanto digita
function desenharDica(mostrar) {
    const q = $('sup-q'), caixa = $('sup-dica'), termos = termosDaBusca(q.value);
    const s = mostrar && carregado ? sugerir(itens.filter(i => i.suplemento), q.value) : { assuntos: [], produtos: [] };
    dica = [...s.assuntos.map(a => ({ assunto: a.id })), ...s.produtos.map(i => ({ nome: i.nome }))];
    dicaSel = -1;
    const opcao = (k, figura, texto, lado) => `<div role="option" id="sup-op-${k}" data-op="${k}" aria-selected="false">${figura}<span>${destacar(texto, termos)}</span><small>${lado}</small></div>`;
    caixa.innerHTML = s.assuntos.map((a, k) => opcao(k, `<span class="sup-op-icone"><i class="fa-solid ${a.icone}" aria-hidden="true"></i></span>`, a.rotulo, 'Assunto')).join('')
        + s.produtos.map((i, n) => opcao(n + s.assuntos.length, palco(i), nomeVitrine(i.nome).titulo, reais(i.valor))).join('');
    caixa.hidden = !dica.length;
    q.setAttribute('aria-expanded', String(!!dica.length));
    q.removeAttribute('aria-activedescendant');
}
function marcarDica(k) {
    dicaSel = (k + dica.length) % dica.length;
    for (const o of $('sup-dica').children) o.setAttribute('aria-selected', String(+o.dataset.op === dicaSel));
    $('sup-q').setAttribute('aria-activedescendant', `sup-op-${dicaSel}`);
}
function escolherDica(k) {
    const d = dica[k];
    desenharDica(false);
    if (d.nome) return abrirProduto(d.nome, cartaoNaTela(d.nome));
    $('sup-q').value = ''; assunto = d.assunto; aberto = ''; painelLista = false;
    desenhar();
}

async function carregar() {
    erro = '';
    if (!carregado) desenhar();
    try {
        const r = await fetch('/api/suplementos'), j = await r.json();
        if (!r.ok) throw new Error(j.error);
        itens = j.itens.map(i => prepararItem({ ...i, ficha: j.fichas[norm(i.nome)] || null }));
        fotos = j.fotos || {}; sugestoes = j.sugestoes || {};
        carregado = true;
    } catch (e) {
        if (!carregado) erro = 'Não consegui carregar os suplementos.';
    }
    if (!editando) desenhar(); // não apaga o que está sendo digitado na ficha
}

async function salvar(item, dados) {
    const f = item.ficha || {};
    const r = await fetch('/api/suplementos/ficha', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...f, assuntos: String(f.assuntos || '').split(',').filter(Boolean), ...dados, nome: item.nome }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Não consegui salvar. Tente de novo.');
    if (dados.sugestao) delete sugestoes[norm(item.nome)];
    itens = itens.map(i => (i.nome === item.nome ? prepararItem({ nome: i.nome, valor: i.valor, condicao: i.condicao, ficha: j.ficha }) : i));
}

async function salvarFoto(item, dados) {
    const r = await fetch('/api/suplementos/foto', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...dados, nome: item.nome }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Não consegui salvar a foto. Tente de novo.');
    const chave = norm(item.nome);
    if (j.foto) fotos[chave] = j.foto; else delete fotos[chave];
}

// Reduz para no máximo 700 px, em JPG com fundo branco (PNG transparente some no tema escuro).
async function reduzir(arquivo) {
    const url = URL.createObjectURL(arquivo);
    try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const k = Math.min(1, 700 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
        const x = c.getContext('2d');
        x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
        return c.toDataURL('image/jpeg', 0.86);
    } catch (e) { throw new Error('Não consegui abrir essa imagem. Tente outra.'); } finally { URL.revokeObjectURL(url); }
}

let enviandoFoto = false;
async function enviarFoto(nome, arquivo) {
    const item = itens.find(i => i.nome === nome);
    if (!item || !arquivo || enviandoFoto) return;
    enviandoFoto = true;
    try {
        await salvarFoto(item, { data: await reduzir(arquivo) });
        if (fotoAberta === nome) fotoAberta = '';
        aviso('Foto salva.');
        if (!editando) desenhar();
    } catch (e) { aviso(e.message, 'error'); } finally { enviandoFoto = false; }
}

async function acao(tipo, item, botao) {
    if (tipo === 'recarregar') return carregar();
    if (tipo.startsWith('conferir-') || tipo === 'voltar') { conferindo = tipo === 'voltar' ? '' : tipo.slice(9); aberto = fotoAberta = editando = ''; painelLista = false; desenhar(); return conferindo ? proximo() : $('sup-q').focus(); }
    if (tipo === 'abrir-foto' || tipo === 'fechar-foto') { fotoAberta = tipo === 'abrir-foto' ? item.nome : ''; desenhar(); return focar(item.nome, tipo === 'abrir-foto' ? '.sup-arquivo input' : '[data-acao="abrir-foto"]'); }
    if (tipo === 'abrir') return abrirProduto(item.nome, botao.closest('.sup-card'));
    if (tipo === 'fechar') return fecharPainel();
    if (tipo === 'anterior' || tipo === 'seguinte') return vizinho(tipo === 'anterior' ? -1 : 1);
    if (tipo === 'somar' || tipo === 'tirar-um') {
        const onde = botao.closest('#sup-painel') ? () => (painelLista ? [...document.querySelectorAll('#sup-painel li')].find(x => x.dataset.nome === item.nome) : $('sup-painel')) : () => cartaoNaTela(item.nome);
        mudarCesta(item.nome, tipo === 'somar' ? 1 : -1);
        // O botão foi redesenhado: devolve o foco para o mesmo lugar.
        return (onde()?.querySelector(`[data-acao="${tipo}"]`) || onde()?.querySelector('[data-acao="somar"]') || $('sup-painel')).focus({ preventScroll: true });
    }
    if (tipo === 'ver-lista') {
        if (editando) return aviso('Salve ou cancele a ficha aberta antes.', 'error');
        painelLista = true; aberto = fotoAberta = ''; desenhar(); return $('sup-painel').focus({ preventScroll: true });
    }
    if (tipo === 'esvaziar') { cesta = {}; painelLista = false; guardarCesta(); return $('sup-q').focus({ preventScroll: true }); }
    if (tipo === 'copiar-lista') {
        try { await navigator.clipboard.writeText(textoDaLista(linhasDaCesta())); aviso('Lista copiada. É só colar na conversa.'); }
        catch (e) { aviso('O navegador não deixou copiar.', 'error'); }
        return;
    }
    if (tipo === 'editar') { editando = item.nome; desenhar(); return focar(item.nome, 'textarea'); }
    if (tipo === 'cancelar') { editando = ''; desenhar(); return focar(item.nome, '[data-acao="editar"]'); }
    if (tipo === 'copiar') {
        try { await navigator.clipboard.writeText(`${item.nome}${reais(item.valor) ? `: ${reais(item.valor)}` : ''}${item.condicao ? ` (${item.condicao})` : ''}`); aviso('Copiado.'); }
        catch (e) { aviso('O navegador não deixou copiar.', 'error'); }
        return;
    }
    botao.disabled = true;
    if (tipo === 'aprovar-foto' || tipo === 'tirar-foto') {
        try {
            await salvarFoto(item, tipo === 'aprovar-foto' ? { aprovar: fotoDe(item)?.versao } : { tirar: true });
            fotoAberta = '';
            aviso(tipo === 'aprovar-foto' ? 'Foto aprovada.' : 'Foto tirada.');
            desenhar();
            if (conferindo) proximo(); else focar(item.nome, '[data-acao="editar"]');
        } catch (e) { botao.disabled = false; aviso(e.message, 'error'); }
        return;
    }
    if (tipo === 'aprovar-ficha' || tipo === 'descartar-ficha') {
        try {
            const s = sugestaoDe(item);
            if (tipo === 'aprovar-ficha') await salvar(item, { ...Object.fromEntries(['indicacao', 'composicao', 'uso', 'cuidados', 'palavras'].map(c => [c, s[c] || item.ficha?.[c] || ''])), ...(s.assuntos ? { assuntos: s.assuntos.split(',') } : {}), sugestao: true });
            else {
                const r = await fetch(`/api/suplementos/sugestao/${encodeURIComponent(norm(item.nome))}`, { method: 'DELETE' });
                if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Não consegui descartar. Tente de novo.');
                delete sugestoes[norm(item.nome)];
            }
            aviso(tipo === 'aprovar-ficha' ? 'Ficha aprovada.' : 'Sugestão descartada.');
            desenhar();
            if (conferindo) proximo(); else focar(item.nome, '[data-acao="editar"]');
        } catch (e) { botao.disabled = false; aviso(e.message, 'error'); }
        return;
    }
    try {
        await salvar(item, { mostrar: tipo === 'incluir' ? 1 : 0 });
        editando = ''; aberto = '';
        aviso(tipo === 'incluir' ? 'Incluído nos suplementos.' : 'Tirado dos suplementos. Para voltar, busque pelo nome dele.');
        desenhar();
    } catch (e) { botao.disabled = false; aviso(e.message, 'error'); }
}
const proximo = () => document.querySelector('[data-acao="aprovar-foto"], [data-acao="aprovar-ficha"], [data-acao="voltar"]')?.focus();
const focar = (nome, sel) => { const onde = conferindo ? [...document.querySelectorAll('.sup-item')].find(x => x.dataset.nome === nome) : $('sup-painel'); (onde?.querySelector(sel) || onde)?.focus(); };

function iniciar() {
    iniciado = true;
    const raiz = $('sup'), q = $('sup-q');
    const mudou = () => { aberto = ''; editando = ''; fotoAberta = ''; conferindo = ''; painelLista = false; desenhar(); };
    q.addEventListener('input', () => {
        // Nada no assunto marcado, mas existe fora dele: procura em todos.
        const lista = itens.filter(i => i.suplemento);
        if (assunto && !buscar(lista, q.value, assunto === 'todos' ? '' : assunto).length && buscar(lista, q.value).length) assunto = '';
        mudou(); desenharDica(true);
    });
    q.addEventListener('blur', () => desenharDica(false));
    $('sup-dica').addEventListener('pointerdown', (e) => e.preventDefault()); // não tira o foco do campo antes do clique
    $('sup-dica').addEventListener('click', (e) => { const o = e.target.closest('[data-op]'); if (o) escolherDica(+o.dataset.op); });
    $('sup-veu').addEventListener('click', () => { if (!editando) fecharPainel(); });
    document.addEventListener('keydown', (e) => {
        if ($('sup-painel').hidden || $('view-suplementos').style.display === 'none' || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
        if (e.target.matches?.('input, textarea, select')) return;
        if (e.key === 'Escape' && !editando) fecharPainel();
        if (e.key === 'ArrowLeft') vizinho(-1);
        if (e.key === 'ArrowRight') vizinho(1);
    });
    q.addEventListener('keydown', (e) => {
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && dica.length) { e.preventDefault(); marcarDica(e.key === 'ArrowDown' ? dicaSel + 1 : Math.max(dicaSel, 0) - 1); }
        if (e.key === 'Enter') { e.preventDefault(); if (dicaSel >= 0) escolherDica(dicaSel); else desenharDica(false); }
        if (e.key === 'Escape' && (dica.length || q.value)) { e.stopPropagation(); e.preventDefault(); if (dica.length) desenharDica(false); else { q.value = ''; mudou(); } }
    });
    $('sup-limpar').addEventListener('click', () => { q.value = ''; mudou(); q.focus(); });
    raiz.addEventListener('click', (e) => {
        const a = e.target.closest('[data-assunto]');
        if (a) {
            const id = a.dataset.assunto, chips = $('sup-assuntos'), noChip = chips.contains(a);
            assunto = noChip && assunto === id ? '' : id;
            if (!noChip) q.value = '';
            mudou();
            const c = chips.querySelector(`[data-assunto="${id}"]`);
            c?.focus({ preventScroll: true });
            if (!noChip) { raiz.scrollIntoView({ block: 'start' }); c?.scrollIntoView({ block: 'nearest', inline: 'center' }); }
            return;
        }
        const b = e.target.closest('[data-acao]');
        if (!b) return;
        const nome = b.closest('[data-nome]')?.dataset.nome, item = itens.find(i => i.nome === nome);
        if (item || /^(recarregar|voltar|conferir-|fechar$|anterior|seguinte|ver-lista|esvaziar|copiar-lista)/.test(b.dataset.acao)) acao(b.dataset.acao, item, b);
    });
    raiz.addEventListener('change', (e) => { if (e.target.type === 'file') enviarFoto(e.target.closest('[data-nome]').dataset.nome, e.target.files[0]); });
    document.addEventListener('paste', (e) => {
        if (!fotoAberta || $('view-suplementos').style.display === 'none') return;
        const a = [...(e.clipboardData?.files || [])].find(x => x.type.startsWith('image/'));
        if (a) { e.preventDefault(); enviarFoto(fotoAberta, a); }
        else if (e.target !== q) aviso('O que você copiou não é uma imagem. Na foto, use "Copiar imagem".', 'error');
    });
    raiz.addEventListener('submit', async (e) => {
        e.preventDefault();
        const form = e.target, item = itens.find(i => i.nome === form.closest('[data-nome]').dataset.nome), d = new FormData(form), botao = form.querySelector('.sup-salvar');
        botao.disabled = true; botao.textContent = 'Salvando…';
        try {
            await salvar(item, { ...Object.fromEntries(['indicacao', 'composicao', 'uso', 'cuidados', 'palavras'].map(c => [c, d.get(c)])), assuntos: d.getAll('assuntos'), sugestao: true });
            editando = ''; aviso('Ficha salva.'); desenhar(); if (conferindo) proximo(); else focar(item.nome, '[data-acao="editar"]');
        } catch (x) { botao.disabled = false; botao.textContent = 'Salvar ficha'; aviso(x.message, 'error'); }
    });
}

window.abrirSuplementos = function () {
    if (!iniciado) iniciar();
    carregar();
    $('sup-q').focus();
};
// O módulo carrega depois do app.js: se a aba já estava aberta, abre agora.
if ($('view-suplementos') && $('view-suplementos').style.display === 'flex') window.abrirSuplementos();
