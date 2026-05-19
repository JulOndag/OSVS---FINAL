import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  StudentNotification,
  StudentNotificationService,
} from '../../../../services/student-notif';

@Component({
  selector: 'app-student-notif',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './student-notif.html',
  styleUrl: './student-notif.scss',
})
export class StudentNotif implements OnInit {
  readonly notifService = inject(StudentNotificationService);

  filter: 'all' | 'unread' | 'election' | 'vote' | 'apply' | 'admin' = 'all';

  ngOnInit(): void {
    this.notifService.loadNotifications();
  }

  get filteredNotifs(): StudentNotification[] {
    const all = this.notifService.notifications();
    if (this.filter === 'all') return all;
    if (this.filter === 'unread') return all.filter((n) => !n.read);
    if (this.filter === 'admin')
      return all.filter((n) => n.type === 'announcement' || n.role === 'admin');
    if (this.filter === 'apply')
      return all.filter(
        (n) => n.type === 'apply' || n.type === 'submitted' || n.type === 'candidate',
      );
    return all.filter((n) => n.type === this.filter);
  }

  markRead(n: StudentNotification): void {
    if (!n.read) this.notifService.markRead(n.id);
  }

  markAllRead(): void {
    this.notifService.markAllRead();
  }

  iconClass(type: string): string {
    const map: Record<string, string> = {
      election: 'election',
      vote: 'vote',
      candidate: 'candidate',
      apply: 'apply',
      submitted: 'apply',
      announcement: 'announcement',
      admin: 'announcement',
    };
    return map[type] ?? 'announcement';
  }

  isKnownType(type: string): boolean {
    return [
      'election',
      'vote',
      'candidate',
      'apply',
      'submitted',
      'announcement',
      'admin',
    ].includes(type);
  }
}
