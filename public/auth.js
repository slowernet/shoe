import { getAuth, GoogleAuthProvider, signInWithPopup, signOut as firebaseSignOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js'
import { app } from '/store.js'

export const auth = getAuth(app)

export const toAppUser = user => user ? { email: user.email?.toLowerCase() ?? null, name: user.displayName ?? null, photoURL: user.photoURL ?? null } : null

export const signIn = () => signInWithPopup(auth, new GoogleAuthProvider())

export const signOut = () => firebaseSignOut(auth)

export const onUserChange = callback => onAuthStateChanged(auth, user => callback(toAppUser(user)))

export const currentEmail = () => toAppUser(auth.currentUser)?.email ?? null
