// Vários números da clínica no mesmo CRM (o atual, só na API, e os que entram
// por coexistência: número que continua no app WhatsApp Business do celular).
//
// Funções puras: transformam os webhooks de coexistência da Meta em linhas do
// banco. Quem grava e envia é o api-server.js.
//   - smb_message_echoes: o que alguém mandou pelo celular  -> mensagem 'out'
//   - history:            conversas antigas do celular        -> mensagens in/out
//   - smb_app_state_sync: contatos salvos no celular          -> nome do contato
//   - account_update:     número desconectado/reconectado

export const CAMPOS_COEXISTENCIA = ['smb_message_echoes', 'history', 'smb_app_state_sync', 'account_update'];

// Marcador de mídia antiga do histórico que a Meta ainda não mandou (ou não manda:
// só vem arquivo de mídia dos últimos 14 dias).
export const MIDIA_HISTORICO = '[Mídia do histórico do celular]';

const soDigitos = (s) => String(s || '').replace(/\D/g, '');

export function tsDaMeta(ts) {
    const n = parseInt(ts, 10);
    const d = Number.isFinite(n) && n > 0 ? new Date(n * 1000) : new Date();
    return d.toISOString().slice(0, 19).replace('T', ' ');
}

// Mesmo formato que o webhook de mensagens recebidas já grava ([FILE:...] etc.),
// pra o chat, a lista e a Nati lerem do jeito de sempre.
export function corpoDaMensagemWa(m) {
    if (!m || typeof m !== 'object') return '';
    const t = m.type;
    const cap = (o) => (o && o.caption ? `[CAPTION:${o.caption}]` : '');
    if (t === 'text') return (m.text && m.text.body) || '';
    if (t === 'image') return m.image && m.image.id ? `[FILE:Imagem.jpg]/api/whatsapp/media/${m.image.id}.jpg${cap(m.image)}` : MIDIA_HISTORICO;
    if (t === 'audio' || t === 'voice') {
        const a = m.audio || m.voice;
        return a && a.id ? `[FILE:Áudio.ogg]/api/whatsapp/media/${a.id}.ogg` : MIDIA_HISTORICO;
    }
    if (t === 'video') return m.video && m.video.id ? `[FILE:Vídeo.mp4]/api/whatsapp/media/${m.video.id}.mp4${cap(m.video)}` : MIDIA_HISTORICO;
    if (t === 'document') {
        const d = m.document || {};
        if (!d.id) return MIDIA_HISTORICO;
        const nome = d.filename || 'Documento';
        const ext = nome.includes('.') ? nome.split('.').pop() : 'bin';
        return `[FILE:${nome}]/api/whatsapp/media/${d.id}.${ext}`;
    }
    if (t === 'sticker') return m.sticker && m.sticker.id ? `[FILE:Figurinha.webp]/api/whatsapp/media/${m.sticker.id}.webp` : MIDIA_HISTORICO;
    if (t === 'reaction') return `[Reagiu com: ${(m.reaction && m.reaction.emoji) || ''}]`;
    if (t === 'location') {
        const l = m.location || {};
        return `📍 [Localização: ${l.name || l.address || 'Ver no mapa'}]\nLink: https://www.google.com/maps?q=${l.latitude},${l.longitude}`;
    }
    if (t === 'contacts') {
        const c = (m.contacts || [])[0];
        const nome = c ? ((c.name && (c.name.formatted_name || c.name.first_name)) || 'Contato') : 'Contato';
        const tel = c && c.phones && c.phones[0] ? c.phones[0].phone : '';
        return `👤 [Contato: ${nome} ${tel ? `- ${tel}` : ''}]`;
    }
    if (t === 'button') return (m.button && m.button.text) || '[Clicou em um botão]';
    if (t === 'interactive') {
        const i = m.interactive || {};
        return (i.button_reply && i.button_reply.title) || (i.list_reply && i.list_reply.title) || '[Resposta interativa]';
    }
    if (t === 'media_placeholder') return MIDIA_HISTORICO;
    return `[Mensagem do tipo: ${t || 'desconhecido'}]`;
}

// Mensagem à qual esta se refere: numa reação, a mensagem que recebeu o emoji
// (reaction.message_id); numa resposta, a mensagem citada (context.id).
export function alvoDaMensagemWa(m) {
    if (!m) return null;
    if (m.type === 'reaction' && m.reaction && m.reaction.message_id) return m.reaction.message_id;
    return (m.context && m.context.id) || null;
}

// Mensagens que alguém mandou pelo app do celular (ou WhatsApp Web ligado a ele).
export function linhasDoEco(value) {
    const biz = (value && value.metadata && value.metadata.phone_number_id) || null;
    return ((value && value.message_echoes) || [])
        .filter(m => m && m.id && (m.to || m.to_user_id))
        .map(m => ({
            id: m.id,
            phone: soDigitos(m.to) || String(m.to_user_id),
            direction: 'out',
            message: corpoDaMensagemWa(m),
            status: 'sent',
            sent_by: 'celular',
            quoted_id: alvoDaMensagemWa(m),
            timestamp: tsDaMeta(m.timestamp),
            biz_phone_id: biz,
        }));
}

const STATUS_HIST = { READ: 'read', DELIVERED: 'delivered', SENT: 'sent', PLAYED: 'read', ERROR: 'failed', PENDING: 'sent' };

// Histórico de conversas do celular (até 6 meses, só conversas 1:1).
// Retorna { linhas, recusado, progresso, fase }.
export function linhasDoHistorico(value) {
    const biz = (value && value.metadata && value.metadata.phone_number_id) || null;
    const numClinica = soDigitos(value && value.metadata && value.metadata.display_phone_number);
    const out = { linhas: [], recusado: false, progresso: null, fase: null };
    for (const h of (value && value.history) || []) {
        if (h && Array.isArray(h.errors) && h.errors.some(e => Number(e.code) === 2593109)) out.recusado = true;
        if (h && h.metadata) {
            if (h.metadata.progress != null) out.progresso = Math.max(out.progresso || 0, Number(h.metadata.progress) || 0);
            if (h.metadata.phase != null) out.fase = h.metadata.phase;
        }
        for (const th of (h && h.threads) || []) {
            const contato = soDigitos(th && th.id);
            if (!contato) continue;
            for (const m of (th && th.messages) || []) {
                if (!m || !m.id) continue;
                const de = soDigitos(m.from);
                const daClinica = de ? (numClinica ? de === numClinica : de !== contato) : false;
                const st = m.history_context && m.history_context.status;
                out.linhas.push({
                    id: m.id,
                    phone: contato,
                    direction: daClinica ? 'out' : 'in',
                    message: corpoDaMensagemWa(m),
                    status: daClinica ? (STATUS_HIST[String(st || '').toUpperCase()] || 'sent') : 'read', // antiga: não conta como não lida
                    sent_by: daClinica ? 'celular' : null,
                    quoted_id: alvoDaMensagemWa(m),
                    timestamp: tsDaMeta(m.timestamp),
                    biz_phone_id: biz,
                });
            }
        }
    }
    return out;
}

// Contatos salvos no celular: [{ phone, nome, removido }]
export function contatosDoSync(value) {
    const out = [];
    for (const s of (value && value.state_sync) || []) {
        if (!s || s.type !== 'contact' || !s.contact) continue;
        const phone = soDigitos(s.contact.phone_number);
        if (!phone) continue;
        out.push({
            phone,
            nome: String(s.contact.full_name || s.contact.first_name || '').trim(),
            removido: s.action === 'remove',
        });
    }
    return out;
}

// account_update: o que aconteceu com o número. null = evento que não importa aqui.
export function estadoDaConta(value) {
    const ev = String((value && value.event) || '').toUpperCase();
    if (ev === 'PARTNER_REMOVED' || ev === 'ACCOUNT_OFFBOARDED') return 'desconectado';
    if (ev === 'ACCOUNT_RECONNECTED') return 'conectado';
    return null;
}

// Divide linhas em lotes pra INSERT de várias linhas (o D1 aceita até 100
// parâmetros por consulta).
export function emLotes(linhas, colunas, maxParams = 100) {
    const porLote = Math.max(1, Math.floor(maxParams / colunas));
    const lotes = [];
    for (let i = 0; i < linhas.length; i += porLote) lotes.push(linhas.slice(i, i + porLote));
    return lotes;
}

// Etiqueta curta do número pra mostrar no CRM: o nome dado pela equipe ou o
// final do telefone.
// Decisão da clínica (22/12/2026): fluxos e follow-up automático só atuam no número
// principal. A Nati também, a menos que seja liberada no número (wa_numeros.nati).
export function numeroSoDaEquipe(bizPhoneId, padrao) {
    const b = String(bizPhoneId || '').trim(), p = String(padrao || '').trim();
    return !!b && !!p && b !== p;
}

export function rotuloDoNumero(n) {
    if (!n) return '';
    if (n.nome && String(n.nome).trim()) return String(n.nome).trim();
    const d = soDigitos(n.display_phone);
    return d ? '…' + d.slice(-4) : 'Número';
}
