// Cortesia da depilação a laser (aprovada pela Dra. em 18/12/2026): 1ª sessão de
// axila ou buço grátis pra quem nunca fez laser aqui, 1 por CPF.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ehCortesiaLaser, montarAtendimento, semMarcaNati, AGENDAR_TOOL_DECLARATION } from '../agenda-marcar.js';
import { CORTESIA_LASER, promessaDoAnuncioRule } from '../ia-anuncio.js';
import { montarHistorico } from '../agenda-historico.js';
import { laserFechamentoRule } from '../ia-abertura.js';

test('cortesia só pra axila ou buço', () => {
    assert.ok(ehCortesiaLaser('depilação a laser axila'));
    assert.ok(ehCortesiaLaser('Laser Buço'));
    assert.ok(!ehCortesiaLaser('depilação a laser virilha'));
    assert.ok(!ehCortesiaLaser('depilação a laser linha alba'));
    assert.ok(!ehCortesiaLaser('depilação a laser axila e virilha'));
    assert.ok(!ehCortesiaLaser('limpeza de pele'));
});

test('cadastro novo leva CORTESIA LASER no nome e a observação', () => {
    const vaga = { eventId: 1, userId: 2 };
    const base = { data: '2026-12-20', hora: '10:00', vaga, nome: 'Ana Lima', nascimento: '1994-07-15', phone: '5561977776666' };
    const p = montarAtendimento({ ...base, cortesia: true });
    assert.equal(p.patient.name, 'Ana Lima (Nati) CORTESIA LASER');
    assert.match(p.observation, /^CORTESIA: 1ª sessão de axila ou buço GRÁTIS/);
    assert.equal(semMarcaNati(p.patient.name), 'Ana Lima');
    assert.doesNotMatch(montarAtendimento(base).patient.name, /CORTESIA/);
    assert.ok(AGENDAR_TOOL_DECLARATION.parameters.properties.cortesia_laser);
});

test('oferta: axila ou buço, sem linha alba, pacote na sessão', () => {
    assert.match(CORTESIA_LASER, /AXILA ou de BUÇO/);
    assert.match(CORTESIA_LASER, /1 por CPF/);
    assert.match(CORTESIA_LASER, /Linha alba e outras regiões NÃO entram/);
    const r = promessaDoAnuncioRule('Converse conosco', 'Taguatinga, sua primeira depilação a laser vem com presente!');
    assert.match(r, /O PRESENTE DO ANÚNCIO É A CORTESIA/);
    assert.doesNotMatch(laserFechamentoRule(true), /protocolo de 10 sessões como o jeito de economizar/);
});

test('aba Agendamentos mostra a observação da cortesia', () => {
    const [i] = montarHistorico({
        atendimentos: [{ id: 9, start_date: '2026-12-20 10:00:00', status: 'scheduled', patient: { name: 'Ana Lima (Nati) CORTESIA LASER' }, agenda_event: { name: 'Laser Axilas' }, user: { name: 'Estética' } }],
        daNati: [{ attendance_id: '9', procedimento: 'Laser Axilas (CORTESIA 1ª sessão)', phone: '5561977776666' }], doCrm: [], combinados: []
    });
    assert.equal(i.paciente, 'Ana Lima');
    assert.match(i.observacao, /GRÁTIS \(não cobrar\)/);
});
