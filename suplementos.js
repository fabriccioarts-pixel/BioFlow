// Aba "Suplementos": busca tipo Google em cima da tabela de preços. A lógica da busca está em
// suplementos-busca.js. A ficha (para que serve, composição...) é preenchida pelo administrador.
import { ASSUNTOS, buscar, norm, prepararItem, termosDaBusca } from './suplementos-busca.js?v=2';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const reais = (v) => (typeof v === 'number' ? v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '');
const rotulo = (id) => ASSUNTOS.find(a => a.id === id)?.rotulo || '';
const ehAdmin = () => typeof loggedUser !== 'undefined' && !!loggedUser && (loggedUser.role === 'admin' || loggedUser.username === 'admin');
const aviso = (msg, tipo = 'success') => { if (typeof showToast === 'function') showToast(msg, tipo, tipo === 'success' ? 3000 : 6000); };
const FICHA = [['indicacao', 'Para que serve'], ['composicao', 'Composição'], ['uso', 'Como usar'], ['cuidados', 'Cuidados']];

let fotos = {}, fotoAberta = '', conferindo = false;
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
    return `${f ? `<img class="sup-foto" src="${urlFoto(f)}" alt="Foto de ${esc(i.nome)}" width="180" height="180">` : ''}
        ${sugerida ? `<div class="sup-conferir"><p>Foto sugerida${dominio(f.fonte) ? `, do site ${esc(dominio(f.fonte))}` : ''}. É este o produto que a clínica vende? A equipe só vê depois que você aprovar.</p>
            <div class="sup-acoes"><button type="button" class="sup-salvar" data-acao="aprovar-foto">Aprovar foto</button><button type="button" data-acao="tirar-foto">Não é este</button></div></div>` : ''}
        ${fotoAberta === i.nome ? `<div class="sup-enviar"><p>Copie uma imagem e cole aqui com Ctrl+V, ou escolha um arquivo.</p>
            <div class="sup-acoes"><label class="sup-arquivo">Escolher arquivo<input type="file" accept="image/*"></label>
            ${f && !sugerida ? '<button type="button" data-acao="tirar-foto">Tirar a foto atual</button>' : ''}<button type="button" data-acao="fechar-foto">Cancelar</button></div></div>` : ''}`;
}

function corpo(i) {
    const f = i.ficha || {}, linhas = FICHA.filter(([c]) => f[c]);
    if (editando === i.nome) return formulario(i, f);
    return `<div class="sup-corpo">
        ${blocoFoto(i)}
        ${linhas.length ? `<dl>${linhas.map(([c, r]) => `<dt>${r}</dt><dd>${esc(f[c])}</dd>`).join('')}</dl>`
        : `<p class="sup-nota">A ficha deste produto ainda não foi preenchida.${i.assuntos.length && !f.assuntos ? ' Os assuntos acima foram sugeridos só pelo nome dele.' : ''}${ehAdmin() ? '' : ' Peça a um administrador.'}</p>`}
        <div class="sup-acoes">
            ${ehAdmin() ? `<button type="button" data-acao="editar">${linhas.length ? 'Editar ficha' : 'Preencher ficha'}</button>` : ''}
            ${ehAdmin() && fotoAberta !== i.nome ? `<button type="button" data-acao="abrir-foto">${fotoDe(i) ? 'Trocar foto' : 'Adicionar foto'}</button>` : ''}
            <button type="button" data-acao="copiar">Copiar nome e valor</button>
            <a href="https://www.google.com/search?q=${encodeURIComponent(`${i.nome} suplemento`)}" target="_blank" rel="noopener noreferrer">Pesquisar na internet</a>
        </div></div>`;
}

function formulario(i, f) {
    const area = (c, r, dica = '') => `<label>${r}${dica ? ` <small>${dica}</small>` : ''}<textarea name="${c}" rows="2">${esc(f[c])}</textarea></label>`;
    return `<form class="sup-corpo sup-form">
        ${area('indicacao', 'Para que serve')}${area('composicao', 'Composição')}${area('uso', 'Como usar')}${area('cuidados', 'Cuidados', '(quem não deve usar)')}
        <label>Outras palavras de busca <small>(apelidos, sintomas)</small><input type="text" name="palavras" maxlength="300" value="${esc(f.palavras)}"></label>
        <fieldset><legend>Assuntos</legend>${ASSUNTOS.map(a => `<label><input type="checkbox" name="assuntos" value="${a.id}"${i.assuntos.includes(a.id) ? ' checked' : ''}> ${esc(a.rotulo)}</label>`).join('')}</fieldset>
        <div class="sup-acoes"><button type="submit" class="sup-salvar">Salvar ficha</button><button type="button" data-acao="cancelar">Cancelar</button>
        <button type="button" data-acao="tirar">Não é suplemento: tirar da lista</button></div></form>`;
}

function linha(i, termos) {
    const f = i.ficha || {}, trecho = f.indicacao || f.composicao || '', exp = aberto === i.nome, foto = fotoDe(i);
    const meta = [i.marca, ...i.assuntos.map(rotulo)].filter(Boolean).join(' · ');
    return `<article class="sup-item" data-nome="${esc(i.nome)}">
        <button type="button" class="sup-cab" data-acao="abrir" aria-expanded="${exp}">
            <span class="sup-mini" aria-hidden="true">${foto ? `<img src="${urlFoto(foto)}" alt="" loading="lazy">` : '<i class="fa-solid fa-capsules"></i>'}</span>
            <span class="sup-nome">${destacar(i.nome, termos)}</span><span class="sup-valor">${reais(i.valor)}</span>
            ${meta ? `<span class="sup-meta">${esc(meta)}</span>` : ''}
            ${trecho && !exp ? `<span class="sup-trecho">${destacar(trecho.length > 170 ? trecho.slice(0, 170).replace(/\s+\S*$/, '') + '…' : trecho, termos)}</span>` : ''}
        </button>${exp ? corpo(i) : ''}</article>`;
}

function desenhar() {
    const q = $('sup-q').value.trim(), termos = termosDaBusca(q), ativo = !!(q || assunto || conferindo);
    const lista = itens.filter(i => i.suplemento), comItens = ASSUNTOS.filter(a => lista.some(i => i.assuntos.includes(a.id)));
    $('sup').classList.toggle('sup-buscando', ativo);
    $('sup-limpar').hidden = !q;
    $('sup-assuntos').innerHTML = comItens.map(a => `<button type="button" data-assunto="${a.id}" aria-pressed="${assunto === a.id}">${esc(a.rotulo)}</button>`).join('');
    if (erro) { $('sup-resumo').textContent = erro; $('sup-lista').innerHTML = '<div class="sup-acoes"><button type="button" data-acao="recarregar">Tentar de novo</button></div>'; return; }
    if (!carregado) { $('sup-resumo').textContent = 'Carregando os suplementos…'; return; }
    if (!ativo) { $('sup-resumo').textContent = `${lista.length} suplementos com valor e assunto.`;
        const n = ehAdmin() ? lista.filter(i => fotoDe(i)?.status === 'sugerida').length : 0;
        $('sup-lista').innerHTML = n ? `<div class="sup-acoes sup-centro"><button type="button" data-acao="conferir">Conferir ${n} ${n === 1 ? 'foto sugerida' : 'fotos sugeridas'}</button></div>` : ''; return; }
    const r = conferindo ? lista.filter(i => fotoDe(i)?.status === 'sugerida') : buscar(lista, q, assunto);
    const fora = q && !assunto && ehAdmin() ? buscar(itens.filter(i => !i.suplemento), q).slice(0, 8) : [];
    if (conferindo) {
        $('sup-resumo').textContent = r.length ? `${r.length} ${r.length === 1 ? 'foto' : 'fotos'} para conferir` : 'Todas as fotos foram conferidas.';
        $('sup-lista').innerHTML = r.map(i => `<article class="sup-item sup-revisar" data-nome="${esc(i.nome)}"><h3>${esc(i.nome)}</h3>${blocoFoto(i)}</article>`).join('')
            + '<div class="sup-acoes sup-voltar"><button type="button" data-acao="voltar">Voltar para a busca</button></div>';
        return;
    }
    $('sup-resumo').textContent = r.length ? `${r.length} ${r.length === 1 ? 'resultado' : 'resultados'}`
        : `Nada encontrado${q ? ` para "${q}"` : ''}${assunto ? ` em ${rotulo(assunto)}` : ''}. Tente o ingrediente ou o que a pessoa sente, como "sono" ou "intestino".`;
    $('sup-lista').innerHTML = r.map(i => linha(i, termos)).join('') + (fora.length ? `<section class="sup-fora"><h3>Outros itens da tabela de procedimentos</h3>
        <ul>${fora.map(i => `<li data-nome="${esc(i.nome)}"><span>${esc(i.nome)}</span><span class="sup-acoes"><button type="button" data-acao="incluir">É suplemento</button></span></li>`).join('')}</ul></section>` : '');
}

async function carregar() {
    erro = '';
    if (!carregado) desenhar();
    try {
        const r = await fetch('/api/suplementos'), j = await r.json();
        if (!r.ok) throw new Error(j.error);
        itens = j.itens.map(i => prepararItem({ ...i, ficha: j.fichas[norm(i.nome)] || null }));
        fotos = j.fotos || {};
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
    if (tipo === 'conferir' || tipo === 'voltar') { conferindo = tipo === 'conferir'; aberto = fotoAberta = ''; desenhar(); return tipo === 'voltar' ? $('sup-q').focus() : document.querySelector('[data-acao="aprovar-foto"]')?.focus(); }
    if (tipo === 'abrir-foto' || tipo === 'fechar-foto') { fotoAberta = tipo === 'abrir-foto' ? item.nome : ''; desenhar(); return focar(item.nome, tipo === 'abrir-foto' ? '.sup-arquivo input' : '[data-acao="abrir-foto"]'); }
    if (tipo === 'abrir') { fotoAberta = ''; aberto = aberto === item.nome ? '' : item.nome; editando = ''; desenhar(); return focar(item.nome, '.sup-cab'); }
    if (tipo === 'editar') { editando = item.nome; desenhar(); return focar(item.nome, 'textarea'); }
    if (tipo === 'cancelar') { editando = ''; desenhar(); return focar(item.nome, '.sup-cab'); }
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
            if (conferindo) document.querySelector('[data-acao="aprovar-foto"], [data-acao="voltar"]')?.focus(); else focar(item.nome, '.sup-cab');
        } catch (e) { botao.disabled = false; aviso(e.message, 'error'); }
        return;
    }
    try {
        await salvar(item, { mostrar: tipo === 'incluir' ? 1 : 0 });
        editando = '';
        aviso(tipo === 'incluir' ? 'Incluído nos suplementos.' : 'Tirado dos suplementos. Para voltar, busque pelo nome dele.');
        desenhar();
    } catch (e) { botao.disabled = false; aviso(e.message, 'error'); }
}
const focar = (nome, sel) => [...document.querySelectorAll('.sup-item')].find(x => x.dataset.nome === nome)?.querySelector(sel)?.focus();

function iniciar() {
    iniciado = true;
    const raiz = $('sup'), q = $('sup-q');
    const mudou = () => { aberto = ''; editando = ''; fotoAberta = ''; conferindo = false; desenhar(); };
    q.addEventListener('input', mudou);
    q.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') raiz.querySelector('.sup-cab')?.click();
        if (e.key === 'Escape' && q.value) { e.stopPropagation(); q.value = ''; mudou(); }
    });
    $('sup-limpar').addEventListener('click', () => { q.value = ''; mudou(); q.focus(); });
    raiz.addEventListener('click', (e) => {
        const a = e.target.closest('[data-assunto]');
        if (a) { const id = a.dataset.assunto; assunto = assunto === id ? '' : id; mudou(); raiz.querySelector(`[data-assunto="${id}"]`)?.focus(); return; }
        const b = e.target.closest('[data-acao]');
        if (!b) return;
        const nome = b.closest('[data-nome]')?.dataset.nome, item = itens.find(i => i.nome === nome);
        if (item || ['recarregar', 'conferir', 'voltar'].includes(b.dataset.acao)) acao(b.dataset.acao, item, b);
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
            await salvar(item, { ...Object.fromEntries(['indicacao', 'composicao', 'uso', 'cuidados', 'palavras'].map(c => [c, d.get(c)])), assuntos: d.getAll('assuntos') });
            editando = ''; aviso('Ficha salva.'); desenhar(); focar(item.nome, '.sup-cab');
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
