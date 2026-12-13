import {z} from 'zod';
import type {Role} from './types.js';

const identifier = z.string().min(1).max(160);
export const drawerProfitWithdrawal = 'profit-withdrawal';
export const drawerProfitRoles: Role[] = ['owner', 'manager', 'accountant'];
const movementFields = {
  direction: z.enum(['in', 'out']),
  amount: z.number().int().positive().max(1_000_000_000),
  reason: z.string().trim().min(1, 'Enter the reason for this cash movement.').max(500),
  note: z.string().trim().max(500).optional(),
  purpose: z.literal(drawerProfitWithdrawal).optional(),
};
const validPurpose = (movement: {direction: 'in' | 'out'; purpose?: typeof drawerProfitWithdrawal}) =>
  !movement.purpose || movement.direction === 'out';
const purposeError = {path: ['purpose'], message: 'Only a withdrawal can be recorded as a profit withdrawal.'};

export const drawerMovementPath = /^\/shifts\/([^/]+)\/drawer-movements$/;
export const drawerMovementInput = z.strictObject({
  commandId: z.string().min(8).max(160),
  ...movementFields,
}).refine(validPurpose, purposeError);

export const drawerMovementRecord = z.strictObject({
  id: identifier,
  shiftId: identifier,
  branchId: identifier,
  createdBy: identifier,
  createdAt: z.iso.datetime(),
  ...movementFields,
}).refine(validPurpose, purposeError);

export type DrawerMovement = z.infer<typeof drawerMovementRecord>;

export function drawerDelta(movement: Pick<DrawerMovement, 'direction' | 'amount'>) {
  return movement.direction === 'in' ? movement.amount : -movement.amount;
}
