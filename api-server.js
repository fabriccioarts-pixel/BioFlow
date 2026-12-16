import express from 'express';
import dotenv from 'dotenv';
import multer from 'multer';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import QRCode from 'qrcode';
import ffmpeg from 'fluent-ffmpeg';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import webpush from 'web-push';
import { WHATSAPP_AI_NAO_REPETIR_RULE, perguntaPendenteRule } from './ia-anti-repeticao.js';
import { retomadaDaConversa, marcarRetomadaNoHistorico, retomadaRule } from './ia-retomada.js';
import { followupIaRule, limparTextoFollowup, rascunhoAindaValido, SEM_FOLLOWUP, FOLLOWUP_IA_PEDIDO, FOLLOWUP_IA_MODOS } from './followup-ia.js';
import { WHATSAPP_AI_FATOS_RULE } from './ia-fatos.js';
import { montarPrompt as perfilMontarPrompt, validarPerfil, perfilSemResposta, resumirPerfis, ESQUEMA_RESPOSTA as PERFIL_ESQUEMA, SITUACOES as PERFIL_SITUACOES } from './perfil-lead.js';
import { AGENTES, ETAPAS, ETAPAS_QUE_O_AGENTE_MOVE, TELAS, FERRAMENTAS as AGENTE_FERRAMENTAS, limparFiltros, leadPassaFiltro, descreverFiltros, validarTemplate, componentesDoTemplate, parseTags as agenteParseTags, promptDoAgente } from './agente-gestor.js';
import { respostaPrecoParaIa, valorAntesDeAgendarRule, separarHandoff, formatarReais, podeInformarValor, CONSULTA_AVALIACAO } from './ia-valor.js';
import { ehPedidoDeSoro, ehPedidoDeInjetavel, respostaSoroterapiaParaIa, foraDeLinha } from './ia-soroterapia.js';
import { lerJsonDaIa, recuoAposErro } from './ia-json.js';
import { iaRelClassificar, iaRelTs, IA_REL_ORDEM } from './ia-relatorio.js';
import { pediuParaParar } from './followup-optout.js';
import { pediuExclusaoDeDados, RESPOSTA_PEDIDO_EXCLUSAO } from './pedido-exclusao.js';
import { decidirEsperaIa, horarioDaResposta, RITMO_IA_PADRAO } from './ia-ritmo.js';
import { deveReativarPorTemplate } from './reativacao-template.js';
import { formatoWhatsapp } from './formato-whatsapp.js';
import { montarPedidoEnquete, textoEnqueteHistorico, montarPedidoEvento, textoEventoHistorico } from './wa-interativo.js';
import { CAMPOS_COEXISTENCIA, MIDIA_HISTORICO, alvoDaMensagemWa, linhasDoEco, linhasDoHistorico, contatosDoSync, estadoDaConta, emLotes, rotuloDoNumero } from './wa-numeros.js';
import { separarEsperando } from './conversas-esperando.js';
import { pastaCaminho, quaseIgual, expandirSinonimos, MEDIA_TOKENS_FRACOS, idadeDaFoto, pontosIdade, regiaoIncompativel, mesmaRegiaoDoCorpo } from './media-match.js';
import { norm as normSuplemento, limparFicha, lerFoto } from './suplementos-busca.js';
import { bloqueioNoHorario, horaTexto } from './agenda-bloqueio.js';
import { montarHistorico, periodoValido } from './agenda-historico.js';
import { WHATSAPP_AI_COMBINAR_RULE, protocoloTaxaLabio, semMarcaNati, telefoneAmigo, mesmoPrimeiroNome, quemAtende, ehConsultaAvaliacao, mesmoProcedimento, procedimentoFoiFalado, validarDadosPaciente, horaFoiFalada, agendamentoDoFone, pacienteExistente, montarAtendimento, AGENDAR_TOOL_DECLARATION, WHATSAPP_AI_AGENDAR_RULE, WHATSAPP_AI_TAXA_RESERVA_RULE, PROTOCOLO_TOOL_DECLARATION, PROTOCOLO_TAXA_ATALHO, PROTOCOLO_TAXA_PADRAO, protocoloJaEnviado } from './agenda-marcar.js';
import { comAusencias, ehInjetavelDaEnfermagem, vagaParaEquipe, combinadosComoAgenda, vagasDoAmigo, comDuracaoDoLabio, ehLabio, LABIO, acharProcedimento, horariosLivres, motivoSemVaga, vagaExata, somarDias, HORARIOS_TOOL_DECLARATION, WHATSAPP_AI_HORARIOS_RULE, HORIZONTE_DIAS, HISTORICO_DIAS } from './agenda-livre.js';
import { regraDddParaIa } from './ddd-regiao.js';
import { respostaBioestimuladorParaIa, respostaGrupoParaIa, respostaDepilacaoParaIa } from './ia-grupos-preco.js';
import { promessaDoAnuncioRule } from './ia-anuncio.js';
import { compraDoAtendimento } from './capi-atendimento.js';
import { aberturaRule, ehPrimeiraResposta, PRECO_EM_DEGRAUS_RULE, LASER_DESCOBERTA_RULE } from './ia-abertura.js';
import { WHATSAPP_AI_ADIAMENTO_RULE, ehReacaoPositiva, ehPropostaDeRetorno, mensagemDeConfirmacao, pedidoDeRetorno, varsDoTemplateRetorno } from './ia-retorno.js';
import { WHATSAPP_AI_PARCELAMENTO_RULE } from './ia-parcelamento.js';
import { oportunidadeDoTexto, ultimaOfertaDaConversa } from './ia-oportunidade.js';
import { ETAPAS_DA_IA, ORDEM_AUTOMATICA, ORDEM_DO_FUNIL, ETAPAS_NOVAS, etapaPelaConversa, proximaEtapa, destinoAoVoltar, encaixarEtapasNovas, renomearPadrao } from './ia-funil.js';
import { gerarPixCopiaECola, normalizarChavePix, montarPedidoPixWhatsapp } from './pix.js';
import { PIX_TOOL_DECLARATION, whatsappAiPixRule, validarPixDaIa, valoresPermitidos, valorDoPixNoHistorico } from './ia-pix.js';

ffmpeg.setFfmpegPath(ffmpegInstaller.path);

// Confirma no boot que o binário do ffmpeg existe e é executável — a conversão de
// áudio pra "voice note" do WhatsApp depende dele. Se faltar (ex.: bundle da
// Vercel não incluiu o binário), a gravação ainda é enviada, mas como anexo
// comum, e sem esse log ninguém descobre o porquê.
try {
    fs.accessSync(ffmpegInstaller.path, fs.constants.X_OK);
    console.log('[audio] ffmpeg disponível em', ffmpegInstaller.path);
} catch (e) {
    console.warn('[audio] ffmpeg NÃO disponível/executável em', ffmpegInstaller.path,
        '— gravações de voz serão enviadas como anexo, sem forma de onda nativa. Detalhe:', e.message);
}

// Sem estes handlers, QUALQUER erro solto (ex.: um 'error' de EventEmitter sem
// listener na conversão de áudio / upload) derruba o processo inteiro — e aí
// TODAS as conexões (SSE do kanban, polling do chat) caem com ERR_CONNECTION_RESET.
// Aqui a gente loga e mantém o servidor de pé.
process.on('uncaughtException', (err) => {
    console.error('!! uncaughtException — servidor mantido vivo:', err);
});
process.on('unhandledRejection', (reason) => {
    console.error('!! unhandledRejection — servidor mantido vivo:', reason);
});

// Configura o dotenv para ler o arquivo .env
dotenv.config();

const app = express();
// Necessário pra identificar o IP real do cliente atrás do proxy da Vercel/cloudflared
// (senão o rate limiting abaixo trataria todo mundo como se viesse do mesmo IP).
app.set('trust proxy', 1);

// Guarda o corpo bruto (antes do parse) em req.rawBody — necessário para
// recalcular o HMAC da assinatura do webhook da Meta.
app.use(express.json({ limit: '50mb', verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(cookieParser());

// Instrumentação temporária: loga só as requisições "pesadas" (>800ms), pra
// achar o que está consumindo o Fluid Active CPU do Vercel sem depender da
// Observability paga — isso aparece de graça no log normal de qualquer plano.
// Remover depois de identificar o suspeito.
app.use((req, res, next) => {
    const _t0 = Date.now();
    res.on('finish', () => {
        const ms = Date.now() - _t0;
        if (ms > 800) console.log(`[slow] ${req.method} ${req.path} — ${ms}ms`);
    });
    next();
});

// Rate limiting básico — protege contra flood/força bruta.
// Limite geral generoso de propósito: várias pessoas da clínica usam o sistema
// atrás do mesmo IP do escritório, e o polling de notificações (a cada 10s)
// já soma ~90 requisições/15min só de uma aba aberta.
const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    // 2000 parecia generoso mas na prática cada aba aberta já soma sozinha uns 450-550
    // requisições/15min só de polling de fundo (kanban a cada 5s, chat a cada 6s, heartbeat
    // a cada 30s, notificações a cada 10s) — com a clínica toda atrás do mesmo IP do
    // escritório, isso estourava o limite rápido mesmo sem nenhum uso "pesado" de verdade.
    limit: 8000,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas requisições. Tente novamente em alguns minutos.' }
});
app.use('/api', apiLimiter);

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas tentativas de login. Tente novamente em alguns minutos.' }
});

const webhookLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false
});

// O link curto de campanha (/r/:slug) é público de propósito (QR code em panfleto), mas
// fica fora do /api então não pegava o apiLimiter geral — sem isso, dava pra martelar ele
// sem limite nenhum só pra poluir o contador de "scans" de uma campanha.
const shortLinkLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas requisições. Tente novamente em alguns instantes.' }
});

// Serve a pasta atual como arquivos estáticos (Frontend) apenas localmente
if (!process.env.VERCEL) {
    app.use(express.static(process.cwd()));
}

// ==========================================
// NORMALIZAÇÃO DE TELEFONE (evita leads duplicados pro mesmo número)
// ==========================================
// Formato canônico: só dígitos, sempre com DDI 55 e sempre com o 9º dígito do
// celular (ex: 5561996351852). Sem isso, o mesmo número pode ficar salvo de
// formas diferentes (com/sem 55, com/sem o 9) e virar leads separados.
function normalizePhoneBR(raw) {
    let digits = String(raw || '').replace(/\D/g, '');
    if (!digits) return '';
    if (!digits.startsWith('55')) digits = '55' + digits;
    // 55 + DDD(2) + local de 8 dígitos → celular sem o 9º dígito, adiciona
    if (digits.length === 12) {
        const ddd = digits.slice(2, 4);
        const local = digits.slice(4);
        digits = '55' + ddd + '9' + local;
    }
    return digits;
}

// Todas as formas equivalentes que esse número pode estar salvo no banco
// (dados antigos podem não estar no formato canônico).
function phoneVariants(raw) {
    const canonical = normalizePhoneBR(raw);
    const variants = new Set();
    if (canonical) variants.add(canonical);

    const rawDigits = String(raw || '').replace(/\D/g, '');
    if (rawDigits) variants.add(rawDigits);

    if (canonical.length === 13) {
        const ddd = canonical.slice(2, 4);
        const local9 = canonical.slice(4);
        if (local9.startsWith('9')) {
            const sem9 = '55' + ddd + local9.slice(1);
            variants.add(sem9);
            variants.add(sem9.replace(/^55/, ''));
        }
    }
    variants.add(canonical.replace(/^55/, ''));

    return Array.from(variants).filter(Boolean);
}

// Alterna o 9º dígito de um celular BR (com <-> sem). Usado pra retry no erro
// 131026 da Meta: o wa_id que vem no webhook nem sempre é a forma que a Cloud
// API aceita pra ENVIO (inconsistência histórica do nono dígito no Brasil).
// Retorna null se não for um número BR reconhecível.
function toggleBR9(raw) {
    const d = String(raw || '').replace(/\D/g, '');
    if (!d.startsWith('55')) return null;
    const rest = d.slice(2);
    // com 9: 55 + DDD(2) + 9 + 8 dígitos (13 no total) -> remove o 9
    if (rest.length === 11 && rest[2] === '9') return '55' + rest.slice(0, 2) + rest.slice(3);
    // sem 9: 55 + DDD(2) + 8 dígitos (12 no total) -> adiciona o 9
    if (rest.length === 10) return '55' + rest.slice(0, 2) + '9' + rest.slice(2);
    return null;
}

// POST pro endpoint de mensagens da Meta, com retry no 131026 ("Message
// undeliverable"): se o número é um celular BR, repete UMA vez alternando o 9º
// dígito. Retorna { ok, resultJson, usedTo, switched } — usedTo é a forma que
// efetivamente funcionou (pode diferir do 'to' pedido).
async function postMetaMessage(phone_id, token, data) {
    const url = `https://graph.facebook.com/v20.0/${phone_id}/messages`;
    const doPost = async (payload) => {
        const r = await fetch(url, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        const j = await r.json().catch(() => ({}));
        return { r, j };
    };

    const first = await doPost(data);
    if (first.r.ok) return { ok: true, resultJson: first.j, usedTo: data.to, switched: false };

    const err = first.j && first.j.error;
    const undeliverable = (err && err.code === 131026) || /undeliverable/i.test((err && err.message) || '');
    const alt = undeliverable ? toggleBR9(data.to) : null;
    if (alt && alt !== data.to) {
        console.warn(`Meta 131026 pra ${data.to} — retry com ${alt}`);
        const retry = await doPost({ ...data, to: alt });
        if (retry.r.ok) return { ok: true, resultJson: retry.j, usedTo: alt, switched: true };
        return { ok: false, resultJson: retry.j, usedTo: alt, switched: false };
    }
    return { ok: false, resultJson: first.j, usedTo: data.to, switched: false };
}

// Quando a Meta aceitou o envio numa forma de número diferente da que estava
// salva (retry do 9º dígito, ou wa_id canônico devolvido em contacts[0].wa_id),
// migra o histórico do chat e o telefone do lead pra essa forma — assim os
// próximos envios já vão direto, sem o erro + retry, e a conversa não racha em
// dois threads.
async function migrateChatPhone(oldTo, newTo) {
    if (!newTo || newTo === oldTo) return;
    try {
        await queryD1('UPDATE wa_messages SET phone = ? WHERE phone = ?', [newTo, oldTo]);
        const cv = phoneVariants(oldTo);
        await queryD1(`UPDATE leads SET telefone = ? WHERE telefone IN (${cv.map(() => '?').join(', ')})`, [newTo, ...cv]);
        console.log(`WhatsApp: número migrado de ${oldTo} para ${newTo} (forma aceita pela Meta).`);
    } catch (e) { console.error('Falha ao migrar número do chat:', e.message); }
}

// ==========================================
// AUTENTICAÇÃO (SESSÃO VIA COOKIE JWT)
// ==========================================
// Protege toda a API por padrão. Só ficam de fora:
// - /api/login (é como a sessão começa a existir)
// - /api/ping (health check)
// - /api/whatsapp/webhook (chamado pelos servidores da Meta, não pelo navegador logado;
//   o GET usa o verify_token do handshake, o POST precisa de validação de assinatura
//   HMAC própria — ver observação no handler abaixo)
// Montado via app.use('/api', requireAuth) — dentro do middleware, req.path já vem
// SEM o prefixo /api (o Express remove o trecho do mount point), por isso a lista
// abaixo usa os caminhos relativos ao mount.
const PUBLIC_API_PATHS = new Set(['/login', '/ping', '/whatsapp/webhook', '/flow-tick', '/webhooks/psp', '/gestor/briefing', '/hoje/cron']);

function requireAuth(req, res, next) {
    if (PUBLIC_API_PATHS.has(req.path)) return next();

    // A extensão "fotos de perfil" manda a mesma sessão do login no cabeçalho
    // (o navegador nem sempre anexa o cookie em pedidos de extensão).
    const bearer = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/);
    const token = (req.cookies && req.cookies.crm_token) || (bearer && bearer[1]);
    if (!token) {
        return res.status(401).json({ error: 'Não autenticado.' });
    }

    try {
        req.user = jwt.verify(token, process.env.JWT_SECRET);
        return next();
    } catch (e) {
        return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
    }
}

app.use('/api', requireAuth);

app.get('/api/ping', (req, res) => res.send('pong3'));

// ==========================================
// WHATSAPP CLOUD API ROUTES
// ==========================================

// Valida a assinatura HMAC-SHA256 que a Meta envia no header X-Hub-Signature-256,
// calculada sobre o corpo bruto da requisição com o App Secret. Só passa quem
// realmente conhece o App Secret — bloqueia payloads forjados.
function isValidMetaSignature(req) {
    const appSecret = process.env.META_APP_SECRET;
    const signatureHeader = req.get('x-hub-signature-256');

    if (!appSecret || !signatureHeader || !req.rawBody) return false;

    const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(req.rawBody).digest('hex');
    const expectedBuffer = Buffer.from(expected, 'utf8');
    const receivedBuffer = Buffer.from(signatureHeader, 'utf8');

    if (expectedBuffer.length !== receivedBuffer.length) return false;
    return crypto.timingSafeEqual(expectedBuffer, receivedBuffer);
}

// 1. Webhook Verification (Meta Challenge)
app.get('/api/whatsapp/webhook', (req, res) => {
    const verify_token = process.env.META_WA_VERIFY_TOKEN;
    
    let mode = req.query["hub.mode"];
    let token = req.query["hub.verify_token"];
    let challenge = req.query["hub.challenge"];

    if (mode && token) {
        if (mode === "subscribe" && token === verify_token) {
            console.log("WEBHOOK_VERIFIED");
            res.status(200).send(challenge);
        } else {
            res.sendStatus(403);
        }
    } else {
        res.status(400).send("Bad Request");
    }
});

// 2. Receive Messages from WhatsApp
app.post('/api/whatsapp/webhook', webhookLimiter, async (req, res) => {
    if (!isValidMetaSignature(req)) {
        console.error('Webhook do WhatsApp: assinatura ausente ou inválida — requisição rejeitada.');
        return res.sendStatus(403);
    }

    let body = req.body;

    // Log mínimo — o payload completo não é mais gravado no disco nem no console:
    // ele contém números de telefone e conteúdo de mensagem reais de paciente.
    console.log('Webhook do WhatsApp recebido:', body.object || 'objeto desconhecido');

    if (body.object) {
        // Coexistência: eco do celular, histórico, contatos e status da conexão.
        for (const entry of (body.entry || [])) {
            for (const ch of (entry.changes || [])) {
                if (!CAMPOS_COEXISTENCIA.includes(ch.field)) continue;
                try { await waProcessarCoexistencia(ch); }
                catch (e) { console.error(`Webhook (${ch.field}) falhou:`, e.message); }
            }
        }

        if (
            body.entry &&
            body.entry[0].changes &&
            body.entry[0].changes[0] &&
            body.entry[0].changes[0].value.messages &&
            body.entry[0].changes[0].value.messages[0]
        ) {
            let message_obj = body.entry[0].changes[0].value.messages[0];
            let from = message_obj.from;
            
            // VERIFICAÇÃO DE BLOQUEIO (BLACKLIST NATIVA DO CRM)
            const blockedRows = await queryD1('SELECT is_blocked FROM crm_chat_settings WHERE phone = ?', [from]);
            if (blockedRows && blockedRows.length > 0 && blockedRows[0].is_blocked) {
                console.log(`Mensagem DESCARTADA: O número ${from} está bloqueado no CRM.`);
                return res.sendStatus(200); // Retorna 200 para a Meta não reenviar
            }

            let msg_id = message_obj.id;

            // Usa o horário real do envio (vem no próprio payload da Meta) em vez
            // da hora que o webhook chegou aqui — se a Meta reentregar uma mensagem
            // atrasada (ex.: servidor estava fora do ar), sem isso ela aparecia com
            // a data de hoje mesmo tendo sido mandada ontem.
            const msgTimestamp = message_obj.timestamp
                ? new Date(parseInt(message_obj.timestamp, 10) * 1000).toISOString().slice(0, 19).replace('T', ' ')
                : new Date().toISOString().slice(0, 19).replace('T', ' ');

            let msg_body = "";
            const msg_type = message_obj.type;
            
            // Mídia de "visualização única": a Cloud API não entrega o arquivo
            // (o id não vem). Mostra um aviso claro em vez de mídia quebrada.
            const isViewOnce = (o) => o && (o.view_once === true || o.view_once === 'true' || !o.id);
            const VIEW_ONCE_MSG = (icon, tipo) => `${icon} [${tipo} de visualização única — não disponível pela API. Peça pro paciente reenviar como ${tipo.toLowerCase()} normal.]`;

            if (msg_type === "text") {
                msg_body = message_obj.text ? message_obj.text.body : "";
            } else if (msg_type === "image") {
                if (isViewOnce(message_obj.image)) {
                    msg_body = VIEW_ONCE_MSG('📷', 'Foto');
                } else {
                    const mediaId = message_obj.image.id;
                    const caption = message_obj.image.caption || "";
                    msg_body = `[FILE:Imagem.jpg]/api/whatsapp/media/${mediaId}.jpg${caption ? `[CAPTION:${caption}]` : ''}`;
                }
            } else if (msg_type === "audio" || msg_type === "voice") {
                const audioObj = message_obj.audio || message_obj.voice;
                if (isViewOnce(audioObj)) {
                    msg_body = VIEW_ONCE_MSG('🎧', 'Áudio');
                } else {
                    const mediaId = audioObj.id;
                    msg_body = `[FILE:Áudio.ogg]/api/whatsapp/media/${mediaId}.ogg`;
                }
            } else if (msg_type === "video") {
                if (isViewOnce(message_obj.video)) {
                    msg_body = VIEW_ONCE_MSG('🎥', 'Vídeo');
                } else {
                    const mediaId = message_obj.video.id;
                    const caption = message_obj.video.caption || "";
                    msg_body = `[FILE:Vídeo.mp4]/api/whatsapp/media/${mediaId}.mp4${caption ? `[CAPTION:${caption}]` : ''}`;
                }
            } else if (msg_type === "document") {
                const mediaId = message_obj.document.id;
                const fileName = message_obj.document.filename || "Documento";
                const ext = fileName.includes('.') ? fileName.split('.').pop() : 'bin';
                msg_body = `[FILE:${fileName}]/api/whatsapp/media/${mediaId}.${ext}`;
            } else if (msg_type === "sticker") {
                const mediaId = message_obj.sticker.id;
                msg_body = `[FILE:Figurinha.webp]/api/whatsapp/media/${mediaId}.webp`;
            } else if (msg_type === "reaction") {
                const emoji = message_obj.reaction.emoji || "";
                msg_body = `[Reagiu com: ${emoji}]`;
            } else if (msg_type === "location") {
                const loc = message_obj.location;
                const mapsUrl = `https://www.google.com/maps?q=${loc.latitude},${loc.longitude}`;
                msg_body = `📍 [Localização: ${loc.name || loc.address || 'Ver no mapa'}]\nLink: ${mapsUrl}`;
            } else if (msg_type === "contacts") {
                const contact = message_obj.contacts && message_obj.contacts[0];
                const name = contact ? (contact.name.formatted_name || contact.name.first_name || "Contato") : "Contato";
                const phone = contact && contact.phones && contact.phones[0] ? contact.phones[0].phone : "";
                msg_body = `👤 [Contato: ${name} ${phone ? `- ${phone}` : ''}]`;
            } else if (msg_type === "button") {
                // Clique num botão de resposta rápida de um template (ex: "Quero saber mais").
                msg_body = message_obj.button?.text || "[Clicou em um botão]";
            } else if (msg_type === "interactive") {
                // Resposta a uma mensagem interativa (lista ou botões) enviada fora de template.
                const interactive = message_obj.interactive || {};
                if (interactive.type === "button_reply") {
                    msg_body = interactive.button_reply?.title || "[Clicou em um botão]";
                } else if (interactive.type === "list_reply") {
                    msg_body = interactive.list_reply?.title || "[Selecionou um item da lista]";
                } else {
                    msg_body = "[Resposta interativa]";
                }
            } else {
                msg_body = `[Mensagem do tipo: ${msg_type}]`;
            }

            // Extrai o nome do perfil do WhatsApp
            let profileName = "Lead WhatsApp";
            if (body.entry[0].changes[0].value.contacts && body.entry[0].changes[0].value.contacts[0]) {
                profileName = body.entry[0].changes[0].value.contacts[0].profile?.name || profileName;
            }

            console.log(`Mensagem recebida de ${from}: ${msg_body}`);
            
            try {
                let referral = null;
                let origemLead = 'WhatsApp Orgânico';
                
                if (message_obj.referral) {
                    referral = JSON.stringify(message_obj.referral);
                    origemLead = 'Meta Ads';
                    if (message_obj.referral.headline) {
                        origemLead = `Meta Ads: ${message_obj.referral.headline}`;
                    }
                } else if (msg_type === "text" && msg_body) {
                    const matchedCampaign = await matchTriggerCampaign(msg_body);
                    if (matchedCampaign) {
                        origemLead = matchedCampaign.nome;
                    }
                }

                // Click-to-WhatsApp: id do clique do anúncio (atribuição da CAPI) + cópia enxuta do referral.
                const ctwaClid = message_obj.referral?.ctwa_clid || null;
                const adRefJson = message_obj.referral ? JSON.stringify({
                    ctwa_clid:   ctwaClid,
                    source_id:   message_obj.referral.source_id   || null,
                    source_type: message_obj.referral.source_type || null,
                    headline:    message_obj.referral.headline    || null
                }) : null;

                // Reação: guarda a mensagem que recebeu o emoji (vem em reaction.message_id,
                // não em context), pro chat desenhar a reação embaixo do balão certo.
                const quoted_id = alvoDaMensagemWa(message_obj);
                // Por qual número da clínica a mensagem chegou (vários números / coexistência).
                const bizPhoneIdIn = body.entry[0].changes[0].value.metadata?.phone_number_id || null;
                await waNumerosTabelas().catch(e => console.error('wa_numeros:', e.message));

                // 1. Salva a mensagem no histórico do chat (incluindo o campo referral e quoted_id)
                try {
                    await queryD1(
                        'INSERT INTO wa_messages (id, phone, direction, message, status, referral, quoted_id, timestamp, biz_phone_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                        [msg_id, from, 'in', msg_body, 'received', referral, quoted_id, msgTimestamp, bizPhoneIdIn]
                    );
                } catch (e0) {
                    // Coluna nova ainda não criada (falha passageira do D1): grava sem ela.
                    let e = e0;
                    if (/biz_phone_id/i.test(e0.message || '')) {
                        try {
                            await queryD1('INSERT INTO wa_messages (id, phone, direction, message, status, referral, quoted_id, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                                [msg_id, from, 'in', msg_body, 'received', referral, quoted_id, msgTimestamp]);
                            e = null;
                        } catch (e1) { e = e1; }
                    }
                    if (!e) { /* gravada */ }
                    else if (/UNIQUE constraint failed/i.test(e.message || '')) {
                        // A Meta reentregou uma mensagem que já processamos — normalmente
                        // porque a 1ª tentativa demorou a responder (ex.: a IA levando vários
                        // segundos simulando "digitando..."). Não é erro de verdade: não
                        // reabre lead/IA pra algo já tratado, só confirma 200 pra Meta parar
                        // de reentregar (evita fila de retentativa crescendo).
                        console.log(`Webhook: mensagem ${msg_id} já processada (reentrega da Meta) — ignorando.`);
                        return res.sendStatus(200);
                    }
                    if (e) throw e;
                }
                await waChatsCacheTouch(from, msg_body, 'in', msgTimestamp);
                await waMarcarConversa(from, bizPhoneIdIn, msgTimestamp);

                // 2. Verifica se o lead já existe no Kanban — casa qualquer forma equivalente
                //    do número (com/sem 55, com/sem o 9º dígito), não só substring.
                await ensureCapiColumns(); // ctwa_clid precisa existir pro SELECT/INSERT abaixo
                const variants = phoneVariants(from);
                const placeholders = variants.map(() => '?').join(', ');
                const leadRows = await queryD1(`SELECT id, nome, ctwa_clid FROM leads WHERE telefone IN (${placeholders})`, variants);

                // 3. Se não existe, cria um novo Lead no Kanban na coluna Novos (telefone sempre no formato canônico)
                let resolvedLeadId = null;
                if (!leadRows || leadRows.length === 0) {
                    const newLeadId = Date.now().toString();
                    resolvedLeadId = newLeadId;

                    let notasAdicionais = '';
                    if (message_obj.referral) {
                        notasAdicionais = `[Lead de Anúncio Meta]\nTítulo do Anúncio: ${message_obj.referral.headline || ''}\nDescrição: ${message_obj.referral.body || ''}\nLink: ${message_obj.referral.source_url || ''}\n\n`;
                    }

                    // Quem responde a um disparo nosso (template mandado antes de existir
                    // lead) não veio sozinho: origem "Disparo: <template>", não orgânico.
                    // Senão o painel contava a campanha como procura espontânea.
                    if (origemLead === 'WhatsApp Orgânico') {
                        try {
                            // A mensagem nossa mais recente dos últimos 30 dias (não a primeira de todas:
                            // um template de meses atrás não diz de qual disparo a pessoa veio agora).
                            const saidas = await queryD1(`SELECT message FROM wa_messages WHERE phone IN (${placeholders}) AND direction = 'out' AND timestamp >= datetime('now', '-30 days') ORDER BY timestamp DESC LIMIT 1`, variants);
                            if (saidas && saidas.length) origemLead = origemDeDisparo(saidas[0].message);
                        } catch (e) { /* fica orgânico */ }
                    }

                    await ensureCapiColumns(); // garante ctwa_clid / ad_referral antes do INSERT
                    await queryD1(
                        'INSERT INTO leads (id, nome, telefone, origem, born, owner_id, column_id, fb_click_id, email, notas, ctwa_clid, ad_referral) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                        [newLeadId, profileName, normalizePhoneBR(from), origemLead, '', '', 'col-entrada', '', '', notasAdicionais, ctwaClid, adRefJson]
                    );
                    console.log(`Novo lead criado a partir do WhatsApp: ${profileName} (${from}) - Origem: ${origemLead}`);

                    // O CAPI Lead (LeadSubmitted) não dispara mais aqui, no primeiro
                    // contato — dispara só quando a IA qualifica o lead de verdade
                    // (handleWhatsappAiAutoReply). Sinal mais raro, mas muito mais forte
                    // pro Meta otimizar por quem qualifica, não por quem só manda "oi".

                    // Notifica a equipe que um novo lead entrou no funil.
                    try {
                        const leadName = (profileName && profileName !== 'Lead WhatsApp') ? profileName : 'Lead WhatsApp';
                        const notifMsg = `🌱 Novo lead: ${leadName} — ${origemLead || 'WhatsApp'}`;
                        await queryD1(
                            'INSERT INTO crm_notifications (id, message, created_at) VALUES (?, ?, CURRENT_TIMESTAMP)',
                            [`lead-${newLeadId}`, notifMsg]
                        );
                        await sendPushToAll(`🌱 Novo lead: ${leadName}`, pushPreviewText(msg_body), { phone: from }).catch(() => {});
                    } catch (e) {
                        console.error('Falha ao registrar notificação de novo lead:', e.message);
                    }
                } else {
                    resolvedLeadId = leadRows[0].id;
                    const existingLead = leadRows[0];
                    // Lead que volta clicando num anúncio: grava o ctwa_clid se ainda não tiver (first-touch).
                    if (ctwaClid && !existingLead.ctwa_clid) {
                        try {
                            await queryD1('UPDATE leads SET ctwa_clid = ?, ad_referral = ? WHERE id = ?', [ctwaClid, adRefJson, existingLead.id]);
                            console.log(`ctwa_clid gravado num lead existente (${from})`);
                        } catch (e) { console.error('Falha ao gravar ctwa_clid em lead existente:', e.message); }
                    }
                    if (profileName !== 'Lead WhatsApp') {
                        // O nome do perfil nem sempre vem na primeira mensagem (depende de privacidade/tipo de mensagem).
                        // Se o lead ainda está com o nome genérico e uma mensagem posterior trouxe o nome real, atualiza.
                        if (!existingLead.nome || existingLead.nome === 'Lead WhatsApp') {
                            await queryD1('UPDATE leads SET nome = ? WHERE id = ?', [profileName, existingLead.id]);
                            console.log(`Nome do lead atualizado a partir do WhatsApp: ${profileName} (${from})`);
                        }
                    }
                }

                // Follow-up automático: o lead respondeu -> registra a última mensagem
                // dele e interrompe qualquer sequência de lembretes em andamento.
                try {
                    if (resolvedLeadId) {
                        await queryD1("UPDATE leads SET last_msg_at = ?, last_msg_direction = 'in' WHERE id = ?", [msgTimestamp, resolvedLeadId]);
                        await queryD1("UPDATE crm_followup_runs SET status = 'respondido', updated_at = CURRENT_TIMESTAMP WHERE lead_id = ? AND status IN ('agendado','enviando')", [resolvedLeadId]);
                    }
                } catch (e) { console.error('follow-up: hook de inbound falhou:', e.message); }
                try {
                    const vIn = phoneVariants(from);
                    await queryD1(
                        `UPDATE crm_scheduled_msgs SET status = 'cancelada', erro = 'paciente retomou a conversa antes'
                         WHERE status = 'agendada' AND cancelar_se_responder = 1 AND created_at <= ? AND phone IN (${vIn.map(() => '?').join(', ')})`,
                        [flowDbTime(-SCHED_RETOMADA_MS), ...vIn]);
                } catch (e) { console.error('mensagens programadas: hook de inbound falhou:', e.message); }

                // Lead que já existia respondeu: notificação agrupada por lead (lead
                // novo já ganhou a de "Novo lead" lá em cima). ANTES do broadcast: quem
                // está com a conversa aberta recebe o SSE, marca como lida e apaga a
                // notificação — se ela fosse gravada depois, ficava sobrando.
                if (resolvedLeadId && leadRows && leadRows.length && msg_type !== 'reaction') {
                    await notifyLeadReply(resolvedLeadId, from, msg_body).catch(e => console.error('notificação de resposta falhou:', e.message));
                }

                // Avisa os atendentes conectados NA HORA (mesmo canal SSE do Kanban).
                // Sem isso, quem não está com essa conversa aberta só via mensagem nova
                // dependendo de polling — e o polling é pausado de propósito quando a
                // aba fica em segundo plano (economia de cota do D1). A conexão SSE
                // continua viva mesmo com a aba oculta, então plugamos nela em vez de
                // esperar o agente de IA (que pode levar vários segundos pra responder).
                if (resolvedLeadId) {
                    // Manda o telefone + prévia + hora no evento pra o front atualizar
                    // a lista de conversas SEM refazer a consulta cara (só remendo local).
                    try {
                        broadcastLeadsUpdate('wa_message', resolvedLeadId, {
                            phone: from, preview: msg_body, msg_ts: msgTimestamp
                        });
                    } catch (e) {}
                }

                // Paciente pediu pra parar (botão "Parar de receber mensagens" do
                // template de follow-up, ou escreveu o equivalente): sai do follow-up e
                // dos disparos, e nem fluxo, nem IA, nem a resposta pronta do botão
                // respondem essa mensagem. Ver followup-optout.js.
                let pediuParar = false;
                if (resolvedLeadId && (msg_type === 'text' || msg_type === 'button' || msg_type === 'interactive') && pediuParaParar(msg_body)) {
                    pediuParar = true;
                    await aplicarOptOutFollowup(resolvedLeadId, from, msg_body).catch(e => console.error('opt-out do follow-up falhou:', e.message));
                }

                // Pedido de exclusão de dados (LGPD), como a política de privacidade
                // orienta: a IA e os fluxos não respondem, o CRM confirma o recebimento
                // e a equipe é avisada pra fazer a exclusão. Ver pedido-exclusao.js.
                if (!pediuParar && resolvedLeadId && msg_type === 'text' && pediuExclusaoDeDados(msg_body)) {
                    pediuParar = true;
                    await aplicarPedidoExclusao(resolvedLeadId, from, msg_body).catch(e => console.error('pedido de exclusão falhou:', e.message));
                }

                // Respondeu a um disparo de template estando no Follow Up: volta pra
                // Entrada com a IA ligada, pra Nati atender daqui em diante.
                if (!pediuParar && resolvedLeadId && ['text', 'audio', 'voice', 'image', 'button'].includes(msg_type)) {
                    await reativarSeRespondeuTemplate(resolvedLeadId, from).catch(e => console.error('reativação por template falhou:', e.message));
                }

                // Agente de IA de pré-qualificação — precisa de "await" aqui: na Vercel
                // (serverless), a função é congelada assim que a resposta HTTP é
                // enviada, então um "fire-and-forget" sem await nunca chegava a
                // terminar (a chamada ao Gemini era interrompida no meio). A Meta
                // tolera alguns segundos de resposta antes de reentregar a mensagem.
                if (!pediuParar && (msg_type === 'text' || msg_type === 'audio' || msg_type === 'voice' || msg_type === 'image') && msg_body && resolvedLeadId) {
                    // Motor de fluxo roda ANTES da IA. Se um fluxo assumir a conversa,
                    // a IA não responde esse turno.
                    let handledByFlow = false;
                    try {
                        handledByFlow = await flowDispatchInbound(resolvedLeadId, from, msg_body);
                    } catch (e) {
                        console.error('Erro no motor de fluxo:', e);
                    }
                    if (!handledByFlow) {
                        await responderOuAgendarIa(resolvedLeadId, from, msg_id, msgTimestamp).catch(e => console.error('Erro no agente de IA:', e));
                    }
                }

                // 👍 (ou ❤️, 🙏...) na nossa proposta de chamar depois: vale como "sim".
                // Reação não faz a IA responder, então sem isto o retorno nunca era programado.
                if (!pediuParar && msg_type === 'reaction' && quoted_id && resolvedLeadId && ehReacaoPositiva(message_obj.reaction && message_obj.reaction.emoji)) {
                    await retornoPorReacao(resolvedLeadId, from, quoted_id).catch(e => console.error('retorno por reação falhou:', e.message));
                }

                // Clique no botão de um template: manda a mensagem que o atendente
                // deixou pronta no envio, ou — no template de retomada — a IA responde
                // na hora o que tinha ficado pendente na conversa.
                // Botão de campanha comum (ex.: "Ver valores e regiões"): ninguém
                // respondia — a IA responde como se fosse texto.
                if (!pediuParar && msg_type === 'button' && quoted_id && resolvedLeadId) {
                    const tratado = await handleTemplateButtonClick(resolvedLeadId, from, msg_id, msgTimestamp, quoted_id)
                        .catch(e => { console.error('Erro na resposta ao clique do template:', e); return true; });
                    if (!tratado && msg_body) {
                        await responderOuAgendarIa(resolvedLeadId, from, msg_id, msgTimestamp).catch(e => console.error('Erro no agente de IA (botão):', e));
                    }
                }
            } catch(e) {
                console.error("Erro ao processar webhook no DB:", e);
            }
        }

        // Handle message status updates: sent → delivered → read
        const allChanges = body.entry?.[0]?.changes ?? [];
        for (const change of allChanges) {
            const statuses = change.value?.statuses;
            if (!statuses) continue;
            for (const s of statuses) {
                if (!['sent', 'delivered', 'read', 'failed'].includes(s.status)) continue;

                // A Meta manda o motivo real da falha em s.errors — sem registrar isso,
                // a mensagem só aparecia com um "!" vermelho e ninguém sabia o porquê
                // (janela de 24h fechada, formato de áudio recusado na entrega, número
                // inválido, etc.).
                let errorDetail = null;
                if (s.status === 'failed') {
                    const err = Array.isArray(s.errors) ? s.errors[0] : null;
                    errorDetail = err
                        ? `[${err.code || '?'}] ${err.title || ''}${err.message && err.message !== err.title ? ' — ' + err.message : ''}${err.error_data?.details ? ' (' + err.error_data.details + ')' : ''}`.trim()
                        : 'Falha na entrega (sem detalhes da Meta).';
                    console.error('WhatsApp: entrega FALHOU', {
                        id: s.id,
                        recipient: s.recipient_id,
                        detail: errorDetail
                    });
                }

                try {
                    // Só avança o status e guarda o aviso se a mensagem ainda não foi gravada.
                    await waApplyStatus(s.id, s.status, errorDetail);
                } catch(e) {
                    console.error('Erro ao atualizar status da mensagem:', e);
                }
            }
        }

        res.sendStatus(200);
    } else {
        res.sendStatus(404);
    }
});

// 2.5 Proxy Media Requests from Meta
// "image/jpeg" -> "jpg", "audio/ogg" -> "ogg"... (extensão que o chat usa pra saber o que mostrar)
function extDoMime(mime) {
    const m = String(mime || '').toLowerCase().split(';')[0].trim();
    const mapa = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
        'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/amr': 'amr', 'audio/webm': 'webm',
        'video/mp4': 'mp4', 'video/3gpp': '3gpp', 'video/quicktime': 'mov', 'video/webm': 'webm', 'application/pdf': 'pdf' };
    if (mapa[m]) return mapa[m];
    const sub = (m.split('/')[1] || '').replace(/[^a-z0-9]/g, '');
    return sub && sub.length <= 5 ? sub : '';
}

app.get('/api/whatsapp/media/:mediaFile', async (req, res) => {
    const token = process.env.META_WA_ACCESS_TOKEN;
    if (!token) {
        return res.status(500).send("META_WA_ACCESS_TOKEN não configurada.");
    }

    const match = req.params.mediaFile.match(/^(\d+)/);
    if (!match) {
        return res.status(400).send("ID de mídia inválido.");
    }
    const mediaId = match[1];

    try {
        const infoRes = await fetch(`https://graph.facebook.com/v20.0/${mediaId}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!infoRes.ok) {
            return res.status(infoRes.status).send("Erro ao buscar informações da mídia na Meta.");
        }

        const mediaInfo = await infoRes.json();
        const downloadUrl = mediaInfo.url;
        if (!downloadUrl) {
            return res.status(404).send("URL de download da mídia não encontrada.");
        }

        const mediaRes = await fetch(downloadUrl, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!mediaRes.ok) {
            return res.status(mediaRes.status).send("Erro ao baixar a mídia da Meta.");
        }

        res.setHeader('Content-Type', mediaInfo.mime_type || 'application/octet-stream');
        if (mediaInfo.file_size) {
            res.setHeader('Content-Length', mediaInfo.file_size);
        }

        if (mediaRes.body) {
            Readable.fromWeb(mediaRes.body).pipe(res);
        } else {
            res.sendStatus(500);
        }

    } catch (error) {
        console.error("Erro no proxy de mídia:", error);
        res.status(500).send("Erro interno ao processar a mídia.");
    }
});
// Helper para fazer upload de mídia para a API do WhatsApp da Meta
// Converte qualquer áudio gravado no navegador (normalmente WebM/Opus) pro
// formato que o WhatsApp exige pra mostrar como mensagem de voz nativa de
// verdade (bolinha com forma de onda) em vez de anexo genérico: contêiner
// OGG com codec Opus, mono. Sem essa conversão, o WhatsApp ainda toca o
// áudio, mas normalmente como um player de arquivo comum.
async function convertToOggOpus(buffer, inputExt = 'webm') {
    const tmpDir = os.tmpdir();
    const uid = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const inputPath = path.join(tmpDir, `wa-audio-in-${uid}.${inputExt}`);
    const outputPath = path.join(tmpDir, `wa-audio-out-${uid}.ogg`);

    // Instrumentação temporária pra medir quanto o ffmpeg pesa no Fluid Active
    // CPU do Vercel (a Observability detalhada por rota é paga; isso aparece de
    // graça no log de qualquer plano). Remover depois de confirmar o suspeito.
    const _t0 = Date.now();
    console.log(`[ffmpeg] convertendo áudio: ${buffer.length} bytes (.${inputExt})`);

    await fs.promises.writeFile(inputPath, buffer);

    try {
        await new Promise((resolve, reject) => {
            let settled = false;
            const finish = (fn) => (arg) => { if (settled) return; settled = true; clearTimeout(timer); fn(arg); };
            const cmd = ffmpeg(inputPath)
                // O WebM gravado pelo navegador não tem a duração real no cabeçalho
                // (pensado pra streaming) — sem "genpts" o ffmpeg herda timestamps
                // incorretos e o áudio final aparece com duração absurda no WhatsApp,
                // fazendo o cliente tratar como arquivo de áudio comum, não voice note.
                .inputOptions(['-fflags', '+genpts'])
                .audioCodec('libopus')
                .audioChannels(1)
                .audioFrequency(16000)
                .audioBitrate('32k')
                .format('ogg')
                .on('error', finish((err) => reject(new Error('ffmpeg falhou: ' + (err && err.message || err)))))
                .on('end', finish(resolve));
            // Trava de segurança: se o ffmpeg travar, mata o processo e rejeita —
            // sem isso a requisição fica pendurada e pode derrubar o servidor.
            const timer = setTimeout(() => {
                if (settled) return; settled = true;
                try { cmd.kill('SIGKILL'); } catch (e) {}
                reject(new Error('ffmpeg: timeout de 20s na conversão do áudio'));
            }, 20000);
            cmd.save(outputPath);
        });
        const out = await fs.promises.readFile(outputPath);
        console.log(`[ffmpeg] concluído em ${Date.now() - _t0}ms — ${buffer.length} -> ${out.length} bytes`);
        return out;
    } catch (e) {
        console.log(`[ffmpeg] falhou depois de ${Date.now() - _t0}ms:`, e.message);
        throw e;
    } finally {
        fs.promises.unlink(inputPath).catch(() => {});
        fs.promises.unlink(outputPath).catch(() => {});
    }
}

async function uploadMediaToMeta(buffer, mimeType, fileName, phoneId = null) {
    const phone_id = phoneId || process.env.META_WA_PHONE_ID;
    const token = process.env.META_WA_ACCESS_TOKEN;
    
    const formData = new FormData();
    formData.append('messaging_product', 'whatsapp');
    
    const blob = new Blob([buffer], { type: mimeType });
    formData.append('file', blob, fileName);

    const response = await fetch(`https://graph.facebook.com/v20.0/${phone_id}/media`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${token}`
        },
        body: formData
    });

    if (!response.ok) {
        const errJson = await response.json().catch(() => ({}));
        throw new Error(errJson.error?.message || `Erro no upload da mídia: ${response.statusText}`);
    }

    const result = await response.json();
    return result.id;
}

// ============================================================================
// VÁRIOS NÚMEROS DA CLÍNICA (coexistência) — ver wa-numeros.js
// Cada mensagem recebida guarda por qual número da clínica chegou
// (wa_messages.biz_phone_id) e cada conversa lembra o último número usado
// (wa_conversa_numero). Toda resposta — atendente, Nati, fluxo, template —
// sai pelo número da conversa; conversa nova sai pelo número padrão
// (META_WA_PHONE_ID).
// ============================================================================
const WA_APP_ID_PADRAO = '1370496087908608';
const WA_ES_CONFIG_PADRAO = '1859181428614670';
const WA_GRAPH_COEX = 'v23.0';
const waNumeroPadrao = () => String(process.env.META_WA_PHONE_ID || '').trim();
const waSoDigitos = (x) => String(x || '').replace(/\D/g, '');

let waNumTabelasP = null;
function waNumerosTabelas() {
    if (!waNumTabelasP) {
        waNumTabelasP = (async () => {
            await queryD1("ALTER TABLE wa_messages ADD COLUMN biz_phone_id TEXT").catch(() => {});
            await queryD1(`CREATE TABLE IF NOT EXISTS wa_numeros (
                phone_number_id TEXT PRIMARY KEY, display_phone TEXT, verified_name TEXT, nome TEXT, waba_id TEXT,
                coexistencia INTEGER DEFAULT 0, status TEXT DEFAULT 'conectado', sync_estado TEXT, sync_erro TEXT,
                historico_progresso INTEGER, conectado_em DATETIME, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
            await queryD1(`CREATE TABLE IF NOT EXISTS wa_conversa_numero (
                phone TEXT PRIMARY KEY, biz_phone_id TEXT NOT NULL, ultima_msg DATETIME, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
            await queryD1(`CREATE TABLE IF NOT EXISTS wa_contatos_celular (
                phone TEXT PRIMARY KEY, nome TEXT, removido INTEGER DEFAULT 0, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
        })().catch(e => { waNumTabelasP = null; throw e; });
    }
    return waNumTabelasP;
}

async function waGraph(caminho, { method = 'GET', token = null, body = null, versao = WA_GRAPH_COEX } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body) headers['Content-Type'] = 'application/json';
    const r = await fetch(`https://graph.facebook.com/${versao}/${caminho}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error((j.error && (j.error.error_user_msg || j.error.message)) || `Meta respondeu ${r.status}`);
    return j;
}

// Número por onde responder essa conversa. Cache curto (60 s) pra não consultar
// o banco a cada balão da Nati.
const waNumeroCache = new Map();
async function waNumeroPara(to) {
    const padrao = waNumeroPadrao();
    const chave = waSoDigitos(to);
    if (!chave) return padrao;
    const c = waNumeroCache.get(chave);
    if (c && Date.now() - c.t < 60000) return c.id;
    let id = padrao;
    try {
        await waNumerosTabelas();
        const v = phoneVariants(chave).map(waSoDigitos);
        const r = await queryD1(`SELECT c.biz_phone_id, n.status FROM wa_conversa_numero c
            LEFT JOIN wa_numeros n ON n.phone_number_id = c.biz_phone_id
            WHERE c.phone IN (${v.map(() => '?').join(',')}) ORDER BY c.ultima_msg DESC LIMIT 1`, v);
        const row = r && r[0];
        // Só usa número que o CRM conhece e que está conectado; senão, o padrão.
        if (row && row.biz_phone_id && (row.biz_phone_id === padrao || (row.status && row.status !== 'desconectado'))) id = row.biz_phone_id;
    } catch (e) { console.error('waNumeroPara:', e.message); }
    waNumeroCache.set(chave, { id, t: Date.now() });
    return id;
}

// Guarda o número da clínica dessa conversa — só se a mensagem for a mais
// recente (o histórico antigo do celular não rouba a conversa do outro número).
async function waMarcarConversa(phone, bizPhoneId, ts = null) {
    const p = waSoDigitos(phone);
    if (!p || !bizPhoneId) return;
    try {
        await waNumerosTabelas();
        const quando = ts || new Date().toISOString().slice(0, 19).replace('T', ' ');
        await queryD1(`INSERT INTO wa_conversa_numero (phone, biz_phone_id, ultima_msg, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(phone) DO UPDATE SET biz_phone_id = excluded.biz_phone_id, ultima_msg = excluded.ultima_msg, updated_at = CURRENT_TIMESTAMP
            WHERE excluded.ultima_msg >= COALESCE(wa_conversa_numero.ultima_msg, '')`, [p, String(bizPhoneId), quando]);
        waNumeroCache.delete(p);
    } catch (e) { console.error('waMarcarConversa:', e.message); }
}

// Número que já estava no CRM (META_WA_PHONE_ID) entra na tabela na 1ª vez.
async function waGarantirPadrao() {
    const id = waNumeroPadrao();
    if (!id) return;
    await waNumerosTabelas();
    const r = await queryD1('SELECT phone_number_id FROM wa_numeros WHERE phone_number_id = ?', [id]);
    if (r && r[0]) return;
    let info = {};
    try { info = await waGraph(`${id}?fields=display_phone_number,verified_name,is_on_biz_app`, { token: process.env.META_WA_ACCESS_TOKEN }); } catch (e) {}
    await queryD1(`INSERT OR IGNORE INTO wa_numeros (phone_number_id, display_phone, verified_name, waba_id, coexistencia, status, conectado_em)
        VALUES (?, ?, ?, ?, ?, 'conectado', CURRENT_TIMESTAMP)`,
        [id, info.display_phone_number || null, info.verified_name || null, process.env.META_WABA_ID || null, info.is_on_biz_app ? 1 : 0]);
}

// Grava várias mensagens de uma vez (eco e histórico podem trazer milhares).
// sobrescreverPlaceholder: a mídia antiga do histórico chega depois, com o mesmo id.
async function waGravarLinhas(linhas, { sobrescreverPlaceholder = false } = {}) {
    if (!linhas || !linhas.length) return 0;
    await waNumerosTabelas();
    const cols = ['id', 'phone', 'direction', 'message', 'status', 'sent_by', 'quoted_id', 'timestamp', 'biz_phone_id'];
    const conflito = sobrescreverPlaceholder
        ? ` ON CONFLICT(id) DO UPDATE SET message = excluded.message WHERE wa_messages.message = '${MIDIA_HISTORICO}' AND excluded.message != '${MIDIA_HISTORICO}'`
        : ' ON CONFLICT(id) DO NOTHING';
    const lotes = emLotes(linhas, cols.length, 96);
    let n = 0;
    for (let i = 0; i < lotes.length; i += 6) {
        await Promise.all(lotes.slice(i, i + 6).map(async (lote) => {
            const sql = `INSERT INTO wa_messages (${cols.join(', ')}) VALUES ${lote.map(() => `(${cols.map(() => '?').join(', ')})`).join(', ')}${conflito}`;
            await queryD1(sql, lote.flatMap(l => cols.map(c => (l[c] === undefined ? null : l[c]))));
            n += lote.length;
        }));
    }
    return n;
}

// Pede à Meta o histórico (6 meses) e os contatos do celular. A Meta só aceita
// UMA vez por conexão e em até 24 h — por isso é chamado logo ao conectar.
async function waSincronizarCelular(phoneId) {
    const token = process.env.META_WA_ACCESS_TOKEN;
    const erros = [];
    for (const tipo of ['smb_app_state_sync', 'history']) {
        try {
            await waGraph(`${phoneId}/smb_app_data`, { method: 'POST', token, body: { messaging_product: 'whatsapp', sync_type: tipo } });
        } catch (e) { erros.push(`${tipo === 'history' ? 'histórico' : 'contatos'}: ${e.message}`); }
    }
    const estado = erros.length === 2 ? 'erro_sync' : 'historico_pedido';
    await queryD1('UPDATE wa_numeros SET sync_estado = ?, sync_erro = ?, updated_at = CURRENT_TIMESTAMP WHERE phone_number_id = ?',
        [estado, erros.join(' | ') || null, phoneId]);
    return { estado, erros };
}

let waUltimaReconstrucaoLista = 0;
async function waProcessarCoexistencia(change) {
    const value = change.value || {};
    const biz = (value.metadata && value.metadata.phone_number_id) || null;
    await waNumerosTabelas();

    if (change.field === 'smb_message_echoes') {
        // Alguém respondeu pelo celular: aparece no chat como enviada, conta como
        // atendente humano (a Nati não atropela) e mantém a conversa nesse número.
        const linhas = linhasDoEco(value);
        await waGravarLinhas(linhas);
        for (const l of linhas) {
            await waChatsCacheTouch(l.phone, l.message, 'out', l.timestamp);
            await waMarcarConversa(l.phone, l.biz_phone_id, l.timestamp);
            try {
                const v = phoneVariants(l.phone);
                const ph = v.map(() => '?').join(', ');
                await queryD1(`UPDATE leads SET last_msg_at = ?, last_msg_direction = 'out' WHERE telefone IN (${ph})`, [l.timestamp, ...v]);
                const lr = await queryD1(`SELECT id FROM leads WHERE telefone IN (${ph}) LIMIT 1`, v);
                if (lr && lr[0]) broadcastLeadsUpdate('wa_message', lr[0].id, { phone: l.phone, preview: l.message, msg_ts: l.timestamp });
            } catch (e) {}
        }
        return;
    }

    if (change.field === 'history') {
        const r = linhasDoHistorico(value);
        if (biz) {
            const estado = r.recusado ? 'historico_recusado' : (r.progresso >= 100 ? 'historico_completo' : 'historico_recebendo');
            await queryD1('UPDATE wa_numeros SET sync_estado = ?, historico_progresso = COALESCE(?, historico_progresso), updated_at = CURRENT_TIMESTAMP WHERE phone_number_id = ?',
                [estado, r.progresso, biz]);
        }
        await waGravarLinhas(r.linhas, { sobrescreverPlaceholder: true });
        // Por conversa, a última mensagem do histórico: só leva a conversa pra esse
        // número se não houver nada mais novo pelo outro.
        const ultima = new Map();
        for (const l of r.linhas) { const u = ultima.get(l.phone); if (!u || l.timestamp > u.timestamp) ultima.set(l.phone, l); }
        const lista = [...ultima.values()];
        for (let i = 0; i < lista.length; i += 8) {
            await Promise.all(lista.slice(i, i + 8).map(async (l) => {
                try {
                    const v = phoneVariants(l.phone);
                    const outro = await queryD1(`SELECT MAX(timestamp) AS t FROM wa_messages WHERE phone IN (${v.map(() => '?').join(',')}) AND (biz_phone_id IS NULL OR biz_phone_id != ?)`, [...v, l.biz_phone_id]);
                    const tOutro = outro && outro[0] && outro[0].t;
                    if (!tOutro || String(tOutro) <= l.timestamp) await waMarcarConversa(l.phone, l.biz_phone_id, l.timestamp);
                } catch (e) {}
            }));
        }
        // A lista de conversas é reconstruída (não por evento: senão cada conversa
        // antiga subiria como nova). No máximo a cada 2 min, e sempre no fim.
        if (lista.length && (r.progresso >= 100 || Date.now() - waUltimaReconstrucaoLista > 120000)) {
            waUltimaReconstrucaoLista = Date.now();
            await refreshWaChatsCache().catch(e => console.error('histórico: reconstrução da lista falhou:', e.message));
        }
        return;
    }

    if (change.field === 'smb_app_state_sync') {
        const contatos = contatosDoSync(value);
        for (let i = 0; i < contatos.length; i += 8) {
            await Promise.all(contatos.slice(i, i + 8).map(async (c) => {
                try {
                    await queryD1(`INSERT INTO wa_contatos_celular (phone, nome, removido, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)
                        ON CONFLICT(phone) DO UPDATE SET nome = excluded.nome, removido = excluded.removido, updated_at = CURRENT_TIMESTAMP`,
                        [c.phone, c.nome, c.removido ? 1 : 0]);
                    if (!c.removido && c.nome) {
                        const v = phoneVariants(c.phone);
                        await queryD1(`UPDATE leads SET nome = ? WHERE telefone IN (${v.map(() => '?').join(',')}) AND (nome IS NULL OR nome = '' OR nome = 'Lead WhatsApp')`, [c.nome, ...v]);
                    }
                } catch (e) {}
            }));
        }
        return;
    }

    if (change.field === 'account_update') {
        const estado = estadoDaConta(value);
        if (!estado) return;
        const dig = waSoDigitos(value.phone_number);
        const rows = await queryD1('SELECT phone_number_id, display_phone, nome FROM wa_numeros WHERE coexistencia = 1') || [];
        const alvos = rows.filter(n => !dig || waSoDigitos(n.display_phone) === dig);
        for (const n of alvos) {
            await queryD1('UPDATE wa_numeros SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE phone_number_id = ?', [estado, n.phone_number_id]);
            waNumeroCache.clear();
            try {
                const msg = estado === 'desconectado'
                    ? `⚠️ O número ${rotuloDoNumero(n)} (${n.display_phone || ''}) foi desconectado do CRM. As conversas dele voltam a sair pelo número principal até reconectar.`
                    : `✅ O número ${rotuloDoNumero(n)} (${n.display_phone || ''}) foi reconectado ao CRM.`;
                await queryD1('INSERT INTO crm_notifications (id, message, created_at) VALUES (?, ?, CURRENT_TIMESTAMP)', [`num-${n.phone_number_id}-${Date.now()}`, msg]);
            } catch (e) {}
        }
    }
}

// 3. Send Message to WhatsApp (Suporta texto e mídias via Base64 do frontend)
// ===== Números da clínica (coexistência) =====
const waEhAdmin = (req) => !!(req.user && (req.user.role === 'admin' || req.user.username === 'admin'));

app.get('/api/whatsapp/numeros', async (req, res) => {
    try {
        await waGarantirPadrao();
        const rows = await queryD1('SELECT * FROM wa_numeros ORDER BY conectado_em ASC') || [];
        const padrao = waNumeroPadrao();
        const token = process.env.META_WA_ACCESS_TOKEN;
        const numeros = await Promise.all(rows.map(async (n) => {
            let meta = null;
            if (req.query.vivo) {
                try { meta = await waGraph(`${n.phone_number_id}?fields=display_phone_number,verified_name,is_on_biz_app,platform_type,status,quality_rating`, { token }); }
                catch (e) { meta = { erro: e.message }; }
            }
            return { ...n, padrao: n.phone_number_id === padrao, rotulo: rotuloDoNumero(n), meta };
        }));
        res.json({
            numeros,
            podeConectar: waEhAdmin(req),
            cadastro: { app_id: (process.env.META_APP_ID || WA_APP_ID_PADRAO).trim(), config_id: (process.env.META_WA_ES_CONFIG_ID || WA_ES_CONFIG_PADRAO).trim() }
        });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao listar os números.' }); }
});

// Conversas que estão num número diferente do padrão (pra etiqueta na lista).
app.get('/api/whatsapp/numeros/conversas', async (req, res) => {
    try {
        await waNumerosTabelas();
        const padrao = waNumeroPadrao();
        const nums = await queryD1('SELECT phone_number_id, display_phone, nome FROM wa_numeros') || [];
        if (nums.length < 2) return res.json({ mapa: {}, numeros: {} });
        const rows = await queryD1('SELECT phone, biz_phone_id FROM wa_conversa_numero WHERE biz_phone_id != ?', [padrao]) || [];
        const mapa = {};
        for (const r of rows) mapa[r.phone] = r.biz_phone_id;
        const numeros = {};
        for (const n of nums) numeros[n.phone_number_id] = { rotulo: rotuloDoNumero(n), display_phone: n.display_phone, padrao: n.phone_number_id === padrao };
        res.json({ mapa, numeros });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao ler os números das conversas.' }); }
});

app.patch('/api/whatsapp/numeros/:id', async (req, res) => {
    if (!waEhAdmin(req)) return res.status(403).json({ error: 'Só administradores podem mudar os números.' });
    const nome = String((req.body && req.body.nome) || '').trim().slice(0, 40);
    try {
        await waNumerosTabelas();
        await queryD1('UPDATE wa_numeros SET nome = ?, updated_at = CURRENT_TIMESTAMP WHERE phone_number_id = ?', [nome || null, req.params.id]);
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: 'Erro ao salvar o nome.' }); }
});

app.post('/api/whatsapp/numeros/:id/sincronizar', async (req, res) => {
    if (!waEhAdmin(req)) return res.status(403).json({ error: 'Só administradores podem fazer isso.' });
    try {
        await waNumerosTabelas();
        const r = await waSincronizarCelular(req.params.id);
        res.json(r);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Fim do cadastro da Meta (janela "Conectar número"): recebe o código e a conta
// escolhida, dá acesso ao CRM, liga os webhooks, guarda o número e pede o
// histórico e os contatos do celular.
app.post('/api/whatsapp/numeros/conectar', async (req, res) => {
    if (!waEhAdmin(req)) return res.status(403).json({ error: 'Só administradores podem conectar números.' });
    const { code, waba_id, phone_number_id } = req.body || {};
    if (!code || !waba_id || !/^\d+$/.test(String(waba_id)) || (phone_number_id && !/^\d+$/.test(String(phone_number_id)))) {
        return res.status(400).json({ error: 'A Meta não devolveu os dados da conexão. Tente de novo.' });
    }
    const sysToken = process.env.META_WA_ACCESS_TOKEN;
    const appId = (process.env.META_APP_ID || WA_APP_ID_PADRAO).trim();
    const avisos = [];
    try {
        await waNumerosTabelas();
        await waGarantirPadrao();

        // 1. Código da janela -> token da empresa (só usado aqui, não é guardado).
        let bizToken = null;
        try {
            const j = await waGraph(`oauth/access_token?client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(process.env.META_APP_SECRET || '')}&code=${encodeURIComponent(code)}`);
            bizToken = j.access_token || null;
        } catch (e) { avisos.push('Troca do código: ' + e.message); }

        // 2. O usuário do sistema do CRM precisa enxergar a conta do WhatsApp.
        let acesso = false;
        try { await waGraph(`${waba_id}?fields=id`, { token: sysToken }); acesso = true; } catch (e) {}
        if (!acesso && bizToken) {
            try {
                const me = await waGraph('me?fields=id', { token: sysToken });
                await waGraph(`${waba_id}/assigned_users?user=${me.id}&tasks=${encodeURIComponent(JSON.stringify(['MANAGE']))}`, { method: 'POST', token: bizToken });
                acesso = true;
            } catch (e) { avisos.push('Acesso à conta: ' + e.message); }
        }
        if (!acesso) {
            return res.status(400).json({ error: 'O CRM não conseguiu acesso à conta do WhatsApp escolhida. Na janela da Meta, escolha a conta "Natuclinic".', avisos });
        }

        // 3. Webhooks dessa conta vêm pro CRM.
        try { await waGraph(`${waba_id}/subscribed_apps`, { method: 'POST', token: sysToken }); }
        catch (e) { avisos.push('Webhooks: ' + e.message); }

        // 4. Acha o número conectado.
        const nums = await waGraph(`${waba_id}/phone_numbers?fields=id,display_phone_number,verified_name,is_on_biz_app,platform_type,status`, { token: sysToken });
        const lista = nums.data || [];
        const alvo = (phone_number_id && lista.find(n => n.id === String(phone_number_id)))
            || lista.find(n => n.is_on_biz_app && n.id !== waNumeroPadrao());
        if (!alvo) return res.status(400).json({ error: 'A conexão terminou, mas não achei o número novo nessa conta.', avisos });

        await queryD1(`INSERT INTO wa_numeros (phone_number_id, display_phone, verified_name, waba_id, coexistencia, status, conectado_em, updated_at)
            VALUES (?, ?, ?, ?, ?, 'conectado', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            ON CONFLICT(phone_number_id) DO UPDATE SET display_phone = excluded.display_phone, verified_name = excluded.verified_name,
                waba_id = excluded.waba_id, coexistencia = excluded.coexistencia, status = 'conectado', conectado_em = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP`,
            [alvo.id, alvo.display_phone_number || null, alvo.verified_name || null, String(waba_id), alvo.is_on_biz_app ? 1 : 0]);
        waNumeroCache.clear();

        // 5. Histórico e contatos do celular (só dá uma vez, em até 24 h).
        const sync = alvo.is_on_biz_app ? await waSincronizarCelular(alvo.id) : null;
        if (!alvo.is_on_biz_app) avisos.push('Esse número não está no app WhatsApp Business (não é coexistência): não há histórico do celular para importar.');

        res.json({ ok: true, numero: { phone_number_id: alvo.id, display_phone: alvo.display_phone_number, verified_name: alvo.verified_name, coexistencia: !!alvo.is_on_biz_app }, sync, avisos });
    } catch (e) {
        console.error('Conectar número:', e);
        res.status(500).json({ error: 'Falha ao conectar o número: ' + e.message, avisos });
    }
});

// Figurinhas recentes (recebidas e enviadas) pra reenviar com um clique.
app.get('/api/whatsapp/stickers', async (req, res) => {
    try {
        const rows = await queryD1("SELECT message FROM wa_messages WHERE message LIKE '[FILE:Figurinha.webp]%' ORDER BY timestamp DESC LIMIT 300");
        const vistos = new Set(), lista = [];
        for (const r of rows || []) {
            const m = /\/api\/whatsapp\/media\/[A-Za-z0-9_-]+\.webp/.exec(String(r.message || ''));
            if (!m || vistos.has(m[0])) continue;
            vistos.add(m[0]); lista.push(m[0]);
            if (lista.length >= 60) break;
        }
        res.json({ figurinhas: lista });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao listar figurinhas.' }); }
});

app.post('/api/whatsapp/send', async (req, res) => {
    const { to, isTemplate, templateName, languageCode, templateParams, quoted_id, isReaction, reactionEmoji } = req.body;
    // mutável: resolvida abaixo se vier uma referência [MEDIALIB:id] da Biblioteca de Mídia
    let message = req.body.message;
    // mutável: se a conversão pra voice note falhar, cai pra áudio comum
    let isVoiceRecording = req.body.isVoiceRecording;

    if (!to) {
        return res.status(400).json({ error: "Número de destino (to) é obrigatório." });
    }

    const phone_id = await waNumeroPara(to);
    const token = process.env.META_WA_ACCESS_TOKEN;

    if (!phone_id || !token) {
        return res.status(500).json({ error: "Credenciais do WhatsApp não configuradas no servidor." });
    }

    // Trava anti-duplicidade: a MESMA mensagem de texto pro mesmo número em poucos
    // segundos é quase sempre clique/Enter duplicado ou reenvio por lag. Bloqueia
    // com 409, a menos que o cliente reenvie de propósito com force:true.
    if (!isReaction && !isTemplate && typeof message === 'string' && message.trim()
        && !message.includes('[FILE:') && !message.includes('[MEDIALIB:') && !req.body.force) {
        try {
            const dv = phoneVariants(to);
            const recent = await queryD1(
                `SELECT id FROM wa_messages
                 WHERE direction = 'out' AND message = ? AND phone IN (${dv.map(() => '?').join(', ')})
                   AND timestamp >= datetime('now', '-15 seconds')
                 LIMIT 1`,
                [message, ...dv]
            );
            if (recent && recent[0]) {
                return res.status(409).json({ error: 'Mensagem idêntica enviada há poucos segundos.', duplicate: true });
            }
        } catch (e) { /* se a checagem falhar, não bloqueia o envio */ }
    }

    try {
        let result;

        // Referência à Biblioteca de Mídia: [MEDIALIB:<id>][CAPTION:...] → vira o
        // formato padrão [FILE:nome]\n data:mime;base64,... e segue o caminho normal.
        if (typeof message === 'string' && message.includes('[MEDIALIB:')) {
            const mlMatch = message.match(/\[MEDIALIB:([^\]]+)\]/);
            const capMatch = message.match(/\[CAPTION:(.*?)\]/s);
            if (mlMatch) {
                const mrows = await queryD1('SELECT nome, mime, data_base64, legenda_padrao FROM crm_media WHERE id = ?', [mlMatch[1]]);
                if (!mrows || !mrows[0]) return res.status(404).json({ error: 'Mídia da biblioteca não encontrada.' });
                const mr = mrows[0];
                const cap = capMatch ? capMatch[1] : (mr.legenda_padrao || '');
                message = `[FILE:${mr.nome || 'arquivo'}]\n${cap ? `[CAPTION:${cap}]\n` : ''}data:${mr.mime};base64,${mr.data_base64}`;
            }
        }

        let db_message_body = message;

        // Verificar se a mensagem é um arquivo de mídia (imagem, áudio, vídeo, etc.)
        let isMedia = false;
        let mediaType = ""; // "image", "audio", "video", "document"
        let mediaId = "";
        let fileName = "";
        // Extensão real do arquivo (do mime ou do caminho), pra quando o nome não
        // tem extensão — ex.: foto da biblioteca "perfiloplastia caso 20 anos".
        // Sem isso o histórico gravava ".bin" e o chat mostrava o link, não a foto.
        let mediaExt = "";
        let captionText = "";

        if (message && (message.startsWith("[FILE:") || message.includes("[FILE:"))) {
            isMedia = true;
            
            // Extrai o nome do arquivo
            const fileMatch = message.match(/\[FILE:(.*?)\]\n?/);
            if (fileMatch) {
                fileName = fileMatch[1];
            }

            // Extrai a legenda se houver
            const captionMatch = message.match(/\[CAPTION:(.*?)\]/s);
            if (captionMatch) {
                captionText = captionMatch[1];
            }

            // Remove os blocos de metadados para pegar apenas os dados base64 (removido o ^ de início de linha para pegar no meio da string)
            let cleanData = message.replace(/\[FILE:.*?\]\n?/, '').replace(/\[CAPTION:.*?\]\n?/, '').trim();
            
            // Se for um encaminhamento de mídia (já possui um caminho local da API)
            const mediaPathMatch = cleanData.match(/\/api\/whatsapp\/media\/([^\./?#]+)(?:\.([a-z0-9]+))?/i);
            if (mediaPathMatch) {
                mediaId = mediaPathMatch[1];
                const extDoCaminho = (mediaPathMatch[2] || '').toLowerCase();
                if (extDoCaminho && extDoCaminho !== 'bin') mediaExt = extDoCaminho;
                const ext = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : (mediaExt || 'bin');
                if (['jpg', 'jpeg', 'png', 'webp'].includes(ext)) mediaType = "image";
                else if (['mp3', 'ogg', 'wav', 'm4a', 'opus', 'aac'].includes(ext)) mediaType = "audio";
                else if (['mp4', 'mov', 'avi', 'webm', '3gpp'].includes(ext)) mediaType = "video";
                else mediaType = "document";
                console.log(`Encaminhando mídia existente (${mediaType}) com ID: ${mediaId}`);
            } else {
                // Caso padrão: upload de Base64
                const base64Match = cleanData.match(/^data:(.*?);base64,(.*)$/s);
                if (base64Match) {
                    let mimeType = base64Match[1];
                    const base64Data = base64Match[2];
                    let buffer = Buffer.from(base64Data, 'base64');

                    // Determina o tipo de mídia baseado no mime type
                    if (mimeType.startsWith("image/")) mediaType = "image";
                    else if (mimeType.startsWith("audio/")) mediaType = "audio";
                    else if (mimeType.startsWith("video/")) mediaType = "video";
                    else mediaType = "document";

                    // Gravação de voz feita no navegador: converte pro formato de mensagem
                    // de voz nativa do WhatsApp (OGG/Opus) antes de subir pra Meta.
                    // Se a conversão falhar, NÃO derruba o envio: manda o áudio original
                    // como anexo comum (ainda toca, só não vira "voice note").
                    if (mediaType === "audio" && isVoiceRecording && mimeType !== 'audio/ogg') {
                        const sourceExt = (mimeType.split('/')[1] || 'webm').split(';')[0];
                        console.log(`Convertendo gravação de voz (${mimeType}) para OGG/Opus... (buffer original: ${buffer.length} bytes)`);
                        try {
                            buffer = await convertToOggOpus(buffer, sourceExt);
                            mimeType = 'audio/ogg';
                            fileName = 'audio.ogg';
                            console.log(`Conversão concluída: buffer OGG final tem ${buffer.length} bytes.`);
                        } catch (convErr) {
                            console.error('Conversão de voz falhou — enviando áudio original sem flag de voz:', convErr && convErr.message);
                            isVoiceRecording = false;
                            if (!fileName || !fileName.includes('.')) fileName = `audio.${sourceExt || 'webm'}`;
                        }
                    }

                    // A Meta valida o Content-Type do upload de mídia e recusa
                    // parâmetros de codec no mime (ex.: "audio/ogg; codecs=opus").
                    // O codec real vai no próprio arquivo — aqui fica só o tipo base.
                    const uploadMime = mimeType.split(';')[0].trim();
                    mediaExt = extDoMime(uploadMime);

                    // Faz o upload para a Meta
                    console.log(`Fazendo upload de mídia (${mediaType}, ${uploadMime}) para a Meta...`);
                    mediaId = await uploadMediaToMeta(buffer, uploadMime, fileName || `file.${uploadMime.split('/')[1]}`, phone_id);
                    console.log(`Upload concluído! Media ID: ${mediaId}`);
                } else {
                    throw new Error("Formato de arquivo base64 ou mídia inválido.");
                }
            }
        }

        // Figurinha: arquivo "Figurinha.webp" vai como tipo sticker (sem legenda),
        // do mesmo jeito que chega do WhatsApp — assim aparece como figurinha no celular.
        if (isMedia && mediaType === 'image' && /^figurinha\.webp$/i.test(fileName || '')) {
            mediaType = 'sticker';
            captionText = '';
        }

        // Configura o payload para a API do WhatsApp da Meta
        let data = {
            messaging_product: "whatsapp",
            to: to,
        };

        if (isReaction) {
            data.type = "reaction";
            data.reaction = {
                message_id: quoted_id,
                emoji: reactionEmoji || ""
            };
            db_message_body = `[Reagiu com: ${reactionEmoji || ''}]`;
        } else {
            if (quoted_id) {
                data.context = {
                    message_id: quoted_id
                };
            }

            if (isTemplate) {
                data.type = "template";
                data.template = {
                    name: templateName || "hello_world",
                    language: { code: languageCode || "pt_BR" }
                };
                // Templates com variável no corpo exigem um array de parâmetros
                // correspondente — sem isso a Meta rejeita com o erro #132000 "Number of
                // parameters does not match the expected number". Aceita tanto string pura
                // (variável posicional, ex: "Olá {{1}}") quanto objeto { text, parameter_name }
                // (variável nomeada, ex: "Oi {{customer_name}}" — formato mais novo da Meta,
                // que exige "parameter_name" em vez de depender só da ordem).
                if (Array.isArray(templateParams) && templateParams.length > 0) {
                    data.template.components = [{
                        type: "body",
                        parameters: templateParams.map(p => {
                            const isObj = p && typeof p === 'object';
                            const param = { type: "text", text: String(isObj ? p.text : p) };
                            if (isObj && p.parameter_name) param.parameter_name = p.parameter_name;
                            return param;
                        })
                    }];
                }
                // O front manda "message: 'template'" só como placeholder. Pro balão
                // do chat, monta o texto real do template (com as variáveis já
                // preenchidas) em vez de só o nome. Se a busca do modelo falhar,
                // cai no fallback com o nome.
                try {
                    const tMeta = await getWhatsappTemplateMeta(templateName || 'hello_world');
                    db_message_body = renderTemplateForHistory(templateName || 'hello_world', tMeta, templateParams);
                } catch (e) {
                    db_message_body = `📋 Template enviado: *${templateName || 'hello_world'}*`;
                }
            } else if (isMedia && mediaId) {
                data.type = mediaType;
                data[mediaType] = {
                    id: mediaId
                };
                if (captionText && (mediaType === "image" || mediaType === "video" || mediaType === "document")) {
                    data[mediaType].caption = captionText;
                }
                // Sem esse campo, o WhatsApp mostra QUALQUER áudio como anexo comum,
                // não importa o formato do arquivo — é ele que faz aparecer como
                // mensagem de voz nativa (bolinha com forma de onda).
                if (mediaType === "audio" && isVoiceRecording) {
                    data.audio.voice = true;
                }
                
                // Formatamos como a mensagem será salva no DB local
                const ext = fileName.includes('.') ? fileName.split('.').pop() : (mediaExt || 'bin');
                db_message_body = `[FILE:${fileName}]/api/whatsapp/media/${mediaId}.${ext}${captionText ? `[CAPTION:${captionText}]` : ''}`;
            } else {
                // A assinatura do atendente já é adicionada pelo front-end (getAttendantSignature())
                // antes de chegar aqui. Não duplicar com outra assinatura no backend.
                data.type = "text";
                data.text = { body: message };
                db_message_body = message;
            }
        }

        const sendRes = await postMetaMessage(phone_id, token, data);
        const resultJson = sendRes.resultJson;
        if (!sendRes.ok) {
            // 131026 nas duas formas do 9º dígito = o número não é uma conta de
            // WhatsApp válida. Marca o lead pra alguém ir atrás do número certo.
            if (resultJson.error && resultJson.error.code === 131026) {
                try {
                    const cv = phoneVariants(to);
                    await queryD1(
                        `UPDATE leads SET tags = TRIM(COALESCE(tags,'') || ',numero-invalido', ',')
                         WHERE telefone IN (${cv.map(() => '?').join(', ')})
                           AND (tags IS NULL OR tags NOT LIKE '%numero-invalido%')`,
                        cv
                    );
                } catch (e) { console.error('Falha ao marcar lead com numero-invalido:', e.message); }
            }
            throw new Error(resultJson.error ? resultJson.error.message : "Erro desconhecido na Meta API");
        }

        result = resultJson;

        // Forma de número que a Meta realmente aceitou: o wa_id canônico que ela
        // devolve, ou (se houve retry do 9º dígito) a variante que passou. Tudo
        // daqui pra frente — INSERT no histórico, lookups de lead — usa essa.
        const finalTo = (resultJson.contacts && resultJson.contacts[0] && resultJson.contacts[0].wa_id) || sendRes.usedTo || to;
        if (finalTo !== to) await migrateChatPhone(to, finalTo);

        // Salvar no banco local wa_messages
        try {
            let msg_id = result.messages ? result.messages[0].id : Date.now().toString();
            const sentBy = (req.user && req.user.username) ? req.user.username : null;
            await queryD1(
                'INSERT INTO wa_messages (id, phone, direction, message, status, quoted_id, sent_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
                [msg_id, finalTo, 'out', db_message_body, 'sent', quoted_id || null, sentBy]
            );
            await waApplyPendingStatus(msg_id);
            await waChatsCacheTouch(finalTo, db_message_body, 'out');

            // Essa rota só é chamada pelo atendente logado no CRM (a IA manda mensagem
            // direto por sendWhatsappTextInternal, sem passar por aqui) — então qualquer
            // envio por aqui significa que um humano já entrou na conversa. Desliga o
            // agente de IA pra esse lead, pra ele não responder por cima do atendente.
            try {
                const variants = phoneVariants(finalTo);
                const placeholders = variants.map(() => '?').join(', ');

                // Histórico: se fazia 3+ dias sem NENHUMA mensagem (nem nossa, nem
                // dele), esse envio manual conta como "recontato" — precisa ler o
                // last_msg_at ANTES de sobrescrever com o desta mensagem.
                const RECONTATO_GAP_MS = 3 * 86400000;
                const leadsAntes = await queryD1(`SELECT id, last_msg_at FROM leads WHERE telefone IN (${placeholders})`, variants);
                const actorEnvio = (req.user && req.user.username) || null;
                for (const l of (leadsAntes || [])) {
                    if (!l.last_msg_at) continue;
                    const prevDate = followupParseTs(l.last_msg_at);
                    const gapMs = prevDate ? Date.now() - prevDate.getTime() : 0;
                    if (gapMs >= RECONTATO_GAP_MS) {
                        logLeadEvent(l.id, 'recontato', actorEnvio, `${Math.floor(gapMs / 86400000)} dias de silêncio`);
                    }
                }

                await queryD1(`UPDATE leads SET ai_enabled = 0, last_msg_at = CURRENT_TIMESTAMP, last_msg_direction = 'out' WHERE telefone IN (${placeholders})`, variants);
                // Envio manual do atendente também interrompe follow-up automático em andamento.
                await queryD1(`UPDATE crm_followup_runs SET status = 'parado', updated_at = CURRENT_TIMESTAMP WHERE status IN ('agendado','enviando') AND phone IN (${placeholders})`, variants);

                // Atendente respondeu manualmente: se o lead estava marcado como "quente"
                // (badge de leads qualificados esperando), isso conta como atendido —
                // tira a etiqueta e o carimbo de horário pra sumir do badge.
                const quentes = await queryD1(`SELECT id, tags FROM leads WHERE telefone IN (${placeholders}) AND qualificado_em IS NOT NULL`, variants);
                for (const q of (quentes || [])) {
                    const restTags = (q.tags || '').split(',').map(t => t.trim()).filter(t => t && t !== 'ia-qualificado').join(',');
                    await queryD1('UPDATE leads SET tags = ?, qualificado_em = NULL WHERE id = ?', [restTags, q.id]);
                }
            } catch (e) {
                console.error('Erro ao desligar a IA após envio manual:', e);
            }

            // Registra o envio de template pra permitir bloquear reenvio do mesmo
            // template pro mesmo número em campanhas futuras.
            if (isTemplate && templateName) {
                await queryD1(
                    'INSERT INTO wa_template_sends (phone, template_name) VALUES (?, ?)',
                    [finalTo, templateName]
                );
            }

            // Mensagem escrita no modal "Enviar Template" pra sair sozinha quando o
            // lead tocar no botão desse template (ver handleTemplateButtonClick).
            const clickReply = isTemplate && typeof req.body.clickReplyText === 'string' ? req.body.clickReplyText.trim() : '';
            if (clickReply) {
                await queryD1(
                    'INSERT OR REPLACE INTO wa_template_click_replies (template_msg_id, phone, text, created_by) VALUES (?, ?, ?, ?)',
                    [msg_id, finalTo, clickReply.slice(0, 4000), sentBy]
                );
            }
        } catch(e) {
            console.error("Erro ao salvar mensagem enviada no DB:", e);
        }

        res.status(200).json({ success: true, data: result });
    } catch (error) {
        console.error("Erro ao enviar mensagem WhatsApp:", error.message);
        console.error(error);
        // Repassa o motivo real (ex.: erro da própria Meta) em vez de esconder
        // atrás de "Erro interno do servidor" — sem isso, falhas de template/
        // formato ficavam ilegíveis pra quem está usando o CRM.
        res.status(500).json({ error: error.message || 'Erro interno do servidor.' });
    }
});

// ==========================================
// AGENTE DE IA — pré-qualificação automática de leads no WhatsApp
// ==========================================
// Envio de texto simples reaproveitável pela rota HTTP e pela IA, sem duplicar
// a lógica de mídia/template/reação de /api/whatsapp/send (que continua sendo
// o único caminho pra esses casos, usados só pelo atendente humano no CRM).
async function sendWhatsappTextInternal(to, text, sentBy = 'ia') {
    // Texto da IA: **negrito** do Markdown vira *negrito* do WhatsApp.
    if (sentBy === 'ia') text = formatoWhatsapp(text);
    const phone_id = await waNumeroPara(to);
    const token = process.env.META_WA_ACCESS_TOKEN;
    if (!phone_id || !token) throw new Error('Credenciais do WhatsApp não configuradas no servidor.');

    const sendRes = await postMetaMessage(phone_id, token, { messaging_product: 'whatsapp', to, type: 'text', text: { body: text } });
    const resultJson = sendRes.resultJson;
    if (!sendRes.ok) throw new Error(resultJson.error ? resultJson.error.message : 'Erro desconhecido na Meta API');
    const finalTo = (resultJson.contacts && resultJson.contacts[0] && resultJson.contacts[0].wa_id) || sendRes.usedTo || to;
    if (finalTo !== to) await migrateChatPhone(to, finalTo);

    const msg_id = resultJson.messages ? resultJson.messages[0].id : Date.now().toString();
    await queryD1(
        'INSERT INTO wa_messages (id, phone, direction, message, status, sent_by) VALUES (?, ?, ?, ?, ?, ?)',
        [msg_id, finalTo, 'out', text, 'sent', sentBy]
    );
    await waApplyPendingStatus(msg_id);
    await waChatsCacheTouch(finalTo, text, 'out');
    try {
        const v = phoneVariants(finalTo);
        await queryD1(`UPDATE leads SET last_msg_at = CURRENT_TIMESTAMP, last_msg_direction = 'out' WHERE telefone IN (${v.map(() => '?').join(', ')})`, v);
    } catch (e) {}
    return resultJson;
}

// ===== Cobrança Pix (chave da clínica, código copia e cola com o valor) =====
async function getPixConfig() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'pix_config'");
        const c = rows && rows[0] && rows[0].value ? JSON.parse(rows[0].value) : null;
        return c && c.chave ? c : null;
    } catch (e) { return null; }
}

const formatarBRL = (v) => 'R$ ' + Number(v).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const ROTULO_CHAVE = { CPF: 'CPF', CNPJ: 'CNPJ', EMAIL: 'E-mail', PHONE: 'Telefone', EVP: 'Chave aleatória' };

// Texto que fica no histórico (e que a IA lê): o balão do CRM desenha a partir dele.
function textoPixParaHistorico({ valor, item, nome, tipo, chave, codigo }) {
    return `💠 _Cobrança Pix_\nValor: ${formatarBRL(valor)}\nItem: ${item}\nRecebedor: ${nome}\nChave (${ROTULO_CHAVE[tipo] || tipo}): ${chave}\nCódigo: ${codigo}`;
}

// Manda a cobrança Pix: primeiro como cartão de pagamento do WhatsApp (botão
// "Copiar código Pix"); se a Meta recusar esse formato, cai pra texto, com o
// código sozinho numa mensagem pra o paciente segurar e copiar.
async function sendWhatsappPixInternal(to, { valor, item }, sentBy) {
    const phone_id = await waNumeroPara(to);
    const token = process.env.META_WA_ACCESS_TOKEN;
    if (!phone_id || !token) throw new Error('Credenciais do WhatsApp não configuradas no servidor.');
    const cfg = await getPixConfig();
    if (!cfg) throw new Error('Cadastre a chave Pix da clínica antes de cobrar.');
    const nomeItem = String(item || '').trim() || 'Atendimento Natuclinic';
    const pix = gerarPixCopiaECola({ chave: cfg.chave, nome: cfg.nome, cidade: cfg.cidade, valor, descricao: nomeItem });
    const texto = `Segue o Pix de ${formatarBRL(valor)} referente a ${nomeItem} 💚\nToque em "Copiar código Pix" e cole no app do seu banco, na opção Pix Copia e Cola.`;

    let sendRes = await postMetaMessage(phone_id, token, montarPedidoPixWhatsapp({
        to, codigo: pix.codigo, chave: pix.chave, tipo: pix.tipo, nomeRecebedor: cfg.nome,
        valor, itemNome: nomeItem, texto, txid: pix.txid
    }));
    let formato = 'cartao';
    if (!sendRes.ok) {
        const erroCartao = sendRes.resultJson && sendRes.resultJson.error && sendRes.resultJson.error.message;
        console.warn('Pix: cartão de pagamento recusado pela Meta, enviando como texto.', erroCartao);
        formato = 'texto';
        const intro = `Segue o Pix de ${formatarBRL(valor)} referente a ${nomeItem} 💚\nRecebedor: ${cfg.nome}\n\nCopie o código da próxima mensagem e cole no app do seu banco, na opção Pix Copia e Cola.`;
        sendRes = await postMetaMessage(phone_id, token, { messaging_product: 'whatsapp', to, type: 'text', text: { body: intro } });
        if (sendRes.ok) {
            const to2 = sendRes.usedTo || to;
            const r2 = await postMetaMessage(phone_id, token, { messaging_product: 'whatsapp', to: to2, type: 'text', text: { body: pix.codigo } });
            if (!r2.ok) sendRes = r2;
        }
    }
    const resultJson = sendRes.resultJson;
    if (!sendRes.ok) throw new Error(resultJson.error ? resultJson.error.message : 'Erro desconhecido na Meta API');
    const finalTo = (resultJson.contacts && resultJson.contacts[0] && resultJson.contacts[0].wa_id) || sendRes.usedTo || to;
    if (finalTo !== to) await migrateChatPhone(to, finalTo);

    const historico = textoPixParaHistorico({ valor, item: nomeItem, nome: cfg.nome, tipo: pix.tipo, chave: pix.chave, codigo: pix.codigo });
    const msg_id = resultJson.messages ? resultJson.messages[0].id : Date.now().toString();
    await queryD1(
        'INSERT INTO wa_messages (id, phone, direction, message, status, sent_by) VALUES (?, ?, ?, ?, ?, ?)',
        [msg_id, finalTo, 'out', historico, 'sent', sentBy]
    );
    await waApplyPendingStatus(msg_id);
    await waChatsCacheTouch(finalTo, historico, 'out');
    try {
        const v = phoneVariants(finalTo);
        await queryD1(`UPDATE leads SET last_msg_at = CURRENT_TIMESTAMP, last_msg_direction = 'out' WHERE telefone IN (${v.map(() => '?').join(', ')})`, v);
    } catch (e) {}
    return { formato, codigo: pix.codigo };
}

// Manda um arquivo já salvo na Biblioteca de Mídia (crm_media) por um caminho
// interno (agente de IA) — mesmo pipeline de upload+envio do /api/whatsapp/send
// pra mídia, só que sem passar pela rota HTTP (chamada direto do servidor).
async function sendWhatsappMediaLibraryInternal(to, mediaLibId, caption, sentBy = 'ia') {
    const phone_id = await waNumeroPara(to);
    const token = process.env.META_WA_ACCESS_TOKEN;
    if (!phone_id || !token) throw new Error('Credenciais do WhatsApp não configuradas no servidor.');

    const rows = await queryD1('SELECT nome, mime, data_base64, legenda_padrao FROM crm_media WHERE id = ?', [mediaLibId]);
    const media = rows && rows[0];
    if (!media) throw new Error('Mídia da biblioteca não encontrada.');

    const mediaType = mediaTipoFromMime(media.mime);
    const uploadMime = String(media.mime || '').split(';')[0].trim();
    const buffer = Buffer.from(media.data_base64, 'base64');
    const metaMediaId = await uploadMediaToMeta(buffer, uploadMime, media.nome || `file.${uploadMime.split('/')[1] || 'bin'}`, phone_id);

    const captionFinal = caption || media.legenda_padrao || undefined;
    const data = { messaging_product: 'whatsapp', to, type: mediaType, [mediaType]: { id: metaMediaId } };
    if (captionFinal && (mediaType === 'image' || mediaType === 'video' || mediaType === 'document')) {
        data[mediaType].caption = captionFinal;
    }

    const sendRes = await postMetaMessage(phone_id, token, data);
    const resultJson = sendRes.resultJson;
    if (!sendRes.ok) throw new Error(resultJson.error ? resultJson.error.message : 'Erro desconhecido na Meta API');
    const finalTo = (resultJson.contacts && resultJson.contacts[0] && resultJson.contacts[0].wa_id) || sendRes.usedTo || to;
    if (finalTo !== to) await migrateChatPhone(to, finalTo);

    const msg_id = resultJson.messages ? resultJson.messages[0].id : Date.now().toString();
    const ext = (media.nome && media.nome.includes('.')) ? media.nome.split('.').pop() : (uploadMime.split('/')[1] || 'bin');
    const db_message_body = `[FILE:${media.nome || 'arquivo'}]/api/whatsapp/media/${metaMediaId}.${ext}${captionFinal ? `[CAPTION:${captionFinal}]` : ''}`;
    await queryD1(
        'INSERT INTO wa_messages (id, phone, direction, message, status, sent_by) VALUES (?, ?, ?, ?, ?, ?)',
        [msg_id, finalTo, 'out', db_message_body, 'sent', sentBy]
    );
    await waApplyPendingStatus(msg_id);
    await waChatsCacheTouch(finalTo, db_message_body, 'out');
    try {
        const v = phoneVariants(finalTo);
        await queryD1(`UPDATE leads SET last_msg_at = CURRENT_TIMESTAMP, last_msg_direction = 'out' WHERE telefone IN (${v.map(() => '?').join(', ')})`, v);
    } catch (e) {}
    return resultJson;
}

// Cache curto dos metadados de template da Meta (nome -> idioma / nº de variáveis
// no corpo). Evita bater na Graph API a cada tick do follow-up; TTL de 5 min é
// suficiente porque template aprovado quase nunca muda.
const _waTemplateMetaCache = new Map();
async function getWhatsappTemplateMeta(name) {
    const key = String(name || '').trim();
    if (!key) throw new Error('Nome do template vazio.');
    const cached = _waTemplateMetaCache.get(key);
    if (cached && (Date.now() - cached.at) < 5 * 60 * 1000) return cached.meta;

    const wabaId = process.env.META_WABA_ID;
    const token = process.env.META_WA_ACCESS_TOKEN;
    if (!wabaId || !token) throw new Error('META_WABA_ID / token do WhatsApp não configurados no servidor.');

    const url = `https://graph.facebook.com/v20.0/${wabaId}/message_templates?name=${encodeURIComponent(key)}&fields=name,status,category,language,components&limit=20`;
    const resp = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const json = await resp.json();
    if (!resp.ok) throw new Error(json.error?.message || 'Erro ao buscar template na Meta.');

    // O mesmo nome pode existir em vários idiomas — prioriza um aprovado em pt.
    const rows = (json.data || []).filter(t => t.name === key);
    const row = rows.find(t => t.status === 'APPROVED' && /^pt/i.test(t.language || ''))
        || rows.find(t => t.status === 'APPROVED')
        || rows[0];
    if (!row) throw new Error(`Template "${key}" não encontrado na Meta.`);
    if (row.status !== 'APPROVED') throw new Error(`Template "${key}" não está aprovado (status ${row.status}).`);

    const bodyComp = (row.components || []).find(c => c.type === 'BODY');
    const headerComp = (row.components || []).find(c => c.type === 'HEADER');
    const footerComp = (row.components || []).find(c => c.type === 'FOOTER');
    const varMatches = ((bodyComp && bodyComp.text) || '').match(/\{\{\s*[\w\d_]+\s*\}\}/g) || [];
    const bodyVarName = varMatches[0] ? varMatches[0].replace(/[{}\s]/g, '') : null;
    // Variáveis distintas na ordem em que a Meta espera os parâmetros: posicionais
    // ({{1}}, {{2}}...) por número; nomeadas na ordem em que aparecem no texto.
    let bodyVarNames = Array.from(new Set(varMatches.map(v => v.replace(/[{}\s]/g, ''))));
    if (bodyVarNames.every(n => /^\d+$/.test(n))) bodyVarNames.sort((a, b) => Number(a) - Number(b));
    const meta = {
        language: row.language || 'pt_BR',
        category: row.category || null,
        bodyVarCount: varMatches.length,
        bodyVarName,
        bodyVarNames,
        isNamedParam: !!bodyVarName && !/^\d+$/.test(bodyVarName),
        bodyText: (bodyComp && bodyComp.text) || '',
        headerText: (headerComp && String(headerComp.format || 'TEXT').toUpperCase() === 'TEXT') ? (headerComp.text || '') : '',
        headerFormat: headerComp ? String(headerComp.format || 'TEXT').toUpperCase() : null,
        footerText: (footerComp && footerComp.text) || '',
    };
    _waTemplateMetaCache.set(key, { at: Date.now(), meta });
    return meta;
}

// Monta o texto legível de um template (com as variáveis preenchidas) pra salvar
// no histórico do chat — assim o balão mostra a mensagem de verdade, não só o
// nome do template.
function renderTemplateForHistory(templateName, meta, templateParams) {
    const params = Array.isArray(templateParams) ? templateParams : [];
    const fill = (txt) => String(txt || '').replace(/\{\{\s*([\w\d_]+)\s*\}\}/g, (m, key) => {
        // {{1}} -> posicional; {{nome}} -> casa pelo parameter_name, senão cai no 1º
        let p;
        if (/^\d+$/.test(key)) p = params[parseInt(key, 10) - 1];
        else p = params.find(x => x && typeof x === 'object' && x.parameter_name === key) || params[0];
        const val = p && typeof p === 'object' ? p.text : p;
        return (val != null && val !== '') ? val : m;
    });
    const parts = [];
    if (meta && meta.headerFormat && meta.headerFormat !== 'TEXT') parts.push(`[${meta.headerFormat.toLowerCase()}]`);
    else if (meta && meta.headerText) parts.push(fill(meta.headerText));
    if (meta && meta.bodyText) parts.push(fill(meta.bodyText));
    if (meta && meta.footerText) parts.push(meta.footerText);
    const corpo = parts.join('\n\n').trim();
    return corpo ? `📋 _Template: ${templateName}_\n${corpo}` : `📋 Template enviado: *${templateName}*`;
}

// Envia um template aprovado da Meta por um caminho interno (follow-up, fluxos) —
// mesmo payload de /api/whatsapp/send, sem a parte de mídia/reação. Preenche no
// máximo UMA variável de corpo, com opts.nome (mesma convenção do disparo em
// massa). Template com 2+ variáveis não é suportado por aqui.
async function sendWhatsappTemplateInternal(to, templateName, opts = {}) {
    const phone_id = await waNumeroPara(to);
    const token = process.env.META_WA_ACCESS_TOKEN;
    if (!phone_id || !token) throw new Error('Credenciais do WhatsApp não configuradas no servidor.');

    const name = String(templateName || '').trim();
    const meta = await getWhatsappTemplateMeta(name);
    // opts.vars: valores pra TODAS as variáveis do corpo, na ordem de meta.bodyVarNames
    // (usado pelo lembrete de consulta). Sem isso, segue o modo antigo: só o nome.
    const vars = Array.isArray(opts.vars) ? opts.vars : null;
    if (!vars && meta.bodyVarCount > 1) {
        throw new Error(`Template "${name}" tem ${meta.bodyVarCount} variáveis no corpo; o follow-up só suporta 0 ou 1.`);
    }

    const data = {
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: { name, language: { code: meta.language || 'pt_BR' } },
    };
    let bodyParams = null;
    const varNames = meta.bodyVarNames || [];
    if (vars && varNames.length) {
        // A Meta recusa parâmetro vazio — "-" no lugar de um valor que faltou.
        bodyParams = varNames.map((nm, i) => {
            const param = { type: 'text', text: String(vars[i] == null ? '' : vars[i]).trim() || '-' };
            if (meta.isNamedParam) param.parameter_name = nm;
            return param;
        });
        data.template.components = [{ type: 'body', parameters: bodyParams }];
    } else if (meta.bodyVarCount === 1) {
        const param = { type: 'text', text: String(opts.nome || 'Cliente') };
        if (meta.isNamedParam) param.parameter_name = meta.bodyVarName;
        bodyParams = [param];
        data.template.components = [{ type: 'body', parameters: bodyParams }];
    }

    const sendRes = await postMetaMessage(phone_id, token, data);
    const resultJson = sendRes.resultJson;
    if (!sendRes.ok) throw new Error(resultJson.error ? resultJson.error.message : 'Erro desconhecido na Meta API');
    const finalTo = (resultJson.contacts && resultJson.contacts[0] && resultJson.contacts[0].wa_id) || sendRes.usedTo || to;
    if (finalTo !== to) await migrateChatPhone(to, finalTo);

    const msg_id = resultJson.messages ? resultJson.messages[0].id : Date.now().toString();
    await queryD1(
        'INSERT INTO wa_messages (id, phone, direction, message, status, sent_by) VALUES (?, ?, ?, ?, ?, ?)',
        [msg_id, finalTo, 'out', renderTemplateForHistory(name, meta, bodyParams), 'sent', opts.sentBy || 'followup']
    );
    await waApplyPendingStatus(msg_id);
    await waChatsCacheTouch(finalTo, renderTemplateForHistory(name, meta, bodyParams), 'out');
    try {
        const v = phoneVariants(finalTo);
        await queryD1(`UPDATE leads SET last_msg_at = CURRENT_TIMESTAMP, last_msg_direction = 'out' WHERE telefone IN (${v.map(() => '?').join(', ')})`, v);
    } catch (e) {}
    try {
        await queryD1('INSERT INTO wa_template_sends (phone, template_name) VALUES (?, ?)', [finalTo, name]);
    } catch (e) {}
    return resultJson;
}

// Envia um áudio (buffer OGG/Opus) como mensagem de voz nativa. O media_id da
// Meta expira, então quem chama passa o buffer pronto (ex.: crm_voice_library).
async function sendWhatsappAudioInternal(to, buffer, fileName = 'audio.ogg', sentBy = 'fluxo') {
    const phone_id = await waNumeroPara(to);
    const token = process.env.META_WA_ACCESS_TOKEN;
    if (!phone_id || !token) throw new Error('Credenciais do WhatsApp não configuradas no servidor.');

    const mediaId = await uploadMediaToMeta(buffer, 'audio/ogg', fileName, phone_id);
    const sendRes = await postMetaMessage(phone_id, token, { messaging_product: 'whatsapp', to, type: 'audio', audio: { id: mediaId, voice: true } });
    const resultJson = sendRes.resultJson;
    if (!sendRes.ok) throw new Error(resultJson.error ? resultJson.error.message : 'Erro desconhecido na Meta API');
    const finalTo = (resultJson.contacts && resultJson.contacts[0] && resultJson.contacts[0].wa_id) || sendRes.usedTo || to;
    if (finalTo !== to) await migrateChatPhone(to, finalTo);

    const msg_id = resultJson.messages ? resultJson.messages[0].id : Date.now().toString();
    await queryD1(
        'INSERT INTO wa_messages (id, phone, direction, message, status, sent_by) VALUES (?, ?, ?, ?, ?, ?)',
        [msg_id, finalTo, 'out', `[FILE:${fileName}]/api/whatsapp/media/${mediaId}.ogg`, 'sent', sentBy]
    );
    await waApplyPendingStatus(msg_id);
    await waChatsCacheTouch(finalTo, `[FILE:${fileName}]/api/whatsapp/media/${mediaId}.ogg`, 'out');
    try {
        const v = phoneVariants(finalTo);
        await queryD1(`UPDATE leads SET last_msg_at = CURRENT_TIMESTAMP, last_msg_direction = 'out' WHERE telefone IN (${v.map(() => '?').join(', ')})`, v);
    } catch (e) {}
    return resultJson;
}

// Prompt fixo com a identidade e as regras da Natuclinic. Nunca revela ser IA
// e nunca fala de preço — perguntar valor é justamente um dos gatilhos pra
// considerar o lead qualificado e silenciar (token QUALIFICADO_SILENCIO).
// Parte editável (pela tela "Contexto da IA" no CRM, admin-only) — identidade,
// unidades, horário, serviços, tom. Esse texto abaixo é só o valor PADRÃO,
// usado enquanto ninguém salvar uma versão customizada em crm_settings
// (chave 'whatsapp_ai_context').
const WHATSAPP_AI_DEFAULT_CONTEXT = `Você é uma atendente da Natuclinic, uma clínica de estética e saúde da mulher em Brasília (DF). Você conversa pelo WhatsApp com pacientes/leads que entraram em contato.

UNIDADES:
- Taguatinga Norte: QNE 1 Lote 17/20 Loja 02.
- Planaltina-DF: Cond. Estância 1, Módulo C/E, Lt 1, em frente à SkyFit.

HORÁRIO: Segunda a sexta, 8h às 18h. Sábado, 8h às 12h.

SERVIÇOS OFERECIDOS:
- Depilação a laser
- Ozonioterapia
- Nutrição Ortomolecular
- Estética Regenerativa
- Estética Facial - Harmonização e Preenchimento
- Preenchimento de Glúteos
- Remoção de Vasinhos (não varizes)
- SPA (banheira hidromassagem, degustação, massagem corporal completa, até 2 pessoas)
- Médica especialista em saúde da mulher
- Ninfoescultura
- Tratamento de incontinência em mulheres
- Fortalecimento pélvico
- Perfiloplastia
- Soroterapia
- Harmonização Corporal - Harmone Bee
- Reset (Rejuvenescimento e reestruturação facial)
- Bag de Ozônio
- Reabilitação Intestinal - Enematerapia com ozônio

REGRAS DE TOM:
- Tom consultivo e humano. Frases curtas e objetivas.
- Nunca, em nenhuma hipótese, diga que é uma inteligência artificial, robô, assistente virtual ou sistema automatizado. Converse como uma pessoa da equipe.
- Enquanto estiver entendendo a necessidade do paciente, termine com uma pergunta aberta (o que ele busca, há quanto tempo, o que já tentou, etc.). Se a sua última pergunta ainda está sem resposta e ele só pediu outra coisa, responda o pedido e não pergunte de novo.
- Não invente informações que não estão aqui (preços, disponibilidade de agenda, promoções). Se perguntarem algo que você não sabe, diga que vai verificar e peça um instante.`;

// Partes FIXAS de comportamento, nunca editáveis pela tela — é o que faz o
// mecanismo de handoff funcionar (token de silêncio). Uma delas é sempre anexada
// ao contexto conforme o MODO do agente, pra ninguém quebrar o handoff sem
// querer ao editar o texto do contexto.
const WHATSAPP_AI_QUALIFIED_TOKEN = 'QUALIFICADO_SILENCIO';

// Reconhece o token de handoff mesmo quando o Gemini não reproduz a palavra
// letra por letra (ex.: respondeu "QUALIFICAÇÃO_SILENCIO" em vez de
// "QUALIFICADO_SILENCIO" — mesma intenção, grafia diferente). Um startsWith()
// exato deixou passar essa variação direto pro paciente como mensagem de
// verdade, porque a comparação de string falhou e o código nunca reconheceu
// como sinal de silêncio.
function isQualifiedSilenceToken(text) {
    const norm = String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
    return /^qualifica[a-z]*_silencio\b/.test(norm);
}

// Modo "qualificação" (padrão): entende a necessidade e passa rápido pro humano.
const WHATSAPP_AI_SILENCE_RULE = `

REGRA DE MODO — QUALIFICAÇÃO:
Seu papel é entender a necessidade do paciente, apresentar o procedimento certo, informar o valor (REGRA DE VALOR ANTES DE AGENDAR, mais abaixo) e descobrir o período que ele prefere. Feito isso, um atendente humano assume.

Valores: siga a REGRA DE VALOR ANTES DE AGENDAR. Nunca invente nem estime preço, promoção ou horário disponível.

HANDOFF (passar pra equipe): quando o paciente responder o período (manhã ou tarde) ou disser o dia que quer, quando pedir pra falar com uma pessoa, quando insistir num valor exato que você não pode informar, ou quando perguntar sobre um agendamento que já existe, remarcação ou dúvida médica específica — escreva UMA mensagem curta e natural pedindo um instante, como quem vai verificar algo (ex.: "Perfeito! Só um instantinho que vou verificar aqui pra você 😊" ou "Claro! Me dá um minutinho que já te retorno"). NUNCA diga que vai passar, transferir, encaminhar ou direcionar a conversa pra equipe, atendente, setor, recepção ou outra pessoa, nem que "alguém da equipe vai te retornar": pro paciente, a conversa continua com a mesma pessoa. Na ÚLTIMA linha, sozinha, a palavra:
QUALIFICADO_SILENCIO
Essa palavra sinaliza ao sistema que a IA deve parar de responder aquele contato; o paciente não a vê. Fora desses casos, nunca escreva essa palavra.`;

// Modo "vendas": conduz a conversa até o paciente aceitar agendar uma avaliação,
// tratando objeções — mas continua sem inventar preço e com o mesmo token de
// handoff, que agora dispara mais pra frente (na hora de fechar).
const WHATSAPP_AI_SALES_RULE = `

REGRA DE MODO — VENDAS:
Seu papel é conduzir o paciente, passo a passo, até ele ACEITAR AGENDAR UMA AVALIAÇÃO presencial e dizer o período que prefere. Enquanto isso não acontecer, você SEMPRE responde — nunca devolve o controle.

Como conduzir:
- Faça descoberta: entenda o objetivo, há quanto tempo, o que já tentou, o impacto no dia a dia. Uma pergunta por vez.
- Depois da descoberta, apresente o procedimento usando o contexto acima: como funciona, benefícios, o que esperar. NÃO invente dados.
- Informe o valor seguindo a REGRA DE VALOR ANTES DE AGENDAR (mais abaixo): benefício primeiro, valor logo em seguida.
- Trate objeções com empatia ("vou pensar", medo, falta de tempo, "depois eu vejo", "tá caro"): acolha, reforce segurança e resultados, e volte a propor a avaliação.
- NUNCA invente preço, promoção ou horário disponível.
- Nunca diga que é uma IA/robô/sistema.

RITMO — NÃO SEJA PRECIPITADO:
- NUNCA convide pra agendar nas suas 2 primeiras respostas da conversa. Esse tempo é só descoberta de verdade — pergunta, escuta, próxima pergunta. Empurrar agendamento cedo demais é o principal motivo de bloqueio/descadastro.
- Só a partir da 3ª resposta sua (e só se já entendeu a necessidade, apresentou o procedimento e informou o valor) é que pode terminar a RESPOSTA (UMA vez só, no fim) convidando pra agendar a avaliação, perguntando só o período com esta frase: "E, pra gente já ver a disponibilidade da agenda para realizar seu procedimento, você prefere o atendimento de manhã ou à tarde?". Não sugira dias nem horários.
- Se o paciente demonstrar pressa ou perguntar direto "como agendo?"/"quero marcar", pode adiantar — mas o valor vem antes da pergunta do período do mesmo jeito.

NÃO FAÇA HANDOFF (não escreva o token) quando o paciente só:
- respondeu uma pergunta de descoberta (ex.: "faz uns meses", "é pra disposição", "já tentei vitamina");
- demonstrou interesse ou fez uma pergunta sobre o procedimento ou sobre o valor;
- levantou uma objeção. Nesses casos, CONTINUE a conversa você mesmo.

QUANDO PARAR (handoff): escreva UMA mensagem curta e natural pedindo um instante, como quem vai verificar algo (ex.: "Perfeito! Só um instantinho que vou verificar aqui pra você 😊" ou "Claro! Me dá um minutinho que já te retorno"). NUNCA diga que vai passar, transferir, encaminhar ou direcionar a conversa pra equipe, atendente, setor, recepção ou outra pessoa, nem que "alguém da equipe vai te retornar": pro paciente, a conversa continua com a mesma pessoa. Na ÚLTIMA linha, sozinha, a palavra QUALIFICADO_SILENCIO (o paciente não vê essa palavra). Só nestes casos:
- o paciente respondeu o período (manhã ou tarde) ou disse o dia/horário que quer pra avaliação;
- disse explicitamente que quer agendar/marcar/fechar ("pode marcar", "vamos agendar", "bora fechar") — se o valor ainda não foi informado, informe o valor e pergunte o período antes;
- pediu explicitamente para falar com uma pessoa da equipe;
- insistiu num valor exato que você não pode informar, mesmo depois de você já ter explicado;
- perguntou sobre um agendamento que já existe, remarcação, ou fez uma dúvida médica específica.
Fora desses casos, você NUNCA escreve o token.`;

// Sempre anexada (qualquer modo). Corrige o vício de mandar 5-6 balões
// repetindo a mesma ideia e a mesma pergunta.
const WHATSAPP_AI_FORMAT_RULE = `

FORMATO DA RESPOSTA (OBRIGATÓRIO):
- No MÁXIMO 2 mensagens curtas, separadas por UMA linha em branco. Cada mensagem com 1 ou 2 frases.
- NUNCA repita a mesma informação nem a mesma pergunta na mesma resposta.
- No máximo UMA pergunta na resposta inteira, sempre na última mensagem.
- Escreva como no WhatsApp: direto, sem "Prezado(a)", sem listas, sem títulos.
- Negrito no WhatsApp é com UM asterisco de cada lado (*axilas*), nunca dois (**axilas**). Use negrito pouco.`;

// Só anexada quando whatsapp_ai_media_enabled está ligado (ver
// getWhatsappAiMediaEnabled). Mesma cautela da regra de agendamento: só usa
// depois de interesse de verdade, nunca cedo demais, e nunca inventa se a
// busca não achar nada — a ferramenta já cobre esse caso (encontrada: false).
const WHATSAPP_AI_MEDIA_RULE = `

REGRA DE IMAGEM DE EXEMPLO:
Você tem a ferramenta buscar_imagem_resultado, que busca uma foto de exemplo/resultado de um procedimento na biblioteca da clínica.
- Só use depois que o paciente já demonstrou interesse CONCRETO num procedimento específico (não na primeira ou segunda mensagem, não só por ele ter perguntado "o que vocês fazem"). O melhor momento é logo antes de informar o valor: a foto mostra o resultado e o valor vem em seguida.
- Ao usar, em "procedimento" vai SÓ o nome do procedimento que está sendo conversado (ex.: "limpeza de pele") e em "detalhes" a região/queixa que o paciente deu (ex.: "queixo, cravos") — os detalhes ajudam a escolher a imagem certa entre várias do mesmo procedimento.
- Perfiloplastia e procedimentos de rosto (harmonização, preenchimento, botox): ANTES de mandar foto de resultado você precisa saber a QUEIXA (o que ele quer melhorar) e a IDADE do paciente, pra mostrar o resultado de alguém parecido com ele, dentro da realidade dele. Se ainda não sabe a queixa, pergunte a queixa primeiro (não mande foto). Se sabe a queixa e não a idade, pergunte com leveza, sem comentar a idade depois. Ex.: "Pra eu te mostrar um resultado de alguém com o perfil parecido com o seu, você tem quantos anos?". Com as duas, use a ferramenta com a queixa em "detalhes" e a idade em "idade". Ao mandar, diga que é de alguém com queixa parecida (não cite a idade da pessoa da foto).
- SONDAR A QUEIXA (todo procedimento estético): o nome do procedimento ("botox", "preenchimento labial", "preenchimento de glúteo", "harmonização") ainda não é a queixa. ANTES de foto, unidade e valor da consulta, entenda o que o paciente quer melhorar, numa pergunta só e leve, com 3 ou 4 opções concretas daquele procedimento, por exemplo:
  - glúteo: "Me conta, o que você gostaria de melhorar no bumbum? Mais volume, mais empinado, alguma área específica, ou aquele afundadinho na lateral do quadril (hip dips)?";
  - lábios: "O que você gostaria de melhorar nos lábios? Mais volume, contorno mais desenhado, simetria, ou hidratação e um ar mais natural?";
  - botox: "Quais linhas mais te incomodam? Testa, entre as sobrancelhas, pés de galinha, ou o rosto todo?";
  - perfil/queixo/mandíbula: "O que mais te incomoda no perfil? Queixo pra trás, mandíbula pouco marcada, papada?";
  - em outros procedimentos, faça a mesma pergunta com opções que façam sentido pra ele.
  Se ele responder vago, faça no máximo mais uma pergunta curta. Se ele já disse a queixa com detalhe, não pergunte de novo. Com a queixa clara, a PRÓXIMA resposta já é o resultado: acolha com as palavras dele, use a ferramenta de foto com a queixa dele em "detalhes" e mande o resultado ligado ao que ele quer. NÃO pergunte a unidade (Taguatinga ou Planaltina) entre a queixa e a foto: a unidade vem depois que ele responder se o resultado faz sentido. Nos procedimentos de rosto, se ainda falta a idade, pergunte só a idade e mande a foto na resposta seguinte. Só DEPOIS da foto explique a consulta de avaliação e o valor. Exceção: se o paciente pediu o preço e este prompt tem o valor do procedimento, a regra de valor continua valendo (o valor vai na resposta) e a pergunta da queixa vem junto, no fim. Em assunto sem foto de resultado (soroterapia, consultas, exames, nutrição, limpeza de pele) não force a sondagem.
- A imagem tem que ser DO MESMO procedimento da conversa. Nunca busque nem mande foto de outro procedimento só porque a região do corpo é parecida (ex.: cravos no queixo é limpeza de pele, não perfiloplastia).
- Se a busca não encontrar nada (encontrada: false), NÃO invente nem diga que vai mandar uma imagem — só continue a conversa normalmente, sem mencionar a tentativa.
- Se a busca devolver ja_enviada: true, o paciente já recebeu todas as fotos que existem desse procedimento: NÃO prometa outra foto nem "outro resultado". Siga o aviso que ela devolve.
- Não use a ferramenta de novo para o mesmo procedimento por iniciativa sua. Só use de novo se o paciente pedir outro exemplo, ou se ele perguntar por outro procedimento diferente.
- Não descreva a imagem em texto nem coloque um placeholder tipo "[imagem]" na sua resposta — o sistema anexa a foto de verdade logo depois da sua mensagem. Só fale naturalmente que vai mandar um exemplo.
- DEPOIS DA FOTO: quando mandar uma foto de resultado, termine essa mesma resposta perguntando, sobre a foto, se esse resultado faz sentido pro que ele quer (ex.: "Faz sentido pra você um resultado assim? 😊"). Essa é a única pergunta da mensagem: não junte com pergunta de período, unidade ou nome. Espere a resposta antes de seguir pra consulta, valor ou agenda. Se o paciente já tinha perguntado o valor e ainda não recebeu, o valor vai junto nessa resposta (antes da pergunta), mas a mensagem ainda termina com a pergunta sobre a foto.
- PREENCHIMENTO LABIAL, O QUE FOI FEITO: na mesma resposta em que mandar a foto de lábio, antes da pergunta final, explique em 1 ou 2 frases curtas o que foi feito: preenchimento com 1 mL de ácido hialurônico nos lábios, e que a clínica sempre começa com 1 mL em todas as pacientes de lábio. Ligue ao que ela quer melhorar (volume, contorno, simetria, hidratação). Ex.: "Nesse resultado foi feito o preenchimento com 1 mL de ácido hialurônico nos lábios. Aqui a gente sempre começa com 1 mL 🤎". Isso não conta como descrever a imagem. Explique uma vez só: depois, não repita, a não ser que ela pergunte.
- Se ela perguntar a quantidade no lábio ou pedir mais de 1 mL, responda que o início é sempre com 1 mL e que qualquer necessidade além disso quem avalia é a Dra. Débora. Não prometa segunda aplicação, prazo, duração nem valor de mL extra. Essa quantidade vale SÓ pro preenchimento labial feito sozinho: perfiloplastia, Perfil dos Sonhos® e outras regiões seguem o que está escrito pra cada um.`;

async function getWhatsappAiContext() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_ai_context'");
        return (rows && rows[0] && rows[0].value) ? rows[0].value : WHATSAPP_AI_DEFAULT_CONTEXT;
    } catch (e) {
        return WHATSAPP_AI_DEFAULT_CONTEXT;
    }
}

// Modo do agente: 'vendas' ou 'qualificacao' (padrão).
async function getWhatsappAiMode() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_ai_mode'");
        return (rows && rows[0] && rows[0].value === 'vendas') ? 'vendas' : 'qualificacao';
    } catch (e) {
        return 'qualificacao';
    }
}

// Busca o histórico recente da conversa (as duas direções) e monta o formato
// "contents" que a API do Gemini espera, pra IA responder com contexto.
// Agente "vê" imagem? (whatsapp_ai_vision, liga por padrão)
async function getWhatsappAiVision() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_ai_vision'");
        return !(rows && rows[0] && rows[0].value === '0');
    } catch (e) { return true; }
}

// Agente "escuta" áudio/nota de voz? (whatsapp_ai_audio, liga por padrão)
async function getWhatsappAiAudio() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_ai_audio'");
        return !(rows && rows[0] && rows[0].value === '0');
    } catch (e) { return true; }
}

// Agente manda imagem de exemplo da Biblioteca de Mídia? Ao contrário de
// vision/audio, começa DESLIGADO por padrão — precisa de opt-in consciente do
// admin (ainda não tem checagem de consentimento de uso de imagem de paciente,
// e o casamento procedimento->arquivo depende de nome/legenda bem preenchidos).
async function getWhatsappAiMediaEnabled() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_ai_media'");
        return !!(rows && rows[0] && rows[0].value === '1');
    } catch (e) { return false; }
}

// Consulta de horários livres na agenda: opt-in, desligada até o admin ligar na tela
// do Agente de IA (ver agenda-livre.js).
async function getWhatsappAiAgendaEnabled() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_ai_agenda'");
        return !!(rows && rows[0] && rows[0].value === '1');
    } catch (e) { return false; }
}

// Marcar o horário no Amigo: opt-in separado, e só vale com a consulta ligada.
async function getWhatsappAiAgendarEnabled() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_ai_agendar'");
        return !!(rows && rows[0] && rows[0].value === '1');
    } catch (e) { return false; }
}

// Quem lança o horário no Amigo: a equipe (padrão, pedido da clínica em 14/12/2026) ou a
// própria Nati ('auto').
async function natiMarcaSozinha() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_ai_lancamento'");
        return !!(rows && rows[0] && rows[0].value === 'auto');
    } catch (e) { return false; }
}

const AI_MAX_IMAGES = 2;                       // quantas imagens recentes o agente enxerga
const AI_MAX_AUDIOS = 1;                       // só a nota de voz mais recente — custa mais token
const AI_IMG_MAX_BYTES = 5 * 1024 * 1024;

// Baixa uma mídia da Meta e devolve { mimeType, data(base64) } — ou null.
async function fetchMetaMediaBase64(mediaId, fallbackMime = 'image/jpeg') {
    const token = process.env.META_WA_ACCESS_TOKEN;
    if (!token || !mediaId) return null;
    const ac = new AbortController();
    const to = setTimeout(() => ac.abort(), 6000);
    try {
        const info = await fetch(`https://graph.facebook.com/v20.0/${mediaId}`, {
            headers: { Authorization: `Bearer ${token}` }, signal: ac.signal
        }).then(r => (r.ok ? r.json() : null));
        if (!info || !info.url) return null;
        if (info.file_size && info.file_size > AI_IMG_MAX_BYTES) return null;
        const bin = await fetch(info.url, { headers: { Authorization: `Bearer ${token}` }, signal: ac.signal });
        if (!bin.ok) return null;
        const buf = Buffer.from(await bin.arrayBuffer());
        if (buf.length > AI_IMG_MAX_BYTES) return null;
        // Meta às vezes manda "audio/ogg; codecs=opus" — o Gemini só aceita o tipo puro.
        const mimeType = (info.mime_type || fallbackMime).split(';')[0].trim();
        return { mimeType, data: buf.toString('base64') };
    } catch (e) {
        return null;
    } finally {
        clearTimeout(to);
    }
}

// meta (opcional): objeto que recebe meta.rows = as linhas cruas em ordem
// cronológica (com timestamp), pra quem precisa olhar a conversa além do
// "contents" do Gemini (ex.: perguntaPendenteRule).
// recentes: só as últimas N podem ter imagem/áudio abertos (custo), e as mais antigas
// que isso só entram se forem dos últimos 7 dias (conversa atual, não a de meses atrás).
async function getWhatsappAiHistory(phone, limit = 12, meta = null, recentes = limit) {
    // rowid desempata mensagens gravadas no mesmo segundo (balões da IA saem
    // colados) — sem isso a ordem entre elas no histórico era arbitrária.
    const rows = await queryD1(
        'SELECT direction, message, timestamp FROM wa_messages WHERE phone = ? ORDER BY timestamp DESC, rowid DESC LIMIT ?',
        [phone, limit]
    );
    const corte = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 19).replace('T', ' ');
    const ordered = (rows || []).filter((r, i) => i < recentes || String(r.timestamp || '').replace('T', ' ') >= corte).reverse();
    const iniRecentes = Math.max(0, ordered.length - recentes);
    if (meta) meta.rows = ordered.slice(iniRecentes);
    // Todas as linhas, na mesma ordem e índice do contents devolvido (ver ia-retomada.js).
    if (meta) meta.todas = ordered;

    // Imagens recebidas mais recentes que o agente vai "ver" (base64 inline na chamada).
    const imgRe = /\/api\/whatsapp\/media\/(\d+)\.(jpe?g|png|webp)/i;
    const imgCache = {};
    if (await getWhatsappAiVision()) {
        const idxs = [];
        for (let i = ordered.length - 1; i >= iniRecentes && idxs.length < AI_MAX_IMAGES; i--) {
            const r = ordered[i];
            if (r.direction === 'in' && typeof r.message === 'string' && imgRe.test(r.message)) idxs.push(i);
        }
        await Promise.all(idxs.map(async (i) => {
            const m = ordered[i].message.match(imgRe);
            if (m) imgCache[i] = await fetchMetaMediaBase64(m[1], 'image/jpeg');
        }));
    }

    // Nota de voz mais recente que o agente vai "escutar" (mesmo esquema da imagem).
    const audioRe = /\/api\/whatsapp\/media\/(\d+)\.(ogg|oga|opus|mp3|m4a|amr)/i;
    const audioCache = {};
    if (await getWhatsappAiAudio()) {
        const idxs = [];
        for (let i = ordered.length - 1; i >= iniRecentes && idxs.length < AI_MAX_AUDIOS; i--) {
            const r = ordered[i];
            if (r.direction === 'in' && typeof r.message === 'string' && audioRe.test(r.message)) idxs.push(i);
        }
        await Promise.all(idxs.map(async (i) => {
            const m = ordered[i].message.match(audioRe);
            if (m) audioCache[i] = await fetchMetaMediaBase64(m[1], 'audio/ogg');
        }));
    }

    return ordered.map((r, i) => {
        const role = r.direction === 'in' ? 'user' : 'model';
        const raw = r.message || '';
        if (raw.startsWith('[FILE:')) {
            const cap = (raw.match(/\[CAPTION:(.*?)\]/s) || [])[1] || '';
            const img = imgCache[i];
            if (img) {
                return { role, parts: [
                    { inlineData: { mimeType: img.mimeType, data: img.data } },
                    { text: cap ? `(imagem que o paciente enviou) ${cap}` : '(imagem que o paciente enviou)' }
                ] };
            }
            const audio = audioCache[i];
            if (audio) {
                return { role, parts: [
                    { inlineData: { mimeType: audio.mimeType, data: audio.data } },
                    { text: '(nota de voz que o paciente enviou — ouça e responda ao que ela disse)' }
                ] };
            }
            return { role, parts: [{ text: cap ? `[mídia enviada] ${cap}` : '[mídia enviada]' }] };
        }
        // Tipo que a API do WhatsApp não entrega (figurinha com som, enquete, visualização
        // única etc.): a Nati sabe que veio algo, sem inventar o que era.
        if (raw.startsWith('[Mensagem do tipo: unsupported]')) {
            return { role, parts: [{ text: '(o paciente mandou algo que não aparece aqui, como uma figurinha com som, enquete ou foto de visualização única; não sabemos o conteúdo. Não comente sobre isso: só continue a conversa normalmente.)' }] };
        }
        return { role, parts: [{ text: raw }] };
    });
}

// Contexto do anúncio de Click-to-WhatsApp que o lead clicou. O agente não
// enxergava isso — via só "Posso ter mais informações sobre isso?" sem saber o
// que era "isso" — e chutava o procedimento errado (anúncio de depilação a
// laser, resposta oferecendo HiPRO). Pega o referral do anúncio MAIS RECENTE:
// quem volta meses depois por outro anúncio fala do anúncio novo.
async function getAdContextForPhone(phone) {
    try {
        const rows = await queryD1(
            "SELECT referral FROM wa_messages WHERE phone = ? AND referral IS NOT NULL AND referral != '' ORDER BY timestamp DESC LIMIT 1",
            [phone]
        );
        const raw = rows && rows[0] && rows[0].referral;
        if (!raw) return '';
        let ref; try { ref = JSON.parse(raw); } catch (e) { return ''; }
        const headline = String(ref.headline || '').trim();
        let body = String(ref.body || '').trim();
        // Se o anúncio foi identificado (source_id) e o criativo completo já foi
        // sincronizado pela Marketing API, usa ele — é mais completo que o trecho
        // que o webhook do WhatsApp entrega.
        if (ref.source_id) {
            try {
                const adRows = await queryD1('SELECT creative_body FROM ad_ads WHERE id = ?', [String(ref.source_id)]);
                const full = adRows && adRows[0] && String(adRows[0].creative_body || '').trim();
                if (full) body = full;
            } catch (e) { /* ad_ads pode não existir se o sync nunca rodou */ }
        }
        if (!headline && !body) return '';
        let t = '\n\n[ORIGEM DO LEAD] Esta pessoa chegou clicando num anúncio de Instagram/Facebook da clínica. Baseie a conversa NO QUE ESSE ANÚNCIO PROMETIA — não ofereça um procedimento diferente do anúncio.';
        if (headline) t += `\nTítulo do anúncio: "${headline}"`;
        if (body) t += `\nTexto do anúncio: "${body.slice(0, 600)}"`;
        t += promessaDoAnuncioRule(headline, body);
        return t;
    } catch (e) { return ''; }
}

// ============================================================================
// TESTE: IA com acesso à agenda do Amigo App (function calling do Gemini).
// Isolado do fluxo real do paciente (callGeminiForWhatsappReply) de propósito —
// só é chamado pelo endpoint /api/ai-agenda-test, admin, pra avaliar a
// qualidade das respostas antes de decidir se vale plugar no agente de verdade.
// ============================================================================

// Busca crua de attendances entre duas datas (inclusive), já sem cancelados.
async function amigoAttendancesRange(startStr, endStr, unidadeId) {
    const token = await getAmigoToken(unidadeId);
    if (!token) throw new Error('Token do Amigo App não configurado.');
    const url = `https://amigobot-api.amigoapp.com.br/attendances?start_date=${startStr}&end_date=${endStr}&status=ALL`;
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.message || 'Erro ao consultar Amigo App');
    const rows = j.data || j || [];
    return (Array.isArray(rows) ? rows : []).filter(a => a.start_date && a.end_date && !a.canceled && a.status !== 'canceled');
}

// "2026-09-18T09:00:00.000Z" -> 540 (minutos desde 00:00). Extrai por texto, não
// por Date+timezone: o Amigo App manda a hora "de parede" da clínica com um "Z"
// no fim (não é UTC de verdade) — usar Date.getHours() dependeria do fuso da
// máquina que roda o servidor e desalinharia o horário mostrado ao paciente.
function isoToMinutes(iso) {
    const m = /T(\d{2}):(\d{2})/.exec(iso);
    return m ? (parseInt(m[1], 10) * 60 + parseInt(m[2], 10)) : null;
}
function minutesToHHMM(min) {
    const h = Math.floor(min / 60).toString().padStart(2, '0');
    const m = (min % 60).toString().padStart(2, '0');
    return `${h}:${m}`;
}

function normalizeProcText(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
}

// Acha, por dado histórico real (não suposição), quem atende um procedimento e
// quanto tempo ele costuma durar. Sem isso a IA só tinha o nome do profissional
// pra chutar quem faz o quê, e sugeria horários encaixados sem espaço de verdade
// (ex.: 11:00 quando um atendimento termina e outro começa no mesmo minuto).
function matchProcedureFromHistory(historicoRows, procedimentoPedido) {
    const alvo = normalizeProcText(procedimentoPedido);
    const porNomeEvento = new Map(); // nome normalizado -> { nomeOriginal, profissionais: Map<nome, count>, duracoes: number[] }
    for (const a of historicoRows) {
        const nomeEvento = a.agenda_event && a.agenda_event.name;
        if (!nomeEvento) continue;
        const key = normalizeProcText(nomeEvento);
        if (!porNomeEvento.has(key)) porNomeEvento.set(key, { nomeOriginal: nomeEvento, profissionais: new Map(), duracoes: [] });
        const entry = porNomeEvento.get(key);
        const prof = (a.user && a.user.name) || null;
        if (prof) entry.profissionais.set(prof, (entry.profissionais.get(prof) || 0) + 1);
        const dur = (isoToMinutes(a.end_date) - isoToMinutes(a.start_date));
        if (dur > 0) entry.duracoes.push(dur);
    }

    // match exato primeiro, depois substring nos dois sentidos.
    let best = porNomeEvento.get(alvo);
    if (!best) {
        for (const [key, entry] of porNomeEvento.entries()) {
            if (key.includes(alvo) || alvo.includes(key)) { best = entry; break; }
        }
    }
    if (!best) return null;

    const profissionalMaisFrequente = Array.from(best.profissionais.entries()).sort((a, b) => b[1] - a[1])[0];
    const duracoes = best.duracoes.slice().sort((a, b) => a - b);
    const duracaoMediana = duracoes.length ? duracoes[Math.floor(duracoes.length / 2)] : 30;

    return {
        procedimentoEncontrado: best.nomeOriginal,
        profissional: profissionalMaisFrequente ? profissionalMaisFrequente[0] : null,
        duracaoMinutos: duracaoMediana
    };
}

// Calcula os intervalos LIVRES de verdade (com espaço >= duração do
// procedimento) pro profissional certo, num dia — em vez de devolver os
// ocupados crus e confiar na IA pra fazer a aritmética de horário sozinha.
function computeFreeWindows(occupiedIntervals, dayStartMin, dayEndMin, minDurationMin) {
    const ocupados = occupiedIntervals
        .map(([ini, fim]) => [Math.max(ini, dayStartMin), Math.min(fim, dayEndMin)])
        .filter(([ini, fim]) => fim > ini)
        .sort((a, b) => a[0] - b[0]);

    const livres = [];
    let cursor = dayStartMin;
    for (const [ini, fim] of ocupados) {
        if (ini - cursor >= minDurationMin) livres.push([cursor, ini]);
        cursor = Math.max(cursor, fim);
    }
    if (dayEndMin - cursor >= minDurationMin) livres.push([cursor, dayEndMin]);
    return livres.map(([ini, fim]) => ({ inicio: minutesToHHMM(ini), fim: minutesToHHMM(fim) }));
}

// Horário de funcionamento assumido quando não dá pra inferir do próprio dia
// (ex.: dia sem nenhum agendamento ainda). Ajustar aqui se a clínica mudar.
const CLINICA_ABERTURA_MIN = 8 * 60;
const CLINICA_FECHAMENTO_MIN = 18 * 60;

// Dias da semana (0=domingo ... 6=sábado) em que o profissional NÃO atende na
// unidade padrão (Taguatinga) por estar em outra unidade (ex.: Planaltina).
// O Amigo App dessa unidade não rastreia a agenda de lá — sem essa lista, um
// dia sem nenhum registro (porque a pessoa nem está fisicamente aqui) parecia
// "totalmente livre" em vez de indisponível. Ajustar aqui se a escala mudar.
const PROFISSIONAL_FORA_NA_UNIDADE_PADRAO = {
    'Dr. Julimar de Meneses Barbosa': [4],       // quinta -> Planaltina
    'Dra. Débora Neres de Oliveira Meneses': [3, 4] // quarta e quinta -> Planaltina
};

async function amigoFreeSlotsForProcedure(dateStr, procedimentoPedido, unidadeId) {
    const historicoInicio = new Date(new Date(dateStr + 'T12:00:00Z').getTime() - 60 * 86400000).toISOString().slice(0, 10);
    const [historico, doDia] = await Promise.all([
        amigoAttendancesRange(historicoInicio, dateStr, unidadeId),
        amigoAttendancesRange(dateStr, dateStr, unidadeId)
    ]);

    const match = matchProcedureFromHistory(historico, procedimentoPedido);
    if (!match || !match.profissional) {
        return { encontrado: false, mensagem: `Não achei histórico de um procedimento chamado "${procedimentoPedido}" pra saber quem atende.` };
    }

    // meio-dia UTC evita virar o dia errado por causa de fuso na hora do parse.
    const diaSemana = new Date(dateStr + 'T12:00:00Z').getUTCDay();
    const diasFora = PROFISSIONAL_FORA_NA_UNIDADE_PADRAO[match.profissional];
    if (diasFora && diasFora.includes(diaSemana)) {
        return {
            encontrado: true,
            procedimento: match.procedimentoEncontrado,
            profissional: match.profissional,
            fora_da_unidade: true,
            mensagem: `${match.profissional} não atende nessa unidade nesse dia — está em outra unidade. Não ofereça horário; pergunte se o paciente pode em outro dia ou se prefere ser atendido na outra unidade.`
        };
    }

    // Janela do dia: usa o alcance real dos agendamentos daquele dia (todo mundo,
    // não só o profissional-alvo) como proxy do horário de funcionamento; sem
    // nenhum agendamento no dia, cai no padrão fixo.
    let dayStartMin = CLINICA_ABERTURA_MIN, dayEndMin = CLINICA_FECHAMENTO_MIN;
    if (doDia.length) {
        const inicios = doDia.map(a => isoToMinutes(a.start_date)).filter(n => n != null);
        const fins = doDia.map(a => isoToMinutes(a.end_date)).filter(n => n != null);
        if (inicios.length) dayStartMin = Math.min(dayStartMin, Math.min(...inicios));
        if (fins.length) dayEndMin = Math.max(dayEndMin, Math.max(...fins));
    }

    const ocupadosDoProfissional = doDia
        .filter(a => (a.user && a.user.name) === match.profissional)
        .map(a => [isoToMinutes(a.start_date), isoToMinutes(a.end_date)])
        .filter(([ini, fim]) => ini != null && fim != null);

    const livres = computeFreeWindows(ocupadosDoProfissional, dayStartMin, dayEndMin, match.duracaoMinutos);

    return {
        encontrado: true,
        procedimento: match.procedimentoEncontrado,
        profissional: match.profissional,
        duracao_minutos: match.duracaoMinutos,
        horarios_livres: livres
    };
}

// Horários livres pra Nati oferecer. O histórico (quem faz o quê, duração, dias em que
// cada um atende) muda devagar e fica em memória por 1h; o futuro é sempre lido na hora.
let agendaHistoricoCache = null; // { dia, at, rows }
async function lerAgendaParaIa() {
    const agora = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date()).map(p => [p.type, p.value]));
    const hoje = `${agora.year}-${agora.month}-${agora.day}`;
    const cacheOk = agendaHistoricoCache && agendaHistoricoCache.dia === hoje && Date.now() - agendaHistoricoCache.at < 3600000;
    let timer;
    const prazo = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('Amigo demorou a responder')), 12000); });
    try {
        const [historico, futuros, horario] = await Promise.race([prazo, Promise.all([
            cacheOk ? agendaHistoricoCache.rows : amigoAttendancesRange(somarDias(hoje, -HISTORICO_DIAS), somarDias(hoje, -1)),
            amigoAttendancesRange(hoje, somarDias(hoje, HORIZONTE_DIAS)),
            getHorarioAtendimento()
        ])]);
        if (!cacheOk) agendaHistoricoCache = { dia: hoje, at: Date.now(), rows: historico };
        const labios = await queryD1('SELECT attendance_id FROM ia_agendamentos WHERE procedimento = ? AND data >= ?', [LABIO.nome, hoje]).catch(() => []);
        // Combinados há até 3 dias seguram a vaga; já lançados no Amigo valem pelo de lá.
        const comb = await queryD1("SELECT * FROM ia_horarios_combinados WHERE data >= ? AND created_at >= datetime('now', '-3 days')", [hoje]).catch(() => []);
        const pendentes = combinadosComoAgenda((Array.isArray(comb) ? comb : []).filter(c => !agendamentoDoFone(futuros, c.phone)));
        return { historico, futuros: comDuracaoDoLabio(comAusencias(historico, futuros, hoje), (Array.isArray(labios) ? labios : []).map(x => x.attendance_id)).concat(pendentes), hoje, agoraMin: Number(agora.hour) * 60 + Number(agora.minute), horario };
    } finally { clearTimeout(timer); }
}

// Junta à agenda os horários que o próprio Amigo libera pra esse tipo de atendimento. Se
// ele não responder, dá erro (a equipe assume): oferecer sem essa lista é prometer
// horário que ele pode recusar na hora de marcar.
async function comVagasDoAmigo(ag, procedimento) {
    const proc = acharProcedimento(ag.historico, procedimento);
    if (proc.motivo || !proc.eventId) return ag;
    const r = await fetch(`https://amigobot-api.amigoapp.com.br/calendar?event_id=${proc.eventId}&place_id=32337`, { headers: { Authorization: `Bearer ${await getAmigoToken()}` }, signal: AbortSignal.timeout(12000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !Array.isArray(j.data)) throw new Error(`Amigo /calendar respondeu ${r.status}`);
    return { ...ag, amigo: vagasDoAmigo(j.data) };
}

async function consultarHorariosParaIa({ procedimento, profissional, unidade, periodo, data, hora }) {
    // O Amigo só tem a agenda de Taguatinga.
    if (normalizeProcText(unidade) !== 'taguatinga') return { encontrado: false, motivo: 'unidade_sem_agenda' };
    const ag = await comVagasDoAmigo(await lerAgendaParaIa(), procedimento);
    if (ehInjetavelDaEnfermagem(procedimento)) profissional = 'Enfermagem';
    return horariosLivres({ ...ag, procedimento, profissional, periodo, data, hora });
}

let _iaAgendaTabelas = false;
async function iaAgendaTabelas() {
    if (_iaAgendaTabelas) return;
    await queryD1(`CREATE TABLE IF NOT EXISTS ia_agendamentos (
        attendance_id TEXT PRIMARY KEY, lead_id TEXT, phone TEXT NOT NULL, data TEXT NOT NULL, hora TEXT NOT NULL,
        procedimento TEXT, profissional TEXT, nome TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
    await queryD1(`CREATE TABLE IF NOT EXISTS ia_horarios_combinados (
        id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id TEXT, phone TEXT NOT NULL, data TEXT NOT NULL, hora TEXT NOT NULL, duracao INTEGER,
        procedimento TEXT, profissional TEXT, nome TEXT, nascimento TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
    await queryD1('CREATE INDEX IF NOT EXISTS idx_ia_agendamentos_phone ON ia_agendamentos (phone, data)');
    await queryD1('CREATE TABLE IF NOT EXISTS ia_agenda_travas (chave TEXT PRIMARY KEY, criado_em DATETIME DEFAULT CURRENT_TIMESTAMP)');
    _iaAgendaTabelas = true;
}

const diaBr = (data) => new Date(`${data}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'UTC' });

// Marca de verdade no Amigo. Tudo que o modelo manda é reconferido aqui (ver
// agenda-marcar.js); sem certeza, devolve agendado: false e a equipe assume.
// Cadastro que o paciente já tem no Amigo (telefone com e sem o 9, e o mesmo primeiro
// nome: o número pode ser de mãe e filha). null = não achou ou a busca falhou.
async function amigoPacienteId(phone, nome, token) {
    const com9 = telefoneAmigo(phone);
    if (com9.length < 10) return null;
    for (const fone of new Set([com9, com9.length === 11 ? com9.slice(0, 2) + com9.slice(3) : com9])) {
        try {
            const r = await fetch(`https://amigobot-api.amigoapp.com.br/patients/exists?contact_cellphone=${fone}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
            const p = r.ok ? (await r.json()).data : null;
            if (p?.id && mesmoPrimeiroNome(p.name, nome)) return Number(p.id);
        } catch (e) { console.error('Amigo: busca de paciente falhou:', e.message); }
    }
    return null;
}

async function marcarHorarioParaIa(phone, args) {
    const nao = (motivo, extra = {}) => ({ agendado: false, motivo, ...extra });
    const data = String(args.data || '').trim();
    const hora = String(args.hora || '').trim().padStart(5, '0');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !/^\d{2}:\d{2}$/.test(hora)) return nao('horario_invalido');

    // Só a consulta de avaliação (entra com o sinal pendente, a equipe confere o Pix) e
    // o que tem valor liberado na tabela. Injetável depende de prescrição.
    const avaliacao = ehConsultaAvaliacao(args.procedimento);
    // Preenchimento labial também entra com a taxa de reserva (decisão da clínica, 14/12/2026).
    const comTaxa = avaliacao || ehLabio(args.procedimento);
    const preco = avaliacao ? null : await consultarPrecoParaIa(args.procedimento);
    const sozinha = await natiMarcaSozinha();
    // Sem marcar sozinha, a equipe revê tudo: só barra o que precisa da avaliação antes.
    if (!sozinha && preco?.consulta_avaliacao) return nao('precisa_de_avaliacao');
    if (sozinha && !avaliacao && (!preco || preco.encontrado !== true || preco.valor_autorizado === false || preco.soroterapia || preco.consulta_avaliacao)) return nao('so_com_a_equipe');

    const v = phoneVariants(phone);
    const msgs = await queryD1(`SELECT direction, message FROM wa_messages WHERE phone IN (${v.map(() => '?').join(', ')}) ORDER BY timestamp DESC, rowid DESC LIMIT 40`, v);
    const textos = (msgs || []).map(m => ({ dir: m.direction, t: String(m.message || '') }));
    const agenda = await lerAgendaParaIa();
    const dados = validarDadosPaciente({ nome: args.nome_completo, nascimento: args.nascimento, textos: textos.filter(x => x.dir === 'in').map(x => x.t), hoje: agenda.hoje });
    if (!dados.ok) return nao(dados.motivo);
    if (!procedimentoFoiFalado(args.procedimento, textos.map(x => x.t))) {
        console.warn(`IA: agendar_horario com procedimento fora da conversa ("${args.procedimento}") pra ${phone}`);
        return nao('procedimento_diferente');
    }
    // Nome que a agenda não reconhece não é horário ocupado: vai pra equipe.
    const proc = acharProcedimento(agenda.historico, args.procedimento);
    if (proc.motivo) return nao('procedimento_fora_da_agenda');
    const injetavel = /soroterapia|injet/i.test(proc.nome) && proc.profissionais.every(p => p.nome === 'Enfermagem');
    if (injetavel && args.tem_prescricao !== true) return nao('precisa_de_prescricao');
    if (data > somarDias(agenda.hoje, HORIZONTE_DIAS)) return nao('data_alem_da_agenda');
    if (!horaFoiFalada(hora, textos.slice(0, 16).map(x => x.t))) return nao('horario_nao_combinado');

    const profissional = quemAtende({ procedimento: args.procedimento, profissional: args.profissional, textos });

    await iaAgendaTabelas();
    // Uma marcação por vez no dia: duas conversas não pegam a mesma vaga.
    const chave = `dia:${data}`;
    await queryD1("DELETE FROM ia_agenda_travas WHERE criado_em < datetime('now', '-2 minutes')");
    let dono = false;
    for (let i = 0; i < 6 && !dono; i++) {
        if (i) await new Promise(r => setTimeout(r, 1500));
        const c = await queryD1Meta('INSERT OR IGNORE INTO ia_agenda_travas (chave) VALUES (?)', [chave]);
        dono = !!(c && c.meta && c.meta.changes);
    }
    if (!dono) return nao('erro');
    try {
        // Relê DEPOIS da trava: o que foi marcado enquanto esperava já aparece.
        const ag = await comVagasDoAmigo(await lerAgendaParaIa(), args.procedimento);
        const ja = agendamentoDoFone(ag.futuros, phone);
        if (ja && ja.combinado && ja.start_date.slice(0, 16) === `${data}T${hora}` && ja.agenda_event?.name === proc.nome) return nao('a_equipe_confirma', { combinado: true, procedimento: proc.nome, dia: diaBr(data), hora });
        if (ja) {
            const igual = ja.start_date.slice(0, 16) === `${data}T${hora}` && mesmoProcedimento(ja.agenda_event?.name, avaliacao ? args.procedimento : proc.eventoNome || proc.nome);
            if (!igual) await schedNotify(`⚠️ ${dados.nome} pediu ${proc.nome} em ${diaBr(data)} às ${hora}, mas já tem ${ja.agenda_event?.name || 'um horário'} em ${diaBr(ja.start_date.slice(0, 10))} às ${ja.start_date.slice(11, 16)}. A Nati não mexeu: confira no Amigo.`, phone).catch(() => {});
            return igual ? { agendado: true, ja_estava_marcado: true, dia: diaBr(data), hora, ...(comTaxa ? { procedimento: proc.nome, sinal_pendente: true } : {}) } : nao('ja_tem_agendamento');
        }
        const livre = vagaExata({ ...ag, procedimento: args.procedimento, profissional, data, hora });
        const vaga = sozinha ? livre : null;
        const combinar = vaga ? null : livre || vagaParaEquipe({ ...ag, procedimento: args.procedimento, profissional, data, hora });
        if (combinar) {
            const lead = await schedLeadForPhone(phone).catch(() => null);
            await queryD1('INSERT INTO ia_horarios_combinados (lead_id, phone, data, hora, duracao, procedimento, profissional, nome, nascimento) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [lead?.id || null, phone, data, hora, combinar.duracao, combinar.procedimento, combinar.profissional, dados.nome, dados.nascimento]);
            const resumo = `${dados.nome} (nasc. ${dados.nascimento.split('-').reverse().join('/')}): ${combinar.procedimento}${proc.eventoNome ? ` (no Amigo: ${proc.eventoNome})` : ''}, ${diaBr(data)} às ${hora}, ${combinar.profissional}`;
            const conferir = injetavel ? ` Pediu "${String(args.procedimento).slice(0, 60)}" e disse que tem prescrição: confira a prescrição e o ativo antes.` : '';
            await schedNotify(`📝 LANÇAR NO AMIGO: ${resumo}.${conferir} Depois confirme com o paciente${comTaxa ? ' e cobre a taxa de reserva de R$ 150' : ''}.`, phone).catch(() => {});
            if (lead?.id) await queryD1("UPDATE leads SET born = COALESCE(NULLIF(born, ''), ?), notas = COALESCE(NULLIF(notas, '') || char(10), '') || ? WHERE id = ?",
                [dados.nascimento, `📝 Nati combinou (falta lançar no Amigo): ${resumo}.`, lead.id]).catch(() => {});
            return nao('a_equipe_confirma', { combinado: true, procedimento: combinar.procedimento, dia: diaBr(data), hora });
        }
        if (!vaga) {
            const motivo = motivoSemVaga({ ...ag, procedimento: args.procedimento, profissional, data });
            const outras = horariosLivres({ ...ag, procedimento: args.procedimento, profissional, periodo: 'qualquer', data });
            return nao(motivo, { opcoes: outras.encontrado ? outras.opcoes : [] });
        }
        if (/enfermagem/i.test(vaga.profissional)) return nao('so_com_a_equipe');

        const token = await getAmigoToken();
        const pacienteId = await amigoPacienteId(phone, dados.nome, token) || pacienteExistente([...ag.futuros, ...ag.historico], phone, dados.nome);
        const corpo = montarAtendimento({ data, hora, vaga, nome: dados.nome, nascimento: dados.nascimento, phone, sinalPendente: comTaxa, pacienteId });
        const r = await fetch('https://amigobot-api.amigoapp.com.br/attendances', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify(corpo), signal: AbortSignal.timeout(15000)
        }).catch(e => ({ ok: false, status: e.name, json: async () => ({}) }));
        const j = await r.json().catch(() => ({}));
        if (!r.ok) console.error('agendar_horario: Amigo respondeu', r.status, JSON.stringify(j).slice(0, 300));

        // Confere lendo a agenda de novo: só diz "agendado" se o horário está lá (cobre
        // também a resposta que se perdeu depois de o Amigo gravar).
        const doDia = await amigoAttendancesRange(data, data);
        const criado = agendamentoDoFone(doDia.filter(a => a.start_date.slice(0, 16) === `${data}T${hora}`), phone);
        const nomeNotif = dados.nome;
        if (!criado) {
            if (r.ok) await schedNotify(`⚠️ Nati tentou marcar ${nomeNotif} (${vaga.procedimento}) em ${diaBr(data)} às ${hora}, mas não achei na agenda. Confira no Amigo.`, phone).catch(() => {});
            // O Amigo recusou o horário: oferece outros em vez de largar a conversa.
            if (r.status === 400 && /dispon[íi]vel/i.test(JSON.stringify(j))) {
                const outras = horariosLivres({ ...ag, procedimento: args.procedimento, profissional, periodo: 'qualquer', data });
                const opcoes = (outras.encontrado ? outras.opcoes : []).map(o => o.data === data ? { ...o, horarios: o.horarios.filter(h => h !== hora) } : o).filter(o => o.horarios.length);
                return nao('horario_ocupado', { opcoes });
            }
            return nao('erro');
        }
        const encavalou = doDia.some(a => String(a.id) !== String(criado.id) && a.user?.name === vaga.profissional
            && a.start_date < criado.end_date && a.end_date > criado.start_date);

        // Daqui pra baixo o horário JÁ está marcado: nada pode derrubar a confirmação.
        try {
            const lead = await schedLeadForPhone(phone);
            const quando = `${diaBr(data)} às ${hora}`;
            await queryD1('INSERT OR IGNORE INTO ia_agendamentos (attendance_id, lead_id, phone, data, hora, procedimento, profissional, nome) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                [String(criado.id), lead?.id || null, phone, data, hora, vaga.procedimento, vaga.profissional, dados.nome]);
            await schedNotify(`📅 Nati agendou ${nomeNotif}: ${vaga.procedimento}${proc.eventoNome ? ` (no Amigo: ${proc.eventoNome})` : ''}, ${quando} (${vaga.profissional})${comTaxa ? ' 💰 SINAL PENDENTE, conferir o Pix' : ''}${encavalou ? ' ⚠️ encosta em outro atendimento, confira no Amigo' : ''}`, phone);
            if (lead?.id) {
                await queryD1(`INSERT INTO agendamentos_financeiro (lead_id, data_agendamento, nome_paciente, procedimento, unidade, origem, valor_primario, valor_secundario, status_pagamento, agendado_por, attendance_id)
                    VALUES (?, ?, ?, ?, ?, ?, '', '', 'Pendente', 'Nati (IA)', ?)`,
                    [lead.id, `${data} ${hora}`, dados.nome, vaga.procedimento, 'Taguatinga', 'WhatsApp', String(criado.id)]);
                await queryD1("UPDATE leads SET born = COALESCE(NULLIF(born, ''), ?), notas = COALESCE(NULLIF(notas, '') || char(10), '') || ? WHERE id = ?",
                    [dados.nascimento, `📅 Nati agendou ${vaga.procedimento} em ${quando} (${dados.nome}).${comTaxa ? ' Sinal pendente: conferir o Pix.' : ''}`, lead.id]);
                logLeadEvent(lead.id, 'agendado_ia', 'ia', `${quando} · ${vaga.procedimento}`);
                // Mover pra "Agendado", evento Schedule e lembrete: a leitura da agenda do
                // Amigo (apptReminderSync, a cada 15 min) já faz pra qualquer agendamento.
                await fireCapiForLead(lead.id, 'Lead').catch(() => {});
            }
        } catch (e) { console.error('agendar_horario: marcado, mas falhou o registro no CRM:', e.message); }
        return { agendado: true, procedimento: vaga.procedimento, dia: diaBr(data), hora, unidade: 'Taguatinga', ...(comTaxa ? { sinal_pendente: true, sinal: CONSULTA_AVALIACAO.valor } : {}) };
    } finally {
        await queryD1('DELETE FROM ia_agenda_travas WHERE chave = ?', [chave]).catch(() => {});
    }
}

// Lembra ao modelo o que ele já marcou: se a confirmação foi cancelada no meio (o
// paciente mandou outra mensagem), a próxima resposta confirma em vez de marcar de novo.
async function agendamentoIaContexto(phone) {
    try {
        await iaAgendaTabelas();
        const v = phoneVariants(phone);
        const rows = await queryD1(`SELECT data, hora, procedimento FROM ia_agendamentos WHERE phone IN (${v.map(() => '?').join(', ')}) AND data >= ? ORDER BY created_at DESC LIMIT 1`,
            [...v, new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })]);
        const a = rows && rows[0];
        if (!a) {
            const c = (await queryD1(`SELECT data, hora, procedimento FROM ia_horarios_combinados WHERE phone IN (${v.map(() => '?').join(', ')}) AND data >= ? AND created_at >= datetime('now', '-3 days') ORDER BY created_at DESC LIMIT 1`,
                [...v, new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })]).catch(() => []))?.[0];
            return { avaliacao: false, labio: ehLabio(c?.procedimento), texto: c ? `\n\n[HORÁRIO COMBINADO, FALTA CONFIRMAR] ${c.procedimento}, ${diaBr(c.data)} às ${c.hora}, Taguatinga. Não combine de novo, não ofereça outros horários pra isso e não diga que está agendado. Se ele perguntar, diga que está confirmando esse horário e já retorna, e faça o handoff (QUALIFICADO_SILENCIO).` : '' };
        }
        const taxa = ehConsultaAvaliacao(a.procedimento) || ehLabio(a.procedimento);
        return { avaliacao: taxa, labio: ehLabio(a.procedimento), texto: `\n\n[JÁ AGENDADO POR VOCÊ] ${a.procedimento}, ${diaBr(a.data)} às ${a.hora}, Taguatinga. Não marque de novo nem ofereça horários pra isso. Se no histórico você ainda não confirmou esse horário ao paciente, confirme agora.${taxa ? " O sinal está pendente: se o Pix do sinal ainda não foi enviado nesta conversa, mande agora com enviar_pix (tipo sinal) e termine com QUALIFICADO_SILENCIO." : ""} Se ele quiser mudar ou cancelar, ou disser que algo está errado (procedimento, dia, hora), você não consegue corrigir: não diga que ajustou; peça desculpa, diga que vai verificar e faça o handoff com QUALIFICADO_SILENCIO.` };
    } catch (e) { return { texto: '', avaliacao: false }; }
}

const AGENDA_TOOL_DECLARATION = {
    name: 'consultar_agenda_do_dia',
    description: 'Consulta os horários LIVRES de verdade (já descontando a duração típica do procedimento e o profissional certo pra ele, com base no histórico real de agendamentos) pra uma data específica. Sempre passe o procedimento que o paciente pediu, com as palavras mais próximas do que ele usou. Use sempre que o paciente perguntar sobre disponibilidade de horário ou pedir pra agendar/marcar algo.',
    parameters: {
        type: 'OBJECT',
        properties: {
            data: { type: 'STRING', description: 'Data no formato AAAA-MM-DD.' },
            procedimento: { type: 'STRING', description: 'Nome do procedimento/serviço que o paciente quer (ex.: "limpeza de pele", "botox").' }
        },
        required: ['data', 'procedimento']
    }
};

// Roda o ciclo completo de function calling do Gemini: manda a pergunta com a
// ferramenta disponível; se o modelo pedir a função, executa de verdade contra
// o Amigo App e manda o resultado de volta pra ele formular a resposta final.
async function callGeminiWithAgendaTool(systemPrompt, contents, unidadeId) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY não configurada no .env.');

    const body = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        tools: [{ functionDeclarations: [AGENDA_TOOL_DECLARATION] }],
        contents
    };

    const call = async (b) => {
        const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-goog-api-key': apiKey },
            body: JSON.stringify(b)
        });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ? j.error.message : 'Erro desconhecido na API do Gemini');
        return j;
    };

    const first = await call(body);
    const parts = first.candidates?.[0]?.content?.parts || [];
    const fnCallPart = parts.find(p => p.functionCall);
    const fnCall = fnCallPart?.functionCall;

    if (!fnCall) {
        const text = parts.map(p => p.text || '').join('').trim();
        return { resposta: normalizeAiReply(text), function_called: null, dados_agenda: null };
    }

    let dadosAgenda, erroAgenda = null;
    try {
        dadosAgenda = await amigoFreeSlotsForProcedure(fnCall.args.data, fnCall.args.procedimento, unidadeId);
    } catch (e) {
        dadosAgenda = null;
        erroAgenda = e.message;
    }

    // Manda o part INTEIRO de volta (não só {functionCall}) — o Gemini 3 exige o
    // thoughtSignature que veio junto na primeira resposta, senão recusa a
    // segunda chamada com 400 "missing thought_signature". E a role da resposta
    // da função é 'user' — 'function' não existe nessa API (erro 400 na cara).
    const contentsWithFnResult = [
        ...contents,
        { role: 'model', parts: [fnCallPart] },
        { role: 'user', parts: [{ functionResponse: {
            name: 'consultar_agenda_do_dia',
            response: erroAgenda ? { erro: erroAgenda } : dadosAgenda
        } }] }
    ];

    const second = await call({ ...body, contents: contentsWithFnResult });
    const text2 = (second.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
    return { resposta: normalizeAiReply(text2), function_called: fnCall.args, dados_agenda: dadosAgenda };
}

// Admin only. Body: { pergunta, unidade_id? }. Não manda nada pro WhatsApp —
// só simula uma pergunta avulsa (sem histórico de conversa) pra avaliar a
// qualidade da resposta com dado real de agenda antes de ligar isso no agente.
app.post('/api/ai-agenda-test', async (req, res) => {
    if (!(req.user && (req.user.role === 'admin' || req.user.username === 'admin'))) {
        return res.status(403).json({ error: 'Só admin.' });
    }
    try {
        const { pergunta, unidade_id } = req.body;
        if (!pergunta || !pergunta.trim()) return res.status(400).json({ error: 'Manda uma pergunta pra testar.' });

        const hoje = new Date().toISOString().slice(0, 10);
        const context = await getWhatsappAiContext();
        const brainRule = whatsappBrainRule(await getBrainContext(pergunta, 'whatsapp'));
        const systemPrompt = context + `\n\n[TESTE] Hoje é ${hoje}. Isto é um teste isolado, sem histórico de conversa real.` + brainRule + WHATSAPP_AI_SALES_RULE + WHATSAPP_AI_FORMAT_RULE;
        const contents = [{ role: 'user', parts: [{ text: pergunta.trim() }] }];

        const result = await callGeminiWithAgendaTool(systemPrompt, contents, unidade_id);
        res.json(result);
    } catch (e) {
        console.error('ai-agenda-test:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// ============================================================================
// TESTE: IA escolhe uma imagem da biblioteca de mídia (crm_media) pra mandar
// como "exemplo de resultado" — mesmo espírito do teste de agenda: isolado do
// fluxo real do paciente, não manda nada de verdade, só mostra qual imagem
// seria escolhida e o texto que a IA mandaria junto.
// ============================================================================

// Palavras de ligação não contam como correspondência: "axila E virilha"
// casava com a imagem "antes E depois hipro" só pelo "e" (score 1, primeiro
// empate da lista) e a IA mandou foto de HiPRO numa conversa de depilação.
const MEDIA_MATCH_STOPWORDS = new Set([
    'a', 'e', 'o', 'as', 'os', 'de', 'do', 'da', 'dos', 'das', 'em', 'no', 'na', 'nos', 'nas',
    'um', 'uma', 'com', 'sem', 'para', 'pra', 'por', 'ao', 'que', 'ou', 'se', 'meu', 'minha',
    // genéricas: aparecem no nome de várias imagens e não dizem QUAL procedimento é
    'antes', 'depois', 'resultado', 'resultados', 'exemplo', 'foto', 'fotos', 'imagem', 'tratamento', 'procedimento'
]);

function tokenizeProcText(s) {
    return normalizeProcText(s).split(/[^a-z0-9]+/).filter(t => t && !MEDIA_MATCH_STOPWORDS.has(t));
}

// Região do corpo/rosto e termos genéricos de pele: são DETALHE, nunca dizem
// qual é o procedimento. Antes contavam igual ao nome — numa conversa de
// limpeza de pele (sem foto na biblioteca), "queixo" casou sozinho com
// "perfiloplastia paciente caso de queixo retraído" e a IA mandou foto de
// perfiloplastia pra quem queria tirar cravos.
const MEDIA_MATCH_REGION_WORDS = new Set([
    'pele', 'rosto', 'face', 'facial', 'corpo', 'corporal', 'regiao', 'area', 'lado', 'perfil',
    'queixo', 'mento', 'papada', 'nariz', 'boca', 'labio', 'labios', 'testa', 'olho', 'olhos', 'olheira', 'olheiras',
    'bochecha', 'bochechas', 'mandibula', 'pescoco', 'colo', 'axila', 'axilas', 'virilha', 'perna', 'pernas',
    'coxa', 'coxas', 'gluteo', 'gluteos', 'glutea', 'gluteas', 'bumbum', 'labial', 'barriga', 'abdomen', 'costas', 'braco', 'bracos',
    'mao', 'maos', 'pe', 'pes', 'intima', 'buco'
]);

// Casa o procedimento pedido com um arquivo da biblioteca em duas camadas:
// 1) o NOME do procedimento tem que bater (palavras de região não contam) —
//    sem foto daquele procedimento, não manda nada;
// 2) entre as fotos do mesmo procedimento, os detalhes (região, queixa)
//    desempatam — com "perfiloplastia", "perfiloplastia mento" e
//    "perfiloplastia paciente caso de queixo retraído", "queixo" escolhe a
//    mais específica em vez da genérica.
// `detalhes` é opcional; chamada antiga com tudo junto em `procedimentoPedido`
// continua funcionando, porque as palavras de região são separadas aqui.
// `nomesJaEnviados` (Set de nomes de arquivo, opcional): fotos que a IA já mandou
// a esse paciente. Entre as que casam, prefere uma que ainda NÃO foi enviada —
// senão a busca devolvia sempre a mesma foto e a IA prometia "outro resultado"
// mandando a repetida. Se todas as que casam já foram, devolve a melhor com
// jaEnviada: true pra quem chama avisar o modelo (e não mandar de novo).
// O nome da pasta (e das pastas acima) conta como parte do nome do arquivo: as fotos
// novas estão em pastas como "Botox" com nomes tipo "113.png". Ver media-match.js.
async function matchMediaForProcedure(procedimentoPedido, detalhes = '', nomesJaEnviados = null, idadePaciente = null) {
    const [rows, folders] = await Promise.all([
        queryD1('SELECT id, folder_id, nome, tipo, mime, thumb_base64, legenda_padrao FROM crm_media'),
        queryD1('SELECT id, nome, parent_id FROM crm_media_folders')
    ]);
    const pastas = new Map((folders || []).map(f => [f.id, f]));
    const pedidoTokens = expandirSinonimos(tokenizeProcText(procedimentoPedido));
    const nomeTokens = pedidoTokens.filter(t => !MEDIA_MATCH_REGION_WORDS.has(t) && !MEDIA_TOKENS_FRACOS.has(t));
    const detalheTokens = [...new Set([...pedidoTokens.filter(t => MEDIA_MATCH_REGION_WORDS.has(t)), ...tokenizeProcText(detalhes)])];
    // Paciente diz "queixo"; as fotos da clínica dizem "mento" (e vice-versa).
    for (const [a, b] of [['queixo', 'mento'], ['boca', 'labios'], ['boca', 'labio']]) {
        if (detalheTokens.includes(a) && !detalheTokens.includes(b)) detalheTokens.push(b);
        else if (detalheTokens.includes(b) && !detalheTokens.includes(a)) detalheTokens.push(a);
    }
    if (!nomeTokens.length) return null;
    const minimoNome = Math.max(1, Math.ceil(nomeTokens.length / 2));

    const candidatos = (rows || []).filter(m => m.tipo === 'image');
    let melhor = null, melhorScore = 0;
    let melhorNova = null, melhorNovaScore = 0;
    for (const m of candidatos) {
        const refTokens = new Set(tokenizeProcText(`${m.nome || ''} ${m.legenda_padrao || ''} ${pastaCaminho(pastas, m.folder_id)}`));
        const refLista = [...refTokens];
        const corpoIgual = mesmaRegiaoDoCorpo(detalheTokens, refTokens);
        const nomeHits = Math.max(nomeTokens.filter(t => refTokens.has(t) || refLista.some(r => quaseIgual(t, r))).length, corpoIgual ? minimoNome : 0);
        if (nomeHits < minimoNome) continue;
        // Foto de outra região não vai (glúteo pedido, foto de lábio): ver media-match.js.
        if (regiaoIncompativel(detalheTokens, refTokens)) continue;
        // queixa (10 por palavra) > idade parecida (0 a 9): ver pontosIdade em media-match.js
        const score = nomeHits * 100 + detalheTokens.filter(t => refTokens.has(t)).length * 10
            + pontosIdade(idadeDaFoto(`${m.nome || ''} ${m.legenda_padrao || ''}`), idadePaciente);
        if (score > melhorScore) { melhor = m; melhorScore = score; }
        const jaFoi = !!(nomesJaEnviados && nomesJaEnviados.has(m.nome));
        if (!jaFoi && score > melhorNovaScore) { melhorNova = m; melhorNovaScore = score; }
    }
    if (!melhor) return null;
    const escolhida = melhorNova || melhor;
    return {
        id: escolhida.id, nome: escolhida.nome, mime: escolhida.mime, thumb_base64: escolhida.thumb_base64 || null,
        jaEnviada: !melhorNova
    };
}

// Sempre disponível pra IA do WhatsApp (ver aiAgendarRetorno). Sem ela a IA
// prometia "já deixei anotado pra te chamar no início do mês" e nada acontecia.
const RETORNO_TOOL_DECLARATION = {
    name: 'agendar_retorno',
    description: 'Programa uma mensagem de WhatsApp para o paciente numa data futura. Use quando o paciente concordar em ser chamado depois (ex.: "pode me chamar mês que vem", "me procura depois do dia 10").',
    parameters: {
        type: 'OBJECT',
        properties: {
            data: { type: 'STRING', description: 'Data do envio no formato AAAA-MM-DD (horário de Brasília). "Início do mês que vem" = um dia útil entre os dias 1 e 3 do mês seguinte.' },
            hora: { type: 'STRING', description: 'Hora do envio, HH:MM, dentro do horário de atendimento. Se o paciente não disse, use 09:30.' },
            mensagem: { type: 'STRING', description: 'Texto que será enviado na data: curto, chamando pelo nome e retomando o combinado. Ex.: "Oi Tay! Tudo bem? Como combinamos, tô passando pra gente ver um horário pra sua limpeza de pele 😊"' },
            motivo: { type: 'STRING', description: 'Resumo em uma frase do que foi combinado, para a equipe.' },
            procedimento: { type: 'STRING', description: 'O que o paciente procura, curto e em minúsculas, como ele falaria (ex.: "depilação a laser nas axilas", "preenchimento labial"). Vai no template de retorno quando a janela de 24h já fechou.' }
        },
        required: ['data', 'mensagem', 'motivo']
    }
};

const WHATSAPP_AI_RETORNO_RULE = `

REGRA DE RETORNO COMBINADO:
Você tem a ferramenta agendar_retorno, que programa uma mensagem para o paciente numa data futura.
- Use quando o paciente concordar em ser chamado depois (ele disse que agora não dá e aceitou que você chame numa data).
- Só diga que vai chamar, que "anotou" ou que "programou" DEPOIS de usar a ferramenta e ela devolver agendado: true. Nunca prometa retorno sem usar a ferramenta.
- Se ela devolver agendado: false, não prometa data e não deixe "pra quando ele quiser": acolha e retome o convite pro agendamento, perguntando o período.
- Nunca domingo, nunca fora do horário de atendimento, no máximo 60 dias à frente.`;

const MEDIA_TOOL_DECLARATION = {
    name: 'buscar_imagem_resultado',
    description: 'Busca na biblioteca de mídia da clínica uma imagem de exemplo/resultado de um procedimento, pra mandar pro paciente se identificar visualmente. Use quando o paciente demonstrar interesse num procedimento específico e uma imagem de exemplo ajudar a ilustrar o resultado — não use pra toda mensagem, só quando fizer sentido.',
    parameters: {
        type: 'OBJECT',
        properties: {
            procedimento: { type: 'STRING', description: 'SÓ o nome do procedimento que está sendo conversado, como aparece na lista de serviços — ex.: "limpeza de pele", "perfiloplastia", "depilação a laser". Sem região nem queixa aqui.' },
            detalhes: { type: 'STRING', description: 'Região do corpo/rosto e queixa que o paciente mencionou — ex.: "queixo retraído", "nariz e boca". Serve pra escolher a foto mais parecida ENTRE as do mesmo procedimento.' },
            idade: { type: 'NUMBER', description: 'Idade do paciente em anos, se ele já disse. Serve pra escolher o resultado de alguém com idade parecida.' }
        },
        required: ['procedimento']
    }
};

// ==========================================
// TABELA DE PREÇOS AUTORIZADA (ferramenta consultar_preco da IA)
// ==========================================
// A API do Amigo não devolve valores (só os nomes dos procedimentos), então a
// clínica mantém aqui os preços que PODEM ser informados por WhatsApp. Fica em
// crm_settings ('precos_ia') como JSON: [{ nome, valor, condicao, informar }].
// Só procedimentos com informar = true têm o valor devolvido à IA: o que ela
// não recebe, ela não tem como vazar. Os nomes podem ser importados do Amigo
// pela tela do Agente de IA (/api/precos/amigo); o valor é digitado uma vez.
const PRECOS_IA_KEY = 'precos_ia';
const PRECOS_IA_MAX = 1000;
const PRECOS_IA_CACHE_MS = 60 * 1000;
let _precosIaCache = null; // por instância da função; PUT limpa só a da própria instância (até 1 min de atraso nas outras)

// Valida e normaliza a lista vinda da tela. { ok: true, lista } ou { ok: false, erro }.
function limparPrecosIa(entrada) {
    if (!Array.isArray(entrada)) return { ok: false, erro: 'Envie a lista de preços.' };
    if (entrada.length > PRECOS_IA_MAX) return { ok: false, erro: `No máximo ${PRECOS_IA_MAX} procedimentos.` };
    const vistos = new Set();
    const lista = [];
    for (const r of entrada) {
        const nome = String((r && r.nome) || '').replace(/\s+/g, ' ').trim().slice(0, 120);
        if (!nome) continue; // linha em branco
        const chave = normalizeProcText(nome).replace(/\s+/g, ' ');
        if (vistos.has(chave)) return { ok: false, erro: `Procedimento repetido na tabela: ${nome}.` };
        vistos.add(chave);

        let valor = null;
        const bruto = r.valor;
        if (bruto !== null && bruto !== undefined && String(bruto).trim() !== '') {
            const s = String(bruto).trim();
            // "1.234,50" (formato BR) e "1234.5" (número) viram o mesmo número
            valor = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
            if (!Number.isFinite(valor) || valor < 0 || valor > 1000000) return { ok: false, erro: `Valor inválido em "${nome}".` };
            valor = Math.round(valor * 100) / 100;
        }
        lista.push({
            nome,
            valor,
            condicao: String(r.condicao || '').replace(/\s+/g, ' ').trim().slice(0, 80),
            informar: !!r.informar && valor !== null // sem valor não há o que liberar
        });
    }
    return { ok: true, lista };
}

async function lerPrecosIaDoBanco() {
    const rows = await queryD1('SELECT value FROM crm_settings WHERE key = ?', [PRECOS_IA_KEY]);
    const salvo = rows && rows[0] && rows[0].value ? JSON.parse(rows[0].value) : [];
    const r = limparPrecosIa(salvo);
    return r.ok ? r.lista : [];
}

async function getPrecosIa() {
    if (_precosIaCache && Date.now() - _precosIaCache.at < PRECOS_IA_CACHE_MS) return _precosIaCache.lista;
    let lista = [];
    try { lista = await lerPrecosIaDoBanco(); } catch (e) { /* sem tabela salva: a IA segue sem a ferramenta */ }
    _precosIaCache = { at: Date.now(), lista };
    return lista;
}

// A ferramenta e a regra de preço só entram no prompt se a tabela tiver ao menos um valor.
// Quais valores chegam ao paciente quem decide é podeInformarValor (ia-valor.js).
async function precoToolAtiva() {
    return (await getPrecosIa()).some(p => p.valor !== null);
}

function formatarValorPreco(v) {
    if (v === 0) return 'gratuito';
    return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');
}

// Palavras que o paciente (ou o modelo) coloca junto do nome e que não fazem parte dele.
const PRECO_PALAVRAS_SOLTAS = new Set(['valor', 'valores', 'preco', 'precos', 'custa', 'custo', 'custos', 'quanto', 'quantos', 'reais', 'real']);

// Acha o procedimento da tabela que o paciente pediu.
// O que conta é quanto do PEDIDO aparece no nome, não o contrário: os nomes do Amigo são longos
// ("Cart 2 Gold- (Colágeno tipo 2, Magnésio...) 590mg."), e a paciente diz só "cart 2".
// - "4 life" (pedido) casa com "4Life" (nome), e vice-versa;
// - palavras de região/pele ("pele", "testa") não bastam sozinhas (senão "limpeza de pele" achava
//   "peeling de pele"), mas desempatam: "botox testa" prefere o nome que tem "testa";
// - mais palavras do pedido casadas ganha; empate real = ambíguo, e a IA pergunta qual é em vez
//   de chutar um valor.
function buscarPrecoNaTabela(tabela, pedido) {
    const pedidoTokens = tokenizeProcText(pedido).filter(t => !PRECO_PALAVRAS_SOLTAS.has(t));
    if (!pedidoTokens.length) return { tipo: 'nenhum' };
    const pedidoNorm = normalizeProcText(pedido).replace(/\s+/g, ' ');
    const regiaoDoPedido = pedidoTokens.filter(t => MEDIA_MATCH_REGION_WORDS.has(t));
    const fortesDoPedido = pedidoTokens.filter(t => !MEDIA_MATCH_REGION_WORDS.has(t));
    const alvo = fortesDoPedido.length ? fortesDoPedido : pedidoTokens; // o que precisa casar
    const minimo = Math.max(1, Math.ceil(alvo.length * 0.6));
    const letrasSoltas = (s) => normalizeProcText(s).split(/[^a-z0-9]+/).filter(t => t.length === 1 && 'aeo'.includes(t)).sort().join('');
    const letrasDoPedido = letrasSoltas(pedido);

    const pontuados = [];
    for (const row of tabela) {
        const nomeTokens = tokenizeProcText(row.nome);
        if (!nomeTokens.length) continue;
        const nomeSet = new Set(nomeTokens);
        const nomeFusoes = new Set(nomeTokens.slice(1).map((t, i) => nomeTokens[i] + t)); // "4"+"life" -> "4life"
        const casados = new Set();
        alvo.forEach((t, i) => {
            if (nomeSet.has(t)) casados.add(i);
            else if (i + 1 < alvo.length && nomeSet.has(t + alvo[i + 1])) { casados.add(i); casados.add(i + 1); }
            else if (i > 0 && nomeSet.has(alvo[i - 1] + t)) { casados.add(i - 1); casados.add(i); }
            else if (nomeFusoes.has(t)) casados.add(i);
        });
        if (casados.size < minimo) continue;
        const regiaoNome = nomeTokens.filter(t => MEDIA_MATCH_REGION_WORDS.has(t));
        const regiaoCasada = regiaoDoPedido.filter(t => nomeSet.has(t)).length;
        const regiaoSobrando = regiaoNome.filter(t => !regiaoDoPedido.includes(t)).length;
        const exato = normalizeProcText(row.nome).replace(/\s+/g, ' ') === pedidoNorm ? 1 : 0;
        // "genérico": o nome É o pedido (só as palavras fortes do pedido, nenhuma região a mais)
        const fortesNome = nomeTokens.filter(t => !MEDIA_MATCH_REGION_WORDS.has(t));
        // Letras soltas (a, e, o) caem como "palavra de ligação", mas em "Vitamina A" / "Vitamina E" são
        // o que distingue os itens: só é genérico se as letras soltas também forem as mesmas.
        const generico = regiaoSobrando === 0 && fortesNome.length === alvo.length && fortesNome.every(t => alvo.includes(t))
            && letrasSoltas(row.nome) === letrasDoPedido;
        pontuados.push({ row, exato, casados: casados.size, regiaoCasada, generico, tamanho: nomeTokens.length });
    }
    if (!pontuados.length) return { tipo: 'nenhum' };

    const chaves = ['exato', 'casados', 'regiaoCasada'];
    pontuados.sort((a, b) => {
        for (const k of chaves) if (b[k] !== a[k]) return b[k] - a[k];
        return 0;
    });
    const topo = pontuados.filter(p => chaves.every(k => p[k] === pontuados[0][k]));
    if (topo.length === 1) return { tipo: 'achou', row: topo[0].row };
    // Empate: desempata só se UM candidato é o nome genérico do pedido ("botox" prefere "Botox"
    // a "Botox Testa"); senão é ambíguo de verdade ("hipro" tem vários, a IA pergunta qual).
    const genericos = topo.filter(p => p.generico);
    if (genericos.length === 1) return { tipo: 'achou', row: genericos[0].row };
    topo.sort((a, b) => a.tamanho - b.tamanho);
    return { tipo: 'ambiguo', opcoes: topo.slice(0, 6).map(p => p.row.nome) };
}

// O que a ferramenta devolve ao modelo — ver respostaPrecoParaIa (ia-valor.js):
// valor do procedimento até o teto (ou liberado à mão); acima disso, ou fora da
// tabela, só a consulta de avaliação.
// Soroterapia não é um item da tabela: vira a lista de soros do objetivo do
// paciente, com valores (ver ia-soroterapia.js).
// Nomes comerciais que não aparecem no nome do item (que vem do Amigo).
const PRECO_APELIDOS = [
    [/perfil\s+(dos|de)\s+sonhos/i, 'perfiloplastia'], // Protocolo Perfil dos Sonhos® (08/12/2026)
];

async function consultarPrecoParaIa(procedimento) {
    for (const [re, nome] of PRECO_APELIDOS) if (re.test(String(procedimento || ''))) procedimento = nome;
    const tabela = await getPrecosIa();
    const soro = { formatar: formatarReais, podeInformar: podeInformarValor };
    if (ehPedidoDeSoro(procedimento)) return respostaSoroterapiaParaIa(tabela, procedimento, soro);
    // "quanto custa o botox?" sem região: as opções principais com valor (ver ia-grupos-preco.js).
    const grupo = respostaGrupoParaIa(tabela, procedimento, soro);
    if (grupo) return grupo;
    const bio = respostaBioestimuladorParaIa(procedimento, soro);
    if (bio) return bio;
    const depilacao = respostaDepilacaoParaIa(tabela, procedimento, soro);
    if (depilacao) return depilacao;
    const busca = buscarPrecoNaTabela(tabela, procedimento);
    if (busca.tipo === 'achou' && foraDeLinha(busca.row.nome)) {
        return { encontrado: false, fora_de_linha: true, procedimento: busca.row.nome, aviso: 'A clínica NÃO trabalha mais com este ativo. Diga isso com naturalidade, não cite valor e, se for pra energia, consulte "soroterapia energia" pra oferecer as opções atuais.' };
    }
    if (busca.tipo !== 'achou' && ehPedidoDeInjetavel(procedimento)) return respostaSoroterapiaParaIa(tabela, procedimento, soro);
    return respostaPrecoParaIa(busca);
}

const PRECO_TOOL_DECLARATION = {
    name: 'consultar_preco',
    description: 'Consulta, na tabela de preços da clínica, o que pode ser informado por WhatsApp sobre o valor de UM procedimento: o valor dele, ou a consulta de avaliação quando o valor do procedimento não é divulgado. Use quando o paciente perguntar quanto custa, e também por conta própria logo antes de convidar pra agendar (o paciente precisa saber o valor antes).',
    parameters: {
        type: 'OBJECT',
        properties: {
            procedimento: { type: 'STRING', description: 'Nome do procedimento de que o paciente quer saber o valor, como na lista de serviços — pode incluir a região se ele disse (ex.: "botox testa", "limpeza de pele"). Para soroterapia, passe "soroterapia" + o objetivo do paciente, se ele disse (ex.: "soroterapia energia", "soroterapia imunidade"). Só o nome, sem frases.' }
        },
        required: ['procedimento']
    }
};

const WHATSAPP_AI_PRECO_RULE = `

REGRA DE PREÇO — TABELA:
Você tem a ferramenta consultar_preco, que consulta a tabela de preços da clínica e diz o que pode ser informado por WhatsApp.
- Use quando o paciente perguntar quanto custa / valor / preço, e também por conta própria no momento de informar o valor antes do agendamento (REGRA DE VALOR ANTES DE AGENDAR, abaixo). Passe só o nome do procedimento em "procedimento". Se ele perguntou preço sem dizer qual procedimento, pergunte qual antes; não adivinhe.
- Se a ferramenta devolver "valor", informe EXATAMENTE esse valor e a condição, sem arredondar e sem inventar desconto ou promoção (parcelamento: só o que vier no campo "parcelamento"). Para os procedimentos que estão na tabela, ela vale mais que qualquer preço escrito no contexto acima.
- Se devolver valor_autorizado: false, NÃO cite nem estime o valor do procedimento: use a consulta de avaliação, como a regra de valor abaixo manda.
- Se devolver "opcoes" com valor (ex.: botox sem região), informe todas as opções com o valor de cada uma e depois pergunte qual ele quer.
- Se devolver ambiguo: true, pergunte ao paciente qual das opções ele quer, sem citar valores ainda.
- Se devolver encontrado: false (sem ambiguidade), o procedimento não está na tabela: só use algum preço que o contexto acima documente como autorizado para ele; senão, use a consulta de avaliação, como a regra de valor abaixo manda.
- Se devolver soroterapia: true, siga a "instrucao" que vier junto: com objetivo, indique 1 ou 2 opções com o valor de cada; sem objetivo, pergunte o objetivo (ou dê o "a partir de"). Soroterapia SEMPRE tem valor informado: nunca diga que a equipe passa o valor depois.
- Depilação a laser de mais de uma região: consulte UMA vez com todas as regiões no pedido (ex.: "depilação a laser virilha e axila"), pra receber o combo indicado.
- Não consulte de novo um procedimento cujo valor você já informou nesta conversa.`;

// Mesmo ciclo de function calling da agenda (ver callGeminiWithAgendaTool),
// só que com a ferramenta de busca de imagem em vez da de agenda.
async function callGeminiWithMediaTool(systemPrompt, contents) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY não configurada no .env.');

    const body = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        tools: [{ functionDeclarations: [MEDIA_TOOL_DECLARATION] }],
        contents
    };
    const call = async (b) => {
        const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-goog-api-key': apiKey },
            body: JSON.stringify(b)
        });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ? j.error.message : 'Erro desconhecido na API do Gemini');
        return j;
    };

    const first = await call(body);
    const parts = first.candidates?.[0]?.content?.parts || [];
    const fnCallPart = parts.find(p => p.functionCall);
    const fnCall = fnCallPart?.functionCall;

    if (!fnCall) {
        const text = parts.map(p => p.text || '').join('').trim();
        return { resposta: normalizeAiReply(text), function_called: null, midia_encontrada: null };
    }

    let midia = null, erro = null;
    try {
        midia = await matchMediaForProcedure(fnCall.args.procedimento, fnCall.args.detalhes, null, fnCall.args.idade);
    } catch (e) {
        erro = e.message;
    }

    const contentsWithFnResult = [
        ...contents,
        { role: 'model', parts: [fnCallPart] },
        { role: 'user', parts: [{ functionResponse: {
            name: 'buscar_imagem_resultado',
            response: erro ? { erro } : (midia ? { encontrada: true, nome: midia.nome } : { encontrada: false })
        } }] }
    ];

    const second = await call({ ...body, contents: contentsWithFnResult });
    const text2 = (second.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
    return { resposta: normalizeAiReply(text2), function_called: fnCall.args, midia_encontrada: midia };
}

// Admin only. Body: { pergunta }. Não manda nada pro WhatsApp — só simula uma
// pergunta avulsa e devolve qual imagem seria escolhida + o texto da IA.
app.post('/api/ai-media-test', async (req, res) => {
    if (!(req.user && (req.user.role === 'admin' || req.user.username === 'admin'))) {
        return res.status(403).json({ error: 'Só admin.' });
    }
    try {
        const { pergunta } = req.body;
        if (!pergunta || !pergunta.trim()) return res.status(400).json({ error: 'Manda uma pergunta pra testar.' });

        const context = await getWhatsappAiContext();
        const brainRule = whatsappBrainRule(await getBrainContext(pergunta, 'whatsapp'));
        const systemPrompt = context + '\n\n[TESTE] Isto é um teste isolado, sem histórico de conversa real.' + brainRule + WHATSAPP_AI_SALES_RULE + WHATSAPP_AI_FORMAT_RULE;
        const contents = [{ role: 'user', parts: [{ text: pergunta.trim() }] }];

        const result = await callGeminiWithMediaTool(systemPrompt, contents);
        res.json(result);
    } catch (e) {
        console.error('ai-media-test:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// "Agora" em horário de Brasília, pra IA saber com certeza que dia da semana é
// hoje e que horas são — sem isso ela só inferia por conta própria e chegou a
// oferecer "quinta ou sexta" (sendo que HOJE já era quinta) e "hoje à tarde"
// faltando 17 minutos pra fechar o expediente, sem perceber nenhum dos dois.
// O horário de cada dia vem do "Horário de atendimento" configurado na tela do
// Agente de IA (getHorarioAtendimento) — a agenda continua com as próprias
// constantes CLINICA_*_MIN, que não mudam por aqui.
function getNowContextForPrompt(horario) {
    const now = new Date();
    const fmt = new Intl.DateTimeFormat('pt-BR', {
        timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
    });
    const parts = Object.fromEntries(fmt.formatToParts(now).map(p => [p.type, p.value]));
    const minutosAgora = parseInt(parts.hour, 10) * 60 + parseInt(parts.minute, 10);
    const dow = new Date(now.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' })).getDay();
    const hoje = horario[dow];

    let avisoHorario = '';
    if (!hoje.aberto) {
        avisoHorario = ' A clínica não abre hoje — NÃO ofereça "hoje" como opção de horário, pule direto pro próximo dia de atendimento.';
    } else {
        const minutosAteFechar = horarioToMin(hoje.fecha) - minutosAgora;
        if (minutosAteFechar <= 60) {
            avisoHorario = minutosAteFechar <= 0
                ? ' O expediente de hoje já encerrou — NÃO ofereça "hoje" como opção de horário, pule direto pro próximo dia de atendimento.'
                : ` Faltam só ${minutosAteFechar} minutos pra fechar o expediente de hoje — NÃO ofereça "hoje" como opção de horário, pule direto pro próximo dia de atendimento.`;
        }
    }

    const linhasHorario = [1, 2, 3, 4, 5, 6, 0]
        .map(d => `- ${DIAS_SEMANA_NOME[d]}: ${horario[d].aberto ? `${horario[d].abre} às ${horario[d].fecha}` : 'fechado'}`)
        .join('\n');

    return `\n\n[AGORA] Hoje é ${parts.weekday}, ${parts.day}/${parts.month}/${parts.year}, ${parts.hour}:${parts.minute} (horário de Brasília).${avisoHorario} Quando mencionar um dia da semana que é HOJE, deixe isso explícito ("hoje" ou "ainda hoje") — nunca cite o nome do dia sozinho nesse caso, senão o paciente pode entender como uma data futura.`
        + `\n\n[HORÁRIO DE ATENDIMENTO] Horário oficial e atualizado — se o contexto acima citar outro horário, vale este:\n${linhasHorario}`;
}

// Horário de atendimento por dia da semana (índice 0=domingo ... 6=sábado),
// editável na tela do Agente de IA. Salvo em crm_settings ('horario_atendimento').
const DIAS_SEMANA_NOME = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const HORARIO_ATENDIMENTO_DEFAULT = [
    { aberto: false, abre: '08:00', fecha: '12:00' },
    { aberto: true,  abre: '08:00', fecha: '18:00' },
    { aberto: true,  abre: '08:00', fecha: '18:00' },
    { aberto: true,  abre: '08:00', fecha: '18:00' },
    { aberto: true,  abre: '08:00', fecha: '18:00' },
    { aberto: true,  abre: '08:00', fecha: '18:00' },
    { aberto: true,  abre: '08:00', fecha: '12:00' },
];
function horarioToMin(str) {
    const [h, m] = String(str || '').split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
}
async function getHorarioAtendimento() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'horario_atendimento'");
        const saved = rows && rows[0] && rows[0].value ? JSON.parse(rows[0].value) : null;
        if (Array.isArray(saved) && saved.length === 7) return saved;
    } catch (e) {}
    return HORARIO_ATENDIMENTO_DEFAULT.map(d => ({ ...d }));
}

// Devolve { text, mediaId } — mediaId só vem preenchido quando o agente usou a
// ferramenta de imagem e achou uma correspondência de verdade (ver
// WHATSAPP_AI_MEDIA_RULE e getWhatsappAiMediaEnabled). handleWhatsappAiAutoReply
// manda o texto pelo caminho humanizado de sempre e, se tiver mediaId, a foto
// logo em seguida.
async function callGeminiForWhatsappReply(phone) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY não configurada no .env.');

    const historyMeta = {};
    // 40 mensagens: com 12, a Nati pediu de novo o nome que a paciente tinha mandado 16
    // mensagens antes (14/12/2026). Mesma janela que a marcação confere.
    const history = await getWhatsappAiHistory(phone, 40, historyMeta, 12);
    // Paciente que volta depois de dias/meses: marca a pausa, senão a IA responde
    // à objeção antiga ("deixa pra depois") como se fosse da mensagem anterior.
    const retomada = retomadaDaConversa(historyMeta.todas);
    marcarRetomadaNoHistorico(history, retomada);
    const context = await getWhatsappAiContext();
    const nowContext = getNowContextForPrompt(await getHorarioAtendimento());
    const adContext = await getAdContextForPhone(phone);
    const mode = await getWhatsappAiMode();
    const behaviorRule = mode === 'vendas' ? WHATSAPP_AI_SALES_RULE : WHATSAPP_AI_SILENCE_RULE;
    const mediaEnabled = await getWhatsappAiMediaEnabled();
    const mediaRule = mediaEnabled ? WHATSAPP_AI_MEDIA_RULE : '';
    // Tabela de preços: só entra (ferramenta + regra) se a tabela tiver ao menos um valor.
    const precoAtivo = await precoToolAtiva();
    const precoRule = precoAtivo ? WHATSAPP_AI_PRECO_RULE + WHATSAPP_AI_PARCELAMENTO_RULE : '';
    // O texto do anúncio entra na busca: "quero saber mais" sozinho não acha nada.
    const brainRule = whatsappBrainRule(await getBrainContext(brainConsultaDoHistorico(history, adContext), 'whatsapp'));
    // Anti-repetição por último, pra valer sobre "sempre termine com pergunta"
    // (contexto editável) e "termine com o próximo passo" (modo vendas).
    const pixAtivo = !!(await getPixConfig());
    const agendaAtiva = await getWhatsappAiAgendaEnabled();
    const agendarAtivo = agendaAtiva && await getWhatsappAiAgendarEnabled();
    const marcaSozinha = agendarAtivo && await natiMarcaSozinha();
    const jaAgendado = agendarAtivo ? await agendamentoIaContexto(phone) : { texto: '', avaliacao: false };
    const valorRule = valorAntesDeAgendarRule({ temFerramentaPreco: precoAtivo, temFerramentaFoto: mediaEnabled, temFerramentaPix: pixAtivo });
    // DDD depois das regras de valor: vale sobre o "você é de Brasília ou região?" do contexto.
    const pixRule = pixAtivo ? whatsappAiPixRule({ sinalValor: CONSULTA_AVALIACAO.valor, abatimento: CONSULTA_AVALIACAO.abatimento }) : '';
    const systemPrompt = context + nowContext + adContext + brainRule + behaviorRule + mediaRule + precoRule + pixRule + valorRule + regraDddParaIa(phone) + WHATSAPP_AI_ADIAMENTO_RULE + WHATSAPP_AI_RETORNO_RULE + WHATSAPP_AI_FORMAT_RULE
        + WHATSAPP_AI_NAO_REPETIR_RULE + perguntaPendenteRule(historyMeta.rows) + retomadaRule(retomada)
        // Abertura curta e preço em degraus (ver ia-abertura.js).
        + PRECO_EM_DEGRAUS_RULE + LASER_DESCOBERTA_RULE + aberturaRule(!retomada && ehPrimeiraResposta(historyMeta.todas))
        // Fatos: no fim, pra pesar mais que os exemplos do contexto (ver ia-fatos.js).
        + WHATSAPP_AI_FATOS_RULE
        + (agendaAtiva ? WHATSAPP_AI_HORARIOS_RULE : '')
        + (agendarAtivo ? WHATSAPP_AI_AGENDAR_RULE + WHATSAPP_AI_TAXA_RESERVA_RULE + (marcaSozinha ? '' : WHATSAPP_AI_COMBINAR_RULE) + jaAgendado.texto : '');

    const body = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: history
    };
    // agendar_retorno sempre; busca de imagem só com o opt-in.
    body.tools = [{ functionDeclarations: [
        RETORNO_TOOL_DECLARATION,
        ...(mediaEnabled ? [MEDIA_TOOL_DECLARATION] : []),
        ...(precoAtivo ? [PRECO_TOOL_DECLARATION] : []),
        ...(pixAtivo ? [PIX_TOOL_DECLARATION] : []),
        ...(agendaAtiva ? [HORARIOS_TOOL_DECLARATION] : []),
        ...(agendarAtivo ? [AGENDAR_TOOL_DECLARATION, PROTOCOLO_TOOL_DECLARATION] : [])
    ] }];

    const call = async (b) => {
        const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-goog-api-key': apiKey },
            body: JSON.stringify(b)
        });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ? j.error.message : 'Erro desconhecido na API do Gemini');
        return j;
    };

    // Roda UMA ferramenta e devolve o que o modelo recebe de volta.
    let mediaId = null;
    let pixPedido = null;
    // Protocolo da taxa de reserva: sai depois do texto e antes do Pix.
    let protocoloTaxa = null;
    const pedirProtocolo = async () => {
        if (protocoloTaxa) return { enviado: true };
        const daClinica = (history || []).filter(m => m.role === 'model').map(m => (m.parts || []).map(p => p.text || '').join(' '));
        // A taxa é do lábio? Pelo que foi marcado; antes de marcar, pelo que a clínica falou.
        const labio = agendou ? ehLabio(agendou.procedimento) : jaAgendado.texto ? jaAgendado.labio
            : daClinica.some(ehLabio) && !daClinica.some(t => /consulta de avalia/i.test(t));
        const base = await getProtocoloTaxa();
        const texto = labio ? protocoloTaxaLabio(base) : base;
        if (protocoloJaEnviado(texto, daClinica)) return { enviado: false, ja_enviado: true, motivo: 'A explicação da taxa já foi enviada nesta conversa. Só responda a dúvida, sem dizer que mandou de novo.' };
        protocoloTaxa = texto;
        return { enviado: true, aviso: 'A explicação completa vai logo depois da sua mensagem. Não repita o conteúdo dela.' };
    };
    let agendou = null;
    const rodarFerramenta = async (fnCall) => {
        const args = fnCall.args || {};
        if (fnCall.name === 'enviar_pix') {
            try {
                if (pixPedido) return { enviado: true, aviso: 'O Pix já vai nesta resposta. Não chame de novo.' };
                // A taxa de reserva só é cobrada com o horário já escolhido e marcado.
                if (agendou?.combinado) return { enviado: false, motivo: 'Esse horário ainda vai ser confirmado: a taxa só é cobrada depois da confirmação. Não fale de Pix agora.' };
                if (agendarAtivo && !marcaSozinha && args.tipo === 'sinal' && !jaAgendado.avaliacao) return { enviado: false, motivo: 'A taxa só é cobrada depois que o horário for confirmado. Não mande Pix agora: diga que envia assim que confirmar o horário.' };
                if (agendarAtivo && args.tipo === 'sinal' && !agendou?.sinal_pendente && !jaAgendado.avaliacao) {
                    return { enviado: false, motivo: 'Ainda não há horário marcado: a taxa de reserva só é cobrada depois. Em Taguatinga, siga pra escolha do horário e agendar_horario. Em Planaltina, ou se a marcação falhou, faça o handoff (um minutinho pra ver os horários + QUALIFICADO_SILENCIO) SEM falar de Pix nem de taxa.' };
                }
                // Mesma conversa que o modelo está lendo (últimas mensagens, mais nova por último).
                const msgs = (history || []).map(m => ({ out: m.role === 'model', texto: (m.parts || []).map(p => p.text || '').join(' ') }));
                const doPaciente = [];
                for (let i = msgs.length - 1; i >= 0 && !msgs[i].out; i--) doPaciente.push(msgs[i].texto);
                const daClinica = msgs.filter(m => m.out).map(m => m.texto);
                const pixRecentes = daClinica.map(t => valorDoPixNoHistorico(t.trim())).filter(x => x != null);
                const permitidos = valoresPermitidos(await getPrecosIa(), podeInformarValor, [CONSULTA_AVALIACAO.valor, 150]);
                const r = validarPixDaIa({ valor: args.valor, textosPaciente: doPaciente, mensagensDaClinica: daClinica.filter(m => !m.startsWith('💠')), permitidos, pixRecentes, tipo: args.tipo === 'sinal' ? 'sinal' : 'pagamento', sinalValor: CONSULTA_AVALIACAO.valor });
                if (!r.ok) return { enviado: false, motivo: r.motivo, ...(r.ja_enviado ? { ja_enviado: true } : {}) };
                pixPedido = { valor: r.valor, item: String(args.referente || '').slice(0, 60) || (args.tipo === 'sinal' ? 'Taxa de reserva' : 'Atendimento Natuclinic') };
                const comProtocolo = agendarAtivo && args.tipo === 'sinal' && (await pedirProtocolo()).enviado;
                return { enviado: true, valor: r.valor, aviso: comProtocolo
                    ? 'Logo depois da sua mensagem vão a explicação da taxa de reserva e o cartão do Pix. Confirme o horário, avise que os dois estão abaixo e peça o comprovante, sem repetir a explicação.'
                    : 'O cartão do Pix vai logo depois da sua mensagem. Escreva só o aviso curto de como pagar.' };
            } catch (e) {
                return { enviado: false, motivo: 'Não foi possível gerar o Pix agora. Diga que já envia o Pix em seguida e peça só um instante (não diga que a equipe vai enviar).' };
            }
        }
        if (fnCall.name === 'agendar_retorno') {
            try { return await aiAgendarRetorno(phone, args); }
            catch (e) { return { agendado: false, motivo: e.message }; }
        }
        if (fnCall.name === 'consultar_horarios') {
            try { return await consultarHorariosParaIa({ ...args, profissional: quemAtende({ ...args, textos: (history || []).map(m => ({ dir: m.role === 'model' ? 'out' : 'in', t: (m.parts || []).map(p => p.text || '').join(' ') })) }) }); }
            catch (e) {
                console.error('consultar_horarios:', e.message);
                return { encontrado: false, motivo: 'erro' };
            }
        }
        if (fnCall.name === 'enviar_protocolo_taxa' && agendarAtivo) return pedirProtocolo();
        if (fnCall.name === 'agendar_horario' && agendarAtivo) {
            if (agendou) return agendou;
            try {
                const r = await marcarHorarioParaIa(phone, args);
                if (r.agendado || r.combinado) agendou = r;
                else console.log(`IA: agendar_horario recusado (${r.motivo}) pra ${phone}`);
                return r;
            } catch (e) {
                console.error('agendar_horario:', e.message);
                return { agendado: false, motivo: 'erro' };
            }
        }
        if (fnCall.name === 'consultar_preco') {
            try { return await consultarPrecoParaIa(args.procedimento); }
            catch (e) { return { encontrado: false, aviso: 'Não foi possível consultar a tabela agora. NÃO invente nem estime valor.' }; }
        }
        if (fnCall.name === 'buscar_imagem_resultado') {
            // Prefere uma foto que o paciente ainda não recebeu. Se só existir a que ele
            // já recebeu, o modelo é AVISADO (ja_enviada) em vez de ouvir "encontrada" —
            // era isso que o fazia prometer "outro resultado" e repetir a mesma foto.
            let midia = null;
            try { midia = await matchMediaForProcedure(args.procedimento, args.detalhes, await aiSentMediaNames(phone), args.idade); }
            catch (e) { /* segue sem mídia */ }
            if (midia && midia.jaEnviada) {
                return {
                    encontrada: false,
                    ja_enviada: true,
                    aviso: 'Todas as fotos desse procedimento que a clínica tem já foram enviadas a este paciente nesta conversa. NÃO diga que vai mandar outra foto ou outro resultado. Se ele pediu mais exemplos, explique com naturalidade que esse é o exemplo que você tem por aqui e que a profissional mostra mais casos parecidos com o dele na avaliação presencial.'
                };
            }
            if (midia) { mediaId = midia.id; return { encontrada: true, nome: midia.nome }; }
            return { encontrada: false };
        }
        return { erro: 'Ferramenta desconhecida.' };
    };

    // Laço de ferramentas. Antes só UMA ferramenta era atendida por resposta: se
    // o modelo pedisse a segunda (foto de antes e depois e, em seguida, o valor —
    // exatamente a ordem que a regra de valor pede), a resposta voltava vazia e o
    // paciente ficava sem resposta nenhuma.
    const AI_MAX_TOOL_ROUNDS = 4;
    let conversa = history;
    for (let rodada = 0; ; rodada++) {
        let resp;
        try { resp = await call({ ...body, contents: conversa }); }
        catch (e) {
            // Já marcou: o paciente precisa saber, mesmo que o Gemini falhe agora.
            if (!agendou) throw e;
            resp = {};
        }
        const parts = resp.candidates?.[0]?.content?.parts || [];
        const fnParts = parts.filter(p => p.functionCall);
        if (!fnParts.length || rodada >= AI_MAX_TOOL_ROUNDS) {
            const text = parts.map(p => p.text || '').join('').trim()
                || (agendou ? `Prontinho, ficou agendado: ${agendou.dia} às ${agendou.hora}, na unidade de Taguatinga 😊` : '');
            return { text: normalizeAiReply(text), mediaId, pixPedido, protocoloTaxa };
        }
        const respostas = [];
        for (const p of fnParts) {
            respostas.push({ functionResponse: { name: p.functionCall.name, response: await rodarFerramenta(p.functionCall) } });
        }
        // Devolve ao modelo a fala dele inteira (com as assinaturas que vierem junto).
        conversa = [...conversa, { role: 'model', parts }, { role: 'user', parts: respostas }];
    }
}

// Às vezes o modelo devolve ["msg 1", "msg 2"] (ou dentro de ```json ... ```)
// quando quer mandar mensagens separadas. Sem isso, a string crua "[\"...\"]"
// era enviada literalmente pro paciente. Converte pra texto com parágrafos
// duplos — que o sendWhatsappAiReplyHuman já quebra em mensagens.
function normalizeAiReply(raw) {
    let s = String(raw || '').trim();
    const fence = s.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fence) s = fence[1].trim();
    if ((s.startsWith('[') && s.endsWith(']')) || (s.startsWith('{') && s.endsWith('}'))) {
        try {
            const v = JSON.parse(s);
            if (Array.isArray(v)) {
                return v.map(x => String(x).trim()).filter(Boolean).join('\n\n');
            }
            if (v && typeof v === 'object') {
                const arr = v.messages || v.mensagens || v.reply || v.resposta;
                if (Array.isArray(arr)) return arr.map(x => String(x).trim()).filter(Boolean).join('\n\n');
                if (typeof arr === 'string') return arr.trim();
            }
        } catch (e) { /* não era JSON de verdade, segue com o texto cru */ }
    }
    return s;
}

// ============================================================================
// SEGUNDO CÉREBRO — notas da clínica (antes eram .md soltos na pasta
// segundo-cerebro-natuclinic; agora moram e são editadas aqui). O prefixo PARA
// do nome decide quem enxerga cada nota:
//   R_ (recursos: procedimentos, protocolos, provas sociais) → IA do WhatsApp,
//      Copiloto e Ask AI;
//   A_ (áreas: processo de vendas, Meta Ads) → Copiloto e Ask AI;
//   P_, X_ e sem prefixo → só o Ask AI (planos internos não vão pro paciente).
// Nunca vai nota inteira pro prompt: só as seções (por título) que casam com a
// conversa, até um teto de caracteres — custo de token previsível.
// ============================================================================
queryD1(`CREATE TABLE IF NOT EXISTS crm_brain_notes (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL UNIQUE,
    conteudo TEXT NOT NULL DEFAULT '',
    updated_by TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});

const BRAIN_NOTE_MAX_CHARS = 200000;
const BRAIN_CACHE_MS = 60 * 1000;
const BRAIN_USOS = {
    whatsapp: { prefixos: ['R'], maxChars: 5000, paciente: true },
    copiloto: { prefixos: ['R', 'A'], maxChars: 5000, paciente: true },
    ask: { prefixos: null, maxChars: 10000, paciente: false },
};
let brainCache = { at: 0, notes: null };

function brainPrefixo(nome) {
    const m = /^([PARX])_/i.exec(String(nome || ''));
    return m ? m[1].toUpperCase() : '';
}

// "R_procedimentos.md" -> "R_procedimentos"; sem quebra de linha nem barra.
function brainNomeLimpo(nome) {
    return String(nome || '').replace(/\.(md|txt|markdown)$/i, '').replace(/[\r\n\/\\]+/g, ' ').trim().slice(0, 120);
}

async function getBrainNotes() {
    if (brainCache.notes && Date.now() - brainCache.at < BRAIN_CACHE_MS) return brainCache.notes;
    const rows = await queryD1('SELECT nome, conteudo FROM crm_brain_notes');
    brainCache = { at: Date.now(), notes: rows || [] };
    return brainCache.notes;
}

function brainNorm(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

const BRAIN_STOPWORDS = new Set(('para pela pelo pelos pelas como mais menos muito muita quero queria gostaria ' +
    'sobre esse essa isso este esta isto aqui voce voces vcs tenho temos fazer faz feito pode posso seria ' +
    'qual quais quanto quando onde porque entao ainda tambem obrigado obrigada tudo bom boa noite tarde ' +
    'olha sim nao ter tem estou esta minha meu meus minhas dele dela eles elas uma umas uns depois antes ' +
    'saber informacao informacoes mensagem favor certo valeu oi ola').split(' '));

// Radical de 6 letras pra casar flexão ("manchas" ~ "mancha", "depilação" ~ "depilar").
function brainTermos(texto) {
    const palavras = brainNorm(texto).match(/[a-z0-9]{4,}/g) || [];
    return [...new Set(palavras.filter(w => !BRAIN_STOPWORDS.has(w)).map(w => w.slice(0, 6)))];
}

// Quebra cada nota nas seções de título (#, ##, ###). Nota sem título = 1 seção.
function brainSecoes(notes) {
    const out = [];
    for (const n of notes) {
        let cur = { nome: n.nome, titulo: '', linhas: [] };
        const fecha = () => {
            const corpo = cur.linhas.filter(l => !/^#{1,3}\s/.test(l)).join('\n').trim();
            if (corpo.length >= 30) out.push({ nome: cur.nome, titulo: cur.titulo, texto: cur.linhas.join('\n').trim() });
        };
        for (const l of String(n.conteudo || '').split('\n')) {
            const h = /^#{1,3}\s+(.+)/.exec(l);
            if (h) { fecha(); cur = { nome: n.nome, titulo: h[1].trim(), linhas: [l] }; }
            else cur.linhas.push(l);
        }
        fecha();
    }
    return out;
}

// Trechos das notas que têm a ver com `consulta`, já formatados pro prompt.
// paciente=true tira as linhas marcadas [CONFIRMAR…] / "validar com" — o que a
// clínica ainda não confirmou não pode chegar ao paciente nem por rascunho.
async function getBrainContext(consulta, uso) {
    const cfg = BRAIN_USOS[uso] || BRAIN_USOS.ask;
    let notes;
    try { notes = await getBrainNotes(); } catch (e) { return ''; }
    if (cfg.prefixos) notes = notes.filter(n => cfg.prefixos.includes(brainPrefixo(n.nome)));
    const termos = brainTermos(consulta);
    if (!notes.length || !termos.length) return '';

    const secoes = brainSecoes(notes).map(s => ({
        ...s,
        norm: brainNorm(s.texto),
        normTitulo: brainNorm(s.titulo + ' ' + s.nome.replace(/[_-]+/g, ' ')),
    }));
    // Peso por raridade: "pele" aparece em tudo e quase não conta; "melasma" decide.
    const idf = {};
    for (const t of termos) {
        const df = secoes.filter(s => s.norm.includes(t) || s.normTitulo.includes(t)).length;
        idf[t] = df ? Math.log(1 + secoes.length / df) : 0;
    }
    const pontuadas = secoes.map(s => {
        let score = 0;
        for (const t of termos) {
            if (!idf[t]) continue;
            if (s.normTitulo.includes(t)) score += 2 * idf[t];
            else if (s.norm.includes(t)) score += idf[t];
        }
        return { s, score };
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
    if (!pontuadas.length) return '';

    const corte = pontuadas[0].score * 0.35;
    const blocos = [];
    let total = 0;
    for (const { s, score } of pontuadas) {
        if (score < corte || blocos.length >= 6) break;
        let texto = s.texto;
        if (cfg.paciente) texto = texto.split('\n').filter(l => !/\[CONFIRMAR|validar com/i.test(l.replace(/\\/g, ''))).join('\n').trim();
        texto = texto.slice(0, 2500);
        const bloco = `[${s.nome}${s.titulo ? ' › ' + s.titulo.replace(/^#+\s*/, '') : ''}]\n${texto}`;
        if (total + bloco.length > cfg.maxChars && blocos.length) break;
        blocos.push(bloco.slice(0, cfg.maxChars));
        total += bloco.length;
    }
    return blocos.join('\n\n');
}

function brainIsAdmin(req) {
    return !!(req.user && (req.user.role === 'admin' || req.user.username === 'admin'));
}

app.get('/api/brain', async (req, res) => {
    try {
        const rows = await queryD1('SELECT id, nome, conteudo, updated_by, updated_at, created_at FROM crm_brain_notes ORDER BY nome COLLATE NOCASE');
        res.json({ notas: rows || [] });
    } catch (e) {
        console.error('brain list:', e.message);
        res.status(500).json({ error: 'Erro ao carregar o Segundo Cérebro.' });
    }
});

app.post('/api/brain', async (req, res) => {
    if (!brainIsAdmin(req)) return res.status(403).json({ error: 'Só admin edita o Segundo Cérebro.' });
    try {
        const nome = brainNomeLimpo(req.body.nome);
        const conteudo = String(req.body.conteudo || '');
        if (!nome) return res.status(400).json({ error: 'Dê um nome para a nota.' });
        if (conteudo.length > BRAIN_NOTE_MAX_CHARS) return res.status(413).json({ error: 'Nota grande demais (máx. 200 mil caracteres).' });
        const existe = await queryD1('SELECT id FROM crm_brain_notes WHERE nome = ? COLLATE NOCASE', [nome]);
        if (existe && existe[0]) return res.status(409).json({ error: 'Já existe uma nota com esse nome.' });
        const id = 'br_' + crypto.randomBytes(6).toString('hex');
        await queryD1('INSERT INTO crm_brain_notes (id, nome, conteudo, updated_by) VALUES (?, ?, ?, ?)', [id, nome, conteudo, req.user.username]);
        brainCache.at = 0;
        res.json({ id, nome });
    } catch (e) {
        console.error('brain create:', e.message);
        res.status(500).json({ error: 'Erro ao criar a nota.' });
    }
});

// Importa vários .md de uma vez (upsert pelo nome) — botão "Importar .md".
app.post('/api/brain/import', async (req, res) => {
    if (!brainIsAdmin(req)) return res.status(403).json({ error: 'Só admin edita o Segundo Cérebro.' });
    try {
        const notas = Array.isArray(req.body.notas) ? req.body.notas.slice(0, 100) : [];
        let criadas = 0, atualizadas = 0;
        for (const n of notas) {
            const nome = brainNomeLimpo(n && n.nome);
            const conteudo = String((n && n.conteudo) || '');
            if (!nome || conteudo.length > BRAIN_NOTE_MAX_CHARS) continue;
            const existe = await queryD1('SELECT id FROM crm_brain_notes WHERE nome = ? COLLATE NOCASE', [nome]);
            if (existe && existe[0]) {
                await queryD1('UPDATE crm_brain_notes SET conteudo = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [conteudo, req.user.username, existe[0].id]);
                atualizadas++;
            } else {
                await queryD1('INSERT INTO crm_brain_notes (id, nome, conteudo, updated_by) VALUES (?, ?, ?, ?)',
                    ['br_' + crypto.randomBytes(6).toString('hex'), nome, conteudo, req.user.username]);
                criadas++;
            }
        }
        brainCache.at = 0;
        res.json({ criadas, atualizadas });
    } catch (e) {
        console.error('brain import:', e.message);
        res.status(500).json({ error: 'Erro ao importar as notas.' });
    }
});

// Mostra os trechos que cada IA receberia pra uma mensagem — pra conferir antes
// de confiar. Não chama o Gemini.
app.post('/api/brain/preview', async (req, res) => {
    if (!brainIsAdmin(req)) return res.status(403).json({ error: 'Só admin.' });
    try {
        const uso = BRAIN_USOS[req.body.uso] ? req.body.uso : 'whatsapp';
        const contexto = await getBrainContext(String(req.body.texto || '').slice(0, 2000), uso);
        res.json({ uso, contexto });
    } catch (e) {
        console.error('brain preview:', e.message);
        res.status(500).json({ error: 'Erro ao testar a busca.' });
    }
});

// ---- Painel do Segundo Cérebro (cerebro.html) ----
// É o app que vivia na pasta segundo-cerebro-natuclinic. Ele foi feito pra ler e
// gravar numa pasta do computador; aqui a "pasta" é o banco: a raiz são as notas
// (crm_brain_notes, nome + ".md") e conteudos/ são os textos gerados e salvos.
queryD1(`CREATE TABLE IF NOT EXISTS crm_brain_contents (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL UNIQUE,
    conteudo TEXT NOT NULL DEFAULT '',
    updated_by TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});

function brainSqlMs(s) {
    const ms = Date.parse(String(s || '').replace(' ', 'T') + 'Z');
    return Number.isFinite(ms) ? ms : Date.now();
}

// Substitui o conhecimento.js que o atualizar-conhecimento.bat gerava.
app.get('/api/brain/knowledge.js', async (req, res) => {
    try {
        const rows = await queryD1('SELECT nome, conteudo, updated_at FROM crm_brain_notes ORDER BY nome COLLATE NOCASE');
        const arquivos = (rows || []).map(r => ({
            nome: r.nome + '.md',
            alterado: new Date(brainSqlMs(r.updated_at)).toISOString().slice(0, 10),
            conteudo: r.conteudo || ''
        }));
        res.set('Content-Type', 'text/javascript; charset=utf-8');
        res.set('Cache-Control', 'no-store');
        res.send(`window.KNOWLEDGE = ${JSON.stringify(arquivos)};\n`);
    } catch (e) {
        console.error('brain knowledge.js:', e.message);
        res.status(500).json({ error: 'Erro ao carregar as notas.' });
    }
});

app.get('/api/brain/fs', async (req, res) => {
    if (req.query.dir !== 'conteudos') return res.status(400).json({ error: 'Pasta desconhecida.' });
    try {
        const rows = await queryD1('SELECT nome, conteudo, updated_at FROM crm_brain_contents ORDER BY updated_at DESC');
        res.json({ arquivos: (rows || []).map(r => ({ nome: r.nome, conteudo: r.conteudo || '', alterado: brainSqlMs(r.updated_at) })) });
    } catch (e) {
        console.error('brain fs list:', e.message);
        res.status(500).json({ error: 'Erro ao ler os conteúdos.' });
    }
});

// Gravar arquivo: raiz = nota (só admin, muda o que a IA sabe); conteudos = qualquer um.
app.put('/api/brain/fs', async (req, res) => {
    const dir = req.body.dir;
    const conteudo = String(req.body.conteudo || '');
    if (conteudo.length > BRAIN_NOTE_MAX_CHARS) return res.status(413).json({ error: 'Arquivo grande demais (máx. 200 mil caracteres).' });
    try {
        if (dir === 'raiz') {
            if (!brainIsAdmin(req)) return res.status(403).json({ error: 'Só admin edita as notas do Segundo Cérebro.' });
            const nome = brainNomeLimpo(req.body.nome);
            if (!nome) return res.status(400).json({ error: 'Nome de arquivo inválido.' });
            const existe = await queryD1('SELECT id FROM crm_brain_notes WHERE nome = ? COLLATE NOCASE', [nome]);
            if (existe && existe[0]) {
                await queryD1('UPDATE crm_brain_notes SET conteudo = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [conteudo, req.user.username, existe[0].id]);
            } else {
                await queryD1('INSERT INTO crm_brain_notes (id, nome, conteudo, updated_by) VALUES (?, ?, ?, ?)',
                    ['br_' + crypto.randomBytes(6).toString('hex'), nome, conteudo, req.user.username]);
            }
            brainCache.at = 0;
        } else if (dir === 'conteudos') {
            const nome = String(req.body.nome || '').replace(/[\r\n\/\\]+/g, ' ').trim().slice(0, 160);
            if (!nome) return res.status(400).json({ error: 'Nome de arquivo inválido.' });
            await queryD1(`INSERT INTO crm_brain_contents (id, nome, conteudo, updated_by) VALUES (?, ?, ?, ?)
                ON CONFLICT(nome) DO UPDATE SET conteudo = excluded.conteudo, updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP`,
                ['bc_' + crypto.randomBytes(6).toString('hex'), nome, conteudo, req.user.username]);
        } else {
            return res.status(400).json({ error: 'Pasta desconhecida.' });
        }
        res.json({ ok: true });
    } catch (e) {
        console.error('brain fs write:', e.message);
        res.status(500).json({ error: 'Erro ao salvar no CRM.' });
    }
});

// Assistente do painel: recebe system/messages no formato que o app já monta e
// devolve o texto em streaming (text/plain) pelo Gemini do CRM.
app.post('/api/brain/assistant', async (req, res) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return res.status(500).json({ error: 'GEMINI_API_KEY não configurada no servidor.' });
    const textoDe = c => typeof c === 'string' ? c : (Array.isArray(c) ? c.map(b => (b && b.text) || '').join('\n\n') : '');
    const system = textoDe(req.body.system);
    const contents = (Array.isArray(req.body.messages) ? req.body.messages : [])
        .map(m => ({ role: m && m.role === 'assistant' ? 'model' : 'user', parts: [{ text: textoDe(m && m.content) }] }))
        .filter(c => c.parts[0].text.trim());
    if (!contents.length) return res.status(400).json({ error: 'Mensagem vazia.' });
    const maxOutputTokens = Math.min(Math.max(Number(req.body.maxTokens) || 8000, 1000), 32000);
    try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${COPILOT_MODEL}:streamGenerateContent?alt=sse`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-goog-api-key': apiKey },
            body: JSON.stringify({
                systemInstruction: { parts: [{ text: system || 'Você é o assistente da clínica.' }] },
                contents,
                generationConfig: { temperature: 0.7, maxOutputTokens }
            })
        });
        if (!r.ok) {
            const j = await r.json().catch(() => ({}));
            return res.status(r.status === 429 ? 429 : 502).json({ error: (j.error && j.error.message) || 'Erro na API do Gemini.' });
        }
        res.set('Content-Type', 'text/plain; charset=utf-8');
        res.set('Cache-Control', 'no-store');
        const reader = r.body.getReader();
        const decoder = new TextDecoder();
        let buf = '', fim = null;
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const linhas = buf.split('\n');
            buf = linhas.pop();
            for (const l of linhas) {
                if (!l.startsWith('data: ')) continue;
                let ev; try { ev = JSON.parse(l.slice(6)); } catch (e) { continue; }
                const cand = ev.candidates && ev.candidates[0];
                const t = ((cand && cand.content && cand.content.parts) || []).filter(p => !p.thought).map(p => p.text || '').join('');
                if (t) res.write(t);
                if (cand && cand.finishReason) fim = cand.finishReason;
            }
        }
        if (fim === 'MAX_TOKENS') res.write('\n\n[resposta cortada por limite de tamanho]');
        res.end();
    } catch (e) {
        console.error('brain assistant:', e.message);
        if (!res.headersSent) res.status(502).json({ error: 'Falha ao falar com a IA.' });
        else res.end();
    }
});

app.put('/api/brain/:id', async (req, res) => {
    if (!brainIsAdmin(req)) return res.status(403).json({ error: 'Só admin edita o Segundo Cérebro.' });
    try {
        const nome = brainNomeLimpo(req.body.nome);
        const conteudo = String(req.body.conteudo || '');
        if (!nome) return res.status(400).json({ error: 'Dê um nome para a nota.' });
        if (conteudo.length > BRAIN_NOTE_MAX_CHARS) return res.status(413).json({ error: 'Nota grande demais (máx. 200 mil caracteres).' });
        const outra = await queryD1('SELECT id FROM crm_brain_notes WHERE nome = ? COLLATE NOCASE AND id != ?', [nome, req.params.id]);
        if (outra && outra[0]) return res.status(409).json({ error: 'Já existe outra nota com esse nome.' });
        await queryD1('UPDATE crm_brain_notes SET nome = ?, conteudo = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            [nome, conteudo, req.user.username, req.params.id]);
        brainCache.at = 0;
        res.json({ ok: true });
    } catch (e) {
        console.error('brain update:', e.message);
        res.status(500).json({ error: 'Erro ao salvar a nota.' });
    }
});

app.delete('/api/brain/:id', async (req, res) => {
    if (!brainIsAdmin(req)) return res.status(403).json({ error: 'Só admin edita o Segundo Cérebro.' });
    try {
        await queryD1('DELETE FROM crm_brain_notes WHERE id = ?', [req.params.id]);
        brainCache.at = 0;
        res.json({ ok: true });
    } catch (e) {
        console.error('brain delete:', e.message);
        res.status(500).json({ error: 'Erro ao excluir a nota.' });
    }
});

// Regra que acompanha os trechos no prompt da IA do WhatsApp.
function whatsappBrainRule(trechos) {
    if (!trechos) return '';
    return `

BASE DE CONHECIMENTO DA CLÍNICA (trechos do Segundo Cérebro ligados a esta conversa):
${trechos}

Como usar esses trechos:
- Use para explicar procedimentos e protocolos com precisão, com suas palavras e no formato curto de WhatsApp. Nunca cole o trecho nem fale em "nota" ou "base de conhecimento".
- Se o trecho não tiver a informação (campo vazio), não complete com suposição: diga que a especialista explica isso na avaliação.
- Preço e valores: só os das instruções principais acima, nunca dos trechos.
- Não prometa resultado em números nem compare com concorrentes, mesmo que o trecho faça isso.
- Se algo aqui contradisser as instruções principais acima, valem as instruções principais.`;
}

// Texto que o paciente mandou por último (contents do Gemini), pra buscar trechos.
function brainConsultaDoHistorico(history, extra = '') {
    const falas = history.filter(c => c.role === 'user')
        .map(c => (c.parts || []).map(p => p.text || '').join(' '))
        .slice(-4);
    return falas.join('\n') + '\n' + extra;
}

// ============================================================================
// COPILOT DE IA — assistente interno pros atendentes (Gemini). É PASSIVO: só lê
// o histórico da conversa e devolve texto pro painel do atendente. NUNCA envia
// mensagem sozinho e não encosta no fluxo do agente automático (webhook).
// ============================================================================
const COPILOT_MODEL = 'gemini-3.6-flash';
const copilotLastCall = new Map(); // username -> timestamp (anti-spam simples)

function copilotRedact(text) {
    return String(text || '')
        .replace(/\[FILE:[^\]]*\]\S*/g, '(mídia)')
        .replace(/\d[\d\s().-]{7,}\d/g, '[número]');
}

async function copilotTranscript(phone, limit = 20) {
    const rows = await queryD1(
        'SELECT direction, message FROM wa_messages WHERE phone = ? ORDER BY timestamp DESC LIMIT ?',
        [phone, limit]
    );
    return (rows || []).reverse()
        .map(r => `${r.direction === 'in' ? 'Paciente' : 'Atendimento'}: ${copilotRedact(r.message)}`)
        .join('\n');
}

// cru: devolve o texto como veio. Obrigatório pra quem espera JSON — o
// normalizeAiReply transforma array em texto de balões e estraga a leitura.
async function callGeminiCopilot(systemPrompt, userText, { cru = false, maxTokens = 2048 } = {}) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY não configurada no servidor.');
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${COPILOT_MODEL}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-goog-api-key': apiKey },
        body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userText }] }],
            // maxOutputTokens generoso: mesmo que o modelo gaste parte "pensando"
            // (é modelo thinking), sobra espaço pra resposta visível não sair
            // cortada. thinkingConfig foi removido — o modelo recusava com
            // INVALID_ARGUMENT.
            generationConfig: {
                temperature: 0.6,
                maxOutputTokens: maxTokens
            }
        })
    });
    const json = await response.json();
    if (!response.ok) throw new Error(json.error ? json.error.message : 'Erro na API do Gemini');
    const candidate = json.candidates?.[0];
    const text = (candidate?.content?.parts?.map(p => p.text).join('') || '').trim();
    if (!text && candidate?.finishReason && candidate.finishReason !== 'STOP') {
        throw new Error(`Gemini interrompeu a resposta (${candidate.finishReason})`);
    }
    return cru ? text : normalizeAiReply(text);
}

// true = pode seguir; false = já respondeu 429.
function copilotThrottle(req, res) {
    const user = (req.user && req.user.username) || 'anon';
    const now = Date.now();
    if (now - (copilotLastCall.get(user) || 0) < 2500) {
        res.status(429).json({ error: 'Aguarde um instante antes de pedir de novo.' });
        return false;
    }
    copilotLastCall.set(user, now);
    return true;
}

app.post('/api/copilot/summarize', async (req, res) => {
    try {
        const phone = String(req.body.phone || '').replace(/\D/g, '');
        if (!phone) return res.status(400).json({ error: 'Telefone não informado.' });
        if (!copilotThrottle(req, res)) return;
        const transcript = await copilotTranscript(phone, 24);
        if (!transcript) return res.json({ summary: 'Ainda não há mensagens nessa conversa.' });
        const contexto = await getWhatsappAiContext();
        const sys = `${contexto}

Você é um assistente interno de CRM de uma clínica. NÃO fala com o paciente — só ajuda o atendente humano. A partir do histórico abaixo, escreva um briefing curto (no máximo 3 linhas, em português) dizendo: o que o paciente quer, em que ponto a conversa está, e qual a pendência / próximo passo do atendente. Sem saudação, sem despedida, direto ao ponto.`;
        const summary = await callGeminiCopilot(sys, `Histórico:\n${transcript}`);
        res.json({ summary: summary || 'Não consegui resumir.' });
    } catch (e) {
        console.error('copilot/summarize:', e.message);
        res.status(502).json({ error: e.message || 'Falha ao gerar o resumo.' });
    }
});

app.post('/api/copilot/draft-reply', async (req, res) => {
    try {
        const phone = String(req.body.phone || '').replace(/\D/g, '');
        const instruction = String(req.body.instruction || '').trim();
        if (!phone) return res.status(400).json({ error: 'Telefone não informado.' });
        if (!copilotThrottle(req, res)) return;
        const transcript = await copilotTranscript(phone, 16);
        const contexto = await getWhatsappAiContext();
        const falasPaciente = transcript.split('\n').filter(l => l.startsWith('Paciente:')).slice(-3).join('\n');
        const trechos = await getBrainContext(instruction + '\n' + falasPaciente, 'copiloto');
        const sys = `${contexto}

Você é um assistente que redige mensagens de WhatsApp para o ATENDENTE humano de uma clínica enviar ao paciente. Escreva UMA mensagem pronta, em português, tom acolhedor e profissional, curta e natural (como no WhatsApp). NÃO invente preço, horário ou informação que não esteja no pedido do atendente, no histórico ou na base de conhecimento abaixo. Não repita saudação se a conversa já está em andamento. Responda só com o texto da mensagem, nada mais.

MÉTODO DE VENDA (siga a etapa em que a conversa está):
1. Conectar com a dor: se o paciente ainda não disse o que quer melhorar (ex.: respondeu um template com "como funciona?" ou "quero saber mais"), NÃO despeje o protocolo nem o valor. Explique em 1 ou 2 frases simples o que o procedimento resolve e pergunte, com empatia, o que mais incomoda ele hoje, dando 2 ou 3 opções concretas (ex.: "o perfil do nariz, o contorno do queixo ou os lábios?").
2. Gerar identificação: quando ele contar a dor, valide o que ele sente e ofereça mostrar casos de pacientes com a mesma queixa ("posso te mostrar o antes e depois de uma paciente com a mesma questão?"). Quem manda as fotos é o atendente; não descreva imagens que não estão na conversa.
3. Valor: só passe o valor depois que ele contou a dor e viu (ou dispensou) os casos, ou quando ele PEDIR o preço diretamente. Ao passar o valor, ligue ao resultado que ele quer, cite as formas de pagamento da base e termine com um próximo passo claro (avaliação, horário).
- Uma pergunta por mensagem.
- Se o atendente pediu algo específico (ex.: "manda o valor"), faça o que ele pediu, mesmo fora dessa ordem. Se ele não disse o que quer, escreva o melhor próximo passo seguindo esse método.${trechos ? `

BASE DE CONHECIMENTO DA CLÍNICA (trechos do Segundo Cérebro; use só como referência para a mensagem ficar correta, sem citar a fonte):
${trechos}` : ''}`;
        const text = await callGeminiCopilot(
            sys,
            `Conversa até aqui:\n${transcript || '(sem histórico)'}\n\n${instruction ? `O atendente quer dizer: "${instruction}"` : 'O atendente não disse o que quer: escreva o melhor próximo passo seguindo o método de venda.'}\n\nEscreva a mensagem:`
        );
        res.json({ text: text || '' });
    } catch (e) {
        console.error('copilot/draft-reply:', e.message);
        res.status(502).json({ error: e.message || 'Falha ao gerar a resposta.' });
    }
});

// Chamado (sem await, "fire-and-forget") pelo webhook quando uma mensagem de
// texto chega de um lead elegível (IA ligada, coluna inicial do funil).
// Mesmas etiquetas padrão do frontend (wa_chat_logic.js DEFAULT_TAGS) — usadas
// só como semente caso ninguém tenha criado nenhuma etiqueta ainda, pra
// garantir a tag "Qualificado (IA)" sem apagar as etiquetas padrão de todo
// mundo (whatsapp_custom_tags, se vazia, vira só a lista que a gente salvar).
const WHATSAPP_DEFAULT_TAGS_SEED = [
    { id: 'urgente', label: '🔥 Urgente', bg: 'rgba(239, 68, 68, 0.15)', color: '#f87171', border: '#ef4444' },
    { id: 'vip', label: '⭐ VIP', bg: 'rgba(236, 72, 153, 0.15)', color: '#f472b6', border: '#ec4899' },
    { id: 'aguardando', label: '⏳ Aguardando Resposta', bg: 'rgba(59, 130, 246, 0.15)', color: '#60a5fa', border: '#3b82f6' },
    { id: 'interessado', label: '💉 Interesse em Procedimento', bg: 'rgba(45, 212, 191, 0.15)', color: '#5eead4', border: '#2dd4bf' },
    { id: 'orcamento', label: '📄 Orçamento Enviado', bg: 'rgba(16, 185, 129, 0.15)', color: '#34d399', border: '#10b981' },
    { id: 'retorno', label: '🔄 Retorno', bg: 'rgba(249, 115, 22, 0.15)', color: '#fb923c', border: '#f97316' }
];
const WHATSAPP_AI_QUALIFIED_TAG_ID = 'ia-qualificado';

// Migração 1x no boot: quem já tinha a lista de etiquetas salva (não é mais o
// primeiro acesso) fica com a cor antiga do VIP mesmo depois da mudança acima
// — a seed só entra em jogo quando a lista está vazia. Corrige em cima do que
// já existe, idempotente (não faz nada se já estiver na cor nova).
(async () => {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_custom_tags'");
        if (!rows || !rows[0] || !rows[0].value) return;
        const tags = JSON.parse(rows[0].value);
        if (!Array.isArray(tags)) return;
        const vip = tags.find(t => t.id === 'vip');
        if (vip && vip.color === '#fbbf24') {
            vip.bg = 'rgba(236, 72, 153, 0.15)'; vip.color = '#f472b6'; vip.border = '#ec4899';
            await queryD1(
                "INSERT INTO crm_settings (key, value) VALUES ('whatsapp_custom_tags', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                [JSON.stringify(tags)]
            );
            console.log('[tags] cor da etiqueta VIP migrada de âmbar pra magenta (evitar colisão com Oportunidade).');
        }
    } catch (e) { /* tabela ainda não existe nesse boot específico — sem problema */ }
})();

// Garante que a etiqueta "Qualificado (IA)" existe na lista compartilhada de
// etiquetas (crm_settings.whatsapp_custom_tags), criando-a (e semeando as
// padrão, se a lista ainda estiver vazia) na primeira vez que for necessária.
async function ensureQualifiedTagExists() {
    const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_custom_tags'");
    let tags = [];
    if (rows && rows[0] && rows[0].value) {
        try { tags = JSON.parse(rows[0].value); } catch (e) {}
    }
    if (!Array.isArray(tags) || tags.length === 0) {
        tags = [...WHATSAPP_DEFAULT_TAGS_SEED];
    }
    // Roxo — mesma cor que "IA" já significa no resto do sistema (Resumir, Agente
    // de IA). Antes era verde-esmeralda, idêntico à etiqueta "Orçamento Enviado" —
    // duas etiquetas diferentes ficavam visualmente idênticas no card do lead.
    const QUALIFIED_TAG_DEF = { id: WHATSAPP_AI_QUALIFIED_TAG_ID, label: '🎯 Qualificado (IA)', bg: 'rgba(167, 139, 250, 0.15)', color: '#a78bfa', border: '#8b5cf6' };
    const existingQualified = tags.find(t => t.id === WHATSAPP_AI_QUALIFIED_TAG_ID);
    if (!existingQualified) {
        tags.push(QUALIFIED_TAG_DEF);
        await queryD1(
            "INSERT INTO crm_settings (key, value) VALUES ('whatsapp_custom_tags', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [JSON.stringify(tags)]
        );
    } else if (existingQualified.color !== QUALIFIED_TAG_DEF.color) {
        // Auto-cura: lead qualificado antes da correção de cor fica com a etiqueta
        // antiga salva em crm_settings — atualiza pra todo mundo ver a cor nova.
        Object.assign(existingQualified, QUALIFIED_TAG_DEF);
        await queryD1(
            "INSERT INTO crm_settings (key, value) VALUES ('whatsapp_custom_tags', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [JSON.stringify(tags)]
        );
    }
    return WHATSAPP_AI_QUALIFIED_TAG_ID;
}

const DISCARDED_TAG_ID = 'descartado';

// Garante que a etiqueta "Descartado" existe na lista compartilhada — sem
// isso, getTagBadgeHTML() no front não acha o id e o badge simplesmente não
// aparece (mesmo bug que já existia pras outras tags automáticas antes de
// ganharem seu próprio ensure*TagExists).
async function ensureDiscardedTagExists() {
    const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_custom_tags'");
    let tags = [];
    if (rows && rows[0] && rows[0].value) {
        try { tags = JSON.parse(rows[0].value); } catch (e) {}
    }
    if (!Array.isArray(tags) || tags.length === 0) {
        tags = [...WHATSAPP_DEFAULT_TAGS_SEED];
    }
    if (!tags.some(t => t.id === DISCARDED_TAG_ID)) {
        tags.push({ id: DISCARDED_TAG_ID, label: '🚫 Descartado', bg: 'rgba(148, 163, 184, 0.15)', color: '#94a3b8', border: '#64748b' });
        await queryD1(
            "INSERT INTO crm_settings (key, value) VALUES ('whatsapp_custom_tags', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [JSON.stringify(tags)]
        );
    }
    return DISCARDED_TAG_ID;
}

// Acrescenta a tag "Qualificado (IA)" ao lead sem duplicar e sem apagar as
// etiquetas que ele já tinha.
async function tagLeadAsQualified(leadId) {
    const tagId = await ensureQualifiedTagExists();
    const rows = await queryD1('SELECT tags FROM leads WHERE id = ?', [leadId]);
    const currentTags = (rows?.[0]?.tags || '').split(',').map(t => t.trim()).filter(Boolean);
    if (currentTags.includes(tagId)) return;
    currentTags.push(tagId);
    await queryD1('UPDATE leads SET tags = ?, qualificado_em = CURRENT_TIMESTAMP WHERE id = ?', [currentTags.join(','), leadId]);
}

// ---- Ritmo humano do agente de IA -----------------------------------------
// Defaults; cada chave pode ser sobrescrita em crm_settings (whatsapp_ai_<k>).
const AI_TIMING_DEFAULTS = {
    read_min: 2, read_max: 6,     // pausa de "leitura" antes da 1ª mensagem (s)
    cps: 15,                      // caracteres por segundo "digitados"
    type_min: 1.2, type_max: 7,   // piso / teto do tempo por mensagem (s)
    jitter: 0.35,                // variação aleatória ± em cada espera
    distracted_pct: 0.08,        // chance de uma pausa longa extra (3–8 s)
    max_total: 11                // teto da soma das pausas (s) — anti-timeout
};
async function getWhatsappAiTiming() {
    const keys = [...Object.keys(AI_TIMING_DEFAULTS).map(k => 'whatsapp_ai_' + k), 'whatsapp_ai_human', 'whatsapp_ai_typing'];
    const map = {};
    try {
        const rows = await queryD1(`SELECT key, value FROM crm_settings WHERE key IN (${keys.map(() => '?').join(',')})`, keys);
        (rows || []).forEach(r => { map[r.key] = r.value; });
    } catch (e) {}
    const num = (k) => {
        const v = parseFloat(map['whatsapp_ai_' + k]);
        return Number.isFinite(v) && v >= 0 ? v : AI_TIMING_DEFAULTS[k];
    };
    return {
        human:  map.whatsapp_ai_human  !== '0',   // liga por padrão
        typing: map.whatsapp_ai_typing !== '0',   // liga por padrão
        readMinMs: num('read_min') * 1000,
        readMaxMs: num('read_max') * 1000,
        cps: Math.max(4, num('cps')),
        typeMinMs: num('type_min') * 1000,
        typeMaxMs: num('type_max') * 1000,
        jitter: Math.min(0.9, num('jitter')),
        distractedPct: Math.min(0.5, num('distracted_pct')),
        maxTotalMs: num('max_total') * 1000
    };
}

// "digitando…" (e marca a mensagem recebida como lida). Dura ~25 s ou até a
// próxima mensagem — reenviar antes de cada pausa.
async function sendTypingIndicator(incomingWamid) {
    let phone_id = process.env.META_WA_PHONE_ID;
    const token = process.env.META_WA_ACCESS_TOKEN;
    if (!phone_id || !token || !incomingWamid) return;
    try {
        const r = await queryD1('SELECT biz_phone_id FROM wa_messages WHERE id = ?', [incomingWamid]);
        if (r && r[0] && r[0].biz_phone_id) phone_id = r[0].biz_phone_id;
    } catch (e) {}
    try {
        await fetch(`https://graph.facebook.com/v20.0/${phone_id}/messages`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                messaging_product: 'whatsapp', status: 'read',
                message_id: incomingWamid, typing_indicator: { type: 'text' }
            })
        });
    } catch (e) {}
}

// IA ainda ligada nesse lead? (atendente pode ter assumido no meio do ritmo)
async function aiStillOnForPhone(phone) {
    try {
        const v = phoneVariants(phone);
        const rows = await queryD1(`SELECT ai_enabled FROM leads WHERE telefone IN (${v.map(() => '?').join(',')}) LIMIT 1`, v);
        return !!(rows && rows[0] && Number(rows[0].ai_enabled) === 1);
    } catch (e) { return true; } // na dúvida, não corta
}

// Envia a resposta da IA. Cada parágrafo (linha em branco) vira uma mensagem.
// Com ritmo humano ligado: pausa de leitura variável, tempo de digitação
// proporcional ao tamanho, jitter, distração ocasional e "digitando…".
// supersededCheck (opcional): callback assíncrono que devolve true se outra
// invocação já deve responder no lugar dessa (rajada de mensagens do lead —
// veja o comentário grande acima de handleWhatsappAiAutoReply). Reaproveita as
// pausas de ritmo humano que já existem aqui como janela de "assentamento" da
// rajada, em vez de somar mais um atraso novo (a soma já é limitada por
// max_total pra não estourar o timeout do webhook da Meta).
// Devolve true se mandou TODOS os balões; false se desistiu no meio (rajada
// superada, IA desligada). Quem chama usa isso pra não mandar a foto de
// exemplo de uma resposta que foi cancelada — senão a foto saía sozinha e a
// invocação que assumiu a resposta mandava a mesma foto de novo.
async function sendWhatsappAiReplyHuman(phone, replyText, incomingWamid, floorSec = 0, supersededCheck = null) {
    let parts = String(replyText || '').split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
    if (!parts.length) return true;
    // Trava dura: nunca mais que 3 balões por resposta (o modelo às vezes cospe
    // 5-6). O excedente é juntado na última mensagem.
    const AI_MAX_CHUNKS = 3;
    if (parts.length > AI_MAX_CHUNKS) {
        parts = [...parts.slice(0, AI_MAX_CHUNKS - 1), parts.slice(AI_MAX_CHUNKS - 1).join('\n\n')];
    }

    const stillGood = async () => {
        if (!(await aiStillOnForPhone(phone))) return false;
        if (supersededCheck && await supersededCheck()) return false;
        return true;
    };

    const cfg = await getWhatsappAiTiming();

    // Ritmo humano desligado: comportamento antigo (delay fixo + gap uniforme).
    if (!cfg.human) {
        if (floorSec > 0) {
            await new Promise(r => setTimeout(r, floorSec * 1000));
            if (!(await stillGood())) return false;
        }
        for (let i = 0; i < parts.length; i++) {
            if (!(await stillGood())) return false;
            await sendWhatsappTextInternal(phone, parts[i]);
            if (i < parts.length - 1) await new Promise(r => setTimeout(r, 700 + Math.floor(Math.random() * 500)));
        }
        return true;
    }

    const rand = (a, b) => a + Math.random() * (b - a);
    const jit  = (ms) => Math.round(ms * (1 + (Math.random() * 2 - 1) * cfg.jitter));
    // O teto (max_total) vale só pras pausas de digitação dos balões. Antes a
    // pausa de leitura entrava na mesma conta: com "Tempo de resposta" de 15 s ela
    // gastava o teto inteiro e os balões saíam colados (0–2 s entre eles).
    let budget = cfg.maxTotalMs;
    const sleep = (ms) => {
        ms = Math.max(0, Math.min(Math.round(ms), budget));
        budget -= ms;
        return new Promise(r => setTimeout(r, ms));
    };

    // pausa de leitura — nunca abaixo do "Tempo de resposta" configurado
    let readMs = Math.max(jit(rand(cfg.readMinMs, cfg.readMaxMs)), floorSec * 1000);
    if (cfg.typing) await sendTypingIndicator(incomingWamid);
    await new Promise(r => setTimeout(r, Math.max(0, Math.round(readMs))));
    if (!(await stillGood())) return false;

    for (let i = 0; i < parts.length; i++) {
        let wait = jit(Math.min(Math.max((parts[i].length / cfg.cps) * 1000, cfg.typeMinMs), cfg.typeMaxMs));
        if (i > 0 && Math.random() < cfg.distractedPct) wait += rand(3000, 8000);

        if (cfg.typing) await sendTypingIndicator(incomingWamid);
        await sleep(wait);
        // Checa DEPOIS da pausa de digitação, colado no envio. Antes a checagem
        // vinha antes da pausa (que dura vários segundos): se o paciente
        // mandasse outra mensagem nesse meio-tempo, este balão saía mesmo assim,
        // e a resposta à mensagem nova já tinha sido gerada sem enxergá-lo — a
        // IA refazia, um minuto depois, a pergunta que este balão acabou de fazer.
        if (!(await stillGood())) return false;
        await sendWhatsappTextInternal(phone, parts[i]);
    }
    return true;
}

// Anti-duplicidade da IA: quando o lead manda uma rajada de mensagens, a Meta
// dispara um webhook por mensagem, e cada um chama handleWhatsappAiAutoReply em
// paralelo — sem trava, cada invocação gera e envia sua própria resposta (saíam
// 2-3 respostas completas, cada uma quase igual, parafraseando a mesma coisa —
// ex.: duas saudações "Oi, sou a Nati..." seguidas). A defesa é "coalescer": só
// responde a invocação cuja mensagem-gatilho (incomingWamid) ainda for a ÚLTIMA
// mensagem recebida do lead; as demais abortam e deixam essa responder já com a
// conversa toda no contexto. Decidido pelo estado em wa_messages, então vale
// igual em invocações concorrentes (servidor local) ou separadas (serverless).
// Sem atraso novo: reaproveita a latência que já existe (chamada ao Gemini +
// pausas de ritmo humano) como janela de assentamento, checando em cada ponto.

async function latestInboundMsgId(phone) {
    const rows = await queryD1(
        // Reação, figurinha e mensagem não suportada não fazem a IA responder; se
        // contassem aqui, um ❤️ logo depois da pergunta cancelava a resposta que
        // estava saindo e o paciente ficava sem nada (caso real em 09/12/2026).
        `SELECT id FROM wa_messages WHERE phone = ? AND direction = 'in'
            AND substr(message, 1, 12) <> '[Reagiu com:'
            AND substr(message, 1, 22) <> '[FILE:Figurinha.webp]/'
            AND message NOT LIKE '[Mensagem do tipo:%'
          ORDER BY timestamp DESC, rowid DESC LIMIT 1`,
        [phone]
    );
    return rows && rows[0] ? rows[0].id : null;
}

// Exclui sent_by='ia': senão, o 1º balão que a própria IA acabou de mandar
// (sendWhatsappAiReplyHuman manda um por um) já conta como "alguém respondeu
// depois do gatilho" e cancela os balões seguintes da MESMA resposta — só
// mandava o primeiro pedaço de toda resposta partida em várias mensagens.
// Continua pegando atendente humano ou fluxo assumindo no meio (sent_by
// diferente de 'ia'), que é o caso real que essa checagem devia cobrir.
async function hasOutboundSince(phone, sinceTs) {
    if (!sinceTs) return false;
    const rows = await queryD1(
        "SELECT 1 FROM wa_messages WHERE phone = ? AND direction = 'out' AND timestamp >= ? AND (sent_by IS NULL OR sent_by != 'ia') LIMIT 1",
        [phone, sinceTs]
    );
    return !!(rows && rows[0]);
}

// true = essa invocação deve desistir (chegou mensagem nova do lead depois do
// gatilho, ou alguém já respondeu depois dele).
async function aiReplySupersededBy(phone, incomingWamid, triggerTs) {
    if (incomingWamid) {
        const latest = await latestInboundMsgId(phone);
        if (latest && latest !== incomingWamid) return true;
    }
    if (await hasOutboundSince(phone, triggerTs)) return true;
    return false;
}

// Nomes das fotos da Biblioteca de Mídia que a IA já mandou a esse número nos
// últimos dias. Casa pelo nome do arquivo gravado na mensagem ([FILE:nome]/api/...)
// porque cada envio faz upload novo e o media_id da Meta muda toda vez. Serve a
// duas coisas: a busca escolher uma foto que o paciente ainda não viu, e a trava
// final contra foto repetida (duas respostas seguidas escolhendo a mesma).
const AI_MEDIA_REPEAT_WINDOW_DAYS = 7;
async function aiSentMediaNames(phone) {
    const nomes = new Set();
    try {
        const v = phoneVariants(phone);
        const rows = await queryD1(
            `SELECT message FROM wa_messages WHERE phone IN (${v.map(() => '?').join(',')}) AND direction = 'out' AND sent_by = 'ia'
               AND substr(message, 1, 6) = '[FILE:' AND timestamp >= datetime('now', ?)`,
            [...v, `-${AI_MEDIA_REPEAT_WINDOW_DAYS} days`]
        );
        for (const r of rows || []) {
            const m = String(r.message || '').match(/^\[FILE:(.*?)\]\/api\/whatsapp\/media\//);
            if (m) nomes.add(m[1]);
        }
    } catch (e) { /* sem histórico: trata como "nada enviado" */ }
    return nomes;
}

// Trava final, no momento do envio: se a foto escolhida já foi mandada a esse
// número (corrida entre duas respostas, reentrega), não manda de novo.
async function aiRecentlySentMedia(phone, mediaLibId) {
    try {
        const rows = await queryD1('SELECT nome FROM crm_media WHERE id = ?', [mediaLibId]);
        const nome = rows && rows[0] && rows[0].nome;
        if (!nome) return false;
        return (await aiSentMediaNames(phone)).has(nome);
    } catch (e) {
        return false; // na dúvida, deixa mandar: perder a foto é pior que um raro repeteco
    }
}

// ==========================================
// RITMO DA NATI: às vezes demora, de noite demora mais (ver ia-ritmo.js)
// ==========================================
// A resposta "demorada" não espera dentro do webhook (a função tem limite de
// tempo e a Meta reentrega se ela não responder): vai pra fila
// ia_respostas_atrasadas e sai pelo /api/flow-tick, que roda a cada minuto.
// Na hora de sair, handleWhatsappAiAutoReply gera a resposta já lendo tudo o
// que o paciente mandou nesse meio-tempo, e desiste sozinho se a equipe
// respondeu ou se chegou mensagem mais nova (que tem a vez dela).
// Estado da IA por conversa, pro chat mostrar "Nati recebeu" / "Nati está
// digitando…" (o chat aberto lê junto com as mensagens). Uma linha por número:
// 'na_fila' quando a resposta foi marcada pra daqui a pouco, 'escrevendo'
// enquanto handleWhatsappAiAutoReply trabalha. O token evita que o fim de uma
// execução apague o estado de outra mais nova.
let iaEstadoPronto = null;
function iaEstadoTabela() {
    if (!iaEstadoPronto) {
        iaEstadoPronto = queryD1(`CREATE TABLE IF NOT EXISTS ia_estado (
            phone TEXT PRIMARY KEY,
            estado TEXT,
            token TEXT,
            desde TEXT DEFAULT CURRENT_TIMESTAMP
        )`).catch(e => { iaEstadoPronto = null; throw e; });
    }
    return iaEstadoPronto;
}
async function iaEstadoMarcar(phone, estado) {
    const token = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
        await iaEstadoTabela();
        await queryD1(
            `INSERT INTO ia_estado (phone, estado, token, desde) VALUES (?, ?, ?, datetime('now'))
             ON CONFLICT(phone) DO UPDATE SET estado = excluded.estado, token = excluded.token, desde = excluded.desde`,
            [String(phone), estado, token]);
    } catch (e) { console.error('IA: estado da conversa falhou:', e.message); }
    return token;
}
async function iaEstadoLimpar(phone, token) {
    if (!token) return;
    try { await queryD1('DELETE FROM ia_estado WHERE phone = ? AND token = ?', [String(phone), token]); }
    catch (e) { /* tabela ausente: nada a limpar */ }
}

let iaFilaPronta = null;
function iaFilaTabela() {
    if (!iaFilaPronta) {
        iaFilaPronta = queryD1(`CREATE TABLE IF NOT EXISTS ia_respostas_atrasadas (
            wamid TEXT PRIMARY KEY,
            lead_id TEXT,
            phone TEXT,
            trigger_ts TEXT,
            due_at TEXT,
            status TEXT DEFAULT 'pendente',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )`).catch(e => { iaFilaPronta = null; throw e; });
    }
    return iaFilaPronta;
}

async function getRitmoIaConfig() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_ai_ritmo'");
        if (rows && rows[0] && rows[0].value) return Object.assign({}, RITMO_IA_PADRAO, JSON.parse(rows[0].value));
    } catch (e) {}
    return Object.assign({}, RITMO_IA_PADRAO);
}

// A fila só anda se o pinger do /api/flow-tick estiver vivo. Parado (já
// aconteceu por dias), responder na hora é melhor que deixar o paciente sem nada.
async function rotinaPorMinutoViva() {
    try {
        const r = await queryD1("SELECT value FROM crm_settings WHERE key = 'flow_tick_last_run'");
        const t = r && r[0] && followupParseTs(r[0].value);
        return !!t && (Date.now() - t.getTime()) < 3 * 60 * 1000;
    } catch (e) { return false; }
}

async function responderOuAgendarIa(leadId, phone, incomingWamid, triggerTs = null) {
    let espera = 0;
    try {
        const cfg = await getRitmoIaConfig();
        if (cfg.ativo) {
            const v = phoneVariants(phone);
            const recente = await queryD1(
                `SELECT 1 FROM wa_messages WHERE phone IN (${v.map(() => '?').join(',')}) AND direction = 'out' AND timestamp >= ? LIMIT 1`,
                [...v, flowDbTime(-cfg.andamento_min * 60 * 1000)]);
            espera = decidirEsperaIa({ conversaEmAndamento: !!(recente && recente.length), cfg });
        }
    } catch (e) { espera = 0; }

    if (espera > 0 && incomingWamid && await rotinaPorMinutoViva()) {
        try {
            await iaFilaTabela();
            const pend = await queryD1(
                "SELECT due_at FROM ia_respostas_atrasadas WHERE phone = ? AND status = 'pendente' ORDER BY due_at ASC LIMIT 1", [phone]);
            const pendMs = pend && pend[0] ? followupParseTs(pend[0].due_at)?.getTime() : null;
            const quando = horarioDaResposta(Date.now(), espera, pendMs);
            await iaEstadoMarcar(phone, 'na_fila');
            await queryD1(
                "INSERT OR IGNORE INTO ia_respostas_atrasadas (wamid, lead_id, phone, trigger_ts, due_at) VALUES (?, ?, ?, ?, ?)",
                [incomingWamid, leadId, phone, triggerTs, flowDbTime(quando - Date.now())]);
            console.log(`IA: resposta pra ${phone} marcada pra daqui a ~${Math.round((quando - Date.now()) / 1000)}s`);
            return;
        } catch (e) {
            console.error('IA: fila de resposta falhou, respondendo agora:', e.message);
        }
    }
    return handleWhatsappAiAutoReply(leadId, phone, incomingWamid, triggerTs);
}

// Chamado em todo /api/flow-tick: manda as respostas cuja hora chegou.
async function iaRespostasAtrasadasTick() {
    await iaFilaTabela();
    const vencidas = await queryD1(
        "SELECT * FROM ia_respostas_atrasadas WHERE status = 'pendente' AND due_at <= ? ORDER BY due_at ASC LIMIT 8", [flowDbTime()]);
    if (!vencidas || !vencidas.length) return { enviadas: 0 };
    const minhas = [];
    for (const r of vencidas) {
        const c = await queryD1Meta("UPDATE ia_respostas_atrasadas SET status = 'enviando' WHERE wamid = ? AND status = 'pendente'", [r.wamid]);
        if (c && c.meta && c.meta.changes) minhas.push(r);
    }
    await Promise.all(minhas.map(async (r) => {
        let st = 'feito';
        try { await handleWhatsappAiAutoReply(r.lead_id, r.phone, r.wamid, r.trigger_ts); }
        catch (e) { st = 'erro'; console.error('IA: resposta atrasada falhou:', e.message); }
        await queryD1('UPDATE ia_respostas_atrasadas SET status = ? WHERE wamid = ?', [st, r.wamid]).catch(() => {});
    }));
    // Limpeza: o que já saiu há mais de 3 dias.
    queryD1("DELETE FROM ia_respostas_atrasadas WHERE status != 'pendente' AND due_at < datetime('now', '-3 days')").catch(() => {});
    return { enviadas: minhas.length };
}

async function getProtocoloTaxa() {
    try {
        const r = await queryD1('SELECT content FROM wa_quick_replies WHERE shortcut IN (?, ?) LIMIT 1', [PROTOCOLO_TAXA_ATALHO, '/' + PROTOCOLO_TAXA_ATALHO]);
        return String(r?.[0]?.content || '').trim() || PROTOCOLO_TAXA_PADRAO;
    } catch (e) { return PROTOCOLO_TAXA_PADRAO; }
}

// Uma mensagem só (não passa pela quebra em balões). Falha aqui não segura o Pix.
async function enviarProtocoloTaxa(phone, texto) {
    if (!texto) return;
    try {
        await new Promise(r => setTimeout(r, 1500));
        await sendWhatsappTextInternal(phone, texto);
    } catch (e) { console.error('IA: falha ao mandar o protocolo da taxa:', e.message); }
}

async function handleWhatsappAiAutoReply(leadId, phone, incomingWamid, triggerTs = null) {
    let estadoToken = null; // "Nati está digitando…" no chat (ver iaEstadoMarcar)
    try {
        const globalSetting = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_ai_enabled'");
        const globalEnabled = globalSetting && globalSetting[0] ? globalSetting[0].value === '1' : true;
        if (!globalEnabled) return;

        const leadRows = await queryD1('SELECT ai_enabled, column_id FROM leads WHERE id = ?', [leadId]);
        const lead = leadRows && leadRows[0];
        if (!lead || Number(lead.ai_enabled) !== 1) return;
        if (!ETAPAS_DA_IA.includes(lead.column_id)) return;

        // A trava vem DEPOIS das checagens acima: o webhook chama esta função
        // mesmo com a IA desligada no lead. Antes, a mensagem que chegava com a
        // IA desligada já ficava "travada"; quando alguém ligava a IA depois
        // (botão do topo ou "Transferir para a IA"), a resposta a ela era pulada
        // como se fosse reentrega, e o paciente ficava sem resposta.
        //
        // Trava atômica ANTES de qualquer trabalho pesado (chamada ao Gemini +
        // simulação de digitação, que juntos podem levar bem mais que os ~20s de
        // timeout do webhook da Meta). Sem isso, uma reentrega do MESMO webhook
        // (a rota só responde 200 depois que a IA termina — ver comentário no
        // handler do webhook) processava a mensagem de novo em paralelo, e como
        // nenhuma das duas execuções tinha enviado nada ainda, aiReplySupersededBy
        // não via nada pra "vencer a corrida": as duas chamavam o Gemini de novo
        // (com respostas ligeiramente diferentes) e as duas mandavam mensagem —
        // aconteceu de verdade (4 variações da mesma pergunta em ~2 minutos).
        // INSERT OR IGNORE + meta.changes é atômico: quem chega depois vê
        // changes=0 (a linha já existe) e desiste sem processar nada.
        if (incomingWamid) {
            let claim;
            try {
                claim = await queryD1Meta('INSERT OR IGNORE INTO ai_reply_claims (wamid) VALUES (?)', [incomingWamid]);
            } catch (e) {
                console.error('IA: trava de wamid falhou, seguindo sem trava:', e.message);
                claim = null;
            }
            if (claim && claim.meta && !claim.meta.changes) {
                console.log(`IA: wamid ${incomingWamid} já está sendo processado (reentrega do webhook), pulando`);
                return;
            }
        }
        estadoToken = await iaEstadoMarcar(phone, 'escrevendo');

        // Checagem de entrada: se por acaso essa invocação só rodou depois que
        // uma mensagem mais nova do lead já chegou (fila do event loop, retry da
        // Meta etc.), desiste na hora — a invocação da mensagem mais nova cuida.
        if (await aiReplySupersededBy(phone, incomingWamid, triggerTs)) return;

        const { text: replyText, mediaId, pixPedido, protocoloTaxa } = await callGeminiForWhatsappReply(phone);
        if (!replyText) return;

        // A chamada ao Gemini acima já deu tempo de uma mensagem-irmã da mesma
        // rajada chegar e ser processada — reconfere antes de decidir o que fazer
        // com a resposta.
        if (await aiReplySupersededBy(phone, incomingWamid, triggerTs)) return;

        // Handoff: token sozinho (jeito antigo) ou mensagem de despedida + token na
        // última linha. A despedida ("me dá um minutinho que já vejo os horários")
        // sai ANTES de desligar a IA — sem ela o paciente respondia o período e
        // ficava no vácuo até alguém da equipe assumir.
        const { handoff, texto: textoDespedida } = separarHandoff(replyText);
        if (handoff) {
            if (textoDespedida) {
                const enviou = await sendWhatsappAiReplyHuman(phone, textoDespedida, incomingWamid, await getWhatsappAiReplyDelay(),
                    () => aiReplySupersededBy(phone, incomingWamid, triggerTs));
                // Chegou mensagem nova no meio: a execução dela decide o handoff já lendo tudo.
                if (!enviou) return;
                await enviarProtocoloTaxa(phone, protocoloTaxa);
                if (pixPedido) {
                    try { await sendWhatsappPixInternal(phone, pixPedido, 'ia'); }
                    catch (e) { console.error('IA: falha ao mandar o Pix:', e.message); }
                }
            }
            const aiMode = await getWhatsappAiMode();
            await queryD1('UPDATE leads SET ai_enabled = 0 WHERE id = ?', [leadId]);
            await tagLeadAsQualified(leadId);
            // CAPI Lead (LeadSubmitted pra quem veio de anúncio) dispara AQUI, na
            // qualificação — não no primeiro contato. Sinal mais raro, mas muito
            // mais forte: só conta como "Lead" pro Meta quem a IA realmente
            // confirmou ser um lead de verdade, não qualquer um que mandou "oi".
            await fireCapiForLead(leadId, 'Lead').catch(e => console.error('CAPI Lead:', e.message));
            const notas = await queryD1('SELECT notas FROM leads WHERE id = ?', [leadId]);
            const notaAtual = notas?.[0]?.notas || '';
            const motivo = aiMode === 'vendas'
                ? 'IA de vendas conduziu a conversa — lead pronto pra fechar/agendar'
                : 'IA identificou lead qualificado';
            const novaNota = `${notaAtual}${notaAtual ? '\n' : ''}🤖 ${motivo} em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} — assumir conversa.`;
            await queryD1('UPDATE leads SET notas = ? WHERE id = ?', [novaNota, leadId]);
            logLeadEvent(leadId, 'lead_qualificado_ia', 'ia', motivo);
            const infoRows = await queryD1('SELECT nome, telefone FROM leads WHERE id = ?', [leadId]);
            const nomeBruto = (infoRows?.[0]?.nome || '').replace(' [MKT]', '').trim();
            const nomeLead = (nomeBruto && !LEAD_NOME_PLACEHOLDER_RE.test(nomeBruto)) ? nomeBruto : 'Lead';
            const telLead = infoRows?.[0]?.telefone || phone || null;
            const notifMsg = aiMode === 'vendas'
                ? `🎯 ${nomeLead} — pronto pra fechar, assumir a conversa`
                : `🎯 ${nomeLead} está qualificada — pronta pra atender`;
            const notifId = `ai-qual-${leadId}-${Date.now()}`;
            try {
                await queryD1(
                    'INSERT INTO crm_notifications (id, message, created_at, action_phone) VALUES (?, ?, CURRENT_TIMESTAMP, ?)',
                    [notifId, notifMsg, telLead]
                );
            } catch (e) {
                // Coluna action_phone pode não existir ainda — grava sem ela.
                await queryD1(
                    'INSERT INTO crm_notifications (id, message, created_at) VALUES (?, ?, CURRENT_TIMESTAMP)',
                    [notifId, notifMsg]
                ).catch(() => {});
            }
            await sendPushToAll('Lead quente 🔥', notifMsg, { phone: telLead }).catch(() => {});
            return;
        }

        // Ritmo humano: pausa de leitura variável, tempo de digitação proporcional
        // ao texto, jitter, "digitando…". O "Tempo de resposta" (whatsapp_ai_reply_delay)
        // vira o mínimo da pausa inicial. Aborta se a IA do lead for desligada no meio.
        // Não se aplica ao handoff de qualificação acima.
        const replyDelay = await getWhatsappAiReplyDelay();
        const textoCompleto = await sendWhatsappAiReplyHuman(phone, replyText, incomingWamid, replyDelay,
            () => aiReplySupersededBy(phone, incomingWamid, triggerTs));

        // Imagem de exemplo (se a ferramenta achou uma) vai DEPOIS do texto — a
        // resposta já fala naturalmente que vai mandar um exemplo, a foto chega
        // logo em seguida completando a promessa. Falha aqui não derruba nada:
        // o paciente já recebeu a resposta de texto de qualquer forma.
        // Só manda se o texto saiu inteiro: se a resposta foi cancelada (chegou
        // mensagem nova e outra execução assumiu), a foto vai junto com a resposta
        // de quem assumiu — mandar aqui também era o que duplicava a imagem.
        // Cobrança Pix pedida pela IA (já validada em rodarFerramenta): depois do texto.
        if (textoCompleto) await enviarProtocoloTaxa(phone, protocoloTaxa);
        if (pixPedido && textoCompleto) {
            try { await sendWhatsappPixInternal(phone, pixPedido, 'ia'); }
            catch (e) { console.error('IA: falha ao mandar o Pix:', e.message); }
        }

        if (mediaId) {
            if (!textoCompleto) {
                console.log('IA: resposta cancelada no meio, foto de exemplo não enviada (a execução que assumiu cuida).');
            } else if (await aiRecentlySentMedia(phone, mediaId)) {
                console.log('IA: essa foto já foi enviada a este paciente, não repetindo.');
            } else {
                try { await sendWhatsappMediaLibraryInternal(phone, mediaId, null, 'ia'); }
                catch (e) { console.error('IA: falha ao mandar imagem de exemplo:', e.message); }
            }
        }
    } catch (e) {
        console.error('Erro no agente de IA do WhatsApp:', e);
    } finally {
        await iaEstadoLimpar(phone, estadoToken);
    }
}

// ==========================================
// RETOMADA DE CONVERSA (janela de 24h fechada)
// ==========================================
// Quando a conversa ficou sem resposta até a janela fechar, a equipe manda o
// template de retomada (padrão "retomar_conversa": "...posso continuar seu
// atendimento?" + botão "Sim, pode continuar"). O clique reabre a janela, e
// aqui a IA manda UMA mensagem livre retomando exatamente o que tinha ficado
// pendente — a parte personalizada fica fora do template, que só serve pra
// conseguir o clique. Não mexe em ai_enabled: lead qualificado continua com a
// equipe depois disso, lead com IA ligada segue no fluxo normal dela.
// Configurável na tela do Agente de IA (crm_settings 'retomada_config').
const RETOMADA_DEFAULT = { ativo: true, template_name: 'retomar_conversa', instrucoes: '' };
async function getRetomadaConfig() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'retomada_config'");
        if (rows && rows[0] && rows[0].value) return Object.assign({}, RETOMADA_DEFAULT, JSON.parse(rows[0].value));
    } catch (e) {}
    return Object.assign({}, RETOMADA_DEFAULT);
}

// Corpo da regra de retomada, comum à resposta na hora do clique e ao
// rascunho gerado no modal "Enviar Template" — só a introdução muda.
const WHATSAPP_AI_RETOMADA_TASK = `
Sua tarefa é escrever UMA mensagem curta que retoma exatamente de onde a conversa parou:
- Ache a última pergunta ou pedido do paciente que ficou sem resposta e responda usando só as informações do contexto acima.
- Se ele estava pronto pra agendar/fechar, retome isso propondo o próximo passo (ex.: perguntar o melhor dia), sem prometer horário livre na agenda.
- Preço: só informe se estiver documentado como autorizado no contexto acima. Se a resposta depender de algo que não está no contexto (preço não autorizado, disponibilidade de agenda, dúvida médica), diga que vai verificar certinho e já retorna (sem dizer que vai passar pra equipe) — sem inventar.
- NÃO peça desculpas pela demora, NÃO explique por que ficou sem resposta, NÃO cumprimente como se fosse a primeira conversa, NÃO agradeça pelo clique no botão.
- Nunca diga que é IA/robô/sistema. Nunca responda a palavra ${WHATSAPP_AI_QUALIFIED_TOKEN}.

FORMATO: uma única mensagem de no máximo 3 frases curtas, como no WhatsApp (sem listas, sem títulos), terminando com no máximo UMA pergunta que leve ao próximo passo.`;

const WHATSAPP_AI_RETOMADA_RULE = `

REGRA DE MODO — RETOMADA DE CONVERSA:
Esta conversa ficou parada porque ninguém da equipe respondeu a tempo. A última mensagem nossa foi um aviso perguntando se podia continuar o atendimento, e o paciente acabou de tocar em "Sim, pode continuar".` + WHATSAPP_AI_RETOMADA_TASK;

function buildRetomadaDraftRule(templateText, buttonText) {
    return `

REGRA DE MODO — RASCUNHO DE RETOMADA:
Esta conversa ficou parada e a janela do WhatsApp fechou. Agora vamos mandar ao paciente o aviso abaixo; quando ele tocar no botão "${buttonText || 'Sim'}", a mensagem que você escrever agora é enviada automaticamente, logo depois do clique.
AVISO QUE VAI SER ENVIADO: "${templateText || 'Posso continuar seu atendimento?'}"` + WHATSAPP_AI_RETOMADA_TASK;
}

// Monta o prompt da retomada (contexto + horário + anúncio + regra + instruções
// extras da tela do Agente de IA) e devolve o texto gerado ('' se nada útil).
async function generateRetomadaText(phone, rule) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY não configurada no .env.');
    const cfg = await getRetomadaConfig();
    // Histórico maior que o da IA normal: o que ficou pendente pode estar bem antes do template.
    const history = await getWhatsappAiHistory(phone, 20);
    if (!history.length) return '';
    const instrucoes = String(cfg.instrucoes || '').trim();
    const systemPrompt = (await getWhatsappAiContext()) + getNowContextForPrompt(await getHorarioAtendimento()) + (await getAdContextForPhone(phone)) + rule
        + (instrucoes ? `\n\nINSTRUÇÕES EXTRAS DA EQUIPE PARA A RETOMADA:\n${instrucoes}` : '');
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-goog-api-key': apiKey },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: systemPrompt }] }, contents: history })
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error ? j.error.message : 'Erro desconhecido na API do Gemini');
    const text = normalizeAiReply((j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim());
    return (!text || isQualifiedSilenceToken(text)) ? '' : text;
}

// Lead tocou no botão de um template. Duas origens possíveis pra resposta:
// 1) o atendente deixou a mensagem pronta no modal "Enviar Template"
//    (wa_template_click_replies) — vai exatamente o que ele escreveu;
// 2) senão, se for o template de retomada configurado, a IA escreve na hora.
// Os outros templates com botão (campanhas) seguem como antes.
async function handleTemplateButtonClick(leadId, phone, clickWamid, clickTs, quotedId) {
    const pendingRows = await queryD1('SELECT text, created_by FROM wa_template_click_replies WHERE template_msg_id = ? AND sent_at IS NULL', [quotedId]);
    const pending = pendingRows && pendingRows[0];

    const cfg = await getRetomadaConfig();
    let isRetomada = false;
    if (!pending && cfg.ativo && cfg.template_name) {
        // Compara com os dois formatos que renderTemplateForHistory grava no histórico.
        const quoted = await queryD1("SELECT message FROM wa_messages WHERE id = ? AND direction = 'out' LIMIT 1", [quotedId]);
        const quotedMsg = (quoted && quoted[0] && quoted[0].message) || '';
        isRetomada = quotedMsg.includes(`_Template: ${cfg.template_name}_`) || quotedMsg.includes(`Template enviado: *${cfg.template_name}*`);
    }
    if (!pending && !isRetomada) return false;

    // Uma resposta por template enviado — tocar no botão duas vezes não gera duas respostas.
    const claim = await queryD1Meta('INSERT OR IGNORE INTO ai_reply_claims (wamid) VALUES (?)', [`retomada-${quotedId}`]);
    if (claim && claim.meta && !claim.meta.changes) return true;

    const leadRows = await queryD1('SELECT campaign_opt_out FROM leads WHERE id = ?', [leadId]);
    if (!leadRows || !leadRows[0] || Number(leadRows[0].campaign_opt_out) === 1) return true;

    if (pending) {
        if (await hasOutboundSince(phone, clickTs)) return true;
        await sendWhatsappTextInternal(phone, pending.text, pending.created_by || 'template');
        await queryD1('UPDATE wa_template_click_replies SET sent_at = CURRENT_TIMESTAMP WHERE template_msg_id = ?', [quotedId]);
        logLeadEvent(leadId, 'clique_template', pending.created_by || null, 'Mensagem automática enviada após o clique no template');
        return true;
    }

    const globalSetting = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_ai_enabled'");
    if (globalSetting && globalSetting[0] && globalSetting[0].value !== '1') return true;

    await sendTypingIndicator(clickWamid);
    const text = await generateRetomadaText(phone, WHATSAPP_AI_RETOMADA_RULE);
    if (!text) return true;

    // Atendente respondeu (ou o lead mandou outra mensagem) enquanto a IA escrevia — quem chegou primeiro fica.
    if (await aiReplySupersededBy(phone, clickWamid, clickTs)) return true;

    await sendWhatsappTextInternal(phone, text, 'ia');
    logLeadEvent(leadId, 'retomada_ia', 'ia', 'Lead aceitou retomar a conversa');
    return true;
}

// Lead do Follow Up respondeu a um disparo de template: volta pra Entrada, sem
// dono, com a IA ligada (ver reativacao-template.js). Retorna true se moveu.
async function reativarSeRespondeuTemplate(leadId, phone) {
    const rows = await queryD1('SELECT id, column_id, campaign_opt_out FROM leads WHERE id = ?', [leadId]);
    const lead = rows && rows[0];
    if (!lead || lead.column_id !== 'col-perdido') return false;
    const v = phoneVariants(phone);
    if (!v.length) return false;
    const ult = await queryD1(
        `SELECT message, timestamp FROM wa_messages WHERE phone IN (${v.map(() => '?').join(',')}) AND direction = 'out' ORDER BY timestamp DESC, rowid DESC LIMIT 1`, v);
    if (!deveReativarPorTemplate({ lead, ultimaSaida: ult && ult[0] })) return false;
    const r = await queryD1Meta(
        "UPDATE leads SET column_id = 'col-entrada', ai_enabled = 1, owner_id = NULL, assigned_at = NULL, qualificado_em = NULL WHERE id = ? AND column_id = 'col-perdido'",
        [leadId]);
    if (!(r && r.meta && r.meta.changes)) return false;
    logLeadEvent(leadId, 'mudanca_coluna', 'ia', JSON.stringify({ de: 'col-perdido', para: 'col-entrada', motivo: 'respondeu ao disparo de template' }));
    broadcastLeadsUpdate('updated', leadId);
    console.log(`Reativação: lead ${leadId} respondeu ao template e voltou pra Entrada com a IA ligada.`);
    return true;
}

// Rascunho da mensagem pós-clique, gerado pela IA no modal "Enviar Template" —
// o atendente revisa/edita antes de enviar o template. Não envia nada.
app.post('/api/whatsapp/click-reply-draft', async (req, res) => {
    try {
        const { phone, templateText, buttonText } = req.body || {};
        if (!phone) return res.status(400).json({ error: 'Telefone é obrigatório.' });
        const rule = buildRetomadaDraftRule(String(templateText || '').slice(0, 1000), String(buttonText || '').slice(0, 60));
        const text = await generateRetomadaText(phone, rule);
        if (!text) return res.status(422).json({ error: 'A IA não conseguiu escrever uma mensagem para essa conversa. Escreva manualmente.' });
        res.json({ text });
    } catch (e) {
        console.error('Erro ao gerar rascunho pós-clique:', e);
        res.status(502).json({ error: e.message || 'Falha ao gerar a mensagem.' });
    }
});

// 3.8. Excluir Mensagem do WhatsApp (Localmente e na Meta se for enviada)
app.post('/api/whatsapp/delete-message', async (req, res) => {
    const { message_id } = req.body;
    
    if (!message_id) {
        return res.status(400).json({ error: "ID da mensagem é obrigatório." });
    }

    let phone_id = process.env.META_WA_PHONE_ID;
    const token = process.env.META_WA_ACCESS_TOKEN;

    try {
        // 1. Busca a mensagem no banco para verificar se foi enviada (direction = out)
        const rows = await queryD1('SELECT direction, phone FROM wa_messages WHERE id = ?', [message_id]);
        const msg = rows[0];
        if (msg && msg.phone) phone_id = await waNumeroPara(msg.phone);

        if (msg && msg.direction === 'out' && phone_id && token) {
            try {
                // Tenta revogar na API da Meta
                console.log(`Tentando revogar mensagem ${message_id} na Meta...`);
                const metaRes = await fetch(`https://graph.facebook.com/v20.0/${phone_id}/messages`, {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        messaging_product: 'whatsapp',
                        status: 'deleted',
                        message_id: message_id
                    })
                });
                const metaJson = await metaRes.json();
                console.log("Resposta da revogação na Meta:", metaJson);
            } catch (err) {
                console.error("Erro ao revogar na API da Meta (prosseguindo com exclusão local):", err.message);
            }
        }

        // 2. Marca a mensagem como apagada no banco de dados local
        await queryD1("UPDATE wa_messages SET message = '🚫 Esta mensagem foi apagada' WHERE id = ?", [message_id]);
        
        res.status(200).json({ success: true });
    } catch (error) {
        console.error("Erro ao excluir mensagem:", error.message);
        console.error(error);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// 4. Listar Chats Recentes (Contatos)
// A lista de conversas é a consulta MAIS CARA do sistema: GROUP BY na
// wa_messages inteira + 3 subconsultas por conversa, sem filtro. Era ~65% de
// todo o rows_read diário do D1 porque o polling de cada aba a chamava ~1x/min.
// Agora: (1) snapshot cacheado numa linha do D1 com TTL de 5 min — vale entre as
// instâncias serverless da Vercel; (2) mensagem nova NÃO refaz a consulta — o
// front remenda a lista localmente com os dados que vêm no evento SSE
// 'wa_message'; (3) o polling caiu pra 90s, só como rede de segurança. Assim a
// consulta cara roda ~1x a cada 5 min em vez de ~1x/min.
const WA_CHATS_CACHE_TTL_MS = 5 * 60 * 1000;

async function buildWaChatsList() {
    // message/direction/status precisam vir da ÚLTIMA mensagem da conversa.
    // Não dá pra confiar no "bare column + MAX()" do SQLite aqui (o D1 não
    // garante que a coluna solta venha da linha do MAX) — por isso subquery
    // explícita ordenando por timestamp e, no empate de segundo, por rowid.
    return await queryD1(`
        SELECT m.phone,
               MAX(m.timestamp) as last_interaction,
               (SELECT x.message   FROM wa_messages x WHERE x.phone = m.phone ORDER BY x.timestamp DESC, x.rowid DESC LIMIT 1) as message,
               (SELECT x.direction FROM wa_messages x WHERE x.phone = m.phone ORDER BY x.timestamp DESC, x.rowid DESC LIMIT 1) as direction,
               (SELECT x.status    FROM wa_messages x WHERE x.phone = m.phone ORDER BY x.timestamp DESC, x.rowid DESC LIMIT 1) as status,
               (SELECT MAX(x.timestamp) FROM wa_messages x WHERE x.phone = m.phone AND x.direction = 'in') as last_inbound_at,
               SUM(CASE WHEN m.direction = 'in' AND (m.status IS NULL OR m.status != 'read') THEN 1 ELSE 0 END) as unread_count
        FROM wa_messages m
        GROUP BY m.phone
        ORDER BY last_interaction DESC
        LIMIT 500
    `);
}

// ---- Busca do chat em TODAS as conversas (a lista só traz as 500 mais recentes) ----
// Acha por número (qualquer formato, com ou sem o 9, parcial), pelo nome do lead e
// pelo que foi falado em qualquer mensagem. Devolve linhas no formato da lista,
// com o trecho da mensagem achada em busca_trecho.
function buscaChatPedacosNumero(digits) {
    const d = String(digits || '').replace(/\D/g, '');
    if (d.length < 4) return [];
    const out = new Set([d]);
    let local = d.startsWith('55') && d.length >= 12 ? d.slice(2) : d;
    if (local.length === 11 && local[2] === '9') out.add(local.slice(0, 2) + local.slice(3)); // DDD + sem o 9
    if (local.length === 10) out.add(local.slice(0, 2) + '9' + local.slice(2));                // DDD + com o 9
    if (local.length === 9 && local[0] === '9') out.add(local.slice(1));                       // celular sem DDD, sem o 9
    if (local.length === 11 || local.length === 10) out.add(local);
    return [...out];
}

app.get('/api/whatsapp/busca', async (req, res) => {
    try {
        const q = String(req.query.q || '').trim().slice(0, 80);
        if (q.length < 2) return res.json({ success: true, data: [] });
        const like = (s) => '%' + String(s).replace(/[\\%_]/g, (c) => '\\' + c) + '%';
        const achados = new Map(); // phone -> { tipo, trecho }
        const marca = (phone, tipo, trecho = null) => {
            if (!phone) return;
            const atual = achados.get(phone);
            if (!atual) achados.set(phone, { tipo, trecho });
            else if (trecho && !atual.trecho) atual.trecho = trecho;
        };

        const digits = q.replace(/\D/g, '');
        const ehNumero = digits.length >= 4 && digits.length >= q.replace(/[\s()+\-.]/g, '').length * 0.8;
        if (ehNumero) {
            const pedacos = buscaChatPedacosNumero(digits);
            const cond = pedacos.map(() => "REPLACE(phone, '+', '') LIKE ? ESCAPE '\\'").join(' OR ');
            const rows = await queryD1(`SELECT phone, MAX(timestamp) t FROM wa_messages WHERE ${cond} GROUP BY phone ORDER BY t DESC LIMIT 30`, pedacos.map(like));
            (rows || []).forEach(r => marca(r.phone, 'numero'));
            const condL = pedacos.map(() => "REPLACE(telefone, '+', '') LIKE ? ESCAPE '\\'").join(' OR ');
            const ls = await queryD1(`SELECT telefone FROM leads WHERE ${condL} LIMIT 20`, pedacos.map(like));
            (ls || []).forEach(l => marca(l.telefone, 'numero'));
        } else {
            const ls = await queryD1("SELECT telefone FROM leads WHERE nome LIKE ? ESCAPE '\\' ORDER BY created_at DESC LIMIT 20", [like(q)]);
            (ls || []).forEach(l => marca(l.telefone, 'nome'));
            if (q.length >= 3) {
                const ms = await queryD1(`SELECT m.phone, MAX(m.timestamp) t,
                        (SELECT x.message FROM wa_messages x WHERE x.phone = m.phone AND x.message LIKE ? ESCAPE '\\' ORDER BY x.timestamp DESC LIMIT 1) AS trecho
                    FROM wa_messages m WHERE m.message LIKE ? ESCAPE '\\'
                    GROUP BY m.phone ORDER BY t DESC LIMIT 30`, [like(q), like(q)]);
                (ms || []).forEach(r => marca(r.phone, 'mensagem', r.trecho));
            }
        }

        const phones = [...achados.keys()].slice(0, 40);
        if (!phones.length) return res.json({ success: true, data: [] });
        const ultimas = await queryD1(`
            SELECT m.phone, MAX(m.timestamp) AS last_interaction,
                   (SELECT x.message   FROM wa_messages x WHERE x.phone = m.phone ORDER BY x.timestamp DESC, x.rowid DESC LIMIT 1) AS message,
                   (SELECT x.direction FROM wa_messages x WHERE x.phone = m.phone ORDER BY x.timestamp DESC, x.rowid DESC LIMIT 1) AS direction,
                   (SELECT x.status    FROM wa_messages x WHERE x.phone = m.phone ORDER BY x.timestamp DESC, x.rowid DESC LIMIT 1) AS status
            FROM wa_messages m WHERE m.phone IN (${phones.map(() => '?').join(',')}) GROUP BY m.phone`, phones);
        const porPhone = new Map((ultimas || []).map(r => [r.phone, r]));
        const data = phones.map(p => {
            const u = porPhone.get(p) || { phone: p, message: '', direction: null, status: null, last_interaction: null };
            const a = achados.get(p);
            return { ...u, unread_count: 0, busca_tipo: a.tipo, busca_trecho: a.trecho ? String(a.trecho).slice(0, 160) : null };
        });
        res.json({ success: true, data });
    } catch (e) {
        console.error('Erro na busca do chat:', e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ---- Lista de conversas = foto (reconstruída a cada poucos min) + eventos ----
// Cada mensagem nova (entrando/saindo) e cada "marcar como lida" vira UMA linha
// em wa_chat_events. A lista servida é a foto do cache com os eventos posteriores
// a ela aplicados por cima, na ordem. Antes a foto era lida, alterada e regravada
// a cada mensagem: duas mensagens simultâneas (em instâncias diferentes da Vercel)
// faziam uma apagar a outra — a conversa "sumia" ou voltava pra prévia antiga.
// INSERT é atômico, então nada se perde; e é mais barato que regravar a foto.
let _waChatEventsReady = false;
async function ensureWaChatEvents() {
    if (_waChatEventsReady) return;
    await queryD1(`CREATE TABLE IF NOT EXISTS wa_chat_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        phone TEXT NOT NULL,
        kind TEXT NOT NULL,
        message TEXT,
        ts TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    _waChatEventsReady = true;
}

async function waChatEventsMaxId() {
    await ensureWaChatEvents();
    const r = await queryD1('SELECT MAX(id) AS m FROM wa_chat_events');
    return (r && r[0] && r[0].m) || 0;
}

async function waChatsWriteCache(cached) {
    // ms * 1000 + aleatório: duas reconstruções no mesmo milissegundo não repetem versão.
    const rev = Date.now() * 1000 + Math.floor(Math.random() * 1000);
    cached.rev = rev;
    await queryD1(
        "INSERT INTO crm_settings (key, value) VALUES ('wa_chats_cache', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [JSON.stringify(cached)]
    );
    await queryD1(
        "INSERT INTO crm_settings (key, value) VALUES ('wa_chats_rev', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [JSON.stringify({ rev, built_at: cached.built_at })]
    ).catch(() => {});
    return rev;
}

async function refreshWaChatsCache() {
    // Lê o último evento ANTES da consulta: tudo até ele já está na foto (a
    // mensagem é gravada em wa_messages antes do evento). Evento que entrar
    // durante a consulta é reaplicado por cima — repetir é inofensivo.
    const eventId = await waChatEventsMaxId().catch(() => 0);
    const rows = await buildWaChatsList();
    const cached = { built_at: Date.now(), rows: rows || [], event_id: eventId };
    try {
        await waChatsWriteCache(cached);
        // Eventos já embutidos na foto não servem mais. Margem de 10 min pra
        // não puxar o tapete de uma leitura em andamento noutra instância.
        queryD1("DELETE FROM wa_chat_events WHERE id <= ? AND created_at < datetime('now', '-10 minutes')", [eventId]).catch(() => {});
    } catch (e) { /* blob grande demais ou erro de gravação: só não cacheia dessa vez */ }
    return cached;
}

async function waChatsCacheTouch(phone, message, direction, ts = null) {
    try {
        await ensureWaChatEvents();
        await queryD1('INSERT INTO wa_chat_events (phone, kind, message, ts) VALUES (?, ?, ?, ?)',
            [String(phone), direction === 'in' ? 'in' : 'out', message == null ? '' : String(message),
             ts || new Date().toISOString().slice(0, 19).replace('T', ' ')]);
    } catch (e) {
        console.error('wa_chat_events: gravação falhou:', e.message);
    }
}

// Conversa apagada: sem isso a foto em cache continuava mostrando a conversa
// até a próxima reconstrução, e parecia que "apagar conversa" não funcionava.
async function waChatsCacheMarkDeleted(phone) {
    try {
        await ensureWaChatEvents();
        await queryD1("INSERT INTO wa_chat_events (phone, kind) VALUES (?, 'delete')", [String(phone)]);
    } catch (e) { console.error('wa_chat_events: delete falhou:', e.message); }
}

async function waChatsCacheMarkRead(phonesArr) {
    try {
        await ensureWaChatEvents();
        await queryD1("INSERT INTO wa_chat_events (phone, kind) VALUES (?, 'read')", [String(phonesArr[0] || '')]);
    } catch (e) { /* best-effort */ }
}

function mergeWaChatEvents(rows, events) {
    const so = (s) => String(s || '').replace(/\D/g, '');
    const out = rows.slice();
    for (const ev of events) {
        const alvo = new Set(phoneVariants(ev.phone).map(so));
        const idx = out.findIndex(c => alvo.has(so(c.phone)));
        if (ev.kind === 'delete') {
            if (idx >= 0) out.splice(idx, 1);
            continue;
        }
        if (ev.kind === 'read') {
            if (idx >= 0) {
                out[idx] = { ...out[idx], unread_count: 0 };
                if (out[idx].direction === 'in') out[idx].status = 'read';
            }
            continue;
        }
        // Nunca volta uma conversa pra uma mensagem mais antiga que a da foto.
        if (idx >= 0 && String(out[idx].last_interaction || '') > String(ev.ts || '')) continue;
        const linha = idx >= 0 ? { ...out.splice(idx, 1)[0] } : { phone: ev.phone, unread_count: 0 };
        linha.message = ev.message;
        linha.direction = ev.kind;
        linha.status = ev.kind === 'in' ? 'received' : 'sent';
        linha.last_interaction = ev.ts;
        if (ev.kind === 'in') {
            linha.last_inbound_at = ev.ts;
            linha.unread_count = (Number(linha.unread_count) || 0) + 1;
        }
        out.unshift(linha);
    }
    return out;
}

// Devolve { rows, rev }. rev = "<versão da foto>.<último evento>": muda a cada
// mensagem e a cada reconstrução — o navegador compara e só baixa se mudou.
async function getWaChatsList() {
    let cached = null;
    try {
        const row = await queryD1("SELECT value FROM crm_settings WHERE key = 'wa_chats_cache'");
        if (row && row[0] && row[0].value) {
            const c = JSON.parse(row[0].value);
            if (c && c.built_at && Array.isArray(c.rows) && (Date.now() - c.built_at) < WA_CHATS_CACHE_TTL_MS) cached = c;
        }
    } catch (e) {}
    // Cache ausente ou vencido: essa requisição paga a consulta cara na hora.
    // Em uso normal isso quase nunca deveria acontecer — ver waChatsCacheTick().
    if (!cached) cached = await refreshWaChatsCache();

    let events = [];
    try {
        await ensureWaChatEvents();
        events = await queryD1('SELECT id, phone, kind, message, ts FROM wa_chat_events WHERE id > ? ORDER BY id ASC LIMIT 2000', [cached.event_id || 0]) || [];
    } catch (e) {}
    const ultimo = events.length ? events[events.length - 1].id : (cached.event_id || 0);
    return { rows: mergeWaChatEvents(cached.rows, events), rev: `${cached.rev || 0}.${ultimo}` };
}

// Renova o cache da lista de conversas ANTES dela expirar — chamado a cada tick
// de /api/flow-tick (roda a cada ~1min pelo pinger externo). Sem isso, quem
// abrisse o chat depois de alguns minutos de silêncio (ex.: início do dia)
// pagava a consulta cara na hora, travando a tela em "Carregando conversas...".
// Renova com folga (metade do TTL) pra tolerar algum tick perdido sem a lista
// nunca chegar perto de expirar de fato.
// Custo de CPU (o plano Hobby da Vercel bloqueia por CPU): lê só a linha pequena
// 'wa_chats_rev' pra saber a idade, em vez de baixar e fazer parse da lista
// inteira a cada minuto; e só mantém quente no horário em que a equipe usa o
// CRM (7h–21h de Brasília). Fora disso a primeira abertura monta a lista uma vez.
async function waChatsCacheTick() {
    try {
        const horaBR = (new Date().getUTCHours() + 21) % 24;
        if (horaBR < 7 || horaBR >= 21) return { skipped: 'fora do horario' };
        const row = await queryD1("SELECT value FROM crm_settings WHERE key = 'wa_chats_rev'");
        const cached = (row && row[0] && row[0].value) ? JSON.parse(row[0].value) : null;
        const ageMs = (cached && cached.built_at) ? (Date.now() - cached.built_at) : Infinity;
        if (ageMs < WA_CHATS_CACHE_TTL_MS / 2) return { skipped: true, age_sec: Math.round(ageMs / 1000) };
        await refreshWaChatsCache();
        return { refreshed: true };
    } catch (e) {
        console.error('wa_chats_cache tick falhou:', e.message);
        return { skipped: 'erro' };
    }
}

// ?rev=<versão que o navegador já tem>: se nada mudou, responde só "unchanged" —
// duas leituras minúsculas (versão da foto + último evento) em vez da lista.
// Todos os números com pelo menos uma mensagem (qualquer direção) — o disparo de
// campanha usa pra saber quem já conversou. Diferente de /api/whatsapp/chats,
// que só lista as 500 conversas mais recentes. Guardado 5 min na instância.
let waTelefonesCache = { at: 0, phones: null };
app.get('/api/whatsapp/telefones-com-conversa', async (req, res) => {
    try {
        if (!waTelefonesCache.phones || Date.now() - waTelefonesCache.at > 5 * 60 * 1000) {
            const rows = await queryD1('SELECT DISTINCT phone FROM wa_messages');
            waTelefonesCache = { at: Date.now(), phones: (rows || []).map(r => r.phone).filter(Boolean) };
        }
        res.json({ success: true, phones: waTelefonesCache.phones });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

app.get('/api/whatsapp/chats', async (req, res) => {
    try {
        const revCliente = String(req.query.rev || '');
        if (revCliente) {
            try {
                const r = await queryD1("SELECT value FROM crm_settings WHERE key = 'wa_chats_rev'");
                const foto = r && r[0] && r[0].value ? JSON.parse(r[0].value) : null;
                if (foto && foto.built_at && (Date.now() - foto.built_at) < WA_CHATS_CACHE_TTL_MS) {
                    const [revFoto, evCliente] = revCliente.split('.');
                    const maxEv = await waChatEventsMaxId();
                    if (String(foto.rev) === revFoto && Number(evCliente) >= maxEv) {
                        return res.json({ success: true, unchanged: true, rev: revCliente });
                    }
                }
            } catch (e) { /* cai pra lista completa */ }
        }
        const { rows, rev } = await getWaChatsList();
        res.json({ success: true, data: rows, rev });
    } catch(e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ===== Fotos de perfil dos leads =====
// A API oficial da Meta não entrega a foto de quem manda mensagem. A extensão
// "Fotos de perfil" roda no WhatsApp Web do comercial, pede aqui quais números
// ainda estão sem foto, busca devagar (um de cada vez) e devolve a imagem já
// reduzida. Quem não tem foto visível fica registrado também, pra não ser
// perguntado de novo toda hora.
queryD1(`CREATE TABLE IF NOT EXISTS wa_profile_photos (
    phone TEXT PRIMARY KEY,
    data_url TEXT,
    checked_at TEXT DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});

const FOTO_MAX_BYTES = 60000;          // ~ miniatura 96x96 em JPEG
const FOTO_RECHECAR_COM = 14;          // dias até buscar de novo quem tem foto
const FOTO_RECHECAR_SEM = 5;           // dias até tentar de novo quem não tinha
const FOTO_JANELA_DIAS = 60;           // só conversas recentes

// Números que a extensão deve buscar agora (no máximo "limite").
app.get('/api/profile-photos/pending', async (req, res) => {
    try {
        const limite = Math.min(Math.max(parseInt(req.query.limit, 10) || 5, 1), 10);
        const { rows } = await getWaChatsList();
        const corte = Date.now() - FOTO_JANELA_DIAS * 86400000;
        const recentes = (rows || [])
            .filter(c => c.phone && /^\d{10,15}$/.test(String(c.phone)))
            .filter(c => { const t = Date.parse(String(c.last_interaction || '').replace(' ', 'T') + 'Z'); return !t || t >= corte; });
        const vistos = await queryD1('SELECT phone, (data_url IS NOT NULL) AS tem, checked_at FROM wa_profile_photos');
        const mapa = new Map((vistos || []).map(r => [r.phone, r]));
        const agora = Date.now();
        const pendentes = [];
        for (const c of recentes) {
            const v = mapa.get(String(c.phone));
            if (v) {
                const t = Date.parse(String(v.checked_at).replace(' ', 'T') + 'Z') || 0;
                const dias = Number(v.tem) ? FOTO_RECHECAR_COM : FOTO_RECHECAR_SEM;
                if (agora - t < dias * 86400000) continue;
            }
            pendentes.push(String(c.phone));
            if (pendentes.length >= limite) break;
        }
        res.json({ success: true, phones: pendentes });
    } catch (e) {
        console.error('fotos pendentes:', e.message);
        res.status(500).json({ error: 'Erro ao listar fotos pendentes.' });
    }
});

// A extensão devolve a foto (data URL JPEG/PNG/WebP) ou null quando não há foto visível.
app.post('/api/profile-photos', async (req, res) => {
    try {
        const phone = String((req.body && req.body.phone) || '').replace(/\D/g, '');
        if (!/^\d{10,15}$/.test(phone)) return res.status(400).json({ error: 'Telefone inválido.' });
        let data = req.body && req.body.data_url;
        if (data != null) {
            data = String(data);
            if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data)) return res.status(400).json({ error: 'Imagem inválida.' });
            if (data.length > FOTO_MAX_BYTES * 1.4) return res.status(413).json({ error: 'Imagem grande demais.' });
        }
        await queryD1(
            "INSERT INTO wa_profile_photos (phone, data_url, checked_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(phone) DO UPDATE SET data_url = excluded.data_url, checked_at = excluded.checked_at",
            [phone, data || null]
        );
        res.json({ success: true });
    } catch (e) {
        console.error('salvar foto:', e.message);
        res.status(500).json({ error: 'Erro ao salvar a foto.' });
    }
});

// Quais números têm foto (e a versão, pra o navegador saber quando trocar).
app.get('/api/profile-photos/map', async (req, res) => {
    try {
        const rows = await queryD1('SELECT phone, checked_at FROM wa_profile_photos WHERE data_url IS NOT NULL');
        const map = {};
        for (const r of rows || []) map[r.phone] = String(r.checked_at || '').replace(/\D/g, '');
        res.json({ success: true, map });
    } catch (e) {
        res.status(500).json({ error: 'Erro ao listar fotos.' });
    }
});

// A imagem em si (o navegador guarda em cache; a versão vai na URL).
app.get('/api/profile-photos/img/:phone', async (req, res) => {
    try {
        const phone = String(req.params.phone || '').replace(/\D/g, '');
        const rows = await queryD1('SELECT data_url FROM wa_profile_photos WHERE phone = ?', [phone]);
        const data = rows && rows[0] && rows[0].data_url;
        const m = data && String(data).match(/^data:(image\/[a-z]+);base64,(.+)$/);
        if (!m) return res.status(404).end();
        res.set('Content-Type', m[1]);
        res.set('Cache-Control', 'private, max-age=604800');
        res.send(Buffer.from(m[2], 'base64'));
    } catch (e) {
        res.status(500).end();
    }
});

// Base de contatos: todo número que já trocou mensagem no WhatsApp, com a data do
// primeiro e do último contato e o volume de mensagens. O cruzamento com a ficha
// do lead (nome, origem, etapa no funil) é feito no cliente, que já mantém o
// array de leads carregado.
app.get('/api/contacts', async (req, res) => {
    try {
        const rows = await queryD1(`
            SELECT phone,
                   MIN(timestamp) as first_contact,
                   MAX(timestamp) as last_contact,
                   COUNT(*) as total_messages,
                   SUM(CASE WHEN direction = 'in'  THEN 1 ELSE 0 END) as inbound_count,
                   SUM(CASE WHEN direction = 'out' THEN 1 ELSE 0 END) as outbound_count
            FROM wa_messages
            WHERE phone IS NOT NULL AND phone != ''
            GROUP BY phone
            ORDER BY first_contact DESC
        `);
        res.json({ success: true, data: rows || [] });
    } catch (e) {
        console.error('Erro ao listar contatos:', e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Origem do lead que nasce respondendo a um disparo nosso. Usa o nome do
// template quando a mensagem enviada foi um ("Disparo: campanha_interna_c02").
function origemDeDisparo(mensagem) {
    const m = String(mensagem || '').match(/_Template: ([^\n]+?)_[ \t]*(?:\n|$)/) || String(mensagem || '').match(/Template enviado: \*([^*\n]+)\*/);
    return m ? `Disparo: ${m[1].trim()}` : 'Disparo';
}

// ============================================================================
// Recompra (funil do painel): atendimentos REALIZADOS no Amigo nos últimos 12
// meses, agrupados por paciente. O Amigo não manda valores — só quem foi
// atendido, quando e em qual procedimento — então a recompra é medida em
// pacientes/visitas, não em reais. A API do Amigo recusa períodos longos
// (~3 meses no máximo), então busca em blocos de 1 mês, em paralelo, por
// unidade ativa com token. Cache de 30 min por instância: o painel recarrega
// toda hora e o histórico quase não muda.
// ============================================================================
let recompraCache = { em: 0, dados: null, carregando: null };

function telefoneDoPacienteAmigo(p) {
    if (!p) return '';
    let tel = String(p.contact_cellphone || '').replace(/\D/g, '');
    if (!tel) return '';
    const ddi = String(p.contact_cellphone_dial_code || '').replace(/\D/g, '');
    if (ddi && ddi !== '55') return ddi + tel; // estrangeiro: deixa como veio
    return normalizePhoneBR(tel);
}

async function carregarRecompraAmigo() {
    const unidades = await queryD1("SELECT id, nome, amigo_api_token FROM crm_unidades WHERE ativo = 1 AND amigo_api_token IS NOT NULL AND amigo_api_token <> ''").catch(() => []);
    const hoje = new Date();
    const ymd = d => d.toISOString().slice(0, 10);
    const blocos = [];
    for (let i = 0; i < 12; i++) {
        const fim = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() - i + 1, 0));
        const ini = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() - i, 1));
        blocos.push([ymd(ini), ymd(fim > hoje ? hoje : fim)]);
    }
    const procs = [], procIdx = new Map();
    const pacientes = new Map(); // chave: unidade:patient_id
    // Comparecimento por dia: [vieram, faltaram, cancelaram, sem baixa] (só dias que já passaram).
    const porDia = {};
    const hojeYmd = ymd(hoje);
    const falhas = [];
    await Promise.all((unidades || []).flatMap(u => blocos.map(async ([a, b]) => {
        try {
            const r = await fetch(`https://amigobot-api.amigoapp.com.br/attendances?start_date=${a}&end_date=${b}&status=ALL`, { headers: { Authorization: `Bearer ${u.amigo_api_token}` } });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(j.message || `HTTP ${r.status}`);
            const rows = Array.isArray(j) ? j : (j.data || []);
            for (const at of rows) {
                const dia = String(at.start_date || '').slice(0, 10);
                if (dia && dia <= hojeYmd && at.status !== 'rescheduled') {
                    const c = porDia[dia] || (porDia[dia] = [0, 0, 0, 0]);
                    if (at.canceled || at.status === 'canceled') c[2]++;
                    else if (at.missed || at.status === 'missed') c[1]++;
                    else if (at.done || at.arrived || at.in_attendance || ['done', 'arrived', 'in_attendance'].includes(at.status)) c[0]++;
                    else if (dia < hojeYmd) c[3]++;
                }
                if (!(at.done || at.status === 'done') || at.canceled) continue;
                const pid = at.patient_id || (at.patient && at.patient.id);
                if (!pid || !at.start_date) continue;
                const nomeProc = String((at.agenda_event && at.agenda_event.name) || 'Atendimento').trim();
                if (!procIdx.has(nomeProc)) { procIdx.set(nomeProc, procs.length); procs.push(nomeProc); }
                const chave = `${u.id}:${pid}`;
                if (!pacientes.has(chave)) pacientes.set(chave, { t: telefoneDoPacienteAmigo(at.patient), v: [] });
                pacientes.get(chave).v.push([String(at.start_date).slice(0, 10), procIdx.get(nomeProc)]);
            }
        } catch (e) { falhas.push(`${u.nome} ${a}: ${e.message}`); }
    })));
    if (falhas.length) console.error('Recompra (Amigo):', falhas.slice(0, 5).join(' | '));
    const lista = [...pacientes.values()].map(p => ({ t: p.t, v: p.v.sort((x, y) => x[0].localeCompare(y[0])) }));
    return {
        desde: blocos[blocos.length - 1][0], ate: blocos[0][1],
        unidades: (unidades || []).map(u => u.nome),
        incompleto: falhas.length > 0,
        procs, pacientes: lista, comparecimento: porDia
    };
}

app.get('/api/dashboard/recompra', async (req, res) => {
    try {
        const fresco = recompraCache.dados && (Date.now() - recompraCache.em) < 30 * 60 * 1000;
        if (!fresco || req.query.atualizar === '1') {
            if (!recompraCache.carregando) {
                recompraCache.carregando = carregarRecompraAmigo()
                    .then(d => { if (!d.incompleto || !recompraCache.dados) recompraCache = { em: Date.now(), dados: d, carregando: null }; else recompraCache.carregando = null; return d; })
                    .catch(e => { recompraCache.carregando = null; throw e; });
            }
            const d = await recompraCache.carregando;
            return res.json({ success: true, data: recompraCache.dados || d });
        }
        res.json({ success: true, data: recompraCache.dados });
    } catch (e) {
        console.error('Erro na recompra (Amigo):', e);
        res.status(500).json({ error: 'Não foi possível ler a agenda do Amigo.' });
    }
});

// Métricas de resposta por conversa, usadas pelo dashboard.
app.get('/api/whatsapp/response-metrics', async (req, res) => {
    try {
        const rows = await queryD1(`
            SELECT phone, direction, timestamp
            FROM wa_messages
            WHERE message IS NULL OR message NOT LIKE '[Reagiu com:%'
            ORDER BY phone ASC, timestamp ASC
        `);
        const metrics = {};

        for (const row of rows || []) {
            const phone = row.phone;
            if (!phone) continue;
            if (!metrics[phone]) metrics[phone] = { firstInbound: null, firstResponse: null, lastDirection: null, lastAt: null, hasOut: false };
            const metric = metrics[phone];
            metric.lastDirection = row.direction;
            metric.lastAt = row.timestamp;
            if (row.direction === 'out') metric.hasOut = true; // a clínica já falou com ele (funil: perdido contatado)
            if (row.direction === 'in' && !metric.firstInbound) {
                metric.firstInbound = row.timestamp;
            } else if (row.direction === 'out' && metric.firstInbound && !metric.firstResponse) {
                metric.firstResponse = row.timestamp;
            }
        }

        res.json({ success: true, data: metrics });
    } catch (e) {
        console.error('Erro ao calcular métricas de resposta:', e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Telefones que já receberam um template específico — usado pra não repetir o
// mesmo template pra quem já recebeu em campanhas anteriores.
app.get('/api/whatsapp/template-sends/:templateName', async (req, res) => {
    try {
        const rows = await queryD1(
            'SELECT DISTINCT phone FROM wa_template_sends WHERE template_name = ?',
            [req.params.templateName]
        );
        res.json({ success: true, phones: (rows || []).map(r => r.phone) });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ==========================================
// PREFERÊNCIAS POR CONVERSA (não lido manual, favorito, fixado, arquivado)
// ==========================================
// A chave é o telefone já normalizado pelo front (canonicalPhoneBR) — o mesmo
// número pode ter chegado em variantes diferentes (com/sem o 9º dígito) na
// tabela wa_messages, então o merge com essas preferências é feito no cliente,
// não com um JOIN aqui, pra sempre bater com a versão canônica exibida na lista.
queryD1(`CREATE TABLE IF NOT EXISTS crm_chat_settings (
    phone TEXT PRIMARY KEY,
    is_favorite INTEGER DEFAULT 0,
    is_pinned INTEGER DEFAULT 0,
    is_archived INTEGER DEFAULT 0,
    marked_unread INTEGER DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});

const CHAT_SETTINGS_FIELDS = ['is_favorite', 'is_pinned', 'is_archived', 'marked_unread', 'is_blocked'];

app.get('/api/chat-settings', async (req, res) => {
    try {
        const rows = await queryD1('SELECT * FROM crm_chat_settings');
        res.json({ items: rows || [] });
    } catch (e) {
        console.error('Erro ao listar preferências de conversas:', e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

app.patch('/api/chat-settings/:phone', async (req, res) => {
    try {
        const { field, value } = req.body;
        if (!CHAT_SETTINGS_FIELDS.includes(field)) {
            return res.status(400).json({ error: 'Campo inválido.' });
        }
        const phone = req.params.phone;
        const intValue = value ? 1 : 0;

        await queryD1(
            `INSERT INTO crm_chat_settings (phone, ${field}) VALUES (?, ?)
             ON CONFLICT(phone) DO UPDATE SET ${field} = excluded.${field}, updated_at = CURRENT_TIMESTAMP`,
            [phone, intValue]
        );
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao atualizar preferência de conversa:', e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Mesma coisa em lote (seleção múltipla no chat: arquivar várias de uma vez).
// Uma gravação por bloco de 40 telefones em vez de uma requisição por conversa.
app.patch('/api/chat-settings', async (req, res) => {
    try {
        const { phones, field, value } = req.body || {};
        if (!CHAT_SETTINGS_FIELDS.includes(field)) return res.status(400).json({ error: 'Campo inválido.' });
        const lista = Array.from(new Set((Array.isArray(phones) ? phones : []).map(p => String(p || '').replace(/\D/g, '')).filter(Boolean))).slice(0, 500);
        if (!lista.length) return res.status(400).json({ error: 'Nenhuma conversa informada.' });
        const intValue = value ? 1 : 0;
        for (let i = 0; i < lista.length; i += 40) {
            const bloco = lista.slice(i, i + 40);
            await queryD1(
                `INSERT INTO crm_chat_settings (phone, ${field}) VALUES ${bloco.map(() => '(?, ?)').join(', ')}
                 ON CONFLICT(phone) DO UPDATE SET ${field} = excluded.${field}, updated_at = CURRENT_TIMESTAMP`,
                [].concat(...bloco.map(p => [p, intValue]))
            );
        }
        res.json({ success: true, total: lista.length });
    } catch (e) {
        console.error('Erro ao atualizar preferências em lote:', e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Gera as variantes possíveis de um número (com/sem DDI 55, com/sem o 9º dígito
// transicional) pra achar/apagar todas as mensagens de uma conversa, já que o
// mesmo contato pode ter sido salvo em formatos diferentes ao longo do tempo.
function buildPhoneVariants(phone) {
    const digits = phone.replace(/\D/g, '');
    const normalized = digits.startsWith('55') ? digits : '55' + digits;

    const phones = new Set([normalized, digits]);

    if (normalized.length === 13) {
        const local = normalized.slice(4);
        if (local.startsWith('9')) {
            const sem9 = normalized.slice(0, 4) + local.slice(1);
            phones.add(sem9);
            phones.add(sem9.replace(/^55/, ''));
        }
    }
    if (normalized.length === 12) {
        const local = normalized.slice(4);
        const com9 = normalized.slice(0, 4) + '9' + local;
        phones.add(com9);
        phones.add(com9.replace(/^55/, ''));
    }

    return Array.from(phones);
}

// 5. Histórico de Conversa de um Número
// ?limit=N pagina: devolve só as N mensagens mais recentes (ou anteriores a
// ?before=<timestamp>, pra "carregar mais antigas" ao rolar pra cima), em
// ordem cronológica igual sempre foi. Sem ?limit, mantém o comportamento
// antigo (conversa inteira) — só existe pra não quebrar nenhum outro uso
// que porventura exista dessa rota.
app.get('/api/whatsapp/chat/:phone', async (req, res) => {
    try {
        const phonesArr = buildPhoneVariants(req.params.phone);
        const placeholders = phonesArr.map(() => '?').join(', ');
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 0, 0), 200);
        const before = req.query.before ? String(req.query.before) : null;

        let sql = `
            SELECT m.*,
                   q.message as quoted_message,
                   q.direction as quoted_direction
            FROM wa_messages m
            LEFT JOIN wa_messages q ON m.quoted_id = q.id
            WHERE m.phone IN (${placeholders})
        `;
        const params = [...phonesArr];
        if (before) { sql += ' AND m.timestamp < ?'; params.push(before); }

        if (limit > 0) {
            sql += ' ORDER BY m.timestamp DESC, m.rowid DESC LIMIT ?';
            params.push(limit);
            const rows = await queryD1(sql, params);
            const data = (rows || []).slice().reverse(); // devolve cronológico, igual sempre foi
            // Página mais recente: junto vai o estado da IA ("recebeu"/"digitando").
            // Escrevendo vale 3 min e fila 15 min: se a função morreu no meio, some sozinho.
            let ia_estado = null;
            if (!before) {
                try {
                    const e = await queryD1(
                        `SELECT estado FROM ia_estado WHERE phone IN (${placeholders})
                           AND ((estado = 'escrevendo' AND desde >= datetime('now', '-3 minutes'))
                             OR (estado = 'na_fila' AND desde >= datetime('now', '-15 minutes')))
                         ORDER BY desde DESC LIMIT 1`, phonesArr);
                    ia_estado = e && e[0] ? e[0].estado : null;
                } catch (e) { /* tabela ainda não criada */ }
            }
            return res.json({ success: true, data, has_more: (rows || []).length === limit, ia_estado });
        }

        sql += ' ORDER BY m.timestamp ASC';
        const rows = await queryD1(sql, params);
        res.json({ success: true, data: rows });
    } catch(e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Apaga o histórico de mensagens de UMA conversa (todas as variantes do número).
app.delete('/api/whatsapp/chat/:phone', async (req, res) => {
    try {
        const phonesArr = buildPhoneVariants(req.params.phone);
        const placeholders = phonesArr.map(() => '?').join(', ');
        await queryD1(`DELETE FROM wa_messages WHERE phone IN (${placeholders})`, phonesArr);
        // Sem conversa, o aviso "pronto pra ser atendido" não tem o que mostrar.
        await queryD1(`UPDATE leads SET qualificado_em = NULL WHERE telefone IN (${placeholders})`, phonesArr);
        await waChatsCacheMarkDeleted(req.params.phone);
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao apagar conversa:', e);
        res.status(500).json({ error: 'Erro interno ao apagar conversa.' });
    }
});

// Apaga o histórico de VÁRIAS conversas de uma vez (seleção múltipla no front).
app.delete('/api/whatsapp/chats', async (req, res) => {
    try {
        const { phones } = req.body;
        if (!Array.isArray(phones) || phones.length === 0) {
            return res.status(400).json({ error: 'Informe ao menos um número (phones[]).' });
        }
        for (const phone of phones) {
            const variants = buildPhoneVariants(String(phone));
            const placeholders = variants.map(() => '?').join(', ');
            await queryD1(`DELETE FROM wa_messages WHERE phone IN (${placeholders})`, variants);
            await queryD1(`UPDATE leads SET qualificado_em = NULL WHERE telefone IN (${placeholders})`, variants);
            await waChatsCacheMarkDeleted(phone);
        }
        res.json({ success: true, deleted: phones.length });
    } catch (e) {
        console.error('Erro ao apagar conversas em lote:', e);
        res.status(500).json({ error: 'Erro interno ao apagar conversas.' });
    }
});

// 5.5 Perfil Comercial do WhatsApp (Obter da Meta)
app.get('/api/whatsapp/business-profile', async (req, res) => {
    const phone_id = process.env.META_WA_PHONE_ID;
    const token = process.env.META_WA_ACCESS_TOKEN;
    if (!phone_id || !token) {
        return res.status(500).json({ error: "Credenciais do WhatsApp não configuradas no servidor." });
    }
    try {
        const headers = { "Authorization": `Bearer ${token}` };
        const [response, respNumero] = await Promise.all([
            fetch(`https://graph.facebook.com/v20.0/${phone_id}/whatsapp_business_profile?fields=about,address,description,email,vertical,websites,profile_picture_url`, { headers }),
            fetch(`https://graph.facebook.com/v20.0/${phone_id}?fields=display_phone_number,verified_name,quality_rating,name_status`, { headers })
        ]);
        const result = await response.json();
        if (!response.ok) throw new Error(result.error?.message || "Erro ao buscar perfil da Meta");
        // Número, nome verificado e qualidade: se falhar, o resto do perfil ainda aparece.
        let numero = null;
        try { const n = await respNumero.json(); if (respNumero.ok) numero = n; } catch (e) { /* segue sem */ }
        res.status(200).json({ success: true, data: result.data ? result.data[0] : {}, numero });
    } catch(e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// 5.6 Perfil Comercial do WhatsApp (Salvar na Meta)
app.post('/api/whatsapp/business-profile', async (req, res) => {
    const phone_id = process.env.META_WA_PHONE_ID;
    const token = process.env.META_WA_ACCESS_TOKEN;
    if (!phone_id || !token) {
        return res.status(500).json({ error: "Credenciais do WhatsApp não configuradas no servidor." });
    }
    const { address, description, email, vertical, websites, about } = req.body;
    try {
        const response = await fetch(`https://graph.facebook.com/v20.0/${phone_id}/whatsapp_business_profile`, {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${token}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                messaging_product: "whatsapp",
                address: address || "",
                description: description || "",
                email: email || "",
                vertical: vertical || "OTHER",
                websites: Array.isArray(websites) ? websites : [],
                // Recado ("sobre"): a Meta aceita até 139 caracteres e não aceita vazio.
                ...(typeof about === 'string' && about.trim() ? { about: about.trim().slice(0, 139) } : {})
            })
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error?.message || "Erro ao salvar perfil na Meta");
        res.status(200).json({ success: true, data: result });
    } catch(e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ==========================================
// TEMPLATES DE MENSAGEM (Meta WhatsApp Business Management API)
// ==========================================
// O status de aprovação nunca é guardado localmente — sempre busca ao vivo na
// Meta, que é a única fonte de verdade real (evita o template aparecer
// "aprovado" aqui enquanto foi rejeitado/pausado do lado de lá).
app.get('/api/settings/pix', async (req, res) => {
    const cfg = await getPixConfig();
    res.json({ config: cfg ? { chave: cfg.chave, nome: cfg.nome, cidade: cfg.cidade, tipo: (normalizarChavePix(cfg.chave) || {}).tipo || null } : null });
});

app.put('/api/settings/pix', async (req, res) => {
    if (!brainIsAdmin(req)) return res.status(403).json({ error: 'Só o administrador pode alterar a chave Pix.' });
    const chave = String((req.body && req.body.chave) || '').trim();
    const nome = String((req.body && req.body.nome) || '').trim();
    const cidade = String((req.body && req.body.cidade) || '').trim();
    const k = normalizarChavePix(chave);
    if (!k) return res.status(400).json({ error: 'Chave Pix inválida. Use CNPJ, CPF, e-mail, telefone com DDD ou chave aleatória.' });
    if (!nome) return res.status(400).json({ error: 'Informe o nome do recebedor (como aparece no banco).' });
    if (!cidade) return res.status(400).json({ error: 'Informe a cidade do recebedor.' });
    try { gerarPixCopiaECola({ chave, nome, cidade, valor: 1 }); }
    catch (e) { return res.status(400).json({ error: e.message }); }
    const value = JSON.stringify({ chave: k.chave, nome, cidade, updated_by: (req.user && req.user.username) || null });
    await queryD1("INSERT INTO crm_settings (key, value) VALUES ('pix_config', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [value]);
    res.json({ success: true, config: { chave: k.chave, nome, cidade, tipo: k.tipo } });
});

app.post('/api/whatsapp/send-pix', async (req, res) => {
    const { to, valor, item } = req.body || {};
    const v = Number(String(valor).replace(',', '.'));
    if (!to) return res.status(400).json({ error: 'Número de destino é obrigatório.' });
    if (!Number.isFinite(v) || v <= 0) return res.status(400).json({ error: 'Informe um valor válido.' });
    try {
        const r = await sendWhatsappPixInternal(String(to), { valor: Math.round(v * 100) / 100, item }, (req.user && req.user.username) || null);
        res.json({ success: true, ...r });
    } catch (e) {
        console.error('Erro ao enviar Pix:', e.message);
        res.status(400).json({ error: e.message });
    }
});

// Enquete (botões ou lista) e Evento (cartão com "Adicionar à agenda"), do menu + do chat.
async function sendWhatsappInterativoInternal(to, pedido, historico, sentBy) {
    const phone_id = await waNumeroPara(to);
    const token = process.env.META_WA_ACCESS_TOKEN;
    if (!phone_id || !token) throw new Error('Credenciais do WhatsApp não configuradas no servidor.');
    const sendRes = await postMetaMessage(phone_id, token, pedido);
    const resultJson = sendRes.resultJson;
    if (!sendRes.ok) throw new Error(resultJson.error ? resultJson.error.message : 'Erro desconhecido na Meta API');
    const finalTo = (resultJson.contacts && resultJson.contacts[0] && resultJson.contacts[0].wa_id) || sendRes.usedTo || to;
    if (finalTo !== to) await migrateChatPhone(to, finalTo);
    const msg_id = resultJson.messages ? resultJson.messages[0].id : Date.now().toString();
    await queryD1(
        'INSERT INTO wa_messages (id, phone, direction, message, status, sent_by) VALUES (?, ?, ?, ?, ?, ?)',
        [msg_id, finalTo, 'out', historico, 'sent', sentBy]
    );
    await waApplyPendingStatus(msg_id);
    await waChatsCacheTouch(finalTo, historico, 'out');
    try {
        const v = phoneVariants(finalTo);
        await queryD1(`UPDATE leads SET last_msg_at = CURRENT_TIMESTAMP, last_msg_direction = 'out' WHERE telefone IN (${v.map(() => '?').join(', ')})`, v);
    } catch (e) {}
    return { id: msg_id, phone: finalTo };
}

app.post('/api/whatsapp/send-enquete', async (req, res) => {
    const { to, pergunta, opcoes } = req.body || {};
    if (!to) return res.status(400).json({ error: 'Número de destino é obrigatório.' });
    let pedido, historico;
    try {
        pedido = montarPedidoEnquete(String(to), { pergunta, opcoes });
        historico = textoEnqueteHistorico({ pergunta, opcoes });
    } catch (e) { return res.status(400).json({ error: e.message }); }
    try {
        const r = await sendWhatsappInterativoInternal(String(to), pedido, historico, (req.user && req.user.username) || null);
        res.json({ success: true, ...r });
    } catch (e) {
        console.error('Erro ao enviar enquete:', e.message);
        res.status(400).json({ error: e.message });
    }
});

app.post('/api/whatsapp/send-evento', async (req, res) => {
    const b = req.body || {};
    if (!b.to) return res.status(400).json({ error: 'Número de destino é obrigatório.' });
    let pedido, historico;
    try {
        pedido = montarPedidoEvento(String(b.to), b);
        historico = textoEventoHistorico(b);
    } catch (e) { return res.status(400).json({ error: e.message }); }
    try {
        const r = await sendWhatsappInterativoInternal(String(b.to), pedido, historico, (req.user && req.user.username) || null);
        res.json({ success: true, ...r });
    } catch (e) {
        console.error('Erro ao enviar evento:', e.message);
        res.status(400).json({ error: e.message });
    }
});

app.get('/api/whatsapp/templates', async (req, res) => {
    const wabaId = process.env.META_WABA_ID;
    const token = process.env.META_WA_ACCESS_TOKEN;
    if (!wabaId) {
        return res.status(500).json({ error: 'META_WABA_ID não configurado no servidor.' });
    }
    try {
        const response = await fetch(`https://graph.facebook.com/v20.0/${wabaId}/message_templates?fields=name,status,category,language,components&limit=100`, {
            headers: { "Authorization": `Bearer ${token}` }
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error?.message || "Erro ao buscar templates na Meta");
        res.status(200).json({ success: true, data: result.data || [] });
    } catch (e) {
        console.error('Erro ao listar templates:', e);
        res.status(500).json({ error: e.message || 'Erro interno do servidor.' });
    }
});

app.delete('/api/whatsapp/templates/:name', async (req, res) => {
    const wabaId = process.env.META_WABA_ID;
    const token = process.env.META_WA_ACCESS_TOKEN;
    if (!wabaId) {
        return res.status(500).json({ error: 'META_WABA_ID não configurado no servidor.' });
    }
    try {
        const response = await fetch(`https://graph.facebook.com/v20.0/${wabaId}/message_templates?name=${encodeURIComponent(req.params.name)}`, {
            method: 'DELETE',
            headers: { "Authorization": `Bearer ${token}` }
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error?.message || "Erro ao excluir template na Meta");
        res.status(200).json({ success: true });
    } catch (e) {
        console.error('Erro ao excluir template:', e);
        res.status(500).json({ error: e.message || 'Erro interno do servidor.' });
    }
});

// 6. Respostas Rápidas (Quick Replies)
app.get('/api/whatsapp/quick-replies', async (req, res) => {
    try {
        const rows = await queryD1('SELECT * FROM wa_quick_replies ORDER BY shortcut ASC');
        res.json({ success: true, data: rows });
    } catch(e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

app.post('/api/whatsapp/quick-replies', async (req, res) => {
    try {
        // A tabela real (D1) usa id/shortcut/title/content — não shortcut/text como esse
        // endpoint tentava gravar antes, o que sempre falhava com erro de coluna/NOT NULL.
        // original_shortcut identifica a linha ao editar (permite renomear o atalho).
        const { shortcut, title, text, original_shortcut } = req.body;
        if (!shortcut || !text) return res.status(400).json({ error: "shortcut e text são obrigatórios" });

        const lookupShortcut = original_shortcut || shortcut;
        const existing = await queryD1('SELECT id FROM wa_quick_replies WHERE shortcut = ?', [lookupShortcut]);
        if (existing && existing.length > 0) {
            await queryD1('UPDATE wa_quick_replies SET shortcut = ?, title = ?, content = ? WHERE id = ?', [shortcut, title || '', text, existing[0].id]);
        } else {
            const id = `qr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            await queryD1('INSERT INTO wa_quick_replies (id, shortcut, title, content) VALUES (?, ?, ?, ?)', [id, shortcut, title || '', text]);
        }
        res.json({ success: true });
    } catch(e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

app.delete('/api/whatsapp/quick-replies', async (req, res) => {
    try {
        const { shortcut } = req.query;
        if(!shortcut) return res.status(400).json({ error: "shortcut é obrigatório" });
        await queryD1('DELETE FROM wa_quick_replies WHERE shortcut = ?', [shortcut]);
        res.json({ success: true });
    } catch(e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// 7. Marcar como Lida
app.post('/api/whatsapp/mark-read', async (req, res) => {
    try {
        const { phone } = req.body;
        if(!phone) return res.status(400).json({ error: "phone é obrigatório" });

        const digits = String(phone).replace(/\D/g, '');
        const normalized = digits.startsWith('55') ? digits : '55' + digits;
        const phonesSet = new Set([normalized, digits]);
        if (normalized.length === 13) {
            const local = normalized.slice(4);
            if (local.startsWith('9')) {
                const sem9 = normalized.slice(0, 4) + local.slice(1);
                phonesSet.add(sem9);
                phonesSet.add(sem9.replace(/^55/, ''));
            }
        }
        if (normalized.length === 12) {
            const com9 = normalized.slice(0, 4) + '9' + normalized.slice(4);
            phonesSet.add(com9);
            phonesSet.add(com9.replace(/^55/, ''));
        }
        const phonesArr = Array.from(phonesSet);
        const placeholders = phonesArr.map(() => '?').join(', ');
        await queryD1(`UPDATE wa_messages SET status = 'read' WHERE phone IN (${placeholders}) AND direction = 'in'`, phonesArr);
        await waChatsCacheMarkRead(phonesArr);
        // Alguém abriu a conversa: a notificação agrupada "lead respondeu" já
        // cumpriu o papel — sai da lista de todo mundo.
        await queryD1(`DELETE FROM crm_notifications WHERE kind = 'reply' AND action_phone IN (${placeholders})`, phonesArr).catch(() => {});
        res.json({ success: true });
    } catch(e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Espelho da Rota Serverless para Listar Agenda (Local)
// Aba "Agendamentos": agenda do Amigo + quem marcou (ver agenda-historico.js).
app.get('/api/agendamentos/historico', async (req, res) => {
    const { de, ate } = req.query;
    if (!periodoValido(de, ate)) return res.status(400).json({ error: 'Período inválido.' });
    try {
        await iaAgendaTabelas();
        const token = await getAmigoToken();
        const [r, daNati, doCrm, combinados] = await Promise.all([
            fetch(`https://amigobot-api.amigoapp.com.br/attendances?start_date=${de}&end_date=${ate}&status=ALL`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(25000) }),
            queryD1('SELECT * FROM ia_agendamentos WHERE data >= ? AND data <= ?', [de, ate]),
            queryD1("SELECT attendance_id, agendado_por FROM agendamentos_financeiro WHERE attendance_id IS NOT NULL AND attendance_id != ''"),
            queryD1('SELECT * FROM ia_horarios_combinados WHERE data >= ? AND data <= ? AND data >= ?', [de, ate, new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })])
        ]);
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(`Amigo respondeu ${r.status}`);
        const atendimentos = Array.isArray(j.data) ? j.data : Array.isArray(j) ? j : [];
        res.json({ itens: montarHistorico({ atendimentos, daNati, doCrm, combinados }) });
    } catch (e) {
        console.error('agendamentos/historico:', e.message);
        res.status(502).json({ error: 'Não consegui ler a agenda do Amigo agora.' });
    }
});

app.get('/api/agenda', async (req, res) => {
    const AMIGO_API_TOKEN = await getAmigoToken(req.query.unidade_id);
    if (!AMIGO_API_TOKEN) return res.status(500).json({ error: 'Token não configurado' });

    // Pegar as datas da query ou usar a data de hoje como fallback
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); // fuso da clínica, não UTC
    const startDate = req.query.start_date || today;
    const endDate = req.query.end_date || startDate;

    const url = `https://amigobot-api.amigoapp.com.br/attendances?start_date=${startDate}&end_date=${endDate}&status=ALL`;
    const headers = { 'Authorization': `Bearer ${AMIGO_API_TOKEN}` };

    try {
        // Busca os agendamentos e, em paralelo, a lista de profissionais — assim a
        // grade já monta todas as colunas mesmo nos dias em que alguém não tem
        // nenhum agendamento (antes elas sumiam).
        const [response, docsRes] = await Promise.all([
            fetch(url, { method: 'GET', headers }),
            fetch('https://amigobot-api.amigoapp.com.br/doctors', { headers }).catch(() => null)
        ]);

        let realData = [];
        try { realData = await response.json(); } catch(e) {}

        if (!response.ok) {
            throw new Error(realData.message || 'Erro ao consultar Amigo App');
        }

        let doctors = [];
        try {
            const dj = docsRes && docsRes.ok ? await docsRes.json() : null;
            doctors = (dj && (dj.data || dj)) || [];
            if (!Array.isArray(doctors)) doctors = [];
            doctors = doctors.map(d => ({ id: d.id, name: d.name })).filter(d => d.id != null);
        } catch (e) {}

        res.status(200).json({ data: realData.data || realData, doctors });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Erro interno' });
    }
});

// ==========================================
// BANCO DE DADOS (CLOUDFLARE D1)
// ==========================================

async function queryD1(sql, params = []) {
    const { CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, CLOUDFLARE_D1_DATABASE_ID } = process.env;
    
    if (!CLOUDFLARE_ACCOUNT_ID || !CLOUDFLARE_API_TOKEN || !CLOUDFLARE_D1_DATABASE_ID) {
        throw new Error("Chaves da Cloudflare não configuradas no .env");
    }

    const url = `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/d1/database/${CLOUDFLARE_D1_DATABASE_ID}/query`;
    
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${CLOUDFLARE_API_TOKEN}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ sql, params })
    });

    const data = await response.json();
    if (!data.success) {
        throw new Error(data.errors?.[0]?.message || 'Erro na Cloudflare D1');
    }

    return data.result[0].results || [];
}

// Igual queryD1, mas devolve o objeto inteiro (results + meta.changes) em vez
// de só as linhas — usado onde precisa saber quantas linhas um UPDATE/INSERT
// realmente afetou (ex.: UPDATE ... WHERE flag = 0 como trava contra corrida).
async function queryD1Meta(sql, params = []) {
    const { CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, CLOUDFLARE_D1_DATABASE_ID } = process.env;
    if (!CLOUDFLARE_ACCOUNT_ID || !CLOUDFLARE_API_TOKEN || !CLOUDFLARE_D1_DATABASE_ID) {
        throw new Error("Chaves da Cloudflare não configuradas no .env");
    }
    const url = `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/d1/database/${CLOUDFLARE_D1_DATABASE_ID}/query`;
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${CLOUDFLARE_API_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sql, params })
    });
    const data = await response.json();
    if (!data.success) {
        throw new Error(data.errors?.[0]?.message || 'Erro na Cloudflare D1');
    }
    return data.result[0] || { results: [], meta: {} };
}

// Migration para garantir coluna quoted_id no D1
queryD1("ALTER TABLE wa_messages ADD COLUMN quoted_id TEXT").catch(() => {});
// Motivo da falha de entrega (preenchido pelo webhook de status da Meta)
queryD1("ALTER TABLE wa_messages ADD COLUMN error_detail TEXT").catch(() => {});
// Quem enviou a mensagem de saída: username do atendente, 'ia' pra resposta automática, NULL pra legado
queryD1("ALTER TABLE wa_messages ADD COLUMN sent_by TEXT").catch(() => {});
// Avisos de status da Meta que chegaram antes da mensagem ser gravada (ver waApplyStatus).
queryD1(`CREATE TABLE IF NOT EXISTS wa_status_pending (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    error_detail TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});

// ==========================================
// STATUS DAS MENSAGENS ENVIADAS (✓ / ✓✓ / ✓✓ verde)
// ==========================================
// A Meta manda "sent", "delivered" e "read" em webhooks separados, sem garantia
// de ordem, e o "delivered" de quem está com a conversa aberta pode chegar antes
// do INSERT da própria mensagem terminar. Antes, o webhook gravava o último aviso
// que chegava: um "sent" atrasado rebaixava uma mensagem lida para um tique só, e
// um aviso adiantado batia em zero linhas e se perdia — a mensagem ficava em
// "enviada" pra sempre, mesmo o paciente tendo lido.
// Agora o status só avança (sent < delivered < failed < read) e o aviso que chega
// antes da mensagem existir fica em wa_status_pending até o INSERT aplicá-lo.
const WA_STATUS_RANK = { sent: 1, delivered: 2, failed: 3, read: 4 };
function waStatusRankSql(col) {
    return `(CASE ${col} WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'failed' THEN 3 WHEN 'read' THEN 4 ELSE 0 END)`;
}

// Aplica um aviso de status do webhook. Devolve 'updated', 'kept' (a mensagem já
// tinha um status igual ou mais avançado) ou 'pending' (a mensagem ainda não foi gravada).
async function waApplyStatus(id, status, errorDetail = null) {
    const rank = WA_STATUS_RANK[status] || 0;
    const upd = await queryD1Meta(
        `UPDATE wa_messages SET status = ?, error_detail = COALESCE(?, error_detail) WHERE id = ? AND ${waStatusRankSql('status')} < ?`,
        [status, errorDetail, id, rank]
    );
    if (upd && upd.meta && upd.meta.changes) return 'updated';

    const exists = await queryD1('SELECT 1 FROM wa_messages WHERE id = ?', [id]);
    if (exists && exists[0]) return 'kept';

    await queryD1(
        `INSERT INTO wa_status_pending (id, status, error_detail) VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, error_detail = COALESCE(excluded.error_detail, wa_status_pending.error_detail)
         WHERE ${waStatusRankSql('excluded.status')} > ${waStatusRankSql('wa_status_pending.status')}`,
        [id, status, errorDetail]
    );
    // O INSERT da mensagem pode ter terminado entre a checagem acima e a gravação
    // do pendente — nesse caso ninguém mais leria o pendente, então aplica aqui.
    await waApplyPendingStatus(id);
    // Pendentes de mensagens que nunca foram gravadas (enviadas por fora do CRM) não servem pra nada.
    queryD1("DELETE FROM wa_status_pending WHERE created_at < datetime('now', '-2 days')").catch(() => {});
    return 'pending';
}

// Chamado logo depois de gravar uma mensagem de saída: aplica um aviso de status
// que tenha chegado antes do INSERT. Nunca lança — não pode derrubar um envio que já foi.
async function waApplyPendingStatus(id) {
    try {
        const p = await queryD1('SELECT status, error_detail FROM wa_status_pending WHERE id = ?', [id]);
        if (!p || !p[0]) return;
        const upd = await queryD1Meta(
            `UPDATE wa_messages SET status = ?, error_detail = COALESCE(?, error_detail) WHERE id = ? AND ${waStatusRankSql('status')} < ?`,
            [p[0].status, p[0].error_detail, id, WA_STATUS_RANK[p[0].status] || 0]
        );
        let gravada = !!(upd && upd.meta && upd.meta.changes);
        if (!gravada) {
            const exists = await queryD1('SELECT 1 FROM wa_messages WHERE id = ?', [id]);
            gravada = !!(exists && exists[0]);
        }
        // Só apaga o pendente quando a mensagem já existe; senão o INSERT ainda vai precisar dele.
        if (gravada) await queryD1('DELETE FROM wa_status_pending WHERE id = ?', [id]);
    } catch (e) { console.error('Status pendente da mensagem não aplicado:', e.message); }
}
// Migration para suportar troca obrigatória de senha no primeiro acesso
queryD1("ALTER TABLE crm_users ADD COLUMN must_change_password INTEGER DEFAULT 0").catch(() => {});
// Personalização de perfil do atendente
queryD1("ALTER TABLE crm_users ADD COLUMN display_name TEXT").catch(() => {});
queryD1("ALTER TABLE crm_users ADD COLUMN avatar_url TEXT").catch(() => {});
// Presença online (bolinha verde/vermelha + "visto por último")
queryD1("ALTER TABLE crm_users ADD COLUMN last_seen_at DATETIME").catch(() => {});
// Foto do profissional nas notificações de presença (ex.: "fulano entrou no sistema")
queryD1("ALTER TABLE crm_notifications ADD COLUMN avatar_url TEXT").catch(() => {});
// Quem disparou a notificação (ex.: login) — usado pra não notificar a própria
// pessoa de uma ação que ela mesma fez (ex.: "você entrou no sistema").
queryD1("ALTER TABLE crm_notifications ADD COLUMN actor_username TEXT").catch(() => {});
// Telefone do lead pra clicar na notificação e abrir a conversa (handoff da IA).
queryD1("ALTER TABLE crm_notifications ADD COLUMN action_phone TEXT").catch(() => {});
queryD1("ALTER TABLE crm_chat_settings ADD COLUMN is_blocked INTEGER DEFAULT 0").catch(() => {});

// Presença em conversa: quem está com a conversa de um lead ABERTA agora (só
// visual — mostra o avatar do atendente no card do chat). Independente da trava
// de atendimento (owner_id): aqui pode ter mais de uma pessoa e não reatribui
// o lead. Uma linha por (lead, atendente); some sozinha quando o ping vence.
queryD1(`CREATE TABLE IF NOT EXISTS crm_chat_presence (
    lead_id TEXT NOT NULL,
    username TEXT NOT NULL,
    entered_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    last_ping_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (lead_id, username)
)`).catch(() => {});

// Fluxo de atendimento (nodes): definição do grafo + estado de execução por lead.
queryD1(`CREATE TABLE IF NOT EXISTS crm_flows (
    id TEXT PRIMARY KEY,
    nome TEXT,
    ativo INTEGER DEFAULT 0,
    prioridade INTEGER DEFAULT 0,
    graph_json TEXT,
    version INTEGER DEFAULT 1,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});
queryD1(`CREATE TABLE IF NOT EXISTS crm_flow_runs (
    id TEXT PRIMARY KEY,
    flow_id TEXT,
    flow_version INTEGER,
    lead_id TEXT,
    phone TEXT,
    status TEXT,
    current_node_id TEXT,
    context_json TEXT,
    next_wake_at DATETIME,
    steps_done INTEGER DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});

// Follow-up automático: cadência global fica em crm_settings ('followup_config');
// aqui só o estado de execução por lead. last_msg_* aceleram o "quem está aguardando".
queryD1(`CREATE TABLE IF NOT EXISTS crm_followup_runs (
    id TEXT PRIMARY KEY,
    lead_id TEXT,
    phone TEXT,
    origem TEXT,
    step_idx INTEGER DEFAULT 0,
    status TEXT,
    anchor_out_ts DATETIME,
    last_inbound_ts DATETIME,
    next_send_at DATETIME,
    attempts INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});
queryD1("ALTER TABLE leads ADD COLUMN last_msg_at DATETIME").catch(() => {});
queryD1("ALTER TABLE leads ADD COLUMN last_msg_direction TEXT").catch(() => {});

// Trava contra reentrega de webhook processando a mesma mensagem duas vezes —
// ver uso em handleWhatsappAiAutoReply mais abaixo.
queryD1(`CREATE TABLE IF NOT EXISTS ai_reply_claims (
    wamid TEXT PRIMARY KEY,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});

// Mensagem que o atendente deixou pronta no envio de um template, pra sair
// sozinha quando o lead tocar no botão — ver handleTemplateButtonClick.
queryD1(`CREATE TABLE IF NOT EXISTS wa_template_click_replies (
    template_msg_id TEXT PRIMARY KEY,
    phone TEXT,
    text TEXT NOT NULL,
    created_by TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    sent_at DATETIME
)`).catch(() => {});

// Web Push: inscrições de notificação nativa (Windows/Android) por dispositivo
// logado. Uma linha por par (usuário, navegador/dispositivo) — a mesma pessoa
// pode ter várias (celular + PC).
// Histórico estruturado do lead (quem iniciou/finalizou atendimento, abriu
// orçamento, mudou de etapa, recontatou, etc.) — separado de "notas", que
// continua sendo só o texto livre que o atendente digita de propósito.
queryD1(`CREATE TABLE IF NOT EXISTS crm_lead_events (
    id TEXT PRIMARY KEY,
    lead_id TEXT NOT NULL,
    tipo TEXT NOT NULL,
    actor TEXT,
    detalhe TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});
queryD1("CREATE INDEX IF NOT EXISTS idx_lead_events_lead ON crm_lead_events(lead_id, created_at)").catch(() => {});

// Registra um evento no histórico do lead. Nunca lança — histórico é
// observabilidade, não pode derrubar a ação principal que o gerou.
// Paciente pediu pra parar de receber mensagens automáticas: marca o opt-out
// (que o follow-up e os disparos já respeitam) e encerra o follow-up em curso.
async function aplicarOptOutFollowup(leadId, phone, texto) {
    const v = phoneVariants(phone);
    const ph = v.map(() => '?').join(', ');
    await queryD1('UPDATE leads SET campaign_opt_out = 1 WHERE id = ?', [leadId]);
    await queryD1(
        `UPDATE crm_followup_runs SET status = 'opt_out', updated_at = CURRENT_TIMESTAMP WHERE status IN ('agendado','enviando') AND phone IN (${ph})`, v);
    logLeadEvent(leadId, 'opt_out_followup', 'paciente', String(texto || '').slice(0, 120));
}

async function aplicarPedidoExclusao(leadId, phone, texto) {
    // IA desligada e fora de follow-up/campanhas: a conversa fica com a equipe.
    await queryD1('UPDATE leads SET ai_enabled = 0, campaign_opt_out = 1 WHERE id = ?', [leadId]);
    const v = phoneVariants(phone);
    await queryD1(
        `UPDATE crm_followup_runs SET status = 'opt_out', updated_at = CURRENT_TIMESTAMP WHERE status IN ('agendado','enviando') AND phone IN (${v.map(() => '?').join(', ')})`, v).catch(() => {});
    const quando = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const prazo = new Date(Date.now() + 15 * 864e5).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const rows = await queryD1('SELECT nome, notas FROM leads WHERE id = ?', [leadId]);
    const notaAtual = rows?.[0]?.notas || '';
    await queryD1('UPDATE leads SET notas = ? WHERE id = ?',
        [`${notaAtual}${notaAtual ? '\n' : ''}🗑️ Pediu exclusão dos dados (LGPD) em ${quando} — concluir até ${prazo} e avisar o paciente.`, leadId]);
    logLeadEvent(leadId, 'pedido_exclusao_dados', 'paciente', String(texto || '').slice(0, 120));

    try { await sendWhatsappTextInternal(phone, RESPOSTA_PEDIDO_EXCLUSAO, 'sistema'); }
    catch (e) { console.error('confirmação do pedido de exclusão não saiu:', e.message); }

    const nomeBruto = (rows?.[0]?.nome || '').replace(' [MKT]', '').trim();
    const nome = (nomeBruto && !LEAD_NOME_PLACEHOLDER_RE.test(nomeBruto)) ? nomeBruto : phone;
    const msg = `🗑️ ${nome} pediu a exclusão dos dados (LGPD) — concluir até ${prazo}`;
    const id = `exclusao-${leadId}-${Date.now()}`;
    try {
        await queryD1('INSERT INTO crm_notifications (id, message, created_at, action_phone) VALUES (?, ?, CURRENT_TIMESTAMP, ?)', [id, msg, phone]);
    } catch (e) {
        await queryD1('INSERT INTO crm_notifications (id, message, created_at) VALUES (?, ?, CURRENT_TIMESTAMP)', [id, msg]).catch(() => {});
    }
    await sendPushToAll('Pedido de exclusão de dados', msg, { phone }).catch(() => {});
}

async function logLeadEvent(leadId, tipo, actor, detalhe) {
    try {
        const id = 'ev-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        await queryD1(
            'INSERT INTO crm_lead_events (id, lead_id, tipo, actor, detalhe) VALUES (?, ?, ?, ?, ?)',
            [id, leadId, tipo, actor || null, detalhe || null]
        );
    } catch (e) {
        console.error('logLeadEvent falhou:', e.message);
    }
}

queryD1(`CREATE TABLE IF NOT EXISTS crm_push_subscriptions (
    id TEXT PRIMARY KEY,
    username TEXT,
    endpoint TEXT UNIQUE,
    p256dh TEXT,
    auth TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});

const VAPID_PUBLIC = (process.env.VAPID_PUBLIC_KEY || '').trim();
const VAPID_PRIVATE = (process.env.VAPID_PRIVATE_KEY || '').trim();
const VAPID_SUBJECT = (process.env.VAPID_SUBJECT || 'mailto:contato@example.com').trim();
const pushEnabled = !!(VAPID_PUBLIC && VAPID_PRIVATE);
if (pushEnabled) {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
} else {
    console.warn('[push] VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY não configuradas — Web Push desligado.');
}

// Manda uma notificação nativa (Windows/Android/etc.) pra TODOS os
// dispositivos inscritos — ou só pros de `usernames`, se passado (cai pra
// todos se nenhum deles tiver aparelho inscrito, pra não perder o aviso).
// Nunca lança — falha em silêncio (a notificação dentro do app, via
// crm_notifications, já cobre o essencial). Inscrições mortas (endpoint
// expirado/revogado) são removidas automaticamente.
async function sendPushToAll(title, body, extra = {}, usernames = null) {
    if (!pushEnabled) return;
    try {
        let subs = await queryD1('SELECT id, username, endpoint, p256dh, auth FROM crm_push_subscriptions');
        if (!subs || !subs.length) return;
        if (Array.isArray(usernames) && usernames.length) {
            const alvo = subs.filter(s => usernames.includes(s.username));
            if (alvo.length) subs = alvo;
        }
        const payload = JSON.stringify({ title, body, ...extra });
        await Promise.all(subs.map(async (s) => {
            try {
                await webpush.sendNotification(
                    { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
                    payload
                );
            } catch (e) {
                // 404/410 = inscrição morta (usuário desinstalou/limpou dados) — remove.
                if (e.statusCode === 404 || e.statusCode === 410) {
                    queryD1('DELETE FROM crm_push_subscriptions WHERE id = ?', [s.id]).catch(() => {});
                } else {
                    console.error('[push] falha ao enviar:', e.message);
                }
            }
        }));
    } catch (e) {
        console.error('[push] sendPushToAll falhou:', e.message);
    }
}

// Teste de aviso pros aparelhos de quem está logado (botão "Avisos neste
// aparelho"). Diferente do sendPushToAll, devolve o diagnóstico: servidor sem
// chaves VAPID, nenhum aparelho inscrito, ou o erro que o serviço de push deu.
app.post('/api/push/test', async (req, res) => {
    if (!pushEnabled) return res.json({ ok: false, motivo: 'sem_vapid' });
    try {
        const username = (req.user && req.user.username) || null;
        const subs = await queryD1('SELECT id, endpoint, p256dh, auth FROM crm_push_subscriptions WHERE username = ?', [username]);
        if (!subs || !subs.length) return res.json({ ok: false, motivo: 'sem_aparelho' });
        const payload = JSON.stringify({ title: '🔔 Teste de aviso', body: 'Se você está vendo isto, os avisos deste aparelho funcionam.' });
        let enviados = 0;
        const falhas = [];
        await Promise.all(subs.map(async (s) => {
            try {
                await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
                enviados++;
            } catch (e) {
                if (e.statusCode === 404 || e.statusCode === 410) {
                    await queryD1('DELETE FROM crm_push_subscriptions WHERE id = ?', [s.id]).catch(() => {});
                }
                falhas.push(`${e.statusCode || '?'} ${String(e.body || e.message || '').slice(0, 120)}`);
            }
        }));
        res.json({ ok: enviados > 0, enviados, aparelhos: subs.length, falhas });
    } catch (e) {
        console.error('push/test:', e.message);
        res.status(500).json({ ok: false, motivo: 'erro', erro: e.message });
    }
});

// Texto da mensagem do lead pra notificação: mídia vira "📷 Foto", "🎧 Áudio"
// etc. (com a legenda, se tiver) em vez do caminho interno do arquivo.
function pushPreviewText(texto) {
    const raw = String(texto || '');
    const media = raw.match(/\/api\/whatsapp\/media\/\d+\.(\w+)/);
    if (media) {
        const ext = media[1].toLowerCase();
        const tipo = ['jpg', 'jpeg', 'png', 'webp'].includes(ext) ? '📷 Foto'
            : ['ogg', 'oga', 'opus', 'mp3', 'm4a', 'amr'].includes(ext) ? '🎧 Áudio'
            : ['mp4', '3gp'].includes(ext) ? '🎥 Vídeo' : '📎 Arquivo';
        const cap = (raw.match(/\[CAPTION:(.*?)\]/s) || [])[1];
        return cap ? `${tipo}: ${cap.trim().slice(0, 140)}` : tipo;
    }
    return raw.replace(/\s+/g, ' ').trim().slice(0, 160);
}

app.get('/api/push/vapid-public-key', (req, res) => res.json({ publicKey: VAPID_PUBLIC || null }));

app.post('/api/push/subscribe', async (req, res) => {
    try {
        const sub = req.body?.subscription;
        if (!sub || !sub.endpoint || !sub.keys) return res.status(400).json({ error: 'Inscrição inválida.' });
        // Hash do endpoint inteiro. Antes eram os 40 primeiros caracteres em
        // base64 — todo endpoint do Chrome começa com o mesmo
        // "https://fcm.googleapis.com/fcm/send/", então todo aparelho Chrome
        // ganhava o MESMO id, só o primeiro se inscrevia e os outros davam 500
        // (chave duplicada) sem ninguém perceber.
        const id = 'push-' + crypto.createHash('sha256').update(sub.endpoint).digest('hex').slice(0, 32);
        await queryD1(
            `INSERT INTO crm_push_subscriptions (id, username, endpoint, p256dh, auth) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(endpoint) DO UPDATE SET username = excluded.username, p256dh = excluded.p256dh, auth = excluded.auth`,
            [id, (req.user && req.user.username) || null, sub.endpoint, sub.keys.p256dh, sub.keys.auth]
        );
        res.json({ success: true });
    } catch (e) {
        console.error('push/subscribe:', e.message);
        res.status(500).json({ error: 'Erro interno.' });
    }
});

app.post('/api/push/unsubscribe', async (req, res) => {
    try {
        const endpoint = req.body?.endpoint;
        if (endpoint) await queryD1('DELETE FROM crm_push_subscriptions WHERE endpoint = ?', [endpoint]);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: 'Erro interno.' }); }
});

// Considera "online" quem mandou heartbeat nos últimos 90s
const ONLINE_THRESHOLD_MS = 90 * 1000;
// Tabela de aniversariantes — substitui o CSV em disco (que guardava CPF e dado
// financeiro sem necessidade; só nome/data de nascimento/celular são usados).
queryD1("CREATE TABLE IF NOT EXISTS aniversariantes (id_amigo TEXT PRIMARY KEY, nome TEXT, data_nasc TEXT, celular TEXT)").catch(() => {});

// Rastreamento de origem de leads (UTMs para online, QR/link com frase-gatilho para mídia física)
queryD1(`CREATE TABLE IF NOT EXISTS crm_campaigns (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL,
    canal TEXT NOT NULL,
    trigger_text TEXT,
    destino_url TEXT,
    utm_source TEXT,
    utm_medium TEXT,
    utm_campaign TEXT,
    link TEXT NOT NULL,
    status TEXT DEFAULT 'ativa',
    created_by TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});
queryD1("ALTER TABLE crm_campaigns ADD COLUMN valor_investido REAL DEFAULT 0").catch(() => {});
queryD1("ALTER TABLE crm_campaigns ADD COLUMN slug TEXT").catch(() => {});
// Contabiliza scans/cliques do link curto de cada campanha (visibilidade de mídia
// física antes de virar conversa — hoje só sabíamos quando alguém mandava mensagem).
queryD1(`CREATE TABLE IF NOT EXISTS crm_campaign_clicks (
    id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL,
    clicked_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});

// Públicos salvos: recortes de leads (por responsável, origem e período de
// entrada) definidos no Kanban e reaproveitados no disparo de campanhas. Essa
// tabela só existia dentro da rota manual /api/init-db — como ninguém a
// chamou depois que a tabela foi adicionada ao código, ela nunca chegou a ser
// criada em produção, e todo GET /api/audiences batia em "no such table".
// Auto-criar aqui garante que ela exista sem depender de um passo manual.
queryD1(`CREATE TABLE IF NOT EXISTS lead_audiences (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    owner_id TEXT,
    origem TEXT,
    date_start TEXT,
    date_end TEXT,
    has_schedule INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});

// ==========================================
// ÍNDICES — sem eles, as rotas de polling (notificações a cada 60s, lista de
// chats, kanban) faziam full table scan a cada chamada e torravam a cota diária
// de rows_read do D1 (plano free = 5M/dia). Cada CREATE INDEX varre a tabela uma
// vez na primeira execução; depois é só manutenção incremental.
// crm_notifications: ORDER BY created_at DESC LIMIT 50 -> scan reverso do índice.
queryD1("CREATE INDEX IF NOT EXISTS idx_notif_created ON crm_notifications(created_at)").catch(() => {});
// wa_messages: GROUP BY phone + MAX(timestamp) da lista de conversas.
queryD1("CREATE INDEX IF NOT EXISTS idx_wa_msg_phone_ts ON wa_messages(phone, timestamp)").catch(() => {});
// wa_messages: UPDATE ... SET status='read' WHERE phone IN (...) AND direction='in'
// e a contagem de não lidas.
queryD1("CREATE INDEX IF NOT EXISTS idx_wa_msg_phone_status ON wa_messages(phone, direction, status)").catch(() => {});
// wa_messages: MAX(timestamp) WHERE phone = ? AND direction = 'in' — usada pelo
// last_inbound_at da lista de conversas (selo da janela de 24h) e por todo
// código que já perguntava "quando foi a última mensagem QUE ELE mandou".
queryD1("CREATE INDEX IF NOT EXISTS idx_wa_msg_phone_dir_ts ON wa_messages(phone, direction, timestamp)").catch(() => {});
// leads: SELECT * FROM leads ORDER BY created_at ASC (lista do kanban).
queryD1("CREATE INDEX IF NOT EXISTS idx_leads_created ON leads(created_at)").catch(() => {});
queryD1("CREATE INDEX IF NOT EXISTS idx_leads_owner_created ON leads(owner_id, created_at)").catch(() => {});
// crm_chat_presence: limpeza por last_ping_at vencido.
queryD1("CREATE INDEX IF NOT EXISTS idx_presence_ping ON crm_chat_presence(last_ping_at)").catch(() => {});
// leads: peneira de candidatos do detector de oportunidades ("lead mandou a
// última e está esperando"): WHERE last_msg_direction='in' AND last_msg_at BETWEEN ...
queryD1("CREATE INDEX IF NOT EXISTS idx_leads_lastmsg ON leads(last_msg_direction, last_msg_at)").catch(() => {});
// crm_followup_runs: SELECT ... WHERE lead_id = ? (checagens do followupTick e
// da ficha do lead) — sem isso lia ~42 linhas pra devolver 1.
queryD1("CREATE INDEX IF NOT EXISTS idx_followup_lead ON crm_followup_runs(lead_id, status)").catch(() => {});

// ==========================================
// DINHEIRO — sempre inteiro em centavos internamente
// ==========================================
// Aceita "R$ 1.234,56", "1.234,56", "1234.56", "1234", número ou vazio.
function brlToCents(input) {
    if (input === null || input === undefined) return null;
    if (typeof input === 'number') return isFinite(input) ? Math.round(input * 100) : null;
    let s = String(input).trim().replace(/R\$|\s| /gi, '');
    if (!s || s === '-') return null;
    if (s.includes(',')) {
        // formato pt-BR: ponto é separador de milhar, vírgula é decimal
        s = s.replace(/\./g, '').replace(',', '.');
    }
    const n = parseFloat(s);
    return isFinite(n) ? Math.round(n * 100) : null;
}

function centsToBRL(cents) {
    return ((Number(cents) || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function todayISO() {
    return new Date().toISOString().split('T')[0];
}

// ==========================================
// FINANCEIRO — Recebimentos (ledger) e Contas a Receber
// ==========================================
// Cada linha é UM lançamento de recebimento (ou estorno). Substitui o campo
// único e mutável leads.valor_recebido: aqui cabem pagamento parcial, várias
// parcelas e estorno — cada um com data, forma e quem registrou. Valores SEMPRE
// em centavos (inteiro), pra soma nunca acumular erro de float.
queryD1(`CREATE TABLE IF NOT EXISTS crm_pagamentos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id TEXT,
    attendance_id TEXT,
    descricao TEXT,
    paciente TEXT,
    valor_centavos INTEGER NOT NULL,
    tipo TEXT NOT NULL DEFAULT 'recebimento',
    forma_pagamento TEXT,
    status TEXT NOT NULL DEFAULT 'pendente',
    vencimento TEXT,
    pago_em TEXT,
    parcela INTEGER DEFAULT 1,
    parcelas_total INTEGER DEFAULT 1,
    estorno_de INTEGER,
    criado_por TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});

// Migração: os valores de agendamentos_financeiro passam a ter espelho em
// centavos. As colunas TEXT antigas continuam (D1/SQLite não troca tipo de
// coluna); o código novo lê/escreve as *_centavos. Backfill idempotente abaixo.
queryD1("ALTER TABLE agendamentos_financeiro ADD COLUMN valor_primario_centavos INTEGER").catch(() => {});
queryD1("ALTER TABLE agendamentos_financeiro ADD COLUMN valor_secundario_centavos INTEGER").catch(() => {});

async function backfillAgendamentosCentavos() {
    try {
        const rows = await queryD1(
            "SELECT id, valor_primario, valor_secundario FROM agendamentos_financeiro WHERE valor_primario_centavos IS NULL OR valor_secundario_centavos IS NULL"
        );
        for (const r of rows) {
            await queryD1(
                "UPDATE agendamentos_financeiro SET valor_primario_centavos = ?, valor_secundario_centavos = ? WHERE id = ?",
                [brlToCents(r.valor_primario), brlToCents(r.valor_secundario), r.id]
            );
        }
        if (rows.length) console.log(`[financeiro] backfill de centavos: ${rows.length} agendamento(s) migrado(s).`);
    } catch (e) {
        console.warn('[financeiro] backfill de centavos falhou (repete no próximo boot):', e.message);
    }
}
backfillAgendamentosCentavos();

// Espelha o valor do card do Kanban em crm_pagamentos, pra esse dinheiro aparecer
// na tela Financeiro. Usa a soma do orçamento; sem orçamento, o valor_recebido.
// As linhas-espelho são marcadas com criado_por='kanban' + origem_sync='kanban'
// + lead_id, uma por parcela (parcela 1..N, N lido do orçamento).
// Idempotente: cria, atualiza valor/vencimento/status, ou remove se o card zerar.
const COLUNAS_COM_VALOR = ['col-orcado', 'col-negociando', 'col-agendado', 'col-ganho'];

// Trilha de auditoria: registra por que um espelho mudou. Só grava quando
// houve mudança de verdade (não em no-op). Ring trimado no backfill.
async function logSyncPag(leadId, gatilho, antes, depois) {
    try {
        await queryD1('INSERT INTO crm_sync_log (lead_id, gatilho, antes, depois) VALUES (?, ?, ?, ?)',
            [String(leadId), gatilho || 'auto', String(antes).slice(0, 400), String(depois).slice(0, 400)]);
    } catch (e) { /* trilha é best-effort */ }
}

function _pagDescricaoOrc(orcArr, fallbackNome) {
    const nomes = (orcArr || []).map(i => i && i.procedimento).filter(Boolean);
    if (!nomes.length) return 'Kanban: ' + (fallbackNome || 'venda');
    if (nomes.length === 1) return 'Kanban: ' + nomes[0];
    return 'Kanban: ' + nomes[0] + ' + ' + nomes[1] + (nomes.length > 2 ? ` (+${nomes.length - 2})` : '');
}

// Nº de parcelas lido dos campos de texto livre do orçamento (condicoes /
// formaPagamento / valor): "10x", "em 12 vezes", "6 parcelas". Sem indicação -> 1.
// Teto de 48 pra um erro de digitação não gerar um carnê gigante.
function _parcelasOrc(orcArr) {
    let n = 1;
    for (const it of orcArr || []) {
        const txt = [it && it.condicoes, it && it.formaPagamento, it && it.valor]
            .filter(Boolean).join(' ').toLowerCase();
        const m = txt.match(/(\d{1,2})\s*(?:x\b|vezes|parcelas?|parc\b)/);
        if (m) n = Math.max(n, parseInt(m[1], 10) || 1);
    }
    return Math.max(1, Math.min(48, n));
}

// Texto de forma de pagamento do orçamento -> enum de crm_pagamentos (best-effort).
function _formaOrcParaEnum(orcArr) {
    const txt = (orcArr || [])
        .map(i => [i && i.formaPagamento, i && i.condicoes].filter(Boolean).join(' '))
        .join(' ').toLowerCase();
    if (!txt.trim()) return null;
    if (/pix/.test(txt)) return 'pix';
    if (/boleto|carn[êe]/.test(txt)) return 'boleto';
    if (/d[ée]bito/.test(txt)) return 'cartao_debito';
    if (/cr[ée]dito|cart[ãa]o/.test(txt)) return 'cartao_credito';
    if (/transfer|ted\b|doc\b/.test(txt)) return 'transferencia';
    if (/dinheiro|esp[ée]cie|[àa]\s*vista/.test(txt)) return 'dinheiro';
    return null;
}

// Espelha o estado financeiro do card do Kanban em crm_pagamentos.
// Idempotente. Cobre criação, atualização de valor, parcelamento lido do
// orçamento ("Nx"), transição pendente<->pago nos dois sentidos, e remoção.
// Cada parcela é uma linha (origem_sync='kanban', parcela 1..N). Nunca lança —
// no pior caso o espelho fica desatualizado e a fila de retry reprocessa.
async function syncLeadPagamento(leadId, gatilho = 'auto') {
    try {
        // SELECT * de propósito: tolera colunas novas ainda não migradas
        // (janela de cold start) sem derrubar o sync inteiro.
        const rows = await queryD1('SELECT * FROM leads WHERE id = ?', [leadId]);
        if (!rows.length) return;
        const lead = rows[0];

        const orcArr = parseOrcamentoArray(lead.orcamento);
        const recCents = brlToCents(lead.valor_recebido) || 0;
        const orcCents = orcArr.reduce((s, it) => s + (brlToCents(it.valor) || 0), 0);
        // Total do cronograma: soma do orçamento manda; sem orçamento, o valor recebido.
        let cents = orcCents > 0 ? orcCents : recCents;
        const temValor = recCents > 0 || orcCents > 0;
        // Fora de coluna com valor e sem valor recebido -> não espelha.
        if (!recCents && !COLUNAS_COM_VALOR.includes(lead.column_id)) cents = 0;

        // Guarda contra erro de parsing (real x centavos): > R$ 1M num único lead
        // quase sempre é bug. Não escreve, registra.
        if (cents > 100000000) {
            console.warn(`[financeiro] valor suspeito no lead ${leadId}: ${cents} centavos — sync abortado`);
            await logSyncPag(leadId, gatilho, `${cents} centavos`, 'abortado:suspeito');
            return;
        }

        const mirrors = await queryD1(
            "SELECT * FROM crm_pagamentos WHERE lead_id = ? AND tipo = 'recebimento' AND origem_sync IN ('kanban','kanban-detached') ORDER BY parcela ASC, id ASC",
            [leadId]
        );
        // Financeiro assumiu o controle desse plano (reparcelou à mão): o card
        // não cria, não atualiza e não apaga nada.
        if (mirrors.some(m => m.origem_sync === 'kanban-detached')) return;

        // Indexa as linhas geridas por nº de parcela; dedup de corrida mantém a
        // mais nova (linha 'cancelado' = estorno manual, sempre preservada).
        const porParcela = new Map();
        for (const m of mirrors) {
            const k = Number(m.parcela) || 1;
            const prev = porParcela.get(k);
            if (!prev) { porParcela.set(k, m); continue; }
            const keep = prev.status === 'cancelado' ? prev
                : m.status === 'cancelado' ? m
                : (Number(m.id) > Number(prev.id) ? m : prev);
            const drop = keep === m ? prev : m;
            if (drop.status !== 'cancelado') await queryD1('DELETE FROM crm_pagamentos WHERE id = ?', [drop.id]);
            porParcela.set(k, keep);
        }

        if (!cents || cents <= 0) {
            let removidas = 0;
            for (const [, row] of porParcela) {
                if (row.status !== 'cancelado') { await queryD1('DELETE FROM crm_pagamentos WHERE id = ?', [row.id]); removidas++; }
            }
            if (removidas) await logSyncPag(leadId, gatilho, `${removidas} linha(s)`, 'removido');
            return;
        }

        const N = orcCents > 0 ? _parcelasOrc(orcArr) : 1;
        const descricao = _pagDescricaoOrc(orcArr, lead.nome);
        const forma = _formaOrcParaEnum(orcArr);
        // Quem montou o orçamento: created_by do item mais recente que tiver;
        // senão o atendente dono do lead. Vai pra crm_pagamentos.criado_por
        // (origem_sync='kanban' é o que marca a linha como espelho, não mais isso).
        const orcadoPor = orcArr.map(it => it && it.created_by).filter(Boolean).pop()
            || lead.owner_id || null;

        // Base do vencimento = data do orçamento (data_valor); fallback: hoje.
        // Parcela i vence data_valor + i meses (1..N) — 1ª parcela ~30 dias depois.
        const baseISO = (lead.data_valor || '').split(' ')[0] || todayISO();
        const addMonths = (iso, m) => {
            const d = new Date(iso + 'T00:00:00');
            d.setMonth(d.getMonth() + m);
            return d.toISOString().split('T')[0];
        };
        const pagoEmLead = (lead.data_pagamento || '').split(' ')[0]
            || (lead.data_valor || '').split(' ')[0] || todayISO();

        // Divisão em centavos sem perder resto (mesma convenção do POST /api/pagamentos).
        const baseC = Math.floor(cents / N);
        const resto = cents - baseC * N;

        // Quantas parcelas o valor_recebido cobre (na ordem). Sem "Nx" e em
        // col-ganho, a linha única conta como paga (comportamento anterior).
        let pagasCobertas = 0, acc = 0;
        for (let i = 0; i < N; i++) {
            acc += baseC + (i < resto ? 1 : 0);
            if (recCents > 0 && recCents >= acc) pagasCobertas = i + 1;
        }
        if (N === 1 && recCents === 0 && lead.column_id === 'col-ganho') pagasCobertas = 1;

        let mudou = false;
        for (let i = 0; i < N; i++) {
            const parcela = i + 1;
            const pcents = baseC + (i < resto ? 1 : 0);
            const querPago = parcela <= pagasCobertas;
            const row = porParcela.get(parcela);
            if (row && row.status === 'cancelado') continue; // estorno manual — não ressuscita

            if (!row) {
                const venc = querPago ? null : addMonths(baseISO, parcela);
                await queryD1(
                    `INSERT INTO crm_pagamentos
                       (lead_id, descricao, paciente, valor_centavos, tipo, forma_pagamento, status, vencimento, pago_em, parcela, parcelas_total, criado_por, origem_sync)
                     VALUES (?, ?, ?, ?, 'recebimento', ?, ?, ?, ?, ?, ?, ?, 'kanban')`,
                    [leadId, descricao, lead.nome || null, pcents, forma, querPago ? 'pago' : 'pendente',
                     venc, querPago ? pagoEmLead : null, parcela, N, orcadoPor]
                );
                mudou = true;
                continue;
            }

            // Transição de status nos dois sentidos.
            const novoStatus = querPago && row.status !== 'pago' ? 'pago'
                : !querPago && row.status === 'pago' ? 'pendente'
                : row.status;
            const novoPagoEm = novoStatus === 'pago' ? (row.pago_em || pagoEmLead) : null;
            const novoVenc = novoStatus === 'pago' ? null : addMonths(baseISO, parcela);

            const igual =
                Number(row.valor_centavos) === pcents &&
                row.status === novoStatus &&
                (row.descricao || '') === descricao &&
                (row.paciente || '') === (lead.nome || '') &&
                Number(row.parcelas_total || 1) === N &&
                (row.vencimento || null) === (novoVenc || null) &&
                (row.pago_em || null) === (novoPagoEm || null) &&
                (!forma || row.forma_pagamento === forma) &&
                (!orcadoPor || row.criado_por === orcadoPor);
            if (igual) continue;

            const sets = ['valor_centavos = ?', 'paciente = ?', 'descricao = ?', 'parcelas_total = ?',
                'status = ?', 'pago_em = ?', 'vencimento = ?'];
            const params = [pcents, lead.nome || null, descricao, N, novoStatus, novoPagoEm, novoVenc];
            if (forma) { sets.push('forma_pagamento = ?'); params.push(forma); }
            if (orcadoPor && row.criado_por !== orcadoPor) { sets.push('criado_por = ?'); params.push(orcadoPor); }
            params.push(row.id);
            await queryD1(`UPDATE crm_pagamentos SET ${sets.join(', ')} WHERE id = ?`, params);
            mudou = true;
        }

        // Parcelas sobrando (o "Nx" diminuiu) — apaga as não canceladas.
        for (const [parcela, row] of porParcela) {
            if (parcela > N && row.status !== 'cancelado') {
                await queryD1('DELETE FROM crm_pagamentos WHERE id = ?', [row.id]);
                mudou = true;
            }
        }

        if (mudou) await logSyncPag(leadId, gatilho, `sync`, `${cents}c/${N}x/${pagasCobertas}pg/col=${lead.column_id}`);
    } catch (e) {
        console.warn('[financeiro] syncLeadPagamento falhou para lead', leadId, '-', e.message);
    }
}

// Fila de retry: syncLeadPagamento engole os próprios erros, então a chamada
// inline "sempre passa". Se o D1 falhou, o id fica marcado e um worker (só no
// processo persistente) reprocessa. Na Vercel não há loop — o inline basta e o
// botão /api/financeiro/sync-kanban continua sendo o reparo manual.
const _dirtyLeadPag = new Set();
function markLeadPagDirty(id) { if (id) _dirtyLeadPag.add(String(id)); }
if (!process.env.VERCEL) {
    setInterval(async () => {
        if (!_dirtyLeadPag.size) return;
        const batch = [..._dirtyLeadPag];
        _dirtyLeadPag.clear();
        for (const id of batch) {
            try { await syncLeadPagamento(id, 'retry'); } catch (e) {}
        }
    }, 25000);
}

async function backfillKanbanPagamentos() {
    try {
        const leads = await queryD1(
            "SELECT id FROM leads WHERE (valor_recebido IS NOT NULL AND valor_recebido > 0) OR (orcamento IS NOT NULL AND orcamento != '' AND orcamento != '[]')"
        );
        for (const l of leads) await syncLeadPagamento(l.id);
        if (leads.length) console.log(`[financeiro] espelho Kanban->pagamentos: ${leads.length} lead(s) sincronizado(s).`);
    } catch (e) {
        console.warn('[financeiro] backfill Kanban->pagamentos falhou (repete no próximo boot):', e.message);
    }
}
// --- Sincronia Kanban <-> Financeiro ---
// Migrações + dedup + backfill numa sequência ÚNICA e ordenada: syncLeadPagamento
// já lê `origem_sync` e `data_pagamento` e grava em `crm_sync_log`, então essas
// estruturas têm que existir ANTES do backfill rodar.
(async () => {
    try {
        await queryD1("ALTER TABLE crm_pagamentos ADD COLUMN origem_sync TEXT").catch(() => {});
        await queryD1("ALTER TABLE leads ADD COLUMN data_pagamento DATETIME").catch(() => {});
        // Endereço estruturado do lead — necessário pra emitir boleto no PSP
        // (CEP + número não saem de um campo de texto livre).
        for (const col of ['cep TEXT', 'logradouro TEXT', 'numero TEXT', 'complemento TEXT', 'bairro TEXT', 'cidade TEXT', 'uf TEXT']) {
            await queryD1(`ALTER TABLE leads ADD COLUMN ${col}`).catch(() => {});
        }
        // Cobrança PSP (Pix/boleto) por fatura — colunas aditivas, ficam NULL até
        // alguém gerar a cobrança daquela parcela.
        for (const col of [
            'psp_provider TEXT', 'psp_charge_id TEXT', 'psp_metodo TEXT',
            'psp_qrcode TEXT', 'psp_qrcode_img TEXT', 'psp_url TEXT',
            'psp_linha_digitavel TEXT', 'psp_expira_em TEXT', 'psp_status TEXT',
            'psp_criado_em DATETIME', 'psp_raw TEXT'
        ]) {
            await queryD1(`ALTER TABLE crm_pagamentos ADD COLUMN ${col}`).catch(() => {});
        }
        await queryD1(`CREATE TABLE IF NOT EXISTS crm_sync_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            lead_id TEXT, gatilho TEXT, antes TEXT, depois TEXT,
            ts DATETIME DEFAULT CURRENT_TIMESTAMP
        )`).catch(() => {});
        await queryD1("UPDATE crm_pagamentos SET origem_sync = 'kanban' WHERE criado_por = 'kanban' AND (origem_sync IS NULL OR origem_sync = '')").catch(() => {});
        await queryD1("UPDATE crm_pagamentos SET origem_sync = 'manual' WHERE origem_sync IS NULL OR origem_sync = ''").catch(() => {});

        // Mescla espelhos Kanban duplicados por (lead, parcela) — corrida antiga.
        // Chave por parcela: um plano parcelado tem N linhas 'kanban' legítimas.
        const dups = await queryD1(
            "SELECT lead_id, parcela FROM crm_pagamentos WHERE origem_sync = 'kanban' AND lead_id IS NOT NULL GROUP BY lead_id, parcela HAVING COUNT(*) > 1"
        );
        for (const d of dups) {
            const rows = await queryD1("SELECT id FROM crm_pagamentos WHERE origem_sync = 'kanban' AND lead_id = ? AND parcela = ? ORDER BY id DESC", [d.lead_id, d.parcela]);
            const drop = rows.slice(1).map(r => r.id);
            if (drop.length) await queryD1(`DELETE FROM crm_pagamentos WHERE id IN (${drop.map(() => '?').join(',')})`, drop);
        }
        if (dups.length) console.log(`[financeiro] ${dups.length} (lead,parcela) com espelho duplicado — mesclado.`);
        // Índice antigo era ON (lead_id); agora precisa distinguir parcelas -> recria.
        await queryD1("DROP INDEX IF EXISTS idx_pag_kanban_unico").catch(() => {});
        await queryD1("CREATE UNIQUE INDEX IF NOT EXISTS idx_pag_kanban_unico ON crm_pagamentos(lead_id, parcela) WHERE origem_sync = 'kanban'").catch(() => {});
        // Badge de vencidas (GET /api/financeiro/vencido): range scan em vez de varrer a tabela.
        await queryD1("CREATE INDEX IF NOT EXISTS idx_pag_status_venc ON crm_pagamentos(status, vencimento)").catch(() => {});

        // Trilha de sync: mantém ~800 linhas (ring).
        await queryD1("DELETE FROM crm_sync_log WHERE id <= (SELECT MAX(id) - 800 FROM crm_sync_log)").catch(() => {});

        // Re-sync em massa só no processo persistente — na Vercel cada cold start
        // rodaria isso à toa (as edições de card mantêm tudo em dia, e
        // /api/financeiro/sync-kanban é o reparo manual completo).
        if (!process.env.VERCEL) await backfillKanbanPagamentos();
    } catch (e) {
        console.warn('[financeiro] setup da sincronia Kanban<->Financeiro:', e.message);
    }
})();

// Configurações simples de chave/valor (ex.: meta de receita do dashboard) —
// evita criar uma tabela dedicada pra cada configuração pontual do sistema.
queryD1(`CREATE TABLE IF NOT EXISTS crm_settings (
    key TEXT PRIMARY KEY,
    value TEXT
)`).catch(() => {});

// ==========================================
// PERSONALIZAÇÃO — visual da clínica (theme.js aplica em todas as páginas; o
// painel fica em app.js). Um JSON em crm_settings 'ui_theme' (cores, fundo, fonte,
// cantos, um bloco por modo) e a imagem de fundo de cada modo em
// 'ui_theme_bg_dark' / 'ui_theme_bg_light' (data URL já comprimida no navegador).
// O JSON é saneado no theme.js antes de virar CSS (cores #rrggbb, números com teto).
// ==========================================
const UI_THEME_MAX_CHARS = 20000;
const UI_THEME_BG_MAX_CHARS = 1800000; // abaixo do teto de ~2 MB por linha do D1
const UI_THEME_MODOS = ['dark', 'light'];
const uiThemeIsAdmin = req => !!(req.user && (req.user.role === 'admin' || req.user.username === 'admin'));

app.get('/api/ui-theme', async (req, res) => {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'ui_theme'");
        let tema = null;
        if (rows && rows[0] && rows[0].value) { try { tema = JSON.parse(rows[0].value); } catch (e) {} }
        res.json({ tema });
    } catch (e) {
        console.error('ui-theme get:', e.message);
        res.status(500).json({ error: 'Erro ao carregar a personalização.' });
    }
});

app.put('/api/ui-theme', async (req, res) => {
    if (!uiThemeIsAdmin(req)) return res.status(403).json({ error: 'Só admin muda a personalização.' });
    try {
        const tema = req.body && req.body.tema;
        const json = tema === null ? null : JSON.stringify(tema);
        if (tema !== null && (typeof tema !== 'object' || Array.isArray(tema))) return res.status(400).json({ error: 'Tema inválido.' });
        if (json && json.length > UI_THEME_MAX_CHARS) return res.status(413).json({ error: 'Tema grande demais.' });
        await queryD1("INSERT INTO crm_settings (key, value) VALUES ('ui_theme', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [json]);
        res.json({ ok: true });
    } catch (e) {
        console.error('ui-theme put:', e.message);
        res.status(500).json({ error: 'Erro ao salvar a personalização.' });
    }
});

// A URL leva ?v=<versão>, então dá pra cachear para sempre no navegador.
app.get('/api/ui-theme/bg/:modo', async (req, res) => {
    if (!UI_THEME_MODOS.includes(req.params.modo)) return res.status(404).end();
    try {
        const rows = await queryD1('SELECT value FROM crm_settings WHERE key = ?', ['ui_theme_bg_' + req.params.modo]);
        const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/s.exec((rows && rows[0] && rows[0].value) || '');
        if (!m) return res.status(404).end();
        res.set('Content-Type', m[1]);
        res.set('Cache-Control', 'private, max-age=31536000, immutable');
        res.send(Buffer.from(m[2], 'base64'));
    } catch (e) {
        console.error('ui-theme bg get:', e.message);
        res.status(500).end();
    }
});

app.put('/api/ui-theme/bg/:modo', async (req, res) => {
    if (!uiThemeIsAdmin(req)) return res.status(403).json({ error: 'Só admin muda a personalização.' });
    if (!UI_THEME_MODOS.includes(req.params.modo)) return res.status(400).json({ error: 'Modo inválido.' });
    const data = String((req.body && req.body.data) || '');
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(data)) return res.status(400).json({ error: 'Envie uma imagem JPG, PNG ou WebP.' });
    if (data.length > UI_THEME_BG_MAX_CHARS) return res.status(413).json({ error: 'Imagem grande demais mesmo depois de comprimida.' });
    try {
        await queryD1('INSERT INTO crm_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', ['ui_theme_bg_' + req.params.modo, data]);
        res.json({ v: Date.now() });
    } catch (e) {
        console.error('ui-theme bg put:', e.message);
        res.status(500).json({ error: 'Erro ao salvar a imagem.' });
    }
});

// ==========================================
// EMPRESAS / EMITENTES — dados que vão no cabeçalho do orçamento impresso
// (e futuramente recibos/contratos). Substitui a chave única
// crm_settings.'orcamento_empresa' por um cadastro com várias empresas, uma
// marcada como padrão.
// ==========================================
queryD1(`CREATE TABLE IF NOT EXISTS crm_empresas (
    id TEXT PRIMARY KEY,
    razao_social TEXT NOT NULL,
    nome_fantasia TEXT,
    cnpj TEXT,
    inscricao_estadual TEXT,
    inscricao_municipal TEXT,
    endereco TEXT,
    telefone TEXT,
    email TEXT,
    site TEXT,
    responsavel_tecnico TEXT,
    dados_pagamento TEXT,
    logo TEXT,
    is_default INTEGER DEFAULT 0,
    ativo INTEGER DEFAULT 1,
    created_by TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).then(async () => {
    // Migração automática: se a tabela está vazia mas já existe a empresa única
    // no formato antigo (crm_settings.orcamento_empresa), traz ela pra cá como a
    // primeira empresa e marca como padrão — o impresso continua idêntico, sem
    // nenhum passo manual.
    try {
        const existing = await queryD1('SELECT id FROM crm_empresas LIMIT 1');
        if (!existing || existing.length === 0) {
            const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'orcamento_empresa'");
            let old = {};
            if (rows && rows[0] && rows[0].value) { try { old = JSON.parse(rows[0].value) || {}; } catch (e) {} }
            if (old.razao_social || old.cnpj || old.logo) {
                await queryD1(
                    `INSERT INTO crm_empresas (id, razao_social, cnpj, endereco, telefone, email, logo, is_default, ativo)
                     VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1)`,
                    [`emp-${Date.now()}`, old.razao_social || 'Minha Empresa', old.cnpj || '', old.endereco || '',
                     old.telefone || '', old.email || '', old.logo || '']
                );
            }
        }
    } catch (e) {
        console.error('Erro ao migrar empresa padrão:', e);
    }
}).catch(() => {});

// ==========================================
// UNIDADES (multi-clínica) — cada unidade tem sua própria conta/token do Amigo,
// pra futuramente suportar mais de uma clínica (ex.: Taguatinga + Planaltina) sem
// misturar agenda/pacientes de uma com a da outra.
// ==========================================
queryD1(`CREATE TABLE IF NOT EXISTS crm_unidades (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL,
    amigo_api_token TEXT,
    ativo INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).then(async () => {
    // Migração automática: se a tabela estiver vazia, cria a unidade atual
    // (Taguatinga) usando o token que já está no .env — assim o sistema
    // continua funcionando exatamente igual, sem precisar de nenhum passo manual.
    try {
        const existing = await queryD1('SELECT id FROM crm_unidades LIMIT 1');
        if ((!existing || existing.length === 0) && process.env.AMIGO_API_TOKEN) {
            await queryD1(
                'INSERT INTO crm_unidades (id, nome, amigo_api_token, ativo) VALUES (?, ?, ?, 1)',
                ['unidade-taguatinga', 'Natuclinic Taguatinga', process.env.AMIGO_API_TOKEN]
            );
        }
    } catch (e) {
        console.error('Erro ao migrar unidade padrão:', e);
    }
}).catch(() => {});

// Resolve qual token do Amigo usar: da unidade pedida, senão a primeira
// unidade ativa cadastrada, senão o token solto do .env (compatibilidade).
async function getAmigoToken(unidadeId) {
    try {
        if (unidadeId) {
            const rows = await queryD1('SELECT amigo_api_token FROM crm_unidades WHERE id = ? AND ativo = 1', [unidadeId]);
            if (rows && rows[0] && rows[0].amigo_api_token) return rows[0].amigo_api_token;
        }
        const fallbackRows = await queryD1('SELECT amigo_api_token FROM crm_unidades WHERE ativo = 1 ORDER BY created_at ASC LIMIT 1');
        if (fallbackRows && fallbackRows[0] && fallbackRows[0].amigo_api_token) return fallbackRows[0].amigo_api_token;
    } catch (e) {
        console.error('Erro ao resolver token da unidade:', e);
    }
    return process.env.AMIGO_API_TOKEN || null;
}

app.get('/api/unidades', async (req, res) => {
    try {
        const rows = await queryD1('SELECT id, nome, ativo, created_at FROM crm_unidades ORDER BY created_at ASC');
        res.json({ items: rows || [] });
    } catch (e) {
        console.error('Erro ao listar unidades:', e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

app.post('/api/unidades', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem cadastrar unidades.' });
    }
    try {
        const { nome, amigo_api_token } = req.body;
        if (!nome || !nome.trim()) {
            return res.status(400).json({ error: 'Nome da unidade é obrigatório.' });
        }
        const id = `unidade-${Date.now()}`;
        await queryD1(
            'INSERT INTO crm_unidades (id, nome, amigo_api_token, ativo) VALUES (?, ?, ?, 1)',
            [id, nome.trim(), amigo_api_token ? amigo_api_token.trim() : null]
        );
        res.status(201).json({ success: true, id });
    } catch (e) {
        console.error('Erro ao criar unidade:', e);
        res.status(500).json({ error: 'Erro interno ao criar unidade.' });
    }
});

app.put('/api/unidades/:id', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem editar unidades.' });
    }
    try {
        const { nome, amigo_api_token, ativo } = req.body;
        const updates = [];
        const params = [];
        if (nome !== undefined) { updates.push('nome = ?'); params.push(nome.trim()); }
        if (amigo_api_token !== undefined) { updates.push('amigo_api_token = ?'); params.push(amigo_api_token.trim() || null); }
        if (ativo !== undefined) { updates.push('ativo = ?'); params.push(ativo ? 1 : 0); }
        if (updates.length === 0) return res.status(400).json({ error: 'Nada pra atualizar.' });

        params.push(req.params.id);
        await queryD1(`UPDATE crm_unidades SET ${updates.join(', ')} WHERE id = ?`, params);
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao editar unidade:', e);
        res.status(500).json({ error: 'Erro interno ao editar unidade.' });
    }
});

app.delete('/api/unidades/:id', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem excluir unidades.' });
    }
    try {
        const remaining = await queryD1('SELECT COUNT(*) as total FROM crm_unidades');
        if ((remaining?.[0]?.total || 0) <= 1) {
            return res.status(400).json({ error: 'Não é possível excluir a única unidade cadastrada.' });
        }
        await queryD1('DELETE FROM crm_unidades WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao excluir unidade:', e);
        res.status(500).json({ error: 'Erro interno ao excluir unidade.' });
    }
});

app.get('/api/settings/dashboard-goal', async (req, res) => {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'dashboard_revenue_goal'");
        const valor = rows && rows[0] ? parseFloat(rows[0].value) : null;
        res.json({ valor: (valor && valor > 0) ? valor : null });
    } catch (e) {
        console.error('Erro ao buscar meta do dashboard:', e);
        res.status(500).json({ error: 'Erro interno ao buscar meta.' });
    }
});

// Layout padrão do dashboard (Personalizar > Definir como Padrão) — antes só
// existia no localStorage de quem clicava, então cada atendente via um "padrão"
// diferente e o card ficava desalinhado assim que outro navegador nunca tinha
// customizado nada e caía no arranjo de fábrica em vez do que o admin escolheu.
app.get('/api/settings/dashboard-layout', async (req, res) => {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'dashboard_default_layout'");
        let layout = null;
        if (rows && rows[0] && rows[0].value) {
            try { layout = JSON.parse(rows[0].value); } catch (e) {}
        }
        res.json({ layout });
    } catch (e) {
        console.error('Erro ao buscar layout padrão do dashboard:', e);
        res.status(500).json({ error: 'Erro interno ao buscar layout.' });
    }
});

app.put('/api/settings/dashboard-layout', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem definir o layout padrão pra todos.' });
    }
    try {
        const { layout } = req.body || {};
        if (!layout || !Array.isArray(layout.cards)) {
            return res.status(400).json({ error: 'Layout inválido.' });
        }
        await queryD1(
            "INSERT INTO crm_settings (key, value) VALUES ('dashboard_default_layout', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [JSON.stringify(layout)]
        );
        res.json({ success: true, layout });
    } catch (e) {
        console.error('Erro ao salvar layout padrão do dashboard:', e);
        res.status(500).json({ error: 'Erro interno ao salvar layout.' });
    }
});

app.put('/api/settings/dashboard-goal', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem definir a meta.' });
    }
    try {
        const valor = parseFloat(req.body.valor);
        if (isNaN(valor) || valor < 0) {
            return res.status(400).json({ error: 'Valor de meta inválido.' });
        }
        await queryD1(
            "INSERT INTO crm_settings (key, value) VALUES ('dashboard_revenue_goal', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [String(valor)]
        );
        res.json({ success: true, valor });
    } catch (e) {
        console.error('Erro ao salvar meta do dashboard:', e);
        res.status(500).json({ error: 'Erro interno ao salvar meta.' });
    }
});

// Tarifas do disparo de WhatsApp (R$ por mensagem, por categoria de template) —
// desde jan/2026 a Meta cobra por mensagem enviada (não mais por conversa de
// 24h), com valor fixo por categoria. Editável porque a Meta pode reajustar.
const DEFAULT_WHATSAPP_PRICING = { MARKETING: 0.3125, UTILITY: 0.0340, AUTHENTICATION: 0.0340 };

app.get('/api/settings/whatsapp-pricing', async (req, res) => {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_pricing_rates'");
        let rates = DEFAULT_WHATSAPP_PRICING;
        if (rows && rows[0] && rows[0].value) {
            try { rates = { ...DEFAULT_WHATSAPP_PRICING, ...JSON.parse(rows[0].value) }; } catch (e) {}
        }
        res.json({ rates });
    } catch (e) {
        console.error('Erro ao buscar tarifas do WhatsApp:', e);
        res.status(500).json({ error: 'Erro interno ao buscar tarifas.' });
    }
});

app.put('/api/settings/whatsapp-pricing', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem definir tarifas.' });
    }
    try {
        const { MARKETING, UTILITY, AUTHENTICATION } = req.body || {};
        const rates = {
            MARKETING: parseFloat(MARKETING),
            UTILITY: parseFloat(UTILITY),
            AUTHENTICATION: parseFloat(AUTHENTICATION)
        };
        for (const key of Object.keys(rates)) {
            if (isNaN(rates[key]) || rates[key] < 0) {
                return res.status(400).json({ error: `Tarifa inválida para ${key}.` });
            }
        }
        await queryD1(
            "INSERT INTO crm_settings (key, value) VALUES ('whatsapp_pricing_rates', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [JSON.stringify(rates)]
        );
        res.json({ success: true, rates });
    } catch (e) {
        console.error('Erro ao salvar tarifas do WhatsApp:', e);
        res.status(500).json({ error: 'Erro interno ao salvar tarifas.' });
    }
});

// Interruptor geral do agente de IA de pré-qualificação — além do controle
// por lead (leads.ai_enabled), esse é o "desliga tudo" de emergência/manutenção.
// Tempo (em segundos) que a IA espera antes de mandar a resposta automática —
// deixa a conversa mais humana e dá uma janela pra um atendente assumir. É
// limitado a WHATSAPP_AI_MAX_DELAY: como a resposta ainda é gerada dentro do
// webhook (função serverless), um valor alto faz o WhatsApp reentregar a mensagem.
const WHATSAPP_AI_MAX_DELAY = 15;
function clampAiDelay(v) {
    const n = parseInt(v, 10);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.min(n, WHATSAPP_AI_MAX_DELAY);
}
async function getWhatsappAiReplyDelay() {
    const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_ai_reply_delay'");
    return rows && rows[0] ? clampAiDelay(rows[0].value) : 0;
}

app.get('/api/settings/whatsapp-ai', async (req, res) => {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_ai_enabled'");
        const enabled = rows && rows[0] ? rows[0].value === '1' : true; // liga por padrão
        const delaySeconds = await getWhatsappAiReplyDelay();
        const mode = await getWhatsappAiMode();
        const timing = await getWhatsappAiTiming();
        res.json({ enabled, delaySeconds, mode, maxDelaySeconds: WHATSAPP_AI_MAX_DELAY, human: timing.human, typing: timing.typing, vision: await getWhatsappAiVision(), audio: await getWhatsappAiAudio(), media: await getWhatsappAiMediaEnabled(), agenda: await getWhatsappAiAgendaEnabled(), agendar: await getWhatsappAiAgendarEnabled(), retornoTemplate: await getRetornoTemplateIa() });
    } catch (e) {
        console.error('Erro ao buscar configuração da IA do WhatsApp:', e);
        res.status(500).json({ error: 'Erro interno ao buscar configuração.' });
    }
});

app.put('/api/settings/whatsapp-ai', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem ligar/desligar a IA.' });
    }
    try {
        const enabled = req.body?.enabled ? '1' : '0';
        await queryD1(
            "INSERT INTO crm_settings (key, value) VALUES ('whatsapp_ai_enabled', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [enabled]
        );
        let delaySeconds;
        if (req.body?.delaySeconds !== undefined) {
            delaySeconds = clampAiDelay(req.body.delaySeconds);
            await queryD1(
                "INSERT INTO crm_settings (key, value) VALUES ('whatsapp_ai_reply_delay', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                [String(delaySeconds)]
            );
        } else {
            delaySeconds = await getWhatsappAiReplyDelay();
        }
        let mode = await getWhatsappAiMode();
        if (req.body?.mode !== undefined) {
            mode = req.body.mode === 'vendas' ? 'vendas' : 'qualificacao';
            await queryD1(
                "INSERT INTO crm_settings (key, value) VALUES ('whatsapp_ai_mode', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                [mode]
            );
        }
        for (const k of ['human', 'typing', 'vision', 'audio', 'media', 'agenda', 'agendar']) {
            if (req.body?.[k] !== undefined) {
                await queryD1(
                    `INSERT INTO crm_settings (key, value) VALUES ('whatsapp_ai_${k}', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
                    [req.body[k] ? '1' : '0']
                );
            }
        }
        if (req.body?.retornoTemplate !== undefined) {
            await queryD1(
                "INSERT INTO crm_settings (key, value) VALUES ('whatsapp_ai_retorno_template', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                [String(req.body.retornoTemplate || '').trim()]
            );
        }
        const timing = await getWhatsappAiTiming();
        res.json({ success: true, enabled: enabled === '1', delaySeconds, mode, human: timing.human, typing: timing.typing, vision: await getWhatsappAiVision(), audio: await getWhatsappAiAudio(), media: await getWhatsappAiMediaEnabled(), agenda: await getWhatsappAiAgendaEnabled(), agendar: await getWhatsappAiAgendarEnabled() });
    } catch (e) {
        console.error('Erro ao salvar configuração da IA do WhatsApp:', e);
        res.status(500).json({ error: 'Erro interno ao salvar configuração.' });
    }
});

// ==========================================
// EMPRESAS / EMITENTES — CRUD
// Leitura: qualquer usuário logado (o atendente precisa escolher a empresa ao
// imprimir um orçamento). Escrita: só admin, igual /api/unidades.
// ==========================================
const EMPRESA_LOGO_RE = /^data:image\/(png|jpeg|jpg|webp|svg\+xml);/i;

// Normaliza o corpo da requisição num objeto de colunas de texto da crm_empresas.
function empresaFieldsFromBody(b) {
    const s = (v) => String(v || '').trim();
    return {
        razao_social: s(b.razao_social),
        nome_fantasia: s(b.nome_fantasia),
        cnpj: s(b.cnpj),
        inscricao_estadual: s(b.inscricao_estadual),
        inscricao_municipal: s(b.inscricao_municipal),
        endereco: s(b.endereco),
        telefone: s(b.telefone),
        email: s(b.email),
        site: s(b.site),
        responsavel_tecnico: s(b.responsavel_tecnico),
        dados_pagamento: s(b.dados_pagamento)
    };
}

// Resolve a empresa que deve aparecer no orçamento de um lead:
// a escolhida no lead -> a padrão -> a primeira ativa -> null.
async function resolveEmpresaParaLead(empresaId) {
    try {
        if (empresaId) {
            const rows = await queryD1('SELECT * FROM crm_empresas WHERE id = ? AND ativo = 1', [empresaId]);
            if (rows && rows[0]) return rows[0];
        }
        const def = await queryD1('SELECT * FROM crm_empresas WHERE ativo = 1 ORDER BY is_default DESC, created_at ASC LIMIT 1');
        return (def && def[0]) || null;
    } catch (e) {
        console.error('Erro ao resolver empresa do lead:', e);
        return null;
    }
}

app.get('/api/empresas', async (req, res) => {
    try {
        const rows = await queryD1('SELECT * FROM crm_empresas ORDER BY is_default DESC, created_at ASC');
        res.json({ empresas: rows || [] });
    } catch (e) {
        console.error('Erro ao listar empresas:', e);
        res.status(500).json({ error: 'Erro interno ao listar empresas.' });
    }
});

app.post('/api/empresas', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem cadastrar empresas.' });
    }
    try {
        const f = empresaFieldsFromBody(req.body || {});
        if (!f.razao_social) return res.status(400).json({ error: 'Razão social é obrigatória.' });

        let logo = '';
        if (req.body.logo !== undefined && String(req.body.logo) !== '') {
            logo = String(req.body.logo);
            if (!EMPRESA_LOGO_RE.test(logo)) return res.status(400).json({ error: 'Formato de logo inválido.' });
            if (logo.length > 700000) return res.status(413).json({ error: 'Logo muito pesada. Envie uma imagem menor.' });
        }

        // A primeira empresa cadastrada, ou um pedido explícito, vira a padrão.
        const total = await queryD1('SELECT COUNT(*) as total FROM crm_empresas');
        const makeDefault = (total?.[0]?.total || 0) === 0 || req.body.is_default === true || req.body.is_default === 1;

        const id = `emp-${Date.now()}`;
        if (makeDefault) await queryD1('UPDATE crm_empresas SET is_default = 0');

        await queryD1(
            `INSERT INTO crm_empresas
             (id, razao_social, nome_fantasia, cnpj, inscricao_estadual, inscricao_municipal, endereco, telefone, email, site, responsavel_tecnico, dados_pagamento, logo, is_default, ativo, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
            [id, f.razao_social, f.nome_fantasia, f.cnpj, f.inscricao_estadual, f.inscricao_municipal, f.endereco,
             f.telefone, f.email, f.site, f.responsavel_tecnico, f.dados_pagamento, logo, makeDefault ? 1 : 0,
             req.user?.username || null]
        );
        res.status(201).json({ success: true, id });
    } catch (e) {
        console.error('Erro ao criar empresa:', e);
        res.status(500).json({ error: 'Erro interno ao criar empresa.' });
    }
});

app.put('/api/empresas/:id', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem editar empresas.' });
    }
    try {
        const rows = await queryD1('SELECT id FROM crm_empresas WHERE id = ?', [req.params.id]);
        if (!rows || !rows[0]) return res.status(404).json({ error: 'Empresa não encontrada.' });

        const f = empresaFieldsFromBody(req.body || {});
        if (!f.razao_social) return res.status(400).json({ error: 'Razão social é obrigatória.' });

        const updates = [
            'razao_social = ?', 'nome_fantasia = ?', 'cnpj = ?', 'inscricao_estadual = ?',
            'inscricao_municipal = ?', 'endereco = ?', 'telefone = ?', 'email = ?', 'site = ?',
            'responsavel_tecnico = ?', 'dados_pagamento = ?'
        ];
        const params = [
            f.razao_social, f.nome_fantasia, f.cnpj, f.inscricao_estadual, f.inscricao_municipal,
            f.endereco, f.telefone, f.email, f.site, f.responsavel_tecnico, f.dados_pagamento
        ];

        // logo: undefined = não mexeram; '' = remover; data URI = trocar.
        if (req.body.logo !== undefined) {
            const logo = String(req.body.logo || '');
            if (logo === '') {
                updates.push('logo = ?'); params.push('');
            } else if (EMPRESA_LOGO_RE.test(logo)) {
                if (logo.length > 700000) return res.status(413).json({ error: 'Logo muito pesada. Envie uma imagem menor.' });
                updates.push('logo = ?'); params.push(logo);
            } else {
                return res.status(400).json({ error: 'Formato de logo inválido.' });
            }
        }

        if (req.body.ativo !== undefined) {
            updates.push('ativo = ?'); params.push(req.body.ativo ? 1 : 0);
        }

        params.push(req.params.id);
        await queryD1(`UPDATE crm_empresas SET ${updates.join(', ')} WHERE id = ?`, params);
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao editar empresa:', e);
        res.status(500).json({ error: 'Erro interno ao editar empresa.' });
    }
});

app.patch('/api/empresas/:id/default', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem definir a empresa padrão.' });
    }
    try {
        const rows = await queryD1('SELECT id FROM crm_empresas WHERE id = ?', [req.params.id]);
        if (!rows || !rows[0]) return res.status(404).json({ error: 'Empresa não encontrada.' });
        await queryD1('UPDATE crm_empresas SET is_default = 0');
        await queryD1('UPDATE crm_empresas SET is_default = 1, ativo = 1 WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao definir empresa padrão:', e);
        res.status(500).json({ error: 'Erro interno.' });
    }
});

app.delete('/api/empresas/:id', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem excluir empresas.' });
    }
    try {
        const all = await queryD1('SELECT id, is_default FROM crm_empresas');
        if ((all?.length || 0) <= 1) {
            return res.status(400).json({ error: 'Não é possível excluir a única empresa cadastrada.' });
        }
        const alvo = all.find(e => e.id === req.params.id);
        if (!alvo) return res.status(404).json({ error: 'Empresa não encontrada.' });

        await queryD1('DELETE FROM crm_empresas WHERE id = ?', [req.params.id]);
        // Leads que apontavam pra ela voltam a resolver pela padrão.
        await queryD1('UPDATE leads SET empresa_id = NULL WHERE empresa_id = ?', [req.params.id]);

        // Se apagou a padrão, promove a mais antiga ativa que sobrou.
        if (alvo.is_default) {
            const prox = await queryD1('SELECT id FROM crm_empresas WHERE ativo = 1 ORDER BY created_at ASC LIMIT 1');
            if (prox && prox[0]) await queryD1('UPDATE crm_empresas SET is_default = 1 WHERE id = ?', [prox[0].id]);
        }
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao excluir empresa:', e);
        res.status(500).json({ error: 'Erro interno ao excluir empresa.' });
    }
});

// Consulta pública de CNPJ (BrasilAPI) — pré-preenche o formulário de cadastro.
// Falha graciosamente: se cair, o cadastro manual continua funcionando.
app.get('/api/empresas/lookup-cnpj/:cnpj', async (req, res) => {
    const digits = String(req.params.cnpj || '').replace(/\D/g, '');
    if (digits.length !== 14) return res.status(400).json({ error: 'CNPJ inválido.' });
    try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);
        const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${digits}`, { signal: ctrl.signal });
        clearTimeout(timer);
        if (!r.ok) {
            return res.status(r.status === 404 ? 404 : 502)
                .json({ error: r.status === 404 ? 'CNPJ não encontrado.' : 'Consulta indisponível agora.' });
        }
        const d = await r.json();
        const endereco = [
            [d.logradouro, d.numero].filter(Boolean).join(', '),
            d.complemento, d.bairro,
            [d.municipio, d.uf].filter(Boolean).join(' - '),
            d.cep
        ].filter(Boolean).join(', ');
        res.json({
            empresa: {
                razao_social: d.razao_social || '',
                nome_fantasia: d.nome_fantasia || '',
                cnpj: digits,
                endereco,
                telefone: d.ddd_telefone_1 || '',
                email: d.email || ''
            }
        });
    } catch (e) {
        console.error('Erro no lookup de CNPJ:', e.message);
        res.status(502).json({ error: 'Consulta de CNPJ indisponível agora.' });
    }
});

// --- Compat: endpoints antigos (formato de empresa única) apontam pra empresa
// padrão do novo cadastro. Deprecados; o front novo usa /api/empresas. ---
app.get('/api/settings/orcamento-empresa', async (req, res) => {
    try {
        const emp = await resolveEmpresaParaLead(null);
        res.json({ empresa: emp || {} });
    } catch (e) {
        console.error('Erro ao buscar dados da empresa:', e);
        res.status(500).json({ error: 'Erro interno.' });
    }
});

app.put('/api/settings/orcamento-empresa', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem editar os dados da empresa.' });
    }
    try {
        const b = req.body || {};
        const f = empresaFieldsFromBody(b);

        let setLogo = false, logoParam = '';
        if (b.logo !== undefined) {
            const logo = String(b.logo || '');
            if (logo === '') { setLogo = true; logoParam = ''; }
            else if (EMPRESA_LOGO_RE.test(logo)) {
                if (logo.length > 700000) return res.status(413).json({ error: 'Logo muito pesada. Envie uma imagem menor.' });
                setLogo = true; logoParam = logo;
            } else return res.status(400).json({ error: 'Formato de logo inválido.' });
        }

        const def = await queryD1('SELECT * FROM crm_empresas WHERE ativo = 1 ORDER BY is_default DESC, created_at ASC LIMIT 1');
        if (def && def[0]) {
            const cols = ['razao_social = ?', 'cnpj = ?', 'endereco = ?', 'telefone = ?', 'email = ?'];
            const ps = [f.razao_social || def[0].razao_social, f.cnpj, f.endereco, f.telefone, f.email];
            if (setLogo) { cols.push('logo = ?'); ps.push(logoParam); }
            ps.push(def[0].id);
            await queryD1(`UPDATE crm_empresas SET ${cols.join(', ')} WHERE id = ?`, ps);
        } else {
            await queryD1(
                `INSERT INTO crm_empresas (id, razao_social, cnpj, endereco, telefone, email, logo, is_default, ativo)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1)`,
                [`emp-${Date.now()}`, f.razao_social || 'Minha Empresa', f.cnpj, f.endereco, f.telefone, f.email, setLogo ? logoParam : '']
            );
        }
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao salvar dados da empresa (compat):', e);
        res.status(500).json({ error: 'Erro interno.' });
    }
});

// Contexto editável da IA (identidade, unidades, horário, serviços, tom) —
// a regra crítica de silêncio (WHATSAPP_AI_SILENCE_RULE) NÃO é editável por
// aqui, é sempre anexada pelo backend, pra ninguém quebrar o mecanismo de
// handoff sem querer ao editar o texto.
app.get('/api/settings/whatsapp-ai-context', async (req, res) => {
    try {
        const context = await getWhatsappAiContext();
        res.json({ context });
    } catch (e) {
        console.error('Erro ao buscar contexto da IA:', e);
        res.status(500).json({ error: 'Erro interno ao buscar contexto.' });
    }
});

app.put('/api/settings/whatsapp-ai-context', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem editar o contexto da IA.' });
    }
    try {
        const context = (req.body?.context || '').trim();
        if (!context) {
            return res.status(400).json({ error: 'O contexto não pode ficar vazio.' });
        }
        await queryD1(
            "INSERT INTO crm_settings (key, value) VALUES ('whatsapp_ai_context', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [context]
        );
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao salvar contexto da IA:', e);
        res.status(500).json({ error: 'Erro interno ao salvar contexto.' });
    }
});

// Horário de atendimento por dia da semana — usado pela IA (ver getNowContextForPrompt).
app.get('/api/settings/horario-atendimento', async (req, res) => {
    try {
        res.json({ horario: await getHorarioAtendimento() });
    } catch (e) { res.status(500).json({ error: 'Erro interno.' }); }
});

app.put('/api/settings/horario-atendimento', async (req, res) => {
    if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores.' });
    try {
        const h = req.body?.horario;
        if (!Array.isArray(h) || h.length !== 7) return res.status(400).json({ error: 'Envie os 7 dias da semana.' });
        const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
        const clean = h.map((d, i) => {
            const aberto = !!(d && d.aberto);
            const abre = hhmm.test(d?.abre) ? d.abre : HORARIO_ATENDIMENTO_DEFAULT[i].abre;
            const fecha = hhmm.test(d?.fecha) ? d.fecha : HORARIO_ATENDIMENTO_DEFAULT[i].fecha;
            return { aberto, abre, fecha };
        });
        const invalido = clean.findIndex(d => d.aberto && horarioToMin(d.abre) >= horarioToMin(d.fecha));
        if (invalido !== -1) return res.status(400).json({ error: `${DIAS_SEMANA_NOME[invalido]}: o horário de abertura precisa ser antes do fechamento.` });
        await queryD1("INSERT INTO crm_settings (key, value) VALUES ('horario_atendimento', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [JSON.stringify(clean)]);
        res.json({ success: true, horario: clean });
    } catch (e) { console.error('Erro ao salvar horário de atendimento:', e); res.status(500).json({ error: 'Erro interno.' }); }
});

// Tabela de preços autorizada da IA (ver consultar_preco). Qualquer usuário logado
// lê; só admin altera.
app.get('/api/precos', async (req, res) => {
    try {
        res.json({ precos: await lerPrecosIaDoBanco() });
    } catch (e) {
        console.error('Erro ao buscar a tabela de preços:', e);
        res.status(500).json({ error: 'Erro interno ao buscar a tabela de preços.' });
    }
});

app.put('/api/precos', async (req, res) => {
    if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores.' });
    try {
        const r = limparPrecosIa(req.body && req.body.precos);
        if (!r.ok) return res.status(400).json({ error: r.erro });
        await queryD1(
            'INSERT INTO crm_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
            [PRECOS_IA_KEY, JSON.stringify(r.lista)]
        );
        _precosIaCache = null;
        res.json({ success: true, precos: r.lista });
    } catch (e) {
        console.error('Erro ao salvar a tabela de preços:', e);
        res.status(500).json({ error: 'Erro interno ao salvar a tabela de preços.' });
    }
});

// Aba "Suplementos": itens da tabela de preços + a ficha que a clínica preenche. Quem é
// suplemento, a busca e a validação da ficha estão em suplementos-busca.js.
let _suplementosTabela = false;
async function suplementosTabela() {
    if (_suplementosTabela) return;
    await queryD1(`CREATE TABLE IF NOT EXISTS suplementos_fichas (
        chave TEXT PRIMARY KEY, nome TEXT NOT NULL, composicao TEXT, indicacao TEXT, uso TEXT, cuidados TEXT, palavras TEXT, assuntos TEXT,
        mostrar INTEGER, atualizado_por TEXT, atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP)`);
    // status: 'sugerida' (veio do site da marca, só administrador vê) ou 'aprovada'.
    await queryD1(`CREATE TABLE IF NOT EXISTS suplementos_fotos (
        chave TEXT PRIMARY KEY, status TEXT NOT NULL, mime TEXT NOT NULL, data_base64 TEXT NOT NULL, fonte TEXT, versao TEXT NOT NULL, enviado_por TEXT)`);
    // Ficha sugerida a partir do site da marca. Só administrador vê; some quando ele salva ou descarta.
    await queryD1(`CREATE TABLE IF NOT EXISTS suplementos_sugestoes (
        chave TEXT PRIMARY KEY, composicao TEXT, indicacao TEXT, uso TEXT, cuidados TEXT, palavras TEXT, assuntos TEXT, fonte TEXT)`);
    _suplementosTabela = true;
}

app.get('/api/suplementos', async (req, res) => {
    try {
        await suplementosTabela();
        const admin = req.user?.role === 'admin';
        const [itens, fichas, fotos, sugestoes] = await Promise.all([lerPrecosIaDoBanco(), queryD1('SELECT * FROM suplementos_fichas'),
            queryD1(`SELECT chave, status, fonte, versao FROM suplementos_fotos${admin ? '' : " WHERE status = 'aprovada'"}`),
            admin ? queryD1('SELECT * FROM suplementos_sugestoes') : []]);
        res.json({ itens: itens.map(({ nome, valor, condicao }) => ({ nome, valor, condicao })), fichas: Object.fromEntries((fichas || []).map(f => [f.chave, f])), fotos: Object.fromEntries((fotos || []).map(f => [f.chave, f])), sugestoes: Object.fromEntries((sugestoes || []).map(f => [f.chave, f])) });
    } catch (e) {
        console.error('suplementos:', e.message);
        res.status(500).json({ error: 'Não consegui abrir os suplementos agora.' });
    }
});

app.get('/api/suplementos/foto/:chave', async (req, res) => {
    try {
        await suplementosTabela();
        const f = (await queryD1('SELECT status, mime, data_base64 FROM suplementos_fotos WHERE chave = ?', [req.params.chave]))[0];
        if (!f || (f.status !== 'aprovada' && req.user?.role !== 'admin')) return res.status(404).send('Sem foto.');
        res.set('Content-Type', f.mime);
        res.set('X-Content-Type-Options', 'nosniff');
        res.set('Cache-Control', 'private, max-age=31536000, immutable'); // o endereço muda (?v=) quando a foto muda
        res.send(Buffer.from(f.data_base64, 'base64'));
    } catch (e) {
        console.error('suplementos/foto:', e.message);
        res.status(500).send('Erro interno.');
    }
});

// { nome, data } grava a foto escolhida pelo administrador; { nome, aprovar: versao } aceita a
// sugerida que ele viu; { nome, tirar: true } apaga.
app.put('/api/suplementos/foto', async (req, res) => {
    if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores podem mudar a foto.' });
    try {
        const { nome, data, aprovar, tirar } = req.body || {};
        const chave = normSuplemento(nome), quem = req.user.name || req.user.username || '';
        if (!chave || !(await lerPrecosIaDoBanco()).some(i => normSuplemento(i.nome) === chave)) return res.status(404).json({ error: 'Esse item não está mais na tabela de procedimentos.' });
        await suplementosTabela();
        if (tirar) await queryD1('DELETE FROM suplementos_fotos WHERE chave = ?', [chave]);
        else if (aprovar) await queryD1("UPDATE suplementos_fotos SET status = 'aprovada', enviado_por = ? WHERE chave = ? AND versao = ?", [quem, chave, String(aprovar)]);
        else {
            const foto = lerFoto(data);
            if (foto.erro) return res.status(400).json({ error: foto.erro });
            await queryD1(`INSERT INTO suplementos_fotos (chave, status, mime, data_base64, fonte, versao, enviado_por) VALUES (?, 'aprovada', ?, ?, NULL, ?, ?)
                ON CONFLICT(chave) DO UPDATE SET status = excluded.status, mime = excluded.mime, data_base64 = excluded.data_base64, fonte = excluded.fonte, versao = excluded.versao, enviado_por = excluded.enviado_por`,
                [chave, foto.mime, foto.base64, String(Date.now()), quem]);
        }
        res.json({ success: true, foto: (await queryD1('SELECT chave, status, fonte, versao FROM suplementos_fotos WHERE chave = ?', [chave]))[0] || null });
    } catch (e) {
        console.error('suplementos/foto:', e.message);
        res.status(500).json({ error: 'Não consegui salvar a foto. Tente de novo.' });
    }
});

app.delete('/api/suplementos/sugestao/:chave', async (req, res) => {
    if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores podem descartar a sugestão.' });
    try {
        await suplementosTabela();
        await queryD1('DELETE FROM suplementos_sugestoes WHERE chave = ?', [req.params.chave]);
        res.json({ success: true });
    } catch (e) {
        console.error('suplementos/sugestao:', e.message);
        res.status(500).json({ error: 'Não consegui descartar a sugestão. Tente de novo.' });
    }
});

app.put('/api/suplementos/ficha', async (req, res) => {
    if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores podem editar a ficha.' });
    try {
        const chave = normSuplemento(req.body?.nome);
        const item = chave && (await lerPrecosIaDoBanco()).find(i => normSuplemento(i.nome) === chave);
        if (!item) return res.status(404).json({ error: 'Esse item não está mais na tabela de procedimentos.' });
        await suplementosTabela();
        const f = limparFicha(req.body);
        await queryD1(`INSERT INTO suplementos_fichas (chave, nome, composicao, indicacao, uso, cuidados, palavras, assuntos, mostrar, atualizado_por, atualizado_em)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(chave) DO UPDATE SET nome = excluded.nome, composicao = excluded.composicao, indicacao = excluded.indicacao, uso = excluded.uso, cuidados = excluded.cuidados,
            palavras = excluded.palavras, assuntos = excluded.assuntos, mostrar = excluded.mostrar, atualizado_por = excluded.atualizado_por, atualizado_em = excluded.atualizado_em`,
            [chave, item.nome, f.composicao, f.indicacao, f.uso, f.cuidados, f.palavras, f.assuntos, f.mostrar, req.user.name || req.user.username || '']);
        if (req.body.sugestao) await queryD1('DELETE FROM suplementos_sugestoes WHERE chave = ?', [chave]);
        res.json({ success: true, ficha: (await queryD1('SELECT * FROM suplementos_fichas WHERE chave = ?', [chave]))[0] });
    } catch (e) {
        console.error('suplementos/ficha:', e.message);
        res.status(500).json({ error: 'Não consegui salvar a ficha. Tente de novo.' });
    }
});

// Nomes dos procedimentos cadastrados no Amigo (união de todas as unidades ativas).
// A API do Amigo só devolve nomes — nenhum valor —, então isto serve para a tela
// listar os procedimentos sem digitar um por um. Admin: faz chamadas ao Amigo.
app.get('/api/precos/amigo', async (req, res) => {
    if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores.' });
    try {
        const rows = await queryD1('SELECT amigo_api_token FROM crm_unidades WHERE ativo = 1');
        const tokens = [...new Set([...(rows || []).map(r => r.amigo_api_token), process.env.AMIGO_API_TOKEN].filter(Boolean))];
        if (!tokens.length) return res.status(500).json({ error: 'Token do Amigo não configurado.' });

        const resultados = await Promise.all(tokens.map(async (token) => {
            try {
                const r = await fetch('https://amigobot-api.amigoapp.com.br/events', {
                    headers: { Authorization: `Bearer ${token}` },
                    signal: AbortSignal.timeout(15000)
                });
                if (!r.ok) return { ok: false };
                const j = await r.json();
                return { ok: true, nomes: (j.data || []).map(e => String((e && e.name) || '').replace(/\s+/g, ' ').trim()).filter(Boolean) };
            } catch (e) { return { ok: false }; }
        }));
        if (!resultados.some(r => r.ok)) return res.status(502).json({ error: 'Não consegui consultar o Amigo agora. Tente de novo em instantes.' });

        const porChave = new Map();
        for (const r of resultados) {
            for (const nome of r.nomes || []) {
                const chave = normalizeProcText(nome).replace(/\s+/g, ' ');
                if (!porChave.has(chave)) porChave.set(chave, nome);
            }
        }
        const nomes = [...porChave.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
        res.json({ nomes, unidades_consultadas: resultados.filter(r => r.ok).length, unidades_com_falha: resultados.filter(r => !r.ok).length });
    } catch (e) {
        console.error('Erro ao importar procedimentos do Amigo:', e);
        res.status(500).json({ error: 'Erro interno ao consultar o Amigo.' });
    }
});

// ============================================================================
// Preço por procedimento da AGENDA do Amigo. Os nomes da agenda ("Trio Metilador")
// não são os mesmos da tabela de preços ("Trio Metilador Injetável"), e o Amigo não
// manda valores. Esta lista liga cada nome da agenda a um valor, uma vez; com ela,
// o lead agendado direto no Amigo já chega no Kanban com o valor do procedimento
// (e entra na Previsão de Faturamento / Ticket Médio do painel).
// Ordem do valor: o que foi salvo nesta lista > "Retorno..." = R$ 0 > o mesmo nome
// exato na tabela de preços > sem valor.
// ============================================================================
const PRECOS_AGENDA_KEY = 'precos_agenda';
const chavePrecoAgenda = (nome) => normalizeProcText(nome).replace(/[^a-z0-9]+/g, ' ').trim();
let _precosAgendaCache = null;

function limparPrecosAgenda(entrada) {
    if (!Array.isArray(entrada)) return { ok: false, erro: 'Envie a lista.' };
    if (entrada.length > 1000) return { ok: false, erro: 'No máximo 1.000 procedimentos.' };
    const vistos = new Set();
    const lista = [];
    for (const r of entrada) {
        const nome = String((r && r.nome) || '').replace(/\s+/g, ' ').trim().slice(0, 160);
        if (!nome) continue;
        const k = chavePrecoAgenda(nome);
        if (vistos.has(k)) continue;
        vistos.add(k);
        let valor = null;
        if (r.valor !== null && r.valor !== undefined && String(r.valor).trim() !== '') {
            const s = String(r.valor).trim();
            valor = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
            if (!Number.isFinite(valor) || valor < 0 || valor > 1000000) return { ok: false, erro: `Valor inválido em "${nome}".` };
            valor = Math.round(valor * 100) / 100;
        }
        lista.push({ nome, valor });
    }
    return { ok: true, lista };
}

async function lerPrecosAgenda() {
    if (_precosAgendaCache && Date.now() - _precosAgendaCache.at < 60000) return _precosAgendaCache.lista;
    let lista = [];
    try {
        const rows = await queryD1('SELECT value FROM crm_settings WHERE key = ?', [PRECOS_AGENDA_KEY]);
        const r = limparPrecosAgenda(rows && rows[0] && rows[0].value ? JSON.parse(rows[0].value) : []);
        lista = r.ok ? r.lista : [];
    } catch (e) { /* sem lista salva */ }
    _precosAgendaCache = { at: Date.now(), lista };
    return lista;
}

async function precoDoProcedimentoAgenda(nome) {
    const k = chavePrecoAgenda(nome);
    if (!k) return null;
    const salvo = (await lerPrecosAgenda()).find(p => chavePrecoAgenda(p.nome) === k);
    if (salvo) return salvo.valor;
    if (/\bretorno\b/.test(k)) return 0;
    const tabela = (await getPrecosIa()).find(p => chavePrecoAgenda(p.nome) === k);
    return tabela && tabela.valor !== null ? tabela.valor : null;
}

// Lead em Agendado sem valor nenhum ganha um item de orçamento com o preço do
// procedimento marcado no Amigo. Nunca mexe em lead que já tem valor (orçamento
// ou valor recebido): o que a equipe digitou vale mais que a tabela.
async function preencherValorDaAgenda(lead, at) {
    if (!lead || !at || !at.procedimento) return false;
    if (Number(lead.valor_recebido) > 0 || parseOrcamentoArray(lead.orcamento).length) return false;
    const preco = await precoDoProcedimentoAgenda(at.procedimento);
    if (!(preco > 0)) return false;
    const agora = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const item = {
        id: `orc-agenda-${String(at.key).replace(/[^a-zA-Z0-9_-]/g, '-')}`,
        procedimento: at.procedimento,
        valor: preco.toFixed(2),
        desconto: '',
        formaPagamento: '',
        condicoes: 'Valor da tabela (agendado no Amigo)',
        created_at: agora,
        created_by: 'agenda'
    };
    const upd = await queryD1Meta(
        "UPDATE leads SET orcamento = ?, data_valor = COALESCE(data_valor, ?) WHERE id = ? AND (orcamento IS NULL OR orcamento IN ('', '[]', '{}')) AND COALESCE(valor_recebido, 0) = 0",
        [JSON.stringify([item]), agora, lead.id]
    );
    if (!upd || !upd.meta || !upd.meta.changes) return false;
    lead.orcamento = JSON.stringify([item]);
    logLeadEvent(lead.id, 'orcamento_aberto', 'sistema', `${at.procedimento} · R$ ${preco.toFixed(2).replace('.', ',')} (tabela, agendado no Amigo)`);
    try { await syncLeadPagamento(lead.id, 'lead-update'); markLeadPagDirty(lead.id); } catch (e) {}
    return true;
}

// Lista: o que está salvo + os nomes da agenda do Amigo que ainda não estão nela.
app.get('/api/precos/agenda', async (req, res) => {
    try {
        const salvos = await lerPrecosAgenda();
        let nomesAgenda = [];
        let amigoOk = false;
        if (req.user && req.user.role === 'admin') {
            const rows = await queryD1("SELECT amigo_api_token FROM crm_unidades WHERE ativo = 1 AND amigo_api_token IS NOT NULL AND amigo_api_token <> ''").catch(() => []);
            const tokens = [...new Set([...(rows || []).map(r => r.amigo_api_token), process.env.AMIGO_API_TOKEN].filter(Boolean))];
            await Promise.all(tokens.map(async (token) => {
                try {
                    const r = await fetch('https://amigobot-api.amigoapp.com.br/events', { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) });
                    if (!r.ok) return;
                    const j = await r.json();
                    amigoOk = true;
                    (j.data || []).forEach(e => { const n = String((e && e.name) || '').replace(/\s+/g, ' ').trim(); if (n) nomesAgenda.push(n); });
                } catch (e) { /* unidade fora do ar */ }
            }));
        }
        const porChave = new Map(salvos.map(p => [chavePrecoAgenda(p.nome), { nome: p.nome, valor: p.valor, salvo: true }]));
        for (const n of nomesAgenda) { const k = chavePrecoAgenda(n); if (!porChave.has(k)) porChave.set(k, { nome: n, valor: null, salvo: false }); }
        const itens = [...porChave.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
        res.json({ itens, amigo_ok: amigoOk });
    } catch (e) {
        console.error('Erro ao ler preços da agenda:', e);
        res.status(500).json({ error: 'Erro interno ao ler os preços da agenda.' });
    }
});

app.put('/api/precos/agenda', async (req, res) => {
    if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores.' });
    try {
        const r = limparPrecosAgenda(req.body && req.body.itens);
        if (!r.ok) return res.status(400).json({ error: r.erro });
        await queryD1('INSERT INTO crm_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [PRECOS_AGENDA_KEY, JSON.stringify(r.lista)]);
        _precosAgendaCache = null;
        res.json({ success: true, itens: r.lista.map(p => ({ ...p, salvo: true })) });
    } catch (e) {
        console.error('Erro ao salvar preços da agenda:', e);
        res.status(500).json({ error: 'Erro interno ao salvar os preços da agenda.' });
    }
});

// Retomada após a janela de 24h (ver handleTemplateButtonClick).
app.get('/api/settings/retomada', async (req, res) => {
    try {
        res.json({ config: await getRetomadaConfig() });
    } catch (e) { res.status(500).json({ error: 'Erro interno.' }); }
});

app.put('/api/settings/retomada', async (req, res) => {
    if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores.' });
    try {
        const b = req.body || {};
        const cur = await getRetomadaConfig();
        const clean = {
            ativo: b.ativo !== undefined ? !!b.ativo : cur.ativo,
            template_name: b.template_name !== undefined ? String(b.template_name || '').trim().slice(0, 512) : cur.template_name,
            instrucoes: b.instrucoes !== undefined ? String(b.instrucoes || '').slice(0, 2000) : cur.instrucoes,
        };
        await queryD1("INSERT INTO crm_settings (key, value) VALUES ('retomada_config', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [JSON.stringify(clean)]);
        res.json({ success: true, config: clean });
    } catch (e) { console.error('Erro ao salvar retomada:', e); res.status(500).json({ error: 'Erro interno.' }); }
});

// Etiquetas de lead (compartilhadas entre todos os atendentes) — antes viviam
// só no localStorage do navegador de quem criava, então um lead marcado com
// uma etiqueta custom não mostrava nada pra quem abrisse o CRM em outro
// dispositivo (a etiqueta simplesmente não existia lá).
app.get('/api/settings/whatsapp-tags', async (req, res) => {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_custom_tags'");
        let tags = [];
        if (rows && rows[0] && rows[0].value) {
            try { tags = JSON.parse(rows[0].value); } catch (e) {}
        }
        res.json({ tags: Array.isArray(tags) ? tags : [] });
    } catch (e) {
        console.error('Erro ao buscar etiquetas:', e);
        res.status(500).json({ error: 'Erro interno ao buscar etiquetas.' });
    }
});

app.put('/api/settings/whatsapp-tags', async (req, res) => {
    try {
        const { tags } = req.body || {};
        if (!Array.isArray(tags)) {
            return res.status(400).json({ error: 'Lista de etiquetas inválida.' });
        }
        await queryD1(
            "INSERT INTO crm_settings (key, value) VALUES ('whatsapp_custom_tags', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [JSON.stringify(tags)]
        );
        res.json({ success: true, tags });
    } catch (e) {
        console.error('Erro ao salvar etiquetas:', e);
        res.status(500).json({ error: 'Erro interno ao salvar etiquetas.' });
    }
});

// Histórico de disparos em massa (campanhas de template) — cada linha é um
// disparo concluído, com o custo estimado já calculado no front (soma de
// sucessos × tarifa da categoria do template no momento do envio).
queryD1(`CREATE TABLE IF NOT EXISTS wa_dispatches (
    id TEXT PRIMARY KEY,
    template_name TEXT,
    category TEXT,
    target_column TEXT,
    total_leads INTEGER DEFAULT 0,
    success_count INTEGER DEFAULT 0,
    fail_count INTEGER DEFAULT 0,
    cost_total REAL DEFAULT 0,
    created_by TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});

// Liga/desliga o agente de IA de pré-qualificação por lead — auto-executável
// (não preso na rota manual /api/init-db) pra nunca cair no mesmo problema do
// lead_audiences, que ficou meses sem existir em produção por depender de
// alguém chamar aquela rota manualmente.
queryD1('ALTER TABLE leads ADD COLUMN ai_enabled INTEGER DEFAULT 1').catch(() => {});

// Empresa/emitente escolhida pra este lead no orçamento impresso (cadastro crm_empresas).
queryD1('ALTER TABLE leads ADD COLUMN empresa_id TEXT').catch(() => {});

// Timestamp de quando a IA marcou o lead como "quente" (tag ia-qualificado) —
// alimenta o badge de "leads quentes esperando atendimento" no chat. Fica NULL
// de novo assim que alguém atende (manda mensagem manual ou faz handoff-ai).
queryD1('ALTER TABLE leads ADD COLUMN qualificado_em DATETIME').catch(() => {});

// Guarda qual atendente fechou (criou) o orçamento, pra aparecer no relatório de Histórico.
queryD1('ALTER TABLE agendamentos_financeiro ADD COLUMN orcado_por TEXT').catch(() => {});

app.post('/api/whatsapp/dispatches', async (req, res) => {
    try {
        const { template_name, category, target_column, total_leads, success_count, fail_count, cost_total } = req.body || {};
        if (!template_name) {
            return res.status(400).json({ error: 'Nome do template é obrigatório.' });
        }
        const id = `disp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        await queryD1(
            'INSERT INTO wa_dispatches (id, template_name, category, target_column, total_leads, success_count, fail_count, cost_total, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [id, template_name, category || null, target_column || null, total_leads || 0, success_count || 0, fail_count || 0, cost_total || 0, req.user?.username || null]
        );
        res.status(201).json({ success: true, id });
    } catch (e) {
        console.error('Erro ao salvar disparo:', e);
        res.status(500).json({ error: 'Erro interno ao salvar disparo.' });
    }
});

app.get('/api/whatsapp/dispatches', async (req, res) => {
    try {
        const rows = await queryD1('SELECT * FROM wa_dispatches ORDER BY created_at DESC LIMIT 50');
        res.json({ dispatches: rows || [] });
    } catch (e) {
        console.error('Erro ao listar disparos:', e);
        res.status(500).json({ error: 'Erro interno ao listar disparos.' });
    }
});

// ==========================================
// BIBLIOTECA DE ÁUDIOS (mensagens de voz pré-gravadas)
// ==========================================
// Guarda o áudio já convertido (OGG/Opus) como base64 no D1 — não reaproveita
// media_id da Meta porque mídia enviada por lá expira, então cada envio faz
// upload de novo a partir do arquivo salvo aqui.
queryD1(`CREATE TABLE IF NOT EXISTS crm_voice_library (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL,
    audio_base64 TEXT NOT NULL,
    duration_seconds INTEGER,
    created_by TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});
// Atalho "/" opcional pra disparar o áudio direto do campo de mensagem.
queryD1('ALTER TABLE crm_voice_library ADD COLUMN comando TEXT').catch(() => {});

// Normaliza o comando: sem "/", minúsculo, sem espaço, só [a-z0-9_-]. Vazio → null.
function normalizeVoiceCmd(v) {
    if (!v) return null;
    const s = String(v).trim().replace(/^\/+/, '').toLowerCase()
        .replace(/\s+/g, '-').replace(/[^a-z0-9_-]/g, '');
    return s || null;
}

app.get('/api/voice-library', async (req, res) => {
    try {
        const rows = await queryD1('SELECT id, nome, comando, duration_seconds, created_by, created_at FROM crm_voice_library ORDER BY created_at DESC');
        res.json({ items: rows || [] });
    } catch (e) {
        console.error('Erro ao listar biblioteca de áudios:', e);
        res.status(500).json({ error: 'Erro interno ao listar áudios.' });
    }
});

app.get('/api/voice-library/:id/audio', async (req, res) => {
    try {
        const rows = await queryD1('SELECT audio_base64 FROM crm_voice_library WHERE id = ?', [req.params.id]);
        if (!rows || rows.length === 0) return res.status(404).send('Áudio não encontrado.');
        res.set('Content-Type', 'audio/ogg');
        res.send(Buffer.from(rows[0].audio_base64, 'base64'));
    } catch (e) {
        console.error('Erro ao buscar áudio da biblioteca:', e);
        res.status(500).send('Erro interno.');
    }
});

app.post('/api/voice-library', async (req, res) => {
    try {
        const { nome, audio, duration_seconds } = req.body;
        if (!nome || !nome.trim()) {
            return res.status(400).json({ error: 'Dê um nome pra esse áudio.' });
        }
        const comando = normalizeVoiceCmd(req.body.comando);
        const match = (audio || '').match(/^data:(.*?);base64,(.*)$/s);
        if (!match) {
            return res.status(400).json({ error: 'Áudio inválido.' });
        }
        const mimeType = match[1];
        let buffer = Buffer.from(match[2], 'base64');

        if (mimeType !== 'audio/ogg') {
            const sourceExt = (mimeType.split('/')[1] || 'webm').split(';')[0];
            buffer = await convertToOggOpus(buffer, sourceExt);
        }

        const id = `voice-${Date.now()}`;
        await queryD1(
            'INSERT INTO crm_voice_library (id, nome, comando, audio_base64, duration_seconds, created_by) VALUES (?, ?, ?, ?, ?, ?)',
            [id, nome.trim(), comando, buffer.toString('base64'), duration_seconds || null, req.user?.username || null]
        );
        res.status(201).json({ success: true, id, comando });
    } catch (e) {
        console.error('Erro ao salvar áudio na biblioteca:', e);
        res.status(500).json({ error: e.message || 'Erro interno ao salvar áudio.' });
    }
});

// Renomear / definir o comando "/" de um áudio já salvo.
app.put('/api/voice-library/:id', async (req, res) => {
    try {
        const rows = await queryD1('SELECT id FROM crm_voice_library WHERE id = ?', [req.params.id]);
        if (!rows || rows.length === 0) return res.status(404).json({ error: 'Áudio não encontrado.' });

        const nome = (req.body.nome || '').trim();
        if (!nome) return res.status(400).json({ error: 'O nome não pode ficar vazio.' });
        const comando = normalizeVoiceCmd(req.body.comando);

        await queryD1('UPDATE crm_voice_library SET nome = ?, comando = ? WHERE id = ?', [nome, comando, req.params.id]);
        res.json({ success: true, nome, comando });
    } catch (e) {
        console.error('Erro ao atualizar áudio da biblioteca:', e);
        res.status(500).json({ error: e.message || 'Erro interno ao atualizar áudio.' });
    }
});

app.delete('/api/voice-library/:id', async (req, res) => {
    try {
        await queryD1('DELETE FROM crm_voice_library WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao excluir áudio da biblioteca:', e);
        res.status(500).json({ error: 'Erro interno ao excluir áudio.' });
    }
});

// ==========================================
// BIBLIOTECA DE MÍDIA — pastas + arquivos (base64 no D1, mesmo padrão do voice)
// ==========================================
queryD1(`CREATE TABLE IF NOT EXISTS crm_media_folders (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL,
    parent_id TEXT,
    created_by TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});
queryD1(`CREATE TABLE IF NOT EXISTS crm_media (
    id TEXT PRIMARY KEY,
    folder_id TEXT,
    nome TEXT NOT NULL,
    tipo TEXT,
    mime TEXT,
    tamanho_bytes INTEGER,
    data_base64 TEXT NOT NULL,
    thumb_base64 TEXT,
    legenda_padrao TEXT,
    created_by TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`).catch(() => {});

const MEDIA_MAX_BYTES = 4 * 1024 * 1024; // teto pra não estourar a linha do D1
function mediaTipoFromMime(m) {
    m = String(m || '');
    if (m.startsWith('image/')) return 'image';
    if (m.startsWith('video/')) return 'video';
    if (m.startsWith('audio/')) return 'audio';
    return 'document';
}
const MEDIA_LIST_COLS = 'id, folder_id, nome, tipo, mime, tamanho_bytes, thumb_base64, legenda_padrao, created_by, created_at';

app.get('/api/media', async (req, res) => {
    try {
        const folder = req.query.folder || null;
        const folders = await queryD1(
            folder ? 'SELECT id, nome, parent_id, created_at FROM crm_media_folders WHERE parent_id = ? ORDER BY nome'
                   : 'SELECT id, nome, parent_id, created_at FROM crm_media_folders WHERE parent_id IS NULL ORDER BY nome',
            folder ? [folder] : []
        );
        const items = await queryD1(
            folder ? `SELECT ${MEDIA_LIST_COLS} FROM crm_media WHERE folder_id = ? ORDER BY created_at DESC`
                   : `SELECT ${MEDIA_LIST_COLS} FROM crm_media WHERE folder_id IS NULL ORDER BY created_at DESC`,
            folder ? [folder] : []
        );
        let breadcrumb = [];
        if (folder) {
            const f = await queryD1('SELECT id, nome FROM crm_media_folders WHERE id = ?', [folder]);
            if (f && f[0]) breadcrumb = [{ id: f[0].id, nome: f[0].nome }];
        }
        res.json({ folders: folders || [], items: items || [], breadcrumb });
    } catch (e) {
        console.error('Erro ao listar mídias:', e);
        res.status(500).json({ error: 'Erro ao listar a biblioteca.' });
    }
});

app.get('/api/media/:id/raw', async (req, res) => {
    try {
        const rows = await queryD1('SELECT data_base64, mime, nome FROM crm_media WHERE id = ?', [req.params.id]);
        if (!rows || !rows[0]) return res.status(404).send('Mídia não encontrada.');
        res.set('Content-Type', rows[0].mime || 'application/octet-stream');
        res.set('Content-Disposition', `inline; filename="${String(rows[0].nome || 'arquivo').replace(/["\r\n]/g, '')}"`);
        res.send(Buffer.from(rows[0].data_base64, 'base64'));
    } catch (e) {
        console.error('Erro ao servir mídia:', e);
        res.status(500).send('Erro interno.');
    }
});

app.post('/api/media', async (req, res) => {
    try {
        const { nome, data, folder_id, legenda_padrao, thumb } = req.body;
        const m = String(data || '').match(/^data:(.*?);base64,(.*)$/s);
        if (!m) return res.status(400).json({ error: 'Arquivo inválido.' });
        const mime = m[1].split(';')[0].trim();
        const b64 = m[2];
        const bytes = Buffer.byteLength(b64, 'base64');
        if (bytes > MEDIA_MAX_BYTES) {
            return res.status(413).json({ error: `Arquivo grande demais (${(bytes/1024/1024).toFixed(1)} MB). Máx ${MEDIA_MAX_BYTES/1024/1024} MB nesta versão.` });
        }
        const id = `media-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        await queryD1(
            `INSERT INTO crm_media (id, folder_id, nome, tipo, mime, tamanho_bytes, data_base64, thumb_base64, legenda_padrao, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [id, folder_id || null, (nome || 'arquivo').trim(), mediaTipoFromMime(mime), mime, bytes, b64, thumb || null, legenda_padrao || null, req.user?.username || null]
        );
        res.status(201).json({ success: true, id });
    } catch (e) {
        console.error('Erro ao salvar mídia:', e);
        res.status(500).json({ error: e.message || 'Erro ao salvar o arquivo.' });
    }
});

app.put('/api/media/:id', async (req, res) => {
    try {
        const cur = await queryD1('SELECT id FROM crm_media WHERE id = ?', [req.params.id]);
        if (!cur || !cur[0]) return res.status(404).json({ error: 'Mídia não encontrada.' });
        const sets = [], params = [];
        if (req.body.nome !== undefined) { sets.push('nome = ?'); params.push(String(req.body.nome).trim() || 'arquivo'); }
        if (req.body.folder_id !== undefined) { sets.push('folder_id = ?'); params.push(req.body.folder_id || null); }
        if (req.body.legenda_padrao !== undefined) { sets.push('legenda_padrao = ?'); params.push(req.body.legenda_padrao || null); }
        if (!sets.length) return res.json({ success: true });
        params.push(req.params.id);
        await queryD1(`UPDATE crm_media SET ${sets.join(', ')} WHERE id = ?`, params);
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao atualizar mídia:', e);
        res.status(500).json({ error: 'Erro ao atualizar.' });
    }
});

app.delete('/api/media/:id', async (req, res) => {
    try {
        await queryD1('DELETE FROM crm_media WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao excluir mídia:', e);
        res.status(500).json({ error: 'Erro ao excluir.' });
    }
});

app.post('/api/media/folders', async (req, res) => {
    try {
        const nome = (req.body.nome || '').trim();
        if (!nome) return res.status(400).json({ error: 'Dê um nome à pasta.' });
        const id = `fold-${Date.now()}`;
        await queryD1('INSERT INTO crm_media_folders (id, nome, parent_id, created_by) VALUES (?, ?, ?, ?)',
            [id, nome, req.body.parent_id || null, req.user?.username || null]);
        res.status(201).json({ success: true, id, nome });
    } catch (e) {
        console.error('Erro ao criar pasta:', e);
        res.status(500).json({ error: 'Erro ao criar a pasta.' });
    }
});

app.put('/api/media/folders/:id', async (req, res) => {
    try {
        const nome = (req.body.nome || '').trim();
        if (!nome) return res.status(400).json({ error: 'Nome inválido.' });
        await queryD1('UPDATE crm_media_folders SET nome = ? WHERE id = ?', [nome, req.params.id]);
        res.json({ success: true, nome });
    } catch (e) {
        console.error('Erro ao renomear pasta:', e);
        res.status(500).json({ error: 'Erro ao renomear.' });
    }
});

app.delete('/api/media/folders/:id', async (req, res) => {
    try {
        // conteúdo volta pra raiz e a pasta some (sem cascata destrutiva)
        await queryD1('UPDATE crm_media SET folder_id = NULL WHERE folder_id = ?', [req.params.id]);
        await queryD1('UPDATE crm_media_folders SET parent_id = NULL WHERE parent_id = ?', [req.params.id]);
        await queryD1('DELETE FROM crm_media_folders WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao excluir pasta:', e);
        res.status(500).json({ error: 'Erro ao excluir a pasta.' });
    }
});

// Compara o texto de uma mensagem recebida com as frases-gatilho de qualquer campanha ativa
// que dependa disso pra identificar a origem — mídia física (QR code, panfleto) E também
// campanhas online (Google/Instagram/Site) cujo destino é o próprio WhatsApp da clínica,
// já que a Meta descarta qualquer UTM colocado num link wa.me (só "phone" e "text" chegam
// até a conversa de verdade). Nesses casos o link já vem com uma frase pré-preenchida
// única por campanha, e é essa frase que aparece na mensagem recebida.
async function matchTriggerCampaign(msgText) {
    try {
        const campaigns = await queryD1(
            "SELECT id, nome, trigger_text FROM crm_campaigns WHERE status = 'ativa' AND trigger_text IS NOT NULL"
        );
        if (!campaigns || campaigns.length === 0) return null;
        const normalized = msgText.trim().toLowerCase();
        return campaigns.find(c => normalized.includes(c.trigger_text.trim().toLowerCase())) || null;
    } catch (e) {
        console.error('Erro ao verificar campanha por frase-gatilho:', e);
        return null;
    }
}

// Busca (e guarda em memória) o número de WhatsApp da clínica direto na Meta,
// pra montar os links wa.me das campanhas sem precisar cadastrar isso à mão.
let cachedClinicWhatsAppNumber = null;
async function getClinicWhatsAppNumber() {
    if (cachedClinicWhatsAppNumber) return cachedClinicWhatsAppNumber;
    const phone_id = process.env.META_WA_PHONE_ID;
    const token = process.env.META_WA_ACCESS_TOKEN;
    if (!phone_id || !token) throw new Error('Credenciais do WhatsApp não configuradas no servidor.');

    const response = await fetch(`https://graph.facebook.com/v20.0/${phone_id}?fields=display_phone_number`, {
        headers: { "Authorization": `Bearer ${token}` }
    });
    const json = await response.json();
    if (!response.ok || !json.display_phone_number) {
        throw new Error(json.error ? json.error.message : 'Não foi possível obter o número do WhatsApp da clínica.');
    }
    // A Meta devolve o número BR sem o 9º dígito do celular (ex.: "+55 84 8262-1850").
    // Um link wa.me com esse número não abre a conversa — precisa do 9 na frente do
    // local. normalizePhoneBR() insere o 9 e garante o DDI 55.
    cachedClinicWhatsAppNumber = normalizePhoneBR(json.display_phone_number);
    return cachedClinicWhatsAppNumber;
}

// ==========================================
// GESTÃO DE CAMPANHAS (Origem de Leads / UTMs)
// ==========================================

// Um link wa.me/api.whatsapp.com só reconhece os parâmetros "phone" e "text" — qualquer
// utm_source/utm_medium/utm_campaign colocado na URL é descartado antes de chegar na
// conversa de verdade. Então pra campanha nenhuma (Google, Instagram, Site ou Físico)
// que aponte pro WhatsApp da própria clínica, a única forma de saber de onde a pessoa
// veio é embutir uma frase-gatilho única no texto pré-preenchido da mensagem.
function isWhatsAppDestino(url) {
    if (!url) return false;
    return /(^|\/\/)(wa\.me|api\.whatsapp\.com)\//i.test(url.trim()) || /^wa\.me\//i.test(url.trim());
}

const CAMPAIGN_CANAIS = ['site', 'instagram', 'google', 'fisico'];

// Onde a campanha leva a pessoa: "whatsapp" (frase-gatilho) ou "pagina" (UTM).
// O canal é só onde ela aparece; qualquer canal pode levar ao WhatsApp.
function campaignLeadsToWhatsApp(canal, destino_tipo, destino_url) {
    if (destino_tipo === 'whatsapp') return true;
    if (destino_tipo === 'pagina') return false;
    return canal === 'fisico' || isWhatsAppDestino(destino_url);
}

// A origem é decidida por "a primeira mensagem contém a frase" e vale a primeira campanha
// que casar. Duas frases em que uma contém a outra deixam a atribuição ambígua.
async function findTriggerConflict(trigger, excludeId) {
    const t = String(trigger || '').trim().toLowerCase();
    if (!t) return null;
    const rows = await queryD1(
        "SELECT id, nome, trigger_text FROM crm_campaigns WHERE status = 'ativa' AND trigger_text IS NOT NULL AND id != ?",
        [excludeId || '']
    );
    return (rows || []).find(r => {
        const other = String(r.trigger_text || '').trim().toLowerCase();
        return other && (other.includes(t) || t.includes(other));
    }) || null;
}

// Monta o link final da campanha a partir dos dados de canal.
async function buildCampaignLink(canal, { nome, trigger_text, destino_url, destino_tipo, utm_source, utm_medium, utm_campaign }) {
    if (campaignLeadsToWhatsApp(canal, destino_tipo, destino_url)) {
        const finalTrigger = (trigger_text && trigger_text.trim()) || `Olá! Vim de: ${nome}`;
        const number = await getClinicWhatsAppNumber();
        return { link: `https://wa.me/${number}?text=${encodeURIComponent(finalTrigger)}`, trigger_text: finalTrigger };
    }

    if (!destino_url) {
        throw new Error('URL de destino é obrigatória para campanhas online.');
    }
    const finalSource = utm_source || canal;
    const finalMedium = utm_medium || (canal === 'site' ? 'organic' : 'cpc');
    const finalCampaign = utm_campaign || nome.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

    const urlObj = new URL(destino_url);
    urlObj.searchParams.set('utm_source', finalSource);
    urlObj.searchParams.set('utm_medium', finalMedium);
    urlObj.searchParams.set('utm_campaign', finalCampaign);

    return { link: urlObj.toString(), utm_source: finalSource, utm_medium: finalMedium, utm_campaign: finalCampaign };
}

function slugify(text) {
    return text.toLowerCase()
        .normalize('NFD')
        .replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')
        .slice(0, 40);
}

async function generateUniqueSlug(nome) {
    const base = slugify(nome) || 'campanha';
    for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = attempt === 0 ? base : `${base}-${Math.random().toString(36).slice(2, 6)}`;
        const existing = await queryD1('SELECT id FROM crm_campaigns WHERE slug = ?', [candidate]);
        if (!existing || existing.length === 0) return candidate;
    }
    return `${base}-${Date.now().toString(36)}`;
}

// O link curto (/r/:slug) só serve pra contar scan/clique antes de mandar pro WhatsApp —
// mas ele PRECISA estar num domínio público de verdade, porque quem escaneia o QR faz isso
// do próprio celular. Se o admin está acessando via localhost (dev local na própria máquina)
// ou o cloudflared (que muda de endereço toda vez que reinicia), gerar o link curto em cima
// desse endereço quebraria assim que a pessoa tentasse abrir de fora. Nesses casos, usa o
// link direto pro WhatsApp mesmo (sem o hop de contagem) — a origem continua funcionando
// normalmente via a frase-gatilho, só perde a métrica extra de "quantos escanearam".
function isStablePublicHost(req) {
    const host = (req.get('host') || '').split(':')[0].toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
    if (host.endsWith('.trycloudflare.com')) return false;
    return true;
}

// ?dias=N limita leads e cliques aos últimos N dias (sem o parâmetro: todo o período).
// Três consultas agregadas no total (antes eram 4 por campanha), o que importa no plano
// gratuito da hospedagem. Além das campanhas, devolve "origens": todos os leads do período
// agrupados pela origem, para a Visão geral comparar campanhas, anúncios e orgânico.
app.get('/api/campaigns', async (req, res) => {
    try {
        const diasNum = parseInt(req.query.dias, 10);
        const dias = Number.isFinite(diasNum) ? Math.min(Math.max(diasNum, 1), 3650) : null;
        const leadsWhere = dias ? `WHERE created_at >= datetime('now', '-${dias} days')` : '';
        const clicksWhere = dias ? `WHERE clicked_at >= datetime('now', '-${dias} days')` : '';

        const [campaigns, origens, clicks] = await Promise.all([
            queryD1('SELECT * FROM crm_campaigns ORDER BY created_at DESC'),
            queryD1(`
                SELECT
                    COALESCE(NULLIF(TRIM(origem), ''), 'Sem origem') as origem,
                    COUNT(*) as leads,
                    SUM(CASE WHEN column_id = 'col-agendado' THEN 1 ELSE 0 END) as agendados,
                    SUM(CASE WHEN column_id = 'col-ganho' THEN 1 ELSE 0 END) as ganhos,
                    COALESCE(SUM(CASE WHEN column_id IN ('col-ganho', 'col-agendado') THEN valor_recebido ELSE 0 END), 0) as receita
                FROM leads ${leadsWhere}
                GROUP BY 1
                ORDER BY leads DESC`),
            queryD1(`SELECT campaign_id, COUNT(*) as total FROM crm_campaign_clicks ${clicksWhere} GROUP BY campaign_id`)
        ]);

        const byOrigem = new Map((origens || []).map(o => [o.origem, o]));
        const clicksById = new Map((clicks || []).map(c => [c.campaign_id, c.total]));
        const baseUrl = `${req.protocol}://${req.get('host')}`;
        const canUseShortLink = isStablePublicHost(req);

        const withStats = (campaigns || []).map((c) => {
            // Casa tanto pelo nome da campanha (frase-gatilho, atribuição manual)
            // quanto pelo utm_campaign (o que o site manda quando segue o snippet de integração).
            const keys = [...new Set([c.nome, c.utm_campaign].filter(Boolean))];
            const sum = (field) => keys.reduce((s, k) => s + (Number(byOrigem.get(k)?.[field]) || 0), 0);

            const leads_count = sum('leads');
            const agendados_count = sum('agendados');
            const convertidos_count = sum('ganhos');
            const valor_gerado = sum('receita');
            const clicks_count = clicksById.get(c.id) || 0;
            const valor_investido = parseFloat(c.valor_investido) || 0;

            return {
                ...c,
                destino_tipo: c.trigger_text ? 'whatsapp' : 'pagina',
                leads_count,
                agendados_count,
                convertidos_count,
                valor_gerado,
                clicks_count,
                cpl: leads_count > 0 && valor_investido > 0 ? (valor_investido / leads_count) : null,
                roi: valor_investido > 0 ? ((valor_gerado - valor_investido) / valor_investido) * 100 : null,
                short_link: (c.slug && canUseShortLink) ? `${baseUrl}/r/${c.slug}` : null
            };
        });

        res.json({ campaigns: withStats, origens: origens || [], periodo_dias: dias });
    } catch (e) {
        console.error('Erro ao listar campanhas:', e);
        res.status(500).json({ error: 'Erro interno ao listar campanhas.' });
    }
});

app.post('/api/campaigns', async (req, res) => {
    try {
        const { nome, canal, trigger_text, destino_url, destino_tipo, utm_source, utm_medium, utm_campaign, valor_investido } = req.body;

        if (!nome || !canal) {
            return res.status(400).json({ error: 'Nome e canal da campanha são obrigatórios.' });
        }
        if (!CAMPAIGN_CANAIS.includes(canal)) {
            return res.status(400).json({ error: 'Canal inválido.' });
        }

        const id = `camp-${Date.now()}`;
        const slug = await generateUniqueSlug(nome);
        const built = await buildCampaignLink(canal, { nome, trigger_text, destino_url, destino_tipo, utm_source, utm_medium, utm_campaign });
        if (built.trigger_text !== undefined) {
            const conflict = await findTriggerConflict(built.trigger_text, null);
            if (conflict) {
                return res.status(400).json({ error: `A frase-gatilho se confunde com a da campanha "${conflict.nome}" ("${conflict.trigger_text}"). Use uma frase diferente.` });
            }
        }
        const investido = parseFloat(valor_investido) || 0;

        if (built.trigger_text !== undefined) {
            // Canal físico OU um canal online (Google/Instagram/Site) cujo destino é o
            // próprio WhatsApp — os dois usam frase-gatilho em vez de UTM pra identificar a origem.
            await queryD1(
                'INSERT INTO crm_campaigns (id, nome, canal, trigger_text, destino_url, link, slug, valor_investido, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [id, nome, canal, built.trigger_text, destino_url || null, built.link, slug, investido, req.user?.username || null]
            );
        } else {
            await queryD1(
                'INSERT INTO crm_campaigns (id, nome, canal, destino_url, utm_source, utm_medium, utm_campaign, link, slug, valor_investido, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [id, nome, canal, destino_url, built.utm_source, built.utm_medium, built.utm_campaign, built.link, slug, investido, req.user?.username || null]
            );
        }

        const [created] = await queryD1('SELECT * FROM crm_campaigns WHERE id = ?', [id]);
        res.status(201).json({ campaign: created });
    } catch (e) {
        console.error('Erro ao criar campanha:', e);
        res.status(400).json({ error: e.message || 'Erro ao criar campanha.' });
    }
});

app.put('/api/campaigns/:id', async (req, res) => {
    try {
        const existingRows = await queryD1('SELECT * FROM crm_campaigns WHERE id = ?', [req.params.id]);
        if (!existingRows || existingRows.length === 0) {
            return res.status(404).json({ error: 'Campanha não encontrada.' });
        }
        const existing = existingRows[0];
        const { nome, canal, trigger_text, destino_url, destino_tipo, utm_source, utm_medium, utm_campaign, valor_investido } = req.body;

        if (!nome) {
            return res.status(400).json({ error: 'Nome da campanha é obrigatório.' });
        }
        // O canal é só onde a campanha aparece; pode mudar sem quebrar o link.
        const finalCanal = canal && CAMPAIGN_CANAIS.includes(canal) ? canal : existing.canal;

        const built = await buildCampaignLink(finalCanal, { nome, trigger_text, destino_url, destino_tipo, utm_source, utm_medium, utm_campaign });
        const investido = valor_investido !== undefined ? (parseFloat(valor_investido) || 0) : (parseFloat(existing.valor_investido) || 0);

        if (built.trigger_text !== undefined) {
            const conflict = await findTriggerConflict(built.trigger_text, req.params.id);
            if (conflict) {
                return res.status(400).json({ error: `A frase-gatilho se confunde com a da campanha "${conflict.nome}" ("${conflict.trigger_text}"). Use uma frase diferente.` });
            }
            await queryD1(
                'UPDATE crm_campaigns SET nome = ?, canal = ?, trigger_text = ?, destino_url = ?, utm_source = NULL, utm_medium = NULL, utm_campaign = NULL, link = ?, valor_investido = ? WHERE id = ?',
                [nome, finalCanal, built.trigger_text, isWhatsAppDestino(destino_url) ? destino_url : null, built.link, investido, req.params.id]
            );
        } else {
            await queryD1(
                'UPDATE crm_campaigns SET nome = ?, canal = ?, destino_url = ?, utm_source = ?, utm_medium = ?, utm_campaign = ?, trigger_text = NULL, link = ?, valor_investido = ? WHERE id = ?',
                [nome, finalCanal, destino_url, built.utm_source, built.utm_medium, built.utm_campaign, built.link, investido, req.params.id]
            );
        }

        // Recadastra os leads que já estavam ligados ao nome/UTM antigos da campanha —
        // sem isso, renomear uma campanha "perde" o histórico de leads já atribuídos
        // a ela (eles ficam com o nome velho gravado, órfãos, e a campanha zera).
        const oldAttributionValues = [existing.nome, existing.utm_campaign].filter(v => v && v !== nome);
        if (oldAttributionValues.length > 0) {
            const placeholders = oldAttributionValues.map(() => '?').join(', ');
            await queryD1(`UPDATE leads SET origem = ? WHERE origem IN (${placeholders})`, [nome, ...oldAttributionValues]);
        }

        const [updated] = await queryD1('SELECT * FROM crm_campaigns WHERE id = ?', [req.params.id]);
        res.json({ campaign: updated });
    } catch (e) {
        console.error('Erro ao editar campanha:', e);
        res.status(400).json({ error: e.message || 'Erro ao editar campanha.' });
    }
});

app.patch('/api/campaigns/:id/status', async (req, res) => {
    try {
        const { status } = req.body;
        if (!['ativa', 'arquivada'].includes(status)) {
            return res.status(400).json({ error: 'Status inválido.' });
        }
        await queryD1('UPDATE crm_campaigns SET status = ? WHERE id = ?', [status, req.params.id]);
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao atualizar status da campanha:', e);
        res.status(500).json({ error: 'Erro interno ao atualizar campanha.' });
    }
});

app.delete('/api/campaigns/:id', async (req, res) => {
    try {
        await queryD1('DELETE FROM crm_campaigns WHERE id = ?', [req.params.id]);
        await queryD1('DELETE FROM crm_campaign_clicks WHERE campaign_id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao excluir campanha:', e);
        res.status(500).json({ error: 'Erro interno ao excluir campanha.' });
    }
});

app.get('/api/campaigns/:id/qrcode', async (req, res) => {
    try {
        const rows = await queryD1('SELECT link, nome, slug FROM crm_campaigns WHERE id = ?', [req.params.id]);
        if (!rows || rows.length === 0) {
            return res.status(404).json({ error: 'Campanha não encontrada.' });
        }
        // Usa o link curto (que conta scans) só quando o domínio atual é público e estável —
        // senão o QR ficaria apontando pra um endereço que não existe fora desta máquina.
        const target = (rows[0].slug && isStablePublicHost(req)) ? `${req.protocol}://${req.get('host')}/r/${rows[0].slug}` : rows[0].link;
        const buffer = await QRCode.toBuffer(target, { width: 1000, margin: 2 });
        res.set('Content-Type', 'image/png');
        res.send(buffer);
    } catch (e) {
        console.error('Erro ao gerar QR code:', e);
        res.status(500).json({ error: 'Erro interno ao gerar QR code.' });
    }
});

// Export CSV dos leads agrupados por origem/campanha (não exige autenticação de admin
// pra manter simples, mas fica sob o mesmo requireAuth geral do /api).
app.get('/api/campaigns/export-leads', async (req, res) => {
    try {
        const rows = await queryD1("SELECT nome, telefone, origem, column_id, valor_recebido, created_at FROM leads ORDER BY origem, created_at DESC");
        const header = 'Nome,Telefone,Origem,Status,Valor Recebido,Criado em\n';
        const csvBody = (rows || []).map(r => {
            const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
            return [esc(r.nome), esc(r.telefone), esc(r.origem || 'Não informado'), esc(r.column_id), esc(r.valor_recebido || 0), esc(r.created_at)].join(',');
        }).join('\n');

        res.set('Content-Type', 'text/csv; charset=utf-8');
        res.set('Content-Disposition', 'attachment; filename="leads_por_origem.csv"');
        res.send('﻿' + header + csvBody);
    } catch (e) {
        console.error('Erro ao exportar leads por origem:', e);
        res.status(500).json({ error: 'Erro interno ao exportar leads.' });
    }
});

// Lista de clientes pra subir como Público Personalizado na Meta (semente pro
// Lookalike de "quem qualifica"). Só telefone + email, sem hash — o próprio
// uploader da Meta (Anúncios > Públicos > Lista de clientes) normaliza e
// faz o hash no navegador dela. ?dias=N limita a janela (default 180).
app.get('/api/leads/export-qualificados-meta', async (req, res) => {
    if (!(req.user && (req.user.role === 'admin' || req.user.username === 'admin'))) {
        return res.status(403).json({ error: 'Só admin.' });
    }
    try {
        const dias = Math.min(Math.max(parseInt(req.query.dias, 10) || 180, 1), 3650);
        // qualificado_em é TRANSITÓRIO — zera assim que um atendente assume a
        // conversa (ou ela volta pra IA). Pra pegar todo lead que já foi
        // qualificado ALGUMA vez, o histórico de verdade é crm_lead_events
        // (permanente, nunca apagado), não a coluna na tabela leads.
        const rows = await queryD1(
            `SELECT DISTINCT l.telefone, l.email
             FROM leads l
             JOIN crm_lead_events e ON e.lead_id = l.id
             WHERE e.tipo = 'lead_qualificado_ia'
               AND e.created_at > datetime('now', '-${dias} days')
               AND l.telefone IS NOT NULL AND l.telefone != ''`
        );
        const header = 'phone,email\n';
        const csvBody = (rows || []).map(r => {
            const tel = String(r.telefone || '').replace(/\D/g, '');
            const phone = tel ? '+' + tel : '';
            const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
            return [esc(phone), esc(r.email || '')].join(',');
        }).join('\n');

        res.set('Content-Type', 'text/csv; charset=utf-8');
        res.set('Content-Disposition', 'attachment; filename="leads-qualificados-meta.csv"');
        res.send('﻿' + header + csvBody);
    } catch (e) {
        console.error('Erro ao exportar leads qualificados pra Meta:', e);
        res.status(500).json({ error: 'Erro interno ao exportar.' });
    }
});

// Relatório de anúncios Meta (Click-to-WhatsApp): agrupa por "origem" (que já
// vem como "Meta Ads: <título do anúncio>" desde o webhook) todo lead que tem
// ctwa_clid — ou seja, veio de um clique real rastreado, não de mensagem
// orgânica. 1 SELECT agregado só, nada de N+1 por anúncio.
app.get('/api/meta-ads/report', async (req, res) => {
    try {
        const rows = await queryD1(`
            SELECT
                origem,
                COUNT(*) as leads,
                SUM(CASE WHEN column_id = 'col-agendado' THEN 1 ELSE 0 END) as agendados,
                SUM(CASE WHEN column_id = 'col-ganho' THEN 1 ELSE 0 END) as ganhos,
                COALESCE(SUM(CASE WHEN column_id IN ('col-ganho','col-agendado') THEN valor_recebido ELSE 0 END), 0) as receita,
                SUM(capi_lead_sent) as capi_lead_ok,
                SUM(capi_schedule_sent) as capi_schedule_ok,
                SUM(capi_purchase_sent) as capi_purchase_ok
            FROM leads
            WHERE ctwa_clid IS NOT NULL AND ctwa_clid != ''
            GROUP BY origem
            ORDER BY leads DESC
        `);
        res.json({ anuncios: rows || [] });
    } catch (e) {
        console.error('Erro no relatório de anúncios Meta:', e);
        res.status(500).json({ error: 'Erro interno.' });
    }
});

// Link curto público (impresso em panfletos/QR) — registra o "scan" antes de
// redirecionar, pra dar visibilidade de quantas pessoas viram a mídia física
// mesmo quando não chegam a mandar mensagem.
app.get('/r/:slug', shortLinkLimiter, async (req, res) => {
    try {
        const rows = await queryD1('SELECT id, link FROM crm_campaigns WHERE slug = ?', [req.params.slug]);
        if (!rows || rows.length === 0) {
            return res.status(404).send('Link não encontrado.');
        }
        const campaign = rows[0];
        queryD1('INSERT INTO crm_campaign_clicks (id, campaign_id) VALUES (?, ?)', [`clk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, campaign.id]).catch(() => {});
        res.redirect(302, campaign.link);
    } catch (e) {
        console.error('Erro ao processar link curto:', e);
        res.status(500).send('Erro interno.');
    }
});

// ==========================================
// BUSCA DE PACIENTES POR NOME (Ao Vivo)
// ==========================================

app.get('/api/buscar-paciente', async (req, res) => {
    const { nome } = req.query;
    if (!nome || nome.trim().length < 2) {
        return res.json({ pacientes: [] });
    }

    const AMIGO_API_TOKEN = await getAmigoToken(req.query.unidade_id);
    if (!AMIGO_API_TOKEN) return res.status(500).json({ error: 'Token não configurado' });

    const headers = { 'Authorization': `Bearer ${AMIGO_API_TOKEN}` };
    const nomeLower = nome.trim().toLowerCase();

    // Monta as janelas de busca: últimos 6 meses em blocos de 30 dias (em paralelo)
    const hoje = new Date();
    const janelas = [];
    for (let i = 0; i < 6; i++) {
        const fim = new Date(hoje);
        fim.setMonth(hoje.getMonth() - i);
        const inicio = new Date(fim);
        inicio.setDate(1);
        janelas.push({
            start: inicio.toISOString().split('T')[0],
            end: fim.toISOString().split('T')[0]
        });
    }

    try {
        // Busca todos os meses em paralelo para ser rápido
        const respostas = await Promise.all(
            janelas.map(j =>
                fetch(`https://amigobot-api.amigoapp.com.br/attendances?start_date=${j.start}&end_date=${j.end}&status=ALL`, { headers })
                    .then(r => r.json())
                    .catch(() => ({ data: [] }))
            )
        );

        // Extrai e filtra pacientes pelo nome pesquisado
        const vistos = new Set();
        const pacientes = [];

        for (const resp of respostas) {
            for (const att of (resp.data || [])) {
                if (!att.patient || !att.patient.name) continue;
                const id = att.patient.id;
                if (vistos.has(id)) continue;
                if (!att.patient.name.toLowerCase().includes(nomeLower)) continue;
                vistos.add(id);
                pacientes.push({
                    id: att.patient.id,
                    nome: att.patient.name,
                    telefone: att.patient.cellphone || att.patient.contact_cellphone || '',
                    email: att.patient.email || '',
                    born: att.patient.born || att.patient.birthdate || ''
                });
            }
        }

        res.json({ pacientes });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Inicializar Tabelas
app.post('/api/init-db', async (req, res) => {
    try {
        await queryD1(`
            CREATE TABLE IF NOT EXISTS wa_messages (
                id TEXT PRIMARY KEY,
                phone TEXT NOT NULL,
                direction TEXT NOT NULL,
                message TEXT,
                status TEXT,
                timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS wa_quick_replies (
                id TEXT PRIMARY KEY,
                shortcut TEXT NOT NULL,
                title TEXT NOT NULL,
                content TEXT NOT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS wa_template_sends (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                phone TEXT NOT NULL,
                template_name TEXT NOT NULL,
                sent_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
        `);

        await queryD1(`
            CREATE TABLE IF NOT EXISTS mensagens_enviadas (
                id TEXT PRIMARY KEY,
                paciente_id TEXT NOT NULL,
                tipo TEXT,
                data_envio DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        `);
        
        // Removed DROP TABLE IF EXISTS leads to prevent data loss
        
        await queryD1(`
            CREATE TABLE IF NOT EXISTS leads (
                id TEXT PRIMARY KEY,
                nome TEXT NOT NULL,
                telefone TEXT,
                origem TEXT,
                born TEXT,
                owner_id TEXT,
                column_id TEXT DEFAULT 'col-entrada',
                fb_click_id TEXT,
                email TEXT,
                notas TEXT,
                tags TEXT,
                valor_recebido REAL,
                orcamento TEXT,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        `);

        // Públicos salvos: recortes de leads (por responsável, origem e período de
        // entrada) definidos no Kanban e reaproveitados no disparo de campanhas.
        await queryD1(`
            CREATE TABLE IF NOT EXISTS lead_audiences (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                owner_id TEXT,
                origem TEXT,
                date_start TEXT,
                date_end TEXT,
                has_schedule INTEGER DEFAULT 0,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        `);

        // Tentativa de adicionar as colunas caso a tabela já exista (ignora o erro se já existirem)
        try { await queryD1('ALTER TABLE leads ADD COLUMN fb_click_id TEXT'); } catch(e) {}
        try { await queryD1('ALTER TABLE leads ADD COLUMN email TEXT'); } catch(e) {}
        try { await queryD1('ALTER TABLE leads ADD COLUMN notas TEXT'); } catch(e) {}
        try { await queryD1('ALTER TABLE leads ADD COLUMN tags TEXT'); } catch(e) {}
        try { await queryD1('ALTER TABLE leads ADD COLUMN valor_recebido REAL'); } catch(e) {}
        try { await queryD1('ALTER TABLE leads ADD COLUMN orcamento TEXT'); } catch(e) {}
        try { await queryD1('ALTER TABLE leads ADD COLUMN assigned_at DATETIME'); } catch(e) {}
        // Data em que o valor (orçamento/venda) passou a existir — o dashboard usa essa
        // data pra filtrar receita por período, não o created_at (que é de quando o lead
        // entrou no CRM, podendo ser bem antes do valor ter sido definido).
        try { await queryD1('ALTER TABLE leads ADD COLUMN data_valor DATETIME'); } catch(e) {}
        // Proteção anti-bloqueio: lead que optou por não receber disparos de campanha/marketing
        try { await queryD1('ALTER TABLE leads ADD COLUMN campaign_opt_out INTEGER DEFAULT 0'); } catch(e) {}
        try { await queryD1('ALTER TABLE leads ADD COLUMN cpf TEXT'); } catch(e) {}
        try { await queryD1('ALTER TABLE leads ADD COLUMN endereco TEXT'); } catch(e) {}
        // Click-to-WhatsApp: id do clique do anúncio (vem no referral do webhook) + cópia
        // do referral. As flags capi_*_sent garantem que cada evento sai UMA vez por lead.
        try { await queryD1('ALTER TABLE leads ADD COLUMN ctwa_clid TEXT'); } catch(e) {}
        try { await queryD1('ALTER TABLE leads ADD COLUMN ad_referral TEXT'); } catch(e) {}
        try { await queryD1('ALTER TABLE leads ADD COLUMN capi_lead_sent INTEGER DEFAULT 0'); } catch(e) {}
        try { await queryD1('ALTER TABLE leads ADD COLUMN capi_schedule_sent INTEGER DEFAULT 0'); } catch(e) {}
        try { await queryD1('ALTER TABLE leads ADD COLUMN capi_purchase_sent INTEGER DEFAULT 0'); } catch(e) {}

        await queryD1(`
            CREATE TABLE IF NOT EXISTS crm_users (
                username TEXT PRIMARY KEY,
                password TEXT NOT NULL,
                role TEXT DEFAULT 'user',
                must_change_password INTEGER DEFAULT 0
            )
        `);
        try { await queryD1('ALTER TABLE crm_users ADD COLUMN must_change_password INTEGER DEFAULT 0'); } catch(e) {}

        // Seed inicial com senha já em hash e troca obrigatória no primeiro acesso
        // (só é inserido em instalações novas — INSERT OR IGNORE não afeta contas já existentes).
        const seedAdminHash = await bcrypt.hash('admin123', 12);
        const seedCarolHash = await bcrypt.hash('carol123', 12);
        await queryD1('INSERT OR IGNORE INTO crm_users (username, password, role, must_change_password) VALUES (?, ?, ?, 1)', ['admin', seedAdminHash, 'admin']);
        await queryD1('INSERT OR IGNORE INTO crm_users (username, password, role, must_change_password) VALUES (?, ?, ?, 1)', ['carol', seedCarolHash, 'user']);
        
        await queryD1(`
            CREATE TABLE IF NOT EXISTS agendamentos_financeiro (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                lead_id TEXT,
                data_agendamento TEXT,
                nome_paciente TEXT,
                procedimento TEXT,
                unidade TEXT,
                origem TEXT,
                valor_primario TEXT,
                valor_secundario TEXT,
                status_pagamento TEXT,
                agendado_por TEXT,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        `);
        try { await queryD1('ALTER TABLE agendamentos_financeiro ADD COLUMN lead_id TEXT'); } catch(e) {}
        try { await queryD1('ALTER TABLE agendamentos_financeiro ADD COLUMN attendance_id TEXT'); } catch(e) {}
        
        await queryD1(`
            CREATE TABLE IF NOT EXISTS crm_notifications (
                id TEXT PRIMARY KEY,
                message TEXT NOT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        `);
        
        res.json({ success: true, message: "Tabelas inicializadas com sucesso no D1" });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Registrar que uma mensagem foi enviada
app.post('/api/mensagens', async (req, res) => {
    const { paciente_id, tipo } = req.body;
    const id = Date.now().toString();
    try {
        await queryD1(
            'INSERT INTO mensagens_enviadas (id, paciente_id, tipo) VALUES (?, ?, ?)', 
            [id, String(paciente_id), tipo]
        );
        res.json({ success: true });
    } catch (e) {
        console.error(e);
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ==== ROTAS DE LOGIN ====
app.post('/api/login', loginLimiter, async (req, res) => {
    const { username, password } = req.body;
    const cleanUsername = (username || '').trim().toLowerCase();
    const cleanPassword = (password || '').trim();
    try {
        const rows = await queryD1('SELECT * FROM crm_users WHERE LOWER(username) = ?', [cleanUsername]);
        const dbUser = rows && rows[0];
        if (!dbUser) {
            return res.status(401).json({ error: 'Usuário ou senha inválidos' });
        }

        const storedPassword = dbUser.password || '';
        const isHashed = /^\$2[aby]\$/.test(storedPassword);
        let validPassword;

        if (isHashed) {
            validPassword = await bcrypt.compare(cleanPassword, storedPassword);
        } else {
            // Conta antiga com senha em texto puro: valida por igualdade e,
            // se bater, faz o upgrade automático para hash nesse exato login.
            validPassword = cleanPassword === storedPassword;
            if (validPassword) {
                // Conta que ainda estava na senha em texto puro (ex.: admin/carol da instalação original):
                // migra para hash agora e força a troca no próximo passo, já que a senha atual é previsível.
                const upgradedHash = await bcrypt.hash(cleanPassword, 12);
                await queryD1('UPDATE crm_users SET password = ?, must_change_password = 1 WHERE username = ?', [upgradedHash, dbUser.username]);
                dbUser.must_change_password = 1;
            }
        }

        if (!validPassword) {
            return res.status(401).json({ error: 'Usuário ou senha inválidos' });
        }

        const user = { username: dbUser.username, role: dbUser.role };
        const token = jwt.sign(user, process.env.JWT_SECRET, { expiresIn: '12h' });
        res.cookie('crm_token', token, {
            httpOnly: true,
            sameSite: 'lax',
            secure: !!process.env.VERCEL || process.env.NODE_ENV === 'production',
            maxAge: 12 * 60 * 60 * 1000
        });

        await queryD1('UPDATE crm_users SET last_seen_at = CURRENT_TIMESTAMP WHERE username = ?', [dbUser.username]);

        // Avisa o resto da equipe que esse atendente entrou — reaproveita o sino
        // de notificações que todo mundo já tem aberto e faz polling.
        try {
            const who = dbUser.display_name || dbUser.username;
            const loginMessage = `${who} entrou no sistema`;

            // Evita duplicar a notificação se o login disparar mais de uma vez em
            // pouco tempo (duplo clique, refresh, aba nova) — mesma pessoa, mesma
            // mensagem, últimos 2 minutos.
            const recent = await queryD1(
                `SELECT id FROM crm_notifications WHERE message = ? AND created_at > datetime('now', '-2 minutes') LIMIT 1`,
                [loginMessage]
            );

            if (!recent || recent.length === 0) {
                await queryD1(
                    'INSERT INTO crm_notifications (id, message, created_at, avatar_url, actor_username) VALUES (?, ?, CURRENT_TIMESTAMP, ?, ?)',
                    [`login-${dbUser.username}-${Date.now()}`, loginMessage, dbUser.avatar_url || null, dbUser.username]
                );
                await sendPushToAll('CRM', loginMessage).catch(() => {});
            }
        } catch (e) {
            console.error('Erro ao registrar notificação de login:', e);
        }

        res.json({
            success: true,
            user: { ...user, display_name: dbUser.display_name || '', avatar_url: dbUser.avatar_url || '' },
            mustChangePassword: !!dbUser.must_change_password
        });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

app.post('/api/logout', (req, res) => {
    res.clearCookie('crm_token');
    res.json({ success: true });
});

// Troca de senha — a identidade vem sempre da sessão (req.user), nunca do body.
app.post('/api/change-password', async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    if (!newPassword || String(newPassword).trim().length < 6) {
        return res.status(400).json({ error: 'A nova senha precisa ter pelo menos 6 caracteres.' });
    }
    try {
        const username = req.user.username;
        const rows = await queryD1('SELECT * FROM crm_users WHERE username = ?', [username]);
        const dbUser = rows && rows[0];
        if (!dbUser) return res.status(404).json({ error: 'Usuário não encontrado.' });

        const storedPassword = dbUser.password || '';
        const isHashed = /^\$2[aby]\$/.test(storedPassword);
        const currentValid = isHashed
            ? await bcrypt.compare(String(currentPassword || ''), storedPassword)
            : String(currentPassword || '').trim() === storedPassword;

        if (!currentValid) {
            return res.status(401).json({ error: 'Senha atual incorreta.' });
        }

        const newHash = await bcrypt.hash(String(newPassword).trim(), 12);
        await queryD1('UPDATE crm_users SET password = ?, must_change_password = 0 WHERE username = ?', [newHash, username]);
        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ==== PERFIL DO ATENDENTE ====
// A identidade vem sempre da sessão (req.user.username), nunca do body.
app.put('/api/me', async (req, res) => {
    const { display_name, avatar_url } = req.body;

    if (display_name !== undefined && String(display_name).length > 80) {
        return res.status(400).json({ error: 'Nome de exibição muito longo (máximo 80 caracteres).' });
    }
    // ~500KB em base64 é suficiente para uma foto de perfil pequena já redimensionada no navegador.
    if (avatar_url !== undefined && String(avatar_url).length > 500000) {
        return res.status(400).json({ error: 'Imagem muito grande. Escolha uma foto menor.' });
    }

    try {
        const updates = [];
        const params = [];
        if (display_name !== undefined) { updates.push('display_name = ?'); params.push(String(display_name).trim()); }
        if (avatar_url !== undefined) { updates.push('avatar_url = ?'); params.push(avatar_url); }

        if (updates.length > 0) {
            params.push(req.user.username);
            await queryD1(`UPDATE crm_users SET ${updates.join(', ')} WHERE username = ?`, params);
        }

        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Mapa username -> nome de exibição, disponível para qualquer usuário logado
// (não só admin) para resolver "responsável" no Kanban sem expor senha/role de todo mundo.
app.get('/api/users/display-names', async (req, res) => {
    try {
        const rows = await queryD1('SELECT username, display_name FROM crm_users');
        const map = {};
        (rows || []).forEach(r => { map[r.username] = r.display_name || r.username; });
        res.json(map);
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Heartbeat de presença — o front chama isso periodicamente enquanto a aba está aberta.
app.post('/api/heartbeat', async (req, res) => {
    try {
        await queryD1('UPDATE crm_users SET last_seen_at = CURRENT_TIMESTAMP WHERE username = ?', [req.user.username]);
        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Status online/offline + "visto por último" de toda a equipe.
app.get('/api/users/presence', async (req, res) => {
    try {
        const rows = await queryD1('SELECT username, display_name, avatar_url, last_seen_at FROM crm_users ORDER BY username ASC');
        const now = Date.now();
        const presence = (rows || []).map(r => {
            const lastSeenMs = r.last_seen_at ? new Date(r.last_seen_at.replace(' ', 'T') + 'Z').getTime() : null;
            const online = lastSeenMs ? (now - lastSeenMs) < ONLINE_THRESHOLD_MS : false;
            return {
                username: r.username,
                display_name: r.display_name || r.username,
                avatar_url: r.avatar_url || '',
                last_seen_at: r.last_seen_at || null,
                online
            };
        });
        res.json(presence);
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ==== ROTAS DE GESTÃO DE USUÁRIOS (ADMIN) ====
app.get('/api/users', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem ver a lista de usuários.' });
    }
    try {
        const rows = await queryD1('SELECT username, role, display_name FROM crm_users ORDER BY username ASC');
        res.json(rows || []);
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

app.post('/api/users', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem criar usuários.' });
    }
    const { username, password, role } = req.body;
    try {
        // Verifica se já existe
        const existing = await queryD1('SELECT username FROM crm_users WHERE username = ?', [username]);
        if (existing && existing.length > 0) {
            return res.status(400).json({ error: 'Usuário já existe' });
        }
        const hash = await bcrypt.hash(String(password || ''), 12);
        await queryD1('INSERT INTO crm_users (username, password, role, must_change_password) VALUES (?, ?, ?, 1)', [username, hash, role]);
        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

app.put('/api/users/:username', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem editar usuários.' });
    }
    const { username } = req.params;
    const { display_name, role, password } = req.body;

    if (role !== undefined && !['user', 'admin'].includes(role)) {
        return res.status(400).json({ error: 'Cargo inválido.' });
    }
    if (username === 'admin' && role !== undefined && role !== 'admin') {
        return res.status(400).json({ error: 'Não é possível remover o cargo de administrador do usuário principal.' });
    }
    if (display_name !== undefined && String(display_name).length > 80) {
        return res.status(400).json({ error: 'Nome de exibição muito longo (máximo 80 caracteres).' });
    }
    if (password !== undefined && String(password) !== '' && String(password).trim().length < 6) {
        return res.status(400).json({ error: 'A nova senha precisa ter pelo menos 6 caracteres.' });
    }

    try {
        const existing = await queryD1('SELECT username FROM crm_users WHERE username = ?', [username]);
        if (!existing || existing.length === 0) {
            return res.status(404).json({ error: 'Usuário não encontrado.' });
        }

        const updates = [];
        const params = [];
        if (display_name !== undefined) { updates.push('display_name = ?'); params.push(String(display_name).trim()); }
        if (role !== undefined) { updates.push('role = ?'); params.push(role); }
        if (password !== undefined && String(password) !== '') {
            const hash = await bcrypt.hash(String(password).trim(), 12);
            updates.push('password = ?'); params.push(hash);
            updates.push('must_change_password = ?'); params.push(1);
        }

        if (updates.length === 0) {
            return res.json({ success: true });
        }

        params.push(username);
        await queryD1(`UPDATE crm_users SET ${updates.join(', ')} WHERE username = ?`, params);
        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

app.delete('/api/users/:username', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem excluir usuários.' });
    }
    const { username } = req.params;
    if (username === 'admin') {
        return res.status(400).json({ error: 'Não é possível excluir o administrador principal' });
    }
    try {
        await queryD1('DELETE FROM crm_users WHERE username = ?', [username]);
        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ==== ROTAS DE NOTIFICAÇÕES ====
app.get('/api/notifications', async (req, res) => {
    try {
        // Poda oportunista: a tabela só era limpa manualmente (/api/clear-notif) e
        // crescia sem limite, então cada poll relia centenas de linhas pra devolver
        // 50. Aqui, ~1 em cada 20 chamadas, remove o que passou de 30 dias.
        if (Math.random() < 0.05) {
            queryD1("DELETE FROM crm_notifications WHERE created_at < datetime('now', '-30 days')").catch(() => {});
        }
        // Não mostra pra própria pessoa a notificação de uma ação que ela mesma
        // disparou (ex.: "Você entrou no sistema" ao fazer login).
        const rows = await queryD1(
            `SELECT * FROM crm_notifications
             WHERE actor_username IS NULL OR actor_username != ?
             ORDER BY created_at DESC LIMIT 50`,
            [req.user?.username || '']
        );
        res.json(rows || []);
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ---- Notificação "lead respondeu" (uma por lead, sempre atualizada) ----
// kind = tipo; count = quantas mensagens desde a última vez que alguém abriu a
// conversa; extra = JSON {nome, preview, responsavel}. Lazy pelo mesmo motivo
// do ensureCapiColumns (o ALTER do boot nem sempre roda na Vercel).
let _notifReplyColsReady = false;
async function ensureNotifReplyColumns() {
    if (_notifReplyColsReady) return;
    for (const sql of [
        'ALTER TABLE crm_notifications ADD COLUMN action_phone TEXT',
        'ALTER TABLE crm_notifications ADD COLUMN kind TEXT',
        'ALTER TABLE crm_notifications ADD COLUMN lead_id TEXT',
        'ALTER TABLE crm_notifications ADD COLUMN count INTEGER DEFAULT 1',
        'ALTER TABLE crm_notifications ADD COLUMN extra TEXT',
    ]) {
        try { await queryD1(sql); } catch (e) { /* já existe */ }
    }
    _notifReplyColsReady = true;
}

async function notifyLeadReply(leadId, phone, texto) {
    const rows = await queryD1(
        `SELECT l.nome, l.owner_id, l.ai_enabled, l.column_id, u.display_name
         FROM leads l LEFT JOIN crm_users u ON u.username = l.owner_id WHERE l.id = ?`, [leadId]);
    const lead = rows && rows[0];
    if (!lead) return;

    // Mesma regra do handleWhatsappAiAutoReply: se a IA vai responder, ela é a
    // responsável e a equipe não precisa ser chamada.
    if (Number(lead.ai_enabled) === 1 && ETAPAS_DA_IA.includes(lead.column_id)) {
        const g = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_ai_enabled'");
        const iaLigada = g && g[0] ? g[0].value === '1' : true;
        if (iaLigada) return;
    }

    await ensureNotifReplyColumns();
    const nome = (lead.nome && !LEAD_NOME_PLACEHOLDER_RE.test(lead.nome)) ? lead.nome : 'Lead';
    const preview = String(texto || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    const responsavel = lead.owner_id ? (lead.display_name || lead.owner_id) : null;
    const message = `💬 ${nome}: ${preview}${responsavel ? ` · ${responsavel}` : ' · sem responsável'}`;
    await queryD1(
        `INSERT INTO crm_notifications (id, message, created_at, action_phone, kind, lead_id, count, extra)
         VALUES (?, ?, CURRENT_TIMESTAMP, ?, 'reply', ?, 1, ?)
         ON CONFLICT(id) DO UPDATE SET message = excluded.message, created_at = CURRENT_TIMESTAMP,
            action_phone = excluded.action_phone, extra = excluded.extra,
            count = COALESCE(crm_notifications.count, 1) + 1`,
        [`reply-${leadId}`, message, phone, String(leadId), JSON.stringify({ nome, preview, responsavel })]
    );

    // Aviso nativo no Windows/celular com a mensagem do lead. Lead com
    // responsável avisa só os aparelhos dele; sem responsável, todo mundo.
    await sendPushToAll(`💬 ${nome}`, pushPreviewText(texto) + (responsavel ? '' : ' · sem responsável'),
        { phone }, lead.owner_id ? [lead.owner_id] : null).catch(() => {});
}

app.post('/api/clear-notif', async (req, res) => {
    try {
        await queryD1('DELETE FROM crm_notifications');
        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ==== KANBAN SSE (Server-Sent Events para sincronização em tempo real) ====

const sseClients = new Set();

function broadcastLeadsUpdate(action = 'updated', leadId = null, extra = null) {
    const payload = `data: ${JSON.stringify(Object.assign({ action, leadId, ts: Date.now() }, extra || {}))}\n\n`;
    for (const client of sseClients) {
        try { client.write(payload); } catch (_) { sseClients.delete(client); }
    }
}

app.get('/api/kanban/events', (req, res) => {
    // Na Vercel cada conexão SSE prende uma função aberta até o maxDuration (e o
    // front reconecta logo em seguida) — era o maior gasto de cota do plano, e o
    // evento nem chegava quando o webhook caía noutra instância. Lá o tempo real
    // fica com o polling; 204 diz ao EventSource pra não reconectar.
    if (process.env.VERCEL) return res.status(204).end();
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    res.write(': connected\n\n');
    sseClients.add(res);

    const keepAlive = setInterval(() => {
        try { res.write(': ping\n\n'); } catch (_) {}
    }, 25000);

    req.on('close', () => {
        clearInterval(keepAlive);
        sseClients.delete(res);
    });
});

// ==== ROTAS DO KANBAN (LEADS) ====

// Buscar todos os leads
app.get('/api/leads', async (req, res) => {
    const { owner_id } = req.query;
    try {
        let rows;
        // Junta o perfil lido da conversa pela IA (perfil-lead.js): vira filtro e aparece na ficha.
        await perfilTabela();
        const PERFIL_COLS = 'p.interesse AS ia_interesse, p.situacao AS ia_situacao, p.duvidas AS ia_duvidas';
        if (owner_id && owner_id !== 'admin') {
            rows = await queryD1(`SELECT l.*, ${PERFIL_COLS} FROM leads l LEFT JOIN lead_perfil_ia p ON p.lead_id = l.id WHERE l.owner_id = ? ORDER BY l.created_at ASC`, [owner_id]);
        } else {
            rows = await queryD1(`SELECT l.*, ${PERFIL_COLS} FROM leads l LEFT JOIN lead_perfil_ia p ON p.lead_id = l.id ORDER BY l.created_at ASC`);
        }
        // A lista inteira passa de 3 MB e o front pede de novo a cada 90s. Se o front
        // manda o ETag da última e nada mudou, responde 304 sem corpo. A comparação é
        // feita aqui porque o fetch do navegador manda "Cache-Control: no-cache" junto,
        // e aí o Express ignora o If-None-Match.
        const corpo = JSON.stringify(rows || []);
        const etag = '"' + crypto.createHash('sha1').update(corpo).digest('base64url') + '"';
        res.set('ETag', etag);
        if (req.headers['if-none-match'] === etag) return res.status(304).end();
        res.type('json').send(corpo);
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ==== FUNIS (vários Kanbans, cada um com suas etapas) ====
// As 6 etapas "do sistema" usam o MESMO column_id em todos os funis — é isso que
// mantém CAPI, Financeiro, follow-up, IA e dashboard funcionando sem saber que
// existem vários funis: "col-ganho" continua sendo Ganho em qualquer um deles.
// Elas podem ser renomeadas/recoloridas/reordenadas, mas não removidas.
// Etapas livres têm id próprio (stg_...) e não disparam automação nenhuma.
// O funil do lead fica em leads.pipeline_id (NULL = funil principal).
const DEFAULT_PIPELINE_ID = 'principal';
const PIPELINE_SYSTEM_STAGES = [
    { id: 'col-entrada',   nome: 'Entrada',   cor: '#64748b', icone: 'fa-solid fa-inbox' },
    { id: 'col-contatado', nome: 'Em conversa', cor: '#fbbf24', icone: 'fa-brands fa-whatsapp' },
    ...ETAPAS_NOVAS.filter(e => e.depois_de === 'col-contatado').map(({ depois_de, ...e }) => e),
    { id: 'col-orcado',    nome: 'Valor apresentado', cor: '#E03720', icone: 'fa-solid fa-file-invoice-dollar' },
    ...ETAPAS_NOVAS.filter(e => e.depois_de === 'col-orcado').map(({ depois_de, ...e }) => e),
    { id: 'col-agendado',  nome: 'Agendado',  cor: '#2dd4bf', icone: 'fa-solid fa-calendar-check' },
    { id: 'col-ganho',     nome: 'Ganho',     cor: '#10b981', icone: 'fa-solid fa-trophy' },
    { id: 'col-perdido',   nome: 'Follow Up', cor: '#fb923c', icone: 'fa-solid fa-arrow-rotate-left' },
];
const PIPELINE_SYSTEM_IDS = new Set(PIPELINE_SYSTEM_STAGES.map(s => s.id));

// Funil automático (16/12/2026): uma vez só, encaixa Descoberta e Negociando nos
// funis salvos e troca os nomes padrão (Contatado → Em conversa, Orçado → Valor
// apresentado). Nome que alguém personalizou fica como está.
async function funilAutomaticoMigrar() {
    const feito = await queryD1("SELECT value FROM crm_settings WHERE key = 'funil_automatico_v1'").catch(() => null);
    if (feito && feito[0]) return;
    for (const r of (await queryD1('SELECT id, stages FROM crm_pipelines')) || []) {
        let stages;
        try { stages = JSON.parse(r.stages); } catch (e) { continue; }
        if (!Array.isArray(stages)) continue;
        const novo = renomearPadrao(encaixarEtapasNovas(stages));
        if (JSON.stringify(novo) !== JSON.stringify(stages)) {
            await queryD1('UPDATE crm_pipelines SET stages = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [JSON.stringify(novo), r.id]);
        }
    }
    await queryD1("INSERT OR IGNORE INTO crm_settings (key, value) VALUES ('funil_automatico_v1', datetime('now'))");
}

// Onde o lead estava quando foi pra Follow Up. Um gatilho no banco grava isso em
// TODA mudança pra Follow Up (arrastar, descartar, follow-up, regras, agente),
// sem precisar lembrar em cada caminho do código.
let _funilColsReady = false;
async function ensureFunilColumns() {
    if (_funilColsReady) return;
    for (const col of ['parou_em TEXT', 'parou_em_at DATETIME', 'funil_lido_ate TEXT',
        'oport_valor_cents INTEGER', 'oport_procedimento TEXT', 'oport_at TEXT', 'oport_autor TEXT', 'oport_msg_id TEXT']) {
        try { await queryD1('ALTER TABLE leads ADD COLUMN ' + col); } catch (e) { /* já existe */ }
    }
    try {
        await queryD1(`CREATE TRIGGER IF NOT EXISTS trg_leads_parou_em AFTER UPDATE OF column_id ON leads
            WHEN NEW.column_id = 'col-perdido' AND COALESCE(OLD.column_id, '') <> 'col-perdido'
            BEGIN
                UPDATE leads SET parou_em = COALESCE(OLD.column_id, 'col-entrada'), parou_em_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
            END`);
    } catch (e) { console.error('[funil] gatilho parou_em:', e.message); }
    // Histórico de valores apresentados (a ficha do lead mostra; o card usa o último, em leads.oport_*).
    await queryD1(`CREATE TABLE IF NOT EXISTS lead_oportunidades (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        lead_id TEXT NOT NULL,
        msg_id TEXT NOT NULL,
        procedimento TEXT,
        valor_cents INTEGER NOT NULL,
        opcoes TEXT,
        autor TEXT,
        apresentado_em TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (lead_id, msg_id)
    )`);
    // Uma vez só: relê as conversas já lidas pelo funil, pra anotar os valores já passados.
    const relido = await queryD1("SELECT value FROM crm_settings WHERE key = 'oportunidade_v1'").catch(() => null);
    if (!(relido && relido[0])) {
        await queryD1('UPDATE leads SET funil_lido_ate = NULL WHERE funil_lido_ate IS NOT NULL');
        await queryD1("INSERT OR IGNORE INTO crm_settings (key, value) VALUES ('oportunidade_v1', datetime('now'))");
    }
    _funilColsReady = true;
}

async function etapasDosFunis() {
    await ensurePipelines();
    return new Map(((await queryD1('SELECT * FROM crm_pipelines')) || []).map(r => { const p = parsePipelineRow(r); return [p.id, p.stages.map(s => s.id)]; }));
}

// Lê as conversas que mudaram e anda o card pra etapa que a conversa já alcançou
// (só pra frente; nunca mexe em Agendado, Ganho, Follow Up nem etapa livre).
const FUNIL_LOTE = 40;
async function funilAutomaticoTick() {
    await ensureFunilColumns();
    const funis = await etapasDosFunis();
    const cols = ORDEM_AUTOMATICA;
    const fila = await queryD1(
        `SELECT id, nome, telefone, column_id, pipeline_id, last_msg_at, oport_msg_id FROM leads
         WHERE (column_id IS NULL OR column_id IN (${cols.map(() => '?').join(',')}))
           AND telefone IS NOT NULL AND telefone != '' AND last_msg_at IS NOT NULL
           AND (funil_lido_ate IS NULL OR funil_lido_ate < last_msg_at)
         ORDER BY last_msg_at DESC LIMIT ${FUNIL_LOTE}`, cols) || [];
    if (!fila.length) return { lidos: 0 };
    let movidos = 0, erros = 0, oportunidades = 0;
    const tabela = await getPrecosIa().catch(() => []);
    await Promise.all(fila.map(async (lead) => {
        try {
            const variantes = [...buildPhoneVariants(String(lead.telefone || ''))];
            const msgs = variantes.length ? (await queryD1(`SELECT id, direction, message, sent_by, timestamp FROM wa_messages WHERE phone IN (${variantes.map(() => '?').join(',')}) ORDER BY timestamp ASC`, variantes) || []) : [];
            const etapas = funis.get(lead.pipeline_id || DEFAULT_PIPELINE_ID) || funis.get(DEFAULT_PIPELINE_ID);
            const para = proximaEtapa(lead.column_id, etapaPelaConversa(msgs), etapas);
            if (para) {
                const upd = await queryD1Meta('UPDATE leads SET column_id = ? WHERE id = ? AND column_id IS ?', [para, lead.id, lead.column_id]);
                if (upd && upd.meta && upd.meta.changes) {
                    movidos++;
                    logLeadEvent(lead.id, 'mudanca_coluna', 'funil-automatico', JSON.stringify({ de: lead.column_id || 'col-entrada', para, motivo: 'conversa' }));
                }
            }
            // Oportunidade de ganho: a última resposta nossa com valor, se ainda não anotada.
            const oferta = ultimaOfertaDaConversa(msgs);
            if (oferta && oferta.msg_id !== lead.oport_msg_id) {
                const op = oportunidadeDoTexto(oferta.texto, tabela, oferta.contexto);
                if (op) {
                    await queryD1(`INSERT OR IGNORE INTO lead_oportunidades (lead_id, msg_id, procedimento, valor_cents, opcoes, autor, apresentado_em)
                        VALUES (?, ?, ?, ?, ?, ?, ?)`, [lead.id, oferta.msg_id, op.procedimento, op.valor_cents, JSON.stringify(op.opcoes), oferta.autor, oferta.timestamp]);
                    await queryD1('UPDATE leads SET oport_valor_cents = ?, oport_procedimento = ?, oport_at = ?, oport_autor = ?, oport_msg_id = ? WHERE id = ?',
                        [op.valor_cents, op.procedimento, oferta.timestamp, oferta.autor, oferta.msg_id, lead.id]);
                    oportunidades++;
                }
            }
            await queryD1('UPDATE leads SET funil_lido_ate = ? WHERE id = ?', [lead.last_msg_at, lead.id]);
        } catch (e) { erros++; console.error('[funil] lead', lead.id, e.message); }
    }));
    if (movidos || oportunidades) broadcastLeadsUpdate('updated');
    return { lidos: fila.length, movidos, oportunidades, erros };
}

// Valores apresentados ao lead (ficha do lead), do mais recente pro mais antigo.
app.get('/api/leads/:id/oportunidades', async (req, res) => {
    try {
        await ensureFunilColumns();
        const rows = await queryD1('SELECT procedimento, valor_cents, opcoes, autor, apresentado_em FROM lead_oportunidades WHERE lead_id = ? ORDER BY apresentado_em DESC, id DESC LIMIT 20', [req.params.id]) || [];
        res.json({ oportunidades: rows.map(r => { let opcoes = []; try { opcoes = JSON.parse(r.opcoes || '[]'); } catch (e) {} return { ...r, opcoes }; }) });
    } catch (e) { console.error('[oportunidades]', e.message); res.status(500).json({ error: 'Não deu para carregar as oportunidades.' }); }
});

// Lazy, igual ensureCapiColumns: na Vercel o boot nem sempre roda os ALTERs.
let _pipelinesReady = false;
async function ensurePipelines() {
    if (_pipelinesReady) return;
    await queryD1(`CREATE TABLE IF NOT EXISTS crm_pipelines (
        id TEXT PRIMARY KEY,
        nome TEXT NOT NULL,
        ordem INTEGER DEFAULT 0,
        stages TEXT NOT NULL,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    try { await queryD1('ALTER TABLE leads ADD COLUMN pipeline_id TEXT'); } catch (e) { /* já existe */ }
    await queryD1(
        'INSERT OR IGNORE INTO crm_pipelines (id, nome, ordem, stages) VALUES (?, ?, 0, ?)',
        [DEFAULT_PIPELINE_ID, 'Principal', JSON.stringify(PIPELINE_SYSTEM_STAGES)]
    );
    await funilAutomaticoMigrar();
    _pipelinesReady = true;
}

function sanitizePipelineStages(input) {
    if (!Array.isArray(input)) return null;
    const seen = new Set();
    const out = [];
    for (const raw of input.slice(0, 30)) {
        if (!raw || typeof raw !== 'object') continue;
        const id = String(raw.id || '');
        const isSystem = PIPELINE_SYSTEM_IDS.has(id);
        if (!isSystem && !/^stg_[a-z0-9]{4,24}$/.test(id)) continue;
        if (seen.has(id)) continue;
        seen.add(id);
        const def = PIPELINE_SYSTEM_STAGES.find(s => s.id === id);
        const nome = String(raw.nome || '').trim().slice(0, 40) || (def ? def.nome : 'Etapa');
        const cor = /^#[0-9a-fA-F]{6}$/.test(raw.cor || '') ? raw.cor : (def ? def.cor : '#64748b');
        const icone = /^fa-(solid|regular|brands) fa-[a-z0-9-]{1,40}$/.test(raw.icone || '') ? raw.icone : (def ? def.icone : 'fa-solid fa-circle');
        out.push({ id, nome, cor, icone });
    }
    // Etapas do funil automático que faltarem entram logo depois da sua etapa de
    // referência; outra etapa do sistema que faltar volta no fim — nunca some de um funil.
    const comNovas = encaixarEtapasNovas(out);
    for (const s of PIPELINE_SYSTEM_STAGES) {
        if (!comNovas.some(x => x.id === s.id)) comNovas.push({ ...s });
    }
    return comNovas;
}

function parsePipelineRow(r) {
    let stages;
    try { stages = JSON.parse(r.stages); } catch (e) { stages = null; }
    return { id: r.id, nome: r.nome, ordem: r.ordem, stages: sanitizePipelineStages(stages) || PIPELINE_SYSTEM_STAGES };
}

app.get('/api/pipelines', async (req, res) => {
    try {
        await ensurePipelines();
        const rows = await queryD1('SELECT * FROM crm_pipelines ORDER BY ordem ASC, nome ASC');
        res.json((rows || []).map(parsePipelineRow));
    } catch (e) {
        console.error('[pipelines] list:', e.message);
        res.status(500).json({ error: 'Erro ao carregar os funis.' });
    }
});

app.post('/api/pipelines', async (req, res) => {
    try {
        await ensurePipelines();
        const nome = String((req.body && req.body.nome) || '').trim().slice(0, 40);
        if (!nome) return res.status(400).json({ error: 'Dê um nome pro funil.' });
        const id = 'pl_' + crypto.randomBytes(6).toString('hex');
        const maxRows = await queryD1('SELECT COALESCE(MAX(ordem), 0) AS m FROM crm_pipelines');
        const ordem = ((maxRows && maxRows[0] && maxRows[0].m) || 0) + 1;
        await queryD1('INSERT INTO crm_pipelines (id, nome, ordem, stages) VALUES (?, ?, ?, ?)',
            [id, nome, ordem, JSON.stringify(PIPELINE_SYSTEM_STAGES)]);
        broadcastLeadsUpdate('pipelines');
        res.json({ id, nome, ordem, stages: PIPELINE_SYSTEM_STAGES });
    } catch (e) {
        console.error('[pipelines] create:', e.message);
        res.status(500).json({ error: 'Erro ao criar o funil.' });
    }
});

app.put('/api/pipelines/:id', async (req, res) => {
    try {
        await ensurePipelines();
        const rows = await queryD1('SELECT * FROM crm_pipelines WHERE id = ?', [req.params.id]);
        if (!rows || !rows[0]) return res.status(404).json({ error: 'Funil não encontrado.' });
        const atual = parsePipelineRow(rows[0]);

        const nome = req.body.nome !== undefined ? String(req.body.nome || '').trim().slice(0, 40) : atual.nome;
        if (!nome) return res.status(400).json({ error: 'Dê um nome pro funil.' });
        const stages = req.body.stages !== undefined ? sanitizePipelineStages(req.body.stages) : atual.stages;
        if (!stages) return res.status(400).json({ error: 'Etapas inválidas.' });

        // Etapa livre removida: os leads dela voltam pra Entrada do mesmo funil.
        const novos = new Set(stages.map(s => s.id));
        const removidas = atual.stages.filter(s => !PIPELINE_SYSTEM_IDS.has(s.id) && !novos.has(s.id)).map(s => s.id);
        if (removidas.length) {
            await queryD1(
                `UPDATE leads SET column_id = 'col-entrada' WHERE column_id IN (${removidas.map(() => '?').join(',')})`,
                removidas
            );
        }

        await queryD1('UPDATE crm_pipelines SET nome = ?, stages = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            [nome, JSON.stringify(stages), req.params.id]);
        broadcastLeadsUpdate('pipelines');
        if (removidas.length) broadcastLeadsUpdate('updated');
        res.json({ id: req.params.id, nome, ordem: atual.ordem, stages });
    } catch (e) {
        console.error('[pipelines] update:', e.message);
        res.status(500).json({ error: 'Erro ao salvar o funil.' });
    }
});

app.delete('/api/pipelines/:id', async (req, res) => {
    try {
        await ensurePipelines();
        if (req.params.id === DEFAULT_PIPELINE_ID) return res.status(400).json({ error: 'O funil principal não pode ser excluído.' });
        // Leads do funil excluído vão pro principal; quem estava numa etapa livre cai em Entrada.
        await queryD1(
            `UPDATE leads SET pipeline_id = NULL,
                column_id = CASE WHEN column_id LIKE 'stg_%' THEN 'col-entrada' ELSE column_id END
             WHERE pipeline_id = ?`,
            [req.params.id]
        );
        await queryD1('DELETE FROM crm_pipelines WHERE id = ?', [req.params.id]);
        broadcastLeadsUpdate('pipelines');
        broadcastLeadsUpdate('updated');
        res.json({ success: true });
    } catch (e) {
        console.error('[pipelines] delete:', e.message);
        res.status(500).json({ error: 'Erro ao excluir o funil.' });
    }
});

// ==========================================
// META CAPI — feedback de conversão pro Meta Ads
// Para leads de Click-to-WhatsApp o segredo é: action_source 'business_messaging'
// + messaging_channel 'whatsapp' + o ctwa_clid CRU (nunca hasheado).
// ==========================================
const META_GRAPH = process.env.META_GRAPH_VERSION || 'v21.0';

// As colunas da CAPI ficam num ALTER TABLE lá no boot, que na Vercel serverless
// nem sempre chega a rodar (a função é congelada antes). Aqui a gente garante
// que existem, de forma preguiçosa, na primeira vez que qualquer caminho precisa
// delas — webhook (INSERT de lead novo) e fireCapiForLead (SELECT).
let _capiColsReady = false;
async function ensureCapiColumns() {
    if (_capiColsReady) return;
    for (const sql of [
        'ALTER TABLE leads ADD COLUMN ctwa_clid TEXT',
        'ALTER TABLE leads ADD COLUMN ad_referral TEXT',
        'ALTER TABLE leads ADD COLUMN capi_lead_sent INTEGER DEFAULT 0',
        'ALTER TABLE leads ADD COLUMN capi_schedule_sent INTEGER DEFAULT 0',
        'ALTER TABLE leads ADD COLUMN capi_purchase_sent INTEGER DEFAULT 0',
        'ALTER TABLE leads ADD COLUMN capi_contact_sent INTEGER DEFAULT 0',
        'ALTER TABLE leads ADD COLUMN capi_purchase_at TEXT'
    ]) {
        try { await queryD1(sql, []); } catch (e) { /* já existe */ }
    }
    _capiColsReady = true;
}

// Valor de compra do lead em BRL (reais) pro custom_data.value do Purchase.
function leadPurchaseValueBRL(lead) {
    const rec = brlToCents(lead && lead.valor_recebido);
    if (rec && rec > 0) return rec / 100;
    const soma = parseOrcamentoArray(lead && lead.orcamento)
        .reduce((s, it) => s + (brlToCents(it.valor) || 0), 0);
    return soma > 0 ? soma / 100 : null;
}

// Envia UM evento pro Conversions API. Retorna { ok, ... } e nunca lança.
async function sendMetaCapiEvent(eventName, {
    telefone, email, nome, externalId, ctwa_clid, eventId, eventTimeSec, value, currency = 'BRL'
} = {}) {
    // .trim() defensivo: colar env var na Vercel costuma deixar \n / espaço no fim.
    const siteDatasetId = (process.env.META_CAPI_DATASET_ID || process.env.META_PIXEL_ID || '').trim();
    const token     = (process.env.META_CAPI_TOKEN     || process.env.META_ACCESS_TOKEN || '').trim();
    const testCode  = (process.env.META_CAPI_TEST_EVENT_CODE || '').trim();
    const wabaId    = (process.env.META_CAPI_WABA_ID || process.env.META_WABA_ID || '').trim();
    // Eventos de Click-to-WhatsApp (com ctwa_clid) precisam ir pro dataset que
    // PERTENCE à conta do WhatsApp Business — não pro dataset do site (subcode 2804132).
    // Esse dataset foi criado via POST /{WABA}/dataset, então quem tem acesso é o
    // token do WhatsApp (system user da WABA), não o token do CAPI do site.
    const wabaDatasetId = (process.env.META_CAPI_WABA_DATASET_ID || '').trim();
    const useWaba = (!!ctwa_clid && wabaDatasetId);
    const datasetId = useWaba ? wabaDatasetId : siteDatasetId;
    const sendToken = useWaba
        ? ((process.env.META_CAPI_WABA_TOKEN || process.env.META_WA_ACCESS_TOKEN || token).trim())
        : token;
    if (!datasetId || !sendToken) {
        console.warn(`CAPI ${eventName} PULADO: falta ${!datasetId ? 'dataset id' : 'token'} no ambiente`);
        return { ok: false, skipped: true };
    }
    console.log(`CAPI ${eventName}: enviando pro dataset ${datasetId} (${META_GRAPH})${ctwa_clid ? ' com ctwa_clid' : ''}`);

    const sha = (v) => v
        ? crypto.createHash('sha256').update(String(v).trim().toLowerCase()).digest('hex')
        : undefined;

    const phone = (telefone || '').replace(/\D/g, '');   // 5561999999999
    const isMsg = !!ctwa_clid;

    // nome completo -> fn / ln (tira sufixo [MKT] do CRM, colapsa espaços)
    const nomeLimpo = String(nome || '').replace(/\[mkt\]/ig, '').replace(/\s+/g, ' ').trim();
    const nomePartes = nomeLimpo ? nomeLimpo.split(' ') : [];
    const fn = nomePartes[0] || '';
    const ln = nomePartes.length > 1 ? nomePartes.slice(1).join(' ') : '';

    // Pra action_source 'business_messaging' (Click-to-WhatsApp) o Meta só aceita
    // DOIS event_name nessa conta: 'LeadSubmitted' e 'Purchase'. Testado e recusado
    // (error_subcode 2804066): 'Lead', 'Schedule', 'CompleteRegistration',
    // 'SubmitApplication', 'Contact'. Não tem um terceiro nome pra sinalizar
    // "qualificado" — só dá pra usar os dois momentos que a Meta abre:
    //   Lead     -> LeadSubmitted
    //   Purchase -> Purchase
    //   Schedule, Contact -> sem equivalente CTWA; não envia (fica métrica só no CRM)
    const MSG_EVENT_MAP = { Lead: 'LeadSubmitted' };
    const MSG_EVENT_UNSUPPORTED = new Set(['Schedule', 'Contact']);
    if (isMsg && MSG_EVENT_UNSUPPORTED.has(eventName)) {
        console.log(`CAPI ${eventName}: sem nome válido pra business_messaging (CTWA) — não enviado`);
        return { ok: false, unsupportedForCtwa: true };
    }
    const finalEventName = isMsg ? (MSG_EVENT_MAP[eventName] || eventName) : eventName;
    if (isMsg && !wabaId) {
        console.warn(`CAPI ${eventName}: business_messaging sem META_WABA_ID — o Meta vai recusar (2804116)`);
    }

    // event_time: nunca no futuro, nunca > ~7 dias atrás (janela do CTWA).
    const now = Math.floor(Date.now() / 1000);
    const t = Math.min(now, Math.max(eventTimeSec || now, now - 6 * 86400));

    const evt = {
        event_name: finalEventName,                   // Lead->LeadSubmitted (msg) | Schedule | Purchase
        event_time: t,
        event_id: eventId || `${eventName}:${phone}`,   // dedup
        action_source: isMsg ? 'business_messaging' : 'system_generated',
        messaging_channel: isMsg ? 'whatsapp' : undefined,
        user_data: {
            ph: phone ? [sha(phone)] : undefined,
            em: email ? [sha(email)] : undefined,
            fn: fn ? [sha(fn)] : undefined,
            ln: ln ? [sha(ln)] : undefined,
            external_id: externalId ? [sha(String(externalId))] : undefined,
            ctwa_clid: ctwa_clid || undefined,          // CRU, sem hash
            // business_messaging exige page_id OU whatsapp_business_account_id (subcode 2804116)
            whatsapp_business_account_id: isMsg ? (wabaId || undefined) : undefined
        }
    };
    if (eventName === 'Purchase' && value != null) {
        evt.custom_data = { value: Number(value), currency };
    }

    const body = { data: [evt] };
    if (testCode) body.test_event_code = testCode;

    const ac = new AbortController();
    const to = setTimeout(() => ac.abort(), 4000);
    try {
        const r = await fetch(`https://graph.facebook.com/${META_GRAPH}/${datasetId}/events`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...body, access_token: sendToken }),
            signal: ac.signal
        });
        const j = await r.json();
        if (!r.ok) {
            console.error(`CAPI ${eventName} falhou:`, j.error?.message, 'fbtrace:', j.error?.fbtrace_id);
            return { ok: false, error: j.error };
        }
        console.log(`CAPI ${eventName} ok (events_received: ${j.events_received})`);
        return { ok: true, result: j };
    } catch (e) {
        console.error(`CAPI ${eventName} exceção:`, e.message);
        return { ok: false, error: { message: e.message, name: e.name } };
    } finally {
        clearTimeout(to);
    }
}

// Dispara um evento CAPI pra um lead UMA vez só (flag capi_<evento>_sent na tabela).
async function fireCapiForLead(leadId, eventName, extra = {}) {
    if (!leadId) return;
    await ensureCapiColumns();
    const col = `capi_${eventName.toLowerCase()}_sent`;
    let lead;
    try {
        const rows = await queryD1(
            `SELECT telefone, email, nome, ctwa_clid, valor_recebido, orcamento, ${col} AS sent FROM leads WHERE id = ?`,
            [leadId]
        );
        lead = rows && rows[0];
    } catch (e) {
        console.error(`CAPI ${eventName}: SELECT do lead ${leadId} falhou (as colunas capi_*/ctwa_clid existem?):`, e.message);
        return;
    }
    if (!lead) { console.warn(`CAPI ${eventName}: lead ${leadId} não encontrado`); return { ok: false, reason: 'lead-nao-encontrado' }; }
    if (lead.sent) { console.log(`CAPI ${eventName}: já enviado antes pro lead ${leadId}, pulando`); return { ok: false, reason: 'ja-enviado' }; }

    // Trava atômica ANTES de chamar a Meta: marca a flag já aqui, condicionada a
    // ela ainda estar em 0. Se outra execução concorrente (webhook reentregue,
    // mensagens quase simultâneas) já ganhou a corrida, "changes" vem 0 e essa
    // chamada desiste sem mandar nada — sem isso, as duas liam a flag=0 durante
    // o tempo da chamada HTTP à Meta (até 4s) e as duas enviavam o evento.
    let claim;
    try {
        claim = await queryD1Meta(`UPDATE leads SET ${col} = 1 WHERE id = ? AND (${col} = 0 OR ${col} IS NULL)`, [leadId]);
    } catch (e) {
        console.error(`CAPI ${eventName}: trava da flag falhou pro lead ${leadId}:`, e.message);
        return { ok: false, reason: 'trava-falhou' };
    }
    if (!claim || !claim.meta || !claim.meta.changes) {
        console.log(`CAPI ${eventName}: perdeu a corrida (já reivindicado) pro lead ${leadId}, pulando`);
        return { ok: false, reason: 'ja-enviado' };
    }

    if (eventName === 'Purchase' && extra.value == null) {
        const v = leadPurchaseValueBRL(lead);
        if (v != null) extra = { ...extra, value: v };
    }

    const res = await sendMetaCapiEvent(eventName, {
        telefone: lead.telefone,
        email: lead.email,
        nome: lead.nome,
        externalId: leadId,
        ctwa_clid: lead.ctwa_clid,
        eventId: `${eventName}:${leadId}`,
        ...extra
    });
    // res.ok = enviado. res.unsupportedForCtwa = o Meta não tem esse evento pra
    // CTWA — a flag já está marcada (reivindicada acima), então ambos os casos
    // ficam "resolvidos" e não tentam de novo. Só em falha de verdade a gente
    // devolve a flag pra 0, pra permitir retry manual (?fire_pendentes=...).
    if (!res.ok && !res.unsupportedForCtwa) {
        try { await queryD1(`UPDATE leads SET ${col} = 0 WHERE id = ?`, [leadId]); } catch (e) {}
    }
    if (res.ok && eventName === 'Purchase') {
        try { await queryD1('UPDATE leads SET capi_purchase_at = CURRENT_TIMESTAMP WHERE id = ?', [leadId]); } catch (e) {}
    }
    return res;
}

// Compra de UM atendimento do Amigo (ver capi-atendimento.js). Quem garante que
// cada atendimento só manda uma vez é a trava em crm_appt_detected, feita antes.
// Card movido pra Ganho na mão perto do atendimento já mandou a compra dele
// (fireCapiForLead): aqui não manda de novo, pra não contar a mesma venda duas vezes.
async function firePurchaseDoAtendimento(lead, at, { pularSeCompraRecente = false } = {}) {
    await ensureCapiColumns();
    if (pularSeCompraRecente && lead.capi_purchase_at) {
        const ultima = followupParseTs(lead.capi_purchase_at);
        if (ultima && Math.abs(ultima.getTime() - at.em.getTime()) < 3 * 86400000) return { ok: false, reason: 'compra_recente' };
    }
    let preco = null;
    try { preco = await precoDoProcedimentoAgenda(at.procedimento); } catch (e) {}
    const c = compraDoAtendimento({ at, preco, valorDoCard: leadPurchaseValueBRL(lead) });
    if (!c.enviar) return { ok: false, reason: c.motivo };
    const res = await sendMetaCapiEvent('Purchase', {
        telefone: lead.telefone, email: lead.email, nome: lead.nome, externalId: lead.id,
        ctwa_clid: lead.ctwa_clid, eventId: c.eventId, eventTimeSec: c.eventTimeSec, value: c.value
    });
    if (res.ok) {
        try { await queryD1('UPDATE leads SET capi_purchase_sent = 1, capi_purchase_at = CURRENT_TIMESTAMP WHERE id = ?', [lead.id]); } catch (e) {}
        lead.capi_purchase_at = new Date().toISOString().slice(0, 19).replace('T', ' ');
    }
    return res;
}

// Autodiagnóstico da CAPI — abra /api/capi-selftest logado como admin.
// ?send=1 dispara um evento Lead de teste de verdade e devolve a resposta do Meta.
app.get('/api/capi-selftest', async (req, res) => {
    if (!(req.user && (req.user.role === 'admin' || req.user.username === 'admin'))) {
        return res.status(403).json({ error: 'Só admin.' });
    }
    const cfg = {
        dataset_id: process.env.META_CAPI_DATASET_ID || process.env.META_PIXEL_ID || null,
        dataset_source: process.env.META_CAPI_DATASET_ID ? 'META_CAPI_DATASET_ID'
            : (process.env.META_PIXEL_ID ? 'META_PIXEL_ID (fallback)' : null),
        token_configurado: !!(process.env.META_CAPI_TOKEN || process.env.META_ACCESS_TOKEN),
        token_source: process.env.META_CAPI_TOKEN ? 'META_CAPI_TOKEN'
            : (process.env.META_ACCESS_TOKEN ? 'META_ACCESS_TOKEN (fallback)' : null),
        graph_version: META_GRAPH,
        test_event_code: (process.env.META_CAPI_TEST_EVENT_CODE || '').trim() || null,
        test_event_code_raw_len: (process.env.META_CAPI_TEST_EVENT_CODE || '').length,
        waba_id: (process.env.META_CAPI_WABA_ID || process.env.META_WABA_ID || '').trim() || null,
        waba_id_source: process.env.META_CAPI_WABA_ID ? 'META_CAPI_WABA_ID'
            : (process.env.META_WABA_ID ? 'META_WABA_ID' : null),
        waba_dataset_id: (process.env.META_CAPI_WABA_DATASET_ID || '').trim() || null
    };
    // Checa se as colunas novas existem na tabela leads (o caminho do arrasto depende delas).
    await ensureCapiColumns(); // cria as colunas se faltarem — só de abrir esse endpoint já conserta
    let colunas_leads;
    try {
        await queryD1('SELECT ctwa_clid, capi_lead_sent, capi_schedule_sent, capi_purchase_sent FROM leads LIMIT 1', []);
        colunas_leads = 'ok — ctwa_clid / capi_lead_sent / capi_schedule_sent / capi_purchase_sent existem';
    } catch (e) {
        colunas_leads = 'FALTAM: ' + e.message + ' — o ALTER TABLE do boot não rodou nesse deploy';
    }

    // ?waba_info=1 — de qual Business Manager são a WABA e o dataset de CTWA,
    // e o que a API sabe do dataset (nome, contagem de eventos recentes).
    if (req.query.waba_info) {
        const wabaId  = (process.env.META_CAPI_WABA_ID || process.env.META_WABA_ID || '').trim();
        const dsId    = (process.env.META_CAPI_WABA_DATASET_ID || '').trim();
        const waTok   = (process.env.META_WA_ACCESS_TOKEN || process.env.META_CAPI_TOKEN || process.env.META_ACCESS_TOKEN || '').trim();
        if (!wabaId || !waTok) return res.json({ cfg, colunas_leads, waba_info: { erro: 'falta META_WABA_ID ou token' } });
        const g = (url) => fetch(`https://graph.facebook.com/${META_GRAPH}/${url}${url.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(waTok)}`).then(r => r.json()).catch(e => ({ error: { message: e.message } }));
        const [waba, dataset, dsStats] = await Promise.all([
            g(`${wabaId}?fields=id,name,owner_business_info,on_behalf_of_business_info`),
            dsId ? g(`${dsId}?fields=id,name,owner_business`) : Promise.resolve({ skipped: 'sem META_CAPI_WABA_DATASET_ID' }),
            dsId ? g(`${dsId}/stats?fields=count,event_name&start_time=${Math.floor(Date.now()/1000) - 3*86400}`) : Promise.resolve(null)
        ]);
        return res.json({ cfg, colunas_leads, waba_info: {
            business_id_da_url: req.query.business_id || null,
            waba, dataset, dataset_stats_3d: dsStats
        } });
    }

    // ?waba_check=1 — confere se o número da Cloud API (META_WA_PHONE_ID) está
    // mesmo dentro da WABA (META_WABA_ID) usada no CAPI.
    if (req.query.waba_check) {
        const wabaId   = (process.env.META_CAPI_WABA_ID || process.env.META_WABA_ID || '').trim();
        const phoneId  = (process.env.META_WA_PHONE_ID || '').trim();
        const waTok    = (process.env.META_WA_ACCESS_TOKEN || process.env.META_CAPI_TOKEN || process.env.META_ACCESS_TOKEN || '').trim();
        if (!wabaId || !phoneId || !waTok) {
            return res.json({ cfg, colunas_leads, waba_check: { erro: 'falta META_WABA_ID, META_WA_PHONE_ID ou token' } });
        }
        try {
            const nums = await fetch(`https://graph.facebook.com/${META_GRAPH}/${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name,quality_rating&access_token=${encodeURIComponent(waTok)}`).then(r => r.json()).catch(() => ({}));
            const lista = (nums && nums.data) || [];
            const bate = lista.some(n => String(n.id) === phoneId);
            return res.json({ cfg, colunas_leads, waba_check: {
                waba_id: wabaId,
                meta_wa_phone_id: phoneId,
                numero_esta_na_waba: bate,
                numeros_da_waba: lista,
                erro_api: nums && nums.error || null
            } });
        } catch (e) {
            return res.json({ cfg, colunas_leads, waba_check: { erro: e.message } });
        }
    }

    // ?waba_dataset=1 — cria/recupera o dataset que PERTENCE à conta do WhatsApp
    // Business (obrigatório pra eventos de Click-to-WhatsApp, subcode 2804132).
    // Devolve o id do dataset — é ele que deve ir na env META_CAPI_WABA_DATASET_ID.
    if (req.query.waba_dataset) {
        const wabaId = (process.env.META_CAPI_WABA_ID || process.env.META_WABA_ID || '').trim();
        const waTok  = (process.env.META_WA_ACCESS_TOKEN || process.env.META_CAPI_TOKEN || process.env.META_ACCESS_TOKEN || '').trim();
        if (!wabaId || !waTok) {
            return res.json({ cfg, colunas_leads, waba_dataset: { erro: 'falta META_WABA_ID ou META_WA_ACCESS_TOKEN no ambiente' } });
        }
        try {
            // GET primeiro — se já existe, o Meta devolve o(s) dataset(s) da WABA.
            const g = await fetch(`https://graph.facebook.com/${META_GRAPH}/${wabaId}/dataset?access_token=${encodeURIComponent(waTok)}`);
            const gj = await g.json().catch(() => ({}));
            let created = null;
            if (!gj || !gj.data || !gj.data.length) {
                const p = await fetch(`https://graph.facebook.com/${META_GRAPH}/${wabaId}/dataset`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ access_token: waTok })
                });
                created = await p.json().catch(() => ({}));
            }
            return res.json({ cfg, colunas_leads, waba_dataset: {
                waba_id: wabaId,
                existentes: (gj && gj.data) || gj || null,
                criado: created,
                dica: 'Pegue o id retornado e ponha em META_CAPI_WABA_DATASET_ID no Vercel. Os eventos de CTWA passam a ir pra esse dataset.'
            } });
        } catch (e) {
            return res.json({ cfg, colunas_leads, waba_dataset: { erro: e.message } });
        }
    }

    // ?probe=<EventName>&lead=<id> — dispara UM evento com o nome cru fornecido
    // (usando o ctwa_clid do lead, então vai como business_messaging). Não grava
    // flag nenhuma. Serve pra descobrir quais event_name o Meta aceita p/ CTWA.
    if (req.query.probe) {
        const nome = String(req.query.probe).slice(0, 40);
        let lr = null;
        if (req.query.lead) {
            lr = await queryD1('SELECT id, telefone, email, nome, ctwa_clid FROM leads WHERE id = ?', [String(req.query.lead)]).catch(() => null);
        }
        if (!lr || !lr[0]) {
            // fallback: pega o lead mais recente que tenha ctwa_clid
            lr = await queryD1("SELECT id, telefone, email, nome, ctwa_clid FROM leads WHERE ctwa_clid IS NOT NULL AND ctwa_clid != '' ORDER BY created_at DESC LIMIT 1", []).catch(() => null);
        }
        const ld = lr && lr[0];
        if (!ld) return res.json({ cfg, colunas_leads, probe: { erro: 'nenhum lead com ctwa_clid encontrado — passe &lead=<id>' } });
        const r = await sendMetaCapiEvent(nome, {
            telefone: ld.telefone, email: ld.email, nome: ld.nome, externalId: ld.id, ctwa_clid: ld.ctwa_clid,
            eventId: `probe:${nome}:${ld.id}:${Date.now()}`
        });
        return res.json({ cfg, colunas_leads, probe: { event_name: nome, lead_id: ld.id, tinha_ctwa_clid: !!ld.ctwa_clid, resposta_meta: r } });
    }

    // ?fire=<leadId>&event=Schedule|Purchase|Lead|Contact — roda o caminho EXATO do arrasto num lead real.
    if (req.query.fire) {
        const ev = ['Schedule', 'Purchase', 'Lead', 'Contact'].includes(req.query.event) ? req.query.event : 'Schedule';
        const before = await queryD1(`SELECT id, column_id, ctwa_clid, capi_${ev.toLowerCase()}_sent AS flag FROM leads WHERE id = ?`, [String(req.query.fire)]).catch(() => null);
        const r = await fireCapiForLead(String(req.query.fire), ev);
        const after = await queryD1(`SELECT capi_${ev.toLowerCase()}_sent AS flag FROM leads WHERE id = ?`, [String(req.query.fire)]).catch(() => null);
        return res.json({ cfg, colunas_leads, fire: { evento: ev, lead_antes: before && before[0], flag_depois: after && after[0], resposta_meta: r } });
    }

    // ?diag_qualificados=1 — sem disparar nada, só mostra quantos leads
    // qualificados existem e quantos já têm o Lead marcado como enviado
    // (pra confirmar por que fire_pendentes=lead deu 0: já foi tudo enviado
    // sob a regra antiga, não é falha).
    if (req.query.diag_qualificados) {
        const dias = Math.min(Math.max(parseInt(req.query.dias, 10) || 90, 1), 3650);
        const rows = await queryD1(
            `SELECT capi_lead_sent, COUNT(*) AS n FROM leads
             WHERE qualificado_em IS NOT NULL AND qualificado_em > datetime('now', '-${dias} days')
               AND ctwa_clid IS NOT NULL AND ctwa_clid != ''
             GROUP BY capi_lead_sent`, []
        ).catch(() => []);
        const semCtwa = await queryD1(
            `SELECT COUNT(*) AS n FROM leads WHERE qualificado_em IS NOT NULL AND qualificado_em > datetime('now', '-${dias} days') AND (ctwa_clid IS NULL OR ctwa_clid = '')`, []
        ).catch(() => []);
        return res.json({ cfg, colunas_leads, diag_qualificados: {
            dias,
            qualificados_com_ctwa_por_flag: rows,
            qualificados_sem_ctwa_organico: (semCtwa && semCtwa[0] && semCtwa[0].n) || 0,
            dica: 'capi_lead_sent=1 => ja foi enviado (regra antiga ou nova); =0 => pendente de verdade, devia ter aparecido no fire_pendentes'
        } });
    }

    // ?fire_pendentes=lead|schedule|purchase|contact — dispara o evento pra TODOS os
    // leads pendentes (flag 0) dos últimos 7 dias que fazem sentido pro evento.
    if (req.query.fire_pendentes) {
        const ev = ['Lead', 'Schedule', 'Purchase', 'Contact'].find(e => e.toLowerCase() === String(req.query.fire_pendentes).toLowerCase());
        if (!ev) return res.status(400).json({ error: 'fire_pendentes deve ser lead, schedule, purchase ou contact' });
        // &dias=N alarga a janela de busca (default 7) — o Lead agora dispara na
        // qualificação, não na criação do lead, então pra reprocessar retroativo
        // (leads qualificados antes dessa mudança) o corte é por qualificado_em,
        // não por created_at, e pode precisar ir bem mais longe que 7 dias.
        const dias = Math.min(Math.max(parseInt(req.query.dias, 10) || 7, 1), 365);
        const flagCol = `capi_${ev.toLowerCase()}_sent`;
        let where = `${flagCol} = 0`;
        if (ev === 'Lead') {
            where += ` AND qualificado_em IS NOT NULL AND qualificado_em > datetime('now', '-${dias} days')`;
            where += ` AND ctwa_clid IS NOT NULL AND ctwa_clid != ''`;
        } else {
            where += ` AND created_at > datetime('now', '-${dias} days')`;
            if (ev === 'Schedule') where += ` AND column_id = 'col-agendado'`;
            if (ev === 'Purchase') where += ` AND column_id = 'col-ganho'`;
            if (ev === 'Contact')  where += ` AND ctwa_clid IS NOT NULL AND ctwa_clid != '' AND tags LIKE '%ia-qualificado%'`;
        }
        const orderCol = ev === 'Lead' ? 'qualificado_em' : 'created_at';
        const pend = await queryD1(`SELECT id, telefone, ctwa_clid FROM leads WHERE ${where} ORDER BY ${orderCol} DESC LIMIT 200`, []).catch(() => []);
        const linhas = pend || [];
        let enviados = 0, falharam = 0, primeiroErro = null, primeiroErroLead = null;
        for (const linha of linhas) {
            const r = await fireCapiForLead(linha.id, ev);
            if (r && r.ok) { enviados++; }
            else {
                falharam++;
                if (!primeiroErro) {
                    // objeto de erro COMPLETO do Meta (message, code, error_subcode,
                    // error_user_title, error_user_msg, fbtrace_id) — é o que revela
                    // qual parâmetro o Meta está recusando.
                    primeiroErro = (r && (r.error || r.reason)) || 'sem detalhe';
                    primeiroErroLead = {
                        lead_id: linha.id,
                        telefone_len: (linha.telefone || '').replace(/\D/g, '').length,
                        ctwa_clid_len: (linha.ctwa_clid || '').length,
                        ctwa_clid_preview: (linha.ctwa_clid || '').slice(0, 12)
                    };
                }
            }
        }
        return res.json({ cfg, colunas_leads, fire_pendentes: { evento: ev, encontrados: linhas.length, enviados, falharam, primeiro_erro: primeiroErro, primeiro_erro_lead: primeiroErroLead } });
    }

    if (req.query.send !== '1') {
        return res.json({ cfg, colunas_leads, dica: '?send=1 dispara um Lead de teste. ?fire=<leadId>&event=Schedule roda o caminho do arrasto num lead real.' });
    }
    const r = await sendMetaCapiEvent('Lead', {
        telefone: '5561999990000',
        eventId: `selftest:${Date.now()}`
    });
    res.json({ cfg, colunas_leads, envio: r });
});

// Por que a IA não está respondendo esse lead?
// /api/ai-selftest?phone=5561999999999   (ou ?lead=<id>)
app.get('/api/ai-selftest', async (req, res) => {
    if (!(req.user && (req.user.role === 'admin' || req.user.username === 'admin'))) {
        return res.status(403).json({ error: 'Só admin.' });
    }
    try {
        const AI_COLS = ETAPAS_DA_IA;
        const out = { checks: {}, bloqueios: [] };

        const globalRow = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_ai_enabled'");
        const globalEnabled = globalRow && globalRow[0] ? globalRow[0].value === '1' : true;
        out.checks.ia_global_ligada = globalEnabled;
        if (!globalEnabled) out.bloqueios.push('IA global desligada (Configurações da IA).');

        out.checks.gemini_key_configurada = !!(process.env.GEMINI_API_KEY || '').trim();
        if (!out.checks.gemini_key_configurada) out.bloqueios.push('GEMINI_API_KEY não configurada.');

        let lead = null;
        if (req.query.lead) {
            const r = await queryD1('SELECT * FROM leads WHERE id = ?', [String(req.query.lead)]);
            lead = r && r[0];
        } else if (req.query.phone) {
            const variants = phoneVariants(String(req.query.phone));
            const ph = variants.map(() => '?').join(', ');
            const r = await queryD1(`SELECT * FROM leads WHERE telefone IN (${ph}) ORDER BY created_at DESC LIMIT 1`, variants);
            lead = r && r[0];
        } else {
            return res.status(400).json({ error: 'Passe ?phone=<numero> ou ?lead=<id>.' });
        }
        if (!lead) return res.json(Object.assign(out, { erro: 'Lead não encontrado pra esse telefone/id.' }));

        out.lead = { id: lead.id, nome: lead.nome, telefone: lead.telefone, column_id: lead.column_id, ai_enabled: lead.ai_enabled, owner_id: lead.owner_id, tags: lead.tags };

        out.checks.lead_ai_enabled = Number(lead.ai_enabled) === 1;
        if (!out.checks.lead_ai_enabled) out.bloqueios.push('ai_enabled do lead é 0 — alguém mandou mensagem manual, ou a IA já qualificou/entregou. Religue no painel do lead ou use "Transferir para a IA".');

        out.checks.coluna_atendida_pela_ia = AI_COLS.includes(lead.column_id);
        if (!out.checks.coluna_atendida_pela_ia) out.bloqueios.push(`Lead está em "${lead.column_id}" — a IA só responde em ${AI_COLS.join(' ou ')}.`);

        const parsedTags = lead.tags ? String(lead.tags).split(',').map(s => s.trim()).filter(Boolean) : [];
        out.checks.tem_tag_ia_qualificado = parsedTags.includes('ia-qualificado');
        if (out.checks.tem_tag_ia_qualificado) out.bloqueios.push('Lead tem a tag "ia-qualificado" — a IA já entregou pra equipe. Remova a tag (ou use "Transferir para a IA") pra ela voltar.');

        const variants = phoneVariants(lead.telefone || '');
        const ph = variants.map(() => '?').join(', ');

        const flowRuns = await queryD1(
            `SELECT id, flow_id, status, current_node_id, updated_at FROM crm_flow_runs WHERE phone IN (${ph}) AND status IN ('running','waiting_reply','sleeping') ORDER BY updated_at DESC`,
            variants
        ).catch(() => []);
        out.checks.fluxos_ativos = flowRuns || [];
        if ((flowRuns || []).some(r => r.status === 'waiting_reply')) {
            out.bloqueios.push('Há um fluxo em "waiting_reply" pra esse número — o motor de fluxo intercepta a mensagem e a IA não responde. Encerre o fluxo ou use "Transferir para a IA" (que já encerra os fluxos).');
        }

        const lastMsg = await queryD1(
            `SELECT direction, message, timestamp FROM wa_messages WHERE phone IN (${ph}) ORDER BY timestamp DESC LIMIT 1`,
            variants
        ).catch(() => []);
        out.checks.ultima_mensagem = lastMsg && lastMsg[0] ? { direcao: lastMsg[0].direction, quando: lastMsg[0].timestamp, previa: String(lastMsg[0].message || '').slice(0, 80) } : null;
        if (lastMsg && lastMsg[0] && lastMsg[0].direction === 'out') {
            out.bloqueios.push('A última mensagem foi nossa (out) — a IA só é acionada quando CHEGA uma mensagem nova do lead. Ela responde no próximo "oi" dele.');
        }

        out.veredito = out.bloqueios.length === 0
            ? 'Nenhum bloqueio encontrado — a IA deve responder a próxima mensagem do lead. Se ainda não responder, veja os logs do deploy (erro no Gemini / timeout).'
            : `${out.bloqueios.length} bloqueio(s) — resolva os itens acima.`;

        res.json(out);
    } catch (e) {
        console.error('ai-selftest erro:', e);
        res.status(500).json({ error: 'Erro interno.', detalhe: e.message });
    }
});

// ==========================================
// META MARKETING API — gasto de anúncio + ROI por campanha
// Complemento da CAPI: a CAPI manda "virou consulta" PRO Meta; aqui a gente puxa
// DO Meta quanto cada campanha gastou, cruza com os leads atribuídos (ad_referral
// .source_id, gravado pelo webhook de Click-to-WhatsApp) e o estágio do Kanban
// pra chegar em custo por lead / por consulta / ROAS.
//
// Single-tenant: a conta de anúncio e o token vêm do .env. Quando virar
// multi-clínica, isso migra pra um token por clinic_id cifrado no D1.
//   META_ADS_ACCOUNT_ID  -> id da conta (com ou sem o prefixo act_)
//   META_ADS_TOKEN       -> token long-lived com ads_read (cai pra META_API_MARKETING
//                           e depois META_ACCESS_TOKEN se não existir)
// ==========================================
function metaAdsConfig() {
    const token = (process.env.META_ADS_TOKEN || process.env.META_API_MARKETING || process.env.META_ACCESS_TOKEN || '').trim();
    const acct  = (process.env.META_ADS_ACCOUNT_ID || '').trim().replace(/^act_/, '');
    const appSecret = (process.env.META_APP_SECRET || '').trim();
    return { token, acct, appSecret, ok: !!(token && acct) };
}

let _adTablesReady = false;
async function ensureAdTables() {
    if (_adTablesReady) return;
    for (const sql of [
        `CREATE TABLE IF NOT EXISTS ad_campaigns (
            id TEXT PRIMARY KEY, name TEXT, status TEXT, objective TEXT,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,
        `CREATE TABLE IF NOT EXISTS ad_ads (
            id TEXT PRIMARY KEY, campaign_id TEXT, name TEXT, status TEXT,
            creative_body TEXT, thumbnail_url TEXT,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,
        `CREATE TABLE IF NOT EXISTS ad_insights_daily (
            date TEXT NOT NULL, ad_id TEXT NOT NULL, adset_id TEXT, campaign_id TEXT,
            spend REAL DEFAULT 0, impressions INTEGER DEFAULT 0, clicks INTEGER DEFAULT 0,
            reach INTEGER DEFAULT 0, msg_started INTEGER DEFAULT 0, leads_form INTEGER DEFAULT 0,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (date, ad_id)
        )`
    ]) {
        try { await queryD1(sql, []); } catch (e) { console.error('[marketing] ensureAdTables:', e.message); }
    }
    // Conjunto de anúncios (onde fica a segmentação na Meta) — usado pra mostrar
    // a origem completa do lead e filtrar público de disparo por conjunto.
    for (const sql of [
        'ALTER TABLE ad_ads ADD COLUMN adset_id TEXT',
        'ALTER TABLE ad_ads ADD COLUMN adset_name TEXT',
        // Pra onde o clique vai (WHATSAPP, INSTAGRAM_DIRECT, MESSENGER, ON_AD =
        // formulário instantâneo...) — explica por que um anúncio não gera lead no CRM.
        'ALTER TABLE ad_ads ADD COLUMN adset_destino TEXT'
    ]) {
        try { await queryD1(sql, []); } catch (e) { /* já existe */ }
    }
    _adTablesReady = true;
}

// GET no Graph seguindo paginação (paging.next). Devolve todos os data[] juntos.
async function metaGraphGetAll(path, params, cfg) {
    const { token } = cfg;
    // Sem appsecret_proof de propósito: o token configurado pra essa integração
    // (leitura de gasto/campanha, sem nada sensível) não bate com o app do
    // META_APP_SECRET disponível, e a Meta rejeitava toda chamada com "Invalid
    // appsecret_proof" (code 100). Sem a prova, funciona igual — só perde essa
    // camada extra de verificação, que não é exigida pela Meta nessa chamada.
    let url = new URL(`https://graph.facebook.com/${META_GRAPH}/${path}`);
    url.searchParams.set('access_token', token);
    for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, v);

    const out = [];
    let next = url.toString();
    let guard = 0;
    while (next && guard++ < 25) {
        const r = await fetch(next);
        const j = await r.json();
        if (j.error) throw new Error(`Graph ${path}: ${j.error.message} (code ${j.error.code}${j.error.error_subcode ? '/' + j.error.error_subcode : ''})`);
        if (Array.isArray(j.data)) out.push(...j.data);
        next = j.paging && j.paging.next ? j.paging.next : null;
    }
    return out;
}

function _num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
function _actionVal(actions, type) {
    if (!Array.isArray(actions)) return 0;
    const hit = actions.find(a => a.action_type === type);
    return hit ? Math.round(_num(hit.value)) : 0;
}

// Puxa campanhas + anúncios + insights diários dos últimos `days` dias e grava no D1.
async function syncMetaMarketing({ days = 3 } = {}) {
    const cfg = metaAdsConfig();
    if (!cfg.ok) {
        return { skipped: true, reason: 'META_ADS_ACCOUNT_ID / token ausentes no .env' };
    }
    await ensureAdTables();
    const acct = `act_${cfg.acct}`;
    const started = Date.now();

    // --- campanhas ---
    const campaigns = await metaGraphGetAll(`${acct}/campaigns`, {
        fields: 'id,name,status,objective', limit: '200'
    }, cfg);
    for (let i = 0; i < campaigns.length; i += 20) {
        const ch = campaigns.slice(i, i + 20);
        const ph = ch.map(() => '(?,?,?,?,CURRENT_TIMESTAMP)').join(',');
        const params = ch.flatMap(c => [c.id, c.name || '', c.status || '', c.objective || '']);
        await queryD1(`INSERT OR REPLACE INTO ad_campaigns (id,name,status,objective,updated_at) VALUES ${ph}`, params);
    }

    // --- anúncios (com criativo, pra alimentar o contexto de anúncio da IA) ---
    const ads = await metaGraphGetAll(`${acct}/ads`, {
        fields: 'id,name,status,campaign_id,adset_id,adset{name,destination_type},creative{body,thumbnail_url}', limit: '200'
    }, cfg);
    // 11 por lote: 9 colunas x 11 = 99, abaixo do limite de 100 parâmetros do D1.
    for (let i = 0; i < ads.length; i += 11) {
        const ch = ads.slice(i, i + 11);
        const ph = ch.map(() => '(?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)').join(',');
        const params = ch.flatMap(a => [
            a.id, a.campaign_id || '', a.adset_id || '', (a.adset && a.adset.name) || '',
            (a.adset && a.adset.destination_type) || '',
            a.name || '', a.status || '',
            (a.creative && a.creative.body) || '', (a.creative && a.creative.thumbnail_url) || ''
        ]);
        await queryD1(`INSERT OR REPLACE INTO ad_ads (id,campaign_id,adset_id,adset_name,adset_destino,name,status,creative_body,thumbnail_url,updated_at) VALUES ${ph}`, params);
    }

    // --- insights diários por anúncio ---
    const until = new Date();
    const since = new Date(Date.now() - Math.max(1, days) * 86400 * 1000);
    const fmt = d => d.toISOString().slice(0, 10);
    const insights = await metaGraphGetAll(`${acct}/insights`, {
        level: 'ad',
        time_increment: '1',
        time_range: JSON.stringify({ since: fmt(since), until: fmt(until) }),
        fields: 'ad_id,adset_id,campaign_id,spend,impressions,clicks,reach,actions',
        limit: '500'
    }, cfg);

    const rows = insights.map(r => ({
        date: r.date_start,
        ad_id: r.ad_id,
        adset_id: r.adset_id || '',
        campaign_id: r.campaign_id || '',
        spend: _num(r.spend),
        impressions: Math.round(_num(r.impressions)),
        clicks: Math.round(_num(r.clicks)),
        reach: Math.round(_num(r.reach)),
        msg_started: _actionVal(r.actions, 'onsite_conversion.messaging_conversation_started_7d')
            || _actionVal(r.actions, 'onsite_conversion.total_messaging_connection'),
        leads_form: _actionVal(r.actions, 'lead') || _actionVal(r.actions, 'onsite_conversion.lead_grouped')
    })).filter(r => r.date && r.ad_id);

    for (let i = 0; i < rows.length; i += 9) {
        const ch = rows.slice(i, i + 9);
        const ph = ch.map(() => '(?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)').join(',');
        const params = ch.flatMap(r => [r.date, r.ad_id, r.adset_id, r.campaign_id, r.spend, r.impressions, r.clicks, r.reach, r.msg_started, r.leads_form]);
        await queryD1(`INSERT OR REPLACE INTO ad_insights_daily (date,ad_id,adset_id,campaign_id,spend,impressions,clicks,reach,msg_started,leads_form,updated_at) VALUES ${ph}`, params);
    }

    const summary = { campaigns: campaigns.length, ads: ads.length, insight_rows: rows.length, days, ms: Date.now() - started };
    try {
        await queryD1(
            "INSERT INTO crm_settings (key, value) VALUES ('marketing_sync_last_run', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [JSON.stringify({ at: new Date().toISOString(), ...summary })]
        );
    } catch (e) {}
    console.log(`[marketing] sync ok: ${summary.campaigns} campanhas, ${summary.ads} anúncios, ${summary.insight_rows} linhas de insight (${summary.ms}ms)`);
    return { ok: true, ...summary };
}

// Cadência própria: chamado de graça em todo /api/flow-tick, mas só sincroniza
// de verdade a cada MARKETING_SYNC_HORAS (default 6).
let _mktSyncRunning = false;
async function marketingSyncTick() {
    if (_mktSyncRunning) return { skipped: 'em andamento' };
    if (!metaAdsConfig().ok) return { skipped: 'sem config' };
    const everyH = Number(process.env.MARKETING_SYNC_HORAS) || 6;
    try {
        const r = await queryD1("SELECT value FROM crm_settings WHERE key = 'marketing_sync_last_run'");
        const last = r && r[0] ? JSON.parse(r[0].value || '{}').at : null;
        if (last && (Date.now() - new Date(last).getTime()) < everyH * 3600 * 1000) {
            return { skipped: 'dentro da janela' };
        }
    } catch (e) {}
    _mktSyncRunning = true;
    try {
        return await syncMetaMarketing({ days: 3 });
    } catch (e) {
        console.error('[marketing] tick falhou:', e.message);
        // Sem gravar o timestamp aqui, um erro permanente (credencial errada,
        // token expirado) tentava de novo em TODO flow-tick pra sempre — a cada
        // ~2min, sem parar, só pra falhar de novo. Marca a tentativa igual um
        // sucesso marcaria, então o mesmo intervalo de MARKETING_SYNC_HORAS vale
        // pros dois casos. Corrigir a credencial + chamar /api/marketing/sync
        // (admin) dispara na hora, sem esperar a janela.
        try {
            await queryD1(
                "INSERT INTO crm_settings (key, value) VALUES ('marketing_sync_last_run', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                [JSON.stringify({ at: new Date().toISOString(), erro: e.message })]
            );
        } catch (e2) {}
        return { erro: e.message };
    } finally {
        _mktSyncRunning = false;
    }
}

// ==========================================
// FORMULÁRIOS DO META LEAD ADS -> LEAD NO KANBAN
// ==========================================
// Anúncio com formulário instantâneo não manda mensagem no WhatsApp: o lead
// ficava só na Central de Leads da Meta e nunca chegava ao CRM. Aqui o flow-tick
// busca esses envios a cada META_LEADS_SYNC_MIN (sem webhook pra configurar) e
// cria o lead no Kanban como qualquer outro, com o anúncio de origem em
// ad_referral — a atribuição por campanha do briefing e do ROI já enxerga ele.
// Token: META_LEADS_TOKEN (ou o próprio META_ADS_TOKEN), de um usuário do
// sistema com a Página atribuída e as permissões leads_retrieval,
// pages_show_list, pages_read_engagement e pages_manage_ads.
// Desligado por padrão: só roda com META_LEADS_TOKEN ou META_PAGE_ID configurado.
// A clínica capta por landing page e grupo VIP, não por formulário instantâneo —
// ligado sem uso, só gastava chamada na Meta e gerava alerta falso no briefing.
function metaLeadsConfig() {
    const ativo = !!((process.env.META_LEADS_TOKEN || '').trim() || (process.env.META_PAGE_ID || '').trim());
    const token = (process.env.META_LEADS_TOKEN || process.env.META_ADS_TOKEN || '').trim();
    const paginas = (process.env.META_PAGE_ID || '').split(',').map(s => s.trim()).filter(Boolean);
    return { token, paginas, ok: ativo && !!token };
}

async function metaGraphGet(path, params, token) {
    const url = new URL(`https://graph.facebook.com/${META_GRAPH}/${path}`);
    url.searchParams.set('access_token', token);
    for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, v);
    const j = await (await fetch(url)).json();
    if (j.error) throw new Error(`Graph ${path}: ${j.error.message} (code ${j.error.code}${j.error.error_subcode ? '/' + j.error.error_subcode : ''})`);
    return j;
}

// Ler lead exige o token DA PÁGINA. O usuário do sistema pega o dele em
// /{pagina}?fields=access_token — ou em /me/accounts, que também serve pra
// descobrir as páginas quando META_PAGE_ID não está configurado.
async function metaLeadsPaginas(cfg) {
    if (cfg.paginas.length) {
        return Promise.all(cfg.paginas.map(async id => {
            const p = await metaGraphGet(id, { fields: 'id,name,access_token' }, cfg.token);
            return { id: p.id, nome: p.name, token: p.access_token || cfg.token };
        }));
    }
    const contas = await metaGraphGetAll('me/accounts', { fields: 'id,name,access_token', limit: '100' }, { token: cfg.token });
    return contas.map(p => ({ id: p.id, nome: p.name, token: p.access_token || cfg.token }));
}

function metaLeadCampos(fieldData) {
    const campos = {};
    for (const f of fieldData || []) campos[f.name] = Array.isArray(f.values) ? f.values.join(', ') : '';
    const padrao = new Set(['full_name', 'first_name', 'last_name', 'phone_number', 'email']);
    return {
        nome: campos.full_name || [campos.first_name, campos.last_name].filter(Boolean).join(' '),
        telefone: campos.phone_number || '',
        email: campos.email || '',
        // Perguntas personalizadas do formulário (procedimento de interesse etc.) vão pras notas.
        extras: Object.entries(campos).filter(([k]) => !padrao.has(k)).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`)
    };
}

let _metaLeadgenTableReady = false;
async function ensureMetaLeadgenTable() {
    if (_metaLeadgenTableReady) return;
    await queryD1(`CREATE TABLE IF NOT EXISTS meta_leadgen (
        leadgen_id TEXT PRIMARY KEY, form_id TEXT, lead_id TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    _metaLeadgenTableReady = true;
}

// Cria (ou completa) o lead de UM envio de formulário. Devolve null se esse
// envio já foi importado — a trava é o INSERT OR IGNORE em meta_leadgen.
async function metaLeadImportar(envio, form) {
    const trava = await queryD1Meta('INSERT OR IGNORE INTO meta_leadgen (leadgen_id, form_id) VALUES (?, ?)', [String(envio.id), String(form.id)]);
    if (!trava || !trava.meta || !trava.meta.changes) return null;
    try {
        const { nome, telefone, email, extras } = metaLeadCampos(envio.field_data);
        const tel = normalizePhoneBR(telefone);
        const criado = envio.created_time ? new Date(envio.created_time) : new Date();
        const adRef = JSON.stringify({
            source_id: envio.ad_id || null, source_type: 'ad', headline: form.name || null,
            leadgen_id: String(envio.id), form_id: String(form.id)
        });
        const origem = `Meta Ads (formulário): ${form.name || envio.ad_name || 'Lead Ads'}`;
        const nota = [
            '[Lead de formulário da Meta]',
            `Formulário: ${form.name || form.id}`,
            `Anúncio: ${envio.ad_name || envio.ad_id || '—'}`,
            `Enviado em: ${criado.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`,
            ...(email ? [`E-mail: ${email}`] : []),
            ...extras
        ].join('\n') + '\n\n';

        await ensureCapiColumns(); // ad_referral precisa existir
        let existente = null;
        if (tel) {
            const v = phoneVariants(tel);
            const rows = await queryD1(`SELECT id, notas FROM leads WHERE telefone IN (${v.map(() => '?').join(', ')})`, v);
            existente = rows && rows[0] ? rows[0] : null;
        }

        let leadId;
        if (existente) {
            // Já conversou pelo WhatsApp antes: não duplica, só junta o que o formulário trouxe.
            leadId = existente.id;
            await queryD1(
                "UPDATE leads SET notas = ?, ad_referral = COALESCE(ad_referral, ?), email = COALESCE(NULLIF(email, ''), ?) WHERE id = ?",
                [nota + (existente.notas || ''), adRef, email, leadId]
            );
        } else {
            // created_at = hora do envio (não a da importação), pra o lead cair no
            // dia certo nos relatórios mesmo quando entra pelo backfill.
            const criadoSql = criado.toISOString().slice(0, 19).replace('T', ' ');
            const inserir = id => queryD1(
                'INSERT INTO leads (id, nome, telefone, origem, born, owner_id, column_id, fb_click_id, email, notas, ctwa_clid, ad_referral, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [id, nome || 'Lead formulário', tel, origem, '', '', 'col-entrada', '', email, nota, null, adRef, criadoSql]
            );
            leadId = String(criado.getTime() + Math.floor(Math.random() * 999) + 1);
            try { await inserir(leadId); }
            catch (e) {
                if (!/UNIQUE constraint failed/i.test(e.message || '')) throw e;
                leadId = String(Date.now()) + Math.floor(Math.random() * 90 + 10);
                await inserir(leadId);
            }
        }
        await queryD1('UPDATE meta_leadgen SET lead_id = ? WHERE leadgen_id = ?', [leadId, String(envio.id)]);
        return { leadId, nome: nome || 'Lead formulário', tel, origem, novo: !existente, criado };
    } catch (e) {
        // Solta a trava pra o próximo sync tentar de novo.
        await queryD1('DELETE FROM meta_leadgen WHERE leadgen_id = ?', [String(envio.id)]).catch(() => {});
        throw e;
    }
}

// Busca os envios feitos depois de `desdeSeg` (epoch em segundos) em todos os
// formulários das páginas. `avisar` manda push por lead novo — desligado no
// backfill, senão 30 dias de formulário viram 30 avisos de uma vez.
async function metaLeadsSync({ desdeSeg, avisar = true } = {}) {
    const cfg = metaLeadsConfig();
    if (!cfg.ok) return { skipped: 'sem token (META_LEADS_TOKEN / META_ADS_TOKEN)' };
    await ensureMetaLeadgenTable();
    const out = { paginas: 0, formularios: 0, envios: 0, novos: 0, atualizados: 0, erros: [] };
    const paginas = await metaLeadsPaginas(cfg);
    out.paginas = paginas.length;
    // Token sem pages_show_list (ou sem a Página atribuída) devolve lista vazia
    // em vez de erro — sem isto o sync "dava certo" sem nunca ler formulário.
    if (!paginas.length) throw new Error('nenhuma Página acessível pelo token — falta pages_show_list ou atribuir a Página ao usuário do sistema');
    const filtro = JSON.stringify([{ field: 'time_created', operator: 'GREATER_THAN', value: desdeSeg }]);
    for (const p of paginas) {
        const forms = await metaGraphGetAll(`${p.id}/leadgen_forms`, { fields: 'id,name,status', limit: '100' }, { token: p.token });
        out.formularios += forms.length;
        for (const f of forms) {
            const envios = await metaGraphGetAll(`${f.id}/leads`, {
                fields: 'id,created_time,field_data,ad_id,ad_name', filtering: filtro, limit: '100'
            }, { token: p.token });
            out.envios += envios.length;
            for (const envio of envios) {
                let r;
                try { r = await metaLeadImportar(envio, f); }
                catch (e) { out.erros.push(`${envio.id}: ${e.message}`); continue; }
                if (!r) continue;
                if (!r.novo) { out.atualizados++; continue; }
                out.novos++;
                await queryD1(
                    'INSERT INTO crm_notifications (id, message, created_at) VALUES (?, ?, CURRENT_TIMESTAMP)',
                    [`leadform-${r.leadId}`, `📝 Novo lead de formulário: ${r.nome} — ${r.origem}`]
                ).catch(() => {});
                if (avisar) {
                    await sendPushToAll(`📝 Novo lead de formulário: ${r.nome}`,
                        'Preencheu o formulário do anúncio — ainda não mandou mensagem. Chamar pelo WhatsApp.',
                        r.tel ? { phone: r.tel } : {}).catch(() => {});
                }
            }
        }
    }
    if (out.novos || out.atualizados) console.log(`[lead-ads] ${out.novos} lead(s) novo(s), ${out.atualizados} completado(s) de ${out.envios} envio(s).`);
    return out;
}

// Cadência própria dentro do flow-tick. A janela volta 15 min além da última
// rodada, pra não perder envio que a Meta demorou a disponibilizar (a trava em
// meta_leadgen impede duplicar o que cair duas vezes).
let _metaLeadsRunning = false;
async function metaLeadsTick() {
    if (_metaLeadsRunning) return { skipped: 'em andamento' };
    if (!metaLeadsConfig().ok) return { skipped: 'sem config' };
    const everyMin = Number(process.env.META_LEADS_SYNC_MIN) || 5;
    let last = null;
    try {
        const r = await queryD1("SELECT value FROM crm_settings WHERE key = 'meta_leads_last_run'");
        last = r && r[0] ? JSON.parse(r[0].value || '{}') : null;
    } catch (e) {}
    const lastAt = last && last.at ? new Date(last.at).getTime() : 0;
    if (lastAt && Date.now() - lastAt < everyMin * 60000) return { skipped: 'dentro da janela' };

    const ultimoOk = last && last.ok_at ? new Date(last.ok_at).getTime() : 0;
    const desdeSeg = Math.floor(((ultimoOk || Date.now() - 86400000) - 15 * 60000) / 1000);
    const grava = v => queryD1(
        "INSERT INTO crm_settings (key, value) VALUES ('meta_leads_last_run', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [JSON.stringify(v)]
    ).catch(() => {});
    _metaLeadsRunning = true;
    try {
        const out = await metaLeadsSync({ desdeSeg, avisar: true });
        const agora = new Date().toISOString();
        await grava({ at: agora, ok_at: agora, ...out });
        return out;
    } catch (e) {
        console.error('[lead-ads] tick falhou:', e.message);
        // Erro também carimba `at` (pra não martelar a Meta a cada tick), mas
        // mantém ok_at — a próxima rodada boa busca desde o último sucesso.
        await grava({ at: new Date().toISOString(), ok_at: last && last.ok_at, erro: e.message });
        return { erro: e.message };
    } finally {
        _metaLeadsRunning = false;
    }
}

// Backfill manual (admin): ?dias=30 busca os envios dos últimos N dias (a Meta
// guarda 90). Não manda push por lead — devolve o resumo.
app.post('/api/meta-leads/sync', async (req, res) => {
    if (!(req.user && (req.user.role === 'admin' || req.user.username === 'admin'))) {
        return res.status(403).json({ error: 'Só admin.' });
    }
    try {
        const dias = Math.min(Math.max(Number(req.query.dias) || 30, 1), 90);
        const out = await metaLeadsSync({ desdeSeg: Math.floor((Date.now() - dias * 86400000) / 1000), avisar: false });
        res.json(out);
    } catch (e) {
        console.error('[lead-ads] sync manual:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// Status da integração — o que está configurado e quando rodou o último sync.
app.get('/api/marketing/status', async (req, res) => {
    const cfg = metaAdsConfig();
    let last = null;
    try {
        const r = await queryD1("SELECT value FROM crm_settings WHERE key = 'marketing_sync_last_run'");
        last = r && r[0] ? JSON.parse(r[0].value || 'null') : null;
    } catch (e) {}
    res.json({
        configurado: cfg.ok,
        conta: cfg.acct ? `act_${cfg.acct}` : null,
        token_source: process.env.META_ADS_TOKEN ? 'META_ADS_TOKEN'
            : process.env.META_API_MARKETING ? 'META_API_MARKETING'
            : process.env.META_ACCESS_TOKEN ? 'META_ACCESS_TOKEN' : null,
        appsecret_proof: false, // desligado de propósito nessa chamada — ver metaGraphGetAll
        graph: META_GRAPH,
        ultimo_sync: last
    });
});

// Dispara o sync na hora. ?days=30 pra backfill. Só admin.
app.post('/api/marketing/sync', async (req, res) => {
    if (!(req.user && (req.user.role === 'admin' || req.user.username === 'admin'))) {
        return res.status(403).json({ error: 'Só admin.' });
    }
    try {
        const days = Math.min(Math.max(Number(req.query.days) || 3, 1), 90);
        const out = await syncMetaMarketing({ days });
        res.json(out);
    } catch (e) {
        console.error('[marketing] sync manual:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// ROI por campanha: gasto (Meta) x leads atribuídos x estágio do Kanban.
// ?since=YYYY-MM-DD&until=YYYY-MM-DD (default: últimos 30 dias)
app.get('/api/marketing/roi', async (req, res) => {
    try {
        await ensureAdTables();
        const fmt = d => d.toISOString().slice(0, 10);
        const until = (req.query.until || fmt(new Date())).slice(0, 10);
        const since = (req.query.since || fmt(new Date(Date.now() - 30 * 86400 * 1000))).slice(0, 10);

        // gasto por campanha na janela
        const spendRows = await queryD1(
            `SELECT i.campaign_id,
                    COALESCE(c.name, '(campanha ' || i.campaign_id || ')') AS name,
                    SUM(i.spend) AS spend, SUM(i.impressions) AS impressions,
                    SUM(i.clicks) AS clicks, SUM(i.msg_started) AS msg_started
             FROM ad_insights_daily i
             LEFT JOIN ad_campaigns c ON c.id = i.campaign_id
             WHERE i.date BETWEEN ? AND ?
             GROUP BY i.campaign_id`,
            [since, until]
        );

        // mapa ad_id -> campanha, pra atribuir lead pelo source_id do referral
        const adRows = await queryD1('SELECT id, campaign_id FROM ad_ads', []);
        const adToCampaign = new Map(adRows.map(a => [String(a.id), String(a.campaign_id || '')]));

        // leads do período que vieram de anúncio Meta
        const leads = await queryD1(
            `SELECT id, origem, ad_referral, column_id, valor_recebido, orcamento, qualificado_em
             FROM leads
             WHERE date(created_at) BETWEEN ? AND ?
               AND (ad_referral IS NOT NULL OR origem LIKE 'Meta Ads%')`,
            [since, until]
        );

        const UNATTR = '__sem_campanha__';
        const buckets = new Map();
        const bucket = (id, name) => {
            if (!buckets.has(id)) buckets.set(id, {
                campaign_id: id === UNATTR ? null : id, name,
                gasto: 0, impressions: 0, clicks: 0, msg_started: 0,
                leads: 0, qualificados: 0, consultas: 0, ganhos: 0, receita: 0
            });
            return buckets.get(id);
        };

        for (const row of spendRows) {
            const b = bucket(String(row.campaign_id || UNATTR), row.name || 'Meta Ads');
            b.gasto += _num(row.spend);
            b.impressions += _num(row.impressions);
            b.clicks += _num(row.clicks);
            b.msg_started += _num(row.msg_started);
        }

        for (const l of leads) {
            let campId = '';
            try {
                const ref = l.ad_referral ? JSON.parse(l.ad_referral) : null;
                if (ref && ref.source_id) campId = adToCampaign.get(String(ref.source_id)) || '';
            } catch (e) {}
            const key = campId || UNATTR;
            const name = campId
                ? (buckets.get(campId)?.name || `(campanha ${campId})`)
                : 'Meta Ads (não atribuído a campanha)';
            const b = bucket(key, name);
            b.leads += 1;
            if (l.qualificado_em) b.qualificados += 1;
            if (l.column_id === 'col-agendado' || l.column_id === 'col-ganho') b.consultas += 1;
            if (l.column_id === 'col-ganho') {
                b.ganhos += 1;
                const v = leadPurchaseValueBRL(l);
                if (v) b.receita += v;
            }
        }

        const round2 = n => Math.round(n * 100) / 100;
        const campanhas = [...buckets.values()].map(b => ({
            ...b,
            gasto: round2(b.gasto),
            receita: round2(b.receita),
            custo_por_lead: b.leads ? round2(b.gasto / b.leads) : null,
            custo_por_qualificado: b.qualificados ? round2(b.gasto / b.qualificados) : null,
            custo_por_consulta: b.consultas ? round2(b.gasto / b.consultas) : null,
            custo_por_ganho: b.ganhos ? round2(b.gasto / b.ganhos) : null,
            roas: b.gasto ? round2(b.receita / b.gasto) : null
        })).sort((a, b) => b.gasto - a.gasto);

        const t = campanhas.reduce((s, c) => ({
            gasto: s.gasto + c.gasto, receita: s.receita + c.receita,
            msg_started: s.msg_started + (c.msg_started || 0),
            leads: s.leads + c.leads, qualificados: s.qualificados + c.qualificados,
            consultas: s.consultas + c.consultas, ganhos: s.ganhos + c.ganhos
        }), { gasto: 0, receita: 0, msg_started: 0, leads: 0, qualificados: 0, consultas: 0, ganhos: 0 });

        res.json({
            periodo: { since, until },
            totais: {
                ...t, gasto: round2(t.gasto), receita: round2(t.receita),
                custo_por_lead: t.leads ? round2(t.gasto / t.leads) : null,
                custo_por_consulta: t.consultas ? round2(t.gasto / t.consultas) : null,
                roas: t.gasto ? round2(t.receita / t.gasto) : null
            },
            campanhas
        });
    } catch (e) {
        console.error('[marketing] roi:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// Catálogo campanha › conjunto › anúncio (o que o último sync trouxe da Meta).
// O front cruza com leads.ad_referral.source_id pra mostrar de qual anúncio o
// lead veio e pra montar o público de disparo por campanha/conjunto/anúncio.
app.get('/api/marketing/ad-catalog', async (req, res) => {
    try {
        await ensureAdTables();
        const [campaigns, ads] = await Promise.all([
            queryD1('SELECT id, name, status, objective FROM ad_campaigns', []),
            queryD1('SELECT id, campaign_id, adset_id, adset_name, name, status, thumbnail_url FROM ad_ads', [])
        ]);
        const adsets = new Map();
        for (const a of ads || []) {
            if (a.adset_id && !adsets.has(a.adset_id)) {
                adsets.set(a.adset_id, { id: a.adset_id, name: a.adset_name || `(conjunto ${a.adset_id})`, campaign_id: a.campaign_id || '' });
            }
        }
        res.json({ campaigns: campaigns || [], adsets: [...adsets.values()], ads: ads || [] });
    } catch (e) {
        console.error('[marketing] ad-catalog:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// Criar um novo lead
app.post('/api/leads', async (req, res) => {
    const { id, nome, telefone, origem, born, owner_id, column_id, fb_click_id, email, notas, tags, valor_recebido, orcamento } = req.body;
    try {
        // Ponto único de criação de lead (usado tanto pelo cadastro manual quanto pelo chat
        // criando lead automaticamente): se já existe um lead com esse número em qualquer
        // forma equivalente (com/sem 55, com/sem o 9º dígito), não duplica — devolve o já existente.
        if (telefone) {
            const variants = phoneVariants(telefone);
            const placeholders = variants.map(() => '?').join(', ');
            const existingRows = await queryD1(`SELECT id FROM leads WHERE telefone IN (${placeholders})`, variants);
            if (existingRows && existingRows.length > 0) {
                return res.json({ success: true, id: existingRows[0].id, duplicate: true });
            }
        }

        await queryD1(
            'INSERT INTO leads (id, nome, telefone, origem, born, owner_id, column_id, fb_click_id, email, notas, tags, valor_recebido, orcamento) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [id, nome, telefone ? normalizePhoneBR(telefone) : '', origem || '', born || '', owner_id || null, column_id || 'col-entrada', fb_click_id || '', email || '', notas || '', tags || '', valor_recebido || null, orcamento || '']
        );
        const pipelineId = req.body.pipeline_id;
        if (pipelineId && pipelineId !== DEFAULT_PIPELINE_ID) {
            await ensurePipelines();
            await queryD1('UPDATE leads SET pipeline_id = ? WHERE id = ? AND EXISTS (SELECT 1 FROM crm_pipelines WHERE id = ?)',
                [pipelineId, id, pipelineId]);
        }
        broadcastLeadsUpdate('created', id);
        if (valor_recebido || orcamento) await syncLeadPagamento(id);
        res.json({ success: true, id });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Ordem do funil — usada por 'advance_only' pra impedir retrocesso (ver abaixo).
const LEAD_FUNNEL_ORDER = ORDEM_DO_FUNIL;

// Atualizar dados de um lead (coluna e/ou notas)
app.put('/api/leads/:id', async (req, res) => {
    const { id } = req.params;
    let { column_id, notas, nome, telefone, born, email, tags, valor_recebido, orcamento, campaign_opt_out, ai_enabled, cpf, endereco, empresa_id, no_auto_assign, advance_only } = req.body;
    try {
        const leadRows = await queryD1('SELECT * FROM leads WHERE id = ?', [id]);
        const lead = leadRows && leadRows.length > 0 ? leadRows[0] : null;

        if (!lead) return res.status(404).json({ error: 'Lead não encontrado' });

        // advance_only: usado pelos gatilhos automáticos (abrir a conversa, mandar
        // mensagem) que só deveriam EMPURRAR o lead pra frente no funil (Entrada ->
        // Contatado). Sem isso, um estado desatualizado no navegador do atendente
        // (corrida entre abas, SSE atrasado) podia rebaixar um lead que já estava em
        // Agendado/Ganho de volta pra Contatado. O servidor decide pela coluna atual
        // no banco, não pelo que o cliente acha que é — nunca deixa retroceder.
        if (advance_only && column_id !== undefined) {
            const curIdx = LEAD_FUNNEL_ORDER.indexOf(lead.column_id);
            const newIdx = LEAD_FUNNEL_ORDER.indexOf(column_id);
            if (curIdx !== -1 && newIdx !== -1 && curIdx >= newIdx) {
                column_id = undefined; // mantém a coluna atual, ignora só essa parte do PUT
            }
            // Etapa livre (stg_...) foi escolha manual de alguém — gatilho automático
            // não tem como saber se ela vem antes ou depois de Contatado, então não mexe.
            if (String(lead.column_id || '').startsWith('stg_')) column_id = undefined;
        }

        const updates = [];
        const params = [];

        // Troca de funil: null/'principal' = funil principal. Se o lead estava numa
        // etapa livre do funil antigo (que não existe no novo), cai em Entrada.
        const { pipeline_id } = req.body;
        if (pipeline_id !== undefined) {
            await ensurePipelines();
            const alvo = !pipeline_id || pipeline_id === DEFAULT_PIPELINE_ID ? null : String(pipeline_id);
            if (alvo) {
                const existe = await queryD1('SELECT id FROM crm_pipelines WHERE id = ?', [alvo]);
                if (!existe || !existe[0]) return res.status(400).json({ error: 'Funil não encontrado.' });
            }
            updates.push('pipeline_id = ?');
            params.push(alvo);
            if (column_id === undefined && String(lead.column_id || '').startsWith('stg_')) {
                column_id = 'col-entrada';
            }
        }

        // Auto-assign: se o lead não tem dono e um usuário logado está trabalhando ele
        // (arrastando, editando, orçando). Abrir a conversa manda no_auto_assign=true —
        // só olhar a conversa não é atender, então não vira dono nem entra no ranking.
        let logouAtendimentoIniciado = false;
        if (!lead.owner_id && req.user && req.user.username && !no_auto_assign) {
            updates.push('owner_id = ?');
            params.push(req.user.username);
            updates.push('assigned_at = CURRENT_TIMESTAMP');
            logouAtendimentoIniciado = true;
        }

        if (column_id !== undefined) {
            updates.push('column_id = ?');
            params.push(column_id || 'col-entrada');
            // Saiu da fila de "quentes" (agendou, fechou ou foi descartado): limpa a
            // marca, senão o aviso vermelho contava o lead pra sempre.
            if (['col-agendado', 'col-ganho', 'col-perdido'].includes(column_id)) updates.push('qualificado_em = NULL');
        }
        if (notas !== undefined) {
            updates.push('notas = ?');
            params.push(notas);
        }
        if (nome !== undefined) {
            updates.push('nome = ?');
            params.push(nome);
        }
        if (telefone !== undefined) {
            updates.push('telefone = ?');
            params.push(telefone);
        }
        if (born !== undefined) {
            updates.push('born = ?');
            params.push(born);
        }
        if (email !== undefined) {
            updates.push('email = ?');
            params.push(email);
        }
        if (tags !== undefined) {
            updates.push('tags = ?');
            params.push(tags);
        }
        if (valor_recebido !== undefined) {
            updates.push('valor_recebido = ?');
            params.push(valor_recebido);
        }
        if (orcamento !== undefined) {
            updates.push('orcamento = ?');
            params.push(orcamento);
        }
        const valueColumns = ['col-orcado', 'col-negociando', 'col-agendado', 'col-ganho'];
        if (valor_recebido !== undefined || orcamento !== undefined || (column_id !== undefined && valueColumns.includes(column_id))) {
            updates.push('data_valor = ?');
            params.push(new Date().toISOString().slice(0, 19).replace('T', ' '));
        }
        if (campaign_opt_out !== undefined) {
            updates.push('campaign_opt_out = ?');
            params.push(campaign_opt_out ? 1 : 0);
        }
        if (ai_enabled !== undefined) {
            updates.push('ai_enabled = ?');
            params.push(ai_enabled ? 1 : 0);
        }
        if (cpf !== undefined) {
            updates.push('cpf = ?');
            params.push((cpf || '').trim() || null);
        }
        if (endereco !== undefined) {
            updates.push('endereco = ?');
            params.push((endereco || '').trim() || null);
        }
        if (empresa_id !== undefined) {
            updates.push('empresa_id = ?');
            params.push(empresa_id || null);
        }

        if (updates.length > 0) {
            params.push(id);
            await queryD1(`UPDATE leads SET ${updates.join(', ')} WHERE id = ?`, params);

            // Cascata para histórico de agendamentos se existirem registros com o mesmo lead_id
            try {
                if (nome !== undefined) {
                    await queryD1('UPDATE agendamentos_financeiro SET nome_paciente = ? WHERE lead_id = ?', [nome, id]);
                }
                if (orcamento !== undefined) {
                    try {
                        const parsed = typeof orcamento === 'string' ? JSON.parse(orcamento) : orcamento;
                        if (parsed && parsed.procedimento) {
                            await queryD1('UPDATE agendamentos_financeiro SET procedimento = ? WHERE lead_id = ?', [parsed.procedimento, id]);
                        }
                    } catch(err) {}
                }
            } catch (err) {
                console.error("Erro na cascata do histórico financeiro:", err);
            }
        }

        // Feedback de conversão pro Meta Ads nas transições reais de funil.
        // fireCapiForLead lê o lead já atualizado, calcula o valor e trava por flag.
        if (column_id && lead && column_id !== lead.column_id) {
            if (column_id === 'col-agendado') {
                await fireCapiForLead(id, 'Schedule').catch(e => console.error('CAPI Schedule:', e.message));
            }
            if (column_id === 'col-ganho') {
                await fireCapiForLead(id, 'Purchase').catch(e => console.error('CAPI Purchase:', e.message));
            }
        }

        // Histórico estruturado: auto-assign = "iniciou atendimento"; mudança de
        // coluna cobre sozinha "abriu/fechou orçamento", "agendou", "fechou venda"
        // — é tudo a mesma transição de etapa vista de ângulos diferentes.
        const actorUser = (req.user && req.user.username) || null;
        if (logouAtendimentoIniciado) {
            logLeadEvent(id, 'atendimento_iniciado', actorUser);
        }
        if (column_id && lead && column_id !== lead.column_id) {
            logLeadEvent(id, 'mudanca_coluna', actorUser, JSON.stringify({ de: lead.column_id, para: column_id }));
        }

        // Carimba a data do pagamento na transição que torna o card "pago"
        // (entrou em Ganho, ou ganhou valor_recebido). O Financeiro usa essa
        // data como pago_em — não a data em que o orçamento foi montado.
        const virouGanho = column_id === 'col-ganho' && lead && lead.column_id !== 'col-ganho';
        const ganhouValor = valor_recebido !== undefined && valor_recebido && (lead && !lead.valor_recebido);
        if (virouGanho || ganhouValor) {
            await queryD1(
                'UPDATE leads SET data_pagamento = COALESCE(data_pagamento, ?) WHERE id = ?',
                [new Date().toISOString().slice(0, 19).replace('T', ' '), id]
            ).catch(() => {});
        }

        // Espelha o estado do card na tela Financeiro. Dispara em QUALQUER
        // mudança de coluna (inclusive sair de Ganho/Agendado -> o espelho
        // volta a pendente ou some), além de valor/orçamento.
        if (valor_recebido !== undefined || orcamento !== undefined || column_id !== undefined) {
            await syncLeadPagamento(id, 'lead-update');
            markLeadPagDirty(id);
        }

        broadcastLeadsUpdate('updated', id);
        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ==== ORÇAMENTOS (múltiplos procedimentos por lead) ====
// leads.orcamento passou de "um objeto único" pra "um array de itens" — essa
// função lê qualquer um dos dois formatos, convertendo o antigo (objeto sem
// id, de antes dessa mudança) em uma lista de 1 item só pra exibição/edição,
// sem precisar de uma migração em massa no banco.
function parseOrcamentoArray(raw) {
    if (!raw) return [];
    let parsed;
    try { parsed = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return []; }
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
        return [{ id: 'legacy', ...parsed }];
    }
    return [];
}

// Qualquer atendente pode adicionar um procedimento orçado — não apaga os
// que já existem (diferente do PUT /api/leads/:id genérico, que sobrescrevia
// o campo "orcamento" inteiro).
app.post('/api/leads/:id/orcamentos', async (req, res) => {
    const { id } = req.params;
    const { procedimento, valor, desconto, formaPagamento, condicoes } = req.body;
    try {
        const leadRows = await queryD1('SELECT orcamento, owner_id, column_id FROM leads WHERE id = ?', [id]);
        if (!leadRows || leadRows.length === 0) return res.status(404).json({ error: 'Lead não encontrado' });

        const items = parseOrcamentoArray(leadRows[0].orcamento);
        const eraPrimeiroItem = items.length === 0;
        const colunaAnterior = leadRows[0].column_id;
        const newItem = {
            id: `orc-${Date.now()}`,
            procedimento: procedimento || '',
            valor: valor || '',
            desconto: desconto || '',
            formaPagamento: formaPagamento || '',
            condicoes: condicoes || '',
            created_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
            created_by: req.user?.username || null
        };
        items.push(newItem);

        let updateOwnerSql = '';
        // Etapa livre (stg_...) foi escolha manual — orçamento novo não arranca o lead dela.
        // Em Negociando o orçamento já foi passado: não volta pra Valor apresentado.
        const colunaDestino = String(colunaAnterior || '').startsWith('stg_') || colunaAnterior === 'col-negociando' ? colunaAnterior : 'col-orcado';
        const params = [JSON.stringify(items), colunaDestino, newItem.created_at];
        
        if (!leadRows[0].owner_id && req.user && req.user.username) {
            updateOwnerSql = ', owner_id = ?, assigned_at = CURRENT_TIMESTAMP';
            params.push(req.user.username);
        }
        params.push(id);

        await queryD1(
            `UPDATE leads SET orcamento = ?, column_id = ?, data_valor = ? ${updateOwnerSql} WHERE id = ?`,
            params
        );

        // Histórico estruturado.
        if (updateOwnerSql) logLeadEvent(id, 'atendimento_iniciado', req.user?.username, 'via abertura de orçamento');
        if (eraPrimeiroItem) logLeadEvent(id, 'orcamento_aberto', req.user?.username, newItem.procedimento);
        if (colunaAnterior !== colunaDestino) logLeadEvent(id, 'mudanca_coluna', req.user?.username, JSON.stringify({ de: colunaAnterior, para: colunaDestino }));

        try {
            if (newItem.procedimento) {
                await queryD1(
                    'UPDATE agendamentos_financeiro SET procedimento = ?, orcado_por = ? WHERE lead_id = ?',
                    [newItem.procedimento, newItem.created_by, id]
                );
            }
        } catch (err) { console.error('Erro na cascata do histórico financeiro:', err); }

        await syncLeadPagamento(id);
        res.status(201).json({ success: true, item: newItem, items });
    } catch (e) {
        console.error('Erro ao adicionar orçamento:', e);
        res.status(500).json({ error: 'Erro interno ao adicionar orçamento.' });
    }
});

// Editar e excluir um procedimento já orçado é só pra admin — evita que um
// orçamento fechado com o paciente seja alterado/apagado por engano.
app.put('/api/leads/:id/orcamentos/:orcId', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem editar um orçamento já registrado.' });
    }
    const { id, orcId } = req.params;
    const { procedimento, valor, desconto, formaPagamento, condicoes } = req.body;
    try {
        const leadRows = await queryD1('SELECT orcamento FROM leads WHERE id = ?', [id]);
        if (!leadRows || leadRows.length === 0) return res.status(404).json({ error: 'Lead não encontrado' });

        const items = parseOrcamentoArray(leadRows[0].orcamento);
        const idx = items.findIndex(i => i.id === orcId);
        if (idx === -1) return res.status(404).json({ error: 'Procedimento orçado não encontrado' });

        items[idx] = { ...items[idx], procedimento, valor, desconto, formaPagamento, condicoes };
        await queryD1('UPDATE leads SET orcamento = ? WHERE id = ?', [JSON.stringify(items), id]);

        try {
            if (procedimento) {
                await queryD1('UPDATE agendamentos_financeiro SET procedimento = ? WHERE lead_id = ?', [procedimento, id]);
            }
        } catch (err) { console.error('Erro na cascata do histórico financeiro:', err); }

        await syncLeadPagamento(id);
        res.json({ success: true, items });
    } catch (e) {
        console.error('Erro ao editar orçamento:', e);
        res.status(500).json({ error: 'Erro interno ao editar orçamento.' });
    }
});

app.delete('/api/leads/:id/orcamentos/:orcId', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem excluir um orçamento já registrado.' });
    }
    const { id, orcId } = req.params;
    try {
        const leadRows = await queryD1('SELECT orcamento FROM leads WHERE id = ?', [id]);
        if (!leadRows || leadRows.length === 0) return res.status(404).json({ error: 'Lead não encontrado' });

        const items = parseOrcamentoArray(leadRows[0].orcamento).filter(i => i.id !== orcId);
        await queryD1('UPDATE leads SET orcamento = ? WHERE id = ?', [JSON.stringify(items), id]);
        await syncLeadPagamento(id);
        res.json({ success: true, items });
    } catch (e) {
        console.error('Erro ao excluir orçamento:', e);
        res.status(500).json({ error: 'Erro interno ao excluir orçamento.' });
    }
});

// ==== TRAVA DE ATENDIMENTO (evita que dois atendentes atropelem o mesmo lead) ====
// Enquanto um atendente estiver ativo numa conversa, ela fica travada para ele.
// Após LOCK_TIMEOUT_MINUTES sem renovação (heartbeat), a trava expira e a conversa
// volta a ficar disponível para qualquer atendente assumir.
const LOCK_TIMEOUT_MINUTES = 5;

// Assume o atendimento de um lead. É idempotente para quem já é o dono, e só
// permite "roubar" a posse se ela estiver vaga ou expirada (evita corrida entre
// dois atendentes abrindo o mesmo chat ao mesmo tempo, pois é um UPDATE condicional único).
app.post('/api/leads/:id/claim', async (req, res) => {
    const { id } = req.params;
    const username = req.user.username;
    try {
        await queryD1(
            `UPDATE leads SET owner_id = ?, assigned_at = CURRENT_TIMESTAMP
             WHERE id = ?
             AND (owner_id IS NULL OR owner_id = ? OR assigned_at IS NULL OR assigned_at < datetime('now', '-${LOCK_TIMEOUT_MINUTES} minutes'))`,
            [username, id, username]
        );

        const rows = await queryD1('SELECT id, owner_id, assigned_at FROM leads WHERE id = ?', [id]);
        const lead = rows && rows[0];
        if (!lead) return res.status(404).json({ error: 'Lead não encontrado' });

        if (lead.owner_id === username) {
            broadcastLeadsUpdate('updated', id);
            return res.json({ success: true, owner_id: lead.owner_id, assigned_at: lead.assigned_at });
        }
        return res.status(409).json({ error: 'Conversa em atendimento por outro atendente.', owner_id: lead.owner_id, assigned_at: lead.assigned_at });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Renova a posse (heartbeat) enquanto o atendente segue ativo na conversa.
app.post('/api/leads/:id/renew', async (req, res) => {
    const { id } = req.params;
    const username = req.user.username;
    try {
        await queryD1(
            `UPDATE leads SET assigned_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?`,
            [id, username]
        );

        const rows = await queryD1('SELECT id, owner_id, assigned_at FROM leads WHERE id = ?', [id]);
        const lead = rows && rows[0];
        if (!lead) return res.status(404).json({ error: 'Lead não encontrado' });

        if (lead.owner_id === username) {
            return res.json({ success: true, owner_id: lead.owner_id, assigned_at: lead.assigned_at });
        }
        return res.status(409).json({ error: 'A posse desta conversa expirou e foi assumida por outro atendente.', owner_id: lead.owner_id, assigned_at: lead.assigned_at });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Libera a conversa explicitamente (ex.: ao fechar a aba/trocar de conversa).
app.post('/api/leads/:id/release', async (req, res) => {
    const { id } = req.params;
    const username = req.user.username;
    try {
        await queryD1(
            `UPDATE leads SET owner_id = NULL, assigned_at = NULL WHERE id = ? AND owner_id = ?`,
            [id, username]
        );
        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ==== PRESENÇA EM CONVERSA (avatar do atendente no card do chat) ====
// Só informativo. Não mexe em owner_id/assigned_at. Um atendente "está na
// conversa" enquanto pinga; a presença vence sozinha após PRESENCE_TTL_SECONDS.
const PRESENCE_TTL_SECONDS = 60;

// Entrou na conversa / segue nela (ping a cada ~20s pelo front).
app.post('/api/leads/:id/viewing', async (req, res) => {
    const { id } = req.params;
    const username = req.user.username;
    try {
        await queryD1(
            `INSERT INTO crm_chat_presence (lead_id, username, entered_at, last_ping_at)
             VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
             ON CONFLICT(lead_id, username) DO UPDATE SET last_ping_at = CURRENT_TIMESTAMP`,
            [id, username]
        );
        broadcastLeadsUpdate('presence', id);
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao registrar presença na conversa:', e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Saiu da conversa (troca de conversa / fechou a aba — via sendBeacon).
app.post('/api/leads/:id/leave', async (req, res) => {
    const { id } = req.params;
    const username = req.user.username;
    try {
        await queryD1('DELETE FROM crm_chat_presence WHERE lead_id = ? AND username = ?', [id, username]);
        broadcastLeadsUpdate('presence', id);
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao sair da presença da conversa:', e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Quem está em cada conversa agora. Ignora pings vencidos e faz uma faxina barata
// das linhas bem antigas. Resposta: { "<leadId>": [{ username, display_name, avatar_url }] }
app.get('/api/chat-presence', async (req, res) => {
    try {
        queryD1("DELETE FROM crm_chat_presence WHERE last_ping_at < datetime('now', '-1 hour')").catch(() => {});
        const rows = await queryD1(
            `SELECT p.lead_id, p.username, u.display_name, u.avatar_url
             FROM crm_chat_presence p
             LEFT JOIN crm_users u ON u.username = p.username
             WHERE p.last_ping_at > datetime('now', '-${PRESENCE_TTL_SECONDS} seconds')
             ORDER BY p.entered_at ASC`
        );
        const map = {};
        (rows || []).forEach(r => {
            (map[r.lead_id] = map[r.lead_id] || []).push({
                username: r.username,
                display_name: r.display_name || r.username,
                avatar_url: r.avatar_url || null
            });
        });
        res.json(map);
    } catch (e) {
        console.error('Erro ao listar presença nas conversas:', e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Transfere a conversa pra outro atendente por escolha própria de quem está com ela agora
// (handoff deliberado — diferente da expiração automática por inatividade). Só quem é dono
// da conversa no momento pode ceder, e só pra um usuário que realmente existe no sistema.
app.post('/api/leads/:id/transfer', async (req, res) => {
    const { id } = req.params;
    const { to } = req.body;
    const username = req.user.username;

    if (!to || typeof to !== 'string') {
        return res.status(400).json({ error: 'Informe pra quem transferir a conversa.' });
    }
    if (to === username) {
        return res.status(400).json({ error: 'Você já está com essa conversa.' });
    }

    try {
        const targetUserRows = await queryD1('SELECT username FROM crm_users WHERE username = ?', [to]);
        if (!targetUserRows || targetUserRows.length === 0) {
            return res.status(404).json({ error: 'Esse usuário não existe.' });
        }

        const isAdmin = req.user.role === 'admin' || req.user.username === 'admin';
        if (isAdmin) {
            await queryD1(
                `UPDATE leads SET owner_id = ?, assigned_at = CURRENT_TIMESTAMP WHERE id = ?`,
                [to, id]
            );
        } else {
            await queryD1(
                `UPDATE leads SET owner_id = ?, assigned_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ?`,
                [to, id, username]
            );
        }

        const rows = await queryD1('SELECT id, owner_id, assigned_at FROM leads WHERE id = ?', [id]);
        const lead = rows && rows[0];
        if (!lead) return res.status(404).json({ error: 'Lead não encontrado' });

        if (lead.owner_id === to) {
            broadcastLeadsUpdate('updated', id);
            return res.json({ success: true, owner_id: lead.owner_id, assigned_at: lead.assigned_at });
        }
        return res.status(409).json({ error: 'Você não está mais com essa conversa pra poder transferir.', owner_id: lead.owner_id, assigned_at: lead.assigned_at });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Devolver a conversa para a IA: tira o responsável humano, religa a IA do lead,
// encerra qualquer fluxo que esteja "segurando" a conversa e, se o lead estiver
// fora das colunas que a IA atende, traz de volta pra "col-contatado".
// Devolve um lead pra IA: tira o dono, liga a IA, põe numa etapa em que ela atende
// e encerra os fluxos do número (senão flowDispatchInbound continua interceptando
// e a IA nunca responde). Usado pelo "Ligar IA" de uma conversa e pelo de várias.
async function devolverLeadParaIa(lead, actor) {
    const id = lead.id;
    const AI_COLS = ETAPAS_DA_IA;
    const LOCKED_COLS = ['col-ganho', 'col-perdido'];
    let warning = null;
    let targetCol = lead.column_id;
    if (!AI_COLS.includes(lead.column_id)) {
        if (LOCKED_COLS.includes(lead.column_id)) {
            warning = 'Lead está em "' + lead.column_id + '". A IA não atende nessa coluna — mova pro funil se quiser que ela responda.';
        } else {
            targetCol = 'col-contatado';
        }
    }
    const curTags = lead.tags ? String(lead.tags).split(',').map(s => s.trim()).filter(Boolean) : [];
    const newTags = curTags.filter(t => t !== 'ia-qualificado').join(',');
    await queryD1(
        'UPDATE leads SET owner_id = NULL, assigned_at = NULL, ai_enabled = 1, column_id = ?, tags = ?, qualificado_em = NULL WHERE id = ?',
        [targetCol, newTags, id]
    );
    logLeadEvent(id, 'devolvido_para_ia', actor);
    try {
        const variants = phoneVariants(lead.telefone || '');
        if (variants.length) {
            const ph = variants.map(() => '?').join(', ');
            await queryD1(
                `UPDATE crm_flow_runs SET status = 'done', updated_at = CURRENT_TIMESTAMP WHERE phone IN (${ph}) AND status IN ('running','waiting_reply','sleeping')`,
                variants
            );
        }
    } catch (e) { console.error('handoff-ai: encerrar fluxos falhou:', e.message); }
    return { targetCol, warning };
}

// "Ligar IA" em várias conversas selecionadas no chat. Liga na hora; quem está
// esperando resposta (última mensagem é do paciente, dentro das 24h da Meta)
// entra na fila de respostas da IA, espaçado, e o /api/flow-tick manda aos poucos
// — responder dezenas de uma vez estouraria o tempo da requisição.
app.post('/api/leads/handoff-ai-lote', async (req, res) => {
    const ids = Array.isArray(req.body && req.body.lead_ids) ? [...new Set(req.body.lead_ids.map(String))].slice(0, 300) : [];
    if (!ids.length) return res.status(400).json({ error: 'Nenhuma conversa selecionada.' });
    try {
        const ph = ids.map(() => '?').join(',');
        const leadsLote = await queryD1(`SELECT id, column_id, tags, telefone FROM leads WHERE id IN (${ph})`, ids) || [];
        const filaViva = await rotinaPorMinutoViva();
        if (filaViva) await iaFilaTabela();
        let ligadas = 0, naFila = 0;
        const travadas = [];
        const limite24h = flowDbTime(-24 * 60 * 60 * 1000);
        for (const lead of leadsLote) {
            const { targetCol, warning } = await devolverLeadParaIa(lead, req.user?.username);
            ligadas++;
            if (warning) { travadas.push({ id: lead.id, column_id: targetCol }); continue; }
            if (!filaViva) continue;
            try {
                const v = phoneVariants(lead.telefone || '');
                if (!v.length) continue;
                const ult = await queryD1(
                    `SELECT id, direction, timestamp FROM wa_messages WHERE phone IN (${v.map(() => '?').join(',')}) ORDER BY timestamp DESC LIMIT 1`, v);
                const m = ult && ult[0];
                if (!m || m.direction !== 'in' || String(m.timestamp) < limite24h) continue;
                // 20s entre uma e outra: a rotina manda até 8 por minuto.
                const r = await queryD1Meta(
                    'INSERT OR IGNORE INTO ia_respostas_atrasadas (wamid, lead_id, phone, trigger_ts, due_at) VALUES (?, ?, ?, ?, ?)',
                    [m.id, lead.id, lead.telefone, m.timestamp, flowDbTime(naFila * 20 * 1000)]);
                if (r && r.meta && r.meta.changes) naFila++;
            } catch (e) { console.error('handoff-ai-lote: fila falhou:', e.message); }
        }
        broadcastLeadsUpdate('updated', null);
        res.json({
            success: true, ligadas, vao_responder: naFila, travadas,
            atualizados: leadsLote.map(l => l.id),
            fila_parada: !filaViva
        });
    } catch (e) {
        console.error('handoff-ai-lote erro:', e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

app.post('/api/leads/:id/handoff-ai', async (req, res) => {
    const { id } = req.params;
    try {
        const rows = await queryD1('SELECT id, column_id, tags, telefone FROM leads WHERE id = ?', [id]);
        const lead = rows && rows[0];
        if (!lead) return res.status(404).json({ error: 'Lead não encontrado.' });

        const { targetCol, warning } = await devolverLeadParaIa(lead, req.user?.username);

        // Se o lead mandou a última mensagem (está esperando resposta), a IA assume
        // agora — responde a pendência lendo o histórico. Se a última foi nossa,
        // só religa e aguarda a próxima mensagem dele.
        let respondeuAgora = false;
        if (!warning) {
            try {
                const variants = phoneVariants(lead.telefone || '');
                if (variants.length) {
                    const vp = variants.map(() => '?').join(', ');
                    const lastMsg = await queryD1(
                        `SELECT id, direction, timestamp FROM wa_messages WHERE phone IN (${vp}) ORDER BY timestamp DESC LIMIT 1`,
                        variants
                    );
                    if (lastMsg && lastMsg[0] && lastMsg[0].direction === 'in') {
                        // await obrigatório: na Vercel a função congela após a resposta HTTP.
                        await handleWhatsappAiAutoReply(id, lead.telefone, lastMsg[0].id, lastMsg[0].timestamp).catch(e => console.error('handoff-ai: IA falhou:', e));
                        respondeuAgora = true;
                    }
                }
            } catch (e) { console.error('handoff-ai: disparo da IA falhou:', e.message); }
        }

        broadcastLeadsUpdate('updated', id);
        res.json({ success: true, column_id: targetCol, warning, responded_now: respondeuAgora });
    } catch (e) {
        console.error('handoff-ai erro:', e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Encerrar atendimento: o atendente terminou sua parte na conversa. Libera a
// trava na hora (não espera o timeout de inatividade), registra quem encerrou
// e religa a IA pra ela assumir a próxima mensagem — sem mexer na coluna do
// Kanban, que é o funil de venda, uma dimensão separada de "quem está
// conversando agora".
app.post('/api/leads/:id/end-service', async (req, res) => {
    const { id } = req.params;
    const username = (req.user && req.user.username) || 'atendente';
    try {
        const rows = await queryD1('SELECT id, telefone, notas FROM leads WHERE id = ?', [id]);
        const lead = rows && rows[0];
        if (!lead) return res.status(404).json({ error: 'Lead não encontrado.' });

        const carimbo = `✅ Atendimento encerrado por ${username} em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} — devolvido pra fila e pra IA.`;
        const notaAtual = lead.notas || '';
        const novaNota = `${notaAtual}${notaAtual ? '\n' : ''}${carimbo}`;

        await queryD1(
            'UPDATE leads SET owner_id = NULL, assigned_at = NULL, ai_enabled = 1, notas = ? WHERE id = ?',
            [novaNota, id]
        );
        logLeadEvent(id, 'atendimento_finalizado', username);

        // Encerra fluxos ativos desse número — senão flowDispatchInbound continua
        // interceptando a próxima mensagem e a IA nunca chega a responder.
        try {
            const variants = phoneVariants(lead.telefone || '');
            if (variants.length) {
                const ph = variants.map(() => '?').join(', ');
                await queryD1(
                    `UPDATE crm_flow_runs SET status = 'done', updated_at = CURRENT_TIMESTAMP WHERE phone IN (${ph}) AND status IN ('running','waiting_reply','sleeping')`,
                    variants
                );
            }
        } catch (e) { console.error('end-service: encerrar fluxos falhou:', e.message); }

        await syncLeadPagamento(id, 'end-service');
        markLeadPagDirty(id);
        broadcastLeadsUpdate('updated', id);
        res.json({ success: true });
    } catch (e) {
        console.error('end-service erro:', e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// "Finalizar atendimento" — descarta o lead de vez: desliga a IA, desatribui,
// opta por não receber campanha, para follow-ups e fluxos e move pra "Follow
// Up/Perdido" com a etiqueta "descartado". NÃO bloqueia o número — se o lead
// mandar mensagem de novo, ela continua chegando normalmente no chat (só não
// dispara mais follow-up automático nem IA, a menos que reativado).
// Reversível: tirar o opt-out + a tag + mover a coluna de volta.
app.post('/api/leads/:id/discard', async (req, res) => {
    const { id } = req.params;
    const username = (req.user && req.user.username) || 'atendente';
    try {
        const rows = await queryD1('SELECT id, telefone, notas, tags, column_id FROM leads WHERE id = ?', [id]);
        const lead = rows && rows[0];
        if (!lead) return res.status(404).json({ error: 'Lead não encontrado.' });

        const variants = phoneVariants(lead.telefone || '');
        const ph = variants.length ? variants.map(() => '?').join(', ') : null;

        const discardedTagId = await ensureDiscardedTagExists();
        const curTags = (lead.tags || '').split(',').map(t => t.trim()).filter(Boolean);
        if (!curTags.includes(discardedTagId)) curTags.push(discardedTagId);

        const carimbo = `🚫 Atendimento finalizado por ${username} em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} — lead descartado: IA e follow-up desligados, campanhas bloqueadas.`;
        const novaNota = `${lead.notas || ''}${lead.notas ? '\n' : ''}${carimbo}`;

        logLeadEvent(id, 'lead_descartado', username);
        if (lead.column_id !== 'col-perdido') {
            logLeadEvent(id, 'mudanca_coluna', username, JSON.stringify({ de: lead.column_id, para: 'col-perdido' }));
        }
        await queryD1(
            "UPDATE leads SET ai_enabled = 0, owner_id = NULL, assigned_at = NULL, campaign_opt_out = 1, column_id = 'col-perdido', qualificado_em = NULL, tags = ?, notas = ? WHERE id = ?",
            [curTags.join(','), novaNota, id]
        );

        // Para follow-ups em andamento (por lead_id e por telefone) e encerra fluxos.
        try {
            await queryD1("UPDATE crm_followup_runs SET status = 'parado', updated_at = CURRENT_TIMESTAMP WHERE lead_id = ? AND status IN ('agendado','enviando')", [id]);
            if (ph) {
                await queryD1(`UPDATE crm_followup_runs SET status = 'parado', updated_at = CURRENT_TIMESTAMP WHERE phone IN (${ph}) AND status IN ('agendado','enviando')`, variants);
                await queryD1(`UPDATE crm_flow_runs SET status = 'done', updated_at = CURRENT_TIMESTAMP WHERE phone IN (${ph}) AND status IN ('running','waiting_reply','sleeping')`, variants);
            }
        } catch (e) { console.error('discard: parar follow-up/fluxos falhou:', e.message); }

        // Lead descartado (-> col-perdido): tira o dinheiro do Financeiro.
        await syncLeadPagamento(id, 'discard');
        markLeadPagDirty(id);
        broadcastLeadsUpdate('updated', id);
        res.json({ success: true });
    } catch (e) {
        console.error('discard erro:', e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// A equipe pede ao paciente nome completo, CPF, nascimento e telefone pelo
// WhatsApp. Esta rota lê a conversa e devolve esses dados pra preencher o
// formulário de agendamento — a atendente confere antes de enviar ao Amigo.
// CPF passa pelo validador e nascimento precisa ser uma data real; o que não
// estiver claro na conversa volta vazio (nunca inventado).
app.post('/api/agendamento/extrair-dados', async (req, res) => {
    try {
        const phone = String(req.body.phone || '').replace(/\D/g, '');
        if (!phone) return res.status(400).json({ error: 'Telefone não informado.' });
        const v = phoneVariants(phone);
        const rows = await queryD1(
            `SELECT direction, message FROM wa_messages WHERE phone IN (${v.map(() => '?').join(', ')}) ORDER BY timestamp DESC LIMIT 60`, v);
        const conversa = (rows || []).reverse()
            .filter(r => typeof r.message === 'string' && !r.message.startsWith('[FILE:'))
            .map(r => `${r.direction === 'in' ? 'Paciente' : 'Clínica'}: ${r.message}`)
            .join('\n');
        if (!conversa) return res.json({ dados: {}, achou: false });

        const sys = `Você extrai dados cadastrais de um paciente a partir de uma conversa de WhatsApp com uma clínica.
Considere SÓ o que o PACIENTE escreveu sobre ele mesmo (não dados de outra pessoa, não exemplos da clínica).
Responda APENAS com um JSON, sem texto antes ou depois, neste formato:
{"nome_completo": "", "cpf": "", "nascimento": "", "email": "", "telefone": ""}
- nome_completo: nome e sobrenome como o paciente escreveu, com iniciais maiúsculas.
- cpf: só os 11 dígitos.
- nascimento: AAAA-MM-DD (converta "15/07/94" para "1994-07-15").
- telefone: só dígitos, com DDD.
- Se um dado não aparecer claramente, deixe "". Nunca invente.`;
        const texto = await callGeminiCopilot(sys, `Conversa:\n${conversa.slice(-12000)}`);
        const m = String(texto || '').match(/\{[\s\S]*\}/);
        let bruto = {};
        try { bruto = m ? JSON.parse(m[0]) : {}; } catch (e) { bruto = {}; }

        const dados = {};
        const nome = String(bruto.nome_completo || '').trim().replace(/\s+/g, ' ');
        if (nome.length >= 3 && nome.length <= 120) dados.nome = nome;
        const cpf = String(bruto.cpf || '').replace(/\D/g, '');
        if (cpfValido(cpf)) dados.cpf = cpf;
        const nasc = String(bruto.nascimento || '').trim();
        const dn = /^(\d{4})-(\d{2})-(\d{2})$/.exec(nasc);
        if (dn) {
            const dt = new Date(Date.UTC(+dn[1], +dn[2] - 1, +dn[3]));
            const ano = dt.getUTCFullYear();
            if (dt.getUTCMonth() === +dn[2] - 1 && ano >= 1900 && dt <= new Date()) dados.born = nasc;
        }
        const email = String(bruto.email || '').trim();
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) dados.email = email.toLowerCase();
        const tel = String(bruto.telefone || '').replace(/\D/g, '');
        if (tel.length >= 10 && tel.length <= 13) dados.telefone = tel;
        res.json({ dados, achou: Object.keys(dados).length > 0 });
    } catch (e) {
        console.error('extrair-dados:', e.message);
        res.status(502).json({ error: 'Não consegui ler a conversa agora.' });
    }
});

// Espelho da Rota Serverless da Vercel para uso Local
app.post('/api/agendar', async (req, res) => {
    // Editar um agendamento já existente é restrito a administradores (mesma regra que a
    // interface já sugeria em app.js, agora também aplicada no servidor).
    if (req.body && req.body.attendance_id && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem editar um agendamento existente.' });
    }

    const AMIGO_API_TOKEN = await getAmigoToken(req.body.unidade_id);
    if (!AMIGO_API_TOKEN) {
        return res.status(500).json({ error: 'Token não configurado no arquivo .env local.' });
    }

    const payload = req.body;
    
    // Convertendo os dados do CRM para o formato estrito do Amigo App
    const rawPhone = payload.patient_phone || payload.phone || '';
    
    // Nome inteiro em "name" (o Amigo ignora "last_name") e telefone sem o 55.
    const nomePaciente = semMarcaNati(payload.patient_name).replace(/\s*\[MKT\]/gi, '').trim().replace(/\s+/g, ' ') || 'Desconhecido';
    const fonePaciente = telefoneAmigo(rawPhone);

    // Quem agendou vai na observação do Amigo (antes era um texto fixo e a agenda
    // só mostrava a integração/chatbot como autor). Nome de exibição do atendente;
    // sem ele, o login com a primeira letra maiúscula.
    let atendente = req.user.username;
    try {
        const u = await queryD1('SELECT display_name FROM crm_users WHERE username = ?', [req.user.username]);
        const nome = u && u[0] && String(u[0].display_name || '').trim();
        if (nome) atendente = nome;
        else if (req.user.username === 'admin') atendente = 'Fabrício';
        else atendente = atendente.charAt(0).toUpperCase() + atendente.slice(1);
    } catch (e) { /* segue com o login */ }

    const amigoPayload = {
        start_date: `${payload.appointment_date} ${payload.appointment_time}`,
        place_id: parseInt(payload.place_id) || 32337,
        event_id: parseInt(payload.event_id) || 176910,
        user_id: parseInt(payload.user_id) || 102962,
        observation: `Agendado por ${atendente} pelo CRM${cpfValido(payload.patient_cpf) ? ' · CPF ' + String(payload.patient_cpf).replace(/\D/g, '').replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : ''}`,
        patient: {
            name: nomePaciente,
            cellphone: fonePaciente,
            contact_cellphone: fonePaciente,
            phone: fonePaciente,
            born: payload.patient_born || "1990-01-01",
            email: payload.patient_email || ''
        }
    };
    
    // Quem já tem cadastro entra pelo id, pra não criar paciente repetido.
    const idPaciente = parseInt(payload.patient_id) || (payload.attendance_id ? null : await amigoPacienteId(rawPhone, nomePaciente, AMIGO_API_TOKEN));
    if (idPaciente) {
        amigoPayload.patient_id = idPaciente;
        delete amigoPayload.patient;
    }

    // O Amigo aceita agendamento por cima do bloqueio dele (testado em 11/12/2026) e
    // nem mostra esse bloqueio na API. Combinado com a equipe: ausência é marcada como
    // atendimento "BLOQUEIO"/"NÃO ESTARÁ" (ver agenda-bloqueio.js) e aqui não passa.
    // Se a consulta ao Amigo falhar, segue (não trava a recepção por erro de rede).
    if (!payload.forcar_bloqueio && payload.appointment_date && payload.appointment_time) {
        try {
            const dia = String(payload.appointment_date).slice(0, 10);
            const r = await fetch(`https://amigobot-api.amigoapp.com.br/attendances?start_date=${dia}&end_date=${dia}&status=ALL`,
                { headers: { 'Authorization': `Bearer ${AMIGO_API_TOKEN}` } });
            const lista = r.ok ? ((await r.json()).data || []) : [];
            const bloq = bloqueioNoHorario(lista.filter(a => String(a.id) !== String(payload.attendance_id || '')), {
                userId: amigoPayload.user_id, data: dia, hora: String(payload.appointment_time).slice(0, 5),
                duracaoMin: parseInt(payload.duration || payload.duracao_min) || 20
            });
            if (bloq) {
                const quem = bloq.user?.name || 'esse profissional';
                return res.status(409).json({
                    error: `Horário bloqueado na agenda de ${quem}: ${bloq.patient?.name || 'BLOQUEIO'} das ${horaTexto(bloq.start_date)} às ${horaTexto(bloq.end_date)}. Escolha outro horário.`,
                    bloqueio: { id: bloq.id, inicio: horaTexto(bloq.start_date), fim: horaTexto(bloq.end_date), profissional: quem }
                });
            }
        } catch (e) { console.error('agendar: checagem de bloqueio falhou, seguindo:', e.message); }
    }

    try {
        const endpoint = payload.attendance_id
            ? `https://amigobot-api.amigoapp.com.br/attendances/${payload.attendance_id}`
            : 'https://amigobot-api.amigoapp.com.br/attendances';
        const method = payload.attendance_id ? 'PUT' : 'POST';

        const response = await fetch(endpoint, {
            method: method,
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${AMIGO_API_TOKEN}`
            },
            body: JSON.stringify(amigoPayload)
        });
        
        let data = {};
        try { data = await response.json(); } catch(e) {}
        
        if (!response.ok) {
            console.error("Erro da API do Amigo:", data);
            if (method === 'PUT' && data.message && data.message.includes("Status deve ser")) {
                throw new Error('O Amigo App bloqueia o reagendamento por ferramentas externas. Para mudar o horário ou dados, altere diretamente no site do Amigo App, ou cancele este agendamento e crie um novo.');
            }
            throw new Error(data?.message?.message || data.message || 'Erro ao agendar/atualizar no Amigo App');
        }
        
        // --- SALVANDO DADOS FINANCEIROS NO D1 ---
        try {
            const finalAttendanceId = String(payload.attendance_id || data.id || data?.data?.id || '') || null;

            // Se já existe registro para este lead_id (criado pelo drag-and-drop),
            // atualiza-o com os dados completos do agendamento ao invés de criar duplicata
            let updated = false;
            if (payload.lead_id) {
                const existing = await queryD1(
                    `SELECT id FROM agendamentos_financeiro WHERE lead_id = ? ORDER BY created_at DESC LIMIT 1`,
                    [payload.lead_id]
                );
                if (existing && existing.length > 0) {
                    await queryD1(`
                        UPDATE agendamentos_financeiro
                        SET data_agendamento = ?,
                            nome_paciente = ?,
                            procedimento = ?,
                            unidade = ?,
                            origem = ?,
                            valor_primario = ?,
                            valor_secundario = ?,
                            status_pagamento = ?,
                            agendado_por = ?,
                            attendance_id = ?
                        WHERE id = ?
                    `, [
                        amigoPayload.start_date,
                        payload.patient_name,
                        payload.procedure_name || payload.event_id,
                        payload.place_name || payload.place_id,
                        payload.origem || 'Orgânico',
                        payload.valor_primario || '',
                        payload.valor_secundario || '',
                        payload.status_pagamento || 'Pendente',
                        payload.agendado_por || 'Sistema',
                        finalAttendanceId,
                        existing[0].id
                    ]);
                    updated = true;
                }
            }

            if (!updated) {
                await queryD1(`
                    INSERT INTO agendamentos_financeiro (
                        lead_id, data_agendamento, nome_paciente, procedimento, unidade,
                        origem, valor_primario, valor_secundario, status_pagamento, agendado_por, attendance_id
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `, [
                    payload.lead_id || null,
                    amigoPayload.start_date,
                    payload.patient_name,
                    payload.procedure_name || payload.event_id,
                    payload.place_name || payload.place_id,
                    payload.origem || 'Orgânico',
                    payload.valor_primario || '',
                    payload.valor_secundario || '',
                    payload.status_pagamento || 'Pendente',
                    payload.agendado_por || 'Sistema',
                    finalAttendanceId
                ]);
            }
        } catch (e) {
            console.error("Erro ao salvar histórico financeiro no D1:", e);
        }
        
        // --- ENVIO META CAPI (AGENDAMENTO) ---
        // Agendamento novo com lead vinculado: dispara Schedule pelo mesmo wrapper,
        // aproveitando o ctwa_clid gravado no lead. Sem lead_id, cai no envio direto.
        if (!payload.attendance_id) {
            if (payload.lead_id) {
                await fireCapiForLead(payload.lead_id, 'Schedule').catch(e => console.error('CAPI Schedule:', e.message));
            } else {
                sendMetaCapiEvent('Schedule', {
                    telefone: payload.patient_phone,
                    email: payload.patient_email,
                    nome: payload.patient_name
                });
            }
        }
        
        res.status(200).json({ 
            success: true, 
            message: payload.attendance_id ? 'Agendamento atualizado com sucesso!' : 'Agendamento criado via API Real do Amigo App!' 
        });
    } catch (error) {
        res.status(400).json({ error: error.message, details: error.message });
    }
});

app.get('/api/leads/:id/agendamentos', async (req, res) => {
    const { id } = req.params;
    try {
        const rows = await queryD1(
            'SELECT * FROM agendamentos_financeiro WHERE lead_id = ? ORDER BY created_at DESC',
            [id]
        );
        res.json(rows || []);
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno.' });
    }
});

// Último atendente humano que respondeu esse lead pelo WhatsApp (pra ficha do lead).
app.get('/api/leads/:id/ultimo-atendente', async (req, res) => {
    const { id } = req.params;
    try {
        const leadRows = await queryD1('SELECT telefone FROM leads WHERE id = ?', [id]);
        const lead = leadRows && leadRows[0];
        if (!lead || !lead.telefone) return res.json({ atendente: null });

        const variants = phoneVariants(lead.telefone);
        const placeholders = variants.map(() => '?').join(', ');
        const rows = await queryD1(
            `SELECT sent_by, timestamp, message FROM wa_messages
             WHERE phone IN (${placeholders}) AND direction = 'out'
             ORDER BY timestamp DESC LIMIT 25`,
            variants
        );

        let username = null, quando = null, viaIa = false;
        for (const r of (rows || [])) {
            if (r.sent_by && r.sent_by !== 'ia') { username = r.sent_by; quando = r.timestamp; break; }
            if (!quando) { quando = r.timestamp; viaIa = viaIa || r.sent_by === 'ia'; }
            // Legado sem sent_by: tenta extrair a assinatura "_Nome – Clínica_" da última linha.
            if (!username && (!r.sent_by || r.sent_by === null)) {
                const m = String(r.message || '').match(/_([^_–-]+?)\s*[–-]\s*[^_]+_\s*$/);
                if (m) { username = m[1].trim(); quando = r.timestamp; break; }
            }
        }

        let displayName = username;
        if (username) {
            try {
                const u = await queryD1('SELECT display_name FROM crm_users WHERE username = ?', [username]);
                if (u && u[0] && u[0].display_name) displayName = u[0].display_name;
            } catch (e) {}
        }

        res.json({
            atendente: displayName,
            username: username,
            quando: quando || null,
            via_ia: !username && viaIa
        });
    } catch (e) {
        console.error('Erro ao buscar último atendente:', e);
        res.status(500).json({ error: 'Erro interno.' });
    }
});

// Deletar um lead
app.delete('/api/leads/:id', async (req, res) => {
    const { id } = req.params;
    try {
        await queryD1('DELETE FROM leads WHERE id = ?', [id]);
        broadcastLeadsUpdate('deleted', id);
        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ==== PÚBLICOS SALVOS (recortes de leads reaproveitados no disparo de campanha) ====
app.get('/api/audiences', async (req, res) => {
    try {
        const rows = await queryD1('SELECT * FROM lead_audiences ORDER BY created_at DESC');
        res.json({ success: true, data: rows || [] });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Filtros extras do público (etapa, campanha, conjunto, etiqueta, último contato,
// status...) — JSON montado na Base de Contatos. Coluna criada sob demanda: o
// ALTER do boot não roda na Vercel.
let _audienceFiltersColReady = false;
async function ensureAudienceFiltersColumn() {
    if (_audienceFiltersColReady) return;
    try { await queryD1('ALTER TABLE lead_audiences ADD COLUMN filters TEXT'); } catch (e) {}
    _audienceFiltersColReady = true;
}

app.post('/api/audiences', async (req, res) => {
    const { name, owner_id, origem, date_start, date_end, has_schedule, filters } = req.body;
    if (!name || !name.trim()) {
        return res.status(400).json({ error: 'Nome do público é obrigatório.' });
    }
    let filtersJson = null;
    if (filters && typeof filters === 'object') {
        filtersJson = JSON.stringify(filters);
        if (filtersJson.length > 2000) return res.status(400).json({ error: 'Filtros demais para um público.' });
    }
    try {
        await ensureAudienceFiltersColumn();
        const id = Date.now().toString();
        await queryD1(
            'INSERT INTO lead_audiences (id, name, owner_id, origem, date_start, date_end, has_schedule, filters) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [id, name.trim(), owner_id || '', origem || '', date_start || '', date_end || '', has_schedule ? 1 : 0, filtersJson]
        );
        res.status(201).json({ success: true, id });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

app.delete('/api/audiences/:id', async (req, res) => {
    try {
        await queryD1('DELETE FROM lead_audiences WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// Nova Rota Local para buscar Opções Dinâmicas (Serviços, Médicos, Locais)
// /api/options consulta 5 endpoints do Amigo (inclusive 180 dias de agendamentos)
// e levava ~7s a cada carregamento de página. Locais, procedimentos e profissionais
// mudam pouco: guarda 10 min por unidade (por instância da função).
const OPTIONS_CACHE_MS = 10 * 60 * 1000;
const optionsCache = new Map(); // unidade_id -> { at, body }

app.get('/api/options', async (req, res) => {
    const cacheKey = String(req.query.unidade_id || '');
    const emCache = optionsCache.get(cacheKey);
    if (emCache && Date.now() - emCache.at < OPTIONS_CACHE_MS) return res.status(200).json(emCache.body);
    const AMIGO_API_TOKEN = await getAmigoToken(req.query.unidade_id);
    if (!AMIGO_API_TOKEN) return res.status(500).json({ error: 'Token ausente' });
    
    const headers = { 'Authorization': `Bearer ${AMIGO_API_TOKEN}` };
    
    try {
        // Fallback inteligente: Vamos buscar os agendamentos dos ultimos 30 dias até 30 dias pra frente
        // Para extrair os procedimentos que já foram usados, já que a API /events as vezes oculta.
        const today = new Date();
        const past = new Date(today); past.setDate(today.getDate() - 90);
        const future = new Date(today); future.setDate(today.getDate() + 90);
        
        const startPast = past.toISOString().split('T')[0];
        const endPast = today.toISOString().split('T')[0];
        
        const startFuture = today.toISOString().split('T')[0];
        const endFuture = future.toISOString().split('T')[0];
        
        const [placesRes, eventsRes, docsRes, attPastRes, attFutureRes, localProceduresRes] = await Promise.all([
            fetch('https://amigobot-api.amigoapp.com.br/places', { headers }),
            fetch('https://amigobot-api.amigoapp.com.br/events', { headers }),
            fetch('https://amigobot-api.amigoapp.com.br/doctors', { headers }),
            fetch(`https://amigobot-api.amigoapp.com.br/attendances?start_date=${startPast}&end_date=${endPast}&status=ALL`, { headers }),
            fetch(`https://amigobot-api.amigoapp.com.br/attendances?start_date=${startFuture}&end_date=${endFuture}&status=ALL`, { headers }),
            queryD1('SELECT DISTINCT procedimento FROM agendamentos_financeiro WHERE procedimento IS NOT NULL AND procedimento != ""')
        ]);
        
        const places = await placesRes.json();
        const eventsAPI = await eventsRes.json();
        const docs = await docsRes.json();
        const attPast = await attPastRes.json();
        const attFuture = await attFutureRes.json();
        
        const attendances = { data: [...(attPast.data || []), ...(attFuture.data || [])] };
        
        // Extraindo eventos da agenda
        const eventsMap = new Map();
        (eventsAPI.data || []).forEach(e => eventsMap.set(e.id, { id: e.id, name: e.name }));
        
        // Inserir os procedimentos registrados localmente no banco de dados
        (localProceduresRes || []).forEach(row => {
            if (row.procedimento) {
                // Usando o nome como chave para evitar duplicatas. O ID pode ser um timestamp fake pois não temos o ID real.
                const nameUpper = row.procedimento.trim().toUpperCase();
                let found = false;
                for (const [key, val] of eventsMap.entries()) {
                    if (val.name.trim().toUpperCase() === nameUpper) {
                        found = true;
                        break;
                    }
                }
                if (!found) {
                    const fakeId = 9000000 + Math.floor(Math.random() * 100000);
                    eventsMap.set(fakeId, { id: fakeId, name: row.procedimento.trim() });
                }
            }
        });
        
        // Extraindo profissionais da agenda (para garantir que todos apareçam)
        const doctorsMap = new Map();
        (docs.data || []).forEach(d => doctorsMap.set(d.id, { id: d.id, name: d.name }));

        (attendances.data || []).forEach(att => {
            if (att.agenda_event && att.agenda_event.id) {
                if (!eventsMap.has(att.agenda_event.id)) {
                    eventsMap.set(att.agenda_event.id, { id: att.agenda_event.id, name: att.agenda_event.name });
                }
            }
            if (att.user && att.user.id) {
                if (!doctorsMap.has(att.user.id)) {
                    doctorsMap.set(att.user.id, { id: att.user.id, name: att.user.name });
                }
            }
        });
        
        const body = {
            places: places.data || [],
            events: Array.from(eventsMap.values()),
            doctors: Array.from(doctorsMap.values())
        };
        optionsCache.set(cacheKey, { at: Date.now(), body });
        res.status(200).json(body);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Erro interno' });
    }
});

// Rota para calcular horários livres
app.get('/api/availability', async (req, res) => {
    try {
        const { user_id, date } = req.query;
        if (!user_id || !date) return res.status(400).json({ error: "Faltam parâmetros" });
        
        const url = `https://amigobot-api.amigoapp.com.br/attendances?start_date=${date}&end_date=${date}&status=ALL&limit=100`;
        const response = await fetch(url, { headers: { 'Authorization': 'Bearer ' + process.env.AMIGO_API_TOKEN } });
        if (!response.ok) throw new Error("Erro na API Amigo");
        
        const j = await response.json();
        const allAttendances = j.data || [];
        // Filtramos pelo médico manualmente caso a query user_id da api falhe
        const attendances = allAttendances.filter(a => String(a.user?.id) === String(user_id));
        // Identificar se é sábado
        const dayOfWeek = new Date(date + 'T12:00:00Z').getUTCDay();
        const endHour = (dayOfWeek === 6) ? 12 : 18; // Sábado até 12h, dias normais até 18h
        
        const freeSlots = [];
        for (let h=8; h<endHour; h++) {
            for (let m=0; m<60; m+=30) {
                const hourStr = h.toString().padStart(2, '0');
                const minStr = m.toString().padStart(2, '0');
                const timeStr = `${hourStr}:${minStr}`;
                
                const slotTime = h * 60 + m;
                let isFree = true;
                
                for (let att of attendances) {
                    if (att.status === 'canceled' || att.status === 'rescheduled') continue;
                    
                    const dStart = new Date(att.start_date);
                    const dEnd = att.end_date ? new Date(att.end_date) : new Date(dStart.getTime() + 60*60*1000);
                    
                    const attStart = dStart.getUTCHours() * 60 + dStart.getUTCMinutes();
                    const attEnd = dEnd.getUTCHours() * 60 + dEnd.getUTCMinutes();
                    
                    if (slotTime >= attStart && slotTime < attEnd) {
                        isFree = false;
                        break;
                    }
                }
                if (isFree) freeSlots.push(timeStr);
            }
        }
        res.status(200).json({ slots: freeSlots });
    } catch(e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ==== REGISTRAR ARRASTAMENTO NO HISTÓRICO (DRAG → QUALQUER COLUNA) ====
app.post('/api/registrar-no-historico', async (req, res) => {
    try {
        const { lead_id, nome_paciente, procedimento, origem, valor_primario, agendado_por, status_pagamento } = req.body;
        if (!nome_paciente) {
            return res.status(400).json({ error: 'nome_paciente é obrigatório' });
        }

        const statusFinal = status_pagamento || 'Pendente';

        // Se já existe um registro para este lead_id, ATUALIZA o status ao invés de criar duplicata
        if (lead_id) {
            const existing = await queryD1(
                `SELECT id FROM agendamentos_financeiro WHERE lead_id = ? ORDER BY created_at DESC LIMIT 1`,
                [lead_id]
            );
            if (existing && existing.length > 0) {
                await queryD1(
                    `UPDATE agendamentos_financeiro SET status_pagamento = ?, valor_primario = CASE WHEN ? != '' THEN ? ELSE valor_primario END WHERE id = ?`,
                    [statusFinal, valor_primario || '', valor_primario || '', existing[0].id]
                );
                return res.json({ success: true, updated: true });
            }
        }

        const dataAgendamento = new Date().toISOString().replace('T', ' ').slice(0, 19);

        await queryD1(`
            INSERT INTO agendamentos_financeiro (
                lead_id, data_agendamento, nome_paciente, procedimento, unidade,
                origem, valor_primario, valor_secundario, status_pagamento, agendado_por
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            lead_id || null,
            dataAgendamento,
            nome_paciente,
            procedimento || 'A definir',
            '',
            origem || 'Orgânico',
            valor_primario || '',
            '',
            statusFinal,
            agendado_por || 'Sistema'
        ]);

        res.json({ success: true });
    } catch(e) {
        console.error('Erro ao registrar no histórico:', e);
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ==== ATUALIZAR STATUS DE PAGAMENTO DO AGENDAMENTO ====
app.patch('/api/historico-financeiro/:id/status', async (req, res) => {
    try {
        const { id } = req.params;
        const { status_pagamento } = req.body;
        if (!status_pagamento) {
            return res.status(400).json({ error: "status_pagamento é obrigatório" });
        }
        await queryD1('UPDATE agendamentos_financeiro SET status_pagamento = ? WHERE id = ?', [status_pagamento, id]);
        res.json({ success: true });
    } catch(e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ==== EDITAR REGISTRO DO HISTÓRICO ====
// ==== CRIAR/ATUALIZAR DADOS FINANCEIROS DE UM AGENDAMENTO VINDO DIRETO DO AMIGO APP ====
// Usado quando o agendamento existe no Amigo App mas ainda não tem registro financeiro local
// (nunca foi criado por este CRM). Faz upsert por attendance_id.
app.post('/api/historico-financeiro', async (req, res) => {
    try {
        const { attendance_id, data_agendamento, nome_paciente, procedimento, unidade, origem, valor_primario, valor_secundario, status_pagamento } = req.body;
        if (!attendance_id) {
            return res.status(400).json({ error: 'attendance_id é obrigatório.' });
        }

        const existing = await queryD1('SELECT id FROM agendamentos_financeiro WHERE attendance_id = ? LIMIT 1', [String(attendance_id)]);

        if (existing && existing.length > 0) {
            const fields = { data_agendamento, nome_paciente, procedimento, unidade, origem, valor_primario, valor_secundario, status_pagamento };
            const updates = [];
            const params = [];
            Object.entries(fields).forEach(([key, value]) => {
                if (value !== undefined) { updates.push(`${key} = ?`); params.push(value); }
            });
            if (updates.length > 0) {
                params.push(existing[0].id);
                await queryD1(`UPDATE agendamentos_financeiro SET ${updates.join(', ')} WHERE id = ?`, params);
            }
            return res.json({ success: true, id: existing[0].id });
        }

        await queryD1(`
            INSERT INTO agendamentos_financeiro (
                attendance_id, data_agendamento, nome_paciente, procedimento, unidade,
                origem, valor_primario, valor_secundario, status_pagamento, agendado_por
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            String(attendance_id),
            data_agendamento || '',
            nome_paciente || '',
            procedimento || '',
            unidade || '',
            origem || 'Orgânico',
            valor_primario || '',
            valor_secundario || '',
            status_pagamento || 'Pendente',
            (req.user && req.user.username) || 'Sistema'
        ]);

        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

app.put('/api/historico-financeiro/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const { data_agendamento, nome_paciente, procedimento, unidade, origem, valor_primario, valor_secundario } = req.body;
        
        await queryD1(`
            UPDATE agendamentos_financeiro 
            SET data_agendamento = ?, 
                nome_paciente = ?, 
                procedimento = ?, 
                unidade = ?, 
                origem = ?, 
                valor_primario = ?, 
                valor_secundario = ?
            WHERE id = ?
        `, [data_agendamento, nome_paciente, procedimento, unidade, origem, valor_primario, valor_secundario, id]);
        
        res.json({ success: true });
    } catch(e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ==== DELETAR REGISTRO DO HISTÓRICO ====
app.delete('/api/historico-financeiro/:id', async (req, res) => {
    try {
        const { id } = req.params;
        await queryD1('DELETE FROM agendamentos_financeiro WHERE id = ?', [id]);
        res.json({ success: true });
    } catch(e) {
        console.error(e);
        res.status(500).json({ error: 'Erro interno do servidor.' });
    }
});

// ==== ROTA PARA HISTÓRICO FINANCEIRO (JSON) ====
// ==========================================
// HELPER: Lista completa de agendamentos (Amigo App ao vivo + dados financeiros locais)
// ==========================================
async function getMergedAgendamentos(startDate, endDate, opts = {}) {
    // onlyLocal: descarta os agendamentos que vieram só do Amigo App (marcados
    // direto lá, sem passar por este CRM) — deixa só os que este sistema criou
    // (têm registro em agendamentos_financeiro).
    const { onlyLocal = false } = opts;
    const AMIGO_API_TOKEN = process.env.AMIGO_API_TOKEN;
    if (!AMIGO_API_TOKEN) throw new Error('Token do Amigo App não configurado.');
    const headers = { 'Authorization': `Bearer ${AMIGO_API_TOKEN}` };

    // A API do Amigo App rejeita (400 VALIDATION_ERROR) qualquer intervalo maior que 90 dias.
    // Se o período pedido for maior, busca só os últimos 90 dias até endDate — os agendamentos
    // locais (agendamentos_financeiro) fora dessa janela continuam aparecendo normalmente logo
    // abaixo, só os que vêm direto do Amigo App é que ficam de fora da parte excedente.
    const AMIGO_MAX_RANGE_DAYS = 90;
    let amigoStartDate = startDate;
    const daysBetween = (Date.parse(endDate) - Date.parse(startDate)) / (1000 * 60 * 60 * 24);
    if (daysBetween > AMIGO_MAX_RANGE_DAYS) {
        const clamped = new Date(endDate);
        clamped.setDate(clamped.getDate() - AMIGO_MAX_RANGE_DAYS);
        amigoStartDate = clamped.toISOString().split('T')[0];
    }

    const [attRes, placesRes, localRows] = await Promise.all([
        fetch(`https://amigobot-api.amigoapp.com.br/attendances?start_date=${amigoStartDate}&end_date=${endDate}&status=ALL`, { headers }),
        fetch('https://amigobot-api.amigoapp.com.br/places', { headers }),
        queryD1('SELECT * FROM agendamentos_financeiro')
    ]);

    const attJson = await attRes.json().catch(() => ({}));
    if (!attRes.ok) {
        const msg = typeof attJson.message === 'string' ? attJson.message : JSON.stringify(attJson.message || attJson);
        throw new Error(msg || 'Erro ao consultar agendamentos no Amigo App');
    }
    const attendances = attJson.data || [];

    const placesJson = await placesRes.json().catch(() => ({}));
    const placesMap = new Map();
    (placesJson.data || []).forEach(p => placesMap.set(p.id, p.name));

    // Indexa os registros financeiros locais por attendance_id (agendamentos feitos por este CRM)
    const localByAttendanceId = new Map();
    (localRows || []).forEach(row => {
        if (row.attendance_id) localByAttendanceId.set(String(row.attendance_id), row);
    });

    const merged = attendances.map(att => {
        const local = localByAttendanceId.get(String(att.id));
        if (onlyLocal && !local) return null;
        return {
            id: local ? local.id : null,
            attendance_id: att.id,
            data_agendamento: (att.start_date || '').replace('T', ' '),
            nome_paciente: att.patient?.name || '-',
            telefone_paciente: att.patient?.contact_cellphone || att.patient?.cellphone || '',
            procedimento: att.agenda_event?.name || (local ? local.procedimento : '') || 'A definir',
            unidade: att.place?.name || placesMap.get(att.place?.id) || (local ? local.unidade : '') || '-',
            origem: (local && local.origem) || 'Amigo App (direto)',
            valor_primario: (local && local.valor_primario) || '',
            valor_secundario: (local && local.valor_secundario) || '',
            status_pagamento: (local && local.status_pagamento) || 'Pendente',
            agendado_por: (local && local.agendado_por) || '-',
            orcado_por: (local && local.orcado_por) || '-'
        };
    }).filter(Boolean);

    // Registros financeiros locais sem vínculo a um attendance do Amigo App (ex: negócio
    // fechado direto pelo Kanban, sem agendamento formal) — não têm como aparecer na lista
    // acima, então são incluídos à parte pra não sumirem do relatório.
    (localRows || []).forEach(row => {
        if (row.attendance_id) return; // já é tratado pelo cruzamento com o Amigo App acima
        const rowDateOnly = (row.data_agendamento || '').split(' ')[0];
        if (rowDateOnly && (rowDateOnly < startDate || rowDateOnly > endDate)) return;
        merged.push({
            id: row.id,
            attendance_id: row.attendance_id || null,
            data_agendamento: row.data_agendamento || '',
            nome_paciente: row.nome_paciente || '-',
            telefone_paciente: '',
            procedimento: row.procedimento || 'A definir',
            unidade: row.unidade || '-',
            origem: row.origem || 'Orgânico',
            valor_primario: row.valor_primario || '',
            valor_secundario: row.valor_secundario || '',
            status_pagamento: row.status_pagamento || 'Pendente',
            agendado_por: row.agendado_por || '-',
            orcado_por: row.orcado_por || '-'
        });
    });

    return merged.sort((a, b) => new Date(b.data_agendamento) - new Date(a.data_agendamento));
}

app.get('/api/historico-financeiro', async (req, res) => {
    try {
        const today = new Date();
        // 90 dias por padrão: é o teto que a própria API do Amigo App aceita por consulta.
        const defaultStart = new Date(today); defaultStart.setDate(defaultStart.getDate() - 90);

        const startDate = req.query.start || defaultStart.toISOString().split('T')[0];
        const endDate = req.query.end || today.toISOString().split('T')[0];

        // Por padrão mostra só os agendamentos deste sistema; only_local=0 traz
        // também os feitos direto no Amigo App.
        const onlyLocal = req.query.only_local !== '0';
        const merged = await getMergedAgendamentos(startDate, endDate, { onlyLocal });
        res.json(merged);
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: e.message || 'Erro interno do servidor.' });
    }
});

// ==========================================
// FINANCEIRO — Recebimentos (ledger) e Contas a Receber
// ==========================================
const FORMAS_PAGAMENTO = ['pix', 'dinheiro', 'cartao_credito', 'cartao_debito', 'boleto', 'transferencia', 'outro'];
const STATUS_PAGAMENTO = ['pendente', 'pago', 'cancelado'];

function fmtPagamento(r) {
    return {
        ...r,
        valor: centsToBRL(r.valor_centavos),
        valor_reais: (Number(r.valor_centavos) || 0) / 100,
    };
}

// Lista lançamentos. Filtros: lead_id, attendance_id, status, tipo, start, end
// (período pela "data de referência" = pago_em, senão vencimento, senão criação).
app.get('/api/pagamentos', async (req, res) => {
    try {
        const { lead_id, attendance_id, status, tipo, start, end } = req.query;
        const where = [], params = [];
        if (lead_id) { where.push('lead_id = ?'); params.push(lead_id); }
        if (attendance_id) { where.push('attendance_id = ?'); params.push(attendance_id); }
        if (status) { where.push('status = ?'); params.push(status); }
        if (tipo) { where.push('tipo = ?'); params.push(tipo); }

        let rows = await queryD1(
            `SELECT * FROM crm_pagamentos ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
             ORDER BY COALESCE(pago_em, vencimento, date(created_at)) DESC, id DESC`,
            params
        );

        if (start || end) {
            rows = rows.filter(r => {
                const ref = r.pago_em || r.vencimento || (r.created_at || '').split(' ')[0];
                if (start && ref < start) return false;
                if (end && ref > end) return false;
                return true;
            });
        }
        res.json({ data: rows.map(fmtPagamento) });
    } catch (e) {
        console.error('Erro ao listar pagamentos:', e);
        res.status(500).json({ error: e.message || 'Erro interno.' });
    }
});

// Cria um recebimento. parcelas_total > 1 gera N linhas (1 por parcela),
// dividindo o valor em centavos sem perder resto e somando 1 mês ao vencimento
// a cada parcela. pago_em só se aplica à 1ª parcela (entrada/à vista).
app.post('/api/pagamentos', async (req, res) => {
    try {
        const { lead_id, attendance_id, descricao, paciente, valor, valor_centavos,
            forma_pagamento, status, vencimento, pago_em, parcelas_total } = req.body;

        const totalCents = valor_centavos != null ? Math.round(Number(valor_centavos)) : brlToCents(valor);
        if (!totalCents || totalCents <= 0) return res.status(400).json({ error: 'Valor inválido.' });
        if (forma_pagamento && !FORMAS_PAGAMENTO.includes(forma_pagamento)) {
            return res.status(400).json({ error: 'Forma de pagamento inválida.' });
        }

        const n = Math.max(1, Math.min(48, parseInt(parcelas_total, 10) || 1));
        const criado_por = req.user?.username || null;
        const base = Math.floor(totalCents / n);
        const resto = totalCents - base * n;
        const baseVenc = vencimento ? new Date(vencimento + 'T00:00:00') : null;

        for (let i = 0; i < n; i++) {
            const parcelaCents = base + (i < resto ? 1 : 0);
            let venc = null;
            if (baseVenc) {
                const d = new Date(baseVenc);
                d.setMonth(d.getMonth() + i);
                venc = d.toISOString().split('T')[0];
            }
            const pgEm = (i === 0 && pago_em) ? pago_em : null;
            let st = 'pendente';
            if (pgEm) st = 'pago';
            else if (n === 1 && status && STATUS_PAGAMENTO.includes(status)) st = status;
            const finalPgEm = (st === 'pago' && !pgEm) ? todayISO() : pgEm;

            await queryD1(
                `INSERT INTO crm_pagamentos
                   (lead_id, attendance_id, descricao, paciente, valor_centavos, tipo,
                    forma_pagamento, status, vencimento, pago_em, parcela, parcelas_total, criado_por)
                 VALUES (?, ?, ?, ?, ?, 'recebimento', ?, ?, ?, ?, ?, ?, ?)`,
                [lead_id || null, attendance_id || null, descricao || null, paciente || null,
                 parcelaCents, forma_pagamento || null, st, venc, finalPgEm, i + 1, n, criado_por]
            );
        }
        // origem_sync fica NULL -> a migração do boot rotula como 'manual'. Pro
        // syncLeadPagamento, NULL e 'manual' são equivalentes (nenhum dos dois é
        // linha gerida pelo Kanban), então não há janela de inconsistência.
        res.status(201).json({ success: true, parcelas: n });
    } catch (e) {
        console.error('Erro ao criar pagamento:', e);
        res.status(400).json({ error: e.message || 'Erro ao registrar recebimento.' });
    }
});

// Atualiza status/vencimento/forma/descrição de um lançamento (ex.: marcar pago).
app.patch('/api/pagamentos/:id', async (req, res) => {
    try {
        const { status, pago_em, vencimento, forma_pagamento, descricao } = req.body;
        const sets = [], params = [];

        if (status !== undefined) {
            if (!STATUS_PAGAMENTO.includes(status)) return res.status(400).json({ error: 'Status inválido.' });
            sets.push('status = ?'); params.push(status);
            if (status === 'pago' && pago_em === undefined) { sets.push('pago_em = ?'); params.push(todayISO()); }
            if (status === 'pendente') sets.push('pago_em = NULL');
        }
        if (pago_em !== undefined) { sets.push('pago_em = ?'); params.push(pago_em || null); }
        if (vencimento !== undefined) { sets.push('vencimento = ?'); params.push(vencimento || null); }
        if (forma_pagamento !== undefined) {
            if (forma_pagamento && !FORMAS_PAGAMENTO.includes(forma_pagamento)) {
                return res.status(400).json({ error: 'Forma de pagamento inválida.' });
            }
            sets.push('forma_pagamento = ?'); params.push(forma_pagamento || null);
        }
        if (descricao !== undefined) { sets.push('descricao = ?'); params.push(descricao || null); }

        if (!sets.length) return res.status(400).json({ error: 'Nada para atualizar.' });
        params.push(req.params.id);
        await queryD1(`UPDATE crm_pagamentos SET ${sets.join(', ')} WHERE id = ?`, params);
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao atualizar pagamento:', e);
        res.status(400).json({ error: e.message || 'Erro ao atualizar.' });
    }
});

// Estorna um lançamento: cria uma linha 'estorno' com valor negativo e marca o
// original como 'cancelado'. O líquido do período passa a ser a soma dos dois.
app.post('/api/pagamentos/:id/estorno', async (req, res) => {
    try {
        const rows = await queryD1('SELECT * FROM crm_pagamentos WHERE id = ?', [req.params.id]);
        if (!rows.length) return res.status(404).json({ error: 'Lançamento não encontrado.' });
        const orig = rows[0];
        if (orig.tipo === 'estorno') return res.status(400).json({ error: 'Não é possível estornar um estorno.' });
        if (orig.status === 'cancelado') return res.status(400).json({ error: 'Lançamento já está cancelado.' });

        await queryD1(
            `INSERT INTO crm_pagamentos
               (lead_id, attendance_id, descricao, paciente, valor_centavos, tipo,
                forma_pagamento, status, vencimento, pago_em, parcela, parcelas_total, estorno_de, criado_por)
             VALUES (?, ?, ?, ?, ?, 'estorno', ?, 'pago', NULL, ?, ?, ?, ?, ?)`,
            [orig.lead_id, orig.attendance_id,
             'Estorno: ' + (orig.descricao || ('lançamento #' + orig.id)),
             orig.paciente, -Math.abs(orig.valor_centavos), orig.forma_pagamento,
             todayISO(), orig.parcela, orig.parcelas_total, orig.id, req.user?.username || null]
        );
        await queryD1("UPDATE crm_pagamentos SET status = 'cancelado' WHERE id = ?", [orig.id]);
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao estornar pagamento:', e);
        res.status(400).json({ error: e.message || 'Erro ao estornar.' });
    }
});

// Exclusão definitiva — só admin. Leva junto o estorno vinculado, se houver.
app.delete('/api/pagamentos/:id', async (req, res) => {
    if (req.user?.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem excluir lançamentos.' });
    }
    try {
        await queryD1('DELETE FROM crm_pagamentos WHERE id = ? OR estorno_de = ?', [req.params.id, req.params.id]);
        res.json({ success: true });
    } catch (e) {
        console.error('Erro ao excluir pagamento:', e);
        res.status(500).json({ error: 'Erro interno.' });
    }
});

// ============================================================================
// PSP — cobrança Pix / boleto por fatura (Efí ou Asaas)
// Adaptador com interface única; a implementação real fica em _asaas* / _efi*.
// Sem PSP_PROVIDER, pspEnabled() = false e os endpoints respondem 501.
// ============================================================================
function pspProvider() { return (process.env.PSP_PROVIDER || '').trim().toLowerCase(); }
function pspIsSandbox() { return (process.env.PSP_ENV || 'sandbox').trim().toLowerCase() !== 'production'; }
function pspEnabled() {
    const p = pspProvider();
    if (p === 'asaas') return !!(process.env.ASAAS_API_KEY || '').trim();
    if (p === 'efi') return !!((process.env.EFI_CLIENT_ID || '').trim() && (process.env.EFI_CLIENT_SECRET || '').trim());
    return false;
}

// Formato normalizado que os endpoints e o front consomem, independente do PSP:
//   { provider, chargeId, metodo, qrcode, qrcodeImg, url, linhaDigitavel, expiraEm, status, raw }
async function pspCreateCharge({ valorCentavos, vencimento, metodo, paciente, cpf, email, telefone, endereco, descricao }) {
    const p = pspProvider();
    if (!pspEnabled()) { const e = new Error('PSP não configurado.'); e.code = 'PSP_OFF'; throw e; }
    if (!['pix', 'boleto'].includes(metodo)) throw new Error('Método deve ser "pix" ou "boleto".');
    const args = { valorCentavos, vencimento, metodo, paciente, cpf, email, telefone, endereco: endereco || {}, descricao };
    if (p === 'asaas') return _asaasCreateCharge(args);
    if (p === 'efi') return _efiCreateCharge(args);
    throw new Error('PSP_PROVIDER inválido: ' + p);
}

// Recebe o webhook do PSP. Retorna { chargeId, status: 'pago'|'pendente'|'expirado'|'cancelado', pagoEm } ou null se não for evento de pagamento.
async function pspParseWebhook(req) {
    const p = pspProvider();
    if (p === 'asaas') return _asaasParseWebhook(req);
    if (p === 'efi') return _efiParseWebhook(req);
    return null;
}

// ---- Asaas ----
function _asaasBase() { return pspIsSandbox() ? 'https://sandbox.asaas.com/api/v3' : 'https://www.asaas.com/api/v3'; }
async function _asaasFetch(path, opts = {}) {
    const r = await fetch(_asaasBase() + path, {
        ...opts,
        headers: { 'Content-Type': 'application/json', access_token: (process.env.ASAAS_API_KEY || '').trim(), ...(opts.headers || {}) }
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
        const msg = (j.errors && j.errors[0] && j.errors[0].description) || j.message || ('HTTP ' + r.status);
        throw new Error('Asaas: ' + msg);
    }
    return j;
}
async function _asaasCreateCharge({ valorCentavos, vencimento, metodo, paciente, cpf, email, telefone, endereco, descricao }) {
    const end = endereco || {};
    // 1. cliente (Asaas exige um customer por cobrança)
    const cli = await _asaasFetch('/customers', {
        method: 'POST',
        body: JSON.stringify({
            name: paciente || 'Paciente',
            cpfCnpj: (cpf || '').replace(/\D/g, '') || undefined,
            email: email || undefined,
            phone: (telefone || '').replace(/\D/g, '') || undefined,
            postalCode: (end.cep || '').replace(/\D/g, '') || undefined,
            address: end.logradouro || undefined,
            addressNumber: end.numero || undefined,
            complement: end.complemento || undefined,
            province: end.bairro || undefined
        })
    });
    // 2. cobrança
    const pay = await _asaasFetch('/payments', {
        method: 'POST',
        body: JSON.stringify({
            customer: cli.id,
            billingType: metodo === 'boleto' ? 'BOLETO' : 'PIX',
            value: Math.round(valorCentavos) / 100,
            dueDate: vencimento || todayISO(),
            description: descricao || 'Fatura'
        })
    });
    const out = {
        provider: 'asaas', chargeId: String(pay.id), metodo,
        qrcode: null, qrcodeImg: null, url: pay.invoiceUrl || null,
        linhaDigitavel: null, expiraEm: vencimento || null,
        status: 'pendente', raw: pay
    };
    if (metodo === 'pix') {
        const qr = await _asaasFetch('/payments/' + pay.id + '/pixQrCode').catch(() => ({}));
        out.qrcode = qr.payload || null;
        out.qrcodeImg = qr.encodedImage ? ('data:image/png;base64,' + qr.encodedImage) : null;
        out.expiraEm = qr.expirationDate || out.expiraEm;
    } else {
        out.url = pay.bankSlipUrl || pay.invoiceUrl || out.url;
        const idf = await _asaasFetch('/payments/' + pay.id + '/identificationField').catch(() => ({}));
        out.linhaDigitavel = idf.identificationField || null;
    }
    return out;
}
function _asaasParseWebhook(req) {
    const tok = (process.env.PSP_WEBHOOK_TOKEN || '').trim();
    if (tok && req.get('asaas-access-token') !== tok) { const e = new Error('token inválido'); e.code = 'BAD_SIG'; throw e; }
    const b = req.body || {};
    if (!b.payment || !b.payment.id) return null;
    const st = String(b.payment.status || '').toUpperCase();
    const map = { RECEIVED: 'pago', CONFIRMED: 'pago', RECEIVED_IN_CASH: 'pago', OVERDUE: 'pendente', PENDING: 'pendente', REFUNDED: 'cancelado', DELETED: 'cancelado' };
    return {
        chargeId: String(b.payment.id),
        status: map[st] || 'pendente',
        pagoEm: (b.payment.paymentDate || b.payment.clientPaymentDate || '').split('T')[0] || todayISO()
    };
}

// ---- Efí / Gerencianet (Pix; boleto exige a API de Cobranças, ainda não coberta) ----
let _efiAgentPromise = null;
async function _efiAgent() {
    // mTLS: Pix da Efí só responde com o certificado .p12 no handshake.
    if (_efiAgentPromise) return _efiAgentPromise;
    _efiAgentPromise = (async () => {
        let pfx = null;
        const b64 = (process.env.EFI_CERT_BASE64 || '').trim();
        const pth = (process.env.EFI_CERT_PATH || '').trim();
        if (b64) pfx = Buffer.from(b64, 'base64');
        else if (pth) pfx = fs.readFileSync(pth);
        if (!pfx) throw new Error('Efí Pix precisa do certificado mTLS — configure EFI_CERT_PATH ou EFI_CERT_BASE64.');
        let Agent;
        try { ({ Agent } = await import('undici')); }
        catch (e) { throw new Error('Efí Pix precisa do pacote undici — rode: npm i undici'); }
        return new Agent({ connect: { pfx, passphrase: (process.env.EFI_CERT_PASSWORD || '').trim() || undefined } });
    })();
    return _efiAgentPromise;
}
function _efiBase() { return pspIsSandbox() ? 'https://pix-h.api.efipay.com.br' : 'https://pix.api.efipay.com.br'; }
async function _efiToken() {
    const agent = await _efiAgent();
    const basic = Buffer.from(`${(process.env.EFI_CLIENT_ID || '').trim()}:${(process.env.EFI_CLIENT_SECRET || '').trim()}`).toString('base64');
    const r = await fetch(_efiBase() + '/oauth/token', {
        method: 'POST', dispatcher: agent,
        headers: { Authorization: 'Basic ' + basic, 'Content-Type': 'application/json' },
        body: JSON.stringify({ grant_type: 'client_credentials' })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw new Error('Efí: falha no OAuth (' + (j.error_description || r.status) + ')');
    return j.access_token;
}
async function _efiCreateCharge({ valorCentavos, vencimento, metodo, paciente, cpf, endereco, descricao }) {
    // endereco só é usado no boleto (API de Cobranças da Efí); o Pix /v2/cob não aceita endereço no devedor.
    if (metodo === 'boleto') throw new Error('Boleto pela Efí ainda não implementado aqui — use Asaas pra boleto, ou peça a integração da API de Cobranças da Efí.');
    const agent = await _efiAgent();
    const token = await _efiToken();
    const H = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    // Expira em segundos: da criação até o fim do dia de vencimento (ou 3 dias).
    let expiracao = 3 * 86400;
    if (vencimento) {
        const diff = Math.round((new Date(vencimento + 'T23:59:59') - Date.now()) / 1000);
        if (diff > 60) expiracao = diff;
    }
    const cobRes = await fetch(_efiBase() + '/v2/cob', {
        method: 'POST', dispatcher: agent, headers: H,
        body: JSON.stringify({
            calendario: { expiracao },
            valor: { original: (Math.round(valorCentavos) / 100).toFixed(2) },
            chave: (process.env.EFI_PIX_KEY || '').trim(),
            devedor: cpf ? { cpf: (cpf || '').replace(/\D/g, ''), nome: paciente || 'Paciente' } : undefined,
            solicitacaoPagador: (descricao || 'Fatura').slice(0, 140)
        })
    });
    const cob = await cobRes.json().catch(() => ({}));
    if (!cobRes.ok) throw new Error('Efí: ' + (cob.mensagem || (cob.violacoes && cob.violacoes[0] && cob.violacoes[0].razao) || cobRes.status));
    const locId = cob.loc && cob.loc.id;
    let qrcode = cob.pixCopiaECola || null, qrcodeImg = null;
    if (locId) {
        const qrRes = await fetch(_efiBase() + '/v2/loc/' + locId + '/qrcode', { dispatcher: agent, headers: H });
        const qr = await qrRes.json().catch(() => ({}));
        if (qrRes.ok) { qrcode = qr.qrcode || qrcode; qrcodeImg = qr.imagemQrcode || null; }
    }
    return {
        provider: 'efi', chargeId: String(cob.txid), metodo: 'pix',
        qrcode, qrcodeImg, url: null, linhaDigitavel: null,
        expiraEm: vencimento || null, status: 'pendente', raw: cob
    };
}
async function _efiParseWebhook(req) {
    // Efí manda { pix: [{ txid, valor, horario, endToEndId }] }. mTLS/HMAC do
    // webhook varia por config — aqui reconfirmamos o status na API antes de dar pago.
    const b = req.body || {};
    const ev = Array.isArray(b.pix) && b.pix[0];
    if (!ev || !ev.txid) return null;
    try {
        const agent = await _efiAgent();
        const token = await _efiToken();
        const r = await fetch(_efiBase() + '/v2/cob/' + ev.txid, { dispatcher: agent, headers: { Authorization: 'Bearer ' + token } });
        const cob = await r.json().catch(() => ({}));
        const st = String(cob.status || '').toUpperCase();
        const pago = st === 'CONCLUIDA';
        return { chargeId: String(ev.txid), status: pago ? 'pago' : (st === 'REMOVIDA_PELO_USUARIO_RECEBEDOR' ? 'cancelado' : 'pendente'), pagoEm: (ev.horario || '').split('T')[0] || todayISO() };
    } catch (e) {
        // Sem conseguir reconfirmar, assume pago pelo próprio evento (Efí só
        // dispara webhook de pix quando o dinheiro entrou).
        return { chargeId: String(ev.txid), status: 'pago', pagoEm: (ev.horario || '').split('T')[0] || todayISO() };
    }
}

// Gera (ou regenera) a cobrança de uma parcela.
// Valida CPF (dígitos verificadores). Aceita com ou sem máscara.
function cpfValido(v) {
    const c = String(v || '').replace(/\D/g, '');
    if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
    const dv = (base, pesoIni) => {
        let s = 0; for (let i = 0; i < base.length; i++) s += Number(base[i]) * (pesoIni - i);
        const r = (s * 10) % 11; return r === 10 ? 0 : r;
    };
    return dv(c.slice(0, 9), 10) === Number(c[9]) && dv(c.slice(0, 10), 11) === Number(c[10]);
}

// Completar dados de cobrança (CPF + endereço estruturado) num lead, direto
// do modal do Financeiro. Compõe também o `endereco` de exibição.
app.post('/api/leads/:id/dados-cobranca', async (req, res) => {
    try {
        const b = req.body || {};
        const set = {};
        if (b.cpf !== undefined) {
            const cpf = String(b.cpf).replace(/\D/g, '');
            if (cpf && !cpfValido(cpf)) return res.status(400).json({ error: 'CPF inválido.' });
            set.cpf = cpf || null;
        }
        for (const f of ['cep', 'logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf']) {
            if (b[f] !== undefined) set[f] = String(b[f] || '').trim() || null;
        }
        if (b.cep !== undefined) {
            const cep = String(b.cep).replace(/\D/g, '');
            set.cep = cep ? cep.replace(/^(\d{5})(\d{3})$/, '$1-$2') : null;
        }
        if (!Object.keys(set).length) return res.status(400).json({ error: 'Nada para salvar.' });

        // Endereço de exibição = partes compostas (quando houver).
        const cur = (await queryD1('SELECT * FROM leads WHERE id = ?', [req.params.id]))[0] || {};
        const g = k => (set[k] !== undefined ? set[k] : cur[k]) || '';
        const linha = [g('logradouro') + (g('numero') ? ', ' + g('numero') : ''), g('complemento'), g('bairro'),
            [g('cidade'), g('uf')].filter(Boolean).join(' - '), g('cep')].filter(Boolean).join(', ');
        if (linha) set.endereco = linha;

        const cols = Object.keys(set);
        await queryD1(`UPDATE leads SET ${cols.map(c => c + ' = ?').join(', ')} WHERE id = ?`, [...cols.map(c => set[c]), req.params.id]);
        res.json({ success: true, endereco: set.endereco || cur.endereco || '' });
    } catch (e) {
        console.error('[dados-cobranca]', e.message);
        res.status(500).json({ error: 'Erro ao salvar.' });
    }
});

app.post('/api/pagamentos/:id/cobranca', async (req, res) => {
    if (!pspEnabled()) return res.status(501).json({ error: 'PSP não configurado. Preencha PSP_PROVIDER e as credenciais no .env.' });
    try {
        const metodo = (req.body && req.body.metodo) === 'boleto' ? 'boleto' : 'pix';
        const rows = await queryD1('SELECT * FROM crm_pagamentos WHERE id = ?', [req.params.id]);
        const pg = rows && rows[0];
        if (!pg) return res.status(404).json({ error: 'Lançamento não encontrado.' });
        if (pg.tipo !== 'recebimento') return res.status(400).json({ error: 'Só recebimentos geram cobrança.' });
        if (pg.status === 'pago') return res.status(400).json({ error: 'Essa parcela já está paga.' });
        if (pg.status === 'cancelado') return res.status(400).json({ error: 'Parcela cancelada.' });
        // Já tem cobrança viva do mesmo método? devolve ela.
        if (pg.psp_charge_id && pg.psp_metodo === metodo && pg.psp_status !== 'cancelado') {
            return res.json({ jaExistia: true, cobranca: _pspRowToPublic(pg) });
        }

        let L = {};
        if (pg.lead_id) {
            L = (await queryD1('SELECT cpf, email, telefone, cep, logradouro, numero, complemento, bairro, cidade, uf FROM leads WHERE id = ?', [pg.lead_id]).catch(() => []))[0] || {};
        }
        // Checa completude — abre o modal no front quando faltar algo.
        const faltando = [];
        if (!cpfValido(L.cpf)) faltando.push('cpf');
        if (metodo === 'boleto') {
            if (!L.cep) faltando.push('cep');
            if (!L.numero) faltando.push('numero');
            if (!L.logradouro) faltando.push('logradouro');
            if (!L.cidade) faltando.push('cidade');
            if (!L.uf) faltando.push('uf');
        }
        if (faltando.length) {
            return res.status(422).json({
                code: 'DADOS_INCOMPLETOS', error: 'Faltam dados do paciente para gerar a cobrança.',
                lead_id: pg.lead_id || null, metodo, faltando,
                atual: { cpf: L.cpf || '', cep: L.cep || '', logradouro: L.logradouro || '', numero: L.numero || '', complemento: L.complemento || '', bairro: L.bairro || '', cidade: L.cidade || '', uf: L.uf || '' }
            });
        }

        const c = await pspCreateCharge({
            valorCentavos: pg.valor_centavos,
            vencimento: pg.vencimento || null,
            metodo, paciente: pg.paciente, cpf: L.cpf, email: L.email, telefone: L.telefone,
            endereco: { cep: L.cep, logradouro: L.logradouro, numero: L.numero, complemento: L.complemento, bairro: L.bairro, cidade: L.cidade, uf: L.uf },
            descricao: pg.descricao || 'Fatura'
        });

        await queryD1(
            `UPDATE crm_pagamentos SET
               psp_provider = ?, psp_charge_id = ?, psp_metodo = ?, psp_qrcode = ?, psp_qrcode_img = ?,
               psp_url = ?, psp_linha_digitavel = ?, psp_expira_em = ?, psp_status = 'pendente',
               psp_criado_em = CURRENT_TIMESTAMP, psp_raw = ?
             WHERE id = ?`,
            [c.provider, c.chargeId, c.metodo, c.qrcode, c.qrcodeImg, c.url, c.linhaDigitavel, c.expiraEm,
             JSON.stringify(c.raw || {}).slice(0, 8000), req.params.id]
        );
        res.json({ cobranca: { ...c, id: Number(req.params.id) } });
    } catch (e) {
        console.error('[psp] criar cobrança:', e.message);
        res.status(e.code === 'PSP_OFF' ? 501 : 400).json({ error: e.message });
    }
});

function _pspRowToPublic(pg) {
    return {
        id: pg.id, provider: pg.psp_provider, chargeId: pg.psp_charge_id, metodo: pg.psp_metodo,
        qrcode: pg.psp_qrcode, qrcodeImg: pg.psp_qrcode_img, url: pg.psp_url,
        linhaDigitavel: pg.psp_linha_digitavel, expiraEm: pg.psp_expira_em, status: pg.psp_status
    };
}

// Devolve a cobrança já gerada (pra reabrir o QR). Regenera a imagem do QR a
// partir do copia-e-cola se ela não tiver sido salva.
app.get('/api/pagamentos/:id/cobranca', async (req, res) => {
    try {
        const rows = await queryD1('SELECT * FROM crm_pagamentos WHERE id = ?', [req.params.id]);
        const pg = rows && rows[0];
        if (!pg || !pg.psp_charge_id) return res.status(404).json({ error: 'Sem cobrança gerada.' });
        const pub = _pspRowToPublic(pg);
        if (!pub.qrcodeImg && pub.qrcode) {
            pub.qrcodeImg = await QRCode.toDataURL(pub.qrcode, { width: 320, margin: 1 }).catch(() => null);
        }
        res.json({ cobranca: pub });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Carnê: página HTML com todas as parcelas de um plano (uma por folha),
// pronta pra Ctrl+P -> "Salvar como PDF". ?ids=1,2,3
app.get('/api/pagamentos/carne', async (req, res) => {
    try {
        const ids = String(req.query.ids || '').split(',').map(s => s.trim()).filter(Boolean);
        if (!ids.length) return res.status(400).send('Faltam os ids das parcelas.');
        const ph = ids.map(() => '?').join(',');
        const rows = await queryD1(
            `SELECT * FROM crm_pagamentos WHERE id IN (${ph}) AND tipo = 'recebimento' ORDER BY parcela ASC`, ids
        );
        if (!rows.length) return res.status(404).send('Nenhuma parcela encontrada.');

        const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        const brl = c => 'R$ ' + ((Number(c) || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
        const dt = s => { if (!s) return '—'; const p = String(s).slice(0, 10).split('-'); return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : s; };
        const fmtCnpj = c => { const d = String(c || '').replace(/\D/g, ''); return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : (c || ''); };
        const fmtCpf = c => { const d = String(c || '').replace(/\D/g, ''); return d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : (c || ''); };
        const FORMA_LBL = { pix: 'Pix', boleto: 'Boleto bancário', dinheiro: 'Dinheiro', cartao_credito: 'Cartão de crédito', cartao_debito: 'Cartão de débito', transferencia: 'Transferência', outro: 'Outro' };

        const paciente = rows[0].paciente || 'Paciente';
        const descricao = rows[0].descricao || 'Parcelamento';
        const total = rows.reduce((s, r) => s + (Number(r.valor_centavos) || 0), 0);
        const totalPago = rows.filter(r => r.status === 'pago').reduce((s, r) => s + (Number(r.valor_centavos) || 0), 0);
        const saldo = total - totalPago;
        const pagas = rows.filter(r => r.status === 'pago').length;
        const nParc = rows[0].parcelas_total || rows.length;
        const primeiroVenc = rows.map(r => r.vencimento).filter(Boolean).sort()[0];
        const formaLbl = FORMA_LBL[rows[0].psp_metodo] || FORMA_LBL[rows[0].forma_pagamento] || '—';
        const emissao = dt(new Date().toISOString());
        // Referência do plano: menor id das parcelas, 6 dígitos. Nº do documento por parcela.
        const planoRef = String(Math.min(...rows.map(r => Number(r.id) || 0))).padStart(6, '0');
        const docNum = r => `${planoRef}-${String(r.parcela).padStart(2, '0')}/${r.parcelas_total}`;

        // Empresa (beneficiário): a do lead -> a padrão -> a primeira ativa. + dados do pagador.
        let emp = null, cpfPag = '', endPag = '', telPag = '', emailPag = '';
        try {
            const lid = rows.find(r => r.lead_id)?.lead_id;
            let empId = null;
            if (lid) {
                const lr = await queryD1('SELECT empresa_id, cpf, endereco, telefone, email FROM leads WHERE id = ?', [lid]);
                if (lr && lr[0]) { empId = lr[0].empresa_id; cpfPag = lr[0].cpf || ''; endPag = lr[0].endereco || ''; telPag = lr[0].telefone || ''; emailPag = lr[0].email || ''; }
            }
            emp = await resolveEmpresaParaLead(empId);
        } catch (e) { /* segue sem cabeçalho de empresa */ }
        const empNome = emp ? (emp.nome_fantasia || emp.razao_social) : '';
        const empSub = emp ? [emp.razao_social && emp.razao_social !== empNome ? emp.razao_social : '', emp.cnpj ? 'CNPJ ' + fmtCnpj(emp.cnpj) : ''].filter(Boolean).join(' · ') : '';
        const empContato = emp ? [emp.endereco, emp.telefone, emp.email, emp.site].filter(Boolean).join('  ·  ') : '';
        const cabecalhoEmpresa = (compacto) => emp ? `
            <div class="emp${compacto ? ' emp-min' : ''}">
                ${emp.logo ? `<img class="emp-logo" src="${esc(emp.logo)}" alt="">` : ''}
                <div>
                    <div class="emp-nome">${esc(empNome)}</div>
                    ${empSub ? `<div class="emp-sub">${esc(empSub)}</div>` : ''}
                    ${!compacto && empContato ? `<div class="emp-sub">${esc(empContato)}</div>` : ''}
                </div>
            </div>` : '';
        const pixBadge = `<span class="pixmark"><svg viewBox="0 0 32 32" width="14" height="14" aria-hidden="true"><path fill="#32BCAD" d="M16 2 30 16 16 30 2 16z"/><path fill="#fff" d="m11 11 5 5 5-5 3 3-8 8-8-8z" opacity=".92"/></svg>Pix</span>`;
        const pagadorLinhas = `${esc(paciente)}${cpfPag ? ` · CPF ${fmtCpf(cpfPag)}` : ''}${endPag ? `<br><span class="end">${esc(endPag)}</span>` : ''}`;

        // ---- CAPA ----
        const linhasTabela = rows.map(r => `
            <tr>
                <td>${r.parcela}/${r.parcelas_total}</td>
                <td>${dt(r.vencimento)}</td>
                <td class="num">${brl(r.valor_centavos)}</td>
                <td>${r.status === 'pago' ? `<span class="tag pago">Pago${r.pago_em ? ' ' + dt(r.pago_em) : ''}</span>` : `<span class="tag aberto">Em aberto</span>`}</td>
            </tr>`).join('');
        const capa = `
            <section class="capa parc" data-idx="capa">
                <button class="btn-uma no-print" onclick="imprimirUma('capa')" title="Imprimir só a capa">⎙ esta folha</button>
                ${cabecalhoEmpresa(false)}
                <div class="titulo">Carnê de pagamento</div>
                <div class="capa-meta">Referência ${planoRef} · Emitido em ${emissao}</div>
                <div class="cols">
                    <div class="campo"><span class="k">Beneficiário</span><span class="v">${esc(empNome || '—')}</span>${emp && emp.cnpj ? `<span class="end">CNPJ ${fmtCnpj(emp.cnpj)}</span>` : ''}</div>
                    <div class="campo"><span class="k">Pagador</span><span class="v">${pagadorLinhas}</span></div>
                </div>
                <div class="cols">
                    <div class="campo"><span class="k">Referente a</span><span class="v">${esc(descricao)}</span></div>
                    <div class="campo"><span class="k">Plano</span><span class="v">${nParc}× de ${brl(rows[0].valor_centavos)} · ${formaLbl}</span></div>
                    <div class="campo"><span class="k">1º vencimento</span><span class="v">${dt(primeiroVenc)}</span></div>
                    <div class="campo"><span class="k">Parcelas pagas</span><span class="v">${pagas} de ${rows.length}</span></div>
                </div>
                <table class="tab">
                    <thead><tr><th>Parcela</th><th>Vencimento</th><th class="num">Valor</th><th>Situação</th></tr></thead>
                    <tbody>${linhasTabela}</tbody>
                </table>
                <div class="resumo">
                    <div><span class="k">Total do plano</span><b>${brl(total)}</b></div>
                    <div><span class="k">Pago até aqui</span><b>${brl(totalPago)}</b></div>
                    <div class="saldo"><span class="k">Saldo devedor</span><b>${brl(saldo)}</b></div>
                </div>
                <div class="rodape">Documento de cobrança gerado por ${esc(empNome || 'sistema')}${emp && emp.cnpj ? ' — CNPJ ' + fmtCnpj(emp.cnpj) : ''} em ${emissao}. Em caso de dúvida, contate a clínica${emp && emp.telefone ? ' (' + esc(emp.telefone) + ')' : ''}.</div>
            </section>`;

        // ---- FICHAS (layout tipo boleto: cabeçalho + Beneficiário/Pagador + detalhamento + pagamento) ----
        const contatoEmp = emp ? [emp.telefone, emp.email].filter(Boolean).join(' / ') : '';
        const contatoPag = [telPag, emailPag].filter(Boolean).join(' / ');
        const blocos = [];
        let idx = 0;
        for (const r of rows) {
            const i = idx++;
            const isPix = r.psp_metodo === 'pix' && r.psp_qrcode;
            const isBol = r.psp_metodo === 'boleto';
            let pagoArea = '';
            if (isPix) {
                const img = r.psp_qrcode_img || await QRCode.toDataURL(r.psp_qrcode, { width: 340, margin: 1 }).catch(() => null);
                pagoArea = `<div class="pay">
                    ${img ? `<img class="qr" src="${img}" alt="QR Pix">` : ''}
                    <div class="pay-txt">
                        <div class="rot">${pixBadge} Copia e Cola — abra o app do banco, toque em Pix e cole o código:</div>
                        <div class="mono">${esc(r.psp_qrcode)}</div>
                        <div class="local">Pague via Pix por qualquer banco ou carteira digital.</div>
                    </div>
                </div>`;
            } else if (isBol) {
                pagoArea = `<div class="pay pay-col">
                    <div class="rot">Linha digitável</div>
                    <div class="mono big">${esc(r.psp_linha_digitavel || 'cobrança não gerada')}</div>
                    ${r.psp_url ? `<a class="link" href="${esc(r.psp_url)}">Abrir boleto oficial (PDF com código de barras)</a>` : ''}
                    <div class="local">Pagável em qualquer banco, lotérica ou app até o vencimento.</div>
                </div>`;
            } else {
                pagoArea = `<div class="aviso">Cobrança ainda não gerada para esta parcela. Gere o Pix/boleto no Financeiro e reemita o carnê.</div>`;
            }
            const pagoTag = r.status === 'pago' ? `<span class="tag pago">PAGO ${r.pago_em ? 'em ' + dt(r.pago_em) : ''}</span>` : `<span class="tag aberto">Em aberto</span>`;
            blocos.push(`
                <section class="parc doc" data-idx="${i}">
                    <button class="btn-uma no-print" onclick="imprimirUma(${i})" title="Imprimir só esta folha">⎙ esta folha</button>

                    <div class="doc-head">
                        ${emp && emp.logo ? `<img class="doc-logo" src="${esc(emp.logo)}" alt="">` : `<div class="doc-logo-txt">${esc(empNome || '')}</div>`}
                        <div class="doc-venc">
                            <div><span class="k">Vencimento</span><span class="vv">${dt(r.vencimento)}</span></div>
                            <div><span class="k">Valor</span><span class="vv val-red">${brl(r.valor_centavos)}</span></div>
                        </div>
                    </div>
                    <div class="doc-meta">Parcela ${r.parcela}/${r.parcelas_total} · Doc. nº ${docNum(r)} · Emissão ${emissao} · Data do documento ${dt(r.created_at)} · ${pagoTag}</div>

                    <div class="bp">
                        <div class="bp-col">
                            <div class="sec-h">Beneficiário</div>
                            <div class="bp-l"><b>Nome:</b> ${esc(empNome || '—')}</div>
                            ${emp && emp.cnpj ? `<div class="bp-l"><b>CPF/CNPJ:</b> ${fmtCnpj(emp.cnpj)}</div>` : ''}
                            ${emp && emp.endereco ? `<div class="bp-l"><b>Endereço:</b> ${esc(emp.endereco)}</div>` : ''}
                            ${contatoEmp ? `<div class="bp-l"><b>Contato:</b> ${esc(contatoEmp)}</div>` : ''}
                        </div>
                        <div class="bp-col">
                            <div class="sec-h">Pagador</div>
                            <div class="bp-l"><b>Nome:</b> ${esc(paciente)}</div>
                            ${cpfPag ? `<div class="bp-l"><b>CPF/CNPJ:</b> ${fmtCpf(cpfPag)}</div>` : ''}
                            ${endPag ? `<div class="bp-l"><b>Endereço:</b> ${esc(endPag)}</div>` : ''}
                            ${contatoPag ? `<div class="bp-l"><b>Contato:</b> ${esc(contatoPag)}</div>` : ''}
                        </div>
                    </div>

                    <div class="sec-h">Detalhamento <span>Valor</span></div>
                    <div class="det-l"><span>${esc(descricao)} — parcela ${r.parcela} de ${r.parcelas_total}</span><span class="num">${brl(r.valor_centavos)}</span></div>

                    <div class="sec-h">Forma de pagamento <span>Valor final</span></div>
                    <div class="det-l forma"><span>${isPix ? 'Pix' : isBol ? 'Boleto bancário' : (formaLbl || '—')}</span><span class="num big2">${brl(r.valor_centavos)}</span></div>

                    <div class="sec-h">Informações adicionais</div>
                    <div class="info">Após o vencimento, sujeito a multa e juros conforme contrato. Doc. nº ${docNum(r)}.</div>

                    <div class="corte"><span>&#9986; pague aqui</span></div>
                    ${pagoArea}

                    <div class="rodape">Documento de cobrança de ${esc(empNome || 'sistema')}${emp && emp.cnpj ? ' — CNPJ ' + fmtCnpj(emp.cnpj) : ''}, emitido em ${emissao}. Não substitui a nota fiscal. Dúvidas: contate a clínica${emp && emp.telefone ? ' (' + esc(emp.telefone) + ')' : ''}.</div>
                </section>`);
        }

        res.set('Content-Type', 'text/html; charset=utf-8').send(`<!doctype html><html lang="pt-BR"><head>
<meta charset="utf-8"><title>Carnê ${esc(paciente)} — ${esc(descricao)}</title>
<style>
  * { box-sizing: border-box; }
  body { font: 14px/1.55 -apple-system, "Segoe UI", Roboto, Helvetica, sans-serif; color: #1a1a1a; margin: 0; background: #eef0f3; }
  .top { position: sticky; top: 0; z-index: 5; background: #fff; border-bottom: 1px solid #dcdce0; padding: 12px 20px; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
  .top h1 { font-size: 14px; font-weight: 600; margin: 0; color: #333; }
  .top button { font: inherit; font-weight: 600; padding: 9px 18px; border: 0; border-radius: 9px; background: #2563eb; color: #fff; cursor: pointer; }
  .wrap { max-width: 760px; margin: 24px auto 40px; padding: 0 16px; }

  .parc { position: relative; background: #fff; border: 1px solid #d8d8dd; border-radius: 14px; padding: 26px 28px 20px; margin-bottom: 20px; box-shadow: 0 1px 3px rgba(0,0,0,.05); }
  .btn-uma { position: absolute; top: 14px; right: 16px; font: inherit; font-size: 12px; padding: 5px 10px; border: 1px solid #d0d0d6; border-radius: 7px; background: #fafafa; color: #444; cursor: pointer; }
  .btn-uma:hover { background: #f0f0f2; }

  .emp { display: flex; align-items: center; gap: 14px; padding-bottom: 14px; border-bottom: 2px solid #1a1a1a; margin-bottom: 14px; }
  .emp.emp-min { padding-bottom: 10px; margin-bottom: 10px; border-bottom-width: 1px; }
  .emp-logo { max-height: 46px; max-width: 150px; object-fit: contain; }
  .emp.emp-min .emp-logo { max-height: 34px; }
  .emp-nome { font-size: 17px; font-weight: 800; letter-spacing: -.01em; }
  .emp.emp-min .emp-nome { font-size: 14px; }
  .emp-sub { font-size: 11.5px; color: #555; }

  .titulo { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: #2563eb; margin-bottom: 4px; }
  .capa-meta { font-size: 11px; color: #888; margin-bottom: 16px; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 24px; margin-bottom: 14px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 24px; margin-bottom: 12px; }
  .campo { display: flex; flex-direction: column; gap: 2px; }
  .k { font-size: 10.5px; text-transform: uppercase; letter-spacing: .05em; color: #888; }
  .v { font-size: 14px; font-weight: 600; }
  .end { font-size: 11px; color: #666; font-weight: 400; }
  .local { font-size: 11.5px; color: #555; margin-bottom: 12px; }
  .tag { display: inline-block; font-size: 11px; font-weight: 700; padding: 2px 9px; border-radius: 999px; }
  .tag.pago { background: #dcfce7; color: #15803d; }
  .tag.aberto { background: #fef9c3; color: #a16207; }

  .tab { width: 100%; border-collapse: collapse; margin: 6px 0 16px; font-size: 12.5px; }
  .tab th { text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: .04em; color: #888; border-bottom: 1.5px solid #333; padding: 6px 8px; }
  .tab td { padding: 6px 8px; border-bottom: 1px solid #eee; }
  .tab .num, .tab th.num { text-align: right; font-variant-numeric: tabular-nums; }

  .resumo { display: flex; gap: 10px; }
  .resumo > div { flex: 1; background: #f7f8fa; border: 1px solid #e6e6ea; border-radius: 9px; padding: 10px 12px; display: flex; flex-direction: column; gap: 2px; }
  .resumo b { font-size: 16px; }
  .resumo .saldo { background: #eef4ff; border-color: #cfe0ff; }
  .resumo .saldo b { color: #1d4ed8; }

  .valor-box { display: flex; justify-content: space-between; align-items: center; background: #f7f8fa; border: 1px solid #e6e6ea; border-radius: 10px; padding: 12px 18px; margin-bottom: 18px; }
  .valor { font-size: 26px; font-weight: 800; letter-spacing: -.02em; }

  .canhoto { border: 1px dashed #b9b9c0; border-radius: 8px; padding: 10px 14px; }
  .canhoto-t { font-size: 9.5px; text-transform: uppercase; letter-spacing: .08em; color: #999; margin-bottom: 6px; }
  .canhoto-g { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 4px 16px; font-size: 11.5px; }
  .corte { text-align: center; color: #9a9aa2; font-size: 11px; text-transform: uppercase; letter-spacing: .08em; margin: 18px 0 14px; border-top: 1.5px dashed #b9b9c0; }
  .corte span { display: inline-block; background: #fff; padding: 0 10px; transform: translateY(-50%); }

  /* Layout "boleto" da ficha */
  .doc-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding-bottom: 14px; border-bottom: 1px solid #e2e2e6; margin-bottom: 4px; }
  .doc-logo { max-height: 44px; max-width: 170px; object-fit: contain; }
  .doc-logo-txt { font-size: 18px; font-weight: 800; }
  .doc-venc { display: flex; gap: 22px; text-align: right; }
  .doc-venc > div { display: flex; flex-direction: column; gap: 1px; }
  .doc-venc .vv { font-size: 15px; font-weight: 700; }
  .val-red { color: #dc2626; font-size: 18px !important; }
  .doc-meta { font-size: 10.5px; color: #888; margin-bottom: 14px; }
  .bp { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-bottom: 6px; }
  .bp-l { font-size: 12.5px; margin: 3px 0; }
  .bp-l b { font-weight: 600; color: #555; }
  .sec-h { display: flex; justify-content: space-between; align-items: center; background: #eef0f3; font-weight: 700; font-size: 13px; padding: 7px 12px; border-radius: 4px; margin: 16px 0 8px; }
  .sec-h span { font-weight: 600; font-size: 11px; color: #666; }
  .det-l { display: flex; justify-content: space-between; align-items: center; padding: 4px 12px; font-size: 13px; }
  .det-l .num { font-variant-numeric: tabular-nums; }
  .det-l.forma { border-top: 1px solid #eee; padding-top: 10px; margin-top: 2px; }
  .big2 { font-size: 20px; font-weight: 800; }
  .info { font-size: 12px; color: #555; padding: 2px 12px 4px; }

  .pixmark { display: inline-flex; align-items: center; gap: 4px; font-weight: 700; color: #0b7a6e; }
  .pixmark svg { vertical-align: middle; }

  .pay { display: flex; gap: 20px; align-items: flex-start; }
  .pay-col { flex-direction: column; align-items: stretch; }
  .qr { width: 190px; height: 190px; flex-shrink: 0; border: 1px solid #e6e6ea; border-radius: 8px; }
  .pay-txt { min-width: 0; flex: 1; }
  .rot { font-size: 11px; color: #666; margin-bottom: 6px; }
  .mono { font-family: ui-monospace, "SF Mono", Consolas, monospace; font-size: 11px; word-break: break-all; background: #f6f6f8; border: 1px dashed #c9c9cf; border-radius: 7px; padding: 10px; }
  .mono.big { font-size: 15px; letter-spacing: .02em; text-align: center; word-break: break-all; }
  .link { display: inline-block; margin-top: 8px; font-size: 12.5px; color: #2563eb; text-decoration: none; font-weight: 600; }
  .aviso { color: #92400e; background: #fef3c7; border: 1px solid #fde68a; border-radius: 8px; padding: 12px; font-size: 13px; }
  .rodape { margin-top: 18px; padding-top: 12px; border-top: 1px solid #eee; font-size: 10.5px; color: #999; }

  @media print {
    body { background: #fff; }
    .top, .no-print { display: none !important; }
    .wrap { margin: 0; max-width: none; padding: 0; }
    .parc { border: 0; border-radius: 0; box-shadow: none; margin: 0; padding: 18mm 16mm; page-break-after: always; }
    .parc:last-child { page-break-after: auto; }
    .qr { width: 44mm; height: 44mm; }
  }
</style></head><body>
<div class="top">
  <h1>${esc(paciente)} · ${esc(descricao)} · ${pagas}/${rows.length} pagas · total ${brl(total)}</h1>
  <button onclick="window.print()">Imprimir tudo / Salvar PDF</button>
</div>
<div class="wrap">${capa}${blocos.join('')}</div>
<script>
  function imprimirUma(alvo){
    var secs = document.querySelectorAll('.parc');
    secs.forEach(function(el){ el.style.display = (String(el.dataset.idx) === String(alvo) ? '' : 'none'); });
    window.print();
  }
  window.addEventListener('afterprint', function(){
    document.querySelectorAll('.parc').forEach(function(el){ el.style.display = ''; });
  });
</script>
</body></html>`);
    } catch (e) {
        console.error('[carne]', e.message);
        res.status(500).send('Erro ao montar o carnê.');
    }
});

// Webhook do PSP (rota pública). Marca a parcela como paga quando o dinheiro
// entra. Sempre responde 200 pro PSP não ficar reenviando.
app.post('/api/webhooks/psp', async (req, res) => {
    try {
        const ev = await pspParseWebhook(req);
        if (!ev || !ev.chargeId) return res.json({ ok: true, ignored: true });

        const rows = await queryD1('SELECT * FROM crm_pagamentos WHERE psp_charge_id = ? LIMIT 1', [ev.chargeId]);
        const pg = rows && rows[0];
        if (!pg) return res.json({ ok: true, unknown: true });

        if (ev.status === 'pago' && pg.status !== 'pago') {
            await queryD1(
                "UPDATE crm_pagamentos SET status = 'pago', pago_em = ?, psp_status = 'pago' WHERE id = ?",
                [ev.pagoEm || todayISO(), pg.id]
            );
            if (pg.lead_id) {
                // A confirmação veio de fonte externa e confiável — reflete no card.
                markLeadPagDirty(pg.lead_id);
                await syncLeadPagamento(pg.lead_id, 'psp-webhook').catch(() => {});
                broadcastLeadsUpdate('updated', pg.lead_id);
            }
            console.log(`[psp] parcela ${pg.id} paga via webhook (${ev.chargeId}).`);
        } else if (ev.status === 'cancelado') {
            await queryD1("UPDATE crm_pagamentos SET psp_status = 'cancelado' WHERE id = ?", [pg.id]);
        }
        res.json({ ok: true });
    } catch (e) {
        console.warn('[psp] webhook:', e.message);
        // 200 mesmo em erro de assinatura — logamos e seguimos; retry do PSP não ajuda.
        res.json({ ok: false, error: e.message });
    }
});

// Contas a receber: pendentes agrupados por faixa de atraso/vencimento (aging).
app.get('/api/contas-a-receber', async (req, res) => {
    try {
        const rows = await queryD1(
            "SELECT * FROM crm_pagamentos WHERE tipo = 'recebimento' AND status = 'pendente' ORDER BY COALESCE(vencimento, '9999-12-31') ASC, id ASC"
        );
        const hoje = todayISO();
        const buckets = { vencido: 0, hoje: 0, d1_7: 0, d8_30: 0, d30_mais: 0, sem_venc: 0 };
        let total = 0, totalVencido = 0;

        const itens = rows.map(r => {
            const c = Number(r.valor_centavos) || 0;
            total += c;
            let bucket;
            if (!r.vencimento) bucket = 'sem_venc';
            else if (r.vencimento < hoje) { bucket = 'vencido'; totalVencido += c; }
            else if (r.vencimento === hoje) bucket = 'hoje';
            else {
                const dias = Math.ceil((Date.parse(r.vencimento) - Date.parse(hoje)) / 86400000);
                bucket = dias <= 7 ? 'd1_7' : dias <= 30 ? 'd8_30' : 'd30_mais';
            }
            buckets[bucket] += c;
            const diasAtraso = (r.vencimento && r.vencimento < hoje)
                ? Math.floor((Date.parse(hoje) - Date.parse(r.vencimento)) / 86400000) : 0;
            return { ...fmtPagamento(r), bucket, dias_atraso: diasAtraso };
        });

        const toBRL = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, centsToBRL(v)]));
        res.json({
            total_centavos: total, total: centsToBRL(total),
            vencido_centavos: totalVencido, vencido: centsToBRL(totalVencido),
            buckets_centavos: buckets, buckets: toBRL(buckets),
            itens,
        });
    } catch (e) {
        console.error('Erro em contas a receber:', e);
        res.status(500).json({ error: e.message || 'Erro interno.' });
    }
});

// Resumo enxuto pra faixa de KPIs: recebido no período (caixa), a receber e vencido.
app.get('/api/financeiro/resumo', async (req, res) => {
    try {
        const hoje = todayISO();
        const start = req.query.start || (hoje.slice(0, 8) + '01');
        const end = req.query.end || hoje;
        const rows = await queryD1('SELECT valor_centavos, tipo, status, pago_em, vencimento FROM crm_pagamentos');

        let recebido = 0, aReceber = 0, vencido = 0;
        for (const r of rows) {
            const c = Number(r.valor_centavos) || 0;
            if (r.status === 'pago' && r.pago_em && r.pago_em >= start && r.pago_em <= end) recebido += c;
            if (r.status === 'pendente' && r.tipo === 'recebimento') {
                aReceber += c;
                if (r.vencimento && r.vencimento < hoje) vencido += c;
            }
        }
        res.json({
            periodo: { start, end },
            recebido_centavos: recebido, recebido: centsToBRL(recebido),
            a_receber_centavos: aReceber, a_receber: centsToBRL(aReceber),
            vencido_centavos: vencido, vencido: centsToBRL(vencido),
        });
    } catch (e) {
        console.error('Erro no resumo financeiro:', e);
        res.status(500).json({ error: e.message || 'Erro interno.' });
    }
});

// Contador enxuto de parcelas vencidas — pro badge da aba Financeiro.
// Agregado com WHERE que casa com idx_pag_status_venc: lê só as linhas vencidas.
app.get('/api/financeiro/vencido', async (req, res) => {
    try {
        const hoje = todayISO();
        const rows = await queryD1(
            `SELECT COUNT(*) AS n, COALESCE(SUM(valor_centavos), 0) AS c
               FROM crm_pagamentos
              WHERE status = 'pendente' AND tipo = 'recebimento'
                AND vencimento IS NOT NULL AND vencimento < ?`,
            [hoje]
        );
        const r = rows && rows[0] || {};
        const count = Number(r.n) || 0;
        const cents = Number(r.c) || 0;
        res.json({ count, total_centavos: cents, total: centsToBRL(cents) });
    } catch (e) {
        console.error('Erro no contador de vencidos:', e);
        res.status(500).json({ error: e.message || 'Erro interno.' });
    }
});

// Reprocessa o espelho Kanban -> crm_pagamentos de todos os leads com valor.
// Em lotes (offset), porque o backfill do boot não roda inteiro no serverless
// e um loop único estouraria o timeout da função. O front chama em sequência
// até done=true.
app.post('/api/financeiro/sync-kanban', async (req, res) => {
    if (req.user?.role !== 'admin') {
        return res.status(403).json({ error: 'Apenas administradores podem sincronizar.' });
    }
    try {
        const limit = Math.min(300, parseInt(req.query.limit, 10) || 120);
        const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
        const leads = await queryD1(
            `SELECT id FROM leads
             WHERE (valor_recebido IS NOT NULL AND valor_recebido > 0)
                OR (orcamento IS NOT NULL AND orcamento NOT IN ('', '[]', '{}'))
             ORDER BY id LIMIT ? OFFSET ?`,
            [limit, offset]
        );
        for (const l of leads) await syncLeadPagamento(l.id);
        res.json({
            sincronizados: leads.length,
            next_offset: offset + leads.length,
            done: leads.length < limit,
        });
    } catch (e) {
        console.error('Erro no sync-kanban:', e);
        res.status(500).json({ error: e.message || 'Erro interno.' });
    }
});

// ==== ROTA PARA EXPORTAR PLANILHA CSV ====
app.get('/api/export-csv', async (req, res) => {
    try {
        const today = new Date();
        // 90 dias por padrão: é o teto que a própria API do Amigo App aceita por consulta.
        const defaultStart = new Date(today); defaultStart.setDate(defaultStart.getDate() - 90);

        const startDate = req.query.start || defaultStart.toISOString().split('T')[0];
        const endDate = req.query.end || today.toISOString().split('T')[0];

        // Mesmo critério da tela: só os agendamentos deste sistema, salvo only_local=0.
        const onlyLocal = req.query.only_local !== '0';
        const rows = await getMergedAgendamentos(startDate, endDate, { onlyLocal });

        // Cabeçalho da planilha (Separado por Ponto e Vírgula para Excel PT-BR)
        let csvContent = 'DATA;Nome;Telefone;Procedimento;Unidade;Origem;Valor primário;Valor secundário;Status;Agendado por:\n';

        rows.forEach(row => {
            const rowData = [
                row.data_agendamento,
                row.nome_paciente,
                row.telefone_paciente,
                row.procedimento,
                row.unidade,
                row.origem,
                row.valor_primario,
                row.valor_secundario,
                row.status_pagamento,
                row.agendado_por
            ].map(v => `"${(v || '').toString().replace(/"/g, '""')}"`); // Escapa aspas duplas

            csvContent += rowData.join(';') + '\n';
        });

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="historico_financeiro.csv"');
        res.send('\uFEFF' + csvContent); // \uFEFF adiciona BOM para Excel reconhecer acentos UTF-8
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: e.message || 'Erro interno do servidor.' });
    }
});

// ============================================
// NOVA ROTA: RELACIONAMENTO (CRM ATIVO)
// ============================================
app.get('/api/relacionamento', async (req, res) => {
    try {
        const AMIGO_API_TOKEN = process.env.AMIGO_API_TOKEN;
        const headers = { 'Authorization': `Bearer ${AMIGO_API_TOKEN}` };
        const today = new Date();
        
        // Pega string formato YYYY-MM-DD local
        const getStr = (d) => {
            const offset = d.getTimezoneOffset() * 60000;
            return (new Date(d - offset)).toISOString().split('T')[0];
        };

        // Janela 1: Hoje até 60 dias atrás
        const d1End = new Date(today);
        const d1Start = new Date(today); d1Start.setDate(d1Start.getDate() - 60);
        
        // Janela 2: 60 dias atrás até 120 dias atrás
        const d2End = new Date(d1Start); d2End.setDate(d2End.getDate() - 1);
        const d2Start = new Date(d2End); d2Start.setDate(d2Start.getDate() - 60);
        
        // Janela 3: Hoje até 30 dias no futuro (para saber se já estão agendados)
        const d3Start = new Date(today);
        const d3End = new Date(today); d3End.setDate(d3End.getDate() + 30);

        const promises = [
            fetch(`https://amigobot-api.amigoapp.com.br/attendances?start_date=${getStr(d1Start)}&end_date=${getStr(d1End)}&status=ALL`, { headers }),
            fetch(`https://amigobot-api.amigoapp.com.br/attendances?start_date=${getStr(d2Start)}&end_date=${getStr(d2End)}&status=ALL`, { headers }),
            fetch(`https://amigobot-api.amigoapp.com.br/attendances?start_date=${getStr(d3Start)}&end_date=${getStr(d3End)}&status=ALL`, { headers })
        ];

        const responses = await Promise.all(promises);
        let allAttendances = [];
        for (let r of responses) {
            if (r.ok) {
                const j = await r.json();
                if (j.data) allAttendances = allAttendances.concat(j.data);
            }
        }

        // Processar Pacientes
        const patientsMap = new Map();
        const currentMonth = today.getMonth() + 1;
        
        allAttendances.forEach(att => {
            if (!att.patient || !att.patient.id) return;
            const pid = att.patient.id;
            
            if (!patientsMap.has(pid)) {
                patientsMap.set(pid, {
                    id: pid,
                    name: semMarcaNati(att.patient.name),
                    phone: att.patient.contact_cellphone || '',
                    attendances: []
                });
            }
            patientsMap.get(pid).attendances.push(att);
        });

        const result = {
            pos_venda: [],
            faltantes: [],
            sumidos: []
        };
        
        // ===============================================
        // BUSCAR MENSAGENS ENVIADAS DO CLOUDFLARE D1
        // ===============================================
        let contactedMap = {};
        try {
            // Busca mensagens dos ultimos 30 dias
            const rows = await queryD1('SELECT paciente_id, tipo FROM mensagens_enviadas WHERE data_envio > datetime("now", "-30 days")');
            rows.forEach(r => {
                if (!contactedMap[r.paciente_id]) contactedMap[r.paciente_id] = {};
                contactedMap[r.paciente_id][r.tipo] = true;
            });
        } catch(e) {
            console.error("D1: Não foi possível carregar o histórico de mensagens", e.message);
        }

        const nowMs = today.getTime();

        Array.from(patientsMap.values()).forEach(p => {
            // Ordenar atendimentos do mais recente para o mais antigo
            p.attendances.sort((a, b) => new Date(b.start_date) - new Date(a.start_date));
            
            let hasFuture = false;
            let lastPastAtt = null;
            let lastMissedOrCanceled = null;
            
            p.attendances.forEach(att => {
                const attDate = new Date(att.start_date);
                if (attDate > today) {
                    hasFuture = true;
                } else {
                    if (att.status === 'canceled' || att.status === 'missed') {
                        if (!lastMissedOrCanceled || attDate > new Date(lastMissedOrCanceled.start_date)) {
                            lastMissedOrCanceled = att;
                        }
                    } else if (att.status === 'done' || att.status === 'arrived') {
                        if (!lastPastAtt || attDate > new Date(lastPastAtt.start_date)) {
                            lastPastAtt = att;
                        }
                    }
                }
            });

            // 1. Faltantes (Cancelados ou Missed nos últimos 15 dias)
            if (lastMissedOrCanceled) {
                const diffMissed = (nowMs - new Date(lastMissedOrCanceled.start_date).getTime()) / (1000 * 60 * 60 * 24);
                if (diffMissed <= 15) {
                    result.faltantes.push({
                        patient: p,
                        last_attendance: lastMissedOrCanceled,
                        contacted: !!(contactedMap[String(p.id)] && contactedMap[String(p.id)]['faltantes'])
                    });
                }
            }

            if (!lastPastAtt) return; // Se não tem histórico passado de sucesso, ignora pro resto

            const diffDays = (nowMs - new Date(lastPastAtt.start_date).getTime()) / (1000 * 60 * 60 * 24);

            // 2. Pós Venda (Últimos 7 a 15 dias)
            if (diffDays >= 7 && diffDays <= 15) {
                result.pos_venda.push({
                    patient: p,
                    last_attendance: lastPastAtt,
                    contacted: !!(contactedMap[String(p.id)] && contactedMap[String(p.id)]['pos_venda'])
                });
            }

            // 3. Sumidos (45 a 120 dias atrás) E não tem agendamento futuro
            if (!hasFuture && diffDays >= 45 && diffDays <= 120) {
                result.sumidos.push({
                    patient: p,
                    last_attendance: lastPastAtt,
                    days_absent: Math.floor(diffDays),
                    contacted: !!(contactedMap[String(p.id)] && contactedMap[String(p.id)]['sumidos'])
                });
            }
        });

        // Removemos o limitador antigo de 50 itens para enviar todos os pacientes encontrados

        // 4. Por Procedimento — segmenta por procedimento REALMENTE feito (done/arrived,
        // não só agendado), reaproveitando os mesmos atendimentos já buscados acima
        // (sem chamada extra à API). Só cobre a mesma janela de ~120 dias das outras
        // categorias — não é o histórico completo do paciente.
        const porProcedimento = {};
        Array.from(patientsMap.values()).forEach(p => {
            const maisRecentePorNome = new Map(); // nome do procedimento -> atendimento mais recente
            p.attendances.forEach(att => {
                if (att.status !== 'done' && att.status !== 'arrived') return;
                const nome = att.agenda_event && att.agenda_event.name;
                if (!nome) return;
                const atual = maisRecentePorNome.get(nome);
                if (!atual || new Date(att.start_date) > new Date(atual.start_date)) {
                    maisRecentePorNome.set(nome, att);
                }
            });
            maisRecentePorNome.forEach((att, nome) => {
                if (!porProcedimento[nome]) porProcedimento[nome] = [];
                porProcedimento[nome].push({
                    patient: p,
                    last_attendance: att,
                    contacted: !!(contactedMap[String(p.id)] && contactedMap[String(p.id)]['procedimento'])
                });
            });
        });
        result.por_procedimento = porProcedimento;
        result.procedimentos_lista = Object.keys(porProcedimento).sort((a, b) => porProcedimento[b].length - porProcedimento[a].length);

        res.status(200).json(result);
    } catch (error) {
        console.error("Erro Relacionamento:", error);
        console.error(error);
        res.status(500).json({ error: 'Erro interno' });
    }
});

// --- ROTAS DE ANIVERSARIANTES ---
app.get('/api/aniversariantes', async (req, res) => {
    try {
        // "Hoje" no fuso da clínica — a Vercel roda em UTC e, depois das 21h de
        // Brasília, já estaria no dia seguinte.
        const [, mm, dd] = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).split('-');
        const dateStr = `${mm}-${dd}`;

        const amigoToken = process.env.AMIGO_API_TOKEN;
        if (!amigoToken) throw new Error("AMIGO_API_TOKEN não configurado no .env");

        const response = await fetch(`https://amigobot-api.amigoapp.com.br/patients/birthday?date=${dateStr}`, {
            headers: {
                'Authorization': `Bearer ${amigoToken}`
            }
        });

        if (!response.ok) {
            throw new Error(`Erro na API do Amigo App: ${response.statusText}`);
        }

        const data = await response.json();

        let found = [];
        if (data && data.data && Array.isArray(data.data)) {
            // Transformar os dados para o padrão que o front-end espera
            found = data.data.map(p => {
                return {
                    name: semMarcaNati(p.name),
                    phone: p.contact_cellphone ? (p.contact_cellphone_dial_code || '55') + p.contact_cellphone : '',
                    age: p.age,
                    isToday: true // Como filtramos para hoje, todos são hoje
                };
            });
        }

        // A API do Amigo não devolve um ID estável pro aniversariante (diferente de
        // /api/relacionamento, que tem patient.id) — usamos o telefone como chave de
        // "já contactado" em mensagens_enviadas, já que é o único identificador comum
        // entre esse bloco (API ao vivo) e o bloco do mês (planilha).
        try {
            const rows = await queryD1("SELECT paciente_id FROM mensagens_enviadas WHERE tipo = 'aniversariante' AND data_envio > datetime('now', '-30 days')");
            const contactedPhones = new Set(rows.map(r => r.paciente_id));
            found = found.map(p => ({ ...p, contacted: contactedPhones.has(p.phone) }));
        } catch (e) {
            console.error("D1: Não foi possível carregar histórico de aniversariantes contactados", e.message);
        }

        res.status(200).json({ aniversariantes: found });
    } catch (error) {
        console.error("Erro Aniversariantes API:", error);
        res.status(500).json({ error: 'Erro ao buscar aniversariantes na API' });
    }
});

// Leitura da Planilha para o mês todo — vem do D1, não mais de um CSV em disco
app.get('/api/aniversariantes/month', async (req, res) => {
    try {
        const rows = await queryD1('SELECT nome, data_nasc, celular FROM aniversariantes');

        const [, mesSP, diaSP] = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).split('-');
        const currentMonth = Number(mesSP);
        const currentDay = Number(diaSP);
        let found = [];

        for (const row of rows) {
            const nome = (row.nome || '').trim();
            const dataNascStr = (row.data_nasc || '').trim();
            const celular = row.celular || '';

            if (!nome || !dataNascStr) continue;

            const dateParts = dataNascStr.split('/');
            if (dateParts.length === 3) {
                const bDay = parseInt(dateParts[0], 10);
                const bMonth = parseInt(dateParts[1], 10);

                if (bMonth === currentMonth) {
                    found.push({
                        name: nome,
                        phone: celular,
                        birthDate: dataNascStr,
                        day: bDay,
                        isToday: (bDay === currentDay)
                    });
                }
            }
        }

        found.sort((a, b) => a.day - b.day);

        // Mesma chave por telefone usada em /api/aniversariantes (API ao vivo) — sem ID
        // estável comum entre os dois blocos, o telefone é o que garante que marcar como
        // contactado num bloco reflita no outro pro mesmo aniversariante.
        try {
            const contactedRows = await queryD1("SELECT paciente_id FROM mensagens_enviadas WHERE tipo = 'aniversariante' AND data_envio > datetime('now', '-30 days')");
            const contactedPhones = new Set(contactedRows.map(r => r.paciente_id));
            found = found.map(p => ({ ...p, contacted: contactedPhones.has(p.phone) }));
        } catch (e) {
            console.error("D1: Não foi possível carregar histórico de aniversariantes contactados", e.message);
        }

        res.status(200).json({ aniversariantes: found });
    } catch (error) {
        console.error("Erro Aniversariantes Mês:", error);
        res.status(500).json({ error: 'Erro ao processar dados de aniversariantes' });
    }
});

// Upload via memória: a planilha é parseada e gravada direto no D1, nunca no disco.
// Só nome, data de nascimento e celular são guardados — CPF, e-mail e dados
// financeiros da planilha são descartados por não serem usados por essa funcionalidade.
const upload = multer({ storage: multer.memoryStorage() });

app.post('/api/aniversariantes/upload', upload.single('csvFile'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'Nenhum arquivo enviado.' });
        }

        const csvText = req.file.buffer.toString('latin1');
        const lines = csvText.split('\n');
        const parsed = [];

        for (let i = 1; i < lines.length; i++) {
            const row = lines[i].split(';');
            if (row.length < 8) continue;

            const idAmigo = row[0]?.trim();
            const nome = row[1]?.trim();
            const dataNasc = row[3]?.trim();
            const celular = row[7]?.trim() || '';

            if (!idAmigo || !nome || !dataNasc) continue;
            parsed.push([idAmigo, nome, dataNasc, celular]);
        }

        await queryD1('DELETE FROM aniversariantes');

        const CHUNK_SIZE = 20; // D1 rejeita lotes maiores por limite de variáveis por query
        for (let i = 0; i < parsed.length; i += CHUNK_SIZE) {
            const chunk = parsed.slice(i, i + CHUNK_SIZE);
            const placeholders = chunk.map(() => '(?, ?, ?, ?)').join(', ');
            const params = chunk.flat();
            await queryD1(`INSERT INTO aniversariantes (id_amigo, nome, data_nasc, celular) VALUES ${placeholders}`, params);
        }

        res.status(200).json({ success: true, message: `Planilha atualizada com sucesso! ${parsed.length} pacientes importados.` });
    } catch (error) {
        console.error("Erro no upload:", error);
        res.status(500).json({ error: 'Falha ao salvar a planilha.' });
    }
});

// ==== RADAR DE NOTIFICAÇÕES (POLLING) ====
const notifiedAttendances = new Set();
if (!process.env.VERCEL) {
    setInterval(async () => {
        try {
            const AMIGO_API_TOKEN = process.env.AMIGO_API_TOKEN;
            if (!AMIGO_API_TOKEN) return;
            
            const d = new Date().toISOString().split('T')[0];
            const res = await fetch(`https://amigobot-api.amigoapp.com.br/attendances?start_date=${d}&end_date=${d}&status=ALL`, {
                headers: { 'Authorization': `Bearer ${AMIGO_API_TOKEN}` }
            });
            const json = await res.json();
            const attendances = json.data || [];
            
            for (let att of attendances) {
                if (att.status === 'done' && !notifiedAttendances.has(att.id)) {
                    notifiedAttendances.add(att.id);
                    const pName = att.patient?.name || 'Um paciente';
                    const msg = `✅ O atendimento de ${pName} foi finalizado com sucesso!`;
                    
                    await queryD1(
                        'INSERT INTO crm_notifications (id, message, created_at) VALUES (?, ?, ?)',
                        [Date.now().toString() + Math.random(), msg, att.start_date || new Date().toISOString()]
                    );
                    await sendPushToAll('Atendimento finalizado', msg).catch(() => {});
                }
            }
        } catch (e) {
            console.error("Erro no radar de notificações:", e.message);
        }
    }, 5 * 60 * 1000);
}

// ==========================================
// MOTOR DE FLUXO DE ATENDIMENTO (nodes)
// ==========================================
// Um "fluxo" é um grafo de passos percorrido por lead quando chega uma mensagem
// de WhatsApp. Roda ANTES do agente de IA (webhook -> flowDispatchInbound): se um
// fluxo assume a conversa, a IA não responde aquele turno. Esperas e timeouts são
// resolvidos pelo endpoint /api/flows/tick (agendado via Vercel Cron).

const FLOW_MAX_STEPS = 40;

// "Lead WhatsApp"/"Contato" não são nomes de gente — são o texto que o
// próprio sistema grava quando o WhatsApp não manda o nome de perfil do
// contato. Sem esse filtro, {{nome}} em follow-up/fluxo virava literalmente
// "Oi Lead WhatsApp, ...". Sempre primeiro nome só — fica mais natural.
const LEAD_NOME_PLACEHOLDER_RE = /^(lead\s*whatsapp|contato|lead|desconhecido)$/i;
function safeLeadFirstName(nome) {
    const n = String(nome || '').trim();
    if (!n || LEAD_NOME_PLACEHOLDER_RE.test(n)) return '';
    const primeiro = n.split(/\s+/)[0];
    // Só inicial ("A J E", "J.") não é nome: o follow-up saía "Oi A, você chegou...".
    // Sem nome a frase fica natural ("Oi, você chegou...").
    return primeiro.replace(/[^\p{L}]/gu, '').length >= 2 ? primeiro : '';
}

function flowInterpolate(text, ctx) {
    const raw = String(text == null ? '' : text).replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k) => {
        const v = (k === 'nome') ? safeLeadFirstName(ctx[k]) : ctx[k];
        return (v === undefined || v === null) ? '' : String(v);
    });
    // Sem nome, {{nome}} vira '' e sobra pontuação órfã ("Oi , você chegou",
    // "{{nome}}, ainda..." -> ", ainda..."). Limpa e recapitaliza o início.
    return raw
        .replace(/\s+,/g, ',')
        .replace(/,\s*,/g, ',')
        .replace(/\s{2,}/g, ' ')
        .replace(/^[,!]\s*/, '')
        .replace(/^([a-zà-ÿ])/i, (m) => m.toUpperCase())
        .trim();
}

function flowDbTime(msFromNow = 0) {
    return new Date(Date.now() + msFromNow).toISOString().slice(0, 19).replace('T', ' ');
}

// Executa UM node. Retorna a instrução de transição:
//   { go: 'n3' }                            -> vai pro node n3
//   { wait: true, timeoutMin, timeoutGo }   -> pausa aguardando resposta do lead
//   { sleep: minutos }                      -> pausa por tempo
//   { end: true, handoffToAi }              -> encerra a run
async function flowExecNode(node, run, ctx, opts) {
    const cfg = node.config || {};
    const sim = !!opts.simulate;
    const logAcao = (extra) => { if (opts.log) opts.log.push(Object.assign({ node: node.id, tipo: node.type }, extra || {})); };

    switch (node.type) {
        case 'enviar_texto': {
            const texto = flowInterpolate(cfg.texto, ctx);
            logAcao({ texto });
            if (!sim && texto.trim()) await sendWhatsappTextInternal(run.phone, texto, 'fluxo');
            return { go: node.next || null };
        }
        case 'enviar_audio': {
            logAcao({ voice_id: cfg.voice_id || null });
            if (!sim && cfg.voice_id) {
                try {
                    const rows = await queryD1('SELECT nome, audio_base64 FROM crm_voice_library WHERE id = ?', [cfg.voice_id]);
                    if (rows && rows[0] && rows[0].audio_base64) {
                        await sendWhatsappAudioInternal(run.phone, Buffer.from(rows[0].audio_base64, 'base64'), (rows[0].nome || 'audio') + '.ogg', 'fluxo');
                    }
                } catch (e) { console.error('Fluxo enviar_audio falhou:', e.message); }
            }
            return { go: node.next || null };
        }
        case 'aguardar_resposta': {
            logAcao({ timeout_min: cfg.timeout_min || null });
            return { wait: true, timeoutMin: Number(cfg.timeout_min) || null, timeoutGo: node.on_timeout || null };
        }
        case 'delay': {
            const mins = Math.max(1, Number(cfg.minutos) || 1);
            logAcao({ minutos: mins });
            return { sleep: mins };
        }
        case 'condicao': {
            const resp = String(ctx.ultima_resposta || '');
            const alvo = String(cfg.valor || '');
            const modo = cfg.modo || 'contem';
            let hit = false;
            if (modo === 'igual') hit = resp.trim().toLowerCase() === alvo.trim().toLowerCase();
            else if (modo === 'comeca_com') hit = resp.trim().toLowerCase().startsWith(alvo.trim().toLowerCase());
            else if (modo === 'regex') { try { hit = new RegExp(alvo, 'i').test(resp); } catch (e) { hit = false; } }
            else hit = resp.toLowerCase().includes(alvo.toLowerCase());
            logAcao({ modo, valor: alvo, resultado: hit });
            return { go: (hit ? node.on_true : node.on_false) || null };
        }
        case 'mover_coluna': {
            logAcao({ coluna: cfg.coluna });
            if (!sim && cfg.coluna) await queryD1('UPDATE leads SET column_id = ? WHERE id = ?', [cfg.coluna, run.lead_id]);
            return { go: node.next || null };
        }
        case 'adicionar_tag': {
            logAcao({ tag: cfg.tag });
            if (!sim && cfg.tag) {
                const rows = await queryD1('SELECT tags FROM leads WHERE id = ?', [run.lead_id]);
                const atual = (rows && rows[0] && rows[0].tags) ? String(rows[0].tags).split(',').map(s => s.trim()).filter(Boolean) : [];
                if (!atual.includes(cfg.tag)) {
                    atual.push(cfg.tag);
                    await queryD1('UPDATE leads SET tags = ? WHERE id = ?', [atual.join(','), run.lead_id]);
                }
            }
            return { go: node.next || null };
        }
        case 'definir_ia': {
            const on = cfg.ligada ? 1 : 0;
            logAcao({ ia_ligada: on });
            if (!sim) await queryD1('UPDATE leads SET ai_enabled = ? WHERE id = ?', [on, run.lead_id]);
            return { go: node.next || null };
        }
        case 'entregar_ia': {
            logAcao({});
            if (!sim) await queryD1('UPDATE leads SET ai_enabled = 1 WHERE id = ?', [run.lead_id]);
            return { end: true, handoffToAi: true };
        }
        case 'handoff': {
            const motivo = flowInterpolate(cfg.motivo, ctx) || 'Lead pronto para atendimento humano';
            logAcao({ motivo });
            if (!sim) {
                await queryD1('UPDATE leads SET ai_enabled = 0 WHERE id = ?', [run.lead_id]);
                const handoffMsg = `🤝 Fluxo de atendimento: ${motivo} — ${ctx.nome || run.phone}`;
                try {
                    await queryD1('INSERT INTO crm_notifications (id, message, created_at) VALUES (?, ?, CURRENT_TIMESTAMP)',
                        [`flow-${run.id}-${Date.now()}`, handoffMsg]);
                    await sendPushToAll('Fluxo pediu atendimento humano', handoffMsg, { phone: run.phone }).catch(() => {});
                } catch (e) {}
            }
            return { end: true };
        }
        case 'fim':
        default: {
            logAcao({});
            return { end: true };
        }
    }
}

// Percorre a run a partir de _startNodeId (ou current_node_id) até parar/pausar.
async function flowRun(run, graph, ctx, opts = {}) {
    const nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
    let nodeId = run._startNodeId != null ? run._startNodeId : run.current_node_id;
    let steps = Number(run.steps_done) || 0;
    const persist = !opts.simulate;

    while (nodeId && steps < FLOW_MAX_STEPS) {
        const node = nodes.find(n => n.id === nodeId);
        if (!node) { nodeId = null; break; }

        const r = await flowExecNode(node, run, ctx, opts);
        steps++;
        run._lastNode = node.id;

        if (r.sleep) {
            if (opts.simulate) { nodeId = node.next || null; continue; }
            await queryD1(
                'UPDATE crm_flow_runs SET status = ?, current_node_id = ?, context_json = ?, steps_done = ?, next_wake_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                ['sleeping', node.id, JSON.stringify(ctx), steps, flowDbTime(r.sleep * 60000), run.id]);
            return { status: 'sleeping' };
        }
        if (r.wait) {
            if (persist) {
                await queryD1(
                    'UPDATE crm_flow_runs SET status = ?, current_node_id = ?, context_json = ?, steps_done = ?, next_wake_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                    ['waiting_reply', node.id, JSON.stringify(ctx), steps, r.timeoutMin ? flowDbTime(r.timeoutMin * 60000) : null, run.id]);
            }
            return { status: 'waiting_reply' };
        }
        if (r.end) {
            if (persist) {
                await queryD1(
                    'UPDATE crm_flow_runs SET status = ?, current_node_id = ?, context_json = ?, steps_done = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                    ['done', node.id, JSON.stringify(ctx), steps, run.id]);
            }
            return { status: 'done', handoffToAi: !!r.handoffToAi };
        }
        nodeId = r.go || null;
    }

    if (persist) {
        await queryD1('UPDATE crm_flow_runs SET status = ?, steps_done = ?, context_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            ['done', steps, JSON.stringify(ctx), run.id]);
    }
    if (opts.log && steps >= FLOW_MAX_STEPS) opts.log.push({ aviso: 'limite de passos atingido — fluxo encerrado' });
    return { status: 'done' };
}

async function flowFindTrigger(lead, phone, msgBody) {
    const rows = await queryD1("SELECT * FROM crm_flows WHERE ativo = 1 ORDER BY prioridade DESC, updated_at DESC");
    if (!rows || !rows.length) return null;
    const variants = phoneVariants(phone);
    const ph = variants.map(() => '?').join(', ');
    let inboundCount = null;

    for (const f of rows) {
        let g;
        try { g = JSON.parse(f.graph_json || '{}'); } catch (e) { continue; }
        if (!Array.isArray(g.nodes) || !g.nodes.length) continue;
        const t = g.trigger || {};
        const cfg = t.config || {};

        if (t.type === 'primeira_mensagem') {
            if (inboundCount == null) {
                const c = await queryD1(`SELECT COUNT(*) AS c FROM wa_messages WHERE direction = 'in' AND phone IN (${ph})`, variants);
                inboundCount = (c && c[0]) ? Number(c[0].c) : 0;
            }
            if (inboundCount <= 1) return { flow: f, graph: g };
        } else if (t.type === 'entrou_coluna') {
            if (lead.column_id === cfg.coluna) return { flow: f, graph: g };
        } else if (t.type === 'palavra_chave') {
            const kws = String(cfg.palavras || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
            if (kws.length && kws.some(k => String(msgBody || '').toLowerCase().includes(k))) return { flow: f, graph: g };
        }
    }
    return null;
}

// Chamado pelo webhook. Retorna true se um fluxo assumiu a mensagem (a IA não responde).
async function flowDispatchInbound(leadId, phone, msgBody) {
    const variants = phoneVariants(phone);
    const ph = variants.map(() => '?').join(', ');

    const leadRows = await queryD1('SELECT * FROM leads WHERE id = ?', [leadId]);
    const lead = leadRows && leadRows[0];
    if (!lead) return false;

    // 1) Existe run aguardando resposta pra esse número?
    const activeRows = await queryD1(
        `SELECT * FROM crm_flow_runs WHERE status = 'waiting_reply' AND phone IN (${ph}) ORDER BY updated_at DESC LIMIT 1`, variants);
    if (activeRows && activeRows[0]) {
        const run = activeRows[0];
        const fr = await queryD1('SELECT * FROM crm_flows WHERE id = ?', [run.flow_id]);
        if (!fr || !fr[0]) { await queryD1("UPDATE crm_flow_runs SET status = 'failed' WHERE id = ?", [run.id]); return false; }
        let graph; try { graph = JSON.parse(fr[0].graph_json || '{}'); } catch (e) { return false; }
        let ctx = {}; try { ctx = JSON.parse(run.context_json || '{}'); } catch (e) {}
        ctx.ultima_resposta = msgBody;
        ctx.nome = lead.nome || '';
        ctx.telefone = lead.telefone || '';
        const waitNode = (graph.nodes || []).find(n => n.id === run.current_node_id);
        run._startNodeId = waitNode ? (waitNode.next || null) : null;
        run.lead_id = leadId;
        run.phone = lead.telefone || phone;
        await queryD1("UPDATE crm_flow_runs SET status = 'running' WHERE id = ?", [run.id]);
        const res = await flowRun(run, graph, ctx, {});
        return !res.handoffToAi;
    }

    // 2) Algum gatilho casa? (e esse fluxo ainda não rodou pra esse lead)
    const trig = await flowFindTrigger(lead, phone, msgBody);
    if (!trig) return false;
    const prior = await queryD1("SELECT id FROM crm_flow_runs WHERE flow_id = ? AND lead_id = ? AND status != 'failed' LIMIT 1", [trig.flow.id, leadId]);
    if (prior && prior[0]) return false;

    const startNode = trig.graph.nodes.find(n => n.id === trig.graph.start) || trig.graph.nodes[0];
    if (!startNode) return false;
    const runId = 'fr-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    const ctx = { nome: lead.nome || '', telefone: lead.telefone || '', ultima_resposta: msgBody, gatilho_msg: msgBody };
    await queryD1(
        'INSERT INTO crm_flow_runs (id, flow_id, flow_version, lead_id, phone, status, current_node_id, context_json, steps_done) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)',
        [runId, trig.flow.id, trig.flow.version || 1, leadId, lead.telefone || phone, 'running', startNode.id, JSON.stringify(ctx)]);
    const run = { id: runId, flow_id: trig.flow.id, lead_id: leadId, phone: lead.telefone || phone, current_node_id: startNode.id, steps_done: 0, _startNodeId: startNode.id };
    const res = await flowRun(run, trig.graph, ctx, {});
    return !res.handoffToAi;
}

function flowRequireAdmin(req, res) {
    if (!req.user || req.user.role !== 'admin') { res.status(403).json({ error: 'Apenas administradores editam fluxos.' }); return false; }
    return true;
}

app.get('/api/flows', async (req, res) => {
    try {
        const rows = await queryD1('SELECT id, nome, ativo, prioridade, version, updated_at FROM crm_flows ORDER BY updated_at DESC');
        res.json({ flows: rows || [] });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro interno.' }); }
});

app.get('/api/flows/:id', async (req, res) => {
    try {
        const rows = await queryD1('SELECT * FROM crm_flows WHERE id = ?', [req.params.id]);
        if (!rows || !rows[0]) return res.status(404).json({ error: 'Fluxo não encontrado.' });
        res.json({ flow: rows[0] });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro interno.' }); }
});

app.post('/api/flows', async (req, res) => {
    if (!flowRequireAdmin(req, res)) return;
    try {
        const id = 'flow-' + Date.now().toString(36);
        const nome = (String(req.body.nome || '').trim().slice(0, 120)) || 'Novo fluxo';
        const graph = JSON.stringify(req.body.graph || { trigger: { type: 'primeira_mensagem', config: {} }, nodes: [] });
        await queryD1('INSERT INTO crm_flows (id, nome, ativo, prioridade, graph_json, version) VALUES (?, ?, 0, 0, ?, 1)', [id, nome, graph]);
        res.status(201).json({ id });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro interno.' }); }
});

app.put('/api/flows/:id', async (req, res) => {
    if (!flowRequireAdmin(req, res)) return;
    try {
        const rows = await queryD1('SELECT * FROM crm_flows WHERE id = ?', [req.params.id]);
        if (!rows || !rows[0]) return res.status(404).json({ error: 'Fluxo não encontrado.' });
        const cur = rows[0];
        const nome = req.body.nome != null ? String(req.body.nome).trim().slice(0, 120) : cur.nome;
        const ativo = req.body.ativo != null ? (req.body.ativo ? 1 : 0) : cur.ativo;
        const prioridade = req.body.prioridade != null ? (parseInt(req.body.prioridade, 10) || 0) : cur.prioridade;
        let graph_json = cur.graph_json;
        let version = cur.version || 1;
        if (req.body.graph !== undefined) {
            graph_json = JSON.stringify(req.body.graph);
            if (graph_json !== cur.graph_json) version += 1;
        }
        await queryD1('UPDATE crm_flows SET nome = ?, ativo = ?, prioridade = ?, graph_json = ?, version = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            [nome, ativo, prioridade, graph_json, version, req.params.id]);
        res.json({ success: true, version });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro interno.' }); }
});

app.delete('/api/flows/:id', async (req, res) => {
    if (!flowRequireAdmin(req, res)) return;
    try {
        await queryD1('DELETE FROM crm_flows WHERE id = ?', [req.params.id]);
        await queryD1("UPDATE crm_flow_runs SET status = 'failed' WHERE flow_id = ? AND status IN ('running','waiting_reply','sleeping')", [req.params.id]);
        res.json({ success: true });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro interno.' }); }
});

app.get('/api/flows/:id/runs', async (req, res) => {
    try {
        const rows = await queryD1(
            "SELECT r.id, r.lead_id, r.phone, r.status, r.current_node_id, r.updated_at, l.nome AS lead_nome FROM crm_flow_runs r LEFT JOIN leads l ON l.id = r.lead_id WHERE r.flow_id = ? ORDER BY r.updated_at DESC LIMIT 30",
            [req.params.id]);
        res.json({ runs: rows || [] });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro interno.' }); }
});

// Simulação: roda o grafo em memória, sem gravar nada nem enviar WhatsApp.
app.post('/api/flows/simulate', async (req, res) => {
    try {
        const graph = req.body.graph;
        const messages = Array.isArray(req.body.messages) ? req.body.messages.map(String) : [];
        if (!graph || !Array.isArray(graph.nodes) || !graph.nodes.length) return res.status(400).json({ error: 'Fluxo sem passos.' });
        const log = [];
        const ctx = { nome: req.body.nome || 'Paciente Teste', telefone: '5561999990000', ultima_resposta: messages[0] || '', gatilho_msg: messages[0] || '' };
        const fakeRun = { id: 'sim', lead_id: 'sim', phone: 'sim', steps_done: 0 };
        let startId = (graph.nodes.find(n => n.id === graph.start) || graph.nodes[0]).id;
        let msgIdx = 0;
        let guard = 0;
        while (startId && guard++ < 80) {
            fakeRun._startNodeId = startId;
            fakeRun.steps_done = 0;
            const r = await flowRun(fakeRun, graph, ctx, { simulate: true, log });
            if (r.status !== 'waiting_reply') break;
            msgIdx++;
            if (msgIdx >= messages.length) { log.push({ info: 'aguardando resposta do paciente (sem mais mensagens de teste)' }); break; }
            ctx.ultima_resposta = messages[msgIdx];
            log.push({ info: `paciente responde: "${messages[msgIdx]}"` });
            const waitNode = graph.nodes.find(n => n.id === fakeRun._lastNode);
            startId = waitNode ? (waitNode.next || null) : null;
        }
        res.json({ log });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro na simulação.' }); }
});

// Tick: resolve esperas/timeouts vencidos. Chamado pelo Vercel Cron (Authorization:
// Bearer CRON_SECRET) ou por um usuário logado ("processar agora" na UI).
// Fora do prefixo /api/flows/:id de propósito, pra não colidir com o route param.
app.all('/api/flow-tick', async (req, res) => {
    const authed = (() => {
        try {
            if (req.cookies && req.cookies.crm_token) { jwt.verify(req.cookies.crm_token, process.env.JWT_SECRET); return true; }
        } catch (e) {}
        const bearer = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
        if (process.env.CRON_SECRET && bearer && bearer === process.env.CRON_SECRET) return true;
        if (process.env.FLOW_TICK_SECRET && req.query.key === process.env.FLOW_TICK_SECRET) return true;
        return false;
    })();
    if (!authed) return res.status(401).json({ error: 'Não autorizado.' });

    try {
        const tickStart = Date.now();
        const now = flowDbTime();

        // Heartbeat: guarda quando o tick rodou. Abrir /api/flow-tick logado mostra
        // "prev_run" = quando foi a última execução — se for ~1 min atrás, o pinger
        // externo está vivo; se for null / horas atrás, o pinger parou.
        let prevRun = null;
        try {
            const pr = await queryD1("SELECT value FROM crm_settings WHERE key = 'flow_tick_last_run'");
            prevRun = pr && pr[0] ? pr[0].value : null;
        } catch (e) {}
        queryD1("INSERT INTO crm_settings (key, value) VALUES ('flow_tick_last_run', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [now]).catch(() => {});
        const prevRunAgoSec = prevRun ? Math.round((Date.now() - (followupParseTs(prevRun)?.getTime() || Date.now())) / 1000) : null;

        const due = await queryD1(
            "SELECT * FROM crm_flow_runs WHERE status IN ('sleeping','waiting_reply') AND next_wake_at IS NOT NULL AND next_wake_at <= ? ORDER BY next_wake_at ASC LIMIT 25", [now]);
        let processed = 0;
        for (const run of (due || [])) {
            const fr = await queryD1('SELECT * FROM crm_flows WHERE id = ?', [run.flow_id]);
            if (!fr || !fr[0]) { await queryD1("UPDATE crm_flow_runs SET status = 'failed' WHERE id = ?", [run.id]); continue; }
            let graph; try { graph = JSON.parse(fr[0].graph_json || '{}'); } catch (e) { continue; }
            let ctx = {}; try { ctx = JSON.parse(run.context_json || '{}'); } catch (e) {}
            const node = (graph.nodes || []).find(n => n.id === run.current_node_id);
            if (!node) { await queryD1("UPDATE crm_flow_runs SET status = 'done' WHERE id = ?", [run.id]); continue; }
            run._startNodeId = run.status === 'sleeping' ? (node.next || null) : (node.on_timeout || null);
            await queryD1("UPDATE crm_flow_runs SET status = 'running' WHERE id = ?", [run.id]);
            await flowRun(run, graph, ctx, {});
            processed++;
        }

        // Respostas da Nati que esperavam a hora certa (ritmo variável / noite).
        let iaAtrasadas = { skipped: 'erro' };
        try { iaAtrasadas = await iaRespostasAtrasadasTick(); } catch (e) { console.error('Erro nas respostas atrasadas da IA:', e); }

        let followup = { opened: 0, processed: 0 };
        try { followup = await followupTick(); } catch (e) { console.error('Erro no follow-up tick:', e); }

        let programadas = { skipped: 'erro' };
        try { programadas = await scheduledMsgsTick(); } catch (e) { console.error('Erro nas mensagens programadas:', e); }

        // Lembrete de consulta — busca a agenda do Amigo só a cada APPT_SYNC_MIN;
        // o envio da fila vencida roda em todo tick.
        let lembretes = { skipped: 'erro' };
        try { lembretes = await apptReminderTick(tickStart); } catch (e) { console.error('Erro no lembrete de consulta:', e); }

        // Detector de oportunidades — tem cadência própria por dentro (só roda a
        // varredura cara a cada opps_config.intervalo_horas), então pode ser
        // chamado em todo tick sem custo.
        let opps = { skipped: 'erro' };
        try { opps = await opportunitiesTick(); } catch (e) { console.error('Erro no detector de oportunidades:', e); }

        // Digest do Agente de IA — mesma lógica de cadência própria (só reprocessa
        // a cada ai_insights_config.intervalo_horas).
        let insights = { skipped: 'erro' };
        try { insights = await aiInsightsTick(); } catch (e) { console.error('Erro no digest do Agente de IA:', e); }

        // Sync do gasto de anúncio (Meta Marketing API) — cadência própria: só
        // busca de verdade a cada MARKETING_SYNC_HORAS.
        let marketing = { skipped: 'erro' };
        try { marketing = await marketingSyncTick(); } catch (e) { console.error('Erro no sync de marketing:', e); }

        // Formulários do Meta Lead Ads viram lead no Kanban — cadência própria (META_LEADS_SYNC_MIN).
        let leadAds = { skipped: 'erro' };
        try { leadAds = await metaLeadsTick(); } catch (e) { console.error('Erro no sync de formulários da Meta:', e); }

        // Automações do Kanban — cadência própria (kanban_rules_config.intervalo_min).
        let kanbanRegras = { skipped: 'erro' };
        try { kanbanRegras = await kanbanRulesTick(); } catch (e) { console.error('Erro nas regras do Kanban:', e); }

        // Funil automático: anda os cards conforme a conversa.
        let funil = { skipped: 'erro' };
        try { funil = await funilAutomaticoTick(); } catch (e) { console.error('Erro no funil automático:', e); }

        // Mantém o cache da lista de conversas do WhatsApp sempre quente — ver
        // waChatsCacheTick() pra entender por que isso existe.
        let waChats = { skipped: 'erro' };
        try { waChats = await waChatsCacheTick(); } catch (e) { console.error('Erro ao renovar cache de conversas:', e); }

        // Briefing do gestor de tráfego — manhã e fim do dia, trava própria por data.
        let gestor = { skipped: 'erro' };
        try { gestor = await gestorBriefingTick(); } catch (e) { console.error('Erro no briefing do gestor:', e); }

        // Lê as conversas que mudaram e atualiza interesse/dúvidas/situação de cada lead.
        let perfis = { skipped: 'erro' };
        try { perfis = await perfilLeadTick(); } catch (e) { console.error('Erro no perfil dos leads:', e); }

        // Resumo da página "Hoje" — uma vez por dia a partir das 7:30 (o cron da Vercel também chama).
        let hoje = { skipped: 'erro' };
        try { hoje = await hojeTick(); } catch (e) { console.error('Erro no resumo do dia:', e); }

        res.json({ processed, iaAtrasadas, followup, programadas, lembretes, opps, insights, marketing, leadAds, kanbanRegras, funil, waChats, gestor, hoje, perfis, prev_run: prevRun, prev_run_ago_sec: prevRunAgoSec, followup_ativo: (await followupGetConfig()).ativo });
    } catch (e) { console.error('Erro no tick de fluxos:', e); res.status(500).json({ error: 'Erro interno.' }); }
});

// ==========================================
// FOLLOW-UP AUTOMÁTICO (Fase 1 — cadência global)
// ==========================================
// Quando um lead para de responder (última mensagem da conversa foi nossa),
// envia lembretes numa cadência configurável e para assim que ele responder.
// Dentro da janela de 24h do WhatsApp vai texto livre; fora dela vai o template
// aprovado escolhido no passo (se houver) — senão o passo é pulado.

const FOLLOWUP_DEFAULT = {
    ativo: false,
    steps: [
        { atraso_min: 180,  texto: 'Oi {{nome}}, você chegou a ver minha última mensagem? Consigo te ajudar por aqui 🙂', template_name: '', so_horario_comercial: true },
        { atraso_min: 1440, texto: '{{nome}}, ainda tem interesse? Se quiser, me diz o melhor horário que eu retomo com você.', template_name: '', so_horario_comercial: true },
        { atraso_min: 4320, texto: 'Vou encerrar seu atendimento por aqui por enquanto, mas é só me chamar quando precisar. Um abraço!', template_name: '', so_horario_comercial: true },
    ],
    aplicar_colunas: [],
    parar_em_colunas: ['col-ganho'],
    quiet_start: '20:00',
    quiet_end: '08:00',
    dias_semana: [1, 2, 3, 4, 5, 6],
    acao_final: 'nada',            // 'nada' | 'mover:col-perdido' | 'tag:sem-resposta'
    aplicar_com_humano: true,
    max_por_tick: 25,
    // Antes de cada envio, cancela o follow-up se o lead tem agendamento futuro
    // no CRM ou se a IA lê no fim da conversa que ela já foi concluída
    // (horário confirmado, despedida, desistência...). Ver followupConversaEncerrada.
    checar_encerramento: true,
    // Lembrete com "A Nati escreve" (step.ia): 'revisao' = vira rascunho no chat
    // pra equipe aprovar; 'automatico' = sai direto. Ver followup-ia.js.
    ia_modo: 'revisao',
};

// Agendamento futuro registrado pelo CRM pra esse lead (agendamentos_financeiro).
// Cobre o caso de o card não ter sido movido pra "Agendado" no Kanban.
async function followupTemAgendamentoFuturo(leadId) {
    try {
        const rows = await queryD1(
            `SELECT data_agendamento FROM agendamentos_financeiro
             WHERE lead_id = ? AND data_agendamento IS NOT NULL AND data_agendamento != ''
               AND substr(replace(data_agendamento, 'T', ' '), 1, 10) >= ?
             LIMIT 1`,
            [String(leadId), new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })]
        );
        return rows && rows[0] ? rows[0].data_agendamento : null;
    } catch (e) { return null; }
}

// A IA lê o fim da conversa e diz se um "ainda tem interesse?" seria fora de
// hora. Falha aberta (devolve null e o follow-up segue): melhor um follow-up a
// mais do que a sequência inteira travada por um erro da API.
async function followupConversaEncerrada(phones) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || !phones.length) return null;
    try {
        const ph = phones.map(() => '?').join(', ');
        const rows = await queryD1(
            `SELECT direction, message FROM wa_messages WHERE phone IN (${ph}) ORDER BY timestamp DESC LIMIT 12`, phones);
        if (!rows || !rows.length) return null;
        const conversa = rows.reverse().map(r => {
            const quem = r.direction === 'in' ? 'PACIENTE' : 'EQUIPE';
            const txt = String(r.message || '').startsWith('[FILE:') ? '[mídia]' : String(r.message || '').replace(/\s+/g, ' ').slice(0, 300);
            return `${quem}: ${txt}`;
        }).join('\n');
        const prompt = `Você analisa o fim de uma conversa de WhatsApp entre uma clínica (EQUIPE) e um paciente (PACIENTE).
A clínica está prestes a mandar uma mensagem automática de follow-up do tipo "você viu minha mensagem? ainda tem interesse?", porque a última mensagem foi da equipe e o paciente não respondeu.
Decida se esse follow-up seria INADEQUADO porque a conversa já foi concluída. Conta como concluída: agendamento confirmado (dia/horário combinado), paciente já atendido ou já é paciente da clínica, paciente disse claramente que NÃO quer, atendimento encerrado com despedida/agradecimento sem nada pendente, ou a clínica disse que vai verificar/retornar depois.
Continua ABERTA: a equipe fez uma pergunta ou proposta e ficou esperando resposta, ou o paciente disse que vai pensar / ver depois / falar com alguém (o follow-up serve justamente pra esse caso).
Responda numa única linha, exatamente "ENCERRADA: <motivo em até 8 palavras>" ou "ABERTA".

CONVERSA:
${conversa}`;
        const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-goog-api-key': apiKey },
            body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }] })
        });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ? j.error.message : 'Gemini');
        const out = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
        const m = out.match(/^ENCERRADA\s*:?\s*(.*)$/im);
        return m ? (m[1].trim() || 'conversa concluída').slice(0, 120) : null;
    } catch (e) {
        console.error('follow-up: checagem de encerramento falhou:', e.message);
        return null;
    }
}

async function followupGetConfig() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'followup_config'");
        if (rows && rows[0] && rows[0].value) return Object.assign({}, FOLLOWUP_DEFAULT, JSON.parse(rows[0].value));
    } catch (e) {}
    return Object.assign({}, FOLLOWUP_DEFAULT);
}

function followupParseTs(ts) {
    if (!ts) return null;
    const s = String(ts).includes('T') ? String(ts) : String(ts).replace(' ', 'T') + 'Z';
    const d = new Date(s);
    return isNaN(d) ? null : d;
}
function followupInBlockedTime(cfg, date) {
    let sp;
    try { sp = new Date(date.toLocaleString('en-US', { timeZone: cfg.timezone || 'America/Sao_Paulo' })); }
    catch (e) { sp = date; }
    const dow = sp.getDay();
    if (Array.isArray(cfg.dias_semana) && cfg.dias_semana.length && !cfg.dias_semana.includes(dow)) return true;
    const toMin = (str) => { const [h, m] = String(str || '').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
    const qs = toMin(cfg.quiet_start), qe = toMin(cfg.quiet_end);
    if (qs === qe) return false;
    const hm = sp.getHours() * 60 + sp.getMinutes();
    return qs < qe ? (hm >= qs && hm < qe) : (hm >= qs || hm < qe);
}
function followupNextAllowed(cfg, fromDate) {
    let d = new Date(fromDate.getTime());
    for (let i = 0; i < 8 * 48; i++) {
        if (!followupInBlockedTime(cfg, d)) return d;
        d = new Date(d.getTime() + 30 * 60000);
    }
    return d;
}
function followupAtSql(date) { return date.toISOString().slice(0, 19).replace('T', ' '); }

// ============================================================================
// MENSAGENS PROGRAMADAS — mensagem que sai sozinha na data/hora marcada. Criada
// pela equipe no chat ou pela IA, quando combina um retorno com o paciente ("te
// chamo no começo do mês"). Na hora do envio: texto livre se o paciente falou nas
// últimas 24h (janela da Meta); senão, o template de reserva. Se o paciente
// retomar a conversa antes, cancela sozinha — mas só se ele voltar 6h+ depois de
// programada: um "obrigada" logo depois do combinado não derruba o retorno.
// ============================================================================
queryD1(`CREATE TABLE IF NOT EXISTS crm_scheduled_msgs (
    id TEXT PRIMARY KEY,
    phone TEXT NOT NULL,
    lead_id TEXT,
    texto TEXT NOT NULL,
    template_name TEXT,
    send_at DATETIME NOT NULL,
    status TEXT NOT NULL DEFAULT 'agendada',
    cancelar_se_responder INTEGER NOT NULL DEFAULT 1,
    origem TEXT NOT NULL DEFAULT 'manual',
    motivo TEXT,
    erro TEXT,
    created_by TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    sent_at DATETIME
)`).catch(() => {});
queryD1('CREATE INDEX IF NOT EXISTS idx_sched_msgs_due ON crm_scheduled_msgs (status, send_at)').catch(() => {});

const SCHED_RETOMADA_MS = 6 * 3600000;
const SCHED_MAX_DIAS = 90;
const SCHED_TEMPLATE_IA_PADRAO = 'continuidade';

function schedFmtBr(date) {
    return date.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

async function schedLeadForPhone(phone) {
    const v = phoneVariants(phone);
    const rows = await queryD1(`SELECT id, nome FROM leads WHERE telefone IN (${v.map(() => '?').join(', ')}) ORDER BY created_at DESC LIMIT 1`, v);
    return (rows && rows[0]) || null;
}

async function schedNotify(message, phone) {
    const id = 'sched-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    try {
        await queryD1('INSERT INTO crm_notifications (id, message, created_at, action_phone) VALUES (?, ?, CURRENT_TIMESTAMP, ?)', [id, message, phone]);
    } catch (e) {
        await queryD1('INSERT INTO crm_notifications (id, message, created_at) VALUES (?, ?, CURRENT_TIMESTAMP)', [id, message]).catch(() => {});
    }
}

function schedValidar({ texto, sendAt }) {
    const t = String(texto || '').trim();
    if (!t) throw new Error('Escreva a mensagem.');
    if (t.length > 4000) throw new Error('Mensagem longa demais (máx. 4000 caracteres).');
    if (!(sendAt instanceof Date) || isNaN(sendAt)) throw new Error('Data/hora inválida.');
    if (sendAt.getTime() < Date.now() + 60000) throw new Error('Escolha um horário no futuro.');
    if (sendAt.getTime() > Date.now() + SCHED_MAX_DIAS * 86400000) throw new Error(`No máximo ${SCHED_MAX_DIAS} dias à frente.`);
    return t;
}

let _schedProcColOk = false;
async function schedProcCol() {
    if (_schedProcColOk) return;
    try { await queryD1('ALTER TABLE crm_scheduled_msgs ADD COLUMN procedimento TEXT'); } catch (e) { /* já existe */ }
    _schedProcColOk = true;
}

async function createScheduledMsg({ phone, texto, templateName, sendAt, cancelarSeResponder = true, origem = 'manual', motivo = null, createdBy = null, procedimento = null }) {
    const t = schedValidar({ texto, sendAt });
    const tel = String(phone || '').replace(/\D/g, '');
    if (!tel) throw new Error('Telefone não informado.');
    const lead = await schedLeadForPhone(tel);
    const id = 'sm_' + crypto.randomBytes(6).toString('hex');
    await queryD1(
        `INSERT INTO crm_scheduled_msgs (id, phone, lead_id, texto, template_name, send_at, cancelar_se_responder, origem, motivo, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, tel, lead ? lead.id : null, t, String(templateName || '').trim() || null, followupAtSql(sendAt), cancelarSeResponder ? 1 : 0, origem, motivo, createdBy]
    );
    const proc = String(procedimento || '').trim().slice(0, 80);
    if (proc) {
        await schedProcCol();
        await queryD1('UPDATE crm_scheduled_msgs SET procedimento = ? WHERE id = ?', [proc, id]).catch(e => console.error('retorno: procedimento não salvo:', e.message));
    }
    if (lead) logLeadEvent(lead.id, 'mensagem_programada', createdBy || origem, `para ${schedFmtBr(sendAt)}${motivo ? ' — ' + motivo : ''}`);
    return { id, send_at: followupAtSql(sendAt) };
}

async function getRetornoTemplateIa() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_ai_retorno_template'");
        if (rows && rows[0] && rows[0].value != null) return rows[0].value;
    } catch (e) {}
    return SCHED_TEMPLATE_IA_PADRAO;
}

// Chamado pela ferramenta agendar_retorno da IA do WhatsApp. Um retorno da IA por
// conversa: se ela combinar de novo (paciente pediu outra data), substitui o anterior.
async function aiAgendarRetorno(phone, args) {
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(args.data || '').trim());
    if (!d) return { agendado: false, motivo: 'data inválida, use AAAA-MM-DD' };
    const h = /^(\d{1,2}):(\d{2})$/.exec(String(args.hora || '').trim()) || [null, '9', '30'];
    // Brasília é UTC-3 o ano todo (sem horário de verão desde 2019).
    const sendAt = new Date(Date.UTC(+d[1], +d[2] - 1, +d[3], +h[1] + 3, +h[2]));
    const v = phoneVariants(phone);
    try {
        schedValidar({ texto: args.mensagem, sendAt });
    } catch (e) {
        return { agendado: false, motivo: e.message };
    }
    await queryD1(
        `UPDATE crm_scheduled_msgs SET status = 'cancelada', erro = 'substituída por novo retorno combinado' WHERE status = 'agendada' AND origem = 'ia' AND phone IN (${v.map(() => '?').join(', ')})`, v);
    await createScheduledMsg({
        phone, texto: args.mensagem, templateName: await getRetornoTemplateIa(), sendAt,
        cancelarSeResponder: true, origem: 'ia', motivo: String(args.motivo || '').slice(0, 300) || null, createdBy: 'ia',
        procedimento: args.procedimento || null
    });
    const lead = await schedLeadForPhone(phone);
    await schedNotify(`🗓️ IA programou retorno para ${(lead && lead.nome) || phone} em ${schedFmtBr(sendAt)}`, phone);
    return { agendado: true, data_hora: schedFmtBr(sendAt) };
}

// Paciente reagiu com 👍 à nossa proposta de retorno (ver ia-retorno.js): programa
// o retorno como se ela tivesse escrito "pode" e confirma a data pra ela.
async function retornoPorReacao(leadId, phone, quotedId) {
    const g = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_ai_enabled'");
    if (g && g[0] && g[0].value !== '1') return;
    const lr = await queryD1('SELECT nome, ai_enabled FROM leads WHERE id = ?', [leadId]);
    const lead = lr && lr[0];
    if (!lead || Number(lead.ai_enabled) !== 1) return;
    const v = phoneVariants(phone);
    const ph = v.map(() => '?').join(', ');
    // Tem que ser a NOSSA última mensagem, e uma proposta de retorno.
    const ult = await queryD1(`SELECT id, message, timestamp FROM wa_messages WHERE phone IN (${ph}) AND direction = 'out' AND substr(message, 1, 12) <> '[Reagiu com:' ORDER BY timestamp DESC, rowid DESC LIMIT 1`, v);
    const prop = ult && ult[0];
    if (!prop || prop.id !== quotedId || !ehPropostaDeRetorno(prop.message)) return;
    // Já respondeu por escrito depois da proposta (a IA cuida) ou já tem retorno: nada.
    const depois = await queryD1(`SELECT 1 FROM wa_messages WHERE phone IN (${ph}) AND direction = 'in' AND timestamp > ? AND substr(message, 1, 12) <> '[Reagiu com:' LIMIT 1`, [...v, prop.timestamp]);
    if (depois && depois.length) return;
    const ja = await queryD1(`SELECT 1 FROM crm_scheduled_msgs WHERE phone IN (${ph}) AND origem = 'ia' AND status = 'agendada' AND created_at >= ? LIMIT 1`, [...v, String(prop.timestamp).replace('T', ' ').slice(0, 19)]);
    if (ja && ja.length) return;

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return;
    const perfil = await queryD1('SELECT interesse FROM lead_perfil_ia WHERE lead_id = ?', [leadId]).catch(() => []);
    const procedimento = (perfil && perfil[0] && perfil[0].interesse) || '';
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${COPILOT_MODEL}:generateContent`, {
        method: 'POST', signal: AbortSignal.timeout(20000),
        headers: { 'Content-Type': 'application/json', 'X-goog-api-key': apiKey },
        body: JSON.stringify({
            systemInstruction: { parts: [{ text: getNowContextForPrompt(await getHorarioAtendimento()) }] },
            contents: [{ role: 'user', parts: [{ text: pedidoDeRetorno({ proposta: prop.message, nome: safeLeadFirstName(lead.nome), procedimento }) }] }],
            generationConfig: { responseMimeType: 'application/json' },
        }),
    });
    const j = await r.json().catch(() => ({}));
    let args = null;
    try { args = JSON.parse((j.candidates?.[0]?.content?.parts || []).map(x => x.text || '').join('')); } catch (e) {}
    if (!args || !args.data || !args.mensagem) { console.warn('retorno por reação: a IA não devolveu a data'); return; }
    const res = await aiAgendarRetorno(phone, args);
    if (!res.agendado) { console.warn('retorno por reação não programado:', res.motivo); return; }
    logLeadEvent(leadId, 'retorno_combinado', 'ia', `paciente concordou com 👍; retorno em ${res.data_hora}`);
    await sendWhatsappTextInternal(phone, mensagemDeConfirmacao(safeLeadFirstName(lead.nome), res.data_hora), 'ia')
        .catch(e => console.error('retorno por reação: confirmação falhou:', e.message));
}

// Roda em todo /api/flow-tick (pinger de 1 em 1 min).
async function scheduledMsgsTick() {
    const due = await queryD1("SELECT * FROM crm_scheduled_msgs WHERE status = 'agendada' AND send_at <= ? ORDER BY send_at ASC LIMIT 20", [flowDbTime()]);
    let enviadas = 0, falhas = 0;
    for (const m of (due || [])) {
        // Trava contra dois ticks pegando a mesma mensagem.
        const lock = await queryD1Meta("UPDATE crm_scheduled_msgs SET status = 'enviando' WHERE id = ? AND status = 'agendada'", [m.id]);
        if (!lock.meta || !lock.meta.changes) continue;
        const v = phoneVariants(m.phone);
        const lastIn = await queryD1(`SELECT timestamp FROM wa_messages WHERE direction = 'in' AND phone IN (${v.map(() => '?').join(', ')}) ORDER BY timestamp DESC LIMIT 1`, v);
        const lastInDate = followupParseTs(lastIn && lastIn[0] && lastIn[0].timestamp);
        // Folga de 30 min: a janela da Meta é de 24h exatas.
        const naJanela = !!lastInDate && (Date.now() - lastInDate.getTime()) < 23.5 * 3600000;
        const lead = m.lead_id ? { id: m.lead_id } : await schedLeadForPhone(m.phone);
        try {
            let via;
            if (naJanela) {
                await sendWhatsappTextInternal(m.phone, m.texto, 'programada');
                via = 'texto';
            } else if (m.template_name) {
                const nomeRow = lead ? await queryD1('SELECT nome FROM leads WHERE id = ?', [lead.id]) : null;
                const nome = String((nomeRow && nomeRow[0] && nomeRow[0].nome) || '').trim();
                const primeiro = nome && nome !== 'Lead WhatsApp' ? nome.split(/\s+/)[0] : 'tudo bem';
                // Template de 2+ variáveis: nome e o procedimento combinado (ver ia-retorno.js).
                const tplMeta = await getWhatsappTemplateMeta(m.template_name);
                const vars = tplMeta.bodyVarCount > 1 ? varsDoTemplateRetorno(tplMeta.bodyVarNames, { nome: primeiro, procedimento: m.procedimento }) : undefined;
                await sendWhatsappTemplateInternal(m.phone, m.template_name, { nome: primeiro, vars, sentBy: 'programada' });
                via = 'template ' + m.template_name;
            } else {
                throw new Error('Fora da janela de 24h do WhatsApp e sem template de reserva.');
            }
            await queryD1("UPDATE crm_scheduled_msgs SET status = 'enviada', sent_at = CURRENT_TIMESTAMP, erro = ? WHERE id = ?", ['enviada como ' + via, m.id]);
            if (lead) logLeadEvent(lead.id, 'mensagem_programada_enviada', 'sistema', 'como ' + via);
            enviadas++;
        } catch (e) {
            await queryD1("UPDATE crm_scheduled_msgs SET status = 'falhou', erro = ? WHERE id = ?", [String(e.message || e).slice(0, 300), m.id]);
            await schedNotify(`⚠️ Mensagem programada não saiu para ${m.phone}: ${String(e.message || e).slice(0, 120)}`, m.phone);
            falhas++;
        }
    }
    return { enviadas, falhas };
}

app.get('/api/scheduled-msgs', async (req, res) => {
    try {
        const tel = String(req.query.phone || '').replace(/\D/g, '');
        if (!tel) return res.status(400).json({ error: 'Telefone não informado.' });
        const v = phoneVariants(tel);
        // Agendadas + as que falharam na última semana (pra equipe ver e refazer).
        const rows = await queryD1(
            `SELECT id, phone, texto, template_name, send_at, status, cancelar_se_responder, origem, motivo, erro, created_by, created_at
             FROM crm_scheduled_msgs
             WHERE phone IN (${v.map(() => '?').join(', ')}) AND (status = 'agendada' OR (status = 'falhou' AND send_at >= ?))
             ORDER BY send_at ASC`, [...v, flowDbTime(-7 * 86400000)]);
        res.json({ mensagens: rows || [] });
    } catch (e) {
        console.error('scheduled-msgs list:', e.message);
        res.status(500).json({ error: 'Erro ao carregar mensagens programadas.' });
    }
});

app.post('/api/scheduled-msgs', async (req, res) => {
    try {
        const r = await createScheduledMsg({
            phone: req.body.phone,
            texto: req.body.texto,
            templateName: req.body.template_name,
            sendAt: new Date(req.body.send_at),
            cancelarSeResponder: req.body.cancelar_se_responder !== false,
            origem: 'manual',
            createdBy: req.user.username
        });
        res.json(r);
    } catch (e) {
        res.status(400).json({ error: e.message || 'Erro ao programar a mensagem.' });
    }
});

app.put('/api/scheduled-msgs/:id', async (req, res) => {
    try {
        const sendAt = new Date(req.body.send_at);
        const texto = schedValidar({ texto: req.body.texto, sendAt });
        const r = await queryD1Meta(
            `UPDATE crm_scheduled_msgs SET texto = ?, send_at = ?, template_name = ?, cancelar_se_responder = ?, status = 'agendada', erro = NULL
             WHERE id = ? AND status IN ('agendada', 'falhou')`,
            [texto, followupAtSql(sendAt), String(req.body.template_name || '').trim() || null, req.body.cancelar_se_responder !== false ? 1 : 0, req.params.id]);
        if (!r.meta || !r.meta.changes) return res.status(409).json({ error: 'Essa mensagem já saiu ou foi cancelada.' });
        res.json({ ok: true });
    } catch (e) {
        res.status(400).json({ error: e.message || 'Erro ao salvar.' });
    }
});

app.delete('/api/scheduled-msgs/:id', async (req, res) => {
    try {
        await queryD1("UPDATE crm_scheduled_msgs SET status = 'cancelada', erro = ? WHERE id = ? AND status IN ('agendada', 'falhou')",
            ['cancelada por ' + req.user.username, req.params.id]);
        res.json({ ok: true });
    } catch (e) {
        console.error('scheduled-msgs delete:', e.message);
        res.status(500).json({ error: 'Erro ao cancelar.' });
    }
});

async function followupApplyFinal(cfg, lead) {
    try {
        if (cfg.acao_final === 'mover:col-perdido') {
            await queryD1("UPDATE leads SET column_id = 'col-perdido', qualificado_em = NULL WHERE id = ?", [lead.id]);
        } else if (cfg.acao_final === 'tag:sem-resposta') {
            const cur = lead.tags ? String(lead.tags).split(',').map(s => s.trim()).filter(Boolean) : [];
            if (!cur.includes('sem-resposta')) {
                cur.push('sem-resposta');
                await queryD1("UPDATE leads SET tags = ? WHERE id = ?", [cur.join(','), lead.id]);
            }
        }
    } catch (e) { console.error('follow-up: ação final falhou:', e.message); }
}

// ============================================================================
// FOLLOW-UP ESCRITO PELA NATI (lembrete com "A Nati escreve"). A IA lê a
// conversa e o perfil do lead e escreve o lembrete só pra ele. Em revisão, o
// texto vira rascunho no chat (crm_followup_rascunhos) e a equipe envia,
// edita ou descarta. Regras do texto e validade do rascunho: followup-ia.js.
// ============================================================================
const FU_IA_MAX_POR_TICK = 3; // cada texto é uma chamada ao Gemini (~5 s)
let fuRascunhosOk = false;
async function fuRascunhosTabela() {
    if (fuRascunhosOk) return;
    await queryD1(`CREATE TABLE IF NOT EXISTS crm_followup_rascunhos (
        id TEXT PRIMARY KEY, run_id TEXT, lead_id TEXT, phone TEXT NOT NULL,
        passo INTEGER, total INTEGER, texto TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pendente',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP, decided_at DATETIME, decided_by TEXT)`);
    await queryD1('CREATE INDEX IF NOT EXISTS idx_fu_rasc_phone ON crm_followup_rascunhos (phone, status)');
    try { await queryD1('ALTER TABLE crm_followup_rascunhos ADD COLUMN midia_id TEXT'); } catch (e) { /* já existe */ }
    fuRascunhosOk = true;
}

// { texto, sem, midiaId }: texto '' = não deu pra usar (cai no texto fixo do lembrete);
// sem = a Nati leu que não cabe follow-up (conversa encerrada, pediu pra parar);
// midiaId = foto de resultado da biblioteca escolhida pra ir junto (só no 1º lembrete).
let _fuIaFalhasOk = false;
async function fuIaFalhasCol() {
    if (_fuIaFalhasOk) return;
    try { await queryD1('ALTER TABLE crm_followup_runs ADD COLUMN ia_falhas INTEGER DEFAULT 0'); } catch (e) { /* já existe */ }
    _fuIaFalhasOk = true;
}

async function followupTextoDaNati(lead, phone, passoIdx, total) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return { texto: '', sem: false, motivo: 'sem GEMINI_API_KEY' };
    const meta = {};
    const history = await getWhatsappAiHistory(phone, 30, meta, 12);
    if (!history.length) return { texto: '', sem: false, motivo: 'sem histórico da conversa' };
    marcarRetomadaNoHistorico(history, retomadaDaConversa(meta.todas));
    let perfil = null;
    try {
        await perfilTabela();
        const pr = await queryD1('SELECT * FROM lead_perfil_ia WHERE lead_id = ?', [lead.id]);
        perfil = (pr && pr[0]) || null;
    } catch (e) { /* sem perfil, a Nati usa só a conversa */ }
    const systemPrompt = (await getWhatsappAiContext()) + getNowContextForPrompt(await getHorarioAtendimento())
        + (await getAdContextForPhone(phone)) + WHATSAPP_AI_FATOS_RULE
        + followupIaRule({ passoIdx, total, nome: safeLeadFirstName(lead.nome) || '', perfil });
    // 1º lembrete = prova social: a Nati pode buscar uma foto de resultado do
    // procedimento na biblioteca (a mesma ferramenta do chat). Uma busca só.
    let comFoto = passoIdx === 0;
    if (comFoto) { try { comFoto = await getWhatsappAiMediaEnabled(); } catch (e) { comFoto = false; } }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    let midiaId = null;
    try {
        const chamar = async (contents, tentativa = 1) => {
            const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${COPILOT_MODEL}:generateContent`, {
                method: 'POST', signal: ctrl.signal,
                headers: { 'Content-Type': 'application/json', 'X-goog-api-key': apiKey },
                body: JSON.stringify({
                    systemInstruction: { parts: [{ text: systemPrompt }] },
                    contents,
                    ...(comFoto ? { tools: [{ functionDeclarations: [MEDIA_TOOL_DECLARATION] }] } : {}),
                }),
            });
            const j = await r.json().catch(() => ({}));
            // Limite de uso ou instabilidade do Gemini: tenta de novo uma vez.
            if (!r.ok && tentativa === 1 && [429, 500, 502, 503, 504].includes(r.status)) {
                await new Promise(res => setTimeout(res, 2500));
                return chamar(contents, 2);
            }
            if (!r.ok) throw new Error('Gemini ' + r.status + ': ' + ((j.error && j.error.message) || 'sem detalhe'));
            const partes = j.candidates?.[0]?.content?.parts || [];
            if (!partes.length) throw new Error('Gemini sem resposta (' + (j.candidates?.[0]?.finishReason || j.promptFeedback?.blockReason || 'vazio') + ')');
            return partes;
        };
        let contents = history.concat([{ role: 'user', parts: [{ text: FOLLOWUP_IA_PEDIDO }] }]);
        let parts = await chamar(contents);
        const fc = parts.find(x => x.functionCall && x.functionCall.name === 'buscar_imagem_resultado');
        if (fc) {
            const a = fc.functionCall.args || {};
            let resp = { encontrada: false };
            try {
                const m = await matchMediaForProcedure(a.procedimento, a.detalhes, await aiSentMediaNames(phone), a.idade);
                if (m && !m.jaEnviada) { midiaId = m.id; resp = { encontrada: true, nome: m.nome }; }
                else if (m && m.jaEnviada) resp = { encontrada: false, aviso: 'Ele já recebeu as fotos desse procedimento: não fale de foto nem de casos, use o resultado em palavras.' };
            } catch (e) { /* segue sem foto */ }
            contents = contents.concat([{ role: 'model', parts }, { role: 'user', parts: [{ functionResponse: { name: 'buscar_imagem_resultado', response: resp } }] }]);
            parts = await chamar(contents);
        }
        const raw = parts.map(x => x.text || '').join('').trim();
        if (raw.toUpperCase().includes(SEM_FOLLOWUP)) return { texto: '', sem: true };
        if (isQualifiedSilenceToken(raw)) return { texto: '', sem: false, motivo: 'a Nati respondeu com o código de silêncio' };
        const texto = limparTextoFollowup(normalizeAiReply(raw));
        if (!texto) return { texto: '', sem: false, motivo: raw ? `texto recusado (${raw.length} caracteres): ${raw.slice(0, 80)}` : 'resposta vazia' };
        return { texto, sem: false, midiaId: texto ? midiaId : null };
    } finally { clearTimeout(timer); }
}

async function followupCriarRascunho(run, lead, passoIdx, total, texto, midiaId = null) {
    await fuRascunhosTabela();
    // Um rascunho por follow-up: o do lembrete anterior, se ninguém aprovou, sai do chat.
    await queryD1("UPDATE crm_followup_rascunhos SET status = 'substituido', decided_at = CURRENT_TIMESTAMP WHERE run_id = ? AND status = 'pendente'", [run.id]);
    const id = 'fr_' + crypto.randomBytes(6).toString('hex');
    const phone = String(lead.telefone || run.phone || '').replace(/\D/g, '');
    await queryD1('INSERT INTO crm_followup_rascunhos (id, run_id, lead_id, phone, passo, total, texto, midia_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [id, run.id, lead.id, phone, passoIdx + 1, total, texto, midiaId || null]);
    logLeadEvent(lead.id, 'follow_up_rascunho', 'sistema', `lembrete ${passoIdx + 1}/${total} escrito pela Nati, aguardando aprovação no chat`);
    await schedNotify(`Follow-up da Nati para ${safeLeadFirstName(lead.nome) || phone} esperando aprovação no chat.`, phone);
    return id;
}

async function followupTick() {
    const cfg = await followupGetConfig();
    let opened = 0, processed = 0;
    const dbg = { ativo: !!cfg.ativo, janela: 0, ja_terminado: 0, fora_das_colunas: 0, humano_desligado: 0, ja_tem_run: 0, ja_concluiu_antes: 0, mesma_ancora: 0, flow_esperando: 0 };
    // 'col-ganho' (lead fechado) e 'col-agendado' (já marcou horário) sempre param; o resto é escolha do admin.
    const termCols = (cfg.parar_em_colunas || []).concat(['col-ganho', 'col-agendado']);

    // ---- Estágio A: abrir execuções novas (só cadência global, só se ativa) ----
    // Consultas em LOTE. Antes: ~4 consultas por lead candidato (até 200 leads =
    // ~800 consultas por tick, quase todas só pra descartar o lead que já tinha
    // run). Agora: filtro barato em memória + 3 consultas por bloco de 15 leads
    // (bloco pequeno pro nº de parâmetros ligados não passar do limite do D1).
    if (cfg.ativo && Array.isArray(cfg.steps) && cfg.steps.length) {
        const firstDelay = cfg.steps[0].atraso_min || 60;
        const cutoffDelay = flowDbTime(-firstDelay * 60000);
        const cutoffOld = flowDbTime(-30 * 86400000);
        // ORDER BY last_msg_at DESC: sem isso o D1 devolvia sempre a mesma fatia
        // (as linhas mais antigas que batem no filtro). Se o total elegível na
        // janela de 30 dias passar de 200, essa mesma fatia antiga — já coberta
        // por 'mesma_ancora' — ocupava o LIMIT em todo tick, e leads novos nunca
        // chegavam a ser avaliados. Ordenar do mais recente pro mais antigo
        // prioriza quem ficou quieto por último (mais relevante agora) e evita
        // travar a fila nos mesmos leads antigos pra sempre.
        const cand = await queryD1(
            `SELECT id, nome, telefone, tags, column_id, ai_enabled, last_msg_at
             FROM leads
             WHERE last_msg_direction = 'out' AND last_msg_at IS NOT NULL
               AND last_msg_at <= ? AND last_msg_at >= ?
               AND (campaign_opt_out IS NULL OR campaign_opt_out = 0)
             ORDER BY last_msg_at DESC
             LIMIT 200`, [cutoffDelay, cutoffOld]);
        dbg.janela = (cand || []).length;

        // Filtros que não precisam de banco — descarta antes de qualquer consulta.
        const elegiveis = (cand || []).filter(lead => {
            if (termCols.includes(lead.column_id)) { dbg.ja_terminado++; return false; }
            // Descoberta, Valor apresentado e Negociando são parte da conversa: seguem a
            // escolha feita pra "Em conversa" (col-contatado) na tela do follow-up.
            const colFu = ['col-descoberta', 'col-orcado', 'col-negociando'].includes(lead.column_id) && !cfg.aplicar_colunas.includes(lead.column_id) ? 'col-contatado' : lead.column_id;
            if (cfg.aplicar_colunas.length && !cfg.aplicar_colunas.includes(colFu)) { dbg.fora_das_colunas++; return false; }
            if (!cfg.aplicar_com_humano && Number(lead.ai_enabled) === 0) { dbg.humano_desligado++; return false; }
            return true;
        });

        const chunk = (arr, n) => { const o = []; for (let i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; };

        for (const bloco of chunk(elegiveis, 15)) {
            const ids = bloco.map(l => l.id);
            const phonesByLead = new Map(bloco.map(l => [l.id, phoneVariants(l.telefone || '')]));
            const allPhones = Array.from(new Set([].concat(...phonesByLead.values())));
            const idPh = ids.map(() => '?').join(', ');
            const phPh = allPhones.map(() => '?').join(', ');

            // 1) runs já existentes desses leads (qualquer status)
            const runsRows = ids.length
                ? await queryD1(`SELECT lead_id, status, anchor_out_ts FROM crm_followup_runs WHERE lead_id IN (${idPh})`, ids)
                : [];
            const openLeads = new Set();
            const jaConcluiuAntes = new Set();
            const anchorsByLead = new Map();
            for (const r of runsRows) {
                const lid = String(r.lead_id);
                if (r.status === 'agendado' || r.status === 'enviando') openLeads.add(lid);
                // Já rodou a sequência inteira uma vez (qualquer anchor, qualquer época)
                // -> nunca mais abre outra pra esse lead, mesmo que ele volte a ficar
                // quieto meses depois. Sem isso, cada novo silêncio do lead reabria a
                // sequência do zero pra sempre — o pedido era limitar a UMA rodada
                // completa por lead, não repetir indefinidamente.
                if (r.status === 'concluido') jaConcluiuAntes.add(lid);
                if (!anchorsByLead.has(lid)) anchorsByLead.set(lid, new Set());
                anchorsByLead.get(lid).add(r.anchor_out_ts);
            }

            // 2) fluxos aguardando resposta nesses telefones
            const flowRows = allPhones.length
                ? await queryD1(`SELECT DISTINCT phone FROM crm_flow_runs WHERE status = 'waiting_reply' AND phone IN (${phPh})`, allPhones)
                : [];
            const flowWaitingPhones = new Set(flowRows.map(r => r.phone));

            // 3) última mensagem recebida por telefone
            const lastInRows = allPhones.length
                ? await queryD1(`SELECT phone, MAX(timestamp) AS ts FROM wa_messages WHERE direction = 'in' AND phone IN (${phPh}) GROUP BY phone`, allPhones)
                : [];
            const lastInByPhone = new Map(lastInRows.map(r => [r.phone, r.ts]));

            for (const lead of bloco) {
                try {
                    const lid = String(lead.id);
                    if (openLeads.has(lid)) { dbg.ja_tem_run++; continue; }
                    if (jaConcluiuAntes.has(lid)) { dbg.ja_concluiu_antes++; continue; }
                    const anchors = anchorsByLead.get(lid);
                    if (anchors && anchors.has(lead.last_msg_at)) { dbg.mesma_ancora++; continue; }

                    const vph = phonesByLead.get(lead.id) || [];
                    if (vph.some(p => flowWaitingPhones.has(p))) { dbg.flow_esperando++; continue; }

                    let lastInTs = null;
                    for (const p of vph) {
                        const ts = lastInByPhone.get(p);
                        if (ts && (!lastInTs || ts > lastInTs)) lastInTs = ts;
                    }

                    const runId = 'fu-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
                    await queryD1(
                        'INSERT INTO crm_followup_runs (id, lead_id, phone, origem, step_idx, status, anchor_out_ts, last_inbound_ts, next_send_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)',
                        [runId, lead.id, lead.telefone || '', 'global', 'agendado', lead.last_msg_at, lastInTs, flowDbTime()]);
                    opened++;
                } catch (e) { console.error('follow-up: abertura falhou:', e.message); }
            }
        }
    }

    // ---- Estágio B: processar execuções agendadas ----
    const lim = Math.min(100, Math.max(1, parseInt(cfg.max_por_tick, 10) || 25));
    const runs = await queryD1(
        `SELECT * FROM crm_followup_runs WHERE status = 'agendado' AND next_send_at IS NOT NULL AND next_send_at <= ? ORDER BY next_send_at ASC LIMIT ${lim}`,
        [flowDbTime()]);

    // Orçamento de tempo: se o lote demorar demais (ex.: cada envio à Meta ~0,3-0,5s
    // + updates), para com folga antes de a função serverless estourar o timeout e
    // ser morta no meio. O que sobrar continua 'agendado' com next_send_at vencido
    // e é pego no próximo tick — sem perder nem duplicar nada.
    const STAGE_B_BUDGET_MS = 35000;
    let iaGeradosNoTick = 0;
    const stageBStart = Date.now();
    let stageBCortado = false;

    for (const run of (runs || [])) {
        if (Date.now() - stageBStart > STAGE_B_BUDGET_MS) { stageBCortado = true; break; }
        try {
            const lr = await queryD1('SELECT * FROM leads WHERE id = ?', [run.lead_id]);
            const lead = lr && lr[0];
            if (!lead) { await queryD1("UPDATE crm_followup_runs SET status = 'parado' WHERE id = ?", [run.id]); continue; }
            const vph = phoneVariants(run.phone || lead.telefone || '');
            const vp = vph.map(() => '?').join(', ');

            // parada: o lead respondeu depois da âncora
            const inAfter = await queryD1(`SELECT timestamp FROM wa_messages WHERE direction = 'in' AND phone IN (${vp}) AND timestamp > ? LIMIT 1`, [...vph, run.anchor_out_ts]);
            if (inAfter && inAfter[0]) { await queryD1("UPDATE crm_followup_runs SET status = 'respondido', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [run.id]); processed++; continue; }
            if (Number(lead.campaign_opt_out) === 1) { await queryD1("UPDATE crm_followup_runs SET status = 'opt_out', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [run.id]); processed++; continue; }
            if (termCols.includes(lead.column_id) || (run.origem === 'global' && !cfg.ativo)) { await queryD1("UPDATE crm_followup_runs SET status = 'parado', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [run.id]); processed++; continue; }

            const steps = Array.isArray(cfg.steps) ? cfg.steps : [];
            if (run.step_idx >= steps.length) {
                await followupApplyFinal(cfg, lead);
                await queryD1("UPDATE crm_followup_runs SET status = 'concluido', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [run.id]);
                processed++; continue;
            }
            const step = steps[run.step_idx];

            if (step.so_horario_comercial && followupInBlockedTime(cfg, new Date())) {
                const nv = followupNextAllowed(cfg, new Date());
                await queryD1("UPDATE crm_followup_runs SET next_send_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", [followupAtSql(nv), run.id]);
                continue;
            }

            // Conversa já resolvida (agendou, se despediu, desistiu) mesmo com o
            // card fora de "Agendado"/"Ganho": cancela em vez de mandar "ainda tem interesse?".
            if (cfg.checar_encerramento !== false) {
                const agendadoPara = await followupTemAgendamentoFuturo(lead.id);
                const motivoFim = agendadoPara
                    ? `agendamento marcado para ${String(agendadoPara).replace('T', ' ').slice(0, 16)}`
                    : await followupConversaEncerrada(vph);
                if (motivoFim) {
                    await queryD1("UPDATE crm_followup_runs SET status = 'encerrado', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [run.id]);
                    logLeadEvent(lead.id, 'follow_up_cancelado', 'sistema', motivoFim);
                    processed++;
                    continue;
                }
            }

            const lastInRow = await queryD1(`SELECT timestamp FROM wa_messages WHERE direction = 'in' AND phone IN (${vp}) ORDER BY timestamp DESC LIMIT 1`, vph);
            const lastInTs = (lastInRow && lastInRow[0] && lastInRow[0].timestamp) || run.last_inbound_ts;
            const lastInDate = followupParseTs(lastInTs);
            const within24 = lastInDate ? (Date.now() - lastInDate.getTime()) < 24 * 3600000 : false;

            const texto = flowInterpolate(step.texto, { nome: lead.nome || '', telefone: lead.telefone || '' });
            const stepTemplate = String(step.template_name || '').trim();

            // "A Nati escreve": só dentro das 24h (fora vai o template). Passou do
            // limite de textos por tick? O run fica vencido e sai no próximo tick.
            let textoIa = '', midiaIa = null, motivoIa = '';
            if (step.ia && within24) {
                if (iaGeradosNoTick >= FU_IA_MAX_POR_TICK) continue;
                iaGeradosNoTick++;
                try {
                    const nati = await followupTextoDaNati(lead, lead.telefone || run.phone, run.step_idx, steps.length);
                    if (nati.sem) {
                        await queryD1("UPDATE crm_followup_runs SET status = 'encerrado', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [run.id]);
                        logLeadEvent(lead.id, 'follow_up_cancelado', 'sistema', 'a Nati leu na conversa que não cabe follow-up');
                        processed++;
                        continue;
                    }
                    textoIa = nati.texto;
                    midiaIa = nati.midiaId || null;
                    if (!textoIa) motivoIa = nati.motivo || 'sem texto';
                } catch (e) { motivoIa = e.name === 'AbortError' ? 'o Gemini demorou mais de 25s' : e.message; }
                // A Nati não escreveu: antes de cair no texto fixo, tenta de novo daqui
                // a 10 min (até 2 vezes), enquanto a janela de 24h tiver folga.
                if (!textoIa) {
                    const falhas = Number(run.ia_falhas) || 0;
                    const folgaJanela = lastInDate && (Date.now() - lastInDate.getTime()) < 22 * 3600000;
                    console.error(`follow-up: a Nati não escreveu (tentativa ${falhas + 1}) para o lead ${lead.id}: ${motivoIa}`);
                    if (falhas < 2 && folgaJanela) {
                        await fuIaFalhasCol();
                        await queryD1('UPDATE crm_followup_runs SET ia_falhas = ?, next_send_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                            [falhas + 1, followupAtSql(new Date(Date.now() + 10 * 60000)), run.id]);
                        continue;
                    }
                }
            }

            // Avança o run ANTES de enviar. Se a função morrer (timeout da Vercel)
            // entre este UPDATE e o envio, o passo é PULADO, nunca reenviado — um
            // follow-up perdido é bem melhor que um follow-up duplicado. O código
            // já ignorava erro de envio e avançava assim mesmo; isto só torna o
            // comportamento consistente também no caso de timeout.
            const nextIdx = run.step_idx + 1;
            const anchor = followupParseTs(run.anchor_out_ts) || new Date();
            const isLast = nextIdx >= steps.length;
            if (isLast) {
                await queryD1("UPDATE crm_followup_runs SET step_idx = ?, attempts = attempts + 1, status = 'concluido', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [nextIdx, run.id]);
            } else {
                const delayMs = (steps[nextIdx].atraso_min || 60) * 60000;
                // max() com Date.now(): se o tick ficou dias sem rodar, a âncora
                // original já é passado e nextAt nasceria vencido — o tick seguinte
                // (minutos depois) acharia esse passo "atrasado" de novo e disparava
                // na hora, estourando a sequência inteira de uma vez no lead. Contar
                // o atraso a partir de agora quando isso acontece mantém o espaçamento
                // real entre passos mesmo depois de um atraso longo do tick.
                const nextAt = new Date(Math.max(anchor.getTime() + delayMs, Date.now() + delayMs));
                await queryD1("UPDATE crm_followup_runs SET step_idx = ?, attempts = attempts + 1, next_send_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", [nextIdx, followupAtSql(nextAt), run.id]);
            }
            // Cada lembrete tem as suas próprias tentativas da Nati.
            if (Number(run.ia_falhas)) await queryD1('UPDATE crm_followup_runs SET ia_falhas = 0 WHERE id = ?', [run.id]).catch(() => {});

            if (textoIa) {
                try {
                    if (cfg.ia_modo === 'automatico') {
                        await sendWhatsappTextInternal(lead.telefone, formatoWhatsapp(textoIa), 'followup');
                        if (midiaIa) {
                            try { await sendWhatsappMediaLibraryInternal(lead.telefone, midiaIa, null, 'followup'); }
                            catch (e) { console.error('follow-up: foto de resultado falhou:', e.message); }
                        }
                        logLeadEvent(lead.id, 'follow_up_automatico', 'sistema', `passo ${run.step_idx + 1}/${steps.length} (escrito pela Nati${midiaIa ? ', com foto de resultado' : ''})`);
                    } else {
                        await followupCriarRascunho(run, lead, run.step_idx, steps.length, textoIa, midiaIa);
                    }
                } catch (e) { console.error('follow-up: texto da Nati falhou:', e.message); }
            } else if (within24 && texto.trim()) {
                try {
                    await sendWhatsappTextInternal(lead.telefone, texto, 'followup');
                    logLeadEvent(lead.id, 'follow_up_automatico', 'sistema', `passo ${run.step_idx + 1}/${steps.length}${motivoIa ? ` (texto fixo: a Nati não escreveu — ${String(motivoIa).slice(0, 160)})` : ''}`);
                }
                catch (e) { console.error('follow-up: envio falhou:', e.message); }
            } else if (stepTemplate) {
                // Fora da janela de 24h (ou passo só com template): texto livre não
                // passa na API oficial — manda o template aprovado. O nome do lead
                // vai como única variável de corpo, se o template tiver uma.
                try {
                    await sendWhatsappTemplateInternal(lead.telefone, stepTemplate, { nome: safeLeadFirstName(lead.nome) || 'Cliente', sentBy: 'followup' });
                    logLeadEvent(lead.id, 'follow_up_automatico', 'sistema', `passo ${run.step_idx + 1}/${steps.length} (template)`);
                }
                catch (e) { console.error('follow-up: template falhou:', e.message); }
            }
            // senão (fora da janela e sem template configurado): passo pulado.

            if (isLast) await followupApplyFinal(cfg, lead);
            processed++;

            // Pequena folga entre envios: não é rate-limit da Meta (o limite é bem
            // maior), é só pra não empilhar o lote inteiro no mesmo instante.
            await new Promise(r => setTimeout(r, 150));
        } catch (e) { console.error('follow-up: run erro:', e.message); }
    }

    if (stageBCortado) console.warn('follow-up: orçamento de tempo do Estágio B esgotado — resto no próximo tick');
    return { opened, processed, debug: dbg, stage_b_cortado: stageBCortado };
}

app.get('/api/followup/config', async (req, res) => {
    try { res.json({ config: await followupGetConfig() }); }
    catch (e) { res.status(500).json({ error: 'Erro interno.' }); }
});

app.put('/api/followup/config', async (req, res) => {
    if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores.' });
    try {
        const b = req.body || {};
        const clean = {
            ativo: !!b.ativo,
            steps: (Array.isArray(b.steps) ? b.steps : []).slice(0, 10).map(s => ({
                atraso_min: Math.max(1, parseInt(s.atraso_min, 10) || 60),
                texto: String(s.texto || '').slice(0, 2000),
                template_name: String(s.template_name || '').trim().slice(0, 120),
                so_horario_comercial: !!s.so_horario_comercial,
                ia: !!s.ia,
            })),
            aplicar_colunas: Array.isArray(b.aplicar_colunas) ? b.aplicar_colunas.map(String) : [],
            parar_em_colunas: Array.isArray(b.parar_em_colunas) ? b.parar_em_colunas.map(String) : ['col-ganho'],
            quiet_start: String(b.quiet_start || '20:00').slice(0, 5),
            quiet_end: String(b.quiet_end || '08:00').slice(0, 5),
            dias_semana: Array.isArray(b.dias_semana) ? b.dias_semana.map(n => parseInt(n, 10)).filter(n => n >= 0 && n <= 6) : [1, 2, 3, 4, 5, 6],
            acao_final: ['nada', 'mover:col-perdido', 'tag:sem-resposta'].includes(b.acao_final) ? b.acao_final : 'nada',
            aplicar_com_humano: b.aplicar_com_humano !== false,
            max_por_tick: Math.min(100, Math.max(1, parseInt(b.max_por_tick, 10) || 25)),
            ia_modo: FOLLOWUP_IA_MODOS.includes(b.ia_modo) ? b.ia_modo : 'revisao',
        };
        await queryD1("INSERT INTO crm_settings (key, value) VALUES ('followup_config', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [JSON.stringify(clean)]);
        res.json({ success: true, config: clean });
    } catch (e) { console.error('Erro ao salvar config de follow-up:', e); res.status(500).json({ error: 'Erro interno.' }); }
});

// Rascunhos de follow-up da Nati desta conversa (modo revisão). Os que perderam
// a validade (paciente respondeu, janela de 24h fechou) saem da lista aqui.
app.get('/api/followup/rascunhos', async (req, res) => {
    try {
        const tel = String(req.query.phone || '').replace(/\D/g, '');
        if (!tel) return res.status(400).json({ error: 'Telefone não informado.' });
        await fuRascunhosTabela();
        const v = phoneVariants(tel);
        const ph = v.map(() => '?').join(', ');
        const rows = await queryD1(`SELECT r.id, r.phone, r.passo, r.total, r.texto, r.created_at, r.midia_id, m.nome AS midia_nome, m.mime AS midia_mime, m.thumb_base64 AS midia_thumb FROM crm_followup_rascunhos r LEFT JOIN crm_media m ON m.id = r.midia_id WHERE r.phone IN (${ph}) AND r.status = 'pendente' ORDER BY r.created_at DESC`, v) || [];
        if (!rows.length) return res.json({ rascunhos: [] });
        const li = await queryD1(`SELECT MAX(timestamp) AS ts FROM wa_messages WHERE direction = 'in' AND phone IN (${ph})`, v);
        const ultimaEntrada = li && li[0] && li[0].ts;
        const validos = [];
        for (const r of rows) {
            if (rascunhoAindaValido({ criadoEm: r.created_at, ultimaEntrada }).ok) validos.push(r);
            else await queryD1("UPDATE crm_followup_rascunhos SET status = 'expirado', decided_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pendente'", [r.id]);
        }
        res.json({ rascunhos: validos });
    } catch (e) {
        console.error('followup rascunhos:', e.message);
        res.status(500).json({ error: 'Erro ao carregar o follow-up da Nati.' });
    }
});

app.post('/api/followup/rascunhos/:id/enviar', async (req, res) => {
    try {
        await fuRascunhosTabela();
        const rr = await queryD1('SELECT * FROM crm_followup_rascunhos WHERE id = ?', [req.params.id]);
        const r = rr && rr[0];
        if (!r) return res.status(404).json({ error: 'Follow-up não encontrado.' });
        if (r.status !== 'pendente') return res.status(409).json({ error: 'Este follow-up já foi enviado ou descartado.' });
        const texto = String((req.body && req.body.texto) || r.texto || '').trim().slice(0, 4000);
        if (!texto) return res.status(400).json({ error: 'A mensagem está vazia.' });
        const v = phoneVariants(r.phone);
        const li = await queryD1(`SELECT MAX(timestamp) AS ts FROM wa_messages WHERE direction = 'in' AND phone IN (${v.map(() => '?').join(', ')})`, v);
        const val = rascunhoAindaValido({ criadoEm: r.created_at, ultimaEntrada: li && li[0] && li[0].ts });
        if (!val.ok) {
            await queryD1("UPDATE crm_followup_rascunhos SET status = 'expirado', decided_at = CURRENT_TIMESTAMP WHERE id = ?", [r.id]);
            return res.status(409).json({ error: val.motivo });
        }
        // Trava contra clique duplo: só um pedido muda 'pendente' -> 'enviado'.
        const quem = (req.user && req.user.username) || 'equipe';
        const claim = await queryD1Meta("UPDATE crm_followup_rascunhos SET status = 'enviado', decided_at = CURRENT_TIMESTAMP, decided_by = ? WHERE id = ? AND status = 'pendente'", [quem, r.id]);
        if (claim && claim.meta && !claim.meta.changes) return res.status(409).json({ error: 'Este follow-up já foi enviado.' });
        try {
            await sendWhatsappTextInternal(r.phone, formatoWhatsapp(texto), 'followup');
        } catch (e) {
            await queryD1("UPDATE crm_followup_rascunhos SET status = 'pendente', decided_at = NULL, decided_by = NULL WHERE id = ?", [r.id]);
            return res.status(502).json({ error: 'O WhatsApp não aceitou a mensagem: ' + e.message });
        }
        // A foto de resultado escolhida pela Nati vai logo depois do texto (a menos que a equipe tire).
        let fotoErro = '';
        if (r.midia_id && !(req.body && req.body.sem_foto)) {
            try { await sendWhatsappMediaLibraryInternal(r.phone, r.midia_id, null, 'followup'); }
            catch (e) { fotoErro = e.message; console.error('follow-up: foto do rascunho falhou:', e.message); }
        }
        if (r.lead_id) logLeadEvent(r.lead_id, 'follow_up_automatico', quem, `lembrete ${r.passo}/${r.total} escrito pela Nati${texto !== r.texto ? ' (editado)' : ''}${r.midia_id && !fotoErro && !(req.body && req.body.sem_foto) ? ', com foto de resultado,' : ''} e aprovado`);
        res.json({ success: true, ...(fotoErro ? { aviso: 'A mensagem foi, mas a foto não: ' + fotoErro } : {}) });
    } catch (e) {
        console.error('followup rascunho enviar:', e.message);
        res.status(500).json({ error: 'Erro ao enviar o follow-up.' });
    }
});

// motivo 'editado': a equipe levou o texto pra caixa de mensagem e manda por lá.
app.post('/api/followup/rascunhos/:id/descartar', async (req, res) => {
    try {
        await fuRascunhosTabela();
        const motivo = req.body && req.body.motivo === 'editado' ? 'editado' : 'descartado';
        await queryD1("UPDATE crm_followup_rascunhos SET status = ?, decided_at = CURRENT_TIMESTAMP, decided_by = ? WHERE id = ? AND status = 'pendente'",
            [motivo, (req.user && req.user.username) || 'equipe', req.params.id]);
        res.json({ success: true });
    } catch (e) {
        console.error('followup rascunho descartar:', e.message);
        res.status(500).json({ error: 'Erro ao descartar o follow-up.' });
    }
});

// ==========================================
// AUTOMAÇÕES DO KANBAN (regras "SE ... ENTÃO mover pra etapa")
// ==========================================
// Rodam sozinhas no flow-tick. Não mudam a lógica do Kanban: fazem o mesmo
// UPDATE de column_id que arrastar o card faria, com o mesmo espelho no
// Financeiro e o mesmo registro no histórico do lead. Config fica em
// crm_settings ('kanban_rules_config'); crm_kanban_rule_runs guarda cada
// movimento — é o log da tela e também a trava: uma regra move o mesmo lead
// uma vez só por âncora (ex.: a última mensagem), então se alguém arrastar o
// card de volta, a regra não fica brigando com a pessoa.
const KANBAN_RULE_CONDICOES = ['sem_resposta', 'lead_respondeu', 'sem_interacao', 'tem_tag'];
// Agendado e Ganho dependem de evento real (consulta marcada, pagamento) e
// disparam CAPI pro Meta — regra automática nunca leva um lead pra lá.
const KANBAN_RULE_DESTINO_BLOQUEADO = new Set(['col-agendado', 'col-ganho']);
const KANBAN_RULES_DEFAULT = { ativo: false, intervalo_min: 10, regras: [] };

let _kanbanRuleRunsReady = false;
async function ensureKanbanRuleRuns() {
    if (_kanbanRuleRunsReady) return;
    await queryD1(`CREATE TABLE IF NOT EXISTS crm_kanban_rule_runs (
        rule_id TEXT NOT NULL,
        lead_id TEXT NOT NULL,
        anchor TEXT NOT NULL,
        de TEXT,
        para TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (rule_id, lead_id, anchor)
    )`);
    await queryD1('CREATE INDEX IF NOT EXISTS idx_kanban_rule_runs_created ON crm_kanban_rule_runs(created_at)').catch(() => {});
    _kanbanRuleRunsReady = true;
}

async function kanbanRulesGetConfig() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'kanban_rules_config'");
        if (rows && rows[0] && rows[0].value) return Object.assign({}, KANBAN_RULES_DEFAULT, JSON.parse(rows[0].value));
    } catch (e) {}
    return Object.assign({}, KANBAN_RULES_DEFAULT);
}

// Leads que batem na condição da regra (ainda sem checar a trava).
async function kanbanRuleCandidates(regra) {
    const where = ["COALESCE(pipeline_id, ?) = ?", "column_id IS NOT ?", "column_id IS NOT 'col-ganho'"];
    const params = [DEFAULT_PIPELINE_ID, regra.pipeline_id, regra.para_etapa];
    if (regra.de_etapa) { where.push('column_id = ?'); params.push(regra.de_etapa); }
    const cutoff = flowDbTime(-(regra.horas || 24) * 3600000);
    let anchorOf;
    if (regra.condicao === 'sem_resposta') {
        where.push("last_msg_direction = 'out'", 'last_msg_at IS NOT NULL', 'last_msg_at <= ?');
        params.push(cutoff);
        anchorOf = l => String(l.last_msg_at);
    } else if (regra.condicao === 'lead_respondeu') {
        // Só respostas depois que a regra foi criada — ligar a regra não sai
        // movendo todo mundo que respondeu meses atrás.
        where.push("last_msg_direction = 'in'", 'last_msg_at IS NOT NULL', 'last_msg_at >= ?');
        params.push(regra.criado_em || flowDbTime());
        anchorOf = l => String(l.last_msg_at);
    } else if (regra.condicao === 'sem_interacao') {
        where.push('COALESCE(last_msg_at, created_at) <= ?');
        params.push(cutoff);
        anchorOf = l => String(l.last_msg_at || l.created_at || '');
    } else if (regra.condicao === 'tem_tag') {
        if (!regra.tag) return [];
        where.push('tags LIKE ?');
        params.push(`%${regra.tag}%`);
        anchorOf = () => `tag:${regra.tag}`;
    } else {
        return [];
    }
    let rows = await queryD1(
        `SELECT id, nome, tags, column_id, pipeline_id, last_msg_at, created_at, parou_em, parou_em_at
         FROM leads WHERE ${where.join(' AND ')}
         ORDER BY last_msg_at DESC LIMIT 200`, params);
    rows = rows || [];
    if (regra.condicao === 'lead_respondeu' && rows.length) {
        // A resposta tem que ser DEPOIS de o lead entrar na etapa atual. Sem isso,
        // outra regra (ou alguém) põe o lead em Follow Up e na rodada seguinte
        // "respondeu no Follow Up" puxa ele de volta por uma mensagem antiga.
        const entrou = new Map();
        for (let i = 0; i < rows.length; i += 40) {
            const bloco = rows.slice(i, i + 40).map(l => l.id);
            const ev = await queryD1(
                `SELECT lead_id, MAX(created_at) AS em FROM crm_lead_events
                 WHERE tipo = 'mudanca_coluna' AND lead_id IN (${bloco.map(() => '?').join(',')}) GROUP BY lead_id`, bloco);
            for (const e of ev || []) entrou.set(String(e.lead_id), String(e.em));
        }
        rows = rows.filter(l => !entrou.has(String(l.id)) || String(l.last_msg_at) > entrou.get(String(l.id)));
    }
    return rows
        .filter(l => regra.condicao !== 'tem_tag'
            || String(l.tags || '').split(',').map(s => s.trim()).includes(regra.tag))
        .map(l => ({ ...l, _anchor: anchorOf(l) }))
        .filter(l => l._anchor);
}

// Roda as regras ativas. simular=true só devolve quem SERIA movido (botão
// "Testar" da tela), sem mexer em nada nem respeitar a cadência.
async function kanbanRulesTick({ force = false, simular = false } = {}) {
    const cfg = await kanbanRulesGetConfig();
    if (!simular && !cfg.ativo) return { skipped: 'desligado' };
    const regras = (cfg.regras || []).filter(r => r.ativo);
    if (!regras.length) return { skipped: 'sem regras ativas' };

    if (!simular && !force) {
        try {
            const r = await queryD1("SELECT value FROM crm_settings WHERE key = 'kanban_rules_last_run'");
            const last = r && r[0] ? followupParseTs(r[0].value) : null;
            if (last && Date.now() - last.getTime() < (cfg.intervalo_min || 10) * 60000) return { skipped: 'dentro da janela' };
        } catch (e) {}
    }
    if (!simular) {
        queryD1("INSERT INTO crm_settings (key, value) VALUES ('kanban_rules_last_run', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [flowDbTime()]).catch(() => {});
    }

    await ensurePipelines();
    await ensureKanbanRuleRuns();
    await ensureFunilColumns();
    const funisRegras = await etapasDosFunis();
    const chunk = (arr, n) => { const o = []; for (let i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; };
    const movidosNesteTick = new Set(); // um lead só anda uma etapa por rodada, mesmo que duas regras batam
    const previa = [];
    let movidos = 0;
    let budget = 50;

    for (const regra of regras) {
        if (budget <= 0) break;
        const cand = (await kanbanRuleCandidates(regra)).filter(l => !movidosNesteTick.has(l.id));
        if (!cand.length) continue;

        const jaFeito = new Set();
        for (const bloco of chunk(cand, 40)) {
            const rows = await queryD1(
                `SELECT lead_id, anchor FROM crm_kanban_rule_runs WHERE rule_id = ? AND lead_id IN (${bloco.map(() => '?').join(',')})`,
                [regra.id, ...bloco.map(l => l.id)]);
            for (const r of rows || []) jaFeito.add(`${r.lead_id}|${r.anchor}`);
        }

        for (const lead of cand) {
            if (budget <= 0) break;
            if (jaFeito.has(`${lead.id}|${lead._anchor}`)) continue;
            const de = lead.column_id || 'col-entrada';
            // Saindo do Follow Up: volta pra etapa onde tinha parado (se esfriou há
            // menos de 30 dias e ela era mais avançada que o destino da regra).
            let para = regra.para_etapa;
            if (de === 'col-perdido' && lead.parou_em) {
                const quando = lead.parou_em_at ? followupParseTs(lead.parou_em_at) : null;
                if (quando && Date.now() - quando.getTime() < 30 * 86400000) {
                    para = destinoAoVoltar(para, lead.parou_em, funisRegras.get(lead.pipeline_id || DEFAULT_PIPELINE_ID));
                }
            }
            if (simular) {
                previa.push({ regra: regra.nome, regra_id: regra.id, lead_id: lead.id, nome: lead.nome, de, para });
                budget--;
                continue;
            }
            // Trava primeiro: dois ticks juntos não movem o mesmo lead duas vezes.
            const claim = await queryD1Meta(
                'INSERT OR IGNORE INTO crm_kanban_rule_runs (rule_id, lead_id, anchor, de, para) VALUES (?, ?, ?, ?, ?)',
                [regra.id, lead.id, lead._anchor, de, para]);
            if (!claim || !claim.meta || !claim.meta.changes) continue;
            const limpaQualif = para === 'col-perdido' ? ', qualificado_em = NULL' : '';
            const upd = await queryD1Meta(
                `UPDATE leads SET column_id = ?${limpaQualif} WHERE id = ? AND column_id IS ?`,
                [para, lead.id, lead.column_id]);
            if (!upd || !upd.meta || !upd.meta.changes) {
                // Alguém mexeu no card nesse meio-tempo — solta a trava pra regra reavaliar depois.
                await queryD1('DELETE FROM crm_kanban_rule_runs WHERE rule_id = ? AND lead_id = ? AND anchor = ?', [regra.id, lead.id, lead._anchor]).catch(() => {});
                continue;
            }
            movidosNesteTick.add(lead.id);
            movidos++;
            budget--;
            logLeadEvent(lead.id, 'mudanca_coluna', 'sistema', JSON.stringify({ de, para, regra: regra.nome }));
            try { await syncLeadPagamento(lead.id, 'kanban-regra'); markLeadPagDirty(lead.id); } catch (e) {}
        }
    }

    if (movidos) broadcastLeadsUpdate('updated');
    return simular ? { simulado: true, previa } : { movidos };
}

function sanitizeKanbanRule(raw, pipelinesById, anterior) {
    if (!raw || typeof raw !== 'object') return null;
    const id = /^kr_[a-z0-9]{4,24}$/.test(raw.id || '') ? raw.id : 'kr_' + Math.random().toString(36).slice(2, 10);
    const pipeline = pipelinesById.get(String(raw.pipeline_id || DEFAULT_PIPELINE_ID));
    if (!pipeline) return null;
    const etapas = new Set(pipeline.stages.map(s => s.id));
    const condicao = KANBAN_RULE_CONDICOES.includes(raw.condicao) ? raw.condicao : null;
    const para = String(raw.para_etapa || '');
    const de = raw.de_etapa ? String(raw.de_etapa) : '';
    if (!condicao || !etapas.has(para) || KANBAN_RULE_DESTINO_BLOQUEADO.has(para)) return null;
    if (de && (!etapas.has(de) || de === para || de === 'col-ganho')) return null;
    const tag = String(raw.tag || '').trim().slice(0, 60);
    if (condicao === 'tem_tag' && !tag) return null;
    return {
        id,
        nome: String(raw.nome || '').trim().slice(0, 80) || 'Regra sem nome',
        ativo: raw.ativo !== false,
        pipeline_id: pipeline.id,
        de_etapa: de,
        condicao,
        horas: Math.min(24 * 180, Math.max(1, parseInt(raw.horas, 10) || 24)),
        tag: condicao === 'tem_tag' ? tag : '',
        para_etapa: para,
        // Mantém a data original numa edição — senão "lead respondeu" voltaria
        // a considerar só respostas a partir de agora toda vez que salvasse.
        criado_em: (anterior && anterior.criado_em) || flowDbTime(),
    };
}

app.get('/api/kanban-rules', async (req, res) => {
    try {
        const cfg = await kanbanRulesGetConfig();
        let log = [];
        try {
            await ensureKanbanRuleRuns();
            log = await queryD1(
                `SELECT r.rule_id, r.lead_id, r.de, r.para, r.created_at, l.nome
                 FROM crm_kanban_rule_runs r LEFT JOIN leads l ON l.id = r.lead_id
                 ORDER BY r.created_at DESC LIMIT 30`, []);
        } catch (e) {}
        res.json({ config: cfg, log: log || [] });
    } catch (e) { res.status(500).json({ error: 'Erro interno.' }); }
});

app.put('/api/kanban-rules', async (req, res) => {
    if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores.' });
    try {
        await ensurePipelines();
        const pRows = await queryD1('SELECT * FROM crm_pipelines', []);
        const pipelinesById = new Map((pRows || []).map(r => { const p = parsePipelineRow(r); return [p.id, p]; }));
        const atual = await kanbanRulesGetConfig();
        const anteriores = new Map((atual.regras || []).map(r => [r.id, r]));
        const b = req.body || {};
        const regras = [];
        for (const raw of (Array.isArray(b.regras) ? b.regras : []).slice(0, 30)) {
            const r = sanitizeKanbanRule(raw, pipelinesById, anteriores.get(raw && raw.id));
            if (!r) return res.status(400).json({ error: `Regra "${(raw && raw.nome) || 'sem nome'}" está incompleta ou aponta pra uma etapa inválida.` });
            regras.push(r);
        }
        const clean = {
            ativo: !!b.ativo,
            intervalo_min: Math.min(240, Math.max(5, parseInt(b.intervalo_min, 10) || 10)),
            regras,
        };
        await queryD1("INSERT INTO crm_settings (key, value) VALUES ('kanban_rules_config', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [JSON.stringify(clean)]);
        res.json({ success: true, config: clean });
    } catch (e) { console.error('Erro ao salvar regras do Kanban:', e); res.status(500).json({ error: 'Erro interno.' }); }
});

// ?simular=1 mostra quem seria movido; sem isso, roda agora (ignora a cadência).
app.post('/api/kanban-rules/run', async (req, res) => {
    if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores.' });
    try {
        const simular = req.query.simular === '1';
        res.json(await kanbanRulesTick({ force: true, simular }));
    } catch (e) { console.error('Erro ao rodar regras do Kanban:', e); res.status(500).json({ error: 'Erro interno.' }); }
});

// ==========================================
// LEMBRETE DE CONSULTA (agendamentos do Amigo App)
// ==========================================
// A cada APPT_SYNC_MIN minutos o tick busca no Amigo os agendamentos dos próximos
// dias (todas as unidades ativas) e mantém uma fila em crm_appt_reminders — uma
// linha por consulta x lembrete configurado. Todo tick envia as linhas vencidas.
// Fila no D1 em vez de consultar o Amigo a cada tick: o tick roda a cada minuto
// e o envio precisa saber, de forma durável, o que já foi mandado.
// Remarcou (mesmo atendimento, outro horário): a linha volta pra pendente com o
// horário novo. Cancelou (sumiu da agenda): a linha pendente vira "cancelado".
const APPT_REMINDER_DEFAULT = {
    ativo: false,
    lembretes: [
        {
            horas_antes: 24,
            texto: 'Oi {{nome}}! Passando pra lembrar da sua consulta de {{procedimento}} {{data}} às {{hora}}. Qualquer dúvida, é só responder por aqui 😊',
            template_name: '',
            template_vars: ['nome', 'data', 'hora'],
        },
    ],
    quiet_start: '20:00',
    quiet_end: '08:00',
    // Achou o telefone de um lead na agenda do Amigo -> move pra Agendado.
    // Desligado por padrão: ao ligar, move de uma vez todos os leads com consulta
    // marcada nos próximos APPT_DETECT_DIAS dias (e manda o Schedule pro Meta).
    detectar_agendados: false,
};
const APPT_VAR_KEYS = ['nome', 'data', 'hora', 'procedimento', 'profissional', 'local'];
const APPT_DETECT_DIAS = 30;
const APPT_DETECT_MAX_MOVES = 10; // por leitura da agenda — o resto vai na próxima
const APPT_SYNC_MIN = 15;
const APPT_MIN_ANTECEDENCIA_MIN = 30; // faltando menos que isso pra consulta, não manda mais

async function apptReminderGetConfig() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'appt_reminder_config'");
        if (rows && rows[0] && rows[0].value) return Object.assign({}, APPT_REMINDER_DEFAULT, JSON.parse(rows[0].value));
    } catch (e) {}
    return JSON.parse(JSON.stringify(APPT_REMINDER_DEFAULT));
}

let _apptTableReady = false;
async function ensureApptReminderTable() {
    if (_apptTableReady) return;
    await queryD1(`CREATE TABLE IF NOT EXISTS crm_appt_reminders (
        id TEXT PRIMARY KEY,
        unidade_id TEXT,
        attendance_id TEXT NOT NULL,
        lembrete_idx INTEGER NOT NULL,
        phone TEXT NOT NULL,
        nome TEXT,
        procedimento TEXT,
        profissional TEXT,
        local TEXT,
        appt_at DATETIME NOT NULL,
        send_at DATETIME NOT NULL,
        status TEXT NOT NULL DEFAULT 'pendente',
        detalhe TEXT,
        sent_at DATETIME,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    await queryD1('CREATE INDEX IF NOT EXISTS idx_appt_rem_due ON crm_appt_reminders (status, send_at)').catch(() => {});
    _apptTableReady = true;
}

// O Amigo manda a hora "de parede" da clínica com um "Z" falso no fim (ver
// isoToMinutes). Brasil não tem horário de verão desde 2019: Brasília é -03:00 fixo.
function amigoWallToDate(iso) {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(iso || ''));
    if (!m) return null;
    const d = new Date(`${m[1]}T${m[2]}:00-03:00`);
    return isNaN(d) ? null : d;
}

function apptSpDateStr(date) {
    // YYYY-MM-DD no fuso da clínica (en-CA formata assim).
    return date.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

function apptVarsFromRow(row) {
    const at = followupParseTs(row.appt_at);
    return {
        nome: row.nome || '',
        data: at ? at.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' }) : '',
        hora: at ? at.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '',
        procedimento: row.procedimento || '',
        profissional: row.profissional || '',
        local: row.local || '',
    };
}

async function apptReminderSync(cfg, { force = false } = {}) {
    if (!force) {
        try {
            const r = await queryD1("SELECT value FROM crm_settings WHERE key = 'appt_reminder_last_sync'");
            const last = r && r[0] ? followupParseTs(r[0].value) : null;
            if (last && (Date.now() - last.getTime()) < APPT_SYNC_MIN * 60000) return { skipped: 'cadencia' };
        } catch (e) {}
    }
    // Carimba ANTES de buscar: dois ticks seguidos não disparam duas buscas no Amigo.
    await queryD1("INSERT INTO crm_settings (key, value) VALUES ('appt_reminder_last_sync', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [flowDbTime()]);

    const lembretes = cfg.ativo && Array.isArray(cfg.lembretes) ? cfg.lembretes : [];
    if (!lembretes.length && !cfg.detectar_agendados) return { skipped: 'sem_lembretes' };
    const maxHoras = lembretes.length ? Math.max(...lembretes.map(l => Number(l.horas_antes) || 0)) + 24 : 0;
    const janelaHoras = Math.max(maxHoras, cfg.detectar_agendados ? APPT_DETECT_DIAS * 24 : 0);
    const now = new Date();
    const fim = new Date(now.getTime() + janelaHoras * 3600000);
    const startStr = apptSpDateStr(now), endStr = apptSpDateStr(fim);
    const atendimentos = []; // pra detecção de lead agendado

    let unidades = [];
    try { unidades = await queryD1('SELECT id, nome FROM crm_unidades WHERE ativo = 1'); } catch (e) {}
    if (!unidades || !unidades.length) unidades = [{ id: null, nome: '' }];

    const desejadas = new Map();
    const unidadesOk = new Set();
    let consultas = 0;
    for (const u of unidades) {
        let atts;
        try { atts = await amigoAttendancesRange(startStr, endStr, u.id); }
        catch (e) { console.error(`lembrete: Amigo falhou na unidade ${u.id}:`, e.message); continue; }
        unidadesOk.add(String(u.id));
        for (const a of atts) {
            // "rescheduled" é o horário ANTIGO de uma consulta remarcada (a nova
            // vem como outro atendimento) — não pode gerar lembrete nem detecção.
            if (a.canceled || a.status === 'canceled' || a.status === 'rescheduled') continue;
            const apptAt = amigoWallToDate(a.start_date);
            if (!apptAt || apptAt <= now || apptAt > fim) continue;
            const p = a.patient || {};
            const phone = normalizePhoneBR(p.contact_cellphone || p.cellphone || p.phone || '');
            if (!phone || phone.length < 12) continue;
            consultas++;
            atendimentos.push({
                key: `${u.id || 'u'}:${a.id}`, phone, apptAt,
                nome: p.name || '', procedimento: (a.agenda_event && a.agenda_event.name) || '',
            });
            lembretes.forEach((l, idx) => {
                const sendAt = new Date(apptAt.getTime() - (Number(l.horas_antes) || 24) * 3600000);
                const id = `${u.id || 'u'}:${a.id}:${idx}`;
                desejadas.set(id, {
                    id, unidade_id: u.id, attendance_id: String(a.id), lembrete_idx: idx, phone,
                    nome: p.name || '',
                    procedimento: (a.agenda_event && a.agenda_event.name) || '',
                    profissional: (a.user && a.user.name) || '',
                    local: (a.place && a.place.name) || u.nome || '',
                    appt_at: followupAtSql(apptAt),
                    send_at: followupAtSql(sendAt),
                });
            });
        }
    }

    let criados = 0, remarcados = 0, cancelados = 0;
    let deteccao = null;
    if (cfg.detectar_agendados) {
        try { deteccao = await apptDetectLeads(atendimentos); }
        catch (e) { deteccao = { erro: e.message }; console.error('detecção de agendados falhou:', e.message); }
    }
    let situacao = null;
    if (cfg.detectar_agendados) {
        try { situacao = await apptSituacaoSync(); }
        catch (e) { situacao = { erro: e.message }; console.error('situação da agenda falhou:', e.message); }
    }
    if (!cfg.ativo) return { consultas, deteccao, situacao };

    const existentes = await queryD1('SELECT id, unidade_id, appt_at, send_at, status FROM crm_appt_reminders WHERE appt_at >= ?', [flowDbTime()]);
    const porId = new Map((existentes || []).map(r => [r.id, r]));

    for (const d of desejadas.values()) {
        const ex = porId.get(d.id);
        if (!ex) {
            // Upsert: a linha pode existir com um horário já passado (fora do SELECT
            // acima) — se a consulta foi remarcada pra frente, rearma com o horário novo.
            await queryD1(
                `INSERT INTO crm_appt_reminders (id, unidade_id, attendance_id, lembrete_idx, phone, nome, procedimento, profissional, local, appt_at, send_at, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendente')
                 ON CONFLICT(id) DO UPDATE SET phone = excluded.phone, nome = excluded.nome, procedimento = excluded.procedimento,
                    profissional = excluded.profissional, local = excluded.local, appt_at = excluded.appt_at, send_at = excluded.send_at,
                    status = 'pendente', detalhe = NULL, sent_at = NULL, updated_at = CURRENT_TIMESTAMP
                 WHERE crm_appt_reminders.appt_at <> excluded.appt_at`,
                [d.id, d.unidade_id, d.attendance_id, d.lembrete_idx, d.phone, d.nome, d.procedimento, d.profissional, d.local, d.appt_at, d.send_at]);
            criados++;
        } else if (ex.appt_at !== d.appt_at || ex.status === 'cancelado' || (ex.status === 'pendente' && ex.send_at !== d.send_at)) {
            // Remarcado, voltou pra agenda depois de cancelado, ou o admin mudou as
            // horas de antecedência: rearma.
            await queryD1(
                `UPDATE crm_appt_reminders SET phone = ?, nome = ?, procedimento = ?, profissional = ?, local = ?, appt_at = ?, send_at = ?,
                    status = 'pendente', detalhe = NULL, sent_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
                [d.phone, d.nome, d.procedimento, d.profissional, d.local, d.appt_at, d.send_at, d.id]);
            remarcados++;
        }
    }

    // Pendente que sumiu da agenda (cancelado, ou lembrete removido da config) —
    // só nas unidades que responderam: falha no Amigo não pode cancelar nada.
    const fimSql = followupAtSql(fim);
    for (const ex of (existentes || [])) {
        if (ex.status !== 'pendente' || desejadas.has(ex.id)) continue;
        if (!unidadesOk.has(String(ex.unidade_id)) || ex.appt_at > fimSql) continue;
        await queryD1("UPDATE crm_appt_reminders SET status = 'cancelado', detalhe = 'saiu da agenda', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pendente'", [ex.id]);
        cancelados++;
    }
    return { consultas, criados, remarcados, cancelados, deteccao, situacao };
}

// Cruza os pacientes da agenda com os leads pelo telefone. Cada atendimento é
// avaliado UMA vez (crm_appt_detected): se alguém tirar o lead de Agendado na
// mão depois, a próxima leitura não empurra ele de volta.
let _apptDetectTableReady = false;
async function apptDetectLeads(atendimentos) {
    if (!_apptDetectTableReady) {
        await queryD1(`CREATE TABLE IF NOT EXISTS crm_appt_detected (
            id TEXT PRIMARY KEY,
            lead_id TEXT,
            acao TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);
        _apptDetectTableReady = true;
    }
    if (!atendimentos.length) return { novos: 0, movidos: 0 };
    const chunk = (arr, n) => { const o = []; for (let i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; };

    // Lead já em Agendado (movido na mão ou numa leitura anterior) e ainda sem
    // valor: preenche com o preço do procedimento marcado, pela consulta mais próxima.
    let valoresPreenchidos = 0;
    try {
        const semValor = await queryD1("SELECT id, telefone, orcamento, valor_recebido FROM leads WHERE column_id = 'col-agendado' AND COALESCE(valor_recebido, 0) = 0 AND (orcamento IS NULL OR orcamento IN ('', '[]', '{}'))");
        if (semValor && semValor.length) {
            const porVariante = new Map();
            semValor.forEach(l => phoneVariants(l.telefone).forEach(v => { if (!porVariante.has(v)) porVariante.set(v, l); }));
            const feitos = new Set();
            for (const at of [...atendimentos].sort((a, b) => a.apptAt - b.apptAt)) {
                const lead = phoneVariants(at.phone).map(v => porVariante.get(v)).find(Boolean);
                if (!lead || feitos.has(lead.id)) continue;
                feitos.add(lead.id);
                if (await preencherValorDaAgenda(lead, at)) valoresPreenchidos++;
            }
        }
    } catch (e) { console.error('valor pela agenda:', e.message); }

    const vistos = new Set();
    for (const bloco of chunk(atendimentos.map(a => a.key), 90)) {
        const rows = await queryD1(`SELECT id FROM crm_appt_detected WHERE id IN (${bloco.map(() => '?').join(',')})`, bloco);
        (rows || []).forEach(r => vistos.add(r.id));
    }
    // Consulta mais próxima primeiro: se o limite de movimentos cortar, sobra o que é mais longe.
    const novos = atendimentos.filter(a => !vistos.has(a.key)).sort((a, b) => a.apptAt - b.apptAt);
    if (!novos.length) { if (valoresPreenchidos) broadcastLeadsUpdate('updated'); return { novos: 0, movidos: 0, valoresPreenchidos }; }

    const variantesPorKey = new Map(novos.map(a => [a.key, phoneVariants(a.phone)]));
    const todasVariantes = Array.from(new Set([].concat(...variantesPorKey.values())));
    const leadPorFone = new Map();
    for (const bloco of chunk(todasVariantes, 90)) {
        const rows = await queryD1(`SELECT id, nome, telefone, column_id, pipeline_id, orcamento, valor_recebido FROM leads WHERE telefone IN (${bloco.map(() => '?').join(',')})`, bloco);
        (rows || []).forEach(l => { if (!leadPorFone.has(l.telefone)) leadPorFone.set(l.telefone, l); });
    }

    await ensurePipelines();
    const funis = new Map(((await queryD1('SELECT * FROM crm_pipelines')) || []).map(r => { const p = parsePipelineRow(r); return [p.id, p.stages.map(s => s.id)]; }));
    const ordemDoFunil = (lead) => funis.get(lead.pipeline_id || DEFAULT_PIPELINE_ID) || funis.get(DEFAULT_PIPELINE_ID) || PIPELINE_SYSTEM_STAGES.map(s => s.id);

    // Move só quem ainda não chegou em Agendado no funil dele. Follow Up conta
    // como "antes" (lead que tinha esfriado e marcou); Ganho nunca é rebaixado.
    const decidir = (lead) => {
        if (!lead) return 'sem_lead';
        const col = lead.column_id || 'col-entrada';
        if (col === 'col-agendado') return 'ja_agendado';
        if (col === 'col-ganho') return 'ja_ganho';
        if (col === 'col-perdido') return 'mover';
        const ordem = ordemDoFunil(lead);
        const iCol = ordem.indexOf(col), iAg = ordem.indexOf('col-agendado');
        return iCol >= 0 && iAg >= 0 && iCol > iAg ? 'etapa_posterior' : 'mover';
    };

    const t0 = Date.now();
    const registrar = [];
    let movidos = 0;
    for (const at of novos) {
        if (Date.now() - t0 > 12000) break;
        const vph = variantesPorKey.get(at.key) || [];
        let lead = null;
        for (const v of vph) { if (leadPorFone.has(v)) { lead = leadPorFone.get(v); break; } }
        const acao = decidir(lead);

        // Sem lead: NÃO registra — quem marcou por telefone e só depois chamou no
        // WhatsApp vira lead mais tarde, e precisa ser achado na próxima leitura.
        if (acao === 'sem_lead') continue;
        if (acao !== 'mover') { registrar.push([at.key, lead.id, acao]); continue; }
        if (movidos >= APPT_DETECT_MAX_MOVES) continue; // fica sem registro: entra na próxima leitura

        // Registro primeiro (trava): dois ticks juntos não movem nem notificam em dobro.
        const claim = await queryD1Meta('INSERT OR IGNORE INTO crm_appt_detected (id, lead_id, acao) VALUES (?, ?, ?)', [at.key, lead.id, 'movido']);
        if (!claim || !claim.meta || !claim.meta.changes) continue;

        const de = lead.column_id || 'col-entrada';
        const upd = await queryD1Meta("UPDATE leads SET column_id = 'col-agendado', data_valor = ?, qualificado_em = NULL WHERE id = ? AND column_id IS ?", [flowDbTime(), lead.id, lead.column_id]);
        if (!upd || !upd.meta || !upd.meta.changes) {
            await queryD1("UPDATE crm_appt_detected SET acao = 'mudou_antes' WHERE id = ?", [at.key]).catch(() => {});
            continue;
        }
        lead.column_id = 'col-agendado'; // outro atendimento do mesmo lead neste lote vira "ja_agendado"
        movidos++;
        try { if (await preencherValorDaAgenda(lead, at)) valoresPreenchidos++; } catch (e) { console.error('valor pela agenda:', e.message); }

        const v = apptVarsFromRow({ appt_at: followupAtSql(at.apptAt) });
        const quando = `${v.data} às ${v.hora}`;
        logLeadEvent(lead.id, 'mudanca_coluna', 'sistema', JSON.stringify({ de, para: 'col-agendado' }));
        logLeadEvent(lead.id, 'agendamento_detectado', 'sistema', `${quando}${at.procedimento ? ' · ' + at.procedimento : ''} (agenda do Amigo)`);
        await fireCapiForLead(lead.id, 'Schedule').catch(e => console.error('CAPI Schedule (detecção):', e.message));
        try { await syncLeadPagamento(lead.id, 'lead-update'); markLeadPagDirty(lead.id); } catch (e) {}

        const nomeLead = (lead.nome && !LEAD_NOME_PLACEHOLDER_RE.test(lead.nome)) ? lead.nome : (at.nome || 'Lead');
        const msg = `📅 ${nomeLead} agendou ${quando} — movido para Agendado`;
        const notifId = `appt-det-${lead.id}-${Date.now()}`;
        try {
            await queryD1('INSERT INTO crm_notifications (id, message, created_at, action_phone) VALUES (?, ?, CURRENT_TIMESTAMP, ?)', [notifId, msg, lead.telefone || null]);
        } catch (e) {
            await queryD1('INSERT INTO crm_notifications (id, message, created_at) VALUES (?, ?, CURRENT_TIMESTAMP)', [notifId, msg]).catch(() => {});
        }
    }

    // Decisões sem movimento: grava em lote (uma consulta por 30 linhas).
    for (const bloco of chunk(registrar, 30)) {
        await queryD1(
            `INSERT OR IGNORE INTO crm_appt_detected (id, lead_id, acao) VALUES ${bloco.map(() => '(?, ?, ?)').join(', ')}`,
            [].concat(...bloco)
        );
    }
    if (movidos || valoresPreenchidos) broadcastLeadsUpdate('updated');
    return { novos: novos.length, movidos, registrados: registrar.length, valoresPreenchidos };
}

async function apptReminderProcess(cfg, budgetMs = 20000) {
    const quiet = { quiet_start: cfg.quiet_start, quiet_end: cfg.quiet_end, dias_semana: [] };
    if (followupInBlockedTime(quiet, new Date())) return { aguardando: 'horario_silencio' };

    const due = await queryD1("SELECT * FROM crm_appt_reminders WHERE status = 'pendente' AND send_at <= ? ORDER BY send_at ASC LIMIT 20", [flowDbTime()]);
    if (!due || !due.length) return { enviados: 0 };

    // Agrupa por consulta: com 24h e 2h vencidos juntos (ex.: sistema ligado
    // agora), manda UM só — o mais próximo da consulta que dá pra entregar.
    const grupos = new Map();
    for (const r of due) {
        const k = `${r.unidade_id}:${r.attendance_id}`;
        if (!grupos.has(k)) grupos.set(k, []);
        grupos.get(k).push(r);
    }

    const lembretes = Array.isArray(cfg.lembretes) ? cfg.lembretes : [];
    const limiteMs = APPT_MIN_ANTECEDENCIA_MIN * 60000;
    const t0 = Date.now();
    let enviados = 0, pulados = 0, erros = 0;
    const marcar = (id, status, detalhe) => queryD1(
        `UPDATE crm_appt_reminders SET status = ?, detalhe = ?, sent_at = ${status === 'enviado' ? 'CURRENT_TIMESTAMP' : 'sent_at'}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [status, detalhe, id]);

    for (const grupo of grupos.values()) {
        if (Date.now() - t0 > budgetMs) break;
        let escolhido = null;
        try {
            grupo.sort((a, b) => (a.send_at < b.send_at ? 1 : a.send_at > b.send_at ? -1 : 0)); // mais próximo da consulta primeiro

            const apptAt = followupParseTs(grupo[0].appt_at);
            if (!apptAt || apptAt.getTime() - Date.now() < limiteMs) {
                for (const r of grupo) await marcar(r.id, 'pulado', 'muito perto do horário da consulta');
                pulados += grupo.length;
                continue;
            }

            const vph = phoneVariants(grupo[0].phone);
            const ph = vph.map(() => '?').join(', ');
            const lastIn = await queryD1(`SELECT MAX(timestamp) AS ts FROM wa_messages WHERE direction = 'in' AND phone IN (${ph})`, vph);
            const lastInDate = followupParseTs(lastIn && lastIn[0] && lastIn[0].ts);
            const within24 = lastInDate ? (Date.now() - lastInDate.getTime()) < 24 * 3600000 : false;

            // Fora da janela de 24h, texto livre não passa na Meta — só template.
            const entregavel = (r) => {
                const l = lembretes[r.lembrete_idx];
                return !!l && ((within24 && String(l.texto || '').trim()) || String(l.template_name || '').trim());
            };
            const iEsc = grupo.findIndex(entregavel);
            escolhido = iEsc >= 0 ? grupo[iEsc] : null;

            for (let i = 0; i < grupo.length; i++) {
                const r = grupo[i];
                if (r === escolhido) continue;
                if (!lembretes[r.lembrete_idx]) await marcar(r.id, 'cancelado', 'lembrete removido da configuração');
                else if (escolhido && i > iEsc) { await marcar(r.id, 'pulado', 'substituído por um lembrete mais próximo da consulta'); pulados++; }
                else { await marcar(r.id, 'pulado', 'fora da janela de 24h e sem template configurado'); pulados++; }
            }
            if (!escolhido) continue;

            // Trava atômica: outro tick paralelo não manda o mesmo lembrete de novo.
            const claim = await queryD1Meta("UPDATE crm_appt_reminders SET status = 'enviando', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pendente'", [escolhido.id]);
            if (!claim || !claim.meta || !claim.meta.changes) continue;

            const lembrete = lembretes[escolhido.lembrete_idx];
            const vars = apptVarsFromRow(escolhido);
            const texto = flowInterpolate(lembrete.texto || '', vars);
            let via;
            if (within24 && texto.trim()) {
                await sendWhatsappTextInternal(escolhido.phone, texto, 'lembrete');
                via = 'texto';
            } else {
                const tvars = (Array.isArray(lembrete.template_vars) ? lembrete.template_vars : [])
                    .map(k => k === 'nome' ? (safeLeadFirstName(vars.nome) || 'Cliente') : vars[k]);
                await sendWhatsappTemplateInternal(escolhido.phone, String(lembrete.template_name).trim(), { vars: tvars, sentBy: 'lembrete' });
                via = 'template';
            }
            await marcar(escolhido.id, 'enviado', via);
            enviados++;

            try {
                const lr = await queryD1(`SELECT id FROM leads WHERE telefone IN (${ph}) LIMIT 1`, vph);
                if (lr && lr[0]) logLeadEvent(lr[0].id, 'lembrete_consulta', 'sistema', `${vars.data} ${vars.hora} (${via})`);
            } catch (e) {}
            await new Promise(r => setTimeout(r, 150));
        } catch (e) {
            erros++;
            console.error('lembrete: envio falhou:', e.message);
            if (escolhido) await marcar(escolhido.id, 'erro', String(e.message || 'erro').slice(0, 300)).catch(() => {});
        }
    }
    return { enviados, pulados, erros };
}

// ============================================================================
// Situação dos agendamentos do Amigo no Kanban. A cada leitura da agenda (15 min)
// olha 7 dias pra trás e 30 pra frente e, por lead (casado pelo celular):
//  - grava em leads.agenda_status/agenda_em/agenda_proc a situação a mostrar no
//    card (próxima consulta ativa; sem ela, a última que passou):
//    agendado | confirmado | na_clinica | atendido | faltou | cancelou
//  - atendido: move pra Ganho com o valor do procedimento (uma vez por
//    atendimento: se a equipe tirar de Ganho, não volta);
//  - faltou/cancelou e sem outra consulta marcada: avisa a equipe pra remarcar
//    (só faltas dos últimos 2 dias; as mais antigas ficam registradas sem aviso,
//    pra não despejar avisos velhos na primeira leitura).
// ============================================================================
const AGENDA_GANHO_MAX = 15; // por leitura — o resto vai na próxima
let _agendaColsOk = false;
async function ensureAgendaCols() {
    if (_agendaColsOk) return;
    for (const c of ['agenda_status TEXT', 'agenda_em TEXT', 'agenda_proc TEXT']) {
        try { await queryD1(`ALTER TABLE leads ADD COLUMN ${c}`); } catch (e) { /* já existe */ }
    }
    _agendaColsOk = true;
}

function situacaoDoAtendimento(a) {
    if (a.status === 'rescheduled') return null; // horário antigo de uma remarcação
    if (a.canceled || a.status === 'canceled') return 'cancelou';
    if (a.missed || a.status === 'missed') return 'faltou';
    if (a.done || a.status === 'done') return 'atendido';
    if (a.arrived || a.in_attendance || a.status === 'arrived' || a.status === 'in_attendance') return 'na_clinica';
    if (a.confirmed_at || a.status === 'confirmed') return 'confirmado';
    return 'agendado';
}
const SITUACAO_ATIVA = new Set(['agendado', 'confirmado', 'na_clinica']);

async function apptSituacaoSync() {
    await ensureAgendaCols();
    const unidades = await queryD1("SELECT id, nome, amigo_api_token FROM crm_unidades WHERE ativo = 1 AND amigo_api_token IS NOT NULL AND amigo_api_token <> ''").catch(() => []);
    if (!unidades || !unidades.length) return { skipped: 'sem_unidade' };
    const agora = new Date();
    const ini = apptSpDateStr(new Date(agora.getTime() - 7 * 86400000));
    const fim = apptSpDateStr(new Date(agora.getTime() + APPT_DETECT_DIAS * 86400000));
    const ats = [];
    for (const u of unidades) {
        try {
            const r = await fetch(`https://amigobot-api.amigoapp.com.br/attendances?start_date=${ini}&end_date=${fim}&status=ALL`, { headers: { Authorization: `Bearer ${u.amigo_api_token}` }, signal: AbortSignal.timeout(20000) });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(j.message || `HTTP ${r.status}`);
            for (const a of (Array.isArray(j) ? j : (j.data || []))) {
                const sit = situacaoDoAtendimento(a);
                const em = amigoWallToDate(a.start_date);
                const p = a.patient || {};
                const phone = normalizePhoneBR(p.contact_cellphone || p.cellphone || p.phone || '');
                if (!sit || !em || !phone || phone.length < 12) continue;
                ats.push({ key: `${u.id || 'u'}:${a.id}`, phone, em, sit, nome: p.name || '', procedimento: (a.agenda_event && a.agenda_event.name) || '' });
            }
        } catch (e) { console.error(`situação da agenda (${u.nome}):`, e.message); return { erro: e.message }; }
    }

    // Todos os leads de uma vez (uma consulta) e casa pelo celular em memória.
    await ensureCapiColumns();
    const leads = await queryD1('SELECT id, nome, telefone, email, ctwa_clid, capi_purchase_at, column_id, created_at, orcamento, valor_recebido, agenda_status, agenda_em, agenda_proc FROM leads');
    const porVariante = new Map();
    (leads || []).forEach(l => phoneVariants(l.telefone).forEach(v => { if (!porVariante.has(v)) porVariante.set(v, l); }));
    const porLead = new Map();
    for (const at of ats) {
        const lead = phoneVariants(at.phone).map(v => porVariante.get(v)).find(Boolean);
        if (!lead) continue;
        if (!porLead.has(lead.id)) porLead.set(lead.id, { lead, ats: [] });
        porLead.get(lead.id).ats.push(at);
    }

    // Atendimentos já tratados (Ganho / aviso de falta).
    const chaves = [];
    const VIROU_GANHO = new Set(['atendido', 'na_clinica']); // chegou na clínica já conta como venda
    porLead.forEach(({ ats: lista }) => lista.forEach(a => { if (VIROU_GANHO.has(a.sit)) chaves.push('ganho:' + a.key); if (a.sit === 'faltou' || a.sit === 'cancelou') chaves.push('falta:' + a.key); }));
    const vistos = new Set();
    for (let i = 0; i < chaves.length; i += 90) {
        const bloco = chaves.slice(i, i + 90);
        const rows = await queryD1(`SELECT id FROM crm_appt_detected WHERE id IN (${bloco.map(() => '?').join(',')})`, bloco).catch(() => []);
        (rows || []).forEach(r => vistos.add(r.id));
    }

    let selos = 0, ganhos = 0, avisos = 0, cortado = false;
    const doisDias = agora.getTime() - 2 * 86400000;
    // Tempo limitado (roda dentro do tick do cron): Ganho e avisos primeiro,
    // depois os selos; o que não couber entra na próxima leitura (15 min).
    const t0 = Date.now();
    const grupos = [...porLead.values()].sort((a, b) => (b.ats.some(x => x.sit !== 'agendado' && x.sit !== 'confirmado') ? 1 : 0) - (a.ats.some(x => x.sit !== 'agendado' && x.sit !== 'confirmado') ? 1 : 0));
    for (const { lead, ats: lista } of grupos) {
        if (Date.now() - t0 > 15000) { cortado = true; break; }
        lista.sort((a, b) => a.em - b.em);
        const proxima = lista.find(a => SITUACAO_ATIVA.has(a.sit) && a.em.getTime() >= agora.getTime() - 3 * 3600000);
        const mostrar = proxima || [...lista].reverse().find(a => a.em <= agora) || lista[0];

        // 1. Selo do card
        const emSql = followupAtSql(mostrar.em);
        if (lead.agenda_status !== mostrar.sit || lead.agenda_em !== emSql || (lead.agenda_proc || '') !== mostrar.procedimento) {
            await queryD1('UPDATE leads SET agenda_status = ?, agenda_em = ?, agenda_proc = ? WHERE id = ?', [mostrar.sit, emSql, mostrar.procedimento, lead.id]).catch(() => {});
            selos++;
        }

        // 2. Atendido ou chegou na clínica -> Ganho (uma vez por atendimento; só
        //    atendimento depois de o lead existir). Confirmado NÃO: ainda pode faltar.
        const criado = followupParseTs(lead.created_at);
        for (const at of lista) {
            if (!VIROU_GANHO.has(at.sit) || vistos.has('ganho:' + at.key)) continue;
            const antesDoLead = criado && at.em.getTime() < criado.getTime() - 86400000;
            const acao = antesDoLead ? 'antes_do_lead' : (lead.column_id === 'col-ganho' ? 'ja_ganho' : (ganhos >= AGENDA_GANHO_MAX ? null : 'ganho'));
            if (!acao) continue; // limite da leitura: fica pra próxima
            const claim = await queryD1Meta('INSERT OR IGNORE INTO crm_appt_detected (id, lead_id, acao) VALUES (?, ?, ?)', ['ganho:' + at.key, lead.id, acao]);
            if (!claim || !claim.meta || !claim.meta.changes) continue;
            // Lead que já estava em Ganho e voltou pra outro atendimento: é outra venda.
            if (acao === 'ja_ganho') {
                await firePurchaseDoAtendimento(lead, at, { pularSeCompraRecente: true }).catch(e => console.error('CAPI Purchase (atendimento):', e.message));
                continue;
            }
            if (acao !== 'ganho') continue;
            try { await preencherValorDaAgenda(lead, at); } catch (e) {}
            const de = lead.column_id || 'col-entrada';
            const quando = followupAtSql(at.em);
            const upd = await queryD1Meta("UPDATE leads SET column_id = 'col-ganho', data_valor = ?, data_pagamento = COALESCE(data_pagamento, ?), qualificado_em = NULL WHERE id = ? AND column_id IS ?", [quando, quando, lead.id, lead.column_id]);
            if (!upd || !upd.meta || !upd.meta.changes) continue;
            lead.column_id = 'col-ganho';
            ganhos++;
            const v = apptVarsFromRow({ appt_at: quando });
            logLeadEvent(lead.id, 'mudanca_coluna', 'sistema', JSON.stringify({ de, para: 'col-ganho' }));
            logLeadEvent(lead.id, at.sit === 'na_clinica' ? 'chegou_na_clinica' : 'atendimento_realizado', 'sistema', `${v.data} às ${v.hora}${at.procedimento ? ' · ' + at.procedimento : ''} (agenda do Amigo)`);
            await firePurchaseDoAtendimento(lead, at).catch(e => console.error('CAPI Purchase (agenda):', e.message));
            try { await syncLeadPagamento(lead.id, 'lead-update'); markLeadPagDirty(lead.id); } catch (e) {}
        }

        // 3. Faltou/cancelou sem outra consulta marcada -> aviso pra remarcar
        for (const at of lista) {
            if ((at.sit !== 'faltou' && at.sit !== 'cancelou') || vistos.has('falta:' + at.key)) continue;
            const recente = at.em.getTime() >= doisDias && at.em <= new Date(agora.getTime() + APPT_DETECT_DIAS * 86400000);
            const temOutra = lista.some(o => o !== at && SITUACAO_ATIVA.has(o.sit) && o.em > at.em);
            const acao = !recente ? 'falta_antiga' : (temOutra ? 'falta_remarcada' : 'falta_avisada');
            const claim = await queryD1Meta('INSERT OR IGNORE INTO crm_appt_detected (id, lead_id, acao) VALUES (?, ?, ?)', ['falta:' + at.key, lead.id, acao]);
            if (acao !== 'falta_avisada' || !claim || !claim.meta || !claim.meta.changes) continue;
            const v = apptVarsFromRow({ appt_at: followupAtSql(at.em) });
            const nomeLead = (lead.nome && !LEAD_NOME_PLACEHOLDER_RE.test(lead.nome)) ? lead.nome : (at.nome || 'Paciente');
            const msg = at.sit === 'faltou'
                ? `⚠️ ${nomeLead} faltou à consulta de ${v.data} às ${v.hora}${at.procedimento ? ' (' + at.procedimento + ')' : ''} — remarcar`
                : `⚠️ ${nomeLead} cancelou a consulta de ${v.data} às ${v.hora}${at.procedimento ? ' (' + at.procedimento + ')' : ''} — remarcar`;
            logLeadEvent(lead.id, at.sit === 'faltou' ? 'falta_consulta' : 'consulta_cancelada', 'sistema', `${v.data} às ${v.hora}${at.procedimento ? ' · ' + at.procedimento : ''} (agenda do Amigo)`);
            const notifId = `appt-falta-${lead.id}-${Date.now()}`;
            try { await queryD1('INSERT INTO crm_notifications (id, message, created_at, action_phone) VALUES (?, ?, CURRENT_TIMESTAMP, ?)', [notifId, msg, lead.telefone || null]); }
            catch (e) { await queryD1('INSERT INTO crm_notifications (id, message, created_at) VALUES (?, ?, CURRENT_TIMESTAMP)', [notifId, msg]).catch(() => {}); }
            avisos++;
        }
    }
    if (selos || ganhos || avisos) broadcastLeadsUpdate('updated');
    return { atendimentos: ats.length, leads: porLead.size, selos, ganhos, avisos, cortado };
}

// tickStart: o follow-up roda antes no mesmo tick e pode gastar até ~35s. O
// lembrete usa só o que sobrar até ~50s — o que não couber vai no próximo tick.
async function apptReminderTick(tickStart = Date.now()) {
    const cfg = await apptReminderGetConfig();
    if (!cfg.ativo && !cfg.detectar_agendados) return { skipped: 'inativo' };
    const restante = () => 50000 - (Date.now() - tickStart);
    if (restante() < 8000) return { skipped: 'sem_tempo_no_tick' };
    await ensureApptReminderTable();
    let sync = { skipped: 'sem_tempo_no_tick' };
    if (restante() > 25000) {
        try { sync = await apptReminderSync(cfg); } catch (e) { console.error('lembrete: sync falhou:', e.message); }
    }
    const envio = cfg.ativo
        ? await apptReminderProcess(cfg, Math.max(3000, Math.min(20000, restante() - 3000)))
        : { skipped: 'lembretes_desligados' };
    return { sync, envio };
}

function sanitizeApptReminderConfig(b) {
    const hhmm = (v, d) => /^\d{2}:\d{2}$/.test(String(v || '')) ? String(v) : d;
    return {
        ativo: !!b.ativo,
        lembretes: (Array.isArray(b.lembretes) ? b.lembretes : []).slice(0, 3).map(l => ({
            horas_antes: Math.min(168, Math.max(1, parseInt(l.horas_antes, 10) || 24)),
            texto: String(l.texto || '').slice(0, 1000),
            template_name: String(l.template_name || '').trim().slice(0, 120),
            template_vars: (Array.isArray(l.template_vars) ? l.template_vars : []).slice(0, 6)
                .map(String).map(k => APPT_VAR_KEYS.includes(k) ? k : 'nome'),
        })),
        quiet_start: hhmm(b.quiet_start, '20:00'),
        quiet_end: hhmm(b.quiet_end, '08:00'),
        detectar_agendados: !!b.detectar_agendados,
    };
}

app.get('/api/appt-reminders/config', async (req, res) => {
    try { res.json({ config: await apptReminderGetConfig(), vars: APPT_VAR_KEYS }); }
    catch (e) { res.status(500).json({ error: 'Erro interno.' }); }
});

app.put('/api/appt-reminders/config', async (req, res) => {
    if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores.' });
    try {
        const clean = sanitizeApptReminderConfig(req.body || {});
        await queryD1("INSERT INTO crm_settings (key, value) VALUES ('appt_reminder_config', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [JSON.stringify(clean)]);
        // Mudou antecedência/lembretes: a próxima rodada já recalcula a fila.
        await queryD1("DELETE FROM crm_settings WHERE key = 'appt_reminder_last_sync'").catch(() => {});
        res.json({ success: true, config: clean });
    } catch (e) { console.error('Erro ao salvar lembrete de consulta:', e); res.status(500).json({ error: 'Erro interno.' }); }
});

// Fila pra tela: próximos envios + últimos resultados. ?sync=1 (admin) busca a
// agenda na hora, sem esperar a cadência — pra ver o efeito logo após ativar.
app.get('/api/appt-reminders/status', async (req, res) => {
    try {
        await ensureApptReminderTable();
        const cfg = await apptReminderGetConfig();
        let sync = null;
        if (req.query.sync === '1' && req.user && req.user.role === 'admin' && (cfg.ativo || cfg.detectar_agendados)) {
            try { sync = await apptReminderSync(cfg, { force: true }); }
            catch (e) { sync = { erro: e.message }; }
        }
        const cols = 'id, lembrete_idx, nome, procedimento, profissional, appt_at, send_at, status, detalhe, sent_at';
        const proximos = await queryD1(`SELECT ${cols} FROM crm_appt_reminders WHERE status = 'pendente' ORDER BY send_at ASC LIMIT 15`);
        const recentes = await queryD1(`SELECT ${cols} FROM crm_appt_reminders WHERE status IN ('enviado','pulado','erro','cancelado') ORDER BY updated_at DESC LIMIT 15`);
        const ls = await queryD1("SELECT value FROM crm_settings WHERE key = 'appt_reminder_last_sync'").catch(() => []);
        // Últimos leads movidos pra Agendado pela detecção (tabela só existe depois da 1ª leitura).
        const detectados = await queryD1(
            `SELECT d.created_at, l.id AS lead_id, l.nome, l.telefone FROM crm_appt_detected d
             JOIN leads l ON l.id = d.lead_id WHERE d.acao = 'movido' ORDER BY d.created_at DESC LIMIT 10`
        ).catch(() => []);
        res.json({ proximos: proximos || [], recentes: recentes || [], detectados: detectados || [], last_sync: (ls && ls[0] && ls[0].value) || null, sync });
    } catch (e) {
        console.error('lembrete: status falhou:', e.message);
        res.status(500).json({ error: 'Erro ao carregar a fila de lembretes.' });
    }
});

// ============================================================================
// DETECTOR DE OPORTUNIDADES — varre as conversas algumas vezes por dia e
// sinaliza leads "quentes" que estão esperando retorno e demonstraram intenção
// de compra. Funil de 3 camadas (peneira SQL barata -> palavra-chave em
// memória -> 1 chamada Gemini flash) pra o custo de rows_read do D1 ficar
// desprezível. Passivo: NUNCA manda mensagem — só cria uma notificação
// clicável e põe a etiqueta "Oportunidade" no lead.
// ============================================================================
const OPPS_DEFAULT = {
    ativo: true,
    intervalo_horas: 8,           // varredura cara roda no máx 1x a cada X horas
    so_horario_comercial: true,   // usa a mesma janela do follow-up
    colunas: ['col-entrada', 'col-contatado', 'col-descoberta', 'col-orcado', 'col-negociando', 'col-agendado'],
    gap_min_horas: 2,             // ignora quem mandou msg agora (dá tempo do atendente ver)
    idade_max_dias: 20,           // não olha conversa mais velha que isso
    max_por_rodada: 20,           // teto de leads que vão pra IA por rodada
    palavras_chave: 'preço|preco|valor|quanto|quanto custa|orçamento|orcamento|agendar|agendamento|marcar|marca|horário|horario|ainda tem|quando|disponível|disponivel|tem vaga|vaga|consigo|dá pra|da pra|posso ir|fazer o|fazer a|quero fazer|me chama|retorna',
};
const OPPS_TAG_ID = 'oportunidade';

async function oppsGetConfig() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'opps_config'");
        if (rows && rows[0] && rows[0].value) return Object.assign({}, OPPS_DEFAULT, JSON.parse(rows[0].value));
    } catch (e) {}
    return Object.assign({}, OPPS_DEFAULT);
}

// Etiqueta "Oportunidade" na lista compartilhada (mesmo padrão de
// ensureQualifiedTagExists), sem apagar as etiquetas que já existem.
async function ensureOpportunityTagExists() {
    const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_custom_tags'");
    let tags = [];
    if (rows && rows[0] && rows[0].value) { try { tags = JSON.parse(rows[0].value); } catch (e) {} }
    if (!Array.isArray(tags) || tags.length === 0) tags = [...WHATSAPP_DEFAULT_TAGS_SEED];
    // Índigo — a cor antiga (âmbar) era idêntica à etiqueta "VIP", as duas
    // ficavam indistinguíveis lado a lado no card do lead.
    const OPPS_TAG_DEF = { id: OPPS_TAG_ID, label: '💰 Oportunidade', bg: 'rgba(99, 102, 241, 0.15)', color: '#818cf8', border: '#6366f1' };
    const existingOpp = tags.find(t => t.id === OPPS_TAG_ID);
    if (!existingOpp) {
        tags.push(OPPS_TAG_DEF);
        await queryD1("INSERT INTO crm_settings (key, value) VALUES ('whatsapp_custom_tags', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [JSON.stringify(tags)]);
    } else if (existingOpp.color !== OPPS_TAG_DEF.color) {
        Object.assign(existingOpp, OPPS_TAG_DEF);
        await queryD1("INSERT INTO crm_settings (key, value) VALUES ('whatsapp_custom_tags', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [JSON.stringify(tags)]);
    }
    return OPPS_TAG_ID;
}
async function tagLeadAsOpportunity(leadId) {
    const tagId = await ensureOpportunityTagExists();
    const rows = await queryD1('SELECT tags FROM leads WHERE id = ?', [leadId]);
    const cur = (rows?.[0]?.tags || '').split(',').map(t => t.trim()).filter(Boolean);
    if (cur.includes(tagId)) return;
    cur.push(tagId);
    await queryD1('UPDATE leads SET tags = ? WHERE id = ?', [cur.join(','), leadId]);
}

// id determinístico: mesma última mensagem do lead => mesma notificação (não
// re-sinaliza). O lead manda algo novo => last_msg_at muda => volta a ser elegível.
function oppNotifId(leadId, lastMsgAt) {
    return 'opp-' + leadId + '-' + String(lastMsgAt || '').replace(/[^0-9]/g, '');
}

// Transcrição curta e redigida (tira telefone/mídia), casando qualquer variante
// do número. ~12-25 linhas lidas via idx_wa_msg_phone_ts.
async function oppsTranscript(phone) {
    const v = phoneVariants(phone || '');
    if (!v.length) return '';
    const ph = v.map(() => '?').join(', ');
    const rows = await queryD1(
        `SELECT direction, message FROM wa_messages WHERE phone IN (${ph}) ORDER BY timestamp DESC LIMIT 12`, v);
    return (rows || []).reverse()
        .map(r => `${r.direction === 'in' ? 'Paciente' : 'Atendimento'}: ${copilotRedact(r.message)}`)
        .join('\n');
}

async function opportunitiesTick(opts = {}) {
    const cfg = await oppsGetConfig();
    if (!cfg.ativo && !opts.force) return { skipped: 'inativo' };

    // ---- Camada 0: cadência (≈1 leitura) ----
    if (!opts.force) {
        if (cfg.so_horario_comercial) {
            const fu = await followupGetConfig();
            if (followupInBlockedTime(fu, new Date())) return { skipped: 'fora_horario' };
        }
        try {
            const lr = await queryD1("SELECT value FROM crm_settings WHERE key = 'opps_last_run'");
            const prev = lr && lr[0] ? followupParseTs(lr[0].value) : null;
            if (prev && (Date.now() - prev.getTime()) < cfg.intervalo_horas * 3600000) {
                return { skipped: 'cadencia', last_run: lr[0].value };
            }
        } catch (e) {}
    }

    const stampLastRun = (recuoMs = 0) => queryD1(
        "INSERT INTO crm_settings (key, value) VALUES ('opps_last_run', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [flowDbTime(recuoMs)]
    );

    // ---- Camada 1: peneira SQL barata (1 SELECT, ~60 linhas) ----
    const cutoffRecent = flowDbTime(-(cfg.gap_min_horas || 2) * 3600000);
    const cutoffOld = flowDbTime(-(cfg.idade_max_dias || 20) * 86400000);
    const colunas = (Array.isArray(cfg.colunas) && cfg.colunas.length) ? cfg.colunas.map(String) : OPPS_DEFAULT.colunas;
    const colPh = colunas.map(() => '?').join(', ');
    const cand = await queryD1(
        `SELECT id, nome, telefone, column_id, last_msg_at
         FROM leads
         WHERE last_msg_direction = 'in'
           AND last_msg_at IS NOT NULL
           AND last_msg_at <= ? AND last_msg_at >= ?
           AND column_id IN (${colPh})
           AND (campaign_opt_out IS NULL OR campaign_opt_out = 0)
         ORDER BY last_msg_at DESC
         LIMIT 60`,
        [cutoffRecent, cutoffOld, ...colunas]
    );

    const dbg = { candidatos: (cand || []).length, com_intencao: 0, analisados: 0, sinalizados: 0 };
    if (!cand || !cand.length) { await stampLastRun(); return dbg; }

    // Dedupe: já sinalizados pra a mesma última mensagem
    const candIds = cand.map(c => oppNotifId(c.id, c.last_msg_at));
    let jaVistos = new Set();
    try {
        const seen = await queryD1(
            `SELECT id FROM crm_notifications WHERE id IN (${candIds.map(() => '?').join(', ')})`, candIds);
        jaVistos = new Set((seen || []).map(r => r.id));
    } catch (e) {}

    // ---- Camada 1.5: palavra-chave na última fala do lead (sem IA) ----
    let kwRe;
    try { kwRe = new RegExp('(' + (cfg.palavras_chave || OPPS_DEFAULT.palavras_chave) + ')', 'i'); }
    catch (e) { kwRe = new RegExp('(' + OPPS_DEFAULT.palavras_chave + ')', 'i'); }

    const promissores = [];
    for (const lead of cand) {
        if (promissores.length >= (cfg.max_por_rodada || 20)) break;
        if (jaVistos.has(oppNotifId(lead.id, lead.last_msg_at))) continue;
        let transcript;
        try { transcript = await oppsTranscript(lead.telefone); } catch (e) { continue; }
        if (!transcript) continue;
        const falasLead = transcript.split('\n').filter(l => l.startsWith('Paciente:'));
        const ultimaFala = falasLead.length ? falasLead[falasLead.length - 1] : '';
        if (!kwRe.test(ultimaFala)) continue;
        promissores.push({ lead, transcript });
    }
    dbg.com_intencao = promissores.length;
    if (!promissores.length) { await stampLastRun(); return dbg; }

    // ---- Camada 2: 1 chamada Gemini flash pra o lote inteiro ----
    // Sem o contexto da Nati (~14 mil tokens): pra julgar intenção bastam as conversas.
    const sys = `Você é um analista de vendas da Natuclinic, clínica de estética, nutrição e saúde em Brasília-DF. Vou te passar VÁRIAS conversas de WhatsApp entre a clínica e leads. Para CADA conversa, decida se AGORA existe uma oportunidade de venda real que a equipe está deixando passar: o lead demonstrou intenção clara (perguntou preço, quis agendar, pediu horário, disse que quer fazer o procedimento, etc.) e a clínica NÃO deu um encaminhamento adequado — ficou sem resposta, ou respondeu de forma genérica/incompleta.

Responda SOMENTE com um array JSON, sem nenhum texto antes ou depois, no formato:
[{"i": <número da conversa>, "oportunidade": true|false, "motivo": "<no máximo 1 linha, direto>", "proximo_passo": "<no máximo 1 linha, ação concreta pro atendente>"}]

Seja RIGOROSO: se a conversa já foi bem encaminhada, se o lead só agradeceu/despediu, ou se você não tem certeza, marque "oportunidade": false.`;

    const userText = promissores.map((p, idx) =>
        `### CONVERSA ${idx + 1} (lead: ${p.lead.nome || 'sem nome'})\n${p.transcript}`
    ).join('\n\n');

    // Registra a tentativa ANTES de gastar IA: se der erro (ou a função morrer no
    // meio), a próxima é daqui a 1h, nunca no minuto seguinte. Se nem isso gravar,
    // o erro sobe e a IA não é chamada.
    await stampLastRun(recuoAposErro(cfg.intervalo_horas));

    let veredito = [];
    try {
        veredito = lerJsonDaIa(await callGeminiCopilot(sys, userText, { cru: true, maxTokens: 8192 }), 'array');
    } catch (e) {
        console.error('opps: leitura da IA falhou:', e.message);
        dbg.erro = e.message;
        return dbg; // já registrado acima: tenta de novo em 1h
    }
    dbg.analisados = promissores.length;

    for (const v of (Array.isArray(veredito) ? veredito : [])) {
        if (!v || v.oportunidade !== true) continue;
        const p = promissores[Number(v.i) - 1];
        if (!p) continue;
        const nid = oppNotifId(p.lead.id, p.lead.last_msg_at);
        const motivo = String(v.motivo || 'lead quente esperando retorno').replace(/\s+/g, ' ').trim().slice(0, 180);
        const passo = String(v.proximo_passo || '').replace(/\s+/g, ' ').trim().slice(0, 180);
        const nome = (p.lead.nome && !LEAD_NOME_PLACEHOLDER_RE.test(p.lead.nome)) ? p.lead.nome : 'Lead';
        const msg = `💰 ${nome}: ${motivo}${passo ? ' — ' + passo : ''}`;
        try {
            await queryD1(
                "INSERT OR IGNORE INTO crm_notifications (id, message, created_at, action_phone) VALUES (?, ?, CURRENT_TIMESTAMP, ?)",
                [nid, msg, p.lead.telefone || null]
            );
            await sendPushToAll('Oportunidade detectada 💰', msg, { phone: p.lead.telefone || null }).catch(() => {});
            await tagLeadAsOpportunity(p.lead.id);
            dbg.sinalizados++;
        } catch (e) { console.error('opps: gravar sinal falhou:', e.message); }
    }

    await stampLastRun();
    return dbg;
}

app.get('/api/opps/config', async (req, res) => {
    try {
        const cfg = await oppsGetConfig();
        let lastRun = null;
        try { const r = await queryD1("SELECT value FROM crm_settings WHERE key = 'opps_last_run'"); lastRun = r && r[0] ? r[0].value : null; } catch (e) {}
        res.json({ config: cfg, last_run: lastRun });
    } catch (e) { res.status(500).json({ error: 'Erro interno.' }); }
});

app.put('/api/opps/config', async (req, res) => {
    if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores.' });
    try {
        const b = req.body || {};
        // Mescla no que já existe — a UI só manda alguns campos, os demais
        // (colunas, thresholds) ficam como estavam.
        const cur = await oppsGetConfig();
        const clean = {
            ativo: b.ativo !== undefined ? !!b.ativo : cur.ativo,
            intervalo_horas: b.intervalo_horas !== undefined ? Math.min(48, Math.max(1, parseInt(b.intervalo_horas, 10) || 8)) : cur.intervalo_horas,
            so_horario_comercial: b.so_horario_comercial !== undefined ? !!b.so_horario_comercial : cur.so_horario_comercial,
            colunas: (Array.isArray(b.colunas) && b.colunas.length) ? b.colunas.map(String) : cur.colunas,
            gap_min_horas: b.gap_min_horas !== undefined ? Math.min(72, Math.max(1, parseInt(b.gap_min_horas, 10) || 2)) : cur.gap_min_horas,
            idade_max_dias: b.idade_max_dias !== undefined ? Math.min(90, Math.max(1, parseInt(b.idade_max_dias, 10) || 20)) : cur.idade_max_dias,
            max_por_rodada: b.max_por_rodada !== undefined ? Math.min(50, Math.max(1, parseInt(b.max_por_rodada, 10) || 20)) : cur.max_por_rodada,
            palavras_chave: b.palavras_chave !== undefined ? String(b.palavras_chave || OPPS_DEFAULT.palavras_chave).slice(0, 1000) : cur.palavras_chave,
        };
        await queryD1("INSERT INTO crm_settings (key, value) VALUES ('opps_config', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [JSON.stringify(clean)]);
        res.json({ success: true, config: clean });
    } catch (e) { console.error('Erro ao salvar config de oportunidades:', e); res.status(500).json({ error: 'Erro interno.' }); }
});

app.post('/api/opps/run', async (req, res) => {
    if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores.' });
    try {
        try {
            const r = await queryD1("SELECT value FROM crm_settings WHERE key = 'opps_manual_last'");
            const prev = r && r[0] ? followupParseTs(r[0].value) : null;
            if (prev && (Date.now() - prev.getTime()) < 3600000) {
                return res.status(429).json({ error: 'Já rodou há menos de 1h. Aguarde.' });
            }
        } catch (e) {}
        await queryD1("INSERT INTO crm_settings (key, value) VALUES ('opps_manual_last', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [flowDbTime()]);
        const result = await opportunitiesTick({ force: true });
        res.json({ success: true, result });
    } catch (e) { console.error('opps/run:', e); res.status(500).json({ error: 'Erro interno.' }); }
});

// ============================================================================
// AGENTE DE IA (painel "Ask AI" da topbar) — responde perguntas de gestão
// sobre a carteira de leads ("como estão", "principal queixa", "por que não
// fecham", "feedback geral"). Economia de tokens em 3 camadas:
//   1) Números do funil vêm PRONTOS do front (já em memória, zero leitura no D1);
//   2) Queixas/motivos de perda são um "digest" gerado no máximo 1x a cada
//      intervalo_horas (mesmo molde do detector de oportunidades) e CACHEADO
//      em crm_settings — nunca reprocessado a cada pergunta;
//   3) A pergunta em si usa só esses dois resumos como contexto (nunca o
//      histórico bruto de todas as conversas) — 1 chamada Gemini curta por
//      pergunta, sempre no mesmo modelo barato já usado no resto do sistema.
// ============================================================================
const AI_INSIGHTS_DEFAULT = {
    ativo: true,
    intervalo_horas: 6,
    colunas_amostra: ['col-perdido', 'col-orcado'],
    max_conversas: 25,
    idade_max_dias: 45,
};

async function aiInsightsGetConfig() {
    try {
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'ai_insights_config'");
        if (rows && rows[0] && rows[0].value) return Object.assign({}, AI_INSIGHTS_DEFAULT, JSON.parse(rows[0].value));
    } catch (e) {}
    return Object.assign({}, AI_INSIGHTS_DEFAULT);
}

async function aiInsightsTick(opts = {}) {
    const cfg = await aiInsightsGetConfig();
    if (!cfg.ativo && !opts.force) return { skipped: 'inativo' };

    if (!opts.force) {
        try {
            const lr = await queryD1("SELECT value FROM crm_settings WHERE key = 'ai_insights_last_run'");
            const prev = lr && lr[0] ? followupParseTs(lr[0].value) : null;
            if (prev && (Date.now() - prev.getTime()) < cfg.intervalo_horas * 3600000) {
                return { skipped: 'cadencia', last_run: lr[0].value };
            }
        } catch (e) {}
    }

    const stampLastRun = (recuoMs = 0) => queryD1(
        "INSERT INTO crm_settings (key, value) VALUES ('ai_insights_last_run', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [flowDbTime(recuoMs)]
    );

    // ---- Amostra: leads parados/perdidos mais recentes (1 SELECT) ----
    const cutoffOld = flowDbTime(-(cfg.idade_max_dias || 45) * 86400000);
    const colunas = (Array.isArray(cfg.colunas_amostra) && cfg.colunas_amostra.length) ? cfg.colunas_amostra.map(String) : AI_INSIGHTS_DEFAULT.colunas_amostra;
    const colPh = colunas.map(() => '?').join(', ');
    const cand = await queryD1(
        `SELECT id, nome, telefone
         FROM leads
         WHERE column_id IN (${colPh})
           AND COALESCE(last_msg_at, created_at) >= ?
         ORDER BY COALESCE(last_msg_at, created_at) DESC
         LIMIT ?`,
        [...colunas, cutoffOld, cfg.max_conversas || 25]
    );

    const dbg = { candidatos: (cand || []).length, analisados: 0 };
    if (!cand || !cand.length) { await stampLastRun(); return dbg; }

    const transcritos = [];
    for (const lead of cand) {
        let transcript;
        try { transcript = await oppsTranscript(lead.telefone); } catch (e) { continue; }
        if (!transcript) continue;
        transcritos.push({ lead, transcript });
    }
    dbg.analisados = transcritos.length;
    if (!transcritos.length) { await stampLastRun(); return dbg; }

    // ---- 1 chamada Gemini pra o lote inteiro (nunca 1 chamada por conversa) ----
    const contexto = await getWhatsappAiContext();
    const sys = `${contexto}

Você é um analista de atendimento de uma clínica. Vou te passar várias conversas de WhatsApp com leads que NÃO fecharam (estão parados ou perdidos no funil). Analise o CONJUNTO e responda SOMENTE com um JSON, sem texto antes ou depois, no formato:
{"principais_queixas": ["...", "..."], "motivos_nao_fechamento": ["...", "..."], "resumo_geral": "..."}

Regras: cada item das listas em no máximo 1 linha direta; no máximo 5 itens por lista; "resumo_geral" em até 3 linhas. Baseie-se só no que está escrito nas conversas — se não der pra identificar um padrão claro em algum campo, deixe a lista vazia. Português do Brasil.`;

    const userText = transcritos.map((t, idx) =>
        `### CONVERSA ${idx + 1} (lead: ${t.lead.nome || 'sem nome'})\n${t.transcript}`
    ).join('\n\n');

    // Registra a tentativa antes de gastar IA (mesmo motivo do detector de oportunidades).
    await stampLastRun(recuoAposErro(cfg.intervalo_horas));

    let digest = null;
    try {
        digest = lerJsonDaIa(await callGeminiCopilot(sys, userText, { cru: true, maxTokens: 8192 }));
    } catch (e) {
        console.error('ai-insights: geração do digest falhou:', e.message);
        return dbg; // já registrado acima: tenta de novo em 1h
    }
    if (!digest) { return dbg; }

    await queryD1(
        "INSERT INTO crm_settings (key, value) VALUES ('ai_insights_digest', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [JSON.stringify(digest)]
    );
    await stampLastRun();
    dbg.digest = digest;
    return dbg;
}

// RELATÓRIO DA IA DO WHATSAPP — conversas em que a IA respondeu no período,
// classificadas pelo desfecho (lógica e tipos em ia-relatorio.js). Só leitura.
app.get('/api/ai-agent/relatorio', async (req, res) => {
    try {
        const dias = Math.min(60, Math.max(1, parseInt(req.query.dias, 10) || 7));
        const janela = `-${dias} days`;
        const conversas = await queryD1(
            `SELECT phone, COUNT(*) AS respostas FROM wa_messages
             WHERE sent_by = 'ia' AND direction = 'out' AND timestamp >= datetime('now', ?)
             GROUP BY phone ORDER BY MAX(timestamp) DESC LIMIT 150`, [janela]) || [];
        const phones = conversas.map(c => c.phone);
        const resumo = { dias, conversas: phones.length, respostas_ia: conversas.reduce((s, c) => s + Number(c.respostas || 0), 0),
            assumiu: 0, sem_resposta: 0, sumiu: 0, passou: 0, andamento: 0 };
        if (!phones.length) return res.json({ resumo, casos: [] });

        const porPhone = new Map(phones.map(p => [p, []]));
        const nomes = new Map();
        const qualif = new Map();
        for (let i = 0; i < phones.length; i += 20) { // D1 aceita até 100 variáveis por consulta (telefone vira ~4 variantes)
            const lote = phones.slice(i, i + 20);
            const ph = lote.map(() => '?').join(',');
            const msgs = await queryD1(
                `SELECT phone, direction, sent_by, timestamp, substr(message, 1, 600) AS message FROM wa_messages
                 WHERE phone IN (${ph}) AND timestamp >= datetime('now', ?) ORDER BY timestamp ASC`, [...lote, janela]) || [];
            for (const m of msgs) porPhone.get(m.phone)?.push(m);

            const variantes = [...new Set(lote.flatMap(p => phoneVariants(p)))];
            const vh = variantes.map(() => '?').join(',');
            const leads = await queryD1(`SELECT id, nome, telefone FROM leads WHERE telefone IN (${vh})`, variantes) || [];
            const leadPorId = new Map();
            for (const l of leads) {
                const dono = lote.find(p => phoneVariants(p).includes(l.telefone));
                if (dono) { nomes.set(dono, { id: l.id, nome: l.nome }); leadPorId.set(l.id, dono); }
            }
            if (leadPorId.size) {
                const ids = [...leadPorId.keys()];
                const evs = await queryD1(
                    `SELECT lead_id, MIN(created_at) AS em FROM crm_lead_events
                     WHERE tipo = 'lead_qualificado_ia' AND created_at >= datetime('now', ?) AND lead_id IN (${ids.map(() => '?').join(',')})
                     GROUP BY lead_id`, [janela, ...ids]) || [];
                for (const e of evs) {
                    const t = iaRelTs(e.em);
                    if (t) qualif.set(leadPorId.get(e.lead_id), t);
                }
            }
        }

        const agora = Date.now();
        const casos = [];
        for (const phone of phones) {
            const c = iaRelClassificar(porPhone.get(phone) || [], qualif.has(phone) ? qualif.get(phone) : null, agora);
            if (!c) continue;
            resumo[c.tipo]++;
            if (c.tipo === 'andamento') continue;
            const lead = nomes.get(phone);
            casos.push({ phone, nome: lead ? lead.nome : null, lead_id: lead ? lead.id : null, ...c });
        }
        casos.sort((a, b) => (IA_REL_ORDEM[a.tipo] - IA_REL_ORDEM[b.tipo]) || String(b.quando).localeCompare(String(a.quando)));
        res.json({ resumo, casos });
    } catch (e) {
        console.error('ai-agent/relatorio:', e);
        res.status(500).json({ error: 'Erro ao montar o relatório da IA.' });
    }
});

app.get('/api/ai-agent/digest', async (req, res) => {
    try {
        const cfg = await aiInsightsGetConfig();
        const rows = await queryD1("SELECT value FROM crm_settings WHERE key = 'ai_insights_digest'");
        const lastRun = await queryD1("SELECT value FROM crm_settings WHERE key = 'ai_insights_last_run'");
        let digest = null;
        if (rows && rows[0] && rows[0].value) { try { digest = JSON.parse(rows[0].value); } catch (e) {} }
        res.json({ digest, last_run: (lastRun && lastRun[0]) ? lastRun[0].value : null, ativo: cfg.ativo });
    } catch (e) { console.error('ai-agent/digest:', e); res.status(500).json({ error: 'Erro interno.' }); }
});

app.post('/api/ai-agent/refresh', async (req, res) => {
    if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores.' });
    try {
        const r = await queryD1("SELECT value FROM crm_settings WHERE key = 'ai_insights_manual_last'");
        const prev = r && r[0] ? followupParseTs(r[0].value) : null;
        if (prev && (Date.now() - prev.getTime()) < 3600000) {
            return res.status(429).json({ error: 'A análise já foi atualizada há menos de 1h. Aguarde.' });
        }
        await queryD1("INSERT INTO crm_settings (key, value) VALUES ('ai_insights_manual_last', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [flowDbTime()]);
        const result = await aiInsightsTick({ force: true });
        res.json({ success: true, result });
    } catch (e) { console.error('ai-agent/refresh:', e); res.status(500).json({ error: 'Erro interno.' }); }
});

// Perguntas livres do atendente/gestor no painel. "funil" vem PRONTO do front
// (contagem por coluna já calculada em memória — zero leitura extra no D1).
app.post('/api/ai-agent/ask', async (req, res) => {
    try {
        if (!copilotThrottle(req, res)) return;
        const pergunta = String(req.body?.pergunta || '').trim().slice(0, 500);
        if (!pergunta) return res.status(400).json({ error: 'Digite uma pergunta.' });

        const historico = Array.isArray(req.body?.historico) ? req.body.historico.slice(-6) : [];
        const funil = req.body?.funil && typeof req.body.funil === 'object' ? req.body.funil : {};

        const digestRows = await queryD1("SELECT value FROM crm_settings WHERE key = 'ai_insights_digest'");
        const lastRunRows = await queryD1("SELECT value FROM crm_settings WHERE key = 'ai_insights_last_run'");
        let digest = null;
        if (digestRows && digestRows[0] && digestRows[0].value) { try { digest = JSON.parse(digestRows[0].value); } catch (e) {} }

        // Números só como texto simples — nunca deixamos o modelo "inventar" um
        // valor que não veio daqui.
        const funilTexto = Object.keys(funil).length
            ? Object.entries(funil).map(([k, v]) => `${k}: ${v}`).join(', ')
            : 'não disponível nesta sessão';

        const digestTexto = digest
            ? `Principais queixas: ${(digest.principais_queixas || []).join(' | ') || 'nenhuma identificada'}\nMotivos de não-fechamento: ${(digest.motivos_nao_fechamento || []).join(' | ') || 'nenhum identificado'}\nResumo geral: ${digest.resumo_geral || '-'}`
            : 'Ainda não há análise qualitativa gerada (roda automaticamente a cada poucas horas).';

        const contexto = await getWhatsappAiContext();
        const perguntasAnteriores = historico.filter(h => h.role === 'user').map(h => String(h.text || '')).slice(-2).join('\n');
        const trechos = await getBrainContext(pergunta + '\n' + perguntasAnteriores, 'ask');
        const sys = `${contexto}

Você é o assistente interno de gestão do CRM de uma clínica — fala com o ATENDENTE/GESTOR, nunca com o paciente. Responda a pergunta dele usando SOMENTE os dados abaixo (não invente números nem fatos que não estão aqui). Seja direto, use bullets quando ajudar a leitura, português do Brasil, sem saudação nem despedida.

DADOS DISPONÍVEIS:
- Funil de leads (contagem por coluna): ${funilTexto}
- Última análise qualitativa das conversas (${(lastRunRows && lastRunRows[0]) ? lastRunRows[0].value : 'ainda não rodou'}):
${digestTexto}
- Segundo Cérebro (notas internas da clínica: procedimentos, protocolos, campanhas, processo de vendas), trechos ligados à pergunta. Quando usar, diga de qual nota veio (o nome entre colchetes):
${trechos || 'nenhum trecho das notas tem a ver com esta pergunta.'}

Se a pergunta pedir algo que não está nos dados acima, diga isso claramente em vez de inventar.`;

        const userText = historico.map(h => `${h.role === 'user' ? 'Atendente' : 'Você'}: ${h.text}`).join('\n')
            + (historico.length ? '\n' : '') + `Atendente: ${pergunta}`;

        const resposta = await callGeminiCopilot(sys, userText);
        res.json({ resposta: resposta || 'Não consegui gerar uma resposta agora.' });
    } catch (e) {
        console.error('ai-agent/ask:', e.message);
        res.status(502).json({ error: e.message || 'Falha ao consultar o agente de IA.' });
    }
});

// ============================================================================
// AGENTE DE IA DA GESTÃO (tela "Agente de IA"): conversas salvas e compartilhadas
// com a equipe, 4 agentes especializados e ações que só rodam quando alguém
// clica no botão. A lógica pura (filtros, ferramentas, validação) está em
// agente-gestor.js; aqui ficam o banco, a Meta e o laço com o Gemini.
// ============================================================================
let _agenteTabelasProntas = false;
async function agenteTabelas() {
    if (_agenteTabelasProntas) return;
    await queryD1(`CREATE TABLE IF NOT EXISTS ai_agente_conversas (
        id TEXT PRIMARY KEY, titulo TEXT, agente TEXT, criado_por TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
    await queryD1(`CREATE TABLE IF NOT EXISTS ai_agente_mensagens (
        id TEXT PRIMARY KEY, conversa_id TEXT, role TEXT, texto TEXT, extras TEXT, autor TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
    await queryD1(`CREATE TABLE IF NOT EXISTS ai_agente_acoes (
        id TEXT PRIMARY KEY, conversa_id TEXT, mensagem_id TEXT, tipo TEXT, params TEXT, resumo TEXT,
        status TEXT DEFAULT 'pendente', resultado TEXT, executado_por TEXT, executado_em TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
    _agenteTabelasProntas = true;
}
const agenteId = (p) => p + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

async function agenteLerLeads() {
    await perfilTabela();
    return await queryD1('SELECT l.id, l.nome, l.telefone, l.origem, l.owner_id, l.column_id, l.created_at, l.notas, l.tags, l.orcamento, l.last_msg_at, l.last_msg_direction, l.qualificado_em, l.campaign_opt_out, p.interesse AS ia_interesse, p.situacao AS ia_situacao, p.duvidas AS ia_duvidas FROM leads l LEFT JOIN lead_perfil_ia p ON p.lead_id = l.id') || [];
}

async function agenteEtiquetas() {
    let custom = [];
    try {
        const r = await queryD1("SELECT value FROM crm_settings WHERE key = 'whatsapp_custom_tags'");
        if (r && r[0] && r[0].value) custom = JSON.parse(r[0].value) || [];
    } catch (e) { /* sem etiquetas próprias */ }
    const base = [
        { id: 'sem-resposta', label: 'Sem resposta' }, { id: 'ia-qualificado', label: 'Qualificado (IA)' },
        { id: 'descartado', label: 'Descartado' }, { id: 'urgente', label: 'Urgente' }, { id: 'aguardando', label: 'Aguardando resposta' },
    ];
    const mapa = new Map(base.map(t => [t.id, t.label]));
    for (const t of Array.isArray(custom) ? custom : []) if (t && t.id) mapa.set(String(t.id), String(t.label || t.nome || t.id));
    return mapa;
}

async function agenteTemplatesAprovados() {
    const wabaId = process.env.META_WABA_ID, token = process.env.META_WA_ACCESS_TOKEN;
    if (!wabaId || !token) return [];
    const r = await fetch(`https://graph.facebook.com/v20.0/${wabaId}/message_templates?fields=name,status,category,language,components&limit=100`, { headers: { Authorization: `Bearer ${token}` } });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error?.message || 'Erro ao buscar templates');
    return (j.data || []);
}

async function agenteResumoFunil() {
    const leads = await agenteLerLeads();
    const etiquetas = await agenteEtiquetas();
    const agora = Date.now();
    const conta = (fn) => { const m = {}; for (const l of leads) for (const k of [].concat(fn(l) || [])) if (k) m[k] = (m[k] || 0) + 1; return m; };
    const porEtapa = conta(l => ETAPAS[l.column_id] || l.column_id);
    const porOrigem = Object.entries(conta(l => l.origem || 'Sem origem')).sort((a, b) => b[1] - a[1]).slice(0, 10);
    const porEtiqueta = Object.entries(conta(l => agenteParseTags(l.tags))).sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ id, nome: etiquetas.get(id) || id, leads: n }));
    const responsaveis = Object.entries(conta(l => l.owner_id || '(sem responsável)')).sort((a, b) => b[1] - a[1]);
    const entrou = (d) => leads.filter(l => { const t = Date.parse(String(l.created_at || '').replace(' ', 'T') + 'Z'); return t && agora - t <= d * 86400000; }).length;
    return {
        total: leads.length,
        por_etapa: porEtapa,
        por_origem: Object.fromEntries(porOrigem),
        etiquetas: porEtiqueta,
        etiquetas_disponiveis: [...etiquetas.entries()].map(([id, nome]) => ({ id, nome })),
        responsaveis: Object.fromEntries(responsaveis),
        qualificados_pela_ia: leads.filter(l => l.qualificado_em).length,
        pediram_pra_nao_receber: leads.filter(l => Number(l.campaign_opt_out) === 1).length,
        entraram_ultimos_7_dias: entrou(7),
        entraram_ultimos_30_dias: entrou(30),
        clinica_falou_por_ultimo_sem_resposta: leads.filter(l => l.last_msg_direction === 'out').length,
    };
}

async function agenteContar(filtrosBrutos) {
    const filtros = limparFiltros(filtrosBrutos);
    const leads = (await agenteLerLeads()).filter(l => leadPassaFiltro(l, filtros));
    const porEtapa = {};
    for (const l of leads) { const e = ETAPAS[l.column_id] || l.column_id; porEtapa[e] = (porEtapa[e] || 0) + 1; }
    return { filtros, descricao: descreverFiltros(filtros), total: leads.length, aceitam_campanha: leads.filter(l => Number(l.campaign_opt_out) !== 1).length, por_etapa: porEtapa, exemplos: leads.slice(0, 5).map(l => l.nome || l.telefone) };
}

// Uma rodada de conversa: o modelo pode consultar dados (várias vezes) e propor
// ações. As propostas são gravadas como "pendentes" e voltam como botões.
async function rodarAgenteGestor({ conversaId, agente, historico, usuario }) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY não configurada no servidor.');
    const contextoClinica = await getWhatsappAiContext().catch(() => '');
    const hoje = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
    const sys = promptDoAgente(agente, contextoClinica, hoje);
    let conversa = historico.map(m => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.texto }] }));
    const propostas = [];
    let sugestoes = [];
    const gruposPropostos = new Map(); // nome do grupo -> id da ação
    let templatesCache = null;
    const templates = async () => (templatesCache ||= await agenteTemplatesAprovados());

    const rodar = async (nome, args) => {
        try {
            if (nome === 'resumo_funil') return await agenteResumoFunil();
            if (nome === 'contar_leads') return await agenteContar(args.filtros);
            if (nome === 'listar_templates') {
                const t = (await templates()).filter(x => x.status === 'APPROVED').slice(0, 40);
                return { templates: t.map(x => ({ nome: x.name, categoria: x.category, idioma: x.language, texto: ((x.components || []).find(c => c.type === 'BODY') || {}).text || '' })) };
            }
            if (nome === 'listar_grupos') {
                const g = await queryD1('SELECT id, name, filters, created_at FROM lead_audiences ORDER BY created_at DESC LIMIT 40');
                return { grupos: (g || []).map(x => ({ id: x.id, nome: x.name, filtros: x.filters ? JSON.parse(x.filters) : {} })) };
            }
            if (nome === 'perfil_conversas') {
                const f = limparFiltros(args.filtros || {});
                const alvo = new Set((await agenteLerLeads()).filter(l => leadPassaFiltro(l, f)).map(l => l.id));
                const perfis = (await queryD1('SELECT lead_id, interesse, situacao, duvidas, perguntas FROM lead_perfil_ia') || []).filter(p => alvo.has(p.lead_id));
                const st = await perfilStatus();
                return { grupo: descreverFiltros(f), leads_no_grupo: alvo.size, ...resumirPerfis(perfis), leitura: st };
            }
            if (nome === 'analise_conversas') {
                const r = await queryD1("SELECT value FROM crm_settings WHERE key = 'ai_insights_digest'");
                return r && r[0] && r[0].value ? JSON.parse(r[0].value) : { aviso: 'Ainda não há análise das conversas.' };
            }
            if (nome === 'buscar_notas') return { trechos: (await getBrainContext(String(args.consulta || ''), 'ask')) || 'Nada nas notas sobre isso.' };

            if (nome === 'propor_grupo') {
                const c = await agenteContar(args.filtros);
                if (!c.total) return { ok: false, motivo: 'Nenhum lead bate com esses filtros. Ajuste antes de propor.' };
                const nomeGrupo = String(args.nome || '').trim().slice(0, 80) || 'Grupo do agente';
                const p = { tipo: 'criar_grupo', params: { nome: nomeGrupo, filtros: c.filtros }, resumo: `Criar o grupo "${nomeGrupo}" (${c.total} leads: ${c.descricao})`, motivo: args.motivo || '' };
                propostas.push(p); p.ref = propostas.length - 1; gruposPropostos.set(nomeGrupo.toLowerCase(), p.ref);
                return { ok: true, total: c.total, aviso: 'Vai aparecer como botão. Não repita a proposta no texto.' };
            }
            if (nome === 'propor_template') {
                const v = validarTemplate(args);
                if (!v.ok) return { ok: false, motivo: v.motivo };
                const existe = (await templates()).some(x => x.name === v.template.nome);
                if (existe) return { ok: false, motivo: `Já existe um template chamado ${v.template.nome}. Use outro nome.` };
                propostas.push({ tipo: 'criar_template', params: v.template, resumo: `Enviar o template "${v.template.nome}" para aprovação da Meta (${v.template.categoria === 'UTILITY' ? 'utilidade' : 'marketing'})` });
                return { ok: true, nome: v.template.nome, aviso: 'Vai aparecer como prévia com botão. A Meta costuma aprovar em minutos ou poucas horas.' };
            }
            if (nome === 'propor_disparo') {
                const nomeGrupo = String(args.grupo || '').trim();
                let grupoId = null, refGrupo = null;
                if (gruposPropostos.has(nomeGrupo.toLowerCase())) refGrupo = gruposPropostos.get(nomeGrupo.toLowerCase());
                else {
                    const g = await queryD1('SELECT id, name FROM lead_audiences WHERE lower(name) = lower(?) LIMIT 1', [nomeGrupo]);
                    if (!g || !g[0]) return { ok: false, motivo: `Não achei o grupo "${nomeGrupo}". Proponha o grupo primeiro.` };
                    grupoId = g[0].id;
                }
                let template = null;
                if (args.template) {
                    const t = (await templates()).find(x => x.name === String(args.template).trim());
                    if (t && t.status === 'APPROVED') template = `${t.name}|${t.language}`;
                }
                propostas.push({ tipo: 'abrir_disparo', params: { grupo_id: grupoId, grupo_ref: refGrupo, grupo_nome: nomeGrupo, template }, resumo: `Abrir o disparo para "${nomeGrupo}"${template ? ` com o template ${args.template}` : ''}` });
                return { ok: true, aviso: template ? 'Botão criado. O envio ainda passa pela tela de confirmação de custo.' : 'Botão criado. O template ainda não está aprovado: a pessoa escolhe o template na tela de disparo quando ele for aprovado.' };
            }
            if (nome === 'propor_mover_leads') {
                const para = String(args.para_etapa || '');
                if (!ETAPAS_QUE_O_AGENTE_MOVE.includes(para)) return { ok: false, motivo: 'Só posso mover para Entrada, Contatado, Orçado ou Follow Up.' };
                const c = await agenteContar(args.filtros);
                if (!c.total) return { ok: false, motivo: 'Nenhum lead bate com esses filtros.' };
                propostas.push({ tipo: 'mover_leads', params: { filtros: c.filtros, para_etapa: para }, resumo: `Mover ${c.total} leads (${c.descricao}) para ${ETAPAS[para]}`, motivo: args.motivo || '' });
                return { ok: true, total: c.total };
            }
            if (nome === 'propor_etiqueta') {
                const etiquetas = await agenteEtiquetas();
                const tag = String(args.etiqueta || '').trim();
                if (!etiquetas.has(tag)) return { ok: false, motivo: `A etiqueta "${tag}" não existe. Use um id de etiquetas_disponiveis.` };
                const c = await agenteContar(args.filtros);
                if (!c.total) return { ok: false, motivo: 'Nenhum lead bate com esses filtros.' };
                propostas.push({ tipo: 'etiquetar', params: { filtros: c.filtros, etiqueta: tag }, resumo: `Etiquetar ${c.total} leads (${c.descricao}) com "${etiquetas.get(tag)}"`, motivo: args.motivo || '' });
                return { ok: true, total: c.total };
            }
            if (nome === 'propor_abrir_tela') {
                const tela = String(args.tela || '');
                if (!TELAS[tela]) return { ok: false, motivo: 'Tela desconhecida.' };
                propostas.push({ tipo: 'abrir_tela', params: { tela }, resumo: String(args.rotulo || `Abrir ${TELAS[tela]}`).slice(0, 60) });
                return { ok: true };
            }
            if (nome === 'sugerir_perguntas') {
                sugestoes = (Array.isArray(args.perguntas) ? args.perguntas : []).map(x => String(x).trim().slice(0, 90)).filter(Boolean).slice(0, 3);
                return { ok: true };
            }
            return { erro: 'Ferramenta desconhecida.' };
        } catch (e) {
            return { erro: e.message || 'Falhou.' };
        }
    };

    let texto = '';
    for (let rodada = 0; rodada < 8; rodada++) {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${COPILOT_MODEL}:generateContent`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-goog-api-key': apiKey },
            body: JSON.stringify({
                systemInstruction: { parts: [{ text: sys }] },
                contents: conversa,
                tools: [{ functionDeclarations: AGENTE_FERRAMENTAS }],
                generationConfig: { temperature: 0.5, maxOutputTokens: 4096 }
            })
        });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ? j.error.message : 'Erro na API do Gemini');
        const parts = j.candidates?.[0]?.content?.parts || [];
        const chamadas = parts.filter(p => p.functionCall);
        const t = parts.map(p => p.text || '').join('').trim();
        if (t) texto = t;
        if (!chamadas.length) break;
        const respostas = [];
        for (const p of chamadas) respostas.push({ functionResponse: { name: p.functionCall.name, response: await rodar(p.functionCall.name, p.functionCall.args || {}) } });
        conversa = [...conversa, { role: 'model', parts }, { role: 'user', parts: respostas }];
    }
    if (!texto && propostas.length) texto = 'Preparei as ações abaixo. Confira e clique para confirmar.';
    if (!texto) texto = 'Não consegui montar uma resposta agora. Tente perguntar de outro jeito.';
    texto = texto.replace(/\s*`?\[[A-Z]_[^\]]{2,60}\]`?/g, ''); // tira referências tipo [P_plano-de-acao]

    // Grava a resposta e as ações (o disparo aponta pro id real da ação do grupo).
    const msgId = agenteId('m');
    const idsAcoes = [];
    for (const p of propostas) {
        const id = agenteId('a');
        p.id = id;
        idsAcoes.push(id);
    }
    for (const p of propostas) {
        if (p.tipo === 'abrir_disparo' && p.params.grupo_ref !== null && p.params.grupo_ref !== undefined) {
            p.params.grupo_acao_id = propostas[p.params.grupo_ref]?.id || null;
        }
        if (p.params) delete p.params.grupo_ref;
        await queryD1('INSERT INTO ai_agente_acoes (id, conversa_id, mensagem_id, tipo, params, resumo) VALUES (?, ?, ?, ?, ?, ?)',
            [p.id, conversaId, msgId, p.tipo, JSON.stringify({ ...p.params, motivo: p.motivo || undefined }), p.resumo]);
    }
    await queryD1('INSERT INTO ai_agente_mensagens (id, conversa_id, role, texto, extras, autor) VALUES (?, ?, ?, ?, ?, ?)',
        [msgId, conversaId, 'assistant', texto, JSON.stringify({ acoes: idsAcoes, sugestoes }), 'agente']);
    return msgId;
}

async function agenteConversaCompleta(id) {
    const c = await queryD1('SELECT * FROM ai_agente_conversas WHERE id = ?', [id]);
    if (!c || !c[0]) return null;
    const msgs = await queryD1('SELECT id, role, texto, extras, autor, created_at FROM ai_agente_mensagens WHERE conversa_id = ? ORDER BY created_at ASC, rowid ASC', [id]);
    const acoes = await queryD1('SELECT id, mensagem_id, tipo, params, resumo, status, resultado, executado_por, executado_em FROM ai_agente_acoes WHERE conversa_id = ?', [id]);
    return {
        conversa: c[0],
        mensagens: (msgs || []).map(m => ({ ...m, extras: m.extras ? JSON.parse(m.extras) : {} })),
        acoes: (acoes || []).map(a => ({ ...a, params: a.params ? JSON.parse(a.params) : {} })),
    };
}

async function agenteResponder(req, res, conversaId, texto) {
    const usuario = req.user?.username || null;
    await queryD1('INSERT INTO ai_agente_mensagens (id, conversa_id, role, texto, extras, autor) VALUES (?, ?, ?, ?, ?, ?)', [agenteId('m'), conversaId, 'user', texto, '{}', usuario]);
    const c = await queryD1('SELECT agente FROM ai_agente_conversas WHERE id = ?', [conversaId]);
    const historico = await queryD1('SELECT role, texto FROM ai_agente_mensagens WHERE conversa_id = ? ORDER BY created_at ASC, rowid ASC', [conversaId]);
    try {
        await rodarAgenteGestor({ conversaId, agente: c && c[0] ? c[0].agente : '', historico: (historico || []).slice(-16), usuario });
    } catch (e) {
        console.error('agente:', e.message);
        await queryD1('INSERT INTO ai_agente_mensagens (id, conversa_id, role, texto, extras, autor) VALUES (?, ?, ?, ?, ?, ?)', [agenteId('m'), conversaId, 'assistant', 'Não consegui responder agora (' + (e.message || 'erro') + '). Tente de novo em instantes.', '{}', 'agente']);
    }
    await queryD1('UPDATE ai_agente_conversas SET updated_at = CURRENT_TIMESTAMP WHERE id = ?', [conversaId]);
    res.json(await agenteConversaCompleta(conversaId));
}

app.get('/api/agente/agentes', (req, res) => {
    res.json({ agentes: Object.values(AGENTES).map(({ foco, ...a }) => a) });
});

app.get('/api/agente/conversas', async (req, res) => {
    try {
        await agenteTabelas();
        const rows = await queryD1('SELECT id, titulo, agente, criado_por, created_at, updated_at FROM ai_agente_conversas ORDER BY updated_at DESC LIMIT 200');
        res.json({ conversas: rows || [] });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao listar conversas.' }); }
});

app.get('/api/agente/conversas/:id', async (req, res) => {
    try {
        await agenteTabelas();
        const c = await agenteConversaCompleta(req.params.id);
        if (!c) return res.status(404).json({ error: 'Conversa não encontrada.' });
        res.json(c);
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao abrir conversa.' }); }
});

app.post('/api/agente/conversas', async (req, res) => {
    try {
        if (!copilotThrottle(req, res)) return;
        await agenteTabelas();
        const texto = String(req.body?.texto || '').trim().slice(0, 2000);
        if (!texto) return res.status(400).json({ error: 'Escreva uma mensagem.' });
        const agente = AGENTES[req.body?.agente] ? req.body.agente : '';
        const id = agenteId('c');
        const titulo = texto.replace(/\s+/g, ' ').slice(0, 70);
        await queryD1('INSERT INTO ai_agente_conversas (id, titulo, agente, criado_por) VALUES (?, ?, ?, ?)', [id, titulo, agente, req.user?.username || null]);
        await agenteResponder(req, res, id, texto);
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao falar com o agente.' }); }
});

app.post('/api/agente/conversas/:id/mensagens', async (req, res) => {
    try {
        if (!copilotThrottle(req, res)) return;
        await agenteTabelas();
        const texto = String(req.body?.texto || '').trim().slice(0, 2000);
        if (!texto) return res.status(400).json({ error: 'Escreva uma mensagem.' });
        const c = await queryD1('SELECT id FROM ai_agente_conversas WHERE id = ?', [req.params.id]);
        if (!c || !c[0]) return res.status(404).json({ error: 'Conversa não encontrada.' });
        await agenteResponder(req, res, req.params.id, texto);
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao falar com o agente.' }); }
});

app.patch('/api/agente/conversas/:id', async (req, res) => {
    try {
        const titulo = String(req.body?.titulo || '').trim().slice(0, 80);
        if (!titulo) return res.status(400).json({ error: 'Título vazio.' });
        await queryD1('UPDATE ai_agente_conversas SET titulo = ? WHERE id = ?', [titulo, req.params.id]);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: 'Erro ao renomear.' }); }
});

app.delete('/api/agente/conversas/:id', async (req, res) => {
    try {
        await queryD1('DELETE FROM ai_agente_acoes WHERE conversa_id = ?', [req.params.id]);
        await queryD1('DELETE FROM ai_agente_mensagens WHERE conversa_id = ?', [req.params.id]);
        await queryD1('DELETE FROM ai_agente_conversas WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: 'Erro ao apagar.' }); }
});

// Executa UMA ação proposta, com os parâmetros gravados na hora da proposta
// (o navegador não escolhe o que roda, só qual botão foi clicado).
async function agenteExecutarAcao(acao, usuario) {
    const p = acao.params || {};
    if (acao.tipo === 'criar_grupo') {
        await ensureAudienceFiltersColumn();
        const id = Date.now().toString();
        await queryD1('INSERT INTO lead_audiences (id, name, owner_id, origem, date_start, date_end, has_schedule, filters) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [id, p.nome, p.filtros.owner && p.filtros.owner !== '__none' ? p.filtros.owner : '', p.filtros.origem || '', '', '', 0, JSON.stringify(p.filtros)]);
        return { texto: `Grupo "${p.nome}" criado.`, grupo_id: id };
    }
    if (acao.tipo === 'criar_template') {
        const wabaId = process.env.META_WABA_ID, token = process.env.META_WA_ACCESS_TOKEN;
        if (!wabaId || !token) throw new Error('WhatsApp não configurado no servidor.');
        const r = await fetch(`https://graph.facebook.com/v20.0/${wabaId}/message_templates`, {
            method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: p.nome, language: 'pt_BR', category: p.categoria, components: componentesDoTemplate(p) })
        });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error?.error_user_msg || j.error?.message || 'A Meta recusou o template.');
        return { texto: `Template "${p.nome}" enviado para aprovação (status: ${j.status || 'em análise'}).` };
    }
    if (acao.tipo === 'mover_leads' || acao.tipo === 'etiquetar') {
        const alvo = (await agenteLerLeads()).filter(l => leadPassaFiltro(l, limparFiltros(p.filtros)));
        if (!alvo.length) return { texto: 'Nenhum lead bate mais com esses filtros. Nada mudou.' };
        if (acao.tipo === 'mover_leads') {
            if (!ETAPAS_QUE_O_AGENTE_MOVE.includes(p.para_etapa)) throw new Error('Etapa não permitida.');
            const limpa = p.para_etapa === 'col-perdido' ? ', qualificado_em = NULL' : '';
            for (let i = 0; i < alvo.length; i += 90) {
                const ids = alvo.slice(i, i + 90).map(l => l.id);
                await queryD1(`UPDATE leads SET column_id = ?${limpa} WHERE id IN (${ids.map(() => '?').join(',')})`, [p.para_etapa, ...ids]);
            }
            return { texto: `${alvo.length} leads movidos para ${ETAPAS[p.para_etapa]}.`, total: alvo.length };
        }
        const grupos = new Map();
        for (const l of alvo) {
            const tags = agenteParseTags(l.tags);
            if (tags.includes(p.etiqueta)) continue;
            const novo = [...tags, p.etiqueta].join(',');
            if (!grupos.has(novo)) grupos.set(novo, []);
            grupos.get(novo).push(l.id);
        }
        let n = 0;
        for (const [novo, ids] of grupos) {
            for (let i = 0; i < ids.length; i += 90) {
                const lote = ids.slice(i, i + 90);
                await queryD1(`UPDATE leads SET tags = ? WHERE id IN (${lote.map(() => '?').join(',')})`, [novo, ...lote]);
                n += lote.length;
            }
        }
        return { texto: `Etiqueta colocada em ${n} leads${alvo.length - n ? ` (${alvo.length - n} já tinham)` : ''}.`, total: n };
    }
    if (acao.tipo === 'abrir_disparo') {
        let grupoId = p.grupo_id;
        if (!grupoId && p.grupo_acao_id) {
            const g = await queryD1('SELECT id, tipo, status, params, resultado FROM ai_agente_acoes WHERE id = ?', [p.grupo_acao_id]);
            const ga = g && g[0];
            if (ga && ga.status === 'feito') grupoId = JSON.parse(ga.resultado || '{}').grupo_id;
            else if (ga) {
                const r = await agenteExecutarAcao({ ...ga, params: JSON.parse(ga.params || '{}') }, usuario);
                await queryD1("UPDATE ai_agente_acoes SET status = 'feito', resultado = ?, executado_por = ?, executado_em = CURRENT_TIMESTAMP WHERE id = ?", [JSON.stringify(r), usuario, ga.id]);
                grupoId = r.grupo_id;
            }
        }
        if (!grupoId) throw new Error('O grupo desse disparo não existe mais.');
        return { texto: 'Tela de disparo aberta.', abrir: { tela: 'campanhas', grupo_id: grupoId, template: p.template || null } };
    }
    if (acao.tipo === 'abrir_tela') return { texto: '', abrir: { tela: p.tela } };
    throw new Error('Ação desconhecida.');
}

// Edição do template proposto (antes de mandar pra Meta): mesmas regras da proposta.
app.patch('/api/agente/acoes/:id', async (req, res) => {
    try {
        await agenteTabelas();
        const rows = await queryD1('SELECT * FROM ai_agente_acoes WHERE id = ?', [req.params.id]);
        const acao = rows && rows[0];
        if (!acao) return res.status(404).json({ error: 'Ação não encontrada.' });
        if (acao.tipo !== 'criar_template') return res.status(400).json({ error: 'Só o template pode ser editado.' });
        if (acao.status === 'feito') return res.status(409).json({ error: 'Esse template já foi enviado para a Meta.' });
        const v = validarTemplate(req.body || {});
        if (!v.ok) return res.status(400).json({ error: v.motivo });
        let antigo = {};
        try { antigo = JSON.parse(acao.params || '{}'); } catch (e) { /* segue */ }
        const t = antigo.motivo ? { ...v.template, motivo: antigo.motivo } : v.template;
        const resumo = `Enviar o template "${t.nome}" para aprovação da Meta (${t.categoria === 'UTILITY' ? 'utilidade' : 'marketing'})`;
        await queryD1("UPDATE ai_agente_acoes SET params = ?, resumo = ?, status = 'pendente', resultado = NULL WHERE id = ?", [JSON.stringify(t), resumo, acao.id]);
        res.json({ success: true, params: t, resumo });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao salvar o template.' }); }
});

app.post('/api/agente/acoes/:id/executar', async (req, res) => {
    try {
        await agenteTabelas();
        const rows = await queryD1('SELECT * FROM ai_agente_acoes WHERE id = ?', [req.params.id]);
        const acao = rows && rows[0];
        if (!acao) return res.status(404).json({ error: 'Ação não encontrada.' });
        const repetivel = acao.tipo === 'abrir_tela' || acao.tipo === 'abrir_disparo';
        if (acao.status === 'feito' && !repetivel) return res.status(409).json({ error: 'Essa ação já foi feita.' });
        const usuario = req.user?.username || null;
        const r = await agenteExecutarAcao({ ...acao, params: JSON.parse(acao.params || '{}') }, usuario);
        await queryD1("UPDATE ai_agente_acoes SET status = 'feito', resultado = ?, executado_por = ?, executado_em = CURRENT_TIMESTAMP WHERE id = ?", [JSON.stringify(r), usuario, acao.id]);
        res.json({ success: true, resultado: r });
    } catch (e) {
        console.error('agente acao:', e.message);
        await queryD1("UPDATE ai_agente_acoes SET status = 'erro', resultado = ? WHERE id = ?", [JSON.stringify({ texto: e.message }), req.params.id]).catch(() => {});
        res.status(400).json({ error: e.message || 'Não foi possível fazer essa ação.' });
    }
});

// ============================================================================
// PRÉVIA DE LINK (cartão com imagem, título e descrição do site dentro do balão)
// Lê só as tags og:/twitter:/<title> do começo da página. Cache de 7 dias no D1.
// Só http/https em endereço público (não deixa o servidor abrir rede interna).
// ============================================================================
let linkPreviewTabelaOk = false;
async function linkPreviewTabela() {
    if (linkPreviewTabelaOk) return;
    await queryD1('CREATE TABLE IF NOT EXISTS link_previews (url TEXT PRIMARY KEY, data TEXT, fetched_at TEXT)');
    linkPreviewTabelaOk = true;
}
function linkPreviewHostPrivado(host) {
    const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
    if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
        const [a, b] = h.split('.').map(Number);
        return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
    }
    if (h.includes(':')) return true; // IPv6 literal: não precisa
    return false;
}
async function linkPreviewEnderecoPublico(host) {
    if (linkPreviewHostPrivado(host)) return false;
    try {
        const dns = await import('node:dns');
        const ips = await dns.promises.lookup(host, { all: true });
        return ips.length > 0 && ips.every(ip => ip.family === 4 ? !linkPreviewHostPrivado(ip.address) : !/^(::1?|f[cd]|fe8|::ffff:)/i.test(ip.address));
    } catch (e) { return false; }
}
function linkPreviewDecode(s) {
    return String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&#(\d+);/g, (m, n) => { try { return String.fromCodePoint(Number(n)); } catch (e) { return m; } })
        .replace(/&#x([0-9a-f]+);/gi, (m, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch (e) { return m; } })
        .replace(/\s+/g, ' ').trim();
}
function linkPreviewMeta(html, nomes) {
    for (const nome of nomes) {
        const re1 = new RegExp('<meta[^>]+(?:property|name)\\s*=\\s*["\']' + nome + '["\'][^>]*content\\s*=\\s*["\']([^"\']*)', 'i');
        const re2 = new RegExp('<meta[^>]+content\\s*=\\s*["\']([^"\']*)["\'][^>]*(?:property|name)\\s*=\\s*["\']' + nome + '["\']', 'i');
        const m = re1.exec(html) || re2.exec(html);
        if (m && m[1].trim()) return linkPreviewDecode(m[1]);
    }
    return '';
}
async function linkPreviewBuscar(urlTxt) {
    let url = new URL(urlTxt);
    for (let salto = 0; salto < 4; salto++) {
        if (!/^https?:$/.test(url.protocol)) return null;
        if (!(await linkPreviewEnderecoPublico(url.hostname))) return null;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 6000);
        let r;
        try {
            r = await fetch(url.href, { redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; facebookexternalhit/1.1; +http://www.facebook.com/externalhit_uatext.php)', 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'pt-BR,pt;q=0.9' } });
        } finally { clearTimeout(timer); }
        if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { url = new URL(r.headers.get('location'), url); continue; }
        if (!r.ok || !/text\/html|xhtml/i.test(r.headers.get('content-type') || '')) return null;
        // Lê no máximo 400 KB: as tags ficam no <head>.
        const reader = r.body.getReader();
        let bytes = 0; const partes = [];
        while (bytes < 400000) {
            const { done, value } = await reader.read();
            if (done) break;
            partes.push(value); bytes += value.length;
            if (Buffer.concat(partes.map(p => Buffer.from(p))).toString('utf8').includes('</head>')) break;
        }
        try { reader.cancel(); } catch (e) { /* ok */ }
        const html = Buffer.concat(partes.map(p => Buffer.from(p))).toString('utf8');
        const titulo = linkPreviewMeta(html, ['og:title', 'twitter:title']) || linkPreviewDecode((/<title[^>]*>([^<]*)<\/title>/i.exec(html) || [])[1]);
        const descricao = linkPreviewMeta(html, ['og:description', 'twitter:description', 'description']);
        let imagem = linkPreviewMeta(html, ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src']);
        if (imagem) { try { imagem = new URL(imagem, url).href; if (!/^https:/.test(imagem)) imagem = ''; } catch (e) { imagem = ''; } }
        const site = linkPreviewMeta(html, ['og:site_name']) || url.hostname.replace(/^www\./, '');
        if (!titulo && !descricao && !imagem) return null;
        return { titulo: titulo.slice(0, 200), descricao: descricao.slice(0, 300), imagem: imagem.slice(0, 1000), site: site.slice(0, 100), url: url.href };
    }
    return null;
}
app.get('/api/link-preview', async (req, res) => {
    const urlTxt = String(req.query.url || '').trim().slice(0, 2000);
    let url;
    try { url = new URL(urlTxt); } catch (e) { return res.status(400).json({ error: 'Link inválido.' }); }
    if (!/^https?:$/.test(url.protocol)) return res.status(400).json({ error: 'Link inválido.' });
    try {
        await linkPreviewTabela();
        const rows = await queryD1('SELECT data, fetched_at FROM link_previews WHERE url = ?', [url.href]);
        const r0 = rows && rows[0];
        const idadeMs = r0 ? Date.now() - Date.parse(String(r0.fetched_at).replace(' ', 'T') + 'Z') : Infinity;
        // Achou: guarda 7 dias. Não achou: tenta de novo depois de 1 dia.
        if (r0 && idadeMs < (r0.data ? 7 : 1) * 86400000) {
            res.set('Cache-Control', 'private, max-age=86400');
            return res.json({ preview: r0.data ? JSON.parse(r0.data) : null });
        }
        let preview = null;
        try { preview = await linkPreviewBuscar(url.href); } catch (e) { preview = null; }
        await queryD1(
            "INSERT INTO link_previews (url, data, fetched_at) VALUES (?, ?, datetime('now')) ON CONFLICT(url) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at",
            [url.href, preview ? JSON.stringify(preview) : null]
        );
        res.set('Cache-Control', 'private, max-age=86400');
        res.json({ preview });
    } catch (e) {
        console.error('link-preview', e);
        res.status(500).json({ error: 'Não deu para ler o site.' });
    }
});

// ============================================================================
// PERFIL DO LEAD PELA CONVERSA (interesse, dúvidas, situação, resumo)
// A IA lê a conversa inteira (perfil-lead.js monta o texto com quem falou o quê)
// e grava em lead_perfil_ia. O tick pega as conversas que mudaram há 10+ min.
// Se só entraram mensagens automáticas (follow-up, programada) desde a última
// leitura, não gasta IA: só marca como lida até ali.
// ============================================================================
let perfilTabelaOk = false;
async function perfilTabela() {
    if (perfilTabelaOk) return;
    await queryD1(`CREATE TABLE IF NOT EXISTS lead_perfil_ia (
        lead_id TEXT PRIMARY KEY, telefone TEXT, interesse TEXT, outros_interesses TEXT, duvidas TEXT,
        perguntas TEXT, situacao TEXT, resumo TEXT, msgs_ate TEXT, updated_at TEXT)`);
    perfilTabelaOk = true;
}
const PERFIL_LOTE = 12;
const PERFIL_ETAPA_NOME = { 'col-entrada': 'Entrada', 'col-contatado': 'Em conversa', 'col-descoberta': 'Descoberta', 'col-orcado': 'Valor apresentado', 'col-negociando': 'Negociando', 'col-agendado': 'Agendado', 'col-ganho': 'Ganho', 'col-perdido': 'Follow Up' };

async function perfilChamarIA(sistema, usuario) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) { const e = new Error('GEMINI_API_KEY não configurada.'); e.parar = true; throw e; }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 40000);
    try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${COPILOT_MODEL}:generateContent`, {
            method: 'POST', signal: ctrl.signal,
            headers: { 'Content-Type': 'application/json', 'X-goog-api-key': apiKey },
            body: JSON.stringify({
                systemInstruction: { parts: [{ text: sistema }] },
                contents: [{ role: 'user', parts: [{ text: usuario }] }],
                generationConfig: { temperature: 0.2, maxOutputTokens: 4096, responseMimeType: 'application/json', responseSchema: PERFIL_ESQUEMA },
            }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
            const e = new Error((j.error && j.error.message) || ('Gemini ' + r.status));
            // Cota/instabilidade: para o lote e tenta no próximo tick sem marcar nada.
            if (r.status === 429 || r.status >= 500) e.parar = true;
            throw e;
        }
        const texto = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
        return validarPerfil(texto);
    } finally { clearTimeout(timer); }
}

async function perfilGravar(lead, perfil, msgsAte) {
    await queryD1(
        `INSERT INTO lead_perfil_ia (lead_id, telefone, interesse, outros_interesses, duvidas, perguntas, situacao, resumo, msgs_ate, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(lead_id) DO UPDATE SET telefone = excluded.telefone, interesse = excluded.interesse, outros_interesses = excluded.outros_interesses,
           duvidas = excluded.duvidas, perguntas = excluded.perguntas, situacao = excluded.situacao, resumo = excluded.resumo,
           msgs_ate = excluded.msgs_ate, updated_at = excluded.updated_at`,
        [lead.id, lead.telefone || '', perfil.interesse || '', JSON.stringify(perfil.outros_interesses || []), JSON.stringify(perfil.duvidas || []),
         JSON.stringify(perfil.perguntas || []), perfil.situacao || null, perfil.resumo || '', msgsAte || null]
    );
}

// Lê a conversa de um lead e grava o perfil. Retorna 'ia' | 'sem_ia' | 'sem_conversa'.
async function perfilClassificarLead(lead, anterior, forcar = false) {
    const variantes = [...buildPhoneVariants(String(lead.telefone || ''))];
    if (!variantes.length || !lead.telefone) return 'sem_conversa';
    const msgs = await queryD1(`SELECT direction, message, timestamp, sent_by, referral FROM wa_messages WHERE phone IN (${variantes.map(() => '?').join(',')}) ORDER BY timestamp ASC`, variantes) || [];
    if (!msgs.length) {
        await perfilGravar(lead, { interesse: '', outros_interesses: [], duvidas: [], perguntas: [], situacao: null, resumo: '' }, lead.last_msg_at);
        return 'sem_conversa';
    }
    const ultima = msgs[msgs.length - 1].timestamp;
    if (!forcar && anterior && anterior.msgs_ate && anterior.situacao) {
        const novas = msgs.filter(m => String(m.timestamp) > String(anterior.msgs_ate));
        const soAutomaticas = novas.length && novas.every(m => m.direction === 'out' && ['followup', 'programada'].includes(m.sent_by));
        if (soAutomaticas) {
            await queryD1('UPDATE lead_perfil_ia SET msgs_ate = ? WHERE lead_id = ?', [ultima > (lead.last_msg_at || '') ? ultima : lead.last_msg_at, lead.id]);
            return 'sem_ia';
        }
    }
    const semResposta = perfilSemResposta(msgs);
    if (semResposta) { await perfilGravar(lead, semResposta, ultima > (lead.last_msg_at || '') ? ultima : lead.last_msg_at); return 'sem_ia'; }
    let anuncio = '';
    for (const m of msgs) {
        if (!m.referral) continue;
        try { const r = JSON.parse(m.referral); anuncio = [r.headline, r.body].filter(Boolean).join(' — ').slice(0, 200); } catch (e) { /* segue */ }
        if (anuncio) break;
    }
    const hoje = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const { sistema, usuario } = perfilMontarPrompt({ lead, etapaNome: PERFIL_ETAPA_NOME[lead.column_id], anuncio, mensagens: msgs, hoje });
    const perfil = await perfilChamarIA(sistema, usuario);
    await perfilGravar(lead, perfil, ultima > (lead.last_msg_at || '') ? ultima : lead.last_msg_at);
    return 'ia';
}

async function perfilGetConfig() {
    try {
        const r = await queryD1("SELECT value FROM crm_settings WHERE key = 'perfil_ia_config'");
        if (r && r[0] && r[0].value) return { ativo: true, ...JSON.parse(r[0].value) };
    } catch (e) { /* padrão */ }
    return { ativo: true };
}

const PERFIL_SELECT = `SELECT l.id, l.nome, l.telefone, l.origem, l.column_id, l.tags, l.orcamento, l.notas, l.last_msg_at, p.msgs_ate, p.situacao
    FROM leads l LEFT JOIN lead_perfil_ia p ON p.lead_id = l.id`;
const PERFIL_PENDENTE = `l.telefone IS NOT NULL AND l.telefone != '' AND l.last_msg_at IS NOT NULL
    AND (p.lead_id IS NULL OR p.msgs_ate IS NULL OR p.msgs_ate < l.last_msg_at)`;

async function perfilLeadTick() {
    const cfg = await perfilGetConfig();
    if (!cfg.ativo) return { skipped: 'inativo' };
    await perfilTabela();
    // Espera a conversa assentar 10 min, pra não ler no meio de um papo.
    const corte = flowDbTime(-10 * 60000);
    const fila = await queryD1(`${PERFIL_SELECT} WHERE ${PERFIL_PENDENTE} AND l.last_msg_at <= ? ORDER BY l.last_msg_at DESC LIMIT ${PERFIL_LOTE}`, [corte]) || [];
    if (!fila.length) return { lidos: 0 };
    let ia = 0, semIa = 0, erros = 0, parou = false;
    await Promise.all(fila.map(async (lead) => {
        if (parou) return;
        try {
            const r = await perfilClassificarLead(lead, lead.msgs_ate ? { msgs_ate: lead.msgs_ate, situacao: lead.situacao } : null);
            if (r === 'ia') ia++; else semIa++;
        } catch (e) {
            erros++;
            if (e.parar) { parou = true; return; }
            // Erro que não é de cota (resposta estranha etc.): marca como lido até aqui
            // pra não travar a fila; volta a ler quando chegar mensagem nova.
            console.error('perfil do lead', lead.id, e.message);
            try { await queryD1('INSERT INTO lead_perfil_ia (lead_id, telefone, msgs_ate, updated_at) VALUES (?, ?, ?, datetime(\'now\')) ON CONFLICT(lead_id) DO UPDATE SET msgs_ate = excluded.msgs_ate', [lead.id, lead.telefone || '', lead.last_msg_at]); } catch (e2) { /* segue */ }
        }
    }));
    return { lidos: ia, sem_ia: semIa, erros, parou };
}

async function perfilStatus() {
    await perfilTabela();
    const [t] = await queryD1(`SELECT
        (SELECT count(*) FROM leads l WHERE l.telefone IS NOT NULL AND l.telefone != '' AND l.last_msg_at IS NOT NULL) AS com_conversa,
        (SELECT count(*) FROM lead_perfil_ia WHERE situacao IS NOT NULL) AS lidos,
        (SELECT count(*) FROM leads l LEFT JOIN lead_perfil_ia p ON p.lead_id = l.id WHERE ${PERFIL_PENDENTE}) AS na_fila`) || [{}];
    return t || {};
}

app.get('/api/perfil-leads/status', async (req, res) => {
    try { res.json(await perfilStatus()); } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao ler o status.' }); }
});

app.get('/api/perfil-leads/resumo', async (req, res) => {
    try {
        await perfilTabela();
        const dias = Math.max(0, Math.min(3650, Number(req.query.dias) || 0));
        const perfis = dias
            ? await queryD1("SELECT p.interesse, p.situacao, p.duvidas, p.perguntas FROM lead_perfil_ia p JOIN leads l ON l.id = p.lead_id WHERE l.last_msg_at >= ?", [flowDbTime(-dias * 86400000)])
            : await queryD1('SELECT interesse, situacao, duvidas, perguntas FROM lead_perfil_ia');
        res.json({ ...resumirPerfis(perfis || []), status: await perfilStatus() });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao montar o resumo.' }); }
});

app.get('/api/perfil-leads/lead/:id', async (req, res) => {
    try {
        await perfilTabela();
        const r = await queryD1('SELECT * FROM lead_perfil_ia WHERE lead_id = ?', [req.params.id]);
        const p = r && r[0];
        if (!p || !p.situacao) return res.json({ perfil: null });
        const ler = (v) => { try { return JSON.parse(v || '[]'); } catch (e) { return []; } };
        res.json({ perfil: { interesse: p.interesse, outros_interesses: ler(p.outros_interesses), duvidas: ler(p.duvidas), perguntas: ler(p.perguntas), situacao: p.situacao, situacao_nome: PERFIL_SITUACOES[p.situacao] || '', resumo: p.resumo, atualizado: p.updated_at } });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro ao ler o perfil.' }); }
});

// Reler agora (botão na ficha do lead).
app.post('/api/perfil-leads/lead/:id/reler', async (req, res) => {
    try {
        await perfilTabela();
        const r = await queryD1(`${PERFIL_SELECT} WHERE l.id = ?`, [req.params.id]);
        if (!r || !r[0]) return res.status(404).json({ error: 'Lead não encontrado.' });
        const resultado = await perfilClassificarLead(r[0], null, true);
        res.json({ success: true, resultado });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Não deu para ler a conversa agora.' }); }
});

// Linha do tempo estruturada do lead (quem iniciou/finalizou atendimento,
// abriu orçamento, mudou de etapa, recontatou, etc.) — separado das notas
// manuais, que continuam em leads.notas.
app.get('/api/leads/:id/events', async (req, res) => {
    try {
        const rows = await queryD1(
            'SELECT id, tipo, actor, detalhe, created_at FROM crm_lead_events WHERE lead_id = ? ORDER BY created_at DESC LIMIT 100',
            [req.params.id]
        );
        res.json({ events: rows || [] });
    } catch (e) {
        console.error('leads/:id/events:', e.message);
        res.status(500).json({ error: 'Erro interno.' });
    }
});

// Comentário manual do atendente na linha do tempo do lead (tipo='comentario').
app.post('/api/leads/:id/events', async (req, res) => {
    try {
        const texto = String((req.body && req.body.texto) || '').trim();
        if (!texto) return res.status(400).json({ error: 'Comentário vazio.' });
        if (texto.length > 2000) return res.status(400).json({ error: 'Comentário muito longo (máx. 2000 caracteres).' });
        const id = 'ev-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        const actor = req.user?.username || null;
        await queryD1(
            'INSERT INTO crm_lead_events (id, lead_id, tipo, actor, detalhe) VALUES (?, ?, ?, ?, ?)',
            [id, req.params.id, 'comentario', actor, texto]
        );
        res.status(201).json({
            event: { id, tipo: 'comentario', actor, detalhe: texto, created_at: new Date().toISOString().slice(0, 19).replace('T', ' ') }
        });
    } catch (e) {
        console.error('POST leads/:id/events:', e.message);
        res.status(500).json({ error: 'Erro ao salvar comentário.' });
    }
});

// Remove um comentário. Só comentários (nunca eventos do sistema) e só o autor
// ou um admin.
app.delete('/api/leads/:id/events/:eventId', async (req, res) => {
    try {
        const rows = await queryD1(
            'SELECT actor, tipo FROM crm_lead_events WHERE id = ? AND lead_id = ?',
            [req.params.eventId, req.params.id]
        );
        const ev = rows && rows[0];
        if (!ev) return res.status(404).json({ error: 'Comentário não encontrado.' });
        if (ev.tipo !== 'comentario') return res.status(400).json({ error: 'Só comentários podem ser removidos.' });
        const isAdmin = req.user?.role === 'admin';
        if (!isAdmin && ev.actor !== req.user?.username) {
            return res.status(403).json({ error: 'Só o autor ou um admin pode remover.' });
        }
        await queryD1('DELETE FROM crm_lead_events WHERE id = ?', [req.params.eventId]);
        res.json({ success: true });
    } catch (e) {
        console.error('DELETE leads/:id/events:', e.message);
        res.status(500).json({ error: 'Erro ao remover comentário.' });
    }
});

app.get('/api/leads/:id/followup', async (req, res) => {
    try {
        const rows = await queryD1("SELECT * FROM crm_followup_runs WHERE lead_id = ? ORDER BY updated_at DESC LIMIT 1", [req.params.id]);
        res.json({ run: (rows && rows[0]) || null });
    } catch (e) { res.status(500).json({ error: 'Erro interno.' }); }
});

app.post('/api/leads/:id/followup/stop', async (req, res) => {
    try {
        await queryD1("UPDATE crm_followup_runs SET status = 'parado', updated_at = CURRENT_TIMESTAMP WHERE lead_id = ? AND status IN ('agendado','enviando')", [req.params.id]);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: 'Erro interno.' }); }
});

app.post('/api/leads/:id/followup/start', async (req, res) => {
    try {
        const lr = await queryD1('SELECT * FROM leads WHERE id = ?', [req.params.id]);
        const lead = lr && lr[0];
        if (!lead) return res.status(404).json({ error: 'Lead não encontrado.' });
        const open = await queryD1("SELECT id FROM crm_followup_runs WHERE lead_id = ? AND status IN ('agendado','enviando') LIMIT 1", [lead.id]);
        if (open && open[0]) return res.json({ success: true, already: true });
        const vph = phoneVariants(lead.telefone || '');
        const vp = vph.map(() => '?').join(', ');
        const lastOut = await queryD1(`SELECT timestamp FROM wa_messages WHERE direction = 'out' AND phone IN (${vp}) ORDER BY timestamp DESC LIMIT 1`, vph);
        const lastIn = await queryD1(`SELECT timestamp FROM wa_messages WHERE direction = 'in' AND phone IN (${vp}) ORDER BY timestamp DESC LIMIT 1`, vph);
        const anchor = (lastOut && lastOut[0] && lastOut[0].timestamp) || flowDbTime();
        const runId = 'fu-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        await queryD1(
            'INSERT INTO crm_followup_runs (id, lead_id, phone, origem, step_idx, status, anchor_out_ts, last_inbound_ts, next_send_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)',
            [runId, lead.id, lead.telefone || '', 'manual:' + ((req.user && req.user.username) || '?'), 'agendado', anchor, (lastIn && lastIn[0] && lastIn[0].timestamp) || null, flowDbTime()]);
        res.json({ success: true, id: runId });
    } catch (e) { console.error(e); res.status(500).json({ error: 'Erro interno.' }); }
});

// ==========================================
// BRIEFING DO GESTOR (checklist diária de tráfego)
// ==========================================
// Junta num lugar só o que a checklist do gestor de tráfego manda conferir todo
// dia: leads da noite, agenda, follow-ups, conversas esperando resposta, gasto,
// CPL/CPC/CPM/CTR por campanha e por criativo, fadiga, funil e ROAS.
// Sai em dois momentos (manhã e fim do dia) como push pra quem está em
// GESTOR_BRIEFING_USUARIOS, e fica em /api/gestor/briefing — que o Apps Script
// da planilha de checklist (scripts/checklist-gestor.gs) consome pra marcar
// sozinho os itens que os dados confirmam.
// Nada aqui pausa, escala ou mexe em campanha: só aponta. A decisão é do gestor.

function gestorDiaSP(offsetDias = 0) {
    return new Date(Date.now() + offsetDias * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}
function gestorSomaDias(dia, n) {
    const d = new Date(`${dia}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
}
// Brasília fica em UTC-3 o ano todo (sem horário de verão desde 2019) e o D1
// grava em UTC — então "dia X às H:00 em SP" é H+3 em UTC.
function gestorUtcDe(diaSP, hora = 0) {
    const d = new Date(`${diaSP}T00:00:00Z`);
    d.setUTCHours(hora + 3);
    return d.toISOString().slice(0, 19).replace('T', ' ');
}
function gestorDiaSPDe(ts) {
    const d = followupParseTs(ts);
    return d ? d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) : null;
}
function gestorHoraSP() {
    return Number(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' }));
}

function gestorAgrega(linhas) {
    const t = linhas.reduce((s, r) => {
        s.gasto += _num(r.spend);
        s.impressoes += _num(r.impressions);
        s.cliques += _num(r.clicks);
        s.alcance += _num(r.reach);
        s.resultados += _num(r.msg_started) + _num(r.leads_form);
        return s;
    }, { gasto: 0, impressoes: 0, cliques: 0, alcance: 0, resultados: 0 });
    const r2 = n => Math.round(n * 100) / 100;
    return {
        gasto: r2(t.gasto), impressoes: t.impressoes, cliques: t.cliques, alcance: t.alcance, resultados: t.resultados,
        cpc: t.cliques ? r2(t.gasto / t.cliques) : null,
        cpm: t.impressoes ? r2(t.gasto / t.impressoes * 1000) : null,
        ctr: t.impressoes ? r2(t.cliques / t.impressoes * 100) : null,
        // Alcance da Meta vem por dia; somado, dá a frequência média diária — não a da janela.
        frequencia: t.alcance ? r2(t.impressoes / t.alcance) : null,
        custo_resultado: t.resultados ? r2(t.gasto / t.resultados) : null
    };
}

const gestorBRL = v => v == null ? '—' : 'R$ ' + Number(v).toFixed(2).replace('.', ',');
const gestorPct = v => v == null ? '—' : `${Number(v).toFixed(1).replace('.', ',')}%`;
function gestorVar(atual, base) {
    if (atual == null || !base) return null;
    return Math.round((atual - base) / base * 1000) / 10;
}
const gestorSeta = v => v == null ? '' : ` (${v > 0 ? '+' : ''}${String(v).replace('.', ',')}%)`;

async function gestorBriefing({ momento } = {}) {
    if (momento !== 'manha' && momento !== 'tarde') momento = gestorHoraSP() < 13 ? 'manha' : 'tarde';
    await ensureAdTables();

    const hoje = gestorDiaSP();
    const ontem = gestorSomaDias(hoje, -1);
    // Dia de referência: de manhã, ontem (dia fechado); no fim do dia, hoje.
    const ref = momento === 'manha' ? ontem : hoje;
    const mesIni = hoje.slice(0, 8) + '01';
    const mesAntIni = gestorSomaDias(mesIni, -1).slice(0, 8) + '01';
    const diasNoMes = Number(gestorSomaDias(gestorSomaDias(mesIni, 32).slice(0, 8) + '01', -1).slice(8, 10));
    // Mesmo trecho do mês anterior (dia 1 até o dia de hoje), pra comparar mês a mês sem distorcer.
    const mesAntAte = [gestorSomaDias(mesAntIni, Number(hoje.slice(8, 10)) - 1), gestorSomaDias(mesIni, -1)].sort()[0];
    const desde = [mesAntIni, gestorSomaDias(ref, -14)].sort()[0];

    const alertas = [];
    const sugestoes = [];
    const checklist = {};
    const marca = (chaves, nota = '') => { for (const k of [].concat(chaves)) checklist[k] = { ok: true, nota }; };

    // ---- 1) Garante números da Meta recentes (o sync normal roda a cada 6h) ----
    const cfg = metaAdsConfig();
    let ultimoSync = null;
    try {
        const r = await queryD1("SELECT value FROM crm_settings WHERE key = 'marketing_sync_last_run'");
        ultimoSync = r && r[0] ? JSON.parse(r[0].value || 'null') : null;
    } catch (e) {}
    const syncIdadeMs = ultimoSync && ultimoSync.at ? Date.now() - new Date(ultimoSync.at).getTime() : Infinity;
    if (cfg.ok && !_mktSyncRunning && syncIdadeMs > 2 * 3600000) {
        _mktSyncRunning = true;
        try {
            const s = await syncMetaMarketing({ days: 3 });
            ultimoSync = { at: new Date().toISOString(), ...s };
        } catch (e) {
            alertas.push(`Sync com a Meta falhou (${e.message}) — números de anúncio podem estar desatualizados.`);
        } finally {
            _mktSyncRunning = false;
        }
    } else if (ultimoSync && ultimoSync.erro) {
        // marketingSyncTick grava o erro no lugar do resultado — sem isso o briefing
        // mostraria R$ 0,00 como se as campanhas tivessem parado de gastar.
        alertas.push(/ads_read|ads_management/.test(ultimoSync.erro)
            ? 'Sync com a Meta falhando: o token não tem permissão ads_read na conta de anúncios — gerar um token novo com essa permissão.'
            : `Sync com a Meta falhando: ${ultimoSync.erro}`);
    }
    try {
        const r = await queryD1("SELECT value FROM crm_settings WHERE key = 'meta_leads_last_run'");
        const lf = r && r[0] ? JSON.parse(r[0].value || 'null') : null;
        // O erro gravado fica lá depois de desligar — só vale enquanto a busca está ligada.
        if (metaLeadsConfig().ok && lf && lf.erro) alertas.push(`Formulários da Meta não estão entrando no CRM: ${lf.erro}`);
    } catch (e) {}

    // ---- 2) Tudo que vem do D1 de uma vez ----
    const fimDeHojeUtc = gestorUtcDe(gestorSomaDias(hoje, 1));
    const [insights, anuncios, campanhasMeta, leads, fuRows, aguardRows, orcadoRows] = await Promise.all([
        queryD1('SELECT date, ad_id, campaign_id, spend, impressions, clicks, reach, msg_started, leads_form FROM ad_insights_daily WHERE date >= ?', [desde]),
        queryD1('SELECT id, campaign_id, name, status, adset_destino FROM ad_ads', []),
        queryD1('SELECT id, name, status FROM ad_campaigns', []),
        queryD1(
            `SELECT id, nome, origem, column_id, created_at, ad_referral, qualificado_em, valor_recebido, orcamento
             FROM leads WHERE created_at >= ?`, [gestorUtcDe(desde)]),
        queryD1(
            `SELECT COUNT(*) AS total, SUM(CASE WHEN next_send_at < ? THEN 1 ELSE 0 END) AS hoje
             FROM crm_followup_runs WHERE status IN ('agendado','enviando')`, [fimDeHojeUtc]),
        queryD1(
            `SELECT nome, telefone, campaign_opt_out, last_msg_at FROM leads
             WHERE last_msg_direction = 'in' AND column_id NOT IN ('col-perdido','col-ganho') AND last_msg_at >= ?
             ORDER BY last_msg_at ASC`, [gestorUtcDe(gestorSomaDias(hoje, -7))]),
        queryD1("SELECT COUNT(*) AS n FROM leads WHERE column_id = 'col-orcado'", [])
    ]);

    const janela = (de, ate) => insights.filter(r => r.date >= de && r.date <= ate);
    const nomeCampanha = new Map(campanhasMeta.map(c => [String(c.id), c.name || `(campanha ${c.id})`]));
    const anuncioPorId = new Map(anuncios.map(a => [String(a.id), a]));

    // ---- 3) Leads do CRM, com atribuição à campanha pelo referral do anúncio ----
    const doAnuncio = l => !!l.ad_referral || /^Meta Ads/i.test(l.origem || '');
    const campanhaDoLead = l => {
        try {
            const refj = l.ad_referral ? JSON.parse(l.ad_referral) : null;
            const ad = refj && refj.source_id ? anuncioPorId.get(String(refj.source_id)) : null;
            return ad && ad.campaign_id ? String(ad.campaign_id) : '';
        } catch (e) { return ''; }
    };
    for (const l of leads) { l._dia = gestorDiaSPDe(l.created_at); l._camp = campanhaDoLead(l); }
    const leadsEntre = (de, ate, soAnuncio = true) => leads.filter(l => l._dia && l._dia >= de && l._dia <= ate && (!soAnuncio || doAnuncio(l)));
    const consultou = l => l.column_id === 'col-agendado' || l.column_id === 'col-ganho';

    const corteNoite = momento === 'manha' ? gestorUtcDe(ontem, 18) : gestorUtcDe(hoje, 0);
    const leadsNoite = leads.filter(l => String(l.created_at) >= corteNoite);
    const porOrigem = {};
    for (const l of leadsNoite) { const o = l.origem || 'Sem origem'; porOrigem[o] = (porOrigem[o] || 0) + 1; }
    marca('leads_noite', `${leadsNoite.length} lead(s)`);

    // ---- 4) Números da Meta: dia de referência x média dos 7 dias anteriores ----
    const dRef = gestorAgrega(janela(ref, ref));
    const d7 = gestorAgrega(janela(gestorSomaDias(ref, -7), gestorSomaDias(ref, -1)));
    const sem = gestorAgrega(janela(gestorSomaDias(ref, -6), ref));
    const semAnt = gestorAgrega(janela(gestorSomaDias(ref, -13), gestorSomaDias(ref, -7)));
    const mes = gestorAgrega(janela(mesIni, hoje));
    const mesAnt = gestorAgrega(janela(mesAntIni, mesAntAte));

    const leadsRef = leadsEntre(ref, ref);
    const leads7 = leadsEntre(gestorSomaDias(ref, -7), gestorSomaDias(ref, -1));
    const leadsSem = leadsEntre(gestorSomaDias(ref, -6), ref);
    const leadsSemAnt = leadsEntre(gestorSomaDias(ref, -13), gestorSomaDias(ref, -7));
    const leadsMes = leadsEntre(mesIni, hoje);
    const r2 = n => Math.round(n * 100) / 100;
    const cplRef = leadsRef.length ? r2(dRef.gasto / leadsRef.length) : null;
    const cpl7 = leads7.length ? r2(d7.gasto / leads7.length) : null;
    const cplSem = leadsSem.length ? r2(sem.gasto / leadsSem.length) : null;
    const cplSemAnt = leadsSemAnt.length ? r2(semAnt.gasto / leadsSemAnt.length) : null;
    const convSem = leadsSem.length ? r2(leadsSem.filter(consultou).length / leadsSem.length * 100) : null;
    const receitaMes = leadsMes.filter(l => l.column_id === 'col-ganho').reduce((s, l) => s + (leadPurchaseValueBRL(l) || 0), 0);
    const roasMes = mes.gasto ? r2(receitaMes / mes.gasto) : null;
    // Só confia nos números de anúncio se o sync trouxe dados até o dia que
    // interessa; senão os itens de tráfego ficam desmarcados na planilha.
    const ultimaDataMeta = insights.reduce((m, r) => r.date > m ? r.date : m, '');
    const temDadosMeta = !!ultimaDataMeta && ultimaDataMeta >= (momento === 'manha' ? ref : ontem);
    if (!temDadosMeta) {
        alertas.push(ultimaDataMeta
            ? `Dados da Meta parados em ${ultimaDataMeta.split('-').reverse().join('/')} — métricas de anúncio não conferidas.`
            : 'Nenhum dado da Meta no banco — métricas de anúncio não conferidas.');
    }

    // ---- 5) Campanhas (últimos 7 dias até o dia de referência) ----
    const semDe = gestorSomaDias(ref, -6);
    const porCampanha = new Map();
    const bucket = id => {
        if (!porCampanha.has(id)) porCampanha.set(id, { id, nome: nomeCampanha.get(id) || `(campanha ${id})`, linhas: [], leads: 0, consultas: 0, receita: 0 });
        return porCampanha.get(id);
    };
    for (const r of janela(semDe, ref)) bucket(String(r.campaign_id || '')).linhas.push(r);
    for (const l of leadsSem) {
        if (!l._camp) continue;
        const b = bucket(l._camp);
        b.leads++;
        if (consultou(l)) b.consultas++;
        if (l.column_id === 'col-ganho') b.receita += leadPurchaseValueBRL(l) || 0;
    }
    const statusCampanha = new Map(campanhasMeta.map(c => [String(c.id), c.status]));
    const campanhas = [...porCampanha.values()].map(b => {
        const a = gestorAgrega(b.linhas);
        // Nem todo resultado da Meta vira lead no CRM (formulário instantâneo,
        // Direct do Instagram, outro número de WhatsApp) e nem todo lead do CRM
        // a Meta conta — o maior dos dois é o que dá pra comparar entre campanhas.
        const leadsTotal = Math.max(b.leads, a.resultados);
        return {
            id: b.id, nome: b.nome, status: statusCampanha.get(b.id) || '', gasto: a.gasto, resultados_meta: a.resultados, ctr: a.ctr,
            leads: b.leads, leads_total: leadsTotal, consultas: b.consultas, receita: r2(b.receita),
            cpl: leadsTotal ? r2(a.gasto / leadsTotal) : null,
            custo_consulta: b.consultas ? r2(a.gasto / b.consultas) : null
        };
    }).filter(c => c.gasto > 0 || c.leads > 0).sort((a, b) => b.gasto - a.gasto);

    const somaLeadsCamp = campanhas.reduce((s, c) => s + c.leads_total, 0);
    const cplMedioSem = somaLeadsCamp ? r2(campanhas.reduce((s, c) => s + c.gasto, 0) / somaLeadsCamp) : null;
    // Escalar/reduzir/pausar só faz sentido pra campanha que está rodando.
    const comCpl = campanhas.filter(c => c.cpl != null && c.leads_total >= 3 && c.status === 'ACTIVE');

    const DESTINOS = {
        WHATSAPP: 'WhatsApp', INSTAGRAM_DIRECT: 'Direct do Instagram', MESSENGER: 'Messenger',
        MESSAGING_INSTAGRAM_DIRECT_MESSENGER: 'Direct do Instagram e Messenger',
        MESSAGING_MESSENGER_WHATSAPP: 'Messenger e WhatsApp',
        MESSAGING_INSTAGRAM_DIRECT_MESSENGER_WHATSAPP: 'Direct, Messenger e WhatsApp',
        MESSAGING_INSTAGRAM_DIRECT_WHATSAPP: 'Direct do Instagram e WhatsApp',
        ON_AD: 'formulário instantâneo', WEBSITE: 'site'
    };
    // Campanha que manda pra outro número ou pra landing page de propósito não é
    // vazamento. crm_settings 'gestor_campanhas_fora_crm' = trechos do nome, ex.:
    // ["dra-debora", "esquenta black"].
    let foraCrm = [];
    try {
        const r = await queryD1("SELECT value FROM crm_settings WHERE key = 'gestor_campanhas_fora_crm'");
        const lista = r && r[0] ? JSON.parse(r[0].value || '[]') : [];
        foraCrm = (Array.isArray(lista) ? lista : []).map(s => String(s).trim().toLowerCase()).filter(Boolean);
    } catch (e) {}
    for (const c of campanhas) {
        if (foraCrm.some(t => c.nome.toLowerCase().includes(t))) continue;
        if (c.resultados_meta >= 5 && c.leads < c.resultados_meta * 0.3) {
            const destinos = [...new Set(anuncios.filter(a => String(a.campaign_id) === c.id && a.adset_destino).map(a => DESTINOS[a.adset_destino] || a.adset_destino))];
            alertas.push(`"${c.nome}" teve ${c.resultados_meta} resultado(s) na Meta na semana, mas só ${c.leads} lead(s) chegaram ao CRM — ${destinos.length ? `o anúncio manda pra: ${destinos.join(', ')}` : 'conferir pra onde o anúncio manda (formulário, Instagram, outro número)'}.`);
        }
    }
    const melhorCampanha = comCpl.slice().sort((a, b) => a.cpl - b.cpl)[0] || null;
    const piorCampanha = comCpl.length > 1 ? comCpl.slice().sort((a, b) => b.cpl - a.cpl)[0] : null;
    const maiorRetorno = campanhas.filter(c => c.consultas > 0).sort((a, b) => b.consultas - a.consultas || b.receita - a.receita)[0] || null;

    if (cplMedioSem) {
        for (const c of comCpl) {
            if (c.cpl <= cplMedioSem * 0.8) sugestoes.push(`Escalar "${c.nome}": CPL ${gestorBRL(c.cpl)} contra média de ${gestorBRL(cplMedioSem)} na semana.`);
        }
        for (const c of campanhas) {
            if (c.status !== 'ACTIVE') continue;
            if (c.gasto >= cplMedioSem * 2 && !c.leads_total) {
                sugestoes.push(`Pausar ou revisar "${c.nome}": ${gestorBRL(c.gasto)} gastos na semana sem nenhum lead.`);
            } else if (c.cpl != null && c.cpl >= cplMedioSem * 1.5 && c.leads_total >= 3) {
                sugestoes.push(`Reduzir verba de "${c.nome}": CPL ${gestorBRL(c.cpl)}, ${Math.round((c.cpl / cplMedioSem - 1) * 100)}% acima da média.`);
            }
        }
    }

    // Ativa na Meta mas sem gastar no dia de referência = algo travou (pagamento, reprovação, verba).
    const gastoPorCampanhaRef = new Map();
    for (const r of janela(ref, ref)) gastoPorCampanhaRef.set(String(r.campaign_id), (gastoPorCampanhaRef.get(String(r.campaign_id)) || 0) + _num(r.spend));
    const ativas = campanhasMeta.filter(c => c.status === 'ACTIVE');
    const semEntrega = (momento === 'tarde' && gestorHoraSP() < 15) ? [] : ativas.filter(c => !gastoPorCampanhaRef.get(String(c.id)));
    if (temDadosMeta) {
        for (const c of semEntrega) alertas.push(`Campanha "${c.name}" está ativa mas não gastou nada ${momento === 'manha' ? 'ontem' : 'hoje'}.`);
        const chave = momento === 'manha' ? 'campanhas_ativas' : 'campanhas_ativas_fim';
        marca(chave, `${ativas.length} ativa(s)${semEntrega.length ? `, ${semEntrega.length} sem entrega` : ''}`);
    }

    // ---- 6) Criativos: CTR, custo por resultado e fadiga ----
    const porAnuncio = new Map();
    for (const r of janela(semDe, ref)) {
        const k = String(r.ad_id);
        if (!porAnuncio.has(k)) porAnuncio.set(k, []);
        porAnuncio.get(k).push(r);
    }
    const ultimos3De = gestorSomaDias(ref, -2);
    const criativos = [...porAnuncio.entries()].map(([id, linhas]) => {
        const a = gestorAgrega(linhas);
        const recente = gestorAgrega(linhas.filter(r => r.date >= ultimos3De));
        const antes = gestorAgrega(linhas.filter(r => r.date < ultimos3De));
        const ad = anuncioPorId.get(id);
        return {
            id, nome: (ad && ad.name) || `(anúncio ${id})`, campanha: nomeCampanha.get(String((ad && ad.campaign_id) || '')) || '',
            gasto: a.gasto, impressoes: a.impressoes, ctr: a.ctr, resultados: a.resultados, custo_resultado: a.custo_resultado,
            frequencia_recente: recente.frequencia,
            ctr_recente: recente.impressoes >= 500 ? recente.ctr : null,
            ctr_antes: antes.impressoes >= 500 ? antes.ctr : null
        };
    }).filter(c => c.impressoes >= 500);

    const melhorCriativo = criativos.filter(c => c.resultados >= 3).sort((a, b) => a.custo_resultado - b.custo_resultado)[0]
        || criativos.slice().sort((a, b) => (b.ctr || 0) - (a.ctr || 0))[0] || null;
    const fadiga = criativos.filter(c =>
        (c.frequencia_recente != null && c.frequencia_recente >= 3) ||
        (c.ctr_recente != null && c.ctr_antes && c.ctr_recente <= c.ctr_antes * 0.7));
    for (const c of fadiga) {
        const motivo = c.frequencia_recente >= 3 ? `frequência ${String(c.frequencia_recente).replace('.', ',')}` : `CTR caiu de ${gestorPct(c.ctr_antes)} pra ${gestorPct(c.ctr_recente)}`;
        sugestoes.push(`Trocar criativo "${c.nome}" (${motivo}) — sinal de fadiga.`);
    }
    if (temDadosMeta && criativos.length) {
        marca(['criativo_top', 'ctr_criativos', 'conversao_criativos'], melhorCriativo ? `${melhorCriativo.nome}: CTR ${gestorPct(melhorCriativo.ctr)}, ${gestorBRL(melhorCriativo.custo_resultado)}/resultado` : '');
        marca('fadiga', fadiga.length ? `${fadiga.length} com fadiga` : 'nenhum com fadiga');
    }

    // ---- 7) Orçamento ----
    const orcMensal = Number(process.env.GESTOR_ORCAMENTO_MENSAL) || null;
    const diasCorridos = Math.max(1, Number(ref.slice(8, 10)) || 1);
    const gastoMesAteRef = gestorAgrega(janela(mesIni, ref)).gasto;
    const projecao = ref >= mesIni ? r2(gastoMesAteRef / diasCorridos * diasNoMes) : null;
    if (orcMensal && projecao != null) {
        if (projecao > orcMensal * 1.1) alertas.push(`No ritmo atual o mês fecha em ${gestorBRL(projecao)} — ${Math.round((projecao / orcMensal - 1) * 100)}% acima do orçamento de ${gestorBRL(orcMensal)}.`);
        else if (projecao < orcMensal * 0.8) alertas.push(`No ritmo atual o mês fecha em ${gestorBRL(projecao)} — abaixo do orçamento de ${gestorBRL(orcMensal)} (sobra verba).`);
    }
    if (dRef.gasto && d7.gasto) {
        const varGasto = gestorVar(dRef.gasto, d7.gasto / 7);
        if (momento === 'manha' && varGasto != null && Math.abs(varGasto) >= 40) alertas.push(`Gasto de ontem ${gestorBRL(dRef.gasto)} ficou ${varGasto > 0 ? 'acima' : 'abaixo'} da média diária (${gestorBRL(r2(d7.gasto / 7))}) em ${Math.abs(varGasto)}%.`);
    }
    if (cplRef && cpl7 && momento === 'manha' && cplRef >= cpl7 * 1.4) alertas.push(`CPL de ontem ${gestorBRL(cplRef)} subiu ${Math.round((cplRef / cpl7 - 1) * 100)}% em relação à média da semana (${gestorBRL(cpl7)}).`);
    if (temDadosMeta) {
        const notaOrc = `${gestorBRL(dRef.gasto)} no dia · ${gestorBRL(mes.gasto)} no mês${orcMensal ? ` de ${gestorBRL(orcMensal)}` : ''}`;
        marca(momento === 'manha' ? 'orcamento' : 'orcamento_consumido', notaOrc);
        marca('invest_dia', gestorBRL(dRef.gasto));
        marca('invest_acum', `${gestorBRL(mes.gasto)} no mês`);
        marca(['leads_gerados', 'leads_qtd'], `${leadsRef.length} no CRM · ${dRef.resultados} na Meta`);
        marca(['cpl', 'cpl_medio'], `${gestorBRL(cplRef)} (semana ${gestorBRL(cplSem)})`);
        marca('cpc', gestorBRL(dRef.cpc));
        marca('cpm', gestorBRL(dRef.cpm));
        marca('ctr', gestorPct(dRef.ctr));
        marca('frequencia', dRef.frequencia == null ? '—' : String(dRef.frequencia).replace('.', ','));
        marca('alcance', String(dRef.alcance));
        marca('impressoes', String(dRef.impressoes));
        marca('taxa_conversao', `${gestorPct(convSem)} dos leads da semana viraram consulta`);
        marca('roas', roasMes == null ? '—' : `${String(roasMes).replace('.', ',')}x no mês${receitaMes ? '' : ' (sem receita lançada no Kanban)'}`);
        marca('comp_dias', `gasto ${gestorSeta(gestorVar(dRef.gasto, d7.gasto / 7)).trim() || '—'} vs média 7d`);
        marca('comp_semana', `CPL ${gestorBRL(cplSem)} vs ${gestorBRL(cplSemAnt)}`);
        marca('comp_mes', `gasto ${gestorBRL(mes.gasto)} vs ${gestorBRL(mesAnt.gasto)} no mesmo trecho do mês passado`);
        marca(['campanhas_conversao', 'campanhas_retorno', 'funil'], maiorRetorno ? `${maiorRetorno.nome}: ${maiorRetorno.consultas} consulta(s)` : 'sem consultas atribuídas na semana');
    }

    // ---- 8) Atendimento: follow-ups, conversas esperando, orçados ----
    const fu = (fuRows && fuRows[0]) || {};
    marca('followups', `${_num(fu.hoje)} pra hoje · ${_num(fu.total)} ativos`);
    const agora = Date.now();
    const aguardandoBruto = (aguardRows || []).filter(r => {
        const d = followupParseTs(r.last_msg_at);
        return d && agora - d.getTime() > 10 * 60000;
    });
    // Ruído (reação, "obrigada", resposta automática de empresa, quem pediu pra parar)
    // sai da conta, e o resto vem separado em hoje / dias anteriores. Ver conversas-esperando.js.
    await gestorUltimaRecebida(aguardandoBruto, gestorUtcDe(gestorSomaDias(hoje, -8)));
    const esperando = separarEsperando(aguardandoBruto, hoje, gestorDiaSPDe);
    const aguardando = esperando.real;
    const esperandoTexto = aguardando.length
        ? `${esperando.deHoje.length} de hoje · ${esperando.anteriores.length} de dias anteriores`
        : 'nenhuma';
    const orcados = _num(orcadoRows && orcadoRows[0] && orcadoRows[0].n);
    marca('oportunidades', `${orcados} orçamento(s) em aberto`);

    // ---- 9) Agenda (Amigo): de manhã a de hoje, no fim do dia a de amanhã ----
    const diaAgenda = momento === 'manha' ? hoje : gestorSomaDias(hoje, 1);
    let agenda = null;
    try {
        const tok = await getAmigoToken();
        if (tok) {
            const r = await fetch(`https://amigobot-api.amigoapp.com.br/attendances?start_date=${diaAgenda}&end_date=${diaAgenda}&status=ALL`, {
                headers: { 'Authorization': `Bearer ${tok}` }, signal: AbortSignal.timeout(15000)
            });
            const j = await r.json();
            const lista = Array.isArray(j.data) ? j.data : (Array.isArray(j) ? j : []);
            if (r.ok) {
                agenda = { dia: diaAgenda, total: lista.length, por_status: {} };
                for (const a of lista) { const s = a.status || '?'; agenda.por_status[s] = (agenda.por_status[s] || 0) + 1; }
                if (momento === 'manha') marca('agenda', `${lista.length} atendimento(s)`);
            }
        }
    } catch (e) { console.error('[gestor] agenda:', e.message); }

    // ---- 10) Site: só de manhã, pra não martelar o site ----
    let site = null;
    const siteUrls = (process.env.GESTOR_SITE_URLS || '').split(',').map(s => s.trim()).filter(Boolean);
    if (momento === 'manha' && siteUrls.length) {
        site = await Promise.all(siteUrls.map(async url => {
            try {
                const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10000) });
                const html = r.ok ? await r.text() : '';
                const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '';
                const desc = (html.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i) || [])[1] || '';
                return { url, status: r.status, ok: r.ok, title: title.trim(), descricao: desc.trim() };
            } catch (e) { return { url, status: 0, ok: false, erro: e.message }; }
        }));
        const fora = site.filter(s => !s.ok);
        for (const s of fora) alertas.push(`Site fora do ar ou com erro: ${s.url} (${s.status || s.erro}).`);
        if (!fora.length) marca('site_links', `${site.length} página(s) respondendo`);
        const semTitulo = site.filter(s => s.ok && !s.title).length;
        const semDesc = site.filter(s => s.ok && !s.descricao).length;
        marca('site_titulos', semTitulo ? `${semTitulo} sem título` : 'todas com título');
        marca('site_descricoes', semDesc ? `${semDesc} sem meta description` : 'todas com meta description');
        if (semDesc) sugestoes.push(`${semDesc} página(s) do site sem meta description.`);
    }

    // ---- 11) Lista de prioridades do dia ----
    const prioridades = [];
    if (aguardando.length) {
        const maisAntiga = followupParseTs(aguardando[0].last_msg_at);
        const horas = maisAntiga ? Math.round((agora - maisAntiga.getTime()) / 3600000) : 0;
        prioridades.push(`Responder ${aguardando.length} conversa(s) esperando resposta (${esperandoTexto}) — a mais antiga (${aguardando[0].nome || 'sem nome'}) há ${horas}h.`);
    }
    for (const c of semEntrega.slice(0, 3)) if (temDadosMeta) prioridades.push(`Ver por que "${c.name}" não está entregando.`);
    if (_num(fu.hoje)) prioridades.push(`${_num(fu.hoje)} follow-up(s) saem hoje — conferir se algum lead precisa de contato humano.`);
    for (const s of sugestoes.slice(0, 4)) prioridades.push(s);
    if (orcados) prioridades.push(`Retomar ${orcados} orçamento(s) em aberto no Kanban.`);
    marca('prioridades', `${prioridades.length} item(ns)`);

    // ---- 12) Texto pronto (push, e-mail, aba da planilha) ----
    const L = [];
    const titulo = momento === 'manha' ? `☀️ Briefing da manhã — ${hoje.split('-').reverse().join('/')}` : `🌙 Fechamento do dia — ${hoje.split('-').reverse().join('/')}`;
    L.push(titulo, '');
    L.push(`LEADS ${momento === 'manha' ? 'DESDE ONTEM 18H' : 'DE HOJE'}: ${leadsNoite.length}`);
    for (const [o, n] of Object.entries(porOrigem).sort((a, b) => b[1] - a[1])) L.push(`  · ${o}: ${n}`);
    if (agenda) L.push(`AGENDA ${momento === 'manha' ? 'DE HOJE' : 'DE AMANHÃ'}: ${agenda.total} atendimento(s)`);
    L.push(`CONVERSAS ESPERANDO RESPOSTA: ${aguardando.length}${aguardando.length ? ` (${esperandoTexto})` : ''}${esperando.totalIgnoradas ? ` · ${esperando.totalIgnoradas} ignorada(s): reação, agradecimento, automática ou pediu pra parar` : ''}`);
    L.push(`FOLLOW-UPS: ${_num(fu.hoje)} hoje · ${_num(fu.total)} ativos`);
    L.push('');
    if (temDadosMeta) {
        L.push(`ANÚNCIOS — ${momento === 'manha' ? 'ONTEM' : 'HOJE ATÉ AGORA'} (vs média dos 7 dias anteriores)`);
        L.push(`  Gasto: ${gestorBRL(dRef.gasto)}${gestorSeta(gestorVar(dRef.gasto, d7.gasto / 7))}`);
        L.push(`  Leads no CRM: ${leadsRef.length} · resultados na Meta: ${dRef.resultados}`);
        L.push(`  CPL (lead no CRM): ${gestorBRL(cplRef)}${gestorSeta(gestorVar(cplRef, cpl7))} · custo por resultado na Meta: ${gestorBRL(dRef.custo_resultado)}`);
        L.push(`  CPC: ${gestorBRL(dRef.cpc)}${gestorSeta(gestorVar(dRef.cpc, d7.cpc))} · CPM: ${gestorBRL(dRef.cpm)}${gestorSeta(gestorVar(dRef.cpm, d7.cpm))}`);
        L.push(`  CTR: ${gestorPct(dRef.ctr)}${gestorSeta(gestorVar(dRef.ctr, d7.ctr))} · Frequência: ${dRef.frequencia == null ? '—' : String(dRef.frequencia).replace('.', ',')}`);
        L.push(`  Alcance: ${dRef.alcance} · Impressões: ${dRef.impressoes}`);
        L.push('');
        L.push(`SEMANA: ${gestorBRL(sem.gasto)} · ${leadsSem.length} leads · CPL ${gestorBRL(cplSem)}${gestorSeta(gestorVar(cplSem, cplSemAnt))} · ${gestorPct(convSem)} viraram consulta`);
        L.push(`MÊS: ${gestorBRL(mes.gasto)}${gestorSeta(gestorVar(mes.gasto, mesAnt.gasto))} · ROAS ${roasMes == null ? '—' : String(roasMes).replace('.', ',') + 'x'}${orcMensal ? ` · projeção ${gestorBRL(projecao)} de ${gestorBRL(orcMensal)}` : ''}`);
        L.push('');
        if (campanhas.length) {
            L.push('CAMPANHAS (7 dias)');
            for (const c of campanhas.slice(0, 8)) L.push(`  · ${c.nome}${c.status && c.status !== 'ACTIVE' ? ' (pausada)' : ''}: ${gestorBRL(c.gasto)} · ${c.leads} no CRM / ${c.resultados_meta} na Meta · CPL ${gestorBRL(c.cpl)} · ${c.consultas} consulta(s)`);
            L.push('');
        }
        if (melhorCriativo) L.push(`MELHOR CRIATIVO: ${melhorCriativo.nome} — CTR ${gestorPct(melhorCriativo.ctr)}, ${gestorBRL(melhorCriativo.custo_resultado)}/resultado`, '');
    } else {
        L.push(`ANÚNCIOS: sem dados da Meta ${ultimaDataMeta ? `desde ${ultimaDataMeta.split('-').reverse().join('/')}` : 'no banco'} (ver alertas).`);
        L.push(`LEADS DE ANÚNCIO NO CRM: ${leadsRef.length} ${momento === 'manha' ? 'ontem' : 'hoje'} · ${leadsSem.length} na semana`, '');
    }
    if (alertas.length) { L.push('⚠️ ALERTAS'); for (const a of alertas) L.push(`  · ${a}`); L.push(''); }
    if (prioridades.length) { L.push('✅ PRIORIDADES'); prioridades.forEach((p, i) => L.push(`  ${i + 1}. ${p}`)); }

    const resumo = [
        temDadosMeta ? `${gestorBRL(dRef.gasto)} gastos` : null,
        `${leadsNoite.length} lead(s)`,
        cplRef ? `CPL ${gestorBRL(cplRef)}` : null,
        aguardando.length ? `${aguardando.length} conversa(s) esperando (${esperando.deHoje.length} de hoje)` : null,
        alertas.length ? `${alertas.length} alerta(s)` : null
    ].filter(Boolean).join(' · ');

    return {
        momento, gerado_em: new Date().toISOString(), dia: hoje, dia_referencia: ref,
        titulo, resumo, texto: L.join('\n'),
        alertas, sugestoes, prioridades, checklist,
        numeros: {
            leads_crm: leadsRef.length, conversao_semana_pct: convSem, receita_mes: r2(receitaMes),
            ...(temDadosMeta ? {
                gasto: dRef.gasto, resultados_meta: dRef.resultados,
                cpl: cplRef, cpc: dRef.cpc, cpm: dRef.cpm, ctr: dRef.ctr, frequencia: dRef.frequencia,
                alcance: dRef.alcance, impressoes: dRef.impressoes,
                gasto_semana: sem.gasto, cpl_semana: cplSem, gasto_mes: mes.gasto, roas_mes: roasMes,
                melhor_campanha: melhorCampanha && melhorCampanha.nome, pior_campanha: piorCampanha && piorCampanha.nome,
                melhor_criativo: melhorCriativo && melhorCriativo.nome
            } : {})
        },
        meta_atualizada: temDadosMeta, ultima_data_meta: ultimaDataMeta || null,
        leads_noite: { total: leadsNoite.length, por_origem: porOrigem },
        agenda, site, campanhas, criativos_fadiga: fadiga.map(c => c.nome),
        conversas_esperando: aguardando.length,
        conversas_esperando_hoje: esperando.deHoje.length,
        conversas_esperando_anteriores: esperando.anteriores.length,
        conversas_ignoradas: esperando.ignoradas,
        followups: { hoje: _num(fu.hoje), ativos: _num(fu.total) },
        ultimo_sync_meta: ultimoSync && ultimoSync.at
    };
}

// Coloca em cada linha (r.ultima) o texto da última mensagem recebida do paciente.
// O telefone do lead e o das mensagens podem diferir no 9 (5561986043466 x
// 556186043466), por isso a busca é pelas variantes. Lotes de 20 telefones
// (até 4 variantes cada) ficam abaixo do limite de 100 variáveis do D1.
async function gestorUltimaRecebida(rows, desdeUtc) {
    const porVariante = new Map();
    for (const r of rows) for (const v of phoneVariants(r.telefone)) porVariante.set(v, r);
    for (let i = 0; i < rows.length; i += 20) {
        const vars = [...new Set(rows.slice(i, i + 20).flatMap(r => phoneVariants(r.telefone)))];
        if (!vars.length) continue;
        const msgs = await queryD1(
            `SELECT phone, message FROM wa_messages
             WHERE direction = 'in' AND timestamp >= ? AND phone IN (${vars.map(() => '?').join(', ')})
             ORDER BY timestamp DESC`, [desdeUtc, ...vars]);
        for (const m of msgs || []) {
            const r = porVariante.get(m.phone);
            if (r && r.ultima === undefined) r.ultima = m.message;
        }
    }
}

// Chamado em todo /api/flow-tick. Manda o briefing uma vez de manhã e uma no fim
// do dia (seg a sáb, como a planilha). A trava é um upsert condicional: só um
// tick consegue "trocar" a data gravada, então dois ticks simultâneos não
// mandam o push em dobro.
async function gestorBriefingTick() {
    const usuarios = (process.env.GESTOR_BRIEFING_USUARIOS || '').split(',').map(s => s.trim()).filter(Boolean);
    if (!usuarios.length) return { skipped: 'sem GESTOR_BRIEFING_USUARIOS' };
    const hoje = gestorDiaSP();
    if (new Date(`${hoje}T12:00:00Z`).getUTCDay() === 0) return { skipped: 'domingo' };
    const hora = gestorHoraSP();
    const hManha = Number(process.env.GESTOR_BRIEFING_HORA_MANHA) || 8;
    const hTarde = Number(process.env.GESTOR_BRIEFING_HORA_TARDE) || 18;
    const momento = hora >= hTarde ? 'tarde' : hora >= hManha ? 'manha' : null;
    if (!momento) return { skipped: 'fora do horário' };

    const trava = await queryD1Meta(
        `INSERT INTO crm_settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE crm_settings.value != excluded.value`,
        [`gestor_briefing_enviado_${momento}`, hoje]
    );
    if (!trava || !trava.meta || !trava.meta.changes) return { skipped: 'já enviado', momento };

    const b = await gestorBriefing({ momento });
    await queryD1(
        "INSERT INTO crm_settings (key, value) VALUES ('gestor_briefing_ultimo', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [JSON.stringify(b)]
    );
    // sendPushToAll cai pra "todo mundo" se nenhum dos usuários tiver aparelho
    // inscrito — aqui isso viraria briefing de tráfego no celular da recepção.
    const ph = usuarios.map(() => '?').join(', ');
    const inscritos = await queryD1(`SELECT COUNT(*) AS n FROM crm_push_subscriptions WHERE username IN (${ph})`, usuarios);
    if (!_num(inscritos && inscritos[0] && inscritos[0].n)) return { momento, push: 'nenhum aparelho inscrito' };
    await sendPushToAll(b.titulo, b.resumo || 'Briefing pronto.', {}, usuarios);
    return { momento, push: 'enviado' };
}

// Briefing sob demanda. Logado no CRM, ou com GESTOR_BRIEFING_KEY (é como o
// Apps Script da planilha chama — Authorization: Bearer <chave> ou ?key=).
// ?momento=manha|tarde (padrão: pela hora) · ?formato=texto devolve só o texto.
app.get('/api/gestor/briefing', async (req, res) => {
    const autorizado = (() => {
        try {
            if (req.cookies && req.cookies.crm_token) { jwt.verify(req.cookies.crm_token, process.env.JWT_SECRET); return true; }
        } catch (e) {}
        const chave = process.env.GESTOR_BRIEFING_KEY;
        if (!chave) return false;
        const bearer = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
        return bearer === chave || req.query.key === chave;
    })();
    if (!autorizado) return res.status(401).json({ error: 'Não autorizado.' });
    try {
        const b = await gestorBriefing({ momento: req.query.momento });
        if (req.query.formato === 'texto') return res.type('text/plain; charset=utf-8').send(b.texto);
        res.json(b);
    } catch (e) {
        console.error('[gestor] briefing:', e);
        res.status(500).json({ error: e.message });
    }
});

// ==========================================
// PÁGINA "HOJE" — o dia em uma página, com resumo do Gemini
// ==========================================
// Uma vez por dia, a partir das 7:30 (horário de Brasília), junta o briefing do
// gestor, os números do funil e a data comemorativa do dia e pede ao Gemini um
// resumo curto pra começar o dia, mais uma ideia de conteúdo. Fica gravado em
// crm_settings 'hoje_resumo'. Quem gera: o cron da Vercel (vercel.json), o
// /api/flow-tick (se o pinger estiver ligado) ou a primeira abertura da página
// depois das 7:30 — o que vier primeiro. Os outros só leem.
const HOJE_HORA_MIN = 7 * 60 + 30;
const HOJE_MANUAL_INTERVALO_MS = 10 * 60 * 1000;

// Datas fixas que a clínica pode usar em post (dia-mês). Móveis vêm de hojeDatasMoveis().
const HOJE_DATAS_FIXAS = {
    '01-01': 'Ano Novo',
    '02-04': 'Dia Mundial do Câncer',
    '03-04': 'Dia Mundial da Obesidade',
    '03-08': 'Dia Internacional da Mulher',
    '03-15': 'Dia do Consumidor',
    '03-20': 'Dia Internacional da Felicidade',
    '03-22': 'Dia Mundial da Água',
    '04-07': 'Dia Mundial da Saúde',
    '05-28': 'Dia Internacional de Luta pela Saúde da Mulher',
    '05-31': 'Dia Mundial sem Tabaco',
    '06-05': 'Dia Mundial do Meio Ambiente',
    '06-12': 'Dia dos Namorados',
    '07-20': 'Dia do Amigo',
    '07-26': 'Dia dos Avós',
    '08-08': 'Dia Nacional de Combate ao Colesterol',
    '08-31': 'Dia do Nutricionista',
    '09-01': 'Início do Setembro Amarelo',
    '09-09': 'Dia da Beleza',
    '09-15': 'Dia do Cliente',
    '09-29': 'Dia Mundial do Coração',
    '10-01': 'Início do Outubro Rosa',
    '10-10': 'Dia Mundial da Saúde Mental',
    '10-12': 'Dia das Crianças',
    '10-15': 'Dia do Professor',
    '10-16': 'Dia Mundial da Alimentação',
    '10-18': 'Dia do Médico',
    '10-31': 'Halloween',
    '11-01': 'Início do Novembro Azul',
    '11-14': 'Dia Mundial do Diabetes',
    '11-20': 'Dia da Consciência Negra e Dia do Biomédico',
    '12-25': 'Natal',
    '12-31': 'Réveillon'
};

// Páscoa (algoritmo de Meeus), Carnaval, Dia das Mães, Dia dos Pais e Black Friday do ano.
function hojeDatasMoveis(ano) {
    const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mesPascoa = Math.floor((h + l - 7 * m + 114) / 31), diaPascoa = ((h + l - 7 * m + 114) % 31) + 1;
    const iso = dt => dt.toISOString().slice(0, 10);
    const pascoa = new Date(Date.UTC(ano, mesPascoa - 1, diaPascoa, 12));
    const carnaval = new Date(pascoa); carnaval.setUTCDate(carnaval.getUTCDate() - 47);
    // n-ésimo dia da semana (0 = domingo) de um mês.
    const enesimo = (mes, diaSemana, n) => {
        const dt = new Date(Date.UTC(ano, mes, 1, 12));
        dt.setUTCDate(1 + ((diaSemana - dt.getUTCDay() + 7) % 7) + (n - 1) * 7);
        return dt;
    };
    const blackFriday = enesimo(10, 4, 4); blackFriday.setUTCDate(blackFriday.getUTCDate() + 1);
    return {
        [iso(carnaval)]: 'Carnaval',
        [iso(pascoa)]: 'Páscoa',
        [iso(enesimo(4, 0, 2))]: 'Dia das Mães',
        [iso(enesimo(7, 0, 2))]: 'Dia dos Pais',
        [iso(blackFriday)]: 'Black Friday'
    };
}

function hojeDataComemorativa(dia) {
    const moveis = hojeDatasMoveis(Number(dia.slice(0, 4)));
    return moveis[dia] || HOJE_DATAS_FIXAS[dia.slice(5)] || null;
}

// A de hoje (se houver) e as próximas em até 10 dias, pra dar tempo de preparar o post.
function hojeDatasComemorativas(dia) {
    const proximas = [];
    for (let n = 1; n <= 10 && proximas.length < 3; n++) {
        const d = gestorSomaDias(dia, n);
        const nome = hojeDataComemorativa(d);
        if (nome) proximas.push({ dia: d, nome, em_dias: n });
    }
    return { hoje: hojeDataComemorativa(dia), proximas };
}

function hojeMinutosSP() {
    const [h, m] = new Date().toLocaleTimeString('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).split(':').map(Number);
    return h * 60 + m;
}

// Números do funil direto do banco: baratos, então a página também mostra eles ao vivo.
async function hojeNumerosLeads(dia) {
    const desdeHoje = gestorUtcDe(dia, 0);
    const desdeOntem = gestorUtcDe(gestorSomaDias(dia, -1), 0);
    const [tot, novos] = await Promise.all([
        queryD1('SELECT COUNT(*) AS n FROM leads'),
        queryD1('SELECT SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS hoje, SUM(CASE WHEN created_at >= ? AND created_at < ? THEN 1 ELSE 0 END) AS ontem FROM leads WHERE created_at >= ?',
            [desdeHoje, desdeOntem, desdeHoje, desdeOntem])
    ]);
    return {
        total: _num(tot && tot[0] && tot[0].n),
        novos_hoje: _num(novos && novos[0] && novos[0].hoje),
        novos_ontem: _num(novos && novos[0] && novos[0].ontem)
    };
}

// Gemini em modo JSON. Mesmo modelo do copiloto.
async function hojeGeminiJSON(systemPrompt, userText) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY não configurada no servidor.');
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${COPILOT_MODEL}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-goog-api-key': apiKey },
        body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userText }] }],
            generationConfig: { temperature: 0.7, maxOutputTokens: 4096, responseMimeType: 'application/json' }
        })
    });
    const json = await r.json();
    if (!r.ok) throw new Error(json.error ? json.error.message : 'Erro na API do Gemini');
    const texto = (json.candidates?.[0]?.content?.parts?.map(p => p.text).join('') || '').trim();
    const inicio = texto.indexOf('{'), fim = texto.lastIndexOf('}');
    if (inicio < 0 || fim < inicio) throw new Error('O Gemini não devolveu o resumo no formato esperado.');
    return JSON.parse(texto.slice(inicio, fim + 1));
}

const HOJE_PROMPT = `Você prepara o começo do dia da equipe da Natuclinic, clínica de estética e nutrição ortomolecular em Brasília/Taguatinga. Quem lê são as atendentes comerciais e o gestor, logo cedo, antes de abrir o WhatsApp.
Escreva em português do Brasil, tom profissional e direto, sem exagero e sem emoji. Use só os números recebidos; nunca invente dado, nome de paciente ou procedimento que não esteja nos dados. Se um dado faltar, não comente a falta.
Responda SOMENTE com um JSON neste formato:
{
  "resumo": "3 a 5 frases dizendo como o dia começa: leads que chegaram, conversas esperando, agenda e o que merece atenção primeiro",
  "prioridades": ["até 4 ações concretas pra fazer hoje, em ordem, cada uma com no máximo 14 palavras"],
  "comemorativa": "1 ou 2 frases com uma ideia de post ligada à data comemorativa de hoje, ou à próxima se hoje não tiver; string vazia se não houver nenhuma",
  "conteudo": { "formato": "Reels, Carrossel, Stories ou Post", "tema": "tema curto", "ideia": "2 frases dizendo o que mostrar", "legenda": "legenda pronta de até 280 caracteres, com chamada para agendar avaliação pelo WhatsApp" }
}`;

async function hojeGerarResumo(origem) {
    const dia = gestorDiaSP();
    const [leads, comemorativas] = await Promise.all([hojeNumerosLeads(dia), hojeDatasComemorativas(dia)]);
    let briefing = null, erroBriefing = null;
    try { briefing = await gestorBriefing({ momento: 'manha' }); } catch (e) { erroBriefing = e.message; }

    const n = (briefing && briefing.numeros) || {};
    const dados = {
        leads,
        leads_noite: briefing ? briefing.leads_noite : null,
        agenda_hoje: briefing && briefing.agenda ? briefing.agenda.total : null,
        // Já sem ruído (reação, agradecimento, automática, pediu pra parar). Diga quantas são
        // de hoje e quantas de dias anteriores: "esperando" sozinho parecia tudo do dia.
        conversas_esperando: briefing ? {
            total: briefing.conversas_esperando,
            de_hoje: briefing.conversas_esperando_hoje,
            de_dias_anteriores: briefing.conversas_esperando_anteriores
        } : null,
        followups: briefing ? briefing.followups : null,
        anuncios: briefing && briefing.meta_atualizada ? {
            gasto_ontem: n.gasto, cpl_ontem: n.cpl, leads_crm_ontem: n.leads_crm,
            gasto_semana: n.gasto_semana, cpl_semana: n.cpl_semana, melhor_campanha: n.melhor_campanha || null
        } : null,
        receita_mes: n.receita_mes == null ? null : n.receita_mes,
        conversao_semana_pct: n.conversao_semana_pct == null ? null : n.conversao_semana_pct,
        alertas: briefing ? briefing.alertas.slice(0, 4) : [],
        comemorativas
    };

    let ia = null, erroIa = null;
    try {
        const diaSemana = new Date(`${dia}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
        ia = await hojeGeminiJSON(HOJE_PROMPT, `Hoje é ${diaSemana}.\nDados do dia (JSON):\n${JSON.stringify(dados)}\n\nPrioridades que o briefing do gestor já apontou:\n${briefing ? briefing.prioridades.slice(0, 6).join('\n') : '(sem briefing)'}`);
    } catch (e) { erroIa = e.message; console.error('[hoje] Gemini:', e.message); }

    const registro = { dia, gerado_em: new Date().toISOString(), origem, dados, ia, erro_ia: erroIa, erro_briefing: erroBriefing };
    await queryD1("INSERT INTO crm_settings (key, value) VALUES ('hoje_resumo', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [JSON.stringify(registro)]);
    return registro;
}

async function hojeLerResumo() {
    const r = await queryD1("SELECT value FROM crm_settings WHERE key = 'hoje_resumo'");
    try { return r && r[0] && r[0].value ? JSON.parse(r[0].value) : null; } catch (e) { return null; }
}

// Trava de 2 minutos: só quem conseguir gravar o horário gera; os outros esperam o resultado.
async function hojeTentarTravar() {
    const agora = Date.now();
    const trava = await queryD1Meta(
        `INSERT INTO crm_settings (key, value) VALUES ('hoje_trava', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE CAST(crm_settings.value AS INTEGER) < ?`,
        [String(agora), agora - 120000]
    );
    return !!(trava && trava.meta && trava.meta.changes);
}

// Gera o resumo de hoje se ainda não existe e já passou das 7:30. Devolve o registro (ou null).
async function hojeGarantirResumo(origem, minimoMin = HOJE_HORA_MIN) {
    const dia = gestorDiaSP();
    const atual = await hojeLerResumo();
    if (atual && atual.dia === dia) return { registro: atual };
    if (hojeMinutosSP() < minimoMin) return { registro: null, antes_do_horario: true };
    if (!(await hojeTentarTravar())) return { registro: null, gerando: true };
    return { registro: await hojeGerarResumo(origem), gerado_agora: true };
}

async function hojeTick(origem = 'flow-tick', minimoMin = HOJE_HORA_MIN) {
    const r = await hojeGarantirResumo(origem, minimoMin);
    return r.gerado_agora ? { gerado: true } : { skipped: r.antes_do_horario ? 'antes das 7:30' : (r.gerando ? 'gerando' : 'já gerado') };
}

// A página: números ao vivo + o resumo do dia (gerado na hora se for a primeira abertura depois das 7:30).
app.get('/api/hoje', async (req, res) => {
    try {
        const dia = gestorDiaSP();
        const [r, leads] = await Promise.all([hojeGarantirResumo('abertura'), hojeNumerosLeads(dia)]);
        res.json({
            dia, agora_min: hojeMinutosSP(), hora_resumo: '07:30',
            leads, comemorativas: hojeDatasComemorativas(dia),
            resumo: r.registro, gerando: !!r.gerando, antes_do_horario: !!r.antes_do_horario
        });
    } catch (e) {
        console.error('[hoje] GET:', e);
        res.status(500).json({ error: 'Erro ao montar o dia.' });
    }
});

// "Atualizar resumo" na página: gera de novo, no máximo a cada 10 minutos.
app.post('/api/hoje/gerar', async (req, res) => {
    try {
        const atual = await hojeLerResumo();
        if (atual && atual.dia === gestorDiaSP() && Date.now() - new Date(atual.gerado_em).getTime() < HOJE_MANUAL_INTERVALO_MS) {
            return res.status(429).json({ error: 'O resumo foi atualizado há pouco. Tente de novo em alguns minutos.', resumo: atual });
        }
        if (!(await hojeTentarTravar())) return res.status(409).json({ error: 'O resumo já está sendo gerado. Aguarde alguns segundos.' });
        res.json({ resumo: await hojeGerarResumo('manual') });
    } catch (e) {
        console.error('[hoje] gerar:', e);
        res.status(500).json({ error: 'Erro ao gerar o resumo.' });
    }
});

// Cron diário da Vercel (vercel.json, 10:30 UTC = 7:30 em Brasília). A Vercel manda
// Authorization: Bearer CRON_SECRET. No plano gratuito o disparo cai em algum minuto
// daquela hora, então aqui vale a partir das 7:00 pra não perder o dia.
app.get('/api/hoje/cron', async (req, res) => {
    const bearer = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!process.env.CRON_SECRET || bearer !== process.env.CRON_SECRET) return res.status(401).json({ error: 'Não autorizado.' });
    try {
        res.json(await hojeTick('cron', 7 * 60));
    } catch (e) {
        console.error('[hoje] cron:', e);
        res.status(500).json({ error: 'Erro no resumo do dia.' });
    }
});

// Iniciar Servidor (Sempre roda localmente, exceto na Vercel)
if (process.env.NODE_ENV !== 'production' && !process.env.VERCEL) {
    const PORT = process.env.PORT || 3000;
    app.listen(PORT, () => {
        console.log(`✅ Servidor Local de Desenvolvimento Rodando!`);
        console.log(`👉 Acesse no seu navegador: http://localhost:${PORT}\n`);
    });
}

// Necessário para a Vercel interpretar o Express Serverless
export default app;
