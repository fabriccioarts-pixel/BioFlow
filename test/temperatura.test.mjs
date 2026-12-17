import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// temperatura.js é script comum do navegador: roda num contexto isolado.
const ctx = {};
vm.runInNewContext(fs.readFileSync(new URL('../temperatura.js', import.meta.url), 'utf8'), { globalThis: ctx, window: ctx });
const t = (lead, agora) => { const r = ctx.leadTemperatura(lead, agora); return r && r.nivel; };

const AGORA = Date.parse('2026-12-17T15:00:00Z');
const ha = (h) => new Date(AGORA - h * 3600000).toISOString().slice(0, 19).replace('T', ' ');

test('qualificado pela Nati é quente', () => {
    assert.equal(t({ column: 'col-contatado', qualificado_em: ha(50), last_msg_at: ha(30) }, AGORA), 'quente');
    assert.equal(t({ column: 'col-contatado', tags: 'x,ia-qualificado', last_msg_at: ha(30) }, AGORA), 'quente');
});

test('quer agendar recente é quente; escreveu há pouco e espera resposta também', () => {
    assert.equal(t({ ia_situacao: 'quer_agendar', last_msg_at: ha(48), last_msg_direction: 'out' }, AGORA), 'quente');
    assert.equal(t({ ia_situacao: 'negociando', last_msg_at: ha(3), last_msg_direction: 'in' }, AGORA), 'quente');
});

test('dúvidas, vai pensar e achou caro na semana são mornos', () => {
    for (const s of ['negociando', 'vai_pensar', 'achou_caro']) {
        assert.equal(t({ ia_situacao: s, last_msg_at: ha(72), last_msg_direction: 'out' }, AGORA), 'morno', s);
    }
});

test('sumiu, nunca respondeu ou mais de 7 dias parado é frio', () => {
    assert.equal(t({ ia_situacao: 'sumiu', last_msg_at: ha(5), last_msg_direction: 'in' }, AGORA), 'frio');
    assert.equal(t({ ia_situacao: 'nunca_respondeu', last_msg_at: ha(2) }, AGORA), 'frio');
    assert.equal(t({ ia_situacao: 'negociando', last_msg_at: ha(24 * 9) }, AGORA), 'frio');
    assert.equal(t({ ia_situacao: 'quer_agendar', last_msg_at: ha(24 * 9) }, AGORA), 'frio');
    assert.equal(t({}, AGORA), 'frio');
});

test('sem interesse, pediu parar e fora do perfil são sem chance', () => {
    for (const s of ['sem_interesse', 'pediu_parar', 'fora_perfil']) {
        assert.equal(t({ ia_situacao: s, qualificado_em: ha(1), last_msg_at: ha(1) }, AGORA), 'sem', s);
    }
});

test('agendado, ganho, descartado e já paciente não têm temperatura', () => {
    assert.equal(t({ column: 'col-agendado', last_msg_at: ha(1) }, AGORA), null);
    assert.equal(t({ column: 'col-ganho' }, AGORA), null);
    assert.equal(t({ column: 'col-perdido', tags: 'descartado' }, AGORA), null);
    assert.equal(t({ ia_situacao: 'ja_paciente', last_msg_at: ha(1) }, AGORA), null);
});

test('traz rótulo, ordem e motivo', () => {
    const r = ctx.leadTemperatura({ ia_situacao: 'vai_pensar', last_msg_at: ha(30) }, AGORA);
    assert.equal(r.rotulo, 'Morno');
    assert.equal(r.ordem, 2);
    assert.match(r.motivo, /vai pensar/);
});
