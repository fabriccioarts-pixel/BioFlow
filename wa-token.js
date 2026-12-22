// Cifra do acesso (token da Meta) de um número que está em OUTRA empresa da
// Meta: o token principal do CRM não alcança esse número, então o dele é
// guardado no banco. AES-256-GCM com chave derivada do META_APP_SECRET, que só
// existe no servidor: quem ler o banco sozinho não consegue usar o acesso.
import crypto from 'crypto';

const chave = (segredo) => {
    if (!segredo) throw new Error('META_APP_SECRET não configurado no servidor.');
    return Buffer.from(crypto.hkdfSync('sha256', String(segredo), 'natuclinic-crm', 'wa-numero-token', 32));
};

// `dono` (phone_number_id) entra na autenticação: o valor de um número não
// serve se for copiado pra linha de outro.
export function cifrarToken(token, segredo, dono) {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', chave(segredo), iv);
    c.setAAD(Buffer.from(String(dono)));
    const corpo = Buffer.concat([c.update(String(token), 'utf8'), c.final()]);
    return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), corpo.toString('base64')].join('.');
}

export function decifrarToken(cifrado, segredo, dono) {
    const [v, iv, tag, corpo] = String(cifrado || '').split('.');
    if (v !== 'v1' || !iv || !tag || !corpo) throw new Error('Acesso guardado em formato desconhecido.');
    const d = crypto.createDecipheriv('aes-256-gcm', chave(segredo), Buffer.from(iv, 'base64'), { authTagLength: 16 });
    d.setAAD(Buffer.from(String(dono)));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(corpo, 'base64')), d.final()]).toString('utf8');
}
