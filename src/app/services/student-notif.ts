import { Injectable, inject, signal, computed } from '@angular/core';
import {
  Firestore,
  collection,
  collectionData,
  doc,
  updateDoc,
  writeBatch,
  query,
  where,
  orderBy,
} from '@angular/fire/firestore';
import { AuthService } from './auth';

export interface StudentNotification {
  id: string;
  type: 'election' | 'vote' | 'candidate' | 'announcement' | 'apply' | 'submitted' | 'admin';
  title: string;
  message: string;
  time: string;
  createdAt: string;
  read: boolean;
  seen?: boolean;
  studentId?: string;
  role?: string;
}
@Injectable({ providedIn: 'root' })
export class StudentNotificationService {
  private firestore = inject(Firestore);
  private auth = inject(AuthService);

  private _notifications = signal<StudentNotification[]>([]);

  readonly notifications = this._notifications.asReadonly();

  readonly unreadCount = computed(
    () => this._notifications().filter((n) => !n.read && !n.seen).length,
  );

  loadNotifications(): void {
    const user = this.auth.getCurrentUser();
    if (!user) return;

    const studentId = (user as any).studentId || user.id;

    const ref = collection(this.firestore, 'notifications');

    // Query notifications meant for this student by studentId
    const q = query(ref, where('studentId', '==', studentId), orderBy('createdAt', 'desc'));

    collectionData(q, { idField: 'id' }).subscribe((docs) => {
      const mapped = docs.map(
        (d: any) =>
          ({
            id: d.id,
            type: d.type ?? 'announcement',
            title: d.title ?? '',
            message: d.message ?? '',
            createdAt: d.createdAt ?? '',
            time: d.createdAt ? this.formatTime(d.createdAt) : '',
            read: d.seen ?? false,
            seen: d.seen ?? false,
            studentId: d.studentId,
            role: d.role,
          }) as StudentNotification,
      );

      this._notifications.set(mapped);
    });
  }

  async markRead(id: string): Promise<void> {
    try {
      const ref = doc(this.firestore, 'notifications', id);
      await updateDoc(ref, { seen: true });
    } catch (e) {
      console.error('markRead error:', e);
    }
    this._notifications.update((list) =>
      list.map((n) => (n.id === id ? { ...n, read: true, seen: true } : n)),
    );
  }

  async markAllRead(): Promise<void> {
    try {
      const batch = writeBatch(this.firestore);
      this._notifications()
        .filter((n) => !n.read)
        .forEach((n) => {
          batch.update(doc(this.firestore, 'notifications', n.id), { seen: true });
        });
      await batch.commit();
    } catch (e) {
      console.error('markAllRead error:', e);
    }
    this._notifications.update((list) => list.map((n) => ({ ...n, read: true, seen: true })));
  }

  private formatTime(createdAt: string): string {
    if (!createdAt) return '';
    const date = new Date(createdAt);
    if (isNaN(date.getTime())) return '';
    const now = new Date();
    const diff = Math.floor((now.getTime() - date.getTime()) / 1000);
    if (diff < 60) return 'Just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
}
