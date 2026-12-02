require('dotenv').config();

process.on('unhandledRejection', (error) => {
    console.error('⚠️ Erro não tratado:', error);
});

process.on('uncaughtException', (error) => {
    console.error('⚠️ Exceção não capturada:', error);
});

const { Client, LocalAuth } = require('whatsapp-web.js');
const express = require('express');
const QRCode = require('qrcode');

const app = express();
const PORT = process.env.PORT || 3000;

const GRUPO_MONITORADO = process.env.GRUPO_WHATSAPP || 'Teste robo';
const URL_PLANILHA = process.env.URL_PLANILHA || '';
const NUMERO_RECEPCAO = process.env.NUMERO_RECEPCAO || '';

let qrCodeAtual = '';
let statusBot = 'Iniciando o robô...';

// Painel web para escanear o QR Code
app.get('/', async (req, res) => {
    let html = `
        <html>
        <head>
            <title>Bot Espaço Nankim</title>
            <meta http-equiv="refresh" content="8">
            <style>
                body { font-family: sans-serif; background: #121212; color: #fff; text-align: center; padding: 40px; }
                .box { background: #1e1e1e; padding: 30px; border-radius: 12px; display: inline-block; max-width: 400px; }
                img { margin-top: 20px; border: 8px solid #fff; border-radius: 8px; width: 260px; }
            </style>
        </head>
        <body>
            <div class="box">
                <h2>🖤 Bot Espaço Nankim</h2>
                <p><strong>Status:</strong> ${statusBot}</p>
                <p><strong>Grupo:</strong> ${GRUPO_MONITORADO}</p>
    `;

    if (qrCodeAtual) {
        const qrImage = await QRCode.toDataURL(qrCodeAtual);
        html += `<p>Escaneie o QR Code pelo WhatsApp:</p><img src="${qrImage}" />`;
    }

    html += `</div></body></html>`;
    res.send(html);
});

app.listen(PORT, '0.0.0.0', () => {
    console.log(`🌐 Painel rodando em http://localhost:${PORT}`);
});

async function salvarNaPlanilha(dados) {
    if (!URL_PLANILHA) {
        return { ok: false, motivo: 'A URL da planilha não está configurada.' };
    }

    try {
        const payload = {
            dataRegistro: new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
            data: dados.dia,
            horario: dados.hora,
            tatuador: dados.tatuador
        };

        const resposta = await fetch(URL_PLANILHA, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (!resposta.ok) {
            return { ok: false, motivo: `Erro HTTP ${resposta.status} ao acessar o Google Planilhas.` };
        }

        const resultado = await resposta.json();
        if (resultado.status === 'sucesso') {
            return { ok: true };
        } else {
            return { ok: false, motivo: resultado.mensagem || 'O script da planilha recusou o salvamento.' };
        }
    } catch (erro) {
        console.error('❌ Erro ao salvar na planilha:', erro);
        return { ok: false, motivo: 'Falha de conexão com o Google Planilhas.' };
    }
}

// Configuração do Puppeteer (funciona tanto no seu notebook quanto no Railway)
const puppeteerConfig = {
    headless: true,
    args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--no-first-run',
        '--no-zygote',
        '--single-process',
        '--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36'
    ]
};

if (process.env.PUPPETEER_EXECUTABLE_PATH) {
    puppeteerConfig.executablePath = process.env.PUPPETEER_EXECUTABLE_PATH;
}

const client = new Client({
    authStrategy: new LocalAuth({ dataPath: './sessao_whatsapp' }),
    authTimeoutMs: 120000,
    qrMaxRetries: 10,
    webVersionCache: {
        type: 'remote',
        remotePath: 'https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/latest.html'
    },
    puppeteer: puppeteerConfig
});

client.on('qr', (qr) => {
    qrCodeAtual = qr;
    statusBot = '📲 Aguardando leitura do QR Code...';
    console.log('📲 Novo QR Code disponível no painel web!');
});

client.on('authenticated', () => {
    qrCodeAtual = '';
    statusBot = '🔐 Autenticado! Carregando conversas...';
    console.log('🔐 WhatsApp autenticado!');
});

client.on('ready', () => {
    qrCodeAtual = '';
    statusBot = '✅ Conectado e operando!';
    console.log(`🚀 Robô online e escutando o grupo "${GRUPO_MONITORADO}"!`);
});

client.on('disconnected', (reason) => {
    statusBot = '⚠️ Desconectado. Tentando reconectar...';
    console.log('⚠️ Desconectado:', reason);
});

async function processarMensagem(msg) {
    try {
        const texto = msg.body?.trim();
        if (!texto || !texto.toLowerCase().startsWith('@agendabot')) return;

        const chat = await msg.getChat();
        if (!chat.isGroup || chat.name !== GRUPO_MONITORADO) return;

        const dia = texto.match(/dia:\s*([^\n]+)/i)?.[1]?.trim();
        const tatuador = texto.match(/tatuador:\s*([^\n]+)/i)?.[1]?.trim();
        const hora = texto.match(/hora:\s*([^\n]+)/i)?.[1]?.trim();

        const faltando = [];
        if (!dia) faltando.push('dia');
        if (!tatuador) faltando.push('tatuador');
        if (!hora) faltando.push('hora');

        if (faltando.length > 0) {
            await msg.reply(
                `❌ *Não foi possível agendar.*\n` +
                `*Motivo:* Faltou informar: *${faltando.join(', ')}*.\n\n` +
                `Use o formato:\n@agendabot\ndia: 01/12/2026\ntatuador: Tragu\nhora: 14:00`
            );
            return;
        }

        // 1. Salvar na Planilha
        const resultadoPlanilha = await salvarNaPlanilha({ dia, tatuador, hora });

        if (!resultadoPlanilha.ok) {
            await msg.reply(
                `❌ *Não foi possível agendar.*\n` +
                `*Motivo:* ${resultadoPlanilha.motivo}`
            );
            return;
        }

        // 2. Enviar para o número da recepção
        if (!NUMERO_RECEPCAO) {
            await msg.reply(
                `⚠️ *Salvo na planilha, mas não enviei para a recepção.*\n` +
                `*Motivo:* O número da recepção não foi configurado no robô.`
            );
            return;
        }

        const numeroLimpo = NUMERO_RECEPCAO.replace(/\D/g, '');
        const contatoRecepcao = await client.getNumberId(numeroLimpo);

        if (!contatoRecepcao) {
            await msg.reply(
                `⚠️ *Salvo na planilha, mas falhou o envio para a recepção.*\n` +
                `*Motivo:* O número configurado (${NUMERO_RECEPCAO}) não possui WhatsApp válido.`
            );
            return;
        }

        const mensagemRecepcao =
            `Tatuagem Agendada\n` +
            `📆 ${dia}\n` +
            `⏰${hora}\n` +
            `👨‍🎨${tatuador}`;

        await client.sendMessage(contatoRecepcao._serialized, mensagemRecepcao);

        // 3. Dar a boa no grupo
        await msg.reply(
            `✅ *Tatuagem agendada com sucesso!*\n` +
            `Planilha atualizada e recepção avisada.`
        );

    } catch (erro) {
        console.error('❌ Erro ao processar agendamento:', erro);
        try {
            await msg.reply(
                `❌ *Erro interno ao tentar agendar.*\n` +
                `*Motivo:* ${erro.message || 'Falha inesperada no servidor.'}`
            );
        } catch (_) {}
    }
}

client.on('message', processarMensagem);
client.on('message_create', (msg) => {
    if (msg.fromMe) processarMensagem(msg);
});

client.initialize();