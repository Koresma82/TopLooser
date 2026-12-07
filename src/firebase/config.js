import { initializeApp } from 'firebase/app'
import { getAuth, GoogleAuthProvider } from 'firebase/auth'
import { initializeFirestore } from 'firebase/firestore'
import { getStorage } from 'firebase/storage'

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FB_API_KEY,
  authDomain: import.meta.env.VITE_FB_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FB_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FB_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FB_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FB_APP_ID
}

export const configuracaoEmFalta = !firebaseConfig.apiKey || !firebaseConfig.projectId

export const AMBIENTE = import.meta.env.VITE_AMBIENTE || 'dev'
export const EMAIL_ADMIN = (import.meta.env.VITE_ADMIN_EMAIL || 'koresma@gmail.com').toLowerCase()

const app = initializeApp(firebaseConfig)

export const auth = getAuth(app)

// O Firestore fala por omissão através de WebChannel, que precisa de uma
// ligação de longa duração. Em redes móveis, atrás de proxies ou quando o
// Safari abre a página a partir de outra app, essa ligação fica muitas vezes a
// meio: não liga nem falha. O Firestore não desiste — tenta outra vez para
// sempre — e quem estiver à espera de um getDoc fica à espera indefinidamente.
//
// Com esta opção o SDK percebe sozinho que o WebChannel não está a passar e
// muda para long-polling, que atravessa essas redes.
export const db = initializeFirestore(app, {
  experimentalAutoDetectLongPolling: true
})

export const storage = getStorage(app)

export const googleProvider = new GoogleAuthProvider()
googleProvider.setCustomParameters({ prompt: 'select_account' })

export default app
