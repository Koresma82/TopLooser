// Leitura do talão da balança com IA.
//
// A foto é reduzida no browser (poupa tempo e fica dentro do limite da função)
// e enviada para a função em netlify/functions/ler-talao.js, que é quem fala com
// o modelo. A chave da API nunca passa por aqui.

import { CATEGORIAS_POR_ID } from './categorias'
import { hojeISO } from './formato'

const ENDERECO = '/.netlify/functions/ler-talao'
// 1568 px é o lado máximo que a Anthropic usa sem voltar a redimensionar a
// imagem do lado dela; acima disto só se gastava banda à toa.
const LADO_MAXIMO = 1568
const QUALIDADE = 0.85

// ---------------------------------------------------------------------------
// Preparação da imagem
// ---------------------------------------------------------------------------

async function carregarImagem(ficheiro) {
  // createImageBitmap respeita a orientação EXIF (fotos tiradas com o telemóvel).
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(ficheiro, { imageOrientation: 'from-image' })
    } catch {
      // Alguns browsers não aceitam a opção; cai para o método clássico.
    }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(ficheiro)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = (e) => {
      URL.revokeObjectURL(url)
      reject(e)
    }
    img.src = url
  })
}

export async function reduzirImagem(ficheiro) {
  const img = await carregarImagem(ficheiro)
  const largura = img.width
  const altura = img.height
  const escala = Math.min(1, LADO_MAXIMO / Math.max(largura, altura))

  const tela = document.createElement('canvas')
  tela.width = Math.round(largura * escala)
  tela.height = Math.round(altura * escala)

  const ctx = tela.getContext('2d')
  ctx.drawImage(img, 0, 0, tela.width, tela.height)
  if (img.close) img.close()

  const dataUrl = tela.toDataURL('image/jpeg', QUALIDADE)
  return { base64: dataUrl.split(',')[1], tipo: 'image/jpeg' }
}

// ---------------------------------------------------------------------------
// Validação do que veio do modelo
// ---------------------------------------------------------------------------

// Um valor só é aceite se for um número dentro dos limites da categoria.
// Vale mais deixar o campo em branco do que preencher um disparate.
function valorAceite(catId, bruto) {
  if (bruto === null || bruto === undefined || bruto === '') return null
  const n = Number(bruto)
  if (!Number.isFinite(n)) return null
  const cat = CATEGORIAS_POR_ID[catId]
  if (!cat) return null
  if (cat.min !== undefined && n < cat.min) return null
  if (cat.max !== undefined && n > cat.max) return null
  return n
}

function alturaAceite(bruto) {
  const n = Number(bruto)
  if (!Number.isFinite(n) || n < 100 || n > 250) return null
  return n
}

// A data tem de ser plausível: nem no futuro, nem de há mais de cinco anos.
function dataAceite(bruto) {
  if (typeof bruto !== 'string') return null
  const limpo = bruto.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(limpo)) return null
  const d = new Date(`${limpo}T00:00:00`)
  if (Number.isNaN(d.getTime())) return null
  const hoje = hojeISO()
  if (limpo > hoje) return null
  const limite = new Date()
  limite.setFullYear(limite.getFullYear() - 5)
  if (d < limite) return null
  return limpo
}

const CAMPOS_NUMERICOS = [
  'peso',
  'imc',
  'massaGorda',
  'massaGordaKg',
  'massaMagra',
  'massaMagraKg',
  'agua',
  'gorduraVisceral',
  'perimetro'
]

export function normalizarLeitura(bruta) {
  const valores = {}
  const ignorados = []

  CAMPOS_NUMERICOS.forEach((campo) => {
    const cru = bruta?.[campo]
    if (cru === null || cru === undefined) return
    const aceite = valorAceite(campo, cru)
    if (aceite === null) {
      ignorados.push(CATEGORIAS_POR_ID[campo]?.nome || campo)
      return
    }
    valores[campo] = aceite
  })

  return {
    valores,
    imagem: Number.isInteger(bruta?.imagem) ? bruta.imagem : null,
    fonte: bruta?.fonte === 'balanca' || bruta?.fonte === 'talao' ? bruta.fonte : null,
    data: dataAceite(bruta?.data),
    hora: typeof bruta?.hora === 'string' ? bruta.hora.trim() : null,
    alturaCm: alturaAceite(bruta?.alturaCm),
    farmacia: typeof bruta?.farmacia === 'string' ? bruta.farmacia.trim() : null,
    confianca: ['alta', 'media', 'baixa'].includes(bruta?.confianca) ? bruta.confianca : 'media',
    observacoes: typeof bruta?.observacoes === 'string' ? bruta.observacoes.trim() : null,
    ignorados
  }
}

// ---------------------------------------------------------------------------
// Juntar várias imagens da mesma pesagem
// ---------------------------------------------------------------------------

const MESES = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'
]

// "2026-03-12" -> "12 de março de 2026".
//
// Existe por causa de um engano real: 12/03/2026 tanto podia ser 12 de março
// como 3 de dezembro, e nem o autor da app nem o dono da balança acertaram à
// primeira. Escrito por extenso, um mês trocado salta à vista.
export function descreverData(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return ''
  const [ano, mes, dia] = iso.split('-')
  const nome = MESES[Number(mes) - 1]
  if (!nome) return iso
  return `${Number(dia)} de ${nome} de ${ano}`
}

const ORDEM_CONFIANCA = { alta: 0, media: 1, baixa: 2 }

function piorConfianca(a, b) {
  return (ORDEM_CONFIANCA[b] ?? 1) > (ORDEM_CONFIANCA[a] ?? 1) ? b : a
}

/**
 * Junta as leituras que pertencem à mesma pesagem.
 *
 * Duas imagens são a mesma pesagem quando têm a mesma data E a mesma hora --
 * é o caso de quem rola o ecrã da app da balança e tira três prints. A hora
 * conta: duas pesagens no mesmo dia, de manhã e à noite, são duas pesagens.
 *
 * Uma leitura sem data fica sozinha no seu grupo. Adivinhar que pertence à
 * pesagem do lado seria exactamente o tipo de palpite que mete dados errados
 * no gráfico.
 *
 * Quando duas imagens dão valores diferentes para o mesmo campo, fica o
 * primeiro e o desacordo é registado em `conflitos`, para o ecrã o poder
 * mostrar. Não se escolhe um vencedor em silêncio.
 */
export function agruparLeituras(leituras) {
  const grupos = []
  const porChave = new Map()

  ;(leituras || []).forEach((leitura, indice) => {
    const numero = leitura.imagem || indice + 1
    const chave = leitura.data ? `${leitura.data}|${leitura.hora || ''}` : `sem-data-${indice}`

    let grupo = porChave.get(chave)
    if (!grupo) {
      grupo = {
        data: leitura.data,
        hora: leitura.hora,
        valores: {},
        origemDoValor: {},
        conflitos: [],
        imagens: [],
        fonte: leitura.fonte || null,
        alturaCm: null,
        farmacia: null,
        confianca: 'alta',
        observacoes: [],
        ignorados: []
      }
      porChave.set(chave, grupo)
      grupos.push(grupo)
    }

    grupo.imagens.push(numero)
    grupo.confianca = piorConfianca(grupo.confianca, leitura.confianca)
    if (!grupo.fonte && leitura.fonte) grupo.fonte = leitura.fonte
    if (grupo.alturaCm === null && leitura.alturaCm !== null) grupo.alturaCm = leitura.alturaCm
    if (!grupo.farmacia && leitura.farmacia) grupo.farmacia = leitura.farmacia
    if (leitura.observacoes) grupo.observacoes.push(leitura.observacoes)
    leitura.ignorados?.forEach((n) => {
      if (!grupo.ignorados.includes(n)) grupo.ignorados.push(n)
    })

    Object.entries(leitura.valores || {}).forEach(([campo, valor]) => {
      if (!(campo in grupo.valores)) {
        grupo.valores[campo] = valor
        grupo.origemDoValor[campo] = numero
        return
      }
      if (grupo.valores[campo] !== valor) {
        grupo.conflitos.push({
          campo,
          nome: CATEGORIAS_POR_ID[campo]?.nome || campo,
          ficou: grupo.valores[campo],
          imagemQueFicou: grupo.origemDoValor[campo],
          tambem: valor,
          imagemEmDesacordo: numero
        })
      }
    })
  })

  return grupos.map((g) => ({
    ...g,
    observacoes: g.observacoes.join(' '),
    // Um grupo sem data nenhuma não pode ser gravado sem a pessoa a escolher.
    precisaDeData: !g.data
  }))
}

// ---------------------------------------------------------------------------
// Chamada à função
// ---------------------------------------------------------------------------

export class ErroLeitura extends Error {
  constructor(mensagem, codigo) {
    super(mensagem)
    this.codigo = codigo
  }
}

export const MAXIMO_IMAGENS = 6

async function pedir(pedido) {
  let r
  try {
    r = await fetch(ENDERECO, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pedido)
    })
  } catch {
    throw new ErroLeitura('Não foi possível contactar o serviço de leitura.', 'sem_rede')
  }

  // Em `vite dev` puro não há funções: o pedido devolve o index.html da SPA.
  const conteudo = r.headers.get('content-type') || ''
  if (!conteudo.includes('application/json')) {
    throw new ErroLeitura(
      'A leitura automática não está disponível neste ambiente. Usa "netlify dev" ou preenche à mão.',
      'indisponivel'
    )
  }

  const corpo = await r.json()

  if (!r.ok) {
    throw new ErroLeitura(corpo?.mensagem || 'Falhou a leitura.', corpo?.erro || 'falha')
  }

  return corpo
}

/** Uma imagem só. Mantido para o fluxo do talão da farmácia. */
export async function lerTalao(ficheiro) {
  const { base64, tipo } = await reduzirImagem(ficheiro)
  const corpo = await pedir({ imagemBase64: base64, tipo })
  const primeira = corpo.leituras?.[0] || corpo.leitura
  return { ...normalizarLeitura(primeira), modelo: corpo.modelo }
}

/**
 * Várias imagens de uma vez, que é o caso dos prints da app da balança: a
 * pesagem toda não cabe num ecrã, e vêm três ou quatro da mesma pesagem.
 *
 * Vai tudo num pedido só -- o modelo vê as imagens em conjunto e consegue
 * numerá-las. Quem decide o que pertence a quem é `agruparLeituras`, aqui no
 * cliente, por data e hora: código determinístico, que se pode testar, em vez
 * de depender de o modelo agrupar bem.
 */
export async function lerImagens(ficheiros) {
  const lista = Array.from(ficheiros || []).slice(0, MAXIMO_IMAGENS)
  if (!lista.length) throw new ErroLeitura('Escolhe pelo menos uma imagem.', 'sem_imagem')

  const imagens = []
  for (const ficheiro of lista) {
    imagens.push(await reduzirImagem(ficheiro))
  }

  const corpo = await pedir({ imagens })
  const brutas = corpo.leituras || (corpo.leitura ? [corpo.leitura] : [])
  const normalizadas = brutas.map((b, i) => {
    const n = normalizarLeitura(b)
    return { ...n, imagem: n.imagem || i + 1 }
  })

  return {
    pesagens: agruparLeituras(normalizadas),
    ficheiros: lista,
    modelo: corpo.modelo
  }
}
