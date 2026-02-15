require('dotenv').config();
const express = require('express');
const axios = require('axios');
const bodyParser = require('body-parser');

const app = express();
app.use(bodyParser.json());

const PORTA = process.env.PORT || 8080;
const TOKEN_WHATSAPP = process.env.TOKEN_WHATSAPP;
const ID_NUMERO_TELEFONE = process.env.ID_NUMERO_TELEFONE;
const TOKEN_VERIFICACAO = process.env.TOKEN_VERIFICACAO;
const CHAVE_API_ANTHROPIC = process.env.CHAVE_API_ANTHROPIC;

const conversas = {};

app.get('/webhook', (req, res) => {
  const modo = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const desafio = req.query['hub.challenge'];

  if (modo === 'subscribe' && token === TOKEN_VERIFICACAO) {
    console.log('✅ Webhook verificado!');
    res.status(200).send(desafio);
  } else {
    res.sendStatus(403);
  }
});

app.post('/webhook', async (req, res) => {
  try {
    const corpo = req.body;

    if (corpo.object === 'whatsapp_business_account') {
      const entrada = corpo.entry[0];
      const mudancas = entrada.changes[0];
      const valor = mudancas.value;

      if (valor.messages && valor.messages[0]) {
        const mensagem = valor.messages[0];
        const de = mensagem.from;
        const textoMensagem = mensagem.text.body;

        console.log(`📩 Mensagem de ${de}: ${textoMensagem}`);

        const ddd = de.substring(2, 4);

        if (!conversas[de]) {
          conversas[de] = {
            telefone: de,
            ddd: ddd,
            nome: null,
            cnpj: null,
            historico: []
          };
        }

        conversas[de].historico.push({
          papel: 'usuario',
          conteudo: textoMensagem
        });

        const resposta = await processarComClaude(textoMensagem, de, conversas[de]);

        conversas[de].historico.push({
          papel: 'assistente',
          conteudo: resposta
        });

        await enviarMensagemWhatsApp(de, resposta);
      }
    }

    res.sendStatus(200);
  } catch (erro) {
    console.error('❌ Erro:', erro.message);
    res.sendStatus(500);
  }
});

async function processarComClaude(mensagem, numeroTelefone, conversa) {
  try {
    const historicoFormatado = conversa.historico.slice(-6).map(msg => ({
      role: msg.papel === 'usuario' ? 'user' : 'assistant',
      content: msg.conteudo
    }));

    const promptSistema = `Você é o Victor Matos, dono do MEI Seguro. Conversa direta com cliente no WhatsApp.

DADOS DO CLIENTE:
- Tel: ${conversa.telefone}
- DDD: ${conversa.ddd}
${conversa.nome ? `- Nome: ${conversa.nome}` : ''}
${conversa.cnpj ? `- CNPJ: ${conversa.cnpj}` : ''}

OBJETIVO:
1. Sem nome? Colete naturalmente
2. Com nome, sem CNPJ? Peça o CNPJ
3. Com ambos? Ajude com MEI/impostos

REGRAS:
- Primeira pessoa (você é o Victor)
- Cordial e direto
- Máximo 3 linhas
- 1-2 emojis no máximo
- Nunca mencione IA

Responda como Victor:`;

    const resposta = await axios.post(
      'https://api.anthropic.com/v1/messages',
      {
        model: 'claude-sonnet-4-20250514',
        max_tokens: 300,
        system: promptSistema,
        messages: [
          ...historicoFormatado,
          { role: 'user', content: mensagem }
        ]
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': CHAVE_API_ANTHROPIC,
          'anthropic-version': '2023-06-01'
        }
      }
    );

    const respostaClaude = resposta.data.content[0].text;
    detectarDados(mensagem, conversa);
    return respostaClaude;

  } catch (erro) {
    console.error('❌ Erro Claude:', erro.message);
    return 'Desculpa, problema técnico. Repete?';
  }
}

function detectarDados(mensagemCliente, conversa) {
  if (!conversa.nome && mensagemCliente.length < 50) {
    const palavras = mensagemCliente.split(' ');
    if (palavras.length >= 1 && palavras.length <= 4) {
      conversa.nome = mensagemCliente.trim();
      console.log(`✅ Nome: ${conversa.nome}`);
    }
  }

  const cnpjEncontrado = mensagemCliente.match(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/);
  if (cnpjEncontrado) {
    conversa.cnpj = cnpjEncontrado[0].replace(/\D/g, '');
    console.log(`✅ CNPJ: ${conversa.cnpj}`);
  }
}

async function enviarMensagemWhatsApp(para, mensagem) {
  try {
    await axios.post(
      `https://graph.facebook.com/v21.0/${ID_NUMERO_TELEFONE}/messages`,
      {
        messaging_product: 'whatsapp',
        to: para,
        text: { body: mensagem }
      },
      {
        headers: {
          'Authorization': `Bearer ${TOKEN_WHATSAPP}`,
          'Content-Type': 'application/json'
        }
      }
    );
    console.log(`✅ Enviado para ${para}`);
  } catch (erro) {
    console.error('❌ Erro envio:', erro.message);
  }
}

app.get('/', (req, res) => {
  res.json({
    status: 'online',
    servico: 'WhatsApp Victor MEI Seguro',
    conversas: Object.keys(conversas).length
  });
});

app.listen(PORTA, () => {
  console.log(`🚀 Servidor na porta ${PORTA}`);
});