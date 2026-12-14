// Busca da aba "Suplementos". Só lógica pura (sem rede, sem tela), usada no navegador e no
// servidor e testada em test/suplementos-busca.test.mjs.
//
// Os itens vêm da tabela de preços (crm_settings.precos_ia), que mistura procedimento,
// cosmético e suplemento e não traz composição nem indicação. Aqui ficam duas coisas: quais
// nomes são suplemento, e os ASSUNTOS de cada um, tirados só do que o próprio nome diz
// (ativo, marca ou finalidade escrita nele). Indicação de verdade é a ficha, que a clínica
// preenche. Nada daqui vai pro paciente sozinho.

export const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Nunca é suplemento, mesmo com uma palavra de suplemento no nome.
const FORA = /\b(injet\w*|inejt\w*|endoven\w*|im|protetor solar|fps|filtro solar|sun|sunscreen|soap|sabonete|shampoo|creme|cream|lotion|locao|serum|serun|gelly|aloe activador|lips|deodorant|toothgel|tonico (capilar|facial)|tulipia|mesoestetic|aplicacao|sessao|sessoes|pacote|consulta|revitalizacao|peeling|botox|preenchimento|hidroxiapatita|bioestimulador\w*|acido hialuronico|vazia|ozoncare|ovulo|supositorio|tirzepatida|uretal|120 dias|tratamento|analise|exame|diagnose|ozonizado)\b/;

const DENTRO = /\b(caps?|capsulas?|\d+caps|gotas?|tintura\w*|em po|vitaminas?|metilfolato|suplementos|4life|omnilife|acalentus|aloe (bits|vera gel)|anti alcool|argi|berry nectar|bragurt|calcium|cart 2|carvao ativado|chococalm|coloida(l|is)|cobre quelato|coenzima|curcum|desparasit\w*|digest a|dorfinal|endometrix|femininum|femme|fiber|fibers|floranew|quantic\w*|bioquantico|bioenergetico|fortium|garlic|geleia real|gh aler|histamytox|immumblend|imunidade plus|kest|leite de magnesio|levedo|levegold|linf q|lite ultra|maca (peruana|power)|mag mgold|magnesio|mag pure|magre clinic|menopac|mix malic|mounjaro natural|move forever|nano up factor|nanopropolis|natu c|natudetox|nutri d|propolis|oleo de|oleo essencial|ormus|oxyflower|plus nutrissono|power greens|propomune|proslife|protein balance|psyllium|r3 factor|rinusital|salsip|saw palmeto|selenio|sene|silicio|skinny|soll q\w*|sonapass|spirulina|teston max|tire q|turiita|ultra body|unha de gato|magnositol|uva ursi|v force|vinagre de maca|zinco|picolinato|forever (arctic|bio active|fields|freedom|immune|ivision|kids|royal|therm)|fab energetico)\b/;

// Outro nome do mesmo produto, que não está escrito na tabela.
const APELIDOS = [[/forever arctic/, 'omega 3 oleo de peixe'], [/royal jelly/, 'geleia real'], [/mag pure|mag mgold/, 'magnesio']];

// ficha.mostrar: 1 = a clínica incluiu à mão, 0 = tirou da lista. Vale mais que o nome.
export function ehSuplemento(nome, ficha) {
    if (ficha && (ficha.mostrar === 1 || ficha.mostrar === 0)) return ficha.mostrar === 1;
    const n = norm(nome);
    return DENTRO.test(n) && !FORA.test(n);
}

const MARCAS = [[/\bforever\b|\baloe (vera gel|bits|activador)|berry nectar|^argi|garlic thyme|lite ultra/, 'Forever'], [/omnilife/, 'Omnilife'], [/4life/, '4Life'], [/\bnow\b/, 'NOW'], [/natrol/, 'Natrol'], [/doterra|ddr prime/, 'doTERRA']];
export const marcaDoItem = (nome) => (MARCAS.find(([re]) => re.test(norm(nome))) || [])[1] || '';

// busca: como a equipe ou o paciente fala. nome: o que precisa estar escrito no produto.
export const ASSUNTOS = [
    { id: 'sono', icone: 'fa-moon', rotulo: 'Sono e relaxamento', busca: 'dormir sono insonia ansiedade ansiosa ansioso relaxar relaxamento calma calmante nervoso estresse', nome: /triptofano|melatonina|acalentus|sonapass|nutrissono|calm/ },
    { id: 'intestino', icone: 'fa-seedling', rotulo: 'Intestino e digestão', busca: 'intestino intestinal digestao digestivo prisao ventre constipacao gases estomago azia barriga flora fibra', nome: /probiotic|floranew|intestino|psyllium|\bsene\b|digest|\bfibers?\b|fibra|carvao ativado|leite de magnesio|aloe vera gel/ },
    { id: 'imunidade', icone: 'fa-shield-halved', rotulo: 'Imunidade', busca: 'imunidade gripe gripada gripado resfriado imune defesa infeccao garganta', nome: /imunidade|immu|propolis|propomune|transfer factor|vitamina c\b|natu c\b|zinco/ },
    { id: 'energia', icone: 'fa-bolt', rotulo: 'Energia e disposição', busca: 'energia cansaco cansada cansado disposicao fadiga fraqueza animo pre treino foco', nome: /\benerg(y|etico)\b|guarana|\bmaca (peruana|power)|b12|coenzima q10|\bargi|l arginina/ },
    { id: 'ossos', icone: 'fa-bone', rotulo: 'Ossos e articulações', busca: 'osso ossos articulacao articulacoes joelho coluna artrose artrite osteoporose junta juntas', nome: /calcium|calcio|colageno tipo 2|move forever|forever freedom|menaquinona|vitamina d3|\bk2\b/ },
    { id: 'dor', icone: 'fa-hand-holding-medical', rotulo: 'Dor e inflamação', busca: 'dor dores inflamacao inflamado anti inflamatorio fibromialgia', nome: /curcum|\bdor|unha de gato/ },
    { id: 'peso', icone: 'fa-weight-scale', rotulo: 'Peso e metabolismo', busca: 'emagrecer emagrecimento peso metabolismo gordura apetite fome compulsao doce dieta', nome: /cromo|skinny|magre|metabolico|ultra body|forever therm|lite ultra|mounjaro|slim/ },
    { id: 'mulher', icone: 'fa-venus', rotulo: 'Saúde da mulher', busca: 'mulher feminino menopausa tpm colica menstruacao endometriose ovario', nome: /femme|\bfem\b|femin|menopac|endometri|\btpm\b/ },
    { id: 'homem', icone: 'fa-mars', rotulo: 'Saúde do homem', busca: 'homem masculino prostata testosterona', nome: /masculino|\bhomo\b|licopeno|saw palmeto/ },
    { id: 'cabelo', icone: 'fa-spa', rotulo: 'Cabelo, pele e unhas', busca: 'cabelo queda unha unhas pele colageno', nome: /vitamina b7|biotina|silicio/ },
    { id: 'visao', icone: 'fa-eye', rotulo: 'Visão', busca: 'visao olho olhos vista enxergar', nome: /ivision|luteina|lutemax/ },
    { id: 'parasitas', icone: 'fa-bug-slash', rotulo: 'Desparasitação', busca: 'verme vermes parasita parasitas desparasitar lombriga', nome: /parasit/ },
    { id: 'detox', icone: 'fa-droplet', rotulo: 'Detox', busca: 'detox desintoxicar figado limpeza', nome: /detox/ },
    { id: 'infantil', icone: 'fa-child-reaching', rotulo: 'Infantil', busca: 'crianca criancas infantil bebe filho filha kids', nome: /\bkids\b|infantil/ },
    { id: 'vitaminas', icone: 'fa-lemon', rotulo: 'Vitaminas e minerais', busca: 'vitamina vitaminas mineral minerais', nome: /vitamina|metilfolato|magnes|\bmag\b|zinco|selenio|cobre|calcium|cromo|iodo|nutri d|silicio|levedo/ }
].map(a => ({ ...a, termos: a.busca.split(' ') }));

// Assuntos que a ficha marcou valem no lugar dos sugeridos pelo nome.
export function assuntosDoItem(nome, ficha) {
    const marcados = String(ficha?.assuntos || '').split(',').filter(id => ASSUNTOS.some(a => a.id === id));
    if (marcados.length) return marcados;
    const n = norm(nome);
    return ASSUNTOS.filter(a => a.nome.test(n)).map(a => a.id);
}

// "Cuidados" fica fora da busca de propósito: quem digita "pressão alta" veria
// justamente os produtos que essa pessoa deve evitar.
const CAMPOS = [['composicao', 12], ['indicacao', 14], ['uso', 4], ['palavras', 30]];
export function prepararItem({ nome, valor = null, condicao = '', ficha = null }) {
    const assuntos = assuntosDoItem(nome, ficha), n = norm(nome), marca = marcaDoItem(nome);
    const apelido = (APELIDOS.find(([re]) => re.test(n)) || [])[1] || '';
    return {
        nome, valor, condicao, ficha, assuntos, marca, suplemento: ehSuplemento(nome, ficha),
        _n: n, _p: [...new Set(`${n} ${norm(marca)} ${apelido}`.split(' ').filter(Boolean))],
        _f: CAMPOS.map(([c, peso]) => [norm(ficha?.[c]).split(' ').filter(Boolean), peso]),
        _a: new Set(assuntos.flatMap(id => ASSUNTOS.find(a => a.id === id).termos))
    };
}

const SOLTAS = new Set('a o e as os um uma de da do das dos para pra pro por com sem que qual quais tem tenho no na em ao bom boa bons melhor suplemento suplementos suplementacao remedio produto produtos algum alguma coisa serve tomar usar quero preciso quanto custa preco valor paciente muito muita'.split(' '));
export const termosDaBusca = (q) => {
    const t = norm(q).split(' ').filter(Boolean), uteis = t.filter(x => !SOLTAS.has(x));
    return uteis.length ? uteis : t.filter(x => x.length > 2);
};

// Uma letra trocada, a mais, a menos ou invertida ("magnezio", "psilium"); duas nas longas.
function parecido(a, b) {
    const max = Math.min(a.length, b.length) >= 7 ? 2 : 1;
    if (a.length < 5 || b.length < 5 || a[0] !== b[0] || Math.abs(a.length - b.length) > max) return false;
    let ante = null, ant = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const cur = [i];
        for (let j = 1; j <= b.length; j++) {
            cur[j] = Math.min(ant[j] + 1, cur[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
            if (ante && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], ante[j - 2] + 1);
        }
        ante = ant; ant = cur;
    }
    return ant[b.length] <= max;
}

function pontosDoTermo(item, t) {
    let p = 0;
    if (item._p.includes(t)) p = 60;
    else if (item._p.some(x => x.startsWith(t))) p = 45;
    else if (t.length >= 4 && item._n.replace(/ /g, '').includes(t)) p = 25;
    for (const [palavras, peso] of item._f) if (palavras.some(x => x === t || (t.length >= 3 && x.startsWith(t)))) p += peso;
    if (t.length >= 3 && [...item._a].some(x => x === t || (t.length >= 4 && x.startsWith(t)))) p += 30;
    // Só chuta erro de digitação quando nada bateu de verdade.
    if (!p && (item._p.some(x => parecido(t, x)) || [...item._a].some(x => parecido(t, x)))) p = 10;
    // Produto que começa pela palavra buscada vem antes do que só a contém.
    if (p && (item._p[0].startsWith(t) || parecido(t, item._p[0]))) p += 8;
    return p;
}

// Todos os termos precisam bater. assunto: filtro do botão. Mais relevante primeiro.
export function buscar(itens, consulta, assunto = '') {
    const termos = termosDaBusca(consulta), inteiro = termos.join(' ');
    const achados = [];
    for (const item of itens) {
        if (assunto && !item.assuntos.includes(assunto)) continue;
        let total = 0;
        if (!termos.every(t => { const p = pontosDoTermo(item, t); total += p; return p > 0; })) continue;
        if (inteiro && item._n.startsWith(inteiro)) total += 40;
        achados.push({ item, total });
    }
    return achados.sort((x, y) => y.total - x.total || x.item.nome.length - y.item.nome.length || x.item.nome.localeCompare(y.item.nome, 'pt-BR')).map(x => x.item);
}

// Foto que a tela manda (já reduzida lá). Só imagem comum: o arquivo volta pro navegador da equipe.
export const FOTO_MAX_BYTES = 600 * 1024;
export function lerFoto(data) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(data || ''));
    if (!m) return { erro: 'Essa imagem não é JPG, PNG nem WebP.' };
    if (m[2].length * 0.75 > FOTO_MAX_BYTES) return { erro: 'A imagem ficou grande demais. Tente outra.' };
    return { mime: m[1], base64: m[2] };
}

const LIMITES = { composicao: 1000, indicacao: 1000, uso: 600, cuidados: 600, palavras: 300 };
// Valida o que a tela manda. Devolve só os campos conhecidos.
export function limparFicha(f) {
    const r = {};
    for (const [c, max] of Object.entries(LIMITES)) r[c] = String(f?.[c] ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
    r.assuntos = [...new Set((Array.isArray(f?.assuntos) ? f.assuntos : []).map(String))].filter(id => ASSUNTOS.some(a => a.id === id)).join(',');
    r.mostrar = f?.mostrar === 1 || f?.mostrar === 0 ? f.mostrar : null;
    return r;
}

// ---------- Vitrine
const MIUDAS = new Set(['de', 'da', 'do', 'das', 'dos', 'com', 'em', 'e', 'por', 'sem', 'ou', 'a', 'o', 'para']);
// "CHOCOCALM EM PÓ" vira "Chococalm em Pó"; siglas e doses (NXC, B12, 500ML) ficam como estão.
function semGritar(s) {
    const letras = s.replace(/[^\p{L}]/gu, '');
    if (!letras || letras.replace(/[^\p{Lu}]/gu, '').length / letras.length < 0.6) return s;
    return s.split(' ').map((p, i, t) => {
        const b = p.toLowerCase();
        if (i && MIUDAS.has(b) && !/^vitamina/i.test(t[i - 1])) return b; // "Vitamina E" não é "e"
        if (/\d/.test(p) || (p.replace(/[^\p{L}]/gu, '').length <= 3 && b !== 'pó')) return p;
        return b.replace(/\p{L}/u, (l) => l.toUpperCase());
    }).join(' ');
}
const marcaSozinha = (s) => MARCAS.some(([, m]) => norm(m) === norm(s));
// "ARGI + (L-arginina e vitaminas) em pó." vira título curto + detalhe.
export function nomeVitrine(nome) {
    const limpo = String(nome || '').replace(/\s+/g, ' ').trim().replace(/[.*\s]+$/, '');
    const p = /^([^(]{3,}?)\s*\((.*)$/.exec(limpo);
    const inteiro = semGritar(p ? p[1].replace(/[\s-]+$/, '') : limpo);
    let titulo = inteiro, detalhe = p ? p[2].replace(/\)/g, ' ').replace(/\s+/g, ' ').trim() : '';
    const t = /^(.{4,}?)\s*-\s+(.+)$/.exec(inteiro);
    if (t && !marcaSozinha(t[1])) { titulo = semGritar(t[1].trim()); detalhe = [t[2], detalhe].filter(Boolean).join(', '); }
    return { titulo, detalhe: semGritar(detalhe), inteiro };
}

// Assunto que dá o ícone do cartão sem foto: "Vitaminas e minerais" só quando não há outro.
export const assuntoPrincipal = (item) => item.assuntos.find(a => a !== 'vitaminas') || item.assuntos[0] || '';

// Ícone do cartão sem foto: a forma do produto, quando o nome diz; senão, o assunto.
const FORMAS = [[/\bkit\b/, 'fa-box-open'], [/\bgotas?\b|tintura|\boleo\b/, 'fa-bottle-droplet'], [/em po\b|\d ?gr?\b|levedo/, 'fa-jar'], [/\d ?(ml|l)\b|coloidal|elixir|vinagre/, 'fa-flask'], [/caps?\b|capsulas?|\d+caps|comprimidos?/, 'fa-capsules']];
export const iconeDoItem = (item) => (FORMAS.find(([re]) => re.test(norm(item.nome))) || [])[1] || ASSUNTOS.find(a => a.id === assuntoPrincipal(item))?.icone || 'fa-leaf';

// Faixas da tela inicial. Cada produto aparece uma vez só; os que têm foto vêm na frente.
export function faixas(itens, temFoto, porFaixa = 12) {
    const usados = new Set(), r = [];
    for (const a of ASSUNTOS) {
        const todos = itens.filter(i => i.assuntos.includes(a.id));
        const novos = todos.filter(i => !usados.has(i.nome)).sort((x, y) => (temFoto(y) ? 1 : 0) - (temFoto(x) ? 1 : 0)).slice(0, porFaixa);
        if (novos.length < 3) continue;
        novos.forEach(i => usados.add(i.nome));
        r.push({ id: a.id, rotulo: a.rotulo, total: todos.length, itens: novos });
    }
    const comFoto = (f) => f.itens.filter(temFoto).length;
    return r.sort((x, y) => comFoto(y) - comFoto(x)); // a faixa com mais fotos abre a tela
}

// Sugestões do campo: assuntos que combinam com o que foi digitado + primeiros produtos.
export function sugerir(itens, consulta) {
    const t = termosDaBusca(consulta);
    if (norm(consulta).length < 2 || !t.length) return { assuntos: [], produtos: [] };
    // Sinônimo só com 4 letras ou igual: "dor" não é "dormir".
    const combina = (a) => t.every(x => norm(a.rotulo).split(' ').some(w => w.length > 2 && w.startsWith(x)) || a.termos.some(w => w === x || (x.length >= 4 && w.startsWith(x))));
    return { assuntos: ASSUNTOS.filter(a => combina(a) && itens.some(i => i.assuntos.includes(a.id))).slice(0, 2), produtos: buscar(itens, consulta).slice(0, 6) };
}

const emReais = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');
const temValor = (l) => typeof l.item.valor === 'number';
export const totalDaLista = (linhas) => Math.round(linhas.reduce((s, l) => s + (temValor(l) ? l.item.valor * l.qtd : 0), 0) * 100) / 100;
// Texto pronto pro WhatsApp. Produto sem valor aparece como "valor a consultar" e fica fora do total.
export function textoDaLista(linhas) {
    const linha = (l) => `• ${nomeVitrine(l.item.nome).inteiro}${l.qtd > 1 ? ` (${l.qtd} unidades)` : ''}: ${temValor(l) ? emReais(l.item.valor * l.qtd) : 'valor a consultar'}`;
    return ['*Suplementos*', '', ...linhas.map(linha), '', `*Total${linhas.every(temValor) ? '' : ' dos itens com valor'}: ${emReais(totalDaLista(linhas))}*`].join('\n');
}
