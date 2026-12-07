import { openDB, type DBSchema } from 'idb';
import type { ExpenseCategory, SplitType } from '../types/domain';

export interface QueuedExpense {
  clientId: string;
  tripId: string;
  title: string;
  amountMinor: number;
  category: ExpenseCategory;
  occurredAt: string;
  payerId: string;
  splitType: SplitType;
  isFixedCost: boolean;
  notes: string | null;
  shares: Array<{ memberId: string; amountMinor: number; adminOverride: boolean }>;
  queuedAt: string;
  lastError: string | null;
}

interface TripSplitOfflineDB extends DBSchema {
  expense_queue: {
    key: string;
    value: QueuedExpense;
    indexes: { 'by-trip': string };
  };
}

const DB_NAME = 'tripsplit-offline-v1';

async function getDb() {
  return openDB<TripSplitOfflineDB>(DB_NAME, 1, {
    upgrade(db) {
      const store = db.createObjectStore('expense_queue', { keyPath: 'clientId' });
      store.createIndex('by-trip', 'tripId');
    },
  });
}

export async function enqueueOfflineExpense(item: QueuedExpense): Promise<void> {
  const db = await getDb();
  await db.put('expense_queue', item);
}

export async function listQueuedExpenses(tripId?: string): Promise<QueuedExpense[]> {
  const db = await getDb();
  if (tripId) {
    return db.getAllFromIndex('expense_queue', 'by-trip', tripId);
  }
  return db.getAll('expense_queue');
}

export async function removeQueuedExpense(clientId: string): Promise<void> {
  const db = await getDb();
  await db.delete('expense_queue', clientId);
}

export async function markQueuedExpenseError(clientId: string, error: string): Promise<void> {
  const db = await getDb();
  const existing = await db.get('expense_queue', clientId);
  if (!existing) return;
  existing.lastError = error;
  await db.put('expense_queue', existing);
}
