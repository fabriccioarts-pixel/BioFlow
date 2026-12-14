import test from 'node:test';
import assert from 'node:assert/strict';
import { horariosLivres, acharProcedimento, lerRecado, feriadosDoAno, somarDias } from '../agenda-livre.js';

const H = [{ aberto: false }, ...Array(5).fill({ aberto: true, abre: '08:00', fecha: '18:00' }), { aberto: true, abre: '08:00', fecha: '12:00' }];
const at = (d, ini, fim, prof, ev, pac = 'Paciente') => ({ start_date: `${d}T${ini}:00.000Z`, end_date: `${d}T${fim}:00.000Z`, user: { name: prof }, agenda_event: { name: ev }, patient: { name: pac } });
const bloq = (d, ini, fim, prof, texto) => at(d, ini, fim, prof, 'AGENDA BLOQUEADA', texto);
const JUL = 'Dr. Julimar de Meneses Barbosa';
// 8 semanas, todo dia menos domingo. Hoje = segunda 14/12/2026, 09:00.
const historico = [];
for (let i = 1; i <= 56; i++) {
    const d = somarDias('2026-12-14', -i);
    if (new Date(d + 'T12:00Z').getUTCDay() === 0) continue;
    historico.push(at(d, '09:00', '10:30', 'Estética', 'Limpeza de Pele'), at(d, '11:00', '12:00', 'Estética', 'Depilação a Laser'),
        at(d, '09:00', '10:00', 'Estética', 'Consulta Estética'), at(d, '09:00', '09:20', JUL, 'Consulta Ortomolecular'));
}
const buscar = (futuros, o = {}) => horariosLivres({ historico, futuros, procedimento: 'limpeza de pele', periodo: 'qualquer', hoje: '2026-12-14', agoraMin: 540, horario: H, ...o });
const dia = (r, d) => (r.opcoes.find(o => o.data === d) || { horarios: [] }).horarios;

test('não oferece por cima de atendimento, no almoço, depois do fechamento nem em cima da hora', () => {
    const r = buscar([at('2026-12-14', '14:00', '16:00', 'Estética', 'Botox')]);
    assert.deepEqual(dia(r, '2026-12-14'), ['16:00', '16:30']);
});

test('recado curto de folga, férias ou Goiânia vale pro dia inteiro', () => {
    for (const t of ['Férias Dani', 'Folga JU', 'KEREN NÃO VAI ESTAR', 'DANI NÃO ESTARÁ', 'Atendimento em Goiânia', 'recado que ninguém conhece']) {
        assert.equal(lerRecado(bloq('2026-12-15', '08:00', '08:20', 'Estética', t)).tipo, 'ausente', t);
    }
    const r = buscar([bloq('2026-12-15', '08:00', '08:20', 'Estética', 'Folga JU'), at('2026-12-15', '09:00', '10:00', 'Estética', 'Botox')], { data: '2026-12-15' });
    assert.equal(r.encontrado, false);
});

test('bloqueio de horário normal ocupa só o próprio horário', () => {
    assert.equal(lerRecado(bloq('2026-12-15', '17:00', '18:00', JUL, 'Reunião Contabilidade On-line')).tipo, 'horario');
    const r = buscar([bloq('2026-12-15', '08:00', '18:00', 'Estética', 'Evento CO2'), at('2026-12-15', '09:00', '10:00', JUL, 'Consulta Ortomolecular')]);
    assert.equal(r.encontrado, false);
});

test('depilação a laser só em dia com o aparelho em Taguatinga', () => {
    const f = [at('2026-12-15', '09:00', '10:00', 'Estética', 'Botox'), at('2026-12-16', '09:00', '10:00', 'Estética', 'Botox'), bloq('2026-12-16', '08:00', '08:20', 'Estética', 'Laser em Taguatinga')];
    assert.deepEqual(buscar(f, { procedimento: 'depilação a laser' }).opcoes.map(o => o.data), ['2026-12-16']);
});

test('"Atendimentos até 12:00h" encerra o dia ao meio-dia', () => {
    const f = [bloq('2026-12-24', '08:00', '08:30', 'Estética', 'Atendimentos até 12:00h'), at('2026-12-24', '09:00', '09:20', JUL, 'Consulta Ortomolecular')];
    assert.ok(dia(buscar(f), '2026-12-24').length > 0);
    assert.ok(dia(buscar(f), '2026-12-24').every(h => h < '12:00'));
});

test('Dr. Julimar: nunca quinta, e sábado só com o recado de Taguatinga', () => {
    const f = [at('2026-12-17', '09:00', '10:00', 'Estética', 'Botox'), at('2026-12-19', '09:00', '10:00', 'Estética', 'Botox')];
    assert.equal(buscar(f, { procedimento: 'consulta ortomolecular' }).encontrado, false);
    const r = buscar([...f, bloq('2026-12-19', '08:00', '08:20', JUL, 'Atendimento Taguatinga')], { procedimento: 'consulta ortomolecular' });
    assert.deepEqual(r.opcoes.map(o => o.data), ['2026-12-19']);
});

test('feriado e dia sem nenhum paciente marcado não são oferecidos', () => {
    assert.ok(feriadosDoAno(2026).has('2026-04-03') && feriadosDoAno(2026).has('2026-06-04') && feriadosDoAno(2027).has('2027-02-09'));
    assert.equal(buscar([at('2026-12-25', '09:00', '10:00', JUL, 'X')]).encontrado, false);
    assert.equal(buscar([]).motivo, 'sem_vaga');
    const goiania = [bloq('2026-12-26', '08:00', '09:00', JUL, 'Atendimento em Goiânia'), at('2026-12-26', '09:00', '09:20', JUL, 'Consulta Ortomolecular')];
    assert.equal(buscar(goiania).encontrado, false);
});

test('procedimento: variação do nome, ambíguo, desconhecido e consulta de avaliação', () => {
    assert.equal(acharProcedimento(historico, 'Limpeza de pele profunda').nome, 'Limpeza de Pele');
    assert.equal(acharProcedimento(historico, 'consulta de avaliação').nome, 'Consulta de avaliação');
    assert.equal(acharProcedimento(historico, 'soroterapia').motivo, 'nao_encontrado');
    const extra = [...historico, at('2026-12-01', '09:00', '10:00', 'Estética', 'Laser CO2'), at('2026-12-01', '09:00', '10:00', 'Estética', 'Laser')];
    assert.equal(acharProcedimento(extra, 'laser').motivo, 'ambiguo');
    assert.equal(acharProcedimento(extra, 'laser co2').motivo, 'pouco_historico');
});

test('dia ou hora pedidos: diz se está livre e devolve os próximos', () => {
    const f = [bloq('2026-12-15', '08:00', '18:00', 'Estética', 'Evento'), at('2026-12-15', '09:00', '10:00', JUL, 'X'), at('2026-12-16', '09:00', '10:00', 'Estética', 'Botox')];
    const r = buscar(f, { data: '2026-12-15', periodo: 'tarde' });
    assert.equal(r.dia_pedido_tem_vaga, false);
    assert.equal(r.opcoes[0].data, '2026-12-16');
    assert.ok(r.opcoes[0].horarios.every(h => h >= '14:00'));
    assert.equal(buscar(f, { data: '2026-12-16', hora: '15:30' }).hora_pedida_livre, true);
    assert.equal(buscar(f, { data: '2026-12-16', hora: '09:00' }).hora_pedida_livre, false);
});
