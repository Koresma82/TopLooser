# TopLooser — correcção do arranque preso

## 7 de dezembro, 23h30 — importar pesagens de várias imagens

Terceira porta de entrada, a juntar às duas que já havia. **A entrada à
mão e o talão da farmácia ficam exactamente como estavam.**

**O que mudou de desenho:** as três imagens de exemplo eram da *mesma*
pesagem — a app da balança não cabe num ecrã e a pessoa rola e tira
vários prints, todos com `12/03/2026 07:23` no topo. Portanto não é
"uma imagem, uma pesagem": é juntar pela data e hora.

- `netlify/functions/ler-talao.js` — aceita até 6 imagens num pedido só,
  reconhece talões de farmácia **e** prints de app de balança, e devolve
  uma entrada por imagem. O formato antigo (uma imagem) continua a
  funcionar, para um deploy a meio não partir uma app em cache.
- `src/lib/ocr.js` — `lerImagens()` e `agruparLeituras()`. Quem agrupa é
  código determinístico aqui no cliente, por data e hora, e não o modelo:
  assim pode ser testado.
- `src/components/evento/ModalImportar.jsx` — ecrã novo de confirmação.
- `EventoDetalhe` e `ModalRegisto` — as portas de entrada, no computador
  e no telemóvel.

**Campos que saem da balança:** peso, massa gorda (%), massa de gordura
(kg), massa sem gordura (kg), água, gordura visceral. O IMC não é lido de
propósito — a app calcula-o a partir do peso e da altura, e dois métodos
diferentes dariam números diferentes no mesmo gráfico.

**Decisões que valem a pena saber:**

*Nada é gravado sem alguém ver.* Lê-se tudo de uma vez e mostra-se a
lista; um toque grava todas. Continua a ser "gravar logo", no sentido de
não haver formulários um a um, mas um 6 lido como 8 não entra em silêncio.

*A data aparece por extenso* — "12 de março de 2026". O campo numérico
ficou escondido atrás de um "Corrigir a data", porque o input nativo
mostra a data no formato do sistema e chegava a contradizer visualmente a
linha de cima. `12/03/2026` enganou toda a gente que mexeu nisto, autor
da app incluído.

*Datas no futuro são recusadas* e as imagens em desacordo são
assinaladas, com o valor de cada uma e a imagem de onde veio. Fica o
primeiro, mas diz-se qual foi e deixa-se corrigir.

**Ensaiado:** 35 testes à lógica de agrupamento, conflitos, datas e
limites — incluindo os valores reais das três imagens. E o ecrã corrido a
sério num iPhone 13 simulado, com o serviço de leitura substituído por um
duplo: três imagens entram, sai uma pesagem com seis campos, o aviso de
desacordo aparece, e nenhum erro em consola.

**Para produção é preciso:** a `ANTHROPIC_API_KEY` nas variáveis do
Netlify — a mesma que já serve o talão da farmácia. Se já lá está, não é
preciso fazer nada. Continua a ser só do servidor: nunca `VITE_`, nunca
no `SECRETS_SCAN_OMIT_KEYS`.

---

## 7 de dezembro, 22h30 — o login na app instalada do iPhone

Com tudo o resto já resolvido, a avaria ficou isolada e é real:

Na app instalada no ecrã inicial, o iOS abre o `accounts.google.com`
numa **folha separada**, por ser outro domínio. Escolhe-se a conta, a
folha fecha — e a app nunca recebe o resultado, porque a folha é um
contexto de navegação à parte, com armazenamento próprio. Volta-se ao
ecrã de entrada como se nada tivesse acontecido.

A solução é a recomendada pela equipa do Firebase: pôr o login a
acontecer no próprio domínio do site. Assim o iOS não sai da app e a
navegação fica dentro do `scope` do manifesto.

**Neste pacote (passos 1 e 2 de 3):**

- `public/_redirects` apagado — o `/*` dele era processado antes do
  `netlify.toml` e engolia o proxy;
- proxy `/__/auth/*` reactivado no `netlify.toml`, com as condições todas
  escritas por cima.

**Falta o passo 3, que é na Google e tem de ser feito PRIMEIRO** (ver a
mensagem/README): registar a origem e o URI de redireccionamento no
cliente OAuth. Foi exactamente isto que faltou a 4 de dezembro e que
partiu o login em todo o lado.

**Ordem segura:** Google primeiro (só acrescenta, não parte nada), depois
este deploy, e a variável `VITE_FB_AUTH_DOMAIN` em **último** — é ela que
liga tudo.

**Rollback:** repor `VITE_FB_AUTH_DOMAIN` em
`toplooser-prod.firebaseapp.com` e refazer o deploy. Uma variável, sem
mexer em código.

---

## 7 de dezembro, 22h15 — o atalho deixa de ficar preso na versão antiga

Até aqui, a cada deploy era preciso apagar o atalho do ecrã inicial e
voltar a criá-lo para o telemóvel ver a versão nova.

A razão: os ficheiros em `/assets/*` trazem um hash no nome e por isso
podiam ficar guardados para sempre — mas o `index.html`, que é quem diz
**quais** são os nomes dessa vez, não tinha regra nenhuma de cache. O
telefone guardava-o e continuava a pedir os assets velhos. Apagar o atalho
era a única forma de o obrigar a ir buscar o `index.html` outra vez.

**Feito:** `/`, `/index.html`, `/arranque.js` e `/manifest.webmanifest`
passam a `max-age=0, must-revalidate`. Isso não quer dizer "descarrega
sempre" — quer dizer "pergunta sempre se mudou"; se não mudou, a resposta
é um 304 vazio. Os `/assets/*` continuam imutáveis, como devem ser.

O `arranque.js` e o manifesto precisavam da mesma regra porque estão em
`public/` e vão para o site com o nome tal e qual, sem hash.

**Nota:** este deploy ainda é apanhado pela cache antiga. É a última vez
que precisas de apagar o atalho; a partir do seguinte, deixa de ser
preciso.

---

## 7 de dezembro, 22h — REVERTIDO: o `_redirects` volta

**O login com a Google deixou de funcionar, no iPhone e no PC.** No
telemóvel o botão fica em "A entrar…" para sempre; no PC fica em ciclo e
não passa do ecrã da Google.

A causa fui eu. A única coisa que mexi hoje no caminho do login foi
apagar o `public/_redirects` (ver "1." mais abaixo). Isso activou o proxy
`/__/auth/*` do `netlify.toml`, que estava adormecido desde que foi
escrito — e o proxy sozinho não chega. Precisa de duas metades:

1. `VITE_FB_AUTH_DOMAIN = toplooser.netlify.app` nas variáveis do site;
2. `https://toplooser.netlify.app/__/auth/handler` registado como URI de
   redireccionamento no cliente OAuth, em **Google Auth Platform →
   Clients**.

Sem a segunda, a Google recusa o regresso e o login fica em ciclo — que é
exactamente o que se vê.

O raciocínio que me levou a apagar o ficheiro estava certo em abstracto: a
documentação da Netlify diz mesmo que o `_redirects` é processado primeiro
e tapa o `netlify.toml`. O erro foi outro — activei uma regra sem poder
verificar se as condições dela estavam reunidas, e as condições não
estavam. O `_redirects` que eu julgava ser o bug era, na prática, o que
mantinha o login a funcionar.

**Feito:**

- `public/_redirects` reposto, igual ao original, byte a byte.
- O proxy `/__/auth/*` ficou **comentado** no `netlify.toml`, com as
  condições escritas por cima. Assim deixa de ser uma armadilha à espera
  de quem apague o `_redirects` sem saber do resto.

**Nota sobre o "missing initial state" de outubro:** continua por
resolver, e a ordem certa para lhe pegar é a inversa da que eu segui —
primeiro `VITE_FB_AUTH_DOMAIN` e o URI no OAuth, confirmar o login num
deploy de `test`, e só então apagar o `_redirects`. Nunca ao contrário.

As restantes correcções mantêm-se todas: o `AuthContext` que já não prende
a app ao Firestore, o long-polling, os prazos nas listas e o vigia. Essas
não tocam no login.

---

## 7 de dezembro, 21h — retirada a retoma automática

O painel do vigia apareceu no iPhone com `build 2026-12-07 21:57 · prod`,
`erros nenhum` e **`espera 2s`**. Os 2 segundos denunciaram tudo: o vigia
só mostra o painel aos 15, portanto aquele painel não veio do vigia —
veio da retoma automática do modo autónomo, que tinha um erro grosseiro:

```js
window.addEventListener('pagehide', function () {
  if (!haSessao()) escrever(CHAVE_PENDENTE, String(Date.now()))
})
```

Isto marcava "a meio de um login" sempre que a app era escondida **sem
sessão iniciada** — ou seja, sempre que a app instalada no ecrã inicial
era fechada no ecrã de entrada, que é o caso normal. Na abertura seguinte
a retoma via a marca, concluía que o webview tinha ficado suspenso a
voltar do Google, e recarregava. Duas vezes. À terceira desistia e
mostrava o painel, de imediato, porque esse caminho chamava
`mostrarPainel()` sem passar pelo relógio dos 15 segundos.

A app estava boa. Era o vigia que a recarregava em ciclo e depois a
acusava de avariada.

**Feito:** a retoma foi retirada por inteiro — não remendada. Era uma
mitigação especulativa para o bloqueio de outubro em modo autónomo, e
esse bloqueio explica-se muito melhor pelo `public/_redirects`, que
tapava o proxy `/__/auth/*` e fazia o handler de autenticação do Firebase
devolver o HTML da app (ver ponto 1 abaixo). Uma correcção automática que
dispara sozinha com um palpite errado é pior do que não ter correcção
nenhuma.

O vigia fica, e fica só como instrumento: observa, relata, não mexe. A
linha "sessão" ainda diz "a meio de um login" quando o Firebase tem um
redireccionamento por concluir, mas isso é leitura, não acção.

**Ensaiado:** app instalada, deslogada, três ciclos de esconder e voltar
a mostrar → **nenhuma recarga** e nenhum painel. Com o Firestore
encravado, a app continua a desenhar-se aos 3 s e a lista desiste aos 15
com a mensagem certa. Com o bundle partido, o painel aparece aos 15 s e
diz `espera 15s` — não 2.

---

## 4 de dezembro — as três causas de origem

Partiu do relatório: *"de vez em quando abro no telemóvel e fica assim"*,
com a app parada no "A carregar…" no Safari do iPhone, em 5G, aberta a
partir do WhatsApp.

Não era um problema só. Eram três, e os três estavam no que está em
produção.

---

## 1. O `_redirects` tapava o proxy de autenticação  *(o mais grave)*

`public/_redirects` tinha uma regra única:

```
/*    /index.html   200
```

A documentação da Netlify diz que *"rules in the `_redirects` file are
always processed first, followed by rules in the Netlify configuration
file"*. Como essa regra apanha tudo, o proxy `/__/auth/*` do
`netlify.toml` **nunca chegava a ser consultado**: os pedidos ao handler
de autenticação do Firebase recebiam o HTML da app.

É a origem do `missing initial state` apanhado no iPhone em outubro. A
correcção estava no `netlify.toml` desde essa altura, mas estava tapada.

**Feito:** `public/_redirects` apagado. O `netlify.toml` já tem as duas
regras pela ordem certa — primeiro o proxy, depois o apanha-tudo da SPA.

---

## 2. O `AuthContext` prendia a app ao Firestore

Em `src/contexts/AuthContext.jsx`, dentro do `onAuthStateChanged`:

```js
const entradaNova = await guardarPerfil(u)   // getDoc + setDoc
...
setACarregar(false)                           // só depois disto
```

`guardarPerfil` fala com o Firestore. Quando o Firestore encrava não
devolve erro: fica calado e volta a tentar indefinidamente. O `getDoc`
nunca resolvia nem rejeitava, o `catch` nunca disparava, o
`setACarregar(false)` nunca corria — e o ecrã ficava no "A carregar…"
para sempre. Não havia temporizador nenhum.

**Feito:** a app aparece assim que o Auth responde. Saber quem entrou não
depende do Firestore. O perfil passa a ser gravado em segundo plano; se
falhar, perde-se uma contagem de entrada na auditoria e mais nada. Há
ainda um prazo de 10 segundos para o caso de o Auth não responder de todo.

---

## 3. O Firestore encravava em redes móveis

`src/firebase/config.js` usava `getFirestore(app)`. O transporte por
omissão é WebChannel, que precisa de uma ligação de longa duração — e
essa ligação fica muitas vezes a meio em redes móveis, atrás de proxies,
ou quando o Safari abre a página a partir de outra app.

**Feito:** `initializeFirestore` com `experimentalAutoDetectLongPolling`,
que faz o SDK perceber sozinho que o WebChannel não está a passar e mudar
para long-polling.

---

## Além disso

**Listas com prazo.** As páginas de eventos ficavam a rodar para sempre
pela mesma razão (o `onSnapshot` não chama nem dados nem erro). Passam a
desistir ao fim de 15 segundos e a mostrar o que aconteceu, com um botão
para tentar de novo.

**Vigia do arranque** (`public/arranque.js`). JavaScript simples,
carregado pelo `index.html` antes do bundle, sem React e sem Firebase —
continua a funcionar mesmo que um módulo rebente a carregar. Ao fim de 15
segundos com a app presa a arrancar, tapa o ecrã com um painel de
diagnóstico: data do build, rede, sessão, se é browser ou app instalada, e
os erros apanhados, mais os botões *Tentar de novo* e *Limpar sessão e
recomeçar*.

Trata também do bug do Safari em modo autónomo: na app instalada no ecrã
inicial, o webview fica suspenso ao voltar de `accounts.google.com` e o
JavaScript deixa de correr. Quando a app volta a estar visível, o vigia
força uma recarga para a acordar — no máximo duas vezes, para não entrar
em ciclo.

**Carimbo do build.** O `vite.config.js` injecta no HTML uma meta com a
data de compilação, que o vigia mostra. Serve para responder de imediato à
pergunta que arrastámos semanas: se disser "desconhecido (build antigo)"
ou uma data velha, o telemóvel está a correr uma versão anterior e o
problema é de deploy, não de código.

---

## Ficheiros alterados

```
apagado   public/_redirects
novo      public/arranque.js
novo      ALTERACOES.md
M         index.html                      carrega o vigia
M         vite.config.js                  carimbo do build
M         src/firebase/config.js          long-polling
M         src/contexts/AuthContext.jsx    não espera pelo Firestore
M         src/hooks/useEventos.js         prazo e descreverErro()
M         src/pages/Eventos.jsx           mostra o erro
M         src/pages/EventoDetalhe.jsx     mostra o erro
M         src/components/Comuns.jsx       data-arranque no spinner
M         src/App.jsx                     marca o spinner de arranque
```

Nenhum ficheiro teu de configuração vai no pacote: os `.env.*` e o
`.firebaserc` ficam como estão.

---

## Ensaiado

Compilado e corrido num iPhone 13 simulado (Playwright), com o SDK do
Firebase substituído por um duplo que reproduz a avaria — a autenticação
responde, o Firestore fica calado para sempre:

| cenário | antes | agora |
|---|---|---|
| Firestore encravado, 3 s | preso no "A carregar…" | app desenhada e utilizável |
| Firestore encravado, 17 s | preso | "O servidor não respondeu", com *Tentar de novo* |
| app desenhada mas lista a carregar | — | o vigia **não** aparece (correcto) |
| bundle que rebenta a carregar | ecrã preto | painel do vigia com o erro exacto |
| app que arranca aos 18 s | — | o painel desaparece sozinho |

O build de produção foi verificado: a meta do carimbo e o `arranque.js`
ficam ambos no `dist/`.

---

## Como aplicar

```
git checkout dev
# descompactar por cima
git add -A
git commit -m "Corrige o arranque preso: _redirects, AuthContext e long-polling"
git push origin dev
```

Confirmar no deploy de dev, depois merge para `test` e para `main`.

Depois do deploy de produção, vale a pena repetir no iPhone o caminho que
falhava: abrir o link a partir do WhatsApp e entrar com a Google.

---

## Por resolver

**O proxy de autenticação aponta sempre para produção.** A regra
`/__/auth/*` do `netlify.toml` envia para `toplooser-prod.firebaseapp.com`
em todos os contextos, incluindo os deploys de `dev` e `test`. Enquanto a
`VITE_FB_AUTH_DOMAIN` desses contextos continuar a ser
`toplooser-test.firebaseapp.com`, a regra não é usada lá e não faz mal
nenhum. Só é preciso mexer se quiseres o mesmo truque do domínio próprio
nos ambientes de teste — e aí convém fazê-lo com cuidado, porque no
`netlify.toml` os redirects por contexto substituem os globais em bloco,
e a regra da SPA teria de ser repetida.

**`.env.development` e `.env.production` estão a mais.** Os modos deste
projecto chamam-se `dev`, `test` e `prod`, portanto o Vite carrega
`.env.dev`, `.env.test` e `.env.prod`. Aqueles dois nunca são lidos e só
baralham quem for à procura. Podes apagá-los.
