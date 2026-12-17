// FIGURINHAS GUARDADAS (17/12/2026). A Meta apaga a mídia recebida depois de
// uns 30 dias, e o CRM só tinha o ID dela: as figurinhas antigas sumiam do
// painel. Agora o arquivo fica na tabela wa_figurinhas (base64; figurinha é
// pequena) e o painel/chat mostram a cópia guardada.
// Módulo puro: test/figurinhas.test.mjs.

// WhatsApp aceita até 100 KB (estática) e 500 KB (animada); folga pra não
// guardar coisa que não é figurinha.
export const FIGURINHA_MAX_BYTES = 600 * 1024;

export const SQL_CRIAR_FIGURINHAS = `CREATE TABLE IF NOT EXISTS wa_figurinhas (
    media_id TEXT PRIMARY KEY, hash TEXT NOT NULL, mime TEXT NOT NULL,
    data_base64 TEXT NOT NULL, criada_em TEXT DEFAULT CURRENT_TIMESTAMP, usada_em TEXT DEFAULT CURRENT_TIMESTAMP
)`;

export const SQL_GUARDAR_FIGURINHA = `INSERT INTO wa_figurinhas (media_id, hash, mime, data_base64) VALUES (?, ?, ?, ?)
    ON CONFLICT(media_id) DO UPDATE SET usada_em = CURRENT_TIMESTAMP`;

// ID numérico da Meta no caminho "/api/whatsapp/media/123.webp" (ou só "123.webp").
export function idDaFigurinha(caminho) {
    const m = /(?:^|\/)(\d{5,})\.webp(?:$|[?#])/i.exec(String(caminho || ''));
    return m ? m[1] : null;
}

export function pareceFigurinha(mime, bytes) {
    return /^image\/webp\b/i.test(String(mime || '')) && bytes > 0 && bytes <= FIGURINHA_MAX_BYTES;
}

// Lista do painel: primeiro as guardadas (uma por imagem, a mais recente),
// depois as das mensagens que ainda não foram guardadas. Sem repetir.
export function listaDoPainel(guardadas, caminhosDasMensagens, max = 60) {
    const lista = [], hashes = new Set(), ids = new Set();
    for (const g of Array.isArray(guardadas) ? guardadas : []) {
        if (!g || !g.media_id) continue;
        ids.add(String(g.media_id));
        if (hashes.has(g.hash)) continue;
        hashes.add(g.hash);
        lista.push(`/api/whatsapp/media/${g.media_id}.webp`);
    }
    for (const c of Array.isArray(caminhosDasMensagens) ? caminhosDasMensagens : []) {
        const id = idDaFigurinha(c);
        if (!id || ids.has(id)) continue;
        ids.add(id);
        lista.push(`/api/whatsapp/media/${id}.webp`);
    }
    return lista.slice(0, max);
}

// Como a Nati enxerga a figurinha no histórico: é reação/emoção, nunca foto
// do paciente pra avaliar (antes ia como "imagem que o paciente enviou").
export function ehFigurinhaMsg(raw) {
    return /^\[FILE:Figurinha\.webp\]/i.test(String(raw || ''));
}
export const FIGURINHA_ROTULO_IA = '(figurinha que o paciente mandou: é reação/emoção, como um emoji. Não é foto dele nem da pele; não comente o desenho nem avalie nada por ela, só leve em conta o tom)';
