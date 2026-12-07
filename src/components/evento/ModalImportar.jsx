import { useRef, useState } from 'react'
import { Modal } from '../Comuns'
import { CATEGORIAS_POR_ID, categoriasEditaveis } from '../../lib/categorias'
import { comUnidade, hojeISO } from '../../lib/formato'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { criarRegisto } from '../../lib/servicos'
import { descreverData, lerImagens, MAXIMO_IMAGENS } from '../../lib/ocr'

const TAMANHO_MAXIMO = 10 * 1024 * 1024

const ROTULO_CONFIANCA = {
  alta: 'leitura nítida',
  media: 'confere com atenção',
  baixa: 'leitura duvidosa'
}

/**
 * Importar pesagens a partir de várias imagens de uma vez.
 *
 * Pensado para os prints da app da balança, onde uma pesagem não cabe num
 * ecrã e vêm três ou quatro imagens da mesma medição -- mas aceita talões da
 * farmácia à mistura, porque quem tem os dois acaba por os enviar juntos.
 *
 * O que a pessoa vê antes de gravar é propositadamente a data POR EXTENSO.
 * "12/03/2026" tanto pode ser 12 de março como 3 de dezembro, e isso já
 * enganou toda a gente que mexeu nisto.
 */
export default function ModalImportar({ aberto, aoFechar, evento, participante }) {
  const { utilizador } = useAuth()
  const toast = useToast()
  const inputFicheiro = useRef(null)

  const [aLer, setALer] = useState(false)
  const [erro, setErro] = useState(null)
  const [pesagens, setPesagens] = useState([])
  const [ficheiros, setFicheiros] = useState([])
  const [aGravar, setAGravar] = useState(false)

  function limpar() {
    setPesagens([])
    setFicheiros([])
    setErro(null)
    setALer(false)
    setAGravar(false)
    if (inputFicheiro.current) inputFicheiro.current.value = ''
  }

  function fechar() {
    limpar()
    aoFechar()
  }

  async function aoEscolher(e) {
    const escolhidos = Array.from(e.target.files || [])
    if (!escolhidos.length) return

    if (escolhidos.length > MAXIMO_IMAGENS) {
      setErro(`Escolhe no máximo ${MAXIMO_IMAGENS} imagens de cada vez.`)
      return
    }
    if (escolhidos.some((f) => f.size > TAMANHO_MAXIMO)) {
      setErro('Há uma imagem demasiado grande.')
      return
    }

    setErro(null)
    setALer(true)
    setPesagens([])

    try {
      const resultado = await lerImagens(escolhidos)
      setFicheiros(resultado.ficheiros)

      if (!resultado.pesagens.length) {
        setErro('Não consegui ler nada destas imagens.')
        return
      }

      // Guarda só os campos que este desafio segue: um valor que o evento não
      // acompanha não tem onde ser mostrado nem conferido.
      const permitidos = new Set(categoriasEditaveis(evento).map((c) => c.id))
      setPesagens(
        resultado.pesagens.map((p, i) => ({
          ...p,
          id: `p${i}`,
          incluir: true,
          data: p.data || hojeISO(),
          valores: Object.fromEntries(
            Object.entries(p.valores).filter(([campo]) => permitidos.has(campo))
          )
        }))
      )
    } catch (e) {
      setErro(e.message || 'Falhou a leitura.')
    } finally {
      setALer(false)
    }
  }

  function alterar(id, mudanca) {
    setPesagens((atuais) => atuais.map((p) => (p.id === id ? { ...p, ...mudanca } : p)))
  }

  function alterarValor(id, campo, bruto) {
    setPesagens((atuais) =>
      atuais.map((p) => {
        if (p.id !== id) return p
        const valores = { ...p.valores }
        if (bruto === '') delete valores[campo]
        else valores[campo] = Number(String(bruto).replace(',', '.'))
        return { ...p, valores }
      })
    )
  }

  async function gravar() {
    const aGuardar = pesagens.filter((p) => p.incluir && Object.keys(p.valores).length)
    if (!aGuardar.length) {
      setErro('Não há nada seleccionado para gravar.')
      return
    }

    setAGravar(true)
    let gravadas = 0
    const falhadas = []

    for (const p of aGuardar) {
      try {
        // Anexa a primeira imagem da pesagem, para ficar prova de onde vieram
        // os números.
        const primeira = ficheiros[(p.imagens?.[0] || 1) - 1] || null
        await criarRegisto(
          evento.id,
          utilizador,
          participante,
          {
            data: p.data,
            valores: p.valores,
            notas: p.observacoes || '',
            leituraIA: {
              fonte: p.fonte || 'balanca',
              confianca: p.confianca,
              imagens: p.imagens,
              hora: p.hora || null
            }
          },
          primeira
        )
        gravadas += 1
      } catch (e) {
        console.error('Falhou a gravar a pesagem de', p.data, e)
        falhadas.push(p.id)
      }
    }

    setAGravar(false)

    if (gravadas) {
      toast.sucesso(gravadas === 1 ? 'Pesagem registada.' : `${gravadas} pesagens registadas.`)
    }

    if (falhadas.length) {
      // Fica só o que falhou, para se poder tentar outra vez sem repetir o
      // que já entrou.
      setPesagens((atuais) => atuais.filter((p) => falhadas.includes(p.id)))
      setErro(
        falhadas.length === 1
          ? 'Uma pesagem não ficou gravada. Ficou aqui para tentares de novo.'
          : `${falhadas.length} pesagens não ficaram gravadas. Ficaram aqui para tentares de novo.`
      )
      return
    }

    fechar()
  }

  const prontas = pesagens.filter((p) => p.incluir).length

  return (
    <Modal
      titulo="Importar de imagens"
      aberto={aberto}
      aoFechar={fechar}
      largo
      rodape={
        pesagens.length ? (
          <>
            <span className="campo__ajuda">
              {prontas === 1 ? '1 pesagem a gravar' : `${prontas} pesagens a gravar`}
            </span>
            <button className="btn" onClick={fechar} disabled={aGravar}>
              Cancelar
            </button>
            <button
              className="btn btn--principal"
              onClick={gravar}
              disabled={aGravar || !prontas}
            >
              {aGravar ? 'A gravar…' : 'Gravar'}
            </button>
          </>
        ) : null
      }
    >
      <p className="campo__ajuda">
        Escolhe os prints da app da balança — podes mandar vários da mesma pesagem, que eu
        junto-os pela data e hora — ou fotos de talões da farmácia. Até {MAXIMO_IMAGENS} de
        cada vez.
      </p>

      <input
        ref={inputFicheiro}
        type="file"
        accept="image/*"
        multiple
        onChange={aoEscolher}
        style={{ display: 'none' }}
      />

      <button
        className="btn btn--principal btn--largo"
        onClick={() => inputFicheiro.current?.click()}
        disabled={aLer || aGravar}
      >
        {aLer ? 'A ler as imagens…' : pesagens.length ? 'Escolher outras' : 'Escolher imagens'}
      </button>

      {aLer && (
        <div className="leitura leitura--ocupado">
          <div className="roda roda--p" />
          <span>A ler…</span>
        </div>
      )}

      {erro && <p className="alerta alerta--aviso">{erro}</p>}

      {pesagens.map((p) => {
        const campos = Object.entries(p.valores)
        return (
          <section key={p.id} className="cartao-pesagem">
            <div className="linha linha--espaco">
              <label className="campo__etiqueta" style={{ cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={p.incluir}
                  onChange={(e) => alterar(p.id, { incluir: e.target.checked })}
                  style={{ marginRight: 8 }}
                />
                {descreverData(p.data) || 'Sem data'}
                {p.hora ? ` · ${p.hora}` : ''}
              </label>
              <span className="selo-ia">{ROTULO_CONFIANCA[p.confianca]}</span>
            </div>

            <p className="campo__ajuda">
              {p.imagens.length === 1
                ? `Imagem ${p.imagens[0]}`
                : `Imagens ${p.imagens.join(', ')} juntas`}
              {p.fonte === 'talao' ? ' · talão de farmácia' : ' · app da balança'}
              {p.farmacia ? ` · ${p.farmacia}` : ''}
            </p>

            {p.precisaDeData && (
              <p className="alerta alerta--aviso">
                Não consegui ler a data nesta imagem. Confirma-a antes de gravar.
              </p>
            )}

            {/* O input nativo de data mostra os numeros no formato do
                sistema -- "03/12/2026" num telemovel em ingles. Posto por
                baixo da data por extenso, parecia contradize-la. Fica
                escondido ate alguem precisar mesmo de a corrigir; quem manda
                e a linha escrita por palavras. */}
            {p.precisaDeData || p.aCorrigirData ? (
              <label className="campo">
                <span className="campo__etiqueta">Corrigir a data</span>
                <input
                  type="date"
                  value={p.data}
                  max={hojeISO()}
                  onChange={(e) => alterar(p.id, { data: e.target.value })}
                />
              </label>
            ) : (
              <button
                type="button"
                className="btn btn--p"
                onClick={() => alterar(p.id, { aCorrigirData: true })}
              >
                Corrigir a data
              </button>
            )}

            {campos.length === 0 ? (
              <p className="alerta alerta--aviso">
                Não saiu daqui nenhum valor que este desafio siga.
              </p>
            ) : (
              <div className="grelha-campos">
                {campos.map(([campo, valor]) => (
                  <label key={campo} className="campo">
                    <span className="campo__etiqueta">
                      {CATEGORIAS_POR_ID[campo]?.nome || campo}
                    </span>
                    <input
                      type="number"
                      step="0.1"
                      inputMode="decimal"
                      value={valor}
                      onChange={(e) => alterarValor(p.id, campo, e.target.value)}
                    />
                  </label>
                ))}
              </div>
            )}

            {p.conflitos.length > 0 && (
              <div className="alerta alerta--aviso">
                <strong>Imagens em desacordo</strong>
                <ul className="leitura__lista">
                  {p.conflitos.map((c, i) => (
                    <li key={i}>
                      {c.nome}: a imagem {c.imagemQueFicou} diz{' '}
                      {comUnidade(c.ficou, CATEGORIAS_POR_ID[c.campo])}, a {c.imagemEmDesacordo} diz{' '}
                      {comUnidade(c.tambem, CATEGORIAS_POR_ID[c.campo])}. Ficou o primeiro — corrige
                      aqui em cima se for o outro.
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {p.ignorados.length > 0 && (
              <p className="campo__ajuda">
                Postos de lado por estarem fora do razoável: {p.ignorados.join(', ')}.
              </p>
            )}

            {p.observacoes && <p className="campo__ajuda">{p.observacoes}</p>}
          </section>
        )
      })}
    </Modal>
  )
}
