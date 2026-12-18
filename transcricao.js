// TRANSCRIÇÃO DE ÁUDIO DO CHAT (18/12/2026). O atendente clica em "Transcrever"
// num áudio e o Gemini devolve o texto. Só roda quando alguém pede (nada
// automático) e fica guardado: o mesmo áudio nunca é transcrito duas vezes.
// Também: contatos encaminhados (vCard do WhatsApp) viram linhas que o chat
// desenha como cartão. Módulo puro: test/transcricao.test.mjs.

export const SQL_CRIAR_TRANSCRICOES = `CREATE TABLE IF NOT EXISTS wa_transcricoes (
    msg_id TEXT PRIMARY KEY, texto TEXT NOT NULL, criada_em TEXT DEFAULT CURRENT_TIMESTAMP
)`;

export const PROMPT_TRANSCRICAO = 'Transcreva este áudio de WhatsApp em português do Brasil, palavra por palavra, como a pessoa falou. ' +
    'Só o texto falado: sem título, sem aspas, sem comentários e sem descrever sons. ' +
    'Se não houver fala ou não der para entender, responda exatamente: [sem fala]';

// De onde tirar o áudio da mensagem: mídia da Meta (recebido) ou data URL (enviado pelo CRM).
export function origemDoAudio(raw) {
    const s = String(raw || '');
    const meta = s.match(/\/api\/whatsapp\/media\/(\d+)\.(ogg|oga|opus|mp3|m4a|amr|aac|wav|webm)/i);
    if (meta) return { tipo: 'meta', mediaId: meta[1] };
    const data = s.match(/data:(audio\/[a-z0-9.+-]+)(?:;[^,]*)?;base64,([A-Za-z0-9+/=]+)/i);
    if (data) return { tipo: 'data', mimeType: data[1].toLowerCase(), data: data[2] };
    return null;
}

export function textoDaResposta(json) {
    const t = (json?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
    return t.replace(/^["“]|["”]$/g, '').trim();
}

// Contatos do webhook (type "contacts") -> uma linha "👤 [Contato: Nome - +55...]" por contato.
export function linhasDeContatos(contatos) {
    const lista = Array.isArray(contatos) ? contatos : [];
    const linhas = lista.map(c => {
        const nome = String(c?.name?.formatted_name || [c?.name?.first_name, c?.name?.last_name].filter(Boolean).join(' ') || 'Contato')
            .replace(/[\[\]\n]/g, ' ').trim() || 'Contato';
        const tel = String(c?.phones?.[0]?.phone || c?.phones?.[0]?.wa_id || '').replace(/[\[\]\n]/g, '').trim();
        return `👤 [Contato: ${nome}${tel ? ` - ${tel}` : ''}]`;
    });
    return linhas.length ? linhas.join('\n') : '👤 [Contato: Contato]';
}
