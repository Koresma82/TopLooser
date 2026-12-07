// Leitura automática do talão da balança da farmácia.
//
// Corre no servidor (Netlify Functions) precisamente para a chave da API nunca
// chegar ao browser. O cliente envia a foto já reduzida em base64; esta função
// pede ao modelo os valores num formato fixo e devolve-os.
//
// Funciona com qualquer um dos dois fornecedores — usa o que tiver chave:
//
//   ANTHROPIC_API_KEY   chave da Anthropic (https://console.anthropic.com)
//   ANTHROPIC_MODELO    opcional, por omissão 'claude-haiku-4-5-20251001'
//
//   GEMINI_API_KEY      chave do Google AI Studio (https://aistudio.google.com/apikey)
//   GEMINI_MODELO       opcional, por omissão 'gemini-2.0-flash'
//
// Se ambas estiverem definidas, a da Anthropic tem precedência. Para forçar uma
// delas, define FORNECEDOR_TALAO como 'anthropic' ou 'gemini'.

const MODELO_ANTHROPIC = 'claude-haiku-4-5-20251001'
const MODELO_GEMINI = 'gemini-2.0-flash'
const TAMANHO_MAXIMO = 6 * 1024 * 1024
const ESPERA_MAXIMA = 25000
// Uma pesagem raramente ocupa mais de 3 ou 4 prints. O limite existe para o
// pedido nao rebentar o tempo da funcao nem a janela do modelo.
const MAXIMO_IMAGENS = 6

const INSTRUCOES = `És um leitor de pesagens. Recebes uma ou mais imagens, que podem ser de dois tipos:

(A) TALÃO de balança de farmácia portuguesa (KEITO e semelhantes) — papel impresso.
(B) PRINT de uma app de balança de casa (ecrã "Trends" e semelhantes) — cartões
    escuros com um valor grande em cada, legendas em inglês, e uma data e hora
    no topo.

Devolve UMA entrada por imagem, pela ordem em que as recebeste, com o campo
"imagem" a numerar a partir de 1. Nunca juntes imagens diferentes numa entrada
só: quem as junta é a aplicação, pela data e hora. Se a mesma pesagem estiver
espalhada por três prints, devolves três entradas com a mesma data e hora.

Extrai APENAS os valores que estão mesmo visíveis na imagem.

Regras:
- Nos prints de app (tipo B) é normal um valor aparecer repetido em imagens
  consecutivas, por a pessoa ter rolado o ecrã. Devolve-o nas duas: não é erro.
- Nos prints de app, IGNORA as etiquetas de avaliação ("LOW", "HIGH",
  "EXTREMELY HIGH", "EXCELLENT", "Standard") e as barras coloridas. São
  classificações, não medições.
- IGNORA campos que a aplicação não usa: HEART RATE, BMR, BODY AGE, BODY TYPE,
  MUSCLE MASS, SKELETAL MUSCLE MASS, BONE MASS, PROTEIN, SUBCUTANEOUS FAT.
  Não tentes encaixá-los noutro campo.
- Os números vêm com vírgula decimal ("107,5"). Devolve-os como número com ponto (107.5).
- Se um valor não estiver no talão, OMITE o campo. NUNCA inventes, estimes ou calcules um valor a partir de outro.
- IGNORA por completo as linhas de referência e de aconselhamento, que não são medições desta pessoa. Por exemplo: "Peso normal entre: 56,7 kg-76,3 kg", "índice normal gordura...17-23 %", "Massa gordura normal 13,3-19,4 kg", "Normalmente deverá estar entre 18,5 e 24,9". Estes intervalos NÃO são valores medidos.
- IGNORA a idade e o sexo.

Correspondência dos campos (talão -> campo, e print de app -> campo):
- "Peso" / "WEIGHT" em kg -> peso
- "Altura" em cm -> alturaCm
- "Índice de gordura", "Gordura corporal" / "BODY FAT %" em % -> massaGorda
- "Massa de gordura" / "BODY FAT MASS" em kg -> massaGordaKg
- "Massa magra" em % -> massaMagra
- "Massa sem gordura" / "LEAN BODY MASS" em kg -> massaMagraKg
- "Água", "Água corporal" / "WATER" em % -> agua
- "Gordura visceral" / "VISCERAL FAT" (índice, sem unidade) -> gorduraVisceral
- "Perímetro abdominal", "Cintura" em cm -> perimetro
- "O seu Índice de Massa Corporal é de X kg/m²", uma linha "IMC" / "BMI" -> imc

Atenção a não confundir dois pares parecidos:
- "BODY FAT %" está em % e vai para massaGorda; "BODY FAT MASS" está em kg e vai
  para massaGordaKg.
- "LEAN BODY MASS" (kg) vai para massaMagraKg. NÃO calcules massaMagra em % a
  partir dela: se a percentagem não estiver escrita, omite o campo.

Números:
- Nos talões o separador decimal é a vírgula ("107,5"); nos prints de app é o
  ponto ("103.50"). Devolve sempre com ponto (107.5).
- Se um valor não estiver visível, OMITE o campo. NUNCA inventes, estimes ou
  calcules um valor a partir de outro.

Data e hora:
- O DIA VEM SEMPRE PRIMEIRO, nos dois tipos de imagem. "12/03/2026" é 12 de
  março de 2026, nunca 3 de dezembro. Isto não é negociável, mesmo que a app
  esteja em inglês.
- No talão aparece numa linha como "24/09/26,5ª feira......15:39:47", com o ano
  em dois dígitos; um ano de dois dígitos é sempre 20AA (26 -> 2026).
- No print de app aparece no topo, como "12/03/2026 07:23", por vezes esbatida.
- Devolve a data como "AAAA-MM-DD" e a hora como "HH:MM".
- Se a data não estiver visível na imagem, OMITE o campo. Não uses a data de
  outra imagem nem a de hoje.

Preenche ainda, em cada entrada:
- fonte: "talao" se for um talão de farmácia, "balanca" se for um print de app.
- farmacia: o nome da farmácia, só nos talões.
- confianca: "alta" se está nítido e os valores são inequívocos, "media" se
  houve algum campo difícil de ler, "baixa" se está tremido, cortado ou pouco
  legível.
- observacoes: uma frase curta em português, só se houver algo que a pessoa
  deva conferir. Caso contrário, omite.`

// Descrições partilhadas pelos dois fornecedores.
const CAMPOS = {
  imagem: ['integer', 'Numero da imagem a que esta entrada corresponde, a comecar em 1'],
  fonte: ['string', 'talao (papel da farmacia) ou balanca (print de app)'],
  data: ['string', 'Data da pesagem em AAAA-MM-DD'],
  hora: ['string', 'Hora da pesagem em HH:MM'],
  peso: ['number', 'Peso em kg'],
  alturaCm: ['number', 'Altura em cm'],
  imc: ['number', 'Índice de massa corporal'],
  massaGorda: ['number', 'Índice de gordura em %'],
  massaGordaKg: ['number', 'Massa de gordura em kg'],
  massaMagra: ['number', 'Massa magra em %'],
  massaMagraKg: ['number', 'Massa sem gordura em kg'],
  agua: ['number', 'Água corporal em %'],
  gorduraVisceral: ['number', 'Índice de gordura visceral'],
  perimetro: ['number', 'Perímetro abdominal em cm'],
  farmacia: ['string', 'Nome da farmácia'],
  observacoes: ['string', 'Aviso curto, só se houver algo a conferir']
}

function resposta(corpo, estado = 200) {
  return new Response(JSON.stringify(corpo), {
    status: estado,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  })
}

function comLimiteDeTempo() {
  const controlo = new AbortController()
  const temporizador = setTimeout(() => controlo.abort(), ESPERA_MAXIMA)
  return { sinal: controlo.signal, limpar: () => clearTimeout(temporizador) }
}

// ---------------------------------------------------------------------------
// Anthropic — o formato é forçado por uma ferramenta, que o modelo tem de usar
// ---------------------------------------------------------------------------

function esquemaEntrada() {
  const properties = {}
  Object.entries(CAMPOS).forEach(([nome, [tipo, descricao]]) => {
    properties[nome] = { type: tipo, description: descricao }
  })
  properties.confianca = {
    type: 'string',
    enum: ['alta', 'media', 'baixa'],
    description: 'Quão legível estava a imagem'
  }
  return { type: 'object', properties, required: ['confianca'] }
}

function esquemaAnthropic() {
  return {
    type: 'object',
    properties: {
      leituras: {
        type: 'array',
        description: 'Uma entrada por imagem recebida, pela mesma ordem.',
        items: esquemaEntrada()
      }
    },
    required: ['leituras']
  }
}

async function lerComAnthropic(chave, modelo, imagens) {
  const { sinal, limpar } = comLimiteDeTempo()

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: sinal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': chave,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: modelo,
        max_tokens: 1024,
        temperature: 0,
        tools: [
          {
            name: 'registar_talao',
            description: 'Regista os valores visíveis em cada imagem, um por imagem.',
            input_schema: esquemaAnthropic()
          }
        ],
        tool_choice: { type: 'tool', name: 'registar_talao' },
        messages: [
          {
            role: 'user',
            content: [
              // As imagens vão numeradas para o modelo poder dizer a que
              // imagem corresponde cada entrada sem se baralhar.
              ...imagens.flatMap((img, i) => [
                { type: 'text', text: `Imagem ${i + 1}:` },
                {
                  type: 'image',
                  source: {
                    type: 'base64',
                    media_type: img.tipo || 'image/jpeg',
                    data: img.base64
                  }
                }
              ]),
              { type: 'text', text: INSTRUCOES }
            ]
          }
        ]
      })
    })

    if (!r.ok) {
      const detalhe = await r.text()
      console.error('Anthropic respondeu', r.status, detalhe.slice(0, 500))
      return { erro: true, estado: r.status }
    }

    const dados = await r.json()
    const ferramenta = dados?.content?.find((b) => b.type === 'tool_use')
    const leituras = ferramenta?.input?.leituras
    return { leituras: Array.isArray(leituras) ? leituras : null }
  } finally {
    limpar()
  }
}

// ---------------------------------------------------------------------------
// Gemini — o formato é forçado por um esquema de resposta
// ---------------------------------------------------------------------------

function esquemaGemini() {
  const properties = {}
  Object.entries(CAMPOS).forEach(([nome, [tipo, descricao]]) => {
    properties[nome] = {
      type: tipo === 'number' ? 'NUMBER' : tipo === 'integer' ? 'INTEGER' : 'STRING',
      nullable: true,
      description: descricao
    }
  })
  properties.confianca = { type: 'STRING', enum: ['alta', 'media', 'baixa'] }
  return {
    type: 'OBJECT',
    properties: {
      leituras: {
        type: 'ARRAY',
        items: { type: 'OBJECT', properties, required: ['confianca'] }
      }
    },
    required: ['leituras']
  }
}

async function lerComGemini(chave, modelo, imagens) {
  const { sinal, limpar } = comLimiteDeTempo()
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent?key=${chave}`

  try {
    const r = await fetch(url, {
      method: 'POST',
      signal: sinal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: INSTRUCOES },
              ...imagens.flatMap((img, i) => [
                { text: `Imagem ${i + 1}:` },
                { inline_data: { mime_type: img.tipo || 'image/jpeg', data: img.base64 } }
              ])
            ]
          }
        ],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: esquemaGemini()
        }
      })
    })

    if (!r.ok) {
      const detalhe = await r.text()
      console.error('Gemini respondeu', r.status, detalhe.slice(0, 500))
      return { erro: true, estado: r.status }
    }

    const dados = await r.json()
    const texto = dados?.candidates?.[0]?.content?.parts?.[0]?.text
    if (!texto) return { leituras: null }

    try {
      const corpo = JSON.parse(texto)
      return { leituras: Array.isArray(corpo?.leituras) ? corpo.leituras : null }
    } catch {
      console.error('JSON inválido do modelo:', texto.slice(0, 500))
      return { leituras: null }
    }
  } finally {
    limpar()
  }
}

// ---------------------------------------------------------------------------

function escolherFornecedor() {
  const anthropic = process.env.ANTHROPIC_API_KEY
  const gemini = process.env.GEMINI_API_KEY
  const forcado = (process.env.FORNECEDOR_TALAO || '').toLowerCase()

  if (forcado === 'anthropic' && anthropic) {
    return { nome: 'anthropic', chave: anthropic, modelo: process.env.ANTHROPIC_MODELO || MODELO_ANTHROPIC }
  }
  if (forcado === 'gemini' && gemini) {
    return { nome: 'gemini', chave: gemini, modelo: process.env.GEMINI_MODELO || MODELO_GEMINI }
  }
  if (anthropic) {
    return { nome: 'anthropic', chave: anthropic, modelo: process.env.ANTHROPIC_MODELO || MODELO_ANTHROPIC }
  }
  if (gemini) {
    return { nome: 'gemini', chave: gemini, modelo: process.env.GEMINI_MODELO || MODELO_GEMINI }
  }
  return null
}

export default async (req) => {
  if (req.method !== 'POST') {
    return resposta({ erro: 'metodo_nao_permitido' }, 405)
  }

  const fornecedor = escolherFornecedor()
  if (!fornecedor) {
    return resposta(
      {
        erro: 'sem_chave',
        mensagem:
          'A leitura automática não está configurada: falta a ANTHROPIC_API_KEY (ou a GEMINI_API_KEY) no Netlify.'
      },
      503
    )
  }

  let pedido
  try {
    pedido = await req.json()
  } catch {
    return resposta({ erro: 'pedido_invalido' }, 400)
  }

  // Aceita o formato novo (varias imagens) e o antigo (uma so), para uma
  // versao antiga da app em cache nao deixar de funcionar a meio de um deploy.
  const { imagens, imagemBase64, tipo } = pedido || {}
  const lista = Array.isArray(imagens)
    ? imagens
    : imagemBase64
      ? [{ base64: imagemBase64, tipo }]
      : []

  if (!lista.length) {
    return resposta({ erro: 'sem_imagem' }, 400)
  }
  if (lista.length > MAXIMO_IMAGENS) {
    return resposta(
      {
        erro: 'imagens_demais',
        mensagem: `Envia no máximo ${MAXIMO_IMAGENS} imagens de cada vez.`
      },
      413
    )
  }
  if (lista.some((i) => !i?.base64 || typeof i.base64 !== 'string')) {
    return resposta({ erro: 'sem_imagem' }, 400)
  }

  const total = lista.reduce((soma, i) => soma + i.base64.length, 0)
  if (total > TAMANHO_MAXIMO) {
    return resposta(
      { erro: 'imagem_grande', mensagem: 'As imagens são demasiado grandes no total.' },
      413
    )
  }

  try {
    const ler = fornecedor.nome === 'anthropic' ? lerComAnthropic : lerComGemini
    const { leituras, erro, estado } = await ler(fornecedor.chave, fornecedor.modelo, lista)

    if (erro) {
      // 401 e 403 são quase sempre chave errada ou sem saldo: vale a pena dizê-lo.
      const mensagem =
        estado === 401 || estado === 403
          ? 'A chave da API foi recusada. Confirma-a nas variáveis de ambiente.'
          : estado === 429
            ? 'O serviço de leitura está a recusar pedidos por excesso de uso. Tenta daqui a pouco.'
            : 'O serviço de leitura não respondeu como esperado.'
      return resposta({ erro: 'modelo_falhou', mensagem }, 502)
    }

    if (!leituras || !leituras.length) {
      return resposta(
        { erro: 'sem_resposta', mensagem: 'Não foi possível ler nada das imagens.' },
        502
      )
    }

    // O modelo pode devolver menos entradas do que as imagens enviadas, ou
    // numera-las mal. A posicao na lista e a fonte da verdade: o numero que
    // ele poe em "imagem" so serve para o caso de trocar a ordem.
    const normalizadas = leituras.slice(0, lista.length).map((l, i) => ({
      ...l,
      imagem: Number.isInteger(l?.imagem) && l.imagem >= 1 && l.imagem <= lista.length
        ? l.imagem
        : i + 1
    }))

    return resposta({
      leituras: normalizadas,
      // Mantem o formato antigo para quem ainda pedir uma imagem so.
      leitura: normalizadas[0] || null,
      modelo: fornecedor.modelo,
      fornecedor: fornecedor.nome
    })
  } catch (e) {
    if (e.name === 'AbortError') {
      return resposta(
        { erro: 'demorou', mensagem: 'A leitura demorou demasiado. Tenta outra vez.' },
        504
      )
    }
    console.error(e)
    return resposta({ erro: 'falha', mensagem: 'Falhou a leitura do talão.' }, 500)
  }
}
