import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import {
  Auth,
  signInWithEmailAndPassword,
  signOut,
  createUserWithEmailAndPassword,
  authState,
} from '@angular/fire/auth';
import { Firestore, doc, getDoc, setDoc, collection, addDoc } from '@angular/fire/firestore';
import { Observable, from } from 'rxjs';
import { switchMap, filter, take } from 'rxjs/operators';

export type UserRole = 'admin' | 'elecom' | 'student';

export interface User {
  id: string;
  email: string;
  role: UserRole;
  name: string;
  studentId?: string;
  createdAt?: string;
}

const VOTER_EMAIL_DOMAIN = 'evoting.voter.com';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private auth = inject(Auth);
  private firestore = inject(Firestore);
  private router = inject(Router);

  // ── Auth ready stream ─────────────────────────────────────────
  // Emits once Firebase Auth has initialized (user or null).
  // Use this in dashboards: authReady$.pipe(take(1)).subscribe(() => loadData())
  readonly authReady$: Observable<any> = authState(this.auth);

  // ── Login ─────────────────────────────────────────────────────
  async login(email: string, password: string): Promise<User> {
    const credential = await signInWithEmailAndPassword(this.auth, email, password);
    const uid = credential.user.uid;

    const userDoc = await getDoc(doc(this.firestore, 'users', uid));

    if (!userDoc.exists()) {
      throw new Error('User not found in database');
    }

    const user: User = {
      id: userDoc.id,
      ...(userDoc.data() as Omit<User, 'id'>),
    };

    localStorage.setItem('user', JSON.stringify(user));
    localStorage.setItem('isLoggedIn', 'true');

    return user;
  }

  // ── Register Voter ────────────────────────────────────────────
  async registerVoter(data: {
    photo?: string;
    studentId: string;
    name: string;
    course: string;
    year: string;
    password: string;
  }): Promise<void> {
    const { studentId, name, course, year, password, photo = '' } = data;

    const fakeEmail = `${studentId.trim()}@${VOTER_EMAIL_DOMAIN}`;

    const credential = await createUserWithEmailAndPassword(this.auth, fakeEmail, password);
    const uid = credential.user.uid;

    await setDoc(doc(this.firestore, 'users', uid), {
      email: fakeEmail,
      role: 'student' as UserRole,
      name,
      studentId,
      createdAt: new Date().toISOString(),
    });

    await addDoc(collection(this.firestore, 'voters'), {
      studentId,
      name,
      course,
      year,
      hasVoted: false,
      verifiedAt: null,
      photo: photo || null,
      uid,
      createdAt: new Date().toISOString(),
    });
  }

  // ── Helper ────────────────────────────────────────────────────
  static buildVoterEmail(studentId: string): string {
    return `${studentId.trim()}@${VOTER_EMAIL_DOMAIN}`;
  }

  // ── Logout ────────────────────────────────────────────────────
  async logout(): Promise<void> {
    await signOut(this.auth);
    localStorage.removeItem('user');
    localStorage.removeItem('isLoggedIn');
    this.router.navigate(['/login']);
  }

  getCurrentUser(): User | null {
    const raw = localStorage.getItem('user');
    return raw ? JSON.parse(raw) : null;
  }

  isLoggedIn(): boolean {
    return localStorage.getItem('isLoggedIn') === 'true';
  }

  getRole(): UserRole | null {
    return this.getCurrentUser()?.role ?? null;
  }
}
