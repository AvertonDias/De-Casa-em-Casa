
"use client";

import { useEffect } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { ref, onValue, onDisconnect, set, serverTimestamp } from 'firebase/database';
import { auth, rtdb } from '@/lib/firebase';

export const usePresence = () => {
  useEffect(() => {
    let cleanupConnected: (() => void) | null = null;

    const unsubscribeAuth = onAuthStateChanged(auth, (firebaseUser: User | null) => {
      if (cleanupConnected) {
        cleanupConnected();
        cleanupConnected = null;
      }

      // Visitantes/anônimos nunca gravam presença
      if (!firebaseUser || firebaseUser.isAnonymous) return;

      const userStatusDatabaseRef = ref(rtdb, `/status/${firebaseUser.uid}`);
      const connectedRef = ref(rtdb, '.info/connected');

      cleanupConnected = onValue(connectedRef, (snap) => {
        if (snap.val() === true) {
          onDisconnect(userStatusDatabaseRef).set({
            state: 'offline',
            last_changed: serverTimestamp(),
          }).then(() => {
            set(userStatusDatabaseRef, {
              state: 'online',
              last_changed: serverTimestamp(),
            }).catch(() => {});
          }).catch(() => {});
        }
      });
    });

    return () => {
      if (cleanupConnected) cleanupConnected();
      unsubscribeAuth();
    };
  }, []);
};
