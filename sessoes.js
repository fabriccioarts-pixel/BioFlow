// SESSÕES DO LOGIN (18/12/2026). Cada login vira uma linha em crm_sessoes e o
// cookie leva o id dela (sid). Assim dá pra encerrar uma sessão na hora: sair,
// trocar a senha, o admin mudar o cargo/senha ou excluir a pessoa, ou
// "sair de todos os aparelhos". A mesma tabela é o histórico de acessos.
// Funções puras testadas em test/sessoes.test.mjs.

export const SQL_CRIAR_SESSOES = `CREATE TABLE IF NOT EXISTS crm_sessoes (
    id TEXT PRIMARY KEY, username TEXT NOT NULL,
    criada_em DATETIME DEFAULT CURRENT_TIMESTAMP, ultimo_uso DATETIME DEFAULT CURRENT_TIMESTAMP,
    ip TEXT, aparelho TEXT, encerrada_em DATETIME, motivo_fim TEXT
)`;
export const SQL_INDICE_SESSOES = 'CREATE INDEX IF NOT EXISTS idx_crm_sessoes_user ON crm_sessoes (username, criada_em)';
export const SQL_CRIAR_TENTATIVAS = `CREATE TABLE IF NOT EXISTS crm_login_falhas (
    id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT, ip TEXT, aparelho TEXT,
    quando DATETIME DEFAULT CURRENT_TIMESTAMP
)`;

// Rotas liberadas enquanto a pessoa ainda precisa trocar a senha do primeiro acesso.
export const ROTAS_DURANTE_TROCA = new Set(['/change-password', '/logout']);

// Quanto tempo cada instância do servidor confia no que leu da sessão antes de
// reler o banco. Encerrar uma sessão vale na hora na instância que encerrou e
// em até esse tempo nas outras.
export const SESSAO_CACHE_MS = 30 * 1000;
// "Último uso" é gravado no máximo a cada 5 min por sessão (poupa escrita no banco).
export const ULTIMO_USO_MS = 5 * 60 * 1000;

// IP de quem chamou, atrás do proxy da Vercel.
export function ipDaRequisicao(req) {
    const xf = String((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim();
    return (xf || (req.socket && req.socket.remoteAddress) || '').slice(0, 64);
}

// "Mozilla/5.0 (Windows NT 10.0; ...) Chrome/131..." -> "Chrome no Windows".
export function resumoAparelho(ua) {
    const s = String(ua || '');
    if (!s) return 'Aparelho desconhecido';
    const nav = /Edg\//.test(s) ? 'Edge'
        : /OPR\/|Opera/.test(s) ? 'Opera'
        : /SamsungBrowser/.test(s) ? 'Samsung Internet'
        : /Firefox\//.test(s) ? 'Firefox'
        : /Chrome\//.test(s) ? 'Chrome'
        : /Safari\//.test(s) ? 'Safari'
        : 'Navegador';
    const so = /iPhone/.test(s) ? 'iPhone'
        : /iPad/.test(s) ? 'iPad'
        : /Android/.test(s) ? 'Android'
        : /Windows/.test(s) ? 'Windows'
        : /Mac OS X|Macintosh/.test(s) ? 'Mac'
        : /Linux/.test(s) ? 'Linux'
        : '';
    return so ? `${nav} no ${so}` : nav;
}

// Linha do banco (sessão + usuário) -> sessão válida ou null.
export function sessaoValida(linha) {
    if (!linha || !linha.username || linha.encerrada_em) return null;
    return {
        id: linha.id,
        username: linha.username,
        role: linha.role || 'user',
        trocarSenha: Number(linha.must_change_password) === 1,
        ultimoUso: linha.ultimo_uso || null,
    };
}

// O "último uso" gravado é velho o bastante para regravar?
export function precisaGravarUso(ultimoUso, agora = Date.now()) {
    if (!ultimoUso) return true;
    const t = Date.parse(String(ultimoUso).replace(' ', 'T') + (/[zZ]|[+-]\d{2}:?\d{2}$/.test(ultimoUso) ? '' : 'Z'));
    return isNaN(t) || agora - t >= ULTIMO_USO_MS;
}
