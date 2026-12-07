/*
 * TopLooser — vigia do arranque
 *
 * Carregado pelo index.html antes do bundle da app. Nao faz parte do build:
 * e JavaScript simples, sem imports, sem React e sem Firebase, para continuar
 * a funcionar mesmo que um modulo da app rebente a carregar.
 *
 * Faz duas coisas:
 *
 *  1. VIGIA — passados 15 segundos, se o ecra ainda estiver preso no
 *     "A carregar...", tapa-o com um painel de diagnostico (data do build,
 *     rede, sessao, erros apanhados) e dois botoes de recuperacao. O painel e
 *     para ser fotografado.
 *
 *  2. RETOMA — na app instalada no ecra inicial (modo autonomo), o Safari
 *     suspende o webview quando se volta de accounts.google.com e o
 *     JavaScript deixa de correr, nem os temporizadores disparam. Assim que a
 *     app volta a estar visivel, forcamos uma recarga para a obrigar a acordar.
 */
(function () {
  'use strict'

  var LIMITE_MS = 15000
  var INTERVALO_MS = 1000
  var MAXIMO_DE_ERROS = 4

  var erros = []
  var painel = null
  var relogio = null
  var arranque = Date.now()

  /* ---------------------------------------------------------------- bases */

  function versaoDoBuild() {
    var meta = document.querySelector('meta[name="toplooser-build"]')
    var valor = meta && meta.getAttribute('content')
    if (!valor || valor.indexOf('%') === 0) return 'desconhecido (build antigo)'
    return valor
  }

  function emModoAutonomo() {
    if (window.navigator && window.navigator.standalone === true) return true
    if (typeof window.matchMedia !== 'function') return false
    return window.matchMedia('(display-mode: standalone)').matches
  }

  /* ---------------------------------------------------------------- erros */

  function registarErro(origem, detalhe) {
    var texto = String(detalhe === undefined || detalhe === null ? '' : detalhe).slice(0, 300)
    if (!texto) return
    erros.push(origem + ': ' + texto)
    while (erros.length > MAXIMO_DE_ERROS) erros.shift()
    if (painel) desenharConteudo()
  }

  window.addEventListener('error', function (e) {
    registarErro('erro', (e && e.message) || 'erro sem mensagem')
  })

  window.addEventListener('unhandledrejection', function (e) {
    var motivo = e && e.reason
    registarErro('promessa', (motivo && (motivo.code || motivo.message)) || motivo)
  })

  var consoleOriginal = console.error
  console.error = function () {
    var partes = []
    for (var i = 0; i < arguments.length; i += 1) {
      var a = arguments[i]
      partes.push((a && a.message) || a)
    }
    registarErro('console', partes.join(' '))
    return consoleOriginal.apply(console, arguments)
  }

  /* ---------------------------------------------------------------- estado */

  function aindaACarregar() {
    var raiz = document.getElementById('root')
    if (!raiz) return true

    var texto = raiz.innerText || raiz.textContent || ''
    if (!texto.replace(/\s/g, '')) return true // React ainda nao montou nada

    // O spinner de arranque traz data-arranque. Uma lista a carregar dentro de
    // uma app que ja funciona nao traz, e por isso nao conta como avaria.
    if (raiz.querySelector('[data-arranque]')) return true

    // Build antigo, sem a marca: so o ecra de arranque e curto o suficiente
    // para ter apenas a mensagem e mais nada.
    return texto.indexOf('A carregar') !== -1 && texto.replace(/\s+/g, ' ').trim().length < 40
  }

  function estadoDaSessao() {
    try {
      for (var i = 0; i < window.localStorage.length; i += 1) {
        var chave = window.localStorage.key(i)
        if (chave && chave.indexOf('firebase:authUser:') === 0) {
          try {
            var dados = JSON.parse(window.localStorage.getItem(chave))
            return 'sessao guardada (' + (dados.email || 'sem email') + ')'
          } catch (e2) {
            return 'sessao guardada'
          }
        }
      }
      if (autenticacaoPendente()) return 'a meio de um login'
    } catch (e) {
      return 'armazenamento bloqueado pelo Safari'
    }
    return 'sem sessao guardada'
  }

  // So para o painel dizer em que pe estao as coisas. O Firebase deixa esta
  // chave em sessionStorage enquanto um redireccionamento de login esta por
  // concluir. E leitura, nada mais: o vigia nao age com base nisto.
  function autenticacaoPendente() {
    try {
      for (var i = 0; i < window.sessionStorage.length; i += 1) {
        var chave = window.sessionStorage.key(i)
        if (chave && chave.indexOf('firebase:pendingRedirect') === 0) return true
      }
    } catch (e) {
      /* sessionStorage inacessivel */
    }
    return false
  }

  /* ------------------------------------------------------------ recuperar */

  function recarregar() {
    var url = window.location.origin + window.location.pathname + '?r=' + Date.now()
    window.location.replace(url)
  }

  function limparTudoERecomecar() {
    try {
      var aRemover = []
      for (var i = 0; i < window.localStorage.length; i += 1) {
        var chave = window.localStorage.key(i)
        if (chave && (chave.indexOf('firebase:') === 0 || chave.indexOf('toplooser:') === 0)) {
          aRemover.push(chave)
        }
      }
      for (var j = 0; j < aRemover.length; j += 1) window.localStorage.removeItem(aRemover[j])
      window.sessionStorage.clear()
    } catch (e) {
      /* seguimos para as bases de dados */
    }

    var bases = ['firebaseLocalStorageDb']
    var porFechar = bases.length
    function seguir() {
      porFechar -= 1
      if (porFechar <= 0) recarregar()
    }
    for (var k = 0; k < bases.length; k += 1) {
      try {
        var pedido = window.indexedDB.deleteDatabase(bases[k])
        pedido.onsuccess = seguir
        pedido.onerror = seguir
        pedido.onblocked = seguir
      } catch (e) {
        seguir()
      }
    }
    setTimeout(recarregar, 2500)
  }

  /* --------------------------------------------------------------- painel */

  function linha(rotulo, valor) {
    return (
      '<div style="display:flex;gap:10px;padding:7px 0;border-bottom:1px solid #22262e">' +
      '<span style="color:#6b7488;flex:0 0 92px">' + rotulo + '</span>' +
      '<span style="color:#e6e8ec;flex:1;word-break:break-word">' + valor + '</span>' +
      '</div>'
    )
  }

  function desenharConteudo() {
    if (!painel) return

    var listaDeErros = '<span style="color:#6b7488">nenhum</span>'
    if (erros.length) {
      listaDeErros = ''
      for (var i = 0; i < erros.length; i += 1) {
        listaDeErros += '<div style="color:#f0a0a0;padding:4px 0">' + erros[i] + '</div>'
      }
    }

    painel.innerHTML =
      '<div style="max-width:420px;margin:0 auto;padding:28px 20px">' +
        '<h1 style="font-size:1.1rem;color:#e6e8ec;margin:0 0 6px">A app demorou demasiado</h1>' +
        '<p style="color:#6b7488;font-size:.85rem;margin:0 0 20px;line-height:1.5">' +
          'Ficou presa no arranque. Tira uma fotografia a este ecra antes de tentares de novo.' +
        '</p>' +
        '<div style="font-size:.8rem;font-family:ui-monospace,Menlo,monospace">' +
          linha('build', versaoDoBuild()) +
          linha('rede', navigator.onLine ? 'ligado' : 'SEM LIGACAO') +
          linha('sessao', estadoDaSessao()) +
          linha('ecra', emModoAutonomo() ? 'app instalada' : 'browser') +
          linha('espera', Math.round((Date.now() - arranque) / 1000) + 's') +
          linha('hora', new Date().toLocaleTimeString('pt-PT')) +
        '</div>' +
        '<div style="margin-top:16px;font-size:.78rem;font-family:ui-monospace,Menlo,monospace">' +
          '<div style="color:#6b7488;margin-bottom:4px">erros</div>' + listaDeErros +
        '</div>' +
        '<button id="tl-recarregar" style="width:100%;margin-top:22px;padding:14px;border:0;' +
          'border-radius:12px;background:#22c55e;color:#06220f;font-size:1rem;font-weight:600">' +
          'Tentar de novo</button>' +
        '<button id="tl-limpar" style="width:100%;margin-top:10px;padding:14px;' +
          'border:1px solid #2b303a;border-radius:12px;background:transparent;color:#9aa3b2;' +
          'font-size:.9rem">Limpar sessao e recomecar</button>' +
      '</div>'

    var botaoRecarregar = document.getElementById('tl-recarregar')
    var botaoLimpar = document.getElementById('tl-limpar')
    if (botaoRecarregar) botaoRecarregar.onclick = recarregar
    if (botaoLimpar) botaoLimpar.onclick = limparTudoERecomecar
  }

  function mostrarPainel() {
    if (painel) return
    painel = document.createElement('div')
    painel.id = 'toplooser-vigia'
    painel.setAttribute(
      'style',
      'position:fixed;inset:0;z-index:99999;background:#0f1115;overflow:auto;' +
        '-webkit-font-smoothing:antialiased;' +
        'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;' +
        'padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)'
    )
    document.body.appendChild(painel)
    desenharConteudo()
  }

  function esconderPainel() {
    if (!painel) return
    if (painel.parentNode) painel.parentNode.removeChild(painel)
    painel = null
  }

  /* --------------------------------------------------------------- relogio */

  // O vigia observa e relata. Nao recarrega a app sozinho.
  //
  // Houve aqui uma "retoma" que, em modo autonomo, recarregava a pagina a
  // tentar acordar um webview suspenso. Fazia mais mal do que bem: marcava
  // "a meio de um login" em qualquer pagehide sem sessao -- ou seja, sempre
  // que a app instalada era fechada no ecra de entrada -- e na abertura
  // seguinte recarregava duas vezes e acusava de avaria uma app que estava
  // boa. Uma correccao automatica que dispara sozinha com um palpite errado
  // e pior do que nao ter correccao nenhuma.
  //
  // O bloqueio que ela tentava contornar explica-se pelo public/_redirects,
  // que tapava o proxy /__/auth/* do netlify.toml e fazia o handler de
  // autenticacao do Firebase devolver o HTML da app. Isso ja esta corrigido.

  relogio = setInterval(function () {
    if (!aindaACarregar()) {
      esconderPainel()
      clearInterval(relogio)
      relogio = null
      return
    }
    if (Date.now() - arranque >= LIMITE_MS) mostrarPainel()
  }, INTERVALO_MS)
})()
