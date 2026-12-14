// Horários livres que a Nati pode oferecer. Só lógica pura (sem banco, sem rede):
// test/agenda-livre.test.mjs.
//
// Princípio: oferecer horário errado é pior que não oferecer. Na dúvida (recado que
// o código não entende, feriado, dia em que o profissional não costuma atender, dia
// sem nenhum atendimento marcado) o dia fica de fora e a equipe confirma.
//
// Como a equipe usa a agenda do Amigo (visto nos dados de out–dez/2026):
// - Recado do dia vira um "AGENDA BLOQUEADA" curto logo cedo, e o texto vale pro dia
//   inteiro: "Férias Dani" 08:00–08:20 é ausência o dia todo.
// - "Laser em Taguatinga": o aparelho só está na unidade nesses dias (ele viaja entre
//   as unidades). 17 das 18 depilações foram em dia com esse recado.
// - Dra. Débora: quarta e quinta em Planaltina, o resto da semana em Taguatinga (regra
//   passada pela clínica em 14/12/2026), sábado incluído, salvo recado de ausência.
// - Sábado: Dr. Julimar só atende em Taguatinga com o recado "Atendimento Taguatinga";
//   "Atendimento em Goiânia" lota a agenda com pacientes de lá.
// - "Atendimentos até 12:00h" encurta o dia da clínica.
// - O Amigo só tem a agenda de Taguatinga.
import { ehBloqueio, minutosDoDia } from './agenda-bloqueio.js';
import { ehPedidoDeSoro, ehPedidoDeInjetavel } from './ia-soroterapia.js';

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const paraMin = (hora) => { const [h, m] = String(hora || '').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const diaDaSemana = (data) => new Date(`${data}T12:00:00Z`).getUTCDay();
export const somarDias = (data, n) => new Date(Date.parse(`${data}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

const ALMOCO = [12 * 60, 14 * 60];       // quase não há atendimento começando nesse intervalo
const ANTECEDENCIA_MIN = 120;            // hoje: só a partir de 2h à frente (a equipe ainda confirma)
const MIN_HISTORICO = 3;                 // atendimentos passados pra confiar em quem faz e na duração
const MIN_DIAS_DA_SEMANA = 3;            // datas distintas pra dizer que ele atende nesse dia da semana
export const HORIZONTE_DIAS = 30;
export const HISTORICO_DIAS = 60;
// Profissionais cuja agenda o Amigo não libera (ou só em parte) pra marcação pela API: a
// Nati combina o horário pela rotina deles e a equipe lança no Amigo (14/12/2026). Assim
// que o Amigo liberar, os horários dele passam a valer sozinhos.
const EQUIPE_LANCA = /julimar|debora|andreza|enfermagem/;
const ESPERA_MAX_DIAS = 7;               // se o Amigo só abre muito depois do que a pessoa atende, a equipe confirma

// Resposta do /calendar do Amigo -> "idProfissional|AAAA-MM-DD" -> minutos. É a lista que
// ele aceita na marcação: fora dela devolve 400 "não está mais disponível" (visto em
// 14/12/2026 com a Dra. Débora, cuja agenda lá só abria sexta de manhã).
export function vagasDoAmigo(dias) {
    const m = new Map();
    for (const d of dias || []) for (const u of d.slotsByUser || []) {
        m.set(`${u.user?.id}|${String(d.date).slice(0, 10)}`, (u.slots || []).map(s => paraMin(s.start)).filter(Number.isFinite));
    }
    return m;
}

// Dia fixo em Planaltina (a agenda de Taguatinga não mostra). 3 = quarta, 4 = quinta.
const FORA_DE_TAGUATINGA = [
    { nome: /julimar/, dias: [4] },
    { nome: /debora/, dias: [3, 4] }
];
const SABADO_SO_COM_RECADO = /julimar/;
// Dias garantidos em Taguatinga: não dependem de quantos atendimentos houve nesse dia da semana.
const FIXO_EM_TAGUATINGA = [{ nome: /debora/, dias: [1, 2, 5, 6] }];
const emPlanaltina = (nomeProf, dow) => FORA_DE_TAGUATINGA.some(f => f.nome.test(norm(nomeProf)) && f.dias.includes(dow));

// "Dra. Débora" -> só ela. Sem pedido, todos que fazem o procedimento.
function soDoProfissional(profissionais, pedido) {
    // A Cristielly atende pela agenda "Estética" do Amigo.
    const nomes = norm(pedido).replace(/\bcristi\w*/g, 'estetica').split(/[^a-z]+/).filter(p => p.length > 3 && p !== 'doutora' && p !== 'doutor');
    return nomes.length ? profissionais.filter(p => nomes.some(n => norm(p.nome).split(' ').includes(n))) : profissionais;
}

// Nacionais + DF (21/04 e 30/11), com carnaval, Sexta-feira Santa e Corpus Christi.
export function feriadosDoAno(ano) {
    const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
    const pascoa = `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
    return new Set([
        ...['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '11-30', '12-25'].map(x => `${ano}-${x}`),
        somarDias(pascoa, -48), somarDias(pascoa, -47), somarDias(pascoa, -2), somarDias(pascoa, 60)
    ]);
}

// O que um bloqueio quer dizer: { tipo: 'neutro' | 'ausente' | 'ate' | 'horario', ate? }
export function lerRecado(att) {
    const nome = norm(att.patient?.name);
    const ini = minutosDoDia(att.start_date), fim = minutosDoDia(att.end_date);
    const ate = /\bate (?:as )?(\d{1,2})(?::(\d{2}))?/.exec(nome);
    if (/atendimento/.test(nome) && ate) return { tipo: 'ate', ate: Number(ate[1]) * 60 + Number(ate[2] || 0) };
    if (/\bferias\b|\bfolga\b|ausen|nao (vai )?est|nao (vem|atende)|goiania|\bviag\w*|\bviaj\w*|congresso/.test(nome)) return { tipo: 'ausente' };
    if (/laser em taguatinga|atendimentos? (em )?taguatinga|enviar o laser/.test(nome)) return { tipo: 'neutro' };
    // Bloqueio de verdade ocupa o próprio horário. Um bloqueio curtinho na abertura com
    // texto desconhecido é recado que o código não entende: o dia não é oferecido.
    if (ini != null && fim != null && ini <= 9 * 60 && fim - ini <= 30) return { tipo: 'ausente' };
    return { tipo: 'horario' };
}

// Ausência de vários dias num bloqueio só: "Viagem até 05/01", "Férias de 26/12 a 05/01",
// "Viagem de 26 a 30/12", "Viagem até dia 5". Devolve { de, ate } ou null.
const MAX_DIAS_AUSENCIA = 60;
export function periodoDoRecado(att) {
    if (!['ausente', 'horario'].includes(lerRecado(att).tipo)) return null;
    const dia = String(att.start_date).slice(0, 10), nome = norm(att.patient?.name);
    const monta = (d, m, a) => {
        const s = `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, t = new Date(`${s}T12:00:00Z`);
        return Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== s ? null : s;
    };
    // Sem ano: a próxima vez que essa data acontece, a partir de "base".
    const aPartir = (d, m, base) => { const a = Number(base.slice(0, 4)); const s = monta(d, m, a); return s && s >= base ? s : monta(d, m, a + 1); };
    const x = /(?:(\d{1,2})(?:\/(\d{1,2}))?(?:\/\d{2,4})?\s*)?(?:\bate\b|\bao?\b|-)\s*(?:o\s+)?(?:dia\s+)?(\d{1,2})\/(\d{1,2})(?!\d)/.exec(nome);
    let de = dia, ate = null;
    if (x) {
        if (x[1]) de = aPartir(+x[1], +(x[2] || x[4]), dia) || dia;
        // Bloqueio lançado com a ausência já começada ("de 20/12 a 05/01" no dia 22/12).
        if (de > somarDias(dia, 180)) de = dia;
        ate = aPartir(+x[3], +x[4], de);
    } else {
        const y = /\bate (?:o )?dia (\d{1,2})(?![\d/:h])/.exec(nome);
        if (y) {
            const [a, m] = dia.split('-').map(Number);
            const s = monta(+y[1], m, a);
            ate = s && s >= dia ? s : m === 12 ? monta(+y[1], 1, a + 1) : monta(+y[1], m + 1, a);
        }
    }
    return ate && ate >= de && ate <= somarDias(de, MAX_DIAS_AUSENCIA) ? { de, ate } : null;
}

// Repete o bloqueio de período em cada dia dele, na agenda da mesma pessoa. O histórico
// entra porque a viagem pode ter começado antes de hoje.
export function comAusencias(historico, futuros, hoje) {
    const extras = [], trocados = new Set();
    for (const a of [...historico, ...futuros]) {
        if (!a.start_date || !ehBloqueio(a)) continue;
        const p = periodoDoRecado(a);
        if (!p) continue;
        trocados.add(a);
        for (let d = p.de; d <= p.ate; d = somarDias(d, 1)) {
            if (d >= hoje) extras.push({ ...a, start_date: `${d}T08:00:00.000Z`, end_date: `${d}T08:20:00.000Z`, patient: { name: 'Ausente' } });
        }
    }
    return futuros.filter(a => !trocados.has(a)).concat(extras);
}

const PALAVRAS_VAZIAS = new Set(['de', 'da', 'do', 'a', 'o', 'e', 'em', 'com', 'na', 'no', 'para', 'pra', 'sessao', 'procedimento']);
const palavras = (s) => norm(s).split(/[^a-z0-9]+/).filter(p => p && !PALAVRAS_VAZIAS.has(p));
const ehAvaliacao = (p) => /\bavaliacao\b|\bconsulta\b/.test(p) && !/ortomolecular|medic|nutri|capilar|online/.test(p);
const EVENTOS_AVALIACAO = new Set(['consulta estetica', 'avaliacao estetica', 'avaliacao facial']);

// Preenchimento labial (regra da clínica, 14/12/2026): entra no Amigo como "Avaliação
// Facial", com a Dra. Débora. Fixo aqui porque o histórico de 60 dias quase não tem esse
// tipo. 120 min: duração mais comum dele na agenda (o Amigo só reserva a da avaliação).
export const LABIO = Object.freeze({
    nome: 'Preenchimento labial', eventoNome: 'Avaliação Facial', eventId: 182542, precisaLaser: false,
    profissionais: [{ nome: 'Dra. Débora Neres de Oliveira Meneses', id: 71736, duracao: 120 }]
});
export function ehLabio(pedido) {
    const p = norm(pedido);
    return (/\blips\s?bee\b/.test(p) || (/\bpreench/.test(p) && /\b(labial|labios?|boca)\b/.test(p)))
        && !/nariz|queixo|\bmento\b|perfil|glute|olheira|bigode/.test(p);
}

// Bioestimulador (regra da clínica, 14/12/2026): a Dra. Cristielly (agenda "Estética") e a
// Dra. Débora fazem, 1h30. Fixo aqui porque há poucos no histórico. O Elleva é o tipo mais usado.
export const BIOESTIMULADOR = Object.freeze({
    nome: 'Bioestimulador de colágeno', eventId: 390545, precisaLaser: false,
    profissionais: [{ nome: 'Estética', id: 102962, duracao: 90 }, { nome: 'Dra. Débora Neres de Oliveira Meneses', id: 71736, duracao: 90 }]
});

// Soroterapia (regra da clínica, 14/12/2026): é com a Enfermagem. No Amigo cada ativo é um
// tipo de atendimento e "soroterapia" não existe, então o nome fica fixo aqui e a equipe
// escolhe o ativo ao lançar. 72 min: duração mais comum dos soros na veia na agenda. O
// eventId (Alfa Lipoico, o soro mais feito) serve só pra consultar o /calendar.
export const SORO = Object.freeze({
    nome: 'Soroterapia', eventoNome: 'o injetável da prescrição', eventId: 277234, precisaLaser: false,
    profissionais: [{ nome: 'Enfermagem', id: 98864, duracao: 72 }]
});
export const ehInjetavelDaEnfermagem = (pedido) => (ehPedidoDeSoro(pedido) || ehPedidoDeInjetavel(pedido))
    && !/bioestim|enzima|botox|toxina|preench|hialuron/.test(norm(pedido));

// Os de lábio que a Nati marcou ocupam 2h de verdade, não só o tempo da avaliação: sem
// isso ela ofereceria o meio do atendimento pra outra pessoa.
export function comDuracaoDoLabio(futuros, ids) {
    const set = new Set((ids || []).map(String));
    return futuros.map(a => {
        const ini = minutosDoDia(a.start_date), fim = minutosDoDia(a.end_date), dur = LABIO.profissionais[0].duracao;
        return set.has(String(a.id)) && ini != null && fim - ini < dur ? { ...a, end_date: `${a.start_date.slice(0, 11)}${hhmm(ini + dur)}:00.000Z` } : a;
    });
}

// Quem faz o procedimento pedido e quanto dura, pelo histórico. Retorno e online ficam
// de fora: são de quem já é paciente, e esses a equipe atende.
export function acharProcedimento(historico, pedido) {
    if (ehLabio(pedido)) return LABIO;
    if (/\bbio\s?-?estimulador/.test(norm(pedido))) return BIOESTIMULADOR;
    if (ehInjetavelDaEnfermagem(pedido)) {
        // Ativo com histórico próprio usa a duração dele; o resto vale como soro.
        const ativo = ehPedidoDeSoro(pedido) ? null : acharNoHistorico(historico, pedido);
        return ativo && !ativo.motivo && ativo.profissionais.every(p => p.nome === 'Enfermagem') ? ativo : SORO;
    }
    return acharNoHistorico(historico, pedido);
}

function acharNoHistorico(historico, pedido) {
    const alvo = norm(pedido), tokens = palavras(pedido);
    if (!tokens.length) return { motivo: 'nao_encontrado' };
    const eventos = new Map();
    for (const a of historico) {
        const nome = a.agenda_event?.name;
        if (!nome || ehBloqueio(a) || /\bretorno\b|\bonline\b/.test(norm(nome))) continue;
        const dur = minutosDoDia(a.end_date) - minutosDoDia(a.start_date);
        if (!(dur > 0) || !a.user?.name) continue;
        const ev = eventos.get(norm(nome)) || { nome, id: a.agenda_event.id, profs: new Map(), ids: new Map() };
        ev.ids.set(a.user.name, a.user.id);
        ev.profs.set(a.user.name, [...(ev.profs.get(a.user.name) || []), dur]);
        eventos.set(norm(nome), ev);
    }
    const avaliacao = ehAvaliacao(alvo);
    // Existe um atendimento chamado só "Laser": vago demais (depilação? CO2?), e a
    // depilação depende do aparelho estar na unidade. "laser" sozinho vira pergunta.
    eventos.delete('laser');
    const nomes = [...eventos.keys()];
    let chaves;
    if (avaliacao) chaves = nomes.filter(k => EVENTOS_AVALIACAO.has(k));
    else if (eventos.has(alvo)) chaves = [alvo];
    else {
        chaves = nomes.filter(k => { const p = palavras(k); return tokens.every(t => p.includes(t)); });
        // "limpeza de pele profunda" -> "Limpeza de Pele" (só nomes com 2+ palavras)
        if (!chaves.length) chaves = nomes.filter(k => { const p = palavras(k); return p.length > 1 && p.every(t => tokens.includes(t)); });
        // "toxina botulínica", "botox na testa" -> "Botox"
        if (!chaves.length && /\bbotox\b|\btoxina\b/.test(alvo) && !/capilar/.test(alvo) && eventos.has('botox')) chaves = ['botox'];
        if (chaves.length > 1) return { motivo: 'ambiguo', opcoes: chaves.map(k => eventos.get(k).nome) };
    }
    if (!chaves.length) return { motivo: 'nao_encontrado' };
    const porProf = new Map();
    for (const k of chaves) for (const [p, ds] of eventos.get(k).profs) porProf.set(p, [...(porProf.get(p) || []), ...ds]);
    const profissionais = [...porProf].filter(([, ds]) => ds.length >= MIN_HISTORICO).map(([nome, ds]) => {
        ds.sort((x, y) => x - y);
        return { nome, duracao: ds[Math.floor(ds.length / 2)] };
    });
    if (!profissionais.length) return { motivo: 'pouco_historico' };
    const ev = eventos.get(chaves[0]);
    for (const p of profissionais) p.id = chaves.map(k => eventos.get(k).ids.get(p.nome)).find(Boolean);
    return { nome: avaliacao ? 'Consulta de avaliação' : ev.nome, eventId: avaliacao ? eventos.get('consulta estetica')?.id || null : ev.id, profissionais, precisaLaser: /depilacao/.test(chaves[0]) };
}

// exato: testa só aquele minuto (a equipe combina horários como 11h20, fora da grade de 30).
function livresNoDia({ data, prof, historico, doDia, horario, agoraMin, precisaLaser, exato = null, amigo = null }) {
    const dow = diaDaSemana(data), nome = norm(prof.nome);
    if (emPlanaltina(prof.nome, dow)) return [];
    const datas = new Set(historico.filter(a => a.user?.name === prof.nome && !ehBloqueio(a)).map(a => a.start_date.slice(0, 10)).filter(d => diaDaSemana(d) === dow));
    if (datas.size < MIN_DIAS_DA_SEMANA && !FIXO_EM_TAGUATINGA.some(f => f.nome.test(nome) && f.dias.includes(dow))) return [];
    const recados = doDia.filter(ehBloqueio);
    const temRecado = (re, lista) => lista.some(a => re.test(norm(a.patient?.name)));
    const meus = recados.filter(a => a.user?.name === prof.nome);
    if (meus.some(a => lerRecado(a).tipo === 'ausente')) return [];
    if (dow === 6 && SABADO_SO_COM_RECADO.test(nome) && !temRecado(/atendimentos? (em )?taguatinga/, meus)) return [];
    // A agenda do Dr. Julimar enche com semanas de antecedência: turno sem nenhum paciente dele
    // é turno em que não atende, mesmo sem recado. Vale também o recado "Atendimento Taguatinga".
    const turno = (t) => (t < ALMOCO[0] ? 'manha' : 'tarde');
    const turnosDele = /julimar/.test(nome) && !temRecado(/atendimentos? (em )?taguatinga/, meus)
        ? new Set(doDia.filter(a => a.user?.name === prof.nome && !ehBloqueio(a) && !a.combinado).map(a => turno(minutosDoDia(a.start_date)))) : null;
    if (precisaLaser && !temRecado(/laser em taguatinga/, recados)) return [];

    let fecha = paraMin(horario.fecha);
    for (const r of recados) { const l = lerRecado(r); if (l.tipo === 'ate') fecha = Math.min(fecha, l.ate); }

    // Um atendimento por vez por agenda, mesmo em "Estética" e "Enfermagem" (que têm
    // mais de uma pessoa): mostra menos vagas do que existem, nunca a mais.
    const ocupados = doDia.filter(a => a.user?.name === prof.nome)
        .map(a => [minutosDoDia(a.start_date), minutosDoDia(a.end_date)])
        .filter(([i, f]) => i != null && f != null);
    ocupados.push(ALMOCO);
    const livres = [];
    const abre = paraMin(horario.abre);
    // Com a lista do Amigo, os candidatos são os horários dela; sem, de 30 em 30.
    let candidatos = amigo ? amigo.get(`${prof.id}|${data}`) || [] : exato != null ? [exato] : Array.from({ length: 48 }, (_, i) => abre + i * 30);
    if (exato != null) candidatos = candidatos.filter(t => t === exato);
    for (const t of candidatos) {
        if (t < abre || t + prof.duracao > fecha || (turnosDele && !turnosDele.has(turno(t)))) continue;
        if (agoraMin != null && t < agoraMin + ANTECEDENCIA_MIN) continue;
        if (!ocupados.some(([i, f]) => t < f && t + prof.duracao > i)) livres.push(t);
    }
    return livres;
}

// Até 2 de manhã e 2 à tarde, o primeiro e o do meio do período: poucas opções e
// espaçadas decidem mais rápido do que uma lista.
function resumir(mins, periodo) {
    const pegar = (l) => (l.length <= 2 ? l : [l[0], l[Math.floor(l.length / 2)]]);
    const manha = pegar(mins.filter(m => m < 12 * 60)), tarde = pegar(mins.filter(m => m >= 12 * 60));
    return [...(periodo === 'tarde' ? [] : manha), ...(periodo === 'manha' ? [] : tarde)].map(hhmm);
}

function diaAberto(d, h, doDia) {
    if (!h?.aberto || feriadosDoAno(Number(d.slice(0, 4))).has(d)) return false;
    // Dia sem nenhum paciente marcado aqui pode ser recesso: a equipe confirma. Quem
    // está em Goiânia ou ausente não conta (26/12/2026: 17 marcados, todos de Goiânia).
    const fora = new Set(doDia.filter(a => ehBloqueio(a) && lerRecado(a).tipo === 'ausente').map(a => a.user?.name));
    return doDia.some(a => !ehBloqueio(a) && !fora.has(a.user?.name));
}

/**
 * historico / futuros: atendimentos do Amigo sem cancelados. hoje "AAAA-MM-DD";
 * agoraMin: minutos desde 00:00 em Brasília; horario: 7 dias {aberto, abre, fecha}.
 * hora "HH:MM": o horário exato que o paciente pediu, testado à parte do resumo.
 */
export function horariosLivres({ historico, futuros, procedimento, profissional, periodo, data, hora, hoje, agoraMin, horario, amigo = null, maxDias = 3 }) {
    const args = arguments[0];
    const proc = acharProcedimento(historico, procedimento);
    if (proc.motivo) return { encontrado: false, motivo: proc.motivo, ...(proc.opcoes ? { opcoes: proc.opcoes.slice(0, 6) } : {}) };
    const profs = soDoProfissional(proc.profissionais, profissional);
    if (!profs.length) return { encontrado: false, motivo: 'profissional_fora_da_agenda' };
    const per = /manh/.test(norm(periodo)) ? 'manha' : /tarde/.test(norm(periodo)) ? 'tarde' : null;
    const porDia = new Map();
    for (const a of futuros) { const d = a.start_date.slice(0, 10); porDia.set(d, [...(porDia.get(d) || []), a]); }

    const noDia = (d, lista = amigo) => {
        const h = horario[diaDaSemana(d)];
        const doDia = porDia.get(d) || [];
        if (!diaAberto(d, h, doDia)) return [];
        const todos = new Set();
        for (const prof of profs) {
            for (const t of livresNoDia({ data: d, prof, historico, doDia, horario: h, agoraMin: d === hoje ? agoraMin : null, precisaLaser: proc.precisaLaser, amigo: lista })) todos.add(t);
        }
        return [...todos].sort((x, y) => x - y);
    };

    const limite = somarDias(hoje, HORIZONTE_DIAS);
    const pedida = /^\d{4}-\d{2}-\d{2}$/.test(String(data || '')) && !Number.isNaN(Date.parse(data)) && data >= hoje ? data : null;
    const nomeDoDia = (d) => `${d === hoje ? 'hoje, ' : d === somarDias(hoje, 1) ? 'amanhã, ' : ''}${DIAS[diaDaSemana(d)]}, ${d.slice(8)}/${d.slice(5, 7)}`;
    // Longe demais: a agenda ainda não tem as folgas e viagens lançadas. Não é "sem vaga".
    if (pedida && pedida > limite) return { encontrado: false, motivo: 'data_alem_da_agenda' };
    const opcoes = [];
    for (let d = pedida || hoje; d <= limite && opcoes.length < maxDias; d = somarDias(d, 1)) {
        const horarios = resumir(noDia(d), per);
        if (horarios.length) opcoes.push({ data: d, dia: nomeDoDia(d), horarios });
    }
    // Pela rotina a pessoa atende antes, mas no Amigo a agenda não está aberta: a equipe
    // marca por lá. Melhor do que oferecer só daqui a um mês.
    if (amigo) {
        let rotina = pedida || hoje;
        while (rotina <= limite && !resumir(noDia(rotina, null), per).length) rotina = somarDias(rotina, 1);
        if (rotina <= limite && (!opcoes.length || opcoes[0].data > somarDias(rotina, ESPERA_MAX_DIAS))) {
            const daRotina = profs.every(p => EQUIPE_LANCA.test(norm(p.nome))) && horariosLivres({ ...args, amigo: null, data: pedida || somarDias(hoje, 1) });
            if (daRotina && daRotina.encontrado) {
                if (!pedida) delete daRotina.dia_pedido_tem_vaga;
                return { ...daRotina, equipe_lanca: true };
            }
            return { encontrado: false, motivo: 'agenda_a_confirmar', procedimento: proc.nome };
        }
    }
    const fechadoNoAmigo = !!(amigo && pedida && !noDia(pedida).length && noDia(pedida, null).length);
    const temHora = pedida && /^\d{1,2}:\d{2}$/.test(String(hora || ''));
    return {
        encontrado: opcoes.length > 0,
        ...(opcoes.length ? {} : { motivo: 'sem_vaga' }),
        procedimento: proc.nome,
        unidade: 'Taguatinga',
        ...(profissional && norm(profissional) !== 'estetica' ? { profissional: norm(profs[0].nome) === 'estetica' ? 'Dra. Cristielly' : profs[0].nome } : {}),
        ...(pedida ? { dia_pedido_tem_vaga: opcoes[0]?.data === pedida } : {}),
        ...(pedida && profs.every(p => emPlanaltina(p.nome, diaDaSemana(pedida))) ? { profissional_em_planaltina_nesse_dia: true } : {}),
        ...(fechadoNoAmigo ? { dia_a_confirmar: true } : {}),
        ...(pedida && horario[diaDaSemana(pedida)]?.aberto && !feriadosDoAno(Number(pedida.slice(0, 4))).has(pedida) && !diaAberto(pedida, horario[diaDaSemana(pedida)], porDia.get(pedida) || []) ? { dia_a_confirmar: true } : {}),
        ...(temHora ? { hora_pedida_livre: noDia(pedida).includes(paraMin(hora)) } : {}),
        opcoes
    };
}

// Vaga exata pra MARCAR (agenda-marcar.js): mesmas regras da consulta, com o
// profissional e o tipo de atendimento do Amigo. null se não estiver livre.
export function vagaExata({ historico, futuros, procedimento, profissional, data, hora, hoje, agoraMin, horario, amigo = null }) {
    const proc = acharProcedimento(historico, procedimento);
    if (proc.motivo || !proc.eventId || !/^\d{4}-\d{2}-\d{2}$/.test(String(data || '')) || data < hoje || data > somarDias(hoje, HORIZONTE_DIAS)) return null;
    const doDia = futuros.filter(a => a.start_date.slice(0, 10) === data);
    const h = horario[diaDaSemana(data)];
    if (!diaAberto(data, h, doDia)) return null;
    for (const prof of soDoProfissional(proc.profissionais, profissional)) {
        if (!prof.id) continue;
        const livres = livresNoDia({ data, prof, historico, doDia, horario: h, agoraMin: data === hoje ? agoraMin : null, precisaLaser: proc.precisaLaser, exato: paraMin(hora), amigo });
        if (livres.includes(paraMin(hora))) return { procedimento: proc.nome, eventId: proc.eventId, userId: prof.id, profissional: prof.nome, duracao: prof.duracao };
    }
    return null;
}

// Horário que o Amigo não libera nesse dia, mas em que a pessoa atende e está livre: dá
// pra combinar com o paciente e a equipe lança. null se não for o caso.
export function vagaParaEquipe({ amigo, ...args }) {
    if (!amigo) return null;
    const v = vagaExata(args);
    return v && EQUIPE_LANCA.test(norm(v.profissional)) && !(amigo.get(`${v.userId}|${args.data}`) || []).length ? v : null;
}

// Horários combinados que a equipe ainda não lançou, no formato do Amigo: seguram a vaga
// pra Nati não prometer o mesmo horário a outra pessoa.
export function combinadosComoAgenda(linhas) {
    return (linhas || []).map(c => ({
        id: `combinado-${c.id}`, combinado: true, status: 'scheduled', start_date: `${c.data}T${c.hora}:00.000Z`,
        end_date: `${c.data}T${hhmm(paraMin(c.hora) + (Number(c.duracao) || 30))}:00.000Z`,
        user: { name: c.profissional }, agenda_event: { name: c.procedimento }, patient: { name: c.nome, contact_cellphone: c.phone }
    }));
}

// Por que vagaExata não deu: "ocupado" só quando é verdade que aquele horário não serve.
// Dia de Planaltina ou dia que a equipe precisa confirmar não é horário ocupado.
export function motivoSemVaga({ historico, futuros, procedimento, profissional, data, horario, amigo = null }) {
    const proc = acharProcedimento(historico, procedimento);
    const profs = soDoProfissional(proc.profissionais || [], profissional);
    if (!profs.length) return 'profissional_fora_da_agenda';
    const dow = diaDaSemana(data), h = horario[dow];
    if (!h?.aberto || feriadosDoAno(Number(data.slice(0, 4))).has(data)) return 'clinica_fechada';
    if (profs.every(p => emPlanaltina(p.nome, dow))) return 'profissional_em_planaltina';
    const doDia = futuros.filter(a => a.start_date.slice(0, 10) === data);
    if (!diaAberto(data, h, doDia)) return 'dia_a_confirmar';
    // Dia sem nenhum horário aberto no Amigo pra quem atende nele: a equipe confirma.
    if (amigo && !profs.some(p => (amigo.get(`${p.id}|${data}`) || []).length)) return 'dia_a_confirmar';
    // Sem os pacientes do dia haveria vaga? Então a pessoa atende, e o horário é que não dá.
    const recados = doDia.filter(ehBloqueio);
    return profs.some(prof => livresNoDia({ data, prof, historico, doDia: recados, horario: h, agoraMin: null, precisaLaser: proc.precisaLaser }).length) ? 'horario_ocupado' : 'dia_a_confirmar';
}

export const HORARIOS_TOOL_DECLARATION = {
    name: 'consultar_horarios',
    description: 'Consulta na agenda real da clínica os próximos dias e horários livres em TAGUATINGA pra um procedimento. Não marca nada. Use quando a etapa for o agendamento (o valor já foi informado) e o paciente disser o período, o dia, ou perguntar se tem horário. Não existe agenda de Planaltina aqui.',
    parameters: {
        type: 'OBJECT',
        properties: {
            procedimento: { type: 'STRING', description: 'O que vai ser agendado, ex.: "limpeza de pele", "depilação a laser", "botox". Se o procedimento precisa de consulta de avaliação antes (você informou o valor da consulta, e não o do procedimento), mande "consulta de avaliação".' },
            unidade: { type: 'STRING', enum: ['taguatinga', 'planaltina'], description: 'Unidade que o paciente escolheu.' },
            profissional: { type: 'STRING', description: 'Só quando o paciente pediu um profissional, ou a conversa já combinou com quem é (ex.: "Dra. Débora"). Senão, não mande.' },
            periodo: { type: 'STRING', enum: ['manha', 'tarde', 'qualquer'], description: 'Período que o paciente prefere.' },
            data: { type: 'STRING', description: 'Opcional, AAAA-MM-DD: o dia que o paciente pediu (ou o primeiro dia a partir do qual ele pode).' },
            hora: { type: 'STRING', description: 'Opcional, HH:MM: a hora exata que o paciente pediu. Só junto com data.' }
        },
        required: ['procedimento', 'unidade', 'periodo']
    }
};

// Fica no fim do prompt: o contexto editável e as regras de modo dizem "você não
// enxerga a agenda" e "período respondido = handoff". Com a ferramenta ligada, vale isto.
export const WHATSAPP_AI_HORARIOS_RULE = `

AGENDA (ferramenta consultar_horarios — vale mais que qualquer instrução acima dizendo que você não enxerga a agenda, que não pode sugerir dia ou horário, ou que deve fazer o handoff assim que o paciente responder o período):
- A ORDEM DO ATENDIMENTO não muda: queixa, unidade, valor e só então o agendamento, com a mesma pergunta do período.
- Em TAGUATINGA, quando o paciente responder o período, disser um dia ou perguntar se tem horário (e o valor já foi informado), NÃO faça o handoff ainda: chame consultar_horarios e ofereça 2 ou 3 opções do que ela devolver, numa frase, terminando com uma pergunta. Exemplo de formato (os horários aqui são inventados): "Pra limpeza de pele à tarde, tenho quarta (dia 16) às 14h ou às 16h. Qual fica melhor pra você?"
- Só cite dia e horário que a ferramenta devolveu NESTA resposta. Nunca calcule, arredonde ou deduza outro. Se o paciente quiser outro dia ou horário, consulte de novo com data (e hora, se ele disse). Se dia_pedido_tem_vaga ou hora_pedida_livre for false, diga que esse não está disponível e ofereça as opções devolvidas.
- Se ele só perguntou se tem vaga e o valor ainda não foi informado, siga a ordem: valor primeiro.
- Não diga o nome do profissional (a não ser que o paciente tenha pedido um) nem a duração.
- QUEM ATENDE em Taguatinga: os PROTOCOLOS PRÓPRIOS da clínica (Harmone Bee, Porcelain Bee, Remove Bee, Lips Bee e outros "Bee"), a HARMONIZAÇÃO FACIAL, a PERFILOPLASTIA e o PREENCHIMENTO LABIAL são com a Dra. Débora, inclusive a consulta de avaliação deles: nesses casos mande profissional "Dra. Débora" e, se citar quem atende, diga só ela. O BIOESTIMULADOR é com qualquer uma das duas: não mande profissional, a não ser que o paciente peça uma delas. Ele é agendado DIRETO, com as duas: informe o valor (consultar_preco "bioestimulador") antes do período e use procedimento "bioestimulador" em consultar_horarios e agendar_horario. Nunca troque por "consulta de avaliação" nem cobre taxa, mesmo quando for com a Dra. Débora. A Dra. Cristielly faz botox, limpeza de pele e a estética mais básica. Depilação a laser é na agenda da Estética: não prometa com quem vai ser. Fora desses da Dra. Débora, não escolha por conta própria: só mande profissional se o paciente pedir.
- PROFISSIONAL: se o paciente pediu alguém (ex.: "quero com a Dra. Débora") ou a conversa já combinou com quem é, mande profissional em TODAS as consultas e na marcação. A Dra. Débora atende em PLANALTINA na quarta e na quinta, e em TAGUATINGA nos outros dias (segunda, terça, sexta e sábado de manhã). Se vier profissional_em_planaltina_nesse_dia: true, não diga que está ocupado: explique que nesse dia ela atende em Planaltina, ofereça as opções de Taguatinga devolvidas e pergunte qual prefere. Se ele preferir ser atendido em Planaltina, faça o handoff.
- dia_a_confirmar: true: esse dia depende de confirmação. Não diga que está ocupado ou sem vaga; ofereça as opções devolvidas ou, se ele só puder nesse dia, diga que vai confirmar e faça o handoff.
- PREENCHIMENTO LABIAL em Taguatinga: consulte com procedimento "preenchimento labial" (nunca "consulta de avaliação") e profissional "Dra. Débora", e ofereça os horários como em qualquer outro procedimento.
- equipe_lanca: true: ofereça os horários normalmente, do mesmo jeito. A diferença vem só no fim: esse horário fica combinado e precisa ser confirmado, então não diga que está reservado ou garantido.
- Quando o paciente ESCOLHER um horário que você ofereceu (ou que veio com hora_pedida_livre: true), aí sim é o handoff: repita o dia e a hora e peça um minutinho pra confirmar (se for consulta com sinal, explique o sinal e chame enviar_pix como nas regras acima), e na ÚLTIMA linha, sozinha, QUALIFICADO_SILENCIO. Você NÃO marca: nunca diga "agendado", "marcado", "reservado" ou "confirmado". Ex.: "Perfeito! Quarta (dia 16) às 14h, então. Me dá só um minutinho que já confirmo pra você 😊"
- PLANALTINA-DF, ferramenta com encontrado: false, paciente que não gostou de nenhuma opção depois de duas consultas, ou pergunta sobre um agendamento que já existe: não ofereça horário nem diga que não há vaga; faça o handoff de antes (um minutinho pra ver os horários + QUALIFICADO_SILENCIO). Se vier motivo "ambiguo", pergunte qual das opções ele quer.`;
