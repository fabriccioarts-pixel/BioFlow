import test from 'node:test';
import assert from 'node:assert/strict';
import { SORO, acharProcedimento, ehInjetavelDaEnfermagem, horariosLivres, vagasDoAmigo, vagaParaEquipe } from '../agenda-livre.js';
import { quemAtende, AGENDAR_TOOL_DECLARATION } from '../agenda-marcar.js';

const at = (d, h, nome, dur, user = { id: 98864, name: 'Enfermagem' }) => ({ id: d + h + nome, status: 'scheduled', start_date: `${d}T${h}:00.000Z`,
    end_date: new Date(Date.parse(`${d}T${h}:00Z`) + dur * 6e4).toISOString(), user, agenda_event: { id: 9, name: nome }, patient: { name: 'Ana' } });
const historico = ['2026-11-17', '2026-11-24', '2026-12-01', '2026-12-08'].map(d => at(d, '10:00', 'Glutationa Injetável', 30));
const base = { historico, futuros: [at('2026-12-15', '08:00', 'Alfa Lipoíco Injetável', 72), at('2026-12-17', '10:00', 'X', 30)], hoje: '2026-12-14', agoraMin: 600,
    horario: Array.from({ length: 7 }, (_, d) => ({ aberto: d !== 0, abre: '08:00', fecha: '18:00' })), amigo: vagasDoAmigo([]) };

test('soroterapia e injetável são da Enfermagem', () => {
    assert.equal(acharProcedimento(historico, 'soroterapia energia'), SORO);
    assert.equal(acharProcedimento(historico, 'ferro injetável'), SORO);
    assert.equal(acharProcedimento(historico, 'glutationa injetável').profissionais[0].duracao, 30);
    assert.equal(quemAtende({ procedimento: 'soroterapia', profissional: 'Dra. Débora', textos: [] }), 'Enfermagem');
    for (const p of ['bioestimulador injetável', 'enzimas injetáveis', 'limpeza de pele', 'consulta ortomolecular']) assert.equal(ehInjetavelDaEnfermagem(p), false, p);
});

test('oferece só dia em que a Enfermagem atende e sem cruzar com outro paciente', () => {
    const r = horariosLivres({ ...base, procedimento: 'soroterapia', profissional: 'Enfermagem', periodo: 'manha' });
    assert.deepEqual([r.encontrado, r.equipe_lanca, r.opcoes.map(o => o.data)], [true, true, ['2026-12-15']]);
    assert.ok(r.opcoes[0].horarios.every(h => h >= '09:12' && h <= '10:48'), r.opcoes[0].horarios.join());
    const v = { ...base, procedimento: 'soroterapia', profissional: 'Enfermagem', data: '2026-12-15' };
    assert.equal(vagaParaEquipe({ ...v, hora: '09:00' }), null);
    assert.equal(vagaParaEquipe({ ...v, hora: '10:00' }).profissional, 'Enfermagem');
});

test('a marcação tem o campo da prescrição', () => {
    const p = AGENDAR_TOOL_DECLARATION.parameters;
    assert.equal(p.properties.tem_prescricao.type, 'BOOLEAN');
    assert.ok(p.required.length && !p.required.includes('tem_prescricao'));
});
