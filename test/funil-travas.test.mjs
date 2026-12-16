import test from 'node:test';
import assert from 'node:assert/strict';
import { montarTravas, faixaDias, diasDesde } from '../funil-travas.js';

const AGORA = Date.parse('2026-12-16T15:00:00Z');
const dia = (n) => new Date(AGORA - n * 86400000).toISOString().slice(0, 19).replace('T', ' ');
const etapas = [
    { id: 'col-entrada', nome: 'Entrada' }, { id: 'col-contatado', nome: 'Em conversa' },
    { id: 'col-orcado', nome: 'Valor apresentado' }, { id: 'col-agendado', nome: 'Agendado' },
    { id: 'col-ganho', nome: 'Ganho' }, { id: 'col-perdido', nome: 'Follow Up' }
];
const base = { etapas, agora: AGORA, desdeAds: dia(60), mudouEm: new Map(), esperandoIds: new Set(), eventosAds: [], campanhaDoAd: new Map() };

test('faixas de dias sem conversa', () => {
    assert.deepEqual([0, 2, 3, 6, 7, 29, 30, 200].map(faixaDias), [0, 0, 1, 1, 2, 2, 3, 3]);
    assert.equal(diasDesde(dia(5), AGORA), 5);
    assert.equal(diasDesde(null, AGORA), null);
});

test('conta por etapa, esperando primeiro na lista e mediana', () => {
    const leads = [
        { id: 'a', column_id: 'col-orcado', created_at: dia(40), last_msg_at: dia(2), last_msg_direction: 'out' },
        { id: 'b', column_id: 'col-orcado', created_at: dia(40), last_msg_at: dia(10), last_msg_direction: 'in' },
        { id: 'c', column_id: 'col-orcado', created_at: dia(40), last_msg_at: dia(35) },
        { id: 'x', column_id: 'stg_outra', created_at: dia(1) }
    ];
    const r = montarTravas({ ...base, leads, esperandoIds: new Set(['b']) });
    const orc = r.etapas.find(e => e.id === 'col-orcado');
    assert.equal(orc.total, 3);
    assert.equal(orc.esperando, 1);
    assert.deepEqual(orc.faixas, [1, 0, 1, 1]);
    assert.equal(orc.mediana_dias, 10);
    assert.equal(orc.lista[0].id, 'b');
    assert.equal(orc.lista[0].esperando_ha_dias, 10);
    assert.equal(orc.lista[1].id, 'c');
    assert.equal(r.esperando_total, 1);
    assert.equal(r.esperando_mais_antiga_dias, 10);
});

test('funil dos anúncios usa etapa atual, parou_em e eventos', () => {
    const ref = (id) => JSON.stringify({ source_id: id });
    const leads = [
        { id: '1', column_id: 'col-entrada', created_at: dia(5), ad_referral: ref('ad1') },
        { id: '2', column_id: 'col-perdido', parou_em: 'col-orcado', created_at: dia(5), ad_referral: ref('ad1') },
        { id: '3', column_id: 'col-perdido', created_at: dia(5), ad_referral: ref('ad1') },
        { id: '4', column_id: 'col-ganho', created_at: dia(5), origem: 'Meta Ads: X' },
        { id: '5', column_id: 'col-ganho', created_at: dia(90), ad_referral: ref('ad1') },
        { id: '6', column_id: 'col-contatado', created_at: dia(5), origem: 'WhatsApp Orgânico' }
    ];
    const eventosAds = [{ lead_id: '3', detalhe: JSON.stringify({ de: 'col-agendado', para: 'col-perdido' }) }];
    const r = montarTravas({ ...base, leads, eventosAds, campanhaDoAd: new Map([['ad1', 'taguatinga']]) });
    assert.deepEqual(r.anuncios.passos, ['Chegaram', 'Conversaram', 'Receberam valor', 'Agendaram', 'Fecharam']);
    const tag = r.anuncios.campanhas.find(c => c.nome === 'taguatinga');
    assert.equal(tag.total, 3);
    assert.equal(tag.em_follow_up, 2);
    assert.deepEqual(tag.contagem, [3, 2, 2, 1, 0]);
    const sem = r.anuncios.campanhas.find(c => c.nome === 'Anúncio sem campanha identificada');
    assert.deepEqual(sem.contagem, [1, 1, 1, 1, 1]);
});
