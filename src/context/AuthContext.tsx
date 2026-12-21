import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  User as FirebaseUser,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testConnection,
} from '../lib/firebase';
import { BOOTSTRAP_ADMIN_EMAIL } from '../lib/constants';
import { logAuditEvent } from '../lib/audit';
import { AppUser, UserRole } from '../types';

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  profile: AppUser | null;
  role: UserRole | null;
  isAdmin: boolean;
  authReady: boolean;
  connectionOk: boolean | null;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<AppUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [connectionOk, setConnectionOk] = useState<boolean | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    testConnection().then(setConnectionOk);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthError(null);

      if (!user) {
        setProfile(null);
        setAuthReady(true);
        return;
      }

      try {
        const userRef = doc(db, 'users', user.uid);
        const snap = await getDoc(userRef);
        const now = new Date().toISOString();
        const isBootAdmin =
          Boolean(user.emailVerified) &&
          user.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();

        if (!snap.exists()) {
          const newProfile: AppUser = {
            uid: user.uid,
            email: user.email || '',
            displayName: (user.displayName || user.email || 'MOIL User').slice(0, 120),
            role: isBootAdmin ? 'admin' : 'viewer',
            active: true,
            photoURL: user.photoURL || '',
            createdAt: now,
            updatedAt: now,
            lastLoginAt: now,
          };
          await setDoc(userRef, newProfile);
          setProfile(newProfile);
          await logAuditEvent({
            action: 'USER_REGISTERED',
            entityType: 'user',
            entityId: user.uid,
            description: `First sign-in registered as ${newProfile.role}: ${newProfile.email}`,
            userRole: newProfile.role,
          });
        } else {
          const data = snap.data() as AppUser;
          await updateDoc(userRef, {
            displayName: (user.displayName || data.displayName || user.email || 'MOIL User').slice(0, 120),
            photoURL: user.photoURL || data.photoURL || '',
            lastLoginAt: now,
            updatedAt: now,
          });
          const merged: AppUser = {
            ...data,
            displayName: user.displayName || data.displayName,
            photoURL: user.photoURL || data.photoURL,
            lastLoginAt: now,
            updatedAt: now,
            role: isBootAdmin ? 'admin' : data.role,
          };
          setProfile(merged);
          await logAuditEvent({
            action: 'USER_LOGIN',
            entityType: 'user',
            entityId: user.uid,
            description: `Signed in (${merged.role}): ${merged.email}`,
            userRole: merged.role,
          });
        }
      } catch (err) {
        console.error('Auth profile error:', err);
        setAuthError('Unable to load user permissions from Firestore.');
        try {
          handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
        } catch {
          // Handled via state above so login screen displays clean message
        }
      } finally {
        setAuthReady(true);
      }
    });

    return () => unsub();
  }, []);

  const signInWithGoogle = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      if (code === 'auth/unauthorized-domain') {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
        setAuthError(
          `Domain "${host}" is not authorized for Firebase sign-in yet. Add "${host}" in Firebase Console → Authentication → Settings → Authorized domains, then refresh and sign in again.`,
        );
        return;
      }
      const message = err instanceof Error ? err.message : 'Sign-in failed.';
      setAuthError(message);
    }
  };

  const logout = async () => {
    await logAuditEvent({
      action: 'USER_LOGOUT',
      entityType: 'user',
      entityId: firebaseUser?.uid,
      description: `Signed out: ${firebaseUser?.email || 'unknown'}`,
      userRole: profile?.role,
    });
    await signOut(auth);
  };

  const effectiveRole: UserRole | null = profile?.active ? profile.role : null;

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        role: effectiveRole,
        isAdmin: effectiveRole === 'admin',
        authReady,
        connectionOk,
        authError,
        signInWithGoogle,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
