export interface SchedulePolicy {
  revision?: number;
  workingDays: number[];
  startTime: string;
  endTime: string;
  bufferMinutes: number;
  requireApproval: boolean;
  breaks: { startTime: string; endTime: string }[];
  unavailableDates: string[];
}
export interface SchedulingAppointment {
  id?: string;
  executiveId: string;
  date: string;
  startTime: string;
  duration: number;
  status?: string;
  clientUserId?: string;
}
export interface SlotAvailability {
  available: boolean;
  code: string | null;
  reason: string | null;
  status: number;
  conflictId?: string;
}
export const scheduleDefaults: SchedulePolicy;
export function minute(time: string): number;
export function businessDate(now?: number): string;
export function appointmentStartTime(appointment: Pick<SchedulingAppointment,'date'|'startTime'>): number;
export function isUpcomingAppointment(appointment: Pick<SchedulingAppointment,'date'|'startTime'|'status'>, now?: number): boolean;
export function compareAppointmentStarts(a: Pick<SchedulingAppointment,'date'|'startTime'|'id'>, b: Pick<SchedulingAppointment,'date'|'startTime'|'id'>): number;
export function canApproveAppointment(appointment: Pick<SchedulingAppointment,'date'|'startTime'|'status'>, now?: number): boolean;
export function isClosedAppointment(appointment: {status?:string}): boolean;
export function appointmentFollowUp(appointment: Pick<SchedulingAppointment,'date'|'startTime'|'duration'|'status'>, now?: number): 'past-due'|'awaiting-completion'|null;
export function canMarkNoShow(appointment: Pick<SchedulingAppointment,'date'|'startTime'|'duration'|'status'>, now?: number): boolean;
export function requiresAppointmentApproval(appointment: Pick<SchedulingAppointment, 'clientUserId'>, policy?: Pick<SchedulePolicy, 'requireApproval'>): boolean;
export function appointmentEndTime(appointment: Pick<SchedulingAppointment, 'date' | 'startTime' | 'duration'>): number;
export function canCompleteAppointment(appointment: Pick<SchedulingAppointment, 'date' | 'startTime' | 'duration' | 'status' | 'clientUserId'>, now?: number): boolean;
export function scheduleRestriction(appointment: SchedulingAppointment, policy: SchedulePolicy): SlotAvailability | null;
export function checkSchedule(appointment: SchedulingAppointment, policy: SchedulePolicy): void;
export function slotAvailability(appointment: SchedulingAppointment, policy: SchedulePolicy, appointments: readonly SchedulingAppointment[], options?: { now?: number; excludeId?: string; allowPast?: boolean }): SlotAvailability;
